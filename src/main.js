import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { Hud } from './hud.js';
import { U, setLite } from './materials.js';
import { guess, gpuName } from './gpu.js';
import { Post } from './post.js';
const Q = new URLSearchParams(location.search), $ = i => document.getElementById(i), touch = matchMedia('(pointer: coarse)').matches;
// Six niveaux, répartis entre deux modes : Performances (mini, low, light) et Qualité (medium, high, ultra). px : millions de points au plus, ms : lissage, r : rayon détaillé, sh/far : finesse et portée des ombres, fine : clôtures et haies détaillées, lite : lumière simplifiée.
const QUALITY = {
  mini: { r: 250, dpr: 1, px: .8, ms: 2, sh: 1024, far: 60, obj: 32, tree: 14, mid: 45, fine: 20, ao: 0, grass: 0, lite: 1 },
  low: { r: 330, dpr: 1, px: 1.1, ms: 2, sh: 1024, far: 80, obj: 42, tree: 22, mid: 60, fine: 28, ao: 0, grass: 0, lite: 1 },
  light: { r: 450, dpr: 1, px: 1.6, ms: 4, sh: 1536, far: 110, obj: 60, tree: 32, mid: 90, fine: 38, ao: 0, grass: 14, lite: 0 },
  medium: { r: 600, dpr: 1.25, px: 2.4, ms: 4, sh: 2048, far: 140, obj: 75, tree: 45, mid: 120, fine: 45, ao: 1, grass: 20, lite: 0 },
  high: { r: 950, dpr: 2, px: 5.5, ms: 4, sh: 3072, far: 190, obj: 110, tree: 70, mid: 190, fine: 70, ao: 1, grass: 30, lite: 0 },
  ultra: { r: 1700, dpr: 2, px: 8.3, ms: 4, sh: 4096, far: 240, obj: 170, tree: 95, mid: 260, fine: 90, ao: 1, grass: 34, lite: 0, wide: 2 }
}, ORDER = ['mini', 'low', 'light', 'medium', 'high', 'ultra'];
const canvas = $('view'); let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, reversedDepthBuffer: true, powerPreference: 'high-performance' }); }
catch (e) { $('load').innerHTML = "Ce navigateur n'arrive pas à démarrer la 3D (WebGL 2). Essaie avec une version récente de Chrome, Edge ou Firefox, et vérifie que l'accélération matérielle est activée."; throw e; }
renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .62; renderer.info.autoReset = false; if (!Q.has('debug')) renderer.debug.checkShaderErrors = false;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(68, 1, .12, 16000), world = new World(renderer, scene), player = new Player(world, camera, canvas), hud = new Hud(world, player), post = new Post(renderer);
// ---- deux modes au choix ; dans chacun, le réglage part de la carte graphique puis s'ajuste en marchant (définition d'abord, niveau ensuite)
const power = guess(gpuName(renderer.getContext()), { mem: navigator.deviceMemory, cores: navigator.hardwareConcurrency, touch }), STEPS = ORDER.flatMap((l, i) => (i ? [.85, 1] : [.6, .8, 1]).map(s => [l, s])), at = (l, s) => STEPS.findIndex(e => e[0] === l && e[1] === s);
// lo, hi : niveaux permis ; ms : durée d'image au-delà de laquelle on allège (48 images par seconde en Performances, 36 en Qualité)
const MODES = { perf: { lo: 0, hi: at('light', 1), ms: 21, mat: 512, from: ['mini', 'low', 'light', 'light', 'light'] }, beau: { lo: at('medium', .85), hi: at('ultra', 1), ms: 28, mat: 1024, from: ['medium', 'medium', 'medium', 'high', 'ultra'] } };
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } }, advice = power >= 3 && !touch ? 'beau' : 'perf', forced = QUALITY[Q.get('q')] ? Q.get('q') : null;
let style = MODES[Q.get('mode')] ? Q.get('mode') : MODES[store('bray.mode')] ? store('bray.mode') : advice, level = 'medium', scale = 1, step = 0, limit = 0, probe = null, calm = 0, acc = [], warned = false, fails = {};
const within = v => Math.max(MODES[style].lo, Math.min(MODES[style].hi, v)), restart = v => { const k = store('bray.step.' + style); step = within(v ?? (k === null ? at(MODES[style].from[power], 1) : +k)); limit = MODES[style].hi; probe = null; calm = 0; acc.length = 0; fails = {}; }; restart();
function setLevel(l) {
  level = QUALITY[l] ? l : 'medium'; const q = QUALITY[level]; world.radius = q.r; world.near = { obj: q.obj, tree: q.tree, mid: q.mid, grass: q.grass, fine: q.fine, wide: q.wide || 1 }; world.dirtyR = world.poolDirty = true; setLite(!!q.lite);
  if (world.sun) { const s = world.sun.shadow; s.camera.far = q.far; if (!s.map || s.mapSize.x !== q.sh) s.build(q.sh, renderer.capabilities.reversedDepthBuffer); s.fresh = 2; } U.shadowFar.value = q.far; size();
}
function size() { const q = QUALITY[level], w = innerWidth, h = innerHeight; renderer.setPixelRatio(Math.min(devicePixelRatio, q.dpr, Math.sqrt(q.px * 1e6 / (w * h))) * scale); renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 82 : 68; camera.updateProjectionMatrix(); const v = renderer.getDrawingBufferSize(new THREE.Vector2()); post.size(v.x, v.y, q.ms, !!q.ao); fresh(); }
const apply = () => { if (forced) setLevel(forced); else { [level, scale] = STEPS[step]; setLevel(level); } };
// matières en 512 px en mode Performances et au doigt : quatre fois moins à télécharger et à garder
const matFor = () => Q.has('mat') ? +Q.get('mat') : (forced ? ORDER.indexOf(forced) < 2 : touch || MODES[style].mat < 1024) ? 512 : 1024; world.mat = matFor();
addEventListener('resize', size); hud.mode(style, advice); hud.onMode = v => { style = v; store('bray.mode', v); hud.mode(v, advice); warned = false; restart(); world.sharpen(matFor()); apply(); drawn = 0; };
// carte graphique à bout de mémoire : on repart un cran plus bas plutôt que de rester sur une image noire
canvas.addEventListener('webglcontextlost', () => { const t = +sessionStorage.getItem('bray.lost') || 0; sessionStorage.setItem('bray.lost', Date.now()); if (Date.now() - t < 6e4) return hud.fail(new Error('contexte 3D perdu')); store('bray.step.' + style, within(step - 2)); location.reload(); });
function adapt(ms) {
  if (forced || document.hidden || ms > 400 || !world.settled) { acc.length = 0; return; } acc.push(ms); const sum = acc.reduce((a, b) => a + b, 0); if (acc.length < 24 || sum < 1200) return;
  acc.sort((a, b) => a - b); const n = Math.floor(acc.length * .85), m = acc.slice(0, n).reduce((a, b) => a + b, 0) / n; acc.length = 0; let to = step;
  if (m > MODES[style].ms) { calm = 0; if (style === 'beau' && step === MODES.beau.lo && m > 40 && !warned) { warned = true; hud.toast('Ça rame ? Le mode Performances du menu sera plus fluide', 6); } if (probe && probe.stop) { if (m > probe.m * 1.35) probe = null; return; } if (probe && probe.up) { limit = step - 1; to = step - 1; probe = null; } else { if (!probe) probe = { from: step, m, n: 0 }; else if (++probe.n >= 3 && m > probe.m * .92) { to = limit = probe.from; probe = { stop: true, m }; fails = {}; } if (!probe.stop) { fails[step] = (fails[step] || 0) + 1; to = step - (m > 45 ? 3 : m > 30 ? 2 : 1); } } }      // aucun gain après trois baisses : la limite vient d'ailleurs (économie d'énergie…), on remet la qualité
  else { if (probe && !probe.stop) probe = null; if (m < 17.6 && step < limit && ++calm >= 7 * 2.5 ** Math.min(3, fails[step + 1] || 0))      /* un niveau déjà trop lourd n'est retenté que bien plus tard */ { calm = 0; to = step + 1; probe = { up: true }; } }
  to = within(to); if (to !== step) { step = to; store('bray.step.' + style, step); apply(); }
}
// ---- ombres : une zone par image quand on bouge, presque rien à l'arrêt
const pose = new THREE.Matrix4(); let still = 0, turn = 0; const fresh = () => { still = 0; };
function shadows() {
  const s = world.sun && world.sun.shadow; if (!s || !s.map) return; camera.updateMatrixWorld(); if (pose.equals(camera.matrixWorld) && !s.fresh) still++; else { still = 0; pose.copy(camera.matrixWorld); } if (s.fresh) s.fresh--;
  if (still > 2 && still % 3) return; turn = still > 2 ? (still % 12 ? 0 : 1) : 1 - turn; s.arm(turn); renderer.shadowMap.needsUpdate = true;
}
let mode = 'intro', last = performance.now(), t0 = last; const views = [[-250, 34, -40, .5], [-330, 16, -420, 2.6], [-60, 26, 60, 1.2]];
const intro = { a: 0 };
// cadence : 60 images par seconde au plus, 30 quand rien ne bouge, 5 derrière un menu
let drawn = 0, sleep = 0; function frame(now) {
  requestAnimationFrame(frame); if (window.__pause) return; const gap = now - drawn, idle = mode === 'walk' && !player.active; if (!idle && still > 60 && player.moving) still = 0; if (gap < (idle && !world.pending ? 190 : still > 60 ? 30 : 10.5)) return;
  const full = !idle && still <= 60; if (full && !sleep) adapt(gap); sleep = full ? 0 : 1; drawn = now; tick(Math.min(.05, (now - last) / 1000)); last = now;
}
function tick(dt) {
  if (mode === 'intro') { intro.a += dt * .02; const c = [-225, -95], r = 95; camera.position.set(c[0] + Math.cos(intro.a + .9) * r, 38, c[1] + Math.sin(intro.a + .9) * r); camera.lookAt(c[0], 14, c[1]); player.pos.set(c[0], 0, c[1]); }
  else if (mode === 'free') { /* caméra de contrôle */ } else player.step(dt);
  world.update(mode === 'free' ? camera.position : player.pos, dt); renderer.info.reset(); shadows(); post.render(scene, camera); hud.update(dt, mode);
}
const play = () => { if (mode === 'intro') { player.place(-262, -86, -1.05); hud.start(player); } mode = 'walk'; player.active = true; hud.menu(false); if (!touch) try { const p = canvas.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch (e) {} };
const pause = () => { if (mode !== 'walk' || !player.active) return; player.active = false; player.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); hud.menu(true); };
hud.onPlay = play; hud.onPause = pause; hud.onTeleport = () => { mode = 'walk'; play(); };
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !hud.mapOpen && !touch) pause(); });
addEventListener('keydown', e => { if (e.code === 'Escape' && mode === 'walk' && !document.pointerLockElement) player.active ? pause() : play(); });
canvas.addEventListener('click', () => { if (mode === 'walk' && player.active && !touch && !document.pointerLockElement) try { const p = canvas.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch (e) {} });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); $('load').textContent = 'La carte graphique a été interrompue. Recharge la page.'; });
(async () => {
  apply(); try { await world.init(p => hud.progress(p * .7)); hud.spots(); apply(); world.update(new THREE.Vector3(-225, 0, -95), 0); await world.leafP; } catch (e) { hud.fail(e); throw e; }
  requestAnimationFrame(frame); const n0 = Math.max(1, world.wanted.size); const w = setInterval(() => { const got = world.live.size; hud.progress(.7 + .3 * Math.min(1, got / Math.min(n0, 9))); if (got >= Math.min(n0, 9)) { clearInterval(w); hud.ready(); } }, 120);
})();
// accès de contrôle pour les vérifications automatiques
window.__bray = { THREE, post, world, player, camera, renderer, scene, hud, tick, setLevel, U, power, get step() { return STEPS[step]; }, get level() { return level; }, get style() { return style; }, auto: { adapt, reset: (v, l) => { style = v; restart(l && at(l, 1)); apply(); } }, get mode() { return mode; }, set mode(m) { mode = m; }, play };
