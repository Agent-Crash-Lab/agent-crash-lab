import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
const root = fileURLToPath(new URL('./dist/', import.meta.url));
const port = Number(process.env.PORT || 5173);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mp4': 'video/mp4' };

// Native video players request byte ranges when starting and seeking.
async function serveVideo(req, res, file) {
  const {size} = await stat(file);
  const headers = {'Content-Type': types['.mp4'], 'Accept-Ranges':'bytes', 'Cache-Control':'no-cache'};
  let start = 0, end = size - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      if (match[1] && match[2]) end = Math.min(Number(match[2]), end);
    }
    if (!match || (!match[1] && !match[2]) || start > end || start >= size) {
      res.writeHead(416, {...headers, 'Content-Range':`bytes */${size}`});
      res.end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(range ? 206 : 200, {...headers, 'Content-Length':end - start + 1});
  if (req.method === 'HEAD' || !size) { res.end(); return; }
  // Closing the player mid-stream closes the file descriptor as well.
  await pipeline(createReadStream(file, {start, end}), res);
}
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.startsWith('/api/')) {
      const upstream = new URL(process.env.MCP_API_URL || 'http://127.0.0.1:8081');
      const proxy = http.request({ hostname: upstream.hostname, port: upstream.port || 80,
        path: req.url, method: req.method, headers: {
          'content-type': 'application/json', accept: 'application/json',
          ...(req.headers.authorization ? {authorization: req.headers.authorization} : {})
        } }, response => { res.writeHead(response.statusCode, {'Content-Type':'application/json', 'Cache-Control':'no-store'}); response.pipe(res); });
      proxy.setTimeout(185000, () => proxy.destroy());
      proxy.on('error', () => { if (!res.headersSent) res.writeHead(502, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:{code:'MCP_UNAVAILABLE',message:'MCP 서버 연결을 확인해 주세요.'}})); });
      req.on('aborted', () => proxy.destroy());
      req.pipe(proxy); return;
    }
    const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (!file.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)) { res.writeHead(403); res.end('Forbidden'); return; }
    if (extname(file) === '.mp4') { await serveVideo(req, res, file); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data);
  } catch { if (!res.headersSent) { res.writeHead(404); res.end('Not found'); } }
});
server.listen(port, '127.0.0.1', () => console.log(`Local: http://localhost:${server.address().port}`));
