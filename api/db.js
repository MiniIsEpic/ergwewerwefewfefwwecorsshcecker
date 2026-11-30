import { put, get, list, del } from '@vercel/blob';
import { isAuthed, json } from './_auth.js';

const ID = /^[a-zA-Z0-9-]{8,64}$/;
const VER = /^[a-z0-9]{6,32}$/;
const pad = (n) => String(n).padStart(5, '0');
const params = (request) => new URL(request.url).searchParams;
const chunkPath = (id, ver, n) => `data/${id}/${ver}/${pad(n)}.txt`;

async function readMeta(id) {
  const r = await get(`meta/${id}.json`, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  try {
    return JSON.parse(await new Response(r.stream).text());
  } catch {
    return null;
  }
}

async function listData(id) {
  let out = [];
  let cursor;
  let more = true;
  while (more) {
    const page = await list({ prefix: `data/${id}/`, cursor, limit: 1000 });
    out = out.concat(page.blobs);
    more = page.hasMore;
    cursor = page.cursor;
  }
  return out;
}

// Upload one chunk (a few MB of newline-separated emails) of a new version.
export async function PUT(request) {
  if (!isAuthed(request)) return json({ error: 'Not signed in' }, 401);
  const q = params(request);
  const id = q.get('id') || '';
  const ver = q.get('ver') || '';
  const n = Number(q.get('n'));
  if (!ID.test(id) || !VER.test(ver) || !Number.isInteger(n) || n < 0 || n > 20000) {
    return json({ error: 'Bad request' }, 400);
  }
  const text = await request.text();
  if (text.length > 4_000_000) return json({ error: 'Chunk too large' }, 413);
  await put(chunkPath(id, ver, n), text, {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'text/plain; charset=utf-8',
  });
  return json({ ok: true });
}

// Create/rename a database, or finish an upload (body has ver + chunks + count).
export async function POST(request) {
  if (!isAuthed(request)) return json({ error: 'Not signed in' }, 401);
  const id = params(request).get('id') || '';
  if (!ID.test(id)) return json({ error: 'Bad request' }, 400);
  let body = {};
  try { body = await request.json(); } catch {}

  const existing = await readMeta(id);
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
      return json({ error: 'Bad request' }, 400);
    }
    meta.v = String(body.ver);
    meta.chunks = chunks;
    meta.count = count;
  } else if (!existing) {
    return json({ error: 'Unknown database' }, 404);
  }

  await put(`meta/${id}.json`, JSON.stringify(meta), {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'application/json',
  });

  // After a finished upload, drop every older version's chunks.
  if (body.chunks !== undefined) {
    const keep = `data/${id}/${meta.v}/`;
    const stale = (await listData(id)).filter((b) => !b.pathname.startsWith(keep)).map((b) => b.pathname);
    if (stale.length) await del(stale);
  }
  return json(meta);
}

// Stream a database back as newline-separated emails.
export async function GET(request) {
  if (!isAuthed(request)) return json({ error: 'Not signed in' }, 401);
  const id = params(request).get('id') || '';
  if (!ID.test(id)) return json({ error: 'Bad request' }, 400);
  const meta = await readMeta(id);
  if (!meta || !meta.v) return json({ error: 'Not found' }, 404);

  const total = meta.chunks;
  const enc = new TextEncoder();
  let i = 0;
  let reader = null;

  const stream = new ReadableStream({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (i >= total) { controller.close(); return; }
          const r = await get(chunkPath(id, meta.v, i), { access: 'private' });
          if (!r || r.statusCode !== 200) { controller.error(new Error('Missing chunk ' + i)); return; }
          if (i > 0) controller.enqueue(enc.encode('\n'));
          i++;
          reader = r.stream.getReader();
        }
        const { value, done } = await reader.read();
        if (done) { reader = null; continue; }
        controller.enqueue(value);
        return;
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

export async function DELETE(request) {
  if (!isAuthed(request)) return json({ error: 'Not signed in' }, 401);
  const id = params(request).get('id') || '';
  if (!ID.test(id)) return json({ error: 'Bad request' }, 400);
  const files = (await listData(id)).map((b) => b.pathname);
  await del([`meta/${id}.json`, ...files]);
  return json({ ok: true });
}
