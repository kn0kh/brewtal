// Push-to-talk microphone capture -> 16-bit mono 24 kHz WAV (what Gradium STT expects).
export class Mic {
  constructor() {
    this.stream = null;
    this.ctx = null;
    this.chunks = [];
    this.recording = false;
    this.level = 0;
  }

  async ensure() {
    if (this.stream) return true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaStreamSource(this.stream);
      const proc = this.ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (e) => {
        const d = e.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < d.length; i += 16) sum += d[i] * d[i];
        this.level = Math.sqrt(sum / (d.length / 16));
        if (this.recording) this.chunks.push(new Float32Array(d));
      };
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      src.connect(proc).connect(mute).connect(this.ctx.destination);
      return true;
    } catch (e) {
      console.warn('mic unavailable', e);
      return false;
    }
  }

  start() {
    if (!this.stream) return false;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.chunks = [];
    this.recording = true;
    this.t0 = performance.now();
    return true;
  }

  /** Stop and return a WAV Blob (or null if too short). */
  stop() {
    this.recording = false;
    const n = this.chunks.reduce((a, c) => a + c.length, 0);
    if (n < this.ctx.sampleRate * 0.3) return null;
    const all = new Float32Array(n);
    let o = 0;
    for (const c of this.chunks) { all.set(c, o); o += c.length; }
    return encodeWav(resample(trimSilence(all, this.ctx.sampleRate), this.ctx.sampleRate, 24000), 24000);
  }
}

// Cut the quiet lead-in and tail of a push-to-talk clip (keeping a little padding):
// speech-to-text answers sooner when it gets less silence.
function trimSilence(data, rate) {
  const win = Math.round(rate * 0.01);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const thr = Math.max(0.012, peak * 0.1);
  let first = -1, last = -1;
  for (let s = 0; s + win <= data.length; s += win) {
    let e = 0;
    for (let i = s; i < s + win; i++) e = Math.max(e, Math.abs(data[i]));
    if (e > thr) { if (first < 0) first = s; last = s + win; }
  }
  if (first < 0) return data;
  const pad = Math.round(rate * 0.2);
  const a = Math.max(0, first - pad), b = Math.min(data.length, last + pad);
  return b - a >= rate * 0.3 ? data.subarray(a, b) : data;
}

function resample(data, from, to) {
  if (from === to) return data;
  const ratio = from / to;
  if (ratio < 1) {
    // the device records slower than 24 kHz (Bluetooth headsets often run at 16 kHz): interpolate
    const out = new Float32Array(Math.floor(data.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const p = i * ratio, j = Math.floor(p), f = p - j;
      out[i] = data[j] * (1 - f) + (data[Math.min(j + 1, data.length - 1)] ?? 0) * f;
    }
    return out;
  }
  const out = new Float32Array(Math.floor(data.length / ratio));
  for (let i = 0; i < out.length; i++) {
    // simple box filter while decimating
    const start = Math.floor(i * ratio), end = Math.min(data.length, Math.floor((i + 1) * ratio));
    let s = 0;
    for (let j = start; j < end; j++) s += data[j];
    out[i] = s / Math.max(1, end - start);
  }
  return out;
}

function encodeWav(samples, rate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = peak > 0.01 && peak < 0.5 ? 0.5 / peak : 1; // normalise quiet speech
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] * gain));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
