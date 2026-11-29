# BREWTAL

**A Doom-style first-person shooter in which every monster, weapon, pickup, wall poster, mission map and end-of-level chart is drawn live by the F13 Espresso API.**

Berlin's espresso machines woke up hungry. You are the last barista standing: fight through a Kreuzberg café, the U-Bahn under Alexanderplatz, and a roastery on the Spree, then shut down *La Macchina*.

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
| `GRADIUM_API_KEY` | voices, mic trash-talk, spoken OTP | silent (subtitles only) |
| `VONAGE_API_KEY` / `VONAGE_API_SECRET` | 2FA security doors, verified Hall of Fame | demo mode (code printed in the server log) |
| `GEMINI_API_KEY` (+ `GEMINI_MODEL`) | AI level designer, boss brain | procedural levels, heuristic boss |

### Controls
**WASD** move · **mouse** aim · **click** fire · **E / Space** use · **1–4** weapons · **wheel / Q** cycle weapons · **Tab** automap · **Shift** walk · **T** (hold) trash-talk the boss · **Esc** pause

## How the Espresso API is used

Espresso turns words into one SVG. BREWTAL asks for every picture the game needs:

| In game | Example request |
|---|---|
| Monsters | `a small red horned imp shaped like a moka pot with glowing eyes, full body, front view` |
| Boss | `a giant evil chrome espresso machine monster with angry red eyes, steam pipes and metal claws, front view` |
| Weapons (first-person) | `a pump-action shotgun held in two hands, seen from behind the shooter, first-person view` |
| Pickups and props | `a white first aid kit box with a red cross`, `a red oil barrel with a hazard symbol` |
| Wall posters (framed on textures) | `the Berlin TV Tower`, `a yellow Berlin U-Bahn train` |
| HUD portrait | `a cartoon face of a tired barista with a determined look, front view` |
| Mission briefing map | `map of Berlin with Alexanderplatz marked` |
| End-of-level chart | `bar chart of monsters defeated in Kaffeehaus Kreuzberg: Bean Zombie 12, Moka Imp 5` |

**Pipeline** (`public/js/assets.js`):
1. `GET /api/draw?q=…` goes to the server, which calls Espresso with the key that stays on the server.
2. The browser rasterises the SVG on a canvas.
3. It flood-fills the paper-white background from the edges to transparent and erodes the halo, so white eyes and teeth inside a drawing survive.
4. It auto-crops the result into a texture.
5. The software raycaster renders that texture as a z-buffered billboard sprite with distance fog.

Monster animation comes from one drawing: a mirrored walk cycle, a bob, pain and attack tints, and a squash-and-fade death.

**Server side** (`server/espresso.js`):
- Drawings are cached on disk by content hash, so every drawing is paid for once.
- Concurrent requests for the same prompt are de-duplicated.
- A queue keeps to the start rate of 2 requests per second and retries `429`, `502` and `504`.
- The game never blocks on art. Placeholders render immediately and each drawing swaps in live. The briefing screen shows a gallery of drawings arriving from the API, with their generation times.

## Side challenges

### Gradium: give the monsters a voice, and make the boss listen
- **TTS voices** (`server/voice.js`, REST `POST /api/speech/tts`, cached WAV):
  - narrator *Warren* reads every mission briefing
  - announcer *Zane* calls out pickups, deaths and checkpoints
  - every monster type has its own voice and taunts: *Blackspar* for grunts, *Elliot* for imps, *Ormgrith* for robots
  - the boss speaks with *Grendel*
  - monster lines go through a WebAudio drive and low-shelf chain and are panned to the monster's position
- **The boss listens and talks back.** During the boss fight, hold **T** and insult it into your microphone:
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
  - Gemini returns structured JSON (`responseJsonSchema`): level name, briefing, textures, posters, props, three monsters with drawing prompts and taunts, a boss, and an ASCII map in the shared tile legend.
  - The map is validated and repaired: borders, a single start, door frames, a reachable exit, a reachable key, and a vault that never blocks the exit.
  - Espresso then draws every monster Gemini invented.
- **Boss brain**: Gemini judges your spoken trash-talk and writes the boss's reply (see Gradium).
- **Model**: `GEMINI_MODEL`, default `gemini-4-neon`. Neon always goes first. On a full level it reasons for about 2 minutes (~16k thinking tokens, ~1k output tokens), so the designer allows 5 minutes per call. Only if Neon returns an error does that single request fall back to `gemini-4-hydrogen`, then `gemini-3.8-flash`; the fallback is never remembered for later calls. The briefing screen names the model that actually designed the level.

## Architecture

```
browser (ES modules, no build)                 server (node:http, zero deps)
├─ engine.js   raycaster / sprites             ├─ index.js     routes, CSP, rate limits
├─ game.js     player, AI, weapons, doors      ├─ espresso.js  Espresso client + cache + queue
├─ assets.js   SVG → cut-out textures          ├─ voice.js     Gradium TTS / STT
├─ audio.js    synth SFX, music, voices        ├─ auth.js      Vonage Verify 2FA + HMAC tokens
├─ hud.js      status bar, automap             ├─ ai.js        Gemini designer / judge
├─ mic.js      push-to-talk WAV capture        ├─ levels.js    generator, validator, campaign
└─ main.js     screens, 2FA dialogs            └─ telemetry.js scores + events (local JSONL)
```

## Security
- All API keys live only in the server process (`.env`, which is git-ignored). The browser only talks to `/api/*`.
- Strict Content-Security-Policy, plus `nosniff`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and a Permissions-Policy that allows the microphone only for this site.
- Per-IP token-bucket rate limits on every endpoint, body-size limits, and input validation on all user data (usernames, phone numbers, prompts and telemetry).
- **Usernames are reserved.** A username is just the name on the leaderboard (no account, no password). The first phone number or e-mail that verifies it owns it. The server stores only an HMAC of that destination (keyed with the server secret), never the number itself. Another player trying the same name, case-insensitively, is refused before any code is sent.
- 2FA codes are only ever checked by Vonage, never by the client. Sessions are HMAC-SHA256-signed with a 12-hour expiry, compared in constant time.
- SVGs are only rendered as images (`<img>` or canvas), so markup in them cannot execute.
- Zero third-party npm dependencies, so there is no supply-chain surface.

## Credits
The game design, code, procedural textures, synthesized SFX and the music loop are all original to BREWTAL. Art is generated at runtime by the F13 Espresso API. Voices are by Gradium.
