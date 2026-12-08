// A photographed sky (Poly Haven HDRI) as the background and the scene's image-based light, turned so its
// sun sits where the game's sun casts shadows from, with the fog taking the sky's horizon colour.
import * as THREE from 'three';

const value = (data, i) => (data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]);

/**
 * Azimuth of the brightest texel in the upper half of an equirect image, in three.js's equirect convention
 * (u = atan(z, x) / 2π + 0.5, so the angle is atan2(z, x) of the sun's direction). Row 0 is the image top.
 */
export function sunAzimuthFromEquirect(data, width, height, channels = 4) {
  let best = -1;
  let col = 0;
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const l = value(data, i) + value(data, i + 1) + value(data, i + 2);
      if (l > best) {
        best = l;
        col = x;
      }
    }
  }
  const u = (col + 0.5) / width;
  return (u - 0.5) * Math.PI * 2;
}

/** Mean colour of the rows between 48% and 52% of the height (the horizon). */
export function horizonColor(data, width, height, channels = 4) {
  const c = new THREE.Color(0, 0, 0);
  let n = 0;
  for (let y = Math.floor(height * 0.48); y <= Math.floor(height * 0.52); y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      c.r += value(data, i);
      c.g += value(data, i + 1);
      c.b += value(data, i + 2);
      n++;
    }
  }
  return n ? c.multiplyScalar(1 / n) : c;
}

/**
 * Use `hdr` (an equirect DataTexture) as background and environment light. Returns false and changes
 * nothing when `hdr` is null (the drawn sky stays).
 */
export function applySky(scene, renderer, hdr, sunDir, world, { environment = 0.8, background = 0.55 } = {}) {
  if (!hdr || !hdr.image?.data) return false;
  const { data, width, height } = hdr.image;
  const ch = data.length / (width * height);
  // rotating about y by θ lowers a direction's atan2(z, x) by θ
  const rot = sunAzimuthFromEquirect(data, width, height, ch) - Math.atan2(sunDir.z, sunDir.x);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = hdr;
  scene.backgroundIntensity = background;
  scene.backgroundRotation.set(0, rot, 0);
  scene.environmentRotation.set(0, rot, 0);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const old = scene.environment;
  scene.environment = pmrem.fromEquirectangular(hdr).texture;
  pmrem.dispose();
  if (old && old !== scene.environment) old.dispose();
  scene.environmentIntensity = environment;
  if (world?.sky) world.sky.visible = false;
  if (scene.fog) scene.fog.color.copy(horizonColor(data, width, height, ch)).multiplyScalar(background);
  return true;
}
