import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VOICE_SRC = fs.readFileSync(path.join(__dirname, 'voice.js'), 'utf8');

const VALID_AUDIO_SDP = [
  'v=0',
  'o=- 1 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=rtpmap:111 opus/48000/2'
].join('\r\n') + '\r\n';

class Vector3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x; this.y = y; this.z = z;
  }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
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
    const l = Math.hypot(this.x, this.y, this.z);
    if (l > 0) { this.x /= l; this.y /= l; this.z /= l; }
    return this;
  }
}

class Quaternion {
  constructor(x = 0, y = 0, z = 0, w = 1) {
    this.x = x; this.y = y; this.z = z; this.w = w;
  }
}

class EventTargetStub {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    const set = this._listeners.get(type);
    if (set) set.delete(fn);
  }
  dispatchEvent(evt) {
    const set = this._listeners.get(evt.type);
    if (!set) return true;
    for (const fn of Array.from(set)) fn(evt);
    return true;
  }
  emit(type, detail) {
    return this.dispatchEvent({ type, detail, target: this });
  }
}

class ElementStub extends EventTargetStub {
  constructor(id = '', { x = 0, y = 0, z = 0, visible = true, avatarSrc = '' } = {}) {
    super();
    this.id = id;
    this.attributes = new Map();
    if (visible !== undefined) this.attributes.set('visible', visible);
    this.object3D = {
      visible,
      position: new Vector3(x, y, z),
      quaternion: new Quaternion(),
      getWorldPosition(out) { out.set(this.position.x, this.position.y, this.position.z); return out; },
      getWorldQuaternion(out) { out.x = this.quaternion.x; out.y = this.quaternion.y; out.z = this.quaternion.z; out.w = this.quaternion.w; return out; }
    };
    this.avatarLoads = [];
    this.components = {};
    if (avatarSrc !== null) {
      const self = this;
      this.components['aw-avatar'] = {
        data: { src: avatarSrc },
        load(src) {
          self.avatarLoads.push(src);
          this.data.src = src;
        }
      };
    }
  }
  setAttribute(name, value) {
    this.attributes.set(name, value);
    if (name === 'visible') this.object3D.visible = Boolean(value && value !== 'false');
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
}

class FakeMediaStreamTrack extends EventTargetStub {
  constructor(kind = 'audio') {
    super();
    this.kind = kind;
    this.enabled = true;
    this.readyState = 'live';
    this.stopped = false;
  }
  stop() {
    this.stopped = true;
    this.readyState = 'ended';
  }
  triggerExternalEnd() {
    this.readyState = 'ended';
    this.dispatchEvent({ type: 'ended', target: this });
    if (typeof this.onended === 'function') this.onended();
  }
}

class FakeMediaStream {
  constructor(tracks = []) {
    this._tracks = tracks;
  }
  getTracks() { return this._tracks.slice(); }
  getAudioTracks() { return this._tracks.filter((t) => t.kind === 'audio'); }
}

class FakeRTCPeerConnection {
  constructor(config = {}) {
    this.config = config;
    this.signalingState = 'stable';
    this.iceConnectionState = 'new';
    this.connectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.closed = false;
    this.transceivers = [];
    this.addedIce = [];
    this.onicecandidate = null;
    this.ontrack = null;
    this.oniceconnectionstatechange = null;
    this.onconnectionstatechange = null;
  }
  addTransceiver(kindOrTrack, opts = {}) {
    const track = typeof kindOrTrack === 'string' ? null : kindOrTrack;
    const kind = typeof kindOrTrack === 'string' ? kindOrTrack : kindOrTrack.kind;
    const tx = {
      kind,
      direction: opts.direction || 'sendrecv',
      sender: {
        track,
        replaced: [],
        replaceTrack(t) { this.track = t; this.replaced.push(t); return Promise.resolve(); }
      },
      receiver: { track: new FakeMediaStreamTrack(kind) }
    };
    this.transceivers.push(tx);
    return tx;
  }
  addTrack(track) {
    return this.addTransceiver(track, { direction: 'sendrecv' }).sender;
  }
  getTransceivers() { return this.transceivers; }
  getSenders() { return this.transceivers.map((t) => t.sender); }
  async createOffer() {
    return { type: 'offer', sdp: VALID_AUDIO_SDP };
  }
  async createAnswer() {
    return { type: 'answer', sdp: VALID_AUDIO_SDP };
  }
  async setLocalDescription(desc) {
    if (desc && desc.type === 'rollback') {
      this.localDescription = null;
      this.signalingState = 'stable';
      return;
    }
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    if (desc.type === 'offer') {
      this.signalingState = 'have-remote-offer';
      if (this.transceivers.length === 0) {
        this.addTransceiver('audio', { direction: 'recvonly' });
      }
    } else if (desc.type === 'answer') {
      this.signalingState = 'stable';
      this.iceConnectionState = 'connected';
      this.connectionState = 'connected';
    }
  }
  async addIceCandidate(c) {
    this.addedIce.push(c);
  }
  triggerRemoteAudio() {
    const track = new FakeMediaStreamTrack('audio');
    const stream = new FakeMediaStream([track]);
    if (this.ontrack) this.ontrack({ track, streams: [stream] });
    return { track, stream };
  }
  triggerIceCandidate(candidateObj) {
    if (this.onicecandidate) this.onicecandidate({ candidate: candidateObj });
  }
  close() {
    this.closed = true;
    this.signalingState = 'closed';
    this.iceConnectionState = 'closed';
    this.connectionState = 'closed';
  }
}

class FakeAudioContext {
  constructor({ initialState = 'running', canResume = () => true } = {}) {
    this.state = initialState;
    this._canResume = canResume;
    this.resumeCalls = 0;
    this.closed = false;
    this.destination = { id: 'dest' };
    this.listener = {
      positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 },
      forwardX: { value: 0 }, forwardY: { value: 0 }, forwardZ: { value: -1 },
      upX: { value: 0 }, upY: { value: 1 }, upZ: { value: 0 }
    };
    this.panners = [];
    this.gains = [];
  }
  createMediaStreamSource(stream) {
    return { stream, connected: null, disconnected: false, connect(n) { this.connected = n; }, disconnect() { this.disconnected = true; } };
  }
  createPanner() {
    const p = {
      panningModel: '', distanceModel: '', refDistance: 1, maxDistance: 20, rolloffFactor: 1,
      positionX: { value: 0 }, positionY: { value: 0 }, positionZ: { value: 0 },
      disconnected: false,
      connect(n) { this.connected = n; },
      disconnect() { this.disconnected = true; }
    };
    this.panners.push(p);
    return p;
  }
  createGain() {
    const g = {
      gain: { value: 1 },
      disconnected: false,
      connect(n) { this.connected = n; },
      disconnect() { this.disconnected = true; }
    };
    this.gains.push(g);
    return g;
  }
  resume() {
    this.resumeCalls++;
    if (this._canResume()) {
      this.state = 'running';
      return Promise.resolve();
    }
    return Promise.reject(new Error('Autoplay blocked'));
  }
  close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
}

class MemoryStorage {
  constructor(initial = {}) {
    this._map = new Map(Object.entries(initial));
  }
  getItem(k) { return this._map.has(k) ? this._map.get(k) : null; }
  setItem(k, v) { this._map.set(k, String(v)); }
  removeItem(k) { this._map.delete(k); }
}

function createHarness({
  localId = 'alice',
  schemaOverrides = {},
  easyrtc = undefined,
  roomRelayOnly = false,
  getUserMediaImpl = null,
  withMenu = true,
  storage = null,
  audioCtxOptions = null,
  audioPlayImpl = null
} = {}) {
  const registered = {};
  const createdPcs = [];
  const createdAudioCtxs = [];
  const createdAudioEls = [];
  const sentMessages = [];
  const micTracks = [];
  const blockedSet = new Set();
  const peerRigs = new Map();
  let sendAllowed = true;
  let vrMode = false;

  const scene = new ElementStub('scene');
  scene.is = (state) => state === 'vr-mode' && vrMode;
  const camera = new ElementStub('camera', { x: 0, y: 1.6, z: 0 });
  const left = new ElementStub('left');
  const right = new ElementStub('right');

  scene.querySelector = (sel) => {
    if (sel === '#camera') return camera;
    if (sel === '#left') return left;
    if (sel === '#right') return right;
    return null;
  };

  const panels = new Map();
  let menuRefreshCount = 0;
  let menuKeyboardActive = false;
  if (withMenu) {
    scene.components['aw-menu'] = {
      registerPanel(def) { panels.set(def.id, def); return true; },
      unregisterPanel(id) { return panels.delete(id); },
      selectPanel(id) { menuRefreshCount++; return panels.has(id); },
      refresh() { menuRefreshCount++; },
      _isKeyboardActive() { return menuKeyboardActive; }
    };
  }

  const room = {
    relayOnly: roomRelayOnly,
    peers() { return Array.from(peerRigs.keys()); },
    localId() { return localId; },
    rig(id) { return peerRigs.get(id) || null; },
    send(id, kind, data) {
      if (blockedSet.has(id)) return false;
      if (!sendAllowed) return false;
      sentMessages.push({ id, kind, data: JSON.parse(JSON.stringify(data)) });
      return true;
    },
    isBlocked(id) { return blockedSet.has(id); },
    setBlocked(id, blocked) {
      const next = Boolean(blocked);
      if (next) blockedSet.add(id);
      else blockedSet.delete(id);
      const rig = peerRigs.get(id);
      if (rig && next) rig.object3D.visible = false;
      scene.emit('aw-peer-block', { id, blocked: next });
    },
    // Helper for tests simulating incoming room message with block enforcement
    deliverMessage(id, kind, data) {
      if (blockedSet.has(id)) return false;
      scene.emit('aw-peer-message', { id, kind, data });
      return true;
    }
  };

  let gumCalls = 0;
  const win = new EventTargetStub();
  const doc = new EventTargetStub();
  doc.hidden = false;
  doc.createElement = (tag) => {
    const el = {
      tagName: String(tag || 'audio').toUpperCase(),
      autoplay: false,
      playsInline: false,
      muted: false,
      paused: false,
      srcObject: null,
      playCalls: 0,
      play() {
        this.playCalls++;
        if (audioPlayImpl) return audioPlayImpl(this);
        this.paused = false;
        return Promise.resolve();
      },
      pause() { this.paused = true; }
    };
    createdAudioEls.push(el);
    return el;
  };

  const localStorageObj = storage || new MemoryStorage();
  const sandbox = {
    console,
    TextEncoder,
    localStorage: localStorageObj,
    CustomEvent: class CustomEvent { constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; this.bubbles = Boolean(opts.bubbles); } },
    AFRAME: {
      THREE: { Vector3, Quaternion },
      registerComponent(name, def) { registered[name] = def; }
    },
    THREE: { Vector3, Quaternion },
    AWorldsRoom: room,
    easyrtc,
    RTCPeerConnection: class TrackedPC extends FakeRTCPeerConnection {
      constructor(cfg) { super(cfg); createdPcs.push(this); }
    },
    MediaStream: FakeMediaStream,
    AudioContext: class TrackedAudioContext extends FakeAudioContext {
      constructor() { super(audioCtxOptions || {}); createdAudioCtxs.push(this); }
    },
    navigator: {
      mediaDevices: {
        getUserMedia(constraints) {
          gumCalls++;
          if (getUserMediaImpl) return getUserMediaImpl(constraints);
          const track = new FakeMediaStreamTrack('audio');
          micTracks.push(track);
          return Promise.resolve(new FakeMediaStream([track]));
        }
      }
    },
    document: doc,
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    dispatchEvent: win.dispatchEvent.bind(win)
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(VOICE_SRC, sandbox, { filename: 'voice.js' });
  const def = registered['aw-voice'];
  assert.ok(def, 'aw-voice component should register');

  const data = {};
  for (const [k, spec] of Object.entries(def.schema)) data[k] = spec.default;
  Object.assign(data, schemaOverrides);

  const comp = Object.create(def);
  comp.el = scene;
  comp.data = data;
  scene.components['aw-voice'] = comp;
  comp.init();

  function addPeer(id, opts = {}) {
    const rig = new ElementStub('remote-' + id, opts);
    peerRigs.set(id, rig);
    scene.emit('aw-peer-join', { id, rig });
    return rig;
  }

  function removePeer(id) {
    peerRigs.delete(id);
    scene.emit('aw-peer-leave', { id });
  }

  return {
    sandbox, scene, camera, left, right, room, comp, doc, storage: localStorageObj,
    createdPcs, createdAudioCtxs, createdAudioEls, sentMessages, micTracks, panels,
    addPeer, removePeer,
    getGumCalls: () => gumCalls,
    getMenuRefreshCount: () => menuRefreshCount,
    setSendAllowed: (v) => { sendAllowed = v; },
    setMenuKeyboardActive: (v) => { menuKeyboardActive = v; },
    setVrMode: (v) => {
      vrMode = Boolean(v);
      scene.emit(vrMode ? 'enter-vr' : 'exit-vr', {});
    },
    emitWindow: (type, evt) => win.dispatchEvent(Object.assign({ type }, evt)),
    emitDoc: (type, evt) => doc.dispatchEvent(Object.assign({ type }, evt))
  };
}

function flushMicrotasks() {
  return new Promise((r) => setTimeout(r, 15));
}

test('defaults Hear others to on with mic off and zero getUserMedia on join; honours prior explicit mute', () => {
  // Fresh user: Hear others ON, Microphone Off, zero capture on join
  const h = createHarness({ localId: 'bob' });
  h.addPeer('alice', { x: 2, y: 0, z: 0 });
  const s = h.comp.getState();
  assert.equal(s.listenEnabled, true);
  assert.equal(s.micMode, 'off');
  assert.equal(s.micEnabled, false);
  assert.equal(s.transmitting, false);
  assert.equal(h.getGumCalls(), 0);
  // Receive-only voice PC opens so visitor can hear others without capturing mic
  assert.equal(h.createdPcs.length, 1);
  assert.equal(h.createdPcs[0].transceivers[0].direction, 'recvonly');
  assert.equal(h.createdPcs[0].transceivers[0].sender.track, null);
  // Does not write localStorage until user makes an explicit choice
  assert.equal(h.storage.getItem('aw-voice:prefs:v1'), null);

  // User explicitly mutes Hear others -> persists preference and tears down PC
  h.comp.setListenEnabled(false);
  assert.equal(h.comp.getState().listenEnabled, false);
  assert.equal(h.createdPcs[0].closed, true);
  assert.equal(JSON.parse(h.storage.getItem('aw-voice:prefs:v1')).listenEnabled, false);

  // Returning user with prior explicit mute starts with Hear others OFF, 0 PCs, 0 getUserMedia
  const returning = createHarness({ localId: 'bob', storage: h.storage });
  returning.addPeer('alice', { x: 2, y: 0, z: 0 });
  assert.equal(returning.comp.getState().listenEnabled, false);
  assert.equal(returning.comp.getState().micMode, 'off');
  assert.equal(returning.getGumCalls(), 0);
  assert.equal(returning.createdPcs.length, 0);
  assert.equal(returning.sentMessages.length, 0);
  // Interaction does NOT unexpectedly unmute an explicitly muted user
  returning.emitWindow('pointerdown', {});
  assert.equal(returning.comp.getState().listenEnabled, false);
  assert.equal(returning.createdAudioCtxs.length, 0);

  // Corrupted storage falls back safely to default ON
  const corrupt = createHarness({ storage: new MemoryStorage({ 'aw-voice:prefs:v1': '{bad-json' }) });
  assert.equal(corrupt.comp.getState().listenEnabled, true);
});

test('explicit mic selector (Off/On/Push-to-talk), PTT desktop+XR+focus loss, and complete track stop on Off/disconnect', async () => {
  const h = createHarness({ localId: 'bob' });
  h.addPeer('alice', { x: 2, y: 0, z: 0 });
  assert.equal(h.getGumCalls(), 0);

  // Deliberately select Push-to-talk -> requests getUserMedia once, starts NOT transmitting
  const ok = await h.comp.setMicMode('ptt');
  assert.equal(ok, true);
  assert.equal(h.getGumCalls(), 1);
  assert.equal(h.micTracks.length, 1);
  assert.equal(h.comp.getState().micMode, 'ptt');
  assert.equal(h.comp.getState().micEnabled, true);
  assert.equal(h.comp.isTransmitting(), false);
  assert.equal(h.micTracks[0].enabled, false);

  // Desktop PTT key ('v') press & release
  h.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  assert.equal(h.comp.isTransmitting(), true);
  assert.equal(h.micTracks[0].enabled, true);
  h.emitWindow('keyup', { key: 'v' });
  assert.equal(h.comp.isTransmitting(), false);
  assert.equal(h.micTracks[0].enabled, false);

  // Loss of focus (blur and document.hidden) releases PTT immediately
  h.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  assert.equal(h.comp.isTransmitting(), true);
  h.emitWindow('blur', {});
  assert.equal(h.comp.isTransmitting(), false);
  assert.equal(h.micTracks[0].enabled, false);

  h.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  assert.equal(h.comp.isTransmitting(), true);
  h.doc.hidden = true;
  h.emitDoc('visibilitychange', {});
  assert.equal(h.comp.isTransmitting(), false);
  h.doc.hidden = false;

  // Ignored when typing in an input or aw-menu virtual keyboard is open
  h.emitWindow('keydown', { key: 'v', target: { tagName: 'INPUT' } });
  assert.equal(h.comp.isTransmitting(), false);
  h.setMenuKeyboardActive(true);
  h.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  assert.equal(h.comp.isTransmitting(), false);
  h.setMenuKeyboardActive(false);

  // XR held button (#left xbuttondown / xbuttonup) + exit-vr release
  h.left.emit('xbuttondown', {});
  assert.equal(h.comp.isTransmitting(), true);
  assert.equal(h.micTracks[0].enabled, true);
  h.left.emit('xbuttonup', {});
  assert.equal(h.comp.isTransmitting(), false);
  h.left.emit('xbuttondown', {});
  assert.equal(h.comp.isTransmitting(), true);
  h.scene.emit('exit-vr', {});
  assert.equal(h.comp.isTransmitting(), false);

  // Switching Push-to-talk -> On reuses live track without another getUserMedia call
  assert.equal(await h.comp.setMicMode('on'), true);
  assert.equal(h.getGumCalls(), 1);
  assert.equal(h.comp.getState().micMode, 'on');
  assert.equal(h.comp.isTransmitting(), true);
  assert.equal(h.micTracks[0].enabled, true);

  // Switching to Off stops capture immediately; keeps recvonly PC open while Hear others is ON
  assert.equal(await h.comp.setMicMode('off'), true);
  assert.equal(h.micTracks[0].stopped, true);
  assert.equal(h.comp.getState().micMode, 'off');
  assert.equal(h.comp.getState().micEnabled, false);
  assert.equal(h.comp.isTransmitting(), false);
  assert.equal(h.createdPcs[0].closed, false);
  assert.equal(h.createdPcs[0].transceivers[0].direction, 'recvonly');
  assert.equal(h.createdPcs[0].transceivers[0].sender.track, null);

  // When Hear others is OFF, switching mic to Off tears down voice PC too
  h.comp.setListenEnabled(false);
  assert.equal(h.createdPcs[0].closed, true);
  h.comp.setListenEnabled(true);

  // Re-enable mic and verify aw-room-disconnect stops capture, resets mic to Off, keeps Hear others
  assert.equal(await h.comp.setMicMode('on'), true);
  assert.equal(h.micTracks.length, 2);
  assert.equal(h.micTracks[1].stopped, false);
  h.scene.emit('aw-room-disconnect', {});
  assert.equal(h.micTracks[1].stopped, true);
  assert.equal(h.comp.getState().micMode, 'off');
  assert.equal(h.comp.getState().micEnabled, false);
  assert.equal(h.comp.getState().listenEnabled, true);
});

test('cancels in-flight getUserMedia if disabled before permission resolves', async () => {
  let resolveGum;
  const pendingTrack = new FakeMediaStreamTrack('audio');
  const h = createHarness({
    getUserMediaImpl: () => new Promise((res) => { resolveGum = () => res(new FakeMediaStream([pendingTrack])); })
  });
  const p = h.comp.enableMic();
  h.comp.disableMic();
  resolveGum();
  const ok = await p;
  assert.equal(ok, false);
  assert.equal(pendingTrack.stopped, true);
  assert.equal(h.comp.getState().micEnabled, false);
});

test('two-peer audio-only WebRTC handshake, spatial attenuation, and signaling validation', async () => {
  // Connect two independent harnesses through a shared message bus
  const alice = createHarness({ localId: 'alice' });
  const bob = createHarness({ localId: 'bob' });
  const rigBobOnAlice = alice.addPeer('bob', { x: 1, y: 0, z: 0 });
  bob.addPeer('alice', { x: -1, y: 0, z: 0 });

  const forward = (from, to, fromId) => {
    while (from.sentMessages.length > 0) {
      const m = from.sentMessages.shift();
      assert.equal(m.kind, 'voice');
      // Never leak iceServers on wire
      assert.equal('iceServers' in m.data, false);
      to.room.deliverMessage(fromId, m.kind, m.data);
    }
  };

  alice.comp.setListenEnabled(true);
  bob.comp.setListenEnabled(true);
  await bob.comp.enableMic();
  await flushMicrotasks();

  // Exchange signaling to steady state
  for (let i = 0; i < 4; i++) {
    forward(alice, bob, 'alice');
    forward(bob, alice, 'bob');
    await flushMicrotasks();
  }

  const alicePc = alice.comp._peers.get('bob').pc;
  const bobPc = bob.comp._peers.get('alice').pc;
  assert.ok(alicePc && bobPc);
  assert.equal(bobPc.signalingState, 'stable');
  assert.equal(alicePc.signalingState, 'stable');

  // Trickled ICE works
  bobPc.triggerIceCandidate({ candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
  forward(bob, alice, 'bob');
  await flushMicrotasks();
  assert.equal(alicePc.addedIce.length, 1);

  // Oversized SDP (>12 KiB) and video SDP are rejected
  const hugeSdp = VALID_AUDIO_SDP + 'a=' + 'x'.repeat(13000) + '\r\n';
  alice.room.deliverMessage('bob', 'voice', { t: 'offer', sdp: hugeSdp });
  alice.room.deliverMessage('bob', 'voice', { t: 'offer', sdp: VALID_AUDIO_SDP + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\n' });
  await flushMicrotasks();
  assert.equal(alice.sentMessages.length, 0);

  // Attach remote audio on Alice and verify spatial panner + distance attenuation
  const { track } = alicePc.triggerRemoteAudio();
  alice.tickAt = (t) => alice.comp.tick(t);
  alice.comp.tick(100);
  const psNear = alice.comp.getPeerState('bob');
  assert.ok(psNear.attenuation > 0.9, `expected near attenuation > 0.9, got ${psNear.attenuation}`);
  assert.equal(track.enabled, true);

  // Move Bob farther (8m) -> attenuated; beyond maxDistance (25m) -> 0 gain
  rigBobOnAlice.object3D.position.set(8, 0, 0);
  alice.comp.tick(200);
  const psMid = alice.comp.getPeerState('bob');
  assert.ok(psMid.attenuation < psNear.attenuation && psMid.attenuation > 0);

  rigBobOnAlice.object3D.position.set(25, 0, 0);
  alice.comp.tick(300);
  const psFar = alice.comp.getPeerState('bob');
  assert.equal(psFar.attenuation, 0);
  assert.equal(alice.comp._audioCtx.gains[0].gain.value, 0);
});

test('inherits iceTransportPolicy relay from EasyRTC PC and filters non-relay ICE', async () => {
  const easyrtc = {
    getPeerConnectionByUserId(id) {
      assert.equal(id, 'alice');
      return {
        getConfiguration() {
          return {
            iceTransportPolicy: 'relay',
            iceServers: [
              { urls: 'stun:stun.example.org:3478' },
              { urls: 'turns:turn.example.org:5349', username: 'u', credential: 'secret' }
            ]
          };
        }
      };
    }
  };
  const h = createHarness({ localId: 'bob', easyrtc });
  h.addPeer('alice', { x: 2, y: 0, z: 0 });
  h.comp.setListenEnabled(true);
  await flushMicrotasks();

  assert.equal(h.createdPcs.length, 1);
  const pc = h.createdPcs[0];
  assert.equal(pc.config.iceTransportPolicy, 'relay');
  assert.deepEqual(JSON.parse(JSON.stringify(pc.config.iceServers)), [{ urls: 'turns:turn.example.org:5349', username: 'u', credential: 'secret' }]);
  assert.equal(h.comp.getPeerState('alice').relayOnly, true);

  // Outbound host & srflx ICE candidates are dropped; relay passes
  h.sentMessages.length = 0;
  pc.triggerIceCandidate({ candidate: 'candidate:1 1 udp 2122260223 192.0.2.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
  pc.triggerIceCandidate({ candidate: 'candidate:2 1 udp 1686052607 198.51.100.1 5001 typ srflx', sdpMid: '0', sdpMLineIndex: 0 });
  assert.equal(h.sentMessages.length, 0);

  pc.triggerIceCandidate({ candidate: 'candidate:3 1 udp 41885439 203.0.113.5 6000 typ relay', sdpMid: '0', sdpMLineIndex: 0 });
  assert.equal(h.sentMessages.length, 1);
  assert.match(h.sentMessages[0].data.candidate.candidate, /typ relay/);

  // Inbound host candidate is also dropped in relay-only mode
  await pc.setRemoteDescription({ type: 'answer', sdp: VALID_AUDIO_SDP });
  h.room.deliverMessage('alice', 'voice', { t: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 192.0.2.2 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } });
  h.room.deliverMessage('alice', 'voice', { t: 'ice', candidate: { candidate: 'candidate:2 1 udp 1 203.0.113.9 5000 typ relay', sdpMid: '0', sdpMLineIndex: 0 } });
  await flushMicrotasks();
  assert.equal(pc.addedIce.length, 1);
  assert.match(pc.addedIce[0].candidate, /typ relay/);
});

test('fails closed when relay-only lacks TURN servers or EasyRTC config is unavailable', async () => {
  // Case 1: EasyRTC says relay, but only STUN server exists -> fail closed
  const stunOnlyRtc = {
    getPeerConnectionByUserId() {
      return { getConfiguration: () => ({ iceTransportPolicy: 'relay', iceServers: [{ urls: 'stun:stun.example.org' }] }) };
    }
  };
  const h1 = createHarness({ localId: 'bob', easyrtc: stunOnlyRtc });
  const errs1 = [];
  h1.scene.addEventListener('aw-voice-error', (e) => errs1.push(e.detail.code));
  h1.addPeer('alice', { x: 2, y: 0, z: 0 });
  h1.comp.setListenEnabled(true);
  await flushMicrotasks();
  assert.equal(h1.createdPcs.length, 0);
  assert.equal(h1.sentMessages.length, 0);
  assert.ok(errs1.includes('relay-servers-missing'));

  // Case 2: EasyRTC present, getPeerConnectionByUserId returns null / throws -> fail closed
  const missingRtc = { getPeerConnectionByUserId() { return null; } };
  const h2 = createHarness({ localId: 'bob', easyrtc: missingRtc });
  const errs2 = [];
  h2.scene.addEventListener('aw-voice-error', (e) => errs2.push(e.detail.code));
  h2.addPeer('alice', { x: 2, y: 0, z: 0 });
  h2.comp.setListenEnabled(true);
  await flushMicrotasks();
  assert.equal(h2.createdPcs.length, 0);
  assert.equal(h2.sentMessages.length, 0);
  assert.ok(errs2.includes('easyrtc-pc-unavailable'));

  // Case 3: room.relayOnly === true with no EasyRTC -> fail closed
  const h3 = createHarness({ localId: 'bob', roomRelayOnly: true });
  h3.addPeer('alice', { x: 2, y: 0, z: 0 });
  h3.comp.setListenEnabled(true);
  await flushMicrotasks();
  assert.equal(h3.createdPcs.length, 0);
  assert.equal(h3.sentMessages.length, 0);
});

test('local mute, block (including portal suppression), personal space, avatar filter, and aw-safety-hidden without revealing unposed rigs', async () => {
  const h = createHarness({ localId: 'zoe' });
  const rigA = h.addPeer('alice', { x: 2, y: 0, z: 0, visible: true, avatarSrc: 'https://example.com/alice.glb' });
  const rigC = h.addPeer('carol', { x: 3, y: 0, z: 0, visible: true, avatarSrc: 'https://example.com/carol.glb' });
  // Unposed legacy peer starts hidden (visible: false)
  const rigLegacy = h.addPeer('dave', { x: 4, y: 0, z: 0, visible: false, avatarSrc: '' });
  assert.equal(rigLegacy.object3D.visible, false);
  assert.equal(rigLegacy.hasAttribute('aw-safety-hidden'), false);

  // Track portals surfaced by peers on scene
  const surfacedPortals = [];
  h.scene.addEventListener('aw-peer-message', (e) => {
    if (e.detail.kind === 'portal') surfacedPortals.push(e.detail.id);
  });

  h.comp.setListenEnabled(true);
  await h.comp.enableMic();
  await flushMicrotasks();

  // Attach remote audio for alice & carol
  const pcA = h.comp._peers.get('alice').pc;
  const pcC = h.comp._peers.get('carol').pc;
  const audioA = pcA.triggerRemoteAudio();
  const audioC = pcC.triggerRemoteAudio();
  h.comp.tick(100);

  // Local mute silences alice only
  h.comp.setMuted('alice', true);
  assert.equal(audioA.track.enabled, false);
  assert.equal(audioC.track.enabled, true);
  h.comp.setMuted('alice', false);
  assert.equal(audioA.track.enabled, true);

  // Block alice: delegates to room, closes PC, stops voice transmit, hides with aw-safety-hidden, blocks portals
  h.sentMessages.length = 0;
  h.comp.setBlocked('alice', true);
  assert.equal(h.room.isBlocked('alice'), true);
  assert.equal(pcA.closed, true);
  assert.equal(rigA.hasAttribute('aw-safety-hidden'), true);
  assert.equal(rigA.object3D.visible, false);
  // Blocked peer cannot surface portals or voice
  assert.equal(h.room.deliverMessage('alice', 'portal', { url: 'https://evil.example/' }), false);
  assert.equal(h.room.deliverMessage('carol', 'portal', { url: 'https://good.example/' }), true);
  assert.deepEqual(surfacedPortals, ['carol']);
  // No outbound voice sent to blocked peer
  assert.equal(h.sentMessages.some((m) => m.id === 'alice'), false);

  // Unblock alice removes aw-safety-hidden and restores previously visible rig
  h.comp.setBlocked('alice', false);
  assert.equal(rigA.hasAttribute('aw-safety-hidden'), false);
  assert.equal(rigA.object3D.visible, true);

  // Personal space hides carol when too close and reveals when stepping back
  rigC.object3D.position.set(0.3, 0, 0);
  h.comp.tick(200);
  assert.equal(h.comp.getPeerState('carol').inPersonalSpace, true);
  assert.equal(rigC.hasAttribute('aw-safety-hidden'), true);
  assert.equal(rigC.object3D.visible, false);

  rigC.object3D.position.set(1.5, 0, 0);
  h.comp.tick(300);
  assert.equal(h.comp.getPeerState('carol').inPersonalSpace, false);
  assert.equal(rigC.hasAttribute('aw-safety-hidden'), false);
  assert.equal(rigC.object3D.visible, true);

  // Avatar filter 'fallback' switches to built-in robot (''), 'all' restores original src
  h.comp.setAvatarFilter('fallback');
  assert.deepEqual(rigC.avatarLoads, ['']);
  h.comp.setAvatarFilter('all');
  assert.deepEqual(rigC.avatarLoads, ['', 'https://example.com/carol.glb']);

  // Hide and unhide unposed legacy rig: sets then removes aw-safety-hidden, NEVER reveals it
  h.comp.setAvatarHidden('dave', true);
  assert.equal(rigLegacy.hasAttribute('aw-safety-hidden'), true);
  assert.equal(rigLegacy.object3D.visible, false);
  h.comp.setAvatarHidden('dave', false);
  assert.equal(rigLegacy.hasAttribute('aw-safety-hidden'), false);
  assert.equal(rigLegacy.object3D.visible, false);
});

test('backpressure queue retries on tick, reconnect preserves safety state, and People panel works', async () => {
  const h = createHarness({ localId: 'bob' });
  h.addPeer('alice', { x: 2, y: 0, z: 0 });
  h.setSendAllowed(false);

  h.comp.setListenEnabled(true);
  await flushMicrotasks();
  assert.equal(h.sentMessages.length, 0);
  assert.ok(h.comp._peers.get('alice').outbox.length > 0);

  // Releasing backpressure flushes queued offer on next tick
  h.setSendAllowed(true);
  h.comp.tick(500);
  assert.ok(h.sentMessages.some((m) => m.id === 'alice' && m.data.t === 'offer'));

  // People panel registered on aw-menu
  const panel = h.panels.get('people');
  assert.ok(panel, 'People panel should be registered');
  const overview = panel.getItems();
  const aliceBtn = overview.find((i) => i.id === 'person-alice');
  assert.ok(aliceBtn);
  aliceBtn.onClick();
  const detail = panel.getItems();
  const blockToggle = detail.find((i) => i.id === 'peer-block');
  assert.ok(blockToggle);
  blockToggle.onChange(true);
  assert.equal(h.comp.isBlocked('alice'), true);

  // Simulate reconnect (aw-room-ready): persisted block survives and re-enforces
  h.scene.emit('aw-room-ready', {});
  assert.equal(h.comp.isBlocked('alice'), true);
  assert.equal(h.comp.getPeerState('alice').hasVoicePc, false);

  // Clean removal unregisters People panel
  h.comp.remove();
  assert.equal(h.panels.has('people'), false);
});

test('mic denial, open-mic mode, easyrtc error fail-closed, late avatar fallback, and pagehide cleanup', async () => {
  const denied = createHarness({
    getUserMediaImpl: () => Promise.reject(new Error('Permission dismissed'))
  });
  const errs = [];
  denied.scene.addEventListener('aw-voice-error', (e) => errs.push(e.detail.code));
  assert.equal(await denied.comp.enableMic(), false);
  assert.equal(denied.comp.getState().micEnabled, false);
  assert.ok(errs.includes('mic-denied'));

  // EasyRTC throwing on getConfiguration fails closed
  const throwingRtc = {
    getPeerConnectionByUserId() {
      return { getConfiguration() { throw new Error('boom'); } };
    }
  };
  const hErr = createHarness({ localId: 'zoe', easyrtc: throwingRtc });
  hErr.addPeer('alice', { x: 2, y: 0, z: 0 });
  hErr.comp.setListenEnabled(true);
  await flushMicrotasks();
  assert.equal(hErr.createdPcs.length, 0);
  assert.equal(hErr.sentMessages.length, 0);

  // Open mic mode + late aw-avatar-loaded under fallback + pagehide stops capture
  const h = createHarness({ localId: 'zoe' });
  const rig = h.addPeer('alice', { x: 2, y: 0, z: 0, visible: true, avatarSrc: '' });
  h.comp.setAvatarFilter('fallback');
  h.scene.dispatchEvent({
    type: 'aw-avatar-loaded',
    target: rig,
    detail: { src: 'https://example.com/late.glb', isFallback: false }
  });
  assert.deepEqual(rig.avatarLoads, ['', '']);
  h.comp.setAvatarFilter('all');
  assert.deepEqual(rig.avatarLoads, ['', '', 'https://example.com/late.glb']);

  assert.equal(await h.comp.enableMic(), true);
  h.comp.setPttEnabled(false);
  assert.equal(h.comp.isTransmitting(), true);
  assert.equal(h.micTracks[0].enabled, true);

  h.emitWindow('pagehide', {});
  assert.equal(h.micTracks[0].stopped, true);
  assert.equal(h.comp.getState().micEnabled, false);
  assert.equal(h.comp.getState().listenEnabled, false);
});

test('handles browser playback restrictions and resumes on first permitted interaction', async () => {
  let allowAutoplay = false;
  const h = createHarness({
    localId: 'bob',
    audioCtxOptions: { initialState: 'suspended', canResume: () => allowAutoplay },
    audioPlayImpl: (el) => {
      if (!allowAutoplay) {
        el.paused = true;
        return Promise.reject(new Error('NotAllowedError'));
      }
      el.paused = false;
      return Promise.resolve();
    }
  });
  h.addPeer('alice', { x: 2, y: 0, z: 0 });
  await flushMicrotasks();

  // Remote audio arrives while browser blocks autoplay
  h.createdPcs[0].triggerRemoteAudio();
  await flushMicrotasks();

  assert.equal(h.comp.getState().listenEnabled, true);
  assert.equal(h.comp.getState().playbackBlocked, true);
  assert.equal(h.createdAudioCtxs[0].state, 'suspended');

  const panel = h.panels.get('people');
  assert.ok(panel.getItems().some((i) => i.id === 'voice-resume-audio'), 'resume prompt should appear while blocked');

  // Non-permitted event that fails to unlock keeps playbackBlocked true and stays armed
  h.emitWindow('pointerdown', {});
  await flushMicrotasks();
  assert.equal(h.comp.getState().playbackBlocked, true);

  // First permitted user interaction unlocks AudioContext and audio element
  allowAutoplay = true;
  h.emitWindow('keydown', { key: 'w' });
  await flushMicrotasks();

  assert.equal(h.comp.getState().playbackBlocked, false);
  assert.equal(h.createdAudioCtxs[0].state, 'running');
  assert.equal(h.createdAudioEls[0].paused, false);
  assert.equal(panel.getItems().some((i) => i.id === 'voice-resume-audio'), false);

  // Disarmed after unlock: subsequent clicks do not call resume() again
  const callsAfterUnlock = h.createdAudioCtxs[0].resumeCalls;
  h.emitWindow('click', {});
  await flushMicrotasks();
  assert.equal(h.createdAudioCtxs[0].resumeCalls, callsAfterUnlock);
});

test('People panel simplifies to Hear others and one Microphone selector showing transmitting state and relevant push control', async () => {
  const h = createHarness({ localId: 'bob' });
  const panel = h.panels.get('people');
  assert.ok(panel);

  // Overview has "Hear others" toggle + single Microphone selector, no separate voice-ptt toggle
  let items = panel.getItems();
  const hearToggle = items.find((i) => i.id === 'voice-listen');
  const micBtn = items.find((i) => i.id === 'voice-mic');
  assert.ok(hearToggle);
  assert.equal(hearToggle.label, 'Hear others');
  assert.equal(hearToggle.value, true);
  assert.ok(micBtn);
  assert.equal(micBtn.label, 'Microphone: Off');
  assert.equal(items.find((i) => i.id === 'voice-ptt'), undefined);

  // Open Microphone chooser: shows Off, On, Push-to-talk with desktop push control (Hold V)
  micBtn.onClick();
  let chooser = panel.getItems();
  assert.ok(chooser.find((i) => i.id === 'voice-mic-off'));
  assert.ok(chooser.find((i) => i.id === 'voice-mic-on'));
  const pttChoice = chooser.find((i) => i.id === 'voice-mic-ptt');
  assert.ok(pttChoice);
  assert.match(pttChoice.label, /Hold V/);

  // Selecting Push-to-talk requests capture and returns to People overview
  pttChoice.onClick();
  await flushMicrotasks();
  assert.equal(h.comp.getState().micMode, 'ptt');
  items = panel.getItems();
  assert.equal(items.find((i) => i.id === 'voice-mic').label, 'Microphone: Push-to-talk (Hold V)');

  // Holding V shows Transmitting on the Microphone row
  h.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  items = panel.getItems();
  assert.match(items.find((i) => i.id === 'voice-mic').label, /Transmitting/);
  assert.equal(items.find((i) => i.id === 'voice-mic').primary, true);
  h.emitWindow('keyup', { key: 'v' });

  // Entering VR switches relevant push control to Hold Left X
  h.setVrMode(true);
  assert.equal(h.comp.getState().pttControl, 'Hold Left X');
  items = panel.getItems();
  assert.equal(items.find((i) => i.id === 'voice-mic').label, 'Microphone: Push-to-talk (Hold Left X)');

  // Exiting VR returns to Hold V
  h.setVrMode(false);
  assert.equal(h.comp.getState().pttControl, 'Hold V');

  // External mic track end cleanly transitions back to Off
  h.micTracks[0].triggerExternalEnd();
  assert.equal(h.comp.getState().micMode, 'off');
  assert.equal(h.comp.getState().micEnabled, false);
});

test('two-way spatial audio from default join with zero initial capture and clean renegotiation', async () => {
  const alice = createHarness({ localId: 'alice' });
  const bob = createHarness({ localId: 'bob' });

  const wire = (from, to) => {
    const origSend = from.room.send.bind(from.room);
    from.room.send = (id, kind, data) => {
      const ok = origSend(id, kind, data);
      if (ok && id === to.room.localId()) {
        setTimeout(() => to.room.deliverMessage(from.room.localId(), kind, data), 0);
      }
      return ok;
    };
  };
  wire(alice, bob);
  wire(bob, alice);

  const bobRigOnAlice = alice.addPeer('bob', { x: 2, y: 0, z: 0 });
  const aliceRigOnBob = bob.addPeer('alice', { x: -2, y: 0, z: 0 });
  await flushMicrotasks();

  // Neither side called getUserMedia on join, yet recvonly audio PCs are already connected
  assert.equal(alice.getGumCalls(), 0);
  assert.equal(bob.getGumCalls(), 0);
  assert.equal(alice.createdPcs.length, 1);
  assert.equal(bob.createdPcs.length, 1);
  assert.equal(bob.comp.getPeerState('alice').connected, true);

  // Alice enables On, Bob enables Push-to-talk and holds V -> both renegotiate to sendrecv
  assert.equal(await alice.comp.setMicMode('on'), true);
  assert.equal(await bob.comp.setMicMode('ptt'), true);
  bob.emitWindow('keydown', { key: 'v', target: { tagName: 'BODY' } });
  await flushMicrotasks();

  assert.equal(alice.comp.isTransmitting(), true);
  assert.equal(bob.comp.isTransmitting(), true);
  assert.equal(alice.createdPcs[0].transceivers[0].direction, 'sendrecv');
  assert.equal(bob.createdPcs[0].transceivers[0].direction, 'sendrecv');

  // Both receive remote spatial audio with HRTF panners & distance attenuation
  alice.createdPcs[0].triggerRemoteAudio();
  bob.createdPcs[0].triggerRemoteAudio();
  alice.comp.tick(100);
  bob.comp.tick(100);

  const aPeer = alice.comp._peers.get('bob');
  const bPeer = bob.comp._peers.get('alice');
  assert.equal(aPeer.panner.panningModel, 'HRTF');
  assert.equal(bPeer.panner.panningModel, 'HRTF');
  assert.equal(aPeer.panner.positionX.value, 2);
  assert.equal(bPeer.panner.positionX.value, -2);
  assert.ok(aPeer.gainNode.gain.value > 0.9);
  assert.ok(bPeer.gainNode.gain.value > 0.9);

  // Moving Alice far away silences her on Bob while Bob remains loud when close
  aliceRigOnBob.object3D.position.set(30, 0, 0);
  bobRigOnAlice.object3D.position.set(1, 0, 0);
  alice.comp.tick(200);
  bob.comp.tick(200);
  assert.equal(bPeer.gainNode.gain.value, 0);
  assert.ok(aPeer.gainNode.gain.value > 0.9);

  // pagehide tears down without overwriting user's saved Hear others preference
  alice.comp.setListenEnabled(true);
  alice.emitWindow('pagehide', {});
  assert.equal(alice.comp.getState().listenEnabled, false);
  assert.equal(JSON.parse(alice.storage.getItem('aw-voice:prefs:v1')).listenEnabled, true);
});
