// How much of the floodlights' light falls on each part of the plot, in one small picture of it from above. Pure:
// no three.js (Node tests it); night.js gives it to the materials.
//
// Four numbers to a point: how strong the light is there, the way to where it comes from along x and z, and how
// high up that is, the last three each times the strength, so that lamps add up and the picture can be blended
// between its points. No lamp is a light of three.js: there are a hundred, and every surface would ask each of them.
export const FIELD = 512;             // points along a side (1.76 m apart on the 900 m plot)

// lamps: [{ x, z: where the lamp hangs, top: how high, ax, az: the point it is aimed at, r: how far its light goes, e: how strong }]
export function lampField(lamps, size, n = FIELD, out = new Float32Array(n * n * 4)) {
  out.fill(0);
  const m = size / n, half = size / 2;
  for (const L of lamps) {
    const i0 = Math.max(1, Math.floor((L.ax - L.r + half) / m)), i1 = Math.min(n - 2, Math.ceil((L.ax + L.r + half) / m));
    const j0 = Math.max(1, Math.floor((L.az - L.r + half) / m)), j1 = Math.min(n - 2, Math.ceil((L.az + L.r + half) / m));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) * m - half, z = (j + 0.5) * m - half, t = ((x - L.ax) ** 2 + (z - L.az) ** 2) / (L.r * L.r);
      if (t >= 1) continue;
      const e = L.e * (1 - t) * (1 - t) / (1 + 4 * t), k = (j * n + i) * 4;
      out[k] += e; out[k + 1] += e * (L.x - x); out[k + 2] += e * (L.z - z); out[k + 3] += e * L.top;
    }
  }
  return out;
}
// what a point of the plot gets: { e, dx, dz, top } (the shader in night.js does the same)
export function lightAt(field, size, x, z, n = FIELD) {
  const i = Math.floor((x / size + 0.5) * n), j = Math.floor((z / size + 0.5) * n);
  if (i < 0 || j < 0 || i >= n || j >= n) return { e: 0, dx: 0, dz: 0, top: 0 };
  const k = (j * n + i) * 4, e = field[k];
  return e ? { e, dx: field[k + 1] / e, dz: field[k + 2] / e, top: field[k + 3] / e } : { e: 0, dx: 0, dz: 0, top: 0 };
}
