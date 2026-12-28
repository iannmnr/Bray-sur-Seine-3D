import { load } from './data.js';
import { Spring, Trace, band, calm } from './spring.js';
const INK = '#16356f', LAND = '#3c4733';
// Dessin du plan (photo aérienne et rues), commun au petit et au grand plan.
export class Carte {
  constructor(world) { this.w = world; this.im = null; this.full = null; }
  // rues regroupées par largeur, préparées une seule fois
  get roads() { if (this.rd) return this.rd; const G = new Map(); for (const r of this.w.idx.roads) for (const l of r.l) { const n = l.length - 1, w = l[n]; let p = G.get(w); if (!p) G.set(w, p = new Path2D()); p.moveTo(l[0], l[1]); for (let i = 2; i < n; i += 2) p.lineTo(l[i], l[i + 1]); } return this.rd = [...G]; }
  async crop(cx, cz, w) {      // morceau de photo de w mètres, ou toute la zone sans argument
    this.blob ||= await load('w/far.webp'); this.dim ||= await createImageBitmap(this.blob).then(i => { const d = [i.width, i.height]; i.close(); return d; });
    const [x0, z0, x1, z1] = this.w.idx.bounds, s = this.dim[0] / (x1 - x0), r = this.dim[1] / (z1 - z0); if (w === undefined) return { im: await createImageBitmap(this.blob), x: x0, z: z0, w: x1 - x0, h: z1 - z0 };
    const n = Math.round(w * s), m = Math.round(w * r), a = Math.round((cx - w / 2 - x0) * s), b = Math.round((cz - w / 2 - z0) * r); return { im: await createImageBitmap(this.blob, a, b, n, m), x: x0 + a / s, z: z0 + b / r, w: n / s, h: m / r };
  }
  paint(g, cx, cz, k) {      // k : pixels par mètre
    const W = g.canvas.width, H = g.canvas.height; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = LAND; g.fillRect(0, 0, W, H); g.setTransform(k, 0, 0, k, W / 2 - cx * k, H / 2 - cz * k);
    const c = this.full || this.im; if (c) { g.imageSmoothingQuality = 'high'; g.drawImage(c.im, c.x, c.z, c.w, c.h); }
    g.lineCap = g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,253,244,.72)'; for (const [w, p] of this.roads) { g.lineWidth = Math.max(1 / k, w * .8); g.stroke(p); } g.setTransform(1, 0, 0, 1, 0, 0);
  }
}
// Grand plan : on le déplace au doigt ou à la souris, il garde son élan, résiste aux bords et se rattrape à tout moment.
export class Plan {
  constructor(carte, cv, me) {
    this.c = carte; this.cv = cv; this.me = me; this.X = new Spring(0, 1, .4); this.Z = new Spring(0, 1, .4); this.L = new Spring(0, 1, .3); this.P = new Map(); this.free = false; this.anchor = null;
    cv.addEventListener('pointerdown', e => { if (e.button || this.P.size > 1) return; cv.setPointerCapture(e.pointerId); if (!this.P.size) { this.moved = false; this.caught = this.free && Math.hypot(this.X.v, this.Z.v) * this.k > 30; this.slop = e.pointerType === 'mouse' ? 4 : 10; } this.P.set(e.pointerId, [e.offsetX, e.offsetY]); this.grab(); });
    cv.addEventListener('pointermove', e => {
      const p = this.P.get(e.pointerId), x = e.offsetX, y = e.offsetY; if (!p) { if (e.pointerType === 'mouse') { this.over = [x, y]; this.wake(); } return; }
      if (!this.moved) { if (this.P.size < 2 && Math.hypot(x - p[0], y - p[1]) < this.slop) return; this.moved = true; cv.classList.add('tire'); p[0] = x; p[1] = y; this.grab(); this.tr.add(e.timeStamp, e.clientX, e.clientY); return; }
      p[0] = x; p[1] = y; if (this.P.size < 2) for (const q of e.getCoalescedEvents ? e.getCoalescedEvents() : [e]) this.tr.add(q.timeStamp, q.clientX, q.clientY); this.drag();
    });
    const up = e => { if (!this.P.delete(e.pointerId)) return; if (this.P.size) return this.grab(); cv.classList.remove('tire'); if (!this.moved) { if (e.type === 'pointerup' && !this.caught) this.tap(e.offsetX, e.offsetY); return; } this.release(e.timeStamp); }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { this.over = null; this.onHover(null); });
    cv.addEventListener('wheel', e => { e.preventDefault(); if (this.P.size) return; const d = e.deltaY * (e.deltaMode ? 18 : 1); this.zoom(e.ctrlKey ? d * .01 : Math.max(-120, Math.min(120, d)) * .0022, e.offsetX, e.offsetY, e.ctrlKey); }, { passive: false });
  }
  get mw() { return Math.exp(this.L.x); }
  get k() { return this.W / this.mw; }
  lim() { const [x0, z0, x1, z1] = this.c.w.idx.bounds, a = this.mw / 2, b = a * this.H / this.W, f = (l, h) => l > h ? [(l + h) / 2, (l + h) / 2] : [l, h]; return [f(x0 + a, x1 - a), f(z0 + b, z1 - b)]; }
  zlim() { const [x0, z0, x1, z1] = this.c.w.idx.bounds; return [Math.log(Math.min(600, x1 - x0)), Math.log(Math.min(x1 - x0, (z1 - z0) * this.W / this.H))]; }
  at(px, py) { return [this.X.x + (px - this.W / 2) / this.k, this.Z.x + (py - this.H / 2) / this.k]; }
  open(x, z) { this.on = true; this.size(); const [lo, hi] = this.zlim(); this.L.set(Math.max(lo, Math.min(hi, Math.log(2100)))); this.X.set(x); this.Z.set(z); this.clamp(); this.free = false; this.anchor = null; this.wake(); }
  close() { this.on = false; this.P.clear(); this.over = null; }
  size() { this.W = this.cv.clientWidth; this.H = this.cv.clientHeight; this.d = Math.min(2, devicePixelRatio); this.cv.width = this.W * this.d; this.cv.height = this.H * this.d; this.wake(); }
  clamp() { const [a, b] = this.lim(); this.X.set(Math.max(a[0], Math.min(a[1], this.X.x))); this.Z.set(Math.max(b[0], Math.min(b[1], this.Z.x))); }
  // la main reprend le plan exactement là où il est à l'écran
  grab() { this.free = false; this.anchor = null; for (const s of [this.X, this.Z, this.L]) { s.set(s.x); s.back = false; } const q = [...this.P.values()]; this.g = q.length > 1 ? { d: Math.max(20, Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1])), l: this.L.x, w: this.at((q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2) } : { p: [...q[0]], c: [this.X.x, this.Z.x] }; this.tr = new Trace(); }
  drag() {
    const q = [...this.P.values()], g = this.g; let x, z;
    if (g.w) { if (q.length < 2) return; const [lo, hi] = this.zlim(); this.L.set(band(g.l + Math.log(g.d / Math.max(20, Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]))), lo, hi, .5)); x = g.w[0] - ((q[0][0] + q[1][0] - this.W) / 2) / this.k; z = g.w[1] - ((q[0][1] + q[1][1] - this.H) / 2) / this.k; }
    else { x = g.c[0] - (q[0][0] - g.p[0]) / this.k; z = g.c[1] - (q[0][1] - g.p[1]) / this.k; }
    const [a, b] = this.lim(); this.X.set(band(x, ...a, this.mw)); this.Z.set(band(z, ...b, this.mw * this.H / this.W)); this.wake();
  }
  release(t) { const [vx, vy] = this.tr.speed(t); if (!calm.matches) { this.X.v = -vx / this.k; this.Z.v = -vy / this.k; } this.free = true; const [lo, hi] = this.zlim(); if (this.L.x < lo || this.L.x > hi) { this.L.to = Math.max(lo, Math.min(hi, this.L.x)); this.pin(this.W / 2, this.H / 2); } this.wake(); }
  pin(px, py) { this.anchor = [px, py, ...this.at(px, py)]; }
  zoom(d, px = this.W / 2, py = this.H / 2, now = false) { const [lo, hi] = this.zlim(), to = Math.max(lo, Math.min(hi, this.L.to + d)); this.free = false; this.X.set(this.X.x); this.Z.set(this.Z.x); this.pin(px, py); this.L.to = to; if (now) this.L.set(to), this.follow(); this.wake(); }
  follow() { const [px, py, wx, wz] = this.anchor; this.X.set(wx - (px - this.W / 2) / this.k); this.Z.set(wz - (py - this.H / 2) / this.k); this.clamp(); }
  pan(dx, dy) { this.free = false; this.anchor = null; this.X.set(this.X.x + dx * this.mw); this.Z.set(this.Z.x + dy * this.mw); this.clamp(); this.wake(); }
  home() { const p = this.me.pos, [a, b] = this.lim(); this.free = false; this.anchor = null; this.X.to = Math.max(a[0], Math.min(a[1], p.x)); this.Z.to = Math.max(b[0], Math.min(b[1], p.z)); this.wake(); }
  spot(px, py) { let best = null, r = 22; for (const s of this.c.w.idx.spots) { const d = Math.hypot((s.x - this.X.x) * this.k + this.W / 2 - px, (s.z - this.Z.x) * this.k + this.H / 2 - py); if (d < r) { r = d; best = s; } } return best; }
  tap(px, py) { this.onPick(...this.at(px, py), this.spot(px, py)); }
  // une seule boucle, endormie dès que plus rien ne bouge
  wake() { if (this.raf || !this.on) return; this.last = 0; const f = t => { this.raf = 0; if (!this.on) return; const dt = this.last ? Math.min(.05, (t - this.last) / 1000) : 1 / 60; this.last = t; if (this.step(dt)) this.raf = requestAnimationFrame(f); this.paint(); if (this.over && !this.P.size) this.onHover(...this.at(...this.over), this.spot(...this.over)); }; this.raf = requestAnimationFrame(f); }
  step(dt) {
    if (!this.L.idle) { this.L.step(dt, 1e-4); if (this.anchor) this.follow(); } else this.anchor = null;
    if (this.free) { const lim = this.lim(); [this.X, this.Z].forEach((s, i) => this.glide(s, ...lim[i], dt)); if (this.X.idle && this.Z.idle) this.free = false; }
    else if (!this.P.size) { this.X.step(dt, .05); this.Z.step(dt, .05); }
    return this.free || !this.X.idle || !this.Z.idle || !this.L.idle;
  }
  // élan qui s'épuise comme un défilement ; passé un bord, un ressort ramène le plan sans à-coup
  glide(s, lo, hi, dt) { if (s.back || s.x < lo || s.x > hi) { if (!s.back) { s.back = true; s.to = s.x < lo ? lo : hi; } s.step(dt, .05); if (s.idle) s.back = false; return; } const q = .998 ** (dt * 1000); s.x += s.v * (1 - q) / 2.002; s.v *= q; if (Math.abs(s.v) * this.k < 6) s.v = 0; s.to = s.x; }
  paint() {
    const g = this.ctx ||= this.cv.getContext('2d', { alpha: false }), d = this.d, k = this.k * d, X = x => (x - this.X.x) * k + g.canvas.width / 2, Y = z => (z - this.Z.x) * k + g.canvas.height / 2; this.c.paint(g, this.X.x, this.Z.x, k);
    // noms des lieux : au-dessus du point, sinon à droite, à gauche ou dessous ; jamais sur un autre nom, un autre point ou la flèche
    const S = this.c.w.idx.spots, m = this.me.pos, r = 7 * d, box = [[X(m.x) - 12 * d, Y(m.z) - 12 * d, X(m.x) + 12 * d, Y(m.z) + 12 * d], ...S.map(s => [X(s.x) - r, Y(s.z) - r, X(s.x) + r, Y(s.z) + r])]; g.font = `600 ${14 * d}px "Barlow Condensed"`; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.fillStyle = INK; g.strokeStyle = '#fff'; g.lineWidth = 4 * d;
    for (const s of S) { g.beginPath(); g.arc(X(s.x), Y(s.z), 5 * d, 0, 7); g.stroke(); g.fill(); }
    for (const s of S) { const x = X(s.x), y = Y(s.z), w = g.measureText(s.n).width, h = 8 * d, at = [[x - w / 2, y - 17 * d], [x + 11 * d, y], [x - w - 11 * d, y], [x - w / 2, y + 17 * d]].find(([a, b]) => !box.some(o => a - 3 * d < o[2] && a + w + 3 * d > o[0] && b - h < o[3] && b + h > o[1])); if (!at) continue; box.push([at[0] - 3 * d, at[1] - h, at[0] + w + 3 * d, at[1] + h]); g.strokeText(s.n, ...at); g.fillText(s.n, ...at); }
    const p = this.me.pos, u = 1.25 * d; g.save(); g.translate(X(p.x), Y(p.z)); g.rotate(-this.me.yaw); g.beginPath(); g.moveTo(0, -11 * u); g.lineTo(8 * u, 9 * u); g.lineTo(0, 5 * u); g.lineTo(-8 * u, 9 * u); g.closePath(); g.fillStyle = '#c8102e'; g.strokeStyle = '#fff'; g.lineWidth = 2.5 * u; g.stroke(); g.fill(); g.restore();
  }
}
