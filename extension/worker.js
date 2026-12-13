/**
 * Chrome MV3 service worker for the A-Worlds Personal Client extension.
 */

import { createController } from './lib/controller.js';
import { createIndexedDbKeyStore } from './lib/keystore.js';

if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.setAccessLevel === 'function') {
  chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
}

const controller = createController({
  extensionId: chrome.runtime.id,
  storage: chrome.storage.local,
  permissions: chrome.permissions,
  scripting: chrome.scripting,
  tabs: chrome.tabs,
  keyStore: createIndexedDbKeyStore()
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  controller
    .handleMessage(message, sender)
    .then((result) => sendResponse(result))
    .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : 'Internal error.' }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.storage && chrome.storage.local && typeof chrome.storage.local.setAccessLevel === 'function') {
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
  }
  controller.reconcileScripts().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  controller.reconcileScripts().catch(() => {});
});

chrome.permissions.onRemoved.addListener(() => {
  controller.reconcileScripts().catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  controller.handleTabRemoved(tabId);
});
