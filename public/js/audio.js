// Procedural sound effects + original procedural music + Gradium voice playback.
export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.musicOn = true;
    this.voiceOn = true;
    this.voiceBusy = { announcer: false, enemy: false };
    this.lastTaunt = 0;
    this.voiceCache = new Map();
    this.ttsAvailable = true;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.comp = this.ctx.createDynamicsCompressor();
    this.master.connect(this.comp).connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.gain.value = 0.7;
    this.sfx.connect(this.master);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = 0.22;
    this.musicGain.connect(this.master);
    this.voiceGain = this.ctx.createGain();
    this.voiceGain.gain.value = 1.1;
    this.voiceGain.connect(this.master);
    this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // monster voice chain: drive + low shelf
    this.monsterIn = this.ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 512) - 1; curve[i] = Math.tanh(x * 2.2); }
    this.monsterIn.curve = curve;
    const shelf = this.ctx.createBiquadFilter();
    shelf.type = 'lowshelf'; shelf.frequency.value = 220; shelf.gain.value = 6;
    this.monsterIn.connect(shelf).connect(this.voiceGain);
  }

  get t() { return this.ctx.currentTime; }

  // ---- building blocks ----
  noise(dur, { type = 'lowpass', freq = 1200, q = 1, gain = 0.5, freqEnd, attack = 0.002, pan = 0 } = {}) {
    if (!this.ctx || !this.enabled) return;
    const t = this.t;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  tone(dur, { type = 'sine', freq = 440, freqEnd, gain = 0.3, delay = 0, pan = 0 } = {}) {
    if (!this.ctx || !this.enabled) return;
    const t = this.t + delay;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = this.ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ---- effects ----
  play(name, { pan = 0, vol = 1 } = {}) {
    if (!this.ctx || !this.enabled) return;
    pan = Math.max(-1, Math.min(1, pan));
    const v = Math.max(0.05, Math.min(1, vol));
    switch (name) {
      case 'pistol':
        this.noise(0.14, { type: 'bandpass', freq: 1800, q: 0.8, gain: 0.9 * v, freqEnd: 400, pan });
        this.tone(0.1, { type: 'square', freq: 160, freqEnd: 50, gain: 0.35 * v, pan });
        break;
      case 'shotgun':
        this.noise(0.45, { type: 'lowpass', freq: 2400, gain: 1.0 * v, freqEnd: 180, pan });
        this.tone(0.25, { type: 'sawtooth', freq: 110, freqEnd: 35, gain: 0.5 * v, pan });
        this.noise(0.05, { type: 'highpass', freq: 3000, gain: 0.25 * v, pan, attack: 0.001 });
        setTimeout(() => { this.noise(0.06, { type: 'bandpass', freq: 2500, q: 4, gain: 0.3 * v }); }, 380);
        setTimeout(() => { this.noise(0.06, { type: 'bandpass', freq: 1800, q: 4, gain: 0.3 * v }); }, 520);
        break;
      case 'launcher':
        this.noise(0.6, { type: 'bandpass', freq: 600, q: 0.7, gain: 0.8 * v, freqEnd: 2500, pan });
        this.tone(0.3, { type: 'triangle', freq: 90, freqEnd: 40, gain: 0.5 * v, pan });
        break;
      case 'explode':
        this.noise(1.1, { type: 'lowpass', freq: 1600, gain: 1.0 * v, freqEnd: 60, pan });
        this.tone(0.7, { type: 'sine', freq: 70, freqEnd: 25, gain: 0.8 * v, pan });
        break;
      case 'fireball':
        this.noise(0.5, { type: 'bandpass', freq: 400, q: 1.5, gain: 0.45 * v, freqEnd: 1400, pan });
        break;
      case 'enemyShot':
        this.noise(0.12, { type: 'bandpass', freq: 1200, q: 1, gain: 0.5 * v, freqEnd: 300, pan });
        break;
      case 'swipe':
        this.noise(0.18, { type: 'highpass', freq: 800, gain: 0.4 * v, freqEnd: 3000, pan });
        break;
      case 'hitWall':
        this.noise(0.05, { type: 'highpass', freq: 2500, gain: 0.15 * v, pan });
        break;
      case 'enemyPain':
        this.tone(0.18, { type: 'square', freq: 220 + Math.random() * 80, freqEnd: 120, gain: 0.25 * v, pan });
        break;
      case 'enemyDie':
        this.tone(0.5, { type: 'sawtooth', freq: 300 + Math.random() * 100, freqEnd: 50, gain: 0.3 * v, pan });
        this.noise(0.4, { type: 'lowpass', freq: 900, gain: 0.3 * v, freqEnd: 100, pan });
        break;
      case 'enemySight':
        this.tone(0.35, { type: 'sawtooth', freq: 90, freqEnd: 160, gain: 0.2 * v, pan });
        break;
      case 'playerPain':
        this.tone(0.22, { type: 'sawtooth', freq: 190, freqEnd: 120, gain: 0.4 });
        this.noise(0.15, { type: 'bandpass', freq: 700, q: 3, gain: 0.3 });
        break;
      case 'playerDie':
        this.tone(1.2, { type: 'sawtooth', freq: 200, freqEnd: 40, gain: 0.5 });
        break;
      case 'pickup':
        this.tone(0.08, { type: 'square', freq: 660, gain: 0.15 });
        this.tone(0.1, { type: 'square', freq: 990, gain: 0.15, delay: 0.07 });
        break;
      case 'weaponPickup':
        [440, 554, 659, 880].forEach((f, i) => this.tone(0.12, { type: 'square', freq: f, gain: 0.15, delay: i * 0.07 }));
        break;
      case 'powerup':
        [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(0.15, { type: 'triangle', freq: f, gain: 0.25, delay: i * 0.06 }));
        break;
      case 'door':
        this.noise(0.7, { type: 'lowpass', freq: 500, gain: 0.5 * v, freqEnd: 200, pan, attack: 0.05 });
        this.tone(0.6, { type: 'sawtooth', freq: 55, gain: 0.12 * v, pan });
        break;
      case 'locked':
        this.tone(0.15, { type: 'square', freq: 150, gain: 0.25 });
        this.tone(0.15, { type: 'square', freq: 110, gain: 0.25, delay: 0.15 });
        break;
      case 'switch':
        this.noise(0.04, { type: 'highpass', freq: 2000, gain: 0.4 });
        [392, 523, 784].forEach((f, i) => this.tone(0.2, { type: 'square', freq: f, gain: 0.18, delay: 0.1 + i * 0.12 }));
        break;
      case 'alarm':
        for (let i = 0; i < 4; i++) {
          this.tone(0.22, { type: 'square', freq: 880, freqEnd: 660, gain: 0.18, delay: i * 0.45 });
          this.tone(0.22, { type: 'square', freq: 660, freqEnd: 880, gain: 0.18, delay: i * 0.45 + 0.22 });
        }
        break;
      case 'noAmmo':
        this.tone(0.05, { type: 'square', freq: 900, gain: 0.1 });
        break;
      case 'barrel':
        this.play('explode', { pan, vol });
        break;
      case 'step':
        this.noise(0.05, { type: 'lowpass', freq: 300, gain: 0.08 });
        break;
    }
  }

  // ---- original procedural music: E-phrygian chug, 140 bpm ----
  startMusic(intensity = 1) {
    if (!this.ctx || this.musicTimer || !this.musicOn) return;
    const bpm = 138;
    const step = 60 / bpm / 4; // 16th notes
    const E = 41.2;
    const riff = [0, 0, 12, 0, 0, 1, 0, 0, 3, 0, 0, 1, 0, 7, 6, 5,
                  0, 0, 12, 0, 0, 1, 0, 0, 3, 0, 5, 3, 1, 0, -2, -1];
    const accent = [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1];
    let i = 0;
    let next = this.t + 0.1;
    this.musicIntensity = intensity;
    const tick = () => {
      while (next < this.t + 0.25) {
        const n = riff[i % riff.length];
        const f = E * Math.pow(2, n / 12);
        this.bass(next, f, step * (accent[i % 16] ? 0.9 : 0.6), accent[i % 16] ? 0.5 : 0.3);
        if (i % 8 === 0) this.kick(next);
        if (i % 16 === 8) this.snare(next);
        if (this.musicIntensity > 1 && i % 4 === 2) this.kick(next, 0.5);
        if (i % 2 === 0) this.hat(next, i % 4 === 0 ? 0.08 : 0.04);
        next += step;
        i++;
      }
    };
    this.musicTimer = setInterval(tick, 50);
  }
  stopMusic() {
    clearInterval(this.musicTimer);
    this.musicTimer = null;
  }
  bass(t, f, dur, gain) {
    const o = this.ctx.createOscillator(), o2 = this.ctx.createOscillator();
    o.type = 'sawtooth'; o2.type = 'square';
    o.frequency.value = f; o2.frequency.value = f * 1.5; // power-chord fifth
    const fl = this.ctx.createBiquadFilter();
    fl.type = 'lowpass'; fl.frequency.setValueAtTime(900, t); fl.frequency.exponentialRampToValueAtTime(200, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    const g2 = this.ctx.createGain(); g2.gain.value = 0.35;
    o.connect(fl); o2.connect(g2).connect(fl); fl.connect(g).connect(this.musicGain);
    o.start(t); o2.start(t); o.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
  }
  kick(t, v = 1) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(0.9 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.musicGain); o.start(t); o.stop(t + 0.22);
  }
  snare(t) {
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1200;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    s.connect(f).connect(g).connect(this.musicGain); s.start(t, Math.random()); s.stop(t + 0.2);
  }
  hat(t, v) {
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    s.connect(f).connect(g).connect(this.musicGain); s.start(t, Math.random()); s.stop(t + 0.05);
  }

  // ---- Gradium voices ----
  async fetchVoice(text, voice, opts = {}) {
    const k = voice + '|' + text;
    if (this.voiceCache.has(k)) return this.voiceCache.get(k);
    const p = (async () => {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, ...opts }),
      });
      if (!res.ok) {
        if (res.status === 503) this.ttsAvailable = false;
        throw new Error('tts ' + res.status);
      }
      const buf = await res.arrayBuffer();
      return this.ctx.decodeAudioData(buf);
    })();
    this.voiceCache.set(k, p);
    p.catch(() => this.voiceCache.delete(k));
    return p;
  }

  /** Preload lines so they play instantly later. */
  preloadVoice(text, voice) {
    if (!this.ctx || !this.ttsAvailable) return;
    this.fetchVoice(text, voice).catch(() => {});
  }

  /**
   * Speak a line. channel 'announcer' or 'enemy'. Returns a promise resolving when done (or immediately if skipped).
   */
  async say(text, voice = 'announcer', { channel = 'announcer', monster = false, pan = 0, interrupt = false, onStart } = {}) {
    if (!this.ctx || !this.voiceOn || !this.ttsAvailable || !text) return false;
    if (this.voiceBusy[channel] && !interrupt) return false;
    this.voiceBusy[channel] = true;
    try {
      const buf = await this.fetchVoice(text, voice);
      if (interrupt && this.current?.[channel]) try { this.current[channel].stop(); } catch {}
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
      if (monster) {
        src.playbackRate.value = voice === 'boss' ? 0.86 : voice === 'imp' ? 1.12 : 0.93;
        src.connect(p).connect(this.monsterIn);
      } else src.connect(p).connect(this.voiceGain);
      this.current = this.current || {};
      this.current[channel] = src;
      // duck music while talking
      this.musicGain.gain.setTargetAtTime(0.08, this.t, 0.05);
      src.start();
      onStart?.(buf.duration / src.playbackRate.value);
      await new Promise((r) => (src.onended = r));
      return true;
    } catch (e) {
      return false;
    } finally {
      this.voiceBusy[channel] = false;
      if (!this.voiceBusy.announcer && !this.voiceBusy.enemy) this.musicGain?.gain.setTargetAtTime(0.22, this.t, 0.3);
    }
  }
}
