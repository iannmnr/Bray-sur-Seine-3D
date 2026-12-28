import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { Hud } from './hud.js';
import { U } from './materials.js';
import { Post } from './post.js';
const Q = new URLSearchParams(location.search), $ = i => document.getElementById(i), touch = matchMedia('(pointer: coarse)').matches;
if (Q.has('mat')) window.__mat = +Q.get('mat'); else if (touch) window.__mat = 512;
const QUALITY = {
  low: { r: 330, dpr: 1, sh: 1024, far: 90, obj: 45, tree: 22, mid: 60, ao: 0, grass: 0 }, medium: { r: 600, dpr: 1.25, ao: 1, ms: 4, grass: 20, sh: 2048, far: 140, obj: 75, tree: 45, mid: 120 }, high: { r: 950, dpr: 2, ao: 1, ms: 4, grass: 30, sh: 3072, far: 190, obj: 110, tree: 70, mid: 190 }
};
const canvas = $('view'); let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: false, reversedDepthBuffer: true, powerPreference: 'high-performance' }); }
catch (e) { $('load').innerHTML = "Ce navigateur n'arrive pas à démarrer la 3D (WebGL 2). Essaie avec une version récente de Chrome, Edge ou Firefox, et vérifie que l'accélération matérielle est activée."; throw e; }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .62; renderer.info.autoReset = false;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(68, 1, .12, 16000), world = new World(renderer, scene), player = new Player(world, camera, canvas), hud = new Hud(world, player), post = new Post(renderer);
let quality = Q.get('q') || localStorage.getItem('bray.q') || 'auto', level = quality === 'auto' ? (touch ? 'low' : 'medium') : quality;
function setLevel(l) { level = QUALITY[l] ? l : 'medium'; const q = QUALITY[level]; world.radius = q.r; world.near = { obj: q.obj, tree: q.tree, mid: q.mid, grass: q.grass }; world.dirtyR = world.poolDirty = true; if (world.sun) { const s = world.sun.shadow; s.mapSize.set(q.sh, q.sh); s.camera.far = q.far; if (s.map) { s.map.dispose(); s.map = null; } } U.shadowFar.value = q.far; size(); }
function size() { const q = QUALITY[level]; renderer.setPixelRatio(Math.min(devicePixelRatio, q.dpr) * (scale || 1)); renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.fov = innerWidth < innerHeight ? 82 : 68; camera.updateProjectionMatrix(); post.on = !!q.ao; if (q.ao) { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); post.size(v.x, v.y, q.ms); } else post.free(); }
let scale = 1; addEventListener('resize', size);
hud.onQuality = q => { quality = q; localStorage.setItem('bray.q', q); scale = 1; setLevel(q === 'auto' ? (touch ? 'low' : 'medium') : q); };
// ---- qualité automatique : baisse la définition puis le niveau si l'image rame
let acc = 0, cnt = 0, calm = 0; function adapt(dt) { if (quality !== 'auto' || document.hidden || world.pending) { acc = cnt = 0; return; } acc += dt; cnt++; if (acc < 2.5) return; const ms = acc / cnt * 1000; acc = cnt = 0; if (ms > 30) { calm = 0; if (scale > .7) { scale = Math.max(.65, scale - .15); size(); } else if (level !== 'low') { scale = 1; setLevel(level === 'high' ? 'medium' : 'low'); } } else if (ms < 17.5 && ++calm > 4) { calm = 0; if (scale < 1) { scale = Math.min(1, scale + .1); size(); } } }
let mode = 'intro', last = performance.now(), t0 = last; const views = [[-250, 34, -40, .5], [-330, 16, -420, 2.6], [-60, 26, 60, 1.2]];
const intro = { a: 0 };
function frame(now) {
  requestAnimationFrame(frame); if (window.__pause) return; tick(Math.min(.05, (now - last) / 1000)); last = now;
}
function tick(dt) {
  if (mode === 'intro') { intro.a += dt * .02; const c = [-225, -95], r = 95; camera.position.set(c[0] + Math.cos(intro.a + .9) * r, 38, c[1] + Math.sin(intro.a + .9) * r); camera.lookAt(c[0], 14, c[1]); player.pos.set(c[0], 0, c[1]); }
  else if (mode === 'free') { /* caméra de contrôle */ } else player.step(dt);
  world.update(mode === 'free' ? camera.position : player.pos, dt); renderer.info.reset(); post.render(scene, camera); hud.update(dt, mode); adapt(dt);
}
const play = () => { if (mode === 'intro') { player.place(-262, -86, -1.05); hud.start(player); } mode = 'walk'; player.active = true; hud.menu(false); if (!touch) try { const p = canvas.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch (e) {} };
const pause = () => { if (mode !== 'walk' || !player.active) return; player.active = false; player.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); hud.menu(true); };
hud.onPlay = play; hud.onPause = pause; hud.onTeleport = () => { mode = 'walk'; play(); };
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !hud.mapOpen && !touch) pause(); });
addEventListener('keydown', e => { if (e.code === 'Escape' && mode === 'walk' && !document.pointerLockElement) player.active ? pause() : play(); });
canvas.addEventListener('click', () => { if (mode === 'walk' && player.active && !touch && !document.pointerLockElement) try { const p = canvas.requestPointerLock(); p && p.catch && p.catch(() => {}); } catch (e) {} });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); $('load').textContent = 'La carte graphique a été interrompue. Recharge la page.'; });
(async () => {
  size(); try { await world.init(p => hud.progress(p * .7)); hud.spots(); setLevel(level); world.update(new THREE.Vector3(-225, 0, -95), 0); await world.leafP; } catch (e) { hud.fail(e); throw e; }
  requestAnimationFrame(frame); const n0 = Math.max(1, world.wanted.size); const w = setInterval(() => { const got = [...world.tiles.values()].filter(t => t.ready).length; hud.progress(.7 + .3 * Math.min(1, got / Math.min(n0, 9))); if (got >= Math.min(n0, 9)) { clearInterval(w); hud.ready(); } }, 120);
})();
// accès de contrôle pour les vérifications automatiques
window.__bray = { THREE, post, world, player, camera, renderer, scene, hud, tick, setLevel, U, get mode() { return mode; }, set mode(m) { mode = m; }, play };
