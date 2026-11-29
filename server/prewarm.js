// Pre-generate (and disk-cache) every Espresso drawing the campaign needs, through the running server.
// Usage: npm start (in one terminal), then: npm run prewarm [-- e1m1 e1m2]
const BASE = process.env.BREWTAL_URL || 'http://127.0.0.1:' + (process.env.PORT || 8013);

const ids = process.argv.slice(2).length ? process.argv.slice(2) : (await (await fetch(BASE + '/api/campaign')).json()).levels.map((l) => l.id);
const prompts = new Map();
const WEAPON_ART = {
  tamper: 'a stainless steel coffee tamper held in a fist, first-person view from behind the hand',
};
for (const id of ids) {
  const L = await (await fetch(`${BASE}/api/level/${id}`)).json();
  for (const d of Object.values(L.roster || {})) prompts.set(d.look, 'enemy');
  prompts.set(L.face, 'face');
  for (const p of L.posters || []) prompts.set(p, 'poster');
  for (const p of L.props || []) prompts.set(p, 'prop');
  for (const p of Object.values(L.items || {})) prompts.set(p, 'item');
  for (const p of Object.values(L.weapons || {})) prompts.set(p, 'weapon');
  if (L.location) prompts.set(L.location, 'map');
  for (const w of [...(L.vocab || []), ...(L.bossVocab || [])]) prompts.set(w.draw, 'word');
}
for (const p of Object.values(WEAPON_ART)) prompts.set(p, 'weapon');

console.log(`prewarming ${prompts.size} drawings for ${ids.join(', ')}`);
let done = 0;
const t0 = Date.now();
await Promise.all([...prompts].map(async ([q, kind]) => {
  const t = Date.now();
  try {
    let res;
    for (let i = 0; i < 200; i++) {
      res = await fetch(`${BASE}/api/draw?wait=60&q=${encodeURIComponent(q)}`);
      if (res.status !== 202) break;
      await res.arrayBuffer();
      await new Promise((r) => setTimeout(r, 2000));
    }
    const tag = res.headers.get('x-espresso-cache') || res.status;
    await res.arrayBuffer();
    done++;
    console.log(`[${done}/${prompts.size}] ${res.status} ${tag} ${((Date.now() - t) / 1000).toFixed(0)}s  ${kind}: ${q}`);
  } catch (e) {
    console.log(`FAILED ${kind}: ${q} (${e.message})`);
  }
}));
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
