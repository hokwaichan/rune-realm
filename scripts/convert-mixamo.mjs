// Mixamo FBX files → small GLB files the game loads.
//   characters:  assets-src/mixamo/people/<name>.fbx → public/assets/people/<name>.glb
//   animations:  assets-src/mixamo/anims/<clip>.fbx  → public/assets/anims/<clip>.glb (rotation tracks only)
// Run: node scripts/convert-mixamo.mjs
import { createRequire } from 'node:module';
import { readdir, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, meshopt, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const fbx2gltf = require('fbx2gltf');
const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'assets-src', 'mixamo');
const OUT = join(HERE, '..', 'public', 'assets');

/** Animation channels the game keeps: rotations only, so clips carry no root motion or height drift. */
export const keepChannel = (targetPath) => targetPath === 'rotation';

async function convertOne(kind, file, io) {
  const name = basename(file, '.fbx');
  const tmp = join(tmpdir(), `mixamo-${kind}-${name}-${Date.now()}.glb`);
  await fbx2gltf(join(SRC, kind, file), tmp, []);
  const doc = await io.read(tmp);
  if (kind === 'anims') {
    for (const anim of doc.getRoot().listAnimations()) {
      for (const ch of anim.listChannels()) {
        if (keepChannel(ch.getTargetPath())) continue;
        const s = ch.getSampler();
        ch.dispose();
        if (s && !s.listParents().some((p) => p.propertyType === 'AnimationChannel')) s.dispose();
      }
    }
  }
  await doc.transform(
    dedup(),
    resample(),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }),
    meshopt({ encoder: MeshoptEncoder }),
  );
  const out = join(OUT, kind, `${name}.glb`);
  await mkdir(dirname(out), { recursive: true });
  await io.write(out, doc);
  await rm(tmp, { force: true });
  return name;
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  const done = { people: [], anims: [] };
  for (const kind of ['people', 'anims']) {
    const dir = join(SRC, kind);
    if (!existsSync(dir)) continue;
    for (const f of (await readdir(dir)).filter((x) => x.toLowerCase().endsWith('.fbx'))) {
      try {
        done[kind].push(await convertOne(kind, f, io));
        console.log('converted', kind, f);
      } catch (e) {
        console.error('FAILED', kind, f, e.message);
      }
    }
  }
  if (!done.people.length && !done.anims.length) {
    console.log(`No .fbx files found under ${SRC}\\people or \\anims.`);
    return;
  }
  const credits = join(OUT, 'CREDITS.md');
  let text = existsSync(credits) ? await readFile(credits, 'utf8') : '# Credits\n\n| File(s) | Source | Licence |\n|---|---|---|\n';
  for (const kind of ['people', 'anims']) {
    for (const n of done[kind]) {
      const row = `| ${kind}/${n}.glb | Adobe Mixamo (${kind === 'people' ? 'character' : 'animation'} "${n}") https://www.mixamo.com | Free to use in projects (Mixamo terms) |`;
      if (!text.includes(`| ${kind}/${n}.glb |`)) text = text.trimEnd() + '\n' + row + '\n';
    }
  }
  await writeFile(credits, text);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
