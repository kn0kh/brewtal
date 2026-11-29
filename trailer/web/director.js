// BREWTAL trailer director.
//
// Runs inside the game page (loaded through trailer/server.mjs with ?dev=1). It drives the real
// Game, Renderer and HUD with scripted shots on a fixed 30 fps clock, composites every frame at
// 1920x1080 with title cards and post effects, and POSTs the frames to the capture server.
// Every sound the game makes during the shots is logged with its trailer time, so score.js can
// rebuild the game's own effects in sync and lay the soundtrack and voices over them.
import { Game } from '/js/game.js';
import { Renderer } from '/js/engine.js';
import { drawWeapon, drawOverlay, drawLearn } from '/js/hud.js';
import { ARTICLE_COLOR, splitWord } from '/js/vocab.js';

export const FPS = 30;
export const W = 1920, H = 1080;
export const DURATION = 76;
const VW = 960, VH = 540; // game view, scaled 2x
const UW = 640, UH = 360; // HUD units, scaled 3x
const FOV = (0.6806 * VW) / (2 * VH); // keeps the game's 640x330 proportions at 16:9

const PIXEL = '"Silkscreen", "VT323", ui-monospace, monospace';
const TITLE = '"Fira Sans Compressed", "Fira Sans Condensed", "Liberation Sans Narrow", Impact, sans-serif';
const CREMA = '#f3c77a';

// ---------------------------------------------------------------- randomness
// The game uses Math.random: it is reseeded at the start of every shot so a shot plays out the
// same way on every render. Post effects use their own generator so drawing never shifts the game.
let gameSeed = 1;
const mulberry = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
Math.random = () => {
  gameSeed = (gameSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(gameSeed ^ (gameSeed >>> 15), 1 | gameSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const hash01 = (n) => { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// ---------------------------------------------------------------- sound log
// Stands in for the game's Audio: records what the game wanted to play and when.
export const events = [];
const rec = {
  now: 0,
  mute: false,
  play(name, o = {}) { if (!this.mute) events.push({ t: this.now, kind: 'sfx', name, pan: o.pan || 0, vol: o.vol ?? 1 }); },
  monsterDeath(voice, o = {}) { if (!this.mute) events.push({ t: this.now, kind: 'death', voice, pan: o.pan || 0, vol: o.vol ?? 1 }); },
  say() { return Promise.resolve(false); },
  preloadVoice() {}, startMusic() {}, stopMusic() {}, duck() {}, init() {},
};
// voices, music hits and other cues the trailer itself places
export const cues = [];
const cue = (t, c) => cues.push({ t, ...c });

// ---------------------------------------------------------------- maps
const grid = (w, h, c = '.') => Array.from({ length: h }, () => Array(w).fill(c));
const rect = (g, x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) g[y][x] = c; return g; };
const border = (g, c = '#') => { const h = g.length, w = g[0].length; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!x || !y || x === w - 1 || y === h - 1) g[y][x] = c; return g; };
const rows = (g) => g.map((r) => r.join(''));

const MAPS = {
  // long café corridor, posters every three cells, a door at the far end
  corridor: (() => {
    const g = grid(30, 9, '#');
    rect(g, 1, 3, 25, 5, '.');
    for (let x = 2; x < 25; x += 3) { g[2][x] = '@'; g[6][x] = '@'; }
    g[4][26] = 'D';
    rect(g, 27, 3, 28, 5, '.');
    return rows(g);
  })(),
  room: (() => {
    const g = border(grid(15, 13));
    for (let x = 3; x < 14; x += 4) { g[0][x] = '@'; g[12][x] = '@'; }
    for (let y = 3; y < 12; y += 4) { g[y][0] = '@'; g[y][14] = '@'; }
    return rows(g);
  })(),
  hall: (() => {
    const g = border(grid(25, 19));
    for (let x = 3; x < 24; x += 5) { g[0][x] = '@'; g[18][x] = '@'; }
    for (let y = 4; y < 18; y += 5) { g[y][24] = '@'; g[y][0] = '@'; }
    for (const [x, y] of [[8, 5], [14, 5], [20, 5], [8, 13], [14, 13], [20, 13]]) g[y][x] = '%';
    return rows(g);
  })(),
  tunnel: (() => {
    const g = grid(42, 7, '#');
    rect(g, 1, 2, 40, 4, '.');
    for (let x = 3; x < 40; x += 4) { g[1][x] = '@'; g[5][x] = '@'; }
    for (let x = 6; x < 40; x += 8) { g[1][x] = '%'; g[5][x] = '%'; }
    return rows(g);
  })(),
  doorway: (() => {
    const g = grid(21, 11, '#');
    rect(g, 1, 4, 10, 6, '.');
    for (let x = 2; x < 10; x += 3) { g[3][x] = '@'; g[7][x] = '@'; }
    g[5][11] = 'D';
    rect(g, 12, 2, 19, 8, '.');
    return rows(g);
  })(),
  bosshall: (() => {
    const g = border(grid(29, 25), '=');
    for (let x = 4; x < 28; x += 6) { g[0][x] = '@'; g[24][x] = '@'; }
    for (let y = 4; y < 24; y += 6) { g[y][28] = '@'; }
    for (const [x, y] of [[9, 6], [15, 6], [21, 6], [9, 18], [15, 18], [21, 18], [24, 10], [24, 14]]) g[y][x] = '%';
    return rows(g);
  })(),
};

// ---------------------------------------------------------------- level data
const LEVELS = {};
let WORDS = [];
const assets = () => window.__brewtal.assets;

async function loadLevels() {
  for (const id of ['e1m1', 'e1m2', 'e1m3']) LEVELS[id] = await (await fetch('/api/level/' + id)).json();
  WORDS = LEVELS.e1m3.bossVocab; // all 30 words of the episode
}

// ---------------------------------------------------------------- shot runtime
const IDLE = { forward: 0, strafe: 0, turn: 0, mouseX: 0, sensitivity: 1, run: false, fire: false, use: false, weaponSlot: 0, weaponCycle: 0, map: false, talk: false, pause: false };
const ease = (k) => (k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k));
const easeOut = (k) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
const lerp = (a, b, k) => a + (b - a) * k;

// screen effects that outlive a single shot (a flash can carry across a cut)
const FX = { flash: 0, flashColor: '255,255,255', shake: 0 };
function flash(a, color = '255,255,255') { FX.flash = Math.max(FX.flash, a); FX.flashColor = color; }
function shake(a) { FX.shake = Math.max(FX.shake, a); }

class Shot {
  constructor(def, f0) {
    this.def = def;
    this.f0 = f0;
    this.lt = 0;
    this.talking = false;
    this.last = null;
    this.weaponDrop = 0;
    this.cueIdx = 0;
    this.hud = def.hud || 'none';
    gameSeed = def.seed || Math.round(def.at * 1000) + 7;
    const base = LEVELS[def.level];
    const level = { ...base, map: MAPS[def.map], vocab: WORDS, bossVocab: WORDS };
    const g = (this.g = new Game({ level, assets: assets(), audio: rec, difficulty: 'normal', learn: true, telemetry: null }));
    g.msgs = [];
    g.world.light = def.light ?? g.world.light;
    g.world.fog = def.fog ?? g.world.fog;
    this.baseLight = g.world.light;
    const p = g.player;
    // invulnerable: the hurt flash stays, the death does not
    g.damagePlayer = (dmg) => {
      p.hurt = Math.min(1, p.hurt + dmg / 30);
      rec.play('playerPain');
      shake(0.5);
    };
    // scripted monsters skip the AI until released (dying always runs, so kills play out)
    const orig = g.updateEnemy.bind(g);
    g.updateEnemy = (e, dt) => {
      if (e.script && e.state !== 'dying' && e.state !== 'dead') {
        e.flashT = Math.max(0, e.flashT - dt);
        if (e.stunT > 0) e.stunT -= dt;
        e.script(e, dt, this);
        return;
      }
      orig(e, dt);
    };
    def.setup?.(this, g);
  }

  // ---- helpers for shot scripts ----
  cam(x, y, a) { const p = this.g.player; p.x = x; p.y = y; if (a != null) p.a = a; }
  aimAt(e, k = 1) {
    const p = this.g.player;
    const want = Math.atan2(e.y - p.y, e.x - p.x);
    let d = want - p.a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    p.a += d * k;
  }
  walkBob(dt, rate = 10) { const p = this.g.player; p.moving = true; p.bobPhase += dt * rate; p.bob = Math.sin(p.bobPhase); }
  word(de) {
    const g = this.g;
    let i = g.words.findIndex((w) => w.de === de);
    if (i < 0) { const w = WORDS.find((x) => x.de === de); g.words.push(w); i = g.words.length - 1; }
    g.card(i);
    return i;
  }
  spawn(slot, x, y, de, opts = {}) {
    const g = this.g;
    const def = g.level.roster[slot];
    const e = {
      id: 100 + g.enemies.length, slot, def, x, y,
      hp: Math.round(def.hp * g.diff.hp), maxHp: Math.round(def.hp * g.diff.hp),
      state: 'idle', timer: 0, cooldown: 1, walk: hash01(x * 7 + y) * 10, painT: 0, deathT: 0,
      handle: assets().get(def.look, 'enemy'), radius: slot === 'd' ? 0.55 : 0.32, losT: 0, los: false, flashT: 0, stunT: 0,
      script: hold, ...opts,
    };
    if (de) e.word = this.word(de);
    g.enemies.push(e);
    if (slot === 'd') {
      g.boss = e;
      g.bossDeckFrom = WORDS.map((w) => this.word(w.de));
      g.bossDeck = [];
    }
    return e;
  }
  // the player "says" a word: right word -> the Duden fires the word at that monster
  fire(e, de, { status = 'perfect', said = '', heard, next } = {}) {
    const g = this.g;
    const w = g.words[this.word(de)];
    this.talking = false;
    this.last = { heard: heard || de, t: g.time };
    g.wordHit(e, w, { status, said }, false);
    if (next) e.word = this.word(next);
  }
  // queue the voice for a shout so it ends right as the Duden fires
  shout(de, lt, opts = {}) { cue(this.def.at + lt, { type: 'shout', text: de, ...opts }); }
}

// stands still (or idles) until the script hands it something else
function hold(e, dt) { e.walk += dt * 0.6; }
function walkTo(tx, ty, speed) {
  return (e, dt, S) => {
    if (e.stunT > 0) return;
    e.state = 'chase';
    const dx = tx() - e.x, dy = ty() - e.y, d = Math.hypot(dx, dy);
    if (d > 0.05) { const s = Math.min(d, speed * dt); e.x += (dx / d) * s; e.y += (dy / d) * s; }
    e.walk += dt * speed * 2.2;
  };
}
const toPlayer = (S, speed, stop = 1.2) => (e, dt) => {
  if (e.stunT > 0) return;
  const p = S.g.player;
  e.state = 'chase';
  const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy);
  if (d > stop) { const s = speed * dt; e.x += (dx / d) * s; e.y += (dy / d) * s; }
  e.walk += dt * speed * 2.2;
};

// ---------------------------------------------------------------- the edit
// Times are seconds into the trailer. 120 BPM: a beat is 0.5 s, a bar is 2 s.
export const DROP = 30;
const SHOTS = [];
const TITLES = [];
const shot = (d) => SHOTS.push(d);
const title = (at, dur, draw, extra = {}) => TITLES.push({ at, dur, draw, ...extra });

// ===== ACT I: cold open =====
title(0, 2, (c, lt) => typewriter(c, lt, ['KREUZBERG, BERLIN', '05:58 · NIGHT SHIFT'], { x: 160, y: 470 }));
cue(0.4, { type: 'voice', file: 'narrator', text: 'Something went wrong in the night shift. The espresso machines of Kreuzberg woke up hungry, and the baristas did not make it. Fight your way through the café, find the blue keycard and hit the exit switch.', voice: 'narrator', trim: [0, 1.72] });
cue(2.5, { type: 'voice', text: 'Something went wrong in the night shift. The espresso machines of Kreuzberg woke up hungry, and the baristas did not make it. Fight your way through the café, find the blue keycard and hit the exit switch.', voice: 'narrator', trim: [2.25, 5.7] });
cue(6.3, { type: 'voice', text: 'Something went wrong in the night shift. The espresso machines of Kreuzberg woke up hungry, and the baristas did not make it. Fight your way through the café, find the blue keycard and hit the exit switch.', voice: 'narrator', trim: [6.2, 7.9] });

shot({
  name: 'cafe_push', at: 2, dur: 4, level: 'e1m1', map: 'corridor', light: 0.8, fog: 13, letterbox: true, grade: 'cold',
  setup(S) {
    S.cam(2.2, 4.0, 0);
    S.spawn('a', 21.5, 4.4, null, { script: hold });
  },
  update(S, lt, dt) {
    const k = lt / 4;
    S.cam(lerp(2.2, 8.6, ease(k * 0.9 + 0.05)), 4.0 + Math.sin(lt * 0.7) * 0.12, Math.sin(lt * 0.5) * 0.035);
    S.walkBob(dt, 5);
    // a dying tube light
    const flick = (lt > 1.05 && lt < 1.12) || (lt > 1.26 && lt < 1.31) || (lt > 2.55 && lt < 2.78) || (lt > 3.4 && lt < 3.44);
    S.g.world.light = S.baseLight * (flick ? 0.3 : 1);
  },
  cues: [[1.05, () => cue(3.05, { type: 'sfx', name: 'flicker' })], [2.55, () => cue(4.55, { type: 'sfx', name: 'flicker', dur: 0.25 })]],
});

shot({
  name: 'zombie_dark', at: 6, dur: 3, level: 'e1m1', map: 'room', light: 0.62, fog: 11, letterbox: true, grade: 'cold',
  setup(S) {
    S.cam(2.6, 6.5, 0);
    S.z = S.spawn('a', 8.6, 6.5, null);
  },
  update(S, lt) { S.cam(lerp(2.6, 3.3, lt / 3), 6.5, Math.sin(lt * 0.8) * 0.02); },
  cues: [[1.75, (S) => { S.g.wake(S.z); S.z.script = toPlayer(S, 2.1); }]],
});

shot({
  name: 'imp_fire', at: 9, dur: 3, level: 'e1m3', map: 'room', light: 0.85, fog: 14, letterbox: true, grade: 'red',
  setup(S) {
    S.cam(2.8, 6.5, 0);
    S.imp = S.spawn('b', 8.0, 6.5, null);
  },
  update(S, lt) { S.cam(lerp(2.8, 3.2, lt / 3), 6.5, 0); },
  cues: [
    [1.55, (S) => { S.imp.script = null; S.g.wake(S.imp); S.imp.cooldown = 0; S.imp.los = true; }],
  ],
  onPlayerHit() { flash(0.9, '255,170,60'); shake(1); },
});
cue(9.15, { type: 'voice', text: 'Scream for me! Louder!', voice: 'imp', monster: true });

// ===== ACT II: the threat, the weapon =====
title(12, 2, (c, lt, d) => slam(c, lt, d, ['BERLIN HAS FALLEN.']), { bg: true });
cue(12, { type: 'braam', size: 1 });

shot({
  name: 'horde', at: 14, dur: 2, level: 'e1m3', map: 'hall', light: 1.0, fog: 20, letterbox: true, grade: 'red',
  setup(S) {
    S.cam(4.6, 9.5, 0);
    const list = [['a', 9.0, 8.4, 'der Hammer'], ['a', 9.8, 10.9, 'die Kerze'], ['b', 12.0, 9.6, 'die Säge'], ['c', 13.2, 7.4, 'der Eimer'], ['b', 13.6, 11.9, 'die Lampe'], ['a', 15.5, 9.9, 'der Besen'], ['c', 17.0, 6.9, 'der Topf']];
    for (const [s, x, y, w] of list) { const e = S.spawn(s, x, y, w); e.script = toPlayer(S, s === 'c' ? 0.6 : 0.9, 2); }
  },
  update(S, lt) { S.cam(lerp(4.6, 3.6, ease(lt / 2)), 9.5, Math.sin(lt * 0.9) * 0.03); },
});
title(16, 2, (c, lt, d) => slam(c, lt, d, ["BULLETS WON'T", 'STOP THEM.']), { bg: true });
cue(16, { type: 'braam', size: 1 });

shot({
  name: 'bot_door', at: 18, dur: 2, level: 'e1m2', map: 'doorway', light: 0.95, fog: 15, letterbox: true, grade: 'cold',
  setup(S) {
    S.cam(6.2, 5.5, 0);
    S.bot = S.spawn('c', 12.7, 5.5, null);
  },
  update(S, lt) { S.cam(lerp(6.2, 7.0, lt / 2), 5.5, 0); },
  cues: [
    [0.15, (S) => { const d = S.g.world.doors.get(5 * S.g.world.w + 11); d.state = 'opening'; d.timer = 9; rec.play('door', { pan: 0, vol: 1 }); }],
    [0.8, (S) => { S.bot.script = toPlayer(S, 2.0, 2.5); }],
  ],
});
cue(18.05, { type: 'voice', text: 'Your pulse is spiking. Good.', voice: 'brute', monster: true });
title(20, 2, (c, lt, d) => slam(c, lt, d, ['THEY CAN ONLY', 'BE NAMED.']), { bg: true });
cue(20, { type: 'braam', size: 1.1 });

shot({
  name: 'duden_reveal', at: 22, dur: 2, level: 'e1m1', map: 'hall', light: 0.85, fog: 16, hud: 'weapon', grade: 'warm',
  setup(S) {
    S.cam(3.5, 9.5, -0.12);
    for (const [s, x, y, w] of [['a', 13, 8.6, 'die Tasse'], ['b', 16, 11, 'der Löffel'], ['c', 19, 7.8, 'das Messer']]) S.spawn(s, x, y, w);
  },
  update(S, lt, dt) {
    S.weaponDrop = (1 - easeOut((lt - 0.05) / 0.7)) * 140;
    S.cam(3.5, 9.5, lerp(-0.12, 0.04, ease(lt / 2)));
    if (lt > 0.85) S.talking = true;
  },
  cues: [[0.25, () => rec.play('dudenWeak')]],
});
title(24, 2, (c, lt, d) => slamGerman(c, lt, d), { bg: true });
cue(24, { type: 'braam', size: 1.5 });

// the charge: listening while it comes, silence, the word, the drop
shot({
  name: 'charge', at: 26, dur: 6, level: 'e1m1', map: 'corridor', light: 0.85, fog: 14, hud: 'full', grade: 'warm',
  speed: (lt) => (lt < 4.2 ? 1 : lt < 4.95 ? 0.3 : Math.min(1, 0.3 + (lt - 4.95) * 2.5)),
  setup(S) {
    S.cam(3.5, 4.0, 0);
    S.z = S.spawn('a', 17.5, 4.0, 'der Löffel');
    S.z.script = walkTo(() => 2, () => 4.0, 2.75);
  },
  update(S, lt) { S.cam(3.5, 4.0, Math.sin(lt * 1.3) * 0.015); if (lt > 0.8 && lt < 3.6) S.talking = true; },
  cues: [[3.6, (S) => { S.talking = false; }], [4.0, (S) => S.fire(S.z, 'der Löffel')]],
  onKill() { flash(0.55); shake(0.9); },
});
cue(DROP, { type: 'shout', text: 'der Löffel', big: true });

// ===== ACT III: the riff =====
title(32, 0.5, (c, lt, d) => slamArticle(c, lt, d, 'der'), { bg: true });
shot({
  name: 'gabel', at: 32.5, dur: 1.5, level: 'e1m1', map: 'room', light: 0.9, hud: 'full', grade: 'warm',
  setup(S) { S.cam(3.4, 7.2, -0.05); S.e = S.spawn('b', 8.6, 5.6, 'die Gabel'); },
  update(S, lt) { S.cam(lerp(3.4, 3.4, lt), lerp(7.2, 6.6, lt / 1.5), -0.05); S.aimAt(S.e, 0.25); },
  cues: [[0.5, (S) => S.fire(S.e, 'die Gabel')]],
  onKill() { flash(0.35); shake(0.6); },
});
cue(33, { type: 'shout', text: 'die Gabel' });
title(34, 0.5, (c, lt, d) => slamArticle(c, lt, d, 'die'), { bg: true });
shot({
  name: 'broetchen', at: 34.5, dur: 1.5, level: 'e1m2', map: 'room', light: 0.85, hud: 'full', grade: 'cold',
  setup(S) { S.cam(3.2, 5.8, 0.15); S.e = S.spawn('c', 8.4, 7.4, 'das Brötchen'); S.e.script = toPlayer(S, 1.2, 3); },
  update(S, lt, dt) { S.cam(lerp(3.2, 4.0, lt / 1.5), 5.8, S.g.player.a); S.aimAt(S.e, 0.3); S.walkBob(dt, 11); },
  cues: [[0.5, (S) => S.fire(S.e, 'das Brötchen')]],
  onKill() { flash(0.35); shake(0.6); },
});
cue(35, { type: 'shout', text: 'das Brötchen' });
title(36, 0.5, (c, lt, d) => slamArticle(c, lt, d, 'das'), { bg: true });
shot({
  name: 'double_cafe', at: 36.5, dur: 1.5, level: 'e1m1', map: 'hall', light: 0.9, fog: 16, hud: 'full', grade: 'warm',
  setup(S) {
    S.cam(4.2, 9.5, -0.1);
    S.a = S.spawn('a', 9.4, 8.4, 'der Kuchen'); S.a.script = toPlayer(S, 2.2);
    S.b = S.spawn('b', 11.5, 11.6, 'die Milch'); S.b.script = toPlayer(S, 1.0, 3);
  },
  update(S, lt) { S.aimAt(lt < 0.6 ? S.a : S.b, 0.35); },
  cues: [[0.35, (S) => S.fire(S.a, 'der Kuchen')], [0.85, (S) => S.fire(S.b, 'die Milch')]],
  onKill() { flash(0.3); shake(0.5); },
});
cue(36.85, { type: 'shout', text: 'der Kuchen' });
cue(37.35, { type: 'shout', text: 'die Milch' });

shot({
  name: 'ubahn_run', at: 38, dur: 2, level: 'e1m2', map: 'tunnel', light: 0.8, fog: 15, hud: 'full', grade: 'cold',
  setup(S) { S.cam(3, 3.0, 0); S.e = S.spawn('c', 20, 3.4, 'der Koffer'); S.e.script = toPlayer(S, 1.4, 3); },
  update(S, lt, dt) { S.cam(lerp(3, 12.5, lt / 2), 3.0 + Math.sin(lt * 2) * 0.15, S.g.player.a); S.aimAt(S.e, 0.2); S.walkBob(dt, 13); },
  cues: [[0.95, (S) => S.fire(S.e, 'der Koffer')]],
  onKill() { flash(0.35); shake(0.6); },
});
cue(38.95, { type: 'shout', text: 'der Koffer' });
title(38.1, 1.8, (c, lt, d) => stamp(c, lt, d, 'U-BAHN ALEXANDERPLATZ', 'Episode 1 · Mission 2'));

shot({
  name: 'ubahn_three', at: 40, dur: 2, level: 'e1m2', map: 'hall', light: 0.8, fog: 15, hud: 'full', grade: 'cold',
  setup(S) {
    S.cam(4.0, 9.5, -0.2);
    S.a = S.spawn('c', 10.5, 7.8, 'die Fahrkarte');
    S.b = S.spawn('a', 11.2, 10.6, 'der Zug'); S.b.script = toPlayer(S, 2.0);
    S.c = S.spawn('b', 13.6, 12.4, 'der Regenschirm');
  },
  update(S, lt) { S.aimAt(lt < 0.6 ? S.a : lt < 1.1 ? S.b : S.c, 0.32); },
  cues: [[0.45, (S) => S.fire(S.a, 'die Fahrkarte')], [0.95, (S) => S.fire(S.b, 'der Zug')], [1.45, (S) => S.fire(S.c, 'der Regenschirm')]],
  onKill() { flash(0.3); shake(0.5); },
});
cue(40.45, { type: 'shout', text: 'die Fahrkarte' });
cue(40.95, { type: 'shout', text: 'der Zug' });
cue(41.45, { type: 'shout', text: 'der Regenschirm' });

// the music stops: wrong article
shot({
  name: 'tasse_fail', at: 42, dur: 2, level: 'e1m1', map: 'room', light: 0.9, hud: 'full', grade: 'warm',
  setup(S) { S.cam(3.4, 6.5, 0); S.e = S.spawn('a', 7.8, 6.5, 'die Tasse'); S.e.script = toPlayer(S, 0.5, 2); },
  update(S, lt) { if (lt > 0.05 && lt < 0.45) S.talking = true; },
  cues: [[0.5, (S) => S.fire(S.e, 'die Tasse', { status: 'article', said: 'das', heard: 'das Tasse' })]],
});
cue(42.5, { type: 'splice', parts: [['das Glas', 0, 0.3], ['die Tasse', 0.24, 0.8]] }); // "das Tasse", stitched from Jule's own clips
cue(43.0, { type: 'voice', text: 'die Tasse', voice: 'coach', dry: true });
title(44, 1.5, (c, lt, d) => deadpan(c, lt, d, 'ARTICLES MATTER.'), { bg: true });
shot({
  name: 'tasse_kill', at: 45.5, dur: 2.5, level: 'e1m1', map: 'room', light: 0.9, hud: 'full', grade: 'warm',
  speed: (lt) => (lt < 0.72 ? 1 : lt < 1.35 ? 0.3 : Math.min(1, 0.3 + (lt - 1.35) * 2.5)),
  setup(S) {
    S.cam(3.4, 6.5, 0);
    S.e = S.spawn('a', 6.3, 6.5, 'die Tasse');
    S.e.hp = Math.round(S.e.maxHp * 0.5);
    S.e.script = toPlayer(S, 0.7, 1.6);
  },
  update(S, lt) { if (lt < 0.45) S.talking = true; },
  cues: [[0.5, (S) => S.fire(S.e, 'die Tasse')]],
  onKill() { flash(0.6); shake(1); },
});
cue(46, { type: 'shout', text: 'die Tasse', big: true });

shot({
  name: 'roastery_three', at: 48, dur: 2, level: 'e1m3', map: 'tunnel', light: 0.75, fog: 14, hud: 'full', grade: 'red',
  setup(S) {
    S.cam(3, 3.0, 0);
    S.a = S.spawn('a', 10.5, 2.6, 'der Hammer'); S.a.script = toPlayer(S, 1.8);
    S.b = S.spawn('b', 13.2, 3.7, 'die Schere');
    S.c = S.spawn('c', 16.0, 2.8, 'die Leiter');
  },
  update(S, lt, dt) { S.cam(lerp(3, 6, lt / 2), 3.0, S.g.player.a); S.aimAt(lt < 0.55 ? S.a : lt < 1.05 ? S.b : S.c, 0.3); S.walkBob(dt, 12); },
  cues: [[0.35, (S) => S.fire(S.a, 'der Hammer')], [0.85, (S) => S.fire(S.b, 'die Schere')], [1.35, (S) => S.fire(S.c, 'die Leiter')]],
  onKill() { flash(0.3); shake(0.5); },
});
cue(48.35, { type: 'shout', text: 'der Hammer' });
cue(48.85, { type: 'shout', text: 'die Schere' });
cue(49.35, { type: 'shout', text: 'die Leiter' });
title(48.05, 1.85, (c, lt, d) => stamp(c, lt, d, 'THE ROASTERY CORE', 'Episode 1 · Mission 3'));

title(50, 0.5, (c, lt, d) => slamWord(c, lt, d, 'SPRICH.', 'SPEAK.'), { bg: true });
title(50.5, 0.5, (c, lt, d) => slamWord(c, lt, d, 'ODER', 'OR'), { bg: true });
title(51, 1, (c, lt, d) => slamWord(c, lt, d, 'STIRB.', 'DIE.', '#ff3b2b'), { bg: true });

// ===== ACT IV: the boss =====
const BOSS_INTRO = "There you are, little barista. Your friends begged at the end. Let's see how long you last.";
shot({
  name: 'boss_reveal', at: 52, dur: 4, level: 'e1m3', map: 'bosshall', light: 1.0, fog: 19, hud: 'boss', grade: 'red',
  setup(S) {
    S.cam(6.0, 12.5, 0);
    S.boss = S.spawn('d', 13.6, 12.5, 'der Schlüssel');
  },
  update(S, lt) { S.cam(lerp(6.0, 8.4, ease(lt / 4)), 12.5, Math.sin(lt * 0.6) * 0.02); },
  camMod(cam, lt) { cam.bob = -22; cam.pitch += 10; },
  cues: [
    [0.1, (S) => { S.g.bossAwake = true; S.boss.state = 'chase'; rec.play('enemySight'); }],
    [0.3, (S) => S.g.subtitle('La Macchina', 'There you are, little barista.')],
    [2.3, (S) => S.g.subtitle('La Macchina', 'Your friends begged at the end.')],
  ],
});
cue(52.3, { type: 'voice', text: BOSS_INTRO, voice: 'boss', monster: true, trim: [0, 2.0] });
cue(54.3, { type: 'voice', text: BOSS_INTRO, voice: 'boss', monster: true, trim: [2.24, 3.9] });
title(56, 2, (c, lt, d) => slam(c, lt, d, ['THE FINAL EXAM.']), { bg: true });
cue(56, { type: 'braam', size: 1.3 });

shot({
  name: 'boss_attack', at: 58, dur: 2, level: 'e1m3', map: 'bosshall', light: 1.0, fog: 19, hud: 'bossfull', grade: 'red',
  setup(S) {
    S.cam(7.6, 13.2, 0);
    S.boss = S.spawn('d', 12.9, 12.5, 'der Schlüssel');
    S.boss.hp = Math.round(S.boss.maxHp * 0.45); // enraged: plasma volleys
    S.g.bossAwake = true;
    S.boss.state = 'chase';
    S.g.subtitle('La Macchina', "Let's see how long you last.");
  },
  update(S, lt, dt) { S.cam(7.6, lerp(13.2, 11.6, ease(lt / 2)), S.g.player.a); S.aimAt(S.boss, 0.2); S.walkBob(dt, 12); },
  cues: [
    [0.15, (S) => S.g.enemyAttack(S.boss, 9)],
    [1.05, (S) => S.g.enemyAttack(S.boss, 9)],
    [1.8, (S) => { S.talking = true; }],
  ],
  onPlayerHit() { flash(0.5, '255,120,40'); shake(0.8); },
});
cue(57.85, { type: 'voice', text: BOSS_INTRO, voice: 'boss', monster: true, trim: [4.3, 6.15] });

shot({
  name: 'boss_fight', at: 60, dur: 2, level: 'e1m3', map: 'bosshall', light: 0.95, fog: 19, hud: 'bossfull', grade: 'red',
  setup(S) {
    S.cam(7.5, 12.0, 0);
    S.boss = S.spawn('d', 13.2, 12.5, 'der Schlüssel');
    S.boss.hp = Math.round(S.boss.maxHp * 0.64);
    S.g.bossAwake = true;
    S.boss.state = 'chase';
  },
  update(S, lt) { S.aimAt(S.boss, 0.3); S.cam(lerp(7.5, 8.2, lt / 2), lerp(12.0, 12.9, lt / 2), S.g.player.a); },
  cues: [
    [0.0, (S) => S.fire(S.boss, 'der Schlüssel', { next: 'die Uhr' })],
    [0.5, (S) => S.fire(S.boss, 'die Uhr', { next: 'das Fahrrad' })],
    [1.0, (S) => S.fire(S.boss, 'das Fahrrad', { next: 'der Bus' })],
    [1.5, (S) => S.fire(S.boss, 'der Bus', { next: 'der Teller' })],
  ],
});
cue(60.0, { type: 'shout', text: 'der Schlüssel' });
cue(60.5, { type: 'shout', text: 'die Uhr' });
cue(61.0, { type: 'shout', text: 'das Fahrrad' });
cue(61.5, { type: 'shout', text: 'der Bus' });

shot({
  name: 'boss_finale', at: 62, dur: 4, level: 'e1m3', map: 'bosshall', light: 0.95, fog: 19, hud: 'bossfull', grade: 'red',
  speed: (lt) => (lt < 3.3 ? 1 : 0.3),
  setup(S) {
    S.cam(8.6, 12.5, 0);
    S.boss = S.spawn('d', 13.2, 12.5, 'der Teller');
    S.boss.hp = Math.round(S.boss.maxHp * 0.11);
    S.boss.stunT = 0.6;
    S.g.bossAwake = true;
    S.boss.state = 'chase';
  },
  update(S, lt) { S.aimAt(S.boss, 0.3); if (lt > 2.4 && lt < 2.95) S.talking = true; },
  camMod(cam, lt) { cam.bob = lerp(0, -18, ease(lt / 3)); cam.pitch += lerp(0, 8, ease(lt / 3)); },
  cues: [
    [0.15, (S) => S.g.subtitle('La Macchina', "I'll keep your skull for a cup.")],
    [2.0, (S) => { S.boss.word = S.word('die Tasse'); }],
    [3.0, (S) => S.fire(S.boss, 'die Tasse')],
  ],
  onKill() { flash(0.7); shake(1.2); },
});
cue(62.2, { type: 'voice', text: "I'll keep your skull for a cup.", voice: 'boss', monster: true });
cue(64.0, { type: 'sfx', name: 'cardflip' });
cue(65, { type: 'shout', text: 'die Tasse', big: true });

// ===== ACT V: logo and sting =====
title(66, 6, (c, lt, d) => logo(c, lt, d), { bg: true });
cue(66, { type: 'braam', size: 2 });

shot({
  name: 'sting', at: 72.6, dur: 1.5, level: 'e1m1', map: 'room', light: 0.42, fog: 7, hud: 'full', grade: 'cold',
  setup(S) { S.cam(4.0, 6.5, 0); S.e = S.spawn('a', 6.9, 6.6, 'der Stuhl'); S.e.script = toPlayer(S, 1.4, 1.4); },
  cues: [[0.95, (S) => S.fire(S.e, 'der Stuhl')]],
  onKill() { flash(0.4); shake(0.8); },
});
cue(73.55, { type: 'shout', text: 'der Stuhl', big: true });
title(74.1, 1.9, () => {}, { bg: 'black' });
const STATIC_CUES = cues.length; // cues added while rendering (kills, flickers) are cleared per run

// ---------------------------------------------------------------- titles
function bgFire(c, lt, d, strength = 1) {
  c.fillStyle = '#000';
  c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W / 2, H * 1.15, 50, W / 2, H * 1.15, H * 1.1);
  g.addColorStop(0, `rgba(170,40,10,${0.55 * strength})`);
  g.addColorStop(0.45, `rgba(70,12,4,${0.35 * strength})`);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  embers(c, lt, 90 * strength, d);
}

function embers(c, lt, n, salt = 1) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const r = (k) => hash01(i * 13.7 + k * 3.1 + salt * 101);
    const speed = 60 + r(1) * 160;
    const span = H + 200;
    const y = H + 60 - ((r(2) * span + lt * speed) % span);
    const x = r(3) * W + Math.sin(lt * (0.6 + r(4) * 1.4) + r(5) * 6) * (20 + r(6) * 50);
    const s = 1.2 + r(7) * 3.2;
    const fl = 0.55 + 0.45 * Math.sin(lt * (8 + r(8) * 12) + r(9) * 6);
    const hot = r(10);
    c.fillStyle = `rgba(255,${(120 + hot * 120) | 0},${(30 + hot * 60) | 0},${0.85 * fl})`;
    c.beginPath(); c.arc(x, y, s, 0, 7); c.fill();
    c.fillStyle = `rgba(255,90,20,${0.12 * fl})`;
    c.beginPath(); c.arc(x, y, s * 4, 0, 7); c.fill();
  }
  c.restore();
}

function metalFill(c, y0, y1) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.45, '#e9e2d8');
  g.addColorStop(0.55, '#a59a8c');
  g.addColorStop(1, '#d8cfc3');
  return g;
}

// a heavy title that slams in, shakes and keeps creeping towards the camera
function slam(c, lt, d, lines, { size = 172, color } = {}) {
  bgFire(c, lt, d, 0.8);
  const k = Math.min(1, lt / 0.12);
  const sc = lerp(1.32, 1, easeOut(k)) + 0.05 * (lt / d);
  const sh = Math.max(0, 1 - lt / 0.3);
  const ox = (hash01(lt * 91) - 0.5) * 26 * sh, oy = (hash01(lt * 57 + 3) - 0.5) * 26 * sh;
  c.save();
  c.translate(W / 2 + ox, H / 2 + oy);
  c.scale(sc, sc);
  c.font = `900 ${size}px ${TITLE}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const lh = size * 1.02;
  const y0 = -((lines.length - 1) * lh) / 2;
  lines.forEach((line, i) => {
    const y = y0 + i * lh;
    c.shadowColor = 'rgba(255,70,10,0.75)';
    c.shadowBlur = 50;
    c.fillStyle = color || metalFill(c, y - size / 2, y + size / 2);
    c.fillText(line, 0, y);
    c.shadowBlur = 0;
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(40,10,0,0.6)';
    c.strokeText(line, 0, y);
  });
  c.restore();
  if (lt < 0.07) flash(0.5);
}

function slamGerman(c, lt, d) {
  slam(c, lt, d, ['IN GERMAN.'], { size: 190 });
  const k = Math.max(0, Math.min(1, (lt - 0.55) / 0.2));
  if (k <= 0) return;
  c.save();
  c.globalAlpha = k;
  c.font = `700 64px ${PIXEL}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const parts = [['der', ARTICLE_COLOR.der], ['·', '#6b5a48'], ['die', ARTICLE_COLOR.die], ['·', '#6b5a48'], ['das', ARTICLE_COLOR.das]];
  const widths = parts.map(([t]) => c.measureText(t + ' ').width);
  let x = W / 2 - widths.reduce((a, b) => a + b, 0) / 2;
  parts.forEach(([t, col], i) => {
    c.fillStyle = col;
    c.shadowColor = col; c.shadowBlur = 24;
    c.fillText(t, x + widths[i] / 2, H / 2 + 175);
    x += widths[i];
  });
  c.restore();
}

function slamArticle(c, lt, d, art) {
  const col = ARTICLE_COLOR[art];
  c.fillStyle = '#000';
  c.fillRect(0, 0, W, H);
  const g = c.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, H * 0.8);
  g.addColorStop(0, col + '55');
  g.addColorStop(1, '#000000');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  const sc = lerp(1.5, 1, easeOut(lt / 0.08)) + 0.08 * lt;
  c.save();
  c.translate(W / 2 + (hash01(lt * 77) - 0.5) * 18, H / 2 + 20);
  c.scale(sc, sc);
  c.font = `700 360px ${PIXEL}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = 26;
  c.strokeStyle = '#1a0f08';
  c.strokeText(art.toUpperCase(), 0, 0);
  c.shadowColor = col; c.shadowBlur = 60;
  c.fillStyle = col;
  c.fillText(art.toUpperCase(), 0, 0);
  c.restore();
  if (lt < 0.05) flash(0.35);
}

function slamWord(c, lt, d, de, en, color) {
  bgFire(c, lt, d, 1);
  const sc = lerp(1.4, 1, easeOut(lt / 0.09)) + 0.06 * lt;
  c.save();
  c.translate(W / 2 + (hash01(lt * 63) - 0.5) * 22 * Math.max(0, 1 - lt / 0.25), H / 2 - 30);
  c.scale(sc, sc);
  c.font = `900 260px ${TITLE}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.shadowColor = 'rgba(255,60,10,0.8)';
  c.shadowBlur = 60;
  c.fillStyle = color || metalFill(c, -130, 130);
  c.fillText(de, 0, 0);
  c.restore();
  c.save();
  c.font = `400 44px ${PIXEL}`;
  c.textAlign = 'center';
  c.fillStyle = 'rgba(243,199,122,0.85)';
  c.fillText(en, W / 2, H / 2 + 150);
  c.restore();
  if (lt < 0.05) flash(0.4);
}

function deadpan(c, lt, d, text) {
  c.fillStyle = '#000';
  c.fillRect(0, 0, W, H);
  c.font = `400 54px ${PIXEL}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#f6ead6';
  c.fillText(text, W / 2, H / 2);
}

function typewriter(c, lt, lines, { x, y, cps = 22, size = 46 }) {
  c.save();
  c.font = `400 ${size}px ${PIXEL}`;
  c.textBaseline = 'top';
  c.textAlign = 'left';
  let budget = Math.floor(Math.max(0, lt - 0.1) * cps);
  let cx = x, cy = y;
  for (const [i, line] of lines.entries()) {
    const shown = line.slice(0, Math.max(0, budget));
    budget -= line.length + 4;
    c.fillStyle = i === 0 ? CREMA : '#b08d57';
    c.shadowColor = 'rgba(255,140,40,0.35)'; c.shadowBlur = 12;
    c.fillText(shown, x, y + i * (size * 1.5));
    if (shown.length && shown.length <= line.length) { cx = x + c.measureText(shown).width + 8; cy = y + i * (size * 1.5); }
  }
  if (Math.floor(lt * 3) % 2 === 0) { c.fillStyle = CREMA; c.fillRect(cx, cy + 4, size * 0.55, size * 0.9); }
  c.restore();
}

// location stamp over footage, lower left
function stamp(c, lt, d, line1, line2) {
  const a = lt < 0.06 ? lt / 0.06 : lt > d - 0.2 ? Math.max(0, (d - lt) / 0.2) : 1;
  const n = Math.floor(Math.max(0, lt) * 40);
  c.save();
  c.globalAlpha = a;
  c.fillStyle = 'rgba(15,8,4,0.72)';
  c.fillRect(70, H - 250, 760, 128);
  c.fillStyle = '#e0301e';
  c.fillRect(70, H - 250, 10, 128);
  c.font = `700 52px ${PIXEL}`;
  c.textBaseline = 'top';
  c.fillStyle = CREMA;
  c.fillText(line1.slice(0, n), 108, H - 236);
  c.font = `400 30px ${PIXEL}`;
  c.fillStyle = '#b08d57';
  c.fillText(line2.slice(0, Math.max(0, n - line1.length)), 110, H - 166);
  c.restore();
}

function logo(c, lt, d) {
  bgFire(c, lt, d + 3, 1.2);
  const k = Math.min(1, lt / 0.16);
  const sc = lerp(1.7, 1, easeOut(k)) + 0.035 * lt;
  const sh = Math.max(0, 1 - lt / 0.45);
  const fade = lt > d - 0.6 ? Math.max(0, (d - lt) / 0.6) : 1;
  c.save();
  c.globalAlpha = fade;
  c.translate(W / 2 + (hash01(lt * 41) - 0.5) * 30 * sh, H / 2 - 90 + (hash01(lt * 29) - 0.5) * 30 * sh);
  c.scale(sc, sc);
  c.font = `700 250px ${PIXEL}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  const a = 'BREW', b = 'TAL';
  const wa = c.measureText(a).width, wb = c.measureText(b).width;
  const x0 = -(wa + wb) / 2;
  // extrusion like the menu logo (0 4px #7a2a12, 0 8px #3b1408), scaled up
  for (let i = 30; i > 0; i -= 2) {
    c.fillStyle = i > 15 ? '#3b1408' : '#7a2a12';
    c.fillText(a, x0, i); c.fillText(b, x0 + wa, i);
  }
  c.shadowColor = 'rgba(255,120,40,0.7)';
  c.shadowBlur = 70;
  c.fillStyle = CREMA;
  c.fillText(a, x0, 0);
  c.fillStyle = '#ff6a2b';
  c.fillText(b, x0 + wa, 0);
  c.restore();
  const line = (at, text, font, color, y) => {
    const a2 = Math.max(0, Math.min(1, (lt - at) / 0.35)) * fade;
    if (a2 <= 0) return;
    c.save();
    c.globalAlpha = a2;
    c.font = font;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.shadowColor = 'rgba(0,0,0,0.9)'; c.shadowBlur = 8;
    c.fillText(text, W / 2, y);
    c.restore();
  };
  line(1.1, 'LEARN GERMAN BY SAYING IT OUT LOUD.', `400 46px ${PIXEL}`, '#f6ead6', H / 2 + 135);
  line(2.2, 'Every monster and every word drawn live by the F13 Espresso API', `400 38px VT323, monospace`, '#b9a78e', H / 2 + 230);
  line(2.5, 'Voices by Gradium  ·  Levels by Gemini', `400 38px VT323, monospace`, '#b9a78e', H / 2 + 272);
  line(3.4, 'EPISODE 1: BEAN-POCALYPSE BERLIN', `700 34px ${PIXEL}`, '#e0301e', H / 2 + 350);
  if (lt < 0.08) flash(0.9);
}

// ---------------------------------------------------------------- compositing
let renderer, out, ctx, vignette, grain = [];
function setupCanvases() {
  const vc = document.createElement('canvas');
  renderer = new Renderer(vc, VW, VH);
  // OffscreenCanvas: convertToBlob does not wait for idle time, so encoding keeps pace in a background tab
  out = new OffscreenCanvas(W, H);
  ctx = out.getContext('2d', { alpha: false });
  vignette = document.createElement('canvas');
  vignette.width = W; vignette.height = H;
  const v = vignette.getContext('2d');
  const g = v.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.95);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.72)');
  v.fillStyle = g;
  v.fillRect(0, 0, W, H);
  const rnd = mulberry(99);
  for (let n = 0; n < 4; n++) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 512;
    const gc = cv.getContext('2d');
    const img = gc.createImageData(512, 512);
    for (let i = 0; i < img.data.length; i += 4) { const x = (rnd() * 255) | 0; img.data[i] = img.data[i + 1] = img.data[i + 2] = x; img.data[i + 3] = 255; }
    gc.putImageData(img, 0, 0);
    grain.push(cv);
  }
}

const GRADES = {
  cold: { filter: 'contrast(1.18) saturate(0.85) brightness(0.92)', tint: 'rgba(40,70,110,0.22)', mode: 'soft-light' },
  red: { filter: 'contrast(1.2) saturate(1.15) brightness(0.95)', tint: 'rgba(170,40,10,0.28)', mode: 'soft-light' },
  warm: { filter: 'contrast(1.12) saturate(1.12)', tint: 'rgba(150,80,20,0.18)', mode: 'soft-light' },
};

function drawShotFrame(S) {
  const g = S.g, def = S.def;
  const cam = g.camera(FOV);
  def.camMod?.(cam, S.lt);
  renderer.render(g.world, cam, g.sprites());
  const gr = GRADES[def.grade] || GRADES.warm;
  ctx.save();
  if (FX.shake > 0) ctx.translate((hash01(S.lt * 97 + 1) - 0.5) * 34 * FX.shake, (hash01(S.lt * 61 + 2) - 0.5) * 34 * FX.shake);
  ctx.imageSmoothingEnabled = false;
  ctx.filter = gr.filter;
  ctx.drawImage(renderer.canvas, -8, -8, W + 16, H + 16);
  ctx.filter = 'none';
  // HUD at 3x
  ctx.save();
  ctx.scale(W / UW, H / UH);
  const hud = S.hud;
  if (hud !== 'none') {
    ctx.save();
    ctx.translate(0, S.weaponDrop);
    drawWeapon(ctx, g, UW, UH, { charging: S.talking });
    ctx.restore();
    if (hud === 'full' || hud === 'bossfull' || hud === 'boss') drawOverlay(ctx, g, UW, UH, { canTalk: false, crosshair: hud !== 'boss' });
    if (hud !== 'boss') {
      const showLine = S.talking || (S.last && g.time - S.last.t < 4);
      const view = Object.create(g, { player: { value: { ...g.player, dead: !showLine } } });
      drawLearn(ctx, view, UW, UH, { talking: S.talking, busy: false, last: S.last, typing: false });
    }
  }
  ctx.restore();
  ctx.restore();
  ctx.globalCompositeOperation = gr.mode;
  ctx.fillStyle = gr.tint;
  ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(vignette, 0, 0);
  if (def.letterbox) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, 138); ctx.fillRect(0, H - 138, W, 138); }
}

function postFx(f) {
  if (FX.flash > 0.01) {
    ctx.fillStyle = `rgba(${FX.flashColor},${Math.min(1, FX.flash)})`;
    ctx.fillRect(0, 0, W, H);
  }
  // film grain
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.07;
  const tile = grain[f % grain.length];
  const ox = (hash01(f * 3.3) * 512) | 0, oy = (hash01(f * 7.1) * 512) | 0;
  for (let y = -oy; y < H; y += 512) for (let x = -ox; x < W; x += 512) ctx.drawImage(tile, x, y);
  ctx.restore();
}

// ---------------------------------------------------------------- running
async function post(path, body) {
  const r = await fetch('/__trailer/' + path, { method: 'POST', body });
  if (!r.ok) throw new Error(path + ' ' + r.status);
}
const log = (msg) => post('log', String(msg)).catch(() => {});
const blob = (type = 'image/jpeg', quality = 0.93) => out.convertToBlob({ type, quality });

async function ready() {
  await Promise.all(['400 40px Silkscreen', '700 40px Silkscreen', '40px VT323', `900 40px ${TITLE}`].map((f) => document.fonts.load(f)));
  if (!window.__brewtal) throw new Error('open the page with ?dev=1');
  await loadLevels();
  // request every drawing the shots use, and wait until they have all arrived
  const A = assets();
  for (const L of Object.values(LEVELS)) {
    for (const d of Object.values(L.roster)) A.get(d.look, 'enemy');
    for (const p of L.posters || []) A.get(p, 'poster');
    for (const p of L.props || []) A.get(p, 'prop');
  }
  for (const w of WORDS) A.get(w.draw, 'word');
  const t0 = performance.now();
  while (true) {
    const hs = [...A.handles.values()];
    const pending = hs.filter((h) => !h.ready && !h.failed);
    if (!pending.length) break;
    if (performance.now() - t0 > 120000) { log('assets still pending: ' + pending.map((h) => h.prompt).join(' | ')); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  const failed = [...A.handles.values()].filter((h) => h.failed);
  if (failed.length) log('assets failed: ' + failed.map((h) => h.prompt).join(' | '));
}

/** Render the trailer. opts: { from, to (seconds), stills: [seconds], upload: true } */
export async function run(opts = {}) {
  const { from = 0, to = DURATION, stills = null } = opts;
  const t0 = performance.now();
  await ready();
  setupCanvases();
  events.length = 0;
  cues.length = STATIC_CUES;
  FX.flash = 0; FX.shake = 0;
  const f0 = Math.round(from * FPS), f1 = Math.round(to * FPS);
  if (!stills) await post(`raw-begin?w=${W}&h=${H}&fps=${FPS}`, '');
  let batch = [];
  const flush = async () => { if (batch.length) { await post('raw', new Blob(batch)); batch = []; } };
  const stillFrames = stills ? new Set(stills.map((t) => Math.round(t * FPS))) : null;
  let active = null;
  for (let f = 0; f < f1; f++) {
    const t = f / FPS;
    rec.now = t;
    // which shot is on screen?
    const def = SHOTS.find((s) => t >= s.at - 1e-6 && t < s.at + s.dur - 1e-6) || null;
    if (def && (!active || active.def !== def)) active = new Shot(def, Math.round(def.at * FPS));
    if (!def) active = null;
    const visible = f >= f0 && (!stillFrames || stillFrames.has(f));
    // step the shot (always, so it plays out the same however much of it is drawn)
    if (active) {
      const S = active;
      S.lt = (f - S.f0) / FPS;
      const speed = def.speed ? def.speed(S.lt) : 1;
      const cl = def.cues || [];
      while (S.cueIdx < cl.length && cl[S.cueIdx][0] <= S.lt + 1e-6) { cl[S.cueIdx][1](S); S.cueIdx++; }
      const hurtBefore = S.g.player.hurt;
      S.g.update(speed / FPS, IDLE);
      def.update?.(S, S.lt, speed / FPS);
      for (const e of S.g.enemies) if ((e.state === 'dying' || e.state === 'dead') && !e._fx) { e._fx = true; def.onKill?.(S, e); cue(t, { type: 'hit', size: e === S.g.boss ? 2 : 1 }); }
      if (S.g.player.hurt > hurtBefore + 0.05) def.onPlayerHit?.(S);
    }
    if (visible) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      if (active) drawShotFrame(active);
      for (const T of TITLES) {
        if (t >= T.at - 1e-6 && t < T.at + T.dur - 1e-6) {
          if (T.bg === 'black') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
          ctx.save();
          T.draw(ctx, t - T.at, T.dur);
          ctx.restore();
        }
      }
      postFx(f);
      if (stillFrames) await post('still?name=s' + String(Math.round(t * 100)).padStart(5, '0'), await blob());
      else {
        batch.push(ctx.getImageData(0, 0, W, H).data.buffer);
        if (batch.length >= 8) await flush();
      }
    } else if (active) active.g.camera(FOV); // keep the game's random sequence identical
    FX.flash *= 0.72;
    FX.shake *= 0.86;
    if (f % 60 === 0) log(`frame ${f}/${f1} (${((performance.now() - t0) / 1000).toFixed(0)}s)`);
  }
  if (!stills) { await flush(); await post('raw-end', ''); }
  log(`frames done in ${((performance.now() - t0) / 1000).toFixed(0)}s, ${events.length} game sounds, ${cues.length} cues`);
  return { events: events.length, cues: cues.length };
}

export function timeline() { return { events, cues, shots: SHOTS.map((s) => ({ name: s.name, at: s.at, dur: s.dur })), duration: DURATION, drop: DROP }; }

/** Render the soundtrack for the last run() and send it to the capture server. */
export async function audio({ stems = null, name } = {}) {
  const { renderScore } = await import('./score.js?v=' + Date.now());
  const t0 = performance.now();
  const { blob: wavBlob, peak } = await renderScore(timeline(), { stems });
  await post('audio?name=' + (name || (stems ? 'stem_' + stems.join('_') : 'score')), wavBlob);
  log(`audio rendered in ${((performance.now() - t0) / 1000).toFixed(1)}s, peak before normalising ${peak.toFixed(2)}`);
  return { peak };
}
