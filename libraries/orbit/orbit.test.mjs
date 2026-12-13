import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const orbit = require('./orbit.js');
const avatar = require('../avatar/avatar.js');

function createMockThree() {
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vector3(this.x, this.y, this.z); }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
    negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
    normalize() {
      const l = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= l; this.y /= l; this.z /= l;
      return this;
    }
    reflect(n) {
      const d = 2 * this.dot(n);
      this.x -= d * n.x; this.y -= d * n.y; this.z -= d * n.z;
      return this;
    }
    setFromMatrixPosition(m) {
      const e = m.elements;
      this.x = e[12]; this.y = e[13]; this.z = e[14];
      return this;
    }
    applyMatrix4(m) {
      const e = m.elements;
      const x = this.x, y = this.y, z = this.z;
      const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
      this.x = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
      this.y = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
      this.z = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
      return this;
    }
    crossVectors(a, b) {
      this.x = a.y * b.z - a.z * b.y;
      this.y = a.z * b.x - a.x * b.z;
      this.z = a.x * b.y - a.y * b.x;
      return this;
    }
  }

  class Vector4 {
    constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
    set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; this.w = v.w; return this; }
    dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z + this.w * v.w; }
    multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; this.w *= s; return this; }
  }

  class Matrix4 {
    constructor() {
      this.elements = [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1
      ];
    }
    set(n11, n12, n13, n14, n21, n22, n23, n24, n31, n32, n33, n34, n41, n42, n43, n44) {
      const e = this.elements;
      e[0] = n11; e[4] = n12; e[8] = n13; e[12] = n14;
      e[1] = n21; e[5] = n22; e[9] = n23; e[13] = n24;
      e[2] = n31; e[6] = n32; e[10] = n33; e[14] = n34;
      e[3] = n41; e[7] = n42; e[11] = n43; e[15] = n44;
      return this;
    }
    copy(m) { this.elements = m.elements.slice(); return this; }
    clone() { return new Matrix4().copy(this); }
    multiply(m) { return this.multiplyMatrices(this, m); }
    multiplyMatrices(a, b) {
      const ae = a.elements, be = b.elements, te = new Array(16);
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          te[c * 4 + r] =
            ae[0 * 4 + r] * be[c * 4 + 0] +
            ae[1 * 4 + r] * be[c * 4 + 1] +
            ae[2 * 4 + r] * be[c * 4 + 2] +
            ae[3 * 4 + r] * be[c * 4 + 3];
        }
      }
      this.elements = te;
      return this;
    }
    extractRotation(m) {
      const e = m.elements;
      const sx = 1 / (Math.hypot(e[0], e[1], e[2]) || 1);
      const sy = 1 / (Math.hypot(e[4], e[5], e[6]) || 1);
      const sz = 1 / (Math.hypot(e[8], e[9], e[10]) || 1);
      return this.set(
        e[0] * sx, e[4] * sy, e[8] * sz, 0,
        e[1] * sx, e[5] * sy, e[9] * sz, 0,
        e[2] * sx, e[6] * sy, e[10] * sz, 0,
        0, 0, 0, 1
      );
    }
    makePerspective(fovDeg, aspect, near, far) {
      const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
      const nf = 1 / (near - far);
      return this.set(
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, 2 * far * near * nf,
        0, 0, -1, 0
      );
    }
    lookAt(eye, target, up) {
      const z = new Vector3().subVectors(eye, target).normalize();
      const x = new Vector3().crossVectors(up, z).normalize();
      const y = new Vector3().crossVectors(z, x);
      const e = this.elements;
      e[0] = x.x; e[4] = y.x; e[8] = z.x; e[12] = eye.x;
      e[1] = x.y; e[5] = y.y; e[9] = z.y; e[13] = eye.y;
      e[2] = x.z; e[6] = y.z; e[10] = z.z; e[14] = eye.z;
      e[3] = 0;   e[7] = 0;   e[11] = 0;   e[15] = 1;
      return this;
    }
    invertRigid() {
      // Exact inverse for rigid body transform (orthonormal upper 3x3 + translation)
      const e = this.elements;
      const r00 = e[0], r01 = e[4], r02 = e[8], tx = e[12];
      const r10 = e[1], r11 = e[5], r12 = e[9], ty = e[13];
      const r20 = e[2], r21 = e[6], r22 = e[10], tz = e[14];
      return this.set(
        r00, r10, r20, -(r00 * tx + r10 * ty + r20 * tz),
        r01, r11, r21, -(r01 * tx + r11 * ty + r21 * tz),
        r02, r12, r22, -(r02 * tx + r12 * ty + r22 * tz),
        0, 0, 0, 1
      );
    }
    invert() { return this.invertRigid(); }
  }

  class Plane {
    constructor() { this.normal = new Vector3(0, 0, 1); this.constant = 0; }
    setFromNormalAndCoplanarPoint(n, p) {
      this.normal.copy(n);
      this.constant = -p.dot(n);
      return this;
    }
    applyMatrix4(m) {
      const refPoint = this.normal.clone();
      refPoint.x *= -this.constant;
      refPoint.y *= -this.constant;
      refPoint.z *= -this.constant;
      refPoint.applyMatrix4(m);
      const rot = new Matrix4().extractRotation(m);
      this.normal.applyMatrix4(rot).normalize();
      this.constant = -refPoint.dot(this.normal);
      return this;
    }
  }

  class Object3D {
    constructor() {
      this.children = [];
      this.parent = null;
      this.name = '';
      this.visible = true;
      this.position = new Vector3();
      this.rotation = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
      this.matrixWorld = new Matrix4();
      this.matrixWorldInverse = new Matrix4();
    }
    add(child) { child.parent = this; this.children.push(child); return this; }
    remove(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parent = null;
      return this;
    }
    traverse(fn) { fn(this); for (const c of this.children) c.traverse(fn); }
    lookAt() {}
  }

  class Group extends Object3D {}

  class Disposable {
    constructor() { this.disposed = false; }
    dispose() { this.disposed = true; }
  }
  class BufferGeometry extends Disposable {
    constructor() { super(); this.attributes = {}; }
    setAttribute(name, attr) { this.attributes[name] = attr; }
  }
  class SphereGeometry extends BufferGeometry { constructor(r, w, h) { super(); this.radius = r; this.w = w; this.h = h; } }
  class PlaneGeometry extends BufferGeometry { constructor(w, h) { super(); this.width = w; this.height = h; } }
  class BoxGeometry extends BufferGeometry { constructor(w, h, d) { super(); this.w = w; this.h = h; this.d = d; } }
  class RingGeometry extends BufferGeometry { constructor(i, o, s) { super(); this.inner = i; this.outer = o; this.segments = s; } }
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
  class ShaderMaterial extends Disposable { constructor(opts) { super(); Object.assign(this, opts); } }
  class PointsMaterial extends Disposable { constructor(opts) { super(); Object.assign(this, opts); } }
  class MeshStandardMaterial extends Disposable { constructor(opts) { super(); Object.assign(this, opts); } }
  class Mesh extends Object3D { constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; } }
  class Points extends Object3D { constructor(geo, mat) { super(); this.geometry = geo; this.material = mat; } }
  class Color { constructor(v) { this.value = v; } }
  class WebGLRenderTarget extends Disposable {
    constructor(w, h, opts) { super(); this.width = w; this.height = h; this.options = opts; this.texture = { dispose() {} }; }
  }
  class PerspectiveCamera extends Object3D {
    constructor() {
      super();
      this.up = new Vector3(0, 1, 0);
      this.near = 0.005;
      this.far = 10000;
      this.projectionMatrix = new Matrix4();
      this.projectionMatrixInverse = new Matrix4();
      this.layers = {
        mask: 1,
        enable(ch) { this.mask |= (1 << ch); },
        disable(ch) { this.mask &= ~(1 << ch); }
      };
    }
    lookAt(target) { this._target = target.clone(); }
    updateMatrixWorld() {
      if (this._target) {
        this.matrixWorld.lookAt(this.position, this._target, this.up);
        this.matrixWorldInverse.copy(this.matrixWorld).invertRigid();
      }
    }
  }

  return {
    BackSide: 1,
    DoubleSide: 2,
    AdditiveBlending: 2,
    LinearFilter: 1006,
    RGBAFormat: 1023,
    HalfFloatType: 1016,
    UnsignedByteType: 1009,
    SRGBColorSpace: 'srgb',
    Vector3, Vector4, Matrix4, Plane, Group, Mesh, Points, Color,
    BufferGeometry, SphereGeometry, PlaneGeometry, BoxGeometry, RingGeometry,
    BufferAttribute, ShaderMaterial, PointsMaterial, MeshStandardMaterial,
    WebGLRenderTarget, PerspectiveCamera,
    Quaternion: class {},
    Euler: class {},
    GLTFLoader: class { register() {} }
  };
}

describe('libraries/orbit procedural helpers', () => {
  it('generates deterministic, finite, bounded starfields', () => {
    const a = orbit.generateStarfieldData(120, 1337, 270, 360);
    const b = orbit.generateStarfieldData(120, 1337, 270, 360);
    assert.equal(a.count, 120);
    assert.deepEqual(Array.from(a.positions), Array.from(b.positions));
    assert.deepEqual(Array.from(a.colors), Array.from(b.colors));

    for (let i = 0; i < a.count; i++) {
      const x = a.positions[i * 3];
      const y = a.positions[i * 3 + 1];
      const z = a.positions[i * 3 + 2];
      const r = Math.hypot(x, y, z);
      assert.ok(Number.isFinite(r) && r >= 269.9 && r <= 360.1, `star radius out of range: ${r}`);
      for (let c = 0; c < 3; c++) {
        const ch = a.colors[i * 3 + c];
        assert.ok(ch >= 0 && ch <= 1, `star color out of [0,1]: ${ch}`);
      }
    }

    const clamped = orbit.generateStarfieldData(99999, 1337, 270, 360);
    assert.equal(clamped.count, 8000);
    const empty = orbit.generateStarfieldData(0, 1337, 270, 360);
    assert.equal(empty.count, 0);
  });

  it('computes planet layout matching fitting room defaults and scaling cleanly', () => {
    const def = orbit.computePlanetLayout();
    assert.deepEqual(def.center, { x: -54, y: -6, z: -132 });
    assert.equal(def.radius, 42);
    assert.ok(Math.abs(def.ringInner - 53) < 1e-6);
    assert.ok(Math.abs(def.ringOuter - 75) < 1e-6);
    assert.ok(Math.abs(def.coronaSize - 42 * 4.4) < 1e-6);
    assert.ok(Math.abs(Math.hypot(def.sunDir.x, def.sunDir.y, def.sunDir.z) - 1) < 1e-6);

    const scaled = orbit.computePlanetLayout({ center: { x: 0, y: 10, z: -200 }, radius: 21 });
    assert.ok(Math.abs(scaled.ringInner - 26.5) < 1e-6);
    assert.ok(Math.abs(scaled.ringOuter - 37.5) < 1e-6);
  });
});

describe('libraries/orbit A-Frame components & zero-networking audit', () => {
  it('registers aw-orbit-sky and aw-orbit-planet, animates, and disposes cleanly', () => {
    const THREE = createMockThree();
    const registered = {};
    const AF = {
      components: registered,
      registerComponent(name, def) { registered[name] = def; }
    };
    orbit.registerComponents(AF, THREE);
    assert.ok(registered['aw-orbit-sky']);
    assert.ok(registered['aw-orbit-planet']);

    // Instantiate aw-orbit-sky
    const skyObjects = {};
    const skyInst = Object.assign(Object.create(registered['aw-orbit-sky']), {
      data: {
        radius: 420, starCount: 64, starSeed: 1337, starSize: 1.55,
        driftSpeed: 0.0000045, sunDir: { x: -0.34, y: 0.16, z: -0.92 }, enabled: true
      },
      el: {
        setObject3D(k, v) { skyObjects[k] = v; },
        removeObject3D(k) { delete skyObjects[k]; }
      }
    });
    skyInst.init();
    skyInst.update();
    assert.equal(skyObjects['aw-orbit-sky'].children.length, 2);
    for (const child of skyObjects['aw-orbit-sky'].children) {
      assert.equal(typeof child.raycast, 'function');
      assert.equal(child.raycast(), undefined);
    }
    skyInst.tick(10000);
    assert.ok(skyInst._stars.rotation.y > 0);
    const domeGeo = skyObjects['aw-orbit-sky'].children[0].geometry;
    const domeMat = skyObjects['aw-orbit-sky'].children[0].material;
    skyInst.remove();
    assert.equal(domeGeo.disposed, true);
    assert.equal(domeMat.disposed, true);
    assert.equal(skyObjects['aw-orbit-sky'], undefined);

    // Instantiate aw-orbit-planet
    const planetObjects = {};
    const planetInst = Object.assign(Object.create(registered['aw-orbit-planet']), {
      data: {
        center: { x: -54, y: -6, z: -132 }, radius: 42, ring: true, corona: true,
        ringInnerRatio: 53 / 42, ringOuterRatio: 75 / 42,
        ringRotation: { x: 75.6, y: 13.75, z: -18.33 },
        sunDir: { x: 0.68, y: 0.64, z: 0.35 }, enabled: true
      },
      el: {
        setObject3D(k, v) { planetObjects[k] = v; },
        removeObject3D(k) { delete planetObjects[k]; }
      }
    });
    planetInst.init();
    planetInst.update();
    assert.equal(planetObjects['aw-orbit-planet'].children.length, 3);
    planetInst.tick(2500);
    assert.equal(planetInst._coronaMat.uniforms.time.value, 2.5);
    const meshes = planetObjects['aw-orbit-planet'].children.slice();
    planetInst.remove();
    for (const m of meshes) {
      assert.equal(m.geometry.disposed, true);
      assert.equal(m.material.disposed, true);
    }
    assert.equal(planetObjects['aw-orbit-planet'], undefined);
  });

  it('contains no networking calls and is wired into examples/solo without duplicating sky/planet', () => {
    const src = fs.readFileSync(path.join(__dirname, 'orbit.js'), 'utf8');
    assert.equal(/\b(WebSocket|RTCPeerConnection|EventSource|fetch\s*\(|XMLHttpRequest)\b/.test(src), false);

    const soloHtml = fs.readFileSync(path.resolve(__dirname, '../../examples/solo/index.html'), 'utf8');
    assert.ok(soloHtml.includes('../../libraries/orbit/orbit.js'));
    assert.ok(soloHtml.includes('aw-orbit-sky'));
    assert.ok(soloHtml.includes('aw-orbit-planet'));
    assert.equal(soloHtml.includes('solo-sky'), false);
    assert.equal(soloHtml.includes('solo-planet'), false);

    const soloWorld = fs.readFileSync(path.resolve(__dirname, '../../examples/solo/world.js'), 'utf8');
    assert.equal(soloWorld.includes('registerComponent("solo-sky"'), false);
    assert.equal(soloWorld.includes('registerComponent("solo-planet"'), false);
  });
});

describe('aw-mirror distant clipping, self-backing isolation and XR stereo viewports', () => {
  function setupMirror(THREE, overrides = {}) {
    const registered = {};
    const AF = {
      components: registered,
      registerComponent(name, def) { registered[name] = def; }
    };
    avatar.registerComponents(AF, THREE);
    const def = registered['aw-mirror'];
    const data = {
      width: 1.5,
      height: 2.3,
      resolution: 512,
      tint: '#eef4fa',
      clipBias: def.schema.clipBias.default,
      frame: false,
      frameColor: '#121a2c',
      frameWidth: 0.06,
      thirdPersonLayer: 10,
      firstPersonOnlyLayer: 11,
      enabled: true,
      ...overrides
    };
    const inst = Object.assign(Object.create(def), {
      data,
      el: { setObject3D() {}, removeObject3D() {} }
    });
    inst.init();
    inst.update();
    // Place mirror at (0, 1.21, -2.09) facing +Z
    inst._mirrorMesh.matrixWorld.set(
      1, 0, 0, 0,
      0, 1, 0, 1.21,
      0, 0, 1, -2.09,
      0, 0, 0, 1
    );
    return { def, inst };
  }

  function projectNdcZ(proj, eyePoint) {
    const e = proj.elements;
    const zClip = e[2] * eyePoint.x + e[6] * eyePoint.y + e[10] * eyePoint.z + e[14];
    const wClip = e[3] * eyePoint.x + e[7] * eyePoint.y + e[11] * eyePoint.z + e[15];
    return zClip / wClip;
  }

  it('defaults clipBias to 0 so mirror backing stays clipped at all distances and sky stays visible close-up', () => {
    const THREE = createMockThree();
    const { def, inst } = setupMirror(THREE);
    assert.equal(def.schema.clipBias.default, 0);

    const frameVisDuringRender = [];
    const renderer = {
      xr: { enabled: false },
      shadowMap: { autoUpdate: true },
      autoClear: true,
      _rt: null,
      _vp: new THREE.Vector4(0, 0, 840, 640),
      getRenderTarget() { return this._rt; },
      setRenderTarget(rt) {
        this._rt = rt;
        this._vp = rt ? new THREE.Vector4(0, 0, rt.width, rt.height) : new THREE.Vector4(0, 0, 840, 640);
      },
      getCurrentViewport(out) { return out.copy(this._vp); },
      state: {
        buffers: { depth: { setMask() {} } },
        viewport(v) { renderer._vp = new THREE.Vector4().copy(v); }
      },
      render(scene, vCam) {
        frameVisDuringRender.push(inst._frameGroup.visible);
        this.lastVCam = vCam;
      }
    };

    // Test close (0.4m), spawn (4m), mid (6.6m), far (9.3m), very far (40m), and steep oblique (80 deg)
    const views = [
      { pos: [0, 1.6, -1.69], target: [0, 1.21, -2.09] },
      { pos: [0, 1.6, 1.9], target: [0, 1.21, -2.09] },
      { pos: [0, 1.6, 4.5], target: [0, 1.21, -2.09] },
      { pos: [0, 1.6, 7.2], target: [0, 1.21, -2.09] },
      { pos: [0, 1.6, 37.91], target: [0, 1.21, -2.09] },
      { pos: [6.0, 1.6, -1.0], target: [0, 1.21, -2.09] }
    ];

    for (const v of views) {
      const cam = new THREE.PerspectiveCamera();
      cam.position.set(...v.pos);
      cam.lookAt(new THREE.Vector3(...v.target));
      cam.updateMatrixWorld();
      cam.projectionMatrix.makePerspective(80, 840 / 640, 0.005, 10000);

      inst._renderReflection(renderer, {}, cam);
      assert.equal(inst._frameGroup.visible, true, 'frameGroup visibility restored after render');

      const vCam = renderer.lastVCam;
      // 1) Backing 6mm behind mirror center MUST be clipped (z_ndc < -1)
      const backingEye = new THREE.Vector3(0, 1.21, -2.096).applyMatrix4(vCam.matrixWorldInverse);
      const backingZ = projectNdcZ(vCam.projectionMatrix, backingEye);
      assert.ok(backingZ < -1.0, `backing at z=-2.096 must stay clipped (got ${backingZ}) for pos ${v.pos}`);

      // 2) Reflected subject along the mirror sightline (in front of mirror) MUST be inside [-1, 1]
      const mirrorCenterEye = new THREE.Vector3(0, 1.21, -2.09).applyMatrix4(vCam.matrixWorldInverse);
      const frontEye = new THREE.Vector3(0, 0, mirrorCenterEye.z - 3.0);
      const frontZ = projectNdcZ(vCam.projectionMatrix, frontEye);
      assert.ok(frontZ > -1.0 && frontZ < 1.0, `reflected subject must be visible (got ${frontZ}) for pos ${v.pos}`);

      // 3) Orbital sky dome at 420m along the reflected view ray MUST stay inside far plane (< 1.0)
      const skyEye = new THREE.Vector3(0, 0, -420);
      const skyZ = projectNdcZ(vCam.projectionMatrix, skyEye);
      assert.ok(skyZ > -1.0 && skyZ < 1.0, `orbital sky at 420m must not clip (got ${skyZ}) for pos ${v.pos}`);
    }

    assert.ok(frameVisDuringRender.every(vis => vis === false), 'frameGroup must be hidden during reflection pass');
  });

  it('preserves stereo eye viewports in WebXR and skips when behind mirror', () => {
    const THREE = createMockThree();
    const { inst } = setupMirror(THREE);

    const eyeViewports = [
      new THREE.Vector4(0, 0, 960, 1080),
      new THREE.Vector4(960, 0, 960, 1080)
    ];

    let activeVp = null;
    let renderCount = 0;
    const renderer = {
      xr: { enabled: true },
      shadowMap: { autoUpdate: true },
      autoClear: true,
      _rt: null,
      getRenderTarget() { return this._rt; },
      setRenderTarget(rt) {
        this._rt = rt;
        // Simulate Three.js resetting viewport to full framebuffer on setRenderTarget(null)
        activeVp = rt ? new THREE.Vector4(0, 0, rt.width, rt.height) : new THREE.Vector4(0, 0, 1920, 1080);
      },
      getCurrentViewport(out) { return out.copy(activeVp); },
      state: {
        buffers: { depth: { setMask() {} } },
        viewport(v) { activeVp = new THREE.Vector4().copy(v); }
      },
      render() { renderCount++; }
    };

    for (let i = 0; i < 2; i++) {
      activeVp = new THREE.Vector4().copy(eyeViewports[i]);
      const eyeCam = new THREE.PerspectiveCamera();
      eyeCam.position.set(i === 0 ? -0.032 : 0.032, 1.6, 5.0);
      eyeCam.lookAt(new THREE.Vector3(0, 1.21, -2.09));
      eyeCam.updateMatrixWorld();
      eyeCam.projectionMatrix.makePerspective(90, 960 / 1080, 0.005, 10000);

      inst._renderReflection(renderer, {}, eyeCam);
      assert.equal(renderer.xr.enabled, true);
      assert.deepEqual(
        [activeVp.x, activeVp.y, activeVp.z, activeVp.w],
        [eyeViewports[i].x, eyeViewports[i].y, eyeViewports[i].z, eyeViewports[i].w],
        `eye ${i} viewport must be restored after reflection pass`
      );
    }
    assert.equal(renderCount, 2);

    // Behind mirror (z < -2.09) must skip rendering
    const behindCam = new THREE.PerspectiveCamera();
    behindCam.position.set(0, 1.6, -4.0);
    behindCam.lookAt(new THREE.Vector3(0, 1.21, -2.09));
    behindCam.updateMatrixWorld();
    behindCam.projectionMatrix.makePerspective(80, 1.3, 0.005, 10000);
    inst._renderReflection(renderer, {}, behindCam);
    assert.equal(renderCount, 2);
  });
});
