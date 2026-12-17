// /api/_errorLogger.js
// Shared helper — NOT a route itself (filename starts with _ so Vercel won't treat it as an endpoint).
// Logs every payment-related error into Supabase `ErrorLogs`, and emails dieter@qkonbytes.com
// via Resend whenever the error is a real payment failure (not just informational).
//
// Usage from any /api function:
//   const { logError } = require('./_errorLogger');
//   await logError({
//     page: 'subscriptions',       // 'once-off' | 'subscriptions' | 'custom-billing'
//     errorCode: 'STITCH_SUB_CREATE_FAILED',
//     message: 'Subscription creation failed: ' + err.message,
//     context: { invoiceNumber, amount },   // anything useful for debugging
//     notify: true,                // set false for non-critical/log-only events
//   });

const SUPABASE_URL      = 'https://mhwjrskbnggfdcaniigr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1od2pyc2tibmdnZmRjYW5paWdyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwOTE0MTAsImV4cCI6MjA5NDY2NzQxMH0.WGqBRjjTX8C9zqR-FTzX8nwNpIXg0pZ6CDq865GGY9M';

const ALERT_TO   = 'dieter@qkonbytes.com';
const ALERT_FROM = process.env.RESEND_FROM || 'alerts@bitsy-sales.com'; // must be a verified Resend sender/domain

async function logError({ page, errorCode, message, context, notify = true }) {
  const entry = {
    page:         page || 'unknown',
    error_code:   errorCode || 'UNKNOWN_ERROR',
    message:      String(message || '').slice(0, 2000),
    context:      context ? JSON.stringify(context).slice(0, 4000) : null,
    created_at:   new Date().toISOString(),
  };

  console.error(`[${entry.page}] ${entry.error_code}: ${entry.message}`);

  // 1. Persist to Supabase
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/ErrorLogs`, {
      method: 'POST',
      headers: {
        'apikey':        SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type':  'application/json',
        'Prefer':        'return=minimal',
      },
      body: JSON.stringify(entry),
    });
    if (!res.ok) {
      console.error('ErrorLogs insert failed:', await res.text());
    }
  } catch (e) {
    console.error('ErrorLogs insert threw:', e.message);
  }

  // 2. Email alert via Resend — temporarily disabled until domain is verified
  // if (notify) {
  //   await sendAlertEmail(entry);
  // }
}

async function sendAlertEmail(entry) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('RESEND_API_KEY not set — skipping email alert');
    return;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type':  'application/json',
      },
      body: JSON.stringify({
        from:    ALERT_FROM,
        to:      [ALERT_TO],
        subject: `Bitsy Sales — Payment Error [${entry.page}] ${entry.error_code}`,
        html: `
          <h2>Payment error on the ${entry.page} page</h2>
          <p><strong>Code:</strong> ${entry.error_code}</p>
          <p><strong>Message:</strong> ${entry.message}</p>
          ${entry.context ? `<p><strong>Context:</strong></p><pre>${entry.context}</pre>` : ''}
          <p><strong>Time:</strong> ${entry.created_at}</p>
        `,
      }),
    });
    if (!res.ok) {
      console.error('Resend email failed:', await res.text());
    }
  } catch (e) {
    console.error('Resend email threw:', e.message);
  }
}

module.exports = { logError };
