import * as THREE from 'three';
// Rendu final. La scène est dessinée déjà convertie pour l'écran dans une cible 8 bits lissée (4 octets par échantillon) ;
// l'occlusion ambiante, à demi-définition, s'y ajoute ensuite sur les machines qui le permettent.
const VS = 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0., 1. ); }';
export class Post {
  constructor(r) {
    this.r = r; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.sc = new THREE.Scene(); this.sc.matrixWorldAutoUpdate = false; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)); this.q = new THREE.Mesh(g); this.q.frustumCulled = false; this.sc.add(this.q);
    const gl = r.getContext(); this.max = Math.max(...(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA8, gl.SAMPLES) || [0]), 0);
    const rev = r.capabilities.reversedDepthBuffer ? 1 : 0, D = `uniform sampler2D tD; uniform mat4 iP; uniform vec2 px; varying vec2 v; vec3 vp( vec2 u ) { float d = texture2D( tD, u ).r; return vec3( ( u.x * 2. - 1. ) * iP[ 0 ].x, ( u.y * 2. - 1. ) * iP[ 1 ].y, iP[ 3 ].z ) / ( iP[ 2 ].w * ${rev ? 'd' : '( d * 2. - 1. )'} + iP[ 3 ].w ); }\n`;
    const M = (fs, u, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, defines, depthTest: false, depthWrite: false, toneMapped: false });
    this.ao = M(D + `uniform float k; void main() { vec3 p = vp( v ); if ( - p.z > 130. ) { gl_FragColor = vec4( 1., 1., 0., 1. ); return; }
      vec3 a = vp( v + vec2( px.x, 0. ) ) - p, b = p - vp( v - vec2( px.x, 0. ) ), c = vp( v + vec2( 0., px.y ) ) - p, d = p - vp( v - vec2( 0., px.y ) ); vec3 n = normalize( cross( abs( a.z ) < abs( b.z ) ? a : b, abs( c.z ) < abs( d.z ) ? c : d ) );
      float R = mix( .7, 2.4, clamp( - p.z / 40., 0., 1. ) ), sr = min( k * R / - p.z, .16 ), ang = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ) * 6.2831853, o = 0.; vec2 asp = vec2( px.x / px.y, 1. ), e = vec2( cos( ang ), sin( ang ) ); const mat2 turn = mat2( cos( STEP ), sin( STEP ), - sin( STEP ), cos( STEP ) );
      for ( int i = 0; i < N; i ++ ) { float t = ( float( i ) + .5 ) / float( N ); vec2 u = v + e * asp * sr * t; e = turn * e; vec3 w = vp( u ) - p; float l = length( w ); o += max( 0., dot( n, w ) / max( l, 1e-4 ) - .10 - .0012 * - p.z ) * smoothstep( R * 1.6, R * .3, l ); }
      float z = - p.z; gl_FragColor = vec4( mix( clamp( 1. - o / float( N ) * 2.5, 0., 1. ), 1., smoothstep( 60., 125., z ) ), z / 130., 0., 1. ); }`, { tD: { value: null }, iP: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() }, k: { value: 1 } }, { N: 10, STEP: (6.2831853 * 2.6 / 10).toFixed(5) });
    this.blur = M(`uniform sampler2D t; uniform vec2 d; varying vec2 v; void main() { vec2 c = texture2D( t, v ).rg; float s = c.r, w = 1., k = 900. / ( 1. + c.g * 60. ); ${[1, 2, 3].map(i => [i, -i].map(j => `{ vec2 q = texture2D( t, v + d * ${j}. ).rg; float g = ${Math.exp(-i * i * .11).toFixed(4)} * max( 0., 1. - abs( q.g - c.g ) * k * .5 ); s += q.r * g; w += g; }`).join(' ')).join(' ')} gl_FragColor = vec4( s / w, c.g, 0., 1. ); }`, { t: { value: null }, d: { value: new THREE.Vector2() } });
    // l'image est déjà en valeurs d'écran : on applique l'équivalent de l'assombrissement calculé en lumière
    const out = ao => M(`uniform sampler2D t, tA; varying vec2 v; void main() { vec3 c = texture2D( t, v ).rgb; ${ao ? 'float a = mix( 1., texture2D( tA, v ).r, .9 ); c *= pow( mix( vec3( a ), vec3( 1. ), .12 * ( 1. - a ) ), vec3( .62 ) );' : ''} vec2 q = v - .5; c *= 1. - dot( q, q ) * .15; gl_FragColor = vec4( c, 1. ); }`, { t: { value: null }, tA: { value: null } });
    this.out = out(true); this.plain = out(false);
  }
  size(w, h, samples, ao) {
    samples = Math.min(samples, this.max); if (this.A && this.w === w && this.h === h && this.s === samples && this.on === ao) return; this.free(); this.on = ao; this.s = samples; this.w = w; this.h = h;
    this.A = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, internalFormat: 'RGBA8', samples, colorSpace: THREE.SRGBColorSpace, depthTexture: ao ? new THREE.DepthTexture(w, h, THREE.FloatType) : null, resolveDepthBuffer: ao, stencilBuffer: false }); this.A.isXRRenderTarget = true;      // demande à three la conversion d'écran directement dans les matériaux
    if (ao) { const o = { type: THREE.UnsignedByteType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }; this.B = new THREE.WebGLRenderTarget(w >> 1, h >> 1, o); this.C = new THREE.WebGLRenderTarget(w >> 1, h >> 1, o); }
  }
  free() { for (const k of ['A', 'B', 'C']) if (this[k]) { this[k].depthTexture && this[k].depthTexture.dispose(); this[k].dispose(); this[k] = null; } }
  pass(m, target) { this.q.material = m; this.r.setRenderTarget(target); this.r.render(this.sc, this.cam); }
  render(scene, camera) {
    const r = this.r; r.setRenderTarget(this.A); r.render(scene, camera); const ac = r.autoClear; r.autoClear = false; let m = this.plain;
    if (this.on) {
      const u = this.ao.uniforms, b = this.blur.uniforms; u.tD.value = this.A.depthTexture; u.iP.value.copy(camera.projectionMatrixInverse); u.px.value.set(1 / this.w, 1 / this.h); u.k.value = camera.projectionMatrix.elements[5] * .5;
      this.pass(this.ao, this.B); b.t.value = this.B.texture; b.d.value.set(2 / this.w, 0); this.pass(this.blur, this.C); b.t.value = this.C.texture; b.d.value.set(0, 2 / this.h); this.pass(this.blur, this.B); m = this.out; m.uniforms.tA.value = this.B.texture;
    }
    m.uniforms.t.value = this.A.texture; this.pass(m, null); r.autoClear = ac;
  }
}
