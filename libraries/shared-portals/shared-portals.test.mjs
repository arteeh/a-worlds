import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORTALS_SRC = fs.readFileSync(path.join(__dirname, '../portals/portals.js'), 'utf8');
const SHARED_SRC = fs.readFileSync(path.join(__dirname, 'shared-portals.js'), 'utf8');

/**
 * Dependency-free DOM / THREE / A-Frame 1.8.0 + simulated AWorldsRoom harness.
 * Each client runs real `portals.js` and `shared-portals.js` in its own VM sandbox.
 */
function createClient(id, options = {}) {
  const {
    portalsSchema = {},
    sharedSchema = {},
    withShared = true,
    withMenu = true,
    savedSites = []
  } = options;

  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.detail = init.detail;
      this.defaultPrevented = false;
      this.target = init.target || null;
      this.key = init.key || '';
      this.button = init.button ?? 0;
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
  }

  class MockVector2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  }

  class MockVector3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    applyQuaternion() { return this; }
    normalize() {
      const len = Math.hypot(this.x, this.y, this.z) || 1;
      this.x /= len; this.y /= len; this.z /= len;
      return this;
    }
  }

  class MockQuaternion {
    constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  }

  class MockObject3D {
    constructor() {
      this.position = new MockVector3();
      this.quaternion = new MockQuaternion();
      this.rotation = { x: 0, y: 0, z: 0 };
      this.parent = null;
    }
    getWorldPosition(target) {
      let x = this.position.x, y = this.position.y, z = this.position.z;
      let p = this.parent;
      while (p) { x += p.position.x; y += p.position.y; z += p.position.z; p = p.parent; }
      return target.set(x, y, z);
    }
    getWorldDirection(target) { return target.set(0, 0, -1); }
    getWorldQuaternion(target) { return target; }
  }

  class MockCanvasTexture {
    constructor(canvas) {
      this.image = canvas;
      this.needsUpdate = false;
      this.disposed = false;
      this.center = { set() {} };
      this.rotation = 0;
    }
    dispose() { this.disposed = true; }
  }

  class MockRaycaster {
    setFromCamera() {}
    intersectObjects() { return []; }
  }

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
      this.href = '';
      this.rel = '';
      this.id = '';
      this.object3D = new MockObject3D();
      this.components = {};
      this._meshes = {};
      this.hasLoaded = true;
    }
    setAttribute(name, value) {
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
      if (name === 'rotation') {
        const parts = str.trim().split(/\s+/).map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          this.object3D.rotation.y = (parts[1] * Math.PI) / 180;
        }
      }
    }
    getAttribute(name) {
      if (name === 'id' && this.id) return this.id;
      if (name === 'class') return this.className;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    hasAttribute(name) {
      if (name === 'id') return Boolean(this.id);
      return this.attributes.has(name);
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === 'class') this.className = '';
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      child.object3D.parent = this.object3D;
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentNode = null;
      child.object3D.parent = null;
      return child;
    }
    getObject3D(key) {
      if (key === 'mesh' && !this._meshes.mesh) {
        this._meshes.mesh = { material: { map: null, opacity: 1, transparent: true, needsUpdate: false } };
      }
      return this._meshes[key] || null;
    }
    getContext() {
      return {
        clearRect() {}, fillRect() {}, strokeRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
        closePath() {}, fill() {}, stroke() {}, fillText() {}, arc() {},
        createRadialGradient() { return { addColorStop() {} }; },
        measureText(t) { return { width: String(t || '').length * 10 }; }
      };
    }
    matchesSelector(sel) {
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      if (sel.startsWith('[')) {
        const m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return false;
        if (m[2] !== undefined) return this.getAttribute(m[1]) === m[2];
        return this.hasAttribute(m[1]);
      }
      if (sel.startsWith('.')) {
        return this.className.split(/\s+/).includes(sel.slice(1));
      }
      return this.tagName.toLowerCase() === sel.toLowerCase();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matchesSelector(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const docRoot = new MockElement('html');
  docRoot.appendChild(head);
  docRoot.appendChild(body);

  const canvas = new MockElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 });

  const scene = new MockElement('a-scene');
  scene.canvas = canvas;
  scene.camera = {};
  scene._inVR = false;
  scene.is = (state) => state === 'vr-mode' && scene._inVR;
  scene.renderer = { xr: { getSession: () => null } };
  body.appendChild(scene);

  const rig = new MockElement('a-entity');
  rig.setAttribute('id', 'rig');
  rig.setAttribute('position', '0 0 2');
  const camera = new MockElement('a-camera');
  camera.setAttribute('id', 'camera');
  camera.setAttribute('position', '0 1.6 0');
  const left = new MockElement('a-entity');
  left.setAttribute('id', 'left');
  left.setAttribute('raycaster', 'objects: .aw-hit');
  left.components.raycaster = { refreshCount: 0, refreshObjects() { this.refreshCount++; } };
  const right = new MockElement('a-entity');
  right.setAttribute('id', 'right');
  right.setAttribute('raycaster', 'objects: .aw-hit');
  right.components.raycaster = { refreshCount: 0, refreshObjects() { this.refreshCount++; } };
  rig.appendChild(camera);
  rig.appendChild(left);
  rig.appendChild(right);
  scene.appendChild(rig);

  // Minimal aw-menu component implementing registerPanel/unregisterPanel/refresh/getSites/placePortal
  const menuPanels = new Map();
  let menuRefreshes = 0;
  if (withMenu) {
    scene.components['aw-menu'] = {
      _sites: savedSites.map((s, idx) => ({ id: 'site-' + idx, url: s.url, title: s.title || s.url })),
      registerPanel(def) {
        menuPanels.set(def.id, def);
        return true;
      },
      unregisterPanel(panelId) {
        return menuPanels.delete(panelId);
      },
      getPanel(panelId) {
        return menuPanels.get(panelId) || null;
      },
      getPanelItems(panelId) {
        const def = menuPanels.get(panelId);
        if (!def) return [];
        return typeof def.getItems === 'function' ? def.getItems(this) : (def.items || []);
      },
      refresh() {
        menuRefreshes++;
      },
      getSites() {
        return this._sites.slice();
      },
      placePortal(site) {
        scene.dispatchEvent(new MockEvent('aw-portal-place', {
          bubbles: true,
          detail: { url: site.url, title: site.title }
        }));
        return true;
      }
    };
  }

  const navCalls = [];
  const win = new MockEventTarget();
  win.location = {
    href: 'https://arteeh.com/',
    origin: 'https://arteeh.com',
    assign(url) { navCalls.push(url); }
  };
  win.history = { length: 2, back() {} };
  win.sessionStorage = {
    _m: new Map(),
    getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
    setItem(k, v) { this._m.set(k, String(v)); },
    removeItem(k) { this._m.delete(k); }
  };

  const doc = {
    head,
    body,
    title: 'Hub',
    createElement: (tag) => new MockElement(tag),
    getElementById: (elId) => docRoot.querySelector('#' + elId),
    querySelector: (sel) => docRoot.querySelector(sel),
    querySelectorAll: (sel) => docRoot.querySelectorAll(sel)
  };

  const registered = {};
  const AFRAME = {
    THREE: {
      Vector2: MockVector2,
      Vector3: MockVector3,
      Quaternion: MockQuaternion,
      Raycaster: MockRaycaster,
      CanvasTexture: MockCanvasTexture,
      SRGBColorSpace: 'srgb'
    },
    components: {},
    registerComponent(name, def) {
      registered[name] = def;
      AFRAME.components[name] = def;
    }
  };

  const sandbox = {
    AFRAME,
    window: win,
    document: doc,
    CustomEvent: MockEvent,
    Event: MockEvent,
    URL,
    TextEncoder,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    JSON,
    console,
    setTimeout,
    clearTimeout
  };
  win.window = win;
  win.document = doc;

  const preKeys = new Set(Object.keys(sandbox));
  vm.runInNewContext(PORTALS_SRC, sandbox, { filename: 'portals.js' });
  if (withShared) {
    vm.runInNewContext(SHARED_SRC, sandbox, { filename: 'shared-portals.js' });
  }
  const addedGlobals = Object.keys(sandbox).filter((k) => !preKeys.has(k));

  function instantiate(name, overrides) {
    const def = registered[name];
    const data = {};
    for (const [k, spec] of Object.entries(def.schema)) {
      data[k] = overrides[k] !== undefined ? overrides[k] : spec.default;
    }
    const inst = Object.create(def);
    inst.el = scene;
    inst.data = data;
    scene.components[name] = inst;
    inst.init();
    scene.dispatchEvent(new MockEvent('componentinitialized', { detail: { name } }));
    return inst;
  }

  const portals = instantiate('aw-portals', portalsSchema);
  const shared = withShared ? instantiate('aw-shared-portals', sharedSchema) : null;

  return {
    id,
    win,
    doc,
    scene,
    rig,
    camera,
    left,
    right,
    portals,
    shared,
    menu: scene.components['aw-menu'] || null,
    menuPanels,
    getMenuRefreshes: () => menuRefreshes,
    navCalls,
    addedGlobals,
    MockEvent,
    MockElement,
    cleanup() {
      if (shared) shared.remove();
      portals.remove();
    }
  };
}

/**
 * Simulated AWorldsRoom bus faithfully matching the presence.js contract:
 * - window.AWorldsRoom with peers(), localId(), rig(id), send(id,kind,data), isBlocked(id), setBlocked(id,bool)
 * - 16 KiB JSON total cap, allowed kinds, backpressure returning false, bidirectional block enforcement
 * - Scene events: aw-room-ready, aw-peer-join, aw-peer-leave, aw-peer-message, aw-peer-block
 */
function createRoomBus() {
  const ALLOWED_KINDS = new Set(['pose', 'portal', 'avatar', 'identity', 'voice']);
  const MAX_WIRE_BYTES = 16384;
  const clients = new Map(); // id -> { client, blocked: Set, rigs: Map, failNextSend: Map }
  const wireLog = [];

  function attach(client) {
    const state = {
      client,
      blocked: new Set(),
      rigs: new Map(),
      failNextSends: 0
    };
    clients.set(client.id, state);

    const makeRemoteRig = (peerId) => {
      const el = new client.MockElement('a-entity');
      el.setAttribute('aw-remote', peerId);
      el.setAttribute('aw-avatar', '');
      el.setAttribute('visible', 'true');
      client.scene.appendChild(el);
      state.rigs.set(peerId, el);
      return el;
    };

    const roomApi = {
      localId() { return client.id; },
      peers() {
        return Array.from(clients.keys()).filter((pid) => pid !== client.id);
      },
      rig(peerId) {
        return state.rigs.get(peerId) || null;
      },
      isBlocked(peerId) {
        return state.blocked.has(peerId);
      },
      setBlocked(peerId, blocked) {
        const next = Boolean(blocked);
        if (next) state.blocked.add(peerId);
        else state.blocked.delete(peerId);
        const r = state.rigs.get(peerId);
        if (r) r.setAttribute('visible', next ? 'false' : 'true');
        client.scene.dispatchEvent(new client.MockEvent('aw-peer-block', {
          bubbles: true,
          detail: { id: peerId, blocked: next }
        }));
      },
      send(peerId, kind, data) {
        if (!ALLOWED_KINDS.has(kind)) throw new Error('Invalid kind: ' + kind);
        if (state.blocked.has(peerId)) return false;
        const target = clients.get(peerId);
        if (!target) return false;

        const wire = JSON.stringify({ id: client.id, kind, data });
        const bytes = new TextEncoder().encode(wire).length;
        if (bytes > MAX_WIRE_BYTES) {
          throw new Error('Message exceeded 16KiB cap: ' + bytes);
        }

        if (state.failNextSends > 0) {
          state.failNextSends--;
          return false;
        }

        wireLog.push({ from: client.id, to: peerId, kind, bytes, data: JSON.parse(JSON.stringify(data)) });

        if (!target.blocked.has(client.id)) {
          target.client.scene.dispatchEvent(new target.client.MockEvent('aw-peer-message', {
            bubbles: true,
            detail: { id: client.id, kind, data: JSON.parse(JSON.stringify(data)) }
          }));
        }
        return true;
      }
    };

    client.win.AWorldsRoom = roomApi;

    // Create remote rigs for existing peers & notify existing peers of join
    for (const [otherId, otherState] of clients.entries()) {
      if (otherId === client.id) continue;
      makeRemoteRig(otherId);

      const elOnOther = new otherState.client.MockElement('a-entity');
      elOnOther.setAttribute('aw-remote', client.id);
      elOnOther.setAttribute('aw-avatar', '');
      otherState.client.scene.appendChild(elOnOther);
      otherState.rigs.set(client.id, elOnOther);

      otherState.client.scene.dispatchEvent(new otherState.client.MockEvent('aw-peer-join', {
        bubbles: true,
        detail: { id: client.id, rig: elOnOther }
      }));
    }

    // Notify joiner that room is ready
    client.scene.dispatchEvent(new client.MockEvent('aw-room-ready', {
      bubbles: true,
      detail: {}
    }));
  }

  function disconnect(peerId) {
    const leaving = clients.get(peerId);
    if (!leaving) return;
    clients.delete(peerId);
    for (const [, otherState] of clients.entries()) {
      const r = otherState.rigs.get(peerId);
      if (r && r.parentNode) r.parentNode.removeChild(r);
      otherState.rigs.delete(peerId);
      otherState.client.scene.dispatchEvent(new otherState.client.MockEvent('aw-peer-leave', {
        bubbles: true,
        detail: { id: peerId }
      }));
    }
  }

  function setFailNextSends(peerId, count) {
    const st = clients.get(peerId);
    if (st) st.failNextSends = count;
  }

  return { attach, disconnect, setFailNextSends, wireLog };
}

describe('aw-shared-portals (Issue #18 — Room-replicated portals)', () => {
  const activeClients = [];

  afterEach(() => {
    while (activeClients.length > 0) {
      activeClients.pop().cleanup();
    }
  });

  function track(c) {
    activeClients.push(c);
    return c;
  }

  it('adds zero extra globals, leaves local-only aw-portals unchanged, and restores local-only on remove', () => {
    const solo = track(createClient('solo', { withShared: false }));
    assert.deepEqual(solo.addedGlobals, []);
    assert.equal(solo.portals.startPlacement({ url: 'https://arteeh.com/', audience: 'anyone-here' }).code, 'unsupported-audience');
    assert.equal(solo.portals.startPlacement({ url: 'https://arteeh.com/', audience: 'friends' }).code, 'unsupported-audience');

    const withExt = track(createClient('with-ext', { withShared: true }));
    assert.deepEqual(withExt.addedGlobals, []);
    assert.ok(withExt.menuPanels.has('shared-portals'));
    assert.equal(withExt.menuPanels.get('shared-portals').title, 'Portals');

    // Friends stays unavailable even when shared-portals is active
    assert.equal(withExt.shared.setNextAudience('friends').ok, false);
    assert.equal(withExt.shared.setNextAudience('friends').code, 'unsupported-audience');
    assert.equal(withExt.portals.startPlacement({ url: 'https://arteeh.com/', audience: 'friends' }).code, 'unsupported-audience');

    // Removing aw-shared-portals cleanly restores Phase 1 Only-me behavior and unregisters menu panel
    withExt.shared.remove();
    assert.equal(withExt.menuPanels.has('shared-portals'), false);
    assert.equal(withExt.portals.startPlacement({ url: 'https://arteeh.com/', audience: 'anyone-here' }).code, 'unsupported-audience');
  });

  it('defaults to Only me, resets Anyone here after placement or cancel, shows state during placement, and disables Friends', () => {
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice' } }));
    const items0 = alice.menu.getPanelItems('shared-portals');
    const shareToggle = items0.find((i) => i.id === 'share-next-portal');
    const friendsBtn = items0.find((i) => i.id === 'friends-unavailable');
    const hideToggle = items0.find((i) => i.id === 'hide-remote-portals');

    assert.equal(shareToggle, undefined);
    assert.equal(friendsBtn, undefined);
    assert.equal(hideToggle.value, false);
    assert.equal(alice.shared.getNextAudience(), 'only-me');

    // API clients can still arm one placement.
    alice.shared.setNextAudience('anyone-here');
    assert.equal(alice.shared.getNextAudience(), 'anyone-here');

    // Start placement via menu's aw-portal-place event (no audience field)
    const starts = [];
    alice.scene.addEventListener('aw-portal-placement-start', (e) => starts.push(e.detail));
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' });

    assert.equal(starts.length, 1);
    assert.equal(starts[0].audience, 'anyone-here');
    assert.equal(alice.portals.getPlacementState().audience, 'anyone-here');
    assert.equal(alice.portals.getPlacementState().audienceLabel, 'Anyone here');

    const badge = alice.doc.querySelector('[data-aw-portals-audience="anyone-here"]');
    assert.ok(badge, 'Placement HUD should show Anyone here badge during placement');
    assert.equal(badge.textContent, 'Anyone here');

    // Cancel placement -> resets next audience back to Only me
    alice.portals.cancelPlacement('user');
    assert.equal(alice.shared.getNextAudience(), 'only-me');

    // Next placement without re-arming defaults back to Only me
    alice.menu.placePortal({ url: 'https://arteeh.com/', title: 'Hub' });
    assert.equal(alice.portals.getPlacementState().audience, 'only-me');
    const onlyMePortal = alice.portals.confirmPlacement();
    assert.equal(onlyMePortal.audience, 'only-me');

    // Arm Anyone here, confirm placement -> resets back to Only me after use
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' });
    alice.portals.setPreviewPoint({ x: 2.5, y: 0, z: -2.5 });
    const sharedPortal = alice.portals.confirmPlacement();
    assert.equal(sharedPortal.audience, 'anyone-here');
    assert.equal(alice.shared.getNextAudience(), 'only-me');

    // Explicit Only me is never widened even while Anyone here is armed
    alice.shared.setNextAudience('anyone-here');
    alice.portals.startPlacement({ url: 'https://private.example/', title: 'Private', audience: 'only-me' });
    assert.equal(alice.portals.getPlacementState().audience, 'only-me');
    alice.portals.cancelPlacement('user');
    assert.equal(alice.shared.getNextAudience(), 'only-me');
  });

  it('chooses per destination, remembers only confirmation and fails private offline', () => {
    const bus = createRoomBus();
    const a = track(createClient('alice'));
    bus.attach(a);
    a.menu.close = () => { a.menu.isOpen = false; };
    a.menu.selectPanel = () => {};
    a.win.localStorage = a.win.sessionStorage;
    function open() {
      a.menu.isOpen = true;
      assert.ok(a.shared.chooseAudience({url: 'https://garden.example/', title: 'Garden'}));
      const rows = a.menu.getPanelItems('shared-portals');
      assert.ok(rows.find(i => i.id === 'audience-friends').disabled);
      return key => rows.find(i => i.id === 'audience-' + key);
    }
    const first = open();
    assert.match(first('only-me').label, /^●/);
    first('anyone-here').onClick();
    assert.equal(a.shared.getLocalSharedPortals().length, 0);
    a.portals.cancelPlacement();
    assert.match(open()('only-me').label, /^●/);
    open()('anyone-here').onClick();
    a.portals.setPreviewPoint({ x: 2, y: 0, z: -2 });
    assert.equal(a.portals.confirmPlacement().audience, 'anyone-here');
    const again = open();
    assert.match(again('anyone-here').label, /^●/);
    again('anyone-here').onClick();
    a.win.AWorldsRoom = null;
    a.portals.setPreviewPoint({ x: -2, y: 0, z: -2 });
    assert.equal(a.portals.confirmPlacement().audience, 'only-me');
    assert.match(open()('only-me').label, /^●/);
  });

  it('never transmits Only me portals or unrelated saved bookmarks to peers', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', {
      sharedSchema: { ownerLabel: 'Alice' },
      savedSites: [
        { url: 'https://secret-bookmark.example/vault', title: 'Secret Vault' },
        { url: 'https://private-notes.example/', title: 'Private Notes' }
      ]
    }));
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob' } }));
    const charlie = track(createClient('charlie', { sharedSchema: { ownerLabel: 'Charlie' } }));

    bus.attach(alice);
    bus.attach(bob);

    // Alice places a default Only me portal and dismisses it
    alice.menu.placePortal({ url: 'https://secret-bookmark.example/vault', title: 'Secret Vault' });
    alice.portals.setPreviewPoint({ x: 1.5, y: 0, z: -3 });
    const priv = alice.portals.confirmPlacement();
    assert.equal(priv.audience, 'only-me');
    alice.portals.dismissPortal(priv.id, 'user');

    // Charlie joins late
    bus.attach(charlie);

    // Zero wire messages should contain any private portal or saved bookmark
    const serializedAll = JSON.stringify(bus.wireLog);
    assert.equal(serializedAll.includes('secret-bookmark.example'), false);
    assert.equal(serializedAll.includes('private-notes.example'), false);
    assert.equal(bob.portals.getRemotePortals().length, 0);
    assert.equal(charlie.portals.getRemotePortals().length, 0);
  });

  it('synchronizes 3 clients including late join, deliberate traversal to the same room, local hide, and zero forced navigation', async () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice' } }));
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob' } }));
    const charlie = track(createClient('charlie', { sharedSchema: { ownerLabel: 'Charlie' } }));

    bus.attach(alice);
    bus.attach(bob);

    // Alice opts in for next placement only and places a Greenhouse portal
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/room-7', title: 'Greenhouse' });
    alice.portals.setPreviewPoint({ x: 2, y: 0, z: -4 });
    alice.portals.rotatePreview(30);
    const placed = alice.portals.confirmPlacement();

    // Bob sees the replicated portal immediately with matching pose, destination, owner, expiry
    const bobRemotes = bob.portals.getRemotePortals();
    assert.equal(bobRemotes.length, 1);
    assert.equal(bobRemotes[0].url, 'https://greenhouse.arteeh.com/room-7');
    assert.equal(bobRemotes[0].origin, 'https://greenhouse.arteeh.com');
    assert.equal(bobRemotes[0].ownerId, 'alice');
    assert.equal(bobRemotes[0].ownerLabel, 'Alice');
    assert.ok(Math.abs(bobRemotes[0].position.x - placed.position.x) < 0.001);
    assert.ok(Math.abs(bobRemotes[0].position.z - placed.position.z) < 0.001);
    assert.ok(Math.abs(bobRemotes[0].rotationY - placed.rotationY) < 0.001);
    assert.ok(bobRemotes[0].expiresAt > Date.now());
    assert.deepEqual(bob.navCalls, [], 'Receiving a remote portal must never auto-navigate');

    // Charlie joins late -> receives active portal via sync
    bus.attach(charlie);
    const charlieRemotes = charlie.portals.getRemotePortals();
    assert.equal(charlieRemotes.length, 1);
    assert.equal(charlieRemotes[0].url, 'https://greenhouse.arteeh.com/room-7');
    assert.equal(charlieRemotes[0].ownerId, 'alice');
    assert.deepEqual(charlie.navCalls, [], 'Late-join sync must never auto-navigate');

    // Charlie hides remote portals locally -> Charlie cannot interact, Bob & Alice unaffected
    const charlieHideToggle = charlie.menu.getPanelItems('shared-portals').find((i) => i.id === 'hide-remote-portals');
    charlieHideToggle.onChange(true);
    assert.equal(charlie.portals.areRemotePortalsHidden(), true);
    const charliePortalRec = charlie.portals._portals.get(charlieRemotes[0].id);
    assert.equal(charliePortalRec.el.getAttribute('visible'), 'false');
    assert.equal(charliePortalRec.enterBtnEl.getAttribute('class'), '');
    assert.equal(charlie.portals.openConfirm(charlieRemotes[0].id, 'click'), false);
    assert.equal((await charlie.portals.enterPortal(charlieRemotes[0].id)).ok, false);
    assert.equal(bob.portals.areRemotePortalsHidden(), false);

    // Charlie un-hides remote portals locally -> portal is visible and usable again
    charlieHideToggle.onChange(false);
    assert.equal(charliePortalRec.el.getAttribute('visible'), 'true');
    assert.equal(charliePortalRec.enterBtnEl.getAttribute('class'), 'aw-hit');

    // Clicking 3D Enter button on Bob's remote portal opens confirmation (never forces navigation)
    bob.portals._handlePortalAction(bobRemotes[0].id, 'enter', 'desktop-click');
    assert.deepEqual(bob.navCalls, []);
    const bobOwnerNotice = bob.doc.querySelector('[data-aw-portals-owner="alice"]');
    assert.ok(bobOwnerNotice, 'Confirm dialog must attribute the remote portal owner');
    assert.equal(bobOwnerNotice.textContent, 'Shared by Alice');
    const bobDirectLink = bob.doc.querySelector('[data-aw-portals-direct-link]');
    assert.equal(bobDirectLink.href, 'https://greenhouse.arteeh.com/room-7');

    // All three clients deliberately traverse to the same destination room
    const [rA, rB, rC] = await Promise.all([
      alice.portals.enterPortal(placed.id, { method: 'dialog-confirm' }),
      bob.portals.enterPortal(bobRemotes[0].id, { method: 'dialog-confirm' }),
      charlie.portals.enterPortal(charlieRemotes[0].id, { method: 'dialog-confirm' })
    ]);
    assert.equal(rA.ok, true);
    assert.equal(rB.ok, true);
    assert.equal(rC.ok, true);
    assert.deepEqual(alice.navCalls, ['https://greenhouse.arteeh.com/room-7']);
    assert.deepEqual(bob.navCalls, ['https://greenhouse.arteeh.com/room-7']);
    assert.deepEqual(charlie.navCalls, ['https://greenhouse.arteeh.com/room-7']);
  });

  it('handles owner removal, per-portal local hide without resurrection, disconnect cleanup, and peer blocking', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice' } }));
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob' } }));
    const charlie = track(createClient('charlie', { sharedSchema: { ownerLabel: 'Charlie' } }));

    bus.attach(alice);
    bus.attach(bob);
    bus.attach(charlie);

    // Alice shares portal 1
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://arteeh.com/one', title: 'One' });
    alice.portals.setPreviewPoint({ x: -2, y: 0, z: -4 });
    const p1 = alice.portals.confirmPlacement();

    // Bob hides p1 individually via Dismiss/Hide -> removed only on Bob; duplicate sync does not resurrect it
    const bobP1 = bob.portals.getRemotePortals()[0];
    bob.portals.dismissPortal(bobP1.id, 'user');
    assert.equal(bob.portals.getRemotePortals().length, 0);
    assert.equal(charlie.portals.getRemotePortals().length, 1);

    // Simulate duplicate sync from Alice -> Bob keeps it hidden
    alice.shared._sendSyncToPeer('bob');
    assert.equal(bob.portals.getRemotePortals().length, 0);

    // Bob restores individually hidden portals -> re-syncs p1
    bob.shared.clearLocalRemoteDismissals();
    assert.equal(bob.portals.getRemotePortals().length, 1);

    // Peer C cannot forge removal of Alice's portal on Bob
    bob.scene.dispatchEvent(new bob.MockEvent('aw-peer-message', {
      bubbles: true,
      detail: { id: 'charlie', kind: 'portal', data: { v: 1, t: 'remove', id: p1.id } }
    }));
    assert.equal(bob.portals.getRemotePortals().length, 1);

    // Owner Alice dismisses p1 -> removed on both Bob and Charlie
    alice.portals.dismissPortal(p1.id, 'user');
    assert.equal(bob.portals.getRemotePortals().length, 0);
    assert.equal(charlie.portals.getRemotePortals().length, 0);

    // Alice places p2 -> Bob blocks Alice -> p2 removed on Bob, still visible on Charlie
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://arteeh.com/two', title: 'Two' });
    alice.portals.setPreviewPoint({ x: 2, y: 0, z: -4 });
    alice.portals.confirmPlacement();
    assert.equal(bob.portals.getRemotePortals().length, 1);
    assert.equal(charlie.portals.getRemotePortals().length, 1);

    bob.win.AWorldsRoom.setBlocked('alice', true);
    assert.equal(bob.portals.getRemotePortals().length, 0);
    assert.equal(charlie.portals.getRemotePortals().length, 1);

    // Alice disconnects -> p2 cleaned up on Charlie
    bus.disconnect('alice');
    assert.equal(charlie.portals.getRemotePortals().length, 0);
  });

  it('enforces URL/terrain/bounds validation, rate limits, per-peer caps, backpressure retries, and local quota protection', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', {
      portalsSchema: { maxPortals: 2, maxRemotePortals: 6 },
      sharedSchema: { ownerLabel: 'Alice', maxRemotePerPeer: 2, rateLimitCount: 3, rateLimitWindowMs: 30000, retryDelayMs: 10 }
    }));
    const bob = track(createClient('bob', {
      portalsSchema: { maxPortals: 2, maxRemotePortals: 6 },
      sharedSchema: { ownerLabel: 'Bob', maxRemotePerPeer: 2, rateLimitCount: 3, rateLimitWindowMs: 30000 }
    }));
    const charlie = track(createClient('charlie', {
      portalsSchema: { maxPortals: 2, maxRemotePortals: 6 },
      sharedSchema: { ownerLabel: 'Charlie', maxRemotePerPeer: 2, rateLimitCount: 3, rateLimitWindowMs: 30000 }
    }));

    // Site bounds & terrain on Bob: circle radius 10, gap at x > 8, spawn at (0,0,0)
    bob.portals.validate = (pt) => Math.hypot(pt.x, pt.z) <= 10;
    bob.portals.groundHeight = (x) => (x > 8 ? NaN : 0.25);
    const spawn = new bob.MockElement('a-entity');
    spawn.setAttribute('aw-spawn', '1.5');
    spawn.setAttribute('position', '0 0 0');
    bob.scene.appendChild(spawn);

    bus.attach(alice);
    bus.attach(bob);
    bus.attach(charlie);

    const inject = (senderId, portal) => {
      bob.scene.dispatchEvent(new bob.MockEvent('aw-peer-message', {
        bubbles: true,
        detail: { id: senderId, kind: 'portal', data: { v: 1, t: 'upsert', portal } }
      }));
    };

    // Unsafe URLs rejected
    inject('alice', { id: 'bad1', url: 'javascript:alert(1)', position: [2, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad2', url: 'http://evil.example/', position: [2, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad3', url: 'https://user:pass@evil.example/', position: [2, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    // Out of bounds, terrain gap, floating height, on spawn, expired -> all rejected
    inject('alice', { id: 'bad4', url: 'https://arteeh.com/', position: [25, 0.25, 0], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad5', url: 'https://arteeh.com/', position: [9, 0.25, 0], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad6', url: 'https://arteeh.com/', position: [2, 20, -3], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad7', url: 'https://arteeh.com/', position: [0.3, 0.25, 0.3], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'bad8', url: 'https://arteeh.com/', position: [2, 0.25, -3], rotationY: 0, ttlMs: -5 });
    assert.equal(bob.portals.getRemotePortals().length, 0);

    // Valid portal snaps to terrain height 0.25 and clamps huge TTL to maxRemoteTtl (600s)
    inject('alice', { id: 'ok1', url: 'https://arteeh.com/a', position: [2, 0.5, -3], rotationY: 0, ttlMs: 999999999 });
    assert.equal(bob.portals.getRemotePortals().length, 1);
    assert.equal(bob.portals.getRemotePortals()[0].position.y, 0.25);
    assert.ok(bob.portals.getRemotePortals()[0].expiresAt <= Date.now() + 601000);

    // Per-peer active cap (maxRemotePerPeer = 2)
    inject('alice', { id: 'ok2', url: 'https://arteeh.com/b', position: [-2, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    inject('alice', { id: 'ok3', url: 'https://arteeh.com/c', position: [4, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    assert.equal(bob.portals.getRemotePortals().length, 2);

    // Rate limit (3 placements / 30s): remove ok2, add ok3 (3rd placement ok), remove ok3, 4th rejected!
    bob.scene.dispatchEvent(new bob.MockEvent('aw-peer-message', {
      bubbles: true,
      detail: { id: 'alice', kind: 'portal', data: { v: 1, t: 'remove', id: 'ok2' } }
    }));
    inject('alice', { id: 'ok3', url: 'https://arteeh.com/c', position: [4, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    assert.equal(bob.portals.getRemotePortals().length, 2);

    bob.scene.dispatchEvent(new bob.MockEvent('aw-peer-message', {
      bubbles: true,
      detail: { id: 'alice', kind: 'portal', data: { v: 1, t: 'remove', id: 'ok3' } }
    }));
    inject('alice', { id: 'ok4', url: 'https://arteeh.com/d', position: [-4, 0.25, -3], rotationY: 0, ttlMs: 60000 });
    assert.equal(bob.portals.getRemotePortals().length, 1, '4th placement within window must be rate-limited');

    // Charlie also adds 2 remote portals -> Bob now has 3 remote portals (> maxPortals = 2)
    inject('charlie', { id: 'c1', url: 'https://greenhouse.arteeh.com/1', position: [-5, 0.25, -2], rotationY: 0, ttlMs: 60000 });
    inject('charlie', { id: 'c2', url: 'https://greenhouse.arteeh.com/2', position: [5, 0.25, -2], rotationY: 0, ttlMs: 60000 });
    assert.equal(bob.portals.getRemotePortals().length, 3);

    // Local quota protection: Bob can STILL place up to his own maxPortals (2) despite 3 remote portals!
    const loc1 = bob.portals.placePortal({ url: 'https://arteeh.com/local1', position: { x: 0, y: 0.25, z: -5 } });
    const loc2 = bob.portals.placePortal({ url: 'https://arteeh.com/local2', position: { x: 0, y: 0.25, z: 5 } });
    const loc3 = bob.portals.placePortal({ url: 'https://arteeh.com/local3', position: { x: 3, y: 0.25, z: 5 } });
    assert.equal(loc1.ok, true);
    assert.equal(loc2.ok, true);
    assert.equal(loc3.ok, false);
    assert.equal(loc3.code, 'max-portals');
    assert.equal(bob.portals.getLocalPortals().length, 2);

    // Backpressure retry: Alice fails first 2 sends, retries succeed on flushRetries()
    bus.setFailNextSends('alice', 2);
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://arteeh.com/retry', title: 'Retry' });
    alice.portals.setPreviewPoint({ x: 3, y: 0, z: -4 });
    alice.portals.confirmPlacement();
    // Initial broadcast to bob & charlie failed due to backpressure
    assert.equal(charlie.portals.getRemotePortals().length, 0);
    alice.shared.flushRetries();
    assert.equal(charlie.portals.getRemotePortals().length, 1);
    assert.equal(charlie.portals.getRemotePortals()[0].url, 'https://arteeh.com/retry');

    // All recorded wire messages strictly below 16 KiB cap
    for (const msg of bus.wireLog) {
      assert.ok(msg.bytes <= 16384, 'Wire message exceeded 16 KiB cap');
    }
  });
  it('expires remote portals automatically, skips expired portals on late join, and protects remote walk-through', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice' } }));
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob' } }));
    const charlie = track(createClient('charlie', { sharedSchema: { ownerLabel: 'Charlie' } }));

    bus.attach(alice);
    bus.attach(bob);

    // Alice places a shared portal right near Bob's path
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' });
    alice.portals.setPreviewPoint({ x: 0, y: 0, z: -2 });
    const placed = alice.portals.confirmPlacement();

    const bobRemote = bob.portals.getRemotePortals()[0];
    assert.ok(bobRemote);

    // Bob standing at the portal before armDelay never triggers confirm or nav
    bob.rig.setAttribute('position', '0 0 -2');
    bob.portals.tick(100, 16);
    assert.equal(bob.portals._confirmPortalId, null);
    assert.deepEqual(bob.navCalls, []);

    // Bob moves outside, waits past armDelay, then walks forward across z=-2 -> opens confirm, STILL no auto-nav
    const rec = bob.portals._portals.get(bobRemote.id);
    rec.createdAt = Date.now() - 5000;
    bob.rig.setAttribute('position', '0 0 0');
    bob.portals.tick(200, 16);
    bob.rig.setAttribute('position', '0 0 -2.4');
    bob.portals.tick(300, 16);
    assert.equal(bob.portals._confirmPortalId, bobRemote.id);
    assert.deepEqual(bob.navCalls, []);
    bob.portals.closeConfirm();

    // Expire portal on both Alice and Bob -> Bob's tick removes it, and late-joining Charlie does not receive it
    alice.portals._portals.get(placed.id).expiresAt = Date.now() - 10;
    alice.shared._localShared.get(placed.id).expiresAt = Date.now() - 10;
    rec.expiresAt = Date.now() - 10;
    bob.portals.tick(1000, 16);
    assert.equal(bob.portals.getRemotePortals().length, 0);

    bus.attach(charlie);
    assert.equal(charlie.portals.getRemotePortals().length, 0);
  });

  it('resets Anyone here when a placement is replaced and removes only shared portals on dismissMySharedPortals', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice' } }));
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob' } }));
    bus.attach(alice);
    bus.attach(bob);

    // Arm Anyone here, start placing A, then replace with B -> B must reset to Only me!
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://arteeh.com/a', title: 'A' });
    assert.equal(alice.portals.getPlacementState().audience, 'anyone-here');
    alice.menu.placePortal({ url: 'https://arteeh.com/b', title: 'B' });
    assert.equal(alice.portals.getPlacementState().audience, 'only-me');
    alice.portals.setPreviewPoint({ x: -2, y: 0, z: -3 });
    const priv = alice.portals.confirmPlacement();
    assert.equal(priv.audience, 'only-me');
    assert.equal(bob.portals.getRemotePortals().length, 0);

    // Place one shared portal, then dismissMySharedPortals -> removes shared on both, preserves private on Alice
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' });
    alice.portals.setPreviewPoint({ x: 2, y: 0, z: -3 });
    alice.portals.confirmPlacement();
    assert.equal(bob.portals.getRemotePortals().length, 1);

    assert.equal(alice.shared.dismissMySharedPortals(), 1);
    assert.equal(bob.portals.getRemotePortals().length, 0);
    assert.equal(alice.portals.getLocalPortals().length, 1);
    assert.equal(alice.portals.getLocalPortals()[0].id, priv.id);
  });
  it('recovers late join when negotiated RTC channel opens asynchronously via aw-peer-join hello and aw-peer-channel-open', () => {
    const bus = createRoomBus();
    const alice = track(createClient('alice', { sharedSchema: { ownerLabel: 'Alice', retryDelayMs: 60000 } }));
    const charlie = track(createClient('charlie', { sharedSchema: { ownerLabel: 'Charlie', retryDelayMs: 60000 } }));

    bus.attach(alice);
    alice.shared.setNextAudience('anyone-here');
    alice.menu.placePortal({ url: 'https://greenhouse.arteeh.com/late', title: 'Late Room' });
    alice.portals.setPreviewPoint({ x: 2, y: 0, z: -4 });
    alice.portals.confirmPlacement();

    // Simulate RTC channel not yet open on Alice when Charlie joins:
    // Alice's initial sync on aw-peer-join fails (returns false) and Charlie's initial hello drops.
    bus.setFailNextSends('alice', 3);
    bus.attach(charlie);
    assert.equal(charlie.portals.getRemotePortals().length, 0);

    // Case 1: Charlie (0 portals) receives aw-peer-join for Alice -> sends hello -> receives Alice's sync
    charlie.scene.dispatchEvent(new charlie.MockEvent('aw-peer-join', {
      bubbles: true,
      detail: { id: 'alice', rig: null }
    }));
    assert.equal(charlie.portals.getRemotePortals().length, 1);
    assert.equal(charlie.portals.getRemotePortals()[0].url, 'https://greenhouse.arteeh.com/late');

    // Case 2: Bob joins while Alice's channel is closed, then aw-peer-channel-open fires -> Bob receives sync immediately
    const bob = track(createClient('bob', { sharedSchema: { ownerLabel: 'Bob', retryDelayMs: 60000 } }));
    bus.setFailNextSends('alice', 3);
    bus.attach(bob);
    assert.equal(bob.portals.getRemotePortals().length, 0);

    bob.scene.dispatchEvent(new bob.MockEvent('aw-peer-channel-open', {
      bubbles: true,
      detail: { id: 'alice' }
    }));
    assert.equal(bob.portals.getRemotePortals().length, 1);
    assert.equal(bob.portals.getRemotePortals()[0].url, 'https://greenhouse.arteeh.com/late');
  });
  it('filters Friends before any send, including late sync, removal and retries after revocation', () => {
    const bus = createRoomBus();
    const [a,b,c] = ['a','b','c'].map(id => track(createClient(id)));
    let accepted = true;
    const change = p => p.scene.dispatchEvent(new p.MockEvent('aw-friends-change', {detail:{}}));
    for (const p of [a,b,c]) {
      p.win.AWorldsIdentity = {getLocal: () => ({ active:true }), isFriend: id => {
        if (id === 'c') throw Error('unverified');
        return accepted && p !== c;
      }};
      change(p);
    }
    bus.attach(a);
    bus.attach(b);
    const place = (x,label) => {
      assert.equal(a.shared.setNextAudience('friends').ok,true);
      a.menu.placePortal({url:'https://private.example/'+label,title:label});
      a.portals.setPreviewPoint({x,y:0,z:-4});
      const portal = a.portals.confirmPlacement();
      assert.equal(portal.audience,'friends');
      return portal;
    };
    place(2,'first');
    bus.attach(c);
    assert.equal(b.portals.getRemotePortals()[0].audience,'friends');
    assert.equal(c.portals.getRemotePortals().length,0);
    bus.setFailNextSends('a',1);
    place(-2,'second');
    accepted = false;
    change(a);
    change(b);
    a.shared.flushRetries();
    assert.equal(b.portals.getRemotePortals().length,0);
    a.win.AWorldsIdentity.getLocal = () => ({active:false});
    change(a);
    assert.equal(a.shared.getLocalSharedPortals().length,0);
    assert.equal(a.shared.setNextAudience('friends').ok,false);
    a.shared.dismissMySharedPortals();
    const outbound = bus.wireLog.filter(m => m.from === 'a');
    assert.equal(JSON.stringify(outbound).includes('second'),false);
    assert.equal(outbound.some(m=>m.to==='c' && m.data.t!=='hello'),false);
  });
});
