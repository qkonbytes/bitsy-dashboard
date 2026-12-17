// Vercel Serverless Function — /api/shopify-bill-parser
// Polls billing@qkonbytes.com via IMAP for new Shopify billing emails
// Downloads the PDF attachment, extracts the ZAR total and store name
// Matches to Zoho_Invoice_Config by shopify_store_name
// Updates shopify_total on the matched row
//
// Called by Vercel cron job (vercel.json) — runs daily
// Can also be triggered manually via POST /api/shopify-bill-parser

const { ImapFlow }   = require('imapflow');
const { simpleParser } = require('mailparser');
const pdfParse       = require('pdf-parse');

const SUPABASE_URL      = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const imapHost = process.env.IMAP_HOST;
  const imapUser = process.env.IMAP_USER;
  const imapPass = process.env.IMAP_PASS;
  const imapPort = parseInt(process.env.IMAP_PORT || '993');

  if (!imapHost || !imapUser || !imapPass) {
    return res.status(500).json({ error: 'Missing IMAP_HOST, IMAP_USER or IMAP_PASS env vars' });
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return res.status(500).json({ error: 'Missing SUPABASE_URL or SUPABASE_ANON_KEY env vars' });
  }

  const results = {
    processed: 0,
    updated:   [],
    skipped:   [],
    errors:    [],
  };

  const client = new ImapFlow({
    host:   imapHost,
    port:   imapPort,
    secure: true,
    auth: {
      user: imapUser,
      pass: imapPass,
    },
    logger: false,
  });

  try {
    await client.connect();
    console.log('IMAP connected');

    const lock = await client.getMailboxLock('INBOX');

    try {
      // Search for any email with a PDF attachment in the last 7 days.
      // We don't filter by sender — the PDF content determines if it's a valid Shopify bill.
      // This handles direct billing@shopify.com emails, forwards from any address, and
      // manual uploads from any team member.
      const since = new Date();
      since.setDate(since.getDate() - 7);

      const messages = await client.search({ since });

      console.log(`Found ${messages.length} email(s) in the last 7 days — will check each for a Shopify PDF`);

      for (const uid of messages) {
        try {
          // Fetch the full message
          const message = await client.fetchOne(uid, { source: true });
          const parsed  = await simpleParser(message.source);

          const subject = parsed.subject || '';
          const from    = parsed.from?.text || '';
          console.log(`Processing: "${subject}" from ${from}`);

          // Find PDF attachment
          const pdfAttachment = parsed.attachments?.find(att =>
            att.contentType === 'application/pdf' ||
            (att.filename && att.filename.toLowerCase().endsWith('.pdf'))
          );

          // Skip emails with no PDF — not a Shopify bill
          if (!pdfAttachment) {
            console.log(`No PDF attachment in: "${subject}" from ${from} — skipping`);
            results.skipped.push({ subject, from, reason: 'No PDF attachment' });
            continue;
          }

          console.log(`PDF found: ${pdfAttachment.filename}`);

          // Parse the PDF
          const pdfData = await pdfParse(pdfAttachment.content);
          const pdfText = pdfData.text;

          console.log('PDF text extracted, length:', pdfText.length);

          // ── Quick Shopify bill check — skip PDFs that aren't Shopify bills ──
          // A Shopify bill always contains "ZAR" and either "OVERVIEW" or "Shopify"
          const looksLikeShopifyBill =
            pdfText.includes('ZAR') &&
            (pdfText.includes('OVERVIEW') || pdfText.includes('Shopify') || pdfText.includes('shopify'));

          if (!looksLikeShopifyBill) {
            console.log(`PDF in "${subject}" from ${from} does not look like a Shopify bill — skipping`);
            results.skipped.push({ subject, from, reason: 'PDF is not a Shopify bill' });
            continue;
          }

          // ── Extract store name ──────────────────────────────────────────
          // Pattern: "OVERVIEW\n{StoreName}" or store name appears prominently
          // Also appears in "Your Shopify store, {StoreName}," in email body
          // and as heading in PDF under OVERVIEW section
          let storeName = null;

          // Try PDF: look for store name after "OVERVIEW" keyword
          const overviewMatch = pdfText.match(/OVERVIEW\s*\n+([^\n]+)/i);
          if (overviewMatch) {
            storeName = overviewMatch[1].trim();
            console.log(`Store name from PDF OVERVIEW: "${storeName}"`);
          }

          // Fallback: try email body — "Your Shopify store, {StoreName},"
          if (!storeName && parsed.text) {
            const bodyMatch = parsed.text.match(/Your Shopify store,\s*([^,]+),/i);
            if (bodyMatch) {
              storeName = bodyMatch[1].trim();
              console.log(`Store name from email body: "${storeName}"`);
            }
          }

          // Fallback: try PDF filename — "{StoreName}_{BillNumber}.pdf"
          if (!storeName && pdfAttachment.filename) {
            const fileMatch = pdfAttachment.filename.match(/^(.+?)_\d+\.pdf$/i);
            if (fileMatch) {
              storeName = fileMatch[1].replace(/_/g, ' ').replace(/-/g, '-').trim();
              console.log(`Store name from filename: "${storeName}"`);
            }
          }

          if (!storeName) {
            console.log(`Could not extract store name from: "${subject}"`);
            results.skipped.push({ subject, reason: 'Could not extract store name' });
            continue;
          }

          // ── Extract ZAR total ───────────────────────────────────────────
          // Pattern in PDF: "Total R{amount} ZAR" in the tax purposes section
          // e.g. "Total R1,214.17 ZAR"
          // We want the LAST "Total R... ZAR" match — that's the grand total
          let zarAmount = null;

          const zarMatches = [...pdfText.matchAll(/Total\s+R([\d,]+\.?\d*)\s*ZAR/gi)];
          if (zarMatches.length > 0) {
            // Take the last match — it's the grand total after tax
            const lastMatch = zarMatches[zarMatches.length - 1];
            zarAmount = parseFloat(lastMatch[1].replace(/,/g, ''));
            console.log(`ZAR total extracted: R${zarAmount}`);
          }

          if (!zarAmount || isNaN(zarAmount)) {
            console.log(`Could not extract ZAR amount from PDF for: "${storeName}"`);
            results.skipped.push({ subject, storeName, reason: 'Could not extract ZAR amount' });
            continue;
          }

          // ── Extract bill number for audit trail ─────────────────────────
          let billNumber = null;
          const billMatch = pdfText.match(/Bill\s*#(\d+)/i);
          if (billMatch) billNumber = billMatch[1];
          console.log(`Bill number: ${billNumber}`);

          // ── Look up client in Supabase Zoho_Invoice_Config ──────────────
          const lookupRes  = await fetch(
            `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?shopify_store_name=eq.${encodeURIComponent(storeName)}&select=*`,
            {
              headers: {
                'apikey':        SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
              },
            }
          );
          const lookupData = await lookupRes.json();
          console.log(`Supabase lookup for "${storeName}":`, JSON.stringify(lookupData));

          if (!lookupData || lookupData.length === 0) {
            console.log(`No Supabase record found for store: "${storeName}"`);
            results.skipped.push({ subject, storeName, zarAmount, reason: `No match in Zoho_Invoice_Config for "${storeName}"` });
            continue;
          }

          const config = lookupData[0];
          console.log(`Matched config row: ${JSON.stringify(config)}`);

          // ── Update shopify_total in Supabase ────────────────────────────
          const updateBody = {
            shopify_total: zarAmount,
          };

          // Add optional audit fields if they exist — parser doesn't fail if they don't
          if (billNumber)       updateBody.shopify_bill_number = billNumber;
          if (parsed.date)      updateBody.shopify_bill_date   = parsed.date.toISOString().split('T')[0];
          updateBody.last_updated = new Date().toISOString();

          const updateRes = await fetch(
            `${SUPABASE_URL}/rest/v1/Zoho_Invoice_Config?shopify_store_name=eq.${encodeURIComponent(storeName)}`,
            {
              method:  'PATCH',
              headers: {
                'apikey':        SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
                'Content-Type':  'application/json',
                'Prefer':        'return=minimal',
              },
              body: JSON.stringify(updateBody),
            }
          );

          if (!updateRes.ok) {
            const errText = await updateRes.text();
            throw new Error(`Supabase update failed: ${errText}`);
          }

          console.log(`✅ Updated shopify_total for "${storeName}": R${zarAmount}`);
          results.updated.push({
            storeName,
            zarAmount,
            billNumber,
            zohoProfileName: config.zoho_profile_name || null,
          });
          results.processed++;

          // Mark email as read so we don't process it again next run
          await client.messageFlagsAdd(uid, ['\\Seen']);

        } catch (msgErr) {
          console.error(`Error processing message ${uid}:`, msgErr.message);
          results.errors.push({ uid, error: msgErr.message });
        }
      }

    } finally {
      lock.release();
    }

    await client.logout();
    console.log('IMAP disconnected');

    return res.status(200).json({
      success: true,
      summary: `Processed ${results.processed} bill(s), skipped ${results.skipped.length}, errors ${results.errors.length}`,
      ...results,
    });

  } catch (err) {
    console.error('shopify-bill-parser error:', err.message);
    try { await client.logout(); } catch {}
    return res.status(500).json({ error: err.message, results });
  }
};
