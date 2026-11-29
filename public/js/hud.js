// Status bar, first-person weapon, messages, subtitles, boss bar and the automap (with ClickHouse heat).
import { WEAPONS } from './game.js';
import { ARTICLE_COLOR } from './vocab.js';

const CREMA = '#f3c77a';
const FONT = '"Silkscreen", "VT323", ui-monospace, monospace';

export function drawWeapon(ctx, game, W, H, opts = {}) {
  const p = game.player;
  if (p.dead) return;
  if (game.learn) return drawDuden(ctx, game, W, H, opts);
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

const DUDEN = { light: '#ffdb4d', mid: '#f5bf00', dark: '#c98f00', edge: '#7a5200', red: '#d7141a' };

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function skinFill(ctx, x0, x1) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, '#b97a52'); g.addColorStop(0.5, '#e6ae84'); g.addColorStop(1, '#a86a45');
  return g;
}

/**
 * Learn mode: the player holds a Duden instead of a gun. It fires only when a word is said right:
 * the pages flare in the article's colour and the word flies out (the projectile itself is a
 * world sprite, see Game.dudenShot). A wrong word makes the book shake "no".
 */
function drawDuden(ctx, game, W, H, { charging = false } = {}) {
  const p = game.player, t = game.time;
  const s = H / 330;
  const bw = 100 * s, bh = 132 * s;
  const dx = -13 * s, dy = -15 * s; // oblique depth: the spine (left) and the page block (top) show
  const bobX = Math.cos(p.bobPhase * 0.5) * 8 * Math.min(1, Math.abs(p.bob) + (p.moving ? 0.4 : 0));
  const bobY = Math.abs(Math.sin(p.bobPhase * 0.5)) * 8 * (p.moving ? 1 : 0);
  const shot = p.book, since = shot ? t - shot.t : 9;
  const kick = since < 0.3 ? Math.sin((since / 0.3) * Math.PI) * (shot.strong ? 1 : 0.6) : 0;
  const nope = t - p.bookNope;
  const shake = nope < 0.45 ? Math.sin(nope * 42) * (1 - nope / 0.45) * 9 * s : 0;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.translate(W / 2 + W * 0.15 + bobX + shake, H - bh * 0.4 + bobY - kick * 22 * s);
  ctx.rotate(-0.07 - kick * 0.12);
  const x0 = -bw / 2, y0 = -bh / 2, x1 = x0 + bw, y1 = y0 + bh;
  const quad = (pts, fill) => {
    ctx.beginPath(); ctx.moveTo(...pts[0]); for (const q of pts.slice(1)) ctx.lineTo(...q); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
  };
  // glow over the pages: soft while listening, a flare in the article's colour when it fires
  const gx = x0 + bw / 2 + dx / 2, gy = y0 + dy / 2;
  const glow = (color, a, r) => {
    const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, r);
    g.addColorStop(0, rgba(color, a)); g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, r, 0, 7); ctx.fill();
  };
  if (charging && since > 0.3) glow('#fff2c4', 0.28 + 0.12 * Math.sin(t * 9), 62 * s);
  if (since < 0.45) glow(shot.color, 0.85 * (1 - since / 0.45), (50 + 120 * since) * s);
  // page block on top, cover edges front and back
  quad([[x0, y0], [x1, y0], [x1 + dx, y0 + dy], [x0 + dx, y0 + dy]], DUDEN.dark);
  quad([[x0 + 2 * s, y0 - 1.5 * s], [x1 - 1.5 * s, y0 - 1.5 * s], [x1 + dx * 0.9, y0 + dy * 0.85], [x0 + dx * 0.9 + 2 * s, y0 + dy * 0.85]], '#f2e8cf');
  ctx.strokeStyle = 'rgba(120,95,60,0.45)';
  ctx.lineWidth = Math.max(1, 0.8 * s);
  for (let i = 1; i < 6; i++) {
    const k = 0.1 + (i / 6) * 0.72;
    ctx.beginPath(); ctx.moveTo(x0 + 2 * s + dx * k, y0 + dy * k); ctx.lineTo(x1 - 1.5 * s + dx * k, y0 + dy * k); ctx.stroke();
  }
  if (since < 0.45) quad([[x0, y0], [x1, y0], [x1 + dx, y0 + dy], [x0 + dx, y0 + dy]], rgba(shot.color, 0.7 * (1 - since / 0.45)));
  // spine
  const sg = ctx.createLinearGradient(x0 + dx, 0, x0, 0);
  sg.addColorStop(0, DUDEN.dark); sg.addColorStop(0.6, DUDEN.mid); sg.addColorStop(1, DUDEN.dark);
  quad([[x0 + dx, y0 + dy], [x0, y0], [x0, y1], [x0 + dx, y1 + dy]], sg);
  quad([[x0 + dx, y0 + dy + bh * 0.52], [x0, y0 + bh * 0.52], [x0, y0 + bh * 0.66], [x0 + dx, y0 + dy + bh * 0.66]], '#16120c');
  quad([[x0 + dx, y0 + dy + bh * 0.1], [x0, y0 + bh * 0.1], [x0, y0 + bh * 0.13], [x0 + dx, y0 + dy + bh * 0.13]], DUDEN.red);
  // front cover
  const cg = ctx.createLinearGradient(x0, y0, x1, y1);
  cg.addColorStop(0, DUDEN.light); cg.addColorStop(0.55, DUDEN.mid); cg.addColorStop(1, DUDEN.dark);
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.roundRect(x0, y0, bw, bh, [1, 3 * s, 3 * s, 1]); ctx.fill();
  ctx.strokeStyle = DUDEN.edge; ctx.lineWidth = Math.max(1, 1.2 * s); ctx.stroke();
  ctx.textBaseline = 'middle';
  let fs = Math.round(26 * s);
  ctx.font = `bold ${fs}px ${FONT}`;
  while (ctx.measureText('DUDEN').width > bw * 0.84 && fs > 8) ctx.font = `bold ${--fs}px ${FONT}`;
  const tw = ctx.measureText('DUDEN').width;
  ctx.fillStyle = 'rgba(90,30,0,0.35)';
  ctx.fillText('DUDEN', -tw / 2 + 1.5 * s, y0 + bh * 0.2 + 1.5 * s);
  ctx.fillStyle = DUDEN.red;
  ctx.fillText('DUDEN', -tw / 2, y0 + bh * 0.2);
  ctx.font = `${Math.max(7, Math.round(7.5 * s))}px ${FONT}`;
  ctx.fillStyle = '#3a2600';
  for (const [i, line] of ['Die deutsche', 'Rechtschreibung'].entries()) ctx.fillText(line, -ctx.measureText(line).width / 2, y0 + bh * (0.36 + i * 0.075));
  // black band with the colour code
  ctx.fillStyle = '#16120c';
  ctx.fillRect(x0, y0 + bh * 0.52, bw, bh * 0.14);
  ctx.font = `bold ${Math.max(8, Math.round(10 * s))}px ${FONT}`;
  const arts = ['der', 'die', 'das'], gap = 7 * s;
  const aw = arts.map((a) => ctx.measureText(a).width);
  let ax = -(aw.reduce((a, b) => a + b, 0) + gap * 2) / 2;
  arts.forEach((a, i) => { ctx.fillStyle = ARTICLE_COLOR[a]; ctx.fillText(a, ax, y0 + bh * 0.59); ax += aw[i] + gap; });
  // sheen
  const hg = ctx.createLinearGradient(x0, y0, x0 + bw * 0.6, y0 + bh * 0.5);
  hg.addColorStop(0, 'rgba(255,255,255,0.22)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg;
  ctx.fillRect(x0, y0, bw, bh * 0.5);
  // the right hand: palm along the right edge, thumb across the cover, sleeve out of the frame
  ctx.fillStyle = '#3b2416';
  ctx.beginPath(); ctx.moveTo(x1 - 8 * s, y1 - 8 * s); ctx.lineTo(x1 + 40 * s, y1 - 22 * s); ctx.lineTo(x1 + 70 * s, y1 + 60 * s); ctx.lineTo(x1 - 6 * s, y1 + 60 * s); ctx.fill();
  ctx.fillStyle = skinFill(ctx, x1 - 12 * s, x1 + 30 * s);
  ctx.beginPath(); ctx.roundRect(x1 - 12 * s, y0 + bh * 0.5, 40 * s, bh * 0.62, 14 * s); ctx.fill();
  ctx.save();
  ctx.translate(x1 - 24 * s, y0 + bh * 0.8);
  ctx.rotate(-0.62);
  ctx.fillStyle = skinFill(ctx, -9 * s, 9 * s);
  ctx.beginPath(); ctx.roundRect(-9 * s, -34 * s, 18 * s, 50 * s, 9 * s); ctx.fill();
  ctx.strokeStyle = 'rgba(80,40,20,0.45)'; ctx.lineWidth = Math.max(1, s);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,225,200,0.75)';
  ctx.beginPath(); ctx.roundRect(-5.5 * s, -31 * s, 11 * s, 12 * s, 5 * s); ctx.fill();
  ctx.restore();
  // the word bursts out of the pages as letters
  if (since < 0.5) {
    const letters = [...shot.word.replace(/\s+/g, '')];
    ctx.globalAlpha = 1 - since / 0.5;
    ctx.font = `bold ${Math.round(13 * s)}px ${FONT}`;
    ctx.lineWidth = 3 * s;
    ctx.strokeStyle = '#1a0f08';
    const n = shot.strong ? 9 : 5;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + ((i / (n - 1)) - 0.5) * 1.5 - 0.25;
      const d = since * (170 + (i % 3) * 45) * s;
      const lx = gx + Math.cos(a) * d, ly = gy + Math.sin(a) * d - since * since * 60 * s;
      const ch = letters[i % letters.length];
      ctx.strokeText(ch, lx, ly);
      ctx.fillStyle = i % 2 ? shot.color : '#fff2c4';
      ctx.fillText(ch, lx, ly);
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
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
  else if (!game.player.dead) line = 'Hold T: say the word above a monster to fire the Duden · Enter: type it';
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
  if (game.learn) {
    // words said right at least once, of all the level asks
    box(6, 92, 'LEARNED');
    const learned = [...game.wordStats.values()].filter((w) => w.perfect > 0).length;
    const txt = `${learned}/${game.words.length}`;
    let fs = 30;
    ctx.font = `bold ${fs}px ${FONT}`;
    while (ctx.measureText(txt).width > 80 && fs > 12) ctx.font = `bold ${--fs}px ${FONT}`;
    const tw = ctx.measureText(txt).width;
    ctx.fillStyle = '#000'; ctx.fillText(txt, 6 + 46 - tw / 2 + 2, 42);
    ctx.fillStyle = '#5fd08a'; ctx.fillText(txt, 6 + 46 - tw / 2, 40);
  } else {
    // ammo
    box(6, 92, 'AMMO');
    big(wdef.ammo ? String(p.ammo[wdef.ammo]) : '∞', 6, 92);
  }
  // health
  box(104, 104, 'HEALTH');
  big(Math.ceil(p.health) + '%', 104, 104, p.health > 50 ? CREMA : p.health > 25 ? '#ffb347' : '#ff5a4f');
  // weapons
  box(214, 86, 'ARMS');
  if (game.learn) {
    // a tiny Duden: the only weapon in learn mode
    ctx.fillStyle = DUDEN.dark; ctx.fillRect(229, 13, 5, 30);
    ctx.fillStyle = DUDEN.mid; ctx.fillRect(234, 11, 52, 30);
    ctx.fillStyle = '#16120c'; ctx.fillRect(234, 29, 52, 6);
    ctx.font = `bold 11px ${FONT}`;
    ctx.fillStyle = DUDEN.red;
    ctx.fillText('DUDEN', 260 - ctx.measureText('DUDEN').width / 2, 24);
  } else {
    ctx.font = `bold 16px ${FONT}`;
    Object.entries(WEAPONS).forEach(([k, w], i) => {
      const x = 226 + (i % 2) * 34, y = 24 + Math.floor(i / 2) * 20;
      ctx.fillStyle = p.weapon === k ? '#fff2c4' : p.owned[k] ? CREMA : '#4d3423';
      ctx.fillText(String(w.slot), x, y);
    });
  }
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
  if (game.learn) {
    const w = game.stats.words;
    [['✔', w.perfect, 'right', '#5fd08a'], ['½', w.close, 'article', '#ffb347'], ['✘', w.missed, 'missed', '#ff6b6b']].forEach(([sym, v, n, c], i) => {
      ctx.fillStyle = c; ctx.fillText(sym, 532, 22 + i * 16);
      ctx.fillStyle = CREMA; ctx.fillText(String(v), 546, 22 + i * 16);
      ctx.fillStyle = '#b08d57'; ctx.fillText(n, 572, 22 + i * 16);
    });
  } else {
    const inv = [['BULL', p.ammo.bullets, 200], ['SHEL', p.ammo.shells, 50], ['STEM', p.ammo.steam, 30]];
    inv.forEach(([n, v, m], i) => {
      ctx.fillStyle = '#b08d57'; ctx.fillText(n, 532, 22 + i * 16);
      ctx.fillStyle = CREMA; ctx.fillText(`${v}/${m}`, 568, 22 + i * 16);
    });
  }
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
