// API helpers + batched gameplay telemetry (stored in ClickHouse by the server).
export async function api(path, { method = 'GET', body, token, raw } = {}) {
  const headers = {};
  if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { method, headers, body: raw ? body : body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) throw Object.assign(new Error(data?.error || 'Request failed (' + res.status + ')'), { status: res.status });
  return data;
}

function sid() {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Telemetry {
  constructor() {
    this.session = sid();
    this.queue = [];
    this.level = '';
    this.player = localStorage.getItem('brewtal.callsign') || 'anonymous';
    this.timer = setInterval(() => this.flush(), 4000);
    addEventListener('pagehide', () => this.flush(true));
  }
  setLevel(id) {
    this.flush();
    this.level = id;
  }
  track(event, d = {}) {
    if (!this.level) return;
    this.queue.push({ event, t: Date.now(), x: d.x, y: d.y, weapon: d.weapon, target: d.target, value: d.value });
    if (this.queue.length > 200) this.flush();
  }
  flush(beacon = false) {
    if (!this.queue.length || !this.level) return;
    const payload = JSON.stringify({ session: this.session, player: this.player, level: this.level, events: this.queue.splice(0) });
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/events', new Blob([payload], { type: 'application/json' }));
      return;
    }
    fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(() => {});
  }
}
