// Level format, procedural generator, validator/repairer and the built-in campaign.
//
// Map legend (shared with the Gemini level designer):
//   #  wall (texture 1)      =  wall (texture 2)    %  wall (texture 3)
//   @  poster wall (an Espresso drawing hung on the wall)
//   X  exit switch (on a wall)
//   .  floor
//   D  door    B  blue-key door    V  security door (opens only after real 2FA via Vonage)
//   P  player start
//   a b c  enemies (roster slots)   d  boss
//   h  health kit   H  espresso (caffeine rush)   v  armour vest
//   m  bullets      s  shells     r  steam canisters
//   S  shotgun      L  steam launcher
//   k  blue keycard
//   o  explosive barrel   p q  decorative props (block movement)

export const LEGEND = {
  walls: '#=%@X',
  floorish: '.PabcdhHvmsrSLkopq',
  all: '#=%@X.DBVPabcdhHvmsrSLkopq',
};

export const TEXTURES = {
  wall: ['brick', 'redbrick', 'graffiti', 'tile', 'metal', 'tech', 'wood', 'concrete', 'stone', 'marble'],
  floor: ['checker', 'wood', 'concrete', 'grate', 'carpet', 'tile', 'dirt'],
  ceiling: ['panel', 'concrete', 'wood', 'lamp', 'sky'],
};

// ---------- seeded RNG ----------
export function rng(seed) {
  let s = typeof seed === 'number' ? seed >>> 0 : hashStr(String(seed));
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------- procedural generator ----------
/**
 * Rooms + corridors dungeon. difficulty 1..5.
 * Returns array of strings.
 */
export function generateMap(opts = {}) {
  const base = opts.seed ?? 1;
  let last = null;
  for (let i = 0; i < 60; i++) {
    const rows = generateAttempt({ ...opts, seed: base + i * 7919 });
    last = rows;
    if (checkGenerated(rows, !!opts.boss)) return rows;
  }
  return last;
}

function checkGenerated(rows, boss) {
  const g = rows.map((r) => r.split(''));
  const h = g.length, w = g[0].length;
  let px = -1, py = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y][x] === 'P') { px = x; py = y; }
  if (px < 0) return false;
  const all = bfsDist(g, w, h, px, py, true, false);
  const open = bfsDist(g, w, h, px, py, false, false);
  const hasBlue = rows.some((r) => r.includes('B'));
  // a security vault must be sealed: something behind V is unreachable without passing it
  if (rows.some((r) => r.includes('V'))) {
    const withV = bfsDist(g, w, h, px, py, true, true);
    let sealed = false;
    for (let i = 0; i < w * h; i++) if (withV[i] >= 0 && all[i] < 0 && g[(i / w) | 0][i % w] !== 'V') sealed = true;
    if (!sealed) return false;
  }
  let exitAll = false, exitOpen = false, keyOpen = false, bossOk = !boss;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const c = g[y][x];
    if (c === 'X') for (const [dx, dy] of DIRS) {
      const i = (y + dy) * w + (x + dx);
      if (all[i] >= 0) exitAll = true;
      if (open[i] >= 0) exitOpen = true;
    }
    if (c === 'k' && open[y * w + x] >= 0) keyOpen = true;
    if (c === 'd' && all[y * w + x] >= 0) bossOk = true;
  }
  if (!exitAll || !bossOk) return false;
  if (hasBlue && (exitOpen || !keyOpen)) return false;
  return true;
}

function generateAttempt({ seed = 1, w = 36, h = 36, rooms = 9, difficulty = 2, boss = false } = {}) {
  const R = rng(seed);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const g = Array.from({ length: h }, () => Array(w).fill('#'));
  const list = [];
  for (let tries = 0; tries < 400 && list.length < rooms; tries++) {
    const rw = ri(4, 9), rh = ri(4, 8);
    const x = ri(1, w - rw - 2), y = ri(1, h - rh - 2);
    if (list.some((r) => x < r.x + r.w + 2 && x + rw + 2 > r.x && y < r.y + r.h + 2 && y + rh + 2 > r.y)) continue;
    list.push({ x, y, w: rw, h: rh, cx: x + (rw >> 1), cy: y + (rh >> 1), wall: '#=%'[ri(0, 2)] });
  }
  // carve rooms
  for (const r of list) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) g[y][x] = '.';
  // room wall textures (ring around room)
  for (const r of list) {
    for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) {
      if (y < 0 || x < 0 || y >= h || x >= w) continue;
      if (g[y][x] === '#') g[y][x] = r.wall;
    }
  }
  // MST over room centres (Prim)
  const n = list.length;
  const inTree = [0];
  const edges = [];
  const adj = list.map(() => []);
  while (inTree.length < n) {
    let best = null;
    for (const i of inTree) for (let j = 0; j < n; j++) {
      if (inTree.includes(j)) continue;
      const d = Math.abs(list[i].cx - list[j].cx) + Math.abs(list[i].cy - list[j].cy);
      if (!best || d < best.d) best = { i, j, d };
    }
    inTree.push(best.j);
    edges.push([best.i, best.j]);
    adj[best.i].push(best.j);
    adj[best.j].push(best.i);
  }
  // BFS depth from start room 0 over the tree
  const depth = Array(n).fill(-1);
  depth[0] = 0;
  const q = [0];
  while (q.length) { const i = q.shift(); for (const j of adj[i]) if (depth[j] < 0) { depth[j] = depth[i] + 1; q.push(j); } }
  // exit room: deepest leaf
  let exitRoom = 0;
  const exitScore = (i) => depth[i] * 10 + (boss ? list[i].w * list[i].h : 0);
  for (let i = 1; i < n; i++) if (adj[i].length === 1 && (exitRoom === 0 || exitScore(i) > exitScore(exitRoom))) exitRoom = i;
  if (exitRoom === 0) exitRoom = n - 1;
  // security vault: another leaf room, sealed by a 2FA door, full of goodies
  let vaultRoom = -1;
  for (let i = 1; i < n; i++) if (i !== exitRoom && adj[i].length === 1 && (vaultRoom < 0 || list[i].w * list[i].h < list[vaultRoom].w * list[vaultRoom].h)) vaultRoom = i;
  // a couple of extra loops (never touching the exit room or the vault)
  for (let k = 0; k < Math.floor(n / 3); k++) {
    const i = ri(0, n - 1), j = ri(0, n - 1);
    if (i === j || i === exitRoom || j === exitRoom || i === vaultRoom || j === vaultRoom || adj[i].includes(j)) continue;
    edges.push([i, j]);
    adj[i].push(j); adj[j].push(i);
  }
  const doorCells = new Set();
  const carve = (x, y) => {
    if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) return;
    if (g[y][x] !== '.') { g[y][x] = '.'; }
  };
  for (const [i, j] of edges) {
    const a = list[i], b = list[j];
    let x = a.cx, y = a.cy;
    const horizFirst = R() < 0.5;
    const path = [];
    if (horizFirst) {
      while (x !== b.cx) { x += Math.sign(b.cx - x); path.push([x, y]); }
      while (y !== b.cy) { y += Math.sign(b.cy - y); path.push([x, y]); }
    } else {
      while (y !== b.cy) { y += Math.sign(b.cy - y); path.push([x, y]); }
      while (x !== b.cx) { x += Math.sign(b.cx - x); path.push([x, y]); }
    }
    for (const [px, py] of path) {
      const wasWall = g[py][px] !== '.';
      carve(px, py);
      if (wasWall) {
        // corridor punching through a room wall ring -> door candidate
        const inRoom = (rx, ry) => list.some((r) => rx >= r.x && rx < r.x + r.w && ry >= r.y && ry < r.y + r.h);
        const touchesRoom = inRoom(px + 1, py) || inRoom(px - 1, py) || inRoom(px, py + 1) || inRoom(px, py - 1);
        if (touchesRoom && !inRoom(px, py)) doorCells.add(px + ',' + py + ',' + (i === exitRoom || j === exitRoom ? 'exit' : i === vaultRoom || j === vaultRoom ? 'vault' : ''));
      }
    }
  }
  // place doors only where the frame is solid (walls on both sides)
  const isWall = (x, y) => '#=%'.includes(g[y]?.[x] ?? '#');
  for (const key of doorCells) {
    const [xs, ys, tag] = key.split(',');
    const x = +xs, y = +ys;
    const ew = isWall(x, y - 1) && isWall(x, y + 1) && !isWall(x - 1, y) && !isWall(x + 1, y);
    const ns = isWall(x - 1, y) && isWall(x + 1, y) && !isWall(x, y - 1) && !isWall(x, y + 1);
    if (!ew && !ns) continue;
    const exitDoor = tag === 'exit' && touchesRoomIdx(x, y, exitRoom);
    const vaultDoor = tag === 'vault' && vaultRoom >= 0 && touchesRoomIdx(x, y, vaultRoom);
    g[y][x] = exitDoor ? 'B' : vaultDoor ? 'V' : R() < 0.75 ? 'D' : '.';
  }
  function touchesRoomIdx(x, y, idx) {
    const r = list[idx];
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => x + dx >= r.x && x + dx < r.x + r.w && y + dy >= r.y && y + dy < r.y + r.h);
  }
  const hasBlue = g.some((row) => row.includes('B'));

  // contents
  const free = (r) => {
    for (let t = 0; t < 40; t++) {
      const x = ri(r.x, r.x + r.w - 1), y = ri(r.y, r.y + r.h - 1);
      if (g[y][x] === '.' && !nearDoor(x, y)) return [x, y];
    }
    return null;
  };
  const nearDoor = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => 'DBVX'.includes(g[y + dy]?.[x + dx]));
  const put = (r, ch) => { const p = free(r); if (p) g[p[1]][p[0]] = ch; return p; };

  const start = list[0];
  g[start.cy][start.cx] = 'P';
  put(start, 'm');
  // exit switch on exit-room wall
  const er = list[exitRoom];
  const exitSpots = [];
  for (let x = er.x; x < er.x + er.w; x++) { exitSpots.push([x, er.y - 1]); exitSpots.push([x, er.y + er.h]); }
  for (let y = er.y; y < er.y + er.h; y++) { exitSpots.push([er.x - 1, y]); exitSpots.push([er.x + er.w, y]); }
  const inExit = (x, y) => x >= er.x && x < er.x + er.w && y >= er.y && y < er.y + er.h;
  const goodExit = exitSpots.filter(([x, y]) => {
    if (!('#=%'.includes(g[y]?.[x]) && x > 0 && y > 0 && x < w - 1 && y < h - 1)) return false;
    // every walkable neighbour must belong to the exit room
    return [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => inExit(x + dx, y + dy) || !'.PDB'.includes(g[y + dy]?.[x + dx]));
  });
  const [ex, ey] = goodExit[ri(0, goodExit.length - 1)] || [er.x - 1, er.y];
  g[ey][ex] = 'X';
  // key: in the deepest non-exit room
  if (hasBlue) {
    let keyRoom = -1;
    for (let i = 1; i < n; i++) if (i !== exitRoom && i !== vaultRoom && (keyRoom < 0 || depth[i] > depth[keyRoom])) keyRoom = i;
    if (keyRoom < 0) keyRoom = 0;
    put(list[keyRoom], 'k');
  }
  // weapons along the way
  const byDepth = list.map((r, i) => i).filter((i) => i !== 0 && i !== exitRoom && i !== vaultRoom).sort((a, b) => depth[a] - depth[b]);
  if (byDepth.length) put(list[byDepth[0]], 'S');
  if (byDepth.length > 2 && difficulty >= 2) put(list[byDepth[Math.floor(byDepth.length * 0.6)]], 'L');
  // enemies + items per room
  const enemyMix = difficulty <= 1 ? 'aaab' : difficulty === 2 ? 'aabbc' : 'abbcc';
  const hasVault = g.some((row) => row.includes('V'));
  if (hasVault) for (const ch of 'vHrsshm') put(list[vaultRoom], ch);
  list.forEach((r, i) => {
    if (i === 0 || (hasVault && i === vaultRoom)) return;
    const area = r.w * r.h;
    const count = Math.min(7, Math.round((area / 14) * (0.6 + difficulty * 0.25)));
    for (let k = 0; k < count; k++) put(r, enemyMix[ri(0, enemyMix.length - 1)]);
    if (R() < 0.6) put(r, 'hmsrv'[ri(0, difficulty >= 2 ? 3 : 2)]);
    if (R() < 0.35) put(r, 'h');
    if (R() < 0.3) put(r, 'o');
    if (R() < 0.5) put(r, 'p');
    if (R() < 0.3) put(r, 'q');
    if (R() < 0.15) put(r, 'H');
    if (R() < 0.15) put(r, 'v');
  });
  if (boss) {
    put(er, 'd');
    // resupply inside the arena
    for (const ch of 'ssrrhhv') put(er, ch);
  }
  // posters on room walls facing floor
  let posters = 0;
  for (let t = 0; t < 400 && posters < 6 + n; t++) {
    const r = list[ri(0, n - 1)];
    const side = ri(0, 3);
    let x, y;
    if (side === 0) { x = ri(r.x, r.x + r.w - 1); y = r.y - 1; }
    else if (side === 1) { x = ri(r.x, r.x + r.w - 1); y = r.y + r.h; }
    else if (side === 2) { x = r.x - 1; y = ri(r.y, r.y + r.h - 1); }
    else { x = r.x + r.w; y = ri(r.y, r.y + r.h - 1); }
    if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) continue;
    if ('#=%'.includes(g[y][x])) { g[y][x] = '@'; posters++; }
  }
  return g.map((row) => row.join(''));
}

// ---------- validation & repair ----------
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function repairMap(rows, { maxSize = 64 } = {}) {
  const notes = [];
  if (!Array.isArray(rows)) rows = String(rows || '').split('\n');
  rows = rows.map((r) => String(r).replace(/\r/g, '').replace(/ /g, '.')).filter((r) => r.length > 0);
  if (rows.length < 6) return { rows: null, notes: ['map too small'] };
  rows = rows.slice(0, maxSize);
  const w = Math.min(maxSize, Math.max(...rows.map((r) => r.length)));
  const h = rows.length;
  const g = rows.map((r) => {
    const a = r.slice(0, w).split('').map((c) => (LEGEND.all.includes(c) ? c : c === ',' || c === '_' || c === '-' ? '.' : '#'));
    while (a.length < w) a.push('#');
    return a;
  });
  // border walls
  for (let x = 0; x < w; x++) { if (!isWallCh(g[0][x])) g[0][x] = '#'; if (!isWallCh(g[h - 1][x])) g[h - 1][x] = '#'; }
  for (let y = 0; y < h; y++) { if (!isWallCh(g[y][0])) g[y][0] = '#'; if (!isWallCh(g[y][w - 1])) g[y][w - 1] = '#'; }
  // exactly one player
  let players = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y][x] === 'P') players.push([x, y]);
  if (players.length > 1) { players.slice(1).forEach(([x, y]) => (g[y][x] = '.')); players = players.slice(0, 1); notes.push('removed extra player starts'); }
  if (!players.length) {
    outer: for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (g[y][x] === '.') { g[y][x] = 'P'; players.push([x, y]); break outer; }
    notes.push('added player start');
  }
  if (!players.length) return { rows: null, notes: ['no floor'] };
  const [px, py] = players[0];
  // doors must sit in a proper frame, else become floor
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (g[y][x] !== 'D' && g[y][x] !== 'B' && g[y][x] !== 'V') continue;
    const ew = isSolid(g[y - 1][x]) && isSolid(g[y + 1][x]) && !isSolid(g[y][x - 1]) && !isSolid(g[y][x + 1]);
    const ns = isSolid(g[y][x - 1]) && isSolid(g[y][x + 1]) && !isSolid(g[y - 1][x]) && !isSolid(g[y + 1][x]);
    if (!ew && !ns) g[y][x] = '.';
  }
  // reachability ignoring locked doors
  const reach = (allowBlue) => {
    const seen = new Uint8Array(w * h);
    const q = [[px, py]];
    seen[py * w + px] = 1;
    while (q.length) {
      const [x, y] = q.shift();
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const c = g[ny][nx];
        if (seen[ny * w + nx] || isWallCh(c) || c === 'p' || c === 'q') continue;
        if (c === 'B' && !allowBlue) continue;
        if (c === 'V') continue; // the game must be finishable without 2FA
        seen[ny * w + nx] = 1;
        q.push([nx, ny]);
      }
    }
    return seen;
  };
  // ensure an exit switch adjacent to reachable floor
  let full = reach(true);
  const exits = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y][x] === 'X') exits.push([x, y]);
  const exitOk = ([x, y]) => DIRS.some(([dx, dy]) => full[(y + dy) * w + (x + dx)]);
  if (!exits.some(exitOk)) {
    // farthest reachable floor cell next to a wall
    let best = null;
    const dist = bfsDist(g, w, h, px, py);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (!full[y * w + x] || dist[y * w + x] < 0) continue;
      for (const [dx, dy] of DIRS) {
        const c = g[y + dy][x + dx];
        if ('#=%@'.includes(c) && y + dy > 0 && x + dx > 0 && y + dy < h - 1 && x + dx < w - 1) {
          if (!best || dist[y * w + x] > best.d) best = { x: x + dx, y: y + dy, d: dist[y * w + x] };
        }
      }
    }
    if (best) { g[best.y][best.x] = 'X'; notes.push('placed exit switch'); }
  }
  // blue doors need a reachable key
  const hasBlue = g.some((r) => r.includes('B'));
  if (hasBlue) {
    const open = reach(false);
    let keyOk = false;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y][x] === 'k' && open[y * w + x]) keyOk = true;
    if (!keyOk) {
      // put key on the farthest reachable cell without passing blue doors
      const dist = bfsDist(g, w, h, px, py, false);
      let best = null;
      for (let i = 0; i < w * h; i++) if (open[i] && g[(i / w) | 0][i % w] === '.' && (!best || dist[i] > best.d)) best = { i, d: dist[i] };
      if (best) { g[(best.i / w) | 0][best.i % w] = 'k'; notes.push('placed blue key'); }
      else { for (const r of g) for (let x = 0; x < w; x++) if (r[x] === 'B') r[x] = 'D'; }
    }
  }
  // remove unreachable keys duplicates is fine. Count stuff.
  full = reach(true);
  let floor = 0, enemies = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (full[y * w + x]) floor++;
    if ('abcd'.includes(g[y][x])) enemies++;
  }
  if (floor < 30) return { rows: null, notes: [...notes, 'reachable area too small'] };
  return { rows: g.map((r) => r.join('')), notes, stats: { w, h, floor, enemies } };
}

function isWallCh(c) { return '#=%@X'.includes(c); }
function isSolid(c) { return '#=%@X'.includes(c); }

function bfsDist(g, w, h, sx, sy, allowBlue = true, allowVault = false) {
  const d = new Int32Array(w * h).fill(-1);
  d[sy * w + sx] = 0;
  const q = [[sx, sy]];
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const c = g[ny][nx];
      if (d[ny * w + nx] >= 0 || isWallCh(c) || c === 'p' || c === 'q') continue;
      if (c === 'B' && !allowBlue) continue;
      if (c === 'V' && !allowVault) continue;
      d[ny * w + nx] = d[y * w + x] + 1;
      q.push([nx, ny]);
    }
  }
  return d;
}

// ---------- enemy stats ----------
export function enemyStats(e, slot) {
  const t = Math.max(1, Math.min(5, Number(e.toughness) || 2));
  const behavior = ['melee', 'shooter', 'caster'].includes(e.behavior) ? e.behavior : 'melee';
  const base = {
    melee: { hp: 40 + 22 * t, speed: 1.9 + 0.15 * t, damage: 7 + 3 * t, range: 1.1, cooldown: 0.9 },
    shooter: { hp: 30 + 15 * t, speed: 1.3, damage: 3 + 2 * t, range: 14, cooldown: 1.6 },
    caster: { hp: 55 + 25 * t, speed: 1.1, damage: 9 + 4 * t, range: 16, cooldown: 2.2 },
  }[behavior];
  if (slot === 'd') Object.assign(base, { hp: 800 + 120 * t, speed: 1.15, damage: 10 + 2 * t, range: 20, cooldown: 1.4 });
  return { ...base, behavior: slot === 'd' ? 'boss' : behavior, scale: slot === 'd' ? 1.45 : behavior === 'caster' ? 0.95 : 0.85 };
}

// ---------- shared item art (Espresso prompts) ----------
export const ITEM_ART = {
  h: 'a white first aid kit box with a red cross',
  H: 'a cup of espresso on a saucer',
  v: 'a dark green bulletproof vest',
  m: 'a small cardboard box of pistol bullets',
  s: 'a red box of shotgun shells',
  r: 'a metal steam canister with a pressure gauge',
  S: 'a pump-action shotgun, side view',
  L: 'a brass steampunk cannon with a pressure tank, side view',
  k: 'a blue plastic keycard',
  o: 'a red oil barrel with a hazard symbol',
};
// Espresso draws guns side-on unless told the barrel points away from the viewer
// (for the launcher only "barrel pointing straight up" gets it off its side)
export const WEAPON_ART = {
  pistol: "rear view of a black handgun aimed forward into the distance, only the back of the gun and the shooter's hand visible",
  shotgun: 'a pump-action shotgun pointing straight away from the viewer, seen from directly behind, held in two hands, first-person view',
  launcher: 'a brass steampunk steam gun held in two hands, barrel pointing straight up, seen from directly behind, first-person view',
};
export const HERO_FACE = 'a cartoon face of a tired barista with a determined look, front view';

// ---------- vocabulary (learn mode: say the German word to fight) ----------
// Each word: [German with its article, English, Espresso drawing request for the thing alone].
// Every pick is a concrete everyday noun a newcomer to Berlin needs, and one picture can only mean one word.
const ARTICLE = /^(der|die|das) \S/;
export function cleanVocab(list, max = 14) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const [de, en, draw] = Array.isArray(raw) ? raw : [raw?.de, raw?.en, raw?.draw];
    const clean = (s, n) => String(s || '').replace(/<[^>]*>/g, '').replace(/[<>"\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    const w = { de: clean(de, 40), en: clean(en, 40), draw: clean(draw, 120) };
    w.de = w.de.replace(/^(Der|Die|Das) /, (a) => a.toLowerCase());
    if (!ARTICLE.test(w.de) || !w.en || w.draw.length < 3 || seen.has(w.de.toLowerCase())) continue;
    seen.add(w.de.toLowerCase());
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

const VOCAB = {
  cafe: [
    ['die Tasse', 'cup', 'a blue coffee cup'],
    ['der Löffel', 'spoon', 'a metal teaspoon'],
    ['die Gabel', 'fork', 'a metal fork'],
    ['das Messer', 'knife', 'a table knife'],
    ['der Teller', 'plate', 'a dinner plate with a blue rim'],
    ['das Glas', 'glass', 'an empty drinking glass'],
    ['die Milch', 'milk', 'a carton of milk'],
    ['das Brötchen', 'bread roll', 'a crusty bread roll'],
    ['der Kuchen', 'cake', 'a chocolate cake'],
    ['der Stuhl', 'chair', 'a wooden chair'],
  ],
  transit: [
    ['die Fahrkarte', 'ticket', 'a paper train ticket'],
    ['der Zug', 'train', 'a red passenger train'],
    ['die Uhr', 'clock', 'a round wall clock'],
    ['der Koffer', 'suitcase', 'a brown suitcase'],
    ['der Rucksack', 'backpack', 'a blue backpack'],
    ['das Fahrrad', 'bicycle', 'a red bicycle'],
    ['der Schlüssel', 'key', 'a metal door key'],
    ['das Handy', 'mobile phone', 'a smartphone'],
    ['der Regenschirm', 'umbrella', 'an open black umbrella'],
    ['der Bus', 'bus', 'a yellow city bus'],
  ],
  workshop: [
    ['der Hammer', 'hammer', 'a hammer'],
    ['die Schere', 'scissors', 'a pair of scissors'],
    ['die Lampe', 'lamp', 'a desk lamp'],
    ['der Eimer', 'bucket', 'a metal bucket'],
    ['die Leiter', 'ladder', 'a wooden ladder'],
    ['die Kerze', 'candle', 'a lit candle'],
    ['die Waage', 'scale', 'a kitchen scale'],
    ['der Topf', 'cooking pot', 'a cooking pot'],
    ['die Säge', 'saw', 'a hand saw'],
    ['der Besen', 'broom', 'a broom'],
  ],
};

// ---------- the built-in campaign ----------
const CAMPAIGN = [
  {
    id: 'e1m1',
    name: 'Kaffeehaus Kreuzberg',
    subtitle: 'Episode 1 · Mission 1',
    briefing:
      'Something went wrong in the night shift. The espresso machines of Kreuzberg woke up hungry, and the baristas did not make it. Fight your way through the café, find the blue keycard and hit the exit switch.',
    location: 'map of Berlin with Kreuzberg marked',
    textures: { wall1: 'redbrick', wall2: 'wood', wall3: 'graffiti', floor: 'checker', ceiling: 'wood', light: 0.95 },
    posters: ['a cup of cappuccino with latte art', 'the Berlin TV Tower', 'a vintage espresso machine', 'a coffee bean', 'the Oberbaum Bridge in Berlin'],
    props: ['a potted monstera plant', 'a wooden café table with two chairs'],
    vocab: VOCAB.cafe,
    roster: {
      a: { name: 'Bean Zombie', look: 'a shambling green zombie wearing a dirty brown barista apron, full body, front view', behavior: 'melee', toughness: 1, voice: 'grunt', taunts: ['Your friends screamed... then they stopped.', 'I can hear your heart... so loud...', 'Lie down... it only hurts at first...'] },
      b: { name: 'Moka Imp', look: 'a small red horned imp shaped like a moka pot with glowing eyes, full body, front view', behavior: 'caster', toughness: 1, voice: 'imp', taunts: ['Run, run! I love it when they run!', "I'll cook you slow and hear you pop!", 'Scream for me! Louder!'] },
      c: { name: 'Grinder Bot', look: 'a menacing grey robot built from a coffee grinder with glowing red eyes, full body, front view', behavior: 'shooter', toughness: 2, voice: 'brute', taunts: ['Organic detected. Processing will hurt.', 'Your coworkers begged. It did not help.', 'Stop moving. You are making a mess.'] },
    },
    gen: { seed: 1301, w: 30, h: 30, rooms: 8, difficulty: 1 },
  },
  {
    id: 'e1m2',
    name: 'U-Bahn Alexanderplatz',
    subtitle: 'Episode 1 · Mission 2',
    briefing:
      'The infection spread underground. Grinder Bots patrol the U-Bahn tunnels beneath Alexanderplatz and the Moka Imps nest in the ticket halls. Grab the steam launcher on the way. You will need it.',
    location: 'map of Berlin with Alexanderplatz marked',
    textures: { wall1: 'tile', wall2: 'concrete', wall3: 'graffiti', floor: 'concrete', ceiling: 'lamp', light: 0.8 },
    posters: ['a yellow Berlin U-Bahn train', 'the Berlin TV Tower', 'a subway station clock', 'the World Clock at Alexanderplatz', 'a Berlin bear statue'],
    props: ['a yellow ticket machine', 'a metal trash bin'],
    vocab: VOCAB.transit,
    roster: {
      a: { name: 'Bean Zombie', look: 'a shambling green zombie wearing a dirty brown barista apron, full body, front view', behavior: 'melee', toughness: 2, voice: 'grunt', taunts: ['Nobody hears you down here...', "Last train's gone... just us now...", 'Your face... give me your face...'] },
      b: { name: 'Moka Imp', look: 'a small red horned imp shaped like a moka pot with glowing eyes, full body, front view', behavior: 'caster', toughness: 2, voice: 'imp', taunts: ['Squeal, little rat! Squeal!', "I'll leave you steaming on the tracks!", "Cry! Go on, cry! Nobody's coming!"] },
      c: { name: 'Grinder Bot', look: 'a menacing grey robot built from a coffee grinder with glowing red eyes, full body, front view', behavior: 'shooter', toughness: 2, voice: 'brute', taunts: ['Tunnel sealed. You die down here.', 'Your pulse is spiking. Good.', 'No exit. No witnesses.'] },
    },
    gen: { seed: 2077, w: 36, h: 36, rooms: 10, difficulty: 2 },
  },
  {
    id: 'e1m3',
    name: 'The Roastery Core',
    subtitle: 'Episode 1 · Mission 3',
    briefing:
      'The signal leads to an old roastery on the Spree. In its core something enormous is brewing: La Macchina, the mother of all espresso machines. Shut it down for good.',
    location: 'the Spree river in Berlin',
    textures: { wall1: 'metal', wall2: 'tech', wall3: 'stone', floor: 'grate', ceiling: 'panel', light: 0.75 },
    posters: ['a coffee roasting machine', 'a burlap sack of coffee beans', 'a pressure gauge', 'a steam locomotive', 'a red warning sign'],
    props: ['a burlap sack of coffee beans', 'a large copper boiler'],
    vocab: VOCAB.workshop,
    // the final boss is the exam: it asks for words from the whole episode
    bossVocab: [...VOCAB.cafe, ...VOCAB.transit, ...VOCAB.workshop],
    roster: {
      a: { name: 'Bean Zombie', look: 'a shambling green zombie wearing a dirty brown barista apron, full body, front view', behavior: 'melee', toughness: 3, voice: 'grunt', taunts: ['We were baristas once... like you...', 'The core wants you... it wants everyone...', 'Stop fighting... the heat feels nice...'] },
      b: { name: 'Moka Imp', look: 'a small red horned imp shaped like a moka pot with glowing eyes, full body, front view', behavior: 'caster', toughness: 3, voice: 'imp', taunts: ["Mother will love what's left of you!", 'Beg! I want to hear you beg!', 'Burn slow! Burn slow for me!'] },
      c: { name: 'Grinder Bot', look: 'a menacing grey robot built from a coffee grinder with glowing red eyes, full body, front view', behavior: 'shooter', toughness: 3, voice: 'brute', taunts: ['Nobody reaches the core. Nobody.', 'Bones grind easier. Hold still.', 'You are dead. Your legs have not heard yet.'] },
      d: { name: 'La Macchina', look: 'a giant evil chrome espresso machine monster with angry red eyes, steam pipes and metal claws, front view', behavior: 'caster', toughness: 4, voice: 'boss', taunts: ["Kneel, and I'll make it quick.", "I'll keep your skull for a cup.", 'Scream all you like. These walls are thick.'], intro: "There you are, little barista. Your friends begged at the end. Let's see how long you last." },
    },
    gen: { seed: 4242, w: 38, h: 38, rooms: 10, difficulty: 3, boss: true },
  },
];

export function buildLevel(def) {
  let rows = def.map;
  let notes = [];
  if (rows) {
    const r = repairMap(rows);
    rows = r.rows;
    notes = r.notes;
  }
  if (!rows) rows = generateMap(def.gen || { seed: Date.now() });
  const roster = {};
  for (const [slot, e] of Object.entries(def.roster || {})) {
    roster[slot] = { ...e, ...enemyStats(e, slot) };
  }
  return {
    id: def.id,
    name: def.name,
    subtitle: def.subtitle || '',
    briefing: def.briefing || '',
    location: def.location || '',
    textures: def.textures,
    posters: def.posters || [],
    props: def.props || [],
    lang: 'de',
    vocab: cleanVocab(def.vocab),
    bossVocab: cleanVocab(def.bossVocab || def.vocab, 40),
    roster,
    items: ITEM_ART,
    weapons: WEAPON_ART,
    face: HERO_FACE,
    intel: def.intel || null,
    designer: def.designer || 'BREWTAL procedural generator',
    notes,
    map: rows,
  };
}

const built = new Map();
export function campaignList() {
  return CAMPAIGN.map((d) => ({ id: d.id, name: d.name, subtitle: d.subtitle }));
}
export function campaignLevel(id) {
  const def = CAMPAIGN.find((d) => d.id === id);
  if (!def) return null;
  if (!built.has(id)) built.set(id, buildLevel(def));
  return built.get(id);
}
export function nextLevelId(id) {
  const i = CAMPAIGN.findIndex((d) => d.id === id);
  return i >= 0 && i + 1 < CAMPAIGN.length ? CAMPAIGN[i + 1].id : null;
}
