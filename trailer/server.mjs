// Trailer capture server: proxies the running BREWTAL server and adds a frame sink.
//
// The page is loaded from this origin, so the game's own CSP ('self') lets the trailer
// director (served under /__trailer/) run and POST every rendered frame and the final
// soundtrack back here, where they are written to disk for ffmpeg.
//
//   node trailer/server.mjs                         starts its own game server on :8032
//   GAME=http://127.0.0.1:8013 node trailer/server.mjs   uses one that is already running
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let GAME = process.env.GAME ? new URL(process.env.GAME) : null;
if (!GAME) {
  const port = Number(process.env.GAME_PORT || 8032);
  GAME = new URL(`http://127.0.0.1:${port}`);
  const child = spawn(process.execPath, [path.join(HERE, '..', 'server', 'index.js')], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'inherit', 'inherit'] });
  const stop = () => { try { child.kill(); } catch {} };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stop(); process.exit(0); });
  child.on('exit', (code) => console.log('[trailer] game server exited', code));
}
const PORT = Number(process.env.PORT || 8031);
const OUT = path.resolve(process.env.OUT || path.join(HERE, 'out'));
const FRAMES = path.join(OUT, 'frames');
const WEB = path.join(HERE, 'web');
mkdirSync(FRAMES, { recursive: true });

const TYPES = { '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.html': 'text/html; charset=utf-8' };

function readBody(req, limit = 64 << 20) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Raw RGBA frames stream straight into ffmpeg: no image encoding in the page, which a
// background tab throttles to about one frame a second.
let ff = null;
function rawBegin(url) {
  const w = Number(url.searchParams.get('w')) || 1920, h = Number(url.searchParams.get('h')) || 1080, fps = Number(url.searchParams.get('fps')) || 30;
  if (ff) try { ff.stdin.destroy(); ff.kill(); } catch {}
  const file = path.join(OUT, 'video.mp4');
  ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-tune', 'film', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  ff.done = new Promise((r) => ff.on('exit', r));
}

async function trailerRoute(req, res, url) {
  const p = url.pathname.slice('/__trailer/'.length);
  if (req.method === 'POST' && p === 'raw') {
    if (!ff) { res.writeHead(409).end('raw-begin first'); return; }
    req.pipe(ff.stdin, { end: false });
    req.on('end', () => res.writeHead(204).end());
    return;
  }
  if (req.method === 'POST' && p === 'raw-begin') { await readBody(req); rawBegin(url); res.writeHead(204).end(); return; }
  if (req.method === 'POST' && p === 'raw-end') {
    await readBody(req);
    const f = ff;
    ff = null;
    if (f) { f.stdin.end(); const code = await f.done; res.writeHead(code === 0 ? 204 : 500).end(); } else res.writeHead(409).end();
    return;
  }
  if (req.method === 'GET') {
    const file = path.join(WEB, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(WEB) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(res);
    return;
  }
  if (req.method !== 'POST') { res.writeHead(405).end(); return; }
  const body = await readBody(req);
  if (p === 'reset') {
    rmSync(FRAMES, { recursive: true, force: true });
    mkdirSync(FRAMES, { recursive: true });
  } else if (p === 'frame') {
    const n = Number(url.searchParams.get('n'));
    if (!Number.isInteger(n) || n < 0 || n > 99999) { res.writeHead(400).end(); return; }
    writeFileSync(path.join(FRAMES, `f${String(n).padStart(5, '0')}.jpg`), body);
  } else if (p === 'audio') {
    const name = (url.searchParams.get('name') || 'score').replace(/[^a-z0-9_-]/gi, '');
    writeFileSync(path.join(OUT, name + '.wav'), body);
  } else if (p === 'log') {
    const line = body.toString('utf8').slice(0, 4000);
    appendFileSync(path.join(OUT, 'capture.log'), new Date().toISOString().slice(11, 19) + ' ' + line + '\n');
  } else if (p === 'still') {
    const name = (url.searchParams.get('name') || 'still').replace(/[^a-z0-9_-]/gi, '');
    writeFileSync(path.join(OUT, name + '.jpg'), body);
  } else { res.writeHead(404).end(); return; }
  res.writeHead(204).end();
}

function proxy(req, res) {
  const headers = { ...req.headers, host: GAME.host };
  delete headers.origin;
  delete headers.referer;
  const up = http.request({ host: GAME.hostname, port: GAME.port, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('game server unreachable: ' + e.message); });
  req.pipe(up);
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/__trailer/')) {
    trailerRoute(req, res, url).catch((e) => { if (!res.headersSent) res.writeHead(500); res.end(String(e.message)); });
    return;
  }
  proxy(req, res);
}).listen(PORT, '127.0.0.1', () => console.log(`[trailer] http://localhost:${PORT}/?dev=1  ->  ${GAME.href}  frames: ${FRAMES}`));
