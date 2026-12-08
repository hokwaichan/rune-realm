import { it, expect } from 'vitest';
import { pickFiles, pickHdri } from '../scripts/fetch-polyhaven.mjs';

const f = (name, size) => ({ url: `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/x/${name}`, size, md5: 'm' });
const fixture = {
  Diffuse: { '1k': { jpg: f('x_diff_1k.jpg', 100), png: f('x_diff_1k.png', 900) }, '2k': { jpg: f('x_diff_2k.jpg', 400) } },
  nor_gl: { '1k': { jpg: f('x_nor_gl_1k.jpg', 120) } },
  Rough: { '1k': { jpg: f('x_rough_1k.jpg', 50) } },
  arm: { '1k': { jpg: f('x_arm_1k.jpg', 70) } },
};

it('pickFiles takes the jpg diffuse, GL normal and roughness at the asked resolution', () => {
  const p = pickFiles(fixture, '1k');
  expect(p.diff.url).toContain('x_diff_1k.jpg');
  expect(p.nor.url).toContain('x_nor_gl_1k.jpg');
  expect(p.rough.url).toContain('x_rough_1k.jpg');
  expect(p.diff.size).toBe(100);
});

it('pickFiles returns null for maps that are missing at that resolution', () => {
  const { Rough, ...noRough } = fixture;
  const p = pickFiles(noRough, '1k');
  expect(p.rough).toBeNull();
  const q = pickFiles(fixture, '2k');
  expect(q.diff.url).toContain('2k');
  expect(q.nor).toBeNull();
});

it('pickHdri takes the .hdr file at the asked resolution', () => {
  const h = pickHdri({ hdri: { '2k': { hdr: f('sky_2k.hdr', 6e6), exr: f('sky_2k.exr', 9e6) } } }, '2k');
  expect(h.url).toContain('sky_2k.hdr');
  expect(pickHdri({ hdri: {} }, '2k')).toBeNull();
});
