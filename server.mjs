/** Offline static server for dist/ plus frame-by-frame film export. Listens on localhost only. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportRoute } from './export.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const port = Number(process.env.PORT) || 5178;
const own = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };

async function body(req, limit = 20e6) {
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new Error('too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}

createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${port}`);
  try {
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (!own.has(req.headers.host) || (origin && !own.has(new URL(origin).host))) { res.writeHead(403).end(); return; }
      res.writeHead(200).end(await exportRoute(url, () => body(req), path.join(root, 'exports')));
      return;
    }
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(dist, rel);
    if (!file.startsWith(dist + path.sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (e) { res.writeHead(404).end(String(e.message || e)); }
}).listen(port, '127.0.0.1', () => console.log(`Aerodynamics Lab on http://localhost:${port}  (Ctrl+C to stop)`));
