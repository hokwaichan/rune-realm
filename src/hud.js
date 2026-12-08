// The heads-up display, laid out as in the design mockup:
//   top left: wave and stats · top center: compass with raider markers
//   center: crosshair with charge ring, target lock ring with health bar
//   bottom left: health and mana · bottom center: four spell slots · bottom right: the magic hand
import { SPELLS, SPELL_ORDER, POSE_SPELL, PLAYER, TWO_HAND_POSES, stageOf, drainRate } from './rules.js';
import { POSES, syntheticHand, syntheticHands } from './hand.js';
import { MagicHand, POSE_COLORS, handFrame } from './handfx.js';

const DEG = 180 / Math.PI;

/** Compass heading in degrees (0 = north = -z, 90 = east = +x) for a view yaw in radians. */
export function headingOf(yaw) {
  return (((-yaw * DEG) % 360) + 360) % 360;
}

/** Compass bearing in degrees of a point dx, dz away. */
export function bearingOf(dx, dz) {
  return ((Math.atan2(dx, -dz) * DEG) + 360) % 360;
}

/** Signed difference a - b wrapped into -180..180. */
export function relAngle(a, b) {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

export function clock(secs) {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const el = (tag, cls, parent, html = '') => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
};

const RING = 2 * Math.PI * 17;

/** The crosshair ring while charging: it fills once per stage, with a tick lit per stage reached. */
export function chargeRing(c) {
  const stage = stageOf(c);
  const frac = stage >= 4 ? 1 : c - Math.floor(c);
  return { stage, frac, ticks: [0, 1, 2, 3].map((i) => i < stage) };
}

/** The share of the mana bar the next second of charging would use. */
export function drainPreview(c, mana) {
  return Math.min(mana, drainRate(c)) / 100;
}

/** Restart a one-shot CSS animation class. */
function flashClass(e, cls) {
  e.classList.remove(cls);
  void e.offsetWidth;
  e.classList.add(cls);
}

/** The spell bar: one slot per spell, in key order. */
export function slotSpecs() {
  return SPELL_ORDER.map((spell) => {
    const S = SPELLS[spell];
    return { spell, key: S.key, icon: POSES[S.pose].icon, label: S.label, cost: S.cost, color: S.color };
  });
}

/** What the tracker sees and what it would cast: "🤘 Horns → Black Hole", "✌️ V sign → nothing". */
export function signText(pose, spell) {
  const P = POSES[pose];
  if (!P || pose === 'none') return '';
  return `${P.icon} ${P.name} → ${spell ? SPELLS[spell].label : 'nothing'}`;
}

export class Hud {
  constructor() {
    const root = el('div', '', document.body);
    root.id = 'hud';
    this.root = root;

    this.statsEl = el('div', 'hud-panel hud-tl', root);
    this.compass = el('canvas', 'hud-tc', root);
    this.compass.width = 440;
    this.compass.height = 46;

    this.cross = el('div', 'hud-cross', root, `<svg viewBox="-24 -24 48 48" width="48" height="48">
      <circle class="ring-bg" r="17" />
      <circle class="ring" r="17" stroke-dasharray="${RING}" stroke-dashoffset="${RING}" transform="rotate(-90)" />
      <circle class="dot" r="2.2" />
      <g class="ticks">${[0, 90, 180, 270].map((a) => `<line class="tick" x1="0" y1="-20" x2="0" y2="-23.5" transform="rotate(${a})" />`).join('')}</g></svg>`);
    this.ring = this.cross.querySelector('.ring');
    this.ticks = [...this.cross.querySelectorAll('.tick')];
    this.lock = el('div', 'hud-lock', root, '<div class="lock-ring"></div><div class="lock-hp"><i></i></div>');
    this.lockHp = this.lock.querySelector('i');

    const bars = el('div', 'hud-bars hud-bl', root);
    this.hpBar = el('div', 'bar hp', bars, '<i></i><b></b><span>Health</span>');
    this.mpBar = el('div', 'bar mp', bars, '<i></i><b></b><u></u><span>Mana</span>');

    this.slotsEl = el('div', 'hud-slots', root);
    this.slots = {};
    for (const S of slotSpecs()) {
      const s = el('div', 'slot', this.slotsEl, `<div class="cd"></div><div class="icon">${S.icon}</div>
        <div class="key">${S.key}</div><div class="name">${S.label}</div><div class="cost">${S.cost}</div>`);
      s.style.setProperty('--c', S.color);
      s.dataset.spell = S.spell;
      this.slots[S.spell] = { el: s, cd: s.querySelector('.cd') };
    }
    this.readout = el('div', 'hud-sign', root); // the sign the webcam sees, so a misread is easy to spot

    this.handCanvas = el('canvas', 'hud-hand', root);
    this.handCanvas.width = 340;
    this.handCanvas.height = 340;
    this.hctx = this.handCanvas.getContext('2d');
    this.magic = new MagicHand();
    this.magic2 = new MagicHand(); // the other hand, when both are in view
    this.fakePose = null; // keyboard cast: show a drawn hand in that pose for a moment
    this.fakeT = 0;

    this.banner = el('div', 'hud-banner', root, '<h1></h1><p></p>');
    this.vignette = el('div', 'hud-vignette', root);
    this.frost = el('div', 'hud-frost', root);
    this.fade = el('div', 'hud-fade', root, '<p></p>');
    this.hurtAmt = 0;
    this.bannerT = 0;
    this.statsShown = 0;
  }

  show(on) {
    this.root.hidden = !on;
  }

  /** Big centered title that fades out ("Wave 3"). */
  announce(title, sub = '') {
    this.banner.querySelector('h1').textContent = title;
    this.banner.querySelector('p').textContent = sub;
    this.banner.classList.remove('on');
    void this.banner.offsetWidth; // restart the CSS animation
    this.banner.classList.add('on');
  }

  hurt(amount) {
    this.hurtAmt = Math.min(1, this.hurtAmt + amount / 30);
  }

  /** Show the keyboard spell as a drawn hand pose for a moment. */
  keyCast(spell) {
    this.fakePose = SPELLS[spell].pose;
    this.fakeT = 0.9;
  }

  castBurst(spell) {
    this.magic.castBurst(SPELLS[spell].color, this.handCanvas.width * 0.42, 0);
  }

  setFade(alpha, text = '') {
    this.fade.style.opacity = alpha;
    this.fade.style.pointerEvents = alpha > 0.5 ? 'auto' : 'none';
    this.fade.querySelector('p').textContent = text;
  }

  /** Not enough mana or still cooling down: the spell's slot shakes red. */
  denied(spell) {
    flashClass(this.slots[spell].el, 'denied');
  }

  /** A new charge stage: the crosshair ring pulses. */
  stageUp() {
    flashClass(this.cross, 'pulse');
  }

  /** Mana ran dry and the charge fired by itself. */
  overload() {
    flashClass(this.cross, 'overload');
    flashClass(this.mpBar, 'overload');
  }

  /**
   * @param g  { dt, vitals, spells, director, stats, village, yaw, playerPos, raiders,
   *            charger, lock: {x,y,hp} | null, hand: {visible, lm, pose, aspect} }
   */
  update(g) {
    const { dt, vitals } = g;
    // bars
    this.hpBar.style.setProperty('--v', vitals.health / 100);
    this.mpBar.style.setProperty('--v', vitals.mana / PLAYER.mana);
    this.hpBar.classList.toggle('low', vitals.health < 30);

    // spell slots
    for (const k of SPELL_ORDER) {
      const S = SPELLS[k];
      const s = this.slots[k];
      s.cd.style.transform = `scaleY(${Math.min(1, g.spells.cooldowns[k] / S.cooldown)})`;
      s.el.classList.toggle('dim', vitals.mana < Math.max(S.cost, S.minMana ?? 0));
      s.el.classList.toggle('active', g.charger.spell === k);
    }

    const h = g.hand;
    const text = h && h.visible ? signText(h.pose, POSE_SPELL[h.pose] ?? null) : '';
    if (text !== this.readoutText) {
      this.readoutText = text;
      this.readout.textContent = text;
    }

    // crosshair charge ring: fills once per stage, a tick per stage, thicker as it grows
    const ch = g.charger;
    const ring = ch.spell ? chargeRing(ch.c) : null;
    const color = ch.spell ? SPELLS[ch.spell].color : '#fff';
    this.ring.style.strokeDashoffset = RING * (1 - (ring ? ring.frac : 0));
    this.ring.style.stroke = color;
    this.ring.style.strokeWidth = ring ? 2.6 + ring.stage * 0.7 : 3;
    this.cross.classList.toggle('charging', !!ring);
    this.cross.style.color = color;
    this.ticks.forEach((t, i) => t.classList.toggle('on', !!ring && ring.ticks[i]));
    this.mpBar.style.setProperty('--d', ring ? drainPreview(ch.c, vitals.mana) : 0);

    // target lock
    if (g.lock) {
      this.lock.style.display = 'block';
      this.lock.style.transform = `translate(${g.lock.x}px, ${g.lock.y}px)`;
      this.lockHp.style.transform = `scaleX(${Math.max(0, g.lock.hp)})`;
    } else this.lock.style.display = 'none';

    // damage vignette and frost
    this.hurtAmt = Math.max(0, this.hurtAmt - dt * 0.8);
    this.vignette.style.opacity = Math.max(this.hurtAmt, vitals.health < 30 ? 0.35 + 0.15 * Math.sin(performance.now() / 180) : 0);
    this.frost.style.opacity = vitals.chilled > 0 ? Math.min(1, vitals.chilled) * 0.8 : 0;

    this.drawCompass(g);
    this.drawHand(g);
    this.statsShown -= dt;
    if (this.statsShown <= 0) {
      this.statsShown = 0.25;
      this.drawStats(g);
    }
  }

  drawStats(g) {
    const d = g.director;
    const st = g.stats;
    const head = d.state === 'calm'
      ? (d.wave === 0 ? `First wave in <b>${clock(d.countdown)}</b>` : `Wave ${d.wave} cleared · next in <b>${clock(d.countdown)}</b>`)
      : `<b>Wave ${d.wave}</b> · ${g.raiders.length} raiders left`;
    this.statsEl.innerHTML = `<div class="wave">${head}</div>
      <div class="row"><span>Raiders defeated</span><b>${st.defeated}</b></div>
      <div class="row"><span>Buildings destroyed</span><b>${g.village.destroyed()}</b></div>
      <div class="row"><span>Rubble made</span><b>${g.village.rubble()}</b></div>
      <div class="row"><span>Villagers lost</span><b>${st.villagersLost}</b></div>
      <div class="row best"><span>Best wave</span><b>${st.best}</b></div>`;
  }

  drawCompass(g) {
    const c = this.compass.getContext('2d');
    const W = this.compass.width;
    const H = this.compass.height;
    c.clearRect(0, 0, W, H);
    const grad = c.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, 'rgba(24,16,8,0)');
    grad.addColorStop(0.15, 'rgba(24,16,8,0.55)');
    grad.addColorStop(0.85, 'rgba(24,16,8,0.55)');
    grad.addColorStop(1, 'rgba(24,16,8,0)');
    c.fillStyle = grad;
    c.fillRect(0, 8, W, H - 16);
    const heading = headingOf(g.yaw);
    const span = 150; // degrees across the strip
    const xOf = (deg) => W / 2 + (relAngle(deg, heading) / span) * W;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let a = 0; a < 360; a += 15) {
      const r = relAngle(a, heading);
      if (Math.abs(r) > span / 2) continue;
      const x = xOf(a);
      const card = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a];
      const fadeK = 1 - Math.abs(r) / (span / 2);
      if (card) {
        c.fillStyle = `rgba(246,232,200,${0.3 + 0.7 * fadeK})`;
        c.font = '600 15px Georgia, serif';
        c.fillText(card, x, H / 2);
      } else {
        c.strokeStyle = `rgba(246,232,200,${0.2 + 0.5 * fadeK})`;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(x, H / 2 - (a % 45 ? 4 : 7));
        c.lineTo(x, H / 2 + (a % 45 ? 4 : 7));
        c.stroke();
      }
    }
    // raider markers: the six nearest
    const p = g.playerPos;
    const near = g.raiders
      .map((r) => ({ r, d: Math.hypot(r.pos.x - p.x, r.pos.z - p.z) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 6);
    for (const { r, d } of near) {
      const b = bearingOf(r.pos.x - p.x, r.pos.z - p.z);
      const rel = relAngle(b, heading);
      const x = Math.abs(rel) > span / 2 ? (rel < 0 ? 10 : W - 10) : xOf(b);
      const s = d < 25 ? 7 : 5;
      c.fillStyle = d < 25 ? '#ff5a3d' : 'rgba(255,120,80,0.75)';
      c.beginPath();
      c.moveTo(x, H - 4);
      c.lineTo(x - s, H - 4 - s * 1.3);
      c.lineTo(x + s, H - 4 - s * 1.3);
      c.fill();
    }
    // the center notch
    c.fillStyle = '#ffd98a';
    c.beginPath();
    c.moveTo(W / 2, 12);
    c.lineTo(W / 2 - 5, 4);
    c.lineTo(W / 2 + 5, 4);
    c.fill();
  }

  drawHand(g) {
    const h = g.hand;
    this.fakeT = Math.max(0, this.fakeT - g.dt);
    const real = h && h.visible && h.lm;
    // no tracked hand: a relaxed drawn hand, which takes the spell's pose for a moment on a key cast
    const fake = !real && this.fakeT > 0 && this.fakePose;
    const pose = real ? h.pose : fake ? this.fakePose : 'none';
    let lm;
    let other = null;
    let aspect = 1;
    if (real) {
      lm = h.lm;
      aspect = h.aspect;
      other = h.hands?.find((x) => x.lm !== h.lm)?.lm ?? null;
    } else if (fake && TWO_HAND_POSES.has(fake)) [lm, other] = syntheticHands(fake);
    else lm = syntheticHand(fake || 'palm');
    const frame = other ? handFrame([lm, other], aspect) : null;
    const ch = g.charger;
    const charging = !!ch.spell;
    const color = charging ? SPELLS[ch.spell].color : POSE_COLORS[pose];
    const at = { aspect, anchor: 'palm', x: this.handCanvas.width * 0.5, y: this.handCanvas.height * 0.62, frame };
    const charge = charging ? Math.max(0.08, Math.min(1, ch.c / 3)) : 0;
    this.magic.update(g.dt, { ...at, visible: !!lm, lm, pose, charge, chargeColor: color });
    // the other hand glows with the sign when it is part of a two-hand sign; otherwise it rests
    const both = TWO_HAND_POSES.has(pose);
    this.magic2.update(g.dt, { ...at, visible: !!other, lm: other, pose: both ? pose : 'none', charge: both ? charge : 0,
      chargeColor: both ? color : POSE_COLORS.none, fx: false });
    const c = this.hctx;
    c.clearRect(0, 0, this.handCanvas.width, this.handCanvas.height);
    if (this.magic2.alpha > 0.02) this.magic2.draw(c);
    this.magic.draw(c);
  }
}
