import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PRESENCE_SRC = fs.readFileSync(path.join(__dirname, 'presence.js'), 'utf8');

const plain = v => JSON.parse(JSON.stringify(v));

function makeVec3(x = 0, y = 0, z = 0) {
  return {
    x, y, z,
    set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; return this; }
  };
}

function makeQuat(x = 0, y = 0, z = 0, w = 1) {
  return {
    x, y, z, w,
    set(nx, ny, nz, nw) { this.x = nx; this.y = ny; this.z = nz; this.w = nw; return this; },
    copy(q) { this.x = q.x; this.y = q.y; this.z = q.z; this.w = q.w; return this; }
  };
}

function createFakeElement(tag) {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const visibleSets = [];
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    innerHTML: '',
    children,
    parentNode: null,
    components: {},
    hasLoaded: true,
    visibleSets,
    object3D: {
      position: makeVec3(),
      quaternion: makeQuat(),
      rotation: { order: 'XYZ' },
      visible: true
    },
    setAttribute(name, value, subValue) {
      if (subValue !== undefined) {
        const cur = attrs.get(name);
        const obj = cur && typeof cur === 'object' ? Object.assign({}, cur) : {};
        obj[value] = subValue;
        attrs.set(name, obj);
        return;
      }
      attrs.set(name, value);
      if (name === 'id') el.id = String(value);
      if (name === 'visible') {
        const v = value !== false && value !== 'false';
        visibleSets.push(v);
        el.object3D.visible = v;
      }
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    getAttribute(name) {
      return attrs.get(name);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    append(...nodes) {
      for (const n of nodes) el.appendChild(n);
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) || [];
      for (const fn of list.slice()) fn(ev);
    },
    emit(type, detail) {
      el.dispatchEvent({ type, detail });
    },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        const id = sel.slice(1);
        return findTree(el, n => n.id === id);
      }
      const attrMatch = sel.match(/^\[([^\]]+)\]$/);
      if (attrMatch) {
        return findTree(el, n => n.hasAttribute(attrMatch[1]));
      }
      const tagUpper = sel.toUpperCase();
      return findTree(el, n => n.tagName === tagUpper);
    }
  };
  return el;
}

function findTree(root, pred) {
  for (const child of root.children) {
    if (pred(child)) return child;
    const nested = findTree(child, pred);
    if (nested) return nested;
  }
  return null;
}

function createFakeDataChannel(label, opts, initialState = 'open') {
  const sent = [];
  const dc = {
    label,
    options: opts,
    id: opts?.id,
    negotiated: Boolean(opts?.negotiated),
    ordered: opts?.ordered !== false,
    readyState: initialState,
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    sent,
    open() {
      dc.readyState = 'open';
      if (dc.onopen) dc.onopen();
    },
    send(payload) {
      if (dc.readyState !== 'open') throw new Error('Channel not open');
      sent.push(payload);
    },
    close() {
      dc.readyState = 'closed';
      if (dc.onclose) dc.onclose();
    },
    receive(data) {
      if (dc.onmessage) dc.onmessage({ data });
    }
  };
  return dc;
}

function createFakePC(initialChannelState = 'open') {
  const channels = [];
  return {
    connectionState: 'connected',
    signalingState: 'stable',
    channels,
    createDataChannel(label, opts) {
      const dc = createFakeDataChannel(label, opts, initialChannelState);
      channels.push(dc);
      return dc;
    }
  };
}

function createHarness(opts = {}) {
  const timers = [];
  let nextTimerId = 1;
  const scene = createFakeElement('a-scene');
  const assets = createFakeElement('a-assets');
  scene.appendChild(assets);
  const rig = createFakeElement('a-entity');
  rig.setAttribute('id', 'rig');
  rig.object3D.position.set(1, 0, -2);
  const cam = createFakeElement('a-entity');
  cam.setAttribute('id', 'camera');
  cam.setAttribute('camera', '');
  cam.object3D.position.set(0, 1.65, 0);
  const left = createFakeElement('a-entity');
  left.setAttribute('id', 'left');
  left.object3D.position.set(-0.3, 1.15, -0.35);
  const right = createFakeElement('a-entity');
  right.setAttribute('id', 'right');
  right.object3D.position.set(0.3, 1.2, -0.4);
  rig.appendChild(cam);
  rig.appendChild(left);
  rig.appendChild(right);
  scene.appendChild(rig);

  const body = createFakeElement('body');
  const head = createFakeElement('head');
  const metas = opts.metas || {};

  const document = {
    body,
    head,
    currentScript: { dataset: opts.dataset || {} },
    createElement: createFakeElement,
    getElementById(id) {
      return findTree(scene, n => n.id === id);
    },
    querySelector(sel) {
      if (sel === 'a-scene') return scene;
      const m = sel.match(/^meta\[name="([^"]+)"\]$/);
      if (m && metas[m[1]] !== undefined) return { content: metas[m[1]] };
      return scene.querySelector(sel);
    }
  };

  const events = [];
  for (const name of [
    'aw-room-ready',
    'aw-room-disconnect',
    'aw-peer-join',
    'aw-peer-channel-open',
    'aw-peer-leave',
    'aw-peer-message',
    'aw-peer-block'
  ]) {
    scene.addEventListener(name, ev => events.push({ name, detail: ev.detail }));
  }

  const peerConns = new Map();
  const easyrtcCalls = { pcConfig: null, iceConfig: null, freshIce: null, wsEmits: [], disconnected: 0 };
  const adapterOpenCalled = [];
  const adapterClosedCalled = [];

  const easyrtc = {
    myEasyrtcid: '',
    onPeerOpen(id) { adapterOpenCalled.push(id); },
    onPeerClosed(id) { adapterClosedCalled.push(id); },
    disconnectListener: null,
    webSocket: { emit(ev, payload) { easyrtcCalls.wsEmits.push([ev, payload]); } },
    setPeerOpenListener(fn) { easyrtc.onPeerOpen = fn; },
    setPeerClosedListener(fn) { easyrtc.onPeerClosed = fn; },
    setDisconnectListener(fn) { easyrtc.disconnectListener = fn; },
    setPeerConnectionConfig(cfg) { easyrtcCalls.pcConfig = cfg; },
    setIceUsedInCalls(cfg) { easyrtcCalls.iceConfig = cfg; },
    setUseFreshIceEachPeerConnection(v) { easyrtcCalls.freshIce = v; },
    getPeerConnectionByUserId(id) { return peerConns.get(id) || null; },
    disconnect() { easyrtcCalls.disconnected += 1; }
  };

  const nafReceived = [];
  const legacyEntities = new Map();
  const schemas = [];
  const NAF = {
    clientId: '',
    schemas: { add(s) { schemas.push(s); } },
    entities: {
      getEntity(id) { return legacyEntities.get(id) || null; }
    },
    connection: {
      adapter: {
        name: 'easyrtc',
        setServerConnectListeners(ok, fail) {
          this._ok = ok;
          this._fail = fail;
        }
      },
      receivedData(from, type, packet, source) {
        nafReceived.push({ from, type, packet, source });
        if (!legacyEntities.has(packet.networkId)) {
          const el = createFakeElement('a-entity');
          el.setAttribute('id', 'naf-' + packet.networkId);
          el.setAttribute('visible', true);
          scene.appendChild(el);
          legacyEntities.set(packet.networkId, el);
        }
      },
      disconnect() {}
    }
  };

  const registeredComponents = {};
  if (opts.hasAwAvatar !== false) {
    registeredComponents['aw-avatar'] = { schema: {} };
  }
  const AFRAME = {
    THREE: {
      Vector3: function (x = 0, y = 0, z = 0) { return makeVec3(x, y, z); },
      Quaternion: function (x = 0, y = 0, z = 0, w = 1) { return makeQuat(x, y, z, w); },
      Shape: function () {
        return { moveTo() {}, lineTo() {}, quadraticCurveTo() {} };
      },
      ExtrudeGeometry: function () { return { translate() { return this; } }; },
      CylinderGeometry: function () { return {}; },
      MeshStandardMaterial: function () { return { color: { setHex() {} }, emissive: { setHex() {} }, dispose() {} }; },
      MeshBasicMaterial: function () { return {}; },
      Group: function () { return { add() {} }; },
      Mesh: function () { return { position: makeVec3() }; }
    },
    components: registeredComponents,
    registerComponent(name, def) {
      registeredComponents[name] = def;
    }
  };

  const sandbox = {
    URL,
    TextEncoder,
    Uint8Array,
    Map,
    Set,
    Promise,
    console: { warn() {}, error() {}, log() {} },
    crypto: { getRandomValues(arr) { arr[0] = 3; return arr; } },
    location: { href: 'https://arteeh.com/' },
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = init?.detail; }
    },
    document,
    AFRAME,
    NAF,
    easyrtc,
    io: {},
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false, fired: false });
      return id;
    },
    clearTimeout(id) {
      const t = timers.find(x => x.id === id);
      if (t) t.cleared = true;
    },
    addEventListener() {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.module = { exports: {} };

  vm.runInNewContext(PRESENCE_SRC, sandbox, { filename: 'presence.js' });
  const api = sandbox.module.exports;

  return {
    api,
    room: sandbox.AWorldsRoom,
    sandbox,
    scene,
    body,
    rig,
    cam,
    left,
    right,
    events,
    peerConns,
    easyrtc,
    easyrtcCalls,
    adapterOpenCalled,
    adapterClosedCalled,
    NAF,
    nafReceived,
    legacyEntities,
    schemas,
    registeredComponents,
    timers
  };
}

describe('presence config, ICE, relayOnly and URL validation', () => {
  it('validates HTTPS and loopback server URLs and rejects unsafe schemes or credentials', () => {
    const { api } = createHarness();
    assert.equal(api.validateServerUrl('https://multiplayer.arteeh.com:8443/path'), 'https://multiplayer.arteeh.com:8443');
    assert.equal(api.validateServerUrl('http://localhost:8080'), 'http://localhost:8080');
    assert.equal(api.validateServerUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
    assert.equal(api.validateServerUrl('http://multiplayer.arteeh.com:8443'), null);
    assert.equal(api.validateServerUrl('https://user:pass@multiplayer.arteeh.com'), null);
    assert.equal(api.validateServerUrl('javascript:alert(1)'), null);
    assert.equal(api.validateServerUrl(''), null);
  });

  it('parses and sanitizes custom ICE servers and applies relayOnly to easyrtc', () => {
    const { api, easyrtc, easyrtcCalls } = createHarness();
    const parsed = api.parseIceServers(JSON.stringify([
      { urls: 'stun:stun.example.org:3478' },
      { urls: ['turns:turn.example.org:5349?transport=tcp'], username: 'u', credential: 'p' }
    ]));
    assert.equal(parsed.length, 2);
    assert.equal(parsed[1].username, 'u');
    assert.equal(api.parseIceServers('http://bad.example.org'), null);
    assert.equal(api.parseIceServers('[{bad json'), null);

    // Custom ICE + relayOnly
    api.applyIceConfig(easyrtc, { iceServers: parsed, relayOnly: true });
    assert.equal(easyrtcCalls.pcConfig.iceTransportPolicy, 'relay');
    assert.equal(easyrtcCalls.freshIce, false);
    assert.equal(easyrtcCalls.iceConfig.iceServers.length, 2);

    // Server ICE + relayOnly
    easyrtcCalls.iceConfig = null;
    api.applyIceConfig(easyrtc, { iceServers: null, relayOnly: true });
    assert.equal(easyrtcCalls.pcConfig.iceTransportPolicy, 'relay');
    assert.equal(easyrtcCalls.freshIce, true);
    assert.equal(easyrtcCalls.iceConfig, null);

    // Default all-candidates
    api.applyIceConfig(easyrtc, { iceServers: null, relayOnly: false });
    assert.equal(easyrtcCalls.pcConfig.iceTransportPolicy, 'all');
  });

  it('configures separate rooms and preserves SRI hashes and visitorPortal stats', async () => {
    const h = createHarness({
      dataset: { room: 'greenhouse', relayOnly: 'true' },
      metas: { 'presence-server': 'https://multiplayer.arteeh.com:8443' }
    });
    assert.equal(h.api.VENDOR_SCRIPTS.length, 3);
    assert.ok(h.api.VENDOR_SCRIPTS.every(s => s.integrity.startsWith('sha384-')));

    const cfg = h.api.readScriptConfig(h.sandbox.document);
    assert.equal(cfg.room, 'greenhouse');
    assert.equal(cfg.server, 'https://multiplayer.arteeh.com:8443');
    assert.equal(cfg.relayOnly, true);

    const ok = await h.room.connect({
      scene: h.scene,
      server: cfg.server,
      room: 'greenhouse',
      relayOnly: true,
      skipVendorLoad: true
    });
    assert.equal(ok, true);
    const ns = h.scene.getAttribute('networked-scene');
    assert.equal(ns.serverURL, 'https://multiplayer.arteeh.com:8443');
    assert.equal(ns.room, 'greenhouse');
    assert.equal(ns.app, 'greenhouse');
    assert.equal(ns.audio, false);
    assert.equal(ns.video, false);
    assert.equal(h.easyrtcCalls.pcConfig.iceTransportPolicy, 'relay');

    // Switch room to hub -> separate room & app
    await h.room.connect({
      scene: h.scene,
      server: 'https://relay2.example.org',
      room: 'hub',
      relayOnly: false,
      skipVendorLoad: true
    });
    const ns2 = h.scene.getAttribute('networked-scene');
    assert.equal(ns2.serverURL, 'https://relay2.example.org');
    assert.equal(ns2.room, 'hub');
    assert.equal(ns2.app, 'hub');

    h.sandbox.visitorPortal('portal-greenhouse');
    assert.deepEqual(plain(h.easyrtcCalls.wsEmits), [['portal', 'portal-greenhouse']]);
  });
});

describe('legacy NAF packet validation, fallback helmet, and safety-hidden filter', () => {
  it('validates legacy visitor packets and rejects spoofed or out-of-range packets', () => {
    const { api } = createHarness();
    const valid = api.validateNafPacket('peerA', 'u', {
      template: '#visitor-robot-v1',
      owner: 'peerA',
      isFirstSync: true,
      components: {
        0: { x: 1, y: 1.6, z: -2 },
        1: { x: 0, y: 90, z: 0 },
        2: 4
      }
    }, 'local1');
    assert.ok(valid);
    assert.equal(valid.networkId, 'visitor-peerA');
    assert.deepEqual(plain(valid.components.position), { x: 1, y: 1.6, z: -2 });
    assert.equal(valid.components[2], 4);

    // Spoofed owner rejected
    assert.equal(api.validateNafPacket('peerA', 'u', {
      template: '#visitor-robot-v1', owner: 'peerB', isFirstSync: true,
      components: { 0: { x: 0, y: 1, z: 0 }, 1: { x: 0, y: 0, z: 0 }, 2: 0 }
    }, 'local1'), null);

    // Out-of-bounds position rejected on first sync
    assert.equal(api.validateNafPacket('peerA', 'u', {
      template: '#visitor-robot-v1', owner: 'peerA', isFirstSync: true,
      components: { 0: { x: 99, y: 1, z: 0 }, 1: { x: 0, y: 0, z: 0 }, 2: 0 }
    }, 'local1'), null);

    // Self-packet rejected
    assert.equal(api.validateNafPacket('local1', 'u', {
      template: '#visitor-robot-v1', owner: 'local1', isFirstSync: false, components: {}
    }, 'local1'), null);
  });

  it('keeps legacy helmet visible until first valid pose arrives on channel 64, then swaps to remote aw-avatar', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });

    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});
    assert.equal(h.room.localId(), 'me1');
    assert.ok(h.events.some(e => e.name === 'aw-room-ready'));

    const pc = createFakePC();
    h.peerConns.set('peer1', pc);
    h.easyrtc.onPeerOpen('peer1');
    assert.deepEqual(plain(h.adapterOpenCalled), ['peer1']);
    assert.deepEqual(plain(h.room.peers()), ['peer1']);
    assert.equal(pc.channels.length, 1);
    assert.deepEqual(plain(pc.channels[0].options), { negotiated: true, id: 64, ordered: true });

    const remoteRig = h.room.rig('peer1');
    assert.ok(remoteRig);
    assert.equal(remoteRig.getAttribute('aw-remote'), 'peer1');
    assert.equal(remoteRig.getAttribute('visible'), false);
    const avAttr = remoteRig.getAttribute('aw-avatar');
    assert.equal(avAttr.src, '');
    assert.equal(avAttr.firstPersonHide, false);
    assert.equal(avAttr.camera, '#aw-remote-head-peer1');
    const headEl = remoteRig.querySelector('#aw-remote-head-peer1');
    assert.ok(headEl);
    assert.equal(headEl.hasAttribute('camera'), false);

    // Legacy NAF packet spawns helmet -> remains visible while no pose arrived
    h.NAF.connection.receivedData('peer1', 'u', {
      template: '#visitor-robot-v1', owner: 'peer1', isFirstSync: true,
      components: { 0: { x: 2, y: 1.6, z: -1 }, 1: { x: 0, y: 45, z: 0 }, 2: 2 }
    }, 'webrtc');
    const helmet = h.legacyEntities.get('visitor-peer1');
    assert.ok(helmet);
    assert.equal(helmet.getAttribute('visible'), true);
    assert.equal(remoteRig.getAttribute('visible'), false);

    // Invalid pose packet must NOT hide helmet
    pc.channels[0].receive(JSON.stringify({ k: 'pose', d: { r: [NaN, 0, 0, 0, 0, 0, 1], h: [0, 1.6, 0, 0, 0, 0, 1] } }));
    assert.equal(helmet.getAttribute('visible'), true);
    assert.equal(remoteRig.getAttribute('visible'), false);

    // Valid pose packet with tracked left hand -> hides helmet, shows aw-avatar rig, does not emit aw-peer-message
    const msgBefore = h.events.filter(e => e.name === 'aw-peer-message').length;
    pc.channels[0].receive(JSON.stringify({
      k: 'pose',
      d: {
        r: [3.5, 0.25, -4, 0, 0, 0, 1],
        h: [0, 1.55, 0, 0, 0.2, 0, 0.9798],
        l: [-0.25, 1.1, -0.3, 0, 0, 0, 1]
      }
    }));
    assert.equal(helmet.getAttribute('visible'), false);
    assert.equal(remoteRig.getAttribute('visible'), true);
    assert.equal(remoteRig.object3D.position.x, 3.5);
    assert.equal(remoteRig.getAttribute('aw-avatar').leftHand, '#aw-remote-left-peer1');
    assert.equal(remoteRig.getAttribute('aw-avatar').rightHand, '');
    assert.equal(h.events.filter(e => e.name === 'aw-peer-message').length, msgBefore);

    // Repeated NAF packets do not flash helmet or thrash visible attribute
    const rigSetsBefore = remoteRig.visibleSets.length;
    const helmetSetsBefore = helmet.visibleSets.length;
    h.NAF.connection.receivedData('peer1', 'u', {
      template: '#visitor-robot-v1', owner: 'peer1', isFirstSync: false,
      components: { 0: { x: 3.6, y: 1.6, z: -4 } }
    }, 'webrtc');
    assert.equal(remoteRig.visibleSets.length, rigSetsBefore);
    assert.equal(helmet.visibleSets.length, helmetSetsBefore);

    // Next pose interpolates smoothly instead of jumping instantaneously
    pc.channels[0].receive(JSON.stringify({
      k: 'pose',
      d: {
        r: [4.5, 0.25, -4, 0, 0, 0, 1],
        h: [0, 1.6, 0, 0, 0, 0, 1]
      }
    }));
    h.room._stepSync(200, 0.05);
    assert.ok(remoteRig.object3D.position.x > 3.5 && remoteRig.object3D.position.x < 4.5);
    assert.equal(remoteRig.getAttribute('aw-avatar').leftHand, '');
  });

  it('respects aw-safety-hidden on remote rig and never reveals rig or legacy helmet on NAF/pose/unblock', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    const pc = createFakePC();
    h.peerConns.set('peerS', pc);
    h.body.emit('clientConnected', { clientId: 'peerS' });
    const rig = h.room.rig('peerS');

    // User filter sets aw-safety-hidden on rig
    rig.setAttribute('aw-safety-hidden', '');

    // Legacy NAF packet arrives -> helmet immediately hidden and never shown
    h.NAF.connection.receivedData('peerS', 'u', {
      template: '#visitor-robot-v1', owner: 'peerS', isFirstSync: true,
      components: { 0: { x: 1, y: 1.6, z: -1 }, 1: { x: 0, y: 0, z: 0 }, 2: 0 }
    }, 'webrtc');
    const helmet = h.legacyEntities.get('visitor-peerS');
    assert.equal(helmet.getAttribute('visible'), false);
    assert.equal(rig.getAttribute('visible'), false);

    // First valid pose arrives -> still hidden!
    pc.channels[0].receive(JSON.stringify({
      k: 'pose',
      d: { r: [1, 0, -1, 0, 0, 0, 1], h: [0, 1.6, 0, 0, 0, 0, 1] }
    }));
    assert.equal(rig.getAttribute('visible'), false);
    assert.equal(helmet.getAttribute('visible'), false);

    // Subsequent NAF packet does not flash either entity
    const rigSets = rig.visibleSets.length;
    const helmetSets = helmet.visibleSets.length;
    h.NAF.connection.receivedData('peerS', 'u', {
      template: '#visitor-robot-v1', owner: 'peerS', isFirstSync: false,
      components: { 0: { x: 1.1, y: 1.6, z: -1 } }
    }, 'webrtc');
    assert.equal(rig.getAttribute('visible'), false);
    assert.equal(helmet.getAttribute('visible'), false);
    assert.equal(rig.visibleSets.length, rigSets);
    assert.equal(helmet.visibleSets.length, helmetSets);

    // Unblocking still respects aw-safety-hidden
    h.room.setBlocked('peerS', false);
    assert.equal(rig.getAttribute('visible'), false);
    assert.equal(helmet.getAttribute('visible'), false);
  });
});

describe('AWorldsRoom channel-open aw-peer-join, direct send, 16KiB cap, backpressure, blocking, and departure', () => {
  it('emits aw-peer-join when channel 64 opens so late-join metadata sends succeed immediately, with legacy fallback', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    let lateJoinSent = false;
    h.scene.addEventListener('aw-peer-join', ev => {
      if (ev.detail.id === 'peerLate') {
        lateJoinSent = h.room.send('peerLate', 'portal', { id: 'p1' });
      }
    });

    // Channel starts in 'connecting' state (real WebRTC behavior)
    const pc = createFakePC('connecting');
    h.peerConns.set('peerLate', pc);
    h.easyrtc.onPeerOpen('peerLate');
    assert.equal(h.events.filter(e => e.name === 'aw-peer-join' && e.detail.id === 'peerLate').length, 0);

    // Channel opens -> aw-peer-join fires -> late-join portal send succeeds immediately!
    pc.channels[0].open();
    assert.equal(h.events.filter(e => e.name === 'aw-peer-join' && e.detail.id === 'peerLate').length, 1);
    assert.equal(lateJoinSent, true);

    // Legacy peer that never opens channel 64 gets fallback aw-peer-join after timer
    const pcOld = createFakePC('connecting');
    h.peerConns.set('peerOld', pcOld);
    h.easyrtc.onPeerOpen('peerOld');
    assert.equal(h.events.filter(e => e.name === 'aw-peer-join' && e.detail.id === 'peerOld').length, 0);
    const activeTimers = h.timers.filter(t => !t.cleared);
    assert.equal(activeTimers.length, 1);
    activeTimers[0].fn();
    assert.equal(h.events.filter(e => e.name === 'aw-peer-join' && e.detail.id === 'peerOld').length, 1);

    // If channel opens after fallback, emits aw-peer-channel-open instead of duplicating aw-peer-join
    pcOld.channels[0].open();
    assert.equal(h.events.filter(e => e.name === 'aw-peer-join' && e.detail.id === 'peerOld').length, 1);
    assert.equal(h.events.filter(e => e.name === 'aw-peer-channel-open' && e.detail.id === 'peerOld').length, 1);
  });

  it('enforces allowed kinds, 16KiB UTF-8 cap, backpressure retry, and direct routing', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    const pc = createFakePC();
    h.peerConns.set('peer2', pc);
    h.body.emit('clientConnected', { clientId: 'peer2' });
    const dc = pc.channels[0];
    dc.sent.length = 0;

    // Public send rejects internal 'pose' and unknown kinds
    assert.equal(h.room.send('peer2', 'pose', { r: [], h: [] }), false);
    assert.equal(h.room.send('peer2', 'bogus', { a: 1 }), false);
    assert.equal(h.room.send('unknown', 'portal', { a: 1 }), false);

    // Valid feature kinds succeed
    assert.equal(h.room.send('peer2', 'portal', { url: 'https://arteeh.com/' }), true);
    assert.equal(h.room.send('peer2', 'avatar', { hash: 'abc' }), true);
    assert.equal(h.room.send('peer2', 'identity', { pub: 'npub1...' }), true);
    assert.equal(h.room.send('peer2', 'voice', { speaking: true }), true);
    assert.equal(dc.sent.length, 4);
    assert.deepEqual(JSON.parse(dc.sent[0]), { k: 'portal', d: { url: 'https://arteeh.com/' } });

    // Oversized > 16KiB UTF-8 rejected (multi-byte characters counted in bytes)
    const bigAscii = 'a'.repeat(16380);
    assert.equal(h.room.send('peer2', 'avatar', bigAscii), false);
    const bigUtf8 = '\u{1F600}'.repeat(4100); // 4100 * 4 = 16400 bytes
    assert.equal(h.room.send('peer2', 'avatar', bigUtf8), false);

    // Backpressure returns false for caller retry
    dc.bufferedAmount = 65536;
    assert.equal(h.room.send('peer2', 'avatar', { chunk: 1 }), false);
    dc.bufferedAmount = 0;
    assert.equal(h.room.send('peer2', 'avatar', { chunk: 1 }), true);

    // Incoming valid message emits aw-peer-message; >16KiB dropped
    dc.receive(JSON.stringify({ k: 'portal', d: { title: 'Hub' } }));
    const received = h.events.filter(e => e.name === 'aw-peer-message');
    assert.equal(received.length, 1);
    assert.deepEqual(plain(received[0].detail), { id: 'peer2', kind: 'portal', data: { title: 'Hub' } });
    dc.receive(JSON.stringify({ k: 'avatar', d: 'x'.repeat(17000) }));
    assert.equal(h.events.filter(e => e.name === 'aw-peer-message').length, 1);
  });

  it('blocks send/receive, hides remote rig and helmet, emits aw-peer-block, and cleans up on leave', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    const pc = createFakePC();
    h.peerConns.set('peer3', pc);
    h.body.emit('clientConnected', { clientId: 'peer3' });
    const dc = pc.channels[0];
    const rig = h.room.rig('peer3');

    dc.receive(JSON.stringify({ k: 'pose', d: { r: [1, 0, 1, 0, 0, 0, 1], h: [0, 1.6, 0, 0, 0, 0, 1] } }));
    assert.equal(rig.getAttribute('visible'), true);

    h.room.setBlocked('peer3', true);
    assert.equal(h.room.isBlocked('peer3'), true);
    assert.equal(rig.getAttribute('visible'), false);
    assert.equal(h.room.send('peer3', 'portal', { x: 1 }), false);
    assert.ok(h.events.some(e => e.name === 'aw-peer-block' && e.detail.id === 'peer3' && e.detail.blocked === true));

    const msgsBefore = h.events.filter(e => e.name === 'aw-peer-message').length;
    const nafBefore = h.nafReceived.length;
    dc.receive(JSON.stringify({ k: 'portal', d: { bad: true } }));
    h.NAF.connection.receivedData('peer3', 'u', {
      template: '#visitor-robot-v1', owner: 'peer3', isFirstSync: true,
      components: { 0: { x: 1, y: 1.6, z: 1 }, 1: { x: 0, y: 0, z: 0 }, 2: 1 }
    }, 'webrtc');
    assert.equal(h.events.filter(e => e.name === 'aw-peer-message').length, msgsBefore);
    assert.equal(h.nafReceived.length, nafBefore);

    h.room.setBlocked('peer3', false);
    assert.equal(rig.getAttribute('visible'), true);
    assert.equal(h.room.send('peer3', 'voice', { muted: false }), true);

    h.body.emit('clientDisconnected', { clientId: 'peer3' });
    h.easyrtc.onPeerClosed('peer3');
    assert.deepEqual(plain(h.room.peers()), []);
    assert.equal(h.room.rig('peer3'), null);
    assert.equal(rig.parentNode, null);
    assert.equal(dc.readyState, 'closed');
    assert.equal(h.events.filter(e => e.name === 'aw-peer-leave' && e.detail.id === 'peer3').length, 1);
  });
});

describe('local pose rate limiting and reconnect / disconnect lifecycle', () => {
  it('samples local rig at 12.5 Hz when moving and 1 Hz keepalive when idle, omitting untracked hands', async () => {
    const h = createHarness();
    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    const pc = createFakePC();
    h.peerConns.set('peer4', pc);
    h.body.emit('clientConnected', { clientId: 'peer4' });
    const dc = pc.channels[0];
    dc.sent.length = 0;

    h.room._stepSync(100, 0.016);
    assert.equal(dc.sent.length, 1);
    const first = JSON.parse(dc.sent[0]);
    assert.equal(first.k, 'pose');
    assert.equal(first.d.l, undefined);
    assert.equal(first.d.rt, undefined);
    assert.ok(dc.sent[0].length < 160);

    h.room._stepSync(200, 0.016);
    assert.equal(dc.sent.length, 1);
    h.room._stepSync(1150, 0.016);
    assert.equal(dc.sent.length, 2);

    h.rig.object3D.position.set(1.5, 0, -2);
    h.right.components['tracked-controls'] = { controller: { id: 'r' } };
    h.room._stepSync(1180, 0.016);
    assert.equal(dc.sent.length, 2);
    h.room._stepSync(1240, 0.016);
    assert.equal(dc.sent.length, 3);
    const moved = JSON.parse(dc.sent[2]);
    assert.equal(moved.d.r[0], 1.5);
    assert.equal(moved.d.l, undefined);
    assert.ok(Array.isArray(moved.d.rt));
  });

  it('emits aw-room-disconnect on server disconnect and manual disconnect, and reconnects with ICE re-applied', async () => {
    const h = createHarness();
    let reconnectCalls = 0;
    h.scene.components['networked-scene'] = {
      connect() { reconnectCalls += 1; }
    };

    await h.room.connect({
      scene: h.scene,
      server: 'https://multiplayer.arteeh.com:8443',
      room: 'hub',
      relayOnly: true,
      skipVendorLoad: true
    });
    h.NAF.clientId = 'me1';
    h.body.emit('connected', {});

    const pc = createFakePC();
    h.peerConns.set('peer5', pc);
    h.body.emit('clientConnected', { clientId: 'peer5' });
    assert.deepEqual(plain(h.room.peers()), ['peer5']);

    // External disconnect -> emits aw-room-disconnect, cleans peers, schedules reconnect
    h.easyrtc.webSocket = {connected: false};
    h.easyrtc.disconnectListener();
    assert.deepEqual(plain(h.room.peers()), []);
    assert.equal(h.room.isReady(), false);
    assert.equal(h.events.filter(e => e.name === 'aw-room-disconnect').length, 1);
    assert.equal(h.timers.filter(t => !t.cleared).length, 1);

    h.easyrtcCalls.pcConfig = null;
    h.timers[0].fired = true; h.timers[0].fn();
    assert.equal(reconnectCalls, 1);
    assert.equal(h.easyrtc.webSocket, null);
    assert.equal(h.easyrtcCalls.pcConfig.iceTransportPolicy, 'relay');

    h.NAF.clientId = 'me2';
    h.body.emit('connected', {});
    assert.equal(h.room.localId(), 'me2');
    assert.equal(h.room.isReady(), true);

    // Manual disconnect -> emits aw-room-disconnect and does not schedule reconnect
    h.room.disconnect();
    assert.equal(h.room.isReady(), false);
    assert.equal(h.easyrtcCalls.disconnected, 1);
    assert.equal(h.events.filter(e => e.name === 'aw-room-disconnect').length, 2);
    assert.equal(h.timers.filter(t => !t.cleared && !t.fired).length, 0);
  });
});
