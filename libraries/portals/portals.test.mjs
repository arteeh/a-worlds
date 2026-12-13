import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORTALS_SRC = fs.readFileSync(path.join(__dirname, 'portals.js'), 'utf8');

/**
 * Minimal dependency-free DOM / THREE / A-Frame 1.8.0 test harness
 * that executes the real classic script `portals.js` in a clean VM sandbox.
 */
function createMockEnv(schemaOverrides = {}) {
  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.detail = init.detail;
      this.defaultPrevented = false;
      this.target = init.target || null;
      this.key = init.key || '';
      this.shiftKey = Boolean(init.shiftKey);
      this.clientX = init.clientX ?? 0;
      this.clientY = init.clientY ?? 0;
      this.button = init.button ?? 0;
      this.pointerType = init.pointerType || 'mouse';
      this.pointerId = init.pointerId ?? 1;
      this.deltaY = init.deltaY ?? 0;
      this.persisted = Boolean(init.persisted);
      this._stopped = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
    stopPropagation() {
      this._stopped = true;
    }
  }

  class MockEventTarget {
    constructor() {
      this._listeners = new Map();
    }
    addEventListener(type, fn, opts) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      this._listeners.set(type, list.filter((item) => item.fn !== fn));
    }
    dispatchEvent(evt) {
      if (!evt.target) evt.target = this;
      const list = (this._listeners.get(evt.type) || []).slice();
      for (const item of list) {
        if (item.once) this.removeEventListener(evt.type, item.fn);
        item.fn.call(this, evt);
      }
      if (evt.bubbles && !evt._stopped && this.parentNode && typeof this.parentNode.dispatchEvent === 'function') {
        this.parentNode.dispatchEvent(evt);
      }
      return !evt.defaultPrevented;
    }
    listenerCount(type) {
      return (this._listeners.get(type) || []).length;
    }
  }

  class MockVector2 {
    constructor(x = 0, y = 0) {
      this.x = x;
      this.y = y;
    }
  }

  class MockQuaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x;
      this.y = y;
      this.z = z;
      this.w = w;
    }
    setFromAxisAngle(axis, angle) {
      const half = angle / 2;
      const s = Math.sin(half);
      this.x = axis.x * s;
      this.y = axis.y * s;
      this.z = axis.z * s;
      this.w = Math.cos(half);
      return this;
    }
    copy(q) {
      this.x = q.x;
      this.y = q.y;
      this.z = q.z;
      this.w = q.w;
      return this;
    }
  }

  class MockVector3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    set(x, y, z) {
      this.x = x;
      this.y = y;
      this.z = z;
      return this;
    }
    copy(v) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    }
    applyQuaternion(q) {
      const x = this.x, y = this.y, z = this.z;
      const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
      const ix = qw * x + qy * z - qz * y;
      const iy = qw * y + qz * x - qx * z;
      const iz = qw * z + qx * y - qy * x;
      const iw = -qx * x - qy * y - qz * z;
      this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
      this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
      this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
      return this;
    }
    normalize() {
      const len = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= len;
      this.y /= len;
      this.z /= len;
      return this;
    }
  }

  class MockObject3D {
    constructor(x = 0, y = 0, z = 0) {
      this.position = new MockVector3(x, y, z);
      this.quaternion = new MockQuaternion();
      this.rotation = { x: 0, y: 0, z: 0 };
      this.parent = null;
      this.visible = true;
    }
    updateWorldMatrix() {}
    getWorldPosition(target) {
      let px = this.position.x;
      let py = this.position.y;
      let pz = this.position.z;
      let cur = this.parent;
      while (cur) {
        px += cur.position.x;
        py += cur.position.y;
        pz += cur.position.z;
        cur = cur.parent;
      }
      return target.set(px, py, pz);
    }
    getWorldQuaternion(target) {
      return target.copy(this.quaternion);
    }
  }

  const raycastState = {
    nextRay: { origin: new MockVector3(0, 1.6, 0), direction: new MockVector3(0, -0.4, -0.9).normalize() },
    nextHits: []
  };

  class MockRaycaster {
    constructor() {
      this.ray = { origin: new MockVector3(), direction: new MockVector3(0, 0, -1) };
    }
    setFromCamera() {
      this.ray.origin.copy(raycastState.nextRay.origin);
      this.ray.direction.copy(raycastState.nextRay.direction);
    }
    intersectObjects(meshes) {
      return raycastState.nextHits.filter((h) => meshes.includes(h.object));
    }
  }

  class MockCanvasTexture {
    constructor(canvas) {
      this.canvas = canvas;
      this.needsUpdate = false;
      this.disposed = false;
    }
    dispose() {
      this.disposed = true;
    }
  }

  const THREE = {
    Vector2: MockVector2,
    Vector3: MockVector3,
    Quaternion: MockQuaternion,
    Raycaster: MockRaycaster,
    CanvasTexture: MockCanvasTexture,
    SRGBColorSpace: 'srgb',
    DoubleSide: 2
  };

  class MockElement extends MockEventTarget {
    constructor(tagName) {
      super();
      this.tagName = tagName.toUpperCase();
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.style = {};
      this.className = '';
      this.textContent = '';
      this.disabled = false;
      this.id = '';
      this.href = '';
      this.rel = '';
      this.type = '';
      this.components = {};
      this.object3D = new MockObject3D();
      this._mesh = { material: {}, el: this };
    }
    getObject3D(name) {
      return name === 'mesh' ? this._mesh : null;
    }
    setAttribute(name, value, extra) {
      if (extra !== undefined) {
        this.attributes.set(name + '.' + value, String(extra));
        return;
      }
      const str = String(value);
      this.attributes.set(name, str);
      if (name === 'id') this.id = str;
      if (name === 'class') this.className = str;
      if (name === 'position') {
        const parts = str.trim().split(/\s+/).map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          this.object3D.position.set(parts[0], parts[1], parts[2]);
        }
      }
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      if (child.object3D && this.object3D) child.object3D.parent = this.object3D;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
        if (child.object3D) child.object3D.parent = null;
      }
      return child;
    }
    matches(selector) {
      if (selector.startsWith('#')) return this.id === selector.slice(1);
      if (selector.startsWith('.')) {
        return this.className.split(/\s+/).includes(selector.slice(1));
      }
      if (selector.startsWith('[') && selector.endsWith(']')) {
        const inner = selector.slice(1, -1);
        if (inner.includes('=')) {
          const [k, v] = inner.split('=');
          return this.getAttribute(k) === v.replace(/^["']|["']$/g, '');
        }
        return this.hasAttribute(inner);
      }
      return this.tagName.toLowerCase() === selector.toLowerCase();
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 1000, height: 600 };
    }
    getContext() {
      // Minimal 2D canvas context stub for CanvasTexture rendering
      const noop = () => {};
      return {
        clearRect: noop,
        beginPath: noop,
        moveTo: noop,
        lineTo: noop,
        quadraticCurveTo: noop,
        closePath: noop,
        fill: noop,
        stroke: noop,
        fillText: noop,
        fillRect: noop,
        arc: noop,
        measureText: (t) => ({ width: String(t).length * 10 }),
        createRadialGradient: () => ({ addColorStop: noop })
      };
    }
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const document = {
    head,
    body,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => head.querySelector('#' + id) || body.querySelector('#' + id),
    querySelector: (sel) => body.querySelector(sel) || head.querySelector(sel),
    querySelectorAll: (sel) => [...head.querySelectorAll(sel), ...body.querySelectorAll(sel)]
  };

  const storageMap = new Map();
  const sessionStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear()
  };

  const win = new MockEventTarget();
  const navCalls = [];
  win.location = {
    href: 'https://greenhouse.arteeh.com/',
    assign: (url) => navCalls.push(url)
  };
  win.document = document;
  win.sessionStorage = sessionStorage;
  win.CustomEvent = MockEvent;
  win.Event = MockEvent;

  const registeredComponents = {};
  const AFRAME = {
    THREE,
    components: {},
    registerComponent(name, def) {
      registeredComponents[name] = def;
      AFRAME.components[name] = { Component: def };
    }
  };

  const sandbox = {
    AFRAME,
    window: win,
    document,
    sessionStorage,
    CustomEvent: MockEvent,
    Event: MockEvent,
    URL,
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Math,
    Date,
    Number,
    Boolean,
    String,
    Array,
    Map,
    JSON
  };

  const preKeys = new Set(Object.keys(sandbox));
  vm.runInNewContext(PORTALS_SRC, sandbox, { filename: 'portals.js' });
  const addedGlobals = Object.keys(sandbox).filter((k) => !preKeys.has(k));

  // Build lead demo scene structure: #rig > #camera, #left, #right
  const scene = new MockElement('a-scene');
  const canvas = new MockElement('canvas');
  scene.canvas = canvas;
  scene.camera = new MockObject3D(0, 1.6, 0);
  scene.states = new Set();
  scene.is = (s) => scene.states.has(s);
  scene.xrSession = null;
  scene.enterVRCalls = 0;
  scene.enterVR = () => { scene.enterVRCalls++; };

  const rig = new MockElement('a-entity');
  rig.setAttribute('id', 'rig');
  rig.setAttribute('position', '0 0 0');

  const camera = new MockElement('a-camera');
  camera.setAttribute('id', 'camera');
  camera.setAttribute('position', '0 1.6 0');
  rig.appendChild(camera);

  const left = new MockElement('a-entity');
  left.setAttribute('id', 'left');
  left.setAttribute('position', '-0.3 1.2 -0.3');
  left.components.raycaster = {
    raycaster: { ray: { origin: new MockVector3(-0.3, 1.2, -0.3), direction: new MockVector3(0, -0.4, -0.9).normalize() } },
    intersectedEls: []
  };
  rig.appendChild(left);

  const right = new MockElement('a-entity');
  right.setAttribute('id', 'right');
  right.setAttribute('position', '0.3 1.2 -0.3');
  right.components.raycaster = {
    raycaster: { ray: { origin: new MockVector3(0.3, 1.2, -0.3), direction: new MockVector3(0, -0.4, -0.9).normalize() } },
    intersectedEls: []
  };
  rig.appendChild(right);

  scene.appendChild(rig);
  body.appendChild(scene);

  // Instantiate aw-portals component
  const def = registeredComponents['aw-portals'];
  const data = {};
  for (const [k, spec] of Object.entries(def.schema)) {
    data[k] = k in schemaOverrides ? schemaOverrides[k] : spec.default;
  }
  const comp = Object.create(def);
  comp.el = scene;
  comp.data = data;
  comp.init();
  scene.components['aw-portals'] = comp;

  return {
    AFRAME,
    THREE,
    window: win,
    document,
    sessionStorage,
    scene,
    canvas,
    rig,
    camera,
    left,
    right,
    comp,
    navCalls,
    raycastState,
    MockEvent,
    MockElement,
    MockVector3,
    addedGlobals
  };
}

describe('aw-portals Phase 1 standalone library', () => {
  let env;

  beforeEach(() => {
    env = createMockEnv();
  });

  afterEach(() => {
    if (env && env.comp) {
      env.comp.remove();
    }
  });

  it('registers aw-portals cleanly with zero extra globals', () => {
    assert.ok(env.AFRAME.components['aw-portals']);
    assert.deepEqual(env.addedGlobals, []);
    assert.equal(typeof env.comp.validate, 'function');
    assert.equal(env.comp.validate({ x: 0, y: 0, z: -3 }), true);
  });

  it('validates HTTPS URLs and rejects unsafe or spoofed URLs', () => {
    const { comp } = env;

    const ok1 = comp.validateUrl('https://arteeh.com');
    assert.equal(ok1.ok, true);
    assert.equal(ok1.origin, 'https://arteeh.com');

    const ok2 = comp.validateUrl('https://greenhouse.arteeh.com/garden?mode=1');
    assert.equal(ok2.ok, true);
    assert.equal(ok2.origin, 'https://greenhouse.arteeh.com');
    assert.equal(ok2.displayPath, '/garden?mode=1');

    // Localhost allowed when allowLocalhost is true
    assert.equal(comp.validateUrl('http://127.0.0.1:8000/hub').ok, false);
    comp.data.allowLocalhost = true;
    assert.equal(comp.validateUrl('http://constructor/').ok, false);
    const okLocal = comp.validateUrl('http://127.0.0.1:8000/hub');
    assert.equal(okLocal.ok, true);
    assert.equal(okLocal.origin, 'http://127.0.0.1:8000');

    // Non-localhost HTTP rejected
    const badHttp = comp.validateUrl('http://example.com');
    assert.equal(badHttp.ok, false);
    assert.equal(badHttp.code, 'insecure-protocol');

    // Unsafe protocols rejected
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'blob:https://arteeh.com/1234',
      'file:///etc/passwd',
      'vbscript:msgbox(1)',
      'mailto:user@example.com'
    ]) {
      const r = comp.validateUrl(bad);
      assert.equal(r.ok, false, `Expected reject for ${bad}`);
      assert.equal(r.code, 'unsafe-protocol');
    }

    // Embedded credentials rejected
    const creds = comp.validateUrl('https://arteeh.com@evil.example/');
    assert.equal(creds.ok, false);
    assert.equal(creds.code, 'credentials-not-allowed');

    // Invalid / control chars / empty / relative / too long
    assert.equal(comp.validateUrl('').ok, false);
    assert.equal(comp.validateUrl('   ').ok, false);
    assert.equal(comp.validateUrl('/relative/path').ok, false);
    assert.equal(comp.validateUrl('https://arteeh.com/\nfoo').ok, false);
    assert.equal(comp.validateUrl('https://arteeh.com/' + 'a'.repeat(2100)).ok, false);
    assert.equal(comp.validateUrl(null).ok, false);

    // allowLocalhost: false rejects localhost HTTP
    env.comp.remove();
    env = createMockEnv({ allowLocalhost: false });
    assert.equal(env.comp.validateUrl('http://localhost:8000').ok, false);
  });

  it('starts with Only me and rejects unsupported audiences without widening', () => {
    const errors = [];
    env.scene.addEventListener('aw-portal-error', (e) => errors.push(e.detail));

    const resAnyone = env.comp.startPlacement({ url: 'https://arteeh.com', audience: 'anyone' });
    assert.equal(resAnyone.ok, false);
    assert.equal(resAnyone.code, 'unsupported-audience');
    assert.equal(env.comp.isPlacing(), false);

    const resFriends = env.comp.startPlacement({ url: 'https://arteeh.com', audience: 'friends' });
    assert.equal(resFriends.ok, false);
    assert.equal(resFriends.code, 'unsupported-audience');
    assert.equal(errors.length, 2);

    const resDefault = env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });
    assert.equal(resDefault.ok, true);
    const placed = env.comp.confirmPlacement();
    assert.equal(placed.audience, 'only-me');
  });

  it('consumes aw-portal-place and cancels placement when aw-menu-change opens', () => {
    const starts = [];
    const cancels = [];
    env.scene.addEventListener('aw-portal-placement-start', (e) => starts.push(e.detail));
    env.scene.addEventListener('aw-portal-placement-cancel', (e) => cancels.push(e.detail));

    env.scene.dispatchEvent(new env.MockEvent('aw-portal-place', {
      bubbles: true,
      detail: { url: 'https://arteeh.com/', title: 'Hub' }
    }));

    assert.equal(env.comp.isPlacing(), true);
    assert.equal(starts.length, 1);
    assert.equal(starts[0].origin, 'https://arteeh.com');

    // Opening menu cancels placement cleanly
    env.scene.dispatchEvent(new env.MockEvent('aw-menu-change', {
      bubbles: true,
      detail: { open: true }
    }));

    assert.equal(env.comp.isPlacing(), false);
    assert.equal(cancels.length, 1);
    assert.equal(cancels[0].reason, 'menu-open');
    assert.equal(env.scene.querySelector('[data-aw-portal-preview]'), null);
  });

  it('rejects unsafe URLs emitted via aw-portal-place', () => {
    const errors = [];
    env.scene.addEventListener('aw-portal-error', (e) => errors.push(e.detail));

    env.scene.dispatchEvent(new env.MockEvent('aw-portal-place', {
      bubbles: true,
      detail: { url: 'javascript:alert(1)', title: 'Evil' }
    }));

    assert.equal(env.comp.isPlacing(), false);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 'unsafe-protocol');
  });

  it('validates site bounds via settable component.validate(point) hook', () => {
    // Circular site bounds of radius 6m
    env.comp.validate = (pt) => Math.hypot(pt.x, pt.z) <= 6;

    env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });
    const inside = env.comp.setPreviewPoint({ x: 0, y: 0, z: -4 });
    assert.equal(inside.valid, true);

    const outside = env.comp.setPreviewPoint({ x: 0, y: 0, z: -8 });
    assert.equal(outside.valid, false);
    assert.equal(outside.reason, 'out-of-bounds');
    assert.equal(env.comp.confirmPlacement(), null);
    assert.equal(env.comp.isPlacing(), true);

    // Throwing validate hook fails safely
    env.comp.validate = () => { throw new Error('boom'); };
    const thrown = env.comp.setPreviewPoint({ x: 0, y: 0, z: -3 });
    assert.equal(thrown.valid, false);
    assert.equal(thrown.reason, 'out-of-bounds');
  });

  it('rejects placement on [aw-spawn], [aw-person], local viewer, and existing portals', () => {
    const spawn = env.document.createElement('a-entity');
    spawn.setAttribute('aw-spawn', '');
    spawn.setAttribute('position', '4 0 -4');
    env.scene.appendChild(spawn);

    const person = env.document.createElement('a-entity');
    person.setAttribute('aw-person', '');
    person.setAttribute('position', '-4 0 -4');
    env.scene.appendChild(person);

    env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });

    // Too close to local viewer (at 0, 1.6, 0)
    const onSelf = env.comp.setPreviewPoint({ x: 0, y: 0, z: -0.5 });
    assert.equal(onSelf.valid, false);
    assert.equal(onSelf.reason, 'too-close');

    // Too far
    const tooFar = env.comp.setPreviewPoint({ x: 0, y: 0, z: -25 });
    assert.equal(tooFar.valid, false);
    assert.equal(tooFar.reason, 'too-far');

    // On spawn point
    const onSpawn = env.comp.setPreviewPoint({ x: 4.3, y: 0, z: -4.2 });
    assert.equal(onSpawn.valid, false);
    assert.equal(onSpawn.reason, 'spawn-point');

    // On person
    const onPerson = env.comp.setPreviewPoint({ x: -4.1, y: 0, z: -4.1 });
    assert.equal(onPerson.valid, false);
    assert.equal(onPerson.reason, 'person');

    // Clear ground succeeds
    const clear = env.comp.setPreviewPoint({ x: 0, y: 0, z: -4 });
    assert.equal(clear.valid, true);
    const first = env.comp.confirmPlacement();
    assert.ok(first);

    // Overlapping existing portal rejected
    env.comp.startPlacement({ url: 'https://greenhouse.arteeh.com', title: 'Greenhouse' });
    const overlap = env.comp.setPreviewPoint({ x: 0.3, y: 0, z: -4.1 });
    assert.equal(overlap.valid, false);
    assert.equal(overlap.reason, 'portal-overlap');
  });

  it('supports preview rotation and does not swallow WASD movement keys', () => {
    env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });
    env.comp.setPreviewPoint({ x: 0, y: 0, z: -4 });
    const yawBefore = env.comp._placing.rotationY;

    const keyR = new env.MockEvent('keydown', { key: ']', cancelable: true });
    env.window.dispatchEvent(keyR);
    assert.equal(keyR.defaultPrevented, true);
    assert.ok(Math.abs(env.comp._placing.rotationY - (yawBefore + (15 * Math.PI) / 180)) < 1e-6);

    // WASD keys stay active for aw-controls during placement
    const keyW = new env.MockEvent('keydown', { key: 'w', cancelable: true });
    env.window.dispatchEvent(keyW);
    assert.equal(keyW.defaultPrevented, false);

    // Escape cancels placement
    const keyEsc = new env.MockEvent('keydown', { key: 'Escape', cancelable: true });
    env.window.dispatchEvent(keyEsc);
    assert.equal(env.comp.isPlacing(), false);
  });

  it('supports XR controller aiming, rotation, confirmation, and cancellation', () => {
    env.scene.states.add('vr-mode');
    env.right.dispatchEvent(new env.MockEvent('controllerconnected'));

    env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });
    // Aim right controller down toward (0.3, 0, -3.0)
    env.right.components.raycaster.raycaster.ray.origin.set(0.3, 1.2, -0.3);
    env.right.components.raycaster.raycaster.ray.direction.set(0, -0.4, -0.9).normalize();
    env.comp.tick(100, 16);

    const yaw0 = env.comp._placing.rotationY;
    env.right.dispatchEvent(new env.MockEvent('abuttondown'));
    assert.equal(env.comp._placing.rotationY, yaw0);
    env.right.dispatchEvent(new env.MockEvent("gripdown"));
    assert.ok(Math.abs(env.comp._placing.rotationY - (yaw0 + (15 * Math.PI) / 180)) < 1e-6);

    env.left.dispatchEvent(new env.MockEvent('xbuttondown'));
    env.left.dispatchEvent(new env.MockEvent("gripdown"));
    assert.ok(Math.abs(env.comp._placing.rotationY - yaw0) < 1e-6);

    // Trigger while hovering a preview VR button does NOT place on ground
    const previewBtn = env.scene.querySelector('[data-aw-portal-preview-btn="true"]');
    assert.ok(previewBtn);
    env.right.components.raycaster.intersectedEls = [previewBtn];
    env.right.dispatchEvent(new env.MockEvent('triggerdown'));
    assert.equal(env.comp.isPlacing(), true);
    assert.equal(env.comp.getPortals().length, 0);

    // Clear hovered button -> triggerdown confirms placement
    env.right.components.raycaster.intersectedEls = [];
    env.right.dispatchEvent(new env.MockEvent('triggerdown'));
    assert.equal(env.comp.isPlacing(), false);
    assert.equal(env.comp.getPortals().length, 1);

    // Start second placement and cancel via bbuttondown
    env.comp.startPlacement({ url: 'https://greenhouse.arteeh.com', title: 'Greenhouse' });
    env.right.dispatchEvent(new env.MockEvent('bbuttondown'));
    assert.equal(env.comp.isPlacing(), false);
  });

  it('distinguishes drag-to-look from desktop click on canvas', () => {
    env.comp.startPlacement({ url: 'https://arteeh.com', title: 'Hub' });
    env.raycastState.nextRay = {
      origin: new env.MockVector3(0, 1.6, 0),
      direction: new env.MockVector3(0, -0.4, -0.9).normalize()
    };

    // Drag > 8px should NOT place
    env.window.dispatchEvent(new env.MockEvent('pointerdown', { target: env.canvas, clientX: 500, clientY: 300, button: 0 }));
    env.window.dispatchEvent(new env.MockEvent('pointerup', { target: env.canvas, clientX: 560, clientY: 300, button: 0 }));
    assert.equal(env.comp.isPlacing(), true);
    assert.equal(env.comp.getPortals().length, 0);

    // Short click <= 8px confirms placement
    env.window.dispatchEvent(new env.MockEvent('pointerdown', { target: env.canvas, clientX: 500, clientY: 300, button: 0 }));
    env.window.dispatchEvent(new env.MockEvent('pointerup', { target: env.canvas, clientX: 502, clientY: 301, button: 0 }));
    assert.equal(env.comp.isPlacing(), false);
    assert.equal(env.comp.getPortals().length, 1);
  });

  it('snaps previews to site terrain and rejects gaps', () => {
    const p = env.comp;
    p.groundHeight = pt => pt.z < -2 ? -0.2 : null;
    p.startPlacement({url: 'https://arteeh.com/'});
    assert.equal(p.setPreviewPoint({x: 4, y: 0, z: 0}).valid, false);
    assert.equal(p.confirmPlacement(), null);
    p.setPreviewPoint({x: 4, y: 0, z: -3});
    assert.equal(p.confirmPlacement().position.y, -0.2);
  });

  it('detects a diagonal crossing in the rotated portal frame', () => {
    const p = env.comp;
    const {portal} = p.placePortal({url: 'https://arteeh.com/', position: {x:-3,y:0,z:-3},rotationY:Math.PI/4});
    const rec = p._portals.get(portal.id);
    const now = Date.now()+4000;
    for (const t of [2,0.2,-0.2]) {
      p._checkPortalWalkThrough(rec,{x:-3+t,y:1.6,z:-3+t},{x:-0.707,z:-0.707},now);
    }
    assert.equal(p._confirmPortalId, portal.id);
    assert.equal(env.navCalls.length, 0);
  });

  it('never auto-navigates when a portal appears; walk-through requires outside-first, armDelay, facing, and confirmation', () => {
    const placed = env.comp.placePortal({
      url: 'https://arteeh.com',
      title: 'Hub',
      position: { x: 0, y: 0, z: -3 },
      rotationY: 0
    });
    assert.equal(placed.ok, true);
    const id = placed.portal.id;
    const record = env.comp._portals.get(id);

    // Immediately try crossing before armDelay — must NOT prompt or navigate
    env.rig.setAttribute('position', '0 0 -2.8');
    env.comp.tick(100, 16);
    env.rig.setAttribute('position', '0 0 -3.2');
    env.comp.tick(150, 16);
    assert.equal(env.comp._confirmPortalId, null);
    assert.equal(env.navCalls.length, 0);

    // Move viewer outside so wasOutside latches, then age past armDelay
    env.rig.setAttribute('position', '0 0 0');
    record.createdAt = Date.now() - 3000;
    env.comp.tick(200, 16);
    assert.equal(record.wasOutside, true);

    // Walk backward (camera facing +Z away from portal at -Z) across plane — must NOT trigger
    env.camera.object3D.quaternion.setFromAxisAngle({ x: 0, y: 1, z: 0 }, Math.PI);
    env.rig.setAttribute('position', '0 0 -2.7');
    env.comp.tick(250, 16);
    env.rig.setAttribute('position', '0 0 -3.3');
    env.comp.tick(300, 16);
    assert.equal(env.comp._confirmPortalId, null);
    assert.equal(env.navCalls.length, 0);

    // Walk forward (camera facing -Z toward portal) from outside through doorway -> opens deliberate confirm
    env.camera.object3D.quaternion.setFromAxisAngle({ x: 0, y: 1, z: 0 }, 0);
    env.rig.setAttribute('position', '0 0 -2.7');
    env.comp.tick(350, 16);
    env.rig.setAttribute('position', '0 0 -3.3');
    env.comp.tick(400, 16);

    assert.equal(env.comp._confirmPortalId, id);
    assert.equal(env.navCalls.length, 0); // Never silent auto-navigation!

    // Confirm dialog shows real origin and ordinary clickable <a> link
    const originEl = env.document.querySelector('[data-aw-portals-origin]');
    const directLink = env.document.querySelector('[data-aw-portals-direct-link]');
    assert.equal(originEl.textContent, 'https://arteeh.com');
    assert.equal(directLink.href, 'https://arteeh.com/');
    assert.equal(directLink.rel, 'noopener noreferrer');
  });

  it('handles Greenhouse -> Hub navigation, blocked navigation fallback, XR session.end, and Back/XR re-entry', async () => {
    const placed = env.comp.placePortal({
      url: 'https://arteeh.com/',
      title: 'Hub',
      position: { x: 0, y: 0, z: -3 }
    });
    const id = placed.portal.id;

    // 1. Blocked via cancelable aw-portal-enter event
    const blockedEvents = [];
    env.scene.addEventListener('aw-portal-navigation-blocked', (e) => blockedEvents.push(e.detail));
    const preventOnce = (e) => e.preventDefault();
    env.scene.addEventListener('aw-portal-enter', preventOnce, { once: true });

    const resPrevented = await env.comp.enterPortal(id, { method: 'button' });
    assert.equal(resPrevented.ok, false);
    assert.equal(resPrevented.blocked, true);
    assert.equal(blockedEvents.length, 1);
    assert.equal(blockedEvents[0].reason, 'prevented');
    assert.equal(env.navCalls.length, 0);

    // Ordinary link remains present for fallback
    const link = env.document.querySelector('[data-aw-portals-direct-link]');
    assert.ok(link);
    assert.equal(link.href, 'https://arteeh.com/');

    // 2. XR departure cleanly ends active XRSession before navigating
    let sessionEnded = false;
    env.scene.states.add('vr-mode');
    env.scene.xrSession = {
      end: () => new Promise((resolve) => {
        sessionEnded = true;
        resolve();
      })
    };

    const resNav = await env.comp.enterPortal(id, { method: 'vr-confirm' });
    assert.equal(sessionEnded, true);
    assert.equal(resNav.ok, true);
    assert.deepEqual(env.navCalls, ['https://arteeh.com/']);

    // 3. Browser Back (pageshow persisted) resets state and offers Enter VR toast without installing return portal
    env.scene.states.delete('vr-mode');
    env.scene.xrSession = null;
    env.window.dispatchEvent(new env.MockEvent('pageshow', { persisted: true }));

    assert.equal(env.comp._navigating, false);
    assert.equal(env.comp._confirmPortalId, null);
    const toast = env.document.querySelector('[data-aw-portals-toast]');
    assert.ok(toast);
    // Click Enter VR button on toast
    const enterVrBtn = toast.children.find((c) => c.textContent === 'Enter VR');
    assert.ok(enterVrBtn);
    enterVrBtn.dispatchEvent(new env.MockEvent('click'));
    assert.equal(env.scene.enterVRCalls, 1);

    // Still only the temporary portal we placed — never any permanent return portal
    assert.equal(env.comp.getPortals().length, 1);
  });

  it('supports dismissal, expiry, maxPortals limit, and clean component removal', () => {
    const dismissed = [];
    env.scene.addEventListener('aw-portal-dismissed', (e) => dismissed.push(e.detail));

    const p1 = env.comp.placePortal({ url: 'https://arteeh.com', title: 'Hub', position: { x: -3, y: 0, z: -3 }, ttl: 10 });
    const p2 = env.comp.placePortal({ url: 'https://greenhouse.arteeh.com', title: 'Greenhouse', position: { x: 3, y: 0, z: -3 }, ttl: 300 });
    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    assert.equal(env.comp.getPortals().length, 2);

    // Expire p1
    env.comp._portals.get(p1.portal.id).expiresAt = Date.now() - 1;
    env.comp.tick(500, 16);
    assert.equal(env.comp.getPortals().length, 1);
    assert.equal(dismissed.length, 1);
    assert.equal(dismissed[0].reason, 'expired');

    // Dismiss p2 via its 3D .aw-hit dismiss button
    const p2Record = env.comp._portals.get(p2.portal.id);
    p2Record.dismissBtnEl.dispatchEvent(new env.MockEvent('click', { bubbles: true }));
    assert.equal(env.comp.getPortals().length, 0);
    assert.equal(dismissed.length, 2);
    assert.equal(dismissed[1].reason, 'user');

    // Clean removal strips DOM, scene container, style, and window listeners
    env.comp.placePortal({ url: 'https://arteeh.com', position: { x: 0, y: 0, z: -3 } });
    env.comp.startPlacement({ url: 'https://greenhouse.arteeh.com' });
    env.comp.remove();
    env.comp = null;

    assert.equal(env.document.querySelector('[data-aw-portals-ui]'), null);
    assert.equal(env.document.getElementById('aw-portals-styles'), null);
    assert.equal(env.scene.querySelector('[data-aw-portals-container]'), null);
    assert.equal(env.window.listenerCount('keydown'), 0);
    assert.equal(env.window.listenerCount('pointerup'), 0);
    assert.equal(env.scene.listenerCount('aw-portal-place'), 0);
    assert.equal(env.scene.listenerCount('aw-menu-change'), 0);
  });

  it("supports desktop pointer raycast clicks on placed portal Enter, Aperture, and Dismiss buttons", () => {
    const placed = env.comp.placePortal({
      url: "https://arteeh.com/",
      title: "Hub",
      position: { x: 0, y: 0, z: -3 }
    });
    const record = env.comp._portals.get(placed.portal.id);

    // Clicking aperture opens confirm dialog without auto-navigating
    env.raycastState.nextHits = [{ object: record.apertureEl.getObject3D("mesh") }];
    env.window.dispatchEvent(new env.MockEvent("pointerdown", { target: env.canvas, clientX: 400, clientY: 300, button: 0 }));
    env.window.dispatchEvent(new env.MockEvent("pointerup", { target: env.canvas, clientX: 400, clientY: 300, button: 0 }));
    assert.equal(env.comp._confirmPortalId, placed.portal.id);
    assert.equal(env.navCalls.length, 0);
    env.comp.closeConfirm();

    // Clicking Enter button navigates directly
    env.raycastState.nextHits = [{ object: record.enterBtnEl.getObject3D("mesh") }];
    env.window.dispatchEvent(new env.MockEvent("pointerdown", { target: env.canvas, clientX: 420, clientY: 300, button: 0 }));
    env.window.dispatchEvent(new env.MockEvent("pointerup", { target: env.canvas, clientX: 421, clientY: 300, button: 0 }));
    assert.deepEqual(env.navCalls, ["https://arteeh.com/"]);

    // Clicking Dismiss button removes portal
    env.comp.closeConfirm();
    env.comp._navigating = false;
    env.raycastState.nextHits = [{ object: record.dismissBtnEl.getObject3D("mesh") }];
    env.window.dispatchEvent(new env.MockEvent("pointerdown", { target: env.canvas, clientX: 420, clientY: 320, button: 0 }));
    env.window.dispatchEvent(new env.MockEvent("pointerup", { target: env.canvas, clientX: 420, clientY: 320, button: 0 }));
    assert.equal(env.comp.getPortals().length, 0);
  });

  it("surfaces ordinary fallback link when navigate() returns false or throws, and enforces maxPortals and custom clearance", async () => {
    // Custom data-aw-radius on [aw-spawn]
    const bigSpawn = env.document.createElement("a-entity");
    bigSpawn.setAttribute("aw-spawn", "");
    bigSpawn.setAttribute("data-aw-radius", "3.0");
    bigSpawn.setAttribute("position", "6 0 -6");
    env.scene.appendChild(bigSpawn);
    assert.equal(env.comp.validatePoint({ x: 3.5, y: 0, z: -6 }).reason, "spawn-point");

    // navigate returning false emits aw-portal-navigation-blocked
    const blocked = [];
    env.scene.addEventListener("aw-portal-navigation-blocked", (e) => blocked.push(e.detail));
    const placed = env.comp.placePortal({ url: "https://arteeh.com/", title: "Hub", position: { x: 0, y: 0, z: -3 } });
    env.comp.navigate = () => false;
    const r1 = await env.comp.enterPortal(placed.portal.id);
    assert.equal(r1.blocked, true);
    assert.equal(r1.reason, "blocked");
    assert.equal(blocked.at(-1).reason, "blocked");
    assert.equal(env.document.querySelector("[data-aw-portals-direct-link]").href, "https://arteeh.com/");

    // navigate throwing emits aw-portal-navigation-blocked with error
    env.comp.navigate = () => { throw new Error("CSP blocked"); };
    const r2 = await env.comp.enterPortal(placed.portal.id);
    assert.equal(r2.blocked, true);
    assert.equal(r2.reason, "error");
    assert.equal(blocked.at(-1).reason, "error");

    // maxPortals enforcement
    env.comp.remove();
    env = createMockEnv({ maxPortals: 2 });
    assert.equal(env.comp.placePortal({ url: "https://arteeh.com", position: { x: -3, y: 0, z: -3 } }).ok, true);
    assert.equal(env.comp.placePortal({ url: "https://greenhouse.arteeh.com", position: { x: 3, y: 0, z: -3 } }).ok, true);
    const over = env.comp.startPlacement({ url: "https://example.org" });
    assert.equal(over.ok, false);
    assert.equal(over.code, "max-portals");
  });
  it('supports optional audience adapter and remote portals without consuming local maxPortals quota', () => {
    env.comp.remove();
    env = createMockEnv({ maxPortals: 1, maxRemotePortals: 3 });

    // Without adapter, anyone-here stays rejected
    assert.equal(env.comp.startPlacement({ url: 'https://arteeh.com/', audience: 'anyone-here' }).code, 'unsupported-audience');

    // With adapter, anyone-here is allowed while friends stays rejected
    env.comp.setAudienceAdapter({ allowAnyoneHere: true, resolveDefaultAudience: () => 'anyone-here' });
    assert.equal(env.comp.startPlacement({ url: 'https://arteeh.com/', audience: 'friends' }).code, 'unsupported-audience');

    // Remote portals do not consume local maxPortals quota
    const r1 = env.comp.upsertRemotePortal({
      ownerId: 'peer-1',
      ownerLabel: 'Peer 1',
      remoteId: 'p1',
      url: 'https://greenhouse.arteeh.com/',
      title: 'Greenhouse',
      position: { x: -2, y: 0, z: -4 },
      rotationY: 0,
      ttl: 120
    });
    const r2 = env.comp.upsertRemotePortal({
      ownerId: 'peer-2',
      ownerLabel: 'Peer 2',
      remoteId: 'p2',
      url: 'https://arteeh.com/',
      title: 'Hub',
      position: { x: 2, y: 0, z: -4 },
      rotationY: 0,
      ttl: 120
    });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(env.comp.getRemotePortals().length, 2);

    // Local user can still place their 1 local portal
    const local = env.comp.placePortal({ url: 'https://arteeh.com/local', position: { x: 0, y: 0, z: -3 } });
    assert.equal(local.ok, true);
    assert.equal(env.comp.getLocalPortals().length, 1);

    // Hiding remote portals locally leaves local portal intact
    env.comp.setRemotePortalsHidden(true);
    assert.equal(env.comp.openConfirm(r1.portal.id, 'click'), false);
    assert.equal(env.comp.openConfirm(local.portal.id, 'click'), true);
    env.comp.closeConfirm();

    // Clearing adapter restores Phase 1 Only me restriction
    env.comp.setAudienceAdapter(null);
    assert.equal(env.comp.startPlacement({ url: 'https://arteeh.com/', audience: 'anyone-here' }).code, 'unsupported-audience');
  });
});
