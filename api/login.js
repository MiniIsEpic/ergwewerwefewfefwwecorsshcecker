import { makeCookie, passwordOk, send, readBody, guard } from './_auth.js';

export default guard(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  let body = {};
  try { body = JSON.parse(await readBody(req)); } catch {}
  if (!passwordOk(body.password)) {
    await new Promise((r) => setTimeout(r, 700)); // slow down guessing
    return send(res, 401, { error: 'Wrong password' });
  }
  send(res, 200, { ok: true }, { 'set-cookie': makeCookie() });
});
