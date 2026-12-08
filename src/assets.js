// Downloaded art (photo textures, the HDRI sky, Mixamo people and animations, leaf cards), loaded with
// progress. Anything that fails to load comes back as null, and whatever uses it keeps today's look.
import * as THREE from 'three';

// the sets something uses. brick and bark are on disk and credited, but nothing
// shows them yet (the trees bring their own bark and leaves), so they are not downloaded
export const SLOTS = ['wallStone', 'plaster', 'timber', 'roofTiles', 'slate', 'planks', 'mud', 'grass', 'rock', 'innerStone'];
const HAS_2K = ['wallStone', 'plaster', 'roofTiles', 'grass'];
export const PEOPLE_FILES = ['villagerA', 'villagerB', 'raider', 'archer', 'hexer', 'goblin'];
export const CLIPS = ['idle', 'walk', 'run', 'slash', 'draw', 'cast', 'hit', 'cower', 'talk', 'work', 'climb'];

/** What the Begin button waits for: the most-seen surfaces and the sky. */
export const ESSENTIAL = ['tex:wallStone', 'tex:plaster', 'tex:roofTiles', 'tex:grass', 'sky'];

const ROOT = 'assets/';
const set = (slot, res) => ({
  diff: `${ROOT}tex/${slot}/${res}/diff.jpg`,
  nor: `${ROOT}tex/${slot}/${res}/nor.jpg`,
  rough: `${ROOT}tex/${slot}/${res}/rough.jpg`,
});

export const MANIFEST = {
  textures: Object.fromEntries(SLOTS.map((s) => [s, HAS_2K.includes(s) ? { '1k': set(s, '1k'), '2k': set(s, '2k') } : { '1k': set(s, '1k') }])),
  sky: `${ROOT}sky/sky_2k.hdr`,
  people: Object.fromEntries(PEOPLE_FILES.map((p) => [p, `${ROOT}people/${p}.glb`])),
  anims: Object.fromEntries(CLIPS.map((c) => [c, `${ROOT}anims/${c}.glb`])),
};

const orNull = (p) => Promise.resolve(p).then((v) => v ?? null, () => null);

/**
 * Start loading everything in `manifest`. Returns at once; `essentials` and `all` resolve as items settle
 * (they never reject). `loaders` = { texture(url, {srgb}), hdr(url), gltf(url) }, each a Promise.
 */
export async function loadAssets(manifest, loaders, { quality = 'laptop', onProgress = null } = {}) {
  const res = quality === 'high' ? '2k' : '1k';
  const got = new Map();
  const jobs = []; // [key, promise]

  for (const [slot, sets] of Object.entries(manifest.textures || {})) {
    const s = sets[res] || sets['1k'];
    if (!s) continue;
    jobs.push([`tex:${slot}`, (async () => {
      const [map, normalMap, roughnessMap] = await Promise.all([
        orNull(loaders.texture(s.diff, { srgb: true })),
        s.nor ? orNull(loaders.texture(s.nor, { srgb: false })) : null,
        s.rough ? orNull(loaders.texture(s.rough, { srgb: false })) : null,
      ]);
      return map ? { map, normalMap, roughnessMap } : null;
    })()]);
  }
  if (manifest.sky) jobs.push(['sky', loaders.hdr(manifest.sky)]);
  for (const [k, url] of Object.entries(manifest.people || {})) jobs.push([`person:${k}`, loaders.gltf(url)]);
  for (const [k, url] of Object.entries(manifest.anims || {})) {
    jobs.push([`clip:${k}`, loaders.gltf(url).then((g) => {
      const clip = g?.animations?.[0];
      if (!clip) return null;
      clip.name = k;
      return clip;
    })]);
  }
  for (const [k, url] of Object.entries(manifest.leaves || {})) jobs.push([`leaf:${k}`, loaders.texture(url, { srgb: true })]);

  const p = { done: 0, total: jobs.length, essentialDone: 0, essentialTotal: ESSENTIAL.length };
  // essentials this manifest doesn't list count as settled
  p.essentialDone = ESSENTIAL.filter((k) => !jobs.some(([j]) => j === k)).length;
  const settled = jobs.map(([key, promise]) =>
    orNull(promise).then((v) => {
      got.set(key, v);
      p.done++;
      if (ESSENTIAL.includes(key)) p.essentialDone++;
      onProgress?.({ ...p });
    }),
  );
  const essentialPromises = settled.filter((_, i) => ESSENTIAL.includes(jobs[i][0]));

  const get = (k) => got.get(k) ?? null;
  return {
    tex: (slot) => get(`tex:${slot}`),
    get sky() {
      return get('sky');
    },
    person: (kind) => get(`person:${kind}`),
    clip: (name) => get(`clip:${name}`),
    leaf: (name) => get(`leaf:${name}`),
    progress: p,
    essentials: Promise.all(essentialPromises).then(() => {}),
    all: Promise.all(settled).then(() => {}),
  };
}

/**
 * Run upgrade steps in order, each on its own: a step that throws or rejects is reported as
 * `warn('<name>: keeping today's look', error)` and the steps after it still run.
 */
export async function runEach(steps, warn = console.warn) {
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (e) {
      warn(`${name}: keeping today's look`, e);
    }
  }
}

/** No downloaded art at all: everything keeps today's look. */
export const NO_ASSETS = {
  tex: () => null, sky: null, person: () => null, clip: () => null, leaf: () => null,
  essentials: Promise.resolve(), all: Promise.resolve(),
};

/** The real three.js loaders (browser only). */
export async function browserLoaders(renderer) {
  const [{ GLTFLoader }, { HDRLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/HDRLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const texLoader = new THREE.TextureLoader();
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const hdr = new HDRLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return {
    texture: (url, { srgb = true } = {}) =>
      texLoader.loadAsync(url).then((t) => {
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = aniso;
        return t;
      }),
    hdr: (url) =>
      hdr.loadAsync(url).then((t) => {
        t.mapping = THREE.EquirectangularReflectionMapping;
        return t;
      }),
    gltf: (url) => gltf.loadAsync(url),
  };
}
