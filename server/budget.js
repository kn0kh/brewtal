// Daily caps on the paid upstream APIs, so a public deployment cannot drain the keys behind it.
// Only real upstream calls count (cache hits are free). Counters live in memory and reset at
// midnight UTC. Override a cap with DAILY_<KIND> (e.g. DAILY_VONAGE=20); 0 means unlimited.
import { env } from './env.js';

const DEFAULTS = {
  espresso: 3000, // new drawings (an AI level needs about 25)
  gemini: 200, // level designs + boss trash-talk verdicts
  tts: 3000, // new voice lines
  stt: 5000, // spoken words, spoken codes, trash talk
  vonage: 40, // 2FA codes sent by SMS or e-mail (these cost real money per message)
};

const MESSAGES = {
  espresso: "Today's drawing budget for this demo is used up.",
  gemini: "Today's AI level designer budget for this demo is used up.",
  tts: "Today's voice budget for this demo is used up.",
  stt: "Today's speech recognition budget for this demo is used up",
  vonage: "Today's 2FA budget for this demo is used up. Try again tomorrow.",
};

let day = '';
const used = {};

function rollover() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    for (const k of Object.keys(used)) delete used[k];
  }
}

function cap(kind) {
  const n = Number(env('DAILY_' + kind.toUpperCase(), String(DEFAULTS[kind] ?? 1000)));
  return Number.isFinite(n) && n >= 0 ? n : DEFAULTS[kind];
}

/** Count one upstream call of this kind, or throw a 429 the client can show once today's cap is reached. */
export function spend(kind) {
  rollover();
  const limit = cap(kind);
  if (limit && (used[kind] || 0) >= limit) {
    if ((used[kind] || 0) === limit) console.warn(`[budget] daily ${kind} cap of ${limit} reached`);
    used[kind] = limit + 1; // warn once
    throw Object.assign(new Error(MESSAGES[kind] || 'Daily budget used up.'), { status: 429, code: 'daily_cap', expose: true });
  }
  used[kind] = (used[kind] || 0) + 1;
}

/** { kind: { used, cap } } for /api/status */
export function usage() {
  rollover();
  return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, { used: Math.min(used[k] || 0, cap(k) || Infinity), cap: cap(k) }]));
}
