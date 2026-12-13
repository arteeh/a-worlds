import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_SRC = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
const CONTROLS_SRC = fs.readFileSync(path.join(__dirname, '..', 'controls', 'controls.js'), 'utf8');
const MENU_SRC = fs.readFileSync(path.join(__dirname, '..', 'menu', 'menu.js'), 'utf8');

const NONCE_RE = /^[0-9a-f]{32}$/;

/* ---------- minimal DOM + Event + MutationObserver + A-Frame harness ---------- */

class FakeCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail !== undefined ? init.detail : null;
    this.bubbles = Boolean(init.bubbles);
    this.target = null;
  }
}

class FakeEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    const list = this._listeners.get(type);
    if (!list.includes(fn)) list.push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const list = this._listeners.get(event.type);
    if (list) {
      for (const fn of list.slice()) {
        fn.call(this, event);
      }
    }
    if (event.bubbles && this.parentNode && typeof this.parentNode.dispatchEvent === 'function') {
      this.parentNode.dispatchEvent(event);
    }
    return true;
  }
  emit(type, detail = null, bubbles = true) {
    return this.dispatchEvent(new FakeCustomEvent(type, { detail, bubbles }));
  }
}

class FakeElement extends FakeEventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.components = {};
    this.setAttributeLog = [];
    this.sceneEl = null;
    this.style = {};
    this.object3D = {
      position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      rotation: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
      visible: true,
      matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
      updateMatrixWorld() {},
      worldToLocal(v) { return v; },
      localToWorld(v) { return v; },
      getWorldPosition(v) { return v; },
      getWorldDirection(v) { return v; }
    };
  }

  get id() {
    return this.attributes.get('id') || '';
  }

  set id(val) {
    this.attributes.set('id', String(val));
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  setAttribute(name, propOrValue, maybeValue) {
    this.setAttributeLog.push(
      arguments.length >= 3 ? [name, propOrValue, maybeValue] : [name, propOrValue]
    );
    if (arguments.length >= 3) {
      const comp = this.components[name];
      if (comp && comp.data) {
        const oldData = Object.assign({}, comp.data);
        comp.data[propOrValue] = maybeValue;
        if (typeof comp.update === 'function') {
          comp.update(oldData);
        }
      }
      if (!this.attributes.has(name)) {
        this.attributes.set(name, '');
      }
    } else {
      this.attributes.set(name, propOrValue === undefined ? '' : String(propOrValue));
    }
    this.ownerDocument._notifyMutation({ type: 'attributes', target: this, attributeName: name });
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    if (this.tagName === 'A-SCENE') {
      child.sceneEl = this;
    } else if (this.sceneEl) {
      child.sceneEl = this.sceneEl;
    }
    this.ownerDocument._notifyMutation({ type: 'childList', target: this, addedNodes: [child] });
    return child;
  }

  querySelectorAll(selector) {
    const results = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, selector)) {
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

  closest(selector) {
    let cur = this;
    while (cur) {
      if (matchesSimpleSelector(cur, selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
}

function matchesSimpleSelector(el, selector) {
  const s = selector.trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    const attr = s.slice(1, -1);
    return el.hasAttribute(attr) || Boolean(el.components && el.components[attr]);
  }
  if (s.startsWith('#')) {
    return el.id === s.slice(1);
  }
  return el.tagName.toLowerCase() === s.toLowerCase();
}

class FakeDocument extends FakeEventTarget {
  constructor() {
    super();
    this.readyState = 'complete';
    this.currentScript = null;
    this.title = 'Test World';
    this._observers = new Set();
    this.documentElement = new FakeElement('html', this);
    this.body = new FakeElement('body', this);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }

  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }

  _notifyMutation(record) {
    for (const obs of this._observers) {
      obs._deliver([record]);
    }
  }
}

class FakeMutationObserver {
  constructor(callback) {
    this._callback = callback;
    this._doc = null;
    this._opts = null;
  }
  observe(target, opts) {
    this._doc = target.ownerDocument;
    this._opts = opts || {};
    this._doc._observers.add(this);
  }
  disconnect() {
    if (this._doc) {
      this._doc._observers.delete(this);
      this._doc = null;
    }
  }
  _deliver(records) {
    if (!this._doc) return;
    const relevant = records.filter((rec) => {
      if (rec.type === 'childList' && this._opts.childList) return true;
      if (rec.type === 'attributes' && this._opts.attributes) {
        if (!this._opts.attributeFilter) return true;
        return this._opts.attributeFilter.includes(rec.attributeName);
      }
      return false;
    });
    if (relevant.length > 0) {
      this._callback(relevant, this);
    }
  }
}

function createFakeEnv(options = {}) {
  const origin = options.origin !== undefined ? options.origin : 'https://arteeh.com';
  const href = options.href || (origin && origin !== 'null' ? `${origin}/` : 'file:///index.html');
  const isTop = options.isTop !== undefined ? options.isTop : true;
  const doc = new FakeDocument();
  if (options.readyState) doc.readyState = options.readyState;

  if (options.currentScriptAttrs) {
    const attrs = options.currentScriptAttrs;
    doc.currentScript = {
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
      }
    };
  }

  const postedMessages = [];
  const promptCalls = [];
  const storageMap = new Map();

  const win = new FakeEventTarget();
  win.document = doc;
  win.location = { origin, href };
  win.top = isTop ? win : { isDifferentTop: true };
  win.CustomEvent = FakeCustomEvent;
  win.MutationObserver = FakeMutationObserver;
  win.URL = URL;
  win.Uint8Array = Uint8Array;
  win.crypto = {
    getRandomValues(arr) {
      crypto.randomFillSync(arr);
      return arr;
    }
  };
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.localStorage = {
    getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
    setItem(k, v) { storageMap.set(k, String(v)); },
    removeItem(k) { storageMap.delete(k); }
  };
  win.alert = (...args) => promptCalls.push(['alert', ...args]);
  win.confirm = (...args) => promptCalls.push(['confirm', ...args]);
  win.prompt = (...args) => promptCalls.push(['prompt', ...args]);
  win.open = (...args) => promptCalls.push(['open', ...args]);

  const vmCtx = vm.createContext(win);
  const vmGlobal = vm.runInContext('globalThis', vmCtx);
  vmGlobal.window = vmGlobal;
  vmGlobal.self = vmGlobal;
  vmGlobal.top = isTop ? vmGlobal : { isDifferentTop: true };

  win.postMessage = function (data, targetOrigin) {
    postedMessages.push({ data, targetOrigin });
    // Mirror browser same-window postMessage echo (synchronously in mock).
    if (options.echoSelf !== false) {
      win.dispatchEvent({
        type: 'message',
        source: vmGlobal,
        origin: origin,
        data
      });
    }
  };

  function deliverMessage(data, { source = vmGlobal, msgOrigin = origin } = {}) {
    win.dispatchEvent({
      type: 'message',
      source,
      origin: msgOrigin,
      data
    });
  }

  function loadClient() {
    vm.runInContext(CLIENT_SRC, vmCtx);
    return vmGlobal.AWorldsClient;
  }

  return { win, vmCtx, vmGlobal, doc, postedMessages, promptCalls, storageMap, deliverMessage, loadClient };
}

function attachMockScene(doc, {
  avatarSrc = '',
  speed = 3.2,
  snapAngle = 30,
  bounds = 'circle',
  boundsRadius = 9.55,
  initialized = true
} = {}) {
  const scene = doc.createElement('a-scene');
  scene.sceneEl = scene;
  scene.setAttribute('aw-menu', '');
  scene.setAttribute('aw-portals', '');

  const rig = doc.createElement('a-entity');
  rig.id = 'rig';
  rig.setAttribute('aw-avatar', '');
  rig.setAttribute('aw-controls', '');

  const portalPlaceEvents = [];
  scene.addEventListener('aw-portal-place', (e) => portalPlaceEvents.push(e.detail));

  const savedSites = [];
  const avatarLoads = [];

  function initComponents() {
    rig.components['aw-avatar'] = {
      data: { src: avatarSrc },
      update(oldData) {
        if (!oldData || oldData.src !== this.data.src) {
          avatarLoads.push(this.data.src);
        }
      }
    };
    rig.components['aw-controls'] = {
      data: { speed, snapAngle, bounds, boundsRadius },
      update() {}
    };
    scene.components['aw-menu'] = {
      addSite(url, title) {
        const existing = savedSites.find((s) => s.url === url);
        if (existing) return existing;
        const entry = { url, title };
        savedSites.push(entry);
        return entry;
      },
      getSites() {
        return savedSites.map((s) => ({ ...s }));
      }
    };
    rig.emit('componentinitialized', { name: 'aw-avatar' }, false);
    rig.emit('componentinitialized', { name: 'aw-controls' }, false);
    scene.emit('componentinitialized', { name: 'aw-menu' }, false);
    scene.emit('loaded', null, false);
  }

  scene.appendChild(rig);
  doc.body.appendChild(scene);
  if (initialized) {
    initComponents();
  }

  return { scene, rig, savedSites, avatarLoads, portalPlaceEvents, initComponents };
}

/* ---------- 1. Handshake, origin, source, top-window & nonce tests ---------- */

test('auto-requests on load using exact location.origin and 32 lowercase hex nonce', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const client = env.loadClient();

  assert.equal(client.version, 1);
  assert.deepEqual([...client.capabilities], ['avatar', 'preferences', 'destination']);
  assert.equal(env.postedMessages.length, 1);

  const [{ data, targetOrigin }] = env.postedMessages;
  assert.equal(targetOrigin, 'https://arteeh.com');
  assert.notEqual(targetOrigin, '*');
  assert.equal(data.type, 'aw-client:request');
  assert.equal(data.version, 1);
  assert.match(data.nonce, NONCE_RE);
  assert.deepEqual([...data.capabilities], ['avatar', 'preferences', 'destination']);
  assert.equal(env.promptCalls.length, 0);

  client.destroy();
});

test('refuses postMessage inside an iframe (not top window) and on opaque null origin', () => {
  const iframeEnv = createFakeEnv({ origin: 'https://arteeh.com', isTop: false });
  const iframeClient = iframeEnv.loadClient();
  assert.equal(iframeEnv.postedMessages.length, 0);
  assert.equal(iframeClient.getState().status, 'unsupported');
  const reqRes = iframeClient.request();
  assert.equal(reqRes.sent, false);
  assert.equal(reqRes.reason, 'not-top-window');
  iframeClient.destroy();

  const opaqueEnv = createFakeEnv({ origin: 'null', href: 'file:///tmp/index.html' });
  const opaqueClient = opaqueEnv.loadClient();
  assert.equal(opaqueEnv.postedMessages.length, 0);
  assert.equal(opaqueClient.getState().status, 'unsupported');
  const opaqueRes = opaqueClient.request();
  assert.equal(opaqueRes.sent, false);
  assert.equal(opaqueRes.reason, 'opaque-origin');
  opaqueClient.destroy();
});

test('ignores messages from wrong source, wrong origin, or invalid/mismatched nonce', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc);
  const client = env.loadClient();
  const nonce = env.postedMessages[0].data.nonce;

  const validPayload = {
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.5, snapAngle: 45 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    }
  };

  // Wrong source (e.g. iframe)
  env.deliverMessage(validPayload, { source: { otherFrame: true }, msgOrigin: 'https://arteeh.com' });
  // Wrong origin
  env.deliverMessage(validPayload, { source: env.win, msgOrigin: 'https://evil.example' });
  // Wrong nonce
  env.deliverMessage({ ...validPayload, nonce: '0'.repeat(32) });
  // Uppercase nonce
  env.deliverMessage({ ...validPayload, nonce: nonce.toUpperCase() });
  // Missing nonce
  env.deliverMessage({ ...validPayload, nonce: undefined });

  assert.equal(client.getState().status, 'pending');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.2);
  assert.equal(sceneInfo.savedSites.length, 0);

  // Now deliver genuine message from exact source + origin + nonce
  env.deliverMessage(validPayload);
  assert.equal(client.getState().status, 'ok');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.5);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.boundsRadius, 9.55);
  assert.deepEqual(sceneInfo.savedSites, [{ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' }]);
  assert.equal(sceneInfo.portalPlaceEvents.length, 0, 'must never automatically place a portal');

  client.destroy();
});

/* ---------- 2. Selection validation & secret stripping ---------- */

test('strictly validates URLs, speeds, snapAngles, names, and strips unknown/secret fields', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const client = env.loadClient();

  // Exact boundary valid values
  const maxUrl = 'https://example.com/' + 'a'.repeat(2048 - 'https://example.com/'.length);
  assert.equal(maxUrl.length, 2048);
  const maxName = 'N'.repeat(48);

  const ok1 = client.validateSelection({
    avatar: { url: maxUrl },
    preferences: { speed: 1, snapAngle: 15 },
    destination: { name: maxName, url: 'https://greenhouse.arteeh.com/room?tag=a@b' }
  });
  assert.equal(ok1.ok, true);
  assert.equal(ok1.selection.avatar.url, maxUrl);
  assert.equal(ok1.selection.preferences.speed, 1);
  assert.equal(ok1.selection.preferences.snapAngle, 15);
  assert.equal(ok1.selection.destination.name, maxName);

  const ok2 = client.validateSelection({
    preferences: { speed: 5, snapAngle: 45 },
    destination: { name: 'X', url: 'https://arteeh.com/' }
  });
  assert.equal(ok2.ok, true);
  assert.equal(ok2.selection.preferences.speed, 5);
  assert.equal(ok2.selection.preferences.snapAngle, 45);

  // Reject bad URLs (http, credentials, length > 2048, javascript, data, blob, control chars)
  const badUrls = [
    'http://assets.example/eris.glb',
    'http://localhost:8000/eris.glb',
    'https://user:pass@assets.example/eris.glb',
    'https://user@assets.example/eris.glb',
    'https://@assets.example/eris.glb',
    'https://:@assets.example/eris.glb',
    'javascript:alert(1)',
    'data:model/gltf-binary;base64,AA==',
    'blob:https://arteeh.com/123',
    'file:///etc/passwd',
    maxUrl + 'x',
    'https://assets.example/eris\n.glb',
    ''
  ];
  for (const url of badUrls) {
    const res = client.validateSelection({ avatar: { url }, destination: { name: 'Hub', url } });
    assert.equal(res.ok, false, `expected reject for URL: ${url}`);
    assert.equal(res.selection.avatar, undefined);
    assert.equal(res.selection.destination, undefined);
  }

  // Reject bad speeds & snapAngles
  for (const speed of [0, 0.99, 5.01, -2, NaN, Infinity, '3', null]) {
    const res = client.validateSelection({ preferences: { speed } });
    assert.equal(res.ok, false);
    assert.equal(res.selection.preferences, undefined);
  }
  for (const snapAngle of [0, 10, 20, 60, 90, -30, '30', null]) {
    const res = client.validateSelection({ preferences: { snapAngle } });
    assert.equal(res.ok, false);
    assert.equal(res.selection.preferences, undefined);
  }

  // Reject bad names (empty, whitespace, 49 chars, control chars)
  for (const name of ['', '   ', 'A'.repeat(49), 'Hub\nLine', 'Hub\x00Null', 123]) {
    const res = client.validateSelection({ destination: { name, url: 'https://arteeh.com/' } });
    assert.equal(res.ok, false);
    assert.equal(res.selection.destination, undefined);
  }

  // Reject array of destinations; strip secrets/contacts/history without exposing them
  const dirty = client.validateSelection({
    avatar: { url: 'https://assets.example/eris.glb', token: 'secret-token' },
    preferences: { speed: 3.5, secretPref: 'nope' },
    destination: [{ name: 'Hub', url: 'https://arteeh.com/' }],
    privateKey: 'nsec1secret',
    contacts: ['alice', 'bob'],
    history: ['https://private.example/']
  });
  assert.equal(dirty.ok, false);
  assert.deepEqual(JSON.parse(JSON.stringify(dirty.selection)), {
    avatar: { url: 'https://assets.example/eris.glb' },
    preferences: { speed: 3.5 }
  });
  assert.equal('privateKey' in dirty.selection, false);
  assert.equal('contacts' in dirty.selection, false);
  assert.equal('history' in dirty.selection, false);

  // Verify extension response with extra secrets never leaks into state or events
  const events = [];
  env.win.addEventListener('aw-client-change', (e) => events.push(e.detail));
  const nonce = env.postedMessages[0].data.nonce;
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      privateKey: 'nsec1do-not-leak',
      contacts: ['npub1friend'],
      history: ['https://secret.example/']
    }
  });
  const serialized = JSON.stringify({ state: client.getState(), events });
  assert.equal(serialized.includes('nsec1do-not-leak'), false);
  assert.equal(serialized.includes('npub1friend'), false);
  assert.equal(serialized.includes('secret.example'), false);

  client.destroy();
});

test('capability negotiation ignores fields outside requested capabilities', () => {
  const env = createFakeEnv({
    origin: 'https://arteeh.com',
    currentScriptAttrs: { 'data-aw-capabilities': 'avatar' }
  });
  const sceneInfo = attachMockScene(env.doc);
  const client = env.loadClient();

  assert.deepEqual([...env.postedMessages[0].data.capabilities], ['avatar']);
  const nonce = env.postedMessages[0].data.nonce;

  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.5, snapAngle: 45 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    }
  });

  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.2);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 30);
  assert.equal(sceneInfo.savedSites.length, 0);

  client.destroy();
});

/* ---------- 3. Grant updates, denied, revoked, incompatible, missing ---------- */

test('pushed grant updates, revocation, denial, and incompatibility restore guest and original prefs while bookmark persists', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc, { speed: 2.6, snapAngle: 45 });
  const client = env.loadClient();
  const nonce = env.postedMessages[0].data.nonce;

  // 1. Initial grant: avatar + both prefs + destination
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.0, snapAngle: 15 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    }
  });
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.0);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 15);
  assert.equal(sceneInfo.savedSites.length, 1);

  // 2. Extension pushes updated grant using SAME latest nonce: drops snapAngle, keeps speed & avatar
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.2 }
    }
  });
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.2);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45, 'omitted snapAngle restores original');

  // 3. Extension pushes revocation using SAME latest nonce
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'revoked',
    selection: { avatar: { url: 'https://should-be-ignored.example/a.glb' } }
  });
  assert.equal(client.getState().status, 'revoked');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 2.6);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45);
  assert.equal(sceneInfo.savedSites.length, 1, 'saved bookmark persists after revocation');

  // 4. Re-grant then deny
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/eris.glb' }, preferences: { speed: 5 } }
  });
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');

  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'denied',
    selection: { preferences: { speed: 1 } }
  });
  assert.equal(client.getState().status, 'denied');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 2.6);

  // 5. Re-grant then incompatible protocol version
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/eris.glb' }, preferences: { speed: 4 } }
  });
  env.deliverMessage({
    type: 'aw-client:response',
    version: 2,
    nonce,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/v2.glb' } }
  });
  assert.equal(client.getState().status, 'incompatible');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 2.6);

  client.destroy();
});

test('missing client timeout leaves fresh site in guest mode and restores guest if extension vanishes', async () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc, { speed: 3.0, snapAngle: 30 });
  const client = env.loadClient();

  // Trigger a short-timeout request with no response -> missing
  const req1 = client.request({ timeoutMs: 25 });
  assert.equal(req1.sent, true);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(client.getState().status, 'missing');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.0);

  // Extension arrives late and grants avatar + prefs
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: req1.nonce,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.5, snapAngle: 15 }
    }
  });
  assert.equal(client.getState().status, 'ok');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.5);

  // Extension goes away and subsequent request times out -> restores guest + original prefs
  client.request({ timeoutMs: 25 });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(client.getState().status, 'missing');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.0);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 30);

  client.destroy();
});

/* ---------- 4. Races: late extension ready, late scene, non-A-Frame ---------- */

test('late aw-client:ready triggers re-request and ignores stale response from earlier nonce', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc);
  const client = env.loadClient();
  const nonce1 = env.postedMessages[0].data.nonce;

  // Extension loads late and announces ready
  env.deliverMessage({ type: 'aw-client:ready', version: 1 });
  assert.equal(env.postedMessages.length, 2);
  const nonce2 = env.postedMessages[1].data.nonce;
  assert.notEqual(nonce2, nonce1);

  // Stale response for nonce1 must be ignored
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: nonce1,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/stale.glb' } }
  });
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');

  // Fresh response for nonce2 is applied
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: nonce2,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/fresh.glb' } }
  });
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/fresh.glb');

  // Incompatible ready version does not re-request and resets to incompatible
  env.deliverMessage({ type: 'aw-client:ready', version: 99 });
  assert.equal(env.postedMessages.length, 2);
  assert.equal(client.getState().status, 'incompatible');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');

  client.destroy();
});

test('late-loading scene receives queued selection, snapshots original prefs first, and respects pre-mount revocation', () => {
  // Case A: approved before scene mounts -> applied on mount, then revoked -> original prefs restored
  const envA = createFakeEnv({ origin: 'https://arteeh.com', readyState: 'loading' });
  const clientA = envA.loadClient();
  const nonceA = envA.postedMessages[0].data.nonce;

  envA.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: nonceA,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.4, snapAngle: 15 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(clientA.getState().pendingDestination)), {
    name: 'Greenhouse',
    url: 'https://greenhouse.arteeh.com/'
  });

  // Scene mounts later (first uninitialized DOM, then A-Frame initializes components)
  const sceneA = attachMockScene(envA.doc, { speed: 2.7, snapAngle: 45, initialized: false });
  // Before A-Frame initializes components, client must NOT clobber raw DOM attributes
  assert.equal(sceneA.rig.setAttributeLog.filter(([n]) => n === 'aw-controls').length, 1);

  sceneA.initComponents();
  assert.equal(sceneA.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneA.rig.components['aw-controls'].data.speed, 4.4);
  assert.equal(sceneA.rig.components['aw-controls'].data.snapAngle, 15);
  assert.deepEqual(sceneA.savedSites, [{ url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' }]);
  assert.equal(clientA.getState().pendingDestination, null);

  // Revoke later -> restores site's original 2.7 / 45 (captured before override!)
  envA.deliverMessage({ type: 'aw-client:response', version: 1, nonce: nonceA, status: 'revoked' });
  assert.equal(sceneA.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneA.rig.components['aw-controls'].data.speed, 2.7);
  assert.equal(sceneA.rig.components['aw-controls'].data.snapAngle, 45);
  clientA.destroy();

  // Case B: revoked BEFORE late scene mounts -> nothing (not even destination!) applied on mount
  const envB = createFakeEnv({ origin: 'https://arteeh.com', readyState: 'loading' });
  const clientB = envB.loadClient();
  const nonceB = envB.postedMessages[0].data.nonce;

  envB.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: nonceB,
    status: 'ok',
    selection: {
      avatar: { url: 'https://assets.example/eris.glb' },
      preferences: { speed: 4.8 },
      destination: { name: 'Secret Hub', url: 'https://arteeh.com/' }
    }
  });
  envB.deliverMessage({ type: 'aw-client:response', version: 1, nonce: nonceB, status: 'revoked' });

  const sceneB = attachMockScene(envB.doc, { speed: 3.1, snapAngle: 30, initialized: true });
  assert.equal(sceneB.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneB.rig.components['aw-controls'].data.speed, 3.1);
  assert.equal(sceneB.savedSites.length, 0);
  clientB.destroy();
});

test('handles non-A-Frame pages cleanly and guards idempotently against double script inclusion', () => {
  const env = createFakeEnv({ origin: 'https://docs.example' });
  const client1 = env.loadClient();
  const client2 = env.loadClient();

  assert.equal(client1, client2);
  assert.equal(env.postedMessages.length, 1);

  const nonce = env.postedMessages[0].data.nonce;
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/eris.glb' } }
  });
  assert.equal(client1.getState().selection.avatar.url, 'https://assets.example/eris.glb');
  client1.destroy();
});

/* ---------- 5. Manual import API: apply(), reset(), request() ---------- */

test('window.AWorldsClient.apply() composes partial manual imports and reset() restores guest and original prefs', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc, { speed: 3.2, snapAngle: 30 });
  const client = env.loadClient();

  // Sequential manual imports (e.g. standalone picker flow)
  const r1 = client.apply({ avatar: { url: 'https://assets.example/eris.glb' } });
  assert.equal(r1.ok, true);
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');

  const r2 = client.apply({ preferences: { speed: 4.0 } });
  assert.equal(r2.ok, true);
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb', 'partial apply keeps avatar');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.0);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 30);

  const r3 = client.apply({ destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' } });
  assert.equal(r3.ok, true);
  assert.equal(sceneInfo.savedSites.length, 1);
  assert.equal(sceneInfo.portalPlaceEvents.length, 0);

  // Invalid manual import does not overwrite valid state
  const rBad = client.apply({ avatar: { url: 'http://insecure.example/a.glb' }, preferences: { speed: 99 } });
  assert.equal(rBad.ok, false);
  assert.ok(rBad.rejected.includes('avatar.url'));
  assert.ok(rBad.rejected.includes('preferences.speed'));
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.0);

  // Replace mode clears omitted fields
  const rReplace = client.apply({ preferences: { snapAngle: 45 } }, { replace: true });
  assert.equal(rReplace.ok, true);
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.2);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45);

  // reset() restores guest and original prefs; saved bookmark persists
  const stateAfterReset = client.reset();
  assert.equal(stateAfterReset.source, 'none');
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 3.2);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 30);
  assert.equal(sceneInfo.savedSites.length, 1);

  client.destroy();
});

/* ---------- 6. Integration against real aw-controls and aw-menu across two origins (#13) ---------- */

test('real aw-controls and aw-menu integration carries Eris, movement prefs, and bookmark across two unrelated origins', () => {
  function bootRealSite(origin, siteDefaults) {
    const env = createFakeEnv({ origin });
    const components = {};

    // Minimal THREE needed by real controls.js and menu.js
    class Vector3 {
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new Vector3(this.x, this.y, this.z); }
      lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
      length() { return Math.sqrt(this.lengthSq()); }
      normalize() { const l = this.length(); if (l > 0) { this.x /= l; this.y /= l; this.z /= l; } return this; }
      setFromMatrixColumn() { return this; }
      applyQuaternion() { return this; }
      add() { return this; }
      addScaledVector() { return this; }
      subVectors() { return this; }
      multiplyScalar() { return this; }
    }
    class Quaternion { setFromEuler() { return this; } }
    class Euler {}
    class CanvasTexture { constructor() { this.needsUpdate = false; } dispose() {} }
    class Raycaster { setFromCamera() {} intersectObjects() { return []; } }
    class Vector2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
    const THREE = {
      Vector3,
      Vector2,
      Quaternion,
      Euler,
      CanvasTexture,
      Raycaster,
      SRGBColorSpace: 'srgb',
      MathUtils: { degToRad: (d) => (d * Math.PI) / 180, radToDeg: (r) => (r * 180) / Math.PI }
    };

    env.win.THREE = THREE;
    env.win.AFRAME = {
      THREE,
      components,
      registerComponent(name, def) {
        components[name] = def;
      }
    };

    // Load real libraries/controls/controls.js and libraries/menu/menu.js
    vm.runInContext(CONTROLS_SRC, env.vmCtx);
    vm.runInContext(MENU_SRC, env.vmCtx);

    function instantiateComponent(el, name, overrides = {}) {
      const def = components[name];
      const data = {};
      for (const [k, spec] of Object.entries(def.schema || {})) {
        data[k] = Object.prototype.hasOwnProperty.call(overrides, k)
          ? overrides[k]
          : (typeof spec.default === 'object' && spec.default !== null ? { ...spec.default } : spec.default);
      }
      const inst = Object.create(def);
      inst.el = el;
      inst.data = data;
      el.components[name] = inst;
      el.setAttribute(name, '');
      if (typeof inst.init === 'function') {
        inst.init();
      }
      return inst;
    }

    const scene = env.doc.createElement('a-scene');
    scene.sceneEl = scene;
    scene.hasLoaded = true;
    scene.is = () => false;
    scene.canvas = null;

    const rig = env.doc.createElement('a-entity');
    rig.id = 'rig';
    scene.appendChild(rig);
    env.doc.body.appendChild(scene);

    // Mount real aw-controls component
    const controlsComp = instantiateComponent(rig, 'aw-controls', siteDefaults.controls);

    // Mount real aw-menu component (patch visual panel build since headless DOM has no canvas)
    const menuDef = components['aw-menu'];
    const menuInst = Object.create(menuDef);
    menuInst.el = scene;
    menuInst.data = {};
    for (const [k, spec] of Object.entries(menuDef.schema)) {
      menuInst.data[k] = spec.default;
    }
    menuInst._THREE = THREE;
    menuInst._sites = [];
    menuInst._panels = [];
    menuInst._activeTab = 'sites';
    menuInst.isOpen = false;
    menuInst._dirtyMain = false;
    menuInst._dirtyKb = false;
    menuInst._sitesPage = 0;
    menuInst._storage = {
      writeJson(key, val) { env.win.localStorage.setItem(key, JSON.stringify(val)); },
      readJson(key) { const raw = env.win.localStorage.getItem(key); return raw ? JSON.parse(raw) : null; },
      isAvailable() { return true; }
    };
    menuInst._markDirty = () => {};
    menuInst._renderMain = () => {};
    scene.components['aw-menu'] = menuInst;
    scene.setAttribute('aw-menu', '');

    // Mount aw-avatar contract on rig
    const avatarLoads = [];
    rig.components['aw-avatar'] = {
      data: { src: '' },
      update(oldData) {
        if (!oldData || oldData.src !== this.data.src) {
          avatarLoads.push(this.data.src);
        }
      }
    };
    rig.setAttribute('aw-avatar', '');

    const portalEvents = [];
    scene.addEventListener('aw-portal-place', (e) => portalEvents.push(e.detail));

    const client = env.loadClient();
    return { env, scene, rig, controlsComp, menuInst, avatarLoads, portalEvents, client };
  }

  const ERIS_URL = 'https://assets.arteeh.com/avatars/eris-v6.glb';
  const hub = bootRealSite('https://arteeh.com', {
    controls: { speed: 3.2, snapAngle: 30, bounds: 'circle', boundsRadius: 9.55 }
  });
  const greenhouse = bootRealSite('https://greenhouse.arteeh.com', {
    controls: { speed: 2.8, snapAngle: 30, bounds: 'none', boundsRadius: 0 }
  });

  // Approve Eris + prefs + bookmark on Hub
  const hubNonce = hub.env.postedMessages[0].data.nonce;
  hub.env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: hubNonce,
    status: 'ok',
    selection: {
      avatar: { url: ERIS_URL },
      preferences: { speed: 4.2, snapAngle: 45 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    }
  });

  // Approve same Eris + prefs + return bookmark on Greenhouse
  const ghNonce = greenhouse.env.postedMessages[0].data.nonce;
  greenhouse.env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: ghNonce,
    status: 'ok',
    selection: {
      avatar: { url: ERIS_URL },
      preferences: { speed: 4.2, snapAngle: 45 },
      destination: { name: 'Hub', url: 'https://arteeh.com/' }
    }
  });

  // Verify Hub
  assert.equal(hub.rig.components['aw-avatar'].data.src, ERIS_URL);
  assert.equal(hub.controlsComp.data.speed, 4.2);
  assert.equal(hub.controlsComp.data.snapAngle, 45);
  assert.equal(hub.controlsComp.data.boundsRadius, 9.55, 'site bounds preserved');
  assert.equal(hub.menuInst.getSites().length, 1);
  assert.equal(hub.menuInst.getSites()[0].url, 'https://greenhouse.arteeh.com/');
  assert.equal(hub.menuInst.getSites()[0].title, 'Greenhouse');
  assert.equal(hub.portalEvents.length, 0);

  // Verify Greenhouse
  assert.equal(greenhouse.rig.components['aw-avatar'].data.src, ERIS_URL);
  assert.equal(greenhouse.controlsComp.data.speed, 4.2);
  assert.equal(greenhouse.controlsComp.data.snapAngle, 45);
  assert.equal(greenhouse.menuInst.getSites().length, 1);
  assert.equal(greenhouse.menuInst.getSites()[0].url, 'https://arteeh.com/');
  assert.equal(greenhouse.menuInst.getSites()[0].title, 'Hub');
  assert.equal(greenhouse.portalEvents.length, 0);

  // Revoke on Hub only -> Hub reverts to guest & original 3.2/30 while Greenhouse stays approved
  hub.env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce: hubNonce,
    status: 'revoked'
  });
  assert.equal(hub.rig.components['aw-avatar'].data.src, '');
  assert.equal(hub.controlsComp.data.speed, 3.2);
  assert.equal(hub.controlsComp.data.snapAngle, 30);
  assert.equal(hub.menuInst.getSites().length, 1, 'saved Hub bookmark persists');
  const persistedHubSites = JSON.parse(hub.env.win.localStorage.getItem('aw-menu:sites:v1'));
  assert.equal(persistedHubSites.length, 1);
  assert.equal(persistedHubSites[0].url, 'https://greenhouse.arteeh.com/');

  assert.equal(greenhouse.rig.components['aw-avatar'].data.src, ERIS_URL);
  assert.equal(greenhouse.controlsComp.data.speed, 4.2);

  hub.client.destroy();
  greenhouse.client.destroy();
});

/* ---------- 7. Remote visitor exclusion & site control non-interference ---------- */

test('excludes [aw-avatar] elements on or inside [aw-remote] from sync, apply, extension grants, and reset', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc);

  // Remote visitor with [aw-remote] on wrapper ancestor
  const remoteWrapper = env.doc.createElement('a-entity');
  remoteWrapper.setAttribute('aw-remote', '');
  const remoteChildAvatar = env.doc.createElement('a-entity');
  remoteChildAvatar.setAttribute('aw-avatar', '');
  remoteChildAvatar.components['aw-avatar'] = {
    data: { src: 'https://peers.example/peer-a.glb' },
    update() {}
  };
  remoteWrapper.appendChild(remoteChildAvatar);
  sceneInfo.scene.appendChild(remoteWrapper);

  // Remote visitor with [aw-remote] directly on avatar entity
  const remoteDirectAvatar = env.doc.createElement('a-entity');
  remoteDirectAvatar.setAttribute('aw-remote', '');
  remoteDirectAvatar.setAttribute('aw-avatar', '');
  remoteDirectAvatar.components['aw-avatar'] = {
    data: { src: 'https://peers.example/peer-b.glb' },
    update() {}
  };
  sceneInfo.scene.appendChild(remoteDirectAvatar);

  const client = env.loadClient();
  const nonce = env.postedMessages[0].data.nonce;

  // Extension grants local user Eris avatar
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: { avatar: { url: 'https://assets.example/eris.glb' } }
  });

  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, 'https://assets.example/eris.glb');
  assert.equal(remoteChildAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-a.glb');
  assert.equal(remoteDirectAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-b.glb');

  // Revocation and reset must restore local rig to guest without touching remote visitors
  env.deliverMessage({ type: 'aw-client:response', version: 1, nonce, status: 'revoked' });
  assert.equal(sceneInfo.rig.components['aw-avatar'].data.src, '');
  assert.equal(remoteChildAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-a.glb');
  assert.equal(remoteDirectAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-b.glb');

  client.reset();
  assert.equal(remoteChildAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-a.glb');
  assert.equal(remoteDirectAvatar.components['aw-avatar'].data.src, 'https://peers.example/peer-b.glb');

  client.destroy();
});

test('does not override site changes to aw-controls when no client preferences are active', () => {
  const env = createFakeEnv({ origin: 'https://arteeh.com' });
  const sceneInfo = attachMockScene(env.doc, { speed: 3.2, snapAngle: 30 });
  const client = env.loadClient();
  const nonce = env.postedMessages[0].data.nonce;

  // No extension preferences active -> site dynamically slows user in a narrow corridor
  sceneInfo.rig.setAttribute('aw-controls', 'speed', 1.8);
  sceneInfo.rig.setAttribute('aw-controls', 'snapAngle', 15);
  client.sync();
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 1.8);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 15);

  // reset() when no client preferences were active must also not clobber site values
  client.reset();
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 1.8);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 15);

  // Extension now overrides ONLY speed (not snapAngle) -> snapshots current site speed (1.8)
  env.deliverMessage({
    type: 'aw-client:response',
    version: 1,
    nonce,
    status: 'ok',
    selection: { preferences: { speed: 4.5 } }
  });
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 4.5);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 15);

  // Site updates untouched snapAngle to 45 while only speed is client-controlled
  sceneInfo.rig.setAttribute('aw-controls', 'snapAngle', 45);
  client.sync();
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45);

  // Revocation restores speed to 1.8 and leaves untouched snapAngle at 45
  env.deliverMessage({ type: 'aw-client:response', version: 1, nonce, status: 'revoked' });
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 1.8);
  assert.equal(sceneInfo.rig.components['aw-controls'].data.snapAngle, 45);

  // After revocation, subsequent site changes to speed are never overridden by sync()
  sceneInfo.rig.setAttribute('aw-controls', 'speed', 2.4);
  client.sync();
  assert.equal(sceneInfo.rig.components['aw-controls'].data.speed, 2.4);

  client.destroy();
});
