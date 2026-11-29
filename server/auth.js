// Two-factor verification with Vonage Verify v2 before a player may post to the Hall of Fame.
// Trigger: "Sign the Hall of Fame"  ->  Delivery: Vonage sends an OTP by SMS / e-mail
// Verification: the code the player types is checked by Vonage  ->  Result: signed session token or denial.
import { createHmac, randomBytes, timingSafeEqual, randomInt } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';
import { spend } from './budget.js';

const VERIFY = 'https://api.nexmo.com/v2/verify';
const TOKEN_TTL_MS = 12 * 3600 * 1000;
const pending = new Map(); // request_id -> { name, to, channel, created, demoCode?, attempts }

function secret() {
  const fromEnv = env('SESSION_SECRET');
  if (fromEnv) return fromEnv;
  const file = path.join(ROOT, 'cache', 'session.secret');
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

// ---------- username registry ----------
// The first phone number / e-mail that verifies a username owns it. Only a keyed hash
// (HMAC with the server secret) of that destination is stored, never the number itself.
const REGISTRY_FILE = () => env('CALLSIGN_DB') || path.join(ROOT, 'cache', 'usernames.json');
let registry = null;
function loadRegistry() {
  if (registry) return registry;
  try {
    registry = JSON.parse(readFileSync(REGISTRY_FILE(), 'utf8'));
  } catch {
    registry = {};
  }
  return registry;
}
function saveRegistry() {
  const file = REGISTRY_FILE();
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(registry, null, 1), { mode: 0o600 });
  renameSync(tmp, file);
}
/** "  Kefir   Barista " and "kefir barista" are the same username. */
export function normalizeName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}
function ownerId(channel, to) {
  return createHmac('sha256', secret()).update('owner:' + channel + ':' + String(to).trim().toLowerCase()).digest('base64url').slice(0, 32);
}
function takenByOther(name, owner) {
  const r = loadRegistry()[normalizeName(name)];
  return Boolean(r && r.owner !== owner);
}
function reserve(name, owner) {
  const reg = loadRegistry();
  const k = normalizeName(name);
  const now = new Date().toISOString();
  if (!reg[k]) reg[k] = { name: name.trim(), owner, created: now };
  reg[k].lastVerified = now;
  saveRegistry();
}
/** True if nobody reserved this username, or `owner` is the one who did. */
export function ownsName(name, owner) {
  const r = loadRegistry()[normalizeName(name)];
  return !r || (Boolean(owner) && r.owner === owner);
}
const TAKEN_MSG = (name) => `The username "${name}" is already taken by another player. Pick a different one, or verify with the phone number / e-mail that owns it.`;

export function vonageConfigured() {
  return Boolean(env('VONAGE_API_KEY') && env('VONAGE_API_SECRET'));
}

function authHeader() {
  return 'Basic ' + Buffer.from(`${env('VONAGE_API_KEY')}:${env('VONAGE_API_SECRET')}`).toString('base64');
}

export function validName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_\-. ]{2,16}$/.test(name.trim());
}

function mask(to, channel) {
  if (channel === 'email') {
    const [u, d] = to.split('@');
    return u.slice(0, 2) + '***@' + d;
  }
  return '+' + to.slice(0, 2) + '******' + to.slice(-2);
}

/** Step 1+2: trigger + delivery */
export async function startVerification({ name, to, channel }) {
  if (!validName(name)) throw httpErr(400, 'Username must be 2-16 letters, digits, spaces, dots, dashes or underscores.');
  name = name.trim().replace(/\s+/g, ' ');
  channel = channel === 'email' ? 'email' : 'sms';
  to = String(to || '').trim();
  if (channel === 'sms') {
    to = to.replace(/[\s()\-]/g, '').replace(/^\+/, '').replace(/^00/, '');
    if (!/^[1-9]\d{7,14}$/.test(to)) throw httpErr(400, 'Phone number must be in international format, e.g. +49 151 23456789.');
  } else if (!/^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[a-z]{2,}$/i.test(to)) {
    throw httpErr(400, 'That e-mail address does not look right.');
  }
  // reserved by someone else? refuse before any code is sent (saves SMS credits)
  const owner = ownerId(channel, to);
  if (takenByOther(name, owner)) throw httpErr(409, TAKEN_MSG(name));
  // housekeeping
  for (const [id, p] of pending) if (Date.now() - p.created > 15 * 60_000) pending.delete(id);

  if (!vonageConfigured()) {
    // Demo mode so the flow can be shown without keys. Clearly flagged in the UI.
    const request_id = 'demo-' + randomBytes(8).toString('hex');
    const demoCode = String(randomInt(100000, 999999));
    pending.set(request_id, { name, to, channel, owner, created: Date.now(), demoCode, attempts: 0 });
    console.log(`[vonage:demo] code for ${name} -> ${demoCode}`);
    return { request_id, sent_to: mask(to, channel), demo: true };
  }
  spend('vonage');
  const res = await fetch(VERIFY, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      brand: (env('VONAGE_BRAND', 'BREWTAL').replace(/[/{}:$]/g, '') || 'BREWTAL').slice(0, 18),
      code_length: 6,
      channel_timeout: 300,
      workflow: [{ channel, to }],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status !== 202 && res.status !== 200) {
    console.warn('[vonage] start failed', res.status, JSON.stringify(json).slice(0, 300));
    const msg = res.status === 409 ? 'A code was already sent to this destination. Wait a moment and try again.' : json.detail || json.title || 'Could not send the code.';
    throw httpErr(res.status === 409 ? 409 : 502, msg);
  }
  pending.set(json.request_id, { name, to, channel, owner, created: Date.now(), attempts: 0 });
  console.log(`[vonage] verification sent via ${channel} to ${mask(to, channel)}`);
  return { request_id: json.request_id, sent_to: mask(to, channel), demo: false };
}

/** Step 3+4: verification + result */
export async function checkVerification({ request_id, code }) {
  const p = pending.get(String(request_id || ''));
  if (!p) throw httpErr(404, 'This verification expired. Start again.');
  code = String(code || '').trim();
  if (!/^\d{4,10}$/.test(code)) throw httpErr(400, 'The code is the digits you received.');
  p.attempts++;
  let ok = false;
  if (p.demoCode) {
    ok = safeEq(code, p.demoCode);
    if (!ok && p.attempts >= 3) pending.delete(request_id);
    if (!ok) throw httpErr(p.attempts >= 3 ? 410 : 400, p.attempts >= 3 ? 'Too many wrong codes. Access denied.' : 'Wrong code. Access denied.');
  } else {
    const res = await fetch(`${VERIFY}/${encodeURIComponent(request_id)}`, {
      method: 'POST',
      headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 200) ok = true;
    else {
      const json = await res.json().catch(() => ({}));
      console.warn('[vonage] check failed', res.status, json.title || '');
      if (res.status === 410 || res.status === 404) pending.delete(request_id);
      const msg = { 400: 'Wrong code. Access denied.', 404: 'This verification expired. Start again.', 409: 'This code can no longer be used.', 410: 'Too many wrong codes. Access denied.' }[res.status] || 'Verification failed.';
      throw httpErr(res.status === 400 ? 400 : res.status === 410 ? 410 : 403, msg);
    }
  }
  pending.delete(request_id);
  // two players may have raced for the same free username: first verified wins
  if (takenByOther(p.name, p.owner)) throw httpErr(409, TAKEN_MSG(p.name));
  reserve(p.name, p.owner);
  return { token: signToken({ name: p.name, ch: p.channel, o: p.owner, demo: !!p.demoCode }), name: p.name, demo: !!p.demoCode };
}

export function signToken(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = createHmac('sha256', secret()).update(body).digest('base64url');
  return body + '.' + sig;
}

export function verifyToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expect = createHmac('sha256', secret()).update(body).digest('base64url');
  if (!safeEq(sig, expect)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function httpErr(status, message) {
  return Object.assign(new Error(message), { status, expose: true });
}
