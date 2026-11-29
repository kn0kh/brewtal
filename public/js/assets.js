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

  /** Request a sprite. kind: enemy | item | prop | poster | weapon | face | word */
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
          // keep the placeholder, but try again later: art swaps in live once Espresso recovers
          h.retries = (h.retries || 0) + 1;
          if (h.retries <= 6 && !/not set/.test(e.message)) {
            setTimeout(() => {
              if (h.ready) return;
              h.failed = false;
              this.failed--;
              this.queue.push({ h, opts });
              this.pump();
            }, 30_000 * h.retries);
          }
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
    const maxDim = { enemy: 256, poster: 256, weapon: 360, face: 112, item: 128, prop: 192, word: 128 }[h.kind] || 192;
    // word pictures are often pale things (a white cup, a fork) on a transparent page: cutting
    // "paper white" away would erase them, so only cut when the drawing brought its own background
    const cv = await rasterize(svg, maxDim, h.kind === 'poster' ? false : h.kind === 'word' ? 'auto' : true);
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
    if (cutout !== 'auto' || hasBackdrop(ctx, w, h)) removeBackground(ctx, w, h);
    return autocrop(cv);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** true when the corners are opaque, i.e. the drawing sits on its own background */
function hasBackdrop(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  return [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].filter(([x, y]) => d[(y * w + x) * 4 + 3] > 200).length >= 3;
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
  if (kind === 'weapon') return weaponArt(prompt);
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

// first-person weapon fallbacks (drawn until / unless Espresso delivers)
function weaponArt(prompt) {
  const cv = makeCanvas(220, 180);
  const c = cv.getContext('2d', { willReadFrequently: true });
  const skin = (x, y, w, h) => {
    const g = c.createLinearGradient(x, y, x + w, y);
    g.addColorStop(0, '#b97a52'); g.addColorStop(0.5, '#e0a77c'); g.addColorStop(1, '#a86a45');
    c.fillStyle = g;
    c.beginPath(); c.roundRect(x, y, w, h, 14); c.fill();
    c.strokeStyle = 'rgba(80,40,20,.5)'; c.lineWidth = 1.5;
    for (let i = 1; i < 4; i++) { c.beginPath(); c.moveTo(x + 6, y + (h * i) / 4); c.lineTo(x + w - 6, y + (h * i) / 4 - 3); c.stroke(); }
  };
  const metal = (pts, a = '#3a3d42', b = '#15171a') => {
    const g = c.createLinearGradient(pts[0][0], 0, pts[1][0], 0);
    g.addColorStop(0, b); g.addColorStop(0.45, a); g.addColorStop(1, b);
    c.fillStyle = g;
    c.beginPath(); c.moveTo(...pts[0]); for (const p of pts.slice(1)) c.lineTo(...p); c.closePath(); c.fill();
  };
  if (/shotgun/.test(prompt)) {
    metal([[96, 6], [124, 6], [138, 120], [82, 120]]);
    metal([[100, 6], [110, 6], [112, 100], [96, 100]], '#555a61', '#202226');
    c.fillStyle = '#6b3f1f'; c.beginPath(); c.roundRect(80, 70, 60, 34, 6); c.fill();
    c.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 74; y < 102; y += 6) c.fillRect(82, y, 56, 2);
    skin(64, 92, 48, 70); skin(116, 110, 46, 70);
    c.fillStyle = '#4a2a14'; c.beginPath(); c.moveTo(78, 150); c.lineTo(142, 150); c.lineTo(150, 180); c.lineTo(70, 180); c.fill();
  } else if (/cannon|launcher|steam/.test(prompt)) {
    const g = c.createLinearGradient(70, 0, 150, 0);
    g.addColorStop(0, '#6e4a12'); g.addColorStop(0.5, '#e0b44c'); g.addColorStop(1, '#6e4a12');
    c.fillStyle = g; c.beginPath(); c.moveTo(88, 4); c.lineTo(132, 4); c.lineTo(150, 130); c.lineTo(70, 130); c.fill();
    c.fillStyle = '#3a2a10'; c.beginPath(); c.ellipse(110, 6, 22, 6, 0, 0, 7); c.fill();
    for (const y of [30, 60, 90]) { c.fillStyle = '#8a6420'; c.fillRect(74 + y * 0.1, y, 72 - y * 0.2, 6); }
    c.fillStyle = '#9fb3bf'; c.beginPath(); c.arc(150, 80, 16, 0, 7); c.fill();
    c.fillStyle = '#fff'; c.beginPath(); c.arc(150, 80, 11, 0, 7); c.fill();
    c.strokeStyle = '#c0392b'; c.lineWidth = 2; c.beginPath(); c.moveTo(150, 80); c.lineTo(156, 73); c.stroke();
    skin(60, 110, 50, 70); skin(118, 112, 50, 70);
  } else if (/tamper/.test(prompt)) {
    const g = c.createLinearGradient(80, 0, 140, 0);
    g.addColorStop(0, '#777'); g.addColorStop(0.5, '#f2f2f2'); g.addColorStop(1, '#777');
    c.fillStyle = g; c.beginPath(); c.ellipse(110, 40, 34, 12, 0, 0, 7); c.fill();
    c.fillRect(76, 40, 68, 16);
    c.beginPath(); c.ellipse(110, 56, 34, 12, 0, 0, 7); c.fill();
    c.fillStyle = '#4a2a14'; c.beginPath(); c.roundRect(98, 56, 24, 60, 10); c.fill();
    skin(78, 90, 64, 90);
  } else {
    // pistol
    metal([[100, 30], [126, 30], [134, 116], [92, 116]]);
    c.fillStyle = '#0d0e10'; c.fillRect(108, 30, 10, 6);
    c.fillStyle = '#ffd23f'; c.fillRect(111, 24, 4, 6);
    c.fillStyle = '#26282c'; c.beginPath(); c.roundRect(96, 96, 36, 40, 6); c.fill();
    skin(78, 108, 66, 72);
  }
  return cv;
}
