// Status bar, first-person weapon, messages, subtitles, boss bar and the automap (with ClickHouse heat).
import { WEAPONS } from './game.js';

const CREMA = '#f3c77a';
const FONT = '"Silkscreen", "VT323", ui-monospace, monospace';

export function drawWeapon(ctx, game, W, H) {
  const p = game.player;
  if (p.dead) return;
  const handle = game.weaponHandles[p.weapon];
  const img = handle.canvas;
  const wdef = WEAPONS[p.weapon];
  const targetH = H * (p.weapon === 'tamper' ? 0.42 : p.weapon === 'pistol' ? 0.44 : 0.5);
  const scale = targetH / img.height;
  let w = img.width * scale, h = img.height * scale;
  if (w > W * 0.62) { const k = (W * 0.62) / w; w *= k; h *= k; }
  const bobX = Math.cos(p.bobPhase * 0.5) * 8 * Math.min(1, Math.abs(p.bob) + (p.moving ? 0.4 : 0));
  const bobY = Math.abs(Math.sin(p.bobPhase * 0.5)) * 8 * (p.moving ? 1 : 0);
  const switching = p.switchT > 0 ? p.switchT * 4 * h * 0.5 : 0;
  let x = W / 2 - w / 2 + bobX;
  let y = H - h * 0.92 + bobY + switching + p.recoil * 14;
  if (wdef.melee && p.cooldown > 0) {
    // jab forward
    const k = Math.sin(Math.min(1, (wdef.cooldown - p.cooldown) / wdef.cooldown) * Math.PI);
    y -= k * h * 0.25;
    x -= k * w * 0.12;
  }
  // muzzle flash behind/above the weapon
  if (p.flash > 0.2 && !wdef.melee) {
    const fx = x + w / 2, fy = y + h * 0.08;
    const r = (p.weapon === 'shotgun' ? 70 : 50) * p.flash;
    const g = ctx.createRadialGradient(fx, fy, 2, fx, fy, r);
    g.addColorStop(0, 'rgba(255,255,230,0.95)');
    g.addColorStop(0.35, 'rgba(255,200,80,0.8)');
    g.addColorStop(1, 'rgba(255,90,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(fx, fy, r, 0, 7); ctx.fill();
  }
  ctx.imageSmoothingEnabled = true;
  // shade weapon a little with level light
  ctx.drawImage(img, x, y, w, h);
  if (p.rush > 0) {
    ctx.globalAlpha = 0.15 + 0.1 * Math.sin(game.time * 10);
    ctx.fillStyle = '#7b4a1e';
    ctx.globalAlpha = 1;
  }
}

export function drawOverlay(ctx, game, W, H, opts = {}) {
  const p = game.player;
  // crosshair
  if (!p.dead && opts.crosshair !== false) {
    ctx.fillStyle = 'rgba(255,240,200,0.8)';
    ctx.fillRect(W / 2 - 1, H / 2 - 6, 2, 4); ctx.fillRect(W / 2 - 1, H / 2 + 2, 2, 4);
    ctx.fillRect(W / 2 - 6, H / 2 - 1, 4, 2); ctx.fillRect(W / 2 + 2, H / 2 - 1, 4, 2);
  }
  // messages (top-left)
  ctx.font = `14px ${FONT}`;
  ctx.textBaseline = 'top';
  let y = 8;
  for (const m of game.msgs) {
    const age = game.time - m.t;
    if (age > 4) continue;
    ctx.globalAlpha = Math.min(1, 4 - age);
    ctx.fillStyle = '#000';
    ctx.fillText(m.text, 11, y + 1);
    ctx.fillStyle = CREMA;
    ctx.fillText(m.text, 10, y);
    y += 17;
  }
  ctx.globalAlpha = 1;
  // subtitles (bottom)
  if (game.sub && game.time - game.sub.t < 4) {
    const s = game.sub;
    ctx.font = `15px ${FONT}`;
    // word-wrap so long lines (boss intros, AI-written taunts) stay on the low-res canvas,
    // then narrow the wrap width while the line count holds so no word is left alone
    if (s.wrapW !== W) {
      const words = `${s.who}: "${s.text}"`.split(' ');
      const wrap = (max) => {
        const lines = [];
        for (const word of words) {
          const last = lines.length - 1;
          if (last >= 0 && ctx.measureText(lines[last] + ' ' + word).width <= max) lines[last] += ' ' + word;
          else lines.push(word);
        }
        return lines;
      };
      let max = W - 32;
      s.lines = wrap(max);
      while (s.lines.length > 1 && max > 120) {
        const tighter = wrap(max - 16);
        if (tighter.length > s.lines.length) break;
        s.lines = tighter;
        max -= 16;
      }
      s.wrapW = W;
    }
    s.lines.forEach((line, i) => {
      const tw = ctx.measureText(line).width;
      const ly = H - 46 - (s.lines.length - 1 - i) * 22;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(W / 2 - tw / 2 - 8, ly, tw + 16, 22);
      ctx.fillStyle = '#ff8f6b';
      ctx.fillText(line, W / 2 - tw / 2, ly + 4);
    });
  }
  // boss bar
  const b = game.boss;
  if (b && game.bossAwake && b.state !== 'dead') {
    const bw = W * 0.6, bx = (W - bw) / 2, by = 30;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(bx - 3, by - 3, bw + 6, 16);
    ctx.fillStyle = '#5a0b0b';
    ctx.fillRect(bx, by, bw, 10);
    ctx.fillStyle = b.stunT > 0 ? '#6fa8ff' : '#e0301e';
    ctx.fillRect(bx, by, (bw * Math.max(0, b.hp)) / b.maxHp, 10);
    ctx.font = `13px ${FONT}`;
    ctx.fillStyle = CREMA;
    const name = b.def.name.toUpperCase() + (b.stunT > 0 ? '  (STUNNED)' : '');
    ctx.fillText(name, W / 2 - ctx.measureText(name).width / 2, by + 14);
    if (opts.canTalk) {
      const hint = opts.talking ? '● RECORDING… release T to unleash your insult' : 'Hold T to trash-talk the boss (mic)';
      ctx.font = `11px ${FONT}`;
      ctx.fillStyle = opts.talking ? '#ff6b6b' : 'rgba(243,199,122,0.75)';
      ctx.fillText(hint, W / 2 - ctx.measureText(hint).width / 2, by + 30);
    }
  }
  // caffeine rush
  if (p.rush > 0) {
    ctx.font = `13px ${FONT}`;
    ctx.fillStyle = '#ffb347';
    const t = `CAFFEINE RUSH ${p.rush.toFixed(1)}s`;
    ctx.fillText(t, W - ctx.measureText(t).width - 10, 8);
  }
  // death
  if (p.dead) {
    ctx.fillStyle = `rgba(80,0,0,${Math.min(0.55, p.deadT * 0.5)})`;
    ctx.fillRect(0, 0, W, H);
    if (p.deadT > 1) {
      ctx.font = `34px ${FONT}`;
      ctx.fillStyle = '#ffdddd';
      const t = 'YOU DIED';
      ctx.fillText(t, W / 2 - ctx.measureText(t).width / 2, H / 2 - 30);
      ctx.font = `14px ${FONT}`;
      const s = 'Click or press E to try again';
      ctx.fillText(s, W / 2 - ctx.measureText(s).width / 2, H / 2 + 14);
    }
  }
}

// the colour code German teachers use for the three genders
export const ARTICLE_COLOR = { der: '#5aa9ff', die: '#ff6b6b', das: '#5fd08a' };

function shadowText(ctx, text, x, y, color) {
  ctx.fillStyle = '#000';
  ctx.fillText(text, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** Learn mode: listening state, what Gradium heard, and the word itself (article in colour) after each try. */
export function drawLearn(ctx, game, W, H, { talking, busy, last, typing } = {}) {
  ctx.textBaseline = 'top';
  const f = game.wordFlash;
  const age = f ? game.time - f.t : 99;
  if (f && age < 3.5) {
    ctx.globalAlpha = Math.min(1, (3.5 - age) * 2);
    const [article, ...rest] = f.w.de.split(' ');
    const noun = ' ' + rest.join(' ');
    const head = f.status === 'perfect' ? '✔ RICHTIG!' : f.status === 'close' ? (f.said ? `FAST! ${article.toUpperCase()}, NOT ${f.said.toUpperCase()}` : 'FAST! WITH THE ARTICLE:') : '✘ THAT ONE IS:';
    const headColor = f.status === 'perfect' ? '#5fd08a' : f.status === 'close' ? '#ffb347' : '#ff6b6b';
    const y = H - 128; // above the subtitles, clear of the message log and the monsters' cards
    ctx.font = `13px ${FONT}`;
    const hw = ctx.measureText(head).width;
    ctx.font = `bold 28px ${FONT}`;
    const aw = ctx.measureText(article).width, nw = ctx.measureText(noun).width;
    ctx.font = `13px ${FONT}`;
    const en = '= ' + f.w.en;
    const ew = ctx.measureText(en).width;
    const bw = Math.max(hw, aw + nw, ew) + 28;
    ctx.fillStyle = 'rgba(20,12,6,0.78)';
    ctx.fillRect(W / 2 - bw / 2, y - 6, bw, 76);
    ctx.strokeStyle = headColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(W / 2 - bw / 2 + 1, y - 5, bw - 2, 74);
    shadowText(ctx, head, W / 2 - hw / 2, y, headColor);
    ctx.font = `bold 28px ${FONT}`;
    const x0 = W / 2 - (aw + nw) / 2;
    shadowText(ctx, article, x0, y + 18, ARTICLE_COLOR[article] || CREMA);
    shadowText(ctx, noun, x0 + aw, y + 18, '#fff2c4');
    ctx.font = `13px ${FONT}`;
    shadowText(ctx, en, W / 2 - ew / 2, y + 52, '#b08d57');
    ctx.globalAlpha = 1;
  }
  ctx.font = `12px ${FONT}`;
  let line = '', color = 'rgba(243,199,122,0.7)';
  if (talking) { line = '● LISTENING… say it with der / die / das, then let go of T'; color = '#ff6b6b'; }
  else if (busy) { line = 'Gradium is listening to your German…'; color = '#ffb347'; }
  else if (typing) { line = 'Type the word with its article, then press Enter'; color = '#9fd3ff'; }
  else if (last && game.time - last.t < 4 && last.heard) { line = `${last.typed ? 'You typed' : 'Gradium heard'}: "${last.heard.slice(0, 48)}"`; color = '#9fd3ff'; }
  else if (!game.player.dead) line = 'Hold T: say the word above a monster · Enter: type it';
  if (line) {
    const lw = ctx.measureText(line).width;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(W / 2 - lw / 2 - 6, H - 20, lw + 12, 17);
    ctx.fillStyle = color;
    ctx.fillText(line, W / 2 - lw / 2, H - 17);
  }
}

export function drawStatusBar(ctx, game, W, H) {
  const p = game.player;
  // background
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3b2416');
  g.addColorStop(1, '#1d110a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#7a5130';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);
  const box = (x, w, label) => {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x, 6, w, H - 12);
    ctx.strokeStyle = '#5a3a22';
    ctx.strokeRect(x + 0.5, 6.5, w - 1, H - 13);
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = '#b08d57';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, x + w / 2 - ctx.measureText(label).width / 2, H - 10);
  };
  const big = (txt, x, w, color = CREMA) => {
    ctx.font = `bold 30px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    const tw = ctx.measureText(txt).width;
    ctx.fillStyle = '#000';
    ctx.fillText(txt, x + w / 2 - tw / 2 + 2, 42);
    ctx.fillStyle = color;
    ctx.fillText(txt, x + w / 2 - tw / 2, 40);
  };
  const wdef = WEAPONS[p.weapon];
  // ammo
  box(6, 92, 'AMMO');
  big(wdef.ammo ? String(p.ammo[wdef.ammo]) : '∞', 6, 92);
  // health
  box(104, 104, 'HEALTH');
  big(Math.ceil(p.health) + '%', 104, 104, p.health > 50 ? CREMA : p.health > 25 ? '#ffb347' : '#ff5a4f');
  // weapons
  box(214, 86, 'ARMS');
  ctx.font = `bold 16px ${FONT}`;
  Object.entries(WEAPONS).forEach(([k, w], i) => {
    const x = 226 + (i % 2) * 34, y = 24 + Math.floor(i / 2) * 20;
    ctx.fillStyle = p.weapon === k ? '#fff2c4' : p.owned[k] ? CREMA : '#4d3423';
    ctx.fillText(String(w.slot), x, y);
  });
  // portrait
  const face = game.faceHandle.canvas;
  const fx = W / 2 - 4, fw = 66;
  ctx.fillStyle = '#120a05';
  ctx.fillRect(306, 4, fw, H - 8);
  const k = Math.min((fw - 6) / face.width, (H - 14) / face.height);
  const iw = face.width * k, ih = face.height * k;
  ctx.drawImage(face, 306 + (fw - iw) / 2, 4 + (H - 8 - ih) / 2, iw, ih);
  // pain overlay on portrait
  const painK = 1 - p.health / 100;
  if (painK > 0) { ctx.fillStyle = `rgba(160,0,0,${Math.min(0.55, painK * 0.6 + p.hurt * 0.3)})`; ctx.fillRect(306, 4, fw, H - 8); }
  if (p.rush > 0) { ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3; ctx.strokeRect(307.5, 5.5, fw - 3, H - 11); }
  void fx;
  // armor
  box(378, 100, 'ARMOR');
  big(Math.ceil(p.armor) + '%', 378, 100, '#9fd3ff');
  // keys
  box(484, 34, 'KEY');
  if (p.keys.blue) { ctx.fillStyle = '#2f6dff'; ctx.fillRect(492, 16, 18, 26); ctx.fillStyle = '#cfe0ff'; ctx.fillRect(496, 20, 10, 4); }
  // inventory
  box(524, W - 530, '');
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = 'alphabetic';
  const inv = [['BULL', p.ammo.bullets, 200], ['SHEL', p.ammo.shells, 50], ['STEM', p.ammo.steam, 30]];
  inv.forEach(([n, v, m], i) => {
    ctx.fillStyle = '#b08d57'; ctx.fillText(n, 532, 22 + i * 16);
    ctx.fillStyle = CREMA; ctx.fillText(`${v}/${m}`, 568, 22 + i * 16);
  });
}

export function drawAutomap(ctx, game, W, H, heat) {
  const { w, h, cells, seen, doors } = game.world;
  const p = game.player;
  ctx.fillStyle = 'rgba(10,6,3,0.82)';
  ctx.fillRect(0, 0, W, H);
  const s = Math.max(4, Math.min(Math.floor((W - 40) / w), Math.floor((H - 50) / h)));
  const ox = (W - w * s) / 2, oy = (H - h * s) / 2 + 8;
  const all = game.revealAll;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!seen[i] && !all) continue;
    const c = cells[i];
    if (c === 0) { ctx.fillStyle = 'rgba(243,199,122,0.10)'; ctx.fillRect(ox + x * s, oy + y * s, s, s); continue; }
    const d = doors.get(i);
    ctx.fillStyle = d ? (d.locked === '2fa' ? '#d04cff' : d.locked ? '#2f6dff' : '#c77d3a') : c === 6 || c === 7 ? '#2ecc71' : c >= 20 ? '#b08d57' : '#7a5130';
    // only draw walls touching floor
    if (!d && c !== 6 && c !== 7) {
      const edge = [i - 1, i + 1, i - w, i + w].some((n) => n >= 0 && n < w * h && cells[n] === 0);
      if (!edge) continue;
    }
    ctx.fillRect(ox + x * s, oy + y * s, s, s);
  }
  // ClickHouse heat: where players died (red) / monsters fell (green)
  if (heat?.length) {
    const max = Math.max(...heat.map((c) => c.n));
    for (const c of heat) {
      const a = 0.25 + 0.6 * (c.n / max);
      ctx.fillStyle = c.event === 'death' ? `rgba(255,40,40,${a})` : `rgba(80,230,120,${a * 0.6})`;
      const r = s * (0.35 + 0.5 * (c.n / max));
      ctx.beginPath(); ctx.arc(ox + (c.cx + 0.5) * s, oy + (c.cy + 0.5) * s, r, 0, 7); ctx.fill();
    }
  }
  // player
  const px = ox + p.x * s, py = oy + p.y * s;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(px + Math.cos(p.a) * s * 0.9, py + Math.sin(p.a) * s * 0.9);
  ctx.lineTo(px + Math.cos(p.a + 2.5) * s * 0.6, py + Math.sin(p.a + 2.5) * s * 0.6);
  ctx.lineTo(px + Math.cos(p.a - 2.5) * s * 0.6, py + Math.sin(p.a - 2.5) * s * 0.6);
  ctx.fill();
  ctx.font = `12px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = CREMA;
  ctx.fillText(`${game.level.name.toUpperCase()}  ·  kills ${game.stats.kills}/${game.stats.totalKills}  ·  items ${game.stats.items}/${game.stats.totalItems}`, 12, 8);
  ctx.fillStyle = '#ff6b6b';
  const legend = heat?.length ? `● other players' deaths   ` : '';
  ctx.fillText(legend, 12, H - 20);
  if (heat?.length) { ctx.fillStyle = '#50e678'; ctx.fillText('● monster kills  (live from ' + (game.heatBackend || 'ClickHouse') + ')', 12 + ctx.measureText(legend).width, H - 20); }
}
