// Kleiner Server nur fuer diesen Rechner. Die Kamera geht im Browser nur ueber localhost oder https.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const wurzel = import.meta.dirname;
const typ = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.jpg': 'image/jpeg' };
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const datei = path.join(wurzel, p === '/' ? 'index.html' : p);
  if (!datei.startsWith(wurzel + path.sep) || !fs.existsSync(datei) || !fs.statSync(datei).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': typ[path.extname(datei)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(datei).pipe(res);
}).listen(8137, '127.0.0.1', () => console.log('http://localhost:8137'));
