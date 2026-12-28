import * as THREE from 'three';
// Rendu final : occlusion ambiante calculée sur la profondeur, puis conversion d'écran.
const VS = 'varying vec2 v; void main() { v = uv; gl_Position = vec4( position.xy, 0., 1. ); }';
export class Post {
  constructor(r) {
    this.r = r; this.on = false; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); this.sc = new THREE.Scene(); this.q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.q.frustumCulled = false; this.sc.add(this.q);
    const rev = r.capabilities.reversedDepthBuffer ? 1 : 0, D = `uniform sampler2D tD; uniform mat4 iP; uniform vec2 px; varying vec2 v; vec3 vp( vec2 u ) { float d = texture2D( tD, u ).r; vec4 p = iP * vec4( u * 2. - 1., ${rev ? 'd' : 'd * 2. - 1.'}, 1. ); return p.xyz / p.w; }\n`;
    const M = (fs, u) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
    this.ao = M(D + `uniform float k; void main() { vec3 p = vp( v ); if ( - p.z > 130. ) { gl_FragColor = vec4( 1., .5, 0., 1. ); return; }
      vec3 a = vp( v + vec2( px.x, 0. ) ) - p, b = p - vp( v - vec2( px.x, 0. ) ), c = vp( v + vec2( 0., px.y ) ) - p, d = p - vp( v - vec2( 0., px.y ) ); vec3 n = normalize( cross( abs( a.z ) < abs( b.z ) ? a : b, abs( c.z ) < abs( d.z ) ? c : d ) );
      float R = mix( .7, 2.4, clamp( - p.z / 40., 0., 1. ) ), sr = min( k * R / - p.z, .16 ), ang = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ) * 6.2831853, o = 0.; vec2 asp = vec2( px.x / px.y, 1. );
      for ( int i = 0; i < 12; i ++ ) { float t = ( float( i ) + .5 ) / 12., q = ang + t * 6.2831853 * 2.6; vec2 u = v + vec2( cos( q ), sin( q ) ) * asp * sr * t; vec3 w = vp( u ) - p; float l = length( w ); o += max( 0., dot( n, w ) / max( l, 1e-4 ) - .10 - .0012 * - p.z ) * smoothstep( R * 1.6, R * .3, l ); }
      float z = - p.z; gl_FragColor = vec4( mix( clamp( 1. - o / 12. * 2.5, 0., 1. ), 1., smoothstep( 60., 125., z ) ), z / 130., 0., 1. ); }`, { tD: { value: null }, iP: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() }, k: { value: 1 } });
    this.blur = M(`uniform sampler2D t; uniform vec2 d; varying vec2 v; void main() { vec2 c = texture2D( t, v ).rg; float s = 0., w = 0.; for ( int i = -3; i <= 3; i ++ ) { vec2 q = texture2D( t, v + d * float( i ) ).rg; float g = exp( - float( i * i ) * .11 ) * exp( - abs( q.g - c.g ) * 900. / ( 1. + c.g * 60. ) ); s += q.r * g; w += g; } gl_FragColor = vec4( s / w, c.g, 0., 1. ); }`, { t: { value: null }, d: { value: new THREE.Vector2() } });
    this.out = M(`uniform sampler2D t, tA; uniform float ao; varying vec2 v; void main() { vec3 c = texture2D( t, v ).rgb; float a = mix( 1., texture2D( tA, v ).r, ao ); c *= mix( vec3( a ), vec3( 1. ), .12 * ( 1. - a ) ); vec2 q = v - .5; c *= 1. - dot( q, q ) * .28; gl_FragColor = vec4( c, 1. );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - .5 ) / 255.; }`, { t: { value: null }, tA: { value: null }, ao: { value: .9 } });
  }
  size(w, h, samples) {
    this.free(); const dt = new THREE.DepthTexture(w, h, THREE.FloatType); this.A = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, depthTexture: dt }); const o = { type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }, a = w >> 1, b = h >> 1; this.B = new THREE.WebGLRenderTarget(a, b, o); this.C = new THREE.WebGLRenderTarget(a, b, o); this.w = w; this.h = h;
  }
  free() { for (const k of ['A', 'B', 'C']) if (this[k]) { this[k].depthTexture && this[k].depthTexture.dispose(); this[k].dispose(); this[k] = null; } }
  pass(m, target) { this.q.material = m; this.r.setRenderTarget(target); this.r.render(this.sc, this.cam); }
  render(scene, camera) {
    const r = this.r; if (!this.on || !this.A) { r.setRenderTarget(null); r.render(scene, camera); return; }
    r.setRenderTarget(this.A); r.render(scene, camera); const sh = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false; const u = this.ao.uniforms; u.tD.value = this.A.depthTexture; u.iP.value.copy(camera.projectionMatrixInverse); u.px.value.set(1 / this.w, 1 / this.h); u.k.value = camera.projectionMatrix.elements[5] * .5;
    this.pass(this.ao, this.B); this.blur.uniforms.t.value = this.B.texture; this.blur.uniforms.d.value.set(2 / this.w, 0); this.pass(this.blur, this.C); this.blur.uniforms.t.value = this.C.texture; this.blur.uniforms.d.value.set(0, 2 / this.h); this.pass(this.blur, this.B);
    this.out.uniforms.t.value = this.A.texture; this.out.uniforms.tA.value = this.B.texture; this.pass(this.out, null); r.shadowMap.autoUpdate = sh;
  }
}
