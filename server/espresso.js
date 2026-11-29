// F13 Espresso API client: words in, one SVG out.
// - content-addressed disk cache (prompt+options -> svg)
// - in-flight de-duplication
// - a small queue that respects the 2 req/s per-email limit and retries 429/502/504
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';
import { spend } from './budget.js';

const BASE = 'https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1';
const CACHE_DIR = path.join(ROOT, 'cache', 'espresso');
const MAX_CONCURRENT = 2;
const MIN_GAP_MS = 600; // never start more than ~2 requests per second

const inflight = new Map();
const queue = [];
let running = 0;
let lastStart = 0;
export const stats = { requests: 0, cacheHits: 0, failures: 0, queued: 0 };

export function espressoConfigured() {
  return Boolean(env('ESPRESSO_API_KEY'));
}

function keyFor(request, opts) {
  const norm = JSON.stringify({ r: request.trim().toLowerCase(), l: !!opts.labels, g: opts.language || 'en', p: !!opts.photo });
  return createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

export async function cachedSvg(request, opts = {}) {
  const file = path.join(CACHE_DIR, keyFor(request, opts) + '.svg');
  if (existsSync(file)) return readFile(file, 'utf8');
  return null;
}

export class EspressoError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Draw a picture. Resolves to { svg, png? (base64), cached } */
export async function draw(request, opts = {}) {
  if (typeof request !== 'string' || !request.trim()) throw new EspressoError(400, 'bad_request', 'empty request');
  request = request.trim().slice(0, 600);
  const k = keyFor(request, opts);
  const svgFile = path.join(CACHE_DIR, k + '.svg');
  const pngFile = path.join(CACHE_DIR, k + '.png');
  if (existsSync(svgFile)) {
    stats.cacheHits++;
    const svg = await readFile(svgFile, 'utf8');
    let png = null;
    if (opts.photo && existsSync(pngFile)) png = (await readFile(pngFile)).toString('base64');
    return { svg, png, cached: true };
  }
  if (inflight.has(k)) return inflight.get(k);
  if (espressoConfigured()) {
    try {
      spend('espresso');
    } catch (e) {
      throw new EspressoError(429, e.code, e.message);
    }
  }
  const p = enqueue(() => callApi(request, opts))
    .then(async (res) => {
      await mkdir(CACHE_DIR, { recursive: true });
      const tmp = svgFile + '.' + process.pid + '.tmp';
      await writeFile(tmp, res.svg);
      await rename(tmp, svgFile);
      if (res.png) await writeFile(pngFile, Buffer.from(res.png, 'base64'));
      // keep a human-readable index of what each cache file is
      await writeFile(path.join(CACHE_DIR, k + '.txt'), request + '\n' + JSON.stringify(opts) + '\n');
      return { ...res, cached: false };
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject, tries: 0 });
    stats.queued = queue.length;
    pump();
  });
}

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const wait = lastStart + MIN_GAP_MS - Date.now();
    if (wait > 0) {
      setTimeout(pump, wait);
      return;
    }
    const job = queue.shift();
    stats.queued = queue.length;
    running++;
    lastStart = Date.now();
    job.fn()
      .then(job.resolve, (err) => {
        const retryable = err instanceof EspressoError && [429, 502, 503, 504].includes(err.status);
        console.warn(`[espresso] ${err.status || ''} ${err.code || ''} (try ${job.tries + 1}) ${err.message.slice(0, 120)}`);
        if (retryable && job.tries < 5) {
          job.tries++;
          // exponential backoff: 5s, 10s, 20s, 40s, 60s (+ jitter) so a struggling service can recover
          const delay = err.retryAfter ? err.retryAfter * 1000 : Math.min(60_000, 5000 * 2 ** (job.tries - 1)) + Math.random() * 2000;
          setTimeout(() => {
            queue.unshift(job);
            pump();
          }, delay);
        } else {
          stats.failures++;
          job.reject(err);
        }
      })
      .finally(() => {
        running--;
        pump();
      });
  }
}

async function callApi(request, opts) {
  const key = env('ESPRESSO_API_KEY');
  if (!key) throw new EspressoError(503, 'not_configured', 'ESPRESSO_API_KEY is not set');
  stats.requests++;
  const body = { model: 'espresso', messages: [{ role: 'user', content: request }] };
  if (opts.labels) body.labels = true;
  if (opts.language) body.language = opts.language;
  if (opts.photo) body.photo = true;
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(BASE + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(300_000),
    });
  } catch (e) {
    throw new EspressoError(504, 'timeout', 'Espresso request failed: ' + e.message);
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new EspressoError(502, 'bad_response', 'Espresso returned non-JSON (' + res.status + ')');
  }
  if (!res.ok) {
    const err = new EspressoError(res.status, json?.error?.code || 'error', json?.error?.message || 'Espresso error ' + res.status);
    const ra = Number(res.headers.get('retry-after'));
    if (ra) err.retryAfter = ra;
    throw err;
  }
  const svg = json?.choices?.[0]?.message?.content || '';
  if (!svg.includes('<svg')) throw new EspressoError(502, 'generation_failed', 'no SVG in response');
  console.log(`[espresso] ${((Date.now() - t0) / 1000).toFixed(1)}s  "${request.slice(0, 70)}"`);
  return { svg, png: json?.generated_image?.image?.b64_json || null };
}

export async function listModels() {
  const res = await fetch(BASE + '/models', { headers: { Authorization: `Bearer ${env('ESPRESSO_API_KEY')}` } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
