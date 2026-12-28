/**
 * Precision Arches Lab — pre-launch lock (Vercel Routing Middleware).
 *
 * Runs before every request. Until launch the public sees soon.html, and orders and uploads are
 * refused. The team signs in at /team and then sees the whole site at its normal addresses.
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   TEAM_PASSWORD  password for /team, at least 12 characters. Changing it signs everyone out.
 *   SITE_LIVE      set to "true" on launch day to open the site to everyone.
 *
 * Fails closed: with neither variable set, the site stays locked and nobody can sign in.
 */

import { next, rewrite } from '@vercel/functions';

const COOKIE = '__Host-pal_team';
const DAYS = 30;
const MIN_PASSWORD = 12;

// The only files the public can open while the site is locked. Everything else is refused.
const PUBLIC = new Set([
  '/soon.html', '/team.html', '/privacy.html', '/robots.txt', '/sitemap.xml', '/favicon.ico',
  '/img/logo-light.webp', '/img/logo-dark.webp', '/img/hero-tibar.webp', '/img/og-image.jpg',
  '/media/hero.webm', '/media/hero.mp4', '/media/hero-dark.webm', '/media/hero-dark.mp4',
  '/img/favicon-32.png', '/img/favicon-dark-32.png', '/img/icon-192.png', '/img/apple-touch-icon.png',
]);

// Pages still waiting for details. Only the team can open them, even after SITE_LIVE is "true".
// When a page is finished: fill in every <mark>, remove its draft note and noindex tag, then remove it here.
const DRAFTS = new Set(['/shipping.html', '/warranty.html', '/terms.html', '/support.html']);

const PRIVATE = { 'Cache-Control': 'private, no-cache', 'X-Robots-Tag': 'noindex' };
const NO_STORE = { 'Cache-Control': 'no-store' };

const enc = new TextEncoder();

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Compares two equal-length hex digests without stopping at the first difference.
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cookieValue(request) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}

async function isTeam(request, password) {
  const [expires, signature] = cookieValue(request).split('.');
  if (!/^\d{1,15}$/.test(expires || '') || !signature || Number(expires) < Date.now()) return false;
  return same(signature, await hmac(password, `team:${expires}`));
}

function isDraft(path) {
  let plain = path;
  try { plain = decodeURIComponent(path); } catch { /* keep the raw path */ }
  return DRAFTS.has(plain.replace(/\/+/g, '/').toLowerCase());
}

function toHome() {
  // Temporary, so search engines keep the real addresses for launch.
  return new Response(null, { status: 302, headers: { Location: '/', ...NO_STORE } });
}

function redirect(path, headers) {
  return new Response(null, { status: 303, headers: { Location: path, ...NO_STORE, ...headers } });
}

async function signIn(request, password) {
  if (!password) return redirect('/team?e=setup');
  let given = '';
  try { given = String((await request.formData()).get('password') || ''); } catch { /* not a form */ }
  if (!same(await hmac(password, `try:${given}`), await hmac(password, `try:${password}`))) {
    await new Promise((resolve) => setTimeout(resolve, 1000)); // slows down guessing
    return redirect('/team?e=wrong');
  }
  const expires = String(Date.now() + DAYS * 864e5);
  const value = `${expires}.${await hmac(password, `team:${expires}`)}`;
  return redirect('/', { 'Set-Cookie': `${COOKIE}=${value}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax` });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  const setting = process.env.TEAM_PASSWORD || '';
  const password = setting.length >= MIN_PASSWORD ? setting : '';

  if (process.env.SITE_LIVE === 'true' && path !== '/team') {
    if (path === '/team.html' || path === '/soon.html') return redirect('/');
    if (!isDraft(path)) return next();
    return password && await isTeam(request, password) ? next({ headers: PRIVATE }) : toHome();
  }

  if (path === '/team') {
    if (request.method === 'POST') return signIn(request, password);
    if (url.searchParams.has('out')) {
      return redirect('/', { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
    }
    return rewrite(new URL('/team.html', url), { headers: PRIVATE });
  }

  if (password && await isTeam(request, password)) return next({ headers: PRIVATE });

  if (path === '/api' || path.startsWith('/api/')) {
    return Response.json({ ok: false, error: 'Ordering is not open yet.' }, { status: 503, headers: NO_STORE });
  }
  if (path === '/' || path === '/index.html') {
    return rewrite(new URL('/soon.html', url), { headers: NO_STORE });
  }
  return PUBLIC.has(path) ? next() : toHome();
}
