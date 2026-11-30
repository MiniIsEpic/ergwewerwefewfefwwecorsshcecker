import { isAuthed, send, blob, guard } from './_auth.js';

// Lists every saved database (metadata only).
export default guard(async (req, res) => {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  if (!isAuthed(req)) return send(res, 401, { error: 'Not signed in' });

  const { list, get } = await blob();
  const dbs = [];
  let cursor;
  let more = true;
  while (more) {
    const page = await list({ prefix: 'meta/', cursor, limit: 1000 });
    for (const b of page.blobs) {
      const r = await get(b.pathname, { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200) continue;
      try {
        dbs.push(JSON.parse(await new Response(r.stream).text()));
      } catch {}
    }
    more = page.hasMore;
    cursor = page.cursor;
  }
  dbs.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  send(res, 200, { dbs });
});
