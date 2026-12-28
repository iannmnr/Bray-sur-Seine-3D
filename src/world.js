import * as THREE from 'three';
import { signsMesh } from './signs.js';
import { Sun } from './sun.js';
import { load, bin, bitmap, json, pad4 } from './data.js';
import { job, tell } from './crew.js';
import { treeTint } from './jobs.js';
import * as M from './materials.js';
const { U } = M, H = 100, id = (i, j) => (i + 512) * 1024 + j + 512;      // H : décalage d'altitude des hauteurs codées ; id : numéro d'une tuile
// attribut dont la copie en mémoire vive est libérée une fois envoyée à la carte graphique
const gpu = (a, n, norm = false) => new THREE.BufferAttribute(a, n, norm).onUpload(function () { this.array = null; });
export class World {
  // ordre de dessin : d'abord ce qui cache le plus, en dernier ce qui coûte le plus par point
  order() { const o = [[this.mWorld, 0], [this.mLod, 1], [this.mWater, 3], [this.mFence, 6]]; for (const [m, n] of o) m.userData.order = n; for (const q of this.pools) q.mesh.renderOrder = 1; for (const q of this.tFull) q.mesh.renderOrder = 4; for (const q of this.tMid) q.mesh.renderOrder = 5; this.grass.mesh.renderOrder = 6; this.far.renderOrder = 7; this.hzMesh.renderOrder = 7; this.farTrees.renderOrder = 8; }
  constructor(renderer, scene) { this.r = renderer; this.scene = scene; this.tiles = new Map(); this.wanted = new Set(); this.live = new Map(); this.busy = 0; this.done = []; this.radius = 600; this.near = { obj: 75, tree: 48, mid: 130, fine: 45 }; this.poolAt = new THREE.Vector3(1e9, 0, 1e9); }
  async init(progress) {
    const mat0 = this.mat;
    const gl = this.r.getContext(); this.bc = !!(gl.getExtension('WEBGL_compressed_texture_s3tc') && gl.getExtension('WEBGL_compressed_texture_s3tc_srgb')); this.aniso = Math.min(8, this.r.capabilities.getMaxAnisotropy()); M.noiseTexture();
    const step = (n => () => progress(++n / 10))(0), t = p => p.then(v => (step(), v)), idxP = json('w/world.json').then(v => (tell('init', { kinds: v.kinds }), v));
    const [idx, sky, env, skyImg, kinds, trees, far, farH, , farB] = await Promise.all([t(idxP), t(json('a/sky.json')), t(load('a/env.bin').then(r => r.arrayBuffer())), t(this.skyImage()), t(bin('a/kinds.bin')), t(bin('a/trees.bin')), t(job('image', { url: 'w/far.webp', w: 2048, h: 4096, on: this.bc, max: this.bc ? 4096 : 2048 })), t(load('w/far.h').then(r => r.arrayBuffer())), t(this.materials()), t(bin('w/far.bin'))]);
    this.idx = idx; this.T = idx.tile; this.has = new Set(idx.tiles.map(k => k.join('_'))); this.lights(sky, new Uint16Array(env), skyImg); this.objects(kinds); this.trees(trees); this.farTerrain(this.texture(far, true, this.aniso), new Uint16Array(farH)); this.wires();
    this.mWorld = M.worldMaterial(); this.mFence = M.fenceMaterial(); this.mWater = M.waterMaterial(); this.mLod = M.lodMaterial(); this.mImp = M.impostorMaterial(); this.groundIndex(); this.horizon(farB); this.grassInit(); this.order(); signsMesh(this.idx.signs || []).then(m => this.scene.add(m)); if (this.mat !== mat0) this.skyImage().then(im => this.setSky(im));
  }
  // texture préparée en arrière-plan : niveaux compressés, ou pixels bruts si la carte graphique ne sait pas les lire
  texture(o, srgb, aniso) {
    const t = o.mips ? new THREE.CompressedTexture(o.mips, o.w, o.h, o.mips[0].data.length > o.w * o.h * .75 ? THREE.RGBA_S3TC_DXT5_Format : THREE.RGB_S3TC_DXT1_Format) : new THREE.DataTexture(o.raw, o.w, o.h);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = !o.mips; t.anisotropy = aniso; t.needsUpdate = true; t.onUpdate = () => { if (o.mips) t.mipmaps = []; else t.source.data = { data: null, width: o.w, height: o.h }; }; return t;
  }
  // tableaux de matières (couleur + relief)
  async materials(size = this.mat || 1024) {
    const want = this.matWant = size; if (!this.bc) size = 512; const rep = await json('a/mat.json'), L = rep.length; U.rep.value.set(rep);
    const make = async kind => {
      const all = await Promise.all(rep.map((_, i) => job('layer', { kind, size, i, on: this.bc }))); let t;
      if (this.bc) { const mips = all[0].mips.map((m, l) => { const n = m.data.length, d = new Uint8Array(n * L); all.forEach((a, i) => d.set(a.mips[l].data, i * n)); return { data: d, width: m.width, height: m.height }; }); t = new THREE.CompressedArrayTexture(mips, size, size, L, kind === 'n' ? THREE.RGBA_S3TC_DXT5_Format : THREE.RGB_S3TC_DXT1_Format); t.generateMipmaps = false; }
      else { const d = new Uint8Array(size * size * 4 * L); all.forEach((a, i) => d.set(a.raw, i * size * size * 4)); t = new THREE.DataArrayTexture(d, size, size, L); t.generateMipmaps = true; }
      t.colorSpace = kind === 'c' ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = this.aniso; t.needsUpdate = true; t.onUpdate = () => { if (this.bc) t.mipmaps = []; else t.source.data.data = null; }; return t;
    };
    const [c, n] = await Promise.all([make('c'), make('n')]); if (this.matWant !== want) { c.dispose(); n.dispose(); return; } for (const [k, t] of [['tMat', c], ['tNor', n]]) { const o = U[k].value; U[k].value = t; if (o) o.dispose(); }
  }
  get small() { return (this.mat || 1024) < 1024; }
  // changement de mode en cours de balade : matières, ciel et feuillages rechargés à la bonne finesse
  async sharpen(size) { if (size === (this.mat || 1024)) return; this.mat = size; if (this.bc) this.materials(size); this.loadLeaf(); if (this.sky) { const im = await this.skyImage(); if (this.mat === size) this.setSky(im); else im.close(); } }
  skyImage() { return bitmap('a/sky.webp', this.small ? { resizeWidth: 2048, resizeHeight: 552 } : {}); }
  setSky(img) { const x = new THREE.Texture(img); x.colorSpace = THREE.NoColorSpace; x.wrapS = THREE.RepeatWrapping; x.minFilter = THREE.LinearFilter; x.generateMipmaps = false; x.needsUpdate = true; x.onUpdate = () => { img.close(); }; const u = this.sky.material.uniforms.t, o = u.value; u.value = x; if (o) o.dispose(); }
  loadLeaf() { const w = this.mat; return bitmap('a/leaf.webp', this.small ? { resizeWidth: 1024, resizeHeight: 256 } : {}).then(img => { if (w !== this.mat) return img.close(); const x = new THREE.Texture(img), o = U.tLeaf.value; x.colorSpace = THREE.SRGBColorSpace; x.flipY = false; x.anisotropy = 4; x.needsUpdate = true; x.onUpdate = () => { img.close(); }; U.tLeaf.value = x; if (o) o.dispose(); }); }
  lights(s, env, skyImg) {
    const az = 215 * Math.PI / 180, el = s.el * Math.PI / 180, d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); U.sunDir.value.copy(d); this.sunDir = d;
    const uSun = Math.atan2(d.z, d.x) / (2 * Math.PI) + .5, off = uSun - s.col / 360, W = 512, HH = 256, o = new Uint16Array(env.length), sh = Math.round(off * W);
    for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) { const a = (y * W + x) * 4, b = (y * W + ((x + sh) % W + W) % W) * 4; o[b] = env[a]; o[b + 1] = env[a + 1]; o[b + 2] = env[a + 2]; o[b + 3] = env[a + 3]; }
    const t = new THREE.DataTexture(o, W, HH, THREE.RGBAFormat, THREE.HalfFloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.colorSpace = THREE.LinearSRGBColorSpace; t.needsUpdate = true;
    const p = new THREE.PMREMGenerator(this.r); this.scene.environment = p.fromEquirectangular(t).texture; this.scene.environmentIntensity = 1.0; t.dispose(); p.dispose();
    const hz = new THREE.Color(...s.horizon); this.scene.fog = new THREE.FogExp2(hz.clone().lerp(new THREE.Color(.62, .70, .80), .35), .00020);
    const sun = this.sun = new Sun(new THREE.Color(1.0, .905, .78), 4.6); sun.position.copy(d); sun.castShadow = true; sun.shadow.camera.far = 140; sun.shadow.bias = -.0004; sun.shadow.normalBias = .035; sun.shadow.radius = 2.2; this.scene.add(sun);
    const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { t: { value: null }, off: { value: off }, part: { value: s.part }, mx: { value: s.max }, sun: { value: d }, hz: { value: this.scene.fog.color } }, vertexShader: `varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1. ); gl_Position.z = ${this.r.capabilities.reversedDepthBuffer ? '0.' : 'gl_Position.w'}; }`,
      fragmentShader: `uniform sampler2D t; uniform float off, part, mx; uniform vec3 sun, hz; varying vec3 d; void main() { vec3 v = normalize( d ); float u = atan( v.z, v.x ) / 6.2831853 + .5 - off, e = .5 - asin( clamp( v.y, -1., 1. ) ) / 3.14159265;
        vec3 c = pow( textureGrad( t, vec2( u, min( e / part, .925 ) ), vec2( 0. ), vec2( 0. ) ).rgb, vec3( 2.2 ) ) * mx; float s = max( dot( v, sun ), 0. ); c += vec3( 1., .93, .8 ) * ( pow( s, 5000. ) * 40. + pow( s, 300. ) * .8 + pow( s, 30. ) * .12 );
        c = mix( hz, c, smoothstep( -.01, .11, v.y ) ); gl_FragColor = vec4( c, 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - .5 ) / 255.; }` });
    const sky = this.sky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), m); this.setSky(skyImg); sky.frustumCulled = false; sky.renderOrder = 10;      /* dessiné en dernier : seulement là où rien ne le cache */ this.scene.add(sky);
  }
  // relief lointain, sans les tuiles déjà chargées en détail
  farTerrain(t, h) {
    const [x0, z0, x1, z1] = this.idx.bounds, nx = Math.round((x1 - x0) / 25) + 1, nz = Math.round((z1 - z0) / 25) + 1, P = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2); this.fx = { nx, nz, x0, z1, h };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i, e = i === 0 || j === 0 || i === nx - 1 || j === nz - 1; P[k * 3] = x0 + i * 25 + (e ? (i === 0 ? -9000 : i === nx - 1 ? 9000 : 0) : 0); P[k * 3 + 1] = h[k] / 200 - H - .3; P[k * 3 + 2] = z1 - j * 25 + (e ? (j === 0 ? 9000 : j === nz - 1 ? -9000 : 0) : 0); uv[k * 2] = i / (nx - 1); uv[k * 2 + 1] = 1 - j / (nz - 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); this.farIdx = new Uint32Array((nx - 1) * (nz - 1) * 6); g.setIndex(new THREE.BufferAttribute(this.farIdx, 1)); this.farGeo = g;
    for (let j = 0, q = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; this.farIdx.set([a, a + 1, a + nx + 1, a, a + nx + 1, a + nx], q); q += 6; } g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, M.farMaterial(t)); m.frustumCulled = false; this.scene.add(m); this.far = m; this.farDirty = true;
  }
  // maisons simplifiées et arbres de toute la zone
  horizon(d) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pad4(d.p), 4)); g.setAttribute('normal', new THREE.BufferAttribute(d.n, 4, true)); g.setAttribute('c4', new THREE.BufferAttribute(d.c, 4)); this.hzI = d.i; this.hzR = new Int32Array(d.r.buffer, d.r.byteOffset, d.r.length); g.setIndex(new THREE.BufferAttribute(new Uint32Array(d.i), 1));
    const m = new THREE.Mesh(g, M.horizonMaterial()); m.scale.setScalar(1 / 6); m.frustumCulled = false; m.matrixAutoUpdate = false; m.updateMatrix(); this.scene.add(m); this.hz = g; this.hzMesh = m;
    const t = new THREE.Mesh(impostors(d, 6), this.mImp); t.frustumCulled = false; this.scene.add(t); this.farTrees = t;
  }
  grassInit() {
    U.tBlade.value = M.grassTexture(); const P = [], V = [], I = []; for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3, c = Math.cos(a), s = Math.sin(a), n = k * 4; for (const [x, y] of [[-.5, 0], [.5, 0], [.5, 1], [-.5, 1]]) { P.push(x * c, y, x * s); V.push(x + .5, y); } I.push(n, n + 1, n + 2, n, n + 2, n + 3); }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(V, 2)); g.setIndex(I); this.grass = pool(g, M.grassMaterial(), null, this.scene, 0);
  }
  // herbe semée par petites tranches, quelques lignes par image, pour ne jamais bloquer la marche
  * growGrass(p) {
    const R = this.near.grass || 0, G = this.grass, S = .33, px = p.x, pz = p.z; G.n = 0; if (R) { const i0 = Math.floor((px - R) / S), i1 = Math.ceil((px + R) / S), j0 = Math.floor((pz - R) / S), j1 = Math.ceil((pz + R) / S); let n = 0;
      for (let j = j0; j < j1; j++) {
        if (++n % 6 === 0) yield; const w = Math.sqrt(Math.max(0, R * R - Math.max(0, Math.abs((j + .5) * S - pz) - S) ** 2)) + S, a0 = Math.max(i0, Math.floor((px - w) / S)), a1 = Math.min(i1, Math.ceil((px + w) / S));
        for (let i = a0; i < a1; i++) { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); h ^= h >>> 16; const a = (h & 255) / 255, b = (h >>> 8 & 255) / 255, c = (h >>> 16 & 255) / 255, x = (i + a) * S, z = (j + b) * S, d = Math.sqrt((x - px) ** 2 + (z - pz) ** 2); if (d > R) continue; const f = Math.min(1, (R - d) / (R * .45)); if (c > .2 + .8 * f) continue;
          const t = this.tileAt(x, z); if (!t) continue; const o = t.d.soil, u = Math.min(255, Math.max(0, Math.floor((x - t.cx + 125) * 1.024))), v = Math.min(255, Math.max(0, Math.floor((z - t.cz + 125) * 1.024))), k = (v * 256 + u) * 4, m = o[k + 3]; if (m < 120 || m / 255 * 1.25 < c) continue; if (this.inside(x, z) || this.paved(t, x, z)) continue; const wl = this.water(x, z), y = this.height(x, z); if (wl !== null && y < wl + .05) continue; const s = (.22 + .26 * c * c + .05 * a) * (.6 + .4 * f) * (m / 255); G.put(x, y - .02, z, a * 6.28, .55 + .4 * b, s * .8 * (.35 + .65 * f), 0, o[k], o[k + 1], o[k + 2]); } } }
    G.flush();
  }
  paved(t, x, z) { const u = Math.min(99, Math.max(0, Math.floor((x - t.cx + 125) / 2.5))), v = Math.min(99, Math.max(0, Math.floor((125 - (z - t.cz)) / 2.5))), l = t.d.low, k = v * 101 + u; return l[k] === 1 || l[k + 1] === 1 || l[k + 101] === 1 || l[k + 102] === 1; }
  updateHorizon() { const x = this.hz.index, o = x.array, R = this.hzR; let q = 0; for (let k = 0; k < R.length; k += 4) { if (this.live.has(id(R[k], R[k + 1]))) continue; o.set(this.hzI.subarray(R[k + 2], R[k + 3]), q); q += R[k + 3] - R[k + 2]; } this.hz.setDrawRange(0, q); part(x, q); }
  // relief au loin : maille de 25 m autour des tuiles détaillées, de 50 m au-delà
  updateFar(p) {
    this.updateHorizon(); const { nx, nz, x0, z1 } = this.fx, I = this.farIdx, T = this.T, B = T / 25, ti = Math.round(x0 / T), tj = Math.round(-z1 / T), R = this.radius + 500; let q = 0;
    for (let b = 0; b * B < nz - 1; b++) for (let a = 0; a * B < nx - 1; a++) { if (this.live.has(id(ti + a, tj + b))) continue; const s = this.dist(ti + a, tj + b, p) < R ? 1 : 2; for (let j = b * B; j < Math.min(nz - 1, (b + 1) * B); j += s) for (let i = a * B; i < Math.min(nx - 1, (a + 1) * B); i += s) { const c = j * nx + i, u = s * nx; I[q++] = c; I[q++] = c + s; I[q++] = c + u + s; I[q++] = c; I[q++] = c + u + s; I[q++] = c + u; } }
    this.farGeo.setDrawRange(0, q); part(this.farGeo.index, q); this.farDirty = false; this.farAt = performance.now();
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
    this.kinds = this.idx.kinds;
    const mat = M.objectMaterial(), dep = M.objectDepth(); this.pools = this.kinds.map(n => {
      const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(k[n + '_p'], 3)); g.setAttribute('normal', new THREE.BufferAttribute(k[n + '_n'], 4, true)); g.setAttribute('c4', new THREE.BufferAttribute(k[n + '_c'], 4)); g.setIndex(new THREE.BufferAttribute(k[n + '_i'], 1)); return pool(g, mat, dep, this.scene, /^(win|door|velux|garage|shop)/.test(n) ? 1 : 2);
    });
  }
  trees(t) {
    const leaf = this.leafP = this.loadLeaf();
    const mat = M.treeMaterial(), dep = M.treeDepth(); this.treeGeo = [0, 1, 2, 3, 4].map(k => {
      const G = keep => {
        let P = t[`t${k}_p`], N = t[`t${k}_n`], uv = t[`t${k}_u`], c = t[`t${k}_c`], I = t[`t${k}_i`];
        if (keep < 1) { let s = c.length / 4; s = c.length / 2; let first = 0; while (first < s && c[first * 2] < 100) first++; const n = Math.floor((s - first) / 4 * keep) * 4, end = first + n; P = P.slice(0, end * 3); const f = Math.sqrt(1 / keep) * .92; for (let v = first; v < end; v += 4) for (let a = 0; a < 3; a++) { let m = 0; for (let j = 0; j < 4; j++) m += P[(v + j) * 3 + a] / 4; for (let j = 0; j < 4; j++) P[(v + j) * 3 + a] = m + (P[(v + j) * 3 + a] - m) * f; } I = I.filter(i => true); let q = 0; const J = []; for (let i = 0; i < I.length; i += 3) if (I[i] < end && I[i + 1] < end && I[i + 2] < end) J.push(I[i], I[i + 1], I[i + 2]); I = new Uint16Array(J); }
        const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('uvl', new THREE.BufferAttribute(uv, 2)); g.setAttribute('c2', new THREE.BufferAttribute(c, 2)); g.setIndex(new THREE.BufferAttribute(I, 1)); return g;
      }; return [G(1), G(.27)];
    });
    this.tFull = this.treeGeo.map(g => pool(g[0], mat, dep, this.scene, 2)); this.tMid = this.treeGeo.map(g => pool(g[1], mat, dep, this.scene, 2));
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
  // trois finesses de maille pour le sol (2,5 / 5 / 10 m) ; les bords gardent toujours la maille fine, donc aucun trou entre tuiles
  groundIndex() {
    const n = 101; this.gI = [1, 2, 4].map(s => {
      const I = []; for (let j = 0; j < 100; j += s) for (let i = 0; i < 100; i += s) {
        const a = j * n + i; if (s === 1 || (i && j && i + s < 100 && j + s < 100)) { I.push(a, a + s, a + s * n + s, a, a + s * n + s, a + s * n); continue; }
        const c = (j + s / 2) * n + i + s / 2, E = []; for (let k = 0; k < s; k += j ? s : 1) E.push(a + k); for (let k = 0; k < s; k += i + s < 100 ? s : 1) E.push(a + s + k * n); for (let k = s; k > 0; k -= j + s < 100 ? s : 1) E.push(a + s * n + k); for (let k = s; k > 0; k -= i ? s : 1) E.push(a + k * n); E.forEach((e, k) => I.push(c, e, E[(k + 1) % E.length]));
      } return new THREE.BufferAttribute(new Uint16Array(I), 1);
    });
  }
  // ---- chargement des tuiles autour du promeneur
  update(p, dt) {
    U.time.value += dt; const T = this.T, R = this.radius, ci = Math.floor(p.x / T), cj = Math.floor(-p.z / T), n = Math.ceil(R / T) + 1;
    if (this.ci !== ci || this.cj !== cj || this.dirtyR) {
      this.ci = ci; this.cj = cj; this.dirtyR = false; const want = []; for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) { const k = i + '_' + j; if (this.has.has(k) && this.dist(i, j, p) < R) want.push(k); } this.wanted = new Set(want);
      for (const [k, t] of this.tiles) if (t.ready && !this.wanted.has(k) && this.dist(t.i, t.j, p) > R + 160) this.drop(k);
    }
    while (this.busy < 5) { let best = null, bd = 1e9; for (const k of this.wanted) if (!this.tiles.has(k)) { const [i, j] = k.split('_').map(Number), d = this.dist(i, j, p); if (d < bd) { bd = d; best = k; } } if (!best) break; this.load(best); }
    if (this.done.length) this.build(...this.done.shift());      // une seule tuile installée par image
    if (this.farDirty && (this.farNow || performance.now() - (this.farAt || 0) > 300)) { this.farNow = false; this.updateFar(p); }
    if (this.poolDirty || Math.hypot(p.x - this.poolAt.x, p.z - this.poolAt.z) > 5) this.refill(p);
    else if (this.sow) { const t = performance.now(); do if (this.sow.next().done) { this.sow = null; break; } while (performance.now() - t < 1.2); }
  }
  dist(i, j, p) { const T = this.T, dx = Math.max(i * T - p.x, 0, p.x - (i + 1) * T), dz = Math.max(j * T + p.z, 0, -p.z - (j + 1) * T); return Math.hypot(dx, dz); }
  // tout est en place dans les 400 m : on peut juger la fluidité
  get settled() { return this.around(this.poolAt, 400); }
  around(p, r) { for (const k of this.wanted) { const t = this.tiles.get(k); if (t && t.ready) continue; const [i, j] = k.split('_').map(Number); if (this.dist(i, j, p) < r) return false; } return true; }
  get pending() { let n = this.busy + this.done.length + (this.sow ? 1 : 0); for (const k of this.wanted) if (!this.tiles.has(k)) n++; return n; }
  async load(k) {
    this.busy++; const [i, j] = k.split('_').map(Number), t = { ready: false, i, j }; this.tiles.set(k, t);
    try { this.done.push([k, t, await job('tile', { k, on: this.bc, max: this.bc ? 1024 : 512 }, true)]); }
    catch (e) { console.warn('tuile', k, e.message); this.tiles.delete(k); this.wanted.delete(k); setTimeout(() => { this.dirtyR = true; }, 15000); }
    this.busy--;
  }
  build(k, t, d) {
    const T = this.T, cx = (t.i + .5) * T, cz = -(t.j + .5) * T, g = t.group = new THREE.Group(), geo = (o, b, y = 1) => { const x = new THREE.BufferGeometry(); for (const a in o) if (a !== 'index') x.setAttribute(a, o[a]); if (o.index) x.setIndex(o.index); x.boundingBox = new THREE.Box3(new THREE.Vector3(...b[0]), new THREE.Vector3(...b[1])); x.boundingSphere = x.boundingBox.getBoundingSphere(new THREE.Sphere()); t.disp.push(x); return x; };
    const mesh = (x, m, s, layers, cast, recv = true) => { const o = new THREE.Mesh(x, m); if (s) o.scale.setScalar(s); o.castShadow = cast; o.receiveShadow = recv; for (const l of layers) o.layers.enable(l); o.renderOrder = m.userData.order ?? 2; g.add(o); return o; };
    g.position.set(cx, 0, cz); t.cx = cx; t.cz = cz; t.disp = []; t.h = d.h;
    const tO = this.texture(d.photo, true, this.aniso), tM = new THREE.DataTexture(d.mk, 256, 256); tM.minFilter = tM.magFilter = THREE.LinearFilter; tM.needsUpdate = true; tM.onUpdate = () => { tM.source.data = { data: null, width: 256, height: 256 }; };
    t.ground = mesh(geo({ position: gpu(d.gp, 3), normal: gpu(d.gn, 4, true), index: this.gI[2] }, [[-T / 2, d.gy[0], -T / 2], [T / 2, d.gy[1], T / 2]]), M.groundMaterial(tO, tM, cx, cz, T), 0, [], false); t.disp.push(tO, tM, t.ground.material);
    if (d.p) {      // un seul jeu de sommets, plusieurs plages de triangles : voir GROUPS dans tools/world.py
      const A = { position: gpu(d.p, 4), normal: gpu(d.n, 4, true), uvm: gpu(d.u, 2), c4: gpu(d.c, 4), index: gpu(d.i, 1) }, r = d.gr, [lo, hi] = d.box, S = 1 / 200;
      const range = (a, b, m, layers, cast, q) => { if (r[b] <= r[a]) return null; const x = geo(A, q === undefined ? d.box : [[q & 1 ? -6e3 : lo[0], lo[1], q & 2 ? lo[2] : -6e3], [q & 1 ? hi[0] : 6e3, hi[1], q & 2 ? 6e3 : hi[2]]]); x.setDrawRange(r[a], r[b] - r[a]); return mesh(x, m, S, layers, cast); }, W = this.mWorld, F = this.mFence;
      t.road = range(5, 6, W, [], false); t.far = [range(0, 5, W, [1, 2], true), range(10, 15, F, [], false)]; t.near = null; t.cells = () => { t.near = [0, 1, 2, 3].map(q => ({ fine: range(6 + q, 7 + q, W, [1], true, q), hedge: range(1 + q, 2 + q, W, [1, 2], true, q), bars: range(11 + q, 12 + q, F, [], false, q) })); t.solid = range(0, 1, W, [1, 2], true); t.wire = range(10, 11, F, [], false); };
    }
    if (d.wp) { mesh(geo({ position: gpu(d.wp, 4), normal: gpu(d.wn, 4, true), index: gpu(d.wi, 1) }, d.wbox), this.mWater, 1 / 200, [], false); t.water = d.water; }
    if (d.lod) t.lod = mesh(geo({ position: gpu(d.lod.p, 4), normal: gpu(d.lod.n, 4, true), c4: gpu(d.lod.c, 4), o2: gpu(d.lod.o, 2), index: gpu(d.lod.i, 1) }, d.lod.box), this.mLod, 1 / 200, [], false, false);
    // on ne garde en mémoire vive que l'utile à la marche
    t.d = { low: d.low, bm: d.bm, sg: d.sg, soil: d.soil }; t.grid = d.grid; t.obj = d.obj; t.tree = d.tree; this.settle(t); this.scene.add(g); t.ready = true; this.live.set(id(t.i, t.j), t); this.farDirty = true; if (this.dist(t.i, t.j, this.poolAt) < this.near.mid) this.poolDirty = true; else this.detail(this.poolAt);
  }
  settle(t) { t.group.updateMatrixWorld(true); t.group.matrixWorldAutoUpdate = false; t.group.traverse(o => { o.matrixAutoUpdate = false; }); }
  drop(k) { const t = this.tiles.get(k); this.scene.remove(t.group); for (const x of t.disp) { if (x === t.ground.geometry) x.index = null; x.dispose(); } this.tiles.delete(k); this.live.delete(id(t.i, t.j)); this.farDirty = this.farNow = true; }
  // finesse de chaque tuile selon la distance
  detail(p) {
    const F = this.near.fine, V = this.near.wide || 1, T = this.T; for (const t of this.live.values()) {
      const d = this.dist(t.i, t.j, p), s = d < 60 * V ? 0 : d < 260 * V ? 1 : 2; if (t.lvl !== s) { t.lvl = s; t.ground.geometry.setIndex(this.gI[s]); t.ground.position.y = -[0, .05, .12][s]; t.ground.updateMatrix(); t.ground.matrixWorld.multiplyMatrices(t.group.matrixWorld, t.ground.matrix); }
      if (!t.far) continue; if (t.road) t.road.visible = d < 250 * V; const near = d < F; if (near && !t.near) { t.cells(); this.settle(t); }
      for (const m of t.far) if (m) m.visible = !near; if (t.far[1]) t.far[1].visible = !near && d < 350 * V; if (!t.near) continue; if (t.solid) t.solid.visible = near; if (t.wire) t.wire.visible = near;
      for (let q = 0; q < 4; q++) { const c = t.near[q], x = Math.max(t.cx - p.x - (q & 1 ? 0 : T / 2), 0, p.x - t.cx - (q & 1 ? T / 2 : 0)), z = Math.max(t.cz - p.z - (q & 2 ? T / 2 : 0), 0, p.z - t.cz - (q & 2 ? 0 : T / 2)), on = near && Math.hypot(x, z) < F; if (c.fine) c.fine.visible = on; if (c.hedge) c.hedge.visible = near && !on; if (c.bars) c.bars.visible = near && !on; }
    }
  }
  // objets et arbres détaillés autour du promeneur
  refill(p) {
    this.poolAt.copy(p); this.poolDirty = false; const { obj, tree, mid } = this.near, all = this.all ||= [...this.pools, ...this.tFull, ...this.tMid]; for (const q of all) q.n = 0; U.hole.value.set(p.x, 0, p.z, obj); U.holeT.value.set(p.x, 0, p.z, mid - 1); this.detail(p);
    for (const t of this.live.values()) {
      const far = this.dist(t.i, t.j, p), o = t.obj, r = t.tree; if (far > mid) continue;
      if (o && far < obj) for (let i = 0, n = o.k.length; i < n; i++) { const x = o.P[i * 3] - p.x, z = o.P[i * 3 + 2] - p.z; if (x * x + z * z < obj * obj) this.pools[o.k[i]].take(o, i); }
      if (r) for (let i = 0, n = r.k.length; i < n; i++) { const x = r.P[i * 3] - p.x, z = r.P[i * 3 + 2] - p.z, q = x * x + z * z; if (q < mid * mid) (q < tree * tree ? this.tFull : this.tMid)[r.k[i]].take(r, i); }
    }
    for (const q of [...this.tFull, ...this.tMid]) q.sort(p); for (const q of all) q.flush(); this.sow = this.growGrass(p);
  }
  // ---- sol et obstacles
  tileAt(x, z) { return this.live.get(id(Math.floor(x / this.T), Math.floor(-z / this.T))) || null; }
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
      for (const a of [-.6, .6]) for (const b of [-.6, .6]) { const e = Math.floor((u + a) / 4), f = Math.floor((v + b) / 4), k = e * 100 + f; if (e < 0 || f < 0 || e > 99 || f > 99 || cells.includes(k)) continue; cells.push(k); for (let c = t.grid.at[k], n = t.grid.at[k + 1]; c < n; c++) fn(t.d.sg, t.grid.of[c] * 6, t.cx, t.cz); } }
  }
}

const part = (a, n) => { a.clearUpdateRanges(); a.addUpdateRange(0, n); a.needsUpdate = true; };      // n'envoie que le début utile du tableau
// réserve d'objets répétés ; cast : 0 sans ombre, 1 ombre de près seulement, 2 ombre partout
function pool(g, mat, dep, scene, cast) {
  let cap = 64, grown = true; const S = { iP: 3, iA: 4, iC: 4 }, q = { n: 0, iP: new Float32Array(cap * 3), iA: new Float32Array(cap * 4), iC: new Uint8Array(cap * 4),
    room() { if (this.n < cap) return; cap *= 2; grown = true; for (const k in S) { const o = this[k]; this[k] = new o.constructor(cap * S[k]); this[k].set(o); } },
    put(x, y, z, a, b, c, d, r, v, u) { this.room(); const i = this.n++ * 4, j = i / 4 * 3, P = this.iP, A = this.iA, C = this.iC; P[j] = x; P[j + 1] = y; P[j + 2] = z; A[i] = a; A[i + 1] = b; A[i + 2] = c; A[i + 3] = d; C[i] = r; C[i + 1] = v; C[i + 2] = u; },
    take(o, k) { this.room(); const i = this.n++ * 4, j = i / 4 * 3, e = k * 4, f = k * 3; this.iP[j] = o.P[f]; this.iP[j + 1] = o.P[f + 1]; this.iP[j + 2] = o.P[f + 2]; for (let a = 0; a < 4; a++) { this.iA[i + a] = o.A[e + a]; this.iC[i + a] = o.C[e + a]; } },
    // du plus proche au plus lointain : les feuilles cachées ne sont pas calculées
    sort(p) { const n = this.n; if (n < 2) return; const P = this.iP, d = i => (P[i * 3] - p.x) ** 2 + (P[i * 3 + 2] - p.z) ** 2, o = Array.from({ length: n }, (_, i) => i).sort((a, b) => d(a) - d(b)); for (const k in S) { const s = this[k].slice(0, n * S[k]), z = S[k]; for (let i = 0; i < n; i++) for (let a = 0; a < z; a++) this[k][i * z + a] = s[o[i] * z + a]; } },
    flush() { const n = this.n; if (grown) { grown = false; g.dispose(); for (const k in S) { const a = new THREE.InstancedBufferAttribute(this[k], S[k]); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); } } else if (n) for (const k in S) part(g.getAttribute(k), n * S[k]); g.instanceCount = n; m.visible = n > 0; } };
  const m = new THREE.Mesh(g, mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.receiveShadow = true; m.castShadow = cast > 0; for (let l = 1; l <= cast; l++) m.layers.enable(l); if (dep) m.customDepthMaterial = dep; m.visible = false; scene.add(m); q.mesh = m; return q;
}
function impostors(d, Qz) {
  const n = d.tp.length / 3, g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const P = new Float32Array(n * 3), A = new Float32Array(n * 4), C = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { P[i * 3] = d.tp[i * 3] / Qz; P[i * 3 + 1] = d.tp[i * 3 + 1] / Qz; P[i * 3 + 2] = d.tp[i * 3 + 2] / Qz; A[i * 4] = d.tr[i * 4 + 3] / 255 * 6.283; A[i * 4 + 1] = d.tr[i * 4 + 1] / 25; A[i * 4 + 2] = d.tr[i * 4 + 2] / 5; A[i * 4 + 3] = d.tr[i * 4]; const c = treeTint(d.tr[i * 4 + 3]); C.set(c, i * 4); }
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 3)); g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 4)); g.instanceCount = n; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 10, 0), 200); return g;
}
