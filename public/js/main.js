// BREWTAL front-end controller: screens, loading/briefing, game loop, intermission, 2FA, options.
import { Renderer } from './engine.js';
import { Assets } from './assets.js';
import { Audio } from './audio.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { drawWeapon, drawOverlay, drawStatusBar, drawAutomap } from './hud.js';
import { api, Telemetry } from './net.js';
import { Mic } from './mic.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) e.append(kid);
  return e;
};

const state = {
  status: {},
  level: null,
  game: null,
  difficulty: 'normal',
  screen: 'title',
  showMap: false,
  heat: [],
  heatBackend: '',
  token: localStorage.getItem('brewtal.token') || '',
  callsign: localStorage.getItem('brewtal.callsign') || '',
  talking: false,
  talkBusy: false,
  lastTalk: -99,
  lastResult: null,
};

const assets = new Assets();
const audio = new Audio();
const telemetry = new Telemetry();
const mic = new Mic();
const viewCanvas = $('#view');
const barCanvas = $('#bar');
const barCtx = barCanvas.getContext('2d');
const input = new Input(viewCanvas);
let renderer = null;

// ---------------- screens ----------------
function show(name) {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.id === 'screen-' + name);
  state.screen = name;
  input.enabled = name === 'game';
  if (name !== 'game' && document.pointerLockElement) document.exitPointerLock();
  if (name === 'title') refreshStatus();
  if (name === 'fame') loadFame();
  if (name === 'options') loadOptions();
  if (name !== 'game') audio.duck(false);
  syncMusic();
}

// ---------------- music ----------------
// Menus play the menu loop, a running level plays the level riff. Browsers only allow sound after a
// click or key press, so the first gesture anywhere unlocks audio and starts whatever fits the screen.
function syncMusic() {
  if (!audio.ctx) return;
  if (state.screen === 'game') {
    if (state.game) audio.startMusic('level', state.level?.roster?.d ? 2 : 1);
  } else audio.startMusic('menu');
  updateSoundHint();
}
function updateSoundHint() {
  const hint = $('#sound-hint');
  if (hint) hint.hidden = audio.ctx?.state === 'running' || !audio.musicOn;
}
function unlockAudio() {
  audio.init().then(() => { syncMusic(); updateSoundHint(); });
  syncMusic();
}
addEventListener('pointerdown', unlockAudio, true);
addEventListener('keydown', unlockAudio, true);
// Click sound for every menu button. Keyboard activation (Enter/Space) fires 'click' too;
// programmatic .click() calls stay silent.
document.addEventListener('click', (e) => {
  if (e.isTrusted && e.target.closest('button, a.btn')) audio.play('click');
}, true);
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]')?.dataset.go;
  if (!go) return;
  if (state.game && go === 'title') stopGame();
  if (go === 'campaign') loadCampaign();
  show(go);
});

async function refreshStatus() {
  try {
    state.status = await api('/api/status');
  } catch {
    state.status = {};
  }
  const s = state.status;
  const chips = [
    ['Espresso API · art', s.espresso, 'every sprite, poster, map and chart'],
    ['Gradium · voices', s.gradium, 'narrator, monsters, trash-talk'],
    ['Vonage · 2FA', s.vonage, 'security doors + Hall of Fame'],
    ['Gemini' + (s.geminiModel ? ' · ' + s.geminiModel : ''), s.gemini, 'level designer + boss brain'],
  ];
  if (s.tavily) chips.push(['Tavily · intel', true, 'real-world intel']);
  if (s.clickhouse) chips.push(['ClickHouse · stats', true, 'telemetry']);
  const box = $('#integrations');
  box.replaceChildren(...chips.map(([n, on, what]) => el('span', { class: 'chip ' + (on ? 'on' : 'off'), title: what, text: (on ? '● ' : '○ ') + n })));
  if (!s.espresso) box.append(el('span', { class: 'chip off', text: 'ESPRESSO_API_KEY missing: placeholder art' }));
}

async function loadCampaign() {
  const { levels } = await api('/api/campaign');
  const list = $('#campaign-list');
  list.replaceChildren(...levels.map((l) => el('button', { class: 'card', onclick: () => startLevel(l.id) },
    el('span', { class: 'sub', text: l.subtitle }),
    el('span', { class: 'name', text: l.name }))));
}
$('#difficulty').addEventListener('change', (e) => (state.difficulty = e.target.value));

// ---------------- AI designer ----------------
const EXAMPLES = ['a haunted Tempelhof airport hangar', 'the Louvre after closing time', 'a Tokyo ramen shop at 3am', 'an Antarctic research station', 'the Colosseum in ancient Rome', 'a Hamburg container port in a storm'];
$('#theme-examples').replaceChildren(...EXAMPLES.map((t) => el('button', { type: 'button', text: t, onclick: () => { $('#theme').value = t; } })));
$('#designer-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  audio.init();
  const theme = $('#theme').value.trim();
  if (!theme) return;
  const st = $('#designer-status');
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  st.className = 'status-line';
  const model = state.status.geminiModel || 'Gemini';
  // Neon reasons for about two minutes on a full level: show honest, slowly advancing steps + a clock
  const steps = state.status.gemini
    ? [[0, state.status.tavily ? 'Tavily is gathering real-world intel' : `${model} is reading the theme`], [8, `${model} is thinking through the floor plan`], [40, `${model} is casting the monsters`], [75, `${model} is writing the briefing and placing loot`], [110, `${model} is double-checking the map`], [150, 'Almost there: validating and repairing the map']]
    : [[0, 'Gemini is offline: generating a procedural level']];
  const t0 = Date.now();
  const tick = () => {
    const sec = Math.floor((Date.now() - t0) / 1000);
    const label = steps.filter(([at]) => sec >= at).pop()[1];
    st.innerHTML = '';
    st.append(el('span', { class: 'spinner' }), `${label}… ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, state.status.gemini ? el('span', { class: 'muted small', text: '  (usually about 2 minutes)' }) : '');
  };
  tick();
  const iv = setInterval(tick, 1000);
  try {
    const level = await api('/api/level/generate', { method: 'POST', body: { theme, boss: $('#boss').checked } });
    clearInterval(iv);
    st.textContent = 'Level ready: ' + level.name;
    openBriefing(level);
  } catch (err) {
    clearInterval(iv);
    st.className = 'status-line error';
    st.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

// ---------------- briefing + asset loading ----------------
async function startLevel(id) {
  audio.init();
  try {
    const level = await api('/api/level/' + encodeURIComponent(id));
    openBriefing(level);
  } catch (e) {
    alert(e.message);
  }
}

function requestLevelAssets(level) {
  const hs = [];
  for (const d of Object.values(level.roster || {})) hs.push(assets.get(d.look, 'enemy'));
  hs.push(assets.get(level.face, 'face'));
  for (const p of level.posters || []) hs.push(assets.get(p, 'poster'));
  for (const p of level.props || []) hs.push(assets.get(p, 'prop'));
  const usedItems = new Set(level.map.join('').split('').filter((c) => level.items[c]));
  usedItems.add('m');
  for (const c of usedItems) hs.push(assets.get(level.items[c], c === 'o' ? 'prop' : 'item'));
  return hs;
}

let unsubGallery = null;
function openBriefing(level) {
  state.level = level;
  show('briefing');
  $('#brief-subtitle').textContent = level.subtitle || '';
  $('#brief-name').textContent = level.name;
  $('#brief-text').textContent = level.briefing;
  const intel = $('#brief-intel');
  intel.replaceChildren();
  if (level.intel?.sources?.length) {
    intel.append(el('p', { text: 'Intel gathered by Tavily:' }));
    const ul = el('ul');
    for (const s of level.intel.sources.slice(0, 4)) {
      let host = '';
      try { host = new URL(s.url).hostname; } catch {}
      ul.append(el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title || host }), ' ', el('span', { class: 'muted', text: host })));
    }
    intel.append(ul);
  }
  if (level.designer) intel.append(el('p', { class: 'small', text: 'Level designer: ' + level.designer + (level.notes?.length ? ' (auto-repaired: ' + level.notes.join(', ') + ')' : '') }));
  // map of the location from Espresso
  const img = $('#brief-map');
  const cap = $('#brief-map-cap');
  if (level.location) {
    img.hidden = false;
    img.src = '/api/draw?q=' + encodeURIComponent(level.location);
    cap.textContent = 'Espresso: "' + level.location + '" (drawing…)';
    img.onload = () => (cap.textContent = 'Espresso: "' + level.location + '"');
    img.onerror = () => (cap.textContent = 'Map unavailable');
  } else img.hidden = true;
  // asset gallery
  const handles = requestLevelAssets(level);
  // weapons & items needed in game are requested by Game too (same handles)
  const gallery = $('#gallery');
  const tiles = new Map();
  const renderTile = (h) => {
    let t = tiles.get(h.key);
    if (!t) {
      t = el('div', { class: 'tile' });
      tiles.set(h.key, t);
      gallery.append(t);
    }
    t.className = 'tile' + (h.ready ? '' : h.failed ? ' failed' : ' pending');
    const c = h.canvas;
    const view = document.createElement('canvas');
    view.width = c.width; view.height = c.height;
    view.getContext('2d').drawImage(c, 0, 0);
    t.replaceChildren(view, el('span', { class: 'kind', text: h.kind + (h.ready ? (h.cached ? ' · cached' : ' · ' + (h.ms / 1000).toFixed(1) + 's') : '') }), el('span', { class: 'cap', text: h.prompt }));
    t.title = h.failed ? 'Failed: ' + h.error : h.prompt;
  };
  gallery.replaceChildren();
  handles.forEach(renderTile);
  const updateProgress = () => {
    const done = handles.filter((h) => h.ready || h.failed).length;
    $('#brief-bar').style.width = (100 * done) / handles.length + '%';
    const failed = handles.filter((h) => h.failed).length;
    $('#brief-progress').textContent = `${done}/${handles.length} drawings ready${failed ? ` · ${failed} failed (placeholders used)` : ''}` + (done < handles.length ? ' · you can start anyway: drawings swap in live' : '');
  };
  updateProgress();
  unsubGallery?.();
  unsubGallery = assets.onChange((h) => {
    if (handles.includes(h)) { renderTile(h); updateProgress(); }
  });
  // narrate the briefing
  audio.say(level.briefing, 'narrator', { channel: 'announcer', interrupt: true });
  // warm up voice lines
  for (const d of Object.values(level.roster || {})) for (const t of (d.taunts || []).slice(0, 2)) audio.preloadVoice(t, d.voice);
  if (level.roster?.d?.intro) audio.preloadVoice(level.roster.d.intro, 'boss');
  // heatmap from ClickHouse
  api('/api/heatmap?level=' + encodeURIComponent(level.id)).then((r) => { state.heat = r.cells || []; state.heatBackend = r.backend; }).catch(() => (state.heat = []));
}
$('#brief-start').addEventListener('click', () => startGame());

// ---------------- game ----------------
let raf = 0;
let lastT = 0;
function startGame() {
  audio.init();
  stopGame();
  const level = state.level;
  telemetry.player = state.callsign || 'anonymous';
  telemetry.setLevel(level.id);
  const ghosts = state.heat.filter((c) => c.event === 'death').slice(0, 30);
  state.game = new Game({
    level, assets, audio, difficulty: state.difficulty, telemetry, ghostDeaths: ghosts,
    onEnd: (why) => (why === 'complete' ? levelComplete() : startGame()),
    onSecurityDoor: (door) => openCheckpoint(door),
  });
  state.game.heatBackend = state.heatBackend === 'clickhouse' ? 'ClickHouse' : 'local store';
  state.showMap = false;
  setResolution(Number(localStorage.getItem('brewtal.res') || 640));
  show('game');
  $('#click-to-play').classList.add('show');
  audio.duck(!input.locked);
  setTimeout(() => audio.say(level.name + '. Go!', 'announcer', { channel: 'announcer', interrupt: true }), 200);
  state.game.message('WASD move · mouse aim · click fire · E use · Tab map');
  if (level.map.some((r) => r.includes('V'))) state.game.message('Rumour has it a 2FA-secured armory hides on this floor…');
  lastT = performance.now();
  raf = requestAnimationFrame(loop);
}

function stopGame() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (audio.music?.kind === 'level') audio.stopMusic(0.3); // menus switch on their own loop in show()
  telemetry.flush();
}

function setResolution(w) {
  const h = Math.round((w * 330) / 640);
  if (!renderer) renderer = new Renderer(viewCanvas, w, h);
  else if (renderer.W !== w) renderer.resize(w, h);
}

$('#click-to-play').addEventListener('click', () => { input.lock(); audio.init(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.screen === 'game' && state.game && !state.dev && raf) pause();
  if (!audio.ctx) return;
  if (document.hidden) audio.ctx.suspend();
  else audio.ctx.resume().then(updateSoundHint).catch(() => {});
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === viewCanvas;
  $('#click-to-play').classList.toggle('show', !locked && state.screen === 'game');
  if (state.screen === 'game') audio.duck(!locked);
});

function loop(now) {
  raf = requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const g = state.game;
  if (!g) return;
  const inp = input.frame();
  if (inp.pause && state.screen === 'game') { pause(); return; }
  if (inp.map) state.showMap = !state.showMap;
  handleTalk(inp.talk);
  // without pointer lock, keep the world frozen (except for dead-state restart)
  if (input.locked || g.player.dead || state.dev) g.update(dt, inp);
  const cam = g.camera();
  renderer.render(g.world, cam, g.sprites());
  const ctx = renderer.ctx;
  const W = renderer.W, H = renderer.H;
  drawWeapon(ctx, g, W, H);
  const canTalk = !!(g.boss && g.bossAwake && g.boss.state !== 'dead' && g.boss.state !== 'dying');
  drawOverlay(ctx, g, W, H, { canTalk, talking: state.talking });
  if (state.talkBusy) {
    ctx.font = '12px Silkscreen, monospace';
    ctx.fillStyle = '#ffb347';
    ctx.fillText('Gradium is listening… Gemini is judging…', 10, H - 70);
  }
  if (state.lastResult && g.time - state.lastResult.t < 5) {
    ctx.font = '12px Silkscreen, monospace';
    ctx.fillStyle = '#9fd3ff';
    ctx.fillText(`You: "${state.lastResult.heard.slice(0, 60)}"  →  ${state.lastResult.score}/10`, 10, H - 70);
  }
  if (state.showMap) drawAutomap(ctx, g, W, H, state.heat);
  drawStatusBar(barCtx, g, barCanvas.width, barCanvas.height);
  if (state.dev) {
    state.fps = state.fps ? state.fps * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05 : 60;
    ctx.font = '11px monospace';
    ctx.fillStyle = '#0f0';
    ctx.fillText(Math.round(state.fps) + ' fps', W - 60, H - 14);
  }
}

// ---------------- trash talk ----------------
async function handleTalk(down) {
  const g = state.game;
  const canTalk = g && g.boss && g.bossAwake && g.boss.state !== 'dead' && g.boss.state !== 'dying';
  if (down && !state.talking && canTalk && !state.talkBusy) {
    if (g.time - state.lastTalk < 8) {
      if (g.time - (state.talkMsgT || 0) > 2) { g.message('Catch your breath before the next insult…'); state.talkMsgT = g.time; }
      return;
    }
    state.talking = true;
    const okMic = await mic.ensure();
    if (!okMic) { state.talking = false; g.message('Microphone unavailable: allow mic access to trash-talk.'); return; }
    mic.start();
  } else if (!down && state.talking) {
    state.talking = false;
    const wav = mic.stop();
    if (!wav) { g.message('Hold T while you speak.'); return; }
    state.lastTalk = g.time;
    state.talkBusy = true;
    try {
      const res = await fetch('/api/trashtalk?level=' + encodeURIComponent(state.level.id), { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error || 'failed');
      state.lastResult = { ...r, t: g.time };
      g.applyTrashTalk(r);
      if (r.reply) audio.say(r.reply, 'boss', { channel: 'enemy', monster: true, interrupt: true, onStart: () => g.subtitle(g.boss.def.name, r.reply) });
    } catch (e) {
      g.message('Trash talk failed: ' + e.message);
    } finally {
      state.talkBusy = false;
    }
  }
}

// ---------------- pause ----------------
function pause() {
  if (document.pointerLockElement) document.exitPointerLock();
  audio.duck(true);
  $('#screen-pause').classList.add('active');
  input.enabled = false;
  cancelAnimationFrame(raf);
}
function resume() {
  $('#screen-pause').classList.remove('active');
  input.enabled = true;
  input.lock();
  lastT = performance.now();
  raf = requestAnimationFrame(loop);
}
$('#resume').addEventListener('click', resume);
$('#restart').addEventListener('click', () => { $('#screen-pause').classList.remove('active'); startGame(); });
$('#quit').addEventListener('click', () => { $('#screen-pause').classList.remove('active'); stopGame(); state.game = null; show('title'); });

// ---------------- intermission ----------------
function computeScore(g) {
  const s = g.stats;
  const acc = s.shots ? s.hits / s.shots : 0;
  const mult = { easy: 0.7, normal: 1, hard: 1.5 }[state.difficulty] || 1;
  const score = Math.round((s.kills * 100 + s.items * 25 + Math.max(0, 600 - g.time) * 4 + acc * 600 + g.player.health * 3) * mult);
  return { score, acc };
}

async function levelComplete() {
  const g = state.game;
  stopGame();
  const { score, acc } = computeScore(g);
  const s = g.stats;
  const level = state.level;
  show('inter');
  $('#inter-title').textContent = level.name + ': complete';
  const mm = Math.floor(g.time / 60), ss = Math.floor(g.time % 60).toString().padStart(2, '0');
  const rows = [
    ['Kills', `${s.kills} / ${s.totalKills}`],
    ['Items', `${s.items} / ${s.totalItems}`],
    ['Time', `${mm}:${ss}`],
    ['Accuracy', Math.round(acc * 100) + '%'],
    ['Damage taken', s.damageTaken],
    ['Difficulty', state.difficulty],
  ];
  $('#inter-stats').replaceChildren(...rows.map(([a, b]) => el('tr', {}, el('td', { text: a }), el('td', { text: String(b) }))));
  $('#inter-score').textContent = score;
  state.lastRun = { level: level.id, levelName: level.name, score, kills: s.kills, totalKills: s.totalKills, items: s.items, time: g.time, accuracy: acc, difficulty: state.difficulty };
  audio.say(`Level complete. Score: ${score}.`, 'announcer', { channel: 'announcer', interrupt: true });
  // Espresso draws the chart of this run
  const parts = Object.entries(s.killsByType).map(([k, v]) => `${k} ${v}`);
  const chartReq = parts.length ? `bar chart of monsters defeated in ${level.name}: ${parts.join(', ')}` : `bar chart of my run in ${level.name}: kills ${s.kills}, items ${s.items}, seconds ${Math.round(g.time)}`;
  $('#inter-chart').src = '/api/draw?q=' + encodeURIComponent(chartReq);
  $('#inter-next').hidden = !level.next;
  $('#inter-next').onclick = () => startLevel(level.next);
  $('#inter-retry').onclick = () => startGame();
  renderFameBox();
  loadLeaderboard(level.id);
}

async function loadLeaderboard(levelId) {
  try {
    const r = await api('/api/leaderboard?level=' + encodeURIComponent(levelId));
    $('#inter-lb-backend').textContent = '(' + r.backend + ')';
    $('#inter-lb').replaceChildren(...(r.rows.length ? r.rows : [{ player: 'Nobody yet: be the first!', best: '' }]).map((x) => lbItem(x)));
  } catch (e) {
    $('#inter-lb').replaceChildren(el('li', { text: 'Leaderboard unavailable' }));
  }
}

function lbItem(x) {
  return el('li', {},
    el('b', { text: x.player }), ' ',
    x.best !== '' ? el('span', { text: '· ' + x.best + (x.level_name ? ' · ' + x.level_name : '') }) : null, ' ',
    Number(x.verified) ? el('span', { class: 'v', text: '✔ 2FA' }) : null);
}

function renderFameBox() {
  const box = $('#inter-fame');
  box.replaceChildren();
  if (state.token) {
    box.append(el('p', { class: 'small', text: 'Verified username: ' + state.callsign }),
      el('button', { class: 'primary', text: 'Sign the Hall of Fame', onclick: submitScore }),
      el('button', { text: 'Sign out', onclick: () => { state.token = ''; localStorage.removeItem('brewtal.token'); renderFameBox(); } }));
  } else {
    box.append(el('p', { class: 'small', text: 'Pick a username and confirm it with a one-time code (2FA) to put this score on the board.' }),
      el('button', { class: 'primary', text: 'Verify & sign', onclick: () => openAuth(submitScore) }));
  }
}

async function submitScore() {
  if (!state.lastRun) return;
  try {
    await api('/api/score', { method: 'POST', body: state.lastRun, token: state.token });
    $('#inter-fame').replaceChildren(el('p', { text: '✔ Signed as ' + state.callsign + '. Respect.' }));
    loadLeaderboard(state.lastRun.level);
  } catch (e) {
    if (e.status === 401) { state.token = ''; localStorage.removeItem('brewtal.token'); renderFameBox(); openAuth(submitScore); }
    else $('#inter-fame').append(el('p', { class: 'status-line error', text: e.message }));
  }
}

async function loadFame() {
  try {
    const r = await api('/api/leaderboard');
    $('#fame-list').replaceChildren(...(r.rows.length ? r.rows : [{ player: 'Nobody yet', best: '' }]).map(lbItem));
  } catch {
    $('#fame-list').replaceChildren(el('li', { text: 'Unavailable' }));
  }
}

// ---------------- 2FA (Vonage Verify) ----------------
let authDone = null;
let authMode = 'fame';
let authOk = false;
let authOpen = false;
let requestId = '';
const dlg = $('#auth-dialog');
function openAuth(then, mode = 'fame') {
  authDone = then;
  authMode = mode;
  authOk = false;
  authOpen = true;
  dlg.classList.toggle('door', mode === 'door');
  $('#auth-title').textContent = mode === 'door' ? '🔒 SECURITY CHECKPOINT' : 'Sign the Hall of Fame';
  $('#auth-desc').textContent = mode === 'door'
    ? 'This armory is protected by two-factor authentication. Identify yourself: Vonage sends a one-time code to your phone. Wrong code? The alarm goes off.'
    : 'Pick a username and confirm it with a one-time code (Vonage Verify). The first phone number or e-mail that verifies a username owns it, so nobody else can post under it.';
  $('#auth-step1').hidden = false;
  $('#auth-step2').hidden = true;
  $('#auth-msg').textContent = '';
  $('#auth-msg').className = 'status-line';
  $('#auth-name').value = state.callsign;
  dlg.showModal();
}
$('#auth-channel').addEventListener('change', (e) => {
  const email = e.target.value === 'email';
  $('#auth-to-label').textContent = email ? 'E-mail address' : 'Phone (international)';
  $('#auth-to').placeholder = email ? 'you@example.com' : '+49 151 23456789';
  $('#auth-to').type = email ? 'email' : 'tel';
});
$('#auth-send').addEventListener('click', async () => {
  const msg = $('#auth-msg');
  msg.className = 'status-line';
  msg.textContent = 'Sending code…';
  try {
    const r = await api('/api/auth/start', { method: 'POST', body: { name: $('#auth-name').value, channel: $('#auth-channel').value, to: $('#auth-to').value } });
    requestId = r.request_id;
    $('#auth-step1').hidden = true;
    $('#auth-step2').hidden = false;
    $('#auth-sent').textContent = 'Code sent to ' + r.sent_to + (r.demo ? ' (DEMO MODE: no Vonage keys configured; the code is in the server log)' : ' via Vonage.');
    msg.textContent = '';
    $('#auth-code').focus();
  } catch (e) {
    msg.className = 'status-line error';
    msg.textContent = e.message;
  }
});
$('#auth-verify').addEventListener('click', async () => {
  const msg = $('#auth-msg');
  msg.className = 'status-line';
  msg.textContent = 'Checking…';
  try {
    const r = await api('/api/auth/check', { method: 'POST', body: { request_id: requestId, code: $('#auth-code').value } });
    state.token = r.token;
    state.callsign = r.name;
    telemetry.player = r.name;
    localStorage.setItem('brewtal.token', r.token);
    localStorage.setItem('brewtal.callsign', r.name);
    msg.textContent = '✔ Access granted. Welcome, ' + r.name + '.';
    authOk = true;
    const mode = authMode;
    setTimeout(() => { endAuth(); if (mode === 'fame') renderFameBox(); authDone?.(r); }, 700);
  } catch (e) {
    msg.className = 'status-line error';
    msg.textContent = '✘ ' + e.message;
    if (authMode === 'door') { audio.play('alarm'); audio.say('Access denied.', 'announcer', { channel: 'announcer', interrupt: true }); }
    if (e.status === 404 || e.status === 410) {
      if (authMode === 'door') setTimeout(endAuth, 900);
      else { $('#auth-step1').hidden = false; $('#auth-step2').hidden = true; }
    }
  }
});
// idempotent: runs once per dialog session, whichever way it ends (button, Esc, success, lock-out)
function endAuth() {
  if (!authOpen) return;
  authOpen = false;
  if (dlg.open) dlg.close();
  if (authMode === 'door' && !authOk && state.game && state.screen === 'game') {
    state.game.alarm();
    audio.say('Access denied. Intruder alert!', 'announcer', { channel: 'announcer', interrupt: true });
  }
  authMode = 'fame';
}
$('#auth-close').addEventListener('click', endAuth);
dlg.addEventListener('close', endAuth);

// ---- speak the code: Gradium speech-to-text fills in the OTP ----
const DIGIT_WORDS = { zero: 0, oh: 0, o: 0, null: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, tree: 3, four: 4, for: 4, fore: 4, five: 5, six: 6, sex: 6, seven: 7, eight: 8, ate: 8, nine: 9, nein: 9 };
function digitsFrom(text) {
  let out = '';
  for (const tok of text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)) {
    if (/^\d+$/.test(tok)) out += tok;
    else if (tok in DIGIT_WORDS) out += DIGIT_WORDS[tok];
  }
  return out;
}
let speaking = false;
$('#auth-speak').addEventListener('click', async () => {
  const btn = $('#auth-speak');
  const msg = $('#auth-msg');
  if (speaking) return;
  if (!(await mic.ensure())) { msg.className = 'status-line error'; msg.textContent = 'Microphone not available.'; return; }
  speaking = true;
  btn.classList.add('rec');
  btn.textContent = '● Listening… read the digits';
  mic.start();
  await new Promise((r) => setTimeout(r, 4200));
  const wav = mic.stop();
  btn.classList.remove('rec');
  btn.textContent = '🎤 Say the code';
  speaking = false;
  if (!wav) return;
  msg.className = 'status-line';
  msg.textContent = 'Gradium is transcribing…';
  try {
    const r = await api('/api/stt', { method: 'POST', body: wav, raw: true });
    const digits = digitsFrom(r.text || '');
    msg.textContent = `Heard: "${r.text}"`;
    if (digits) $('#auth-code').value = digits.slice(0, 10);
    if (digits.length === 6) $('#auth-verify').click();
  } catch (e) {
    msg.className = 'status-line error';
    msg.textContent = e.message;
  }
});

// ---- in-game security checkpoint ----
function openCheckpoint(door) {
  if (document.pointerLockElement) document.exitPointerLock();
  audio.say('Security checkpoint. Two factor authentication required.', 'announcer', { channel: 'announcer', interrupt: true });
  openAuth((r) => {
    state.game?.unlockSecurity(door, r.name);
    audio.say(`Access granted. Welcome, ${r.name}.`, 'announcer', { channel: 'announcer', interrupt: true });
    input.lock();
  }, 'door');
}

// ---------------- options ----------------
function loadOptions() {
  $('#opt-sens').value = input.sensitivity;
  $('#opt-run').checked = input.alwaysRun;
  $('#opt-music').checked = audio.musicOn;
  $('#opt-voice').checked = audio.voiceOn;
  $('#opt-res').value = localStorage.getItem('brewtal.res') || '640';
  $('#opt-auth').textContent = state.token ? 'Verified username: ' + state.callsign : 'Not verified yet: you will be asked when you sign the Hall of Fame.';
}
$('#opt-sens').addEventListener('input', (e) => { input.sensitivity = Number(e.target.value); localStorage.setItem('brewtal.sens', e.target.value); });
$('#opt-run').addEventListener('change', (e) => { input.alwaysRun = e.target.checked; localStorage.setItem('brewtal.run', e.target.checked ? '1' : '0'); });
$('#opt-music').addEventListener('change', (e) => { audio.musicOn = e.target.checked; localStorage.setItem('brewtal.music', e.target.checked ? '1' : '0'); if (!audio.musicOn) audio.stopMusic(); else syncMusic(); updateSoundHint(); });
$('#opt-voice').addEventListener('change', (e) => { audio.voiceOn = e.target.checked; localStorage.setItem('brewtal.voice', e.target.checked ? '1' : '0'); });
$('#opt-res').addEventListener('change', (e) => localStorage.setItem('brewtal.res', e.target.value));
audio.musicOn = localStorage.getItem('brewtal.music') !== '0';
audio.voiceOn = localStorage.getItem('brewtal.voice') !== '0';

// verify stored token
if (state.token) api('/api/auth/me', { token: state.token }).catch(() => { state.token = ''; localStorage.removeItem('brewtal.token'); });

refreshStatus();
// dev hook: ?level=e1m1 jumps straight to a briefing
const qp = new URLSearchParams(location.search);
if (qp.get('level')) startLevel(qp.get('level'));
state.dev = qp.get('dev') === '1';
if (state.dev) window.__brewtal = { state, input, assets, audio, get game() { return state.game; } };
