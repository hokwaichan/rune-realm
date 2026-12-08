// Fire: wooden building pieces catch, burn for about 8 seconds, then crumble and fall.
// Fire does not spread from piece to piece; it only starts where a spell or a torch lands.
import * as THREE from 'three';

export const FIRE_RULES = { burn: 8, maxBurning: 48, flammable: new Set(['timber', 'door', 'furniture', 'cloth']) };
const rand = (a, b) => a + Math.random() * (b - a);
const CHAR = new THREE.MeshStandardMaterial({ color: 0x1c1612, roughness: 1 });

export class Fire {
  /**
   * @param o.onBurn    (point, radius) => void each 0.25 s per burning piece (hurts what stands in it)
   */
  constructor({ fx = null, sfx = null, onBurn = null } = {}) {
    this.fx = fx;
    this.sfx = sfx;
    this.onBurn = onBurn;
    this.burning = [];
    this.burnt = new WeakMap(); // building → Set of piece ids that already burned
  }

  /** Is this piece already alight or burnt out? */
  done(b, id) {
    return this.burnt.get(b)?.has(id) || this.burning.some((e) => e.b === b && e.id === id);
  }

  /**
   * Set wooden pieces of a building alight within `radius` of a world point.
   * Returns how many caught.
   */
  ignite(b, point, radius = 2) {
    if (!b || b.kind === 'wall' || b.kind === 'keep') return 0; // the fortress is stone
    const local = point.clone().applyMatrix4(b.inverse);
    let n = 0;
    // nearest first, so a small fire starts where the hit was
    const cands = [];
    for (const part of b.parts.values()) {
      const p = part.piece;
      if (!FIRE_RULES.flammable.has(p.kind) || part.gone || part.fade >= 0) continue;
      const d = boxDistance(local, p);
      if (d <= radius) cands.push([d, part]);
    }
    cands.sort((a, c) => a[0] - c[0]);
    for (const [, part] of cands) {
      if (this.burning.length >= FIRE_RULES.maxBurning) break;
      if (this.done(b, part.piece.id)) continue;
      this.burning.push({ b, id: part.piece.id, t: 0, dur: FIRE_RULES.burn * rand(0.85, 1.15), emit: rand(0, 0.1), hurt: rand(0, 0.25) });
      n++;
      if (n >= 6) break; // one hit lights a handful of pieces
    }
    if (n) this.sfx?.play('ignite', point);
    return n;
  }

  update(dt) {
    const at = new THREE.Vector3();
    this.burning = this.burning.filter((e) => {
      const part = e.b.parts.get(e.id);
      if (!part || part.gone || part.fade >= 0) return false;
      e.t += dt;
      e.b.piecePosition(e.id, at);
      const k = Math.min(1, e.t / 1.2) * (e.t > e.dur - 1.5 ? Math.max(0.2, (e.dur - e.t) / 1.5) : 1); // grow, then die down
      e.emit -= dt;
      if (e.emit <= 0 && this.fx) {
        e.emit = 0.07;
        this.fx.burst({ pos: at, count: Math.ceil(3 * k), color: ['#ffd27a', '#ff8a3d', '#ff5a1f', '#ffb347'], speed: [0.3, 1.4], upward: true,
          size: [0.35, 0.8], life: [0.35, 0.8], gravity: -3.5, drag: 1.2, intensity: 2.4, jitter: 0.35 });
        if (Math.random() < 0.35) {
          this.fx.smoke({ pos: at.clone().setY(at.y + 0.5), count: 1, color: ['#2b2622', '#3d342d'], speed: [0.4, 1], upward: true,
            size: [0.9, 1.7], life: [2, 3.2], gravity: -1.6, drag: 0.8, opacity: 0.5, jitter: 0.3 });
        }
      }
      e.hurt -= dt;
      if (e.hurt <= 0) {
        e.hurt = 0.25;
        this.onBurn?.(at.clone(), 1.4);
      }
      if (e.t >= e.dur) {
        // burnt through: it chars, gives way and falls; whatever it held up sags
        let set = this.burnt.get(e.b);
        if (!set) this.burnt.set(e.b, (set = new Set()));
        set.add(e.id);
        if (!part.active) {
          e.b.activate(e.id);
          e.b.checkSag();
          e.b.rebuildStatic();
          e.b.settling = 4;
        }
        if (part.mesh) part.mesh.material = CHAR;
        this.fx?.smoke({ pos: at, count: 6, color: ['#2b2622', '#1e1a18'], speed: [0.5, 2], upward: true, size: [1, 2], life: [1.5, 2.5], gravity: -1, drag: 1, opacity: 0.6 });
        return false;
      }
      return true;
    });
  }

  /** Put out burning pieces within `radius` of a world point (water). They can catch again. Returns how many. */
  extinguish(point, radius) {
    const at = new THREE.Vector3();
    const before = this.burning.length;
    this.burning = this.burning.filter((e) => {
      if (e.b.piecePosition(e.id, at).distanceTo(point) > radius) return true;
      this.fx?.smoke({ pos: at.clone(), count: 3, color: ['#e8eef0', '#c8d2d6'], speed: [0.5, 1.6], upward: true,
        size: [0.8, 1.6], life: [0.8, 1.4], gravity: -1.4, drag: 1, opacity: 0.45, jitter: 0.3 });
      return false;
    });
    return before - this.burning.length;
  }

  clear() {
    this.burning = [];
    this.burnt = new WeakMap();
  }
}

function boxDistance(p, q) {
  const dx = Math.max(q.min[0] - p.x, 0, p.x - q.max[0]);
  const dy = Math.max(q.min[1] - p.y, 0, p.y - q.max[1]);
  const dz = Math.max(q.min[2] - p.z, 0, p.z - q.max[2]);
  return Math.hypot(dx, dy, dz);
}
