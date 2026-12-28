import { Carte, Plan } from './plan.js';
const $ = i => document.getElementById(i), body = document.body, VIEW = 230;      // VIEW : mètres montrés par le petit plan
const read = k => { try { return localStorage.getItem(k); } catch { return null; } }, keep = (k, v) => { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } };
export class Hud {
  constructor(world, player) {
    this.w = world; this.p = player; this.t = 0; this.carte = new Carte(world);
    $('play').onclick = () => this.onPlay(); $('resume').onclick = () => this.onPlay(); $('pause').onclick = () => this.onPause();
    $('jump').addEventListener('pointerdown', e => { e.preventDefault(); player.jump(); });
    document.querySelectorAll('.modes input').forEach(e => { e.onchange = () => this.onMode(e.value); });
    const s = $('sens'), v = +read('bray.sens'); if (v) s.value = v; const sens = () => { player.sens = +s.value; s.style.setProperty('--v', (s.value - s.min) / (s.max - s.min)); }; sens(); s.oninput = () => { sens(); keep('bray.sens', s.value); };
    player.onGhost = g => this.toast(g ? 'Passe-muraille activé (F pour revenir)' : 'Passe-muraille désactivé'); player.edge = () => this.toast('Fin de la zone reconstituée');
    const plan = this.plan = new Plan(this.carte, $('mapcv'), player); plan.onPick = (x, z, spot) => this.pick(x, z, spot); plan.onHover = (x, z, spot) => this.hover(x, z, spot);
    $('mini').onclick = () => this.toggleMap(); $('closemap').onclick = () => this.toggleMap(); $('here').onclick = () => plan.home();
    addEventListener('keydown', e => {
      if (e.code === 'KeyM' && !e.repeat && (player.active || this.mapOpen)) return this.toggleMap(true); if (!this.mapOpen) return;
      if (e.code === 'Escape') { e.stopImmediatePropagation(); return this.toggleMap(true); }      // sinon Échap fermerait le plan et ouvrirait la pause d'un même geste
      const a = { ArrowLeft: [-.12, 0], ArrowRight: [.12, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] }[e.code]; if (a) { e.preventDefault(); plan.pan(...a); } else if (e.key === '+' || e.key === '=') plan.zoom(-.35, undefined, undefined, true); else if (e.key === '-') plan.zoom(.35, undefined, undefined, true);
    });
    addEventListener('resize', () => { this.mc = null; this.ms = 0; if (this.mapOpen) plan.size(); });
    // le contour de focus n'apparaît qu'à la navigation au clavier, pas quand le site place lui-même le focus
    addEventListener('keydown', e => { if (e.code === 'Tab' || e.code.startsWith('Arrow')) body.classList.add('clav'); }, true); addEventListener('pointerdown', () => body.classList.remove('clav'), true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && this.tl) this.arm(); });
  }
  // au clavier la réponse est immédiate, sans animation ; à la souris ou au doigt, elle est animée
  now(key) { if (!key) return; body.classList.add('net'); requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove('net'))); }
  spots() { for (const s of this.w.idx.spots) { const b = document.createElement('button'); b.textContent = s.n; b.className = 'btn'; b.onclick = () => this.go(s.x, s.z, s); $('spots').append(b); } }
  go(x, z, s) { this.p.place(x, z, s ? -s.a * Math.PI / 180 : undefined); this.sign(''); this.ln = ''; this.seen = null; this.onTeleport(s ? s.n : this.street(x, z)); }
  progress(v) { const n = Math.round(v * 100); $('bar').style.transform = `scaleX(${v})`; $('pct').textContent = n + ' %'; $('prog').setAttribute('aria-valuenow', n); }
  ready() { body.classList.add('ready'); $('play').disabled = false; $('play').focus({ preventScroll: true }); }
  fail(e) { body.classList.add('echec'); $('load').textContent = 'Le chargement a échoué (' + e.message + '). Vérifie ta connexion, puis réessaie. '; const b = document.createElement('button'); b.className = 'btn'; b.textContent = 'Réessayer'; b.onclick = () => location.reload(); $('load').append(b); }
  start() { body.classList.add('walking'); this.toast(matchMedia('(pointer: coarse)').matches ? 'Pouce gauche pour marcher, pouce droit pour regarder' : 'ZQSD pour marcher, Maj pour courir, M pour le plan', 6); }
  menu(o, key) { if (body.classList.contains('menu') === o) return; this.now(key); body.classList.toggle('menu', o); if (o) { $('volet').scrollTop = 0; $('resume').focus({ preventScroll: true }); } else if (document.activeElement) document.activeElement.blur(); }
  // choix Performances ou Qualité, présent à l'accueil et dans le menu
  mode(v, advice) { body.dataset.mode = v; document.querySelectorAll('.modes input').forEach(e => { e.checked = e.value === v; e.parentNode.classList.toggle('conseil', e.value === advice); }); }
  toast(t, s = 3) { const e = $('toast'); if (e.textContent !== t) e.textContent = t; e.classList.add('on'); this.tl = s; this.arm(); }
  arm() { clearTimeout(this.tt); this.tt = setTimeout(() => { if (document.hidden) return; this.tl = 0; $('toast').classList.remove('on'); }, this.tl * 1000); }
  // pendant un déplacement lointain, un voile cache la ville qui se charge
  veil(n) { if (n === null) body.classList.remove('voile'); else { $('dest').textContent = n; body.classList.add('voile'); } }
  toggleMap(key, walk = true) {
    this.mapOpen = !this.mapOpen; this.now(key); body.classList.toggle('map', this.mapOpen);
    if (this.mapOpen) { this.p.active = false; this.p.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); this.hover(null); this.plan.open(this.p.pos.x, this.p.pos.z); this.carte.crop().then(c => { if (!this.mapOpen) return c.im.close(); if (this.carte.full) this.carte.full.im.close(); this.carte.full = c; this.plan.wake(); }).catch(() => {}); }
    else { this.plan.close(); setTimeout(() => { if (this.mapOpen) return; const c = this.carte; if (c.full) { c.full.im.close(); c.full = null; } $('mapcv').width = $('mapcv').height = 1; }, 260); if (walk) this.onPlay(key); }      // le grand plan rend sa mémoire dès qu'il est fermé
  }
  inside(x, z) { return this.w.has.has(Math.floor(x / 250) + '_' + Math.floor(-z / 250)); }
  pick(x, z, s) { if (s) { x = s.x; z = s.z; } if (!this.inside(x, z)) return this.toast('Cet endroit est hors de la zone reconstituée'); this.toggleMap(false, false); this.go(x, z, s); }
  hover(x, z, s) { const e = $('cap'), t = x === null ? '' : s ? s.n : this.inside(x, z) ? this.street(x, z) || this.commune(x, z) || 'Alentours' : 'Hors de la zone reconstituée'; if (e.textContent !== t) e.textContent = t; body.classList.toggle('vise', !!t); }
  street(x, z) { let best = 26, n = ''; for (const r of this.w.idx.roads) { if (!r.n) continue; for (const l of r.l) for (let i = 0; i + 4 < l.length; i += 2) { const ax = l[i], az = l[i + 1], dx = l[i + 2] - ax, dz = l[i + 3] - az; if (Math.min(ax, ax + dx) - 30 > x || Math.max(ax, ax + dx) + 30 < x || Math.min(az, az + dz) - 30 > z || Math.max(az, az + dz) + 30 < z) continue; const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(x - ax - dx * t, z - az - dz * t) - l[l.length - 1] / 2; if (d < best) { best = d; n = r.n; } } } return n; }
  commune(x, z) { for (const c of this.w.idx.communes) { let ok = false; const p = c.p; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) ok = !ok; if (ok) return c.n; } return ''; }
  // plaque de rue : le nom reste écrit pendant qu'elle s'efface, et change en fondu
  sign(n) { const p = $('plaque'), s = $('street'), on = p.classList.contains('on'); clearTimeout(this.st); if (!n) return p.classList.remove('on'); if (!on) { s.textContent = n; s.classList.remove('swap'); p.classList.add('on'); return; } s.classList.add('swap'); this.st = setTimeout(() => { s.textContent = n; s.classList.remove('swap'); }, 120); }
  // petit plan : une image un peu plus grande que le cadre, simplement décalée à chaque pas ; elle n'est redessinée que tous les 70 m
  mini(x, z, yaw) {
    const c = this.carte, i = c.im; if (!this.cutting && (!i || Math.max(Math.abs(x - i.x - i.w / 2), Math.abs(z - i.z - i.h / 2)) > 300)) { this.cutting = true; c.crop(x, z, 1100).then(n => { if (c.im) c.im.im.close(); c.im = n; this.mc = null; this.cutting = false; }, () => { setTimeout(() => { this.cutting = false; }, 5000); }); }
    const m = this.mc; if (!m || Math.abs(x - m[0]) > 70 || Math.abs(z - m[1]) > 70) { this.ms ||= $('mini').clientWidth; if (!this.ms) return; const cv = $('minicv'), d = Math.min(2, devicePixelRatio), s = Math.ceil(this.ms * 1.8); if (cv.width !== Math.round(s * d)) { cv.width = cv.height = Math.round(s * d); cv.style.width = cv.style.height = s + 'px'; cv.style.margin = -s / 2 + 'px'; } this.mc = [x, z]; this.mg ||= cv.getContext('2d', { alpha: false }); c.paint(this.mg, x, z, this.ms / VIEW * d); this.px = NaN; }
    if (Math.abs(x - this.px) < .02 && Math.abs(z - this.pz) < .02 && Math.abs(yaw - this.pw) < .004) return; this.px = x; this.pz = z; this.pw = yaw; const k = this.ms / VIEW; $('minicv').style.transform = `translate3d(${(this.mc[0] - x) * k}px,${(this.mc[1] - z) * k}px,0)`; $('fleche').style.transform = `rotate(${-yaw}rad)`;
  }
  update(dt, mode) {
    if (mode !== 'walk') return; const { x, z } = this.p.pos; this.mini(x, z, this.p.yaw); this.t += dt; if (this.t < .4) return; this.t = 0;
    const n = this.street(x, z), c = this.commune(x, z) || 'Alentours'; if (n !== this.ln && n === this.seen) { this.ln = n; this.sign(n); } this.seen = n; if (c !== this.lc) { this.lc = c; $('town').textContent = c; }      // un nom doit être vu deux fois : pas de clignotement aux carrefours
  }
}
