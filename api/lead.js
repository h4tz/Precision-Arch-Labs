/**
 * Precision Arches Lab — "Get started" form on the homepage.
 *
 * Emails the visitor's address to the team. Replying to that email writes to the visitor.
 * Nothing is sent to the visitor, so the form can't be used to spam other people.
 *
 * Environment variables: GMAIL_USER and GMAIL_APP_PASSWORD (same as api/order.js), and
 *   MAIL_TO_LEADS   optional; who gets the email (default info@precisionarcheslab.com). Several: comma-separated
 *   SMTP_DRY_RUN=1  local testing only: builds the email but does not send it
 */

import nodemailer from 'nodemailer';

const RATE = { windowMs: 10 * 60 * 1000, max: 5 };
const hits = new Map(); // ip -> timestamps[]

function send(res, code, payload) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function isRateLimited(ip) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  hits.set(ip, recent);
  if (recent.length >= RATE.max) return true;
  recent.push(now);
  return false;
}

// Trim stray spaces and quotes from values pasted into Vercel.
const setting = (name) => String(process.env[name] || '').trim().replace(/^["']|["']$/g, '').trim();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  let body = {};
  try { body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {}; } catch { /* invalid JSON: refused below */ }

  // Honeypot: real visitors never fill this hidden field.
  if (body.website) return send(res, 400, { ok: false, error: 'Invalid submission.' });

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]{2,}$/.test(email)) {
    return send(res, 400, { ok: false, error: 'Please enter a valid work email.' });
  }

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (isRateLimited(ip)) return send(res, 429, { ok: false, error: 'Too many tries. Please wait a few minutes.' });

  const dryRun = process.env.SMTP_DRY_RUN === '1';
  const user = setting('GMAIL_USER') || (dryRun ? 'dry-run@example.com' : '');
  const pass = setting('GMAIL_APP_PASSWORD').replace(/\s+/g, '');
  const failed = 'We could not send this. Please email info@precisionarcheslab.com.';
  if (!dryRun && (!user || !pass)) {
    console.error('[lead] email transport is not configured');
    return send(res, 500, { ok: false, error: failed });
  }

  const transporter = nodemailer.createTransport(dryRun ? { jsonTransport: true } : {
    host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
  const when = new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Chicago' });
  try {
    await transporter.sendMail({
      from: `"PAL Website" <${user}>`,
      to: setting('MAIL_TO_LEADS') || 'info@precisionarcheslab.com',
      replyTo: email,
      subject: `Get started: ${email}`,
      text: [
        'Someone asked for help sending their first case.', '',
        `Work email: ${email}`, `Sent: ${when} (Central)`, '',
        'Reply to this email to contact them.',
      ].join('\n'),
    });
  } catch (err) {
    console.error('[lead] email failed:', err && err.code, err && err.responseCode);
    return send(res, 502, { ok: false, error: failed });
  }
  return send(res, 200, { ok: true });
}
