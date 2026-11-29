// Gradium realtime voice: TTS for enemies / announcer, STT for the "trash talk" mechanic.
// Docs: https://docs.gradium.ai  (auth header: x-api-key)
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';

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
  const p = (async () => {
    await slot();
    try {
      const t0 = Date.now();
      const res = await fetch(API + '/speech/tts', {
        method: 'POST',
        headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice_id: voiceId,
          output_format: 'wav',
          only_audio: true,
          json_config: JSON.stringify({ temp, padding_bonus: pace }),
        }),
        signal: AbortSignal.timeout(60_000),
      });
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
  const config = { language };
  if (keywords.length) config.keywords = { words: keywords.slice(0, 60), boost: 2 };
  const cfg = encodeURIComponent(JSON.stringify(config));
  const t0 = Date.now();
  const res = await fetch(`${API}/speech/asr?json_config=${cfg}`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'Content-Type': contentType },
    body: audioBuf,
    signal: AbortSignal.timeout(60_000),
  });
  const body = await res.text();
  if (!res.ok) throw Object.assign(new Error('Gradium STT ' + res.status + ': ' + body.slice(0, 200)), { status: 502 });
  const words = [];
  for (const line of body.split('\n')) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line);
      if (m.type === 'text' && m.text) words.push(m.text);
      if (m.type === 'error') throw new Error(m.message || 'stt error');
    } catch (e) {
      if (e.message && !e.message.startsWith('Unexpected')) throw e;
    }
  }
  const text = words.join(' ').replace(/\s+/g, ' ').replace(/\s([,.!?])/g, '$1').trim();
  console.log(`[gradium] stt ${((Date.now() - t0) / 1000).toFixed(1)}s: "${text.slice(0, 80)}"`);
  return text;
}
