// Gemini (level designer + boss brain) and Tavily (real-world intel) integrations.
import { env } from './env.js';
import { spend } from './budget.js';
import { TEXTURES, buildLevel, generateMap, campaignLevel } from './levels.js';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
// The configured model (default Gemini 4 Neon) always goes first. The others are only a
// per-request safety net if it errors; a fallback is never remembered for later calls.
const PRIMARY = () => env('GEMINI_MODEL', 'gemini-4-neon');
const MODEL_CHAIN = () => [...new Set([PRIMARY(), 'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-3.8-flash'])];

export function geminiConfigured() {
  return Boolean(env('GEMINI_API_KEY'));
}
export function tavilyConfigured() {
  return Boolean(env('TAVILY_API_KEY'));
}
export function activeGeminiModel() {
  return PRIMARY();
}

/** Call Gemini generateContent with a JSON schema; returns the parsed object. */
export async function geminiJSON(prompt, schema, opts = {}) {
  return (await geminiJSONWithModel(prompt, schema, opts)).out;
}

/** Same, but also reports which model actually answered. */
export async function geminiJSONWithModel(prompt, schema, { system, temperature = 0.9, timeoutMs = 300_000 } = {}) {
  const key = env('GEMINI_API_KEY');
  if (!key) throw Object.assign(new Error('GEMINI_API_KEY not set'), { status: 503 });
  spend('gemini');
  let lastErr;
  for (const model of MODEL_CHAIN()) {
    const t0 = Date.now();
    try {
      const body = {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema, temperature },
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      const res = await fetch(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        lastErr = new Error(`Gemini ${model} ${res.status}: ${json?.error?.message?.slice(0, 200) || ''}`);
        console.warn(`[gemini] ${model} -> ${res.status} after ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        // model missing / not allowed on this key -> try the next one
        if ([400, 403, 404].includes(res.status)) continue;
        if (res.status === 429) continue;
        throw lastErr;
      }
      const text = (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const out = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      const u = json.usageMetadata || {};
      console.log(`[gemini] ${model} ${((Date.now() - t0) / 1000).toFixed(1)}s (thinking ${u.thoughtsTokenCount ?? 0} / output ${u.candidatesTokenCount ?? 0} tokens)`);
      return { out, model };
    } catch (e) {
      lastErr = e;
      console.warn(`[gemini] ${model} failed after ${((Date.now() - t0) / 1000).toFixed(1)}s: ${e.message.slice(0, 160)}`);
      if (e.name === 'TimeoutError') continue;
      if (e instanceof SyntaxError) continue;
    }
  }
  throw lastErr || new Error('Gemini failed');
}

/** Tavily web search -> { answer, results:[{title,url,content}] } */
export async function tavilySearch(query, { maxResults = 5, topic = 'general' } = {}) {
  const key = env('TAVILY_API_KEY');
  if (!key) throw Object.assign(new Error('TAVILY_API_KEY not set'), { status: 503 });
  const t0 = Date.now();
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: query.slice(0, 380), search_depth: 'basic', topic, max_results: maxResults, include_answer: true }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error('Tavily ' + res.status + ': ' + JSON.stringify(json).slice(0, 200));
  console.log(`[tavily] ${((Date.now() - t0) / 1000).toFixed(1)}s "${query.slice(0, 60)}"`);
  return {
    answer: json.answer || '',
    results: (json.results || []).slice(0, maxResults).map((r) => ({ title: r.title, url: r.url, content: String(r.content || '').slice(0, 500) })),
  };
}

// ---------------- level design ----------------
export const LEVEL_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Level title, max 32 chars' },
    briefing: { type: 'string', description: '2-3 punchy sentences of mission briefing, second person, max 380 chars' },
    location_map: { type: 'string', description: "A request for a map of the real place this level is set in, e.g. 'map of Tokyo with Shibuya marked'. Use the form 'map of <place> with <spot> marked'." },
    textures: {
      type: 'object',
      properties: {
        wall1: { type: 'string', enum: TEXTURES.wall },
        wall2: { type: 'string', enum: TEXTURES.wall },
        wall3: { type: 'string', enum: TEXTURES.wall },
        floor: { type: 'string', enum: TEXTURES.floor },
        ceiling: { type: 'string', enum: TEXTURES.ceiling },
        light: { type: 'number', description: '0.55 (dark, scary) to 1.0 (bright)' },
      },
      required: ['wall1', 'wall2', 'wall3', 'floor', 'ceiling', 'light'],
    },
    posters: { type: 'array', items: { type: 'string' }, description: '5 real things/landmarks to hang as pictures on the walls, each a short drawable noun phrase like "the Eiffel Tower"' },
    props: { type: 'array', items: { type: 'string' }, description: '2 real, drawable decoration objects for the floor, e.g. "a potted cactus"' },
    vocab: {
      type: 'array',
      description: '10 German nouns the player learns in this level (see VOCABULARY)',
      items: {
        type: 'object',
        properties: {
          de: { type: 'string', description: 'German noun with its correct article in the nominative, e.g. "die Tasse", "der Schlüssel", "das Formular"' },
          en: { type: 'string', description: 'English meaning, 1-3 words, e.g. "cup"' },
          draw: { type: 'string', description: 'Drawing request for that one object alone, unmistakable, e.g. "an empty white coffee cup". Max 80 chars.' },
        },
        required: ['de', 'en', 'draw'],
      },
    },
    enemies: {
      type: 'array',
      description: 'exactly 3 enemy types, weakest first',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          look: { type: 'string', description: "Drawing request for the monster: one creature, colours, 'full body, front view'. Max 140 chars." },
          behavior: { type: 'string', enum: ['melee', 'shooter', 'caster'] },
          toughness: { type: 'integer', minimum: 1, maximum: 5 },
          taunts: { type: 'array', items: { type: 'string' }, description: '3 short spoken taunts, max 50 chars each. Nasty and menacing, no puns (see VOICE LINES).' },
        },
        required: ['name', 'look', 'behavior', 'toughness', 'taunts'],
      },
    },
    boss: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        look: { type: 'string', description: "Drawing request for a huge boss monster, 'front view'. Max 140 chars." },
        intro: { type: 'string', description: 'What the boss says when it sees the player, max 140 chars. Cold contempt and a threat, no puns (see VOICE LINES).' },
        taunts: { type: 'array', items: { type: 'string' }, description: '3 short spoken taunts, max 50 chars each. Nasty and menacing, no puns (see VOICE LINES).' },
      },
      required: ['name', 'look', 'intro', 'taunts'],
    },
    map: {
      type: 'array',
      items: { type: 'string' },
      description: 'The level grid, 24-40 rows of equal length (24-40 chars). See legend in instructions.',
    },
  },
  required: ['name', 'briefing', 'location_map', 'textures', 'posters', 'props', 'vocab', 'enemies', 'boss', 'map'],
};

export const DESIGNER_SYSTEM = `You are the lead level designer of BREWTAL, a fast 1990s-style first-person shooter (grid-based raycaster, like classic boomer shooters).
You design ONE level from the player's theme. Monsters, props and posters are drawn by an image API that draws real things well, so describe monsters as concrete creatures with clear colours and always end with "full body, front view". No gore, no real people, no copyrighted characters.

VOICE LINES (taunts and the boss intro are spoken aloud by a TTS voice): write them like a horror villain, not a mascot. Nasty, menacing and personal: threats, cold contempt, creepy hunger, gloating about the player's dead friends, mocking their weakness and fear. Give each monster its own manner (a slow broken whisper, a giggling sadist, a cold machine). NO puns, NO wordplay on the theme or its objects, NO catchphrases or one-liners. Those sound cringe. Good: "Your friends screamed... then they stopped." / "Stop moving. You are making a mess." Bad: "Espresso yourself. In pain." / "Resistance is fine ground." Keep it PG-13: no slurs, nothing sexual.

VOCABULARY: BREWTAL teaches German to newcomers. Every monster carries a picture of an everyday object, and the player defeats it by saying that object's German name out loud, article included. Pick 10 concrete, everyday nouns (level A1-A2) that someone would really need in the theme's place or situation. Each must be easy to draw and impossible to confuse with another word in the list from the picture alone (no abstract words, no two kinds of the same thing). Give the correct article (der/die/das) in the nominative singular.

MAP LEGEND (one char per cell; every row the same length; outer border must be walls):
#  wall texture 1   =  wall texture 2   %  wall texture 3   @  wall with a poster
X  exit switch (put it in a WALL cell next to the final room's floor)
.  floor
D  door (put doors in 1-cell gaps between two walls, e.g. "#D#" or vertically)
B  blue locked door (guards the exit room; needs key k placed elsewhere)
V  security door that opens only after the player passes real two-factor authentication (SMS code). Use exactly one to seal an OPTIONAL side-room armory full of goodies (v H r s h). Never put V on the path to the exit.
P  player start (exactly one)
a  enemy 1 (weak, many)   b  enemy 2   c  enemy 3 (strong, few)   d  boss (one, in the exit room, only if asked)
h  health   H  espresso power-up   v  armour   m  bullets   s  shells   r  steam canisters
S  shotgun (early)   L  steam launcher (mid-level)   k  blue keycard   o  explosive barrel   p q  props (block movement)

DESIGN RULES: 6-10 rooms of different sizes (4x4 up to 10x8) joined by corridors (1-2 wide) and doors; loops are good; the start room is calm; difficulty rises toward the exit; the exit room is behind B and the key k is in a side room; scatter ammo and health fairly; 15-35 enemies total; put @ poster walls along room walls; keep all walkable areas connected.`;

/** Full pipeline: Tavily intel -> Gemini design -> validated level. */
export async function designLevel(theme, { boss = true, onProgress = () => {} } = {}) {
  theme = String(theme || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) || 'an abandoned Berlin coffee roastery';
  let intel = null;
  if (tavilyConfigured()) {
    onProgress('Tavily is gathering intel on "' + theme + '"…');
    try {
      intel = await tavilySearch(`${theme} - notable places, landmarks, history and local details`, { maxResults: 5 });
    } catch (e) {
      console.warn('[tavily]', e.message);
    }
  }
  const intelText = intel
    ? `\n\nREAL-WORLD INTEL from a web search (use concrete names and details from it for the level name, briefing, posters and props):\nSummary: ${intel.answer}\n${intel.results.map((r) => `- ${r.title}: ${r.content.slice(0, 300)}`).join('\n')}`
    : '';
  onProgress('Gemini is designing the level…');
  const prompt = `Player theme: "${theme}".${boss ? ' This level ends with a boss fight (place d in the exit room).' : ' No boss (do not use d).'}${intelText}\n\nReturn the level as JSON.`;
  // Neon reasons for ~2 minutes on a full level, so give each model up to 5 minutes.
  const { out: raw, model } = await geminiJSONWithModel(prompt, LEVEL_SCHEMA, { system: DESIGNER_SYSTEM, temperature: 1, timeoutMs: 300_000 });
  return levelFromDesign(raw, theme, intel, boss, model);
}

export function levelFromDesign(raw, theme, intel, boss, model = activeGeminiModel()) {
  const clean = (s, n) => String(s || '').replace(/[<>\u0000-\u001f]/g, ' ').trim().slice(0, n);
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  const voices = ['grunt', 'imp', 'brute'];
  const roster = {};
  (raw.enemies || []).slice(0, 3).forEach((e, i) => {
    roster['abc'[i]] = {
      name: clean(e.name, 32) || 'Monster',
      look: clean(e.look, 180) || 'a scary monster, full body, front view',
      behavior: pick(e.behavior, ['melee', 'shooter', 'caster'], 'melee'),
      toughness: Math.max(1, Math.min(5, Math.round(Number(e.toughness) || i + 1))),
      voice: voices[i],
      taunts: (e.taunts || []).slice(0, 4).map((t) => clean(t, 70)).filter(Boolean),
    };
  });
  for (const s of 'abc') if (!roster[s]) roster[s] = { name: 'Bean Zombie', look: 'a shambling green zombie in a brown apron, full body, front view', behavior: 'melee', toughness: 1, voice: 'grunt', taunts: ['I can hear your heart... so loud...'] };
  if (boss && raw.boss) {
    roster.d = {
      name: clean(raw.boss.name, 32) || 'The Boss',
      look: clean(raw.boss.look, 180) || 'a giant monster, front view',
      behavior: 'caster',
      toughness: 4,
      voice: 'boss',
      intro: clean(raw.boss.intro, 160),
      taunts: (raw.boss.taunts || []).slice(0, 4).map((t) => clean(t, 70)).filter(Boolean),
    };
  }
  const tx = raw.textures || {};
  const seed = [...theme].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const def = {
    id: 'ai-' + Date.now().toString(36),
    name: clean(raw.name, 40) || 'Untitled',
    subtitle: 'Designed by Gemini · "' + clean(theme, 60) + '"',
    briefing: clean(raw.briefing, 420),
    location: clean(raw.location_map, 140),
    textures: {
      wall1: pick(tx.wall1, TEXTURES.wall, 'brick'),
      wall2: pick(tx.wall2, TEXTURES.wall, 'concrete'),
      wall3: pick(tx.wall3, TEXTURES.wall, 'metal'),
      floor: pick(tx.floor, TEXTURES.floor, 'concrete'),
      ceiling: pick(tx.ceiling, TEXTURES.ceiling, 'panel'),
      light: Math.max(0.5, Math.min(1, Number(tx.light) || 0.85)),
    },
    posters: (raw.posters || []).slice(0, 6).map((p) => clean(p, 100)).filter(Boolean),
    props: (raw.props || []).slice(0, 2).map((p) => clean(p, 100)).filter(Boolean),
    vocab: raw.vocab, // cleaned and validated in buildLevel; falls back to the café words if Gemini sent none
    roster,
    map: Array.isArray(raw.map) ? raw.map.slice(0, 48).map((r) => clean(r, 48)) : null,
    gen: { seed, w: 36, h: 36, rooms: 9, difficulty: 2, boss },
    intel: intel ? { answer: clean(intel.answer, 600), sources: intel.results.map((r) => ({ title: clean(r.title, 100), url: r.url })) } : null,
    designer: model,
  };
  const level = buildLevel(def);
  if (level.vocab.length < 4) {
    level.vocab = campaignLevel('e1m1').vocab;
    level.bossVocab = level.vocab;
    level.notes.push('Gemini sent too few usable words; using the café vocabulary');
  }
  // if the AI map had no boss but we wanted one, fall back to generated layout
  if (boss && !level.map.some((r) => r.includes('d'))) {
    level.map = generateMap(def.gen);
    level.notes.push('AI map had no boss room; layout regenerated');
  }
  return level;
}

// ---------------- boss brain (trash-talk duel) ----------------
const ROAST_SCHEMA = {
  type: 'object',
  properties: {
    score: { type: 'integer', minimum: 0, maximum: 10, description: 'How cutting/creative/funny the insult was. 0 = not an insult or empty.' },
    reply: { type: 'string', description: 'The boss answers in character with a vicious, cutting comeback, max 120 chars. No puns, no slurs, nothing sexual.' },
    emotion: { type: 'string', enum: ['amused', 'furious', 'hurt', 'smug'] },
  },
  required: ['score', 'reply', 'emotion'],
};

export async function judgeTrashTalk(boss, said) {
  said = String(said || '').slice(0, 300);
  if (!geminiConfigured()) {
    // offline fallback: length & exclamation heuristic
    const score = Math.min(10, Math.round(said.split(/\s+/).filter(Boolean).length / 2) + (said.includes('!') ? 1 : 0));
    return { score, reply: score > 5 ? "That stung. You'll scream twice as long for it." : 'Pathetic. Your friends had better last words.', emotion: score > 5 ? 'hurt' : 'smug' };
  }
  const prompt = `You are ${boss.name}, a boss monster in a retro shooter (${boss.look}). The player just shouted this trash talk at you: "${said}".
Rate the insult, then answer in character like a horror villain: nasty and menacing. Turn their own words against them, mock their weakness and fear, and promise what you will do to them. Cold contempt if the insult was weak; seething, wounded rage if it landed. Never cheesy: no puns, no wordplay on your theme, no catchphrases. PG-13: no slurs, nothing sexual.`;
  return geminiJSON(prompt, ROAST_SCHEMA, { temperature: 1, timeoutMs: 45_000 });
}
