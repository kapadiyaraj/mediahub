import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import './build.js';
import handle from '../netlify/functions/mediahub.js';
import { firebase, clientConfig } from '../lib/firebase.js';

const live = process.argv.includes('--live');
if (live) {
  try { process.loadEnvFile('.env'); }
  catch (error) {
    if (error.code !== 'ENOENT') { console.error('Could not read the project .env file.'); process.exit(1); }
  }
  process.env.MEDIAHUB_LOCAL = '0';
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST) {
    console.error('Start dev:live in a terminal without Firebase emulator host overrides.');
    process.exit(1);
  }
  try { clientConfig(); }
  catch {
    console.error('Set FIREBASE_WEB_API_KEY, FIREBASE_AUTH_DOMAIN and FIREBASE_APP_ID in .env for mediahub-35e06.');
    process.exit(1);
  }
  try { firebase(); }
  catch {
    console.error('Check the mediahub-35e06 service account in .env: use GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.');
    process.exit(1);
  }
} else {
  process.env.MEDIAHUB_LOCAL = '1';
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
}
const root = path.resolve('public');
const port = Number(process.env.PORT || (live ? 8889 : 8888));
const base = (live ? 'http://localhost:' : 'http://127.0.0.1:') + port;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, base);
    if (url.origin !== base) { res.writeHead(400).end(); return; }
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const request = new Request(url, { method: req.method, headers: req.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined });
      const response = await handle(request, { ip: req.socket.remoteAddress });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(root, '.' + relative);
    if (!file.startsWith(root + path.sep) || !['GET', 'HEAD'].includes(req.method) || !(await stat(file)).isFile()) {
      res.writeHead(404).end(); return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    res.end(req.method === 'HEAD' ? undefined : await readFile(file));
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
}).listen(port, '127.0.0.1', () => console.log('MediaHub ' + (live ? 'live library (mediahub-35e06)' : 'local library') + ': ' + base));
