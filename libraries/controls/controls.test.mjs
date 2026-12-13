import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTROLS_SRC = fs.readFileSync(path.join(__dirname, 'controls.js'), 'utf8');

/* ---------- minimal zero-dependency THREE + A-Frame + DOM harness ---------- */

class Vector3 {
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
  clone() {
    return new Vector3(this.x, this.y, this.z);
  }
  lengthSq() {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    const l = this.length();
    if (l > 0) {
      this.x /= l;
      this.y /= l;
      this.z /= l;
    }
    return this;
  }
  setFromMatrixColumn(m, index) {
    const offset = index * 4;
    const e = m.elements;
    return this.set(e[offset], e[offset + 1], e[offset + 2]);
  }
}

const THREE = {
  Vector3,
  MathUtils: {
    degToRad: (deg) => (deg * Math.PI) / 180,
    radToDeg: (rad) => (rad * 180) / Math.PI
  }
};

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.composed = Boolean(init.composed);
    this.detail = init.detail !== undefined ? init.detail : null;
    this.target = init.target || null;
    this.defaultPrevented = false;
    Object.assign(this, init);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
}

class MockNode {
  constructor(tagName = 'DIV', attrs = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = attrs.id || '';
    this.attrs = { ...attrs };
    this.components = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.style = {};
    this._captured = new Set();
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  setAttribute(name, value) {
    this.attrs[name] = value;
    if (name === 'id') this.id = value;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    const set = this.listeners.get(type);
    if (set) set.delete(fn);
  }
  listenerCount(type) {
    if (type) return this.listeners.get(type)?.size || 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    let current = this;
    while (current) {
      const set = current.listeners.get(event.type);
      if (set) {
        for (const fn of [...set]) fn(event);
      }
      if (!event.bubbles) break;
      current = current.parentNode;
    }
    return !event.defaultPrevented;
  }
  matchesSimple(selector) {
    const s = selector.trim();
    if (s.startsWith('#')) return this.id === s.slice(1);
    if (s.startsWith('[') && s.endsWith(']')) {
      const attr = s.slice(1, -1);
      return Object.prototype.hasOwnProperty.call(this.attrs, attr) || Boolean(this.components[attr]);
    }
    return this.tagName === s.toUpperCase();
  }
  matches(selectorList) {
    return selectorList.split(',').some((part) => this.matchesSimple(part));
  }
  querySelectorAll(selector) {
    const results = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  setPointerCapture(id) {
    this._captured.add(id);
  }
  releasePointerCapture(id) {
    this._captured.delete(id);
  }
  hasPointerCapture(id) {
    return this._captured.has(id);
  }
}

class MockCamera {
  constructor(rigObject3D) {
    this.rig = rigObject3D;
    this.localPosition = new Vector3(0, 1.6, 0);
    this.yaw = 0;   // radians around +Y (relative to rig)
    this.pitch = 0; // radians around +X
    this.matrixWorld = { elements: new Float32Array(16) };
    this._updateMatrix();
  }
  _updateMatrix() {
    const totalYaw = this.rig.rotation.y + this.yaw;
    const cy = Math.cos(totalYaw);
    const sy = Math.sin(totalYaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    // Right (+X) = (cy, 0, -sy)
    // Up (+Y) = (sy * sp, cp, cy * sp)
    // Back (+Z) = (sy * cp, -sp, cy * cp)  (camera looks along -Z)
    const e = this.matrixWorld.elements;
    e[0] = cy;       e[1] = 0;   e[2] = -sy;      e[3] = 0;
    e[4] = sy * sp;  e[5] = cp;  e[6] = cy * sp;  e[7] = 0;
    e[8] = sy * cp;  e[9] = -sp; e[10] = cy * cp; e[11] = 0;
    const wp = this.getWorldPosition(new Vector3());
    e[12] = wp.x;    e[13] = wp.y; e[14] = wp.z;  e[15] = 1;
  }
  getWorldPosition(out) {
    const a = this.rig.rotation.y;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const lx = this.localPosition.x;
    const ly = this.localPosition.y;
    const lz = this.localPosition.z;
    return out.set(
      this.rig.position.x + lx * c + lz * s,
      this.rig.position.y + ly,
      this.rig.position.z - lx * s + lz * c
    );
  }
  getWorldDirection(out) {
    const totalYaw = this.rig.rotation.y + this.yaw;
    const cy = Math.cos(totalYaw);
    const sy = Math.sin(totalYaw);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    // Forward (-Z) = (-sy * cp, sp, -cy * cp)
    return out.set(-sy * cp, sp, -cy * cp).normalize();
  }
}

function createHarness(options = {}) {
  const registered = {};
  const AFRAME = {
    THREE,
    components: registered,
    registerComponent(name, def) {
      registered[name] = def;
    }
  };

  const doc = new MockNode('DOCUMENT');
  doc.readyState = options.readyState || 'complete';
  doc.hidden = false;

  const win = new MockNode('WINDOW');
  win.AFRAME = AFRAME;
  win.document = doc;
  win.CustomEvent = MockEvent;
  win.globalThis = win;
  win.window = win;

  const context = vm.createContext(win);
  vm.runInContext(CONTROLS_SRC, context, { filename: 'controls.js' });

  const def = registered['aw-controls'];
  assert.ok(def, 'aw-controls component should be registered');

  const sceneEl = new MockNode('A-SCENE');
  sceneEl.hasLoaded = options.sceneLoaded !== false;
  doc.appendChild(sceneEl);

  const rigEl = new MockNode('A-ENTITY', { id: 'rig' });
  rigEl.sceneEl = sceneEl;
  const rigObj = {
    position: new Vector3(...(options.rigPosition || [0, 0, 0])),
    rotation: { x: 0, y: options.rigRotationY || 0, z: 0 },
    updateMatrixWorld() {
      camera._updateMatrix();
    }
  };
  rigEl.object3D = rigObj;
  sceneEl.appendChild(rigEl);

  const camera = new MockCamera(rigObj);
  if (options.headLocal) camera.localPosition.set(...options.headLocal);
  if (options.cameraYaw) camera.yaw = options.cameraYaw;
  if (options.cameraPitch) camera.pitch = options.cameraPitch;
  camera._updateMatrix();
  sceneEl.camera = camera;

  let leftEl = null;
  let rightEl = null;
  if (options.controllers !== false) {
    const leftId = options.leftId !== undefined ? options.leftId : 'left';
    const rightId = options.rightId !== undefined ? options.rightId : 'right';
    leftEl = new MockNode('A-ENTITY', leftId ? { id: leftId, 'laser-controls': 'hand: left' } : { 'laser-controls': 'hand: left' });
    rightEl = new MockNode('A-ENTITY', rightId ? { id: rightId, 'laser-controls': 'hand: right' } : { 'laser-controls': 'hand: right' });
    rigEl.appendChild(leftEl);
    rigEl.appendChild(rightEl);
  }

  let joyPad = null;
  let joyKnob = null;
  if (options.withJoystick !== false) {
    joyPad = new MockNode('DIV', { id: 'joy' });
    joyPad.getBoundingClientRect = () => ({ left: 20, top: 200, width: 120, height: 120 });
    joyKnob = new MockNode('DIV', { id: 'knob' });
    joyPad.appendChild(joyKnob);
    if (!options.deferJoystick) doc.appendChild(joyPad);
  }

  const schemaDefaults = {};
  for (const [key, spec] of Object.entries(def.schema)) {
    schemaDefaults[key] = typeof spec.default === 'object' && spec.default !== null
      ? { ...spec.default }
      : spec.default;
  }

  const component = Object.create(def);
  component.el = rigEl;
  component.data = { ...schemaDefaults, ...(options.data || {}) };
  rigEl.components['aw-controls'] = component;
  component.init();
  component.update({});

  return { win, doc, sceneEl, rigEl, rigObj, camera, leftEl, rightEl, joyPad, joyKnob, component };
}

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected} (+/-${eps}), got ${actual}`);
}

/* ---------- tests ---------- */

test('registers cleanly as a classic script without extra globals or AFRAME crash', () => {
  const emptyWin = {};
  emptyWin.globalThis = emptyWin;
  vm.runInContext(CONTROLS_SRC, vm.createContext(emptyWin));
  assert.deepEqual(Object.keys(emptyWin), ['globalThis']);

  const h = createHarness();
  assert.equal(typeof h.component.constrain, 'function');
  assert.equal(typeof h.component.applyBounds, 'function');
  assert.equal(typeof h.component.snapTurnBy, 'function');
  assert.equal(typeof h.component.setSuspended, 'function');
  assert.equal(h.win.joy, undefined, 'must not leak global joy');
});

test('keyboard WASD, arrows, diagonal normalization, Shift run, and dt clamping', () => {
  const h = createHarness({ data: { speed: 4, runMultiplier: 2 } });

  // W moves along camera forward (-Z)
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.tick(100, 50); // 0.05s * 4 m/s = 0.2m
  approx(h.rigObj.position.x, 0, 1e-5, 'W x');
  approx(h.rigObj.position.z, -0.2, 1e-5, 'W z');

  // Diagonal W + D is normalized to unit vector (speed still 4 m/s, not 4*sqrt(2))
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyD' }));
  h.component.tick(200, 100); // 0.1s * 4 m/s = 0.4m total
  const d = 0.4 / Math.SQRT2;
  approx(h.rigObj.position.x, d, 1e-5, 'W+D x');
  approx(h.rigObj.position.z, -0.2 - d, 1e-5, 'W+D z');

  // Release D, hold ShiftLeft, test dt > 100ms clamp (500ms clamped to 100ms)
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyD' }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'ShiftLeft' }));
  h.component.tick(700, 500); // clamped to 0.1s * 4 * 2 = 0.8m
  approx(h.rigObj.position.z, -0.2 - d - 0.8, 1e-5, 'Shift + dt clamp z');

  // Release all, ArrowLeft strafes -X
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyW' }));
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'ShiftLeft' }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'ArrowLeft' }));
  h.component.tick(800, 50); // 0.05s * 4 = 0.2m left (-X)
  approx(h.rigObj.position.x, d - 0.2, 1e-5, 'ArrowLeft x');
});

test('camera-relative movement works at arbitrary yaw and straight-down pitch (-90 deg)', () => {
  // Yaw +90 deg (looking toward -X)
  const h = createHarness({ data: { speed: 2 }, cameraYaw: Math.PI / 2 });
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.tick(100, 100); // 0.2m along -X
  approx(h.rigObj.position.x, -0.2, 1e-5, 'yaw +90 W x');
  approx(h.rigObj.position.z, 0, 1e-5, 'yaw +90 W z');

  // Looking straight down (-90 deg pitch) with yaw +90 deg still moves along -X
  h.camera.pitch = -Math.PI / 2;
  h.camera._updateMatrix();
  h.component.tick(200, 100);
  approx(h.rigObj.position.x, -0.4, 1e-5, 'pitch -90 fallback x');
  approx(h.rigObj.position.z, 0, 1e-5, 'pitch -90 fallback z');
});

test('keyboard ignores modifiers, editable inputs, blur, and hidden visibility', () => {
  const h = createHarness({ data: { speed: 4 } });

  // Ctrl+W, Meta+W, Alt+W ignored
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', ctrlKey: true }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', metaKey: true }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', altKey: true }));
  // Typing in INPUT / TEXTAREA / contentEditable ignored
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', target: { tagName: 'INPUT' } }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', target: { tagName: 'TEXTAREA' } }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW', target: { tagName: 'DIV', isContentEditable: true } }));
  h.component.tick(100, 100);
  approx(h.rigObj.position.z, 0, 1e-6, 'ignored inputs must not move rig');

  // Window blur clears held keys
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.win.dispatchEvent(new MockEvent('blur'));
  h.component.tick(200, 100);
  approx(h.rigObj.position.z, 0, 1e-6, 'blur clears keys');

  // Document visibilitychange hidden clears held keys
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.doc.hidden = true;
  h.doc.dispatchEvent(new MockEvent('visibilitychange'));
  h.component.tick(300, 100);
  approx(h.rigObj.position.z, 0, 1e-6, 'hidden tab clears keys');
});

test('touch joystick (#joy / #knob) preserves existing markup, late DOMContentLoaded, clamping, and reset', () => {
  const h = createHarness({
    readyState: 'loading',
    deferJoystick: true,
    data: { speed: 2 }
  });

  // Append #joy after component init (mirrors Hub/Greenhouse HTML where #joy follows </a-scene>)
  h.doc.appendChild(h.joyPad);
  h.doc.readyState = 'interactive';
  h.doc.dispatchEvent(new MockEvent('DOMContentLoaded'));

  // Pad rect: left=20, top=200, width=120, height=120 -> center=(80, 260), max=60
  const down = new MockEvent('pointerdown', { pointerId: 7, clientX: 80, clientY: 140 }); // dy = -120 -> clamped to -60 (full forward)
  h.joyPad.dispatchEvent(down);
  assert.equal(down.defaultPrevented, true);
  assert.equal(h.joyPad.hasPointerCapture(7), true);
  assert.equal(h.joyKnob.style.transform, 'translate(0px, -60px)');

  // Different pointer ID is ignored while pointer 7 is active
  h.joyPad.dispatchEvent(new MockEvent('pointermove', { pointerId: 99, clientX: 200, clientY: 260 }));
  h.component.tick(100, 100); // 0.1s * 2 = 0.2m forward (-Z)
  approx(h.rigObj.position.x, 0, 1e-5, 'joy forward x');
  approx(h.rigObj.position.z, -0.2, 1e-5, 'joy forward z');

  // Drag right half-way (dx=+30, dy=0 -> joy.x=0.5, joy.y=0)
  h.joyPad.dispatchEvent(new MockEvent('pointermove', { pointerId: 7, clientX: 110, clientY: 260 }));
  assert.equal(h.joyKnob.style.transform, 'translate(30px, 0px)');
  h.component.tick(200, 100); // 0.1s * 2 * 0.5 = 0.1m right (+X)
  approx(h.rigObj.position.x, 0.1, 1e-5, 'joy right x');

  // Pointer up releases capture and resets knob
  h.joyPad.dispatchEvent(new MockEvent('pointerup', { pointerId: 7 }));
  assert.equal(h.joyKnob.style.transform, '');
  assert.equal(h.joyPad.hasPointerCapture(7), false);
  h.component.tick(300, 100);
  approx(h.rigObj.position.x, 0.1, 1e-5, 'stopped after pointerup');
});

test('controller discovery works for #left/#right, #left-hand/#right-hand, and attribute fallback', () => {
  // Hub/Greenhouse IDs (#left-hand / #right-hand)
  const h1 = createHarness({ leftId: 'left-hand', rightId: 'right-hand', data: { speed: 2 } });
  h1.leftEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0, y: -1 } }));
  h1.component.tick(100, 100);
  approx(h1.rigObj.position.z, -0.2, 1e-5, '#left-hand thumbstick moves forward');

  // No IDs at all, matched via laser-controls hand attribute
  const h2 = createHarness({ leftId: '', rightId: '', data: { speed: 2 } });
  h2.leftEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 1, y: 0 } }));
  h2.component.tick(100, 100);
  approx(h2.rigObj.position.x, 0.2, 1e-5, 'attribute-discovered left hand moves right');

  // Late-attached controller via child-attached
  const h3 = createHarness({ controllers: false, data: { speed: 2 } });
  const lateLeft = new MockNode('A-ENTITY', { id: 'left' });
  h3.rigEl.appendChild(lateLeft);
  h3.rigEl.dispatchEvent(new MockEvent('child-attached', { detail: { el: lateLeft } }));
  lateLeft.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0, y: -1 } }));
  h3.component.tick(100, 100);
  approx(h3.rigObj.position.z, -0.2, 1e-5, 'late-attached left controller works');
});

test('left thumbstick deadzone, axismove fallback, and controllerdisconnected', () => {
  const h = createHarness({ data: { speed: 2, deadzone: 0.2 } });

  // Inside deadzone -> no motion
  h.leftEl.dispatchEvent(new MockEvent('axismove', { detail: { axis: [0, 0, 0.1, -0.1] } }));
  h.component.tick(100, 100);
  approx(h.rigObj.position.x, 0, 1e-6);
  approx(h.rigObj.position.z, 0, 1e-6);

  // Full forward via WebXR xr-standard axismove (axes 2,3)
  h.leftEl.dispatchEvent(new MockEvent('axismove', { detail: { axis: [0, 0, 0, -1] } }));
  h.component.tick(200, 100);
  approx(h.rigObj.position.z, -0.2, 1e-5, 'axismove fallback moves forward');

  // Controller disconnect clears stick
  h.leftEl.dispatchEvent(new MockEvent('controllerdisconnected'));
  h.component.tick(300, 100);
  approx(h.rigObj.position.z, -0.2, 1e-5, 'disconnect stops motion');
});

test('head-relative snap turn preserves world head position in room-scale VR and enforces latch/release', () => {
  const h = createHarness({
    rigPosition: [1, 0, 2],
    rigRotationY: 0.4,
    headLocal: [0.5, 1.6, -0.35],
    data: { snapAngle: 30, snapThreshold: 0.75, snapRelease: 0.3 }
  });

  const headBefore = h.camera.getWorldPosition(new Vector3());

  // Below threshold: no turn
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.5, y: 0 } }));
  approx(h.rigObj.rotation.y, 0.4, 1e-6, 'no turn below threshold');

  // Right deflection >= 0.75: snaps -30 deg around world head
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.85, y: 0 } }));
  approx(h.rigObj.rotation.y, 0.4 - Math.PI / 6, 1e-6, 'snapped -30 deg');
  const headAfter1 = h.camera.getWorldPosition(new Vector3());
  approx(headAfter1.x, headBefore.x, 1e-5, 'world head X unchanged after snap');
  approx(headAfter1.z, headBefore.z, 1e-5, 'world head Z unchanged after snap');

  // Still held above release: latched (must not spin continuously)
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.9, y: 0 } }));
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.5, y: 0 } }));
  approx(h.rigObj.rotation.y, 0.4 - Math.PI / 6, 1e-6, 'stays latched until < snapRelease');

  // Release below 0.3, then push left <= -0.75: snaps +30 deg back to 0.4
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.1, y: 0 } }));
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: -0.8, y: 0 } }));
  approx(h.rigObj.rotation.y, 0.4, 1e-6, 'snapped +30 deg back');
  const headAfter2 = h.camera.getWorldPosition(new Vector3());
  approx(headAfter2.x, headBefore.x, 1e-5, 'world head X still unchanged');
  approx(headAfter2.z, headBefore.z, 1e-5, 'world head Z still unchanged');
});

test('controller Y emits bubbling aw-menu-toggle; aw-menu-change suspends/resumes; aw-portal-place stays active', () => {
  const h = createHarness({ data: { speed: 4 } });

  const toggles = [];
  h.sceneEl.addEventListener('aw-menu-toggle', (e) => toggles.push(e));

  // Press Y on left controller -> bubbles to sceneEl
  h.leftEl.dispatchEvent(new MockEvent('ybuttondown'));
  assert.equal(toggles.length, 1);
  assert.equal(toggles[0].bubbles, true);
  assert.equal(toggles[0].detail.button, 'y');

  // Start walking with keyboard + touch joystick + thumbstick
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.joyPad.dispatchEvent(new MockEvent('pointerdown', { pointerId: 3, clientX: 80, clientY: 200 }));
  h.leftEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0, y: -1 } }));

  // Menu opens -> scene fires bubbling aw-menu-change { open: true }
  const menuEntity = new MockNode('A-ENTITY', { id: 'menu' });
  h.sceneEl.dispatchEvent(new MockEvent("aw-portal-confirm-change", { detail: { open: true } }));
  assert.equal(h.component.isSuspended(), true);
  h.sceneEl.appendChild(menuEntity);
  menuEntity.dispatchEvent(new MockEvent('aw-menu-change', { bubbles: true, detail: { open: true } }));
  h.sceneEl.dispatchEvent(new MockEvent("aw-portal-confirm-change", { detail: { open: false } }));

  assert.equal(h.component.isSuspended(), true);
  assert.equal(h.joyKnob.style.transform, '', 'touch joystick knob resets on suspend');
  assert.equal(h.joyPad.hasPointerCapture(3), false, 'pointer capture released on suspend');

  // Movement and snap turn are ignored while menu is open
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.leftEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0, y: -1 } }));
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.9, y: 0 } }));
  h.component.tick(100, 100);
  approx(h.rigObj.position.z, 0, 1e-6, 'no movement while suspended');
  approx(h.rigObj.rotation.y, 0, 1e-6, 'no snap turn while suspended');

  // Pressing Y while menu is open STILL emits aw-menu-toggle so visitor can close it
  h.leftEl.dispatchEvent(new MockEvent('ybuttondown'));
  assert.equal(toggles.length, 2, 'Y button still toggles menu while suspended');

  // Menu closes and emits aw-portal-place -> controls resume and stay active during placement
  menuEntity.dispatchEvent(new MockEvent('aw-menu-change', { bubbles: true, detail: { open: false } }));
  menuEntity.dispatchEvent(new MockEvent('aw-portal-place', {
    bubbles: true,
    detail: { url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' }
  }));
  assert.equal(h.component.isSuspended(), false);

  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.tick(200, 100);
  approx(h.rigObj.position.z, -0.4, 1e-5, 'movement active during portal placement');
});

test('built-in circle and box bounds constrain both locomotion and room-scale physical walking', () => {
  // Hub-style flat circular disc with room-scale offset
  const hCircle = createHarness({
    rigPosition: [0, 0, 9],
    headLocal: [0, 1.6, 0.4], // head starts at z=9.4
    data: { speed: 5, boundsRadius: 9.55 } // shorthand implies circle bounds
  });

  // Walk backward (+Z) past 9.55 rim
  hCircle.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyS' }));
  hCircle.component.tick(100, 100); // desires z = 9.4 + 0.5 = 9.9 -> clamped to 9.55
  const head1 = hCircle.camera.getWorldPosition(new Vector3());
  approx(Math.hypot(head1.x, head1.z), 9.55, 1e-5, 'circle bounds clamp locomotion');
  hCircle.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyS' }));

  // Physically walk further off the rim in room-scale VR without pressing any key
  hCircle.camera.localPosition.z = 1.2;
  hCircle.component.tick(200, 16);
  const head2 = hCircle.camera.getWorldPosition(new Vector3());
  approx(Math.hypot(head2.x, head2.z), 9.55, 1e-5, 'circle bounds clamp room-scale step');

  // Box bounds with offset center
  const hBox = createHarness({
    rigPosition: [2, 0, 3],
    data: {
      speed: 10,
      bounds: 'box',
      boundsCenter: { x: 2, y: 0, z: 3 },
      boundsMin: { x: -4, y: 0, z: -3 },
      boundsMax: { x: 4, y: 0, z: 3 }
    }
  });
  hBox.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyD' }));
  hBox.component.tick(100, 100); // +1m -> x=3
  for (let i = 0; i < 10; i++) hBox.component.tick(200 + i * 100, 100);
  approx(hBox.rigObj.position.x, 6, 1e-5, 'box maxX = center(2) + 4 = 6');
  approx(hBox.rigObj.position.z, 3, 1e-5, 'box z unchanged');
});

test('overridable component.constrain(from, to) receives world Vector3s and supports navmesh terrain height, rejection, and teleport', () => {
  const h = createHarness({ rigPosition: [9, 0.25, 4], data: { speed: 2 } });
  const calls = [];

  // Simulate Greenhouse navmesh: sloped height y = 0.25 + (9 - x) * 0.5, blocked past x < 7
  h.component.constrain = (from, to) => {
    assert.ok(from instanceof Vector3, 'from must be THREE.Vector3');
    assert.ok(to instanceof Vector3, 'to must be THREE.Vector3');
    calls.push({ from: from.clone(), to: to.clone() });
    if (to.x < 7) return null; // reject movement
    return new Vector3(to.x, 0.25 + (9 - to.x) * 0.5, to.z);
  };

  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyA' }));
  h.component.tick(100, 100); // moves -0.2 on X -> x=8.8, y=0.35
  approx(h.rigObj.position.x, 8.8, 1e-5);
  approx(h.rigObj.position.y, 0.35, 1e-5, 'terrain height applied from constrain()');
  approx(calls[0].from.x, 9, 1e-5);
  approx(calls[0].to.x, 8.8, 1e-5);

  // External teleport resets `from` instead of pathing from pre-teleport point
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyA' }));
  h.rigObj.position.set(7.1, 1.2, 4);
  h.component.tick(200, 16);
  approx(calls.at(-1).from.x, 7.1, 1e-5, 'external teleport resets from');

  // Move into blocked zone (x < 7) -> constrain returns null -> stays at from (7.1)
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyA' }));
  h.component.tick(300, 100); // to.x = 6.9 -> rejected
  approx(h.rigObj.position.x, 7.1, 1e-5, 'null return rejects move');
});

test('pause(), play(), and remove() cleanly release all listeners and inputs', () => {
  const h = createHarness({ data: { speed: 4 } });

  const toggles = [];
  h.sceneEl.addEventListener('aw-menu-toggle', (e) => toggles.push(e));

  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.pause();
  h.component.tick(100, 100);
  h.rightEl.dispatchEvent(new MockEvent('thumbstickmoved', { detail: { x: 0.9, y: 0 } }));
  h.leftEl.dispatchEvent(new MockEvent('ybuttondown'));
  approx(h.rigObj.position.z, 0, 1e-6, 'paused ignores tick');
  approx(h.rigObj.rotation.y, 0, 1e-6, 'paused ignores snap turn');
  assert.equal(toggles.length, 0, 'paused ignores Y button');

  h.component.play();
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.tick(200, 100);
  approx(h.rigObj.position.z, -0.4, 1e-5, 'play resumes locomotion');

  // Activate joystick before remove to verify cleanup resets knob
  h.joyPad.dispatchEvent(new MockEvent('pointerdown', { pointerId: 1, clientX: 140, clientY: 260 }));
  assert.notEqual(h.joyKnob.style.transform, '');

  h.component.remove();
  assert.equal(h.joyKnob.style.transform, '', 'remove resets joystick knob');
  assert.equal(h.win.listenerCount(), 0, 'window listeners cleaned up');
  assert.equal(h.doc.listenerCount(), 0, 'document listeners cleaned up');
  assert.equal(h.rigEl.listenerCount(), 0, 'rig listeners cleaned up');
  assert.equal(h.leftEl.listenerCount(), 0, 'left controller listeners cleaned up');
  assert.equal(h.rightEl.listenerCount(), 0, 'right controller listeners cleaned up');
  assert.equal(h.joyPad.listenerCount(), 0, 'joystick listeners cleaned up');
  // Only our test listener remains on sceneEl
  assert.equal(h.sceneEl.listenerCount('aw-menu-change'), 0, 'scene aw-menu-change listener cleaned up');
});

test('dynamic update() changes enabled, snapTurn, bounds, and constrain edge cases', () => {
  const h = createHarness({ data: { speed: 4, bounds: 'circle' } }); // default radius 10

  // Default circle radius = 10 when bounds='circle' and boundsRadius=0
  h.rigObj.position.set(15, 0, 0);
  h.component.tick(100, 16);
  approx(h.rigObj.position.x, 10, 1e-5, 'default circle radius is 10');

  // Update boundsRadius dynamically to 5 -> next idle tick re-clamps
  const oldData = { ...h.component.data };
  h.component.data.boundsRadius = 5;
  h.component.update(oldData);
  h.component.tick(200, 16);
  approx(h.rigObj.position.x, 5, 1e-5, 'updated boundsRadius clamps immediately');

  // Disabling via schema stops movement and clears keys
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyA' }));
  const prev = { ...h.component.data };
  h.component.data.enabled = false;
  h.component.update(prev);
  assert.equal(h.component.isSuspended(), true);
  h.component.tick(300, 100);
  approx(h.rigObj.position.x, 5, 1e-5, 'disabled via schema blocks movement');

  // Re-enable, disable snapTurn -> right stick ignored
  const prev2 = { ...h.component.data };
  h.component.data.enabled = true;
  h.component.data.snapTurn = false;
  h.component.update(prev2);
  h.rightEl.dispatchEvent(new MockEvent('axismove', { detail: { axis: [0, 0, 0.9, 0] } }));
  approx(h.rigObj.rotation.y, 0, 1e-6, 'snapTurn: false disables snap turning');

  // Re-enable snapTurn -> axismove fallback works and controllerdisconnected clears latch
  const prev3 = { ...h.component.data };
  h.component.data.snapTurn = true;
  h.component.update(prev3);
  h.rightEl.dispatchEvent(new MockEvent('axismove', { detail: { axis: [0, 0, 0.9, 0] } }));
  approx(h.rigObj.rotation.y, -Math.PI / 6, 1e-6, 'right axismove fallback snaps');
  h.rightEl.dispatchEvent(new MockEvent('controllerdisconnected'));
  h.rightEl.dispatchEvent(new MockEvent('axismove', { detail: { axis: [0, 0, 0.9, 0] } }));
  approx(h.rigObj.rotation.y, -Math.PI / 3, 1e-6, 'disconnect unlatches snap turn');

  // Custom constrain returning NaN safely falls back to from; in-place mutation + applyBounds works
  h.component.constrain = (_from, _to) => new Vector3(Number.NaN, 0, 0);
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  h.component.tick(400, 100);
  approx(h.rigObj.position.z, 0, 1e-5, 'NaN from constrain falls back to from');

  h.component.constrain = (_from, to) => {
    to.y = 1.5;
    return h.component.applyBounds(to, to);
  };
  h.component.tick(500, 100);
  approx(h.rigObj.position.y, 1.5, 1e-5, 'in-place constrain + applyBounds works');
});
test('desktop Space jumps once per grounded press, prevents scroll, and ignores repeats/airborne/editable/menu', () => {
  const h = createHarness({ data: { speed: 4, jumpSpeed: 4.5, gravity: 12 } });
  assert.equal(h.component.isGrounded(), true);

  // Focused editable targets and modifiers are ignored without preventDefault
  const inputEv = new MockEvent('keydown', { code: 'Space', target: { tagName: 'INPUT' } });
  h.win.dispatchEvent(inputEv);
  assert.equal(inputEv.defaultPrevented, false, 'INPUT space not prevented');
  assert.equal(h.component.isGrounded(), true);

  h.doc.activeElement = { tagName: 'TEXTAREA' };
  const activeEv = new MockEvent('keydown', { code: 'Space' });
  h.win.dispatchEvent(activeEv);
  assert.equal(activeEv.defaultPrevented, false, 'activeElement TEXTAREA space not prevented');
  assert.equal(h.component.isGrounded(), true);
  h.doc.activeElement = null;

  const ctrlEv = new MockEvent('keydown', { code: 'Space', ctrlKey: true });
  h.win.dispatchEvent(ctrlEv);
  assert.equal(ctrlEv.defaultPrevented, false, 'Ctrl+Space not prevented');

  // Open menu ignores Space without preventDefault
  h.sceneEl.dispatchEvent(new MockEvent('aw-menu-change', { detail: { open: true } }));
  const menuEv = new MockEvent('keydown', { code: 'Space' });
  h.win.dispatchEvent(menuEv);
  assert.equal(menuEv.defaultPrevented, false, 'menu-open Space not prevented');
  assert.equal(h.component.isGrounded(), true);
  h.sceneEl.dispatchEvent(new MockEvent('aw-menu-change', { detail: { open: false } }));

  // Grounded Space press consumes event (no page scroll) and launches
  const jumpEv = new MockEvent('keydown', { code: 'Space' });
  h.win.dispatchEvent(jumpEv);
  assert.equal(jumpEv.defaultPrevented, true, 'consumed Space calls preventDefault');
  assert.equal(h.component.isGrounded(), false);

  h.component.tick(100, 100); // t=0.1s: y = 0.45 - 0.06 = 0.39
  approx(h.rigObj.position.y, 0.39, 1e-5, 'takeoff height at 0.1s');

  // Held key repeat while airborne prevents scroll and does not re-jump
  const repeatEv = new MockEvent('keydown', { code: 'Space', repeat: true });
  h.win.dispatchEvent(repeatEv);
  assert.equal(repeatEv.defaultPrevented, true, 'held Space repeat still prevents scroll');

  // Release and press Space again mid-air: ignored (no double jump), still prevents scroll
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'Space' }));
  const airEv = new MockEvent('keydown', { code: 'Space' });
  h.win.dispatchEvent(airEv);
  assert.equal(airEv.defaultPrevented, true, 'airborne Space prevents scroll');

  // Keep holding Space through landing (t=0.75s total -> 7 more steps of 100ms reaches 0.8s)
  for (let i = 2; i <= 8; i++) {
    h.component.tick(i * 100, 100);
  }
  approx(h.rigObj.position.y, 0, 1e-5, 'landed cleanly at y=0');
  assert.equal(h.component.isGrounded(), true);

  // Repeat while still holding Space after landing must NOT bunny-hop
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'Space', repeat: true }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'Space' })); // latched until keyup
  h.component.tick(900, 100);
  approx(h.rigObj.position.y, 0, 1e-5, 'held Space after landing does not re-jump');

  // Release and press Shift+Space -> second jump works while running
  h.win.dispatchEvent(new MockEvent('keyup', { code: 'Space' }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'ShiftLeft' }));
  h.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' }));
  const runJumpEv = new MockEvent('keydown', { code: 'Space', shiftKey: true });
  h.win.dispatchEvent(runJumpEv);
  assert.equal(runJumpEv.defaultPrevented, true);
  h.component.tick(1000, 100);
  approx(h.rigObj.position.y, 0.39, 1e-5, 'Shift+Space jumps');
  assert.ok(h.rigObj.position.z < -0.5, 'moves horizontally while jumping');
});

test('VR right-controller A jumps independently of keyboard, respects menus/disconnect, and touch stays disabled', () => {
  const h = createHarness({ data: { jumpSpeed: 4.5, gravity: 12 } });

  // Left controller abuttondown is ignored (only right controller A jumps)
  h.leftEl.dispatchEvent(new MockEvent('abuttondown'));
  h.component.tick(50, 50);
  approx(h.rigObj.position.y, 0, 1e-6, 'left controller A ignored');

  // Portal confirm open suspends right-controller A
  h.sceneEl.dispatchEvent(new MockEvent('aw-portal-confirm-change', { detail: { open: true } }));
  h.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  h.rightEl.dispatchEvent(new MockEvent('abuttonup'));
  h.component.tick(100, 50);
  approx(h.rigObj.position.y, 0, 1e-6, 'confirm-open ignores right A');
  h.sceneEl.dispatchEvent(new MockEvent('aw-portal-confirm-change', { detail: { open: false } }));

  // Touch joystick double-tap does NOT trigger a jump
  for (let tap = 0; tap < 2; tap++) {
    h.joyPad.dispatchEvent(new MockEvent('pointerdown', { pointerId: tap + 1, clientX: 80, clientY: 260 }));
    h.joyPad.dispatchEvent(new MockEvent('pointerup', { pointerId: tap + 1 }));
  }
  h.component.tick(150, 50);
  approx(h.rigObj.position.y, 0, 1e-6, 'touch joystick double-tap does not jump');

  // Right controller A jumps once per press
  h.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  h.component.tick(200, 100);
  approx(h.rigObj.position.y, 0.39, 1e-5, 'right A launches jump');

  // Airborne release + re-press ignored
  h.rightEl.dispatchEvent(new MockEvent('abuttonup'));
  h.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  for (let i = 3; i <= 9; i++) {
    h.component.tick(i * 100, 100);
  }
  approx(h.rigObj.position.y, 0, 1e-5, 'landed after right A jump');
  assert.equal(h.component.isGrounded(), true);

  // Latched until abuttonup or controllerdisconnected
  h.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  h.component.tick(1000, 100);
  approx(h.rigObj.position.y, 0, 1e-5, 'held A remains latched after landing');

  // Disconnect clears A latch so reconnected press jumps
  h.rightEl.dispatchEvent(new MockEvent('controllerdisconnected'));
  h.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  h.component.tick(1100, 100);
  approx(h.rigObj.position.y, 0.39, 1e-5, 'disconnect clears A latch');
});

test('jump gravity is frame-rate independent across fixed and variable timesteps', () => {
  function runJump(stepListMs) {
    const h = createHarness({ data: { jumpSpeed: 4.5, gravity: 12 } });
    h.win.dispatchEvent(new MockEvent('keydown', { code: 'Space' }));
    let t = 0;
    let maxY = 0;
    let landedAt = null;
    for (const dt of stepListMs) {
      t += dt;
      h.component.tick(t, dt);
      if (h.rigObj.position.y > maxY) maxY = h.rigObj.position.y;
      if (landedAt === null && h.component.isGrounded()) landedAt = t;
    }
    return { maxY, landedAt, finalY: h.rigObj.position.y };
  }

  // Analytical apex: v^2/(2g) = 20.25/24 = 0.84375m at t=375ms; land at t=750ms
  const r120 = runJump(Array(96).fill(1000 / 120));
  const r60 = runJump(Array(48).fill(1000 / 60));
  const r20 = runJump(Array(18).fill(50));
  const rVar = runJump([15, 35, 25, 50, 10, 40, 20, 30, 50, 50, 50, 25, 50, 50, 50, 50, 50, 50, 50, 50]);

  approx(r120.maxY, 0.84375, 1e-4, '120fps apex');
  approx(r60.maxY, 0.84375, 1e-3, '60fps apex');
  approx(r20.maxY, 0.84, 5e-3, '20fps apex');
  approx(rVar.maxY, 0.84375, 1e-4, 'variable dt hits exact apex at t=375ms');
  approx(r120.landedAt, 750, 1, '120fps landing time');
  approx(r60.landedAt, 750, 1, '60fps landing time');
  approx(r20.landedAt, 750, 1, '20fps landing time');
  approx(rVar.landedAt, 750, 1, 'variable dt landing time');
  approx(rVar.finalY, 0, 1e-6, 'rests on floor after landing');
});

test('jumping works with Hub circle bounds, Greenhouse navmesh slopes, groundHeight, spawn reset, and VR headset height', () => {
  // 1. Hub-like circle bounds + VR headset height + mid-air snap turn
  const hub = createHarness({
    rigPosition: [0, 0, 9.4],
    headLocal: [0.25, 1.72, -0.15],
    data: { speed: 4, bounds: 'circle', boundsRadius: 9.55, jumpSpeed: 4.5, gravity: 12 }
  });
  hub.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyS' })); // push outside +Z radius
  hub.rightEl.dispatchEvent(new MockEvent('abuttondown'));
  hub.component.tick(100, 100);
  const headWorld1 = hub.camera.getWorldPosition(new Vector3());
  assert.ok(Math.hypot(headWorld1.x, headWorld1.z) <= 9.55 + 1e-4, 'circle bounds enforced mid-air');
  approx(headWorld1.y, 0.39 + 1.72, 1e-5, 'headset height preserved during jump');

  // Snap turn mid-air does not cancel jump or alter world head height
  hub.component.snapTurnBy(30);
  hub.component.tick(200, 100);
  const headWorld2 = hub.camera.getWorldPosition(new Vector3());
  approx(headWorld2.y, 0.66 + 1.72, 1e-5, 'jump continues smoothly after mid-air snap turn');

  // External spawn/reset mid-jump cancels velocity and grounds cleanly
  hub.rigObj.position.set(0, 0, 7.5);
  hub.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyS' }));
  hub.component.tick(300, 100);
  approx(hub.rigObj.position.y, 0, 1e-6, 'spawn/reset lands immediately');
  assert.equal(hub.component.isGrounded(), true);

  // 2. Greenhouse-like navmesh constrain(from, to): receives ground Y (not airborne Y) and lands on slopes
  const gh = createHarness({
    rigPosition: [8, 0.25, 4],
    data: { speed: 2, jumpSpeed: 4.5, gravity: 12 }
  });
  const MAX_STEP = 0.65;
  const slopeY = (z) => 0.25 + (4 - z) * 0.25; // rises as visitor moves -Z (forward)
  const constrainFromYs = [];
  gh.component.constrain = (from, to) => {
    constrainFromYs.push(from.y);
    if (to.x < 7 || to.x > 10) return null; // navmesh edge
    const nextY = slopeY(to.z);
    if (Math.abs(nextY - from.y) > MAX_STEP) return null;
    return new Vector3(to.x, nextY, to.z);
  };

  gh.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyW' })); // move toward -Z (uphill)
  gh.win.dispatchEvent(new MockEvent('keydown', { code: 'Space' }));
  for (let i = 1; i <= 10; i++) {
    gh.component.tick(i * 100, 100);
  }
  assert.equal(gh.component.isGrounded(), true, 'landed on rising slope');
  approx(gh.rigObj.position.y, slopeY(gh.rigObj.position.z), 1e-5, 'landed at exact uphill terrain height');
  assert.ok(gh.rigObj.position.y > 0.55, 'climbed slope while jumping');
  // Every constrain call received ground Y (never the ~1.1m airborne height)
  for (const fy of constrainFromYs) {
    assert.ok(fy <= slopeY(gh.rigObj.position.z) + 1e-4, `constrain from.y (${fy}) stayed on ground`);
  }

  // Jumping downhill falls all the way to the lower floor
  gh.win.dispatchEvent(new MockEvent('keyup', { code: 'KeyW' }));
  gh.win.dispatchEvent(new MockEvent('keyup', { code: 'Space' }));
  gh.win.dispatchEvent(new MockEvent('keydown', { code: 'KeyS' })); // downhill (+Z)
  gh.win.dispatchEvent(new MockEvent('keydown', { code: 'Space' }));
  for (let i = 11; i <= 25; i++) {
    gh.component.tick(i * 100, 100);
  }
  assert.equal(gh.component.isGrounded(), true, 'landed on lower slope');
  approx(gh.rigObj.position.y, slopeY(gh.rigObj.position.z), 1e-5, 'landed at exact downhill terrain height');

  // 3. Optional groundHeight(point) hook works with built-in bounds and jump: false disables new jumps
  const flat = createHarness({ data: { bounds: 'circle', boundsRadius: 10, jumpSpeed: 4.5, gravity: 12 } });
  flat.component.groundHeight = (pt) => 0.4 + pt.x * 0.1;
  flat.win.dispatchEvent(new MockEvent('keydown', { code: 'Space' }));
  for (let i = 1; i <= 10; i++) flat.component.tick(i * 100, 100);
  approx(flat.rigObj.position.y, 0.4, 1e-5, 'groundHeight sets landing floor');

  const prev = { ...flat.component.data };
  flat.component.data.jump = false;
  flat.component.update(prev);
  flat.win.dispatchEvent(new MockEvent('keyup', { code: 'Space' }));
  const disabledEv = new MockEvent('keydown', { code: 'Space' });
  flat.win.dispatchEvent(disabledEv);
  assert.equal(disabledEv.defaultPrevented, false, 'jump:false does not consume Space');
  flat.component.tick(1100, 100);
  approx(flat.rigObj.position.y, 0.4, 1e-5, 'jump:false blocks jumping');
});

test('opening the menu in mid-air still allows landing', () => {
  const h = createHarness();
  h.component.jump();
  h.component.tick(100, 100);
  assert.ok(h.rigObj.position.y > 0);
  h.sceneEl.dispatchEvent(new MockEvent('aw-menu-change', { detail: { open: true } }));
  for (let t = 200; t <= 1200; t += 100) h.component.tick(t, 100);
  assert.equal(h.component.isGrounded(), true);
  assert.equal(h.rigObj.position.y, 0);
});
