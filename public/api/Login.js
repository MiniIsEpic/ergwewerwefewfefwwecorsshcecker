import { makeCookie, passwordOk, json } from './_auth.js';

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch {}
  if (!passwordOk(body.password)) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return json({ error: 'Wrong password' }, 401);
  }
  return json({ ok: true }, 200, { 'set-cookie': makeCookie() });
}
