import { createController } from './lib/controller.js';
import { createIndexedDbAvatarStore } from './lib/avatar-store.js';
import { createIndexedDbKeyStore } from './lib/keystore.js';
import { createIndexedDbNostrStore } from './lib/nostr-store.js';

function restrictStorageAccess() {
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.setAccessLevel === 'function') {
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
  }
  if (chrome.storage && chrome.storage.session && typeof chrome.storage.session.setAccessLevel === 'function') {
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
  }
}

restrictStorageAccess();

const controller = createController({
  extensionId: chrome.runtime.id,
  storage: chrome.storage.local,
  sessionStorage: chrome.storage && chrome.storage.session ? chrome.storage.session : null,
  permissions: chrome.permissions,
  scripting: chrome.scripting,
  tabs: chrome.tabs,
  keyStore: createIndexedDbKeyStore(),
  fetch: typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined,
  avatarStore: createIndexedDbAvatarStore(),
  nostrStore: createIndexedDbNostrStore()
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  controller
    .handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Internal error.' }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  restrictStorageAccess();
  controller.reconcileScripts().catch(() => {});
  controller.refreshTrustedLists().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  controller.reconcileScripts().catch(() => {});
  controller.refreshTrustedLists().catch(() => {});
});

if (chrome.permissions && chrome.permissions.onAdded && typeof chrome.permissions.onAdded.addListener === 'function') {
  chrome.permissions.onAdded.addListener((permissions) => {
    controller.handlePermissionsAdded(permissions).catch(() => {});
  });
}

chrome.permissions.onRemoved.addListener(() => {
  controller.reconcileScripts().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  controller.handleTabRemoved(tabId);
});
