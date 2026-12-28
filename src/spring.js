// Ressort : amortissement (1 = sans rebond) et réponse en secondes. Repart toujours de la valeur et de la vitesse du moment, donc se reprend en plein vol.
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
export class Spring {
  constructor(x, damp = 1, resp = .35) { this.x = this.to = x; this.v = 0; this.z = damp; this.w = 2 * Math.PI / resp; }
  set(x) { this.x = this.to = x; this.v = 0; }
  get idle() { return this.x === this.to && this.v === 0; }
  step(dt, eps = 1e-3) {
    if (this.idle) return; if (calm.matches) return this.set(this.to); const { w, z } = this, a = this.x - this.to, v = this.v;
    if (z >= 1) { const b = v + w * a, e = Math.exp(-w * dt); this.x = this.to + (a + b * dt) * e; this.v = (b - w * (a + b * dt)) * e; }
    else { const d = w * Math.sqrt(1 - z * z), b = (v + z * w * a) / d, e = Math.exp(-z * w * dt), c = Math.cos(d * dt), s = Math.sin(d * dt); this.x = this.to + e * (a * c + b * s); this.v = e * ((b * d - z * w * a) * c - (a * d + z * w * b) * s); }
    if (Math.abs(this.x - this.to) < eps && Math.abs(this.v) < eps * 20) this.set(this.to);
  }
}
// au-delà d'un bord, le mouvement résiste de plus en plus au lieu de s'arrêter net
export const rubber = (over, size, c = .55) => over * size * c / (size + c * Math.abs(over));
export const band = (x, lo, hi, size) => x < lo ? lo + rubber(x - lo, size) : x > hi ? hi + rubber(x - hi, size) : x;
// vitesse du doigt sur les 80 dernières millisecondes
export class Trace { constructor() { this.p = []; } add(t, x, y) { this.p.push([t, x, y]); while (this.p.length > 2 && t - this.p[0][0] > 80) this.p.shift(); } speed(now) { const a = this.p[0], b = this.p[this.p.length - 1]; if (!a || b[0] - a[0] < 5 || now - b[0] > 60) return [0, 0]; const s = 1000 / (b[0] - a[0]); return [(b[1] - a[1]) * s, (b[2] - a[2]) * s]; } }
