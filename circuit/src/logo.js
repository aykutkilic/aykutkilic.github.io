// The logo pad: the player draws on their sponsor logo with a pen, lines and
// shapes, and can then pick any shape again to move it, stretch it by its
// corner handles, recolour it, fill it or delete it. It edits sp.art (see
// gfx.js drawArt), in units of the logo's radius.
import { drawLogo, ART_WIDTHS } from './gfx.js?v=b1a16dc.12222210';

const SIZE = 560, R = 200, C = SIZE / 2;       // the canvas, the logo's radius and centre on it
const LIMIT = 1.3;                            // how far out a shape may go (units of the radius)
const HANDLE = 0.13;                          // a handle's reach for a finger
const clampU = (v) => Math.max(-LIMIT, Math.min(LIMIT, v));
const bbox = (p) => {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x1 = Math.min(x1, p[i]); x2 = Math.max(x2, p[i]); y1 = Math.min(y1, p[i + 1]); y2 = Math.max(y2, p[i + 1]); }
  return { x1, y1, x2, y2 };
};
// where a shape's handles are: the two ends of a line, the corners of everything else
function handles(s) {
  if (s.k === 'line') return [[s.p[0], s.p[1]], [s.p[2], s.p[3]]];
  const b = s.k === 'pen' ? bbox(s.p) : { x1: s.p[0], y1: s.p[1], x2: s.p[2], y2: s.p[3] };
  return [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]];
}
// the distance from a point to a segment
function segDist(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
// is the point on the shape (lines by their stroke, shapes by their box)?
function hit(s, x, y) {
  const pad = ART_WIDTHS[s.w] / 2 + 0.06;
  if (s.k === 'pen' || s.k === 'line') {
    if (s.p.length === 2) return Math.hypot(x - s.p[0], y - s.p[1]) < pad;
    for (let i = 0; i + 3 < s.p.length; i += 2) if (segDist(x, y, s.p[i], s.p[i + 1], s.p[i + 2], s.p[i + 3]) < pad) return true;
    return false;
  }
  const b = bbox(s.p);
  return x > b.x1 - pad && x < b.x2 + pad && y > b.y1 - pad && y < b.y2 + pad;
}

export class LogoPad {
  constructor(canvas, sp, onChange) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    canvas.width = canvas.height = SIZE;
    this.sp = sp;
    if (!Array.isArray(sp.art)) sp.art = [];
    this.onChange = onChange || (() => {});
    this.tool = 'pen'; this.color = '#1b1b2f'; this.width = 1; this.fill = true;
    this.sel = -1; this.undoStack = []; this.op = null;
    this._rect = null; this._raf = 0;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.tabIndex = 0;
    canvas.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); this.remove(); } });
    this.draw();
  }

  get art() { return this.sp.art; }
  get selected() { return this.art[this.sel] || null; }
  // canvas pixels → logo units
  at(e) {
    const r = this._rect || this.cv.getBoundingClientRect();
    return [clampU(((e.clientX - r.left) / r.width * SIZE - C) / R), clampU(((e.clientY - r.top) / r.height * SIZE - C) / R)];
  }
  drawSoon() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); });
  }
  save() { this.undoStack.push(JSON.stringify(this.art)); if (this.undoStack.length > 60) this.undoStack.shift(); }
  changed() { this.draw(); this.onChange(); }

  down(e) {
    e.preventDefault();
    this.cv.focus();
    this.cv.setPointerCapture(e.pointerId);
    this._rect = this.cv.getBoundingClientRect();
    const [x, y] = this.at(e);
    // a handle of the selected shape, whatever the tool: stretch it
    const s = this.selected;
    if (s) {
      const h = handles(s).findIndex(([hx, hy]) => Math.hypot(hx - x, hy - y) < HANDLE);
      if (h >= 0) { this.save(); this.op = { kind: 'stretch', h, from: s.p.slice(), box: bbox(s.p) }; return; }
    }
    if (this.tool === 'select') {
      for (let i = this.art.length - 1; i >= 0; i--) if (hit(this.art[i], x, y)) { this.sel = i; this.save(); const from = this.art[i].p.slice(); this.op = { kind: 'drag', x, y, from, box: bbox(from) }; this.changed(); return; }
      this.sel = -1; this.draw(); this.onSelect?.();
      return;
    }
    this.save();
    const shape = { k: this.tool, c: this.color, w: this.width, f: this.fill && !['pen', 'line'].includes(this.tool), p: this.tool === 'pen' ? [x, y] : [x, y, x, y] };
    this.art.push(shape);
    if (this.art.length > 60) this.art.shift();
    this.sel = this.art.length - 1;
    this.op = { kind: 'new' };
    this.draw();
  }

  move(e) {
    if (!this.op) return;
    const [x, y] = this.at(e), s = this.selected, op = this.op;
    if (!s) return;
    if (op.kind === 'new') {
      if (s.k === 'pen') {
        const n = s.p.length;
        if (Math.hypot(x - s.p[n - 2], y - s.p[n - 1]) > 0.025 && n < 400) s.p.push(x, y);
      } else {
        s.p[2] = x; s.p[3] = y;
        // with a shape, a square or a round one when the two sides are nearly equal
        if (s.k !== 'line' && Math.abs(Math.abs(x - s.p[0]) - Math.abs(y - s.p[1])) < 0.06) s.p[3] = s.p[1] + Math.sign(y - s.p[1] || 1) * Math.abs(x - s.p[0]);
      }
    } else if (op.kind === 'drag') {
      // (the whole shape moves, kept inside the pad)
      const b = op.box;
      const dx = Math.max(-LIMIT - b.x1, Math.min(LIMIT - b.x2, x - op.x)), dy = Math.max(-LIMIT - b.y1, Math.min(LIMIT - b.y2, y - op.y));
      s.p = op.from.map((v, i) => v + (i % 2 ? dy : dx));
    } else if (op.kind === 'stretch') {
      if (s.k === 'line') { s.p[op.h * 2] = x; s.p[op.h * 2 + 1] = y; }
      else if (s.k === 'pen') {
        // every point scaled about the opposite corner
        const b = op.box, corners = [[b.x1, b.y1], [b.x2, b.y1], [b.x2, b.y2], [b.x1, b.y2]];
        const [ox, oy] = corners[(op.h + 2) % 4], [hx, hy] = corners[op.h];
        const sx = Math.abs(hx - ox) > 1e-3 ? (x - ox) / (hx - ox) : 1, sy = Math.abs(hy - oy) > 1e-3 ? (y - oy) / (hy - oy) : 1;
        s.p = op.from.map((v, i) => (i % 2 ? oy + (v - oy) * sy : ox + (v - ox) * sx));
      } else {
        // a handle is one of the shape's own corners: x from p[0] or p[2], y from p[1] or p[3]
        s.p = op.from.slice();
        s.p[op.h === 0 || op.h === 3 ? 0 : 2] = x;
        s.p[op.h < 2 ? 1 : 3] = y;
      }
    }
    this.drawSoon();
  }

  up() {
    this._rect = null;
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    const op = this.op; this.op = null;
    if (!op) return;
    const s = this.selected;
    if (op.kind === 'new' && s) {
      const b = bbox(s.p);
      // a tap with a shape tool is no shape; a tap with the pen is a dot
      if (s.k !== 'pen' && Math.max(b.x2 - b.x1, b.y2 - b.y1) < 0.05) { this.art.pop(); this.undoStack.pop(); this.sel = -1; }
    }
    if (this.selected) this.selected.p = this.selected.p.map((v) => Math.round(v * 1000) / 1000);
    this.changed();
    this.onSelect?.();
  }

  setTool(t) { this.tool = t; this.draw(); }
  // colour, thickness and fill go to what is drawn next, and to the selected shape
  setColor(c) { this.color = c; this.apply((s) => { s.c = c; }); }
  setWidth(w) { this.width = w; this.apply((s) => { s.w = w; }); }
  setFill(f) { this.fill = f; this.apply((s) => { if (!['pen', 'line'].includes(s.k)) s.f = f; }); }
  apply(f) { const s = this.selected; if (s) { this.save(); f(s); this.changed(); } }
  remove() { if (!this.selected) return; this.save(); this.art.splice(this.sel, 1); this.sel = -1; this.changed(); this.onSelect?.(); }
  clear() { if (!this.art.length) return; this.save(); this.art.length = 0; this.sel = -1; this.changed(); this.onSelect?.(); }
  undo() {
    const last = this.undoStack.pop();
    if (last == null) return;
    this.art.splice(0, this.art.length, ...JSON.parse(last));
    this.sel = -1; this.changed(); this.onSelect?.();
  }

  draw() {
    const g = this.g;
    g.clearRect(0, 0, SIZE, SIZE);
    drawLogo(g, this.sp, C, C, R);
    const s = this.selected;
    if (!s) return;
    // the selection: a dashed box and round handles
    g.save();
    g.translate(C, C);
    const b = bbox(s.p), pad = ART_WIDTHS[s.w] / 2 + 0.03;
    g.setLineDash([10, 8]); g.lineWidth = 3; g.strokeStyle = '#2f7bff';
    if (s.k !== 'line') g.strokeRect((b.x1 - pad) * R, (b.y1 - pad) * R, (b.x2 - b.x1 + pad * 2) * R, (b.y2 - b.y1 + pad * 2) * R);
    g.setLineDash([]);
    for (const [hx, hy] of handles(s)) {
      g.beginPath(); g.arc(hx * R, hy * R, 13, 0, Math.PI * 2);
      g.fillStyle = '#fff'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#2f7bff'; g.stroke();
    }
    g.restore();
  }
}
