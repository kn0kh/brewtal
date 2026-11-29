// BREWTAL gameplay: world, player, weapons, monsters, projectiles, pickups, doors, exit.
import { makeCanvas, canvasToTex } from './engine.js';
import { proceduralTexture, posterTexture } from './textures.js';
import { grade, rank, splitWord, ARTICLE_COLOR } from './vocab.js';

const DIFF = {
  easy: { dmg: 0.55, hp: 0.8, aggro: 0.8 },
  normal: { dmg: 1, hp: 1, aggro: 1 },
  hard: { dmg: 1.45, hp: 1.2, aggro: 1.25 },
};

export const WEAPONS = {
  tamper: { slot: 1, name: 'Coffee Tamper', ammo: null, cooldown: 0.42, melee: true, dmg: [18, 32], range: 1.35, art: 'a stainless steel coffee tamper held in a fist, first-person view from behind the hand' },
  pistol: { slot: 2, name: 'Pistol', ammo: 'bullets', cooldown: 0.3, pellets: 1, spread: 0.018, dmg: [10, 17] },
  shotgun: { slot: 3, name: 'Shotgun', ammo: 'shells', cooldown: 0.85, pellets: 7, spread: 0.085, dmg: [7, 12] },
  launcher: { slot: 4, name: 'Steam Launcher', ammo: 'steam', cooldown: 0.95, projectile: true, dmg: [70, 90], splash: 100, radius: 2.6 },
};
const AMMO_MAX = { bullets: 200, shells: 50, steam: 30 };

const ITEM_INFO = {
  h: { label: 'Picked up a first aid kit.', scale: 0.32 },
  H: { label: 'ESPRESSO! Caffeine rush!', scale: 0.3 },
  v: { label: 'Picked up a bulletproof vest.', scale: 0.38 },
  m: { label: 'Picked up a box of bullets.', scale: 0.25 },
  s: { label: 'Picked up shotgun shells.', scale: 0.25 },
  r: { label: 'Picked up steam canisters.', scale: 0.32 },
  S: { label: 'You got the SHOTGUN!', scale: 0.32 },
  L: { label: 'You got the STEAM LAUNCHER!', scale: 0.35 },
  k: { label: 'Picked up the blue keycard.', scale: 0.25 },
};

function rand(a, b) { return a + Math.random() * (b - a); }
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// learn mode: the picture a monster carries, on a white flash card that floats above its head
function wordCard(img) {
  const W = 120, H = 120, PAD = 12;
  const cv = makeCanvas(W, H);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#3b2416';
  c.beginPath(); c.roundRect(0, 0, W, H, 16); c.fill();
  c.fillStyle = '#fffaf0';
  c.beginPath(); c.roundRect(5, 5, W - 10, H - 10, 12); c.fill();
  const k = Math.min((W - 2 * PAD) / img.width, (H - 2 * PAD) / img.height);
  const w = img.width * k, h = img.height * k;
  const x = (W - w) / 2, y = (H - h) / 2;
  // dark outline around the shape, so pale objects (a white cup, a glass) still read on the white card
  const sil = makeCanvas(Math.ceil(w), Math.ceil(h));
  const s = sil.getContext('2d');
  s.drawImage(img, 0, 0, w, h);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = '#3b2416';
  s.fillRect(0, 0, w, h);
  for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) c.drawImage(sil, x + dx, y + dy);
  c.drawImage(img, x, y, w, h);
  return canvasToTex(cv);
}

// learn mode: the word the Duden fires, article in its colour, on a dark outline (the renderer
// draws alpha >= 128 only, so the edges are made crisp)
function wordShotTex(de) {
  const { article, noun } = splitWord(de);
  const font = 'bold 34px "Silkscreen", "VT323", ui-monospace, monospace';
  const m = makeCanvas(8, 8).getContext('2d');
  m.font = font;
  const aw = m.measureText(article + ' ').width, nw = m.measureText(noun).width;
  const cv = makeCanvas(Math.ceil(aw + nw + 20), 52);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.font = font;
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = 8;
  c.strokeStyle = '#1a0f08';
  c.strokeText(article + ' ' + noun, 10, 27);
  c.fillStyle = ARTICLE_COLOR[article] || '#f3c77a';
  c.fillText(article, 10, 27);
  c.fillStyle = '#fff2c4';
  c.fillText(noun, 10 + aw, 27);
  const d = c.getImageData(0, 0, cv.width, cv.height);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 90 ? 255 : 0;
  c.putImageData(d, 0, 0);
  return canvasToTex(cv);
}

// small procedural sprites
function orbTex(inner, outer, size = 32) {
  const cv = makeCanvas(size, size);
  const c = cv.getContext('2d', { willReadFrequently: true });
  const g = c.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.3, inner);
  g.addColorStop(0.75, outer);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  // make alpha crisp for the renderer (alpha >= 128 drawn)
  const d = c.getImageData(0, 0, size, size);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] > 60 ? 255 : 0;
  c.putImageData(d, 0, 0);
  return canvasToTex(cv);
}
function dotTex(color, size = 4) {
  const cv = makeCanvas(size, size);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = color;
  c.fillRect(0, 0, size, size);
  return canvasToTex(cv);
}
function skullTex() {
  const cv = makeCanvas(16, 16);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.fillStyle = '#b3122a';
  c.beginPath(); c.arc(8, 7, 6, 0, 7); c.fill(); c.fillRect(4, 10, 8, 5);
  c.fillStyle = '#000'; c.fillRect(5, 6, 2, 3); c.fillRect(9, 6, 2, 3); c.fillRect(6, 13, 1, 2); c.fillRect(9, 13, 1, 2);
  return canvasToTex(cv);
}
const FX = {};
function fx() {
  if (FX.fire) return FX;
  FX.fire = orbTex('#ffd23f', '#e2431d');
  FX.steam = orbTex('#e8f6ff', '#7fb2d9');
  FX.plasma = orbTex('#ff9cf0', '#7a1fd6');
  FX.boom = orbTex('#fff3b0', '#ff6a00', 48);
  FX.blood = dotTex('#9b0d0d');
  FX.blood2 = dotTex('#c01818', 3);
  FX.spark = dotTex('#ffe08a', 3);
  FX.smoke = dotTex('#777', 5);
  FX.skull = skullTex();
  return FX;
}

export class Game {
  constructor({ level, assets, audio, difficulty = 'normal', telemetry, onMessage, onEnd, onSecurityDoor, ghostDeaths = [], learn = false }) {
    this.onSecurityDoor = onSecurityDoor || (() => {});
    this.level = level;
    this.learn = !!learn && (level.vocab?.length || 0) > 0;
    this.assets = assets;
    this.audio = audio;
    this.diff = DIFF[difficulty] || DIFF.normal;
    this.difficulty = difficulty;
    this.telemetry = telemetry;
    this.onMessage = onMessage || (() => {});
    this.onEnd = onEnd || (() => {});
    this.time = 0;
    this.msgs = [];
    this.enemies = [];
    this.items = [];
    this.props = [];
    this.barrels = [];
    this.projectiles = [];
    this.particles = [];
    this.ghosts = ghostDeaths; // [{cx,cy,n}] from ClickHouse
    this.stats = { kills: 0, totalKills: 0, items: 0, totalItems: 0, shots: 0, hits: 0, damageTaken: 0, killsByType: {}, words: { perfect: 0, close: 0, missed: 0 } };
    this.state = 'playing';
    this.boss = null;
    this.flowDirty = true;
    this.lastTaunt = -10;
    this.build();
  }

  // ---------------- build world from map ----------------
  build() {
    fx();
    const L = this.level;
    const rows = L.map;
    const h = rows.length, w = rows[0].length;
    const cells = new Uint8Array(w * h);
    const block = new Uint8Array(w * h);
    const doors = new Map();
    const wallTex = [];
    const T = L.textures || {};
    wallTex[1] = proceduralTexture(T.wall1 || 'brick', 11);
    wallTex[2] = proceduralTexture(T.wall2 || 'concrete', 22);
    wallTex[3] = proceduralTexture(T.wall3 || 'metal', 33);
    wallTex[6] = proceduralTexture('exit', 5);
    wallTex[7] = proceduralTexture('exitOn', 5);
    wallTex[8] = proceduralTexture('door', 8);
    wallTex[9] = proceduralTexture('bluedoor', 9);
    wallTex[10] = proceduralTexture('secdoor', 10);
    wallTex[11] = proceduralTexture('secdoorOk', 10);
    this.world = {
      w, h, cells, block, doors, wallTex,
      jambTex: proceduralTexture('jamb', 4),
      floorTex: proceduralTexture(T.floor || 'concrete', 44),
      ceilTex: T.ceiling === 'sky' ? proceduralTexture('concrete', 55) : proceduralTexture(T.ceiling || 'panel', 55),
      light: T.light ?? 0.9,
      fog: 13 + (T.light ?? 0.9) * 6,
      seen: new Uint8Array(w * h),
    };
    // posters: each poster prompt -> texture slot 20+i
    const posters = (L.posters && L.posters.length ? L.posters : ['a cup of espresso']).slice(0, 8);
    this.posterSlots = posters.map((prompt, i) => {
      const slot = 20 + i;
      const handle = this.assets.get(prompt, 'poster');
      const apply = () => { wallTex[slot] = posterTexture(T.wall1 || 'brick', handle.ready ? handle.canvas : handle.canvas, 11 + i); };
      apply();
      handle.listeners.push(apply);
      return slot;
    });
    let posterIdx = 0;
    const R = this.level.roster || {};
    const handles = {};
    for (const [slot, def] of Object.entries(R)) handles[slot] = this.assets.get(def.look, 'enemy');
    const itemHandle = (ch) => this.assets.get(L.items[ch], ch === 'o' ? 'prop' : 'item');
    const propHandles = (L.props || []).map((p) => this.assets.get(p, 'prop'));
    let px = 1.5, py = 1.5;
    let enemyId = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      const i = y * w + x;
      const cx = x + 0.5, cy = y + 0.5;
      switch (ch) {
        case '#': cells[i] = 1; break;
        case '=': cells[i] = 2; break;
        case '%': cells[i] = 3; break;
        case '@': cells[i] = this.posterSlots[posterIdx++ % this.posterSlots.length]; break;
        case 'X': cells[i] = 6; this.exitCell = i; break;
        case 'D': case 'B': case 'V': {
          cells[i] = ch === 'D' ? 8 : ch === 'B' ? 9 : 10;
          const solid = (c) => '#=%@X'.includes(c);
          // walls left+right => passage north/south => plane horizontal (orient 1)
          const orient = solid(rows[y][x - 1]) && solid(rows[y][x + 1]) ? 1 : 0;
          doors.set(i, { open: 0, state: 'closed', timer: 0, orient, locked: ch === 'B' ? 'blue' : ch === 'V' ? '2fa' : null, x, y, idx: i });
          break;
        }
        case 'P': px = cx; py = cy; break;
        case 'a': case 'b': case 'c': case 'd': {
          const def = R[ch];
          if (!def) break;
          const e = {
            id: enemyId++, slot: ch, def, x: cx + rand(-0.15, 0.15), y: cy + rand(-0.15, 0.15),
            hp: Math.round(def.hp * this.diff.hp), maxHp: Math.round(def.hp * this.diff.hp),
            state: 'idle', timer: 0, cooldown: rand(0.5, 1.5), walk: Math.random() * 10, painT: 0, deathT: 0,
            handle: handles[ch], radius: ch === 'd' ? 0.55 : 0.32, losT: Math.random() * 0.3, los: false, flashT: 0,
            stunT: 0,
          };
          this.enemies.push(e);
          this.stats.totalKills++;
          if (ch === 'd') this.boss = e;
          break;
        }
        case 'o':
          this.barrels.push({ x: cx, y: cy, hp: 25, handle: itemHandle('o'), exploded: false });
          break;
        case 'p': case 'q': {
          const hnd = propHandles[ch === 'p' ? 0 : 1] || propHandles[0];
          if (hnd) { this.props.push({ x: cx, y: cy, handle: hnd }); block[i] = 1; }
          break;
        }
        default:
          if (ITEM_INFO[ch] && !(this.learn && 'msrSL'.includes(ch))) {
            this.items.push({ ch, x: cx, y: cy, handle: itemHandle(ch), taken: false, bob: Math.random() * 6 });
            this.stats.totalItems++;
          }
      }
    }
    // player facing: longest open run
    let best = 0, bestA = 0;
    for (const [a, dx, dy] of [[0, 1, 0], [Math.PI / 2, 0, 1], [Math.PI, -1, 0], [-Math.PI / 2, 0, -1]]) {
      let n = 0, x = px, y = py;
      while (n < 30 && !this.solid(x + dx, y + dy)) { x += dx; y += dy; n++; }
      if (n > best) { best = n; bestA = a; }
    }
    this.player = {
      x: px, y: py, a: bestA, health: 100, armor: 0,
      ammo: { bullets: 50, shells: 0, steam: 0 },
      owned: { tamper: true, pistol: true, shotgun: false, launcher: false },
      weapon: 'pistol', cooldown: 0, keys: { blue: false },
      bob: 0, bobPhase: 0, recoil: 0, flash: 0, hurt: 0, pickupFlash: 0, rush: 0, dead: false, deadT: 0,
      switchT: 0, lastCell: -1, stepT: 0,
      book: null, bookNope: -9, // learn mode: the Duden's last shot { t, color, strong, word } and last "wrong word" shake
    };
    this.weaponHandles = {};
    for (const [k, wdef] of Object.entries(WEAPONS)) this.weaponHandles[k] = this.assets.get(wdef.art || L.weapons?.[k] || k, 'weapon');
    this.faceHandle = this.assets.get(L.face, 'face');
    if (this.learn) this.setupWords();
    this.flow = new Int16Array(w * h);
    this.telemetry?.track('level_start', { x: px, y: py });
  }

  // ---------------- world queries ----------------
  cellAt(x, y) {
    const w = this.world.w;
    if (x < 0 || y < 0 || x >= w || y >= this.world.h) return -1;
    return (y | 0) * w + (x | 0);
  }
  solid(x, y) {
    const i = this.cellAt(x, y);
    if (i < 0) return true;
    const c = this.world.cells[i];
    if (c === 0) return this.world.block[i] === 1;
    const d = this.world.doors.get(i);
    if (d) return d.open < 0.85;
    return true;
  }
  opaque(x, y) {
    const i = this.cellAt(x, y);
    if (i < 0) return true;
    const c = this.world.cells[i];
    if (c === 0) return false;
    const d = this.world.doors.get(i);
    if (d) return d.open < 0.5;
    return true;
  }
  los(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const steps = Math.ceil(dist / 0.2);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.opaque(x0 + dx * t, y0 + dy * t)) return false;
    }
    return true;
  }
  /** distance along a ray to the first opaque cell */
  rayWall(x, y, dx, dy, max = 64) {
    let t = 0;
    const step = 0.04;
    while (t < max) {
      t += step;
      if (this.opaque(x + dx * t, y + dy * t)) return t;
    }
    return max;
  }

  moveEntity(e, dx, dy, r) {
    if (dx) {
      const nx = e.x + dx;
      const sx = nx + Math.sign(dx) * r;
      if (!this.solid(sx, e.y - r * 0.9) && !this.solid(sx, e.y + r * 0.9)) e.x = nx;
      else return this.bump(sx, e.y, e) || false;
    }
    if (dy) {
      const ny = e.y + dy;
      const sy = ny + Math.sign(dy) * r;
      if (!this.solid(e.x - r * 0.9, sy) && !this.solid(e.x + r * 0.9, sy)) e.y = ny;
      else return this.bump(e.x, sy, e) || false;
    }
    return true;
  }
  bump(x, y, who) {
    // walking into a closed unlocked door opens it
    const i = this.cellAt(x, y);
    const d = this.world.doors.get(i);
    if (d && d.state === 'closed') {
      if (d.locked === '2fa') { if (who === this.player) this.securityDoor(d); return false; }
      if (!d.locked || (who === this.player && this.player.keys[d.locked]) ) this.openDoor(d, who);
      else if (who === this.player && d.locked && !this.player.keys[d.locked] && this.time - (this.lockMsgT || -9) > 2) {
        this.lockMsgT = this.time;
        this.message('You need the blue keycard to open this door.');
        this.audio.play('locked');
      }
    }
    return false;
  }

  openDoor(d, who) {
    if (d.state === 'open' || d.state === 'opening') { d.timer = 4; return; }
    d.state = 'opening';
    d.timer = 4;
    const p = this.player;
    this.audio.play('door', { ...this.spatial(d.x + 0.5, d.y + 0.5) });
    if (who === p) this.telemetry?.track('door', { x: d.x + 0.5, y: d.y + 0.5 });
    this.flowDirty = true;
  }

  // ---- 2FA security doors ----
  securityDoor(d) {
    if (this.time - (this.secT ?? -9) < 1.5 || this.player.dead) return;
    this.secT = this.time;
    this.audio.play('locked');
    this.message('SECURITY CHECKPOINT: two-factor authentication required.');
    this.onSecurityDoor(d);
  }
  unlockSecurity(d, who) {
    d.locked = null;
    this.world.cells[d.idx] = 11;
    this.message(`Access granted${who ? ', ' + who : ''}. The armory is open.`);
    this.audio.play('switch');
    this.openDoor(d, this.player);
    this.telemetry?.track('door', { x: d.x + 0.5, y: d.y + 0.5, target: '2fa' });
  }
  alarm() {
    const p = this.player;
    this.message('ACCESS DENIED. Alarm triggered!');
    this.audio.play('alarm');
    for (const e of this.enemies) if (e.state === 'idle' && Math.hypot(e.x - p.x, e.y - p.y) < 16) this.wake(e);
  }

  spatial(x, y) {
    const p = this.player;
    const dx = x - p.x, dy = y - p.y;
    const dist = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx) - p.a;
    return { pan: Math.sin(ang) * 0.8, vol: Math.max(0.08, 1 - dist / 22) };
  }

  message(text) {
    this.msgs.push({ text, t: this.time });
    if (this.msgs.length > 4) this.msgs.shift();
    this.onMessage(text);
  }

  // ---------------- update ----------------
  update(dt, input) {
    this.time += dt;
    const p = this.player;
    if (this.state === 'playing') {
      if (!p.dead) this.updatePlayer(dt, input);
      else {
        p.deadT += dt;
        if (p.deadT > 2.2 && (input.fire || input.use)) this.onEnd('dead');
      }
    }
    this.updateDoors(dt);
    if (this.flowDirty || this.cellAt(p.x, p.y) !== p.lastCell) this.computeFlow();
    for (const e of this.enemies) this.updateEnemy(e, dt);
    this.separate();
    this.updateProjectiles(dt);
    this.updateParticles(dt);
    p.hurt = Math.max(0, p.hurt - dt * 1.6);
    p.pickupFlash = Math.max(0, p.pickupFlash - dt * 2.5);
    p.flash = Math.max(0, p.flash - dt * 8);
    p.recoil = Math.max(0, p.recoil - dt * 6);
    // mark seen cells around player for the automap (cheap radius reveal with LOS)
    if ((this.time * 10 | 0) % 3 === 0) this.reveal();
  }

  reveal() {
    const p = this.player, w = this.world.w, seen = this.world.seen;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 32) {
      const dx = Math.cos(a), dy = Math.sin(a);
      for (let t = 0; t < 10; t += 0.4) {
        const i = this.cellAt(p.x + dx * t, p.y + dy * t);
        if (i < 0) break;
        seen[i] = 1;
        if (this.opaque(p.x + dx * t, p.y + dy * t)) break;
      }
    }
  }

  updatePlayer(dt, input) {
    const p = this.player;
    // turning
    p.a += input.turn * dt * 2.6 + input.mouseX * 0.0026 * (input.sensitivity || 1);
    const dirX = Math.cos(p.a), dirY = Math.sin(p.a);
    const rushMul = p.rush > 0 ? 1.35 : 1;
    const speed = (input.run ? 6.2 : 4.0) * rushMul;
    let mx = 0, my = 0;
    mx += dirX * input.forward; my += dirY * input.forward;
    mx += -dirY * input.strafe; my += dirX * input.strafe;
    const len = Math.hypot(mx, my);
    if (len > 0) {
      mx = (mx / len) * speed * dt;
      my = (my / len) * speed * dt;
      this.moveEntity(p, mx, my, 0.26);
      p.bobPhase += dt * (input.run ? 13 : 10);
      p.bob = Math.sin(p.bobPhase) * 1;
      p.stepT -= dt;
      if (p.stepT <= 0) { p.stepT = input.run ? 0.3 : 0.42; this.audio.play('step'); }
    } else {
      p.bob *= 0.85;
    }
    p.moving = len > 0;
    if (p.rush > 0) p.rush = Math.max(0, p.rush - dt);
    if (this.learn) {
      // learn mode: no guns, the Duden fires only when you say a monster's word
      if (input.fire && this.time - (this.dudenHintT ?? -9) > 4) {
        this.dudenHintT = this.time;
        this.message('The Duden fires when you say the word: hold T.');
      }
    } else this.updateWeapons(dt, input);
    // use
    if (input.use) this.use();
    // pickups
    for (const it of this.items) {
      if (it.taken) continue;
      if (Math.hypot(it.x - p.x, it.y - p.y) < 0.55) this.pickup(it);
    }
    const ci = this.cellAt(p.x, p.y);
    if (ci !== p.lastCell) { p.lastCell = ci; this.flowDirty = true; }
  }

  updateWeapons(dt, input) {
    const p = this.player;
    // weapon switching
    if (input.weaponSlot) {
      const k = Object.keys(WEAPONS).find((k) => WEAPONS[k].slot === input.weaponSlot);
      if (k && p.owned[k] && p.weapon !== k) { p.weapon = k; p.switchT = 0.25; }
    }
    if (input.weaponCycle) {
      const order = Object.keys(WEAPONS).filter((k) => p.owned[k]);
      const i = order.indexOf(p.weapon);
      const n = order[(i + input.weaponCycle + order.length) % order.length];
      if (n !== p.weapon) { p.weapon = n; p.switchT = 0.25; }
    }
    p.switchT = Math.max(0, p.switchT - dt);
    // fire
    p.cooldown -= dt * (p.rush > 0 ? 1.5 : 1);
    if (input.fire && p.cooldown <= 0 && p.switchT <= 0) this.fire();
  }

  use() {
    const p = this.player;
    const dx = Math.cos(p.a), dy = Math.sin(p.a);
    for (let t = 0.3; t < 1.6; t += 0.1) {
      const x = p.x + dx * t, y = p.y + dy * t;
      const i = this.cellAt(x, y);
      if (i < 0) return;
      const c = this.world.cells[i];
      if (c === 0) continue;
      const d = this.world.doors.get(i);
      if (d) {
        if (d.locked === '2fa') { this.securityDoor(d); return; }
        if (d.locked && !p.keys[d.locked]) {
          if (this.time - (this.lockMsgT || -9) > 1) { this.lockMsgT = this.time; this.message('You need the blue keycard to open this door.'); this.audio.play('locked'); }
        } else this.openDoor(d, p);
        return;
      }
      if (c === 6 && i === this.exitCell) {
        this.world.cells[i] = 7;
        this.audio.play('switch');
        this.finish();
        return;
      }
      return;
    }
  }

  finish() {
    if (this.state !== 'playing') return;
    this.state = 'finishing';
    this.telemetry?.track('level_end', { x: this.player.x, y: this.player.y, value: this.time });
    setTimeout(() => this.onEnd('complete'), 900);
  }

  pickup(it) {
    const p = this.player;
    const add = (k, n) => { const before = p.ammo[k]; p.ammo[k] = Math.min(AMMO_MAX[k], p.ammo[k] + n); return p.ammo[k] > before; };
    let took = false;
    switch (it.ch) {
      case 'h': if (p.health < 100) { p.health = Math.min(100, p.health + 25); took = true; } break;
      case 'H': p.health = Math.min(200, p.health + 15); p.rush = 12; took = true; this.audio.play('powerup'); this.audio.say('Caffeine rush!', 'announcer', { channel: 'announcer' }); break;
      case 'v': if (p.armor < 100) { p.armor = 100; took = true; } break;
      case 'm': took = add('bullets', 20); break;
      case 's': took = add('shells', 8); break;
      case 'r': took = add('steam', 4); break;
      case 'S': took = true; add('shells', 8); if (!p.owned.shotgun) { p.owned.shotgun = true; p.weapon = 'shotgun'; p.switchT = 0.3; } this.audio.play('weaponPickup'); break;
      case 'L': took = true; add('steam', 6); if (!p.owned.launcher) { p.owned.launcher = true; p.weapon = 'launcher'; p.switchT = 0.3; } this.audio.play('weaponPickup'); break;
      case 'k': p.keys.blue = true; took = true; this.audio.say('Blue keycard acquired.', 'announcer', { channel: 'announcer' }); break;
    }
    if (!took) return;
    it.taken = true;
    this.stats.items++;
    p.pickupFlash = 1;
    if (!'SLH'.includes(it.ch)) this.audio.play('pickup');
    this.message(ITEM_INFO[it.ch].label);
    this.telemetry?.track('pickup', { x: it.x, y: it.y, target: it.ch });
  }

  // ---------------- weapons ----------------
  fire() {
    const p = this.player;
    let wk = p.weapon;
    const w = WEAPONS[wk];
    if (w.ammo && p.ammo[w.ammo] <= 0) {
      // auto-switch to something with ammo
      const order = ['launcher', 'shotgun', 'pistol', 'tamper'];
      const alt = order.find((k) => p.owned[k] && (!WEAPONS[k].ammo || p.ammo[WEAPONS[k].ammo] > 0) && k !== 'launcher');
      this.audio.play('noAmmo');
      if (alt && alt !== wk) { p.weapon = alt; p.switchT = 0.25; }
      p.cooldown = 0.3;
      return;
    }
    if (w.ammo) p.ammo[w.ammo]--;
    p.cooldown = w.cooldown;
    p.recoil = 1;
    this.stats.shots++;
    this.telemetry?.track('shot', { x: p.x, y: p.y, weapon: wk });
    const dirA = p.a;
    if (w.melee) {
      this.audio.play('swipe');
      const t = this.hitscan(dirA, w.range);
      if (t?.enemy) {
        this.damageEnemy(t.enemy, rand(...w.dmg), wk);
        this.audio.play('enemyPain', this.spatial(t.enemy.x, t.enemy.y));
      }
      this.alertNear(4);
      return;
    }
    p.flash = 1;
    this.alertNear(14);
    if (w.projectile) {
      this.audio.play('launcher');
      const s = 13;
      this.projectiles.push({
        x: p.x + Math.cos(dirA) * 0.4, y: p.y + Math.sin(dirA) * 0.4,
        vx: Math.cos(dirA) * s, vy: Math.sin(dirA) * s, owner: 'player', dmg: rand(...w.dmg),
        splash: w.splash, radius: w.radius, tex: FX.steam, ttl: 4, size: 0.28, weapon: wk,
      });
      return;
    }
    this.audio.play(wk === 'shotgun' ? 'shotgun' : 'pistol');
    let anyHit = false;
    for (let i = 0; i < w.pellets; i++) {
      const a = dirA + (Math.random() - 0.5) * 2 * w.spread;
      const t = this.hitscan(a, 40);
      if (!t) continue;
      if (t.enemy) {
        anyHit = true;
        this.damageEnemy(t.enemy, rand(...w.dmg), wk);
        this.spawnParticles(t.x, t.y, 0.45, FX.blood, 3);
      } else if (t.barrel) {
        anyHit = true;
        this.damageBarrel(t.barrel, rand(...w.dmg));
      } else {
        this.spawnParticles(t.x - Math.cos(a) * 0.05, t.y - Math.sin(a) * 0.05, 0.5, FX.spark, 2, 0.6);
      }
    }
    if (anyHit) {
      this.stats.hits++;
      this.telemetry?.track('hit', { x: p.x, y: p.y, weapon: wk });
    }
  }

  hitscan(a, max) {
    const p = this.player;
    const dx = Math.cos(a), dy = Math.sin(a);
    const wallT = this.rayWall(p.x, p.y, dx, dy, max);
    let best = null;
    const test = (obj, r, key) => {
      const vx = obj.x - p.x, vy = obj.y - p.y;
      const along = vx * dx + vy * dy;
      if (along <= 0 || along > wallT) return;
      const perp = Math.abs(vx * dy - vy * dx);
      if (perp < r && (!best || along < best.t)) best = { t: along, [key]: obj };
    };
    for (const e of this.enemies) if (e.state !== 'dead' && e.state !== 'dying') test(e, e.radius + 0.06, 'enemy');
    for (const b of this.barrels) if (!b.exploded) test(b, 0.3, 'barrel');
    if (best) return { ...best, x: p.x + dx * best.t, y: p.y + dy * best.t };
    if (wallT < max) return { t: wallT, x: p.x + dx * wallT, y: p.y + dy * wallT };
    return null;
  }

  alertNear(radius) {
    const p = this.player;
    for (const e of this.enemies) {
      if (e.state !== 'idle') continue;
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < radius && (d < radius * 0.5 || this.los(e.x, e.y, p.x, p.y))) this.wake(e);
    }
  }

  wake(e) {
    if (e.state !== 'idle') return;
    e.state = 'chase';
    e.cooldown = rand(0.4, 1.2) / this.diff.aggro;
    this.audio.play('enemySight', this.spatial(e.x, e.y));
    if (e === this.boss) {
      this.bossAwake = true;
      this.telemetry?.track('boss_seen', { x: e.x, y: e.y, target: e.def.name });
      const intro = e.def.intro || e.def.taunts?.[0];
      if (intro) this.audio.say(intro, 'boss', { channel: 'enemy', monster: true, interrupt: true, onStart: () => this.subtitle(e.def.name, intro) });
      this.lastTaunt = this.time;
      return;
    }
    if (this.time - this.lastTaunt > 5 && Math.random() < 0.55) this.taunt(e);
  }

  taunt(e) {
    const lines = e.def.taunts || [];
    if (!lines.length) return;
    const line = lines[(Math.random() * lines.length) | 0];
    this.lastTaunt = this.time;
    const sp = this.spatial(e.x, e.y);
    this.audio.say(line, e.def.voice || 'grunt', { channel: 'enemy', monster: true, pan: sp.pan, onStart: () => this.subtitle(e.def.name, line) });
  }

  subtitle(who, text) {
    this.sub = { who, text, t: this.time };
  }

  damageEnemy(e, dmg, weapon) {
    if (e.state === 'dead' || e.state === 'dying') return;
    e.hp -= dmg;
    e.flashT = 0.12;
    if (e.state === 'idle') this.wake(e);
    if (e.hp <= 0) {
      e.state = 'dying';
      e.deathT = 0;
      this.stats.kills++;
      this.stats.killsByType[e.def.name] = (this.stats.killsByType[e.def.name] || 0) + 1;
      this.audio.monsterDeath(e.def.voice, this.spatial(e.x, e.y));
      this.spawnParticles(e.x, e.y, 0.5, FX.blood2, 10, 1.4);
      this.telemetry?.track('kill', { x: e.x, y: e.y, weapon, target: e.def.name });
      // drops
      if (!this.learn && e.def.behavior === 'shooter' && Math.random() < 0.6) this.items.push({ ch: 'm', x: e.x, y: e.y, handle: this.assets.get(this.level.items.m, 'item'), taken: false, bob: 0, dropped: true });
      if (e === this.boss) {
        this.message(e.def.name + ' has been destroyed!');
        this.audio.say('Boss down. Find the exit.', 'announcer', { channel: 'announcer', interrupt: true });
        this.flowDirty = true;
      }
      return;
    }
    if (e.state !== 'attack' && Math.random() < (e === this.boss ? 0.08 : 0.45)) {
      e.state = 'pain';
      e.timer = 0.22;
      this.audio.play('enemyPain', this.spatial(e.x, e.y));
    }
  }

  damageBarrel(b, dmg) {
    if (b.exploded) return;
    b.hp -= dmg;
    if (b.hp <= 0) {
      b.exploded = true;
      setTimeout(() => this.explode(b.x, b.y, 110, 2.8, 'barrel'), 120);
    }
  }

  explode(x, y, dmg, radius, source) {
    this.audio.play('explode', this.spatial(x, y));
    this.particles.push({ x, y, z: 0.3, vz: 0, vx: 0, vy: 0, ttl: 0.35, max: 0.35, tex: FX.boom, size: 0.9, boom: true });
    this.spawnParticles(x, y, 0.4, FX.smoke, 8, 1.6);
    const p = this.player;
    const hurt = (obj, cb) => {
      const d = Math.hypot(obj.x - x, obj.y - y);
      if (d < radius && this.los(x, y, obj.x, obj.y)) cb(dmg * (1 - d / radius));
    };
    for (const e of this.enemies) if (e.state !== 'dead' && e.state !== 'dying') hurt(e, (d) => this.damageEnemy(e, d, source));
    for (const b of this.barrels) if (!b.exploded) hurt(b, (d) => this.damageBarrel(b, d));
    if (!p.dead) hurt(p, (d) => this.damagePlayer(d * 0.6, source === 'barrel' ? 'a barrel' : 'your own steam'));
    if (Math.hypot(p.x - x, p.y - y) < radius * 2) this.shake = 0.4;
  }

  damagePlayer(dmg, source) {
    const p = this.player;
    if (p.dead || this.state !== 'playing') return;
    dmg *= source === 'your own steam' || source === 'a barrel' ? 1 : this.diff.dmg;
    if (p.armor > 0) {
      const absorbed = Math.min(p.armor, dmg / 3);
      p.armor -= absorbed;
      dmg -= absorbed;
    }
    dmg = Math.round(dmg);
    p.health -= dmg;
    p.hurt = Math.min(1, p.hurt + dmg / 30);
    this.stats.damageTaken += dmg;
    this.telemetry?.track('damage', { x: p.x, y: p.y, value: dmg, target: source || '' });
    if (p.health <= 0) {
      p.health = 0;
      p.dead = true;
      p.deadT = 0;
      this.audio.play('playerDie');
      this.message('You were killed by ' + (source || 'something') + '. Click to try again.');
      this.telemetry?.track('death', { x: p.x, y: p.y, target: source || '' });
      this.telemetry?.flush();
      setTimeout(() => this.audio.say('You died. The coffee goes cold.', 'announcer', { channel: 'announcer', interrupt: true }), 600);
    } else this.audio.play('playerPain');
  }

  // ---------------- AI ----------------
  computeFlow() {
    this.flowDirty = false;
    const { w, h, cells, block, doors } = this.world;
    const flow = this.flow;
    flow.fill(-1);
    const p = this.player;
    const start = this.cellAt(p.x, p.y);
    if (start < 0) return;
    flow[start] = 0;
    const q = new Int32Array(w * h);
    let qh = 0, qt = 0;
    q[qt++] = start;
    while (qh < qt) {
      const i = q[qh++];
      const x = i % w, y = (i / w) | 0;
      const d = flow[i] + 1;
      if (d > 60) continue;
      for (const n of [i - 1, i + 1, i - w, i + w]) {
        if (n < 0 || n >= w * h || flow[n] >= 0) continue;
        const nx = n % w;
        if (Math.abs(nx - x) > 1) continue;
        const c = cells[n];
        if (c !== 0) {
          const dr = doors.get(n);
          if (!dr || (dr.locked && dr.open < 0.85)) continue;
        } else if (block[n]) continue;
        flow[n] = d;
        q[qt++] = n;
      }
    }
  }

  updateEnemy(e, dt) {
    const p = this.player;
    e.flashT = Math.max(0, e.flashT - dt);
    if (e.state === 'dead') return;
    if (e.state === 'dying') {
      e.deathT += dt;
      if (e.deathT > 0.6) e.state = 'dead';
      return;
    }
    const dx = p.x - e.x, dy = p.y - e.y;
    const dist = Math.hypot(dx, dy);
    e.losT -= dt;
    if (e.losT <= 0) {
      e.losT = 0.18 + Math.random() * 0.1;
      e.los = dist < 26 && this.los(e.x, e.y, p.x, p.y);
    }
    if (e.state === 'idle') {
      if (e.los && dist < 15) this.wake(e);
      return;
    }
    if (p.dead) { e.walk += dt * 2; return; }
    if (e.stunT > 0) { e.stunT -= dt; return; }
    const def = e.def;
    e.cooldown -= dt * this.diff.aggro * (e === this.boss && e.hp < e.maxHp / 2 ? 1.6 : 1);
    if (e.state === 'pain') {
      e.timer -= dt;
      if (e.timer <= 0) e.state = 'chase';
      return;
    }
    if (e.state === 'attack') {
      e.timer -= dt;
      if (e.timer <= 0) {
        this.enemyAttack(e, dist);
        e.state = 'chase';
        e.cooldown = def.cooldown * rand(0.8, 1.3);
      }
      return;
    }
    // chase
    const behavior = def.behavior;
    const canMelee = dist < (behavior === 'melee' ? def.range + 0.25 : 1.2);
    const canShoot = behavior !== 'melee' && e.los && dist < def.range;
    if (e.cooldown <= 0 && (canMelee || canShoot)) {
      e.state = 'attack';
      e.timer = behavior === 'melee' || canMelee ? 0.28 : behavior === 'shooter' ? 0.35 : 0.5;
      if (e === this.boss) e.timer = 0.45;
      e.meleeAttack = canMelee;
      return;
    }
    // occasional mid-fight taunt
    if (e.los && this.time - this.lastTaunt > (e === this.boss ? 9 : 14) && Math.random() < dt * 0.25) this.taunt(e);
    // movement
    let tx, ty;
    const keepAway = behavior !== 'melee' && e.los && dist < (e === this.boss ? 3.5 : 3);
    if (e.los && (behavior === 'melee' || dist > 5 || e === this.boss)) { tx = p.x; ty = p.y; }
    else {
      const ci = this.cellAt(e.x, e.y);
      const w = this.world.w;
      let best = this.flow[ci] >= 0 ? this.flow[ci] : 9999, bi = -1;
      for (const n of [ci - 1, ci + 1, ci - w, ci + w]) {
        const f = this.flow[n];
        if (f >= 0 && f < best) { best = f; bi = n; }
      }
      if (bi >= 0) { tx = (bi % w) + 0.5; ty = ((bi / w) | 0) + 0.5; }
      else { e.walk += dt; return; }
    }
    let mx = tx - e.x, my = ty - e.y;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;
    if (keepAway) {
      // strafe around the player instead of hugging
      const side = (e.id % 2 ? 1 : -1);
      mx = -dy / dist * side; my = dx / dist * side;
    }
    const sp = def.speed * dt * (e.los && behavior !== 'melee' && dist < 8 ? 0.6 : 1);
    if (dist > (behavior === 'melee' ? 0.7 : 1.0) || keepAway) {
      const moved = this.moveEntity(e, mx * sp, my * sp, e.radius * 0.8);
      e.walk += dt * def.speed * 2.2;
      if (!moved) {
        // try to open a door in the way
        const ahead = this.cellAt(e.x + mx * 0.6, e.y + my * 0.6);
        const d = this.world.doors.get(ahead);
        if (d && !d.locked) this.openDoor(d, e);
      }
    }
  }

  enemyAttack(e, dist) {
    const p = this.player;
    const def = e.def;
    const sp = this.spatial(e.x, e.y);
    if (e.meleeAttack) {
      this.audio.play('swipe', sp);
      if (dist < (def.behavior === 'melee' ? def.range + 0.4 : 1.5)) this.damagePlayer(def.damage * rand(0.8, 1.2), 'a ' + def.name);
      return;
    }
    if (!this.los(e.x, e.y, p.x, p.y)) return;
    const ang = Math.atan2(p.y - e.y, p.x - e.x);
    if (e === this.boss) {
      // volley of fireballs + a fast plasma shot
      this.audio.play('fireball', sp);
      const enraged = e.hp < e.maxHp / 2;
      const n = enraged ? 5 : 3;
      for (let i = 0; i < n; i++) {
        const a = ang + (i - (n - 1) / 2) * 0.16;
        this.projectiles.push({ x: e.x + Math.cos(a) * 0.6, y: e.y + Math.sin(a) * 0.6, vx: Math.cos(a) * 7.5, vy: Math.sin(a) * 7.5, owner: 'enemy', dmg: def.damage, tex: enraged ? FX.plasma : FX.fire, ttl: 5, size: 0.32, from: def.name });
      }
      return;
    }
    if (def.behavior === 'shooter') {
      this.audio.play('enemyShot', sp);
      e.flashT = 0.08;
      const chance = Math.max(0.2, 0.9 - dist * 0.045 - (p.moving ? 0.18 : 0));
      if (Math.random() < chance) this.damagePlayer(def.damage * rand(0.7, 1.3), 'a ' + def.name);
      return;
    }
    // caster
    this.audio.play('fireball', sp);
    this.projectiles.push({ x: e.x + Math.cos(ang) * 0.4, y: e.y + Math.sin(ang) * 0.4, vx: Math.cos(ang) * 6.5, vy: Math.sin(ang) * 6.5, owner: 'enemy', dmg: def.damage, tex: FX.fire, ttl: 5, size: 0.26, from: def.name });
  }

  separate() {
    const list = this.enemies.filter((e) => e.state !== 'dead' && e.state !== 'dying');
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = (a.radius + b.radius) * 0.85;
      if (d > 0.001 && d < min) {
        const push = (min - d) / 2;
        const ux = dx / d, uy = dy / d;
        this.moveEntity(a, -ux * push, -uy * push, a.radius * 0.8);
        this.moveEntity(b, ux * push, uy * push, b.radius * 0.8);
      }
    }
    // player vs enemies
    const p = this.player;
    for (const e of list) {
      const dx = p.x - e.x, dy = p.y - e.y;
      const d = Math.hypot(dx, dy);
      const min = e.radius + 0.22;
      if (d > 0.001 && d < min) this.moveEntity(p, (dx / d) * (min - d), (dy / d) * (min - d), 0.26);
    }
  }

  updateProjectiles(dt) {
    const p = this.player;
    for (const pr of this.projectiles) {
      if (pr.dead) continue;
      if (pr.duden) { this.updateDudenShot(pr, dt); continue; }
      pr.ttl -= dt;
      if (pr.ttl <= 0) { pr.dead = true; continue; }
      const steps = 3;
      for (let s = 0; s < steps && !pr.dead; s++) {
        pr.x += (pr.vx * dt) / steps;
        pr.y += (pr.vy * dt) / steps;
        if (this.opaque(pr.x, pr.y)) { this.impact(pr); break; }
        if (pr.owner === 'enemy') {
          if (!p.dead && Math.hypot(pr.x - p.x, pr.y - p.y) < 0.35) {
            this.damagePlayer(pr.dmg * rand(0.8, 1.2), 'a ' + (pr.from || 'fireball'));
            this.impact(pr, true);
          }
        } else {
          for (const e of this.enemies) {
            if (e.state === 'dead' || e.state === 'dying') continue;
            if (Math.hypot(pr.x - e.x, pr.y - e.y) < e.radius + 0.1) { this.damageEnemy(e, pr.dmg, pr.weapon); this.impact(pr); break; }
          }
          for (const b of this.barrels) if (!pr.dead && !b.exploded && Math.hypot(pr.x - b.x, pr.y - b.y) < 0.35) { this.damageBarrel(b, 100); this.impact(pr); }
        }
      }
    }
    this.projectiles = this.projectiles.filter((x) => !x.dead);
  }

  /** the word flies out of the Duden, curves onto its monster (through walls: it was said, so it lands) */
  updateDudenShot(pr, dt) {
    const e = pr.target;
    const alive = e.state !== 'dead' && e.state !== 'dying';
    pr.ttl -= dt;
    if (!alive) {
      // someone else got there first: the word fades away
      pr.x += pr.vx * dt; pr.y += pr.vy * dt;
      if (pr.ttl <= 0 || (pr.fade = (pr.fade || 0) + dt) > 0.3) pr.dead = true;
      return;
    }
    const dx = e.x - pr.x, dy = e.y - pr.y, d = Math.hypot(dx, dy);
    if (d < e.radius + 0.15 || pr.ttl <= 0) {
      pr.dead = true;
      this.spawnParticles(e.x, e.y, 0.45, pr.ink, 14, 1.5);
      this.spawnParticles(e.x, e.y, 0.45, FX.spark, 6, 1.2);
      this.audio.play('dudenHit', this.spatial(e.x, e.y));
      pr.onHit();
      return;
    }
    // steer towards the monster, tighter as it gets close
    const k = Math.min(1, dt * (pr.strong ? 9 : 7));
    pr.vx += ((dx / d) * pr.speed - pr.vx) * k;
    pr.vy += ((dy / d) * pr.speed - pr.vy) * k;
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    pr.z += ((e === this.boss ? 0.45 : 0.3) - pr.z) * k;
    if (Math.random() < dt * 40) this.particles.push({ x: pr.x, y: pr.y, z: pr.z + 0.04, vz: 0.2, vx: 0, vy: 0, ttl: 0.35, max: 0.35, tex: pr.ink, size: 0.035 });
  }

  impact(pr, hitPlayer) {
    pr.dead = true;
    pr.x -= pr.vx * 0.01;
    pr.y -= pr.vy * 0.01;
    if (pr.splash) {
      this.explode(pr.x, pr.y, pr.splash, pr.radius, 'launcher');
      this.stats.hits++;
    } else {
      this.spawnParticles(pr.x, pr.y, 0.4, FX.spark, 5, 1);
      if (!hitPlayer) this.audio.play('hitWall', this.spatial(pr.x, pr.y));
    }
  }

  spawnParticles(x, y, z, tex, n, spd = 0.8) {
    for (let i = 0; i < n; i++) {
      this.particles.push({ x, y, z, vz: rand(0.5, 2.2) * spd, vx: rand(-1, 1) * spd, vy: rand(-1, 1) * spd, ttl: rand(0.4, 0.9), max: 0.9, tex, size: 0.05 + Math.random() * 0.04 });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  updateParticles(dt) {
    for (const pt of this.particles) {
      pt.ttl -= dt;
      if (pt.boom) continue;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vz -= 5 * dt;
      pt.z += pt.vz * dt;
      if (pt.z < 0) { pt.z = 0; pt.vx *= 0.5; pt.vy *= 0.5; pt.vz = 0; }
    }
    this.particles = this.particles.filter((x) => x.ttl > 0);
  }

  updateDoors(dt) {
    const p = this.player;
    for (const d of this.world.doors.values()) {
      if (d.state === 'opening') {
        d.open = Math.min(1, d.open + dt * 1.6);
        if (d.open >= 1) { d.state = 'open'; this.flowDirty = true; }
      } else if (d.state === 'open') {
        d.timer -= dt;
        if (d.timer <= 0) {
          // don't close on anyone
          const occupied = [p, ...this.enemies.filter((e) => e.state !== 'dead')].some((o) => (o.x | 0) === d.x && (o.y | 0) === d.y);
          if (!occupied && !d.locked) { d.state = 'closing'; this.audio.play('door', this.spatial(d.x + 0.5, d.y + 0.5)); }
          else d.timer = 1;
        }
      } else if (d.state === 'closing') {
        const occupied = [p, ...this.enemies.filter((e) => e.state !== 'dead')].some((o) => (o.x | 0) === d.x && (o.y | 0) === d.y);
        if (occupied) { d.state = 'opening'; continue; }
        d.open = Math.max(0, d.open - dt * 1.6);
        if (d.open <= 0) { d.state = 'closed'; this.flowDirty = true; }
      }
    }
  }

  // ---------------- learn mode: say the German word to fight ----------------
  // Every monster carries a picture of an everyday thing. Saying its German name (with der/die/das)
  // out loud kills it; the right noun with a wrong or missing article stuns and wounds it, and the
  // coach says the word correctly. The boss is the exam: it cycles through the words of the episode.
  setupWords() {
    const L = this.level;
    const all = [...L.vocab, ...(L.bossVocab || [])];
    this.words = [];
    const index = new Map();
    for (const w of all) if (!index.has(w.de)) { index.set(w.de, this.words.length); this.words.push(w); }
    this.cards = [];
    this.wordStats = new Map();
    const deck = shuffle(L.vocab.map((w) => index.get(w.de)));
    let k = 0;
    for (const e of this.enemies) {
      if (e === this.boss) continue;
      e.word = deck[k++ % deck.length];
      this.statFor(e.word).monsters++;
    }
    if (this.boss) {
      this.bossDeck = [];
      this.bossDeckFrom = (L.bossVocab?.length ? L.bossVocab : L.vocab).map((w) => index.get(w.de));
      this.nextBossWord();
    }
  }

  /** flash-card texture for word i, loaded lazily (the boss alone may know 30 words) */
  card(i) {
    if (this.cards[i]) return this.cards[i];
    const handle = this.assets.get(this.words[i].draw, 'word');
    const c = { tex: wordCard(handle.canvas), handle };
    if (!handle.ready) handle.listeners.push(() => { c.tex = wordCard(handle.canvas); });
    return (this.cards[i] = c);
  }

  statFor(i) {
    const w = this.words[i];
    let s = this.wordStats.get(w.de);
    if (!s) this.wordStats.set(w.de, (s = { word: w, monsters: 0, perfect: 0, close: 0, missed: 0 }));
    return s;
  }

  nextBossWord() {
    if (!this.bossDeck.length) this.bossDeck = shuffle([...this.bossDeckFrom]);
    // never ask the same word twice in a row
    if (this.bossDeck.length > 1 && this.bossDeck[this.bossDeck.length - 1] === this.boss.word) this.bossDeck.unshift(this.bossDeck.pop());
    this.boss.word = this.bossDeck.pop();
    this.statFor(this.boss.word).monsters++;
    this.card(this.boss.word);
    if (this.bossDeck.length) this.card(this.bossDeck[this.bossDeck.length - 1]); // draw the next one ahead of time
  }

  /** living word-carrying monsters the player can see, best aimed first */
  speakCandidates() {
    const p = this.player;
    const out = [];
    for (const e of this.enemies) {
      if (e.word == null || e.doomed || e.state === 'dead' || e.state === 'dying') continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 20) continue;
      const off = Math.atan2(dy, dx) - p.a;
      const ang = Math.abs(Math.atan2(Math.sin(off), Math.cos(off))); // 0 = dead centre of the crosshair
      if (!this.los(p.x, p.y, e.x, e.y)) continue;
      out.push({ e, d, ang });
    }
    return out.sort((a, b) => (a.ang * 6 + a.d * 0.1) - (b.ang * 6 + b.d * 0.1));
  }

  /** the monster the player is most likely talking to (nearest the crosshair) */
  focusEnemy() {
    const c = this.speakCandidates()[0];
    return c && c.ang < 0.8 ? c.e : null;
  }

  /** heard: transcript or typed text. Returns { status: perfect|article|noArticle|miss|none, word } */
  applySpeech(heard, focusId = -1, { typed = false } = {}) {
    if (!this.learn || this.player.dead) return { status: 'none' };
    const cands = this.speakCandidates();
    if (!cands.length) { this.message('No monster in sight. Find one and say its word!'); return { status: 'none' }; }
    let best = null;
    for (const c of cands) {
      const w = this.words[c.e.word];
      const g = grade(heard, w);
      if (!g.status) continue;
      const score = rank(g) * 100 - c.ang * 6 - c.d * 0.1;
      if (!best || score > best.score) best = { e: c.e, w, g, score };
    }
    if (best) return this.wordHit(best.e, best.w, best.g, typed);
    const focus = this.enemies.find((e) => e.id === focusId && e.state !== 'dead' && e.state !== 'dying') || cands[0].e;
    return this.wordMiss(focus, heard, typed);
  }

  wordHit(e, w, g, typed) {
    const st = this.statFor(e.word);
    const isBoss = e === this.boss;
    if (g.status === 'perfect') {
      st.perfect++;
      this.stats.words.perfect++;
      this.audio.play('powerup');
      this.flashWord(w, 'perfect');
      this.message(`✔ ${w.de} = ${w.en}`);
      if (isBoss) {
        // the boss shows its next word right away; the shot stuns and wounds it when it lands
        this.nextBossWord();
        this.dudenShot(e, w, true, () => {
          this.damageEnemy(e, e.maxHp * 0.13, 'word');
          if (e.state !== 'dying' && e.state !== 'dead') e.stunT = 1.6;
        });
      } else {
        e.doomed = true; // already said: it is not a target for the next word
        this.dudenShot(e, w, true, () => this.damageEnemy(e, e.hp + 1, 'word'));
      }
    } else {
      st.close++;
      this.stats.words.close++;
      this.flashWord(w, 'close', g.said);
      const { article } = splitWord(w.de);
      this.message(g.status === 'article' ? `Almost! ${article.toUpperCase()}, not ${g.said}: ${w.de}` : `Almost! Say the article too: ${w.de}`);
      // right noun, wrong article: a weaker shot that wounds and stuns
      this.dudenShot(e, w, false, () => {
        this.damageEnemy(e, isBoss ? e.maxHp * 0.04 : e.maxHp * 0.5, 'word');
        if (e.state !== 'dying' && e.state !== 'dead') e.stunT = 1;
      });
      this.coachSay(w);
    }
    this.telemetry?.track('vocab', { x: e.x, y: e.y, target: w.de, value: g.status === 'perfect' ? 2 : 1, weapon: typed ? 'typed' : 'voice' });
    return { status: g.status, word: w };
  }

  wordMiss(e, heard, typed) {
    const w = this.words[e.word];
    if (!String(heard || '').trim()) {
      this.message('Did not catch that. Hold T while you say the word.');
      return { status: 'none' };
    }
    this.statFor(e.word).missed++;
    this.stats.words.missed++;
    this.flashWord(w, 'miss');
    this.player.bookNope = this.time; // the Duden shakes its head: no shot
    this.audio.play('dudenNope');
    this.message(`✘ That one is ${w.de} (${w.en}).`);
    this.coachSay(w);
    // a wrong word enrages it
    this.wake(e);
    e.cooldown = 0;
    this.telemetry?.track('vocab', { x: e.x, y: e.y, target: w.de, value: 0, weapon: typed ? 'typed' : 'voice' });
    return { status: 'miss', word: w };
  }

  /** the Duden fires the word itself at the monster; onHit applies the effect when it lands */
  dudenShot(e, w, strong, onHit) {
    const p = this.player;
    const { article } = splitWord(w.de);
    const color = ARTICLE_COLOR[article] || '#f3c77a';
    p.book = { t: this.time, color, strong, word: w.de };
    p.recoil = strong ? 1 : 0.6;
    this.audio.play(strong ? 'duden' : 'dudenWeak');
    // it leaves along the line of sight and curves onto the monster
    const s = strong ? 12 : 10;
    const a = p.a + 0.08; // the book is held a little right of the crosshair
    this.wordShots ??= new Map();
    let tex = this.wordShots.get(w.de);
    if (!tex) this.wordShots.set(w.de, (tex = wordShotTex(w.de)));
    FX.ink ??= {};
    const ink = (FX.ink[color] ??= dotTex(color, 4));
    this.projectiles.push({
      x: p.x + Math.cos(a) * 0.7, y: p.y + Math.sin(a) * 0.7, z: 0.3, vx: Math.cos(p.a) * s, vy: Math.sin(p.a) * s,
      owner: 'player', duden: true, strong, speed: s, target: e, onHit, tex, ink, ttl: 2.5, size: strong ? 0.11 : 0.08,
    });
  }

  coachSay(w) {
    this.audio.say(w.de, 'coach', { channel: 'coach', interrupt: true });
  }

  flashWord(w, status, said = '') {
    this.wordFlash = { w, status, said, t: this.time };
  }

  // ---------------- trash talk (Gradium STT -> Gemini judge -> Gradium TTS) ----------------
  applyTrashTalk(result) {
    const b = this.boss;
    if (!b || b.state === 'dead' || b.state === 'dying') return;
    const s = result.score || 0;
    if (s >= 5) {
      b.stunT = 0.4 * s;
      this.damageEnemy(b, s * 18, 'trash_talk');
      this.message(`EMOTIONAL DAMAGE! (${s}/10) ${b.def.name} is stunned.`);
    } else if (s > 0) {
      this.message(`Weak insult (${s}/10). ${b.def.name} is not impressed.`);
      b.cooldown = 0;
    } else this.message(`${b.def.name} didn't hear you.`);
    this.telemetry?.track('trash_talk', { x: this.player.x, y: this.player.y, value: s, target: b.def.name });
  }

  // ---------------- sprites for the renderer ----------------
  sprites() {
    const out = [];
    const t = this.time;
    for (const e of this.enemies) {
      const tex = e.handle.tex;
      let squash = 1, tint = null, flip = false, scale = e.def.scale;
      if (e.state === 'dying' || e.state === 'dead') {
        const k = Math.min(1, e.deathT / 0.6);
        squash = 1 - 0.78 * k;
        scale *= 1 + 0.25 * k;
        tint = { r: 110, g: 10, b: 10, a: (90 + 90 * k) | 0 };
        out.push({ x: e.x, y: e.y, tex, scale, squash, tint, squashW: 1 + 0.3 * k });
        continue;
      }
      if (e.state === 'chase' && !e.stunT) flip = Math.floor(e.walk * 1.6) % 2 === 1;
      if (e.state === 'attack') { scale *= 1.06; tint = { r: 255, g: 230, b: 120, a: 70 }; }
      if (e.flashT > 0) tint = { r: 255, g: 40, b: 40, a: 150 };
      if (e.stunT > 0) tint = { r: 120, g: 160, b: 255, a: 110 };
      const bobZ = e.state === 'chase' ? Math.abs(Math.sin(e.walk * 3.2)) * 0.03 : 0;
      out.push({ x: e.x, y: e.y, tex, scale, flip, tint, z: bobZ });
      if (this.learn && e.word != null) {
        // the flash card floats over the head, nudged towards the camera so it draws in front
        const dx = this.player.x - e.x, dy = this.player.y - e.y, d = Math.hypot(dx, dy) || 1;
        const isBoss = e === this.boss;
        out.push({
          x: e.x + (dx / d) * 0.08, y: e.y + (dy / d) * 0.08, tex: this.card(e.word).tex,
          scale: isBoss ? 0.44 : 0.32, z: (isBoss ? 1.0 : Math.min(0.9, e.def.scale + 0.03)) + bobZ, fullbright: true,
        });
      }
    }
    for (const it of this.items) {
      if (it.taken) continue;
      const info = ITEM_INFO[it.ch];
      out.push({ x: it.x, y: it.y, tex: it.handle.tex, scale: info.scale, z: 0.05 + Math.sin(t * 3 + it.bob) * 0.04 });
    }
    for (const pr of this.props) out.push({ x: pr.x, y: pr.y, tex: pr.handle.tex, scale: 0.72 });
    for (const b of this.barrels) if (!b.exploded) out.push({ x: b.x, y: b.y, tex: b.handle.tex, scale: 0.5 });
    for (const pr of this.projectiles) out.push({ x: pr.x, y: pr.y, tex: pr.tex, scale: pr.size * (pr.fade ? 1 - pr.fade / 0.3 : 1), z: pr.z ?? 0.32, fullbright: true });
    for (const pt of this.particles) {
      if (pt.boom) {
        const k = 1 - pt.ttl / pt.max;
        out.push({ x: pt.x, y: pt.y, tex: pt.tex, scale: 0.6 + k * 1.2, z: 0.0, fullbright: true });
      } else out.push({ x: pt.x, y: pt.y, tex: pt.tex, scale: pt.size, z: pt.z });
    }
    // ghost markers: where other players died (ClickHouse heatmap)
    for (const g of this.ghosts) out.push({ x: g.cx + 0.5, y: g.cy + 0.5, tex: FX.skull, scale: Math.min(0.22, 0.1 + g.n * 0.02), z: 0, ghost: true });
    return out;
  }

  camera(fov = 0.66) {
    const p = this.player;
    const dirX = Math.cos(p.a), dirY = Math.sin(p.a);
    const shake = this.shake > 0 ? (Math.random() - 0.5) * this.shake * 6 : 0;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.02);
    return {
      x: p.x, y: p.y, dirX, dirY, planeX: -dirY * fov, planeY: dirX * fov,
      bob: p.dead ? -Math.min(1, p.deadT * 2) * 60 : p.bob * 2.2,
      pitch: shake,
      flash: p.flash,
      screenTint: p.hurt > 0 ? { r: 200, g: 0, b: 0, a: Math.min(170, p.hurt * 170) | 0 }
        : p.pickupFlash > 0 ? { r: 255, g: 220, b: 120, a: (p.pickupFlash * 60) | 0 }
        : p.rush > 0 ? { r: 120, g: 70, b: 20, a: 26 + ((Math.sin(this.time * 8) * 12) | 0) }
        : null,
    };
  }
}
