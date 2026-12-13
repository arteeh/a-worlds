import assert from 'node:assert/strict';
import test from 'node:test';

import { createController } from './lib/controller.js';
import {
  formatFingerprint,
  generateIdentityKeyRecord,
  signChallengeProof,
  signFriendAttest,
  verifyChallengeProof,
  verifyFriendAttest
} from './lib/identity.js';
import { createIndexedDbKeyStore, createMemoryKeyStore } from './lib/keystore.js';

const POPUP_SENDER = { id: 'ext-id-test' };
const REQ_1 = '11111111111111111111111111111111';
const REQ_2 = '22222222222222222222222222222222';
const REQ_3 = '33333333333333333333333333333333';
const NONCE_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NONCE_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const NONCE_C = 'cccccccccccccccccccccccccccccccc';

function makeTabSender(tabId, url, origin) {
  return {
    id: 'ext-id-test',
    frameId: 0,
    url,
    origin: origin !== undefined ? origin : new URL(url).origin,
    tab: { id: tabId, url, title: 'World' }
  };
}

function createFakeEnv(initialNow = 1_750_000_000_000) {
  let now = initialNow;
  const store = {};
  const grantedOrigins = new Set();
  const registeredScripts = new Map();
  const tabs = new Map();
  const sentMessages = [];
  const keyStore = createMemoryKeyStore();

  const env = {
    extensionId: 'ext-id-test',
    keyStore,
    now: () => now,
    clock: () => new Date(now).toISOString(),
    advanceTime(ms) {
      now += ms;
    },
    storage: {
      async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
        return { ...store };
      },
      async set(obj) {
        Object.assign(store, obj);
      }
    },
    permissions: {
      async contains({ origins = [] }) {
        return origins.every((p) => grantedOrigins.has(p));
      },
      async remove({ origins = [] }) {
        for (const p of origins) grantedOrigins.delete(p);
        return true;
      }
    },
    scripting: {
      async getRegisteredContentScripts(filter) {
        const list = Array.from(registeredScripts.values());
        if (filter && Array.isArray(filter.ids)) {
          return list.filter((s) => filter.ids.includes(s.id));
        }
        return list;
      },
      async registerContentScripts(list) {
        for (const item of list) registeredScripts.set(item.id, item);
      },
      async unregisterContentScripts({ ids = [] }) {
        for (const id of ids) registeredScripts.delete(id);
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
        sentMessages.push({ tabId, msg });
        return { ok: true, delivered: true };
      }
    },
    _grantHost(pattern) {
      grantedOrigins.add(pattern);
    },
    _revokeHost(pattern) {
      grantedOrigins.delete(pattern);
    },
    _addTab(id, url) {
      tabs.set(id, { id, url, title: 'World' });
    },
    _sentMessages: sentMessages
  };
  return env;
}

test('non-extractable ECDSA P-256 keypair enforces non-extractability and deterministic fingerprint', async () => {
  const rec = await generateIdentityKeyRecord();
  assert.equal(rec.privateKey.extractable, false);
  assert.equal(rec.publicKey.extractable, true);
  assert.match(rec.keyId, /^[0-9a-f]{64}$/);
  assert.equal(rec.fingerprint, formatFingerprint(rec.keyId));
  assert.match(rec.fingerprint, /^([0-9A-F]{4}-){7}[0-9A-F]{4}$/);

  await assert.rejects(() => crypto.subtle.exportKey('jwk', rec.privateKey));
});

test('IndexedDB keystore adapter stores, reads, and deletes records via structured clone', async () => {
  const backing = new Map();
  const fakeIdb = {
    open() {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        transaction() {
          const tx = { oncomplete: null, onerror: null, onabort: null };
          tx.objectStore = () => ({
            get(k) {
              const r = { result: backing.get(k), onsuccess: null, onerror: null };
              queueMicrotask(() => {
                r.onsuccess?.();
                tx.oncomplete?.();
              });
              return r;
            },
            put(v, k) {
              backing.set(k, v);
              const r = { result: k, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                r.onsuccess?.();
                tx.oncomplete?.();
              });
              return r;
            },
            delete(k) {
              backing.delete(k);
              const r = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                r.onsuccess?.();
                tx.oncomplete?.();
              });
              return r;
            }
          });
          return tx;
        }
      };
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }
  };

  const ks = createIndexedDbKeyStore({ idb: fakeIdb });
  assert.equal(await ks.get(), null);
  const rec = await generateIdentityKeyRecord();
  await ks.set(rec);
  const loaded = await ks.get();
  assert.equal(loaded.keyId, rec.keyId);
  assert.equal(loaded.privateKey.extractable, false);
  await ks.delete();
  assert.equal(await ks.get(), null);
});

test('controller enforces opt-in identity per exact origin, binds verified origin, and rejects replay/expiry', async () => {
  const env = createFakeEnv();
  const controller = createController(env);

  env._grantHost('https://arteeh.com/*');
  env._grantHost('https://greenhouse.arteeh.com/*');
  env._addTab(1, 'https://arteeh.com/');
  env._addTab(2, 'https://greenhouse.arteeh.com/');

  // Generate local key in trusted popup.
  const gen = await controller.handlePopupMessage({ type: 'aw-ext:generate-identity' }, POPUP_SENDER);
  assert.equal(gen.ok, true);
  assert.equal(gen.identity.exists, true);

  // Grant arteeh.com WITHOUT identity first -> signing must be denied.
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://arteeh.com',
      capabilities: { avatar: true, preferences: true, destination: false, identity: false },
      tabId: 1
    },
    POPUP_SENDER
  );

  const now = env.now();
  const deniedSign = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-sign-proof',
      requestId: REQ_1,
      challenge: {
        nonce: NONCE_A,
        signerPeerId: 'alice-1',
        challengerPeerId: 'bob-1',
        issuedAt: now,
        expiresAt: now + 60_000
      }
    },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(deniedSign.reply.status, 'denied');

  // Now explicitly enable identity for arteeh.com and greenhouse.arteeh.com.
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:update-grant',
      origin: 'https://arteeh.com',
      capabilities: { avatar: true, preferences: true, destination: false, identity: true }
    },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://greenhouse.arteeh.com',
      capabilities: { avatar: false, preferences: false, destination: false, identity: true },
      tabId: 2
    },
    POPUP_SENDER
  );

  // Page tries to smuggle a different origin inside challenge -> ignored; exact sender origin is bound.
  const signedA = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-sign-proof',
      requestId: REQ_1,
      challenge: {
        origin: 'https://evil.example',
        nonce: NONCE_A,
        signerPeerId: 'alice-1',
        challengerPeerId: 'bob-1',
        issuedAt: now,
        expiresAt: now + 60_000
      }
    },
    makeTabSender(1, 'https://arteeh.com/room')
  );
  assert.equal(signedA.reply.status, 'ok');
  assert.equal(signedA.reply.proof.origin, 'https://arteeh.com');

  // Verify passes on arteeh.com, fails on greenhouse.arteeh.com.
  const vOk = await verifyChallengeProof(signedA.reply.proof, {
    expectedOrigin: 'https://arteeh.com',
    expectedSignerPeerId: 'alice-1',
    expectedChallengerPeerId: 'bob-1',
    expectedNonce: NONCE_A,
    now
  });
  assert.equal(vOk.ok, true);
  assert.equal(vOk.keyId, gen.identity.keyId);

  const vWrongSite = await verifyChallengeProof(signedA.reply.proof, {
    expectedOrigin: 'https://greenhouse.arteeh.com',
    expectedSignerPeerId: 'alice-1',
    expectedChallengerPeerId: 'bob-1',
    expectedNonce: NONCE_A,
    now
  });
  assert.equal(vWrongSite.ok, false);
  assert.equal(vWrongSite.reason, 'origin-mismatch');

  // Re-signing same (origin, challenger, nonce) is rejected as replay.
  const replaySign = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-sign-proof',
      requestId: REQ_2,
      challenge: {
        nonce: NONCE_A,
        signerPeerId: 'alice-1',
        challengerPeerId: 'bob-1',
        issuedAt: now,
        expiresAt: now + 60_000
      }
    },
    makeTabSender(1, 'https://arteeh.com/room')
  );
  assert.equal(replaySign.reply.status, 'replay');

  // Same key verifies on independent second site greenhouse.arteeh.com with identical keyId.
  const signedB = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-sign-proof',
      requestId: REQ_3,
      challenge: {
        nonce: NONCE_B,
        signerPeerId: 'alice-2',
        challengerPeerId: 'bob-2',
        issuedAt: now,
        expiresAt: now + 60_000
      }
    },
    makeTabSender(2, 'https://greenhouse.arteeh.com/')
  );
  assert.equal(signedB.reply.status, 'ok');
  assert.equal(signedB.reply.proof.keyId, gen.identity.keyId);
  assert.equal(signedB.reply.proof.origin, 'https://greenhouse.arteeh.com');

  // Expired challenge fails verification.
  env.advanceTime(61_000);
  const vExpired = await verifyChallengeProof(signedB.reply.proof, {
    expectedOrigin: 'https://greenhouse.arteeh.com',
    expectedSignerPeerId: 'alice-2',
    expectedChallengerPeerId: 'bob-2',
    expectedNonce: NONCE_B,
    now: env.now()
  });
  assert.equal(vExpired.ok, false);
  assert.equal(vExpired.reason, 'expired-or-invalid-time');
});

test('contacts prevent enumeration, require trusted popup approval, and isolate push updates per verified tab', async () => {
  const env = createFakeEnv();
  const controller = createController(env);
  const bobKey = await generateIdentityKeyRecord();

  env._grantHost('https://arteeh.com/*');
  env._grantHost('https://greenhouse.arteeh.com/*');
  env._addTab(1, 'https://arteeh.com/');
  env._addTab(2, 'https://greenhouse.arteeh.com/');

  await controller.handlePopupMessage({ type: 'aw-ext:generate-identity' }, POPUP_SENDER);
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://arteeh.com',
      capabilities: { avatar: false, preferences: false, destination: false, identity: true },
      tabId: 1
    },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://greenhouse.arteeh.com',
      capabilities: { avatar: false, preferences: false, destination: false, identity: true },
      tabId: 2
    },
    POPUP_SENDER
  );

  // Content tab CANNOT spoof trusted popup contact acceptance or key deletion.
  const spoofAccept = await controller.handlePopupMessage(
    { type: 'aw-ext:accept-contact', keyId: bobKey.keyId, publicKey: bobKey.publicJwk, nickname: 'Bob' },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(spoofAccept.ok, false);

  // Unverified peer cannot propose a contact into popup.
  const unverifiedProp = await controller.handleContentMessage(
    { type: 'aw-ext:identity-propose-contact', requestId: REQ_1, peerId: 'bob-1', direction: 'incoming', label: 'Bob' },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(unverifiedProp.reply.status, 'unverified');

  // Forged/tampered proof is rejected without leaking contact membership.
  const now = env.now();
  const bobProof = await signChallengeProof({
    keyRecord: bobKey,
    origin: 'https://arteeh.com',
    challenge: {
      nonce: NONCE_A,
      signerPeerId: 'bob-1',
      challengerPeerId: 'alice-1',
      issuedAt: now,
      expiresAt: now + 60_000
    },
    now
  });
  assert.equal(bobProof.ok, true);

  const forgedVerify = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-verify-peer',
      requestId: REQ_1,
      peerId: 'bob-1',
      localPeerId: 'alice-1',
      sessionNonce: NONCE_B,
      proof: { ...bobProof.proof, origin: 'https://greenhouse.arteeh.com' }
    },
    makeTabSender(2, 'https://greenhouse.arteeh.com/')
  );
  assert.equal(forgedVerify.reply.status, 'invalid');
  assert.equal(forgedVerify.reply.isContact, undefined);

  // Valid proof on Tab 1 verifies Bob (not a contact yet).
  const okVerify = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-verify-peer',
      requestId: REQ_2,
      peerId: 'bob-1',
      localPeerId: 'alice-1',
      sessionNonce: NONCE_B,
      proof: bobProof.proof
    },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(okVerify.reply.status, 'ok');
  assert.equal(okVerify.reply.isContact, false);
  assert.equal(okVerify.reply.friendAttest, null);

  // Proposing contact queues request in popup (still NOT a contact!).
  const proposed = await controller.handleContentMessage(
    { type: 'aw-ext:identity-propose-contact', requestId: REQ_3, peerId: 'bob-1', direction: 'incoming', label: 'Bob' },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(proposed.reply.status, 'queued');

  const st1 = await controller.handlePopupMessage({ type: 'aw-ext:get-state', tabId: 1 }, POPUP_SENDER);
  assert.equal(st1.pendingRequests.length, 1);
  assert.equal(Object.keys(st1.state.contacts).length, 0);

  // Accept contact in trusted popup -> pushes update ONLY to Tab 1 (NOT Tab 2!).
  env._sentMessages.length = 0;
  const accepted = await controller.handlePopupMessage(
    { type: 'aw-ext:accept-contact', requestId: st1.pendingRequests[0].id, nickname: 'Bob IRL' },
    POPUP_SENDER
  );
  assert.equal(accepted.ok, true);

  const tab1Pushes = env._sentMessages.filter(
    (m) => m.tabId === 1 && m.msg.type === 'aw-ext:push-peer-contact-update'
  );
  const tab2Pushes = env._sentMessages.filter(
    (m) => m.tabId === 2 && m.msg.type === 'aw-ext:push-peer-contact-update'
  );
  assert.equal(tab1Pushes.length, 1);
  assert.equal(tab2Pushes.length, 0);
  assert.equal(tab1Pushes[0].msg.isContact, true);
  assert.equal(tab1Pushes[0].msg.localNickname, 'Bob IRL');
  assert.ok(tab1Pushes[0].msg.friendAttest);

  // Verify the pushed friendAttest cryptographically!
  const myKeyRecord = await env.keyStore.get();
  const attestOk = await verifyFriendAttest(tab1Pushes[0].msg.friendAttest, {
    expectedOrigin: 'https://arteeh.com',
    expectedSignerPeerId: 'alice-1',
    expectedTargetPeerId: 'bob-1',
    expectedTargetKeyId: bobKey.keyId,
    expectedSessionNonce: NONCE_B,
    expectedSignerKeyId: myKeyRecord.keyId,
    signerPublicKey: myKeyRecord.publicJwk,
    now
  });
  assert.equal(attestOk.ok, true);

  // Guest mode / delete-identity / delete-all immediately disable signing and push active:false.
  env._sentMessages.length = 0;
  await controller.handlePopupMessage({ type: 'aw-ext:set-guest-mode', enabled: true }, POPUP_SENDER);
  const guestPushes = env._sentMessages.filter((m) => m.msg.type === 'aw-ext:push-identity-status');
  assert.ok(guestPushes.length >= 2);
  assert.ok(guestPushes.every((m) => m.msg.active === false && m.msg.reason === 'guest'));

  const signInGuest = await controller.handleContentMessage(
    {
      type: 'aw-ext:identity-sign-proof',
      requestId: REQ_1,
      challenge: {
        nonce: NONCE_C,
        signerPeerId: 'alice-1',
        challengerPeerId: 'bob-1',
        issuedAt: now,
        expiresAt: now + 60_000
      }
    },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(signInGuest.reply.status, 'denied');

  // Delete identity key clears keystore immediately.
  await controller.handlePopupMessage({ type: 'aw-ext:delete-identity' }, POPUP_SENDER);
  assert.equal(await env.keyStore.get(), null);
});
