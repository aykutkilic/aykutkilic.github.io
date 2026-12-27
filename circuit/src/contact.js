// A car is a capsule. The 3.5 m centre line runs between the centres of
// the rounded nose and tail. Units match the track (metres, seconds).
export const HALF_SPINE = 1.75, RADIUS = 0.95;
const clamp = (s, half = HALF_SPINE) => Math.max(-half, Math.min(half, s));

// Precompute static spines once per circuit. A round prop has zero length.
export function wallShape([x, y, endX, endY]) {
  const dx = endX - x, dy = endY - y, length = Math.hypot(dx, dy);
  return { x: x + dx / 2, y: y + dy / 2, ax: length ? dx / length : 1,
    ay: length ? dy / length : 0, half: length / 2, radius: .6 };
}
export function propShape([x, y, radius]) {
  return { x, y, ax: 1, ay: 0, half: 0, radius };
}

// Closest points of two finite centre lines. For parallel cars take the
// middle of the shared length so a door-to-door rub doesn't kick the nose.
function contact(dx, dy, ax, ay, bx, by, half, reach) {
  const alongA = dx * ax + dy * ay, alongB = dx * bx + dy * by;
  const dot = ax * bx + ay * by, det = 1 - dot * dot;
  let s;
  if (det < 1e-6) {
    const lo = Math.max(-HALF_SPINE, alongA - half), hi = Math.min(HALF_SPINE, alongA + half);
    s = clamp((lo + hi) / 2);
  } else s = clamp((alongA - dot * alongB) / det);
  const t = clamp(s * dot - alongB, half);
  s = clamp(alongA + t * dot);
  const x = dx + t * bx - s * ax, y = dy + t * by - s * ay;
  const d2 = x * x + y * y;
  if (d2 >= reach * reach) return null;
  const d = Math.sqrt(d2);
  let nx, ny;
  if (d > 1e-7) { nx = x / d; ny = y / d; }
  else {
    // Already interpenetrating (e.g. after a network correction).
    const sign = Math.sign(ax * dy - ay * dx) || 1;
    nx = -ay * sign; ny = ax * sign;
  }
  return { nx, ny, depth: reach - d, x: s * ax, y: s * ay };
}

// Sample relative travel, not absolute speed. Two cars at 300 km/h on
// the same straight usually need one check. Opposing noses can cross in
// one tick, so stop at the first contact and undo only inward travel.
export function carContact(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const vx = (b.travelX || 0) - (a.travelX || 0), vy = (b.travelY || 0) - (a.travelY || 0);
  const ax = Math.cos(a.yaw), ay = Math.sin(a.yaw), bx = Math.cos(b.yaw), by = Math.sin(b.yaw);
  return sweep(a, dx, dy, vx, vy, ax, ay, bx, by, HALF_SPINE, 2 * RADIUS, .5);
}

export function obstacleContact(car, obstacle, oldX, oldY, ax, ay) {
  return sweep(car, obstacle.x - car.x, obstacle.y - car.y, oldX - car.x, oldY - car.y,
    ax, ay, obstacle.ax, obstacle.ay, obstacle.half, RADIUS + obstacle.radius, 1);
}

function sweep(a, dx, dy, vx, vy, ax, ay, bx, by, half, reach, share) {
  const steps = Math.max(1, Math.min(8, Math.ceil(Math.sqrt(vx * vx + vy * vy) / RADIUS)));
  for (let i = 1; i <= steps; i++) {
    const left = 1 - i / steps;
    const hit = contact(dx - left * vx, dy - left * vy, ax, ay, bx, by, half, reach);
    if (!hit) continue;
    hit.depth -= left * (vx * hit.nx + vy * hit.ny);
    if (hit.depth <= 0) continue;
    hit.x += a.x + hit.nx * (RADIUS - hit.depth * share);
    hit.y += a.y + hit.ny * (RADIUS - hit.depth * share);
    return hit;
  }
  return null;
}
