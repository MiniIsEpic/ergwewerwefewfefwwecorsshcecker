import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const DAY = 86400;
const secret = () => process.env.SESSION_SECRET || process.env.APP_PASSWORD || '';
const sign = (v) => createHmac('sha256', secret()).update(v).digest('hex');
const hash = (x) => createHash('sha256').update(String(x)).digest();

export function passwordOk(p) {
  const real = process.env.APP_PASSWORD;
  if (!real) return false; // refuse everything until a password is configured
  return timingSafeEqual(hash(p ?? ''), hash(real));
}

export function makeCookie() {
  const exp = String(Date.now() + 30 * DAY * 1000);
  return `dbx_session=${exp}.${sign(exp)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${30 * DAY}`;
}

export const clearCookie = () =>
  'dbx_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0';

export function isAuthed(req) {
  if (!process.env.APP_PASSWORD) return false;
  const m = /(?:^|;\s*)dbx_session=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function send(res, status, obj, headers = {}) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(obj));
}

export async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}

export const query = (req) => new URL(req.url, 'http://localhost').searchParams;

// Loaded only when needed, so sign-in works even if the Blob library has a problem.
export const blob = () => import('@vercel/blob');

// Wraps a handler so any crash is reported as JSON with the real message.
export const guard = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: String((e && e.message) || e) });
    else res.destroy(e instanceof Error ? e : new Error(String(e))); // abort so a cut-off download isn't mistaken for a complete one
  }
};
