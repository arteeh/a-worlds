import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MENU_JS_PATH = path.join(__dirname, 'menu.js');
const MENU_SOURCE = fs.readFileSync(MENU_JS_PATH, 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));

class MockClassList {
  constructor() {
    this._set = new Set();
  }
  add(cls) {
    this._set.add(cls);
  }
  remove(cls) {
    this._set.delete(cls);
  }
  contains(cls) {
    return this._set.has(cls);
  }
  toArray() {
    return Array.from(this._set);
  }
}

class MockEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`;
    if (!this._listeners.has(key)) {
      this._listeners.set(key, new Set());
    }
    this._listeners.get(key).add(fn);
  }
  removeEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`;
    const set = this._listeners.get(key);
    if (set) {
      set.delete(fn);
    }
  }
  dispatchEvent(evt) {
    const event = typeof evt === 'string' ? { type: evt } : evt;
    event.target = event.target || this;
    for (const capture of [true, false]) {
      const set = this._listeners.get(`${event.type}:${capture}`);
      if (set) {
        for (const fn of Array.from(set)) {
          fn.call(this, event);
        }
      }
    }
    if (event.bubbles && this.parentNode && typeof this.parentNode.dispatchEvent === 'function') {
      this.parentNode.dispatchEvent(event);
    }
    return true;
  }
  listenerCount(type) {
    let total = 0;
    for (const capture of [true, false]) {
      const set = this._listeners.get(`${type}:${capture}`);
      if (set) total += set.size;
    }
    return total;
  }
}

class MockElement extends MockEventTarget {
  constructor(tagName) {
    super();
    this.tagName = tagName.toUpperCase();
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.classList = new MockClassList();
    this.style = {};
    this.components = {};
    this.object3DMap = new Map();
    this.textContent = '';
    this.className = '';
  }
  setAttribute(name, value, subValue) {
    if (subValue !== undefined) {
      const current = this.attributes.get(name) || {};
      current[value] = subValue;
      this.attributes.set(name, current);
      return;
    }
    this.attributes.set(name, value);
  }
  getAttribute(name) {
    return this.attributes.get(name);
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  setObject3D(name, obj) {
    obj.el = this;
    this.object3DMap.set(name, obj);
  }
  removeObject3D(name) {
    this.object3DMap.delete(name);
  }
  querySelectorAll(selector) {
    const results = [];
    const matchAttr = selector.match(/^\[([^\]]+)\]$/);
    const visit = (node) => {
      for (const child of node.children) {
        if (matchAttr && child.hasAttribute(matchAttr[1])) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createMockCanvasContext() {
  let pendingRect = null;
  const ctx = {
    drawnTexts: [],
    clips: [],
    clearRect() {
      ctx.drawnTexts = [];
      ctx.clips = [];
    },
    save() {},
    restore() {},
    beginPath() { pendingRect = null; },
    rect(x, y, w, h) { pendingRect = { x, y, w, h }; },
    clip() { if (pendingRect) ctx.clips.push(pendingRect); },
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText(text, x, y) { ctx.drawnTexts.push({ text: String(text), x, y }); },
    measureText(str) {
      return { width: String(str).length * 9 };
    }
  };
  return ctx;
}

class MockCanvas extends MockElement {
  constructor() {
    super('canvas');
    this.width = 0;
    this.height = 0;
    this._ctx = createMockCanvasContext();
  }
  getContext() {
    return this._ctx;
  }
  getBoundingClientRect() {
    return this._rect || { left: 0, top: 0, width: 1024, height: 768 };
  }
}

class MockCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.detail = init.detail;
    this.defaultPrevented = false;
    this.propagationStopped = false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediatePropagationStopped = true;
  }
}

function createHarness(options = {}) {
  const registered = {};
  const disposed = { textures: 0, materials: 0, geometries: 0 };
  let nextRaycastHit = null;

  class Vector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
  }
  class Vector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  }
  class CanvasTexture {
    constructor(canvas) {
      this.canvas = canvas;
      this.needsUpdate = false;
    }
    dispose() { disposed.textures += 1; }
  }
  class PlaneGeometry {
    constructor(w, h) { this.w = w; this.h = h; }
    dispose() { disposed.geometries += 1; }
  }
  class MeshBasicMaterial {
    constructor(params) { Object.assign(this, params); }
    dispose() { disposed.materials += 1; }
  }
  class Mesh {
    constructor(geometry, material) {
      this.geometry = geometry;
      this.material = material;
    }
  }
  class Raycaster {
    setFromCamera(pointer, camera) {
      this._pointer = { x: pointer.x, y: pointer.y };
      this._camera = camera;
    }
    intersectObjects(targets) {
      if (!nextRaycastHit) return [];
      const hit = typeof nextRaycastHit === 'function' ? nextRaycastHit(targets, this._pointer) : nextRaycastHit;
      if (!hit) return [];
      return targets.includes(hit.object) ? [hit] : [];
    }
  }

  const THREE = {
    SRGBColorSpace: 'srgb',
    LinearFilter: 1006,
    FrontSide: 0,
    Vector2,
    Vector3,
    CanvasTexture,
    PlaneGeometry,
    MeshBasicMaterial,
    Mesh,
    Raycaster
  };

  const AFRAME = {
    THREE,
    registerComponent(name, def) {
      registered[name] = def;
    }
  };

  const body = new MockElement('body');
  let pointerLockExitCount = 0;
  const document = {
    title: options.documentTitle ?? 'Greenhouse',
    body,
    pointerLockElement: options.pointerLockElement || null,
    exitPointerLock() {
      pointerLockExitCount += 1;
      document.pointerLockElement = null;
    },
    createElement(tag) {
      if (tag.toLowerCase() === 'canvas') return new MockCanvas();
      return new MockElement(tag);
    }
  };

  const storageMap = new Map(Object.entries(options.initialStorage || {}));
  let storageConfig = options.storageMode || 'normal';
  const localStorageImpl = {
    getItem(k) {
      if (storageConfig === 'throw-read') throw new Error('SecurityError');
      return storageMap.has(k) ? storageMap.get(k) : null;
    },
    setItem(k, v) {
      if (storageConfig === 'throw-write') throw new Error('QuotaExceededError');
      storageMap.set(k, String(v));
    }
  };

  const windowTarget = new MockEventTarget();
  const sandbox = {
    AFRAME,
    document,
    location: { href: options.locationHref ?? 'https://greenhouse.arteeh.com/' },
    CustomEvent: MockCustomEvent,
    URL,
    Set,
    Math,
    Date,
    Object,
    Array,
    String,
    Number,
    Boolean,
    JSON,
    isFinite,
    addEventListener: windowTarget.addEventListener.bind(windowTarget),
    removeEventListener: windowTarget.removeEventListener.bind(windowTarget),
    dispatchEvent: windowTarget.dispatchEvent.bind(windowTarget)
  };
  if (storageConfig === 'throw-getter') {
    Object.defineProperty(sandbox, 'localStorage', {
      enumerable: true,
      get() {
        throw new Error('SecurityError: blocked');
      }
    });
  } else if (storageConfig === 'missing') {
    sandbox.localStorage = undefined;
  } else {
    sandbox.localStorage = localStorageImpl;
  }
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const keysBefore = new Set(Object.keys(sandbox));
  vm.runInNewContext(MENU_SOURCE, sandbox, { filename: 'menu.js' });
  const addedGlobals = Object.keys(sandbox).filter((k) => !keysBefore.has(k));

  const def = registered['aw-menu'];
  assert.ok(def, 'aw-menu component should register on AFRAME');

  // Build scene entity with camera, canvas, and optional raycasters / controls
  const scene = new MockElement('a-scene');
  let inVrMode = false;
  scene.is = (state) => state === 'vr-mode' && inVrMode;
  scene.canvas = new MockCanvas();
  if (options.viewport) scene.canvas._rect = { left: 0, top: 0, width: options.viewport.width, height: options.viewport.height };

  const camState = {
    pos: options.camPos || { x: 0, y: 1.6, z: 0 },
    dir: options.camDir || { x: 0, y: 0, z: -1 }
  };
  scene.camera = {
    fov: 80,
    updateMatrixWorld() {},
    getWorldPosition(v) {
      v.set(camState.pos.x, camState.pos.y, camState.pos.z);
      return v;
    },
    getWorldDirection(v) {
      v.set(camState.dir.x, camState.dir.y, camState.dir.z);
      return v;
    }
  };

  let raycasterRefreshCount = 0;
  const leftLaser = new MockElement('a-entity');
  leftLaser.setAttribute('id', 'left');
  leftLaser.setAttribute('raycaster', 'objects: .aw-hit');
  leftLaser.components.raycaster = {
    refreshObjects() { raycasterRefreshCount += 1; },
    getIntersection() { return null; }
  };
  scene.appendChild(leftLaser);

  if (options.withControls) {
    const rig = new MockElement('a-entity');
    rig.setAttribute('id', 'rig');
    rig.setAttribute('aw-controls', '');
    rig.components['aw-controls'] = {
      schema: { snapAngle: { default: 45 }, turnMode: { default: 'snap' } }
    };
    scene.appendChild(rig);
  }

  let cameraEl = null;
  if (options.lookControls !== undefined || options.wasdControls !== undefined) {
    cameraEl = new MockElement('a-camera');
    if (options.lookControls !== undefined) {
      const enabled = options.lookControls !== false;
      cameraEl.setAttribute('look-controls', { enabled });
      cameraEl.components['look-controls'] = {
        data: { enabled },
        mouseDown: Boolean(options.lookMouseDown),
        touchStarted: Boolean(options.lookTouchStarted)
      };
    }
    if (options.wasdControls !== undefined) {
      const enabled = options.wasdControls !== false;
      cameraEl.setAttribute('wasd-controls', { enabled });
      cameraEl.components['wasd-controls'] = {
        data: { enabled },
        keys: options.wasdKeys ? Object.assign({}, options.wasdKeys) : {}
      };
    }
    scene.appendChild(cameraEl);
    scene.camera.el = cameraEl;
  }

  // Instantiate component using A-Frame defaults merged with options.schemaData
  const data = {};
  for (const [k, spec] of Object.entries(def.schema)) {
    data[k] = options.schemaData && k in options.schemaData ? options.schemaData[k] : spec.default;
  }
  const comp = Object.create(def);
  comp.el = scene;
  comp.data = data;
  scene.components['aw-menu'] = comp;
  if (options.portals !== false) scene.components['aw-portals'] = {};
  comp.init();

  function regionCenterUv(target, regionId) {
    const regions = comp._regions[target];
    const region = regions.find((r) => r.id === regionId);
    assert.ok(region, `Expected region "${regionId}" on "${target}"`);
    const w = target === 'main' ? 1024 : 1024;
    const h = target === 'main' ? 700 : 380;
    return {
      x: (region.x + region.w / 2) / w,
      y: 1 - (region.y + region.h / 2) / h
    };
  }

  function xrClickRegion(target, regionId) {
    const uv = regionCenterUv(target, regionId);
    const el = target === 'main' ? comp._mainEl : comp._kbEl;
    el.dispatchEvent(new MockCustomEvent('click', {
      detail: { intersection: { uv } }
    }));
  }

  function desktopClickRegion(target, regionId, dragDelta = 0) {
    const uv = regionCenterUv(target, regionId);
    const mesh = target === 'main' ? comp._mainMeshBundle.mesh : comp._kbMeshBundle.mesh;
    nextRaycastHit = { object: mesh, uv };
    const downEvt = new MockCustomEvent('pointerdown');
    downEvt.button = 0;
    downEvt.pointerId = 1;
    downEvt.clientX = 500;
    downEvt.clientY = 300;
    scene.canvas.dispatchEvent(downEvt);

    const upEvt = new MockCustomEvent('pointerup');
    upEvt.button = 0;
    upEvt.pointerId = 1;
    upEvt.clientX = 500 + dragDelta;
    upEvt.clientY = 300;
    scene.canvas.dispatchEvent(upEvt);
    nextRaycastHit = null;
    return { downEvt, upEvt };
  }

  return {
    sandbox,
    windowTarget,
    document,
    scene,
    comp,
    leftLaser,
    storageMap,
    disposed,
    addedGlobals,
    camState,
    cameraEl,
    getPointerLockExitCount: () => pointerLockExitCount,
    getRaycasterRefreshCount: () => raycasterRefreshCount,
    setStorageMode: (m) => { storageConfig = m; },
    setInVr: (v) => { inVrMode = v; },
    setNextRaycastHit: (h) => { nextRaycastHit = h; },
    regionCenterUv,
    xrClickRegion,
    desktopClickRegion
  };
}

test('registers aw-menu classic script without leaking extra browser globals', () => {
  const h = createHarness();
  assert.deepEqual(h.addedGlobals, []);
  assert.equal(h.comp.isOpen, false);
  assert.equal(h.comp.storageAvailable, true);
});

test('validates HTTPS URLs strictly, deduplicates seeding, and forgets sites', () => {
  const h = createHarness();
  const { comp } = h;

  // Reject unsafe or non-HTTPS URLs
  assert.equal(comp.addSite('http://example.com', 'Insecure'), null);
  assert.equal(comp.addSite('javascript:alert(1)', 'XSS'), null);
  assert.equal(comp.addSite('data:text/html,<h1>x</h1>', 'Data'), null);
  assert.equal(comp.addSite('file:///etc/passwd', 'File'), null);
  assert.equal(comp.addSite('https://user:pass@arteeh.com/', 'Creds'), null);
  assert.equal(comp.addSite('   ', 'Blank'), null);
  assert.equal(comp.getSites().length, 0);

  // Add valid HTTPS URLs
  const hub = comp.addSite('https://arteeh.com', 'Hub');
  assert.equal(hub.url, 'https://arteeh.com/');
  assert.equal(hub.origin, 'https://arteeh.com');
  assert.equal(hub.title, 'Hub');

  assert.equal(comp.renameSite, undefined);
  const seededAgain = comp.addSite('https://arteeh.com/', 'Hub');
  assert.equal(seededAgain.title, 'Hub');
  assert.equal(comp.getSites().length, 1);

  // Forget site by URL without trailing slash
  assert.equal(comp.forgetSite('https://arteeh.com'), true);
  assert.equal(comp.getSites().length, 0);
  assert.equal(comp.removeSite('nonexistent'), false);
});

test('saves current HTTPS page and rejects non-HTTPS current page gracefully', () => {
  const httpsHarness = createHarness({
    locationHref: 'https://greenhouse.arteeh.com/garden',
    documentTitle: 'Greenhouse Garden'
  });
  const saved = httpsHarness.comp.addCurrentPage();
  assert.equal(saved.url, 'https://greenhouse.arteeh.com/garden');
  assert.equal(saved.title, 'Greenhouse Garden');

  const httpHarness = createHarness({
    locationHref: 'http://localhost:8080/',
    documentTitle: 'Local Dev'
  });
  assert.equal(httpHarness.comp.addCurrentPage(), null);
  assert.equal(httpHarness.comp.getSites().length, 0);
});

test('persists per origin, filters unsafe stored data, and survives unavailable/full storage', () => {
  const h1 = createHarness();
  h1.comp.addSite('https://arteeh.com/', 'Hub');
  h1.comp.addSite('https://greenhouse.arteeh.com/', 'Greenhouse');
  const rawStored = h1.storageMap.get('aw-menu:sites:v1');
  assert.ok(rawStored);

  // Reload in a fresh instance with extra injected unsafe record
  const parsed = JSON.parse(rawStored);
  parsed.push({ id: 'bad', url: 'javascript:alert(1)', title: 'Bad' });
  const h2 = createHarness({
    initialStorage: { 'aw-menu:sites:v1': JSON.stringify(parsed) }
  });
  assert.deepEqual(
    plain(h2.comp.getSites().map((s) => s.url)),
    ['https://arteeh.com/', 'https://greenhouse.arteeh.com/']
  );

  // Corrupted JSON recovers cleanly
  const hCorrupt = createHarness({
    initialStorage: { 'aw-menu:sites:v1': '{not valid json' }
  });
  assert.deepEqual(plain(hCorrupt.comp.getSites()), []);

  // Storage getter throws SecurityError -> in-memory fallback
  const hBlocked = createHarness({ storageMode: 'throw-getter' });
  assert.equal(hBlocked.comp.storageAvailable, false);
  const memSite = hBlocked.comp.addSite('https://arteeh.com/', 'Hub');
  assert.equal(memSite.title, 'Hub');
  assert.equal(hBlocked.comp.getSites().length, 1);

  // QuotaExceededError during write degrades gracefully
  const hQuota = createHarness();
  hQuota.setStorageMode('throw-write');
  const qSite = hQuota.comp.addSite('https://arteeh.com/', 'Hub');
  assert.equal(qSite.title, 'Hub');
  assert.equal(hQuota.comp.storageAvailable, false);
});

test('handles aw-menu-toggle, M key, Escape, HUD button, and emits aw-menu-change', () => {
  const h = createHarness();
  const events = [];
  h.scene.addEventListener('aw-menu-change', (e) => events.push({ open: e.detail.open, bubbles: e.bubbles }));

  // Controller Y -> aw-menu-toggle
  h.scene.dispatchEvent(new MockCustomEvent('aw-menu-toggle', { bubbles: true }));
  assert.equal(h.comp.isOpen, true);
  assert.deepEqual(events[0], { open: true, bubbles: true });

  // M key closes
  const mEvt = new MockCustomEvent('keydown');
  mEvt.key = 'm';
  h.windowTarget.dispatchEvent(mEvt);
  assert.equal(h.comp.isOpen, false);
  assert.equal(mEvt.defaultPrevented, true);

  // M key ignored inside external DOM input or with Ctrl modifier
  const inputEvt = new MockCustomEvent('keydown');
  inputEvt.key = 'm';
  inputEvt.target = { tagName: 'INPUT' };
  h.windowTarget.dispatchEvent(inputEvt);
  assert.equal(h.comp.isOpen, false);

  const ctrlEvt = new MockCustomEvent('keydown');
  ctrlEvt.key = 'm';
  ctrlEvt.ctrlKey = true;
  h.windowTarget.dispatchEvent(ctrlEvt);
  assert.equal(h.comp.isOpen, false);

  // HUD button opens, Escape closes
  const hudBtn = h.document.body.children.find((el) => el.className === 'aw-menu-toggle-btn');
  assert.ok(hudBtn);
  hudBtn.dispatchEvent(new MockCustomEvent('click'));
  assert.equal(h.comp.isOpen, true);
  assert.equal(hudBtn.getAttribute('aria-expanded'), 'true');

  // HUD button hides on enter-vr and returns on exit-vr
  h.scene.dispatchEvent(new MockCustomEvent('enter-vr'));
  assert.equal(hudBtn.style.display, 'none');
  h.scene.dispatchEvent(new MockCustomEvent('exit-vr'));
  assert.equal(hudBtn.style.display, '');

  const escEvt = new MockCustomEvent('keydown');
  escEvt.key = 'Escape';
  h.windowTarget.dispatchEvent(escEvt);
  assert.equal(h.comp.isOpen, false);
});

test('closes menu before emitting aw-portal-place and toggles .aw-hit with raycaster refresh', () => {
  const h = createHarness();
  const site = h.comp.addSite('https://greenhouse.arteeh.com/', 'Greenhouse');

  // Closed initially: no .aw-hit on menu planes
  assert.equal(h.comp._mainEl.classList.contains('aw-hit'), false);
  assert.equal(h.comp._kbEl.classList.contains('aw-hit'), false);

  const sequence = [];
  h.scene.addEventListener('aw-menu-change', (e) => {
    sequence.push({
      type: 'aw-menu-change',
      open: e.detail.open,
      hasHit: h.comp._mainEl.classList.contains('aw-hit')
    });
  });
  h.scene.addEventListener('aw-portal-place', (e) => {
    sequence.push({
      type: 'aw-portal-place',
      url: e.detail.url,
      title: e.detail.title,
      bubbles: e.bubbles,
      menuOpen: h.comp.isOpen,
      hasHit: h.comp._mainEl.classList.contains('aw-hit')
    });
  });

  const refreshesBefore = h.getRaycasterRefreshCount();
  h.comp.open();
  assert.equal(h.comp._mainEl.classList.contains('aw-hit'), true);
  assert.ok(h.getRaycasterRefreshCount() > refreshesBefore);

  // Click Place portal via XR ray UV
  const refreshesBeforePlace = h.getRaycasterRefreshCount();
  h.xrClickRegion('main', `place-${site.id}`);

  assert.equal(h.comp.isOpen, false);
  assert.equal(h.comp._mainEl.classList.contains('aw-hit'), false);
  assert.ok(h.getRaycasterRefreshCount() > refreshesBeforePlace);

  // Verify exact order: open -> close -> aw-portal-place
  assert.deepEqual(sequence, [
    { type: 'aw-menu-change', open: true, hasHit: true },
    { type: 'aw-menu-change', open: false, hasHit: false },
    {
      type: 'aw-portal-place',
      url: 'https://greenhouse.arteeh.com/',
      title: 'Greenhouse',
      bubbles: true,
      menuOpen: false,
      hasHit: false
    }
  ]);
});

test('supports desktop pointer/touch raycast clicks, drag cancellation, and VR pointer guard', () => {
  const h = createHarness();
  const site = h.comp.addSite('https://arteeh.com/', 'Hub');
  h.comp.open();

  const placed = [];
  h.scene.addEventListener('aw-portal-place', (e) => placed.push(e.detail));

  // Large drag does NOT activate button
  h.desktopClickRegion('main', `place-${site.id}`, 40);
  assert.equal(placed.length, 0);
  assert.equal(h.comp.isOpen, true);

  // While in VR mode, desktop pointer events are ignored
  h.setInVr(true);
  h.desktopClickRegion('main', `place-${site.id}`, 0);
  assert.equal(placed.length, 0);
  h.setInVr(false);

  // Clean tap activates and stops propagation so portals/look-controls behind don't fire
  const { downEvt, upEvt } = h.desktopClickRegion('main', `place-${site.id}`, 3);
  assert.equal(downEvt.propagationStopped, true);
  assert.equal(upEvt.propagationStopped, true);
  assert.deepEqual(plain(placed), [{ url: 'https://arteeh.com/', title: 'Hub' }]);
});

test('adds a site via in-scene XR virtual keyboard and handles 2-step Forget confirmation', () => {
  const h = createHarness();
  h.comp.open();

  // Open Add URL form -> virtual keyboard becomes active with .aw-hit
  h.xrClickRegion('main', 'btn-open-add');
  assert.equal(h.comp._mode, 'add');
  assert.equal(h.comp._kbEl.classList.contains('aw-hit'), true);

  // Type 'a.co' using virtual keyboard keys + Shift + Backspace + Done
  const tapKey = (label) => {
    const regions = h.comp._regions.keyboard;
    const match = regions.find((r) => {
      if (label === 'Done') return r.action === 'kb-submit';
      if (label === 'Back') return r.action === 'kb-backspace';
      return r.action === 'kb-char' && r.payload === label;
    });
    assert.ok(match, `Virtual key "${label}" not found`);
    h.xrClickRegion('keyboard', match.id);
  };

  for (const ch of ['e', 'x', 'a', 'm', 'p', 'l', 'e', 'x', 'Back', '.com']) {
    tapKey(ch);
  }
  // Pressing physical M while typing appends 'm' instead of closing menu
  const mKey = new MockCustomEvent('keydown');
  mKey.key = 'm';
  h.windowTarget.dispatchEvent(mKey);
  assert.equal(h.comp.isOpen, true);
  // Remove that extra 'm' with physical Backspace
  const bsKey = new MockCustomEvent('keydown');
  bsKey.key = 'Backspace';
  h.windowTarget.dispatchEvent(bsKey);

  tapKey('Done');

  assert.equal(h.comp._mode, 'list');
  assert.equal(h.comp._kbEl.classList.contains('aw-hit'), false);
  const sites = h.comp.getSites();
  assert.equal(sites.length, 1);
  assert.equal(sites[0].url, 'https://example.com/');

  // Single click on Forget arms confirmation without deleting
  h.xrClickRegion('main', `forget-${sites[0].id}`);
  assert.equal(h.comp.getSites().length, 1);
  // Second click forgets site
  h.xrClickRegion('main', `forget-${sites[0].id}`);
  assert.equal(h.comp.getSites().length, 0);
});

test('shows only installed feature panels and supports author custom site panels', () => {
  // Solo scene: only Saved sites (no speculative Comfort/People/Microphone tabs)
  const solo = createHarness({ withControls: true });
  assert.deepEqual(
    plain(solo.comp.getPanels().map((p) => p.id)),
    ['saved-sites']
  );

  // Author custom site panel with button and toggle
  let clicked = 0;
  let toggledVal = null;
  assert.equal(
    solo.comp.registerPanel({
      id: 'gallery',
      title: 'Gallery',
      items: [
        { type: 'heading', text: 'Sculpture Garden' },
        { type: 'button', id: 'reset', label: 'Reset view', onClick: () => { clicked += 1; } },
        { type: 'toggle', id: 'night', label: 'Night mode', value: false, onChange: (v) => { toggledVal = v; } }
      ]
    }),
    true
  );
  assert.deepEqual(
    plain(solo.comp.getPanels().map((p) => p.id)),
    ['saved-sites', 'gallery']
  );

  solo.comp.open();
  solo.comp.selectPanel('gallery');
  solo.xrClickRegion('main', 'custom-btn-reset');
  solo.xrClickRegion('main', 'custom-toggle-night');
  assert.equal(clicked, 1);
  assert.equal(toggledVal, true);

  assert.equal(solo.comp.unregisterPanel('gallery'), true);
  assert.deepEqual(
    plain(solo.comp.getPanels().map((p) => p.id)),
    ['saved-sites']
  );
});

test('scales responsively for desktop 1024x768, mobile portrait, and 1:1 in XR', () => {
  const desktop = createHarness({ viewport: { width: 1024, height: 768 } });
  desktop.comp.open();
  const dScale = desktop.comp._rootEl.getAttribute('scale').x;
  assert.ok(dScale > 1.8 && dScale <= 2.4, `Expected large desktop fit scale, got ${dScale}`);

  // Opening Add URL with keyboard shrinks scale to keep main + keyboard inside viewport
  desktop.xrClickRegion('main', 'btn-open-add');
  const dKbScale = desktop.comp._rootEl.getAttribute('scale').x;
  assert.ok(dKbScale < dScale && dKbScale > 1.2, `Expected keyboard fit scale, got ${dKbScale}`);

  // Entering VR restores physical 1:1 scale
  desktop.scene.dispatchEvent(new MockCustomEvent('enter-vr'));
  assert.equal(desktop.comp._rootEl.getAttribute('scale').x, 1);

  // Mobile portrait 390x844 fits within narrow viewport width without clipping
  const mobile = createHarness({ viewport: { width: 390, height: 844 } });
  mobile.comp.open();
  const mScale = mobile.comp._rootEl.getAttribute('scale').x;
  assert.ok(mScale > 0.7 && mScale < 1.0, `Expected portrait width fit scale, got ${mScale}`);
});

test('pins menu 1:1 to camera including pitch outside VR, places horizontally in VR, and tears down cleanly', () => {
  const h = createHarness({
    camPos: { x: 2, y: 1.7, z: -3 },
    camDir: { x: 0.7071, y: -0.5, z: 0.7071 } // pitched down, facing +X/+Z
  });
  h.comp.open();

  // Flat-screen: pinned 1:1 to camera along full 3D forward vector including pitch
  const flatPos = h.comp._rootEl.getAttribute('position');
  const flatRot = h.comp._rootEl.getAttribute('rotation');
  const dirLen = Math.hypot(0.7071, -0.5, 0.7071);
  assert.ok(Math.abs(Math.hypot(flatPos.x - 2, flatPos.y - 1.7, flatPos.z - (-3)) - 1.5) < 1e-3);
  assert.ok(flatPos.y < 1.7 - 0.5, 'menu follows downward camera pitch');
  assert.ok(flatRot.x < -25 && flatRot.x > -32, `expected downward pitch, got ${flatRot.x}`);
  assert.ok(Math.abs(flatRot.y - (-135)) < 0.1);
  assert.equal(h.comp._mainMeshBundle.mesh.material.depthTest, false);
  assert.equal(h.comp._mainMeshBundle.mesh.material.depthWrite, false);
  assert.ok(h.comp._mainMeshBundle.mesh.renderOrder >= 900);
  assert.equal(h.comp._mainMeshBundle.mesh.frustumCulled, false);
  assert.equal(h.comp._backEl.getAttribute('visible'), false);

  // Moving/pitching camera updates pose on every tick() outside VR
  h.camState.pos = { x: 5, y: 2.0, z: 1 };
  h.camState.dir = { x: 0, y: 0.7071, z: -0.7071 }; // looking up 45 deg
  h.comp.tick();
  const movedPos = h.comp._rootEl.getAttribute('position');
  const movedRot = h.comp._rootEl.getAttribute('rotation');
  assert.ok(Math.abs(movedRot.x - 45) < 0.2, `expected +45 pitch, got ${movedRot.x}`);
  assert.ok(movedPos.y > 2.9, 'menu moved upward along camera view');

  // Entering VR switches to comfortable horizontal world-space placement at 1:1 scale
  h.camState.pos = { x: 2, y: 1.7, z: -3 };
  h.camState.dir = { x: 0.7071, y: -0.5, z: 0.7071 };
  h.setInVr(true);
  h.scene.dispatchEvent(new MockCustomEvent('enter-vr'));
  const vrPos = h.comp._rootEl.getAttribute('position');
  const vrRot = h.comp._rootEl.getAttribute('rotation');
  assert.ok(Math.abs(Math.hypot(vrPos.x - 2, vrPos.z - (-3)) - 1.5) < 1e-4);
  assert.ok(Math.abs(vrPos.y - 1.65) < 1e-4);
  assert.ok(Math.abs(vrRot.y - (-135)) < 1e-2);
  assert.equal(vrRot.x, 0);
  assert.equal(h.comp._rootEl.getAttribute('scale').x, 1);
  assert.equal(h.comp._backEl.getAttribute('visible'), true);

  // In VR, moving camera does NOT drag the world-space menu on tick()
  h.camState.pos = { x: 9, y: 1.7, z: 9 };
  h.comp.tick();
  assert.deepEqual(plain(h.comp._rootEl.getAttribute('position')), plain(vrPos));

  // Verify dirLen used for sanity
  assert.ok(dirLen > 1);

  const closeEvents = [];
  h.scene.addEventListener('aw-menu-change', (e) => closeEvents.push(e.detail));
  h.comp.remove();

  assert.deepEqual(plain(closeEvents), [{ open: false }]);
  assert.equal(h.comp.isOpen, false);
  assert.equal(h.document.body.children.length, 0);
  assert.equal(h.scene.children.filter((c) => c.hasAttribute('data-aw-menu-root')).length, 0);
  assert.equal(h.windowTarget.listenerCount('keydown'), 0);
  assert.equal(h.windowTarget.listenerCount('paste'), 0);
  assert.equal(h.windowTarget.listenerCount('blur'), 0);
  assert.equal(h.scene.canvas.listenerCount('pointerdown'), 0);
  assert.equal(h.scene.canvas.listenerCount('wheel'), 0);
  assert.equal(h.scene.canvas.listenerCount('touchmove'), 0);
  assert.equal(h.disposed.textures, 2);
  assert.equal(h.disposed.materials, 3);
  assert.equal(h.disposed.geometries, 3);
});

test('suspends look/wasd/pointer-lock and blocks canvas click-through while open, restoring on close and VR transitions', () => {
  const h = createHarness({
    lookControls: true,
    lookMouseDown: true,
    lookTouchStarted: true,
    wasdControls: true,
    wasdKeys: { KeyW: true },
    pointerLockElement: { tagName: 'CANVAS' }
  });

  // Open on flat-screen: suspends look-controls, wasd-controls, exits pointer lock, sets touchAction
  h.comp.open();
  assert.equal(h.getPointerLockExitCount(), 1);
  assert.equal(h.document.pointerLockElement, null);
  assert.equal(h.cameraEl.components['look-controls'].data.enabled, false);
  assert.equal(h.cameraEl.components['look-controls'].mouseDown, false);
  assert.equal(h.cameraEl.components['look-controls'].touchStarted, false);
  assert.equal(h.cameraEl.components['wasd-controls'].data.enabled, false);
  assert.deepEqual(plain(h.cameraEl.components['wasd-controls'].keys), {});
  assert.equal(h.scene.canvas.style.touchAction, 'none');

  // Canvas mouse/touch/pointer events are captured and blocked (no click-through even outside panel)
  for (const type of ['mousedown', 'touchmove', 'click', 'pointerdown']) {
    const evt = new MockCustomEvent(type);
    evt.clientX = 5;
    evt.clientY = 5;
    h.scene.canvas.dispatchEvent(evt);
    assert.equal(evt.propagationStopped, true, `${type} should stopPropagation`);
    assert.equal(evt.defaultPrevented, true, `${type} should preventDefault`);
  }

  // Enter VR while open: restores flat-screen look/wasd controls & touchAction
  h.setInVr(true);
  h.scene.dispatchEvent(new MockCustomEvent('enter-vr'));
  assert.equal(h.cameraEl.components['look-controls'].data.enabled, true);
  assert.equal(h.cameraEl.components['wasd-controls'].data.enabled, true);
  assert.equal(h.scene.canvas.style.touchAction, '');

  // Exit VR while still open: re-suspends flat-screen controls
  h.setInVr(false);
  h.scene.dispatchEvent(new MockCustomEvent('exit-vr'));
  assert.equal(h.cameraEl.components['look-controls'].data.enabled, false);
  assert.equal(h.cameraEl.components['wasd-controls'].data.enabled, false);
  assert.equal(h.scene.canvas.style.touchAction, 'none');

  // Close restores previous controls
  h.comp.close();
  assert.equal(h.cameraEl.components['look-controls'].data.enabled, true);
  assert.equal(h.cameraEl.components['wasd-controls'].data.enabled, true);
  assert.equal(h.scene.canvas.style.touchAction, '');

  // Initially disabled controls stay disabled after close
  const hDisabled = createHarness({ lookControls: false, wasdControls: false });
  hDisabled.comp.open();
  hDisabled.comp.close();
  assert.equal(hDisabled.cameraEl.components['look-controls'].data.enabled, false);
  assert.equal(hDisabled.cameraEl.components['wasd-controls'].data.enabled, false);
});

test('supports scrolling long lists, clipboard paste, and custom panel links without pagination controls', () => {
  const h = createHarness();
  for (let i = 1; i <= 10; i++) {
    h.comp.addSite(`https://site${i}.example.com/`, `Site ${i}`);
  }
  h.comp.open();

  // No page controls (Prev/Next) exist; scrolling reveals later sites
  assert.equal(h.comp._regions.main.some((r) => r.id === 'btn-sites-next' || r.id === 'btn-sites-prev'), false);
  const site10 = h.comp.getSites()[9];
  assert.equal(h.comp._regions.main.some((r) => r.id === `place-${site10.id}`), false);

  // Wheel scroll down brings site 10 into view and prevents default page scroll
  const wheelEvt = new MockCustomEvent('wheel');
  wheelEvt.deltaY = 900;
  h.scene.canvas.dispatchEvent(wheelEvt);
  assert.equal(wheelEvt.defaultPrevented, true);
  assert.ok(h.comp._scrollY > 0);
  assert.ok(h.comp._regions.main.some((r) => r.id === `place-${site10.id}`));

  h.comp._scrollTo(0);
  h.xrClickRegion('main', 'btn-open-add');
  const pasteEvt = new MockCustomEvent('paste');
  pasteEvt.clipboardData = { getData: () => 'https://observatory.example/' };
  h.windowTarget.dispatchEvent(pasteEvt);
  const enterEvt = new MockCustomEvent('keydown');
  enterEvt.key = 'Enter';
  h.windowTarget.dispatchEvent(enterEvt);
  assert.equal(h.comp.getSites()[10].title, 'observatory.example');

  // Custom panel: no redundant title heading, no pagination buttons, link Save & Place portal work
  const placed = [];
  h.scene.addEventListener('aw-portal-place', (e) => placed.push(plain(e.detail)));
  h.comp.registerPanel({
    id: 'featured',
    title: 'Featured',
    items: [
      { type: 'heading', text: 'Featured' }, // redundant heading matching tab title
      { type: 'link', id: 'hub', label: 'Hub', url: 'https://arteeh.com/' }
    ]
  });
  h.comp.selectPanel('featured');
  // Redundant heading matching tab title is only drawn once (in the tab bar, not again in body)
  const featuredTexts = h.comp._mainCanvas._ctx.drawnTexts.filter((t) => t.text === 'Featured');
  assert.equal(featuredTexts.length, 1, 'panel title should only appear in header tab');
  assert.ok(featuredTexts[0].y < 88);

  h.xrClickRegion('main', 'custom-link-save-hub');
  assert.ok(h.comp.getSites().some((s) => s.url === 'https://arteeh.com/'));
  h.xrClickRegion('main', 'custom-link-place-hub');
  assert.equal(h.comp.isOpen, false);
  assert.deepEqual(placed, [{ url: 'https://arteeh.com/', title: 'Hub' }]);
});

test('tracks live XR laser hover via raycaster-intersected and tick()', () => {
  const h = createHarness();
  h.comp.open();
  const closeUv = h.regionCenterUv('main', 'btn-close');

  h.leftLaser.components.raycaster.getIntersection = () => ({ uv: closeUv });
  h.comp._mainEl.dispatchEvent(new MockCustomEvent('raycaster-intersected', {
    detail: { el: h.leftLaser }
  }));
  h.comp.tick();
  assert.equal(h.comp._hoveredRegion.main, 'btn-close');

  h.comp._mainEl.dispatchEvent(new MockCustomEvent('raycaster-intersected-cleared', {
    detail: { el: h.leftLaser }
  }));
  assert.equal(h.comp._hoveredRegion.main, null);
});

test('menu alone does not offer dead placement buttons', () => {
  const h = createHarness({portals: false});
  h.comp.addSite('https://arteeh.com/', 'Hub');
  h.comp.open();
  assert.equal(h.comp._regions.main.some(r => r.action === 'place-portal'), false);
});

test('overflow tabs use < and > arrows with obvious disabled ends and keep selected tab visible', () => {
  const {comp} = createHarness();
  comp.open();

  // With <= 5 tabs, no overflow arrows or More/First button appear
  for (let i = 1; i <= 4; i++) {
    comp.registerPanel({id: 'p-' + i, title: 'Tab ' + i});
  }
  assert.equal(comp._regions.main.some((r) => r.id === 'btn-cycle-tabs'), false);
  assert.equal(comp._regions.main.some((r) => r.id === 'btn-tabs-prev' || r.id === 'btn-tabs-next'), false);

  // Add more panels to trigger overflow (total 13 tabs)
  for (let i = 5; i < 13; i++) {
    comp.registerPanel({id: 'p-' + i, title: 'Very long feature name ' + i});
  }

  // At start: < is disabled, > is enabled
  const prevStart = comp._regions.main.find((r) => r.id === 'btn-tabs-prev');
  const nextStart = comp._regions.main.find((r) => r.id === 'btn-tabs-next');
  assert.ok(prevStart && prevStart.disabled === true, '< should be disabled at start');
  assert.ok(nextStart && nextStart.disabled === false, '> should be enabled at start');

  // Step through all tabs with > without overlapping Close (x=940) or > (x=882)
  const seen = new Set();
  for (let step = 0; step < 12; step++) {
    const regions = comp._regions.main;
    for (const r of regions.filter((x) => x.id.startsWith('tab-'))) {
      assert.ok(r.x >= 80 && r.x + r.w <= 874, `tab bounds ${r.x}..${r.x + r.w} should stay between < and >`);
      seen.add(r.payload);
    }
    const nextBtn = regions.find((r) => r.id === 'btn-tabs-next');
    if (nextBtn.disabled) break;
    comp._handleRegionAction(nextBtn);
  }
  assert.equal(seen.size, 13);

  // At far end: > is disabled, < is enabled
  const prevEnd = comp._regions.main.find((r) => r.id === 'btn-tabs-prev');
  const nextEnd = comp._regions.main.find((r) => r.id === 'btn-tabs-next');
  assert.equal(prevEnd.disabled, false);
  assert.equal(nextEnd.disabled, true);

  // Selecting an off-window tab brings it into view
  comp.selectPanel('saved-sites');
  assert.ok(comp._regions.main.some((r) => r.id === 'tab-saved-sites'));
  comp.selectPanel('p-12');
  assert.ok(comp._regions.main.some((r) => r.id === 'tab-p-12'));
});

test('scrolls custom panels via touch/pointer drag, XR trigger drag, and keyboard while clipping strictly below header', () => {
  // Narrow portrait phone viewport with long custom panel (16 buttons)
  const h = createHarness({ viewport: { width: 390, height: 844 } });
  const clicked = [];
  const items = [];
  for (let i = 0; i < 16; i++) {
    items.push({
      type: 'button',
      id: 'row-' + i,
      label: 'Item ' + i,
      onClick: () => clicked.push(i)
    });
  }
  h.comp.registerPanel({ id: 'long', title: 'Long List', items });
  h.comp.open();
  h.comp.selectPanel('long');

  // Canvas clip rect is strictly below header (y = 90..684)
  assert.ok(h.comp._mainCanvas._ctx.clips.some((c) => c.y === 90 && c.y + c.h === 684));
  // Every content hit target is clipped within [90, 684]
  for (const r of h.comp._regions.main.filter((x) => x.id.startsWith('custom-btn-'))) {
    assert.ok(r.y >= 90 && r.y + r.h <= 684, `content hit target ${r.id} out of bounds: ${r.y}..${r.y + r.h}`);
  }

  // Touch/pointer drag scrolls content without activating row
  const mesh = h.comp._mainMeshBundle.mesh;
  let currentUv = { x: 0.5, y: 0.5 }; // canvas y = 350 (inside content)
  h.setNextRaycastHit(() => ({ object: mesh, uv: currentUv }));

  const down = new MockCustomEvent('pointerdown');
  down.button = 0; down.pointerId = 7; down.clientX = 200; down.clientY = 500;
  h.scene.canvas.dispatchEvent(down);

  currentUv = { x: 0.5, y: 0.8 }; // moved UP in canvas (y = 140, delta = +210px scroll down)
  const move = new MockCustomEvent('pointermove');
  move.pointerId = 7; move.clientX = 200; move.clientY = 300;
  h.scene.canvas.dispatchEvent(move);
  assert.equal(move.defaultPrevented, true);
  assert.equal(move.propagationStopped, true);
  assert.ok(h.comp._scrollY > 150, `expected drag scroll, got ${h.comp._scrollY}`);

  const up = new MockCustomEvent('pointerup');
  up.button = 0; up.pointerId = 7; up.clientX = 200; up.clientY = 300;
  h.scene.canvas.dispatchEvent(up);
  assert.deepEqual(clicked, [], 'dragging must not activate any row');

  // After scrolling, content hit targets are still strictly clipped below header y=90
  for (const r of h.comp._regions.main.filter((x) => x.id.startsWith('custom-btn-'))) {
    assert.ok(r.y >= 90 && r.y + r.h <= 684, `scrolled hit target ${r.id} leaked: ${r.y}..${r.y + r.h}`);
  }

  // Tapping a visible row still activates it
  const visibleRow = h.comp._regions.main.find((r) => r.id.startsWith('custom-btn-'));
  h.setNextRaycastHit(null);
  h.desktopClickRegion('main', visibleRow.id, 0);
  assert.equal(clicked.length, 1);

  // Keyboard scrolling (ArrowDown/PageDown/Home/End) and tab switching (ArrowLeft/ArrowRight)
  const endEvt = new MockCustomEvent('keydown');
  endEvt.key = 'End';
  h.windowTarget.dispatchEvent(endEvt);
  assert.equal(endEvt.defaultPrevented, true);
  assert.equal(h.comp._scrollY, h.comp._maxScrollY);
  assert.ok(h.comp._regions.main.some((r) => r.id === 'custom-btn-row-15'));

  const homeEvt = new MockCustomEvent('keydown');
  homeEvt.key = 'Home';
  h.windowTarget.dispatchEvent(homeEvt);
  assert.equal(h.comp._scrollY, 0);

  const leftEvt = new MockCustomEvent('keydown');
  leftEvt.key = 'ArrowLeft';
  h.windowTarget.dispatchEvent(leftEvt);
  assert.equal(h.comp._activePanelId, 'saved-sites');

  const rightEvt = new MockCustomEvent('keydown');
  rightEvt.key = 'ArrowRight';
  h.windowTarget.dispatchEvent(rightEvt);
  assert.equal(h.comp._activePanelId, 'long');

  // XR trigger drag scrolls content and suppresses post-drag click
  h.setInVr(true);
  h.scene.dispatchEvent(new MockCustomEvent('enter-vr'));
  let xrUv = { x: 0.5, y: 0.4 }; // canvas y = 420
  h.leftLaser.components.raycaster.getIntersection = () => ({ uv: xrUv });
  h.comp._mainEl.dispatchEvent(new MockCustomEvent('raycaster-intersected', { detail: { el: h.leftLaser } }));
  h.leftLaser.dispatchEvent(new MockCustomEvent('triggerdown'));

  xrUv = { x: 0.5, y: 0.7 }; // canvas y = 210 (dragged up 210px -> scroll down)
  h.comp.tick();
  assert.ok(h.comp._scrollY > 150, `expected XR drag scroll, got ${h.comp._scrollY}`);

  h.leftLaser.dispatchEvent(new MockCustomEvent('triggerup'));
  const clicksBefore = clicked.length;
  // Subsequent cursor click right after drag release must be suppressed
  h.comp._mainEl.dispatchEvent(new MockCustomEvent('click', { detail: { intersection: { uv: xrUv } } }));
  assert.equal(clicked.length, clicksBefore, 'XR trigger drag must not activate row on release');

  // A fresh XR tap (without drag) still activates the row
  const visibleAfterXr = h.comp._regions.main.find((r) => r.id.startsWith('custom-btn-'));
  const tapUv = h.regionCenterUv('main', visibleAfterXr.id);
  xrUv = tapUv;
  h.leftLaser.dispatchEvent(new MockCustomEvent('triggerdown'));
  h.leftLaser.dispatchEvent(new MockCustomEvent('triggerup'));
  h.comp._mainEl.dispatchEvent(new MockCustomEvent('click', { detail: { intersection: { uv: tapUv } } }));
  assert.equal(clicked.length, clicksBefore + 1, 'normal XR tap should still activate row');
});

test('uses creator manifest for the current site only and preserves other URLs', async () => {
  const h = createHarness();
  const here = h.sandbox.location.href;
  h.comp.addSite(here, 'Old name');
  h.comp.addSite('https://another.example/', 'Garden');
  h.document.querySelector = () => ({href: here+'world.json'});
  h.sandbox.AbortSignal = AbortSignal;
  h.sandbox.fetch = async url => {
    assert.equal(url, here+'world.json');
    return new Response(JSON.stringify({manifestVersion:'1.0',name:'Garden',url:here}));
  };
  await h.comp._refreshCurrentName();
  assert.deepEqual(plain(h.comp.getSites().map(s => s.title)), ['Garden','Garden']);
  assert.equal(h.comp.getSites()[1].url, 'https://another.example/');
  h.document.title = '';
  h.document.querySelector = () => null;
  await h.comp._refreshCurrentName();
  assert.equal(h.comp.getSites()[0].title, 'greenhouse.arteeh.com');
});
