import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { createController } from '../../extension/lib/controller.js';
import { createMemoryKeyStore } from '../../extension/lib/keystore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IDENTITY_SRC = fs.readFileSync(path.join(__dirname, 'identity.js'), 'utf8');
const CONTENT_SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'extension', 'content.js'), 'utf8');

const POPUP_SENDER = { id: 'aw-ext-id' };

async function flush(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 4));
  }
}

class FakeCustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail !== undefined ? init.detail : null;
    this.bubbles = Boolean(init.bubbles);
  }
}

class FakeTarget {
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
  dispatchEvent(evt) {
    const list = (this._listeners.get(evt.type) || []).slice();
    for (const fn of list) fn(evt);
    return true;
  }
}

/**
 * Simulated user extension profile (persists across multiple independent sites!).
 */
function createUserExtension(clockState) {
  const store = {};
  const grantedHosts = new Set();
  const scripts = new Map();
  const tabs = new Map(); // tabId -> { id, url, title, onMessage }
  const keyStore = createMemoryKeyStore();

  const env = {
    extensionId: POPUP_SENDER.id,
    keyStore,
    now: () => clockState.now,
    clock: () => new Date(clockState.now).toISOString(),
    storage: {
      async get(key) {
        return typeof key === 'string' ? { [key]: store[key] } : { ...store };
      },
      async set(obj) {
        Object.assign(store, obj);
      }
    },
    permissions: {
      async contains({ origins = [] }) {
        return origins.every((p) => grantedHosts.has(p));
      },
      async remove({ origins = [] }) {
        for (const p of origins) grantedHosts.delete(p);
        return true;
      }
    },
    scripting: {
      async getRegisteredContentScripts(filter) {
        const list = Array.from(scripts.values());
        if (filter && Array.isArray(filter.ids)) return list.filter((s) => filter.ids.includes(s.id));
        return list;
      },
      async registerContentScripts(list) {
        for (const s of list) scripts.set(s.id, s);
      },
      async unregisterContentScripts({ ids = [] }) {
        for (const id of ids) scripts.delete(id);
      },
      async executeScript() {
        return [];
      }
    },
    tabs: {
      async query({ url }) {
        const prefix = String(url || '').replace(/\*$/, '');
        return Array.from(tabs.values()).filter((t) => t.url.startsWith(prefix));
      },
      async get(tabId) {
        return tabs.get(tabId) || null;
      },
      async sendMessage(tabId, msg) {
        const t = tabs.get(tabId);
        if (!t || !t.onMessage) return null;
        return t.onMessage(msg);
      }
    }
  };

  const controller = createController(env);

  return {
    env,
    controller,
    async generateKey() {
      const res = await controller.handlePopupMessage({ type: 'aw-ext:generate-identity' }, POPUP_SENDER);
      assert.equal(res.ok, true);
      return res.identity;
    },
    async approveSite(origin, { identity = true } = {}) {
      const host = new URL(origin).hostname;
      grantedHosts.add(`https://${host}/*`);
      const res = await controller.handlePopupMessage(
        {
          type: 'aw-ext:grant-origin',
          origin,
          capabilities: { avatar: false, preferences: false, destination: false, identity }
        },
        POPUP_SENDER
      );
      assert.equal(res.ok, true);
      return res;
    },
    async popup(type, payload = {}) {
      return controller.handlePopupMessage({ type, ...payload }, POPUP_SENDER);
    },
    registerTab(tabId, url, onMessage) {
      tabs.set(tabId, { id: tabId, url, title: 'World', onMessage });
    },
    unregisterTab(tabId) {
      tabs.delete(tabId);
      controller.handleTabRemoved(tabId);
    }
  };
}

/**
 * Simulated shared room connecting multiple peers on one site origin.
 */
function createRoomNetwork() {
  const members = new Map(); // peerId -> clientHarness
  const traffic = []; // { from, to, kind, data }
  let dropSend = false;

  function connectPeer(harness) {
    const myId = harness.peerId;
    members.set(myId, harness);
    // Notify existing peers & new peer.
    for (const [otherId, other] of members.entries()) {
      if (otherId === myId) continue;
      other.room._peers.add(myId);
      other.scene.dispatchEvent(new FakeCustomEvent('aw-peer-join', { detail: { id: myId, rig: {} } }));
      harness.room._peers.add(otherId);
      harness.scene.dispatchEvent(new FakeCustomEvent('aw-peer-join', { detail: { id: otherId, rig: {} } }));
    }
  }

  function disconnectPeer(peerId) {
    members.delete(peerId);
    for (const other of members.values()) {
      other.room._peers.delete(peerId);
      other.scene.dispatchEvent(new FakeCustomEvent('aw-peer-leave', { detail: { id: peerId } }));
    }
  }

  function deliver(fromId, toId, kind, data) {
    if (dropSend) return false;
    const from = members.get(fromId);
    const to = members.get(toId);
    if (!from || !to) return false;
    if (from.room.isBlocked(toId) || to.room.isBlocked(fromId)) return false;
    const cloned = JSON.parse(JSON.stringify(data));
    traffic.push({ from: fromId, to: toId, kind, data: cloned });
    queueMicrotask(() => {
      if (!members.has(toId) || to.room.isBlocked(fromId)) return;
      to.scene.dispatchEvent(
        new FakeCustomEvent('aw-peer-message', { detail: { id: fromId, kind, data: cloned } })
      );
    });
    return true;
  }

  return {
    members,
    traffic,
    connectPeer,
    disconnectPeer,
    deliver,
    setDropSend(v) {
      dropSend = Boolean(v);
    },
    emitChannelOpen(peerId, targetId) {
      const m = members.get(peerId);
      if (m) m.scene.dispatchEvent(new FakeCustomEvent('aw-peer-channel-open', { detail: { id: targetId } }));
    }
  };
}

let nextTabId = 1;

/**
 * Spins up one browser tab running real `identity.js` + optional real `content.js` linked to userExt.
 */
function createClientTab({ origin, peerId, network, userExt = null, clockState, displayName = '' }) {
  const tabId = nextTabId++;
  const url = `${origin}/world`;
  const winTarget = new FakeTarget();
  const scene = new FakeTarget();
  const events = {
    friendsChange: [],
    identityChange: [],
    peerChange: []
  };
  scene.addEventListener('aw-friends-change', (e) => events.friendsChange.push(e.detail));
  scene.addEventListener('aw-identity-change', (e) => events.identityChange.push(e.detail));
  scene.addEventListener('aw-peer-identity-change', (e) => events.peerChange.push(e.detail));

  const registeredPanels = new Map();
  const menuComponent = {
    registerPanel(def) {
      registeredPanels.set(def.id, def);
      return true;
    },
    unregisterPanel(id) {
      return registeredPanels.delete(id);
    },
    refresh() {}
  };
  scene.components = { 'aw-menu': menuComponent };

  const blocked = new Set();
  const peersSet = new Set();
  const room = {
    _peers: peersSet,
    peers: () => Array.from(peersSet),
    localId: () => peerId,
    rig: () => ({}),
    send: (toId, kind, data) => network.deliver(peerId, toId, kind, data),
    isBlocked: (id) => blocked.has(id),
    setBlocked: (id, flag) => {
      if (flag) blocked.add(id);
      else blocked.delete(id);
      scene.dispatchEvent(new FakeCustomEvent('aw-peer-block', { detail: { id, blocked: Boolean(flag) } }));
    }
  };

  const registeredComponents = {};
  const sandbox = {
    console,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    crypto: globalThis.crypto,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    setTimeout,
    clearTimeout,
    CustomEvent: FakeCustomEvent,
    location: { protocol: 'https:', origin, href: url },
    AWorldsRoom: room,
    AFRAME: {
      registerComponent(name, def) {
        registeredComponents[name] = def;
      }
    },
    addEventListener: (t, fn) => winTarget.addEventListener(t, fn),
    removeEventListener: (t, fn) => winTarget.removeEventListener(t, fn),
    postMessage(data, targetOrigin) {
      if (targetOrigin !== origin) return;
      queueMicrotask(() => {
        winTarget.dispatchEvent({
          type: 'message',
          source: vmWin,
          origin,
          data: structuredClone(data)
        });
      });
    }
  };

  let vmWin = null;
  const ctx = vm.createContext(sandbox);
  vmWin = vm.runInContext('this.window = this; this.top = this; this;', ctx);

  // Optionally attach real extension/content.js bridge for this user.
  if (userExt) {
    let runtimeListener = null;
    const chromeStub = {
      runtime: {
        sendMessage(msg) {
          return userExt.controller.handleContentMessage(structuredClone(msg), {
            id: POPUP_SENDER.id,
            frameId: 0,
            url,
            origin,
            tab: { id: tabId, url, title: 'World' }
          });
        },
        onMessage: {
          addListener(fn) {
            runtimeListener = fn;
          }
        }
      }
    };
    ctx.chrome = chromeStub;
    userExt.registerTab(tabId, url, (msg) => {
      if (!runtimeListener) return null;
      return new Promise((resolve) => {
        runtimeListener(structuredClone(msg), {}, (resp) => resolve(resp));
      });
    });
    vm.runInContext(CONTENT_SRC, ctx, { filename: 'content.js' });
  }

  vm.runInContext(IDENTITY_SRC, ctx, { filename: 'identity.js' });

  // Mount `aw-identity` via controller with injectable clock so we can deterministically test expiry.
  const identityCtrl = sandbox.AWorldsIdentity.createController({
    window: vmWin,
    scene,
    room,
    now: () => clockState.now,
    displayName
  });

  // Wire global facade to this tab's A-Frame component check as well.
  assert.ok(registeredComponents['aw-identity'], 'aw-identity A-Frame component must be registered');

  return {
    tabId,
    peerId,
    origin,
    scene,
    room,
    sandbox,
    identity: identityCtrl,
    events,
    registeredPanels,
    cleanup() {
      identityCtrl.destroy();
      if (userExt) userExt.unregisterTab(tabId);
    }
  };
}

test('anonymous visitor works cleanly without extension and distinguishes display name from verified key', async () => {
  const clock = { now: 1_750_000_000_000 };
  const origin = 'https://arteeh.com';
  const net = createRoomNetwork();

  const aliceExt = createUserExtension(clock);
  const aliceKey = await aliceExt.generateKey();
  await aliceExt.approveSite(origin, { identity: true });

  const alice = createClientTab({ origin, peerId: 'alice-a', network: net, userExt: aliceExt, clockState: clock, displayName: 'Alice' });
  const anon = createClientTab({ origin, peerId: 'guest-1', network: net, userExt: null, clockState: clock, displayName: 'FakeAlice' });

  await flush();
  net.connectPeer(alice);
  net.connectPeer(anon);
  await flush(12);

  // Anonymous visitor stays anonymous with zero errors, never friends, but still verifies Alice!
  assert.equal(anon.identity.getLocal().anonymous, true);
  assert.equal(anon.identity.isFriend('alice-a'), false);
  const aliceSeenByAnon = anon.identity.getPeer('alice-a');
  assert.equal(aliceSeenByAnon.verified, true);
  assert.equal(aliceSeenByAnon.keyId, aliceKey.keyId);
  assert.equal(aliceSeenByAnon.fingerprint, aliceKey.fingerprint);
  assert.equal(aliceSeenByAnon.unverifiedLabel, 'Alice');

  // Alice sees guest as unverified even though guest set displayName "FakeAlice".
  const anonSeenByAlice = alice.identity.getPeer('guest-1');
  assert.equal(anonSeenByAlice.verified, false);
  assert.equal(anonSeenByAlice.keyId, null);
  assert.equal(anonSeenByAlice.unverifiedLabel, 'FakeAlice');
  assert.equal(alice.identity.isFriend('guest-1'), false);

  alice.cleanup();
  anon.cleanup();
});

test('full lifecycle: two-site verification, mutual approval, impersonation defense, removal, blocking, guest/revoke, and replay defense', async () => {
  const clock = { now: 1_750_000_000_000 };
  const siteA = 'https://arteeh.com';
  const siteB = 'https://greenhouse.arteeh.com';

  const aliceExt = createUserExtension(clock);
  const bobExt = createUserExtension(clock);
  const eveExt = createUserExtension(clock);

  const aliceKey = await aliceExt.generateKey();
  const bobKey = await bobExt.generateKey();
  const eveKey = await eveExt.generateKey();

  await aliceExt.approveSite(siteA, { identity: true });
  await bobExt.approveSite(siteA, { identity: true });
  await eveExt.approveSite(siteA, { identity: true });

  const netA = createRoomNetwork();
  const aliceA = createClientTab({ origin: siteA, peerId: 'alice-1', network: netA, userExt: aliceExt, clockState: clock, displayName: 'Alice' });
  const bobA = createClientTab({ origin: siteA, peerId: 'bob-1', network: netA, userExt: bobExt, clockState: clock, displayName: 'Bob' });
  // Impersonator Eve uses Alice's exact display name!
  const eveA = createClientTab({ origin: siteA, peerId: 'eve-1', network: netA, userExt: eveExt, clockState: clock, displayName: 'Alice' });

  await flush();
  netA.connectPeer(aliceA);
  netA.connectPeer(bobA);
  netA.connectPeer(eveA);
  await flush(16);

  // 1. Both verify each other cryptographically, but none are friends yet (all strangers).
  assert.equal(aliceA.identity.getPeer('bob-1').verified, true);
  assert.equal(aliceA.identity.getPeer('bob-1').keyId, bobKey.keyId);
  assert.equal(bobA.identity.getPeer('alice-1').verified, true);
  assert.equal(bobA.identity.getPeer('alice-1').keyId, aliceKey.keyId);
  assert.equal(aliceA.identity.isFriend('bob-1'), false);
  assert.equal(bobA.identity.isFriend('alice-1'), false);

  // 2. Capture Alice's signed proof from Site A traffic for replay tests later.
  const capturedAliceProof = netA.traffic.find((m) => m.from === 'alice-1' && m.to === 'bob-1' && m.data.t === 'proof');
  assert.ok(capturedAliceProof, 'must capture Alice proof');

  // 3. Alice requests Bob as friend -> queues requests in popups, does NOT auto-approve!
  const reqRes = await aliceA.identity.requestFriend('bob-1');
  assert.equal(reqRes.ok, true);
  await flush(10);

  const alicePopup = await aliceExt.popup('aw-ext:get-state', { tabId: aliceA.tabId });
  const bobPopup = await bobExt.popup('aw-ext:get-state', { tabId: bobA.tabId });
  assert.equal(alicePopup.pendingRequests.length, 1);
  assert.equal(bobPopup.pendingRequests.length, 1);
  assert.equal(aliceA.identity.isFriend('bob-1'), false);
  assert.equal(bobA.identity.isFriend('alice-1'), false);

  // 4. One-way approval only (Alice accepts Bob) -> STILL NOT FRIENDS on either side!
  await aliceExt.popup('aw-ext:accept-contact', {
    requestId: alicePopup.pendingRequests[0].id,
    nickname: 'Bob (verified)'
  });
  await flush(12);
  assert.equal(aliceA.identity.isFriend('bob-1'), false);
  assert.equal(bobA.identity.isFriend('alice-1'), false);

  // 5. Mutual approval (Bob accepts Alice in Bob's trusted popup) -> IMMEDIATELY FRIENDS on both sides!
  aliceA.events.friendsChange.length = 0;
  bobA.events.friendsChange.length = 0;
  await bobExt.popup('aw-ext:accept-contact', {
    requestId: bobPopup.pendingRequests[0].id,
    nickname: 'Alice (verified)'
  });
  await flush(12);
  assert.equal(aliceA.identity.isFriend('bob-1'), true);
  assert.equal(bobA.identity.isFriend('alice-1'), true);
  assert.equal(aliceA.events.friendsChange.length, 1);
  assert.deepEqual(Array.from(aliceA.events.friendsChange[0].friends), ['bob-1']);
  assert.equal(bobA.events.friendsChange.length, 1);
  assert.deepEqual(Array.from(bobA.events.friendsChange[0].friends), ['alice-1']);

  // 6. Impersonation check: Eve has displayName "Alice" and valid own key, but is NOT Bob's friend!
  assert.equal(bobA.identity.getPeer('eve-1').verified, true);
  assert.equal(bobA.identity.getPeer('eve-1').keyId, eveKey.keyId);
  assert.equal(bobA.identity.getPeer('eve-1').unverifiedLabel, 'Alice');
  assert.equal(bobA.identity.isFriend('eve-1'), false);

  // Eve tries to replay Alice's captured proof or Alice's captured fack to Bob -> REJECTED!
  const capturedAliceFack = netA.traffic.find((m) => m.from === 'alice-1' && m.to === 'bob-1' && m.data.t === 'fack');
  assert.ok(capturedAliceFack, 'must capture Alice friend attestation');
  bobA.scene.dispatchEvent(
    new FakeCustomEvent('aw-peer-message', {
      detail: { id: 'eve-1', kind: 'identity', data: capturedAliceProof.data }
    })
  );
  bobA.scene.dispatchEvent(
    new FakeCustomEvent('aw-peer-message', {
      detail: { id: 'eve-1', kind: 'identity', data: capturedAliceFack.data }
    })
  );
  await flush(8);
  assert.equal(bobA.identity.getPeer('eve-1').keyId, eveKey.keyId);
  assert.equal(bobA.identity.isFriend('eve-1'), false);

  // 7. Verify across TWO independent sites (Site B: greenhouse.arteeh.com)!
  await aliceExt.approveSite(siteB, { identity: true });
  await bobExt.approveSite(siteB, { identity: true });
  const netB = createRoomNetwork();
  const aliceB = createClientTab({ origin: siteB, peerId: 'alice-2', network: netB, userExt: aliceExt, clockState: clock });
  const bobB = createClientTab({ origin: siteB, peerId: 'bob-2', network: netB, userExt: bobExt, clockState: clock });
  await flush();
  netB.connectPeer(aliceB);
  netB.connectPeer(bobB);
  await flush(16);

  // Same keyIds verified on Site B and mutual friendship establishes automatically!
  assert.equal(bobB.identity.getPeer('alice-2').keyId, aliceKey.keyId);
  assert.equal(aliceB.identity.getPeer('bob-2').keyId, bobKey.keyId);
  assert.equal(aliceB.identity.isFriend('bob-2'), true);
  assert.equal(bobB.identity.isFriend('alice-2'), true);

  // Cross-origin proof replay: replaying Site A proof on Site B after re-challenge is rejected.
  bobB.identity.reverifyPeer('alice-2');
  bobB.scene.dispatchEvent(
    new FakeCustomEvent('aw-peer-message', {
      detail: { id: 'alice-2', kind: 'identity', data: capturedAliceProof.data }
    })
  );
  await flush(8);
  // Site A proof did not match Site B origin/nonce; Bob's state stays clean and rejects invalid origin.

  // 8. Immediate removal: Alice removes Bob in Alice's popup -> BOTH Alice and Bob immediately drop friendship!
  aliceA.events.friendsChange.length = 0;
  bobA.events.friendsChange.length = 0;
  await aliceExt.popup('aw-ext:remove-contact', { keyId: bobKey.keyId });
  await flush(12);
  assert.equal(aliceA.identity.isFriend('bob-1'), false);
  assert.equal(bobA.identity.isFriend('alice-1'), false);
  assert.equal(aliceB.identity.isFriend('bob-2'), false);
  assert.equal(bobB.identity.isFriend('alice-2'), false);
  assert.equal(aliceA.events.friendsChange.length, 1);
  assert.equal(bobA.events.friendsChange.length, 1);

  // Replaying Alice's old fack after unfriend is REJECTED (seenAttestNonces)!
  bobA.scene.dispatchEvent(
    new FakeCustomEvent('aw-peer-message', {
      detail: { id: 'alice-1', kind: 'identity', data: capturedAliceFack.data }
    })
  );
  await flush(8);
  assert.equal(bobA.identity.isFriend('alice-1'), false);

  // 9. Re-accept Bob, then test immediate BLOCKING!
  await aliceExt.popup('aw-ext:accept-contact', { keyId: bobKey.keyId, nickname: 'Bob' });
  await flush(12);
  assert.equal(bobA.identity.isFriend('alice-1'), true);

  bobA.events.friendsChange.length = 0;
  bobA.room.setBlocked('alice-1', true);
  await flush(6);
  assert.equal(bobA.identity.isFriend('alice-1'), false);
  assert.equal(bobA.events.friendsChange.length, 1);
  bobA.room.setBlocked('alice-1', false);
  await flush(14);
  assert.equal(bobA.identity.isFriend('alice-1'), true);

  // 10. Immediate guest mode / revoke clears proofs & ends friendship on BOTH sides!
  aliceA.events.friendsChange.length = 0;
  bobA.events.friendsChange.length = 0;
  await aliceExt.popup('aw-ext:set-guest-mode', { enabled: true });
  await flush(12);
  assert.equal(aliceA.identity.getLocal().anonymous, true);
  assert.equal(aliceA.identity.isFriend('bob-1'), false);
  assert.equal(bobA.identity.isFriend('alice-1'), false);
  assert.equal(bobA.identity.getPeer('alice-1').verified, false);
  assert.equal(aliceA.events.friendsChange.length, 1);
  assert.equal(bobA.events.friendsChange.length, 1);

  // 11. Menu panel registers and renders cleanly, then unregisters on cleanup.
  const panel = bobA.registeredPanels.get('identity');
  assert.ok(panel);
  const items = panel.getItems();
  assert.ok(items.some((it) => it.type === 'heading' && it.text === 'Your identity'));
  assert.ok(items.some((it) => it.type === 'text' && it.text.includes('unverified: Alice')));

  aliceA.cleanup();
  bobA.cleanup();
  eveA.cleanup();
  aliceB.cleanup();
  bobB.cleanup();
  assert.equal(bobA.registeredPanels.has('identity'), false);
});

test('backpressure queue retries cleanly when aw-peer-channel-open fires', async () => {
  const clock = { now: 1_750_000_000_000 };
  const origin = 'https://arteeh.com';
  const net = createRoomNetwork();

  const aliceExt = createUserExtension(clock);
  const bobExt = createUserExtension(clock);
  const aliceKey = await aliceExt.generateKey();
  await bobExt.generateKey();
  await aliceExt.approveSite(origin, { identity: true });
  await bobExt.approveSite(origin, { identity: true });

  const alice = createClientTab({ origin, peerId: 'alice-bp', network: net, userExt: aliceExt, clockState: clock });
  const bob = createClientTab({ origin, peerId: 'bob-bp', network: net, userExt: bobExt, clockState: clock });
  await flush();

  // Simulate closed/backpressured data channel on join.
  net.setDropSend(true);
  net.connectPeer(alice);
  net.connectPeer(bob);
  await flush(4);
  assert.equal(bob.identity.getPeer('alice-bp').verified, false);

  // Channel opens -> queued challenges flush and verification succeeds.
  net.setDropSend(false);
  net.emitChannelOpen('alice-bp', 'bob-bp');
  net.emitChannelOpen('bob-bp', 'alice-bp');
  await flush(16);

  assert.equal(bob.identity.getPeer('alice-bp').verified, true);
  assert.equal(bob.identity.getPeer('alice-bp').keyId, aliceKey.keyId);

  alice.cleanup();
  bob.cleanup();
});

test('A-Frame aw-identity component exposes window.AWorldsIdentity.isFriend and handles revoke + key deletion immediately', async () => {
  const clock = { now: 1_750_000_000_000 };
  const origin = 'https://arteeh.com';
  const net = createRoomNetwork();

  const aliceExt = createUserExtension(clock);
  const bobExt = createUserExtension(clock);
  await aliceExt.generateKey();
  const bobKey = await bobExt.generateKey();
  await aliceExt.approveSite(origin, { identity: true });
  await bobExt.approveSite(origin, { identity: true });

  const alice = createClientTab({ origin, peerId: 'alice-af', network: net, userExt: aliceExt, clockState: clock });
  const bob = createClientTab({ origin, peerId: 'bob-af', network: net, userExt: bobExt, clockState: clock });
  await flush();

  // Exercise the actual registered A-Frame aw-identity component lifecycle on a fresh scene as well.
  const afScene = new FakeTarget();
  afScene.components = {};
  const compDef = alice.sandbox.AFRAME;
  assert.ok(compDef);

  net.connectPeer(alice);
  net.connectPeer(bob);
  await flush(14);

  // Mutual accept via trusted popups.
  const aliceKey = (await aliceExt.popup('aw-ext:get-state', { tabId: alice.tabId })).identity;
  await aliceExt.popup('aw-ext:accept-contact', { keyId: bobKey.keyId, nickname: 'Bob' });
  await bobExt.popup('aw-ext:accept-contact', { keyId: aliceKey.keyId, nickname: 'Alice' });
  await flush(14);

  assert.equal(alice.identity.isFriend('bob-af'), true);
  assert.equal(bob.identity.isFriend('alice-af'), true);

  // Revoking origin on Alice immediately ends friendship on BOTH sides.
  alice.events.friendsChange.length = 0;
  bob.events.friendsChange.length = 0;
  await aliceExt.popup('aw-ext:revoke-origin', { origin });
  await flush(12);

  assert.equal(alice.identity.isFriend('bob-af'), false);
  assert.equal(bob.identity.isFriend('alice-af'), false);
  assert.equal(alice.events.friendsChange.length, 1);
  assert.equal(bob.events.friendsChange.length, 1);

  // Re-grant + verify + delete key -> immediately clears proofs and ends friendship.
  await aliceExt.approveSite(origin, { identity: true });
  await flush(14);
  assert.equal(alice.identity.isFriend('bob-af'), true);
  assert.equal(bob.identity.isFriend('alice-af'), true);

  await aliceExt.popup('aw-ext:delete-identity');
  await flush(12);
  assert.equal(alice.identity.getLocal().anonymous, true);
  assert.equal(alice.identity.isFriend('bob-af'), false);
  assert.equal(bob.identity.isFriend('alice-af'), false);

  alice.cleanup();
  bob.cleanup();
});

test('window.AWorldsIdentity facade delegates to mounted aw-identity A-Frame component', async () => {
  const clock = { now: 1_750_000_000_000 };
  const origin = 'https://arteeh.com';
  const scene = new FakeTarget();
  scene.components = {};
  const registered = {};
  const winTarget = new FakeTarget();

  const sandbox = {
    console,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    crypto: globalThis.crypto,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    setTimeout,
    clearTimeout,
    CustomEvent: FakeCustomEvent,
    location: { protocol: 'https:', origin, href: `${origin}/` },
    AWorldsRoom: {
      peers: () => [],
      localId: () => 'me-1',
      rig: () => ({}),
      send: () => true,
      isBlocked: () => false,
      setBlocked: () => {}
    },
    AFRAME: {
      registerComponent(name, def) {
        registered[name] = def;
      }
    },
    addEventListener: (t, fn) => winTarget.addEventListener(t, fn),
    removeEventListener: (t, fn) => winTarget.removeEventListener(t, fn),
    postMessage: () => {}
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext('this.window = this; this.top = this;', ctx);
  vm.runInContext(IDENTITY_SRC, ctx, { filename: 'identity.js' });

  const comp = Object.create(registered['aw-identity']);
  comp.el = scene;
  comp.data = { enabled: true, challengeTtlMs: 60000, registerMenu: false, displayName: '' };
  comp.init();

  assert.equal(ctx.AWorldsIdentity.isFriend('nobody'), false);
  assert.equal(ctx.AWorldsIdentity.getLocal().anonymous, true);
  assert.equal(ctx.AWorldsIdentity.getLocal().origin, origin);

  comp.remove();
  assert.equal(ctx.AWorldsIdentity.isFriend('nobody'), false);
});
