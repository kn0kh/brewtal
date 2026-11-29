// Gradium realtime voice: TTS for enemies / announcer, STT for the "trash talk" mechanic.
// Docs: https://docs.gradium.ai  (auth header: x-api-key)
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';
import { spend } from './budget.js';

const API = 'https://api.gradium.ai/api';
const CACHE = path.join(ROOT, 'cache', 'voice');

// Flagship voices picked for the cast
export const VOICES = {
  announcer: 'uUlN86YI4MJlyD9Q', // Zane - punchy, forward energy
  narrator: '2rvLkgYrTjtRKncj', // Warren - low, chest-deep narration
  boss: 'hwprodc6s01s1000', // Grendel - low, dark, sneering
  brute: 't3by5xlm5fc7G1mI', // Ormgrith - very low and gravelly
  grunt: 'xrVPRBnJGb0UneII', // Blackspar - gravel-edged
  imp: 'xFGFwDSb5qLK7wGh', // Elliot - ringing edge
  coach: 'MxhgvuHuUER7qjmL', // Jule - native German: says each word the way it should sound
};

export function voiceConfigured() {
  return Boolean(env('GRADIUM_API_KEY'));
}

const inflight = new Map();
let active = 0;
const waiters = [];
async function slot() {
  // free plan allows 2 concurrent TTS sessions
  if (active < 2) { active++; return; }
  await new Promise((r) => waiters.push(r));
  active++;
}
function release() {
  active--;
  const w = waiters.shift();
  if (w) w();
}

// Node's fetch reports every network problem (DNS lookup, connection reset, connect timeout) as a bare
// "fetch failed" and hides the reason in e.cause. Such a request never reached Gradium, so it is safe
// to send again once; after that, fail with the real reason and a message the player can act on.
async function gradiumFetch(url, init, what) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      const reason = e.cause?.code || e.cause?.message || e.message;
      if (e instanceof TypeError && attempt < 2) {
        console.warn(`[gradium] ${what}: ${e.message} (${reason}), retrying`);
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      console.warn(`[gradium] ${what} failed: ${e.message} (${reason})`);
      const msg = e.name === 'TimeoutError' ? 'Gradium took too long' : `Gradium unreachable (${reason})`;
      throw Object.assign(new Error(msg), { status: 502, expose: true });
    }
  }
}

/** Text -> WAV buffer (48kHz s16 mono), cached on disk. */
export async function tts(text, voice = 'announcer', opts = {}) {
  text = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!text) throw Object.assign(new Error('empty text'), { status: 400 });
  const voiceId = VOICES[voice] || VOICES.announcer;
  const temp = typeof opts.temp === 'number' ? Math.max(0, Math.min(1.4, opts.temp)) : 0.7;
  const pace = typeof opts.pace === 'number' ? Math.max(-4, Math.min(4, opts.pace)) : 0;
  const k = createHash('sha256').update(JSON.stringify([text, voiceId, temp, pace])).digest('hex').slice(0, 32);
  const file = path.join(CACHE, k + '.wav');
  if (existsSync(file)) return readFile(file);
  if (inflight.has(k)) return inflight.get(k);
  const key = env('GRADIUM_API_KEY');
  if (!key) throw Object.assign(new Error('GRADIUM_API_KEY not set'), { status: 503 });
  spend('tts');
  const p = (async () => {
    await slot();
    try {
      const t0 = Date.now();
      const res = await gradiumFetch(API + '/speech/tts', {
        method: 'POST',
        headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice_id: voiceId,
          output_format: 'wav',
          only_audio: true,
          json_config: JSON.stringify({ temp, padding_bonus: pace }),
        }),
      }, 'tts');
      if (!res.ok) {
        const msg = await res.text().catch(() => '');
        throw Object.assign(new Error('Gradium TTS ' + res.status + ': ' + msg.slice(0, 200)), { status: 502 });
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100) throw Object.assign(new Error('Gradium TTS returned no audio'), { status: 502 });
      await mkdir(CACHE, { recursive: true });
      await writeFile(file, buf);
      console.log(`[gradium] tts ${((Date.now() - t0) / 1000).toFixed(1)}s ${voice}: "${text.slice(0, 60)}"`);
      return buf;
    } finally {
      release();
    }
  })().finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

/**
 * WAV/PCM speech -> transcript text using Gradium STT (REST, NDJSON response).
 * keywords: words the speaker is likely to say (the level's vocabulary), gently boosted.
 */
export async function stt(audioBuf, contentType = 'audio/wav', language = 'en', { keywords = [] } = {}) {
  const key = env('GRADIUM_API_KEY');
  if (!key) throw Object.assign(new Error('GRADIUM_API_KEY not set'), { status: 503 });
  if (!audioBuf || audioBuf.length < 1000) return '';
  spend('stt');
  const config = { language };
  if (keywords.length) config.keywords = { words: keywords.slice(0, 60), boost: 2 };
  const cfg = encodeURIComponent(JSON.stringify(config));
  const t0 = Date.now();
  const res = await gradiumFetch(`${API}/speech/asr?json_config=${cfg}`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'Content-Type': contentType },
    body: audioBuf,
  }, 'stt');
  const body = await res.text().catch((e) => {
    throw Object.assign(new Error(`Gradium connection dropped (${e.cause?.code || e.message})`), { status: 502, expose: true });
  });
  if (!res.ok) {
    console.warn(`[gradium] stt ${res.status}: ${body.slice(0, 200)}`);
    throw Object.assign(new Error(`Gradium speech recognition error ${res.status}`), { status: 502, expose: true });
  }
  const words = [];
  for (const line of body.split('\n')) {
    if (!line.trim()) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.type === 'text' && m.text) words.push(m.text);
    if (m.type === 'error') {
      console.warn('[gradium] stt error message:', m.message);
      throw Object.assign(new Error('Gradium speech recognition error: ' + String(m.message || 'unknown').slice(0, 80)), { status: 502, expose: true });
    }
  }
  const text = words.join(' ').replace(/\s+/g, ' ').replace(/\s([,.!?])/g, '$1').trim();
  console.log(`[gradium] stt ${((Date.now() - t0) / 1000).toFixed(1)}s: "${text.slice(0, 80)}"`);
  return text;
}
