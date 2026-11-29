// BREWTAL trailer soundtrack, rendered offline with WebAudio.
//
// An original industrial-metal score (synth guitars, bass, drums, braams, risers, drones),
// the game's own sound effects re-played at the moments the director logged them (using the
// game's Audio class on an offline context), and the cached Gradium voice lines: the narrator,
// the monsters, La Macchina, and Jule saying every word the Duden fires.
import { Audio as GameAudio } from '/js/audio.js';

const SR = 48000;
const BEAT = 0.5, STEP = 0.125; // 120 BPM, 16th notes
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const ROOT = 36; // C2: drop-C guitar

let ctx, buses, noiseBuf, verb;

// ---------------------------------------------------------------- plumbing
function node(type, props = {}) {
  const n = type === 'gain' ? ctx.createGain() : type === 'biquad' ? ctx.createBiquadFilter() : type === 'shaper' ? ctx.createWaveShaper() : type === 'pan' ? ctx.createStereoPanner() : null;
  for (const [k, v] of Object.entries(props)) {
    if (n[k] instanceof AudioParam) n[k].value = v; else n[k] = v;
  }
  return n;
}
const gain = (v = 1) => node('gain', { gain: v });
const filt = (type, frequency, Q = 0.7, g = 0) => node('biquad', { type, frequency, Q, gain: g });
function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }

const curves = new Map();
function drive(k, asym = 0) {
  const key = k + ':' + asym;
  if (!curves.has(key)) {
    const c = new Float32Array(4096);
    const n = Math.tanh(k * (1 + asym)) - Math.tanh(k * asym);
    for (let i = 0; i < 4096; i++) { const x = (i / 2047.5) - 1; c[i] = (Math.tanh(k * (x + asym)) - Math.tanh(k * asym)) / n; }
    curves.set(key, c);
  }
  return node('shaper', { curve: curves.get(key), oversample: '4x' });
}

function makeNoise() {
  const b = ctx.createBuffer(1, SR * 2, SR);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function noiseSrc(t, dur, offset = 0) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf; s.loop = true;
  s.start(t, offset % 1.9);
  s.stop(t + dur + 0.05);
  return s;
}
function env(g, t, { a = 0.003, peak = 1, d = 0.3, sustain = 0, hold = 0, r = 0.05, curve = 'exp' }) {
  const p = g.gain;
  p.setValueAtTime(0.0001, t);
  p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
  if (hold) p.setValueAtTime(peak, t + a + hold);
  if (sustain > 0) { p.exponentialRampToValueAtTime(Math.max(0.0002, sustain), t + a + hold + d); }
  else p.exponentialRampToValueAtTime(0.0001, t + a + hold + d);
  return t + a + hold + d + r;
}
function osc(type, f, t, stop, detune = 0) {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
  o.start(t); o.stop(stop);
  return o;
}

function makeReverb(seconds = 2.8) {
  const len = Math.floor(SR * seconds);
  const b = ctx.createBuffer(2, len, SR);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const k = 0.5 + 0.45 * (1 - t / seconds); // darker as it decays
      lp = lp * (1 - k) + (Math.random() * 2 - 1) * k;
      d[i] = (t < 0.012 ? 0 : lp) * Math.exp((-6.9 * t) / seconds);
    }
  }
  const c = ctx.createConvolver();
  c.buffer = b;
  return c;
}

// ---------------------------------------------------------------- instruments
// distorted guitar: per-side amp (tight highpass, mid push, hard clip, scooped cabinet)
function makeAmp(pan) {
  const input = gain(1);
  const out = chain(input, filt('highpass', 120, 0.7), filt('peaking', 850, 0.9, 7), drive(28, 0.04), filt('peaking', 430, 1.1, -8), filt('peaking', 2600, 1.3, 4), filt('lowpass', 5200, 0.8), filt('lowpass', 7600, 0.5), gain(0.42), node('pan', { pan }));
  out.connect(buses.music);
  const send = gain(0.12); out.connect(send).connect(verb);
  return input;
}
let ampL, ampR, bassIn;
function guitarNote(t, semis, steps, kind, v = 1) {
  const len = steps * STEP;
  for (const [amp, det, dt] of [[ampL, -6, 0], [ampR, 6, 0.007]]) {
    const st = t + dt;
    const lp = filt('lowpass', kind === 'm' ? 520 : 3800, kind === 'm' ? 1.4 : 0.7);
    const g = gain(0);
    lp.connect(g).connect(amp);
    const dur = kind === 'm' ? 0.13 : len;
    const end = kind === 'm' ? env(g, st, { a: 0.002, peak: 0.55 * v, d: 0.12 }) : env(g, st, { a: 0.003, peak: 0.5 * v, hold: Math.max(0.02, len - 0.06), d: 0.08 });
    const tones = kind === 'm' ? [0, 7] : [0, 7, 12];
    for (const iv of tones) {
      const f = midi(ROOT + semis + iv);
      osc('sawtooth', f, st, end + 0.02, det).connect(lp);
      osc('sawtooth', f, st, end + 0.02, -det * 0.6 + 3).connect(lp);
    }
    void dur;
  }
  bassNote(t, semis, kind === 'm' ? 0.12 : len, v);
}
function bassNote(t, semis, len, v = 1) {
  const f = midi(ROOT - 12 + semis);
  const g = gain(0);
  g.connect(bassIn);
  const end = env(g, t, { a: 0.003, peak: 0.5 * v, hold: Math.max(0.01, len - 0.05), d: 0.06 });
  osc('sawtooth', f, t, end + 0.02).connect(g);
  const sub = gain(0.7); osc('sine', f, t, end + 0.02).connect(sub).connect(g);
}
// a long ringing power chord (the end of a phrase, the logo)
function bigChord(t, semis, len, v = 1) {
  for (const [amp, det, dt] of [[ampL, -7, 0], [ampR, 7, 0.006]]) {
    const st = t + dt;
    const g = gain(0);
    const lp = filt('lowpass', 4200, 0.7);
    lp.connect(g).connect(amp);
    g.gain.setValueAtTime(0.0001, st);
    g.gain.exponentialRampToValueAtTime(0.6 * v, st + 0.004);
    g.gain.setTargetAtTime(0.0001, st + 0.3, len / 4);
    for (const iv of [0, 7, 12]) {
      osc('sawtooth', midi(ROOT + semis + iv), st, st + len + 0.5, det).connect(lp);
      osc('sawtooth', midi(ROOT + semis + iv), st, st + len + 0.5, -det).connect(lp);
    }
  }
  const g = gain(0);
  g.connect(bassIn);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55 * v, t + 0.004); g.gain.setTargetAtTime(0.0001, t + 0.3, len / 4);
  osc('sawtooth', midi(ROOT - 12 + semis), t, t + len + 0.5).connect(g);
}

// ---- drums
function kick(t, v = 1) {
  const g = gain(0); g.connect(buses.drums);
  const o = osc('sine', 150, t, t + 0.45);
  o.frequency.exponentialRampToValueAtTime(46, t + 0.075);
  o.connect(g);
  env(g, t, { a: 0.002, peak: 0.75 * v, d: 0.38 });
  const c = gain(0); chain(noiseSrc(t, 0.02, t * 7), filt('highpass', 2200), c, buses.drums);
  env(c, t, { a: 0.001, peak: 0.45 * v, d: 0.012 });
}
function snare(t, v = 1) {
  const g = gain(0); chain(noiseSrc(t, 0.3, t * 3), filt('bandpass', 1900, 0.7), g, buses.drums);
  env(g, t, { a: 0.001, peak: 0.85 * v, d: 0.22 });
  const h = gain(0); chain(noiseSrc(t, 0.2, t * 5), filt('highpass', 5200), h, buses.drums);
  env(h, t, { a: 0.001, peak: 0.4 * v, d: 0.12 });
  const b = gain(0); const o = osc('triangle', 200, t, t + 0.15); o.frequency.exponentialRampToValueAtTime(165, t + 0.08); chain(o, b, buses.drums);
  env(b, t, { a: 0.001, peak: 0.6 * v, d: 0.09 });
  const s = gain(0.35 * v); g.connect(s).connect(verb);
}
function hat(t, v = 1) {
  const g = gain(0); chain(noiseSrc(t, 0.06, t * 11), filt('highpass', 8200), g, buses.drums);
  env(g, t, { a: 0.001, peak: 0.22 * v, d: 0.035 });
}
function crash(t, v = 1, len = 2.2) {
  const g = gain(0); chain(noiseSrc(t, len + 0.2, t * 13), filt('highpass', 4200), g, buses.drums);
  env(g, t, { a: 0.002, peak: 0.42 * v, d: len });
  const s = gain(0); chain(noiseSrc(t, len, t * 17), filt('bandpass', 6800, 2.5), s, buses.drums);
  env(s, t, { a: 0.002, peak: 0.25 * v, d: len * 0.8 });
  const r = gain(0.3); g.connect(r).connect(verb);
}
function tom(t, f, v = 1) {
  const g = gain(0); g.connect(buses.drums);
  const o = osc('sine', f, t, t + 0.4); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.3); o.connect(g);
  env(g, t, { a: 0.002, peak: 0.9 * v, d: 0.32 });
  const n = gain(0); chain(noiseSrc(t, 0.1, t * 19), filt('bandpass', f * 4, 1), n, buses.drums);
  env(n, t, { a: 0.001, peak: 0.25 * v, d: 0.06 });
  const r = gain(0.25); g.connect(r).connect(verb);
}

// ---- trailer sound design
function braam(t, size = 1) {
  const out = gain(0);
  const lp = filt('lowpass', 120, 5);
  chain(lp, drive(2.6), out, buses.fx);
  const s = gain(0.5); out.connect(s).connect(verb);
  lp.frequency.setValueAtTime(110, t);
  lp.frequency.exponentialRampToValueAtTime(900 + 700 * size, t + 0.14);
  lp.frequency.exponentialRampToValueAtTime(260, t + 2.6);
  const len = 3.6 + size;
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(0.19 * Math.min(1.8, size), t + 0.035);
  out.gain.setTargetAtTime(0.0001, t + 0.6, len / 5);
  for (const [m, g] of [[24, 1], [36, 0.9], [43, 0.6], [48, 0.5], [51, 0.25]]) {
    for (const det of [-11, 0, 12]) { const a = gain(g * 0.33); osc('sawtooth', midi(m), t, t + len, det).connect(a).connect(lp); }
  }
  // sub drop and a body hit
  const sub = gain(0); chain(osc('sine', 62, t, t + 2.2), sub, buses.fx);
  sub.gain.setValueAtTime(0.0001, t); sub.gain.exponentialRampToValueAtTime(0.42 * Math.min(1.4, size), t + 0.02); sub.gain.exponentialRampToValueAtTime(0.0001, t + 2.0);
  sub.gain.value; // keep
  boom(t, 0.6 * size);
}
function boom(t, v = 1) {
  const o = osc('sine', 75, t, t + 1.3); o.frequency.exponentialRampToValueAtTime(28, t + 1.1);
  const g = gain(0); chain(o, g, buses.fx); env(g, t, { a: 0.003, peak: 0.95 * Math.min(1.6, v), d: 1.1 });
  const n = gain(0); const f = filt('lowpass', 900, 0.8); chain(noiseSrc(t, 0.9, t * 23), f, n, buses.fx);
  f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(60, t + 0.8);
  env(n, t, { a: 0.002, peak: 0.7 * Math.min(1.6, v), d: 0.8 });
  const r = gain(0.35); n.connect(r).connect(verb);
}
function impact(t, size = 1) {
  boom(t, 0.65 * size);
  // metal: inharmonic partials
  [1, 2.76, 5.4, 8.93].forEach((m, i) => {
    const g = gain(0); chain(osc('triangle', 180 * m, t, t + 0.8), g, buses.fx);
    env(g, t, { a: 0.001, peak: (0.12 * size) / (1 + i * 0.6), d: 0.5 / (1 + i * 0.4) });
  });
  const c = gain(0); chain(noiseSrc(t, 0.2, t * 29), filt('highpass', 3000), c, buses.fx);
  env(c, t, { a: 0.001, peak: 0.35 * size, d: 0.12 });
}
function riser(t0, t1, v = 1) {
  const f = filt('bandpass', 300, 2.2);
  const g = gain(0);
  chain(noiseSrc(t0, t1 - t0, t0 * 31), f, g, buses.fx);
  f.frequency.setValueAtTime(250, t0); f.frequency.exponentialRampToValueAtTime(7000, t1);
  g.gain.setValueAtTime(0.001, t0); g.gain.exponentialRampToValueAtTime(0.5 * v, t1 - 0.01); g.gain.linearRampToValueAtTime(0, t1);
  const o = osc('sawtooth', 70, t0, t1);
  o.frequency.exponentialRampToValueAtTime(700, t1);
  const og = gain(0); chain(o, filt('lowpass', 1800), og, buses.fx);
  og.gain.setValueAtTime(0.001, t0); og.gain.exponentialRampToValueAtTime(0.12 * v, t1 - 0.01); og.gain.linearRampToValueAtTime(0, t1);
}
function whoosh(t, v = 1, up = true) {
  const f = filt('bandpass', 400, 1.5); const g = gain(0);
  chain(noiseSrc(t, 0.5, t * 37), f, g, buses.fx);
  f.frequency.setValueAtTime(up ? 400 : 4000, t); f.frequency.exponentialRampToValueAtTime(up ? 4000 : 300, t + 0.35);
  env(g, t, { a: 0.15, peak: 0.3 * v, d: 0.25 });
}
function drone(t0, t1, { level = 0.12, fadeIn = 3, fadeOut = 0.4, cut = false } = {}) {
  const out = gain(0);
  const lp = filt('lowpass', 200, 2);
  chain(lp, out, buses.music);
  const lfo = osc('sine', 0.13, t0, t1 + 1); const lg = gain(70); lfo.connect(lg).connect(lp.frequency);
  for (const [m, det, g] of [[24, -8, 1], [24, 7, 1], [31, 0, 0.5], [36, -4, 0.6], [37, 5, 0.18]]) { const a = gain(g * 0.4); osc('sawtooth', midi(m), t0, t1 + 1, det).connect(a).connect(lp); }
  // a thin, sick cluster up high
  const hi = gain(0); chain(hi, buses.music);
  for (const m of [84, 85, 91]) { const a = gain(0.0025); const o = osc('sine', midi(m), t0, t1 + 1); o.connect(a).connect(hi); }
  const trem = osc('sine', 5.5, t0, t1 + 1); const tg = gain(0.5); trem.connect(tg).connect(hi.gain);
  out.gain.setValueAtTime(0.0001, t0); out.gain.exponentialRampToValueAtTime(level, t0 + fadeIn);
  hi.gain.setValueAtTime(0, t0); hi.gain.linearRampToValueAtTime(0.5, t0 + fadeIn);
  if (cut) { out.gain.setValueAtTime(level, t1 - 0.01); out.gain.linearRampToValueAtTime(0, t1); hi.gain.setValueAtTime(0.5, t1 - 0.01); hi.gain.linearRampToValueAtTime(0, t1); }
  else { out.gain.setValueAtTime(level, t1 - fadeOut); out.gain.exponentialRampToValueAtTime(0.0001, t1); hi.gain.setValueAtTime(0.5, t1 - fadeOut); hi.gain.linearRampToValueAtTime(0, t1); }
}
function heartbeat(t, v = 1) {
  for (const [dt, a] of [[0, 1], [0.17, 0.7]]) {
    const o = osc('sine', 62, t + dt, t + dt + 0.3); o.frequency.exponentialRampToValueAtTime(34, t + dt + 0.12);
    const g = gain(0); chain(o, g, buses.fx); env(g, t + dt, { a: 0.004, peak: 0.6 * v * a, d: 0.22 });
  }
}
function choir(t0, t1, notes, level = 0.08) {
  const out = gain(0);
  out.connect(buses.music);
  const s = gain(0.9); out.connect(s).connect(verb);
  const mix = gain(1);
  for (const [f, q, g] of [[750, 6, 1], [1150, 7, 0.55], [2600, 9, 0.22]]) { const bp = filt('bandpass', f, q); const fg = gain(g); chain(mix, bp, fg, out); }
  const vib = osc('sine', 4.8, t0, t1 + 2); const vg = gain(9); vib.connect(vg);
  for (const m of notes) for (const det of [-9, 0, 8]) { const o = osc('sawtooth', midi(m), t0, t1 + 2, det); vg.connect(o.detune); const a = gain(0.3); o.connect(a).connect(mix); }
  out.gain.setValueAtTime(0.0001, t0); out.gain.exponentialRampToValueAtTime(level, t0 + 1.2);
  out.gain.setValueAtTime(level, t1 - 0.3); out.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.6);
}
function hum(t0, t1) {
  const g = gain(0); chain(g, buses.fx);
  for (const [f, a] of [[100, 1], [200, 0.5], [300, 0.35], [400, 0.15]]) { const x = gain(a * 0.02); osc('sine', f, t0, t1).connect(x).connect(g); }
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, t0 + 0.4); g.gain.setValueAtTime(1, t1 - 0.3); g.gain.linearRampToValueAtTime(0, t1);
}
function flicker(t, dur = 0.1) {
  const g = gain(0); chain(osc('square', 120, t, t + dur + 0.05), filt('bandpass', 2400, 1), g, buses.fx);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.12, t + 0.005); g.gain.setValueAtTime(0.12, t + dur); g.gain.linearRampToValueAtTime(0, t + dur + 0.02);
  for (let i = 0; i < 4; i++) { const c = gain(0); chain(noiseSrc(t + i * dur / 4, 0.02, i), filt('highpass', 3000), c, buses.fx); env(c, t + (i * dur) / 4, { a: 0.001, peak: 0.25, d: 0.015 }); }
}
function tick(t, v = 0.18) {
  const c = gain(0); chain(noiseSrc(t, 0.02, t * 41), filt('bandpass', 3200, 2), c, buses.fx);
  env(c, t, { a: 0.0008, peak: v, d: 0.018 });
}
function roomTone(t0, t1, level = 0.012) {
  const g = gain(0); chain(noiseSrc(t0, t1 - t0, 3), filt('lowpass', 260, 0.5), g, buses.fx);
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(level, t0 + 0.1); g.gain.setValueAtTime(level, t1 - 0.1); g.gain.linearRampToValueAtTime(0, t1);
}
function sting(t) { // the cup reveal: a low "dun" and a bell
  boom(t, 0.5);
  for (const [m, a] of [[72, 0.18], [79, 0.1], [84, 0.07]]) { const g = gain(0); chain(osc('triangle', midi(m), t, t + 2), g, buses.fx); env(g, t, { a: 0.002, peak: a, d: 1.6 }); const r = gain(0.5); g.connect(r).connect(verb); }
}

// ---------------------------------------------------------------- the arrangement
// riffs: [step, semitones above C, length in 16ths, 'o' open chord | 'm' palm mute]
const RIFF = {
  A: [[0, 0, 2, 'o'], [2, 0, 1, 'm'], [3, 0, 1, 'm'], [4, 0, 1, 'm'], [6, 1, 2, 'o'], [8, 0, 1, 'm'], [9, 0, 1, 'm'], [10, 3, 2, 'o'], [12, 0, 1, 'm'], [13, 0, 1, 'm'], [14, 6, 1, 'o'], [15, 5, 1, 'o']],
  A2: [[0, 0, 2, 'o'], [2, 0, 1, 'm'], [3, 0, 1, 'm'], [4, 0, 1, 'm'], [6, 1, 2, 'o'], [8, 0, 1, 'm'], [9, 0, 1, 'm'], [10, -2, 3, 'o'], [13, 0, 1, 'm'], [14, 0, 1, 'm'], [15, 0, 1, 'm']],
  B: [[0, 0, 1, 'o'], [1, 0, 1, 'm'], [2, 0, 1, 'm'], [3, 0, 1, 'o'], [4, 0, 1, 'm'], [5, 0, 1, 'm'], [6, 3, 1, 'o'], [7, 0, 1, 'm'], [8, 0, 1, 'm'], [9, 5, 1, 'o'], [10, 0, 1, 'm'], [11, 0, 1, 'm'], [12, 6, 2, 'o'], [14, 5, 1, 'o'], [15, 3, 1, 'o']],
  B2: [[0, 0, 4, 'o'], [4, 0, 1, 'm'], [5, 0, 1, 'm'], [6, 0, 1, 'm'], [7, 0, 1, 'm'], [8, 1, 2, 'o'], [10, 0, 1, 'm'], [11, 0, 1, 'm'], [12, -1, 2, 'o'], [14, -2, 2, 'o']],
};
function bar(t, riff, drums = 'half', v = 1) {
  for (const [s, semis, len, kind] of RIFF[riff]) guitarNote(t + s * STEP, semis, len, kind, v);
  const hits = new Set(RIFF[riff].map((n) => n[0]));
  for (let s = 0; s < 16; s++) {
    const tt = t + s * STEP;
    if (drums === 'half') {
      if (hits.has(s) && s !== 8) kick(tt, s % 4 === 0 ? 1 : 0.8);
      if (s === 8) snare(tt, 1);
      if (s % 2 === 0) hat(tt, s % 4 === 0 ? 0.9 : 0.6);
    } else if (drums === 'drive') {
      if (hits.has(s) && s % 8 !== 4) kick(tt, 0.9);
      if (s === 4 || s === 12) snare(tt, 1);
      if (s % 2 === 0) hat(tt, 0.7);
    } else if (drums === 'blast') {
      kick(tt, 0.75);
      if (s % 2 === 1) snare(tt, 0.85);
      if (s % 4 === 0) crash(tt, 0.35, 0.6);
    }
  }
}

function arrangement() {
  // ACT I: drone, a dying tube light, heartbeats
  drone(0, 29.5, { level: 0.11, fadeIn: 4, cut: true });
  hum(1.9, 6.0);
  for (let t = 6.4; t < 11.8; t += 0.95) heartbeat(t, 0.7);
  // typewriter
  const lines = ['KREUZBERG, BERLIN', '05:58 · NIGHT SHIFT'];
  let i = 0;
  for (const [li, line] of lines.entries()) { for (const ch of line) { if (ch !== ' ') tick(0.1 + i / 22, 0.14); i++; } if (li === 0) i += 4; }
  // ACT II: pulse from 14, build from 26, silence at 29.5
  for (let t = 14; t < 26; t += BEAT) {
    kick(t, t % 2 === 0 ? 0.7 : 0.45);
    bassNote(t, 0, 0.2, 0.45); bassNote(t + 0.25, 0, 0.2, 0.32);
    hat(t + 0.25, 0.5);
  }
  for (let t = 14; t < 26; t += 2) tick(t + 1, 0.1);
  riser(26, 29.5, 0.6);
  for (let t = 26; t < 27; t += 0.25) { snare(t, 0.35); kick(t, 0.55); }
  for (let t = 27; t < 28.5; t += 0.125) snare(t, 0.25 + (t - 27) * 0.15);
  for (let t = 28.5; t < 29.45; t += 0.0625) snare(t, 0.45);
  for (const [t, f] of [[28.5, 140], [28.75, 120], [29.0, 100], [29.25, 80]]) tom(t, f, 0.6);
  // ACT III: the riff
  const seq = [['A', 'half'], ['A2', 'half'], ['A', 'half'], ['A2', 'half'], ['B', 'drive'], ['B2', 'drive']];
  seq.forEach(([r, d], k) => bar(30 + k * 2, r, d));
  for (const t of [30, 32, 34, 36, 38, 40]) crash(t, t === 30 ? 1.2 : 0.8);
  boom(30, 1.2);
  for (const t of [32, 34, 36]) { impact(t, 0.8); }
  // 42: dead stop. Room tone under the article gag.
  roomTone(42, 46, 0.01);
  tick(44, 0.08);
  bar(46, 'A', 'drive', 1.05); bar(48, 'B2', 'drive', 1.05);
  crash(46, 1.2); boom(46, 1.2); crash(48, 0.8);
  // SPRICH. ODER. STIRB.
  for (const [t, semis, len] of [[50, 0, 0.45], [50.5, 1, 0.45]]) { guitarNote(t, semis, len / STEP, 'o', 1.1); kick(t, 1); crash(t, 0.7, 0.8); impact(t, 0.7); }
  bigChord(51, 6, 1.0, 1.1); kick(51, 1); snare(51, 1); crash(51, 1.1); boom(51, 1.1);
  // ACT IV: the boss
  drone(52, 58, { level: 0.13, fadeIn: 0.6, fadeOut: 0.2 });
  choir(52.2, 56, [48, 51, 55]);
  choir(56, 58, [49, 52, 56], 0.07);
  for (let t = 52.4; t < 57.8; t += 0.8) heartbeat(t, 0.6);
  riser(58, 59.95, 0.9);
  for (const [t, f] of [[58, 150], [58.25, 150], [58.5, 130], [58.75, 130], [59, 110], [59.25, 100], [59.5, 85], [59.625, 80], [59.75, 75], [59.875, 70]]) tom(t, f, 0.9);
  for (let t = 59; t < 59.95; t += 0.0625) snare(t, 0.6);
  bar(60, 'B', 'blast', 1.1);
  crash(60, 1.2); boom(60, 1.1);
  // 62: the last word
  drone(62, 64.95, { level: 0.12, fadeIn: 0.2, cut: true });
  for (let t = 62.2; t < 64.6; t += 0.6) heartbeat(t, 0.7);
  riser(64.1, 64.95, 0.8);
  // ACT V: the logo
  bigChord(66, 0, 5.5, 1.3);
  kick(66, 1.3); crash(66, 1.4, 3.5); snare(66, 1); impact(66, 1.4);
  choir(66.1, 71.5, [48, 55, 60], 0.06);
  roomTone(72.4, 74.1, 0.012);
  boom(74.1, 1.6);
}

// ---------------------------------------------------------------- voices
const voiceCache = new Map();
async function voiceBuf(text, voice) {
  const k = voice + '|' + text;
  if (!voiceCache.has(k)) {
    voiceCache.set(k, (async () => {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice }) });
      if (!r.ok) throw new Error('tts ' + r.status + ' ' + text);
      return ctx.decodeAudioData(await r.arrayBuffer());
    })());
  }
  return voiceCache.get(k);
}
function speechBounds(buf, thr = 0.025) {
  const d = buf.getChannelData(0);
  let a = 0, b = d.length - 1;
  while (a < d.length && Math.abs(d[a]) < thr) a++;
  while (b > a && Math.abs(d[b]) < thr) b--;
  return [Math.max(0, a / buf.sampleRate - 0.02), Math.min(buf.duration, b / buf.sampleRate + 0.05)];
}
function play(buf, t, { offset = 0, dur, rate = 1, dest, fade = 0.008 }) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.playbackRate.value = rate;
  const len = dur ?? buf.duration - offset;
  const g = gain(0);
  s.connect(g).connect(dest);
  const real = len / rate;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + fade);
  g.gain.setValueAtTime(1, t + real - fade); g.gain.linearRampToValueAtTime(0, t + real);
  s.start(t, offset, len);
  return real;
}
// voice chains
function monsterChain(level = 1) {
  const input = gain(level);
  const out = chain(input, drive(2.2), filt('lowshelf', 220, 0.7, 6), gain(0.9));
  out.connect(buses.voice);
  const s = gain(0.22); out.connect(s).connect(verb);
  return input;
}
function narratorChain() {
  const input = gain(1.1);
  const out = chain(input, filt('highpass', 60), filt('lowshelf', 140, 0.7, 3.5), filt('peaking', 3200, 1, 2));
  out.connect(buses.voice);
  const s = gain(0.16); out.connect(s).connect(verb);
  return input;
}
function shoutChain(big) {
  const input = gain(big ? 1.0 : 0.9);
  const out = chain(input, filt('highpass', 90), drive(2.4), filt('lowshelf', 180, 0.7, 6), filt('peaking', 2900, 1, 4), gain(0.85));
  out.connect(buses.voice);
  const s = gain(big ? 0.55 : 0.4); out.connect(s).connect(verb);
  return input;
}
function dryChain(level = 1.1) { const input = gain(level); chain(input, filt('highpass', 80), buses.voice); const s = gain(0.06); input.connect(s).connect(verb); return input; }

const RATE = { boss: 0.9, imp: 1.12, brute: 0.93, grunt: 0.93 };
const ducks = [];
async function voices(cues) {
  for (const c of cues) {
    if (c.type === 'voice') {
      const buf = await voiceBuf(c.text, c.voice);
      const [o0, o1] = c.trim || [0, buf.duration];
      const rate = c.monster ? RATE[c.voice] || 0.93 : 1;
      const dest = c.voice === 'narrator' ? narratorChain() : c.monster ? monsterChain(c.voice === 'boss' ? 1.1 : 1) : dryChain();
      const real = play(buf, c.t, { offset: o0, dur: o1 - o0, rate, dest });
      ducks.push([c.t, c.t + real]);
    } else if (c.type === 'shout') {
      const buf = await voiceBuf(c.text, 'coach');
      const [a, b] = speechBounds(buf);
      const rate = 0.84;
      const real = (b - a) / rate;
      const t0 = c.t - real + 0.06;
      play(buf, t0, { offset: a, dur: b - a, rate, dest: shoutChain(c.big) });
      // a darker double underneath
      const dbl = gain(c.big ? 0.4 : 0.28); chain(dbl, filt('lowpass', 1400), shoutChain(false));
      play(buf, t0 + 0.025, { offset: a, dur: b - a, rate: 0.8, dest: dbl });
      if (c.big) boom(c.t, 0.7);
    } else if (c.type === 'splice') {
      let t = c.t;
      const parts = [];
      for (const [text, a, b] of c.parts) parts.push([await voiceBuf(text, 'coach'), a, b]);
      const total = parts.reduce((s, [, a, b]) => s + (b - a), 0) + 0.06 * (parts.length - 1);
      t -= total;
      const dest = dryChain(1.0);
      for (const [buf, a, b] of parts) { play(buf, t, { offset: a, dur: b - a, dest }); t += b - a + 0.06; }
    }
  }
}

// ---------------------------------------------------------------- game sound effects
// The game's own Audio class, pointed at the offline context with a clock we move per event.
function gameSfx(evts) {
  let now = 0;
  const proxy = new Proxy(ctx, {
    get(target, key) {
      if (key === 'currentTime') return now;
      const v = Reflect.get(target, key, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const a = new GameAudio();
  a.ctx = proxy;
  a.enabled = true;
  a.sfx = gain(0.75);
  a.sfx.connect(buses.sfx);
  const s = gain(0.18); a.sfx.connect(s).connect(verb);
  a.noiseBuf = noiseBuf;
  for (const e of evts) {
    now = e.t;
    const vol = e.name === 'powerup' ? 0.5 : e.vol;
    if (e.kind === 'death') a.monsterDeath(e.voice, { pan: e.pan, vol: Math.max(0.6, e.vol) });
    else if (e.name !== 'step') a.play(e.name, { pan: e.pan, vol: Math.max(0.5, vol) });
  }
}

function designCues(cues) {
  for (const c of cues) {
    if (c.type === 'braam') braam(c.t, c.size);
    else if (c.type === 'hit') impact(c.t, c.size);
    else if (c.type === 'sfx' && c.name === 'flicker') flicker(c.t, c.dur || 0.1);
    else if (c.type === 'sfx' && c.name === 'cardflip') sting(c.t);
  }
}

// ---------------------------------------------------------------- render
function wav(buf) {
  const n = buf.length, ch = buf.numberOfChannels;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, SR, true);
  out.setUint32(28, SR * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let peak = 0;
  for (const d of data) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const k = peak > 0 ? 0.89 / peak : 1; // normalise to -1 dBFS
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { out.setInt16(o, Math.max(-1, Math.min(1, data[c][i] * k)) * 32767, true); o += 2; }
  return { blob: new Blob([out.buffer], { type: 'audio/wav' }), peak };
}

/** tl: { events, cues, duration }. stems: render only some buses ('music','sfx','voice','fx','drums'). */
export async function renderScore(tl, { stems = null } = {}) {
  ctx = new OfflineAudioContext(2, Math.ceil(tl.duration * SR), SR);
  noiseBuf = makeNoise();
  const master = gain(1);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.22;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
  chain(master, comp, gain(1.15), lim, ctx.destination);
  const mk = (name, v) => { const g = gain(stems && !stems.includes(name) ? 0 : v); g.connect(master); return g; };
  buses = { music: mk('music', 0.9), drums: mk('drums', 0.9), sfx: mk('sfx', 1.0), voice: mk('voice', 1.0), fx: mk('fx', 0.85) };
  verb = makeReverb(2.8);
  const wet = mk('fx', 0.5); verb.connect(wet);
  ampL = makeAmp(-0.75);
  ampR = makeAmp(0.75);
  bassIn = gain(1);
  chain(bassIn, filt('lowpass', 650, 1), drive(3), filt('lowpass', 1600), gain(0.5), buses.music);

  arrangement();
  designCues(tl.cues);
  await voices([...tl.cues].sort((a, b) => a.t - b.t));
  gameSfx([...tl.events].sort((a, b) => a.t - b.t));
  // duck the music and drums under spoken lines
  for (const bus of [buses.music, buses.drums]) {
    const base = bus.gain.value;
    for (const [a, b] of ducks) {
      bus.gain.setValueAtTime(base, Math.max(0, a - 0.08));
      bus.gain.linearRampToValueAtTime(base * 0.5, a);
      bus.gain.setValueAtTime(base * 0.5, b);
      bus.gain.linearRampToValueAtTime(base, b + 0.25);
    }
  }
  const buf = await ctx.startRendering();
  return wav(buf);
}
