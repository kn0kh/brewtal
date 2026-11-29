# BREWTAL

**Learn German by saying it out loud. A Doom-style shooter where every monster carries a picture of an everyday thing, and you bring it down by saying that thing's German name, der/die/das included.** Every monster, word picture, weapon, poster, map and chart is drawn live by the F13 Espresso API.

Berlin's espresso machines woke up hungry. You are the last barista standing: fight through a Kreuzberg café, the U-Bahn under Alexanderplatz, and a roastery on the Spree, then shut down *La Macchina*, which tests you on every word of the episode.

Live-demo: https://brewtal.onrender.com/

## The problem

People who move to Germany learn German from apps that mostly test *recognition*: tap the right answer, match the pairs. What they rarely practise is *speaking*: pulling the word out of memory and saying it out loud while under a bit of pressure. That is exactly the skill that fails at the café counter, at the ticket machine, at the Bürgeramt. On top of that, every German noun comes with an article (der, die, das) that has to be learned with it, and getting it wrong is the classic beginner mistake.

## How BREWTAL solves it

| Learning problem | What the game does |
|---|---|
| Speaking practice is rare and awkward | Speaking **is** the weapon. Hold **T**, say the word, let go. Gradium transcribes it with its German model in about two seconds. |
| Recall, not recognition | The monster shows only a **picture** (drawn by Espresso). No word, no multiple choice: you have to produce the German word yourself. |
| Articles | The right noun with the wrong or missing article only **stuns** the monster. The game shows the word with its article in the standard colour code (**der** blue, **die** red, **das** green), and a native German voice (Gradium *Jule*) says it correctly. |
| Repetition | Each level has 10 words spread over 15–30 monsters, so every word comes back several times. The final boss is a review exam over all 30 words of the episode. |
| Relevance | The words fit the place: the café (*die Tasse, der Löffel, das Brötchen*), the U-Bahn (*die Fahrkarte, der Koffer, der Regenschirm*). The **AI level designer** builds a level for any situation you are about to face, such as "a Berlin Bürgeramt waiting room" or "a doctor's waiting room", and Gemini picks the 10 words you will need there. |
| Knowing what to review | The briefing shows the level's words as flash cards (click to hear them). After the level, a review list marks each word *learned*, *check the article* or *review this one*, and Espresso charts the words you said right. |
| No microphone, or a noisy room | Press **Enter** and type the word instead, with the same grading. |

In learn mode there are no guns. You hold a **Duden**, and it fires only when you say a word: the word itself flies out in its article's colour and hits the monster. A wrong word leaves the book shut, but the coach says the right word, so the next try lands. There is no ammo or gun to pick up in learn mode. Untick *Learn German* on the campaign screen for the classic shooter with guns.

BREWTAL is an original game in the classic 1993-style "boomer shooter" genre. It is not affiliated with any existing game, and all characters, levels, music and code are its own.

![stack](https://img.shields.io/badge/node-%E2%89%A522-brightgreen) ![deps](https://img.shields.io/badge/npm%20dependencies-0-blue)

## Run it

```bash
cp -n .env.example .env   # -n: never overwrites an existing .env; then paste your keys
npm start                 # http://localhost:8013
npm run prewarm           # optional, in a second terminal: pre-draws the whole campaign
```

You need Node 22 or newer. There is nothing to install: the server and the client use only the platform.

| Key | What it powers | Without it |
|---|---|---|
| `ESPRESSO_API_KEY` | all game art | procedural placeholder sprites |
| `GRADIUM_API_KEY` | German speech recognition (say the word), the German coach voice, all other voices, spoken OTP | silent; type the words with **Enter** |
| `VONAGE_API_KEY` / `VONAGE_API_SECRET` | 2FA security doors, verified Hall of Fame | demo mode (code printed in the server log) |
| `GEMINI_API_KEY` (+ `GEMINI_MODEL`) | AI level designer (map, monsters and the level's 10 German words), boss brain | procedural levels with the café words, heuristic boss |

### Put it online (Render, free)
The repo is a ready [Render Blueprint](render.yaml): one free web service in Frankfurt, with HTTPS, which browsers require before they allow the microphone.

1. On [render.com](https://render.com), sign in with GitHub and choose **New → Blueprint**, then pick this repository.
2. Render asks for the API keys (the `sync: false` entries in `render.yaml`). Paste them there; they never go into git.
3. Deploy. The game is at `https://<service-name>.onrender.com`.

What makes the public URL safe to leave running on your keys:
- **Daily caps** on every paid API (`server/budget.js`). Only real upstream calls count, and cache hits are free. When a cap is reached the game degrades the same way it does without that key. The defaults are 3000 drawings, 200 Gemini calls, 3000 voice lines, 5000 transcriptions and 40 2FA codes per day, and each can be changed with `DAILY_<KIND>`. `/api/status` shows today's usage.
- **Per-player rate limits behind the proxy.** `TRUST_PROXY=cloudflare` reads the player's address from `CF-Connecting-IP`, because on Render every request arrives from the proxy.
- **The art ships in git.** `seed/` holds every campaign drawing and the AI levels from the lobby, and the server copies them into `cache/` on boot. A fresh deploy starts fully drawn, and it keeps working after the 48-hour Espresso key expires. Refresh the seed with `npm run seed`.
- **It stays awake.** Free services sleep after 15 idle minutes. The server pings its own `RENDER_EXTERNAL_URL` every 10 minutes. As a backup, `.github/workflows/keep-awake.yml` pings it when the repository variable `DEMO_URL` is set.

Render's free disk is wiped on every redeploy and restart. The seed comes back, but levels designed online, usernames and the Hall of Fame start over.

### Controls
**WASD** move · **mouse** aim · **E / Space** use · **Tab** automap · **Shift** walk · **T** (hold) say the German word above a monster to fire the Duden · **Enter** type it instead · **Esc** pause

Classic mode (*Learn German* off) adds the guns: **click** fire · **1–4** weapons · **wheel / Q** cycle weapons.

With *Learn German* off, holding **T** trash-talks the boss instead (see below).

## How the Espresso API is used

Espresso turns words into one SVG. BREWTAL asks for every picture the game needs:

| In game | Example request |
|---|---|
| Monsters | `a small red horned imp shaped like a moka pot with glowing eyes, full body, front view` |
| Boss | `a giant evil chrome espresso machine monster with angry red eyes, steam pipes and metal claws, front view` |
| Weapons (first-person) | `a pump-action shotgun pointing straight away from the viewer, seen from directly behind, held in two hands, first-person view` |
| Word pictures (the vocabulary) | `a blue coffee cup`, `a paper train ticket`, `an open black umbrella` |
| Pickups and props | `a white first aid kit box with a red cross`, `a red oil barrel with a hazard symbol` |
| Wall posters (framed on textures) | `the Berlin TV Tower`, `a yellow Berlin U-Bahn train` |
| HUD portrait | `a cartoon face of a tired barista with a determined look, front view` |
| Mission briefing map | `map of Berlin with Alexanderplatz marked` |
| End-of-level chart | `bar chart of German words I said correctly in Kaffeehaus Kreuzberg: die Tasse 2, die Milch 1` (learn mode), `bar chart of monsters defeated in Kaffeehaus Kreuzberg: Bean Zombie 12, Moka Imp 5` (classic) |

**Pipeline** (`public/js/assets.js`):
1. `GET /api/draw?q=…` goes to the server, which calls Espresso with the key that stays on the server.
2. The browser rasterises the SVG on a canvas.
3. It flood-fills the paper-white background from the edges to transparent and erodes the halo, so white eyes and teeth inside a drawing survive.
4. It auto-crops the result into a texture.
5. The software raycaster renders that texture as a z-buffered billboard sprite with distance fog.

Monster animation comes from one drawing: a mirrored walk cycle, a bob, pain and attack tints, and a squash-and-fade death.

Word pictures are often pale things (a white cup, a fork) drawn on a transparent page, so they skip the paper-white cut-out unless the drawing brings its own background. Each one sits on a flash card with a dark outline that floats over its monster's head, and the same drawings fill the briefing's word cards.

**Server side** (`server/espresso.js`):
- Drawings are cached on disk by content hash, so every drawing is paid for once.
- Concurrent requests for the same prompt are de-duplicated.
- A queue keeps to the start rate of 2 requests per second and retries `429`, `502` and `504`.
- The game never blocks on art. Placeholders render immediately and each drawing swaps in live. The briefing screen shows a gallery of drawings arriving from the API, with their generation times.

## Side challenges

### Gradium: say it in German, and the game listens
- **Speech is the weapon** (learn mode, `POST /api/speak`): hold **T** and say the word on a monster's card.
  1. The browser records 24 kHz mono WAV and trims the silence before and after the word, so recognition answers sooner.
  2. Gradium STT transcribes it with `json_config: {"language": "de", "keywords": {"words": [the level's nouns], "boost": 2}}`. It takes about 2.7 s for a two-second clip.
  3. The client grades noun and article (`public/js/vocab.js`). It forgives small transcription slips in long nouns, never in short ones (*Bus* is not *Buch*), and handles umlauts and compounds split by the transcript.
  4. A perfect answer fires the Duden: the word flies out in its article's colour and kills the monster when it lands. The right noun with the wrong or missing article fires a weaker shot that wounds and stuns it. A wrong word enrages the monster and the Duden does not fire. After anything but a perfect answer, *Jule*, Gradium's native German voice, says the word correctly.
- **TTS voices** (`server/voice.js`, REST `POST /api/speech/tts`, cached WAV):
  - narrator *Warren* reads every mission briefing
  - announcer *Zane* calls out pickups, deaths and checkpoints
  - every monster type has its own voice and taunts: *Blackspar* for grunts, *Elliot* for imps, *Ormgrith* for robots
  - the boss speaks with *Grendel*
  - the German coach is *Jule* (a native German voice). She says each word on the briefing flash cards and every correction in game.
  - monster lines go through a WebAudio drive and low-shelf chain and are panned to the monster's position
- **The boss listens and talks back** (classic mode). During the boss fight, hold **T** and insult it into your microphone:
  1. The browser records 24 kHz mono WAV.
  2. Gradium STT transcribes it (`/api/speech/asr`).
  3. Gemini rates the insult 0–10 and writes the boss's comeback.
  4. Gradium speaks the comeback in the boss's voice.
  5. A good insult (5 or more) stuns the boss and deals "emotional damage".
- **Speak your one-time code**: at a 2FA door you can read the SMS code aloud, and Gradium STT types it in. This ties Gradium and Vonage together.

### Vonage: Lock it down with 2FA
Every campaign level has a **security vault**: an optional armory behind a purple door marked `SECURE 2FA` (map tile `V`). The generator proves that the exit never requires 2FA.

| Step | Implementation |
|---|---|
| **Trigger** | Walking into the vault door, or pressing *Sign the Hall of Fame* after a level. The game pauses and a checkpoint dialog opens. |
| **Delivery** | `POST https://api.nexmo.com/v2/verify` (Verify v2, `workflow: sms` or `email`, 6-digit code), sent from the server only. |
| **Verification** | The player types or says the code. `POST /v2/verify/{request_id}` checks it on the server, with at most 3 attempts. |
| **Result** | **Granted**: the door LED turns green and the armory opens, the announcer says "Access granted, ‹username›", the username is reserved for that phone number or e-mail, and an HMAC-signed session token lets you post verified scores. **Denied**: the alarm goes off and nearby monsters are woken. Unverified players cannot post to the Hall of Fame at all (`401`). |

### Google DeepMind: Gemini in the live core path
- **AI level designer** (`server/ai.js`):
  - **Design a level with AI** sends your theme to Gemini.
  - Gemini returns structured JSON (`responseJsonSchema`): level name, briefing, textures, posters, props, **10 German words for that place** (noun with article, English meaning, and a drawing request that can only mean that word), three monsters with drawing prompts and taunts, a boss, and an ASCII map in the shared tile legend.
  - The words are validated: each needs der/die/das, duplicates are dropped, and if fewer than 4 usable words come back the level falls back to the café words.
  - The map is validated and repaired: borders, a single start, door frames, a reachable exit, a reachable key, and a vault that never blocks the exit.
  - Espresso then draws every monster and every word picture Gemini invented.
- **Boss brain**: Gemini judges your spoken trash-talk and writes the boss's reply (see Gradium).
- **Model**: `GEMINI_MODEL`, default `gemini-4-neon`. Neon always goes first. On a full level it reasons for about 2 minutes (~16k thinking tokens, ~1k output tokens), so the designer allows 5 minutes per call. Only if Neon returns an error does that single request fall back to `gemini-4-hydrogen`, then `gemini-3.8-flash`; the fallback is never remembered for later calls. The briefing screen names the model that actually designed the level.

## Architecture

```
browser (ES modules, no build)                 server (node:http, zero deps)
├─ engine.js   raycaster / sprites             ├─ index.js     routes, CSP, rate limits
├─ game.js     player, AI, weapons, doors      ├─ espresso.js  Espresso client + cache + queue
├─ assets.js   SVG → cut-out textures          ├─ voice.js     Gradium TTS / STT
├─ audio.js    synth SFX, music, voices        ├─ auth.js      Vonage Verify 2FA + HMAC tokens
├─ hud.js      status bar, automap, word HUD   ├─ ai.js        Gemini designer / judge
├─ mic.js      push-to-talk WAV capture        ├─ levels.js    generator, validator, campaign + vocabulary
├─ vocab.js    grades noun + article           ├─ budget.js    daily caps on every paid API
│                                              ├─ seed.js      ships drawings + AI levels in git
└─ main.js     screens, 2FA dialogs            └─ telemetry.js scores + events (local JSONL)
```

## Security
- All API keys live only in the server process (`.env`, which is git-ignored). The browser only talks to `/api/*`.
- Strict Content-Security-Policy, plus `nosniff`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and a Permissions-Policy that allows the microphone only for this site.
- Per-IP token-bucket rate limits on every endpoint (using the proxy's client-IP header when deployed), body-size limits, and input validation on all user data (usernames, phone numbers, prompts and telemetry).
- Daily caps on every paid upstream API, so a public deployment cannot run up the bill on its keys.
- **Usernames are reserved.** A username is just the name on the leaderboard (no account, no password). The first phone number or e-mail that verifies it owns it. The server stores only an HMAC of that destination (keyed with the server secret), never the number itself. Another player trying the same name, case-insensitively, is refused before any code is sent.
- 2FA codes are only ever checked by Vonage, never by the client. Sessions are HMAC-SHA256-signed with a 12-hour expiry, compared in constant time.
- SVGs are only rendered as images (`<img>` or canvas), so markup in them cannot execute.
- Zero third-party npm dependencies, so there is no supply-chain surface.

## Credits
The game design, code, procedural textures, synthesized SFX and the music loop are all original to BREWTAL. Art is generated at runtime by the F13 Espresso API. Voices are by Gradium.
