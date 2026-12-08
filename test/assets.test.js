import { it, expect } from 'vitest';
import { loadAssets, MANIFEST, SLOTS, ESSENTIAL, runEach } from '../src/assets.js';

// A manifest with every slot; `missing` lists slots whose diff file fails, `noNormal` slots without a normal map.
function fakeManifest({ missing = [], noNormal = [], slow = [] } = {}) {
  const textures = {};
  for (const s of SLOTS) {
    const set = (res) => ({
      diff: `/tex/${s}/${res}/diff.jpg${missing.includes(s) ? '?missing' : ''}${slow.includes(s) ? '?slow' : ''}`,
      nor: `/tex/${s}/${res}/nor.jpg${noNormal.includes(s) ? '?missing' : ''}`,
      rough: `/tex/${s}/${res}/rough.jpg`,
    });
    textures[s] = { '1k': set('1k') };
    if (s === 'wallStone') textures[s]['2k'] = set('2k');
  }
  return {
    textures,
    sky: '/sky/sky_2k.hdr',
    people: { raider: '/people/raider.glb' },
    anims: { idle: '/anims/idle.glb', walk: '/anims/walk.glb?slow' },
    leaves: { oak: '/leaves/oak.png' },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fake = (make) => async (url) => {
  if (url.includes('slow')) await wait(30);
  if (url.includes('missing')) throw new Error('404 ' + url);
  return make(url);
};
const fakeLoaders = {
  texture: fake((url) => ({ url })),
  hdr: fake((url) => ({ url, hdr: true })),
  gltf: fake((url) => ({ url, scene: {}, animations: [{ name: 'mixamo.com', url }] })),
};

it('a failed item becomes null and the rest still load', async () => {
  const a = await loadAssets(fakeManifest({ missing: ['plaster'] }), fakeLoaders, { quality: 'laptop' });
  await a.all;
  expect(a.tex('plaster')).toBeNull();
  expect(a.tex('wallStone').map.url).toContain('/1k/diff.jpg');
  expect(a.sky.url).toContain('sky_2k.hdr');
  expect(a.person('raider').url).toContain('raider.glb');
  expect(a.person('archer')).toBeNull();
  expect(a.clip('idle').name).toBe('idle');
  expect(a.leaf('oak').url).toContain('oak.png');
});

it('high quality picks 2k where a 2k set exists, else 1k', async () => {
  const a = await loadAssets(fakeManifest(), fakeLoaders, { quality: 'high' });
  await a.all;
  expect(a.tex('wallStone').map.url).toContain('/2k/');
  expect(a.tex('plaster').map.url).toContain('/1k/');
});

it('progress reaches total, and essentials resolve before all when slow items remain', async () => {
  const seen = [];
  const a = await loadAssets(fakeManifest({ slow: ['rock'] }), fakeLoaders, { quality: 'laptop', onProgress: (p) => seen.push({ ...p }) });
  let allDone = false;
  a.all.then(() => (allDone = true));
  await a.essentials;
  expect(allDone).toBe(false);
  await a.all;
  const last = seen.at(-1);
  expect(last.done).toBe(last.total);
  expect(last.essentialDone).toBe(last.essentialTotal);
  expect(last.essentialTotal).toBe(ESSENTIAL.length);
});

it('essentials resolve even when an essential item fails', async () => {
  const a = await loadAssets(fakeManifest({ missing: ['plaster', 'grass'] }), fakeLoaders, { quality: 'laptop' });
  await a.essentials;
  expect(a.tex('grass')).toBeNull();
});

it('a missing file in a set (no normal map) keeps the set with normalMap null', async () => {
  const a = await loadAssets(fakeManifest({ noNormal: ['rock'] }), fakeLoaders, { quality: 'laptop' });
  await a.all;
  expect(a.tex('rock').map.url).toContain('rock');
  expect(a.tex('rock').normalMap).toBeNull();
  expect(a.tex('rock').roughnessMap.url).toContain('rough');
});

it('the real manifest lists every slot with a 1k set', () => {
  for (const s of SLOTS) expect(MANIFEST.textures[s]['1k'].diff).toMatch(/\/1k\/diff\.jpg$/);
});

it('runEach: a step that throws (or rejects) is reported and the later steps still run', async () => {
  const ran = [];
  const warned = [];
  await runEach([
    ['surfaces', () => ran.push('a')],
    ['mountains', () => { throw new Error('boom'); }],
    ['trees', async () => { await wait(5); throw new Error('late'); }],
    ['people', () => ran.push('d')],
  ], (...a) => warned.push(a[0]));
  expect(ran).toEqual(['a', 'd']);
  expect(warned.map((w) => w.split(':')[0])).toEqual(['mountains', 'trees']);
});

it('the real manifest asks only for art something uses: no brick or bark set, no leaf cards', () => {
  expect(Object.keys(MANIFEST.textures).sort()).toEqual(
    ['grass', 'innerStone', 'mud', 'planks', 'plaster', 'rock', 'roofTiles', 'slate', 'timber', 'wallStone'],
  );
  expect(MANIFEST.leaves).toBeUndefined();
});
