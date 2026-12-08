// Keeps the number of loose physics pieces in budget: small debris fades after a while,
// and when there are too many, the oldest small pieces go first, then the oldest large ones.

export class DebrisBudget {
  constructor(cap, fadeAfter = 20) {
    this.cap = cap;
    this.fadeAfter = fadeAfter;
    this.entries = new Map(); // id → { small, time, fading }
  }

  add(id, { small, time }) {
    this.entries.set(id, { small: !!small, time, fading: false });
  }

  remove(id) {
    this.entries.delete(id);
  }

  /** Small entries older than fadeAfter; each is returned once (it is then marked as fading). */
  due(now) {
    const out = [];
    for (const [id, e] of this.entries) {
      if (e.small && !e.fading && now - e.time > this.fadeAfter) {
        e.fading = true;
        out.push(id);
      }
    }
    return out;
  }

  /** Ids to remove so that the pieces not already fading fit in the cap. */
  overflow() {
    const live = [...this.entries].filter(([, e]) => !e.fading);
    let excess = live.length - this.cap;
    if (excess <= 0) return [];
    const byAge = (a, b) => a[1].time - b[1].time;
    const order = [...live.filter(([, e]) => e.small).sort(byAge), ...live.filter(([, e]) => !e.small).sort(byAge)];
    const out = [];
    for (const [id, e] of order) {
      if (excess-- <= 0) break;
      e.fading = true;
      out.push(id);
    }
    return out;
  }

  get count() {
    return this.entries.size;
  }
}
