// Live ClickHouse dashboard.
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function bars(target, rows, label, value, fmt = (v) => v) {
  const max = Math.max(1, ...rows.map((r) => Number(r[value]) || 0));
  target.replaceChildren(...(rows.length ? rows : [{ [label]: 'no data yet', [value]: 0 }]).map((r) => {
    const row = el('div', 'bar');
    const i = el('i');
    i.style.width = (100 * (Number(r[value]) || 0)) / max + '%';
    const track = el('div');
    track.append(i);
    row.append(el('span', null, String(r[label] || '—')), track, el('em', null, String(fmt(r[value]))));
    return row;
  }));
}

async function refresh() {
  try {
    const res = await fetch('/api/dashboard');
    const d = await res.json();
    if (!res.ok) throw new Error(d.error);
    $('#backend').textContent = '(backend: ' + d.backend + ')';
    const t = d.totals || {};
    const acc = Number(t.shots) ? Math.round((100 * Number(t.hits)) / Number(t.shots)) + '%' : '—';
    $('#kpis').replaceChildren(...[
      ['Events', t.events], ['Kills', t.kills], ['Deaths', t.deaths], ['Shots', t.shots], ['Accuracy', acc], ['Players', t.players], ['Sessions', t.sessions],
    ].map(([k, v]) => { const b = el('div', 'kpi'); b.append(el('b', null, String(v ?? 0)), el('span', null, k)); return b; }));
    bars($('#targets'), d.byTarget || [], 'target', 'n');
    bars($('#weapons'), d.byWeapon || [], 'weapon', 'accuracy', (v) => Math.round(Number(v) * 100) + '%');
    bars($('#levels'), (d.byLevel || []).map((l) => ({ ...l, label: `${l.level_id}`, v: `${l.starts}/${l.clears}/${l.deaths}`, n: Number(l.starts) })), 'label', 'n', () => '');
    for (const [i, row] of [...$('#levels').children].entries()) {
      const l = d.byLevel[i];
      if (l) row.lastChild.textContent = `${l.starts}/${l.clears}/${l.deaths}`;
    }
    const pm = d.perMinute || [];
    const max = Math.max(1, ...pm.map((p) => Number(p.n)));
    $('#spark').replaceChildren(...pm.map((p) => { const i = el('i'); i.style.height = (100 * Number(p.n)) / max + '%'; i.title = p.minute + ': ' + p.n; return i; }));
    if (!pm.length) $('#spark').replaceChildren(el('span', 'muted small', d.backend === 'clickhouse' ? 'no events in the last hour' : 'per-minute series needs ClickHouse'));
  } catch (e) {
    $('#backend').textContent = '(error: ' + e.message + ')';
  }
}
refresh();
setInterval(refresh, 5000);
