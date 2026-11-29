// The seed: drawings and AI levels that ship in git, so a fresh deployment (or one whose Espresso key
// has expired) starts with the whole campaign drawn and a few AI-designed levels in the lobby.
//   restoreSeed()      on boot: copies seed/ into cache/, never overwriting what is already there
//   npm run seed       snapshot: copies every cached drawing and every AI level from cache/ into seed/
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './env.js';

const PARTS = [
  // [folder, which files belong in the seed]
  ['espresso', (f) => /^[0-9a-f]{32}\.(svg|txt)$/.test(f)],
  ['levels', (f) => /^ai-[a-z0-9-]+\.json$/.test(f)],
];

async function copyMissing(fromDir, toDir, keep) {
  if (!existsSync(fromDir)) return 0;
  await mkdir(toDir, { recursive: true });
  let n = 0;
  for (const f of await readdir(fromDir)) {
    if (!keep(f) || existsSync(path.join(toDir, f))) continue;
    await copyFile(path.join(fromDir, f), path.join(toDir, f));
    n++;
  }
  return n;
}

export async function restoreSeed() {
  const counts = [];
  for (const [dir, keep] of PARTS) {
    const n = await copyMissing(path.join(ROOT, 'seed', dir), path.join(ROOT, 'cache', dir), keep);
    if (n) counts.push(`${n} ${dir}`);
  }
  if (counts.length) console.log(`  seeded cache: ${counts.join(', ')} files`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [dir, keep] of PARTS) {
    const n = await copyMissing(path.join(ROOT, 'cache', dir), path.join(ROOT, 'seed', dir), keep);
    console.log(`seed/${dir}: +${n} files`);
  }
}
