import * as THREE from 'three';
// Uniformes partagés par tous les matériaux
export const U = {
  tMat: { value: null }, tNor: { value: null }, tNoise: { value: null }, rep: { value: new Float32Array(18) }, time: { value: 0 }, hole: { value: new THREE.Vector4(1e9, 0, 1e9, 1) }, holeT: { value: new THREE.Vector4(1e9, 0, 1e9, 1) },
  shadowFar: { value: 140 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, hazeSun: { value: new THREE.Color(1.0, .9, .74) }, tLeaf: { value: null }, tImpA: { value: null }, tImpN: { value: null }, tBlade: { value: null }
};
const C = THREE.ShaderChunk;
// brume atmosphérique : plus dorée vers le soleil
C.fog_pars_vertex = '#ifdef USE_FOG\nvarying vec3 vFogW;\n#endif';
C.fog_vertex = '#ifdef USE_FOG\nvFogW = -mvPosition.xyz * mat3( viewMatrix );\n#endif';
C.fog_pars_fragment = '#ifdef USE_FOG\nuniform vec3 fogColor; varying vec3 vFogW; uniform float fogDensity; uniform vec3 uSunDir; uniform vec3 uHazeSun;\n#endif';
C.fog_fragment = `#ifdef USE_FOG
  float fogD = length( vFogW ); float fogF = 1.0 - exp( - fogD * fogDensity ); fogF *= fogF * .35 + .65;
  float fogS = pow( max( dot( - vFogW / max( fogD, .001 ), uSunDir ), 0. ), 6. );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, mix( fogColor, uHazeSun, fogS * .5 ), fogF );
#endif`;
// une face vue de dos garde un éclairage cohérent, quel que soit le sens d'enroulement
const FACE = 'float faceDirection = dot( vNormal, vViewPosition ) < 0. ? - 1. : 1.;';
C.normal_fragment_begin = C.normal_fragment_begin.replace(/float faceDirection = [^;]+;/, FACE);
// ombre pré-calculée au-delà de la portée des ombres en temps réel
C.lights_fragment_begin = C.lights_fragment_begin.replace('getSunLightInfo( sunLight, directLight );', 'getSunLightInfo( sunLight, directLight );\n\t\t#ifdef BAKED_SUN\n\t\tdirectLight.color *= mix( 1., bakedSun, smoothstep( uShadowFar * .8, uShadowFar, vViewPosition.z ) );\n\t\t#endif');
const HOOK = (sh, extra = {}) => { Object.assign(sh.uniforms, { uSunDir: U.sunDir, uHazeSun: U.hazeSun, tNoise: U.tNoise, uShadowFar: U.shadowFar, ...extra }); sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', '').replace('#include <tonemapping_fragment>', '#include <fog_fragment>\n#include <tonemapping_fragment>'); /* brume en lumière, avant la conversion d'écran */ };
// Surfaces mates (sol, feuillages, lointains) : lumière simplifiée, sans calcul de reflet. Machines modestes : pareil partout, et sans relief fin (constante LITE).
const ALL = new Set(); let lite = false;
const LITEFN = `#include <lights_physical_pars_fragment>
#if defined( LITE ) || defined( MATTE )
void RE_Direct_Lite( const in IncidentLight L, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial m, inout ReflectedLight r ) { r.directDiffuse += saturate( dot( n, L.direction ) ) * L.color * BRDF_Lambert( m.diffuseContribution ); }
void RE_IndirectDiffuse_Lite( const in vec3 i, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial m, inout ReflectedLight r ) { r.indirectDiffuse += i * BRDF_Lambert( m.diffuseContribution ) * .95; }
void RE_IndirectSpecular_Lite( const in vec3 e, const in vec3 c, const in vec3 p, const in vec3 n, const in vec3 v, const in vec3 cn, const in PhysicalMaterial m, inout ReflectedLight r ) { r.indirectSpecular += e * .045; }
#undef RE_Direct
#undef RE_IndirectDiffuse
#undef RE_IndirectSpecular
#define RE_Direct RE_Direct_Lite
#define RE_IndirectDiffuse RE_IndirectDiffuse_Lite
#define RE_IndirectSpecular RE_IndirectSpecular_Lite
#endif`, SHINY = /^(water|obj|lod)$/, MAPS = `#if defined( LITE ) || defined( MATTE )
irradiance += getIBLIrradiance( geometryNormal ); radiance += irradiance * RECIPROCAL_PI;
#else
#include <lights_fragment_maps>
#endif`;
const std = (o, key, fn, matte) => { const m = new THREE.MeshStandardMaterial(o); m.onBeforeCompile = sh => { HOOK(sh); fn && fn(sh); if (!SHINY.test(key)) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_pars_fragment>', LITEFN).replace('#include <lights_fragment_maps>', MAPS); }; m.customProgramCacheKey = () => key; if (matte) m.defines.MATTE = ''; if (lite) m.defines.LITE = ''; ALL.add(m); m.addEventListener('dispose', () => ALL.delete(m)); return m; };
export function setLite(v) { if (v === lite) return; lite = v; for (const m of ALL) { if (v) m.defines.LITE = ''; else delete m.defines.LITE; m.needsUpdate = true; } }
// bruit : une petite texture tirée au hasard remplace des dizaines d'opérations par pixel
export function noiseTexture() { const d = new Uint8Array(65536); let s = 7; for (let i = 0; i < 65536; i++) { s = (s * 16807) % 2147483647; d[i] = s >> 8; } const t = new THREE.DataTexture(d, 256, 256, THREE.RedFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return U.tNoise.value = t; }
export { std };
const PERTURB = `
uniform sampler2D tNoise;
vec3 bump( vec3 N, vec2 uv, vec2 nxy, float k ) {
  vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition ); vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
  vec3 a = cross( q1, N ), b = cross( N, q0 ); vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y; float d = max( dot( T, T ), dot( B, B ) ); if ( d == 0. ) return N;
  float s = inversesqrt( d ); vec2 n = ( nxy * 2. - 1. ) * k; return normalize( T * s * n.x + B * s * n.y + N * sqrt( max( 1. - dot( n, n ), .05 ) ) );
}
float vnoise( vec2 p ) { vec2 i = floor( p ), f = p - i; f = f * f * ( 3. - 2. * f ); return textureLod( tNoise, ( i + f + .5 ) / 256., 0. ).r; }
// relief rangé pour la compression : ( rugosité, y, 0, x )
vec3 unpackN( vec4 n ) { return vec3( n.a, n.g, n.r ); }
vec3 toLin( vec3 c ) { return pow( c, vec3( 2.2 ) ); }
`;
// ---- bâtiments, routes, clôtures : une seule matière à couches
const V_PARS = 'attribute vec4 c4; attribute vec2 uvm; varying vec2 vUvM; varying vec3 vTint; flat varying float vLayer; varying vec3 vW;\n';
const V_MAIN = '\nvUvM = uvm / 50.; vTint = c4.rgb / 255.; vLayer = floor( c4.a + .5 );\n';
export function worldMaterial() {
  const m = std({ side: THREE.DoubleSide, roughness: 1, metalness: 0, envMapIntensity: 1 }, 'world', sh => {
    Object.assign(sh.uniforms, { tMat: U.tMat, tNor: U.tNor, rep: U.rep });
    sh.vertexShader = V_PARS + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + V_MAIN + 'vW = ( modelMatrix * vec4( position, 1. ) ).xyz;');
    sh.fragmentShader = 'precision highp sampler2DArray;\nuniform sampler2DArray tMat, tNor; uniform float rep[18]; varying vec2 vUvM; varying vec3 vTint; flat varying float vLayer; varying vec3 vW;\n' + sh.fragmentShader
      .replace('void main() {', PERTURB + 'void main() {')
      .replace('#include <map_fragment>', `
        int L = int( vLayer ); vec2 uvL = vUvM / rep[ L ]; vec3 tint = toLin( vTint ); float dist = length( vViewPosition );
        vec3 t0 = texture( tMat, vec3( uvL, float( L ) ) ).rgb; 
        #ifdef LITE
        vec3 nr = vec3( .5, .5, .9 );
        #else
        vec3 nr = unpackN( texture( tNor, vec3( uvL, float( L ) ) ) );
        #endif
        float big = vnoise( vUvM * .55 + vW.xz * .13 ) * .6 + vnoise( vUvM * 2.1 + vW.zx * .21 ) * .4;
        vec3 alb = tint * t0 / .35; float wall = L <= 4 ? 1. : 0.;
        alb *= mix( 1., .80 + .4 * big, wall > .5 ? .55 : ( L == 10 ? .9 : .6 ) );
        if ( wall > .5 ) { float g = vUvM.y; float streak = vnoise( vec2( vUvM.x * 3.1, g * .35 ) ); alb *= mix( vec3( 1. ), vec3( .60, .57, .50 ), smoothstep( .9 + .7 * big, 0., g ) * .55 * step( -.5, g ) ) * ( 1. - .12 * streak ); }
        if ( L == 10 ) { alb = mix( alb, alb * vec3( .72 ), smoothstep( .62, .75, vnoise( vW.xz * .45 ) ) * .5 ); }
        diffuseColor.rgb = clamp( alb, 0., .92 );`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( nr.b * ( L == 8 ? .8 : 1.08 ), .25, 1. );')
      .replace('#include <normal_fragment_maps>', '#ifndef LITE\nif ( dist < 140. ) normal = bump( normal, uvL, nr.rg, ( L == 17 ? 1.2 : 1. ) * ( 1. - smoothstep( 40., 140., dist ) * .6 ) );\n#endif')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { float ao = 1.; if ( wall > .5 && vUvM.y > -.5 ) ao = mix( .62, 1., smoothstep( 0., 1.3, vUvM.y ) ); if ( L == 17 ) ao = .62 + .38 * smoothstep( .1, .5, t0.g ); reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao * ao; }`);
  }); return m;
}
// grillages (30) et barreaux vus de loin (31) : dessinés par découpe sur un simple panneau
export function fenceMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .5, alphaTest: .02, alphaToCoverage: true }, 'fence', sh => {
    sh.vertexShader = V_PARS + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + V_MAIN + 'vW = vec3( 0. );'); sh.fragmentShader = 'varying vec2 vUvM; varying vec3 vTint; flat varying float vLayer;\n' + sh.fragmentShader.replace('#include <map_fragment>', `float cover;
      if ( vLayer < 30.5 ) { vec2 q = vec2( vUvM.x + vUvM.y, vUvM.x - vUvM.y ) * 11.; vec2 g = abs( fract( q ) - .5 ), fw = fwidth( q ); float w = max( fw.x, fw.y ); cover = mix( 1. - smoothstep( .035, .035 + w, .5 - max( g.x, g.y ) ), .16, smoothstep( .35, 1.1, w ) ); }
      else { float x = abs( fract( vUvM.x / .24 ) - .5 ) * .24, w = fwidth( vUvM.x ) + .0001, bar = mix( 1. - smoothstep( .045 - w * .5, .045 + w * .5, x ), .375, smoothstep( .12, .3, w ) ), y = vUvM.y; cover = max( bar * step( y, .58 ), max( step( abs( y - .115 ), .027 ), step( abs( y - .465 ), .027 ) ) ); }
      diffuseColor = vec4( pow( vTint, vec3( 2.2 ) ), cover );`)
      .replace('#include <alphatest_fragment>', 'if ( diffuseColor.a < .02 ) discard;');
  }, true);
}
// ---- sol : photo aérienne IGN + matières détaillées de près
export function groundMaterial(tO, tM, cx, cz, T) {
  const m = std({ roughness: 1, metalness: 0 }, 'ground', sh => {
    Object.assign(sh.uniforms, { tMat: U.tMat, tNor: U.tNor, rep: U.rep, tO: { value: tO }, tM: { value: tM } });
    sh.defines = { ...sh.defines, BAKED_SUN: 1, NEAR: lite ? '55.' : '100.' };
    sh.vertexShader = 'varying vec2 vT; varying vec3 vW; varying float vUp;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvT = position.xz / ${T.toFixed(1)} + .5; vW = ( modelMatrix * vec4( position, 1. ) ).xyz; vUp = normal.y;`);
    sh.fragmentShader = 'precision highp sampler2DArray;\nuniform sampler2DArray tMat, tNor; uniform float rep[18]; uniform sampler2D tO, tM; uniform float uShadowFar; varying vec2 vT; varying vec3 vW; varying float vUp;\n' + sh.fragmentShader
      .replace('void main() {', PERTURB + 'void main() {')
      .replace('#include <map_fragment>', `
        vec2 uT = clamp( vT, .0005, .9995 ); float dist = length( vViewPosition ), nr = 1. - smoothstep( 18., NEAR, dist );
        vec3 ph = texture2D( tO, uT ).rgb, phB = textureLod( tO, uT, 3.2 ).rgb; vec4 mk = texture2D( tM, uT ); float bakedSun = mk.a;
        vec4 w = vec4( mk.rgb, max( 0., 1. - mk.r - mk.g - mk.b ) ); w = pow( w, vec4( 1.6 ) ); w /= max( dot( w, vec4( 1. ) ), .001 );
        vec2 p = vW.xz; vec3 det = vec3( 1. ), dn = vec3( .5, .5, .95 );
        if ( nr > .001 ) { vec2 q = mat2( .80, .60, -.60, .80 ) * p;
          vec3 g = mix( texture( tMat, vec3( p / rep[ 12 ], 12. ) ).rgb, texture( tMat, vec3( q / ( rep[ 12 ] * 2.7 ), 12. ) ).rgb, .45 );
          #define TX( l ) texture( tMat, vec3( p / rep[ l ], float( l ) ) ).rgb
          #define TN( l ) unpackN( texture( tNor, vec3( p / rep[ l ], float( l ) ) ) )
          vec3 s = TX( 13 ), h = TX( 11 ), f = TX( 14 );
          det = ( g * w.r + s * w.g + h * w.b + f * w.a ) / .35;
          #ifndef LITE
          if ( dist < 60. ) dn = TN( 12 ) * w.r + TN( 13 ) * w.g + TN( 11 ) * w.b + TN( 14 ) * w.a;
          #endif
        }
        vec3 base = mix( ph, mix( ph, phB, .55 ), nr ); float mac = .86 + .28 * vnoise( p * .21 );
        base = mix( base, vec3( dot( base, vec3( .3, .59, .11 ) ) ) * vec3( .90, 1.08, .52 ), w.r * .55 );      // herbe un peu moins terne que sur la photo
        base = base * 1.12 / ( 1. + .75 * dot( base, vec3( .3, .59, .11 ) ) ); diffuseColor.rgb = clamp( base * mix( vec3( 1. ), det * mac, nr ), 0., .9 );`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 1.;')
      .replace('#include <normal_fragment_maps>', '#ifndef LITE\nif ( dist < 60. ) normal = bump( normal, p, dn.rg, ( 1. - smoothstep( 18., 60., dist ) ) * .9 );\n#endif')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= .25; reflectedLight.directSpecular *= .3;');
  }, true); return m;
}
export function horizonMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .9 }, 'hz', sh => { sh.vertexShader = 'attribute vec4 c4; varying vec3 vT;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvT = c4.rgb / 255.;'); sh.fragmentShader = 'varying vec3 vT;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.rgb = pow( vT, vec3( 2.2 ) ) * .9;'); }, true);
}
export function farMaterial(tex) {
  return std({ map: tex, roughness: 1 }, 'far', sh => { sh.vertexShader = 'varying vec3 vPw;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPw = position;'); sh.fragmentShader = 'varying vec3 vPw;\n' + sh.fragmentShader; sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = diffuseColor.rgb * 1.05 / ( 1. + .9 * dot( diffuseColor.rgb, vec3( .3, .59, .11 ) ) );\n{ vec2 o = max( vec2( 0. ), abs( vPw.xz - vec2( - 125., 2000. ) ) - vec2( 2360., 3980. ) ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .115, .125, .062 ) * ( .8 + .5 * sin( vPw.x * .004 + sin( vPw.z * .003 ) * 2. ) * sin( vPw.z * .005 ) ), smoothstep( 0., 500., max( o.x, o.y ) ) ); }').replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= .2; reflectedLight.directSpecular *= .2;'); }, true);
}
// ---- eau : reflets du ciel et vaguelettes
export function waterMaterial() {
  return std({ color: 0x464e44, roughness: .07, metalness: 0, envMapIntensity: 1.15 }, 'water', sh => {
    sh.uniforms.time = U.time; sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = ( modelMatrix * vec4( position, 1. ) ).xyz;');
    sh.fragmentShader = 'uniform float time; varying vec3 vW;\n' + sh.fragmentShader.replace('void main() {', PERTURB + `float wh( vec2 p ) { return vnoise( p * vec2( .9, 1.3 ) + vec2( time * .35, time * .16 ) ) * .5 + vnoise( p * 2.7 + vec2( - time * .4, time * .55 ) ) * .28 + vnoise( p * 7. + vec2( time * .9, - time * .6 ) ) * .10; }
      void main() {`)
      .replace('#include <normal_fragment_maps>', `{ float dd = length( vViewPosition ), k = .085 / ( 1. + dd * .012 ); vec2 p = vW.xz; float e = .12, h0 = wh( p ); vec3 n = normalize( vec3( ( h0 - wh( p + vec2( e, 0. ) ) ) / e * k, 1., ( h0 - wh( p + vec2( 0., e ) ) ) / e * k ) ); normal = normalize( ( viewMatrix * vec4( n, 0. ) ).xyz ); }`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= .8 + .4 * vnoise( vW.xz * .02 );');
  });
}
// ---- objets répétés : position, cap, largeur, hauteur et teinte par instance
const I_PARS = 'attribute vec3 iP; attribute vec4 iA; attribute vec4 iC; attribute vec4 c4; varying vec4 vC;\n#ifdef LODCUT\nuniform vec4 hole; varying vec2 vH;\n#endif\n';
const I_ROT = 'float ca = cos( iA.x ), sa = sin( iA.x ); mat3 iR = mat3( ca, 0., - sa, 0., 1., 0., sa, 0., ca ); if ( iA.w > 0. ) { float cp = cos( iA.w ), sp = sin( iA.w ); iR = iR * mat3( 1., 0., 0., 0., cp, - sp, 0., sp, cp ); }\n';
const I_COL = 'vC = vec4( c4.a > 200. ? c4.rgb / 255. * iC.rgb / 255. : c4.rgb / 255., c4.a );\n';
const I_POS = 'vec3 sc = iA.w > 0. ? vec3( iA.y, 1., iA.z ) : vec3( iA.y, iA.z, 1. ); transformed = iR * ( position * sc ) + iP;\n';
export function objectMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .7 }, 'obj', sh => {
    sh.vertexShader = I_PARS + sh.vertexShader.replace('#include <beginnormal_vertex>', I_ROT + 'vec3 objectNormal = iR * normal;').replace('#include <begin_vertex>', 'vec3 transformed;\n' + I_POS + I_COL);
    objFrag(sh);
  });
}
function objFrag(sh) {
  sh.fragmentShader = 'varying vec4 vC;\n' + sh.fragmentShader.replace('void main() {', PERTURB + 'void main() {').replace('#include <map_fragment>', 'bool glass = vC.a > 100. && vC.a < 200.; diffuseColor.rgb = toLin( vC.rgb ) * ( glass ? 1. : .95 );').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = glass ? .06 : .68;')
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nif ( glass ) reflectedLight.indirectSpecular *= 1.5;');
}
export function objectDepth() { const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }); m.onBeforeCompile = sh => { sh.vertexShader = I_PARS + sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed;\n' + I_ROT + I_POS + I_COL); }; m.customProgramCacheKey = () => 'objD'; return m; }
// version simplifiée, fusionnée par tuile, masquée autour du promeneur
export function lodMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'lod', sh => {
    sh.uniforms.hole = U.hole; sh.vertexShader = 'attribute vec4 c4; attribute vec2 o2; varying vec4 vC; uniform vec4 hole;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvC = vec4( c4.rgb / 255., c4.a ); if ( distance( ( modelMatrix * vec4( o2.x, 0., o2.y, 1. ) ).xz, hole.xz ) < hole.w ) transformed = vec3( 0., - 1e6, 0. );');
    objFrag(sh);
  });
}
// ---- arbres
const SWAY = 'float sw = position.y * position.y; vec2 wind = vec2( sin( time * 1.1 + iP.x * .3 + position.x * 2. ), cos( time * .9 + iP.z * .3 + position.z * 2. ) ) * .012 * sw * iA.z + vec2( sin( time * 3.1 + position.y * 40. + iP.x ), cos( time * 2.7 + position.x * 30. ) ) * .012 * ( c2.x > 100. ? 1. : 0. );\n';
const T_PARS = 'attribute vec3 iP; attribute vec4 iA; attribute vec4 iC; attribute vec2 c2; attribute vec2 uvl; varying vec2 vL; varying vec4 vC; uniform float time;\n';
const T_POS = 'float ca = cos( iA.x ), sa = sin( iA.x ); mat3 iR = mat3( ca, 0., - sa, 0., 1., 0., sa, 0., ca );\n';
export function treeMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .85, alphaTest: .4, alphaToCoverage: true }, 'tree', sh => {
    Object.assign(sh.uniforms, { tLeaf: U.tLeaf, time: U.time, tMat: U.tMat });
    sh.vertexShader = T_PARS + sh.vertexShader.replace('#include <beginnormal_vertex>', T_POS + 'vec3 objectNormal = iR * normalize( normal / vec3( iA.y, iA.z, iA.y ) * iA.y );').replace('#include <begin_vertex>', SWAY + 'vec3 transformed = iR * ( position * iA.yzy ) + iP; transformed.xz += wind; vL = uvl; vC = vec4( iC.rgb / 255. * 1.35, c2.y / 255. * ( c2.x > 100. ? 1. : - 1. ) );');
    sh.fragmentShader = 'precision highp sampler2DArray;\nuniform sampler2D tLeaf; uniform sampler2DArray tMat; varying vec2 vL; varying vec4 vC;\n' + sh.fragmentShader.replace('#include <map_fragment>', `float ao = abs( vC.a ); if ( vC.a > 0. ) { vec4 t = texture2D( tLeaf, vL ); float mip = textureQueryLodX( vL ); diffuseColor = vec4( t.rgb * vC.rgb, t.a * ( 1. + mip * .28 ) * smoothstep( .5, 2.2, length( vViewPosition ) ) ); } else { diffuseColor = vec4( vec3( .20, .165, .125 ) * texture( tMat, vec3( vL * vec2( 1., .5 ), 2. ) ).rgb / .35, 1. ); }`)
      .replace('void main() {', 'float textureQueryLodX( vec2 u ) { vec2 d = fwidth( u ) * vec2( 2048., 512. ); return max( 0., log2( max( d.x, d.y ) ) ); }\nvoid main() {')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= ao * ao; reflectedLight.indirectSpecular *= ao * .3; reflectedLight.directDiffuse *= .35 + .65 * ao; if ( vC.a > 0. ) reflectedLight.directDiffuse += diffuseColor.rgb * vec3( 1.1, 1.25, .5 ) * .16 * ao;`);
  }, true);
}
export function treeDepth() { const m = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }); m.onBeforeCompile = sh => { Object.assign(sh.uniforms, { tLeaf: U.tLeaf, time: U.time }); sh.vertexShader = T_PARS + sh.vertexShader.replace('#include <begin_vertex>', T_POS + SWAY + 'vec3 transformed = iR * ( position * iA.yzy ) + iP; transformed.xz += wind; vL = uvl; vC = vec4( c2.x );'); sh.fragmentShader = 'uniform sampler2D tLeaf; varying vec2 vL; varying vec4 vC;\n' + sh.fragmentShader.replace('void main() {', 'void main() { if ( vC.x > 100. && texture2D( tLeaf, vL ).a < .4 ) discard;'); }; m.customProgramCacheKey = () => 'treeD'; return m; }
// silhouettes photographiées au démarrage, pour les arbres lointains
export function impostorMaterial() {
  return std({ roughness: 1, alphaTest: .42, alphaToCoverage: true, side: THREE.DoubleSide }, 'imp', sh => {
    Object.assign(sh.uniforms, { tA: U.tImpA, tN: U.tImpN, hole: U.holeT }); sh.defines = { ...sh.defines };
    sh.vertexShader = 'attribute vec3 iP; attribute vec4 iA; attribute vec4 iC; varying vec2 vL; varying vec3 vTi; varying vec3 vR; uniform vec4 hole;\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', 'vec3 wp = ( modelMatrix * vec4( iP, 1. ) ).xyz; vec2 dv = cameraPosition.xz - wp.xz; float dl = max( length( dv ), .01 ); dv /= dl; vR = vec3( dv.y, 0., - dv.x ); vec3 objectNormal = vec3( dv.x, 0., dv.y );')
      .replace('#include <begin_vertex>', 'vec3 transformed = iP + vR * position.x * 1.25 * iA.y + vec3( 0., position.y * iA.z * 1.08, 0. ); if ( distance( wp.xz, hole.xz ) < hole.w ) transformed = vec3( 0., - 1e4, 0. ); vL = vec2( ( iA.w + ( position.x * ( fract( iA.x * 7. ) > .5 ? 1. : - 1. ) * .5 + .5 ) ) / 5., position.y ); vTi = iC.rgb / 255. * 1.35;');
    sh.fragmentShader = 'uniform sampler2D tA, tN; varying vec2 vL; varying vec3 vTi; varying vec3 vR;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'vec4 t = texture2D( tA, vL ); diffuseColor = vec4( t.rgb / max( t.a, .05 ) * vTi, t.a * 1.35 ); vec4 tn = texture2D( tN, vL );')
      .replace('#include <normal_fragment_maps>', '{ vec3 n = tn.xyz / max( t.a, .05 ) * 2. - 1.; vec3 R = normalize( ( viewMatrix * vec4( vR, 0. ) ).xyz ), Up = normalize( ( viewMatrix * vec4( 0., 1., 0., 0. ) ).xyz ); normal = normalize( R * n.x + Up * n.y + normalize( vNormal ) * max( n.z, .1 ) ); }')
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nfloat ao = mix( .5, 1., vL.y ); reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= .1; reflectedLight.indirectDiffuse *= .8; reflectedLight.directDiffuse *= .66; reflectedLight.directDiffuse += diffuseColor.rgb * vec3( 1.1, 1.25, .5 ) * .08;');
  }, true);
}
export function captureMaterial(normals) {
  return new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: { tLeaf: U.tLeaf }, vertexShader: 'attribute vec2 c2, uvl; varying vec2 vL; varying vec2 vC; varying vec3 vN; void main() { vL = uvl; vC = c2; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }',
    fragmentShader: `uniform sampler2D tLeaf; varying vec2 vL, vC; varying vec3 vN; void main() { vec3 c = vec3( .20, .165, .125 ); if ( vC.x > 100. ) { vec4 t = texture2D( tLeaf, vL ); if ( t.a < .4 ) discard; c = t.rgb; } vec3 n = normalize( vN ); gl_FragColor = vec4( ${normals ? 'n * .5 + .5' : 'c * ( .4 + .6 * vC.y / 255. )'}, 1. ); }` });
}
// ---- touffes d'herbe autour du promeneur
export function grassTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const g = c.getContext('2d'), r = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
  for (let k = 0; k < 120; k++) { const t = k / 120, x = 40 + r() * 432, h = 90 + r() * 160 * (.5 + .5 * t), b = (r() - .5) * 90, w = 3.5 + r() * 4, l = 95 + 110 * t * (.6 + .4 * r()); g.beginPath(); g.moveTo(x - w, 256); g.quadraticCurveTo(x - w * .6 + b * .2, 256 - h * .6, x + b, 256 - h); g.quadraticCurveTo(x + w * .8 + b * .25, 256 - h * .55, x + w, 256); const q = g.createLinearGradient(0, 256, 0, 256 - h); q.addColorStop(0, `rgb(${l * .55},${l * .6},${l * .5})`); q.addColorStop(1, `rgb(${l},${l},${l * .86})`); g.fillStyle = q; g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
export function grassMaterial() {
  return std({ side: THREE.DoubleSide, roughness: .9, alphaTest: .35, alphaToCoverage: true }, 'grass', sh => {
    Object.assign(sh.uniforms, { tB: U.tBlade, time: U.time });
    sh.vertexShader = 'attribute vec3 iP; attribute vec4 iA; attribute vec4 iC; varying vec2 vL; varying vec3 vTi; uniform float time;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( 0., 1., 0. );').replace('#include <begin_vertex>', 'float ca = cos( iA.x ), sa = sin( iA.x ); vec3 q = vec3( position.x * iA.y, position.y * iA.z, position.z * iA.y ); vec3 transformed = vec3( ca * q.x + sa * q.z, q.y, - sa * q.x + ca * q.z ) + iP; transformed.xz += vec2( sin( time * 1.7 + iP.x * .7 ), cos( time * 1.3 + iP.z * .6 ) ) * .035 * position.y; vL = uv; vTi = iC.rgb / 255.;');
    sh.fragmentShader = 'uniform sampler2D tB; varying vec2 vL; varying vec3 vTi;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'vec4 t = texture2D( tB, vL ); vec3 gb = pow( vTi, vec3( 2.2 ) ); float gl = dot( gb, vec3( .3, .59, .11 ) ); gb = mix( gb, gl * vec3( .90, 1.08, .52 ), .6 ) * 1.12 / ( 1. + .75 * gl ); diffuseColor = vec4( gb * ( .6 + t.rgb * 3.4 ), t.a );').replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= .6 + .6 * vL.y; reflectedLight.directDiffuse *= .72 + .4 * vL.y; reflectedLight.indirectSpecular *= .15; reflectedLight.directSpecular *= .2;');
  }, true);
}
