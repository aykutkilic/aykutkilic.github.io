// The timing of a race, as a timing screen has it: when each car passed each of the checkpoints
// round the lap, and what follows from that: laps, three sectors, top speeds, gaps in seconds.
// Fed with where the cars are; it knows nothing of the game. (After nanoprix's shared/stats.js.)
export const CHECK = 150;            // m between checkpoints, about (a sector ends on one)

export class RaceStats {
  // len: the lap's length (m). cars: [{ id, name, color }]
  constructor(len, laps, cars) {
    this.len = len; this.laps = laps;
    this.N = Math.max(6, Math.round(len / CHECK / 3) * 3);
    this.step = len / this.N;
    this.cars = new Map(cars.map((c) => [c.id, { ...c, t: [0], at: null, top: 0, best: 0, bestLap: -1, v: 0 }]));
    this.fastest = null;
    this.events = [];
  }
  // where a car is at a moment (t: s into the race), how far it has come (m from the line, laps included), how fast
  sample(id, t, prog, speed = 0) {
    const c = this.cars.get(id);
    if (!c || t < 0) return;
    c.v = speed;
    if (speed > c.top) c.top = speed;
    const p = c.at;
    // (a car put back on the road has gone back a little: its timing goes on from where it had come)
    if (p && prog <= p.prog) return;
    const pt = p ? p.t : 0, pprog = p ? p.prog : 0;
    if (p) { p.t = t; p.prog = prog; } else c.at = { t, prog };
    if (!p || t <= pt) return;
    while (c.t.length * this.step <= prog && c.t.length <= this.laps * this.N) {
      const k = c.t.length, at = k * this.step, f = (at - pprog) / (prog - pprog);
      c.t.push(pt + (t - pt) * Math.max(0, Math.min(1, f)));
      if (k % (this.N / 3) === 0) {
        const s = (k / (this.N / 3) - 1) % 3, n = Math.floor((k - 1) / this.N);
        this.events.push({ kind: 'sector', id, lap: n, s, time: this.sector(id, n, s), colour: this.colour(id, n, s) });
      }
      if (k % this.N === 0) {
        const n = k / this.N - 1, lap = this.lap(id, n);
        if (!c.best || lap < c.best) { c.best = lap; c.bestLap = n; }
        if (!this.fastest || lap < this.fastest.time) { this.fastest = { id, time: lap, lap: n }; this.events.push({ kind: 'fastest', id, time: lap, lap: n }); }
      }
    }
  }
  lap(id, n) { const t = this.cars.get(id).t, b = (n + 1) * this.N; return n >= 0 && t.length > b ? t[b] - t[n * this.N] : 0; }
  sector(id, n, s) { const t = this.cars.get(id).t, q = this.N / 3, a = n * this.N + s * q; return n >= 0 && t.length > a + q ? t[a + q] - t[a] : 0; }
  bestSector(id, s) { let b = 0; for (let n = 0; n < this.laps; n++) { const v = this.sector(id, n, s); if (v && (!b || v < b)) b = v; } return b; }
  // purple: nobody has been quicker there; green: this car has not been before; yellow: slower than its best
  colour(id, n, s) {
    const v = this.sector(id, n, s);
    if (!v) return '';
    let all = 0, own = 0;
    for (const c of this.cars.keys()) for (let m = 0; m < this.laps; m++) {
      if (c === id && m === n) continue;
      const w = this.sector(c, m, s);
      if (!w) continue;
      if (!all || w < all) all = w;
      if (c === id && (!own || w < own)) own = w;
    }
    return !all || v <= all ? 'purple' : !own || v <= own ? 'green' : 'yellow';
  }
  // the lap a car is on (0 ..)
  lapNow(id) { return Math.min(this.laps - 1, Math.floor((this.cars.get(id).t.length - 1) / this.N)); }
  // against its own best lap so far, at the last checkpoint passed (s; null on the first lap or just over the line)
  delta(id) {
    const c = this.cars.get(id);
    if (c.bestLap < 0) return null;
    const k = c.t.length - 1, n = Math.floor(k / this.N), i = k - n * this.N;
    if (!i || n >= this.laps) return null;
    return c.t[k] - c.t[n * this.N] - (c.t[c.bestLap * this.N + i] - c.t[c.bestLap * this.N]);
  }
  // for the chart: seconds behind whoever was first there, at each checkpoint
  gaps() {
    const K = Math.max(...[...this.cars.values()].map((c) => c.t.length)), out = [];
    for (let k = 1; k < K; k++) {
      let lead = Infinity;
      for (const c of this.cars.values()) if (c.t.length > k) lead = Math.min(lead, c.t[k]);
      const row = { k, lap: k / this.N };
      for (const c of this.cars.values()) if (c.t.length > k) row[c.id] = c.t[k] - lead;
      out.push(row);
    }
    return out;
  }
}
