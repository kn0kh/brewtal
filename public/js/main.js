// BREWTAL front-end controller: screens, loading/briefing, game loop, intermission, 2FA, options.
import { Renderer } from './engine.js';
import { Assets } from './assets.js';
import { Audio } from './audio.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { drawWeapon, drawOverlay, drawStatusBar, drawAutomap, drawLearn } from './hud.js';
import { splitWord } from './vocab.js';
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
  // learn mode (default): every monster carries a picture; say its German word to fight it
  learn: localStorage.getItem('brewtal.learn') !== '0',
};

// ---------------- learn mode toggle (campaign + designer screens) ----------------
const learnToggles = document.querySelectorAll('.learn-toggle');
for (const box of learnToggles) {
  box.checked = state.learn;
  box.addEventListener('change', (e) => {
    state.learn = e.target.checked;
    localStorage.setItem('brewtal.learn', state.learn ? '1' : '0');
    for (const b of learnToggles) b.checked = state.learn;
  });
}

/** "die Tasse" with its article in the learner's colour code: der blue, die red, das green */
function wordEl(de, tag = 'span') {
  const { article, noun } = splitWord(de);
  return el(tag, { class: 'de' }, el('span', { class: 'art art-' + article, text: article }), ' ' + noun);
}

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
  if (name === 'levels') loadSavedLevels();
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
    ['Espresso API · art', s.espresso, 'every sprite, word picture, poster, map and chart'],
    ['Gradium · German speech', s.gradium, 'hears the German words you say, German coach voice, narrator, monsters'],
    ['Vonage · 2FA', s.vonage, 'security doors + Hall of Fame'],
    ['Gemini · level design', s.gemini, 'level designer (map, monsters, the words you need there) + boss brain'],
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

// ---------------- your AI levels (every generated level, kept on the server) ----------------
async function loadSavedLevels() {
  const list = $('#levels-list');
  const empty = $('#levels-empty');
  list.replaceChildren(el('p', { class: 'muted', text: 'Loading…' }));
  empty.hidden = true;
  let levels;
  try {
    ({ levels } = await api('/api/levels'));
  } catch (e) {
    list.replaceChildren(el('p', { class: 'status-line error', text: 'Could not load your levels: ' + e.message }));
    return;
  }
  empty.hidden = levels.length > 0;
  const when = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  list.replaceChildren(...levels.map((l) => el('button', { class: 'card', onclick: () => startLevel(l.id) },
    el('span', { class: 'sub', text: when(l.created) + (l.boss ? ' · boss fight' : '') }),
    el('span', { class: 'name', text: l.name }),
    el('span', { class: 'theme', text: l.subtitle }),
    l.words.length
      ? el('span', { class: 'words' }, ...l.words.slice(0, 4).flatMap((w, i) => [i ? ', ' : '', wordEl(w)]), l.words.length > 4 ? ` +${l.words.length - 4}` : '')
      : el('span', { class: 'words muted', text: 'No German words (classic shooter only)' }))));
}

// ---------------- AI designer ----------------
// everyday places a newcomer has to get through in German first, then a couple of wild ones
const EXAMPLES = ['a Berlin Bürgeramt waiting room', 'a late-night Späti in Neukölln', "a doctor's waiting room", 'a bakery in Prenzlauer Berg at dawn', 'a flat viewing in Wedding', 'a supermarket checkout', 'a haunted Tempelhof airport hangar'];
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
    st.textContent = 'Level ready: ' + level.name + ' (saved in Your AI levels)';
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
  if (state.learn) for (const w of level.vocab || []) hs.push(assets.get(w.draw, 'word'));
  return hs;
}

// briefing: the words of this level as flash cards (picture, word with coloured article, English). Click to hear.
function renderVocab(level) {
  const box = $('#brief-vocab');
  const words = state.learn ? level.vocab || [] : [];
  box.hidden = !words.length;
  if (!words.length) return;
  const grid = el('div', { class: 'vocab-grid' });
  for (const w of words) {
    const h = assets.get(w.draw, 'word');
    const view = document.createElement('canvas');
    const paint = () => {
      view.width = h.canvas.width; view.height = h.canvas.height;
      view.getContext('2d').drawImage(h.canvas, 0, 0);
    };
    paint();
    if (!h.ready) h.listeners.push(paint);
    grid.append(el('button', { type: 'button', class: 'vocab-card', title: 'Hear it: ' + w.de, onclick: () => audio.say(w.de, 'coach', { channel: 'coach', interrupt: true }) },
      view, wordEl(w.de), el('span', { class: 'en', text: w.en })));
    audio.preloadVoice(w.de, 'coach');
  }
  box.replaceChildren(
    el('h3', { text: 'Your words for this level' }),
    el('p', { class: 'muted small', text: 'Click a card to hear it. In the level, hold T and say the word of the picture above a monster, with der, die or das. Right word and article kills it. No microphone? Press Enter and type it.' }),
    grid);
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
  // asset gallery (level art first: the word pictures queue behind it)
  const handles = requestLevelAssets(level);
  renderVocab(level);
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
$('#brief-start').addEventListener('click', () => {
  // ask for the microphone now, on a click, rather than mid-fight
  if (state.learn && state.status.gradium) mic.ensure();
  startGame();
});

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
    level, assets, audio, difficulty: state.difficulty, telemetry, ghostDeaths: ghosts, learn: state.learn,
    onEnd: (why) => (why === 'complete' ? levelComplete() : startGame()),
    onSecurityDoor: (door) => openCheckpoint(door),
  });
  state.game.heatBackend = state.heatBackend === 'clickhouse' ? 'ClickHouse' : 'local store';
  state.showMap = false;
  setResolution(Number(localStorage.getItem('brewtal.res') || 640));
  show('game');
  // restarting after death keeps pointer lock, so no pointerlockchange will come along to hide this
  $('#click-to-play').classList.toggle('show', !input.locked);
  audio.duck(!input.locked);
  setTimeout(() => audio.say(level.name + '. Go!', 'announcer', { channel: 'announcer', interrupt: true }), 200);
  if (state.game.learn) {
    state.game.message('WASD move · mouse aim · E use · Tab map');
    state.game.message("No guns: say a monster's word to fire the Duden (T).");
  } else state.game.message('WASD move · mouse aim · click fire · E use · Tab map');
  state.lastResult = null;
  if (level.map.some((r) => r.includes('V'))) state.game.message('Rumour has it a 2FA-secured armory hides on this floor…');
  lastT = performance.now();
  raf = requestAnimationFrame(loop);
}

function stopGame() {
  cancelAnimationFrame(raf);
  raf = 0;
  closeSayBox();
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
  if (g.learn) handleSpeak(inp.talk);
  else handleTalk(inp.talk);
  // without pointer lock, keep the world frozen (except for dead-state restart)
  if (input.locked || g.player.dead || state.dev) g.update(dt, inp);
  const cam = g.camera();
  renderer.render(g.world, cam, g.sprites());
  const ctx = renderer.ctx;
  const W = renderer.W, H = renderer.H;
  drawWeapon(ctx, g, W, H, { charging: state.talking || state.talkBusy });
  const canTalk = !g.learn && !!(g.boss && g.bossAwake && g.boss.state !== 'dead' && g.boss.state !== 'dying');
  drawOverlay(ctx, g, W, H, { canTalk, talking: state.talking });
  if (g.learn) drawLearn(ctx, g, W, H, { talking: state.talking, busy: state.talkBusy, last: state.lastResult, typing: state.typing });
  else if (state.talkBusy) {
    ctx.font = '12px Silkscreen, monospace';
    ctx.fillStyle = '#ffb347';
    ctx.fillText('Gradium is listening… Gemini is judging…', 10, H - 70);
  } else if (state.lastResult && g.time - state.lastResult.t < 5) {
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

// ---------------- learn mode: say (or type) the word ----------------
// Hold T, say "die Tasse", release: Gradium transcribes it in German and the game grades word + article.
async function handleSpeak(down) {
  const g = state.game;
  if (down && !state.talking && !state.talkBusy && !g.player.dead) {
    if (!state.status.gradium) {
      if (g.time - (state.talkMsgT || -9) > 3) { g.message('Speech recognition is offline: press Enter and type the word.'); state.talkMsgT = g.time; }
      return;
    }
    if (!mic.stream) {
      // first press without permission yet: ask, and let the next press record
      if (state.micAsking) return;
      state.micAsking = true;
      const okMic = await mic.ensure();
      state.micAsking = false;
      g.message(okMic ? 'Microphone on. Hold T while you say the word.' : 'No microphone: press Enter and type the word instead.');
      return;
    }
    state.talking = true;
    state.focusId = g.focusEnemy()?.id ?? -1;
    mic.start();
  } else if (!down && state.talking) {
    state.talking = false;
    const wav = mic.stop();
    if (!wav) { g.message('Hold T while you say the word.'); return; }
    state.talkBusy = true;
    const focusId = state.focusId;
    try {
      const r = await api('/api/speak?level=' + encodeURIComponent(state.level.id), { method: 'POST', body: wav, raw: true });
      if (state.game !== g) return; // level restarted meanwhile
      const res = g.applySpeech(r.heard || '', focusId);
      state.lastResult = { heard: r.heard || '', ...res, t: g.time };
    } catch (e) {
      // 404: the server predates /api/speak and needs a restart
      g.message(e.status === 404 ? 'Speech failed: restart the server (it runs old code).' : `Speech failed: ${e.message}. Enter: type it`);
    } finally {
      state.talkBusy = false;
    }
  }
}

// typing fallback (no mic, noisy room, or just practising spelling): Enter opens a box over the view
const sayBox = $('#say-box');
addEventListener('keydown', (e) => {
  if (e.code !== 'Enter' || state.screen !== 'game' || !state.game?.learn || state.typing) return;
  if (e.target instanceof HTMLInputElement || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  state.typing = true;
  state.focusId = state.game.focusEnemy()?.id ?? -1;
  sayBox.value = '';
  sayBox.hidden = false;
  sayBox.focus();
});
sayBox.addEventListener('keydown', (e) => {
  if (e.code === 'Enter') {
    e.preventDefault();
    const text = sayBox.value.trim();
    closeSayBox();
    const g = state.game;
    if (text && g) {
      const res = g.applySpeech(text, state.focusId, { typed: true });
      state.lastResult = { heard: text, typed: true, ...res, t: g.time };
    }
  } else if (e.code === 'Escape') closeSayBox();
});
sayBox.addEventListener('blur', () => closeSayBox());
function closeSayBox() {
  if (!state.typing) return;
  state.typing = false;
  sayBox.hidden = true;
  sayBox.blur();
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
  // learn mode has no shots: accuracy is how well the words went (an article slip counts half)
  const tries = s.words.perfect + s.words.close + s.words.missed;
  const acc = g.learn ? (tries ? (s.words.perfect + s.words.close / 2) / tries : 0) : s.shots ? s.hits / s.shots : 0;
  const mult = { easy: 0.7, normal: 1, hard: 1.5 }[state.difficulty] || 1;
  const score = Math.round((s.kills * 100 + s.items * 25 + Math.max(0, 600 - g.time) * 4 + acc * 600 + g.player.health * 3 + s.words.perfect * 150 + s.words.close * 50) * mult);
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
    [g.learn ? 'Word accuracy' : 'Accuracy', Math.round(acc * 100) + '%'],
    ['Damage taken', s.damageTaken],
    ['Difficulty', state.difficulty],
  ];
  if (g.learn) rows.unshift(['Words said right', s.words.perfect], ['Almost (article)', s.words.close], ['Missed', s.words.missed]);
  $('#inter-stats').replaceChildren(...rows.map(([a, b]) => el('tr', {}, el('td', { text: a }), el('td', { text: String(b) }))));
  $('#inter-score').textContent = score;
  state.lastRun = { level: level.id, levelName: level.name, score, kills: s.kills, totalKills: s.totalKills, items: s.items, time: g.time, accuracy: acc, difficulty: state.difficulty };
  renderWordReview(g);
  audio.say(g.learn ? `Level complete. You said ${s.words.perfect} German words right. Score: ${score}.` : `Level complete. Score: ${score}.`, 'announcer', { channel: 'announcer', interrupt: true });
  // Espresso draws the chart of this run: words practised in learn mode, monsters otherwise
  const said = g.learn ? [...g.wordStats.values()].filter((w) => w.perfect + w.close > 0) : [];
  const parts = Object.entries(s.killsByType).map(([k, v]) => `${k} ${v}`);
  const chartReq = said.length
    ? `bar chart of German words I said correctly in ${level.name}: ${fitList(said.map((w) => `${w.word.de} ${w.perfect}`), 200)}`
    : parts.length ? `bar chart of monsters defeated in ${level.name}: ${parts.join(', ')}` : `bar chart of my run in ${level.name}: kills ${s.kills}, items ${s.items}, seconds ${Math.round(g.time)}`;
  $('#inter-chart').src = '/api/draw?q=' + encodeURIComponent(chartReq.slice(0, 290));
  $('#inter-chart-cap').textContent = said.length ? 'Your German, charted by the Espresso API' : 'Your run, charted by the Espresso API';
  $('#inter-next').hidden = !level.next;
  $('#inter-next').onclick = () => startLevel(level.next);
  $('#inter-retry').onclick = () => startGame();
  renderFameBox();
  loadLeaderboard(level.id);
}

// join as many "label value" entries as fit, so a long list never gets cut mid-entry
function fitList(parts, max) {
  const out = [];
  for (const p of parts) { if ((out.join(', ') + ', ' + p).length > max) break; out.push(p); }
  return out.join(', ');
}

// every word the level asked for: learned (said right), almost (article), to review (missed or never said)
function renderWordReview(g) {
  const box = $('#inter-words');
  if (!g.learn) { box.hidden = true; return; }
  box.hidden = false;
  const rows = [...g.wordStats.values()].sort((a, b) => (a.perfect > 0) - (b.perfect > 0) || b.missed + b.close - (a.missed + a.close));
  const verdict = (w) => (w.perfect && !w.missed && !w.close ? ['✔', 'ok', 'learned'] : w.perfect ? ['½', 'half', 'got it in the end'] : w.close ? ['½', 'half', 'check the article'] : w.missed ? ['✘', 'bad', 'review this one'] : ['·', 'none', 'not tried']);
  box.replaceChildren(
    el('h3', { text: 'Your words' }),
    el('ul', { class: 'word-review' }, ...rows.map((w) => {
      const [icon, cls, note] = verdict(w);
      return el('li', { class: cls, title: 'Click to hear it', onclick: () => audio.say(w.word.de, 'coach', { channel: 'coach', interrupt: true }) },
        el('span', { class: 'icon', text: icon }), wordEl(w.word.de), el('span', { class: 'en', text: w.word.en }), el('span', { class: 'note', text: note }));
    })));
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
