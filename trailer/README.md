# BREWTAL trailer

A 76-second Doom-style trailer rendered from the real game: the actual raycaster, HUD, Duden, word cards and monster drawings, driven by a scripted shot list on a fixed 30 fps clock. The soundtrack is an original industrial-metal score synthesised offline, layered with the game's own sound effects and the cached Gradium voices (the narrator, the monsters, La Macchina, and Jule saying every word the Duden fires).

Output: `trailer/out/brewtal-trailer.mp4` (1920×1080, 30 fps, H.264 + AAC, -14 LUFS, ~250 MB master) and `trailer/out/brewtal-trailer-web.mp4` (~55 MB, for uploads).

## Re-render

```bash
node trailer/server.mjs        # capture server on :8031, starts its own game server on :8032
```

Open `http://localhost:8031/?dev=1` in a browser and run this in the console:

```js
const m = await import('/__trailer/director.js'); await m.run(); await m.audio();
```

Frames stream as raw pixels into ffmpeg on the server (`trailer/out/video.mp4`), so a hidden or background tab renders as fast as a visible one; the soundtrack lands in `trailer/out/score.wav`. Then:

```bash
trailer/encode.sh
```

`m.run({ stills: [12.5, 30.2] })` renders single frames to `trailer/out/s*.jpg` instead, for checking a shot.

## Files

| File | What it does |
|---|---|
| `server.mjs` | Proxies the game server and receives frames and audio (the game's CSP only allows `'self'`). |
| `web/director.js` | Shot list, staging maps, title cards, grading, frame capture. Logs every game sound with its time. |
| `web/score.js` | Score, sound design and voice mix on an `OfflineAudioContext`. Replays the logged game sounds through the game's own `Audio` class. |
| `encode.sh` | Two-pass loudness normalisation and the H.264 encode. |

All drawings and voice lines come from the server caches (`cache/espresso`, `cache/voice`), so a re-render makes no API calls as long as those caches are present.
