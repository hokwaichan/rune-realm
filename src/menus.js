// Parchment-and-ink menus: start, pause (with Rebuild Millbrook) and settings.
import { SPELLS, SPELL_ORDER } from './rules.js';
import { POSES } from './hand.js';
const SETTINGS_KEY = 'runeRealm.settings';
const SETTINGS_VERSION = 3; // 3: head look removed (2: gentler head turning)

export const DEFAULT_SETTINGS = {
  volume: 0.8,
  aimAssist: true,
  cameraPreview: false,
  headBob: true,
  settingsVersion: SETTINGS_VERSION,
};

export function loadSettings(storage = globalThis.localStorage ?? null) {
  try {
    const saved = JSON.parse(storage?.getItem(SETTINGS_KEY) || '{}');
    // head look and eye look were removed: forget their settings
    for (const k of ['turnSpeed', 'deadZone', 'invertYaw', 'invertPitch', 'eyeLook', 'invertEye']) delete saved[k];
    return { ...DEFAULT_SETTINGS, ...saved, settingsVersion: SETTINGS_VERSION };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s, storage = globalThis.localStorage ?? null) {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // not kept between visits
  }
}

const CONTROLS = [
  ['↑ ↓ ← →', 'walk'],
  ['Space', 'jump'],
  ['Shift', 'sprint'],
  // one row per spell: its hand sign (🤲 and 🔺 take both hands) or its key
  ...SPELL_ORDER.map((k) => [`${POSES[SPELLS[k].pose].icon} or ${SPELLS[k].key}`, SPELLS[k].label]),
  ['Mouse', 'look around'],
  ['Esc or P', 'pause'],
];

/** How far loading is, 0..1: the essentials first, then everything. */
function loadingFraction(p) {
  if (!p || !p.total) return 1;
  if (p.essentialDone < p.essentialTotal) return p.essentialTotal ? p.essentialDone / p.essentialTotal : 1;
  return p.done / p.total;
}

/** The start screen's loading line ('' once everything is in). */
export function loadingLabel(p) {
  if (!p || !p.total || p.done >= p.total) return '';
  const pct = Math.round(loadingFraction(p) * 100);
  return p.essentialDone < p.essentialTotal ? `Loading the valley… ${pct}%` : `Ready — more detail arriving… ${pct}%`;
}

export class Menus {
  /**
   * @param h.onStart, h.onResume, h.onRebuild   button handlers
   * @param h.onSettings  (settings) => void whenever a setting changes
   */
  constructor(h, settings) {
    this.h = h;
    this.settings = settings;
    this.root = document.createElement('div');
    this.root.id = 'menus';
    document.body.appendChild(this.root);
    this.page = null;
    this.back = null;
  }

  get open() {
    return !!this.page;
  }

  hide() {
    this.root.innerHTML = '';
    this.root.classList.remove('on');
    this.page = null;
  }

  card(html) {
    this.root.innerHTML = `<div class="parchment menu-card">${html}</div>`;
    this.root.classList.add('on');
    return this.root.firstElementChild;
  }

  button(card, sel, fn) {
    card.querySelector(sel)?.addEventListener('click', (e) => {
      e.stopPropagation();
      fn();
    });
  }

  showStart(status) {
    this.page = 'start';
    const rows = CONTROLS.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
    const c = this.card(`
      <div class="crest">✦</div>
      <h1>Rune Realm</h1>
      <h2>The Siege of Millbrook</h2>
      <div class="loading" hidden><div class="calib-bar"><i></i></div><span></span></div>
      <p class="lede">Raiders pour from the fortress across the river. Hold the village with the four runes of your hand.
        Everything is breakable — the villagers too, so mind your aim.</p>
      <table class="controls">${rows}</table>
      <p class="status">${status}</p>
      <div class="buttons">
        <button class="seal" data-a="start">Begin</button>
        <button data-a="settings">Settings</button>
      </div>`);
    this.button(c, '[data-a=start]', () => this.h.onStart());
    this.button(c, '[data-a=settings]', () => this.showSettings(() => this.showStart(status)));
    this.renderLoading();
  }

  /** Loading progress (assets.js): a bar under the title; Begin waits for the essentials. */
  setLoading(p) {
    this.loading = p ? { ...p } : null;
    this.renderLoading();
  }

  renderLoading() {
    if (this.page !== 'start') return;
    const p = this.loading;
    const box = this.root.querySelector('.loading');
    const label = loadingLabel(p);
    if (box) {
      box.hidden = !label;
      box.querySelector('span').textContent = label;
      box.querySelector('i').style.transform = `scaleX(${loadingFraction(p)})`;
    }
    const begin = this.root.querySelector('[data-a=start]');
    if (begin) {
      const ready = !p || p.essentialDone >= p.essentialTotal;
      begin.disabled = !ready;
      begin.textContent = ready ? 'Begin' : 'Loading…';
    }
  }

  setStatus(text) {
    const s = this.root.querySelector('.status');
    if (s) s.textContent = text;
  }

  showPause(stats) {
    this.page = 'pause';
    const c = this.card(`
      <h1>Paused</h1>
      <div class="stat-grid">
        <div><b>${stats.wave}</b><span>wave reached</span></div>
        <div><b>${stats.defeated}</b><span>raiders defeated</span></div>
        <div><b>${stats.destroyed}</b><span>buildings destroyed</span></div>
        <div><b>${stats.rubble}</b><span>pieces of rubble</span></div>
        <div><b>${stats.villagersLost}</b><span>villagers lost</span></div>
        <div><b>${stats.best}</b><span>best wave</span></div>
      </div>
      <div class="buttons col">
        <button class="seal" data-a="resume">Resume</button>
        <button data-a="rebuild">Rebuild Millbrook</button>
        <button data-a="settings">Settings</button>
      </div>
      <p class="small">Rebuild Millbrook puts every building back, brings the villagers home and starts again from wave 1.</p>`);
    this.button(c, '[data-a=resume]', () => this.h.onResume());
    this.button(c, '[data-a=rebuild]', () => this.h.onRebuild());
    this.button(c, '[data-a=settings]', () => this.showSettings(() => this.showPause(stats)));
  }

  showSettings(back) {
    this.page = 'settings';
    const s = this.settings;
    const c = this.card(`
      <h1>Settings</h1>
      <div class="settings">
        <label>Volume <input type="range" min="0" max="1" step="0.05" data-k="volume" value="${s.volume}"><output></output></label>
        <label class="check"><input type="checkbox" data-k="aimAssist" ${s.aimAssist ? 'checked' : ''}> Aim assist</label>
        <label class="check"><input type="checkbox" data-k="headBob" ${s.headBob ? 'checked' : ''}> Head-bob while walking</label>
        <label class="check"><input type="checkbox" data-k="cameraPreview" ${s.cameraPreview ? 'checked' : ''}> Show webcam preview</label>
      </div>
      <div class="buttons"><button class="seal" data-a="back">Back</button></div>`);
    const fmt = { volume: (v) => `${Math.round(v * 100)}%` };
    for (const input of c.querySelectorAll('input')) {
      const k = input.dataset.k;
      const out = input.parentElement.querySelector('output');
      const read = () => (input.type === 'checkbox' ? input.checked : Number(input.value));
      if (out) out.textContent = fmt[k](read());
      input.addEventListener('input', () => {
        s[k] = read();
        if (out) out.textContent = fmt[k](s[k]);
        saveSettings(s);
        this.h.onSettings(s);
      });
    }
    this.button(c, '[data-a=back]', back);
  }
}
