// Server Smart BARA untuk Coolify (pengganti hosting statis + serverless Vercel).
// - File statis: halaman *.html di root (juga tanpa .html), folder js/, css/, assets/.
// - /smart-asset[-project]/... : Smart Asset Monitor (api/smart-asset.js).
// - POST /api/budget-ai        : endpoint AI (server/budget-ai.mts), dulu edge function GOA.
// - GET  /api/health           : healthcheck Coolify.
// - /budget/...                : Aplikasi Budget 2027 (folder budget/), prefix /budget dipotong.
//                                Login lewat budget-gate.html (SSO).
// Env runtime: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, PORT (default 3000).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleBudgetAi } from './server/budget-ai.mts';

const require = createRequire(import.meta.url);
const smartAsset = require('./api/smart-asset.js');

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const STATIC_DIRS = new Set(['js', 'css', 'assets']);
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8'
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, body) {
  send(res, status, JSON.stringify(body), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

// Hanya file yang memang publik: *.html di root, dan isi js/ css/ assets/. Folder lain (data/, supabase/,
// server/, docs/, dll.) tidak pernah disajikan.
function resolveStaticPath(pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\0')) return null;
  let relative = path.posix.normalize(decoded).replace(/^\/+/, '');
  if (relative === '' || relative === '.') relative = 'index.html';
  if (relative.split('/').some(part => part.startsWith('.') || part === '..')) return null;

  const segments = relative.split('/');
  if (segments.length === 1) {
    if (!path.extname(relative)) relative += '.html';
    if (!relative.endsWith('.html')) return null;
  } else if (!STATIC_DIRS.has(segments[0])) {
    return null;
  }
  const absolute = path.resolve(ROOT, relative);
  return absolute.startsWith(ROOT + path.sep) ? absolute : null;
}

async function serveStatic(req, res, pathname) {
  const filePath = resolveStaticPath(pathname);
  if (!filePath) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const ext = path.extname(filePath).toLowerCase();
    // Semua file statis (HTML, JS, CSS, gambar) wajib divalidasi ulang ke server setiap dibuka.
    // File yang tidak berubah dijawab 304 (tanpa body) lewat ETag, jadi tetap ringan; file yang
    // berubah setelah deploy langsung terpakai tanpa bergantung pada ?v= manual di HTML.
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const cacheHeaders = { 'Cache-Control': 'no-cache', ETag: etag, 'Last-Modified': info.mtime.toUTCString() };
    if (req.headers['if-none-match'] === etag) return send(res, 304, undefined, cacheHeaders);
    const body = req.method === 'HEAD' ? undefined : await readFile(filePath);
    send(res, 200, body, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', ...cacheHeaders });
  } catch {
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Payload terlalu besar.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// ---- Aplikasi Budget 2027 (/budget/*) ----
// Kode Budget ada di budget/ (dulu repo AB, container terpisah) dan berjalan di proses yang sama.
// Prefix /budget dipotong sebelum diteruskan, jadi budget/server.js tetap melihat path /api/..., /index.html, dll.
const BUDGET_PREFIX = '/budget';
const handleBudget = require('./budget/server.js');

function routeToBudget(req, res) {
  // Header yang dulu diset proxy; dipakai Budget untuk cek origin SSO.
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  req.headers['x-bara-host'] = host;
  req.headers['x-forwarded-prefix'] = BUDGET_PREFIX;
  req.url = req.url.slice(BUDGET_PREFIX.length) || '/';
  return handleBudget(req, res);
}

async function proxyToWebHandler(req, res, handler) {
  const body = await readBody(req);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value);
  }
  const request = new Request(`http://internal${req.url}`, {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : body
  });
  const response = await handler(request);
  const responseHeaders = Object.fromEntries(response.headers.entries());
  send(res, response.status, Buffer.from(await response.arrayBuffer()), responseHeaders);
}

const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://internal');

    if (pathname === BUDGET_PREFIX) {
      // Path relatif di halaman Budget butuh garis miring penutup.
      const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      return send(res, 308, '', { Location: `${BUDGET_PREFIX}/${query}` });
    }
    if (pathname.startsWith(`${BUDGET_PREFIX}/`)) return routeToBudget(req, res);
    if (pathname === '/api/health') return sendJson(res, 200, { ok: true });
    if (pathname === '/api/budget-ai') return await proxyToWebHandler(req, res, handleBudgetAi);
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });

    const assetMatch = pathname.match(/^\/smart-asset(?:-project)?(?:\/(.*))?$/);
    if (assetMatch) {
      req.url = `/api/smart-asset?path=${encodeURIComponent(assetMatch[1] || 'index.html')}`;
      return smartAsset(req, res);
    }

    if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, 'Method not allowed');
    // /rekonsil dan /rekonsil.html sama-sama dilayani tanpa redirect: kode frontend memakai
    // link "*.html" dan mengecek pathname.endsWith('/login.html').
    return await serveStatic(req, res, pathname);
  } catch (error) {
    console.error('[server]', error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'Terjadi kesalahan server.' });
    else res.end();
  }
});

// Samakan dengan idle timeout Traefik agar tidak 502 pada koneksi keep-alive basi (dulu di server Budget).
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.listen(PORT, '0.0.0.0', () => console.log(`Smart BARA berjalan di http://127.0.0.1:${PORT}`));
