// Rune Realm entry: builds the world (village, props, people) and runs the sandbox —
// waves of raiders from the fortress, hand-sign spells, mouse look, HUD and menus.
import * as THREE from 'three';
import './hud.css';
import { createRenderer } from './render.js';
import { createPhysics } from './physics.js';
import { createTerrain, heightAt, WATER } from './terrain.js';
import { createKeys } from './input.js';
import { Player } from './player.js';
import { MouseLook } from './mouselook.js';
import { startCamera, wasmBase } from './camera.js';
import { HandTracker, VisionClock, HAND_MODEL, HAND_OPTIONS } from './hand.js';
import { Charger } from './charge.js';
import { ChargeOrb } from './chargefx.js';
import { prewarmCircles } from './runecircle.js';
import { tickShaders } from './shaders.js';
import { VisionWorker } from './visionworker.js';
import { Village } from './village.js';
import * as textures from './textures.js';
import { FX } from './fx.js';
import { Spells } from './spells.js';
import { Props, propLayout } from './props.js';
import { Fire } from './fire.js';
import { Cast, upgradeCreatureMaterials } from './characters.js';
import { loadAssets, browserLoaders, MANIFEST, runEach } from './assets.js';
import { applySky } from './sky.js';
import { applySurface, upgradeBuildingMaterials, upgradeGround, upgradeMountains } from './surfaces.js';
import { makeBrains, workSpot } from './ai.js';
import { Projectiles } from './projectiles.js';
import { SPELLS, SPELL_ORDER, PLAYER, Vitals, Stats, WaveDirector, pickAimTarget } from './rules.js';
import { Sfx } from './sfx.js';
import { Hud } from './hud.js';
import { Menus, loadSettings } from './menus.js';
import { DebrisBudget } from './debris.js';
import { Shatter } from './shards.js';
import { FrameStats } from './perf.js';
import { createWorld, upgradeForest, SUN_DIR } from './world.js';
import { BASE } from './terrain.js';

const params = new URLSearchParams(location.search);
const quality = params.get('quality') === 'high' ? 'high' : 'laptop';
const settings = loadSettings();
if (params.has('invertYaw')) settings.invertYaw = true;
if (params.has('invertPitch')) settings.invertPitch = true;

const view = createRenderer(document.getElementById('scene'), quality);
const { renderer, scene, camera } = view;
// photo textures, sky, people and trees load in the background; anything missing keeps today's look
// (`menus` is a var declared further down: undefined until then, and the start card catches up)
const assets = await loadAssets(MANIFEST, await browserLoaders(renderer), { quality, onProgress: (p) => menus?.setLoading(p) });
scene.fog = new THREE.Fog(0x9fb3c4, 140, 760);

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5a4a32, 0.45);
scene.add(hemi);
const SUN_OFFSET = SUN_DIR.clone().multiplyScalar(110);
const sun = new THREE.DirectionalLight(0xffe2b8, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(view.quality.shadowMapSize, view.quality.shadowMapSize);
const sc = sun.shadow.camera;
sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 260;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ------------------------------------------------------------------ the world and everything in it
const physics = await createPhysics();
const terrain = createTerrain(scene, physics);
const world = createWorld(scene, renderer, physics, view.quality);
const keys = createKeys();
const NO_KEYS = new Set();
const clock = { time: 0 };
const fx = new FX(scene);
fx.groundAt = heightAt;
const sfx = new Sfx();
sfx.setVolume(settings.volume);
const debris = new DebrisBudget(view.quality.bodyCap);
const shatter = new Shatter({ physics, scene, debris, now: () => clock.time, quality });
const village = new Village({ physics, scene, buildingOpts: { textures, debris, now: () => clock.time, shatter } });
const buildings = village.buildings;
const player = new Player(physics, village.spawn.clone().setY(village.spawn.y + 0.05));
const vitals = new Vitals();
const stats = new Stats();
const blasts = []; // recent explosions, so villagers run from them
const cast = new Cast({ physics, scene, fx, now: () => clock.time });

/** The player as the AI and arrows see it. */
const target = {
  get pos() { return player.feet; },
  get chest() { return player.cur.clone().setY(player.cur.y + 0.45); },
  radius: player.radius,
  alive: () => !vitals.dead,
  hurt: (dmg, from, push, extra = {}) => hurtPlayer(dmg, from, push, extra),
  segment: (a, b) => player.segment(a, b),
};
const projectiles = new Projectiles({ physics, scene, fx, player: target, sfx });
const fire = new Fire({ fx, sfx, onBurn: (p, r) => burnAround(p, r) });
const props = new Props({ physics, scene, fx, sfx, onExplode: (p) => spells.explode(p, { radius: 4, power: 12, damage: 60, hurtPlayer: 35 }) });
props.populate(propLayout(village, heightAt));
const onBuildingHit = (at, n) => sfx.play(n >= 8 ? 'rumble' : 'crack', at);
const spells = new Spells({
  physics, scene, fx, buildings, cast, props, fire, player, vitals, textures, heightAt, sfx, onBuildingHit, shatter,
  exclude: player.collider,
  onBlast: (p) => blasts.push({ p: p.clone(), t: clock.time }),
  onHurtPlayer: (dmg, from) => hurtPlayer(dmg, from, null, { type: 'blast' }),
});
spells.assist = settings.aimAssist;

const ctx = {
  player: target, cast, village, projectiles, blasts, fx, sfx, onBuildingHit,
  time: () => clock.time,
  ignite: (b, p, r) => fire.ignite(b, p, r),
  los(from, to, exclude, skip) {
    const d = to.clone().sub(from);
    const len = d.length();
    if (len < 0.5) return true;
    const hit = physics.world.castRay(new physics.RAPIER.Ray(from, d.divideScalar(len)), len - 0.4, true, undefined, undefined, exclude, undefined,
      (c) => c !== player.collider && (!skip || c.userData?.building !== skip));
    return !hit;
  },
};
cast.brains = makeBrains(ctx);
cast.onDeath = (c) => {
  stats.kill(c.kind);
  if (c.team === 'village') sfx.play('scream', c.aimPoint);
};
cast.onHurt = (c) => sfx.play('hit', c.aimPoint);
physics.beforeStep.push((dt) => {
  // water and frost slow the player down
  const wet = player.feet.y < WATER - 0.25;
  player.speedScale = (wet ? 0.55 : 1) * vitals.speedFactor;
  player.update(dt, vitals.dead || game.state !== 'play' ? NO_KEYS : keys);
  cast.step(dt);
});

/** Standing in flames hurts: people catch fire, the player takes damage. */
function burnAround(p, r) {
  for (const c of cast.near(p, r)) {
    c.ignite(2);
    c.damage(3, { type: 'fire' });
  }
  if (!vitals.dead && player.cur.distanceTo(p) < r + 0.5) hurtPlayer(4, p, null, { type: 'fire' });
}

// ------------------------------------------------------------------ villagers and waves
const TRADES = [
  ['Tavern', 'tavern', 2], ['Bakery', 'bakery', 2], ['Smithy', 'smithy', 2], ['Apothecary', 'apothecary', 1],
  ['Armorer', 'armorer', 1], ['Tailor', 'tailor', 1], ['Town Hall', 'townhall', 1], ["Miller's house", 'house', 1],
  ["Weaver's house", 'house', 1], ["Cooper's house", 'house', 1], ['Farmhouse', 'house', 1],
];
function spawnVillagers() {
  for (const [name, trade, n] of TRADES) {
    const home = buildings.find((b) => b.name === name);
    if (!home) continue;
    for (let i = 0; i < n; i++) {
      const p = workSpot(home);
      p.y = heightAt(p.x, p.z);
      cast.spawn('villager', p, { home, trade });
    }
  }
}
spawnVillagers();

let director;
function newDirector() {
  director = new WaveDirector();
  director.onWave = (n) => {
    stats.reachWave(n);
    const sub = n === 2 ? 'Shadow bats darken the sky' : n === 3 ? 'Archers and hexers join the raid' : n === 4 ? 'The stone golems wake' : 'Raiders pour from the fortress';
    hud.announce(`Wave ${n}`, sub);
    sfx.play('horn');
  };
}
newDirector();
const rand = (a, b) => a + Math.random() * (b - a);
function spawnRaider(kind) {
  if (kind === 'bat') {
    cast.spawn('bat', new THREE.Vector3(rand(-6, 6), BASE + 16, -66 + rand(-4, 4))); // off the keep top
    return;
  }
  const p = village.raiderSpawn.clone().add(new THREE.Vector3(rand(-6, 6), 0, rand(-4, 4)));
  p.y = heightAt(p.x, p.z) + 0.05;
  cast.spawn(kind, p);
}

// ------------------------------------------------------------------ the player getting hurt, dying, coming back
const death = { t: -1 };
function hurtPlayer(dmg, from, push, extra = {}) {
  if (vitals.dead || game.state !== 'play') return;
  if (push) player.push(push);
  if (extra.chill) vitals.chill(extra.chill);
  if (dmg <= 0) return;
  const killed = vitals.damage(dmg);
  hud.hurt(dmg);
  fx.shake(Math.min(0.4, dmg / 60));
  sfx.play('hurt');
  if (killed) {
    death.t = 0;
    stats.deaths++;
    sfx.play('death');
    dropCharge();
  }
}
function updateDeath(dt) {
  if (death.t < 0) return;
  death.t += dt;
  if (death.t < 1.2) hud.setFade(death.t / 1.2, 'You fell…');
  else if (death.t < 2.6) {
    hud.setFade(1, 'Returning to camp');
    if (vitals.dead) {
      player.respawn();
      vitals.revive();
    }
  } else if (death.t < 3.4) hud.setFade(1 - (death.t - 2.6) / 0.8);
  else {
    hud.setFade(0);
    death.t = -1;
  }
}

// ------------------------------------------------------------------ casting: hold a key 1–4, the left button or a
// hand pose to charge a spell; let go to fire it
const charger = new Charger();
const orb = new ChargeOrb(scene, fx);
for (const t of prewarmCircles()) renderer.initTexture(t); // draw and upload every rune circle now, not on the first cast
const held = []; // { id, spell } in the order pressed; the newest one is the key that counts
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
function aim() {
  camera.getWorldDirection(_fwd);
  _right.crossVectors(_fwd, camera.up).normalize();
  const hand = camera.position.clone().addScaledVector(_right, 0.28).addScaledVector(camera.up, -0.22).addScaledVector(_fwd, 0.4);
  return { origin: camera.position.clone(), dir: _fwd.clone(), hand };
}
function press(id, spell) {
  if (vitals.dead) return;
  if (!held.some((h) => h.id === id)) held.push({ id, spell });
}
function lift(id) {
  const i = held.findIndex((h) => h.id === id);
  if (i >= 0) held.splice(i, 1);
}
/** Pause, death or leaving the game: the charge is dropped without firing (its mana stays spent). */
function dropCharge() {
  charger.drop();
  orb.update(0, { spell: null });
  sfx.hum(false);
  held.length = 0;
  vitals.charging = false;
}
const chargeHooks = {
  tryArm: (s) => spells.ready(s) && vitals.spend(SPELLS[s].cost),
  drain: (n) => vitals.drain(n),
  // a two-hand sign took over a fresh one-hand charge: that charge never fired, so its mana comes back
  refund: (s, drained) => {
    vitals.mana = Math.min(PLAYER.mana, vitals.mana + SPELLS[s].cost + drained);
  },
};
function updateCharge(dt) {
  const pose = hand.state.visible && !vitals.dead ? hand.state.pose : 'none';
  const key = held.length ? held[held.length - 1].spell : null;
  const r = charger.update(dt, { pose, key, frozen: vitals.dead || death.t >= 0 }, chargeHooks);
  // the hand that armed a sign keeps it: the tracker ignores the other hand until the charge is let go
  if (charger.spell && charger.via === 'pose') {
    const sign = SPELLS[charger.spell].pose;
    if (hand.lock?.pose !== sign) hand.lock = { side: hand.state.side, pose: sign };
  } else hand.lock = null;
  vitals.charging = !!charger.spell;
  sfx.hum(!!charger.spell, charger.c);
  if (charger.denied) hud.denied(charger.denied);
  if (charger.stageUp) {
    hud.stageUp(charger.stage);
    orb.pulse();
    sfx.play('stage', null, charger.stage);
  }
  if (r) release(r);
  const a = aim();
  let aimPoint = null;
  if (charger.spell === 'spikes') {
    aimPoint = spells.rayTarget(a.origin, a.dir, SPELLS.spikes.range).point;
    aimPoint.y = heightAt(aimPoint.x, aimPoint.z);
  }
  orb.update(dt, { spell: charger.spell, c: charger.c, hand: a.hand, dir: a.dir, aimPoint });
}
function release(r) {
  if (game.state !== 'play' || vitals.dead) return;
  if (!spells.castSpell(r.spell, aim(), r.c, true)) return;
  orb.release(r.spell, r.c);
  if (r.via === 'key') hud.keyCast(r.spell);
  hud.castBurst(r.spell);
  const size = 1 + 0.6 * r.c;
  if (size >= 2.2) sfx.play('boom', null, size);
  if (r.overload) {
    hud.overload();
    sfx.play('overload');
  }
}
/** Cast at once at charge c (tests and the console). */
function castSpell(name, fromKey = false, c = 0) {
  if (game.state !== 'play' || vitals.dead) return false;
  if (!spells.castSpell(name, aim(), c)) return false;
  if (fromKey) hud.keyCast(name);
  hud.castBurst(name);
  return true;
}
window.addEventListener('keydown', (e) => {
  const i = SPELL_ORDER.findIndex((k) => `Digit${SPELLS[k].key}` === e.code);
  if (i >= 0 && !e.repeat && game.state === 'play') press(e.code, SPELL_ORDER[i]);
});
window.addEventListener('keyup', (e) => lift(e.code));
renderer.domElement.addEventListener('mousedown', (e) => {
  if (e.button === 0 && mouse.locked && game.state === 'play') press('mouse', 'fire');
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) lift('mouse');
});

// debris: small pieces sink away after 20 s; over the cap, the oldest go first
function updateDebris() {
  for (const id of [...debris.due(clock.time), ...debris.overflow()]) {
    if (id[0] === 's') {
      shatter.fade(id);
      continue;
    }
    const [bid, pid] = id.split(':');
    const b = buildings.find((x) => x.debrisPrefix === bid + ':');
    b?.fade(Number(pid));
  }
}
const onResize = () => fx.setScale(window.innerHeight * 0.9);
window.addEventListener('resize', onResize);
onResize();

// ------------------------------------------------------------------ looking around and the webcam
const hint = document.getElementById('hint');
const setHint = (t) => { hint.textContent = t; hint.hidden = !t; };
const mouse = new MouseLook(renderer.domElement, player);
const hand = new HandTracker();
const vclock = new VisionClock(30);
const look = { cam: null, worker: null, status: 'Looking for a webcam…' };
function applySettings(s) {
  sfx.setVolume(s.volume);
  spells.assist = s.aimAssist;
  if (look.cam) {
    const v = look.cam.video;
    v.id = 'cam-preview';
    if (s.cameraPreview && !v.isConnected) document.body.appendChild(v);
    if (!s.cameraPreview && v.isConnected) v.remove();
  }
}
applySettings(settings);
function setStatus(t) {
  look.status = t;
  menus?.setStatus(t);
}
// The webcam is only for hand signs; looking around is always the mouse.
if (params.get('look') !== 'mouse') {
  startCamera().then(async (cam) => {
    if (!cam) {
      setStatus('No webcam found — look with the mouse and cast with keys 1–9.');
      return;
    }
    look.cam = cam;
    applySettings(settings);
    setStatus('Webcam found — loading hand tracking…');
    hand.video = cam.video;
    hand.state.aspect = (cam.video.videoWidth || 640) / (cam.video.videoHeight || 480);
    // preferred: detection in a background worker, so the game never waits for it
    try {
      const vw = await VisionWorker.start(cam, { wasm: wasmBase(), handModel: HAND_MODEL, handOptions: HAND_OPTIONS });
      vw.onHand = (r) => {
        hand.process(r.hands ?? []);
        hand.ms = r.handMs;
      };
      hand.remote = vw.hand;
      look.worker = vw;
      setStatus('Hand tracking ready · look with the mouse.');
      return;
    } catch (err) {
      console.warn('Vision worker unavailable, hand tracking on the main thread', err);
    }
    try {
      await hand.start(cam);
      setStatus('Hand tracking ready · look with the mouse.');
    } catch (err) {
      console.warn('Hand tracking failed, casting with keys only', err);
      setStatus('No hand tracking — mouse and keys 1–9.');
    }
  });
} else look.status = 'Webcam off (?look=mouse) — cast with keys 1–9.';

/** Hand detection: the worker takes each new camera frame; on the main thread, up to 30 times a second. */
function updateVision(now) {
  if (look.worker) {
    look.worker.pump(now);
    return;
  }
  if (hand.ready && vclock.next(now)) hand.detect(now);
}
function updateLook() {
  setHint(mouse.locked ? '' : 'Click to look around with the mouse');
}

// ------------------------------------------------------------------ menus and game state
const hud = new Hud();
hud.show(false);
var menus = new Menus({
  onStart: () => {
    sfx.unlock();
    sfx.play('chime');
    game.state = 'play';
    menus.hide();
    hud.show(true);
    renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
  },
  onResume: resume,
  onRebuild: () => {
    rebuild();
    resume();
  },
  onSettings: applySettings,
}, settings);
menus.showStart(look.status);

// ------------------------------------------------------------------ the realistic look, as it arrives
menus.setLoading(assets.progress);
function upgradeSurfaces() {
  upgradeBuildingMaterials(assets, textures);
  upgradeGround(terrain.mesh.material, assets);
}
assets.essentials.then(() =>
  runEach([
    ['sky', () => applySky(scene, renderer, assets.sky, SUN_DIR, world)],
    ['surfaces', upgradeSurfaces],
    ['loading', () => menus.setLoading(assets.progress)], // last, and always: it unlocks Begin
  ]),
);
assets.all.then(() =>
  runEach([
    ['surfaces', upgradeSurfaces], // the rest of the building sets, and mud and rock on the ground
    ['rocks', () => world.rockMaterial && applySurface(world.rockMaterial, assets.tex('rock'), { scale: 0.35 })],
    ['mountains', () => upgradeMountains(world.mountains, assets)],
    ['shards', () => applySurface(shatter.inner, assets.tex('innerStone'), { scale: 0.8, objectSpace: true })],
    ['creatures', () => upgradeCreatureMaterials(assets, textures)],
    ['people', () => (cast.assets = assets)], // people spawned from now on wear models; those already out keep their bodies
    ['loading', () => menus.setLoading(assets.progress)],
    ['trees', async () => {
      const { buildTreeVariants } = await import('./trees.js'); // ~4 MB of bark and leaf art, so only now
      upgradeForest(world.forest, () => buildTreeVariants({ detail: view.quality.treeDetail }), { budget: quality === 'high' ? 300 : 120 });
    }],
  ]),
);

function pause() {
  if (game.state !== 'play') return;
  dropCharge();
  game.state = 'pause';
  document.exitPointerLock?.();
  menus.showPause({ ...stats, destroyed: village.destroyed(), rubble: village.rubble() });
}
function resume() {
  sfx.unlock();
  game.state = 'play';
  game.last = performance.now();
  menus.hide();
  renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' && e.code !== 'KeyP') return;
  if (game.state === 'play') pause();
  else if (game.state === 'pause' && menus.page === 'pause') resume();
});
// Esc while the mouse is captured only releases it in most browsers: treat that as pause too
let wasLocked = false;
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (wasLocked && !locked && game.state === 'play') pause();
  wasLocked = locked;
});
window.addEventListener('blur', () => pause());

/** Rebuild Millbrook: every building back, villagers home, raiders gone, wave 1 again. */
function rebuild() {
  spells.clear();
  projectiles.clear();
  fire.clear();
  cast.clear();
  props.clear();
  fx.clear();
  village.rebuild();
  props.populate(propLayout(village, heightAt));
  spawnVillagers();
  blasts.length = 0;
  stats.reset();
  newDirector();
  vitals.revive();
  player.respawn();
  death.t = -1;
  hud.setFade(0);
}

// ------------------------------------------------------------------ F3: performance overlay
const fstats = new FrameStats();
const perf = { el: document.getElementById('perf'), physicsMs: 0, awake: 0, peakAwake: 0, shown: 0 };
window.addEventListener('keydown', (e) => {
  if (e.code === 'F3') {
    e.preventDefault();
    perf.el.hidden = !perf.el.hidden;
  }
});
function countAwake() {
  let n = 0;
  physics.world.bodies.forEach((b) => {
    if (b.isDynamic() && !b.isSleeping()) n++;
  });
  return n;
}
function updatePerf(dtMs, now) {
  fstats.push(dtMs);
  if (perf.el.hidden || now - perf.shown < 250) return;
  perf.shown = now;
  perf.awake = countAwake();
  perf.peakAwake = Math.max(perf.peakAwake, perf.awake);
  const ms = (x) => (x != null ? x.toFixed(1) + ' ms' : 'off');
  perf.el.textContent =
    `${fstats.fps.toFixed(0)} fps · p95 ${fstats.p95.toFixed(1)} ms\n` +
    `physics ${perf.physicsMs.toFixed(1)} ms · awake bodies ${perf.awake} (peak ${perf.peakAwake})\n` +
    `people ${cast.list.length} · ragdolls ${cast.ragdolls.length} · props ${props.list.length} · burning ${fire.burning.length}\n` +
    `hand ${hand.ready ? ms(hand.ms) : 'off'}${look.worker ? ' (worker)' : ''} · quality ${quality}`;
}

// ------------------------------------------------------------------ camera: head-bob and landing dip
const bob = { dip: 0, dipV: 0, air: 0, wasGrounded: true, fall: 0 };
function placeCamera(dt) {
  player.updateEye(physics.alpha);
  camera.position.copy(player.eye);
  // landing: the view dips with how hard we came down, then springs back
  if (!player.grounded) bob.fall = Math.max(bob.fall, -player.vel.y);
  if (player.grounded && !bob.wasGrounded) {
    bob.dipV -= Math.min(2.2, bob.fall * 0.18);
    bob.fall = 0;
  }
  bob.wasGrounded = player.grounded;
  bob.dipV += (-bob.dip * 120 - bob.dipV * 14) * dt;
  bob.dip += bob.dipV * dt;
  camera.position.y += bob.dip;
  if (settings.headBob && player.grounded) {
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const k = Math.min(1, speed / 4.5);
    const ph = (player.walked / 1.7) * Math.PI * 2;
    camera.position.y += Math.abs(Math.sin(ph)) * 0.05 * k - 0.025 * k;
    _right.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    camera.position.addScaledVector(_right, Math.sin(ph) * 0.02 * k);
  }
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
  const shake = fx.shakeAmt * 0.04;
  if (shake > 0) {
    camera.rotation.x += (Math.random() - 0.5) * shake;
    camera.rotation.y += (Math.random() - 0.5) * shake;
  }
}

// the enemy the aim assist would pick, marked with the lock ring
const _proj = new THREE.Vector3();
function lockInfo() {
  if (!spells.assist || game.state !== 'play') return null;
  camera.getWorldDirection(_fwd);
  const t = pickAimTarget(camera.position, _fwd, cast.living('raider'), 4, 90);
  if (!t) return null;
  _proj.copy(t.aimPoint).project(camera);
  if (_proj.z > 1) return null;
  return { x: (_proj.x * 0.5 + 0.5) * window.innerWidth, y: (-_proj.y * 0.5 + 0.5) * window.innerHeight, hp: t.hp / t.maxHp };
}

// ------------------------------------------------------------------ the frame
function simulate(dt) {
  clock.time += dt;
  const p0 = performance.now();
  physics.step(dt);
  perf.physicsMs = perf.physicsMs * 0.9 + (performance.now() - p0) * 0.1;
  vitals.update(dt);
  updateDeath(dt);
  updateCharge(dt);
  tickShaders(dt);
  spells.update(dt);
  props.update(dt);
  fire.update(dt);
  projectiles.update(dt);
  cast.update(dt, physics.alpha);
  for (const kind of director.update(dt, cast.living('raider').length)) spawnRaider(kind);
  while (blasts.length && clock.time - blasts[0].t > 3) blasts.shift();
  village.update(dt, fx);
  shatter.update(dt);
  updateDebris();
  fx.update(dt);
}

const game = {
  state: 'menu', view, scene, camera, physics, player, vitals, stats, keys, mouse, hand, look, village, buildings,
  cast, props, fire, spells, projectiles, fx, sfx, hud, menus, clock, perf, settings, charger, held, orb, rebuild, castSpell, shatter, world, assets,
  get director() { return director; },
  last: performance.now(),
  frame() {
    const now = performance.now();
    const dtMs = now - game.last;
    const dt = Math.min(dtMs / 1000, 0.1);
    game.last = now;
    updatePerf(dtMs, now);
    updateVision(now);
    if (game.state === 'play') {
      updateLook();
      simulate(dt);
    } else {
      village.update(0, null);
    }
    terrain.update(dt);
    world.update(dt);
    placeCamera(game.state === 'play' ? dt : 0);
    sfx.setListener(camera.position, player.yaw);
    sun.target.position.copy(player.cur);
    sun.position.copy(player.cur).add(SUN_OFFSET);
    if (game.state !== 'menu') {
      hud.update({
        dt: game.state === 'play' ? dt : 0, vitals, spells, director, stats, village, yaw: player.yaw, playerPos: player.cur,
        raiders: cast.living('raider'), charger, lock: lockInfo(), hand: hand.state,
      });
    }
    view.render(dt);
  },
};
shatter.cache.busy = () => game.state === 'play'; // menus up: fracture freely, a stutter is unseen
renderer.setAnimationLoop(game.frame);
window.game = game;
