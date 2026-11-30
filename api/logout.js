import { clearCookie, send, guard } from './_auth.js';

export default guard(async (req, res) => {
  send(res, 200, { ok: true }, { 'set-cookie': clearCookie() });
});
