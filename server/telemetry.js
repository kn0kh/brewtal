// Gameplay telemetry, death/kill heatmaps and the Hall of Fame on ClickHouse.
// Uses the ClickHouse HTTP interface with server-side query parameters ({name:Type}).
// Without CLICKHOUSE_URL it falls back to local JSONL files so the game keeps working.
import { appendFile, readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, env } from './env.js';

const LOCAL_DIR = path.join(ROOT, 'cache', 'telemetry');
const EVENTS = new Set(['shot', 'hit', 'kill', 'death', 'damage', 'pickup', 'level_start', 'level_end', 'door', 'secret', 'trash_talk', 'boss_seen', 'vocab']);
let ready = null;
let lastError = null;

export function clickhouseConfigured() {
  return Boolean(env('CLICKHOUSE_URL'));
}
const DB = () => env('CLICKHOUSE_DATABASE', 'brewtal').replace(/[^A-Za-z0-9_]/g, '') || 'brewtal';

export function backendName() {
  return clickhouseConfigured() ? 'clickhouse' : 'local';
}
export function lastClickhouseError() {
  return lastError;
}

async function ch(query, { params = {}, body, format = 'JSON' } = {}) {
  const url = new URL(env('CLICKHOUSE_URL'));
  url.searchParams.set('query', body === undefined && format ? `${query} FORMAT ${format}` : query);
  url.searchParams.set('date_time_input_format', 'best_effort');
  for (const [k, v] of Object.entries(params)) url.searchParams.set('param_' + k, String(v));
  const auth = 'Basic ' + Buffer.from(`${env('CLICKHOUSE_USER', 'default')}:${env('CLICKHOUSE_PASSWORD')}`).toString('base64');
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'text/plain' },
    body: body ?? '',
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) {
    lastError = text.slice(0, 300);
    throw new Error('ClickHouse ' + res.status + ': ' + text.slice(0, 300));
  }
  lastError = null;
  if (body !== undefined || !format) return text;
  return JSON.parse(text).data;
}

export async function init() {
  if (!clickhouseConfigured()) {
    await mkdir(LOCAL_DIR, { recursive: true });
    return 'local';
  }
  if (!ready) {
    ready = (async () => {
      const db = DB();
      await ch(`CREATE DATABASE IF NOT EXISTS ${db}`, { format: '' });
      await ch(
        `CREATE TABLE IF NOT EXISTS ${db}.events (
          ts DateTime64(3) DEFAULT now64(3),
          session_id String,
          player LowCardinality(String),
          level_id LowCardinality(String),
          event LowCardinality(String),
          x Float32, y Float32,
          weapon LowCardinality(String),
          target LowCardinality(String),
          value Float32
        ) ENGINE = MergeTree ORDER BY (level_id, event, ts)`,
        { format: '' },
      );
      await ch(
        `CREATE TABLE IF NOT EXISTS ${db}.scores (
          ts DateTime DEFAULT now(),
          player String,
          verified UInt8,
          level_id LowCardinality(String),
          level_name String,
          score UInt32,
          kills UInt16,
          total_kills UInt16,
          items UInt16,
          time_s Float32,
          accuracy Float32,
          difficulty LowCardinality(String)
        ) ENGINE = MergeTree ORDER BY (level_id, score)`,
        { format: '' },
      );
      console.log('[clickhouse] schema ready in database', db);
      return 'clickhouse';
    })().catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

const num = (v, lo = -1e6, hi = 1e6) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0;
};
const str = (v, n = 48) => String(v ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, n);

function sanitizeEvent(e, ctx) {
  if (!e || !EVENTS.has(e.event)) return null;
  return {
    ts: new Date(num(e.t, 0, 9e15) || Date.now()).toISOString().replace('Z', ''),
    session_id: str(ctx.session, 40),
    player: str(ctx.player, 16) || 'anonymous',
    level_id: str(ctx.level, 40),
    event: e.event,
    x: num(e.x, 0, 100),
    y: num(e.y, 0, 100),
    weapon: str(e.weapon, 16),
    target: str(e.target, 40),
    value: num(e.value, -1e5, 1e5),
  };
}

export async function ingest(batch) {
  const ctx = { session: batch.session, player: batch.player, level: batch.level };
  const rows = (Array.isArray(batch.events) ? batch.events.slice(0, 500) : []).map((e) => sanitizeEvent(e, ctx)).filter(Boolean);
  if (!rows.length) return 0;
  const nd = rows.map((r) => JSON.stringify(r)).join('\n');
  if (clickhouseConfigured()) {
    await init();
    await ch(`INSERT INTO ${DB()}.events FORMAT JSONEachRow`, { body: nd });
  } else {
    await mkdir(LOCAL_DIR, { recursive: true });
    await appendFile(path.join(LOCAL_DIR, 'events.jsonl'), nd + '\n');
  }
  return rows.length;
}

export async function submitScore(s, auth) {
  const row = {
    player: str(auth?.name || s.player, 16) || 'anonymous',
    verified: auth ? 1 : 0,
    level_id: str(s.level, 40),
    level_name: str(s.levelName, 60),
    score: Math.round(num(s.score, 0, 1e7)),
    kills: Math.round(num(s.kills, 0, 5000)),
    total_kills: Math.round(num(s.totalKills, 0, 5000)),
    items: Math.round(num(s.items, 0, 5000)),
    time_s: num(s.time, 0, 36000),
    accuracy: num(s.accuracy, 0, 1),
    difficulty: str(s.difficulty, 12) || 'normal',
  };
  if (clickhouseConfigured()) {
    await init();
    await ch(`INSERT INTO ${DB()}.scores FORMAT JSONEachRow`, { body: JSON.stringify(row) });
  } else {
    await mkdir(LOCAL_DIR, { recursive: true });
    await appendFile(path.join(LOCAL_DIR, 'scores.jsonl'), JSON.stringify({ ...row, ts: new Date().toISOString() }) + '\n');
  }
  return row;
}

async function localRows(file) {
  const f = path.join(LOCAL_DIR, file);
  if (!existsSync(f)) return [];
  return (await readFile(f, 'utf8')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Per-cell counts of deaths (players) and kills (monsters) for a level. */
export async function heatmap(level) {
  level = str(level, 40);
  if (clickhouseConfigured()) {
    await init();
    return ch(
      `SELECT event, toUInt16(floor(x)) AS cx, toUInt16(floor(y)) AS cy, count() AS n
       FROM ${DB()}.events
       WHERE level_id = {lvl:String} AND event IN ('death', 'kill')
       GROUP BY event, cx, cy ORDER BY n DESC LIMIT 400`,
      { params: { lvl: level } },
    );
  }
  const agg = new Map();
  for (const r of await localRows('events.jsonl')) {
    if (r.level_id !== level || (r.event !== 'death' && r.event !== 'kill')) continue;
    const k = `${r.event}|${Math.floor(r.x)}|${Math.floor(r.y)}`;
    agg.set(k, (agg.get(k) || 0) + 1);
  }
  return [...agg].map(([k, n]) => { const [event, cx, cy] = k.split('|'); return { event, cx: +cx, cy: +cy, n }; }).sort((a, b) => b.n - a.n).slice(0, 400);
}

export async function leaderboard(level) {
  level = str(level, 40);
  if (clickhouseConfigured()) {
    await init();
    const where = level ? 'WHERE level_id = {lvl:String}' : '';
    return ch(
      `SELECT player, max(score) AS best, argMax(level_name, score) AS level_name, argMax(time_s, score) AS time_s,
              argMax(kills, score) AS kills, argMax(total_kills, score) AS total_kills, max(verified) AS verified, count() AS runs
       FROM ${DB()}.scores ${where}
       GROUP BY player ORDER BY verified DESC, best DESC LIMIT 15`,
      { params: { lvl: level } },
    );
  }
  const best = new Map();
  for (const r of await localRows('scores.jsonl')) {
    if (level && r.level_id !== level) continue;
    const b = best.get(r.player);
    if (!b || r.score > b.best) best.set(r.player, { player: r.player, best: r.score, level_name: r.level_name, time_s: r.time_s, kills: r.kills, total_kills: r.total_kills, verified: r.verified, runs: (b?.runs || 0) + 1 });
    else b.runs++;
  }
  return [...best.values()].sort((a, b) => b.verified - a.verified || b.best - a.best).slice(0, 15);
}

/** Live analytics for the stats page. */
export async function dashboard() {
  if (clickhouseConfigured()) {
    await init();
    const db = DB();
    const [totals, byTarget, byWeapon, byLevel, perMinute] = await Promise.all([
      ch(`SELECT countIf(event='kill') AS kills, countIf(event='death') AS deaths, countIf(event='shot') AS shots,
                 countIf(event='hit') AS hits, uniqExact(session_id) AS sessions, uniqExact(player) AS players, count() AS events
          FROM ${db}.events`),
      ch(`SELECT target, count() AS n FROM ${db}.events WHERE event='kill' AND target != '' GROUP BY target ORDER BY n DESC LIMIT 8`),
      ch(`SELECT weapon, countIf(event='shot') AS shots, countIf(event='hit') AS hits, round(hits / greatest(shots, 1), 3) AS accuracy
          FROM ${db}.events WHERE weapon != '' GROUP BY weapon ORDER BY shots DESC LIMIT 6`),
      ch(`SELECT level_id, countIf(event='death') AS deaths, countIf(event='level_end') AS clears, countIf(event='level_start') AS starts
          FROM ${db}.events GROUP BY level_id ORDER BY starts DESC LIMIT 10`),
      ch(`SELECT toStartOfMinute(ts) AS minute, count() AS n FROM ${db}.events WHERE ts > now() - INTERVAL 1 HOUR GROUP BY minute ORDER BY minute`),
    ]);
    return { backend: 'clickhouse', totals: totals[0], byTarget, byWeapon, byLevel, perMinute };
  }
  const ev = await localRows('events.jsonl');
  const totals = { kills: 0, deaths: 0, shots: 0, hits: 0, events: ev.length };
  const t = new Map(), w = new Map(), l = new Map();
  const sessions = new Set(), players = new Set();
  for (const r of ev) {
    sessions.add(r.session_id); players.add(r.player);
    if (r.event === 'kill') { totals.kills++; if (r.target) t.set(r.target, (t.get(r.target) || 0) + 1); }
    if (r.event === 'death') totals.deaths++;
    if (r.event === 'shot' || r.event === 'hit') {
      totals[r.event + 's']++;
      const x = w.get(r.weapon) || { weapon: r.weapon, shots: 0, hits: 0 };
      x[r.event + 's']++;
      w.set(r.weapon, x);
    }
    const lv = l.get(r.level_id) || { level_id: r.level_id, deaths: 0, clears: 0, starts: 0 };
    if (r.event === 'death') lv.deaths++;
    if (r.event === 'level_end') lv.clears++;
    if (r.event === 'level_start') lv.starts++;
    l.set(r.level_id, lv);
  }
  totals.sessions = sessions.size;
  totals.players = players.size;
  const perMin = new Map();
  const cutoff = Date.now() - 3600_000;
  for (const r of ev) {
    const t = Date.parse(r.ts + 'Z');
    if (!(t > cutoff)) continue;
    const m = new Date(Math.floor(t / 60_000) * 60_000).toISOString().slice(11, 16);
    perMin.set(m, (perMin.get(m) || 0) + 1);
  }
  return {
    backend: 'local',
    totals,
    byTarget: [...t].map(([target, n]) => ({ target, n })).sort((a, b) => b.n - a.n).slice(0, 8),
    byWeapon: [...w.values()].map((x) => ({ ...x, accuracy: x.shots ? +(x.hits / x.shots).toFixed(3) : 0 })),
    byLevel: [...l.values()],
    perMinute: [...perMin].sort().map(([minute, n]) => ({ minute, n })),
  };
}
