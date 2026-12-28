// Préparation des données hors du fil d'affichage : lecture, compression des textures, simplifications.
import { bin, bitmap, pad4 } from './data.js';
const surface = (w, h) => { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
let cv = null, cg = null;
async function pixels(url, w, h) {
  const im = await bitmap(url); w ||= im.width; h ||= im.height; if (!cv || cv.width !== w || cv.height !== h) { cv = surface(w, h); cg = cv.getContext('2d', { willReadFrequently: true }); } else cg.clearRect(0, 0, w, h);
  cg.drawImage(im, 0, 0, w, h); im.close(); return { data: cg.getImageData(0, 0, w, h).data, w, h };
}
// réduction de moitié ; les couleurs sont moyennées en lumière linéaire
const LIN = new Float32Array(256), SRGB = new Uint8Array(4097); for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; } for (let i = 0; i < 4097; i++) { const c = i / 4096; SRGB[i] = Math.round(255 * (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055)); }
export function half({ data: s, w, h }, srgb) {
  const W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), d = new Uint8ClampedArray(W * H * 4), ox = w > 1 ? 4 : 0, oy = h > 1 ? w * 4 : 0;
  for (let y = 0, q = 0; y < H; y++) for (let x = 0, p = (h > 1 ? y * 2 : 0) * w * 4; x < W; x++, p += w > 1 ? 8 : 4, q += 4) {
    const a = p, b = p + ox, c = p + oy, e = c + ox;
    if (srgb) { d[q] = SRGB[(LIN[s[a]] + LIN[s[b]] + LIN[s[c]] + LIN[s[e]]) * 1024 + .5 | 0]; d[q + 1] = SRGB[(LIN[s[a + 1]] + LIN[s[b + 1]] + LIN[s[c + 1]] + LIN[s[e + 1]]) * 1024 + .5 | 0]; d[q + 2] = SRGB[(LIN[s[a + 2]] + LIN[s[b + 2]] + LIN[s[c + 2]] + LIN[s[e + 2]]) * 1024 + .5 | 0]; }
    else { d[q] = s[a] + s[b] + s[c] + s[e] + 2 >> 2; d[q + 1] = s[a + 1] + s[b + 1] + s[c + 1] + s[e + 1] + 2 >> 2; d[q + 2] = s[a + 2] + s[b + 2] + s[c + 2] + s[e + 2] + 2 >> 2; }
    d[q + 3] = s[a + 3] + s[b + 3] + s[c + 3] + s[e + 3] + 2 >> 2;
  }
  return { data: d, w: W, h: H };
}
// ---- compression BC1 (couleur) et BC3 (couleur + canal indépendant) : 4 à 8 fois moins de mémoire graphique
const B = new Float64Array(48);
function color(o, k) {      // bloc de 16 pixels dans B -> 8 octets
  let r = 0, g = 0, b = 0, x0 = 255, x1 = 0, y0 = 255, y1 = 0, z0 = 255, z1 = 0;
  for (let i = 0; i < 48; i += 3) { const R = B[i], G = B[i + 1], L = B[i + 2]; r += R; g += G; b += L; if (R < x0) x0 = R; if (R > x1) x1 = R; if (G < y0) y0 = G; if (G > y1) y1 = G; if (L < z0) z0 = L; if (L > z1) z1 = L; }
  r /= 16; g /= 16; b /= 16; let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (let i = 0; i < 48; i += 3) { const R = B[i] - r, G = B[i + 1] - g, L = B[i + 2] - b; rr += R * R; rg += R * G; rb += R * L; gg += G * G; gb += G * L; bb += L * L; }
  let ax = x1 - x0, ay = y1 - y0, az = z1 - z0; if (rg < 0) ay = -ay; if (rb < 0) az = -az;
  if (rr + gg + bb > 1) for (let n = 0; n < 4; n++) { const X = ax * rr + ay * rg + az * rb, Y = ax * rg + ay * gg + az * gb, Z = ax * rb + ay * gb + az * bb, m = Math.max(Math.abs(X), Math.abs(Y), Math.abs(Z)); if (!m) break; ax = X / m; ay = Y / m; az = Z / m; }
  const l = ax * ax + ay * ay + az * az || 1; let lo = 1e9, hi = -1e9; for (let i = 0; i < 48; i += 3) { const t = ((B[i] - r) * ax + (B[i + 1] - g) * ay + (B[i + 2] - b) * az) / l; if (t < lo) lo = t; if (t > hi) hi = t; }
  const e = (hi - lo) / 24; lo += e; hi -= e; let pr = r + ax * hi, pg = g + ay * hi, pb = b + az * hi, qr = r + ax * lo, qg = g + ay * lo, qb = b + az * lo, c0 = 0, c1 = 0, idx = 0;
  for (let pass = 0; ; pass++) {
    c0 = pack(pr, pg, pb); c1 = pack(qr, qg, qb); if (c0 < c1) { const t = c0; c0 = c1; c1 = t; } if (c0 === c1) { idx = 0; break; }
    const R0 = (c0 >> 11) * 255 / 31, G0 = (c0 >> 5 & 63) * 255 / 63, B0 = (c0 & 31) * 255 / 31, dr = (c1 >> 11) * 255 / 31 - R0, dg = (c1 >> 5 & 63) * 255 / 63 - G0, db = (c1 & 31) * 255 / 31 - B0, s = 3 / (dr * dr + dg * dg + db * db); idx = 0;
    let aa = 0, ab = 0, b2 = 0, ur = 0, ug = 0, ub = 0, vr = 0, vg = 0, vb = 0;
    for (let i = 0, n = 0; i < 48; i += 3, n += 2) { let t = ((B[i] - R0) * dr + (B[i + 1] - G0) * dg + (B[i + 2] - B0) * db) * s + .5 | 0; if (t < 0) t = 0; else if (t > 3) t = 3; idx |= (t === 0 ? 0 : t === 3 ? 1 : t + 1) << n; const v = t / 3, u = 1 - v; aa += u * u; ab += u * v; b2 += v * v; ur += u * B[i]; ug += u * B[i + 1]; ub += u * B[i + 2]; vr += v * B[i]; vg += v * B[i + 1]; vb += v * B[i + 2]; }
    if (pass) break; const D = aa * b2 - ab * ab; if (Math.abs(D) < 1e-6) break; pr = (ur * b2 - vr * ab) / D; pg = (ug * b2 - vg * ab) / D; pb = (ub * b2 - vb * ab) / D; qr = (vr * aa - ur * ab) / D; qg = (vg * aa - ug * ab) / D; qb = (vb * aa - ub * ab) / D;
  }
  o[k] = c0; o[k + 1] = c0 >> 8; o[k + 2] = c1; o[k + 3] = c1 >> 8; o[k + 4] = idx; o[k + 5] = idx >> 8; o[k + 6] = idx >> 16; o[k + 7] = idx >> 24;
}
const q5 = v => v <= 0 ? 0 : v >= 255 ? 31 : v * 31 / 255 + .5 | 0, q6 = v => v <= 0 ? 0 : v >= 255 ? 63 : v * 63 / 255 + .5 | 0, pack = (r, g, b) => q5(r) << 11 | q6(g) << 5 | q5(b);
const A = new Uint8Array(16);
function alpha(o, k) {
  let lo = 255, hi = 0; for (let i = 0; i < 16; i++) { if (A[i] < lo) lo = A[i]; if (A[i] > hi) hi = A[i]; } o[k] = hi; o[k + 1] = lo; if (hi === lo) { o.fill(0, k + 2, k + 8); return; }
  const s = 7 / (hi - lo); for (let g = 0; g < 2; g++) { let v = 0; for (let i = 0; i < 8; i++) { const t = (hi - A[g * 8 + i]) * s + .5 | 0; v |= (t === 0 ? 0 : t === 7 ? 1 : t + 1) << i * 3; } o[k + 2 + g * 3] = v; o[k + 3 + g * 3] = v >> 8; o[k + 4 + g * 3] = v >> 16; }
}
export function bc({ data: s, w, h }, wide) {
  const bw = Math.max(1, w + 3 >> 2), bh = Math.max(1, h + 3 >> 2), o = new Uint8Array(bw * bh * (wide ? 16 : 8)); let k = 0;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    for (let j = 0, n = 0; j < 4; j++) { const Y = Math.min(h - 1, y * 4 + j) * w; for (let i = 0; i < 4; i++, n++) { const p = (Y + Math.min(w - 1, x * 4 + i)) * 4; B[n * 3] = s[p]; B[n * 3 + 1] = s[p + 1]; B[n * 3 + 2] = s[p + 2]; A[n] = s[p + 3]; } }
    if (wide) { alpha(o, k); k += 8; } color(o, k); k += 8;
  }
  return o;
}
function chain(im, { srgb, wide, on, max = 1e9 }) {      // niveaux successifs, compressés si la carte graphique le permet
  while (im.w > max) im = half(im, srgb); if (!on) return { w: im.w, h: im.h, raw: new Uint8Array(im.data.buffer) };
  const w = im.w, h = im.h, mips = []; for (; ;) { mips.push({ data: bc(im, wide), width: im.w, height: im.h }); if (im.w === 1 && im.h === 1) break; im = half(im, srgb); } return { w, h, mips };
}
// ---- textures communes
async function layer({ kind, size, i, on }) {      // matière : couleur, ou relief rangé (rugosité, y, 0, x)
  const im = await pixels(`a/${kind}${size}_${i}.webp`), s = im.data; if (kind === 'n') for (let k = 0; k < s.length; k += 4) { const x = s[k]; s[k] = s[k + 2]; s[k + 2] = 0; s[k + 3] = x; }
  return chain(im, { srgb: kind === 'c', wide: kind === 'n', on });
}
const image = async ({ url, w, h, on, wide, max }) => chain(await pixels(url, w, h), { srgb: true, wide, on, max });
// ---- une tuile de 250 m
const H = 100, N = 101; let K = [];
const init = ({ kinds }) => { K = kinds; };
async function tile({ k, on, max }) {
  const [d, m] = await Promise.all([bin(`w/${k}.bin`), bitmap(`w/${k}m.webp`)]), [ti, tj] = k.split('_').map(Number), T = 250, st = T / 100, cx = (ti + .5) * T, cz = -(tj + .5) * T, o = { h: d.h.slice(), low: d.low.slice(), bm: d.bm && d.bm.slice(), sg: d.sg && d.sg.slice() };
  // sol
  const P = new Float32Array(N * N * 3), Nn = new Int8Array(N * N * 4), h = d.h; let y0 = 1e9, y1 = -1e9;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i, y = h[q] / 200 - H - (d.low[q] ? .045 : 0), a = i ? q - 1 : q, b = i < 100 ? q + 1 : q, c = j ? q - N : q, e = j < 100 ? q + N : q; P[q * 3] = i * st - T / 2; P[q * 3 + 1] = y; P[q * 3 + 2] = T / 2 - j * st; if (y < y0) y0 = y; if (y > y1) y1 = y;
    const gx = (h[b] - h[a]) / 200 / (2 * st), gz = -(h[e] - h[c]) / 200 / (2 * st), l = 127 / Math.hypot(gx, 1, gz); Nn[q * 4] = -gx * l; Nn[q * 4 + 1] = l; Nn[q * 4 + 2] = -gz * l;
  }
  o.gp = P; o.gn = Nn; o.gy = [y0, y1];
  // nature du sol et ombre lointaine réunies dans une seule petite image
  const c = surface(512, 256), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(m, 0, 0); m.close(); const M = g.getImageData(0, 0, 512, 256).data, mk = new Uint8Array(256 * 256 * 4); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const p = (y * 512 + x) * 4, q = (y * 256 + x) * 4; mk[q] = M[p]; mk[q + 1] = M[p + 1]; mk[q + 2] = M[p + 2]; mk[q + 3] = M[p + 1024]; } o.mk = mk;
  // photo aérienne ; la version 256 px sert aussi à colorer l'herbe
  const im = await pixels(`w/${k}.webp`), q2 = half(half(im, true), true).data, soil = new Uint8Array(q2.buffer); for (let i = 0; i < soil.length; i += 4) soil[i + 3] = mk[i]; o.soil = soil; o.photo = chain(im, { srgb: true, on, max });
  if (d.p) { o.p = pad4(d.p); o.n = d.n.slice(); o.u = d.u.slice(); o.c = d.c.slice(); o.i = d.i.slice(); o.gr = d.gr.slice(); o.box = box(d.p); }
  if (d.wp) { o.wp = pad4(d.wp); const n = o.wn = new Int8Array(d.wp.length / 3 * 4); for (let i = 1; i < n.length; i += 4) n[i] = 127; o.wi = d.wi.slice(); o.wbox = box(d.wp); o.water = raster(d, T); }
  if (d.ip) { o.lod = lod(d); const n = d.ip.length / 3, r = o.obj = { k: new Uint8Array(n), P: new Float32Array(n * 3), A: new Float32Array(n * 4), C: new Uint8Array(n * 4) };
    for (let i = 0; i < n; i++) { const q = d.ic[i * 4], name = K[q], me = !/^(win|door|garage|barn|shop|dormer|velux)/.test(name); r.k[i] = q; r.P[i * 3] = cx + d.ip[i * 3] / 200; r.P[i * 3 + 1] = d.ip[i * 3 + 1] / 200; r.P[i * 3 + 2] = cz + d.ip[i * 3 + 2] / 200; r.A[i * 4] = d.ir[i * 3] / 65535 * 2 * Math.PI + Math.PI / 2; r.A[i * 4 + 1] = me ? 1 : d.ir[i * 3 + 1] / 100; r.A[i * 4 + 2] = me ? 1 : d.ir[i * 3 + 2] / 100; r.A[i * 4 + 3] = name === 'velux' ? d.ic[i * 4 + 1] * Math.PI / 180 : 0; for (let a = 0; a < 3; a++) r.C[i * 4 + a] = d.ic[i * 4 + 1 + a]; } }
  if (d.tp) { const n = d.tp.length / 3, r = o.tree = { k: new Uint8Array(n), P: new Float32Array(n * 3), A: new Float32Array(n * 4), C: new Uint8Array(n * 4) };
    for (let i = 0; i < n; i++) { const e = d.tr[i * 4 + 3]; r.k[i] = d.tr[i * 4]; r.P[i * 3] = cx + d.tp[i * 3] / 200; r.P[i * 3 + 1] = d.tp[i * 3 + 1] / 200; r.P[i * 3 + 2] = cz + d.tp[i * 3 + 2] / 200; r.A[i * 4] = e / 255 * 6.283; r.A[i * 4 + 1] = d.tr[i * 4 + 1] / 25; r.A[i * 4 + 2] = d.tr[i * 4 + 2] / 5; r.C.set(treeTint(e), i * 4); } }
  if (d.sg) o.grid = segGrid(d.sg); return o;
}
export const treeTint = v => { const a = (v * 13 % 256) / 255, b = (v * 29 % 256) / 255; return [150 + 60 * a, 165 + 35 * b, 130 + 45 * a * b]; };
function box(p) { const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < a[k]) a[k] = v; if (v > b[k]) b[k] = v; } return [a, b]; }
// hauteur de l'eau sur une grille de 2,5 m
function raster(d, T) {
  const o = new Float32Array(1e4).fill(-1e3), p = d.wp, I = d.wi; for (let q = 0; q < I.length; q += 3) { const v = [0, 1, 2].map(k => [p[I[q + k] * 3] / 200 + T / 2, p[I[q + k] * 3 + 1] / 200, p[I[q + k] * 3 + 2] / 200 + T / 2]), [a, b, c] = v, D = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (!D) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) / 2.5)), x1 = Math.min(99, Math.floor(Math.max(a[0], b[0], c[0]) / 2.5)), y0 = Math.max(0, Math.floor(Math.min(a[2], b[2], c[2]) / 2.5)), y1 = Math.min(99, Math.floor(Math.max(a[2], b[2], c[2]) / 2.5));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { const X = i * 2.5 + 1.25, Z = j * 2.5 + 1.25, u = ((b[2] - c[2]) * (X - c[0]) + (c[0] - b[0]) * (Z - c[2])) / D, w = ((c[2] - a[2]) * (X - c[0]) + (a[0] - c[0]) * (Z - c[2])) / D; if (u > -.02 && w > -.02 && u + w < 1.02) o[j * 100 + i] = a[1]; } } return o;
}
// murs et clôtures rangés par cases de 4 m : { début de chaque case, numéros }
function segGrid(s) {
  const G = new Map(); let n = 0; for (let q = 0; q < s.length / 6; q++) { const x0 = s[q * 6] / 100 + 200, z0 = s[q * 6 + 1] / 100 + 200, x1 = s[q * 6 + 2] / 100 + 200, z1 = s[q * 6 + 3] / 100 + 200, m = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.5)); let last = -1;
    for (let i = 0; i <= m; i++) { const a = Math.floor((x0 + (x1 - x0) * i / m) / 4), b = Math.floor((z0 + (z1 - z0) * i / m) / 4), k = a * 100 + b; if (k === last || a < 0 || b < 0 || a > 99 || b > 99) continue; last = k; const c = G.get(k); if (!c) { G.set(k, [q]); n++; } else if (c[c.length - 1] !== q) { c.push(q); n++; } } }
  const at = new Uint32Array(10001), of = new Uint16Array(n); let p = 0; for (let k = 0; k < 1e4; k++) { at[k] = p; const c = G.get(k); if (c) { of.set(c, p); p += c.length; } } at[1e4] = p; return { at, of };
}
// fenêtres, portes… simplifiées, pour l'arrière-plan ; O : centre de l'objet, pour l'effacer quand le modèle détaillé prend le relais
function lod(d) {
  const P = [], Nr = [], C = [], O = [], I = []; let n = 0, ox = 0, oz = 0;
  const end = () => { for (let i = 0; i < 4; i++) O.push(ox, oz); I.push(n, n + 1, n + 2, n, n + 2, n + 3); n += 4; }, vert = (p, r, col, a) => { P.push(p[0] * 200, p[1] * 200, p[2] * 200, 0); Nr.push(r[0], r[1], r[2], 0); C.push(col[0], col[1], col[2], a); };
  const quad = (f, x0, x1, y0, y1, z, col, a) => { vert(f(x0, y0, z), f.n, col, a); vert(f(x1, y0, z), f.n, col, a); vert(f(x1, y1, z), f.n, col, a); vert(f(x0, y1, z), f.n, col, a); end(); }, free = (pts, nr, col, a) => { for (const p of pts) vert(p, nr, col, a); end(); };
  for (let i = 0; i < d.ip.length / 3; i++) {
    const k = K[d.ic[i * 4]], x = d.ip[i * 3] / 200, y = d.ip[i * 3 + 1] / 200, z = d.ip[i * 3 + 2] / 200, yaw = d.ir[i * 3] / 65535 * 2 * Math.PI + Math.PI / 2, w = d.ir[i * 3 + 1] / 100, h = d.ir[i * 3 + 2] / 100, c = Math.cos(yaw), s = Math.sin(yaw), T = [d.ic[i * 4 + 1], d.ic[i * 4 + 2], d.ic[i * 4 + 3]], G = [38, 44, 52]; ox = d.ip[i * 3]; oz = d.ip[i * 3 + 2];
    const f = (u, v, o) => [x + c * u + s * o, y + v, z - s * u + c * o]; f.n = [s * 127, 0, c * 127];
    if (k.startsWith('win')) {
      const st = k === 'win_church' ? [170, 160, 138] : [214, 206, 188]; quad(f, -w / 2 - .1, w / 2 + .1, -.06, h + .1, .03, st, 0); quad(f, -w / 2 + .06, -.04, .08, h - .06, .05, G, 128); quad(f, .04, w / 2 - .06, .08, h - .06, .05, G, 128);
      if (k.endsWith('_sh')) { quad(f, -w, -w / 2 - .02, 0, h, .06, T, 0); quad(f, w / 2 + .02, w, 0, h, .06, T, 0); }
    } else if (/^(door|garage|barn)/.test(k)) quad(f, -w / 2, w / 2, 0, h, .04, T, 0);
    else if (k === 'shop') { quad(f, -w / 2, w / 2, 0, h, .05, T, 0); quad(f, -w * .45, w * .45, h * .17, h * .83, .09, G, 128); }
    else if (k === 'dormer') { quad(f, -w * .68, w * .68, -h * .25, h * 1.06, .02, [226, 216, 194], 0); quad(f, -w * .4, w * .4, .08, h * .94, .05, G, 128); const e = h * .98, r = h * 1.6; for (const q of [-1, 1]) free([f(0, r, .14), f(q * w * .84, e, .14), f(q * w * .84, e, -2.6), f(0, r, -2.6)], [c * q * 70, 105, -s * q * 70], T, 0); }
    else if (k === 'velux') { const a = T[0] * Math.PI / 180, q = (u, v) => f(u, -v * Math.sin(a) + .07, v * Math.cos(a)); free([q(-w / 2, -h / 2), q(w / 2, -h / 2), q(w / 2, h / 2), q(-w / 2, h / 2)], [s * 127 * Math.sin(a), 127 * Math.cos(a), c * 127 * Math.sin(a)], G, 128); }
    else if (/^(lamp|pole)/.test(k)) { const hh = k === 'pole' ? 7.6 : k === 'lamp' ? 6.6 : 3.8, q = k === 'pole' ? .13 : .05, col = k === 'pole' ? [168, 164, 154] : k === 'lamp' ? [120, 126, 128] : [38, 52, 48]; quad(f, -q, q, 0, hh, 0, col, 0); free([f(0, 0, -q), f(0, 0, q), f(0, hh, q), f(0, hh, -q)], [c * 127, 0, -s * 127], col, 0); if (k === 'lamp') quad(f, -.12, .12, hh - .1, hh, 1.0, col, 0); if (k === 'lamp_old') quad(f, -.18, .18, 3.1, 3.8, 0, [200, 196, 180], 0); }
    else if (k === 'car') { const b = (x0, x1, y0, y1, z0, z1, col, a) => { quad(f, x0, x1, y0, y1, z1, col, a); quad(f, x0, x1, y0, y1, z0, col, a); for (const X of [x0, x1]) free([f(X, y0, z0), f(X, y0, z1), f(X, y1, z1), f(X, y1, z0)], [c * Math.sign(X) * 127, 0, -s * Math.sign(X) * 127], col, a); free([f(x0, y1, z0), f(x1, y1, z0), f(x1, y1, z1), f(x0, y1, z1)], [0, 127, 0], col, a); }; b(-.85, .85, .25, .93, -2, 2, T, 0); b(-.66, .66, .93, 1.45, -.5, 1.7, G, 128); }
  }
  if (!n) return null; const p = new Int16Array(P), a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], p[i + k]); b[k] = Math.max(b[k], p[i + k]); }
  return { p, n: new Int8Array(Nr), c: new Uint8Array(C), o: new Int16Array(O), i: n > 65535 ? new Uint32Array(I) : new Uint16Array(I), box: [a, b] };
}
export const JOBS = { init, layer, image, tile };
// tampons à céder sans copie au fil d'affichage
export function buffers(v, s = new Set()) { if (!v || typeof v !== 'object') return s; if (ArrayBuffer.isView(v)) s.add(v.buffer); else for (const k in v) buffers(v[k], s); return s; }
