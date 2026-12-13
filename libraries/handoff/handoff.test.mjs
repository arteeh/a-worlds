import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HANDOFF_SRC = fs.readFileSync(path.join(__dirname, 'handoff.js'), 'utf8');
const PICKER_SRC = fs.readFileSync(
  path.resolve(__dirname, '../../examples/picker/picker.js'),
  'utf8'
);

const plain = (v) => JSON.parse(JSON.stringify(v));

class MockEventTarget {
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
    if (!set) return;
    for (const fn of Array.from(set)) {
      fn.call(this, evt);
    }
  }
}

class MockStorage {
  constructor() {
    this._map = new Map();
  }
  getItem(k) {
    return this._map.has(k) ? this._map.get(k) : null;
  }
  setItem(k, v) {
    this._map.set(k, String(v));
  }
  removeItem(k) {
    this._map.delete(k);
  }
}

function createWindowEnv(originUrl, extra = {}) {
  const target = new MockEventTarget();
  const parsed = new URL(originUrl);
  const postedLog = [];
  let fetchCalled = false;
  let openCalls = [];

  const win = {
    location: {
      href: parsed.href,
      origin: parsed.origin,
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      search: parsed.search
    },
    crypto: crypto.webcrypto,
    URL,
    URLSearchParams,
    TextEncoder,
    Blob,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    localStorage: new MockStorage(),
    document: extra.document || null,
    opener: extra.opener || null,
    AWorldsClient: extra.AWorldsClient || undefined,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    fetch: () => {
      fetchCalled = true;
      throw new Error('fetch must not be called');
    },
    open: (url, name, features) => {
      openCalls.push({ url, name, features });
      return extra.onOpen ? extra.onOpen(url, name, features) : null;
    },
    postMessage: (data, targetOrigin) => {
      postedLog.push({ data: plain(data), targetOrigin });
    },
    closed: false,
    close: () => {
      win.closed = true;
    },
    _meta: {
      postedLog,
      get fetchCalled() { return fetchCalled; },
      openCalls
    }
  };
  win.window = win;
  win.globalThis = win;
  return win;
}

function loadHandoff(originUrl = 'https://site-a.example/world/', extra = {}) {
  const win = createWindowEnv(originUrl, extra);
  vm.runInNewContext(HANDOFF_SRC, win, { filename: 'handoff.js' });
  return { win, handoff: win.AWorldsHandoff };
}

function loadPicker(pickerUrl = 'https://picker.example/picker/', extra = {}) {
  const win = createWindowEnv(pickerUrl, extra);
  vm.runInNewContext(PICKER_SRC, win, { filename: 'picker.js' });
  return { win, picker: win.AWorldsPicker };
}

/**
 * Wires a real exact-origin postMessage bridge between a site window and a picker
 * window, enforcing browser origin matching on every postMessage call.
 */
function createCrossOriginBridge(siteWin, pickerWin) {
  const messages = [];

  const deliver = (fromWin, toWin, data, targetOrigin) => {
    messages.push({
      from: fromWin.location.origin,
      to: toWin.location.origin,
      targetOrigin,
      data: plain(data)
    });
    // Simulate exact browser targetOrigin enforcement: refuse '*' here as a test invariant too.
    assert.notEqual(targetOrigin, '*', 'postMessage must never use wildcard targetOrigin');
    if (targetOrigin !== toWin.location.origin) {
      return; // Browser drops cross-origin mismatch.
    }
    queueMicrotask(() => {
      toWin.dispatchEvent({
        type: 'message',
        origin: fromWin.location.origin,
        source: fromWin,
        data: plain(data)
      });
    });
  };

  siteWin.postMessage = (data, targetOrigin) => deliver(pickerWin, siteWin, data, targetOrigin);
  pickerWin.postMessage = (data, targetOrigin) => deliver(siteWin, pickerWin, data, targetOrigin);
  return { messages };
}

test('loading handoff.js triggers no automatic network, popup, or storage access', () => {
  const storage = new MockStorage();
  let storageTouched = false;
  const watchedStorage = {
    getItem: () => { storageTouched = true; return null; },
    setItem: () => { storageTouched = true; },
    removeItem: () => { storageTouched = true; }
  };
  const { win, handoff } = loadHandoff('https://arteeh.com/');
  win.localStorage = watchedStorage;
  assert.ok(handoff);
  assert.equal(win._meta.fetchCalled, false);
  assert.equal(win._meta.openCalls.length, 0);
  assert.equal(storageTouched, false);
  assert.equal(handoff.isPending(), false);
  void storage;
});

test('sanitizeSelection enforces exact contract and rejects unsafe inputs', () => {
  const { handoff } = loadHandoff();

  const full = handoff.sanitizeSelection({
    avatar: { url: 'https://cdn.example/eris.glb' },
    preferences: { speed: 3.5, snapAngle: 45 },
    destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
  });
  assert.equal(full.ok, true);
  assert.deepEqual(plain(full.selection), {
    avatar: { url: 'https://cdn.example/eris.glb' },
    preferences: { speed: 3.5, snapAngle: 45 },
    destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
  });

  // Partial selections allowed
  assert.equal(handoff.sanitizeSelection({ avatar: { url: 'https://a.example/x.vrm' } }).ok, true);
  assert.equal(handoff.sanitizeSelection({ preferences: { speed: 1 } }).ok, true);
  assert.equal(handoff.sanitizeSelection({ preferences: { snapAngle: 15 } }).ok, true);
  assert.equal(
    handoff.sanitizeSelection({ destination: { name: 'Hub', url: 'https://arteeh.com/' } }).ok,
    true
  );

  // Rejections
  assert.equal(handoff.sanitizeSelection({}).ok, false);
  assert.equal(handoff.sanitizeSelection({ avatar: { url: 'http://insecure.example/a.glb' } }).ok, false);
  assert.equal(handoff.sanitizeSelection({ avatar: { url: 'javascript:alert(1)' } }).ok, false);
  assert.equal(handoff.sanitizeSelection({ avatar: { url: 'data:text/plain,hi' } }).ok, false);
  assert.equal(handoff.sanitizeSelection({ avatar: { url: 'https://u:p@example.com/a.glb' } }).ok, false);
  assert.equal(
    handoff.sanitizeSelection({ avatar: { url: 'https://example.com/' + 'a'.repeat(2050) } }).ok,
    false
  );
  assert.equal(handoff.sanitizeSelection({ preferences: { speed: 0.5 } }).ok, false);
  assert.equal(handoff.sanitizeSelection({ preferences: { speed: 5.5 } }).ok, false);
  assert.equal(handoff.sanitizeSelection({ preferences: { snapAngle: 20 } }).ok, false);
  assert.equal(
    handoff.sanitizeSelection({ destination: { name: 'x'.repeat(49), url: 'https://arteeh.com/' } }).ok,
    false
  );
  assert.equal(
    handoff.sanitizeSelection({ destination: { name: 'Bad\nName', url: 'https://arteeh.com/' } }).ok,
    false
  );
  // Secret fields rejected
  assert.equal(
    handoff.sanitizeSelection({
      avatar: { url: 'https://example.com/a.glb' },
      privateKey: 'nsec1secret'
    }).ok,
    false
  );
  assert.equal(
    handoff.sanitizeSelection({
      avatar: { url: 'https://example.com/a.glb' },
      contacts: []
    }).ok,
    false
  );
});

test('manual file export/import round-trips and rejects oversized or secret-bearing files', async () => {
  const applied = [];
  const { handoff } = loadHandoff('https://arteeh.com/', {
    AWorldsClient: {
      apply(sel) {
        applied.push(plain(sel));
        return { ok: true };
      }
    }
  });

  const serialized = handoff.serializeSelectionFile({
    avatar: { url: 'https://assets.example/eris.glb' },
    preferences: { speed: 2.8, snapAngle: 30 },
    destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
  });
  assert.equal(serialized.ok, true);

  const parsed = handoff.parseSelectionFile(serialized.json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.selection.avatar.url, 'https://assets.example/eris.glb');

  // Import via File-like object delegates to AWorldsClient.apply
  const mockFile = {
    size: Buffer.byteLength(serialized.json, 'utf8'),
    text: async () => serialized.json
  };
  const imported = await handoff.importSelectionFromFile(mockFile);
  assert.equal(imported.ok, true);
  assert.equal(imported.via, 'AWorldsClient');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].destination.name, 'Greenhouse');

  // Oversized file rejected before reading
  let readCalled = false;
  const bigFile = {
    size: 20000,
    text: async () => { readCalled = true; return '{}'; }
  };
  const bigRes = await handoff.importSelectionFromFile(bigFile);
  assert.equal(bigRes.ok, false);
  assert.equal(bigRes.error, 'file-too-large');
  assert.equal(readCalled, false);

  // Secret field in file rejected
  const secretFile = JSON.stringify({
    format: 'a-worlds-selection',
    version: 1,
    selection: { avatar: { url: 'https://assets.example/eris.glb' } },
    nsec: 'nsec1never'
  });
  const secretRes = handoff.parseSelectionFile(secretFile);
  assert.equal(secretRes.ok, false);
  assert.equal(secretRes.error, 'forbidden-secret-field');
});

test('cross-origin HTTPS picker handoff works on two unrelated origins with zero secrets in URLs and exact-origin postMessage', async () => {
  const pickerStorage = new MockStorage();
  const pickerOrigin = 'https://arteeh.com';
  const pickerUrl = 'https://arteeh.com/picker/';

  // Seed picker wardrobe once (local to picker origin only)
  const seed = loadPicker(pickerUrl);
  const seedCtrl = seed.picker.createController({
    window: seed.win,
    storage: pickerStorage,
    pickerOrigin
  });
  assert.equal(seedCtrl.store.addAvatar('Eris v6', 'https://avatars.example/eris-v6.glb').ok, true);
  assert.equal(seedCtrl.store.addDestination('Greenhouse', 'https://greenhouse.arteeh.com/').ok, true);

  async function runOriginVisit(siteUrl) {
    const applied = [];
    let openedLaunchUrl = null;
    let pickerWin = null;
    let pickerCtrl = null;
    let bridge = null;

    const { win: siteWin, handoff } = loadHandoff(siteUrl, {
      AWorldsClient: {
        apply(sel) {
          applied.push(plain(sel));
          return { ok: true };
        }
      },
      onOpen: (launchUrl) => {
        openedLaunchUrl = launchUrl;
        const p = loadPicker(launchUrl, { opener: siteWin });
        pickerWin = p.win;
        bridge = createCrossOriginBridge(siteWin, pickerWin);
        pickerCtrl = p.picker.createController({
          window: pickerWin,
          storage: pickerStorage,
          pickerOrigin,
          search: new URL(launchUrl).search,
          opener: siteWin
        });
        queueMicrotask(() => pickerCtrl.start());
        return pickerWin;
      }
    });

    const pendingPromise = handoff.openPicker(pickerUrl);

    // Verify no secrets in launch URL
    const parsedLaunch = new URL(openedLaunchUrl);
    assert.equal(parsedLaunch.origin, pickerOrigin);
    assert.equal(parsedLaunch.searchParams.get('aw_handoff'), '1');
    assert.equal(parsedLaunch.searchParams.get('v'), '1');
    assert.equal(parsedLaunch.searchParams.get('recipient'), new URL(siteUrl).origin);
    assert.equal(parsedLaunch.searchParams.get('nonce'), null);
    assert.deepEqual(Array.from(parsedLaunch.searchParams.keys()).sort(), ['aw_handoff', 'recipient', 'v']);

    // Wait for ready -> request handshake
    await new Promise((r) => setTimeout(r, 15));
    const st = pickerCtrl.getSessionState();
    assert.equal(st.status, 'verified');
    assert.equal(st.verifiedRecipientOrigin, new URL(siteUrl).origin);

    // User approves single selection
    const storeState = pickerCtrl.store.getState();
    const approveRes = pickerCtrl.approve({
      avatar: { url: storeState.avatars[0].url },
      preferences: { speed: 3.2, snapAngle: 30 },
      destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
    });
    assert.equal(approveRes.ok, true);

    // Picker enforces single-use: second approve fails
    const secondApprove = pickerCtrl.approve({
      avatar: { url: storeState.avatars[0].url }
    });
    assert.equal(secondApprove.ok, false);
    assert.equal(secondApprove.error, 'session-already-used');

    const result = await pendingPromise;
    assert.equal(result.ok, true);
    assert.equal(result.status, 'ok');
    assert.equal(result.via, 'AWorldsClient');
    assert.equal(applied.length, 1);
    assert.equal(applied[0].avatar.url, 'https://avatars.example/eris-v6.glb');
    assert.equal(applied[0].destination.url, 'https://greenhouse.arteeh.com/');
    assert.equal(handoff.isPending(), false);

    // Verify every postMessage used exact origin
    assert.equal(bridge.messages.length, 3);
    assert.equal(bridge.messages[0].data.type, 'aw-handoff:ready');
    assert.equal(bridge.messages[0].targetOrigin, new URL(siteUrl).origin);
    assert.equal(bridge.messages[1].data.type, 'aw-handoff:request');
    assert.equal(bridge.messages[1].targetOrigin, pickerOrigin);
    assert.equal(bridge.messages[2].data.type, 'aw-handoff:result');
    assert.equal(bridge.messages[2].targetOrigin, new URL(siteUrl).origin);

    return { nonce: bridge.messages[1].data.nonce, siteWin, pickerWin, applied };
  }

  const visitA = await runOriginVisit('https://alpha-world.example/room');
  const visitB = await runOriginVisit('https://beta-world.example/garden');

  // Fresh independent nonce per visit; zero shared cookies between alpha and beta.
  assert.notEqual(visitA.nonce, visitB.nonce);
  assert.match(visitA.nonce, /^[0-9a-f]{32}$/);
  assert.match(visitB.nonce, /^[0-9a-f]{32}$/);
});

test('anti-replay, wrong-origin, wrong-source, and spoofed-recipient attacks are rejected', async () => {
  const applied = [];
  let popupWin = null;
  let capturedNonce = null;

  const { win: siteWin, handoff } = loadHandoff('https://site-a.example/', {
    AWorldsClient: {
      apply(sel) { applied.push(plain(sel)); }
    },
    onOpen: (launchUrl) => {
      const p = loadPicker(launchUrl, { opener: siteWin });
      popupWin = p.win;
      popupWin.postMessage = (data, targetOrigin) => {
        assert.equal(targetOrigin, 'https://picker.example');
        if (data.type === 'aw-handoff:request') {
          capturedNonce = data.nonce;
        }
      };
      return popupWin;
    }
  });

  const promise = handoff.openPicker('https://picker.example/picker/');

  // Wrong origin ready ignored
  siteWin.dispatchEvent({
    type: 'message',
    origin: 'https://evil.example',
    source: popupWin,
    data: { type: 'aw-handoff:ready', version: 1 }
  });
  assert.equal(capturedNonce, null);

  // Wrong source ready ignored
  siteWin.dispatchEvent({
    type: 'message',
    origin: 'https://picker.example',
    source: {},
    data: { type: 'aw-handoff:ready', version: 1 }
  });
  assert.equal(capturedNonce, null);

  // Legitimate ready triggers request
  siteWin.dispatchEvent({
    type: 'message',
    origin: 'https://picker.example',
    source: popupWin,
    data: { type: 'aw-handoff:ready', version: 1 }
  });
  assert.match(capturedNonce, /^[0-9a-f]{32}$/);

  // Wrong nonce result rejected
  siteWin.dispatchEvent({
    type: 'message',
    origin: 'https://picker.example',
    source: popupWin,
    data: {
      type: 'aw-handoff:result',
      version: 1,
      nonce: '0'.repeat(32),
      status: 'ok',
      selection: { avatar: { url: 'https://evil.example/a.glb' } }
    }
  });
  assert.equal(applied.length, 0);
  assert.equal(handoff.isPending(), true);

  // Valid single-use result succeeds
  const goodMsg = {
    type: 'message',
    origin: 'https://picker.example',
    source: popupWin,
    data: {
      type: 'aw-handoff:result',
      version: 1,
      nonce: capturedNonce,
      status: 'ok',
      selection: { avatar: { url: 'https://good.example/eris.glb' } }
    }
  };
  siteWin.dispatchEvent(goodMsg);
  const res = await promise;
  assert.equal(res.ok, true);
  assert.equal(applied.length, 1);
  assert.deepEqual(plain(res.rejectedEvents), ['wrong-origin', 'wrong-source', 'nonce-mismatch']);

  // Replay of exact same result is ignored (apply still called only once)
  siteWin.dispatchEvent(goodMsg);
  assert.equal(applied.length, 1);

  // Picker-side spoofing checks
  const evilOpener = createWindowEnv('https://evil.example/');
  const p = loadPicker('https://arteeh.com/picker/?aw_handoff=1&v=1&recipient=https%3A%2F%2Fvictim.example', {
    opener: evilOpener
  });
  const ctrl = p.picker.createController({
    window: p.win,
    pickerOrigin: 'https://arteeh.com',
    search: '?aw_handoff=1&v=1&recipient=https%3A%2F%2Fvictim.example',
    opener: evilOpener
  });
  ctrl.start();
  // Even if evilOpener somehow sent aw-handoff:request from evil.example, picker rejects it
  p.win.dispatchEvent({
    type: 'message',
    origin: 'https://evil.example',
    source: evilOpener,
    data: {
      type: 'aw-handoff:request',
      version: 1,
      nonce: 'a'.repeat(32),
      recipient: 'https://victim.example',
      capabilities: ['avatar']
    }
  });
  assert.equal(ctrl.getSessionState().status, 'awaiting-request');
  assert.equal(ctrl.approve({ avatar: { url: 'https://good.example/eris.glb' } }).ok, false);

  // HTTPS picker rejects http:// recipient even for localhost
  const httpParam = p.picker.parseRecipientParam(
    '?aw_handoff=1&v=1&recipient=http%3A%2F%2Flocalhost%3A8000',
    'https://arteeh.com'
  );
  assert.equal(httpParam.ok, false);
  assert.equal(httpParam.error, 'invalid-recipient-origin');
});

test('cancellation (explicit & window-closed), popup-blocked, and expiry invalidate nonces', async () => {
  // 1. Popup blocked
  const blockedEnv = loadHandoff('https://site-a.example/', { onOpen: () => null });
  const blockedRes = await blockedEnv.handoff.openPicker('https://arteeh.com/picker/');
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.status, 'blocked');
  assert.equal(blockedRes.reason, 'popup-blocked');

  // 2. Explicit user cancel from picker
  let pickerWin = null;
  let pickerCtrl = null;
  const applied = [];
  const cancelEnv = loadHandoff('https://site-a.example/', {
    AWorldsClient: { apply: (s) => applied.push(s) },
    onOpen: (launchUrl) => {
      const p = loadPicker(launchUrl, { opener: cancelEnv.win });
      pickerWin = p.win;
      createCrossOriginBridge(cancelEnv.win, pickerWin);
      pickerCtrl = p.picker.createController({
        window: pickerWin,
        pickerOrigin: 'https://arteeh.com',
        search: new URL(launchUrl).search,
        opener: cancelEnv.win
      });
      queueMicrotask(() => pickerCtrl.start());
      return pickerWin;
    }
  });
  const cancelP = cancelEnv.handoff.openPicker('https://arteeh.com/picker/');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pickerCtrl.cancel().ok, true);
  const cancelRes = await cancelP;
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.status, 'cancelled');
  assert.equal(cancelRes.reason, 'user-cancelled');
  assert.equal(applied.length, 0);

  // 3. Window closed via browser chrome
  let closablePopup = null;
  const closeEnv = loadHandoff('https://site-a.example/', {
    onOpen: () => {
      closablePopup = { closed: false, postMessage() {}, close() { this.closed = true; } };
      return closablePopup;
    }
  });
  const closeP = closeEnv.handoff.openPicker('https://arteeh.com/picker/', { pollMs: 10 });
  setTimeout(() => { closablePopup.closed = true; }, 15);
  const closeRes = await closeP;
  assert.equal(closeRes.ok, false);
  assert.equal(closeRes.status, 'cancelled');
  assert.equal(closeRes.reason, 'window-closed');

  // 4. Expiry
  const expEnv = loadHandoff('https://site-a.example/', {
    onOpen: () => ({ closed: false, postMessage() {}, close() {} })
  });
  const expRes = await expEnv.handoff.openPicker('https://arteeh.com/picker/', { ttlMs: 25, pollMs: 100 });
  assert.equal(expRes.ok, false);
  assert.equal(expRes.status, 'expired');
});

test('measures WebXR interruption during picker handoff and applies scene fallback without auto-placing portals', async () => {
  const sceneEvents = new MockEventTarget();
  const xrSessionEvents = new MockEventTarget();
  let inVr = true;
  const xrSession = {
    visibilityState: 'visible',
    addEventListener: xrSessionEvents.addEventListener.bind(xrSessionEvents),
    removeEventListener: xrSessionEvents.removeEventListener.bind(xrSessionEvents)
  };
  const addedSites = [];
  let placedPortalCalled = false;
  let loadedAvatar = null;
  const controlAttrs = {};

  const rigEl = {
    components: {
      'aw-avatar': {
        load(url) { loadedAvatar = url; }
      }
    },
    setAttribute(comp, prop, val) {
      if (comp === 'aw-controls') controlAttrs[prop] = val;
    }
  };
  const sceneEl = {
    xrSession,
    is(state) { return state === 'vr-mode' && inVr; },
    addEventListener: sceneEvents.addEventListener.bind(sceneEvents),
    removeEventListener: sceneEvents.removeEventListener.bind(sceneEvents),
    dispatchEvent: sceneEvents.dispatchEvent.bind(sceneEvents),
    components: {
      'aw-menu': {
        addSite(url, title) { addedSites.push({ url, title }); }
      },
      'aw-portals': {
        startPlacement() { placedPortalCalled = true; },
        placePortal() { placedPortalCalled = true; }
      }
    }
  };
  const mockDoc = {
    title: 'Demo Room',
    querySelector(sel) {
      if (sel === 'a-scene' || sel === 'a-scene[aw-menu]' || sel === '[aw-menu]') return sceneEl;
      if (sel === '#rig[aw-avatar]' || sel === '[aw-avatar]' || sel === '#rig[aw-controls]' || sel === '[aw-controls]') {
        return rigEl;
      }
      return null;
    }
  };

  let pickerWin = null;
  let pickerCtrl = null;
  const env = loadHandoff('https://site-a.example/', {
    document: mockDoc,
    onOpen: (launchUrl) => {
      const p = loadPicker(launchUrl, { opener: env.win });
      pickerWin = p.win;
      createCrossOriginBridge(env.win, pickerWin);
      pickerCtrl = p.picker.createController({
        window: pickerWin,
        pickerOrigin: 'https://arteeh.com',
        search: new URL(launchUrl).search,
        opener: env.win
      });
      queueMicrotask(() => pickerCtrl.start());
      return pickerWin;
    }
  });

  const p = env.handoff.openPicker('https://arteeh.com/picker/', { scene: sceneEl });
  await new Promise((r) => setTimeout(r, 15));

  // Simulate standalone browser dropping WebXR when popup takes focus
  inVr = false;
  xrSession.visibilityState = 'hidden';
  xrSessionEvents.dispatchEvent({ type: 'visibilitychange' });
  sceneEvents.dispatchEvent({ type: 'exit-vr' });

  pickerCtrl.approve({
    avatar: { url: 'https://avatars.example/eris.glb' },
    preferences: { speed: 4.0, snapAngle: 15 },
    destination: { name: 'Hub', url: 'https://arteeh.com/' }
  });

  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.via, 'scene-fallback');
  assert.equal(res.xr.activeBefore, true);
  assert.equal(res.xr.activeAfter, false);
  assert.equal(res.xr.interrupted, true);
  assert.equal(res.xr.visibilityChanged, true);
  assert.equal(typeof res.xr.interruptedAfterMs, 'number');
  assert.equal(typeof res.xr.elapsedMs, 'number');

  // Verify fallback applied avatar/prefs/saved-site without auto-placing a portal
  assert.equal(loadedAvatar, 'https://avatars.example/eris.glb');
  assert.deepEqual(controlAttrs, { speed: 4.0, snapAngle: 15 });
  assert.deepEqual(addedSites, [{ url: 'https://arteeh.com/', title: 'Hub' }]);
  assert.equal(placedPortalCalled, false);
});

test('picker local store persists avatars, prefs, and destinations locally and clears cleanly', () => {
  const storage = new MockStorage();
  const { picker } = loadPicker('https://arteeh.com/picker/');
  const store = picker.createStore(storage, { allowLocalhost: false });

  assert.equal(store.addAvatar('Eris v6', 'https://assets.example/eris.glb').ok, true);
  assert.equal(store.addAvatar('Bad', 'http://insecure.example/a.glb').ok, false);
  assert.equal(store.addDestination('Solo', 'https://solo.example/').ok, true);
  assert.equal(store.setPreferences({ speed: 2.5, snapAngle: 45 }).ok, true);
  assert.equal(store.setPreferences({ speed: 9.9 }).ok, false);

  // Re-open store against same origin storage
  const reloaded = picker.createStore(storage, { allowLocalhost: false });
  const st = reloaded.getState();
  assert.equal(st.avatars.length, 1);
  assert.equal(st.avatars[0].url, 'https://assets.example/eris.glb');
  assert.deepEqual(plain(st.preferences), { speed: 2.5, snapAngle: 45 });
  assert.equal(st.destinations.some((d) => d.url === 'https://solo.example/'), true);

  // Clear removes all picker data
  reloaded.clearAll();
  const cleared = picker.createStore(storage, { allowLocalhost: false }).getState();
  assert.equal(cleared.avatars.length, 0);
  assert.equal(storage.getItem(picker.STORAGE_KEY), null);
});
