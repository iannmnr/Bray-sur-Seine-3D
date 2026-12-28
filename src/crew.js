// Équipe de fils d'arrière-plan ; si le navigateur n'en veut pas, le même travail se fait sur place.
import { JOBS } from './jobs.js';
const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8, SIZE = cores <= 2 || mem <= 2 ? 1 : cores >= 8 && mem >= 8 ? 3 : 2, PER = 2;
let team = null, id = 0; const wait = new Map(), queue = [];
function start() {
  team = []; if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return;
  try { new OffscreenCanvas(1, 1).getContext('2d').getImageData(0, 0, 1, 1); for (let i = 0; i < SIZE; i++) { const w = new Worker(new URL('worker.js', document.baseURI), { type: 'module' }), m = { w, n: 0, jobs: new Set() }; w.onmessage = ({ data: [k, r, e] }) => { const j = wait.get(k); wait.delete(k); m.jobs.delete(j); m.n--; e ? j.no(new Error(e)) : j.ok(r); next(); }; w.onerror = () => { team = team.filter(x => x !== m); for (const j of m.jobs) { wait.delete(j.id); queue.unshift(j); } m.jobs.clear(); next(); }; team.push(m); } } catch { team = []; }
}
function next() {
  while (queue.length) {
    if (!team.length) { const j = queue.shift(); (async () => JOBS[j.name](j.arg))().then(j.ok, j.no); continue; }
    const m = team.reduce((a, b) => b.n < a.n ? b : a); if (m.n >= PER) return; const j = queue.shift(); m.n++; m.jobs.add(j); wait.set(j.id, j); m.w.postMessage([j.id, j.name, j.arg]);
  }
}
export function job(name, arg, first) { if (!team) start(); return new Promise((ok, no) => { const j = { id: ++id, name, arg, ok, no }; first ? queue.unshift(j) : queue.push(j); next(); }); }
export function tell(name, arg) { if (!team) start(); JOBS[name](arg); for (const m of team) { const k = ++id; wait.set(k, { id: k, ok() {}, no() {} }); m.n++; m.w.postMessage([k, name, arg]); } }
