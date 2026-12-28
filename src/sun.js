import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightShadow } from 'three/addons/lights/SunLightShadow.js';
// Ombres du soleil en deux zones (proche, lointaine). Une seule est redessinée par image : la moitié du travail, sans différence visible.
// Calques : 1 = ombre portée dans la zone proche, 2 = dans la zone lointaine.
class Lazy extends SunLightShadow {
  constructor() { super(); this.turn = 0; this.armed = false; this.hold = new THREE.Matrix4(); }
  arm(k) { this.turn = k; this.armed = true; this.camera.layers.set(k + 1); const m = this.map; if (m) { m.scissorTest = true; m.scissor.set(k * this.mapSize.x, 0, this.mapSize.x, this.mapSize.y); } }
  getViewportCount() { if (this.armed) { this.armed = false; return 1; } return 2; }
  getCamera() { return this._cameras[this.turn]; }
  getFrustum() { return this._frustums[this.turn]; }
  getViewport() { return this._viewports[this.turn]; }
  updateMatrices(light, cam) { const o = 1 - this.turn; this.hold.copy(this._matrices[o]); super.updateMatrices(light, cam); this._matrices[o].copy(this.hold); }
  // carte allégée : profondeur 16 bits et couleur réduite au minimum (3 octets par point au lieu de 8)
  build(size, reversed) {
    if (this.map) { this.map.depthTexture.dispose(); this.map.dispose(); } this.mapSize.set(size, size);
    const m = this.map = new THREE.WebGLRenderTarget(size * 2, size, { format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), d = m.depthTexture = new THREE.DepthTexture(size * 2, size, THREE.UnsignedShortType);
    d.format = THREE.DepthFormat; d.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare; d.minFilter = d.magFilter = THREE.LinearFilter; this.fresh = 2;
  }
}
export class Sun extends SunLight { constructor(c, i) { super(c, i); this.shadow = new Lazy(); } }
