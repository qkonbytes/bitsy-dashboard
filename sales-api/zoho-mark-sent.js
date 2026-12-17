// Vercel Serverless Function — /api/zoho-mark-sent
//
// Executes the Zoho Books custom function "invoicemark"
// and then verifies that the invoice is actually Sent.
//
// POST body:
//   { invoiceId }
//
// Returns success ONLY when Zoho confirms invoice status = sent.

module.exports = async function handler(req, res) {

  res.setHeader(
    'Access-Control-Allow-Origin',
    '*'
  );

  res.setHeader(
    'Access-Control-Allow-Methods',
    'POST, OPTIONS'
  );

  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type'
  );

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only POST is allowed
  if (req.method !== 'POST') {
    return res.status(405).json({
      success: false,
      error: 'Method not allowed'
    });
  }

  const { invoiceId } =
    req.body || {};

  // Validate invoice ID
  if (!invoiceId) {
    return res.status(400).json({
      success: false,
      error: 'invoiceId is required'
    });
  }

  const orgId =
    process.env.ZOHO_ORG_ID;

  if (!orgId) {
    return res.status(500).json({
      success: false,
      error:
        'Missing ZOHO_ORG_ID environment variable'
    });
  }

  try {

    // =========================================================
    // GET ZOHO ACCESS TOKEN
    // =========================================================

    const zohoToken =
      await getZohoToken();

    if (!zohoToken) {

      return res.status(500).json({
        success: false,
        error:
          'Failed to get Zoho access token'
      });
    }

    const headers = {
      'Authorization':
        `Zoho-oauthtoken ${zohoToken}`,

      'Content-Type':
        'application/json'
    };


    // =========================================================
    // FIND THE "invoicemark" CUSTOM FUNCTION
    // =========================================================

    console.log(
      'Looking for Zoho custom function: invoicemark'
    );

    const functionsRes =
      await fetch(
        `https://www.zohoapis.com/books/v3/integrations/customfunctions?organization_id=${orgId}`,
        {
          method: 'GET',
          headers
        }
      );

    const functionsData =
      await functionsRes
        .json()
        .catch(() => ({}));

    console.log(
      'Custom functions response:',
      JSON.stringify(functionsData)
    );

    if (
      !functionsRes.ok ||
      functionsData.code !== 0
    ) {

      return res.status(500).json({
        success: false,
        error:
          'Failed to retrieve Zoho custom functions',

        zoho_response:
          functionsData
      });
    }

    const customFunction =
      (
        functionsData.customfunctions ||
        []
      ).find(
        fn =>
          fn.function_name ===
          'invoicemark'
      );

    if (!customFunction) {

      return res.status(500).json({
        success: false,
        error:
          'Zoho custom function "invoicemark" was not found'
      });
    }

    const customFunctionId =
      customFunction.customfunction_id;

    console.log(
      `Found invoicemark custom function: ${customFunctionId}`
    );


    // =========================================================
    // EXECUTE THE CUSTOM FUNCTION
    // =========================================================

    const executeUrl =
      `https://www.zohoapis.com/books/v3/integrations/customfunctions/` +
      `${customFunctionId}/execute` +
      `?organization_id=${orgId}` +
      `&entity_id=${encodeURIComponent(invoiceId)}`;

    console.log(
      `Executing invoicemark for invoice ${invoiceId}`
    );

    const executeRes =
      await fetch(
        executeUrl,
        {
          method: 'POST',
          headers
        }
      );

    const executeData =
      await executeRes
        .json()
        .catch(() => ({}));

    console.log(
      'Zoho custom function execution response:',
      JSON.stringify(executeData)
    );

    if (
      !executeRes.ok ||
      executeData.code !== 0
    ) {

      return res.status(500).json({
        success: false,

        error:
          'Failed to execute Zoho invoicemark function',

        invoiceId,

        zoho_response:
          executeData
      });
    }


    // =========================================================
    // WAIT / POLL FOR ZOHO TO COMPLETE THE FUNCTION
    // =========================================================
    //
    // Zoho custom functions execute in the background.
    //
    // Instead of waiting a fixed 1.5 seconds, we check the
    // invoice every 1 second for up to 10 seconds.
    //
    // This avoids a race condition where the function has
    // started but Zoho has not yet changed the invoice status.
    // =========================================================

    const maxAttempts = 10;
    const waitBetweenAttempts = 1000;

    let verifyData = null;
    let invoice = null;

    for (
      let attempt = 1;
      attempt <= maxAttempts;
      attempt++
    ) {

      await sleep(
        waitBetweenAttempts
      );

      console.log(
        `Checking invoice ${invoiceId} status — attempt ${attempt}/${maxAttempts}`
      );

      const verifyUrl =
        `https://www.zohoapis.com/books/v3/invoices/` +
        `${invoiceId}?organization_id=${orgId}`;

      const verifyRes =
        await fetch(
          verifyUrl,
          {
            method: 'GET',
            headers
          }
        );

      verifyData =
        await verifyRes
          .json()
          .catch(() => ({}));

      console.log(
        'Zoho invoice verification:',
        JSON.stringify(verifyData)
      );

      if (
        verifyRes.ok &&
        verifyData.code === 0 &&
        verifyData.invoice
      ) {

        invoice =
          verifyData.invoice;

        const status =
          (
            invoice.status ||
            ''
          ).toLowerCase();

        console.log(
          `Invoice ${invoice.invoice_number} current status: ${status}`
        );

        // =====================================================
        // SUCCESS
        // =====================================================

        if (status === 'sent') {

          console.log(
            `✅ Invoice ${invoice.invoice_number} (${invoiceId}) is confirmed as Sent`
          );

          return res.status(200).json({
            success: true,

            invoiceId,

            invoiceNumber:
              invoice.invoice_number,

            status: 'sent',

            message:
              `Invoice ${invoice.invoice_number} confirmed as Sent in Zoho`
          });
        }
      }
    }


    // =========================================================
    // FAILED — STILL NOT SENT AFTER 10 SECONDS
    // =========================================================

    const invoiceNumber =
      invoice?.invoice_number ||
      invoiceId;

    const status =
      invoice?.status ||
      'unknown';

    console.error(
      `❌ Invoice ${invoiceNumber} was NOT marked as Sent after ${maxAttempts} seconds. Status: ${status}`
    );

    return res.status(500).json({

      success: false,

      invoiceId,

      invoiceNumber,

      status,

      error:
        `Invoice was not marked as Sent after waiting for Zoho. Current status: ${status}`
    });


  } catch (err) {

    console.error(
      'zoho-mark-sent error:',
      err
    );

    return res.status(500).json({

      success: false,

      invoiceId,

      error:
        err.message
    });
  }
};


// ============================================================
// SLEEP HELPER
// ============================================================

function sleep(ms) {

  return new Promise(
    resolve =>
      setTimeout(
        resolve,
        ms
      )
  );
}


// ============================================================
// GET ZOHO OAUTH TOKEN
// ============================================================

async function getZohoToken() {

  const params =
    new URLSearchParams({

      refresh_token:
        process.env.ZOHO_REFRESH_TOKEN,

      client_id:
        process.env.ZOHO_CLIENT_ID,

      client_secret:
        process.env.ZOHO_CLIENT_SECRET,

      grant_type:
        'refresh_token'
    });

  try {

    const res =
      await fetch(
        'https://accounts.zoho.com/oauth/v2/token',
        {
          method: 'POST',

          headers: {
            'Content-Type':
              'application/x-www-form-urlencoded'
          },

          body:
            params.toString()
        }
      );

    const data =
      await res.json();

    if (!res.ok) {

      console.error(
        'Zoho token error:',
        JSON.stringify(data)
      );

      return null;
    }

    return (
      data.access_token ||
      null
    );

  } catch (err) {

    console.error(
      'Zoho token request failed:',
      err.message
    );

    return null;
  }
}
