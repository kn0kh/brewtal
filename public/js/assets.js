// Turns Espresso drawings (SVG) into game sprites.
// fetch /api/draw -> rasterise on a canvas -> flood-fill the paper-white background to transparent
// -> auto-crop -> texture. A procedural placeholder stands in until the drawing arrives.
import { makeCanvas, canvasToTex } from './engine.js';

const MAX_PARALLEL = 4;

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class Assets {
  constructor() {
    this.handles = new Map();
    this.queue = [];
    this.active = 0;
    this.total = 0;
    this.done = 0;
    this.failed = 0;
    this.listeners = new Set();
    this.log = [];
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(h) {
    for (const fn of this.listeners) fn(h, this);
  }

  /** Request a sprite. kind: enemy | item | prop | poster | weapon | face */
  get(prompt, kind = 'item', opts = {}) {
    const key = kind + '|' + prompt;
    if (this.handles.has(key)) return this.handles.get(key);
    const h = {
      prompt, kind, key,
      ready: false, failed: false,
      canvas: placeholder(prompt, kind),
      tex: null,
      listeners: [],
      started: 0,
      ms: 0,
    };
    h.tex = canvasToTex(h.canvas);
    this.handles.set(key, h);
    this.total++;
    this.queue.push({ h, opts });
    this.pump();
    return h;
  }

  progress() {
    return { total: this.total, done: this.done, failed: this.failed, pending: this.total - this.done - this.failed };
  }

  pump() {
    while (this.active < MAX_PARALLEL && this.queue.length) {
      const { h, opts } = this.queue.shift();
      this.active++;
      h.started = performance.now();
      this.load(h, opts)
        .then(() => { this.done++; })
        .catch((e) => {
          h.failed = true;
          h.error = e.message;
          this.failed++;
          console.warn('[espresso] failed:', h.prompt, e.message);
        })
        .finally(() => {
          h.ms = performance.now() - h.started;
          this.active--;
          this.emit(h);
          for (const fn of h.listeners) fn(h);
          this.pump();
        });
    }
  }

  async load(h, opts) {
    const url = '/api/draw?wait=20&q=' + encodeURIComponent(h.prompt) + (opts.labels ? '&labels=1' : '');
    const deadline = performance.now() + 15 * 60_000;
    let res, failures = 0;
    for (;;) {
      try {
        res = await fetch(url);
      } catch (e) {
        res = null; // network hiccup: retry
      }
      if (res && res.status === 200) break;
      if (res && res.status !== 202) {
        let msg = res.status + '';
        try { msg = (await res.json()).error || msg; } catch {}
        // generation_failed / timeout / rate limit are worth another try
        if (![429, 502, 503, 504].includes(res.status) || ++failures > 2 || res.status === 503 && /not set/.test(msg)) throw new Error(msg);
      }
      if (performance.now() > deadline) throw new Error('timed out');
      h.waiting = true;
      await new Promise((r) => setTimeout(r, 2500));
    }
    h.cached = res.headers.get('X-Espresso-Cache') === 'hit';
    const svg = await res.text();
    h.svg = svg;
    const maxDim = { enemy: 256, poster: 256, weapon: 360, face: 112, item: 128, prop: 192 }[h.kind] || 192;
    const cv = await rasterize(svg, maxDim, h.kind !== 'poster');
    h.canvas = cv;
    h.tex = canvasToTex(cv);
    h.ready = true;
  }
}

export async function rasterize(svgText, maxDim, cutout = true) {
  const blob = new Blob([svgText], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth || 512, h = img.naturalHeight || 512;
    const s = maxDim / Math.max(w, h);
    w = Math.max(8, Math.round(w * s));
    h = Math.max(8, Math.round(h * s));
    const cv = makeCanvas(w, h);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    if (!cutout) return cv;
    removeBackground(ctx, w, h);
    return autocrop(cv);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function removeBackground(ctx, w, h) {
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const bg = (i) => {
    const a = d[i + 3];
    if (a < 24) return true;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mn > 228 && mx - mn < 22;
  };
  const seen = new Uint8Array(w * h);
  const stack = [];
  const push = (x, y) => {
    const p = y * w + x;
    if (seen[p]) return;
    seen[p] = 1;
    if (bg(p * 4)) stack.push(p);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  const clear = new Uint8Array(w * h);
  while (stack.length) {
    const p = stack.pop();
    clear[p] = 1;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  // erode light anti-aliasing halo next to cleared pixels
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x;
    if (clear[p]) continue;
    if (clear[p - 1] || clear[p + 1] || clear[p - w] || clear[p + w]) {
      const i = p * 4;
      const mn = Math.min(d[i], d[i + 1], d[i + 2]);
      if (mn > 190) d[i + 3] = 0;
    }
  }
  for (let p = 0; p < w * h; p++) if (clear[p]) d[p * 4 + 3] = 0;
  ctx.putImageData(id, 0, 0);
}

function autocrop(cv) {
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const { width: w, height: h } = cv;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 40) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return cv;
  const cw = x1 - x0 + 1, chh = y1 - y0 + 1;
  const out = makeCanvas(cw, chh);
  out.getContext('2d', { willReadFrequently: true }).drawImage(cv, x0, y0, cw, chh, 0, 0, cw, chh);
  return out;
}

// ---------- placeholders (shown until Espresso delivers) ----------
function placeholder(prompt, kind) {
  const hue = hash(prompt) % 360;
  if (kind === 'enemy') {
    const cv = makeCanvas(96, 128);
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = `hsl(${hue},45%,35%)`;
    c.beginPath(); c.ellipse(48, 74, 34, 46, 0, 0, 7); c.fill();
    c.fillStyle = `hsl(${hue},45%,25%)`;
    c.fillRect(22, 108, 18, 20); c.fillRect(56, 108, 18, 20);
    c.fillStyle = '#ffec5c';
    c.beginPath(); c.arc(36, 56, 7, 0, 7); c.arc(60, 56, 7, 0, 7); c.fill();
    c.fillStyle = '#300'; c.fillRect(32, 82, 32, 8);
    c.fillStyle = 'rgba(255,255,255,0.8)'; c.font = 'bold 11px monospace'; c.fillText('...', 38, 30);
    return cv;
  }
  if (kind === 'weapon') {
    const cv = makeCanvas(200, 160);
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#d9a07a'; c.fillRect(70, 100, 60, 60);
    c.fillStyle = '#2b2b2b'; c.fillRect(85, 10, 30, 110);
    c.fillStyle = '#444'; c.fillRect(80, 60, 40, 50);
    return cv;
  }
  if (kind === 'face') {
    const cv = makeCanvas(64, 64);
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = '#e0ac69'; c.beginPath(); c.arc(32, 34, 26, 0, 7); c.fill();
    c.fillStyle = '#3b2412'; c.fillRect(8, 6, 48, 14);
    c.fillStyle = '#000'; c.fillRect(20, 30, 6, 6); c.fillRect(38, 30, 6, 6); c.fillRect(24, 48, 16, 3);
    return cv;
  }
  if (kind === 'poster') {
    const cv = makeCanvas(96, 72);
    const c = cv.getContext('2d', { willReadFrequently: true });
    c.fillStyle = `hsl(${hue},30%,80%)`; c.fillRect(0, 0, 96, 72);
    c.fillStyle = `hsl(${hue},40%,45%)`; c.beginPath(); c.moveTo(10, 62); c.lineTo(40, 20); c.lineTo(60, 45); c.lineTo(72, 32); c.lineTo(88, 62); c.fill();
    return cv;
  }
  // items & props
  const cv = makeCanvas(48, 48);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = `hsl(${hue},55%,45%)`;
  c.fillRect(6, 14, 36, 30);
  c.fillStyle = `hsl(${hue},55%,65%)`;
  c.fillRect(6, 14, 36, 6);
  c.fillStyle = '#fff'; c.font = 'bold 16px monospace'; c.fillText('?', 18, 38);
  return cv;
}
