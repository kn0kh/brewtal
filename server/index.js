// BREWTAL server: static client + API proxy. Keys never leave this process.
import http from 'node:http';
import { readFile, readdir, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';
import * as espresso from './espresso.js';
import * as voice from './voice.js';
import * as ai from './ai.js';
import * as auth from './auth.js';
import * as telemetry from './telemetry.js';
import { usage as budgetUsage } from './budget.js';
import { restoreSeed } from './seed.js';
import { campaignList, campaignLevel, nextLevelId, buildLevel, generateMap } from './levels.js';

const PUBLIC = path.join(ROOT, 'public');
const LEVEL_DIR = path.join(ROOT, 'cache', 'levels');
const PORT = Number(env('PORT', '8013'));
const HOST = env('HOST', '127.0.0.1');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.wav': 'audio/wav', '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
};

// ---------- rate limiting (token bucket per ip+group) ----------
const LIMITS = { draw: [90, 60], tts: [60, 60], voice: [12, 60], speak: [60, 60], design: [6, 60], auth: [6, 600], events: [240, 60], read: [240, 60], score: [20, 60] };
const buckets = new Map();
function allow(ip, group) {
  const [cap, per] = LIMITS[group] || [120, 60];
  const k = ip + '|' + group;
  const now = Date.now();
  let b = buckets.get(k);
  if (!b) { b = { tokens: cap, t: now }; buckets.set(k, b); }
  b.tokens = Math.min(cap, b.tokens + ((now - b.t) / 1000) * (cap / per));
  b.t = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}
setInterval(() => { const cut = Date.now() - 3600_000; for (const [k, b] of buckets) if (b.t < cut) buckets.delete(k); }, 600_000).unref();

// ---------- helpers ----------
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(payload);
}
const ok = (res, body) => send(res, 200, body);
function fail(res, e) {
  const status = e?.status && e.status >= 400 && e.status < 600 ? e.status : 500;
  const msg = e?.expose || status < 500 ? e.message : status === 503 ? e.message : 'Server error';
  // Node's fetch says only "fetch failed"; the reason (ENOTFOUND, ECONNRESET, …) is in e.cause
  if (status >= 500) console.warn('[error]', e?.message, e?.cause ? `(${e.cause.code || e.cause.message || e.cause})` : '');
  send(res, status, { error: msg, code: e?.code });
}

async function readBody(req, limit, raw = false) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(c);
  }
  const buf = Buffer.concat(chunks);
  if (raw) return buf;
  if (!buf.length) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

// Behind a hosting proxy every request comes from the proxy, which would put all players in one
// rate-limit bucket. TRUST_PROXY says where the real address is: "cloudflare" (Render, Cloudflare
// Tunnel) reads CF-Connecting-IP; a number N takes the Nth address from the right of X-Forwarded-For.
// Unset (local play): the socket address. Never set it when the server is reachable without the proxy.
const TRUST_PROXY = env('TRUST_PROXY');
function clientIp(req) {
  if (TRUST_PROXY === 'cloudflare') {
    const ip = req.headers['cf-connecting-ip'];
    if (typeof ip === 'string' && ip.trim()) return ip.trim();
  } else if (/^[1-9]$/.test(TRUST_PROXY)) {
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length >= Number(TRUST_PROXY)) return hops[hops.length - Number(TRUST_PROXY)];
  }
  return req.socket.remoteAddress || 'unknown';
}

function bearer(req) {
  const h = req.headers.authorization || '';
  const who = h.startsWith('Bearer ') ? auth.verifyToken(h.slice(7)) : null;
  if (!who) return null;
  // demo-mode sessions stop counting once real Vonage 2FA is configured
  if (who.demo && auth.vonageConfigured()) return null;
  // the username must still belong to the phone / e-mail that verified this session
  if (!auth.ownsName(who.name, who.o)) return null;
  return who;
}

// generated levels live in memory + disk
const generated = new Map();
async function saveLevel(level) {
  generated.set(level.id, level);
  await mkdir(LEVEL_DIR, { recursive: true });
  await writeFile(path.join(LEVEL_DIR, level.id + '.json'), JSON.stringify(level));
}
async function loadLevel(id) {
  if (!/^[a-z0-9-]{2,40}$/i.test(id)) return null;
  const c = campaignLevel(id);
  if (c) return c;
  if (generated.has(id)) return generated.get(id);
  const f = path.join(LEVEL_DIR, id + '.json');
  if (existsSync(f)) {
    const l = JSON.parse(await readFile(f, 'utf8'));
    generated.set(id, l);
    return l;
  }
  return null;
}

// every level the AI designer has built, newest first, for the "Your AI levels" screen
async function listGenerated() {
  let files;
  try {
    files = (await readdir(LEVEL_DIR)).filter((f) => /^[a-z0-9-]{2,40}\.json$/i.test(f));
  } catch {
    return []; // nothing generated yet
  }
  const out = [];
  for (const f of files) {
    try {
      const l = await loadLevel(f.slice(0, -5));
      if (!l || campaignLevel(l.id)) continue;
      out.push({
        id: l.id,
        name: l.name,
        subtitle: l.subtitle || '',
        designer: l.designer || '',
        words: (l.vocab || []).map((w) => w.de),
        boss: !!l.roster?.d,
        created: l.created || Math.round((await stat(path.join(LEVEL_DIR, f))).mtimeMs),
      });
    } catch (e) {
      console.warn('[levels] skipping unreadable', f, e.message);
    }
  }
  return out.sort((a, b) => b.created - a.created);
}

function status() {
  return {
    espresso: espresso.espressoConfigured(),
    gemini: ai.geminiConfigured(),
    geminiModel: ai.geminiConfigured() ? ai.activeGeminiModel() : null,
    tavily: ai.tavilyConfigured(),
    gradium: voice.voiceConfigured(),
    clickhouse: telemetry.clickhouseConfigured(),
    clickhouseError: telemetry.lastClickhouseError(),
    vonage: auth.vonageConfigured(),
    espressoStats: espresso.stats,
    budget: budgetUsage(),
  };
}

// ---------- routes ----------
async function api(req, res, url) {
  const ip = clientIp(req);
  const p = url.pathname;
  const m = req.method;

  if (p === '/api/status' && m === 'GET') return ok(res, status());
  if (p === '/api/campaign' && m === 'GET') return ok(res, { levels: campaignList() });
  if (p === '/api/levels' && m === 'GET') {
    if (!allow(ip, 'read')) return fail(res, { status: 429, message: 'Slow down' });
    return ok(res, { levels: await listGenerated() });
  }

  let mm;
  if ((mm = p.match(/^\/api\/level\/([A-Za-z0-9-]{2,40})$/)) && m === 'GET') {
    if (!allow(ip, 'read')) return fail(res, { status: 429, message: 'Slow down' });
    const level = await loadLevel(mm[1]);
    if (!level) return fail(res, { status: 404, message: 'No such level' });
    return ok(res, { ...level, next: nextLevelId(level.id) });
  }

  if (p === '/api/level/generate' && m === 'POST') {
    if (!allow(ip, 'design')) return fail(res, { status: 429, message: 'The level designer needs a breather. Try again in a minute.' });
    const body = await readBody(req, 4096);
    const theme = String(body.theme || '').slice(0, 200);
    const boss = body.boss !== false;
    let level;
    if (ai.geminiConfigured()) {
      try {
        level = await ai.designLevel(theme, { boss });
      } catch (e) {
        console.warn('[design] Gemini failed, falling back:', e.message);
      }
    }
    if (!level) {
      // procedural fallback keeps the feature usable without Gemini
      const seed = [...theme].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 99) + Date.now() % 1000;
      const base = campaignLevel(boss ? 'e1m3' : 'e1m2');
      level = buildLevel({
        ...base,
        id: 'gen-' + Date.now().toString(36),
        name: (theme || 'Random Sector').slice(0, 40),
        subtitle: 'Procedural level (Gemini offline)',
        map: null,
        roster: Object.fromEntries(Object.entries(base.roster).map(([k, v]) => [k, { name: v.name, look: v.look, behavior: v.behavior === 'boss' ? 'caster' : v.behavior, toughness: 2, voice: v.voice, taunts: v.taunts, intro: v.intro }])),
        gen: { seed, w: 36, h: 36, rooms: 10, difficulty: 2, boss },
      });
      level.map = generateMap({ seed, w: 36, h: 36, rooms: 10, difficulty: 2, boss });
    }
    level.created = Date.now();
    await saveLevel(level);
    return ok(res, level);
  }

  if (p === '/api/draw' && m === 'GET') {
    if (!allow(ip, 'draw')) return fail(res, { status: 429, message: 'Too many drawings' });
    const q = (url.searchParams.get('q') || '').slice(0, 300);
    if (q.length < 3) return fail(res, { status: 400, message: 'q required' });
    const labels = url.searchParams.get('labels') === '1';
    const lang = (url.searchParams.get('lang') || '').replace(/[^A-Za-z-]/g, '').slice(0, 8) || undefined;
    // ?wait=N: answer 202 "pending" after N seconds instead of holding the connection for minutes;
    // the drawing keeps generating server-side and the client simply asks again.
    const waitS = Math.max(1, Math.min(280, Number(url.searchParams.get('wait')) || 280));
    try {
      const job = espresso.draw(q, { labels, language: lang });
      job.catch(() => {});
      const out = await Promise.race([job, new Promise((r) => setTimeout(() => r(null), waitS * 1000))]);
      if (!out) return send(res, 202, { status: 'pending', queued: espresso.stats.queued }, 'application/json; charset=utf-8', { 'Retry-After': '4' });
      return send(res, 200, out.svg, 'image/svg+xml', { 'Cache-Control': 'public, max-age=604800', 'X-Espresso-Cache': out.cached ? 'hit' : 'miss' });
    } catch (e) {
      return fail(res, { status: e.status || 502, message: e.message, code: e.code, expose: true });
    }
  }

  if (p === '/api/tts' && m === 'POST') {
    if (!allow(ip, 'tts')) return fail(res, { status: 429, message: 'Too much talking' });
    const body = await readBody(req, 4096);
    const wav = await voice.tts(body.text, body.voice, { temp: body.temp, pace: body.pace });
    return send(res, 200, wav, 'audio/wav', { 'Cache-Control': 'private, max-age=86400' });
  }

  if (p === '/api/trashtalk' && m === 'POST') {
    if (!allow(ip, 'voice')) return fail(res, { status: 429, message: 'Catch your breath first' });
    const wav = await readBody(req, 3_000_000, true);
    const level = await loadLevel(url.searchParams.get('level') || '');
    const bossDef = level?.roster?.d || { name: 'the boss', look: 'a monster' };
    let heard = '';
    if (voice.voiceConfigured()) heard = await voice.stt(wav, 'audio/wav', 'en');
    else heard = (url.searchParams.get('typed') || '').slice(0, 200);
    if (!heard) return ok(res, { heard: '', score: 0, reply: 'Speak up, barista! I cannot hear your whimpering.', emotion: 'smug' });
    let verdict;
    try {
      verdict = await ai.judgeTrashTalk(bossDef, heard);
    } catch (e) {
      console.warn('[trashtalk]', e.message);
      verdict = { score: 3, reply: 'Hah! Words cannot hurt chrome.', emotion: 'smug' };
    }
    return ok(res, { heard, ...verdict, score: Math.max(0, Math.min(10, Math.round(Number(verdict.score) || 0))), reply: String(verdict.reply || '').slice(0, 160) });
  }

  // learn mode: the player says a monster's word in German. Gradium transcribes it (German model,
  // with the level's vocabulary as gently boosted keywords); the client grades word and article.
  if (p === '/api/speak' && m === 'POST') {
    if (!allow(ip, 'speak')) return fail(res, { status: 429, message: 'Catch your breath first' });
    if (!voice.voiceConfigured()) return fail(res, { status: 503, message: 'Speech recognition is offline (GRADIUM_API_KEY not set). Press Enter to type the word instead.' });
    const wav = await readBody(req, 3_000_000, true);
    const level = await loadLevel(url.searchParams.get('level') || '');
    const words = [...(level?.vocab || []), ...(level?.bossVocab || [])].map((w) => w.de.split(' ').slice(1).join(' '));
    const heard = await voice.stt(wav, 'audio/wav', 'de', { keywords: [...new Set(words)] });
    return ok(res, { heard: heard.slice(0, 200) });
  }

  if (p === '/api/stt' && m === 'POST') {
    if (!allow(ip, 'voice')) return fail(res, { status: 429, message: 'Catch your breath first' });
    const wav = await readBody(req, 3_000_000, true);
    return ok(res, { text: await voice.stt(wav, 'audio/wav', 'en') });
  }

  if (p === '/api/events' && m === 'POST') {
    if (!allow(ip, 'events')) return fail(res, { status: 429, message: 'Too many events' });
    const body = await readBody(req, 256 * 1024);
    const n = await telemetry.ingest(body).catch((e) => { console.warn('[telemetry]', e.message); return 0; });
    return ok(res, { stored: n, backend: telemetry.backendName() });
  }
  if (p === '/api/heatmap' && m === 'GET') {
    if (!allow(ip, 'read')) return fail(res, { status: 429, message: 'Slow down' });
    return ok(res, { backend: telemetry.backendName(), cells: await telemetry.heatmap(url.searchParams.get('level') || '') });
  }
  if (p === '/api/leaderboard' && m === 'GET') {
    if (!allow(ip, 'read')) return fail(res, { status: 429, message: 'Slow down' });
    return ok(res, { backend: telemetry.backendName(), rows: await telemetry.leaderboard(url.searchParams.get('level') || '') });
  }
  if (p === '/api/dashboard' && m === 'GET') {
    if (!allow(ip, 'read')) return fail(res, { status: 429, message: 'Slow down' });
    return ok(res, await telemetry.dashboard());
  }
  if (p === '/api/score' && m === 'POST') {
    if (!allow(ip, 'score')) return fail(res, { status: 429, message: 'Slow down' });
    const who = bearer(req);
    if (!who) return fail(res, { status: 401, message: 'Verify your username with a one-time code (2FA) to sign the Hall of Fame.' });
    const body = await readBody(req, 4096);
    return ok(res, { saved: await telemetry.submitScore(body, who) });
  }

  if (p === '/api/auth/start' && m === 'POST') {
    if (!allow(ip, 'auth')) return fail(res, { status: 429, message: 'Too many verification attempts. Wait a few minutes.' });
    const body = await readBody(req, 2048);
    return ok(res, await auth.startVerification(body));
  }
  if (p === '/api/auth/check' && m === 'POST') {
    if (!allow(ip, 'auth')) return fail(res, { status: 429, message: 'Too many verification attempts. Wait a few minutes.' });
    const body = await readBody(req, 2048);
    return ok(res, await auth.checkVerification(body));
  }
  if (p === '/api/auth/me' && m === 'GET') {
    const who = bearer(req);
    return who ? ok(res, { name: who.name, demo: !!who.demo }) : fail(res, { status: 401, message: 'Not verified' });
  }
  return fail(res, { status: 404, message: 'Not found' });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/stats') rel = '/stats.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    const ext = path.extname(file);
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await readFile(file));
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return send(res, 400, 'Bad request', 'text/plain');
  }
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
    return await serveStatic(req, res, url);
  } catch (e) {
    return fail(res, e);
  }
});
server.requestTimeout = 330_000;
server.headersTimeout = 30_000;

await restoreSeed().catch((e) => console.warn('[seed] restore failed:', e.message));

server.listen(PORT, HOST, async () => {
  const s = status();
  console.log(`\n  BREWTAL running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}\n`);
  for (const [k, v] of Object.entries(s)) if (typeof v === 'boolean') console.log(`  ${v ? '✔' : '✘'} ${k}`);
  console.log('');
  telemetry.init().catch((e) => console.warn('[clickhouse] init failed:', e.message));
});

// Render's free tier puts a service to sleep after 15 minutes without traffic, and waking it takes about
// a minute. A request to our own public URL every 10 minutes counts as traffic and keeps the demo awake.
// Render sets RENDER_EXTERNAL_URL; elsewhere set KEEP_AWAKE_URL. KEEP_AWAKE=0 turns it off.
const SELF_URL = env('KEEP_AWAKE_URL') || env('RENDER_EXTERNAL_URL');
if (SELF_URL && env('KEEP_AWAKE', '1') !== '0') {
  console.log(`  keeping ${SELF_URL} awake (ping every 10 min)`);
  setInterval(() => {
    fetch(SELF_URL.replace(/\/$/, '') + '/api/status', { signal: AbortSignal.timeout(30_000) })
      .then((r) => r.arrayBuffer())
      .catch((e) => console.warn('[keep-awake]', e.message));
  }, 10 * 60_000);
}
