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

export function isAuthed(request) {
  if (!process.env.APP_PASSWORD) return false;
  const m = /(?:^|;\s*)dbx_session=([^;]+)/.exec(request.headers.get('cookie') || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

export const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
