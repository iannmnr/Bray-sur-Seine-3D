import { signsMesh } from './signs.js';
import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { bin, bitmap, json, pad4 } from './data.js';
import * as M from './materials.js';
const { U } = M, H = 100;                       // décalage d'altitude des hauteurs codées
const lin = c => Math.pow(c, 2.2);
export class World {
  constructor(renderer, scene) { this.r = renderer; this.scene = scene; this.tiles = new Map(); this.wanted = new Set(); this.busy = 0; this.radius = 600; this.near = { obj: 75, tree: 48, mid: 130 }; this.poolAt = new THREE.Vector3(1e9, 0, 1e9); }
  async init(progress) {
    const step = (n => () => progress(++n / 10))(0), t = p => p.then(v => (step(), v));
    const [idx, sky, env, skyImg, kinds, trees, far, farH, mats, farB] = await Promise.all([t(json('w/world.json')), t(json('a/sky.json')), t(fetch('a/env.bin').then(r => r.arrayBuffer())), t(bitmap('a/sky.webp')), t(bin('a/kinds.bin')), t(bin('a/trees.bin')), t(bitmap('w/far.webp')), t(fetch('w/far.h').then(r => r.arrayBuffer())), t(this.materials()), t(bin('w/far.bin'))]);
    this.idx = idx; this.T = idx.tile; this.has = new Set(idx.tiles.map(k => k.join('_'))); this.lights(sky, new Uint16Array(env), skyImg); this.objects(kinds); this.trees(trees); this.farTerrain(far, new Uint16Array(farH)); this.wires();
    this.mWorld = M.worldMaterial(); this.dWorld = M.worldDepth(); this.mWater = M.waterMaterial(); this.mLod = M.lodMaterial(); this.mImp = M.impostorMaterial(); this.groundIndex(); this.horizon(farB); this.grassInit(); signsMesh(this.idx.signs || []).then(m => this.scene.add(m));
  }
  // tableaux de matières (couleur + relief)
  async materials(size = matSize()) {
    const [rep, a, n] = await Promise.all([json('a/mat.json'), fetch('a/mat.webp').then(r => r.blob()), fetch('a/nor.webp').then(r => r.blob())]); U.rep.value.set(rep);
    const make = async (blob, srgb) => {
      const L = rep.length, data = new Uint8Array(size * size * 4 * L), full = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), w = full.width / 3, cv = document.createElement('canvas'); cv.width = cv.height = size; const g = cv.getContext('2d', { willReadFrequently: true });
      for (let i = 0; i < L; i++) { g.drawImage(full, (i % 3) * w, Math.floor(i / 3) * w, w, w, 0, 0, size, size); data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4); }
      full.close(); const t = new THREE.DataArrayTexture(data, size, size, L); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = Math.min(8, this.r.capabilities.getMaxAnisotropy()); t.needsUpdate = true; t.onUpdate = () => { t.source.data.data = null; }; return t;
    };
    U.tMat.value = await make(a, true); U.tNor.value = await make(n, false);
  }
  lights(s, env, skyImg) {
    const az = 215 * Math.PI / 180, el = s.el * Math.PI / 180, d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); U.sunDir.value.copy(d); this.sunDir = d;
    const uSun = Math.atan2(d.z, d.x) / (2 * Math.PI) + .5, off = uSun - s.col / 360, W = 512, HH = 256, o = new Uint16Array(env.length), sh = Math.round(off * W);
    for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) { const a = (y * W + x) * 4, b = (y * W + ((x + sh) % W + W) % W) * 4; o[b] = env[a]; o[b + 1] = env[a + 1]; o[b + 2] = env[a + 2]; o[b + 3] = env[a + 3]; }
    const t = new THREE.DataTexture(o, W, HH, THREE.RGBAFormat, THREE.HalfFloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.colorSpace = THREE.LinearSRGBColorSpace; t.needsUpdate = true;
    const p = new THREE.PMREMGenerator(this.r); this.scene.environment = p.fromEquirectangular(t).texture; this.scene.environmentIntensity = 1.0; t.dispose(); p.dispose();
    const hz = new THREE.Color(...s.horizon); this.scene.fog = new THREE.FogExp2(hz.clone().lerp(new THREE.Color(.62, .70, .80), .35), .00020);
    const sun = this.sun = new SunLight(new THREE.Color(1.0, .905, .78), 4.6); sun.position.copy(d); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.far = 140; sun.shadow.bias = -.0004; sun.shadow.normalBias = .035; sun.shadow.radius = 2.2; this.scene.add(sun);
    const tx = new THREE.Texture(skyImg); tx.colorSpace = THREE.NoColorSpace; tx.wrapS = THREE.RepeatWrapping; tx.minFilter = THREE.LinearFilter; tx.generateMipmaps = false; tx.needsUpdate = true;
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, uniforms: { t: { value: tx }, off: { value: off }, part: { value: s.part }, mx: { value: s.max }, sun: { value: d }, hz: { value: this.scene.fog.color } }, vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1. ); }',
      fragmentShader: `uniform sampler2D t; uniform float off, part, mx; uniform vec3 sun, hz; varying vec3 d; void main() { vec3 v = normalize( d ); float u = atan( v.z, v.x ) / 6.2831853 + .5 - off, e = .5 - asin( clamp( v.y, -1., 1. ) ) / 3.14159265;
        vec3 c = pow( textureGrad( t, vec2( u, min( e / part, .925 ) ), vec2( 0. ), vec2( 0. ) ).rgb, vec3( 2.2 ) ) * mx; float s = max( dot( v, sun ), 0. ); c += vec3( 1., .93, .8 ) * ( pow( s, 5000. ) * 40. + pow( s, 300. ) * .8 + pow( s, 30. ) * .12 );
        c = mix( hz, c, smoothstep( -.01, .11, v.y ) ); gl_FragColor = vec4( c, 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
    const sky = this.sky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), m); sky.frustumCulled = false; sky.renderOrder = -10; this.scene.add(sky);
  }
  // relief lointain, sans les tuiles déjà chargées en détail
  farTerrain(img, h) {
    const [x0, z0, x1, z1] = this.idx.bounds, nx = Math.round((x1 - x0) / 25) + 1, nz = Math.round((z1 - z0) / 25) + 1, P = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2); this.fx = { nx, nz, x0, z1, h };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i, e = i === 0 || j === 0 || i === nx - 1 || j === nz - 1; P[k * 3] = x0 + i * 25 + (e ? (i === 0 ? -9000 : i === nx - 1 ? 9000 : 0) : 0); P[k * 3 + 1] = h[k] / 200 - H - .3; P[k * 3 + 2] = z1 - j * 25 + (e ? (j === 0 ? 9000 : j === nz - 1 ? -9000 : 0) : 0); uv[k * 2] = i / (nx - 1); uv[k * 2 + 1] = 1 - j / (nz - 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); this.farIdx = new Uint32Array((nx - 1) * (nz - 1) * 6); g.setIndex(new THREE.BufferAttribute(this.farIdx, 1)); this.farGeo = g;
    for (let j = 0, q = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; this.farIdx.set([a, a + 1, a + nx + 1, a, a + nx + 1, a + nx], q); q += 6; } g.computeVertexNormals(); g.computeBoundingSphere();
    const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8; t.needsUpdate = true; this.farImg = img;
    const m = new THREE.Mesh(g, M.farMaterial(t)); m.frustumCulled = false; this.scene.add(m); this.far = m; this.farDirty = true;
  }
  // maisons simplifiées et arbres de toute la zone
  horizon(d) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pad4(d.p), 4)); g.setAttribute('normal', new THREE.BufferAttribute(d.n, 4, true)); g.setAttribute('c4', new THREE.BufferAttribute(d.c, 4)); this.hzI = d.i; this.hzR = new Int32Array(d.r.buffer, d.r.byteOffset, d.r.length); g.setIndex(new THREE.BufferAttribute(new Uint32Array(d.i), 1));
    const m = new THREE.Mesh(g, M.horizonMaterial()); m.scale.setScalar(1 / 6); m.frustumCulled = false; m.matrixAutoUpdate = false; m.updateMatrix(); this.scene.add(m); this.hz = g;
    const t = new THREE.Mesh(impostors(d, 6), this.mImp); t.frustumCulled = false; this.scene.add(t); this.farTrees = t;
  }
  grassInit() {
    U.tBlade.value = M.grassTexture(); const P = [], V = [], I = []; for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3, c = Math.cos(a), s = Math.sin(a), n = k * 4; for (const [x, y] of [[-.5, 0], [.5, 0], [.5, 1], [-.5, 1]]) { P.push(x * c, y, x * s); V.push(x + .5, y); } I.push(n, n + 1, n + 2, n, n + 2, n + 3); }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(V, 2)); g.setIndex(I); this.grass = pool(g, M.grassMaterial(), null, this.scene); this.grass.mesh.castShadow = false;
  }
  // couleur et nature du sol lues dans les images de la tuile
  soil(t) { if (!t.px) { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(t.msk, 0, 0, 256, 256, 0, 0, 256, 256); const m = g.getImageData(0, 0, 256, 256).data; g.drawImage(t.img, 0, 0, 256, 256); t.px = [m, g.getImageData(0, 0, 256, 256).data]; } return t.px; }
  growGrass(p) {
    const R = this.near.grass || 0, G = this.grass, S = .33; G.n = 0; if (R) { const i0 = Math.floor((p.x - R) / S), i1 = Math.ceil((p.x + R) / S), j0 = Math.floor((p.z - R) / S), j1 = Math.ceil((p.z + R) / S);
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); h ^= h >>> 16; const a = (h & 255) / 255, b = (h >>> 8 & 255) / 255, c = (h >>> 16 & 255) / 255, x = (i + a) * S, z = (j + b) * S, d = Math.hypot(x - p.x, z - p.z); if (d > R) continue; const f = Math.min(1, (R - d) / (R * .45)); if (c > .2 + .8 * f) continue;
        const t = this.tileAt(x, z); if (!t) continue; const [m, o] = this.soil(t), u = Math.min(255, Math.max(0, Math.floor((x - t.cx + 125) * 1.024))), v = Math.min(255, Math.max(0, Math.floor((z - t.cz + 125) * 1.024))), k = (v * 256 + u) * 4; if (m[k] < 120 || m[k] / 255 * 1.25 < c) continue; if (this.inside(x, z) || this.paved(t, x, z)) continue; const wl = this.water(x, z), y = this.height(x, z); if (wl !== null && y < wl + .05) continue; const s = (.22 + .26 * c * c + .05 * a) * (.6 + .4 * f) * (m[k] / 255); G.put(x, y - .02, z, a * 6.28, .55 + .4 * b, s * .8 * (.35 + .65 * f), 0, o[k], o[k + 1], o[k + 2]); } }
    G.flush();
  }
  paved(t, x, z) { const u = Math.min(99, Math.max(0, Math.floor((x - t.cx + 125) / 2.5))), v = Math.min(99, Math.max(0, Math.floor((125 - (z - t.cz)) / 2.5))), l = t.d.low, k = v * 101 + u; return l[k] === 1 || l[k + 1] === 1 || l[k + 101] === 1 || l[k + 102] === 1; }
  updateHorizon() { const o = this.hz.index.array, R = this.hzR; let q = 0; for (let k = 0; k < R.length; k += 4) { const t = this.tiles.get(R[k] + '_' + R[k + 1]); if (t && t.ready) continue; o.set(this.hzI.subarray(R[k + 2], R[k + 3]), q); q += R[k + 3] - R[k + 2]; } this.hz.setDrawRange(0, q); this.hz.index.needsUpdate = true; }
  updateFar() {
    this.updateHorizon();
    const { nx, nz, x0, z1 } = this.fx, I = this.farIdx, T = this.T; let q = 0;
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const tk = Math.floor((x0 + i * 25 + 12) / T) + '_' + Math.floor((-(z1 - j * 25) + 12) / T), tl = this.tiles.get(tk); if (tl && tl.ready) continue; const a = j * nx + i; I[q++] = a; I[q++] = a + 1; I[q++] = a + nx + 1; I[q++] = a; I[q++] = a + nx + 1; I[q++] = a + nx; }
    this.farGeo.setDrawRange(0, q); this.farGeo.index.needsUpdate = true; this.farDirty = false;
  }
  wires() {
    const P = []; for (const w of this.idx.wires) for (let i = 0; i + 5 < w.length; i += 3) for (const o of [-.6, -.2, .2, .6]) {
      const a = w.slice(i, i + 3), b = w.slice(i + 3, i + 6), L = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, nx = -(b[2] - a[2]) / L * o, nz = (b[0] - a[0]) / L * o, n = 8, sag = L * L / 2600; let p = null;
      for (let k = 0; k <= n; k++) { const t = k / n, q = [a[0] + (b[0] - a[0]) * t + nx, a[1] + (b[1] - a[1]) * t + 7.55 - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t + nz]; if (p) P.push(...p, ...q); p = q; }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x20242a, transparent: true, opacity: .55, fog: false })); l.frustumCulled = false; this.scene.add(l);
  }
  // ---- objets répétés
  objects(k) {
    this.kinds = this.idx.kinds; this.metric = new Set(this.kinds.filter(n => !/^(win|door|garage|barn|shop|dormer|velux)/.test(n)));
    const mat = M.objectMaterial(), dep = M.objectDepth(); this.pools = this.kinds.map(n => {
      const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(k[n + '_p'], 3)); g.setAttribute('normal', new THREE.BufferAttribute(k[n + '_n'], 4, true)); g.setAttribute('c4', new THREE.BufferAttribute(k[n + '_c'], 4)); g.setIndex(new THREE.BufferAttribute(k[n + '_i'], 1)); return pool(g, mat, dep, this.scene);
    });
  }
  trees(t) {
    const leaf = this.leafP = bitmap('a/leaf.webp').then(img => { const x = new THREE.Texture(img); x.colorSpace = THREE.SRGBColorSpace; x.flipY = false; x.anisotropy = 4; x.needsUpdate = true; U.tLeaf.value = x; });
    const mat = M.treeMaterial(), dep = M.treeDepth(); this.treeGeo = [0, 1, 2, 3, 4].map(k => {
      const G = keep => {
        let P = t[`t${k}_p`], N = t[`t${k}_n`], uv = t[`t${k}_u`], c = t[`t${k}_c`], I = t[`t${k}_i`];
        if (keep < 1) { let s = c.length / 4; s = c.length / 2; let first = 0; while (first < s && c[first * 2] < 100) first++; const n = Math.floor((s - first) / 4 * keep) * 4, end = first + n; P = P.slice(0, end * 3); const f = Math.sqrt(1 / keep) * .92; for (let v = first; v < end; v += 4) for (let a = 0; a < 3; a++) { let m = 0; for (let j = 0; j < 4; j++) m += P[(v + j) * 3 + a] / 4; for (let j = 0; j < 4; j++) P[(v + j) * 3 + a] = m + (P[(v + j) * 3 + a] - m) * f; } I = I.filter(i => true); let q = 0; const J = []; for (let i = 0; i < I.length; i += 3) if (I[i] < end && I[i + 1] < end && I[i + 2] < end) J.push(I[i], I[i + 1], I[i + 2]); I = new Uint16Array(J); }
        const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('uvl', new THREE.BufferAttribute(uv, 2)); g.setAttribute('c2', new THREE.BufferAttribute(c, 2)); g.setIndex(new THREE.BufferAttribute(I, 1)); return g;
      }; return [G(1), G(.27)];
    });
    this.tFull = this.treeGeo.map(g => pool(g[0], mat, dep, this.scene)); this.tMid = this.treeGeo.map(g => pool(g[1], mat, dep, this.scene));
    this.leafP = leaf.then(() => this.captureTrees());
  }
  captureTrees() {
    const w = 256, h = 512, o = { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }, cam = new THREE.OrthographicCamera(-1.25, 1.25, 1.08, 0, -5, 5), sc = new THREE.Scene(), old = this.r.getRenderTarget(), cc = new THREE.Color(), ca = this.r.getClearAlpha(); this.r.getClearColor(cc); this.r.setClearColor(0, 0);
    for (const [key, nrm] of [['tImpA', false], ['tImpN', true]]) {
      const rt = new THREE.WebGLRenderTarget(w * 5, h, o), m = M.captureMaterial(nrm); this.r.setRenderTarget(rt); this.r.clear();
      this.treeGeo.forEach((g, k) => { const s = g[0], b = new THREE.BufferGeometry(); for (const a of ['position', 'normal', 'uvl', 'c2']) b.setAttribute(a, s.getAttribute(a)); b.setIndex(s.index); const ms = new THREE.Mesh(b, m); ms.frustumCulled = false; sc.add(ms); rt.viewport.set(k * w, 0, w, h); rt.scissor.set(k * w, 0, w, h); rt.scissorTest = true; const ac = this.r.autoClear; this.r.autoClear = false; this.r.setRenderTarget(rt); this.r.render(sc, cam); this.r.autoClear = ac; sc.remove(ms); });
      U[key].value = rt.texture;
    }
    this.r.setRenderTarget(old); this.r.setClearColor(cc, ca);
  }
  groundIndex() {
    const n = 101, I = new Uint16Array(100 * 100 * 6 + 400 * 6); let q = 0;
    for (let j = 0; j < 100; j++) for (let i = 0; i < 100; i++) { const a = j * n + i; I.set([a, a + 1, a + n + 1, a, a + n + 1, a + n], q); q += 6; }
    this.gI = new THREE.BufferAttribute(I.slice(0, q), 1);
  }
  // ---- chargement des tuiles autour du promeneur
  update(p, dt) {
    U.time.value += dt; const T = this.T, R = this.radius, ci = Math.floor(p.x / T), cj = Math.floor(-p.z / T), n = Math.ceil(R / T) + 1; this.sky.position.set(0, 0, 0);
    if (this.lastC !== ci + '_' + cj || this.dirtyR) {
      this.lastC = ci + '_' + cj; this.dirtyR = false; const want = []; for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) { const k = i + '_' + j; if (this.has.has(k) && this.dist(i, j, p) < R) want.push(k); } this.wanted = new Set(want);
      for (const [k, t] of this.tiles) if (t.ready && !this.wanted.has(k)) { const [i, j] = k.split('_').map(Number); if (this.dist(i, j, p) > R + 160) this.drop(k); }
    }
    if (this.busy < 4) { let best = null, bd = 1e9; for (const k of this.wanted) if (!this.tiles.has(k)) { const [i, j] = k.split('_').map(Number), d = this.dist(i, j, p); if (d < bd) { bd = d; best = k; } } if (best) this.load(best); }
    if (this.farDirty) this.updateFar();
    if (this.poolDirty || Math.hypot(p.x - this.poolAt.x, p.z - this.poolAt.z) > 5) this.refill(p);
  }
  dist(i, j, p) { const T = this.T, dx = Math.max(i * T - p.x, 0, p.x - (i + 1) * T), dz = Math.max(j * T + p.z, 0, -p.z - (j + 1) * T); return Math.hypot(dx, dz); }
  get pending() { let n = this.busy; for (const k of this.wanted) if (!this.tiles.has(k)) n++; return n; }
  async load(k) {
    this.busy++; const t = { ready: false }; this.tiles.set(k, t);
    try { const [d, a, m] = await Promise.all([bin(`w/${k}.bin`), bitmap(`w/${k}.webp`), bitmap(`w/${k}m.webp`)]); this.build(k, t, d, a, m); }
    catch (e) { console.warn('tuile', k, e.message); this.tiles.delete(k); this.has.delete(k); }
    this.busy--;
  }
  build(k, t, d, img, msk) {
    const [ti, tj] = k.split('_').map(Number), T = this.T, cx = (ti + .5) * T, cz = -(tj + .5) * T, n = 101, st = T / 100, g = t.group = new THREE.Group(); g.position.set(cx, 0, cz); t.cx = cx; t.cz = cz; t.d = d; t.h = d.h;
    const P = new Float32Array(n * n * 3), N = new Int8Array(n * n * 4), h = d.h, at = (i, j) => h[Math.min(100, Math.max(0, j)) * n + Math.min(100, Math.max(0, i))] / 200;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = j * n + i; P[q * 3] = i * st - T / 2; P[q * 3 + 1] = h[q] / 200 - H - (d.low[q] ? .045 : 0); P[q * 3 + 2] = T / 2 - j * st; const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * st), gz = -(at(i, j + 1) - at(i, j - 1)) / (2 * st), l = 127 / Math.hypot(gx, 1, gz); N[q * 4] = -gx * l; N[q * 4 + 1] = l; N[q * 4 + 2] = -gz * l; }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(P, 3)); gg.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); gg.setIndex(this.gI);
    const tex = (i, srgb, mip) => { const x = new THREE.Texture(i); x.flipY = false; x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; x.generateMipmaps = mip; x.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; x.anisotropy = mip ? 8 : 1; x.needsUpdate = true; return x; };
    const tO = tex(img, true, true), tM = tex(msk, false, false); t.mask = null; t.disp = [gg, tO, tM]; const gm = new THREE.Mesh(gg, M.groundMaterial(tO, tM, cx, cz, T)); gm.receiveShadow = true; gm.matrixAutoUpdate = false; t.disp.push(gm.material); g.add(gm); t.msk = msk; t.img = img;
    if (d.p) {
      const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(pad4(d.p), 4)); b.setAttribute('normal', new THREE.BufferAttribute(d.n, 4, true)); b.setAttribute('uvm', new THREE.BufferAttribute(d.u, 2)); b.setAttribute('c4', new THREE.BufferAttribute(d.c, 4)); b.setIndex(new THREE.BufferAttribute(d.i, 1));
      const m = new THREE.Mesh(b, this.mWorld); m.scale.setScalar(1 / 200); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = this.dWorld; box(b, d.p); g.add(m); t.disp.push(b);
    }
    if (d.wp) {
      const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.BufferAttribute(pad4(d.wp), 4)); const nn = new Int8Array(d.wp.length / 3 * 4); for (let i = 1; i < nn.length; i += 4) nn[i] = 127; b.setAttribute('normal', new THREE.BufferAttribute(nn, 4, true)); b.setIndex(new THREE.BufferAttribute(d.wi, 1)); box(b, d.wp);
      const m = new THREE.Mesh(b, this.mWater); m.scale.setScalar(1 / 200); m.receiveShadow = true; g.add(m); t.disp.push(b); t.water = raster(d, T);
    }
    if (d.ip) { const b = this.lodGeometry(d); const m = new THREE.Mesh(b, this.mLod); m.receiveShadow = false; g.add(m); t.disp.push(b); }
    t.grid = segGrid(d.sg, T); g.updateMatrixWorld(true); g.traverse(o => { o.matrixAutoUpdate = false; }); this.scene.add(g); t.ready = true; this.farDirty = this.poolDirty = true;
  }
  drop(k) { const t = this.tiles.get(k); this.scene.remove(t.group); t.disp.forEach(x => x.dispose()); this.tiles.delete(k); this.farDirty = this.poolDirty = true; }
  // fenêtres, portes… simplifiées, pour l'arrière-plan
  lodGeometry(d) {
    const P = [], N = [], C = [], I = [], K = this.kinds; let n = 0;
    const quad = (f, x0, x1, y0, y1, z, col, a) => { for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) { P.push(...f(x, y, z)); N.push(...f.n); C.push(col[0], col[1], col[2], a); } I.push(n, n + 1, n + 2, n, n + 2, n + 3); n += 4; };
    const free = (pts, nr, col, a) => { for (const p of pts) { P.push(...p); N.push(...nr); C.push(col[0], col[1], col[2], a); } I.push(n, n + 1, n + 2, n, n + 2, n + 3); n += 4; };
    for (let i = 0; i < d.ip.length / 3; i++) {
      const k = K[d.ic[i * 4]], x = d.ip[i * 3] / 200, y = d.ip[i * 3 + 1] / 200, z = d.ip[i * 3 + 2] / 200, yaw = d.ir[i * 3] / 65535 * 2 * Math.PI + Math.PI / 2, w = d.ir[i * 3 + 1] / 100, h = d.ir[i * 3 + 2] / 100, c = Math.cos(yaw), s = Math.sin(yaw), T = [d.ic[i * 4 + 1], d.ic[i * 4 + 2], d.ic[i * 4 + 3]], G = [38, 44, 52];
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
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); const nn = new Int8Array(N.length / 3 * 4); for (let i = 0; i < N.length / 3; i++) { nn[i * 4] = N[i * 3]; nn[i * 4 + 1] = N[i * 3 + 1]; nn[i * 4 + 2] = N[i * 3 + 2]; } g.setAttribute('normal', new THREE.BufferAttribute(nn, 4, true)); g.setAttribute('c4', new THREE.BufferAttribute(new Uint8Array(C), 4)); g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(I, 1) : new THREE.Uint16BufferAttribute(I, 1)); return g;
  }
  // détail maximal autour du promeneur
  refill(p) {
    this.poolAt.copy(p); this.poolDirty = false; const { obj, tree, mid } = this.near; for (const q of [...this.pools, ...this.tFull, ...this.tMid]) q.n = 0; U.hole.value.set(p.x, 0, p.z, obj - 1); U.holeT.value.set(p.x, 0, p.z, mid - 1);
    for (const t of this.tiles.values()) {
      if (!t.ready) continue; const { d, cx, cz } = t, far = Math.max(Math.abs(p.x - cx), Math.abs(p.z - cz)) - this.T / 2; if (far > mid) continue;
      if (d.ip && far < obj) for (let i = 0; i < d.ip.length / 3; i++) { const x = cx + d.ip[i * 3] / 200, z = cz + d.ip[i * 3 + 2] / 200; if ((x - p.x) ** 2 + (z - p.z) ** 2 > obj * obj) continue; const k = d.ic[i * 4], name = this.kinds[k], me = this.metric.has(name), v = name === 'velux'; this.pools[k].put(x, d.ip[i * 3 + 1] / 200, z, d.ir[i * 3] / 65535 * 2 * Math.PI + Math.PI / 2, me ? 1 : d.ir[i * 3 + 1] / 100, me ? 1 : d.ir[i * 3 + 2] / 100, v ? d.ic[i * 4 + 1] * Math.PI / 180 : 0, d.ic[i * 4 + 1], d.ic[i * 4 + 2], d.ic[i * 4 + 3]); }
      if (d.tp) for (let i = 0; i < d.tp.length / 3; i++) { const x = cx + d.tp[i * 3] / 200, z = cz + d.tp[i * 3 + 2] / 200, q = (x - p.x) ** 2 + (z - p.z) ** 2; if (q > mid * mid) continue; const [r, g, b] = treeTint(d.tr[i * 4 + 3]); (q < tree * tree ? this.tFull : this.tMid)[d.tr[i * 4]].put(x, d.tp[i * 3 + 1] / 200, z, d.tr[i * 4 + 3] / 255 * 6.283, d.tr[i * 4 + 1] / 25, d.tr[i * 4 + 2] / 5, 0, r, g, b); }
    }
    for (const q of [...this.pools, ...this.tFull, ...this.tMid]) q.flush(); this.growGrass(p);
  }
  // ---- sol et obstacles
  tileAt(x, z) { const t = this.tiles.get(Math.floor(x / this.T) + '_' + Math.floor(-z / this.T)); return t && t.ready ? t : null; }
  height(x, z) {
    const t = this.tileAt(x, z); if (!t) return null; const s = this.T / 100, fx = (x - t.cx + this.T / 2) / s, fy = (this.T / 2 - (z - t.cz)) / s, i = Math.min(99, Math.max(0, Math.floor(fx))), j = Math.min(99, Math.max(0, Math.floor(fy))), a = fx - i, b = fy - j, h = t.h, q = j * 101 + i, h00 = h[q], h10 = h[q + 1], h01 = h[q + 101], h11 = h[q + 102];
    return (a >= b ? h00 + (h10 - h00) * a + (h11 - h10) * b : h00 + (h11 - h01) * a + (h01 - h00) * b) / 200 - H;
  }
  water(x, z) { const t = this.tileAt(x, z); if (!t || !t.water) return null; const i = Math.floor((x - t.cx + this.T / 2) / 2.5), j = Math.floor((z - t.cz + this.T / 2) / 2.5), v = t.water[Math.min(99, Math.max(0, j)) * 100 + Math.min(99, Math.max(0, i))]; return v > -999 ? v : null; }
  deck(x, z, y) {
    let best = null; for (const b of this.idx.bridges) for (let i = 0; i + 1 < b.p.length; i++) { const [ax, ay, az] = b.p[i], [bx, by, bz] = b.p[i + 1], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz; if (!L) continue; const t = ((x - ax) * dx + (z - az) * dz) / L; if (t < -.02 || t > 1.02) continue; const o = Math.abs((x - ax) * dz - (z - az) * dx) / Math.sqrt(L); if (o > b.w) continue; const h = ay + (by - ay) * t + .05; if (y > h - 1.2 && (best === null || h > best)) best = h; } return best;
  }
  inside(x, z) { const t = this.tileAt(x, z), b = t && t.d.bm; if (!b) return false; const k = Math.min(249, Math.max(0, Math.floor(z - t.cz + 125))) * 250 + Math.min(249, Math.max(0, Math.floor(x - t.cx + 125))); return (b[k >> 3] >> (7 - (k & 7)) & 1) === 1; }
  // un bâtiment rangé dans une tuile peut dépasser sur la voisine : on interroge aussi celle-ci
  obstacles(x, z, fn) {
    const T = this.T, seen = []; for (const ox of [-45, 45]) for (const oz of [-45, 45]) { const t = this.tileAt(x + ox, z + oz); if (!t || !t.d.sg || seen.includes(t)) continue; seen.push(t); const u = x - t.cx + 200, v = z - t.cz + 200, cells = [];
      for (const a of [-.6, .6]) for (const b of [-.6, .6]) { const k = Math.floor((u + a) / 4) * 1000 + Math.floor((v + b) / 4); if (cells.includes(k)) continue; cells.push(k); const c = t.grid.get(k); if (c) for (const q of c) fn(t.d.sg, q * 6, t.cx, t.cz); } }
  }
}
export const matSize = () => (window.__mat || 1024);
const treeTint = v => { const a = (v * 13 % 256) / 255, b = (v * 29 % 256) / 255; return [150 + 60 * a, 165 + 35 * b, 130 + 45 * a * b]; };
function box(g, p) { let a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], p[i + k]); b[k] = Math.max(b[k], p[i + k]); } g.boundingBox = new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b)); g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere()); }
function pool(g, mat, dep, scene) {
  let cap = 64; const mk = c => { q.P = new Float32Array(c * 3); q.A = new Float32Array(c * 4); q.C = new Uint8Array(c * 4); g.setAttribute('iP', new THREE.InstancedBufferAttribute(q.P, 3)); g.setAttribute('iA', new THREE.InstancedBufferAttribute(q.A, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(q.C, 4)); };
  const q = { n: 0, L: [], put(...a) { this.L.length = this.n; this.L.push(a); this.n++; }, flush() { const n = this.n; if (n > cap) { while (cap < n) cap *= 2; g.dispose(); mk(cap); } for (let i = 0; i < n; i++) { const a = this.L[i]; this.P[i * 3] = a[0]; this.P[i * 3 + 1] = a[1]; this.P[i * 3 + 2] = a[2]; this.A[i * 4] = a[3]; this.A[i * 4 + 1] = a[4]; this.A[i * 4 + 2] = a[5]; this.A[i * 4 + 3] = a[6]; this.C[i * 4] = a[7]; this.C[i * 4 + 1] = a[8]; this.C[i * 4 + 2] = a[9]; } for (const k of ['iP', 'iA', 'iC']) g.getAttribute(k).needsUpdate = true; g.instanceCount = n; m.visible = n > 0; } };
  mk(cap); const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; if (dep) m.customDepthMaterial = dep; m.visible = false; scene.add(m); q.mesh = m; return q;
}
function impostors(d, Qz) {
  const n = d.tp.length / 3, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const P = new Float32Array(n * 3), A = new Float32Array(n * 4), C = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { P[i * 3] = d.tp[i * 3] / Qz; P[i * 3 + 1] = d.tp[i * 3 + 1] / Qz; P[i * 3 + 2] = d.tp[i * 3 + 2] / Qz; A[i * 4] = d.tr[i * 4 + 3] / 255 * 6.283; A[i * 4 + 1] = d.tr[i * 4 + 1] / 25; A[i * 4 + 2] = d.tr[i * 4 + 2] / 5; A[i * 4 + 3] = d.tr[i * 4]; const c = treeTint(d.tr[i * 4 + 3]); C.set(c, i * 4); }
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 3)); g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.instanceCount = n; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 10, 0), 200); return g;
}
function raster(d, T) {
  const o = new Float32Array(1e4).fill(-1e3), p = d.wp, I = d.wi; for (let q = 0; q < I.length; q += 3) { const v = [0, 1, 2].map(k => [p[I[q + k] * 3] / 200 + T / 2, p[I[q + k] * 3 + 1] / 200, p[I[q + k] * 3 + 2] / 200 + T / 2]), [a, b, c] = v, D = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]); if (!D) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) / 2.5)), x1 = Math.min(99, Math.floor(Math.max(a[0], b[0], c[0]) / 2.5)), y0 = Math.max(0, Math.floor(Math.min(a[2], b[2], c[2]) / 2.5)), y1 = Math.min(99, Math.floor(Math.max(a[2], b[2], c[2]) / 2.5));
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { const X = i * 2.5 + 1.25, Z = j * 2.5 + 1.25, u = ((b[2] - c[2]) * (X - c[0]) + (c[0] - b[0]) * (Z - c[2])) / D, w = ((c[2] - a[2]) * (X - c[0]) + (a[0] - c[0]) * (Z - c[2])) / D; if (u > -.02 && w > -.02 && u + w < 1.02) o[j * 100 + i] = a[1]; } } return o;
}
function segGrid(s, T) {
  const m = new Map(); if (!s) return m; for (let q = 0; q < s.length / 6; q++) { const x0 = s[q * 6] / 100 + 200, z0 = s[q * 6 + 1] / 100 + 200, x1 = s[q * 6 + 2] / 100 + 200, z1 = s[q * 6 + 3] / 100 + 200, L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.ceil(L / 1.5)); let last = -1; for (let i = 0; i <= n; i++) { const k = Math.floor((x0 + (x1 - x0) * i / n) / 4) * 1000 + Math.floor((z0 + (z1 - z0) * i / n) / 4); if (k === last) continue; last = k; const c = m.get(k); if (!c) m.set(k, [q]); else if (c[c.length - 1] !== q) c.push(q); } } return m;
}
