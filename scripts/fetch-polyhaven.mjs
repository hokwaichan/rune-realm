// Poly Haven textures and HDRI (CC0) plus ez-tree leaf cards (MIT) for the realistic look.
//   node scripts/fetch-polyhaven.mjs --check     resolve every pick, print files and sizes, save the choice
//   node scripts/fetch-polyhaven.mjs --download  download exactly the saved choice into public/assets/
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'public', 'assets');
const CHOICE = join(HERE, 'polyhaven-choice.json');
const API = 'https://api.polyhaven.com';
const UA = { 'User-Agent': 'rune-realm-asset-fetch' };

// slot: [first choice, category to search if it is missing, resolutions]
export const PICKS = {
  wallStone: ['castle_wall_slates', 'wall', ['1k', '2k']],
  brick: ['red_brick_03', 'brick', ['1k']],
  plaster: ['plastered_wall_04', 'plaster', ['1k', '2k']],
  timber: ['wood_planks_dirt', 'wood', ['1k']],
  roofTiles: ['roof_tiles_14', 'roofing', ['1k', '2k']],
  slate: ['roof_slates_02', 'roofing', ['1k']],
  planks: ['brown_planks_03', 'wood', ['1k']],
  mud: ['brown_mud_leaves_01', 'terrain', ['1k']],
  grass: ['aerial_grass_rock', 'terrain', ['1k', '2k']],
  rock: ['rock_face', 'rock', ['1k']],
  bark: ['bark_willow_02', 'bark', ['1k']],
  innerStone: ['rough_block_wall', 'rock', ['1k']],
};
export const HDRI = ['kloofendal_48d_partly_cloudy_puresky', 'skies', '2k'];

const jpg = (files, map, res) => files?.[map]?.[res]?.jpg ?? null;
/** From a Poly Haven /files response: the jpg colour, GL normal and roughness at `res` (null where missing). */
export function pickFiles(files, res) {
  return { diff: jpg(files, 'Diffuse', res), nor: jpg(files, 'nor_gl', res), rough: jpg(files, 'Rough', res) };
}
/** From a Poly Haven /files response for an HDRI: the .hdr file at `res`, or null. */
export function pickHdri(files, res) {
  return files?.hdri?.[res]?.hdr ?? null;
}

async function json(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) return null;
  return r.json();
}

/** The slug if it exists, else the most-downloaded asset of its category not already used. */
async function resolve(slug, type, category, used) {
  const files = await json(`${API}/files/${slug}`);
  if (files && Object.keys(files).length) return { slug, files, swapped: false };
  const list = (await json(`${API}/assets?t=${type}&c=${category}`)) || {};
  const best = Object.entries(list)
    .filter(([s]) => !used.has(s))
    .sort((a, b) => (b[1].download_count || 0) - (a[1].download_count || 0))[0];
  if (!best) return null;
  return { slug: best[0], files: await json(`${API}/files/${best[0]}`), swapped: true };
}

async function leafCards() {
  const tree = await json('https://api.github.com/repos/dgreenheck/ez-tree/git/trees/main?recursive=1');
  const pngs = (tree?.tree || []).map((t) => t.path).filter((p) => /leaves?\//i.test(p) && /\.png$/i.test(p));
  const find = (re) => pngs.find((p) => re.test(p.split('/').pop())) || null;
  const out = {};
  for (const [name, re] of [['oak', /oak/i], ['pine', /pine|needle/i]]) {
    const p = find(re);
    if (p) out[name] = { path: p, url: `https://raw.githubusercontent.com/dgreenheck/ez-tree/main/${p}` };
  }
  return out;
}

async function check() {
  const used = new Set();
  const choice = { textures: {}, hdri: null, leaves: {} };
  let total = 0;
  const lines = [];
  for (const [slot, [slug, cat, resList]] of Object.entries(PICKS)) {
    const r = await resolve(slug, 'textures', cat, used);
    if (!r) {
      lines.push(`  ${slot}: NOT FOUND (keeps today's look)`);
      continue;
    }
    used.add(r.slug);
    choice.textures[slot] = { slug: r.slug, res: {} };
    for (const res of resList) {
      const f = pickFiles(r.files, res);
      choice.textures[slot].res[res] = f;
      for (const k of ['diff', 'nor', 'rough']) if (f[k]) total += f[k].size;
    }
    const size = Object.values(choice.textures[slot].res).flatMap((f) => Object.values(f)).reduce((s, x) => s + (x?.size || 0), 0);
    lines.push(`  ${slot}: ${r.slug}${r.swapped ? ` (swapped for ${slug})` : ''} — ${resList.join(' + ')} — ${(size / 1e6).toFixed(1)} MB`);
  }
  const h = await resolve(HDRI[0], 'hdris', HDRI[1], new Set());
  if (h) {
    const f = pickHdri(h.files, HDRI[2]);
    if (f) {
      choice.hdri = { slug: h.slug, file: f };
      total += f.size;
      lines.push(`  sky: ${h.slug}${h.swapped ? ` (swapped for ${HDRI[0]})` : ''} — ${HDRI[2]} .hdr — ${(f.size / 1e6).toFixed(1)} MB`);
    }
  }
  choice.leaves = await leafCards();
  for (const [name, l] of Object.entries(choice.leaves)) lines.push(`  leaf ${name}: github.com/dgreenheck/ez-tree ${l.path}`);
  await writeFile(CHOICE, JSON.stringify(choice, null, 2));
  console.log(lines.join('\n'));
  console.log(`Poly Haven total: ${(total / 1e6).toFixed(1)} MB (leaf cards a few hundred KB more)`);
}

async function save(url, file) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await r.arrayBuffer()));
}

async function download() {
  const choice = JSON.parse(await readFile(CHOICE, 'utf8'));
  const credits = ['# Credits', '', 'Every file under `public/assets/`, where it came from and its licence.', '',
    '| File(s) | Source | Licence |', '|---|---|---|'];
  for (const [slot, { slug, res }] of Object.entries(choice.textures)) {
    for (const [r, files] of Object.entries(res)) {
      for (const k of ['diff', 'nor', 'rough']) if (files[k]) await save(files[k].url, join(OUT, 'tex', slot, r, `${k}.jpg`));
    }
    credits.push(`| tex/${slot}/ | Poly Haven "${slug}" https://polyhaven.com/a/${slug} | CC0 |`);
    console.log('saved', slot, slug);
  }
  if (choice.hdri) {
    await save(choice.hdri.file.url, join(OUT, 'sky', 'sky_2k.hdr'));
    credits.push(`| sky/sky_2k.hdr | Poly Haven "${choice.hdri.slug}" https://polyhaven.com/a/${choice.hdri.slug} | CC0 |`);
    console.log('saved sky', choice.hdri.slug);
  }
  for (const [name, l] of Object.entries(choice.leaves || {})) {
    await save(l.url, join(OUT, 'leaves', `${name}.png`));
    credits.push(`| leaves/${name}.png | ez-tree by Daniel Greenheck, ${l.path} https://github.com/dgreenheck/ez-tree | MIT |`);
    console.log('saved leaf', name);
  }
  await writeFile(join(OUT, 'CREDITS.md'), credits.join('\n') + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--download')) await download();
  else await check();
}
