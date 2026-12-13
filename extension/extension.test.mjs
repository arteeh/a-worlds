import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  buildClientResponse,
  CAPABILITIES,
  extractVerifiedSenderOrigin,
  hostnameToScriptId,
  MSG_READY,
  MSG_REQUEST,
  MSG_RESPONSE,
  originToHostPattern,
  parseClientRequest,
  parseExactOrigin,
  PROTOCOL_VERSION,
  sanitizeSelection,
  validateHttpsUrl
} from './lib/protocol.js';
import {
  addAvatar,
  addSavedSite,
  clearHistory,
  createDefaultState,
  deleteAllState,
  exportState,
  importState,
  recordHistoryVisit,
  resolveSelectionForOrigin,
  setGuestMode,
  setHistoryEnabled,
  setSiteGrant,
  STORAGE_KEY,
  updatePreferences
} from './lib/state.js';
import { createController } from './lib/controller.js';

const EXT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VALID_NONCE = '0123456789abcdef0123456789abcdef';
const SECOND_NONCE = 'fedcba9876543210fedcba9876543210';
const ERIS_URL = 'https://avatars.example.org/eris-v6.glb';
const ALT_AVATAR_URL = 'https://avatars.example.org/warden.vrm';

function createMockChromeEnv({ storageDelayMs = 0 } = {}) {
  const store = {};
  const grantedPatterns = new Set();
  const registeredScripts = new Map();
  const openTabs = new Map();
  const tabMessages = [];
  const injectedTabs = [];
  let permissionRequestCalls = 0;
  let tick = 0;

  const delay = () =>
    storageDelayMs > 0 ? new Promise((r) => setTimeout(r, storageDelayMs)) : Promise.resolve();

  const env = {
    extensionId: 'test-ext-id',
    clock: () => `2026-12-13T01:20:${String(tick++).padStart(2, '0')}.000Z`,
    storage: {
      async get(key) {
        await delay();
        if (typeof key === 'string') {
          return { [key]: store[key] === undefined ? undefined : structuredClone(store[key]) };
        }
        return structuredClone(store);
      },
      async set(obj) {
        await delay();
        for (const [k, v] of Object.entries(obj)) {
          store[k] = structuredClone(v);
        }
      }
    },
    permissions: {
      async request() {
        permissionRequestCalls++;
        throw new Error('Worker must never call chrome.permissions.request');
      },
      async contains({ origins = [] }) {
        return origins.every((p) => grantedPatterns.has(p));
      },
      async remove({ origins = [] }) {
        for (const p of origins) grantedPatterns.delete(p);
        return true;
      }
    },
    scripting: {
      async getRegisteredContentScripts(filter) {
        const all = Array.from(registeredScripts.values());
        if (filter && Array.isArray(filter.ids)) {
          return all.filter((s) => filter.ids.includes(s.id));
        }
        return all;
      },
      async registerContentScripts(list) {
        for (const item of list) {
          registeredScripts.set(item.id, structuredClone(item));
        }
      },
      async unregisterContentScripts(filter) {
        if (filter && Array.isArray(filter.ids)) {
          for (const id of filter.ids) registeredScripts.delete(id);
        } else {
          registeredScripts.clear();
        }
      },
      async executeScript({ target, files }) {
        injectedTabs.push({ tabId: target.tabId, files: [...files] });
        const tab = openTabs.get(target.tabId);
        if (tab && typeof tab.onInject === 'function') {
          tab.onInject(files);
        }
        return [];
      }
    },
    tabs: {
      async query({ url }) {
        const out = [];
        const hostPrefix = typeof url === 'string' && url.endsWith('/*') ? url.slice(0, -1) : null;
        for (const tab of openTabs.values()) {
          if (!hostPrefix) {
            out.push({ id: tab.id, url: tab.url, title: tab.title });
            continue;
          }
          const parsed = new URL(tab.url);
          const tabHostPattern = `https://${parsed.hostname}/`;
          if (parsed.protocol === 'https:' && tabHostPattern === hostPrefix) {
            // Only queryable when host permission is granted.
            if (grantedPatterns.has(`https://${parsed.hostname}/*`)) {
              out.push({ id: tab.id, url: tab.url, title: tab.title });
            }
          }
        }
        return out;
      },
      async get(tabId) {
        const tab = openTabs.get(tabId);
        if (!tab) throw new Error('No tab with id');
        return { id: tab.id, url: tab.url, title: tab.title };
      },
      async sendMessage(tabId, message) {
        tabMessages.push({ tabId, message: structuredClone(message) });
        const tab = openTabs.get(tabId);
        if (!tab || !tab.onMessage) {
          throw new Error('Receiving end does not exist.');
        }
        return tab.onMessage(structuredClone(message));
      }
    }
  };

  return {
    env,
    store,
    grantedPatterns,
    registeredScripts,
    openTabs,
    tabMessages,
    injectedTabs,
    getPermissionRequestCalls: () => permissionRequestCalls,
    grantHostPermission(origin) {
      grantedPatterns.add(originToHostPattern(origin));
    },
    revokeHostPermissionExternally(origin) {
      grantedPatterns.delete(originToHostPattern(origin));
    },
    addTab(id, url, { title = 'World', onMessage = null, onInject = null } = {}) {
      openTabs.set(id, { id, url, title, onMessage, onInject });
    }
  };
}

const POPUP_SENDER = { id: 'test-ext-id', url: 'chrome-extension://test-ext-id/popup.html' };

function makeTabSender(tabId, url, { frameId = 0, origin = undefined, title = 'World' } = {}) {
  const parsedOrigin = origin !== undefined ? origin : new URL(url).origin;
  return {
    id: 'test-ext-id',
    frameId,
    url,
    origin: parsedOrigin,
    tab: { id: tabId, url, title }
  };
}

// ---------------------------------------------------------------------------
// 1. Manifest & minimal permissions
// ---------------------------------------------------------------------------

test('manifest enforces MV3 minimal permissions with zero global site access', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.content_scripts, undefined, 'must not statically inject content scripts');
  assert.equal(manifest.host_permissions, undefined, 'must not declare global host_permissions');
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*']);
  assert.deepEqual([...manifest.permissions].sort(), ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.background.service_worker, 'worker.js');
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.action.default_popup, 'popup.html');

  for (const size of ['16', '48', '128']) {
    const iconPath = path.join(EXT_DIR, manifest.icons[size]);
    const buf = fs.readFileSync(iconPath);
    assert.deepEqual([...buf.subarray(0, 4)], [137, 80, 78, 71], `icon ${size} must be valid PNG`);
  }
});

// ---------------------------------------------------------------------------
// 2. Protocol & exact-origin validation
// ---------------------------------------------------------------------------

test('validateHttpsUrl and parseExactOrigin enforce HTTPS, no creds, max length, and exact ports', () => {
  assert.equal(validateHttpsUrl('http://arteeh.com/').ok, false);
  assert.equal(validateHttpsUrl('javascript:alert(1)').ok, false);
  assert.equal(validateHttpsUrl('data:text/html,hi').ok, false);
  assert.equal(validateHttpsUrl('https://user:pass@arteeh.com/a.glb').ok, false);
  assert.equal(validateHttpsUrl('https://arteeh.com/\nfoo').ok, false);
  assert.equal(validateHttpsUrl(`https://arteeh.com/${'a'.repeat(2040)}`).ok, false);

  const ok = validateHttpsUrl('https://arteeh.com:8443/world/');
  assert.equal(ok.ok, true);
  assert.equal(ok.origin, 'https://arteeh.com:8443');

  assert.equal(parseExactOrigin('https://arteeh.com:443/x'), 'https://arteeh.com');
  assert.equal(parseExactOrigin('https://arteeh.com:8443/x'), 'https://arteeh.com:8443');
  assert.notEqual(
    parseExactOrigin('https://arteeh.com/'),
    parseExactOrigin('https://arteeh.com:8443/')
  );
});

test('extractVerifiedSenderOrigin rejects subframes, non-HTTPS, and port/origin mismatches', () => {
  assert.equal(
    extractVerifiedSenderOrigin(makeTabSender(1, 'https://arteeh.com/', { frameId: 2 })).ok,
    false
  );
  assert.equal(
    extractVerifiedSenderOrigin(makeTabSender(1, 'http://arteeh.com/')).ok,
    false
  );
  assert.equal(
    extractVerifiedSenderOrigin(
      makeTabSender(1, 'https://arteeh.com:8443/', { origin: 'https://arteeh.com' })
    ).ok,
    false
  );
  const verified = extractVerifiedSenderOrigin(makeTabSender(5, 'https://arteeh.com:8443/room'));
  assert.equal(verified.ok, true);
  assert.equal(verified.origin, 'https://arteeh.com:8443');
  assert.equal(verified.tabId, 5);
});

test('parseClientRequest and sanitizeSelection enforce version, nonce, and value bounds', () => {
  assert.equal(
    parseClientRequest({ type: MSG_REQUEST, version: 1, nonce: 'short', capabilities: ['avatar'] })
      .ignore,
    true
  );
  assert.equal(
    parseClientRequest({
      type: MSG_REQUEST,
      version: 1,
      nonce: VALID_NONCE.toUpperCase(),
      capabilities: ['avatar']
    }).ignore,
    true
  );

  const incompat = parseClientRequest({
    type: MSG_REQUEST,
    version: 2,
    nonce: VALID_NONCE,
    capabilities: ['avatar']
  });
  assert.equal(incompat.ok, true);
  assert.equal(incompat.incompatible, true);

  const sel = sanitizeSelection({
    avatar: { url: 'http://insecure.example/a.glb' },
    preferences: { speed: 9.5, snapAngle: 45 },
    destination: { name: '  Greenhouse  ', url: 'https://greenhouse.arteeh.com/' }
  });
  assert.equal(sel.avatar, undefined);
  assert.deepEqual(sel.preferences, { snapAngle: 45 });
  assert.deepEqual(sel.destination, {
    name: 'Greenhouse',
    url: 'https://greenhouse.arteeh.com/'
  });

  const nonOk = buildClientResponse({
    nonce: VALID_NONCE,
    status: 'denied',
    selection: { avatar: { url: ERIS_URL } }
  });
  assert.deepEqual(nonOk.selection, {});
});

// ---------------------------------------------------------------------------
// 3. State: wardrobe, comfort, bookmarks, opt-in history, guest, export/import
// ---------------------------------------------------------------------------

test('state carries Eris and comfort across origins, keeps bookmarks private, and keeps history opt-in', () => {
  let state = createDefaultState();
  state = addAvatar(state, { name: 'Eris', url: ERIS_URL, select: true }).state;
  state = updatePreferences(state, { speed: 4.0, snapAngle: 15 }).state;
  state = addSavedSite(state, { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }).state;
  state = addSavedSite(state, { name: 'Secret Lab', url: 'https://lab.example.org/' }).state;

  state = setSiteGrant(state, 'https://arteeh.com', {
    capabilities: { avatar: true, preferences: true, destination: true }
  }).state;
  state = setSiteGrant(state, 'https://greenhouse.arteeh.com', {
    capabilities: { avatar: true, preferences: true, destination: false }
  }).state;

  // Both origins reuse Eris and comfort preferences; neither automatically receives savedSites.
  const hubSel = resolveSelectionForOrigin(state, 'https://arteeh.com', CAPABILITIES);
  assert.equal(hubSel.status, 'ok');
  assert.deepEqual(hubSel.selection, {
    avatar: { url: ERIS_URL },
    preferences: { speed: 4, snapAngle: 15 }
  });

  const greenSel = resolveSelectionForOrigin(state, 'https://greenhouse.arteeh.com', CAPABILITIES);
  assert.equal(greenSel.status, 'ok');
  assert.deepEqual(greenSel.selection, {
    avatar: { url: ERIS_URL },
    preferences: { speed: 4, snapAngle: 15 }
  });

  // History is OFF by default and never recorded until opted in.
  assert.equal(state.historyEnabled, false);
  state = recordHistoryVisit(state, { url: 'https://arteeh.com/', title: 'Hub' });
  assert.equal(state.history.length, 0);

  state = setHistoryEnabled(state, true).state;
  state = recordHistoryVisit(state, { url: 'https://arteeh.com/', title: 'Hub' });
  assert.equal(state.history.length, 1);

  // Guest mode pauses history and denies selections.
  state = setGuestMode(state, true).state;
  state = recordHistoryVisit(state, { url: 'https://greenhouse.arteeh.com/', title: 'Greenhouse' });
  assert.equal(state.history.length, 1);
  assert.deepEqual(resolveSelectionForOrigin(state, 'https://arteeh.com', CAPABILITIES), {
    status: 'denied',
    selection: {}
  });

  // Export -> Import into a fresh client restores wardrobe/prefs/sites but NEVER imports site grants.
  const backup = exportState(state);
  const fresh = createDefaultState();
  const imported = importState(fresh, backup);
  assert.equal(imported.ok, true);
  assert.equal(imported.state.wardrobe.length, 1);
  assert.equal(imported.state.preferences.speed, 4);
  assert.equal(imported.state.savedSites.length, 2);
  assert.deepEqual(imported.state.grants, {});

  state = clearHistory(state).state;
  assert.equal(state.history.length, 0);
  assert.deepEqual(deleteAllState(), createDefaultState());
});

// ---------------------------------------------------------------------------
// 4. Controller: exact-origin ports, authoritative send-destination, races, external revocation
// ---------------------------------------------------------------------------

test('controller isolates exact origins including ports and keeps shared hostname script until last port is revoked', async () => {
  const mock = createMockChromeEnv();
  const controller = createController(mock.env);

  await controller.handlePopupMessage(
    { type: 'aw-ext:add-avatar', name: 'Eris', url: ERIS_URL, select: true },
    POPUP_SENDER
  );

  // Cannot grant without browser host permission first.
  const noPerm = await controller.handlePopupMessage(
    { type: 'aw-ext:grant-origin', origin: 'https://world.example:8443' },
    POPUP_SENDER
  );
  assert.equal(noPerm.ok, false);

  // Grant host permission (explicit click in popup) and approve ONLY :8443.
  mock.grantHostPermission('https://world.example:8443');
  mock.addTab(10, 'https://world.example:8443/room', {
    onMessage: () => ({ ok: true, delivered: true })
  });
  mock.addTab(11, 'https://world.example/other', {
    onMessage: () => ({ ok: true, delivered: true })
  });

  const granted = await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://world.example:8443',
      capabilities: { avatar: true, preferences: true, destination: false },
      tabId: 10
    },
    POPUP_SENDER
  );
  assert.equal(granted.ok, true);
  assert.equal(mock.registeredScripts.has(hostnameToScriptId('world.example')), true);

  // Approved port :8443 receives active init + ok response.
  const init8443 = await controller.handleContentMessage(
    { type: 'aw-ext:bridge-init' },
    makeTabSender(10, 'https://world.example:8443/room')
  );
  assert.equal(init8443.active, true);

  const req8443 = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    makeTabSender(10, 'https://world.example:8443/room')
  );
  assert.equal(req8443.response.status, 'ok');
  assert.deepEqual(req8443.response.selection, { avatar: { url: ERIS_URL } });

  // Different port (:443) on the SAME hostname stays completely silent!
  const init443 = await controller.handleContentMessage(
    { type: 'aw-ext:bridge-init' },
    makeTabSender(11, 'https://world.example/other')
  );
  assert.equal(init443.active, false);

  const req443 = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: SECOND_NONCE, capabilities: ['avatar'] },
    makeTabSender(11, 'https://world.example/other')
  );
  assert.equal(req443.ignore, true);

  // Approve :443 too, then revoke :8443 -> host script & permission remain for :443.
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://world.example',
      capabilities: { avatar: true, preferences: false, destination: false },
      tabId: 11
    },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    { type: 'aw-ext:revoke-origin', origin: 'https://world.example:8443' },
    POPUP_SENDER
  );
  assert.equal(mock.registeredScripts.has(hostnameToScriptId('world.example')), true);
  assert.equal(mock.grantedPatterns.has('https://world.example/*'), true);

  // Revoked :8443 now receives status: 'revoked'; :443 still works.
  const afterRevoke8443 = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    makeTabSender(10, 'https://world.example:8443/room')
  );
  assert.equal(afterRevoke8443.response.status, 'revoked');

  const stillOk443 = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: SECOND_NONCE, capabilities: ['avatar'] },
    makeTabSender(11, 'https://world.example/other')
  );
  assert.equal(stillOk443.response.status, 'ok');

  // Revoke last origin (:443) -> unregisters script and removes host permission.
  await controller.handlePopupMessage(
    { type: 'aw-ext:revoke-origin', origin: 'https://world.example' },
    POPUP_SENDER
  );
  assert.equal(mock.registeredScripts.size, 0);
  assert.equal(mock.grantedPatterns.size, 0);
  assert.equal(mock.getPermissionRequestCalls(), 0);
});

test('send-destination pushes authoritative snapshot with approved avatar + preferences + single destination', async () => {
  const mock = createMockChromeEnv();
  const controller = createController(mock.env);

  await controller.handlePopupMessage(
    { type: 'aw-ext:add-avatar', name: 'Eris', url: ERIS_URL, select: true },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    { type: 'aw-ext:update-preferences', preferences: { speed: 3.6, snapAngle: 45 } },
    POPUP_SENDER
  );
  const site1 = await controller.handlePopupMessage(
    { type: 'aw-ext:add-saved-site', name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    { type: 'aw-ext:add-saved-site', name: 'Private Space', url: 'https://private.example.org/' },
    POPUP_SENDER
  );

  mock.grantHostPermission('https://arteeh.com');
  const receivedByTab = [];
  mock.addTab(1, 'https://arteeh.com/', {
    onMessage: (msg) => {
      receivedByTab.push(msg);
      if (msg.type === 'aw-ext:ping') {
        return { ok: true, hasRequested: true, hasNonce: true, capabilities: [...CAPABILITIES] };
      }
      return { ok: true, delivered: true };
    }
  });

  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://arteeh.com',
      capabilities: { avatar: true, preferences: true, destination: true },
      tabId: 1
    },
    POPUP_SENDER
  );

  const sent = await controller.handlePopupMessage(
    {
      type: 'aw-ext:send-destination',
      tabId: 1,
      origin: 'https://arteeh.com',
      siteId: site1.site.id
    },
    POPUP_SENDER
  );
  assert.equal(sent.ok, true);
  assert.deepEqual(sent.selection, {
    avatar: { url: ERIS_URL },
    preferences: { speed: 3.6, snapAngle: 45 },
    destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
  });

  const lastPush = receivedByTab.at(-1);
  assert.equal(lastPush.type, 'aw-ext:push-response');
  assert.equal(lastPush.requireCapability, 'destination');
  assert.deepEqual(lastPush.selection, {
    avatar: { url: ERIS_URL },
    preferences: { speed: 3.6, snapAngle: 45 },
    destination: { name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
  });
});

test('serialized state lock prevents stale history write from resurrecting a revoked grant', async () => {
  const mock = createMockChromeEnv({ storageDelayMs: 12 });
  const controller = createController(mock.env);

  await controller.handlePopupMessage(
    { type: 'aw-ext:set-history-enabled', enabled: true },
    POPUP_SENDER
  );
  mock.grantHostPermission('https://arteeh.com');
  mock.addTab(7, 'https://arteeh.com/', {
    onMessage: () => ({ ok: true, delivered: true })
  });
  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://arteeh.com',
      capabilities: { avatar: true, preferences: true, destination: true },
      tabId: 7
    },
    POPUP_SENDER
  );

  // Fire a history-recording page request concurrently with revoke-origin.
  const [pageReply, revokeReply] = await Promise.all([
    controller.handleContentMessage(
      { type: 'aw-ext:page-request', version: 1, nonce: VALID_NONCE, capabilities: ['preferences'] },
      makeTabSender(7, 'https://arteeh.com/')
    ),
    controller.handlePopupMessage(
      { type: 'aw-ext:revoke-origin', origin: 'https://arteeh.com' },
      POPUP_SENDER
    )
  ]);

  assert.equal(revokeReply.ok, true);
  assert.ok(pageReply.response);

  // Final persisted state MUST have zero grants; revocation cannot be clobbered.
  const finalState = await controller.loadState();
  assert.equal(finalState.grants['https://arteeh.com'], undefined);
  assert.equal(mock.registeredScripts.size, 0);
});

test('external permission removal triggers guest fallback on live tabs and cleans scripts (#12)', async () => {
  const mock = createMockChromeEnv();
  const controller = createController(mock.env);

  await controller.handlePopupMessage(
    { type: 'aw-ext:add-avatar', name: 'Eris', url: ERIS_URL, select: true },
    POPUP_SENDER
  );

  mock.grantHostPermission('https://arteeh.com');
  mock.grantHostPermission('https://greenhouse.arteeh.com');

  const pushedHub = [];
  const pushedGreen = [];
  mock.addTab(1, 'https://arteeh.com/', {
    onMessage: (m) => {
      pushedHub.push(m);
      return { ok: true, delivered: true };
    }
  });
  mock.addTab(2, 'https://greenhouse.arteeh.com/', {
    onMessage: (m) => {
      pushedGreen.push(m);
      return { ok: true, delivered: true };
    }
  });

  await controller.handlePopupMessage(
    { type: 'aw-ext:grant-origin', origin: 'https://arteeh.com', tabId: 1 },
    POPUP_SENDER
  );
  await controller.handlePopupMessage(
    { type: 'aw-ext:grant-origin', origin: 'https://greenhouse.arteeh.com', tabId: 2 },
    POPUP_SENDER
  );

  // Both tabs connect via page-request.
  const hubReq = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(hubReq.response.status, 'ok');
  const greenReq = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: SECOND_NONCE, capabilities: ['avatar'] },
    makeTabSender(2, 'https://greenhouse.arteeh.com/')
  );
  assert.equal(greenReq.response.status, 'ok');

  // User revokes arteeh.com externally via Chrome settings (permissions.onRemoved -> reconcileScripts).
  mock.revokeHostPermissionExternally('https://arteeh.com');
  await controller.reconcileScripts();

  // Live arteeh.com tab received status: 'revoked' push (guest fallback) despite host permission being gone.
  const hubRevokePush = pushedHub.find(
    (m) => m.type === 'aw-ext:push-response' && m.status === 'revoked'
  );
  assert.ok(hubRevokePush, 'live tab must receive guest fallback revoke push');
  assert.deepEqual(hubRevokePush.selection, {});

  // Orphaned script for arteeh.com removed; greenhouse stays registered and active.
  assert.equal(mock.registeredScripts.has(hostnameToScriptId('arteeh.com')), false);
  assert.equal(mock.registeredScripts.has(hostnameToScriptId('greenhouse.arteeh.com')), true);

  // Subsequent request from revoked arteeh.com tab returns revoked.
  const retryHub = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    makeTabSender(1, 'https://arteeh.com/')
  );
  assert.equal(retryHub.response.status, 'revoked');

  // Unrelated origin greenhouse still works until guest mode is enabled.
  await controller.handlePopupMessage(
    { type: 'aw-ext:set-guest-mode', enabled: true },
    POPUP_SENDER
  );
  assert.ok(
    pushedGreen.some((m) => m.type === 'aw-ext:push-response' && m.status === 'revoked'),
    'enabling guest mode must push revoke to remaining approved origins'
  );
  const guestReq = await controller.handleContentMessage(
    { type: 'aw-ext:page-request', version: 1, nonce: SECOND_NONCE, capabilities: ['avatar'] },
    makeTabSender(2, 'https://greenhouse.arteeh.com/')
  );
  assert.equal(guestReq.response.status, 'denied');
});

test('controller rejects spoofed admin commands from content script tabs and handles delete-all', async () => {
  const mock = createMockChromeEnv();
  const controller = createController(mock.env);

  const spoofed = await controller.handlePopupMessage(
    { type: 'aw-ext:delete-all' },
    makeTabSender(1, 'https://evil.example/')
  );
  assert.equal(spoofed.ok, false);

  await controller.handlePopupMessage(
    { type: 'aw-ext:add-avatar', name: 'Alt', url: ALT_AVATAR_URL, select: true },
    POPUP_SENDER
  );
  mock.grantHostPermission('https://arteeh.com');
  mock.addTab(1, 'https://arteeh.com/', { onMessage: () => ({ ok: true, delivered: true }) });
  await controller.handlePopupMessage(
    { type: 'aw-ext:grant-origin', origin: 'https://arteeh.com', tabId: 1 },
    POPUP_SENDER
  );

  const wiped = await controller.handlePopupMessage({ type: 'aw-ext:delete-all' }, POPUP_SENDER);
  assert.equal(wiped.ok, true);
  assert.equal(wiped.state.wardrobe.length, 0);
  assert.deepEqual(wiped.state.grants, {});
  assert.equal(mock.registeredScripts.size, 0);
  assert.equal(mock.grantedPatterns.size, 0);
});

// ---------------------------------------------------------------------------
// 5. Content script sandbox: idempotency, subframes, origin checks, late load, non-A-Frame
// ---------------------------------------------------------------------------

function mountContentScript({ url, isTop = true, controller, tabId = 1 }) {
  const source = fs.readFileSync(path.join(EXT_DIR, 'content.js'), 'utf8');
  const parsed = new URL(url);
  const posted = [];
  const windowListeners = [];
  const runtimeListeners = [];

  const mockWindow = {
    location: { protocol: parsed.protocol, origin: parsed.origin, href: parsed.href },
    addEventListener(type, fn) {
      if (type === 'message') windowListeners.push(fn);
    },
    postMessage(data, targetOrigin) {
      posted.push({ data: structuredClone(data), targetOrigin });
    }
  };
  mockWindow.top = isTop ? mockWindow : { otherTop: true };

  const sender = makeTabSender(tabId, url, { frameId: isTop ? 0 : 3 });
  const sandbox = {
    window: mockWindow,
    // Intentionally omit `document` to verify zero DOM access on non-A-Frame pages.
    chrome: {
      runtime: {
        sendMessage(msg) {
          return controller.handleContentMessage(msg, sender);
        },
        onMessage: {
          addListener(fn) {
            runtimeListeners.push(fn);
          }
        }
      }
    }
  };

  function runScript() {
    vm.runInNewContext(source, sandbox);
  }

  runScript();

  return {
    posted,
    windowListeners,
    runtimeListeners,
    runAgain: runScript,
    dispatchPageMessage(data, { origin = parsed.origin, sourceWin = mockWindow } = {}) {
      for (const fn of windowListeners) {
        fn({ data, origin, source: sourceWin });
      }
    },
    deliverFromWorker(msg) {
      let reply = null;
      for (const fn of runtimeListeners) {
        fn(msg, {}, (res) => {
          reply = res;
        });
      }
      return reply;
    }
  };
}

test('content.js never injects twice, ignores subframes/bad origins, emits ready when late, and filters pushed capabilities', async () => {
  const mock = createMockChromeEnv();
  const controller = createController(mock.env);

  await controller.handlePopupMessage(
    { type: 'aw-ext:add-avatar', name: 'Eris', url: ERIS_URL, select: true },
    POPUP_SENDER
  );
  const saved = await controller.handlePopupMessage(
    { type: 'aw-ext:add-saved-site', name: 'Hub', url: 'https://arteeh.com/' },
    POPUP_SENDER
  );
  mock.grantHostPermission('https://greenhouse.arteeh.com');

  let mounted = null;
  mock.addTab(20, 'https://greenhouse.arteeh.com/', {
    onMessage: (msg) => mounted.deliverFromWorker(msg)
  });

  await controller.handlePopupMessage(
    {
      type: 'aw-ext:grant-origin',
      origin: 'https://greenhouse.arteeh.com',
      capabilities: { avatar: true, preferences: true, destination: true },
      tabId: 20
    },
    POPUP_SENDER
  );

  // Subframe does nothing at all.
  const sub = mountContentScript({
    url: 'https://greenhouse.arteeh.com/embed',
    isTop: false,
    controller,
    tabId: 20
  });
  assert.equal(sub.windowListeners.length, 0);
  assert.equal(sub.posted.length, 0);

  // Top window mounts cleanly without touching DOM (non-A-Frame safe).
  mounted = mountContentScript({
    url: 'https://greenhouse.arteeh.com/',
    isTop: true,
    controller,
    tabId: 20
  });
  // Double-injection attempt must be a complete no-op.
  mounted.runAgain();
  assert.equal(mounted.windowListeners.length, 1);
  assert.equal(mounted.runtimeListeners.length, 1);

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mounted.posted.length, 1);
  assert.deepEqual(mounted.posted[0], {
    data: { type: MSG_READY, version: PROTOCOL_VERSION },
    targetOrigin: 'https://greenhouse.arteeh.com'
  });

  // Wrong origin and wrong source are ignored.
  mounted.dispatchPageMessage(
    { type: MSG_REQUEST, version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    { origin: 'https://evil.example' }
  );
  mounted.dispatchPageMessage(
    { type: MSG_REQUEST, version: 1, nonce: VALID_NONCE, capabilities: ['avatar'] },
    { sourceWin: { spoofed: true } }
  );
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mounted.posted.length, 1);

  // Late-loading scene sends request for ONLY ['avatar', 'destination'] (not 'preferences').
  mounted.dispatchPageMessage({
    type: MSG_REQUEST,
    version: 1,
    nonce: VALID_NONCE,
    capabilities: ['avatar', 'destination']
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mounted.posted.length, 2);
  assert.deepEqual(mounted.posted[1], {
    data: {
      type: MSG_RESPONSE,
      version: 1,
      nonce: VALID_NONCE,
      status: 'ok',
      selection: { avatar: { url: ERIS_URL } }
    },
    targetOrigin: 'https://greenhouse.arteeh.com'
  });

  // Explicit send-destination pushes authoritative snapshot; content.js preserves avatar + destination
  // while filtering out unrequested preferences.
  const sent = await controller.handlePopupMessage(
    {
      type: 'aw-ext:send-destination',
      tabId: 20,
      origin: 'https://greenhouse.arteeh.com',
      siteId: saved.site.id
    },
    POPUP_SENDER
  );
  assert.equal(sent.ok, true);
  assert.equal(mounted.posted.length, 3);
  assert.deepEqual(mounted.posted[2], {
    data: {
      type: MSG_RESPONSE,
      version: 1,
      nonce: VALID_NONCE,
      status: 'ok',
      selection: {
        avatar: { url: ERIS_URL },
        destination: { name: 'Hub', url: 'https://arteeh.com/' }
      }
    },
    targetOrigin: 'https://greenhouse.arteeh.com'
  });

  // Incompatible request version returns status: 'incompatible'.
  mounted.dispatchPageMessage({
    type: MSG_REQUEST,
    version: 99,
    nonce: SECOND_NONCE,
    capabilities: ['avatar']
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mounted.posted.length, 4);
  assert.deepEqual(mounted.posted[3].data, {
    type: MSG_RESPONSE,
    version: 1,
    nonce: SECOND_NONCE,
    status: 'incompatible',
    selection: {}
  });
});

test('popup.html and worker.js follow MV3 CSP and trusted storage hygiene', () => {
  const html = fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8');
  assert.equal(/<script[^>]*>[^<]+<\/script>/i.test(html), false, 'no inline scripts in popup.html');
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'no inline event handlers in popup.html');
  assert.equal(/https?:\/\//i.test(html.replace(/placeholder="[^"]*"/g, '')), false, 'no external asset loads');

  const workerSrc = fs.readFileSync(path.join(EXT_DIR, 'worker.js'), 'utf8');
  assert.match(workerSrc, /setAccessLevel\(\{\s*accessLevel:\s*'TRUSTED_CONTEXTS'\s*\}\)/);
  assert.match(workerSrc, /chrome\.permissions\.onRemoved\.addListener/);
});
