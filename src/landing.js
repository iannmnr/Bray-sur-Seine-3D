// Où poser le promeneur : l'endroit dégagé le plus proche du point demandé d'où l'on peut rejoindre une rue à pied. Jamais dans une voiture, un bâtiment, une cour fermée, un objet ou l'eau.
const WALL = 1, TIGHT = 2, OK = 4, NO = 8, SNUG = 16;
function search(w, floor, px, pz, yaw, H, S) {
  const N = Math.round(2 * H / S), x0 = px - H, z0 = pz - H, f = new Uint8Array(N * N), T = w.T, cell = (x, z) => { const i = Math.floor((x - x0) / S), j = Math.floor((z - z0) / S); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
  // marque les cases à moins de `a` mètres du segment (on n'y passe pas), à moins de `b` (on n'y arrive pas) et à moins de `e` (on y serait collé : à éviter)
  const mark = (ax, az, bx, bz, a, b, e) => {
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - e - x0) / S)), i1 = Math.min(N - 1, Math.floor((Math.max(ax, bx) + e - x0) / S)), j0 = Math.max(0, Math.floor((Math.min(az, bz) - e - z0) / S)), j1 = Math.min(N - 1, Math.floor((Math.max(az, bz) + e - z0) / S)), dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1e-6;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = x0 + (i + .5) * S - ax, z = z0 + (j + .5) * S - az, t = Math.max(0, Math.min(1, (x * dx + z * dz) / L)), d = Math.hypot(x - dx * t, z - dz * t); if (d < e) f[j * N + i] |= d < a ? WALL | TIGHT : d < b ? TIGHT : SNUG; }
  };
  const lamp = w.kinds.indexOf('lamp'), bench = w.kinds.indexOf('bench'), car = w.kinds.indexOf('car');
  for (const t of w.live.values()) {      // un bâtiment rangé dans une tuile peut dépasser de 45 m sur la voisine
    if (Math.abs(t.cx - px) > T / 2 + H + 45 || Math.abs(t.cz - pz) > T / 2 + H + 45) continue; const g = t.d.sg, near = (x, z) => Math.abs(x - px) < H + 2 && Math.abs(z - pz) < H + 2;
    if (g) for (let q = 0; q < g.length; q += 6) {
      const ax = g[q] / 100 + t.cx, az = g[q + 1] / 100 + t.cz, bx = g[q + 2] / 100 + t.cx, bz = g[q + 3] / 100 + t.cz; if (Math.max(ax, bx) < x0 - 1 || Math.min(ax, bx) > px + H + 1 || Math.max(az, bz) < z0 - 1 || Math.min(az, bz) > pz + H + 1) continue;
      const lo = g[q + 4] / 100, hi = g[q + 5] / 100; for (const u of [0, .5, 1]) { const y = floor(ax + (bx - ax) * u, az + (bz - az) * u); if (y === null || (hi >= y + .32 && lo <= y + 1.75)) { mark(ax, az, bx, bz, .36, .68, 1.5); break; } }
    }
    const o = t.obj, r = t.tree; if (o) for (let i = 0; i < o.k.length; i++) if (o.k[i] >= lamp && o.k[i] !== car) { const x = o.P[i * 3], z = o.P[i * 3 + 2]; if (near(x, z)) mark(x, z, x, z, 0, o.k[i] === bench ? 1.3 : .75, 1.6); }
    if (r) for (let i = 0; i < r.k.length; i++) { const x = r.P[i * 3], z = r.P[i * 3 + 2]; if (near(x, z)) mark(x, z, x, z, 0, 1.1, 1.8); }
  }
  // de proche en proche à partir des rues, puis des bords du carré si l'espace est vaste (champs, berges)
  const Q = new Int32Array(N * N), spread = (s, big) => {
    if (s < 0 || f[s] & (WALL | OK | NO)) return; let n = 0, m = 1, out = 0; Q[0] = s; f[s] |= NO;
    while (n < m) { const k = Q[n++], i = k % N, j = (k - i) / N; if (big && !w.inside(x0 + (i + .5) * S, z0 + (j + .5) * S)) out++; if (i && !(f[k - 1] & (WALL | NO))) { f[k - 1] |= NO; Q[m++] = k - 1; } if (i < N - 1 && !(f[k + 1] & (WALL | NO))) { f[k + 1] |= NO; Q[m++] = k + 1; } if (j && !(f[k - N] & (WALL | NO))) { f[k - N] |= NO; Q[m++] = k - N; } if (j < N - 1 && !(f[k + N] & (WALL | NO))) { f[k + N] |= NO; Q[m++] = k + N; } }
    if (!big || out * S * S > 400) for (n = 0; n < m; n++) f[Q[n]] |= OK;
  };
  for (const r of w.idx.roads) for (const l of r.l) for (let i = 0; i + 4 < l.length; i += 2) { const ax = l[i], az = l[i + 1], dx = l[i + 2] - ax, dz = l[i + 3] - az; if (Math.max(ax, ax + dx) < x0 || Math.min(ax, ax + dx) > px + H || Math.max(az, az + dz) < z0 || Math.min(az, az + dz) > pz + H) continue; const n = Math.ceil(Math.hypot(dx, dz) / S); for (let k = 0; k <= n; k++) spread(cell(ax + dx * k / n, az + dz * k / n), false); }
  for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) spread(k, true);
  // 0 : au sec et dégagé, 1 : dans l'eau, 2 : impossible
  const state = (k, x, z) => { if (k < 0 || !(f[k] & OK) || f[k] & TIGHT || w.inside(x, z)) return 2; const h = w.height(x, z), wl = w.water(x, z); return h === null ? 2 : wl !== null && h < wl - .3 && w.deck(x, z, 1e4) === null ? 1 : 0; };
  const here = state(cell(px, pz), px, pz); if (!here) return { dry: [px, pz], wet: null };      // le point demandé convient : on le garde exactement
  // sinon au plus près, à un pas de l'obstacle et de préférence devant soi, pour l'avoir dans le dos et non en pleine vue
  const vx = -Math.sin(yaw), vz = -Math.cos(yaw); let dry = null, wet = here === 1 ? [px, pz] : null, cd = 1e9, cw = wet ? 0 : 1e9; for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
    if (!(f[k] & OK) || f[k] & TIGHT) continue; const x = x0 + (i + .5) * S, z = z0 + (j + .5) * S, dx = x - px, dz = z - pz, c = Math.hypot(dx, dz) + (f[k] & SNUG ? 2 : 0) - .6 * Math.max(-2.5, Math.min(2.5, dx * vx + dz * vz)); if (c >= cd) continue; const q = state(k, x, z);
    if (!q) { cd = c; dry = [x, z]; } else if (q === 1 && c < cw) { cw = c; wet = [x, z]; }
  }
  return { dry, wet };
}
export function landing(w, floor, x, z, yaw, swim) { const a = search(w, floor, x, z, yaw, 40, .25), far = p => Math.hypot(p[0] - x, p[1] - z); if (swim && a.wet && (!a.dry || far(a.wet) < far(a.dry))) return a.wet; return a.dry || search(w, floor, x, z, yaw, 120, .5).dry || a.wet; }
// tout ce qui entoure ce point est-il chargé ?
export function loaded(w, x, z, r = 86) { const T = w.T; for (let i = Math.floor((x - r) / T); i <= Math.floor((x + r) / T); i++) for (let j = Math.floor((-z - r) / T); j <= Math.floor((-z + r) / T); j++) if (w.has.has(i + '_' + j) && !w.tileAt((i + .5) * T, -(j + .5) * T)) return false; return true; }
