import { isAuthed, send, readBody, query, blob, guard } from './_auth.js';

const ID = /^[a-zA-Z0-9-]{8,64}$/;
const VER = /^[a-z0-9]{6,32}$/;
const pad = (n) => String(n).padStart(5, '0');
const chunkPath = (id, ver, n) => `data/${id}/${ver}/${pad(n)}.txt`;

async function readMeta(B, id) {
  const r = await B.get(`meta/${id}.json`, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  try {
    return JSON.parse(await new Response(r.stream).text());
  } catch {
    return null;
  }
}

async function listData(B, id) {
  let out = [];
  let cursor;
  let more = true;
  while (more) {
    const page = await B.list({ prefix: `data/${id}/`, cursor, limit: 1000 });
    out = out.concat(page.blobs);
    more = page.hasMore;
    cursor = page.cursor;
  }
  return out;
}

// PUT: upload one chunk (a few MB of newline-separated emails) of a new version.
async function putChunk(req, res, B) {
  const q = query(req);
  const id = q.get('id') || '';
  const ver = q.get('ver') || '';
  const n = Number(q.get('n'));
  if (!ID.test(id) || !VER.test(ver) || !Number.isInteger(n) || n < 0 || n > 20000) {
    return send(res, 400, { error: 'Bad request' });
  }
  const text = await readBody(req);
  if (text.length > 4_000_000) return send(res, 413, { error: 'Chunk too large' });
  await B.put(chunkPath(id, ver, n), text, {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'text/plain; charset=utf-8',
  });
  send(res, 200, { ok: true });
}

// POST: create/rename a database, or finish an upload (body has ver + chunks + count).
async function saveMeta(req, res, B) {
  const id = query(req).get('id') || '';
  if (!ID.test(id)) return send(res, 400, { error: 'Bad request' });
  let body = {};
  try { body = JSON.parse(await readBody(req)); } catch {}

  const existing = await readMeta(B, id);
  const meta = {
    id,
    name: String(body.name ?? existing?.name ?? 'Database').slice(0, 200),
    count: existing?.count ?? 0,
    chunks: existing?.chunks ?? 0,
    v: existing?.v ?? null,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (body.chunks !== undefined) {
    const chunks = Number(body.chunks);
    const count = Number(body.count);
    if (!VER.test(String(body.ver)) || !Number.isInteger(chunks) || chunks < 1 || chunks > 20001 || !Number.isInteger(count) || count < 0) {
      return send(res, 400, { error: 'Bad request' });
    }
    meta.v = String(body.ver);
    meta.chunks = chunks;
    meta.count = count;
  } else if (!existing) {
    return send(res, 404, { error: 'Unknown database' });
  }

  await B.put(`meta/${id}.json`, JSON.stringify(meta), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
  });

  // After a finished upload, drop every older version's chunks.
  if (body.chunks !== undefined) {
    const keep = `data/${id}/${meta.v}/`;
    const stale = (await listData(B, id)).filter((b) => !b.pathname.startsWith(keep)).map((b) => b.pathname);
    if (stale.length) await B.del(stale);
  }
  send(res, 200, meta);
}

// GET: stream a database back as newline-separated emails.
async function download(req, res, B) {
  const id = query(req).get('id') || '';
  if (!ID.test(id)) return send(res, 400, { error: 'Bad request' });
  const meta = await readMeta(B, id);
  if (!meta || !meta.v) return send(res, 404, { error: 'Not found' });

  // Fetch the first chunk before sending headers so a missing file is a clean error.
  const first = meta.chunks > 0 ? await B.get(chunkPath(id, meta.v, 0), { access: 'private' }) : null;
  if (meta.chunks > 0 && (!first || first.statusCode !== 200)) return send(res, 500, { error: 'Missing data chunk 0' });

  res.statusCode = 200;
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.setHeader('cache-control', 'private, no-store');
  res.setHeader('x-content-type-options', 'nosniff');

  for (let i = 0; i < meta.chunks; i++) {
    const r = i === 0 ? first : await B.get(chunkPath(id, meta.v, i), { access: 'private' });
    if (!r || r.statusCode !== 200) throw new Error('Missing data chunk ' + i);
    if (i > 0) res.write('\n');
    const reader = r.stream.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((ok) => res.once('drain', ok));
    }
  }
  res.end();
}

// DELETE: remove a database and all of its chunks.
async function remove(req, res, B) {
  const id = query(req).get('id') || '';
  if (!ID.test(id)) return send(res, 400, { error: 'Bad request' });
  const files = (await listData(B, id)).map((b) => b.pathname);
  await B.del([`meta/${id}.json`, ...files]);
  send(res, 200, { ok: true });
}

export default guard(async (req, res) => {
  if (!isAuthed(req)) return send(res, 401, { error: 'Not signed in' });
  const B = await blob();
  switch (req.method) {
    case 'PUT': return putChunk(req, res, B);
    case 'POST': return saveMeta(req, res, B);
    case 'GET': return download(req, res, B);
    case 'DELETE': return remove(req, res, B);
    default: return send(res, 405, { error: 'Method not allowed' });
  }
});
