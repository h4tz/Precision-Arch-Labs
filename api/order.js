/**
 * Precision Arches Lab — order (Rx) endpoint.
 * Vercel Node.js Serverless Function (ES module). Same setup as the Absolute Arches contact form.
 *
 * Receives the order from build.html after checkout, re-checks every field, works out the
 * price on the server, then emails:
 *   1. milling (MAIL_TO_MILLING) — the Rx for every case, customer and ship-to details, links to the scan files (no prices)
 *   2. billing (MAIL_TO_BILLING) — invoice details: bill-to, line items, total and payment (no files)
 *   3. the customer — a confirmation with their order number
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   GMAIL_USER          Gmail / Google Workspace address the emails are sent from (info@precisionarcheslab.com)
 *   GMAIL_APP_PASSWORD  Gmail App Password for that account (never commit this)
 *   MAIL_TO_MILLING     optional; who gets the Rx (default milling@precisionarcheslab.com). Several: comma-separated
 *   MAIL_TO_BILLING     optional; who gets the invoice details (default billing@precisionarcheslab.com)
 *
 * Optional (local testing only — never set in production):
 *   SMTP_DRY_RUN=1      builds the emails but does not send them (Nodemailer jsonTransport)
 */

import { randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';

const PRODUCTS = {
  // title: how the product is written in the customer confirmation
  z: { name: 'Zirconia arch', title: 'Zirconia Arch', price: 999 },
  b: { name: 'Zirconia on Ti-base', title: 'Zirconia on Ti-Base', price: 999 },
  t: { name: 'Zirconia on Ti-bar', title: 'Zirconia on Ti-Bar', price: 1499 },
  u: { name: 'Unfinished zirconia', title: 'Unfinished Zirconia', price: 599 },
};
const SERVICES = { dm: 'Design plus Milling', m: 'Only Milling' };
const ARCHES = { u: 'Upper', l: 'Lower', b: 'Upper and lower' };
const IMPLANTS = new Set([4, 5, 6, 8]);
const TOOTH = new Set(['A1', 'A2', 'A3', 'A3.5', 'A4', 'B1', 'B2', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D2', 'D3', 'D4']);
const TISSUE = new Set(['G1', 'G2', 'G3', 'G4', 'G5']);
// Only links to files uploaded through /api/upload (Vercel Blob) are put in the email.
const FILE_HOST = /^https:\/\/[a-z0-9-]+\.(public|private)\.blob\.vercel-storage\.com\//i;

const LIMITS = {
  lab: 200, name: 120, email: 254, phone: 40, street: 200, city: 100, state: 60, zip: 20,
  notes: 2000, ref: 80, screw: 80, implant: 120, changes: 3000, fileName: 200, website: 200,
};
const MAX_CASES = 10;
const MAX_FILES = 20;

const RATE = { windowMs: 10 * 60 * 1000, max: 5 };
const hits = new Map(); // ip -> timestamps[]

function send(res, code, payload, extraHeaders) {
  if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function clientIp(req) {
  const xf = req.headers && req.headers['x-forwarded-for'];
  if (typeof xf === 'string' && xf.trim()) return xf.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  if (recent.length >= RATE.max) { hits.set(ip, recent); return true; }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [key, times] of hits) {
      if (!times.length || now - times[times.length - 1] > RATE.windowMs) hits.delete(key);
    }
  }
  return false;
}

function clean(value, max, multiline) {
  if (typeof value !== 'string') return '';
  let out = value.trim().slice(0, max);
  if (!multiline) out = out.replace(/[\r\n]+/g, ' ');
  return out;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function mailError(err) {
  if (!err) return 'unknown';
  const reply = typeof err.response === 'string' ? err.response.replace(/\s+/g, ' ').slice(0, 300) : '';
  return [err.code, err.responseCode, reply].filter(Boolean).join(' ') || 'unknown';
}

function money(dollars) {
  return '$' + dollars.toLocaleString('en-US');
}

function moneyCents(dollars) {
  return '$' + dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function readBody(req) {
  const body = req.body;
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) return Promise.resolve(body);
  if (Buffer.isBuffer(body)) {
    try { return Promise.resolve(JSON.parse(body.toString('utf8'))); } catch { return Promise.resolve({}); }
  }
  if (typeof body === 'string') {
    try { return Promise.resolve(JSON.parse(body)); } catch { return Promise.resolve({}); }
  }
  return new Promise((resolve) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 200000) { req.destroy(); resolve({}); return; }
      raw += chunk;
    });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

function orderNumber() {
  const d = new Date();
  const ymd = d.toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Array.from(randomBytes(4), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
  return `PAL-${ymd}-${rand}`;
}

function submittedAt() {
  const now = new Date();
  return {
    label: now.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: 'America/Chicago' }) + ' (Central)',
    date: now.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' }),
    iso: now.toISOString(),
  };
}

function prettySize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

/** Returns { item } or { error } for one case from the cart. */
function parseItem(raw, i) {
  const n = i + 1;
  if (!raw || typeof raw !== 'object') return { error: `Case ${n} is invalid.` };
  const product = PRODUCTS[raw.k];
  const service = SERVICES[raw.svc];
  const arch = ARCHES[raw.a];
  // Upper and lower arches have their own implant count.
  const counts = [raw.a !== 'l' && ['Upper', raw.iu], raw.a !== 'u' && ['Lower', raw.il]].filter(Boolean);
  if (!product || !service || !arch || !counts.every(([, v]) => IMPLANTS.has(v))) return { error: `Case ${n} has an invalid product, service, arch or implant count.` };
  const implants = counts.length > 1 ? counts.map(([k, v]) => `${k} ${v}`).join(' · ') : String(counts[0][1]);
  const system = clean(raw.isys, LIMITS.implant);
  const platform = clean(raw.aplat, LIMITS.implant);
  if (!system || !platform) return { error: `Case ${n} is missing the implant system or abutment platform.` };
  const screw = clean(raw.screw, LIMITS.screw);
  if (!screw) return { error: `Case ${n} is missing a screw type.` };
  const unfinished = raw.k === 'u'; // no gingiva, so no tissue shade
  if (!TOOTH.has(raw.tsh) || (!unfinished && !TISSUE.has(raw.gsh))) return { error: `Case ${n} has an invalid tooth or tissue shade.` };
  const pressure = Number(raw.pressure);
  if (!Number.isFinite(pressure) || pressure < -1 || pressure > 1) return { error: `Case ${n} has an invalid tissue pressure.` };
  const returnDate = typeof raw.rdate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.rdate) ? raw.rdate : '';
  const files = (Array.isArray(raw.files) ? raw.files : []).slice(0, MAX_FILES)
    .filter((f) => f && typeof f.url === 'string' && FILE_HOST.test(f.url))
    .map((f) => ({ name: clean(f.name, LIMITS.fileName) || 'file', url: f.url, size: Number(f.size) || 0 }));
  if (!files.length) return { error: `Case ${n} has no uploaded files.` };
  const count = raw.a === 'b' ? 2 : 1;
  return {
    item: {
      product: product.name, title: product.title, count, unit: product.price, total: product.price * count,
      service, arch, implants, system, platform, screw, tooth: raw.tsh, tissue: unfinished ? '' : raw.gsh,
      pressure: (pressure > 0 ? '+' : '') + pressure.toFixed(2) + ' mm',
      returnDate,
      changes: raw.svc === 'dm' ? clean(raw.dc, LIMITS.changes, true) : '',
      ref: clean(raw.ref, LIMITS.ref),
      files,
    },
  };
}

function formatDate(iso) {
  if (!iso) return 'Not requested';
  const d = new Date(iso + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function caseRows(it, withPrice) {
  return [
    ['Product', `${it.count} × ${it.product}`],
    ['Service', it.service],
    ['Arch', it.arch],
    ['Implants', it.implants],
    ['Implant system', it.system],
    ['Abutment platform', it.platform],
    ['Screw', it.screw],
    ['Tooth shade', it.tooth],
    ...(it.tissue ? [['Tissue shade', it.tissue]] : []),
    ['Tissue pressure', it.pressure],
    ['Return by', formatDate(it.returnDate)],
    ...(it.changes ? [['Design changes', it.changes]] : []),
    ...(withPrice ? [['Price', `${money(it.total)} (${money(it.unit)} × ${it.count})`]] : []),
  ];
}

// ---- email layout (PAL theme: white, graphite ink, zirconia gold) ----
const C = { ink: '#121316', mute: '#6A6D73', line: '#E4E4E0', sf: '#F4F4F2', gold: '#B99B6B' };

function table(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([k, v]) => `<tr>
    <td style="padding:9px 0;border-bottom:1px solid ${C.line};color:${C.mute};font:13px Arial,sans-serif;width:150px;vertical-align:top">${escapeHtml(k)}</td>
    <td style="padding:9px 0;border-bottom:1px solid ${C.line};color:${C.ink};font:14px/1.5 Arial,sans-serif">${escapeHtml(v).replace(/\r?\n/g, '<br>')}</td>
  </tr>`).join('')}</table>`;
}

function shell(title, subtitle, inner, footer) {
  return `<!doctype html>
<html lang="en"><body style="margin:0;padding:28px 12px;background:${C.sf}">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:660px;margin:0 auto;background:#fff;border:1px solid ${C.line};border-radius:16px;overflow:hidden">
    <tr><td style="padding:22px 28px;background:${C.ink}">
      <div style="font:700 20px Arial,sans-serif;color:#fff;letter-spacing:-.02em">PAL <span style="color:${C.gold}">·</span> Precision Arches Lab</div>
      <div style="font:13px Arial,sans-serif;color:#C9CCD1;margin-top:4px">${escapeHtml(title)}</div>
    </td></tr>
    <tr><td style="padding:8px 28px 26px">${subtitle}${inner}</td></tr>
    ${footer ? `<tr><td style="padding:14px 28px;border-top:1px solid ${C.line};background:${C.sf};color:${C.mute};font:12px/1.5 Arial,sans-serif">${footer}</td></tr>` : ''}
  </table>
</body></html>`;
}

function h(text) {
  return `<div style="margin:22px 0 4px;font:700 15px Arial,sans-serif;color:${C.ink}">${text}</div>`;
}

function filesHtml(files) {
  return `<div style="margin:10px 0 0;padding:12px 14px;background:${C.sf};border-radius:10px">
    <div style="font:600 12px Arial,sans-serif;color:${C.mute};text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px">Files (${files.length})</div>
    ${files.map((f) => `<div style="font:14px/1.7 Arial,sans-serif"><a href="${escapeHtml(f.url)}" style="color:${C.ink}">${escapeHtml(f.name)}</a> <span style="color:${C.mute};font-size:12px">${escapeHtml(prettySize(f.size))}</span></div>`).join('')}
  </div>`;
}

function labRows(o) {
  return [
    ['Business', o.contact.lab || 'Individual'], ['Contact', o.contact.name], ['Email', o.contact.email], ['Phone', o.contact.phone],
    ['Ship to', `${o.contact.street}\n${o.contact.city}, ${o.contact.state} ${o.contact.zip}`],
    ...(o.contact.notes ? [['Notes', o.contact.notes]] : []),
  ];
}

function caseTitle(it, i) {
  return `Case ${i + 1}${it.ref ? ` <span style="font-weight:400;color:${C.mute}">· Ref ${escapeHtml(it.ref)}</span>` : ''}`;
}

function heading(o, line) {
  return `<div style="margin:18px 0 0;font:700 22px Arial,sans-serif;color:${C.ink}">${escapeHtml(o.id)}</div>
    <div style="font:13px Arial,sans-serif;color:${C.mute};margin-top:2px">${escapeHtml(line)}</div>`;
}

function replyNote(o) {
  return `<p style="margin:18px 0 0;color:${C.mute};font:12px/1.5 Arial,sans-serif">Reply to this email to contact ${escapeHtml(o.contact.name)} directly.</p>`;
}

function paymentLabel(o) {
  return o.payment ? `${o.payment.label} · ${o.payment.id}` : 'Not paid';
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---- milling: the Rx and files ----
function millingHtml(o) {
  const cases = o.items.map((it, i) => h(caseTitle(it, i)) + table(caseRows(it, false)) + filesHtml(it.files)).join('');
  return shell('New Rx · milling', heading(o, `${plural(o.items.length, 'case')} · ${o.when.label}`),
    h('Customer') + table(labRows(o)) + cases + replyNote(o));
}

function millingText(o) {
  const lines = [
    `New Rx ${o.id} — Precision Arches Lab`, `Submitted: ${o.when.label}`, '',
    'CUSTOMER', ...labRows(o).map(([k, v]) => `${k}: ${v.replace(/\n/g, ', ')}`),
  ];
  o.items.forEach((it, i) => {
    lines.push('', `CASE ${i + 1}${it.ref ? ' · Ref ' + it.ref : ''}`);
    caseRows(it, false).forEach(([k, v]) => lines.push(`${k}: ${v}`));
    lines.push('Files:');
    it.files.forEach((f) => lines.push(`  ${f.name} ${prettySize(f.size)}  ${f.url}`));
  });
  return lines.join('\n');
}

// ---- billing: invoice details ----
function lineItems(o) {
  return o.items.map((it, i) => [
    `Case ${i + 1}${it.ref ? ' · Ref ' + it.ref : ''}`,
    `${it.count} × ${it.product} (${it.service}, ${it.arch}, ${it.implants} implants)\n${money(it.unit)} × ${it.count} = ${money(it.total)}`,
  ]);
}

function billingHtml(o) {
  const totals = [['Total', money(o.total)], ['Payment', paymentLabel(o)], ['Date', o.when.label]];
  return shell('New order · billing', heading(o, `${plural(o.items.length, 'case')} · ${money(o.total)} · ${o.when.label}`),
    h('Bill to') + table(labRows(o).filter(([k]) => k !== 'Notes')) + h('Line items') + table(lineItems(o)) + h('Totals') + table(totals)
    + `<p style="margin:18px 0 0;color:${C.mute};font:12px/1.5 Arial,sans-serif">The Rx and scan files for this order were sent to milling.</p>` + replyNote(o));
}

function billingText(o) {
  return [
    `New order ${o.id} — billing`, `Submitted: ${o.when.label}`, '',
    'BILL TO', ...labRows(o).filter(([k]) => k !== 'Notes').map(([k, v]) => `${k}: ${v.replace(/\n/g, ', ')}`), '',
    'LINE ITEMS', ...lineItems(o).map(([k, v]) => `${k}: ${v.replace(/\n/g, ' — ')}`), '',
    `Total: ${money(o.total)}`, `Payment: ${paymentLabel(o)}`,
  ].join('\n');
}

// ---- customer confirmation ----
const LAB_PHONE = '+1 (409) 305-8553';
const LAB_PHONE_TEL = '+14093058553';
const LAB_ADDRESS = '1080 W Sam Houston Pkwy N, Ste 105, Houston, TX 77043';

function customerCase(it) {
  return `${it.count > 1 ? it.count + ' × ' : ''}${it.title} · ${it.arch}`;
}

function totalLabel(o) {
  return o.payment ? `Total Paid (${o.payment.card})` : 'Total';
}

function customerHtml(o) {
  const p = (text, extra) => `<p style="margin:0 0 6px;color:${C.mute};font:14px/1.6 Arial,sans-serif${extra || ''}">${text}</p>`;
  const row = (k, v) => `<tr><td style="padding:3px 0;color:${C.mute};font:13px Arial,sans-serif;width:130px">${escapeHtml(k)}</td>
    <td style="padding:3px 0;color:${C.ink};font:600 14px Arial,sans-serif">${escapeHtml(v)}</td></tr>`;
  const cases = o.items.map((it, i) => `<tr>
    <td style="padding:12px 0 10px;border-bottom:1px solid ${C.line};vertical-align:top">
      <div style="font:12px Arial,sans-serif;color:${C.mute}">Case ${i + 1}${it.ref ? ' · Ref. ' + escapeHtml(it.ref) : ''}</div>
      <div style="font:14px/1.5 Arial,sans-serif;color:${C.ink};margin-top:2px">${escapeHtml(customerCase(it))}</div>
    </td>
    <td style="padding:12px 0 10px;border-bottom:1px solid ${C.line};text-align:right;vertical-align:bottom;font:14px Arial,sans-serif;color:${C.ink};white-space:nowrap">${moneyCents(it.total)}</td>
  </tr>`).join('');
  const sub = `<p style="margin:22px 0 12px;color:${C.ink};font:600 16px Arial,sans-serif">Dear ${escapeHtml(o.contact.name)},</p>`
    + p('Your order has been received and is under review.<br>We will contact you if any clarification is required.');
  const inner = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0 8px">${row('Order Number', o.id)}${row('Order Date', o.when.date)}</table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px">${cases}
      <tr><td style="padding:12px 0;font:700 14px Arial,sans-serif;color:${C.ink}">${escapeHtml(totalLabel(o))}</td>
        <td style="padding:12px 0;text-align:right;font:700 14px Arial,sans-serif;color:${C.ink};white-space:nowrap">${moneyCents(o.total)}</td></tr>
    </table>`
    + p(`Questions? Reply to this email or call <a href="tel:${LAB_PHONE_TEL}" style="color:${C.ink}">${LAB_PHONE}</a>.`, ';margin-top:16px')
    + `<p style="margin:16px 0 0;color:${C.ink};font:600 14px Arial,sans-serif">Precision Arches Lab</p>`;
  return shell('Order Confirmation', sub, inner, escapeHtml(LAB_ADDRESS));
}

function customerText(o) {
  return [
    `Dear ${o.contact.name},`, '',
    'Your order has been received and is under review.',
    'We will contact you if any clarification is required.', '',
    `Order Number: ${o.id}`, `Order Date: ${o.when.date}`, '',
    ...o.items.map((it, i) => `Case ${i + 1}${it.ref ? ' · Ref. ' + it.ref : ''}: ${customerCase(it)} — ${moneyCents(it.total)}`),
    `${totalLabel(o)}: ${moneyCents(o.total)}`, '',
    `Questions? Reply to this email or call ${LAB_PHONE}.`, '',
    'Precision Arches Lab',
    LAB_ADDRESS,
  ].join('\n');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'POST' });

  const ip = clientIp(req);
  if (isRateLimited(ip)) {
    return send(res, 429, { ok: false, error: 'Too many orders from this connection. Please try again in a few minutes.' }, { 'Retry-After': '600' });
  }

  let body;
  try { body = await readBody(req); } catch { return send(res, 400, { ok: false, error: 'Invalid request.' }); }

  // Honeypot: real visitors never fill this hidden field.
  if (clean(body.website, LIMITS.website)) return send(res, 400, { ok: false, error: 'Invalid submission.' });

  const c = body.contact && typeof body.contact === 'object' ? body.contact : {};
  const contact = {
    lab: clean(c.lab, LIMITS.lab),
    name: clean(c.name, LIMITS.name),
    email: clean(c.email, LIMITS.email).toLowerCase(),
    phone: clean(c.phone, LIMITS.phone),
    street: clean(c.street, LIMITS.street),
    city: clean(c.city, LIMITS.city),
    state: clean(c.state, LIMITS.state),
    zip: clean(c.zip, LIMITS.zip),
    notes: clean(c.notes, LIMITS.notes, true),
  };
  if (['name', 'email', 'phone', 'street', 'city', 'state', 'zip'].some((k) => !contact[k])) {
    return send(res, 400, { ok: false, error: 'Please complete all contact and shipping details.' });
  }
  if (!validEmail(contact.email)) return send(res, 400, { ok: false, error: 'Please enter a valid email address.' });

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) return send(res, 400, { ok: false, error: 'Your order is empty.' });
  if (rawItems.length > MAX_CASES) return send(res, 400, { ok: false, error: `Please send at most ${MAX_CASES} cases per order.` });
  const items = [];
  for (let i = 0; i < rawItems.length; i++) {
    const r = parseItem(rawItems[i], i);
    if (r.error) return send(res, 400, { ok: false, error: r.error });
    items.push(r.item);
  }

  // Payment details from checkout. While payments are mocked these are only shown in the email;
  // with real Stripe, the order is confirmed from the Stripe webhook instead.
  const p = body.payment && typeof body.payment === 'object' ? body.payment : null;
  const payment = p && typeof p.id === 'string' && /^pi_[A-Za-z0-9_]{6,64}$/.test(p.id)
    ? { id: p.id, card: `${clean(p.brand, 20) || 'Card'} •••• ${clean(p.last4, 4)}`, label: `${p.test ? 'TEST · ' : ''}${clean(p.brand, 20) || 'Card'} •••• ${clean(p.last4, 4)}` }
    : null;

  const order = {
    id: orderNumber(),
    when: submittedAt(),
    contact,
    items,
    total: items.reduce((a, it) => a + it.total, 0),
    payment,
  };

  const dryRun = process.env.SMTP_DRY_RUN === '1';
  // Trim stray spaces/quotes from pasted values. Gmail shows App Passwords as "abcd efgh ijkl mnop";
  // the spaces are only for display, so they are removed.
  const unquote = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();
  const user = unquote(process.env.GMAIL_USER) || (dryRun ? 'dry-run@example.com' : '');
  const pass = unquote(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, '');
  const millingTo = unquote(process.env.MAIL_TO_MILLING) || 'milling@precisionarcheslab.com';
  const billingTo = unquote(process.env.MAIL_TO_BILLING) || 'billing@precisionarcheslab.com';

  if (!dryRun && (!user || !pass)) {
    console.error('[order] email transport is not configured');
    return send(res, 500, { ok: false, error: 'Order email is not set up yet. Please contact us by phone.' });
  }

  const transporter = dryRun
    ? nodemailer.createTransport({ jsonTransport: true })
    : nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    });

  const who0 = contact.lab || contact.name; // business name, or the person's name for individuals
  const subjectCases = items.map((it) => `${it.count}× ${it.product}`).join(', ');
  const replyTo = `"${contact.name.replace(/"/g, '')}" <${contact.email}>`;
  const who = `| user=${user.replace(/^[^@]*/, (m) => m.slice(0, 2) + '…')} passLength=${pass.length} (App Passwords are 16 letters)`;

  // 1. Milling gets the Rx. Without it nothing can be made, so the order fails if this email fails.
  let preview = null;
  try {
    const info = await transporter.sendMail({
      from: `"PAL Orders" <${user}>`, to: millingTo, replyTo,
      subject: `New Rx ${order.id} — ${who0} — ${subjectCases}`,
      text: millingText(order), html: millingHtml(order),
    });
    if (dryRun) preview = { milling: info.message };
  } catch (err) {
    // Gmail's own reason (no secrets): e.g. "535-5.7.8 Username and Password not accepted" = wrong user/App Password,
    // "534-5.7.9 Application-specific password required" = the normal Gmail password was used instead of an App Password.
    console.error('[order] milling email failed:', mailError(err), who);
    return send(res, 502, { ok: false, error: 'We could not send your order. Please try again.' });
  }

  // 2. Billing gets the invoice details. The Rx is already with milling, so a failure here is only logged
  //    (retrying the whole order would send milling a duplicate).
  let billingSent = false;
  try {
    const info = await transporter.sendMail({
      from: `"PAL Orders" <${user}>`, to: billingTo, replyTo,
      subject: `Invoice ${order.id} — ${who0} — ${money(order.total)}`,
      text: billingText(order), html: billingHtml(order),
    });
    billingSent = true;
    if (dryRun) preview.billing = info.message;
  } catch (err) {
    console.error(`[order] billing email failed for ${order.id} (${money(order.total)}, ${who0}):`, mailError(err), who);
  }

  let ackSent = false;
  try {
    await transporter.sendMail({
      from: `"Precision Arches Lab" <${user}>`,
      to: contact.email,
      replyTo: user,
      subject: `Order Confirmation – ${order.id}`,
      text: customerText(order),
      html: customerHtml(order),
    });
    ackSent = true;
  } catch (err) {
    console.error('[order] confirmation email failed:', mailError(err));
  }

  return send(res, 200, {
    ok: true, order: order.id, total: order.total, ackSent, billingSent,
    ...(dryRun ? { dryRun: true, preview } : {}),
  });
};
