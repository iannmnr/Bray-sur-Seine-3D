import * as THREE from 'three';
import { Trace, calm, rubber } from './spring.js';
import { landing, loaded } from './landing.js';
const R = .36, EYE = 1.66;
// Promeneur : clavier (position physique des touches), souris, écran tactile, collisions.
export class Player {
  constructor(world, camera, dom) {
    this.w = world; this.cam = camera; this.dom = dom; this.pos = new THREE.Vector3(); this.v = new THREE.Vector3(); this.yaw = 0; this.pitch = 0; this.keys = new Set(); this.ground = true; this.ghost = false; this.active = false; this.stick = [0, 0]; this.bob = 0; this.eye = 0; this.sens = 1; this.touchRun = false; this.spin = null;
    addEventListener('keydown', e => { if (e.repeat && e.code !== 'Space') return; this.keys.add(e.code); if (this.active && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); if (this.active && e.code === 'KeyF') { this.ghost = !this.ghost; if (!this.ghost) this.unstick(true); this.onGhost && this.onGhost(this.ghost); } });
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', e => { if (document.pointerLockElement === dom || this.drag) this.look(e.movementX, e.movementY); });
    dom.addEventListener('mousedown', () => { this.drag = this.active && document.pointerLockElement !== dom; }); addEventListener('mouseup', () => { this.drag = false; }); this.touch();
  }
  look(dx, dy) { if (!this.active || Math.abs(dx) > 400) return; const k = .0021 * this.sens; this.yaw -= dx * k; this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * k)); }
  touch() {
    let look = null, move = null, o = [0, 0], tr; const el = this.dom, st = document.getElementById('stick'), kn = document.getElementById('knob'), run = on => { if (on === this.touchRun) return; this.touchRun = on; st.classList.toggle('court', on); if (on && navigator.vibrate) navigator.vibrate(8); };
    el.addEventListener('touchstart', e => { if (!this.active) return; e.preventDefault(); for (const t of e.changedTouches) { if (t.clientX < innerWidth * .45 && move === null) { move = t.identifier; o = [t.clientX, t.clientY]; st.style.translate = `${o[0] - 56}px ${o[1] - 56}px`; st.classList.add('on'); kn.style.transform = ''; } else if (!look) { look = [t.identifier, t.clientX, t.clientY]; this.spin = null; tr = new Trace(); tr.add(e.timeStamp, t.clientX, t.clientY); } } }, { passive: false });
    // passé le bord du joystick, le bouton résiste ; au-delà d'un certain écart, on court
    el.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) { if (t.identifier === move) { const dx = t.clientX - o[0], dy = t.clientY - o[1], h = Math.hypot(dx, dy), l = Math.max(1, h / 46), r = h > 46 ? (46 + rubber(h - 46, 46, .3)) / h : 1; this.stick = [dx / l / 46, dy / l / 46]; run(l > 1.35); kn.style.transform = `translate(${dx * r}px,${dy * r}px)`; } else if (look && t.identifier === look[0]) { this.look((t.clientX - look[1]) * 1.9, (t.clientY - look[2]) * 1.9); look = [look[0], t.clientX, t.clientY]; tr.add(e.timeStamp, t.clientX, t.clientY); } } }, { passive: false });
    const end = e => { for (const t of e.changedTouches) { if (t.identifier === move) { move = null; this.stick = [0, 0]; run(false); st.classList.remove('on'); kn.style.transform = ''; } if (look && t.identifier === look[0]) { look = null; if (!calm.matches && e.type === 'touchend') this.spin = tr.speed(e.timeStamp).map(v => Math.max(-1400, Math.min(1400, v * 1.9))); } } }; el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }
  place(x, z, yaw) { this.pos.set(x, 0, z); this.v.set(0, 0, 0); if (yaw !== undefined) { this.yaw = yaw; this.pitch = 0; } this.settle = true; this.late = false; this.since = performance.now(); }
  floor(x, z, y) { const h = this.w.height(x, z); if (h === null) return null; const wl = this.w.water(x, z), d = this.w.deck(x, z, y); let f = h; if (wl !== null && h < wl - 1.2) f = wl - 1.2; if (d !== null && d > f) f = d; return f; }
  jump() { if (this.ground) { this.v.y = 4.6; this.ground = false; } }
  get moving() { return this.keys.size > 0 || !!(this.stick[0] || this.stick[1]) || Math.abs(this.yaw - this.cam.rotation.y) > 1e-5 || Math.abs(this.pitch - this.cam.rotation.x) > 1e-5; }
  step(dt) {
    if (this.spin) { const q = Math.exp(-dt * 8); this.look(this.spin[0] * (1 - q) / 8, this.spin[1] * (1 - q) / 8); this.spin = Math.hypot(...this.spin) < 12 ? null : this.spin.map(v => v * q); }      // le regard garde un peu d'élan quand le pouce quitte l'écran
    // arrivée : on attend que tout soit chargé alentour, sinon une voiture ou un mur de la zone voisine passerait inaperçu ; au bout de 7 s on se pose quand même, et on revérifie dès que la suite arrive
    if (this.settle) { const f = this.floor(this.pos.x, this.pos.z, 1e4), all = f !== null && loaded(this.w, this.pos.x, this.pos.z); if (f === null || (!all && performance.now() - this.since < 7000)) return; this.pos.y = f; this.settle = false; this.late = !all; this.eye = 0; this.unstick(); }
    else if (this.late && loaded(this.w, this.pos.x, this.pos.z)) { this.late = false; if (!this.ghost) this.unstick(true); }
    const k = this.keys, on = c => k.has(c) ? 1 : 0; let mx = 0, mz = 0; if (this.active) { mx = on('KeyD') + on('ArrowRight') - on('KeyA') - on('ArrowLeft') + this.stick[0]; mz = on('KeyS') + on('ArrowDown') - on('KeyW') - on('ArrowUp') + this.stick[1]; if (on('Space')) this.jump(); }
    const wl = this.w.water(this.pos.x, this.pos.z), wade = wl !== null && !this.ghost ? Math.min(1, Math.max(0, (wl - this.pos.y) / 1.1)) : 0;      // de l'eau jusqu'à la taille : on nage lentement
    const l = Math.hypot(mx, mz), sp = (on('ShiftLeft') || on('ShiftRight') || this.touchRun ? 7.4 : 3.1) * (this.ghost ? 1.8 : 1) * (1 - .72 * wade) * Math.min(1, l), c = Math.cos(this.yaw), s = Math.sin(this.yaw), tx = l ? (mx * c + mz * s) / l * sp : 0, tz = l ? (mz * c - mx * s) / l * sp : 0, a = 1 - Math.exp(-dt * (this.ground ? 12 : 3));
    this.v.x += (tx - this.v.x) * a; this.v.z += (tz - this.v.z) * a; this.v.y -= 12.5 * dt; let left = Math.hypot(this.v.x, this.v.z) * dt; const n = Math.max(1, Math.ceil(left / .12)); const ox = this.pos.x, oz = this.pos.z;
    for (let i = 0; i < n; i++) {
      const px = this.pos.x, pz = this.pos.z; this.pos.x += this.v.x * dt / n; this.pos.z += this.v.z * dt / n; if (!this.ghost) this.collide();
      const f = this.floor(this.pos.x, this.pos.z, this.pos.y); if (f === null || (!this.ghost && this.ground && f - this.pos.y > .75)) { this.pos.x = px; this.pos.z = pz; if (f === null) this.edge && this.edge(); break; }
    }
    this.pos.y += this.v.y * dt; const f = this.floor(this.pos.x, this.pos.z, this.pos.y); if (f !== null) { if (this.pos.y <= f || (this.ground && this.v.y <= 0 && this.pos.y - f < .45)) { this.eye += this.pos.y - f; this.pos.y = f; this.v.y = 0; this.ground = true; } else this.ground = false; }
    this.eye *= Math.exp(-dt * 11); this.eye = Math.max(-.6, Math.min(.6, this.eye)); const moved = Math.hypot(this.pos.x - ox, this.pos.z - oz); this.speed = moved / Math.max(dt, 1e-4); if (this.ground) this.bob += moved * 1.55; const amp = calm.matches ? 0 : Math.min(1, this.speed / 3) * .018;
    this.cam.position.set(this.pos.x + Math.cos(this.bob) * amp * .5 * c, this.pos.y + EYE + this.eye + Math.abs(Math.sin(this.bob)) * amp * 2 - amp, this.pos.z - Math.cos(this.bob) * amp * .5 * s); this.cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
  collide() {
    for (let it = 0; it < 3; it++) { let hit = false; this.w.obstacles(this.pos.x, this.pos.z, (g, q, cx, cz) => {
      if (g[q + 5] / 100 < this.pos.y + .32 || g[q + 4] / 100 > this.pos.y + 1.75) return; const ax = g[q] / 100 + cx, az = g[q + 1] / 100 + cz, dx = g[q + 2] / 100 + cx - ax, dz = g[q + 3] / 100 + cz - az, L = dx * dx + dz * dz || 1e-6, t = Math.max(0, Math.min(1, ((this.pos.x - ax) * dx + (this.pos.z - az) * dz) / L)), ex = this.pos.x - ax - dx * t, ez = this.pos.z - az - dz * t, D = Math.hypot(ex, ez);
      if (D < R && D > 1e-5) { this.pos.x += ex / D * (R - D); this.pos.z += ez / D * (R - D); hit = true; } }); if (!hit) break; }
  }
  // se place à l'endroit dégagé le plus proche, d'où l'on peut toujours repartir à pied ; swim : rester dans l'eau est permis
  unstick(swim) { const p = landing(this.w, (x, z) => this.floor(x, z, 1e4), this.pos.x, this.pos.z, this.yaw, swim); if (!p) return; [this.pos.x, this.pos.z] = p; const f = this.floor(p[0], p[1], 1e4); if (f !== null) this.pos.y = f; }
}
