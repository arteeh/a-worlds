import {
  buildClientResponse,
  CAPABILITIES,
  extractHostname,
  extractVerifiedSenderOrigin,
  hostnameToScriptId,
  originToHostPattern,
  parseClientMutation,
  parseClientRequest,
  parseExactOrigin,
  validateHttpsUrl,
  validatePublicAvatarUrl
} from './protocol.js';
import {
  computeKeyId,
  generateIdentityKeyRecord,
  isValidKeyId,
  isValidNonce,
  isValidPeerId,
  sanitizeLabel,
  sanitizePublicJwk,
  signChallengeProof,
  signFriendAttest,
  verifyChallengeProof
} from './identity.js';
import {
  AVATAR_IPC_CHUNK_BYTES,
  base64ToBytes,
  bytesToBase64,
  computeSha256Hex,
  createMemoryAvatarStore,
  isValidSha256,
  sanitizeAvatarName,
  sanitizeAvatarStats,
  validateGlbHeader
} from './avatar-store.js';
import { createMemoryKeyStore } from './keystore.js';
import { createMemoryNostrStore } from './nostr-store.js';
import {
  createSignedProfileEvent,
  DEFAULT_RELAYS,
  encodeNpub,
  fetchProfile,
  generateNostrKeypair,
  getPublicKey,
  MAX_RELAYS,
  parseNostrPublicKey,
  parseNostrSecretKey,
  publishProfile,
  sanitizeRelays,
  signAccountBinding,
  validateProfileDraft,
  validateRelayUrl,
  verifyBoundProfileEvent
} from './nostr-profile.js';
import {
  fetchAndVerifyTrustedList,
  isListExpired,
  MIN_REFRESH_INTERVAL_MS,
  parseIsoTimestamp,
  verifyTrustedList
} from './trusted-lists.js';
import {
  addAvatarEntry,
  addAvatarUrlEntry,
  addOrUpdateContact,
  addSavedSite,
  clearActiveAvatar,
  deleteAllState,
  effectiveTrustForOrigin,
  exportState,
  getContact,
  importState,
  listAllTrustedOrigins,
  listOriginsForHostname,
  normalizeState,
  recordTrustedListError,
  removeAvatarEntry,
  removeContact,
  removeSavedSite,
  reorderAvatarEntries,
  removeTrustedList,
  resolveSelectionForOrigin,
  revokeSiteGrant,
  setActiveAvatar,
  setGuestMode,
  setSiteGrant,
  STORAGE_KEY,
  updatePreferences,
  upsertTrustedList
} from './state.js';

export function createController(env) {
  const revokedTabs = new Map();
  const tabRequests = new Map();
  const tabPeers = new Map();
  const pendingRequests = new Map();
  const signedChallenges = new Map();
  const signRateMap = new Map();
  const mutateRateMap = new Map();
  const pendingAvatarUploads = new Map();
  const avatarReadCache = new Map();
  const pendingPermissionIntents = new Map();
  const keyStore = env.keyStore || createMemoryKeyStore();
  const avatarStore = env.avatarStore || createMemoryAvatarStore();
  const nostrStore = env.nostrStore || createMemoryNostrStore();
  const sessionStorage =
    env.sessionStorage &&
    typeof env.sessionStorage.get === 'function' &&
    typeof env.sessionStorage.set === 'function'
      ? env.sessionStorage
      : null;

  const MAX_PENDING_REQUESTS = 64;
  const MAX_SIGNED_CHALLENGES = 512;
  const MAX_SIGNS_PER_MINUTE = 60;
  const MAX_MUTATES_PER_WINDOW = 25;
  const MUTATE_WINDOW_MS = 10_000;
  const UPLOAD_TTL_MS = 120_000;
  const READ_CACHE_TTL_MS = 15_000;
  const PENDING_PERMISSION_STORAGE_KEY = 'aw_pending_permission_intents';
  const PENDING_PERMISSION_POPUP_KEY = 'aw_pending_permission_popup';
  const PENDING_PERMISSION_TTL_MS = 120_000;
  const MAX_PENDING_PERMISSION_INTENTS = 32;

  function nowMs() {
    return typeof env.now === 'function' ? env.now() : Date.now();
  }

  function nowIso() {
    return typeof env.clock === 'function' ? env.clock() : new Date(nowMs()).toISOString();
  }

  function prunePendingUploads() {
    const now = nowMs();
    for (const [key, entry] of pendingAvatarUploads.entries()) {
      if (now - entry.updatedAt > UPLOAD_TTL_MS) {
        pendingAvatarUploads.delete(key);
      }
    }
  }

  async function readAvatarRecordCached(sha256) {
    const now = nowMs();
    for (const [k, v] of avatarReadCache.entries()) {
      if (now - v.cachedAt > READ_CACHE_TTL_MS) {
        avatarReadCache.delete(k);
      }
    }
    const cached = avatarReadCache.get(sha256);
    if (cached) {
      cached.cachedAt = now;
      return cached.record;
    }
    const rec = typeof avatarStore.getByHash === 'function'
      ? await avatarStore.getByHash(sha256)
      : await avatarStore.get();
    if (!rec || rec.sha256 !== sha256) return null;
    if (avatarReadCache.size >= 2) {
      const oldestKey = avatarReadCache.keys().next().value;
      if (oldestKey !== undefined) avatarReadCache.delete(oldestKey);
    }
    avatarReadCache.set(sha256, { record: rec, cachedAt: now });
    return rec;
  }

  function invalidateAvatarReadCache(sha256) {
    if (sha256) {
      avatarReadCache.delete(sha256);
    } else {
      avatarReadCache.clear();
    }
  }

  async function loadKeyRecord() {
    try {
      const rec = await keyStore.get();
      if (!rec || !rec.privateKey || !rec.publicJwk || !isValidKeyId(rec.keyId)) return null;
      return rec;
    } catch {
      return null;
    }
  }

  async function loadNostrRecord(keyRecord) {
    if (!keyRecord || !isValidKeyId(keyRecord.keyId)) return null;
    try {
      const rec = await nostrStore.get();
      if (!rec || rec.keyId !== keyRecord.keyId || !parseNostrPublicKey(rec.pubkey)) return null;
      return rec;
    } catch {
      return null;
    }
  }

  async function resolveVerifiedLocalProfile(nostrRecord, keyRecord) {
    if (!nostrRecord || !keyRecord || !nostrRecord.signedEvent) {
      return { profile: null, nostrEvent: null };
    }
    const check = await verifyBoundProfileEvent(nostrRecord.signedEvent, {
      expectedKeyId: keyRecord.keyId,
      expectedPublicJwk: keyRecord.publicJwk,
      expectedPubkey: nostrRecord.pubkey,
      cryptoObj: env.crypto
    });
    if (!check.ok) {
      return { profile: null, nostrEvent: null };
    }
    return { profile: check.profile, nostrEvent: check.event };
  }

  async function nostrProfileSummary(nostrRecord, keyRecord) {
    if (!nostrRecord || !keyRecord || nostrRecord.keyId !== keyRecord.keyId) {
      return null;
    }
    const resolved = await resolveVerifiedLocalProfile(nostrRecord, keyRecord);
    const relays = sanitizeRelays(nostrRecord.relays, {
      fallbackToDefault: true,
      allowLocalWs: Boolean(env.allowLocalWs)
    });
    return {
      linked: true,
      verified: Boolean(resolved.profile),
      mode: nostrRecord.mode || 'generated',
      pubkey: nostrRecord.pubkey,
      npub: encodeNpub(nostrRecord.pubkey),
      relays,
      publishedRelays: Array.isArray(nostrRecord.publishedRelays) ? nostrRecord.publishedRelays.slice() : [],
      linkedAt: nostrRecord.linkedAt || null,
      publishedAt: nostrRecord.publishedAt || null,
      profile: resolved.profile,
      draft: nostrRecord.draft || null,
      binding: nostrRecord.binding || null
    };
  }

  function parseRelayInput(rawRelays) {
    const allowLocalWs = Boolean(env.allowLocalWs);
    const lines = Array.isArray(rawRelays)
      ? rawRelays
      : typeof rawRelays === 'string'
        ? rawRelays.split(/\r?\n/)
        : [];
    const cleaned = [];
    const seen = new Set();
    for (const line of lines) {
      if (typeof line !== 'string' || !line.trim()) continue;
      if (cleaned.length >= MAX_RELAYS) {
        return { ok: false, error: `At most ${MAX_RELAYS} relays are allowed.` };
      }
      const checked = validateRelayUrl(line, { allowLocalWs });
      if (!checked.ok) {
        return { ok: false, error: `Relay "${line.trim()}": ${checked.error}` };
      }
      if (!seen.has(checked.url)) {
        seen.add(checked.url);
        cleaned.push(checked.url);
      }
    }
    return { ok: true, relays: cleaned.length > 0 ? cleaned : DEFAULT_RELAYS.slice() };
  }

  function resolveNostrKeyInput({ existingKey, existingKeyMode, storedRecord }) {
    const trimmed = typeof existingKey === 'string' ? existingKey.trim() : '';
    if (!trimmed) {
      if (storedRecord && storedRecord.secretKeyHex) {
        const cleanSecret = parseNostrSecretKey(storedRecord.secretKeyHex);
        if (cleanSecret) {
          return {
            ok: true,
            mode: storedRecord.mode === 'imported' ? 'imported' : 'generated',
            secretKeyHex: cleanSecret,
            pubkey: getPublicKey(cleanSecret),
            isNewKey: false
          };
        }
      }
      if (storedRecord && storedRecord.mode === 'readonly' && parseNostrPublicKey(storedRecord.pubkey)) {
        return {
          ok: true,
          mode: 'readonly',
          secretKeyHex: null,
          pubkey: storedRecord.pubkey,
          isNewKey: false
        };
      }
      return {
        ok: true,
        mode: 'generated',
        secretKeyHex: null,
        pubkey: null,
        isNewKey: true
      };
    }

    const lower = trimmed.toLowerCase();
    if (lower.startsWith('npub1')) {
      const pubkey = parseNostrPublicKey(trimmed);
      if (!pubkey) return { ok: false, error: 'Invalid npub public key.' };
      return { ok: true, mode: 'readonly', secretKeyHex: null, pubkey, isNewKey: false };
    }
    if (lower.startsWith('nsec1')) {
      const secretKeyHex = parseNostrSecretKey(trimmed);
      if (!secretKeyHex) return { ok: false, error: 'Invalid nsec secret key.' };
      return {
        ok: true,
        mode: 'imported',
        secretKeyHex,
        pubkey: getPublicKey(secretKeyHex),
        isNewKey: false
      };
    }
    if (existingKeyMode === 'imported') {
      const secretKeyHex = parseNostrSecretKey(trimmed);
      if (!secretKeyHex) return { ok: false, error: 'Invalid 64-character hex Nostr secret key.' };
      return {
        ok: true,
        mode: 'imported',
        secretKeyHex,
        pubkey: getPublicKey(secretKeyHex),
        isNewKey: false
      };
    }
    const pubkey = parseNostrPublicKey(trimmed);
    if (!pubkey) {
      return { ok: false, error: 'Enter a valid npub1..., nsec1..., or 64-character hex key.' };
    }
    return { ok: true, mode: 'readonly', secretKeyHex: null, pubkey, isNewKey: false };
  }

  function identitySummary(keyRecord) {
    if (!keyRecord) {
      return { exists: false, keyId: null, fingerprint: null, createdAt: null };
    }
    return {
      exists: true,
      keyId: keyRecord.keyId,
      fingerprint: keyRecord.fingerprint,
      createdAt: keyRecord.createdAt || null
    };
  }

  async function hasHostPermission(exactOrigin) {
    const pattern = originToHostPattern(exactOrigin);
    if (!pattern) return false;
    try {
      return Boolean(await env.permissions.contains({ origins: [pattern] }));
    } catch {
      return false;
    }
  }

  async function isOriginEffectivelyActive(state, exactOrigin) {
    const trust = effectiveTrustForOrigin(state, exactOrigin, nowMs());
    if (!trust.trusted) return false;
    return hasHostPermission(exactOrigin);
  }

  function canUseIdentityWhenApproved(state, keyRecord, isApproved) {
    return Boolean(isApproved && keyRecord && !state.guestMode);
  }

  function checkMutateRateLimit(origin) {
    const now = nowMs();
    const cutoff = now - MUTATE_WINDOW_MS;
    const list = (mutateRateMap.get(origin) || []).filter((ts) => ts > cutoff);
    if (list.length >= MAX_MUTATES_PER_WINDOW) {
      mutateRateMap.set(origin, list);
      return false;
    }
    list.push(now);
    mutateRateMap.set(origin, list);
    return true;
  }

  function checkSignRateLimit(origin) {
    const now = nowMs();
    const cutoff = now - 60_000;
    const list = (signRateMap.get(origin) || []).filter((ts) => ts > cutoff);
    if (list.length >= MAX_SIGNS_PER_MINUTE) {
      signRateMap.set(origin, list);
      return false;
    }
    list.push(now);
    signRateMap.set(origin, list);
    return true;
  }

  function recordSignedChallenge(key, expiresAt) {
    const now = nowMs();
    if (signedChallenges.has(key)) return false;
    if (signedChallenges.size >= MAX_SIGNED_CHALLENGES) {
      for (const [k, exp] of signedChallenges.entries()) {
        if (exp <= now || signedChallenges.size >= MAX_SIGNED_CHALLENGES) {
          signedChallenges.delete(k);
          if (signedChallenges.size < MAX_SIGNED_CHALLENGES) break;
        }
      }
    }
    signedChallenges.set(key, expiresAt);
    return true;
  }

  function clearTabPeersForOrigin(exactOrigin) {
    for (const [tabId, peers] of tabPeers.entries()) {
      for (const [peerId, info] of peers.entries()) {
        if (info.origin === exactOrigin) peers.delete(peerId);
      }
      if (peers.size === 0) tabPeers.delete(tabId);
    }
    for (const [k, req] of pendingRequests.entries()) {
      if (req.origin === exactOrigin) pendingRequests.delete(k);
    }
  }

  function listPendingRequests() {
    return Array.from(pendingRequests.values()).map((r) => ({
      id: r.id,
      keyId: r.keyId,
      fingerprint: r.fingerprint,
      origin: r.origin,
      peerId: r.peerId,
      direction: r.direction,
      unverifiedLabel: r.unverifiedLabel,
      verifiedProfileName: r.verifiedProfileName || null,
      nostrPubkey: r.nostrPubkey || null,
      requestedAt: r.requestedAt
    }));
  }

  function listActiveTabPeers(tabId, state) {
    const map = typeof tabId === 'number' && tabId >= 0 ? tabPeers.get(tabId) : null;
    if (!map) return [];
    const out = [];
    for (const info of map.values()) {
      const contact = getContact(state, info.keyId);
      out.push({
        peerId: info.peerId,
        origin: info.origin,
        keyId: info.keyId,
        fingerprint: info.fingerprint,
        isContact: Boolean(contact),
        localNickname: contact ? contact.nickname : null,
        verifiedProfileName: info.profile ? info.profile.name : null,
        nostrPubkey: info.profile ? info.profile.pubkey : null
      });
    }
    return out;
  }

  let stateQueue = Promise.resolve();
  function withStateLock(fn) {
    const run = stateQueue.then(fn, fn);
    stateQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  let activationQueue = Promise.resolve();
  function withActivationLock(fn) {
    const run = activationQueue.then(fn, fn);
    activationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  function normalizeTabId(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
  }

  function pendingIntentKey(action, identifier) {
    return `${action}:${identifier}`;
  }

  function normalizePendingPermissionIntent(raw, fallbackNow) {
    if (!raw || typeof raw !== 'object') return null;
    const action = raw.action;
    const rawTs = Number.isFinite(raw.requestedAt) ? Math.min(raw.requestedAt, fallbackNow) : fallbackNow;
    if (fallbackNow - rawTs > PENDING_PERMISSION_TTL_MS) return null;
    const tabId = normalizeTabId(raw.tabId);

    if (action === 'grant' || action === 'activate') {
      const origin = parseExactOrigin(raw.origin);
      if (!origin) return null;
      return {
        key: pendingIntentKey(action, origin),
        action,
        origin,
        tabId,
        requestedAt: rawTs
      };
    }

    if (action === 'subscribe-list') {
      const urlCheck = validateHttpsUrl(raw.url);
      if (!urlCheck.ok) return null;
      const rawOrigins = Array.isArray(raw.origins) ? raw.origins : [];
      const origins = Array.from(
        new Set(rawOrigins.map((item) => parseExactOrigin(item)).filter(Boolean))
      );
      if (origins.length === 0) return null;
      const signedList = raw.signedList && typeof raw.signedList === 'object' ? raw.signedList : null;
      return {
        key: pendingIntentKey(action, urlCheck.url),
        action,
        url: urlCheck.url,
        signedList,
        origins,
        tabId,
        requestedAt: rawTs
      };
    }

    return null;
  }

  function parsePermissionOriginPattern(pattern) {
    if (typeof pattern !== 'string') return null;
    const trimmed = pattern.trim();
    if (!trimmed.endsWith('/*')) return null;
    const originPart = trimmed.slice(0, -2);
    if (!originPart.startsWith('https://')) return null;
    if (originPart.includes('*') || originPart.includes('?') || originPart.includes('#')) return null;
    if (originPart.indexOf('/', 'https://'.length) !== -1) return null;
    const exactOrigin = parseExactOrigin(originPart);
    if (!exactOrigin) return null;
    const hostPattern = originToHostPattern(exactOrigin);
    if (!hostPattern) return null;
    return { exactOrigin, hostPattern };
  }

  function doesOriginMatchGranted(origin, grantedExactOrigins, grantedHostPatterns) {
    if (grantedExactOrigins.has(origin)) return true;
    const hostPattern = originToHostPattern(origin);
    return Boolean(hostPattern && grantedHostPatterns.has(hostPattern));
  }

  function doesIntentMatchGrantedOrigins(intent, grantedExactOrigins, grantedHostPatterns) {
    if (intent.action === 'grant' || intent.action === 'activate') {
      return doesOriginMatchGranted(intent.origin, grantedExactOrigins, grantedHostPatterns);
    }
    if (intent.action === 'subscribe-list') {
      return intent.origins.some((origin) =>
        doesOriginMatchGranted(origin, grantedExactOrigins, grantedHostPatterns)
      );
    }
    return false;
  }

  function resolveCancelKeys(msg) {
    const keys = [];
    if (!msg || typeof msg !== 'object') return keys;
    if (msg.action === 'grant' || msg.action === 'activate') {
      const exactOrigin = parseExactOrigin(msg.origin);
      if (exactOrigin) keys.push(pendingIntentKey(msg.action, exactOrigin));
      return keys;
    }
    if (msg.action === 'subscribe-list') {
      const urlCheck = validateHttpsUrl(msg.url);
      if (urlCheck.ok) keys.push(pendingIntentKey('subscribe-list', urlCheck.url));
      return keys;
    }
    const exactOrigin = parseExactOrigin(msg.origin);
    if (exactOrigin) {
      keys.push(pendingIntentKey('grant', exactOrigin));
      keys.push(pendingIntentKey('activate', exactOrigin));
    }
    if (typeof msg.url === 'string') {
      const urlCheck = validateHttpsUrl(msg.url);
      if (urlCheck.ok) keys.push(pendingIntentKey('subscribe-list', urlCheck.url));
    }
    return keys;
  }

  async function loadPendingPermissionIntentsUnlocked() {
    const now = nowMs();
    const merged = new Map();
    let hadExpired = false;

    function mergeRaw(raw) {
      const normalized = normalizePendingPermissionIntent(raw, now);
      if (!normalized) {
        hadExpired = true;
        return null;
      }
      const existing = merged.get(normalized.key);
      if (!existing || normalized.requestedAt >= existing.requestedAt) {
        merged.set(normalized.key, normalized);
      }
      return normalized;
    }

    for (const entry of pendingPermissionIntents.values()) {
      mergeRaw(entry);
    }

    let popupIntent = null;
    let popupExpired = false;
    if (sessionStorage) {
      try {
        const [bucketResult, popupResult] = await Promise.all([
          sessionStorage.get(PENDING_PERMISSION_STORAGE_KEY),
          sessionStorage.get(PENDING_PERMISSION_POPUP_KEY)
        ]);
        const bucket = bucketResult && bucketResult[PENDING_PERMISSION_STORAGE_KEY];
        if (bucket && typeof bucket === 'object' && !Array.isArray(bucket)) {
          for (const entry of Object.values(bucket)) {
            mergeRaw(entry);
          }
        }
        const rawPopup = popupResult && popupResult[PENDING_PERMISSION_POPUP_KEY];
        if (rawPopup && typeof rawPopup === 'object') {
          popupIntent = mergeRaw(rawPopup);
          if (!popupIntent) {
            popupExpired = true;
          }
        }
      } catch {

      }
    }

    return { intents: merged, popupIntent, hadExpired, popupExpired };
  }

  async function savePendingPermissionIntentsUnlocked(intents, clearPopupKey = false) {
    while (intents.size > MAX_PENDING_PERMISSION_INTENTS) {
      const oldestKey = intents.keys().next().value;
      if (oldestKey === undefined) break;
      intents.delete(oldestKey);
    }

    pendingPermissionIntents.clear();
    const serialized = {};
    for (const [key, intent] of intents.entries()) {
      pendingPermissionIntents.set(key, intent);
      serialized[key] = intent;
    }

    if (sessionStorage) {
      try {
        await sessionStorage.set({ [PENDING_PERMISSION_STORAGE_KEY]: serialized });
        if (clearPopupKey) {
          if (typeof sessionStorage.remove === 'function') {
            await sessionStorage.remove(PENDING_PERMISSION_POPUP_KEY);
          } else {
            await sessionStorage.set({ [PENDING_PERMISSION_POPUP_KEY]: null });
          }
        }
      } catch {

      }
    }
  }

  async function clearPendingIntentsUnlocked(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return false;
    const { intents, popupIntent, hadExpired, popupExpired } = await loadPendingPermissionIntentsUnlocked();
    let changed = false;
    let clearPopupKey = popupExpired;
    for (const key of keys) {
      if (intents.delete(key)) {
        changed = true;
      }
      if (popupIntent && popupIntent.key === key) {
        clearPopupKey = true;
      }
    }
    if (changed || hadExpired || clearPopupKey) {
      await savePendingPermissionIntentsUnlocked(intents, clearPopupKey);
    }
    return changed;
  }

  async function clearAllPendingIntentsUnlocked() {
    await savePendingPermissionIntentsUnlocked(new Map(), true);
  }

  async function loadStateUnlocked() {
    const raw = await env.storage.get(STORAGE_KEY);
    return normalizeState(raw ? raw[STORAGE_KEY] : null);
  }

  async function saveStateUnlocked(state) {
    await env.storage.set({ [STORAGE_KEY]: state });
    return state;
  }

  function loadState() {
    return withStateLock(() => loadStateUnlocked());
  }

  function markTabRevoked(tabId, exactOrigin) {
    let set = revokedTabs.get(tabId);
    if (!set) {
      set = new Set();
      revokedTabs.set(tabId, set);
    }
    set.add(exactOrigin);
  }

  function clearRevokedOrigin(exactOrigin) {
    for (const [tabId, set] of revokedTabs.entries()) {
      set.delete(exactOrigin);
      if (set.size === 0) revokedTabs.delete(tabId);
    }
  }

  async function ensureHostScriptRegistered(exactOrigin) {
    const hostname = extractHostname(exactOrigin);
    const pattern = originToHostPattern(exactOrigin);
    if (!hostname || !pattern) return false;
    const hasPerm = await hasHostPermission(exactOrigin);
    if (!hasPerm) return false;
    const id = hostnameToScriptId(hostname);
    const existing = await env.scripting.getRegisteredContentScripts({ ids: [id] });
    if (Array.isArray(existing) && existing.length > 0) {
      return true;
    }
    try {
      await env.scripting.registerContentScripts([
        {
          id,
          js: ['content.js'],
          matches: [pattern],
          runAt: 'document_start',
          allFrames: false,
          persistAcrossSessions: true
        }
      ]);
      return true;
    } catch (err) {
      const retryExisting = await env.scripting.getRegisteredContentScripts({ ids: [id] });
      if (Array.isArray(retryExisting) && retryExisting.length > 0) {
        return true;
      }
      throw err;
    }
  }

  async function unregisterHostScriptIfUnused(hostname) {
    const latestState = await loadState();
    const remaining = listOriginsForHostname(latestState, hostname, nowMs());
    if (remaining.length > 0) return false;
    const id = hostnameToScriptId(hostname);
    try {
      const existing = await env.scripting.getRegisteredContentScripts({ ids: [id] });
      if (Array.isArray(existing) && existing.length > 0) {
        await env.scripting.unregisterContentScripts({ ids: [id] });
      }
    } catch {

    }
    const pattern = `https://${hostname}/*`;
    try {
      const hasPerm = await env.permissions.contains({ origins: [pattern] });
      if (hasPerm) {
        await env.permissions.remove({ origins: [pattern] });
      }
    } catch {

    }
    return true;
  }

  async function queryExactOriginTabs(exactOrigin) {
    const seen = new Map();
    const pattern = originToHostPattern(exactOrigin);
    if (pattern) {
      try {
        const tabs = await env.tabs.query({ url: pattern });
        for (const tab of tabs || []) {
          if (tab && typeof tab.id === 'number' && parseExactOrigin(tab.url) === exactOrigin) {
            seen.set(tab.id, tab);
          }
        }
      } catch {

      }
    }

    for (const [tabId, info] of tabRequests.entries()) {
      if (info.origin === exactOrigin && !seen.has(tabId)) {
        seen.set(tabId, { id: tabId, url: exactOrigin });
      }
    }

    return Array.from(seen.values());
  }

  async function safeSendToTab(tabId, message) {
    try {
      return await env.tabs.sendMessage(tabId, message);
    } catch {
      return null;
    }
  }

  async function injectContentScriptIntoTab(tabId) {
    try {
      await env.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      return true;
    } catch {
      return false;
    }
  }

  async function pushRevokeToOrigin(exactOrigin, reason = 'revoked') {
    clearTabPeersForOrigin(exactOrigin);
    const tabs = await queryExactOriginTabs(exactOrigin);
    let delivered = 0;
    for (const tab of tabs) {
      markTabRevoked(tab.id, exactOrigin);
      const res = await safeSendToTab(tab.id, {
        type: 'aw-ext:push-response',
        expectedOrigin: exactOrigin,
        status: 'revoked',
        selection: {}
      });
      await safeSendToTab(tab.id, {
        type: 'aw-ext:push-identity-status',
        expectedOrigin: exactOrigin,
        active: false,
        reason
      });
      if (res && res.delivered) delivered++;
    }
    return delivered;
  }

  async function pushIdentityStatusToOrigin(state, exactOrigin, keyRecord, reason = null) {
    const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
    const active = canUseIdentityWhenApproved(state, keyRecord, isApproved);
    if (!active) {
      clearTabPeersForOrigin(exactOrigin);
    }
    const nostrRecord = active ? await loadNostrRecord(keyRecord) : null;
    const resolvedProfile = nostrRecord
      ? await resolveVerifiedLocalProfile(nostrRecord, keyRecord)
      : { profile: null, nostrEvent: null };
    const tabs = await queryExactOriginTabs(exactOrigin);
    let delivered = 0;
    for (const tab of tabs) {
      const res = await safeSendToTab(tab.id, {
        type: 'aw-ext:push-identity-status',
        expectedOrigin: exactOrigin,
        active,
        keyId: active ? keyRecord.keyId : null,
        fingerprint: active ? keyRecord.fingerprint : null,
        profile: active ? resolvedProfile.profile : null,
        nostrEvent: active ? resolvedProfile.nostrEvent : null,
        reason: active ? null : reason || (state.guestMode ? 'guest' : !keyRecord ? 'no-key' : 'disabled')
      });
      if (res && res.delivered) delivered++;
    }
    return delivered;
  }

  async function pushIdentityStatusToAllOrigins(state, keyRecord, reason = null) {
    for (const origin of listAllTrustedOrigins(state, nowMs())) {
      if (!(await hasHostPermission(origin))) continue;
      await pushIdentityStatusToOrigin(state, origin, keyRecord, reason);
    }
  }

  async function pushContactUpdateForKey(state, keyRecord, targetKeyId) {
    const contact = getContact(state, targetKeyId);
    for (const [tabId, peers] of tabPeers.entries()) {
      for (const info of peers.values()) {
        if (info.keyId !== targetKeyId) continue;
        const isApproved = await isOriginEffectivelyActive(state, info.origin);
        if (!canUseIdentityWhenApproved(state, keyRecord, isApproved)) continue;

        let friendAttest = null;
        if (contact && info.localPeerId && info.sessionNonce) {
          const signed = await signFriendAttest({
            keyRecord,
            origin: info.origin,
            signerPeerId: info.localPeerId,
            targetPeerId: info.peerId,
            targetKeyId,
            sessionNonce: info.sessionNonce,
            cryptoObj: env.crypto,
            now: nowMs()
          });
          if (signed.ok) friendAttest = signed.attest;
        }

        await safeSendToTab(tabId, {
          type: 'aw-ext:push-peer-contact-update',
          expectedOrigin: info.origin,
          peerId: info.peerId,
          keyId: targetKeyId,
          isContact: Boolean(contact),
          localNickname: contact ? contact.nickname : null,
          friendAttest
        });
      }
    }
  }

  async function pushStateToOrigin(state, exactOrigin, preloadedAvatar = undefined) {
    const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
    const tabs = await queryExactOriginTabs(exactOrigin);
    if (tabs.length === 0) return 0;
    const avatarPayload = preloadedAvatar !== undefined ? preloadedAvatar : null;
    let delivered = 0;
    for (const tab of tabs) {
      if (state.guestMode || !isApproved) {
        const res = await safeSendToTab(tab.id, {
          type: 'aw-ext:push-response',
          expectedOrigin: exactOrigin,
          status: 'revoked',
          selection: {}
        });
        if (res && res.delivered) delivered++;
        continue;
      }

      const known = tabRequests.get(tab.id);
      const requestedCaps =
        known && known.origin === exactOrigin ? known.capabilities : CAPABILITIES;
      const resolved = resolveSelectionForOrigin(state, exactOrigin, requestedCaps, avatarPayload, nowMs());
      const res = await safeSendToTab(tab.id, {
        type: 'aw-ext:push-response',
        expectedOrigin: exactOrigin,
        status: resolved.status,
        revision: resolved.revision,
        selection: resolved.selection
      });
      if (res && res.delivered) delivered++;
    }
    return delivered;
  }

  async function pushStateToAllGrantedOrigins(state, filterFn = null) {
    const origins = listAllTrustedOrigins(state, nowMs());
    if (origins.length === 0) return;
    const avatarPayload = null;
    for (const origin of origins) {
      if (filterFn && !filterFn(state.grants[origin])) continue;
      if (!(await hasHostPermission(origin))) continue;
      await pushStateToOrigin(state, origin, avatarPayload);
    }
  }

  function activateOriginIfPermitted(state, exactOrigin, extraTabId = null) {
    return withActivationLock(async () => {
      const active = await isOriginEffectivelyActive(state, exactOrigin);
      if (!active) return false;

      clearRevokedOrigin(exactOrigin);
      const registered = await ensureHostScriptRegistered(exactOrigin);
      if (!registered) return false;

      const matchingTabs = await queryExactOriginTabs(exactOrigin);
      const targetTabIds = new Set(matchingTabs.map((t) => t.id));
      if (typeof extraTabId === 'number' && extraTabId >= 0) {
        try {
          const activeTab = await env.tabs.get(extraTabId);
          if (activeTab && parseExactOrigin(activeTab.url) === exactOrigin) {
            targetTabIds.add(activeTab.id);
          }
        } catch {

        }
      }

      for (const tabId of targetTabIds) {
        const ping = await safeSendToTab(tabId, { type: 'aw-ext:ping' });
        if (!ping || !ping.ok) {
          await injectContentScriptIntoTab(tabId);
        } else if (ping.hasNonce) {
          await pushStateToOrigin(state, exactOrigin);
        } else {
          await safeSendToTab(tabId, {
            type: 'aw-ext:push-ready',
            expectedOrigin: exactOrigin
          });
        }
      }

      const keyRecord = await loadKeyRecord();
      await pushIdentityStatusToOrigin(state, exactOrigin, keyRecord);
      return true;
    });
  }

  function collectTrackedTabOrigins() {
    const origins = new Set();
    for (const info of tabRequests.values()) {
      if (info && info.origin) origins.add(info.origin);
    }
    for (const peers of tabPeers.values()) {
      for (const info of peers.values()) {
        if (info && info.origin) origins.add(info.origin);
      }
    }
    return origins;
  }

  const ACCOUNT_MESSAGE_TYPES = new Set([
    'aw-ext:account-get',
    'aw-ext:account-create',
    'aw-ext:account-publish-profile',
    'aw-ext:account-refresh-profile',
    'aw-ext:account-unlink-profile',
    'aw-ext:account-accept-friend',
    'aw-ext:account-decline-friend',
    'aw-ext:account-remove-friend',
    'aw-ext:account-delete'
  ]);

  function publicNostrSummary(summary) {
    if (!summary) return null;
    return {
      linked: Boolean(summary.linked),
      verified: Boolean(summary.verified),
      mode: summary.mode,
      pubkey: summary.pubkey,
      npub: summary.npub,
      relays: Array.isArray(summary.relays) ? summary.relays.slice() : [],
      publishedRelays: Array.isArray(summary.publishedRelays) ? summary.publishedRelays.slice() : [],
      linkedAt: summary.linkedAt || null,
      publishedAt: summary.publishedAt || null,
      profile: summary.profile || null,
      draft: summary.draft || null
    };
  }

  async function buildAccountSummary(state, exactOrigin) {
    const keyRecord = await loadKeyRecord();
    const nostrRecord = keyRecord ? await loadNostrRecord(keyRecord) : null;
    const nostrProfile = keyRecord ? publicNostrSummary(await nostrProfileSummary(nostrRecord, keyRecord)) : null;
    const contacts = Object.values(state.contacts || {}).map((contact) => ({
      keyId: contact.keyId,
      nickname: contact.nickname || null,
      addedAt: contact.addedAt || null
    }));
    const pending = listPendingRequests()
      .filter((req) => req.origin === exactOrigin)
      .map((req) => ({
        keyId: req.keyId,
        fingerprint: req.fingerprint,
        direction: req.direction,
        name: req.verifiedProfileName || req.unverifiedLabel || null,
        verified: Boolean(req.verifiedProfileName),
        peerId: req.peerId,
        requestedAt: req.requestedAt
      }));
    return {
      status: 'ok',
      active: Boolean(keyRecord),
      hasAccount: Boolean(keyRecord),
      keyId: keyRecord ? keyRecord.keyId : null,
      fingerprint: keyRecord ? keyRecord.fingerprint : null,
      nostrProfile,
      contacts,
      pendingRequests: pending
    };
  }

  function findPendingRequestForOrigin(exactOrigin, keyId) {
    if (!isValidKeyId(keyId)) return null;
    for (const req of pendingRequests.values()) {
      if (req.origin === exactOrigin && req.keyId === keyId) return req;
    }
    return null;
  }

  async function runAccountCommand(msg, exactOrigin, state) {
    switch (msg.type) {
      case 'aw-ext:account-create':
        return runPopupCommand({ type: 'aw-ext:generate-identity' });
      case 'aw-ext:account-publish-profile': {
        const keyRecord = await loadKeyRecord();
        if (!keyRecord) return { ok: false, error: 'Create an account first.' };
        const stored = await loadNostrRecord(keyRecord);
        const relays = Array.isArray(msg.relays) || typeof msg.relays === 'string'
          ? msg.relays
          : stored && Array.isArray(stored.relays) ? stored.relays : [];
        return runPopupCommand({
          type: 'aw-ext:nostr-publish',
          profile: msg.profile,
          relays,
          existingKey: typeof msg.existingKey === 'string' ? msg.existingKey : '',
          existingKeyMode: msg.existingKeyMode === 'imported' ? 'imported' : 'readonly'
        });
      }
      case 'aw-ext:account-refresh-profile':
        return runPopupCommand({ type: 'aw-ext:nostr-refresh' });
      case 'aw-ext:account-unlink-profile':
        return runPopupCommand({ type: 'aw-ext:nostr-unlink' });
      case 'aw-ext:account-accept-friend': {
        const req = findPendingRequestForOrigin(exactOrigin, msg.keyId);
        if (!req) return { ok: false, error: 'No pending friend request from this person here.' };
        return runPopupCommand({
          type: 'aw-ext:accept-contact',
          requestId: req.id,
          nickname: typeof msg.nickname === 'string' && msg.nickname
            ? msg.nickname
            : req.verifiedProfileName || req.unverifiedLabel || ''
        });
      }
      case 'aw-ext:account-decline-friend': {
        const req = findPendingRequestForOrigin(exactOrigin, msg.keyId);
        if (!req) return { ok: false, error: 'No pending friend request from this person here.' };
        return runPopupCommand({ type: 'aw-ext:dismiss-request', requestId: req.id });
      }
      case 'aw-ext:account-remove-friend': {
        if (!isValidKeyId(msg.keyId) || !getContact(state, msg.keyId)) {
          return { ok: false, error: 'Friend not found.' };
        }
        return runPopupCommand({ type: 'aw-ext:remove-contact', keyId: msg.keyId });
      }
      case 'aw-ext:account-delete': {
        if (msg.confirm !== 'delete-account') return { ok: false, error: 'Deletion was not confirmed.' };
        return runPopupCommand({ type: 'aw-ext:delete-identity' });
      }
      default:
        return { ok: false, error: 'Unknown account command.' };
    }
  }

  async function handleAccountMessage(msg, exactOrigin) {
    if (!isValidNonce(msg.requestId)) return { ignore: true };
    const state = await loadState();
    const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
    if (!isApproved) return { ignore: true };
    const respond = (body) => ({ reply: { requestId: msg.requestId, ...body } });
    if (state.guestMode) {
      return respond({ status: 'denied', reason: 'guest' });
    }
    if (msg.type === 'aw-ext:account-get') {
      if (!checkSignRateLimit(exactOrigin)) {
        return respond({ status: 'rate-limited', reason: 'rate-limited' });
      }
      return respond(await buildAccountSummary(state, exactOrigin));
    }
    if (!checkMutateRateLimit(exactOrigin)) {
      return respond({ status: 'rate-limited', reason: 'rate-limited' });
    }
    let result;
    try {
      result = await runAccountCommand(msg, exactOrigin, state);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Account action failed.' };
    }
    const fresh = await loadState();
    const summary = await buildAccountSummary(fresh, exactOrigin);
    const extra = {};
    if (result && result.publishResult) {
      extra.published = Array.isArray(result.publishResult.publishedRelays)
        ? result.publishResult.publishedRelays.length
        : 0;
    }
    if (result && result.fetchResult) {
      extra.fetched = Boolean(result.fetchResult.ok);
    }
    if (result && typeof result.updated === 'boolean') {
      extra.updated = result.updated;
    }
    return respond({
      ...summary,
      ...extra,
      status: result && result.ok ? 'ok' : 'error',
      reason: result && !result.ok ? result.error || 'Account action failed.' : null
    });
  }

  async function handleContentMessage(msg, sender) {
    if (!msg || typeof msg !== 'object') return { ignore: true };

    const verified = extractVerifiedSenderOrigin(sender);
    if (!verified.ok) {
      return { ignore: true, error: verified.error };
    }

    const { origin: exactOrigin, tabId } = verified;

    if (typeof msg.type === 'string' && ACCOUNT_MESSAGE_TYPES.has(msg.type)) {
      return handleAccountMessage(msg, exactOrigin);
    }

    return withStateLock(async () => {
      const state = await loadStateUnlocked();

      if (msg.type === 'aw-ext:bridge-init') {
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        const keyRecord = await loadKeyRecord();
        const idActive = canUseIdentityWhenApproved(state, keyRecord, isApproved);
        const nostrRecord = idActive ? await loadNostrRecord(keyRecord) : null;
        const resolvedProfile = nostrRecord
          ? await resolveVerifiedLocalProfile(nostrRecord, keyRecord)
          : { profile: null, nostrEvent: null };
        return {
          active: isApproved,
          identity: idActive
            ? {
                active: true,
                keyId: keyRecord.keyId,
                fingerprint: keyRecord.fingerprint,
                profile: resolvedProfile.profile,
                nostrEvent: resolvedProfile.nostrEvent
              }
            : { active: false }
        };
      }

      if (msg.type === 'aw-ext:identity-status-request') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        const wasRevoked = revokedTabs.get(tabId)?.has(exactOrigin) === true;
        if (!isApproved && !wasRevoked) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (canUseIdentityWhenApproved(state, keyRecord, isApproved)) {
          const nostrRecord = await loadNostrRecord(keyRecord);
          const resolvedProfile = nostrRecord
            ? await resolveVerifiedLocalProfile(nostrRecord, keyRecord)
            : { profile: null, nostrEvent: null };
          return {
            reply: {
              requestId: msg.requestId,
              status: 'ok',
              active: true,
              keyId: keyRecord.keyId,
              fingerprint: keyRecord.fingerprint,
              profile: resolvedProfile.profile,
              nostrEvent: resolvedProfile.nostrEvent,
              origin: exactOrigin
            }
          };
        }
        const reason = !isApproved
          ? 'revoked'
          : state.guestMode
            ? 'guest'
            : !keyRecord
              ? 'no-key'
              : 'disabled';
        return {
          reply: {
            requestId: msg.requestId,
            status: 'denied',
            active: false,
            reason
          }
        };
      }

      if (msg.type === 'aw-ext:identity-sign-proof') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityWhenApproved(state, keyRecord, isApproved)) {
          return {
            reply: {
              requestId: msg.requestId,
              status: 'denied',
              reason: state.guestMode ? 'guest' : !keyRecord ? 'no-key' : 'disabled'
            }
          };
        }
        if (!checkSignRateLimit(exactOrigin)) {
          return {
            reply: {
              requestId: msg.requestId,
              status: 'rate-limited',
              reason: 'rate-limited'
            }
          };
        }

        const challenge = msg.challenge;
        if (!challenge || typeof challenge !== 'object' || !isValidNonce(challenge.nonce) || !isValidPeerId(challenge.challengerPeerId)) {
          return {
            reply: { requestId: msg.requestId, status: 'invalid', reason: 'invalid-challenge' }
          };
        }
        const replayKey = `${exactOrigin}|${challenge.challengerPeerId}|${challenge.nonce}`;
        if (signedChallenges.has(replayKey)) {
          return {
            reply: { requestId: msg.requestId, status: 'replay', reason: 'challenge-replay' }
          };
        }

        const signed = await signChallengeProof({
          keyRecord,
          origin: exactOrigin,
          challenge,
          cryptoObj: env.crypto,
          now: nowMs()
        });
        if (!signed.ok) {
          return {
            reply: { requestId: msg.requestId, status: 'invalid', reason: signed.error }
          };
        }

        recordSignedChallenge(replayKey, signed.proof.expiresAt);
        const nostrRecord = await loadNostrRecord(keyRecord);
        const resolvedProfile = nostrRecord
          ? await resolveVerifiedLocalProfile(nostrRecord, keyRecord)
          : { profile: null, nostrEvent: null };
        return {
          reply: {
            requestId: msg.requestId,
            status: 'ok',
            proof: signed.proof,
            nostrEvent: resolvedProfile.nostrEvent
          }
        };
      }

      if (msg.type === 'aw-ext:identity-verify-peer') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityWhenApproved(state, keyRecord, isApproved)) {
          return {
            reply: {
              requestId: msg.requestId,
              status: 'denied',
              reason: state.guestMode ? 'guest' : !keyRecord ? 'no-key' : 'disabled'
            }
          };
        }
        if (!isValidPeerId(msg.peerId)) {
          return { reply: { requestId: msg.requestId, status: 'invalid', reason: 'invalid-peer-id' } };
        }

        const verified = await verifyChallengeProof(msg.proof, {
          expectedOrigin: exactOrigin,
          expectedSignerPeerId: msg.peerId,
          expectedChallengerPeerId: isValidPeerId(msg.localPeerId) ? msg.localPeerId : null,
          now: nowMs(),
          cryptoObj: env.crypto
        });
        if (!verified.ok) {
          return {
            reply: { requestId: msg.requestId, status: 'invalid', reason: verified.reason }
          };
        }
        if (verified.keyId === keyRecord.keyId) {
          return {
            reply: { requestId: msg.requestId, status: 'invalid', reason: 'self-key' }
          };
        }

        let peersForTab = tabPeers.get(tabId);
        if (!peersForTab) {
          peersForTab = new Map();
          tabPeers.set(tabId, peersForTab);
        }
        const localPeerId = isValidPeerId(msg.localPeerId) ? msg.localPeerId : null;
        const sessionNonce = isValidNonce(msg.sessionNonce) ? msg.sessionNonce : null;
        let verifiedProfile = null;
        if (msg.nostrEvent) {
          const profCheck = await verifyBoundProfileEvent(msg.nostrEvent, {
            expectedKeyId: verified.keyId,
            expectedPublicJwk: verified.publicKey,
            cryptoObj: env.crypto
          });
          if (profCheck.ok) {
            verifiedProfile = profCheck.profile;
          }
        }
        peersForTab.set(msg.peerId, {
          origin: exactOrigin,
          peerId: msg.peerId,
          keyId: verified.keyId,
          fingerprint: verified.fingerprint,
          publicKey: verified.publicKey,
          profile: verifiedProfile,
          localPeerId,
          sessionNonce,
          verifiedAt: nowIso()
        });

        const contact = getContact(state, verified.keyId);
        let friendAttest = null;
        if (contact && localPeerId && sessionNonce) {
          const signed = await signFriendAttest({
            keyRecord,
            origin: exactOrigin,
            signerPeerId: localPeerId,
            targetPeerId: msg.peerId,
            targetKeyId: verified.keyId,
            sessionNonce,
            cryptoObj: env.crypto,
            now: nowMs()
          });
          if (signed.ok) friendAttest = signed.attest;
        }

        return {
          reply: {
            requestId: msg.requestId,
            status: 'ok',
            verified: true,
            keyId: verified.keyId,
            fingerprint: verified.fingerprint,
            isContact: Boolean(contact),
            localNickname: contact ? contact.nickname : null,
            verifiedProfile,
            friendAttest
          }
        };
      }

      if (msg.type === 'aw-ext:identity-propose-contact') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityWhenApproved(state, keyRecord, isApproved)) {
          return {
            reply: {
              requestId: msg.requestId,
              status: 'denied',
              reason: state.guestMode ? 'guest' : !keyRecord ? 'no-key' : 'disabled'
            }
          };
        }
        if (!isValidPeerId(msg.peerId)) {
          return { reply: { requestId: msg.requestId, status: 'invalid', reason: 'invalid-peer-id' } };
        }

        const peerInfo = tabPeers.get(tabId)?.get(msg.peerId);
        if (!peerInfo || peerInfo.origin !== exactOrigin) {
          return {
            reply: { requestId: msg.requestId, status: 'unverified', reason: 'peer-not-verified' }
          };
        }
        if (getContact(state, peerInfo.keyId)) {
          return {
            reply: { requestId: msg.requestId, status: 'already-contact', keyId: peerInfo.keyId }
          };
        }

        const reqKey = `${exactOrigin}|${peerInfo.keyId}`;
        if (!pendingRequests.has(reqKey) && pendingRequests.size >= MAX_PENDING_REQUESTS) {
          const oldestKey = pendingRequests.keys().next().value;
          if (oldestKey) pendingRequests.delete(oldestKey);
        }
        const direction = msg.direction === 'outgoing' ? 'outgoing' : 'incoming';
        pendingRequests.set(reqKey, {
          id: reqKey,
          keyId: peerInfo.keyId,
          fingerprint: peerInfo.fingerprint,
          publicKey: peerInfo.publicKey,
          origin: exactOrigin,
          peerId: msg.peerId,
          direction,
          unverifiedLabel: sanitizeLabel(msg.label),
          verifiedProfileName: peerInfo.profile ? peerInfo.profile.name : null,
          nostrPubkey: peerInfo.profile ? peerInfo.profile.pubkey : null,
          requestedAt: nowIso()
        });
        return {
          reply: { requestId: msg.requestId, status: 'queued', keyId: peerInfo.keyId }
        };
      }

      if (msg.type === 'aw-ext:identity-peer-left') {
        if (isValidPeerId(msg.peerId)) {
          const peers = tabPeers.get(tabId);
          if (peers) {
            peers.delete(msg.peerId);
            if (peers.size === 0) tabPeers.delete(tabId);
          }
        }
        return { ok: true };
      }

      if (msg.type === 'aw-ext:page-request') {
        const parsed = parseClientRequest({
          type: 'aw-client:request',
          version: msg.version,
          nonce: msg.nonce,
          capabilities: msg.capabilities
        });
        if (!parsed.ok) {
          return { ignore: true };
        }

        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        const wasRevoked = revokedTabs.get(tabId)?.has(exactOrigin) === true;

        if (!isApproved && !wasRevoked) {
          return { ignore: true };
        }

        if (parsed.incompatible) {
          return {
            response: buildClientResponse({
              nonce: parsed.nonce,
              status: 'incompatible'
            })
          };
        }

        if (!isApproved && wasRevoked) {
          return {
            response: buildClientResponse({
              nonce: parsed.nonce,
              status: 'revoked'
            })
          };
        }

        tabRequests.set(tabId, { origin: exactOrigin, capabilities: parsed.capabilities });

        const resolved = resolveSelectionForOrigin(state, exactOrigin, parsed.capabilities, null, nowMs());
        return {
          response: buildClientResponse({
            nonce: parsed.nonce,
            status: resolved.status,
            revision: resolved.revision,
            selection: resolved.selection
          })
        };
      }

      if (msg.type === 'aw-ext:page-avatar-chunk') {
        if (!isValidNonce(msg.nonce)) return { ignore: true };
        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        if (!isApproved || state.guestMode) {
          return { reply: { nonce: msg.nonce, ok: false, error: 'Site is not trusted.' } };
        }
        const sha256 = typeof msg.sha256 === 'string' ? msg.sha256 : '';
        if (!isValidSha256(sha256)) {
          return { reply: { nonce: msg.nonce, ok: false, error: 'Invalid avatar checksum.' } };
        }
        const list = Array.isArray(state.avatars) ? state.avatars : (state.avatar ? [state.avatar] : []);
        const listed = list.find((item) => item.sha256 === sha256);
        if (!listed) {
          return { reply: { nonce: msg.nonce, ok: false, error: 'Avatar not found in active list.' } };
        }
        const offset = Number.isInteger(msg.offset) && msg.offset >= 0 ? msg.offset : 0;
        const reqLen = Number.isInteger(msg.length) && msg.length > 0 ? Math.min(msg.length, AVATAR_IPC_CHUNK_BYTES) : AVATAR_IPC_CHUNK_BYTES;
        let rec;
        try {
          rec = await readAvatarRecordCached(sha256);
        } catch {
          rec = null;
        }
        if (!rec || !(rec.data instanceof Uint8Array)) {
          return { reply: { nonce: msg.nonce, ok: false, error: 'Avatar binary unavailable.' } };
        }
        if (offset >= rec.data.byteLength) {
          return { reply: { nonce: msg.nonce, ok: false, error: 'Chunk offset out of range.' } };
        }
        const end = Math.min(offset + reqLen, rec.data.byteLength);
        const slice = rec.data.subarray(offset, end);
        return {
          reply: {
            nonce: msg.nonce,
            ok: true,
            sha256: rec.sha256,
            bytes: rec.data.byteLength,
            offset,
            length: slice.byteLength,
            b64: bytesToBase64(slice)
          }
        };
      }

      if (msg.type === 'aw-ext:page-mutate') {
        const parsed = parseClientMutation({
          type: 'aw-client:mutate',
          version: msg.version,
          nonce: msg.nonce,
          action: msg.action,
          payload: msg.payload
        });
        if (!parsed.ok) {
          if (parsed.ignore) return { ignore: true };
          return { reply: { nonce: parsed.nonce, ok: false, error: parsed.error } };
        }

        const isApproved = await isOriginEffectivelyActive(state, exactOrigin);
        if (!isApproved || state.guestMode) {
          return { reply: { nonce: parsed.nonce, ok: false, error: 'Site is not trusted.' } };
        }

        if (parsed.action === 'upload-avatar-chunk') {
          prunePendingUploads();
          const uploadId = typeof parsed.payload.uploadId === 'string' && /^[a-f0-9]{16,64}$/.test(parsed.payload.uploadId)
            ? parsed.payload.uploadId
            : null;
          const idx = parsed.payload.index;
          const total = parsed.payload.totalChunks;
          if (!uploadId || !Number.isInteger(idx) || !Number.isInteger(total) || total < 1 || total > 1024 || idx < 0 || idx >= total) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Invalid avatar upload chunk metadata.' } };
          }
          const chunkBytes = base64ToBytes(parsed.payload.b64, AVATAR_IPC_CHUNK_BYTES);
          if (!chunkBytes || chunkBytes.byteLength === 0) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Invalid avatar chunk payload.' } };
          }
          const uploadKey = `${exactOrigin}:${uploadId}`;
          let entry = pendingAvatarUploads.get(uploadKey);
          if (!entry) {
            let originUploads = 0;
            for (const existing of pendingAvatarUploads.values()) {
              if (existing.origin === exactOrigin) originUploads++;
            }
            if (originUploads >= 4) {
              return { reply: { nonce: parsed.nonce, ok: false, error: 'Too many concurrent avatar uploads.' } };
            }
            entry = { origin: exactOrigin, totalChunks: total, chunks: new Map(), updatedAt: nowMs() };
            pendingAvatarUploads.set(uploadKey, entry);
          }
          if (entry.totalChunks !== total) {
            pendingAvatarUploads.delete(uploadKey);
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Avatar upload chunk count mismatch.' } };
          }
          entry.chunks.set(idx, chunkBytes);
          entry.updatedAt = nowMs();
          return { reply: { nonce: parsed.nonce, ok: true } };
        }

        if (!checkMutateRateLimit(exactOrigin)) {
          return { reply: { nonce: parsed.nonce, ok: false, error: 'Too many changes. Try again shortly.' } };
        }

        let res;
        if (parsed.action === 'update-preferences') {
          res = updatePreferences(state, parsed.payload);
        } else if (parsed.action === 'add-saved-site') {
          res = addSavedSite(state, { url: parsed.payload.url, name: parsed.payload.name }, env.clock);
        } else if (parsed.action === 'remove-saved-site') {
          res = removeSavedSite(state, parsed.payload);
        } else if (parsed.action === 'add-avatar' || parsed.action === 'set-avatar') {
          let decoded = null;
          if (typeof parsed.payload.uploadId === 'string' && /^[a-f0-9]{16,64}$/.test(parsed.payload.uploadId)) {
            const uploadKey = `${exactOrigin}:${parsed.payload.uploadId}`;
            const upload = pendingAvatarUploads.get(uploadKey);
            pendingAvatarUploads.delete(uploadKey);
            if (!upload || upload.chunks.size !== upload.totalChunks) {
              return { reply: { nonce: parsed.nonce, ok: false, error: 'Incomplete avatar upload.' } };
            }
            let totalLen = 0;
            for (let ci = 0; ci < upload.totalChunks; ci++) {
              const part = upload.chunks.get(ci);
              if (!part) {
                return { reply: { nonce: parsed.nonce, ok: false, error: 'Missing avatar upload chunk.' } };
              }
              totalLen += part.byteLength;
            }
            decoded = new Uint8Array(totalLen);
            let off = 0;
            for (let ci = 0; ci < upload.totalChunks; ci++) {
              const part = upload.chunks.get(ci);
              decoded.set(part, off);
              off += part.byteLength;
            }
          } else if (typeof parsed.payload.b64 === 'string') {
            decoded = base64ToBytes(parsed.payload.b64);
          }
          if (!decoded) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Invalid avatar binary.' } };
          }
          const headerCheck = validateGlbHeader(decoded);
          if (!headerCheck.ok) {
            return { reply: { nonce: parsed.nonce, ok: false, error: headerCheck.error } };
          }
          let sha256;
          try {
            sha256 = await computeSha256Hex(decoded, env.crypto || globalThis.crypto);
          } catch {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Could not verify avatar checksum.' } };
          }
          if (typeof parsed.payload.sha256 === 'string' && parsed.payload.sha256 !== sha256) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Avatar checksum mismatch.' } };
          }
          const name = sanitizeAvatarName(parsed.payload.name) || 'Custom avatar';
          const stats = sanitizeAvatarStats(parsed.payload.stats);
          const updatedAt = nowIso();
          const record = {
            data: decoded,
            sha256,
            bytes: decoded.byteLength,
            name,
            updatedAt
          };
          if (stats) record.stats = stats;
          try {
            if (parsed.action === 'set-avatar') {
              await avatarStore.set(record);
              invalidateAvatarReadCache();
            } else if (typeof avatarStore.put === 'function') {
              await avatarStore.put(record);
              invalidateAvatarReadCache(sha256);
            } else {
              await avatarStore.set(record);
              invalidateAvatarReadCache();
            }
          } catch (err) {
            return {
              reply: {
                nonce: parsed.nonce,
                ok: false,
                error: err && err.message ? err.message : 'Could not save avatar.'
              }
            };
          }
          const meta = { sha256, bytes: decoded.byteLength, name, updatedAt };
          if (stats) meta.stats = stats;
          if (parsed.action === 'set-avatar') {
            res = setActiveAvatar(state, meta, env.clock);
          } else {
            const position = parsed.payload.position === 'start' ? 'start' : 'end';
            res = addAvatarEntry(state, meta, position, env.clock);
          }
        } else if (parsed.action === 'add-avatar-url') {
          const urlCheck = validatePublicAvatarUrl(parsed.payload.url);
          if (!urlCheck.ok) {
            return { reply: { nonce: parsed.nonce, ok: false, error: urlCheck.error } };
          }
          const sha256 = parsed.payload.sha256;
          if (!isValidSha256(sha256)) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Invalid avatar checksum.' } };
          }
          const bytes = parsed.payload.bytes;
          if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 20) {
            return { reply: { nonce: parsed.nonce, ok: false, error: 'Invalid avatar byte length.' } };
          }
          const name = sanitizeAvatarName(parsed.payload.name) || 'Custom avatar';
          const stats = sanitizeAvatarStats(parsed.payload.stats);
          const meta = {
            url: urlCheck.url,
            sha256,
            bytes,
            name,
            updatedAt: nowIso()
          };
          if (stats) meta.stats = stats;
          res = addAvatarUrlEntry(state, meta, env.clock);
          if (res.ok && typeof avatarStore.pruneExcept === 'function') {
            const keepSet = new Set(res.avatars.filter((item) => !item.url).map((item) => item.sha256));
            try {
              await avatarStore.pruneExcept(keepSet);
            } catch {

            }
            invalidateAvatarReadCache();
          }
        } else if (parsed.action === 'remove-avatar') {
          const targetSha = parsed.payload.sha256;
          res = removeAvatarEntry(state, targetSha);
          if (res.ok && res.changed) {
            invalidateAvatarReadCache(targetSha);
            try {
              if (typeof avatarStore.deleteByHash === 'function') {
                await avatarStore.deleteByHash(targetSha);
              }
            } catch {

            }
          }
        } else if (parsed.action === 'reorder-avatars') {
          res = reorderAvatarEntries(state, parsed.payload.order);
        } else if (parsed.action === 'clear-avatars' || parsed.action === 'clear-avatar') {
          invalidateAvatarReadCache();
          try {
            await avatarStore.delete();
          } catch {

          }
          res = clearActiveAvatar(state);
        } else {
          return { reply: { nonce: parsed.nonce, ok: false, error: 'Unsupported setting action.' } };
        }

        if (!res.ok) {
          return { reply: { nonce: parsed.nonce, ok: false, error: res.error } };
        }

        const saved = await saveStateUnlocked(res.state);
        return {
          broadcastState: saved,
          reply: {
            nonce: parsed.nonce,
            ok: true,
            revision: saved.revision
          }
        };
      }

      return { ignore: true };
    }).then(async (result) => {
      if (result && result.broadcastState) {
        const nextState = result.broadcastState;
        await pushStateToAllGrantedOrigins(nextState);
        return { reply: result.reply };
      }
      return result;
    });
  }

  async function refreshTrustedLists({ url = null, force = false } = {}) {
    const initial = await loadState();
    const targets = [];

    if (url !== null && url !== undefined) {
      const urlCheck = validateHttpsUrl(url);
      const key = urlCheck.ok ? urlCheck.url : String(url);
      const entry = initial.trustedLists[key];
      if (!entry) {
        return { ok: false, error: 'Subscribed list not found.' };
      }
      targets.push(entry);
    } else {
      for (const entry of Object.values(initial.trustedLists || {})) {
        targets.push(entry);
      }
    }

    const beforeTrusted = new Set(listAllTrustedOrigins(initial, nowMs()));
    const trackedOrigins = collectTrackedTabOrigins();
    const results = [];

    for (const target of targets) {
      if (!force && target.lastCheckedAt) {
        const lastMs = parseIsoTimestamp(target.lastCheckedAt);
        if (lastMs !== null && nowMs() - lastMs < MIN_REFRESH_INTERVAL_MS) {
          results.push({ url: target.url, ok: true, skipped: true });
          continue;
        }
      }

      const fetched = await fetchAndVerifyTrustedList(target.url, {
        expectedPublisherId: target.publisherId,
        minSequence: target.sequence,
        nowMs: nowMs(),
        cryptoObj: env.crypto,
        fetchImpl: env.fetch
      });

      const outcome = await withStateLock(async () => {
        const current = await loadStateUnlocked();
        const existing = current.trustedLists[target.url];
        if (!existing) {
          return { url: target.url, ok: false, error: 'List was unsubscribed.' };
        }

        if (!fetched.ok) {
          const recorded = recordTrustedListError(current, target.url, fetched.error, env.clock);
          await saveStateUnlocked(recorded.state);
          return {
            url: target.url,
            ok: false,
            error: fetched.error,
            keptCached: !isListExpired(existing, nowMs())
          };
        }

        if (fetched.list.publisher.id !== existing.publisherId) {
          const msg = 'Publisher key does not match the subscribed publisher.';
          const recorded = recordTrustedListError(current, target.url, msg, env.clock);
          await saveStateUnlocked(recorded.state);
          return { url: target.url, ok: false, error: msg, keptCached: !isListExpired(existing, nowMs()) };
        }

        if (fetched.list.sequence < existing.sequence) {
          const msg = 'Trusted list sequence rollback rejected.';
          const recorded = recordTrustedListError(current, target.url, msg, env.clock);
          await saveStateUnlocked(recorded.state);
          return { url: target.url, ok: false, error: msg, keptCached: !isListExpired(existing, nowMs()) };
        }

        const updated = upsertTrustedList(current, target.url, fetched.list, {}, env.clock);
        if (!updated.ok) {
          const recorded = recordTrustedListError(current, target.url, updated.error, env.clock);
          await saveStateUnlocked(recorded.state);
          return { url: target.url, ok: false, error: updated.error, keptCached: !isListExpired(existing, nowMs()) };
        }

        await saveStateUnlocked(updated.state);
        return {
          url: target.url,
          ok: true,
          sequence: fetched.list.sequence,
          changed: updated.changed
        };
      });

      results.push(outcome);
    }

    const latestState = await loadState();
    const afterTrusted = new Set(listAllTrustedOrigins(latestState, nowMs()));
    const lostOrigins = new Set();

    for (const origin of beforeTrusted) {
      if (!afterTrusted.has(origin)) lostOrigins.add(origin);
    }
    for (const origin of trackedOrigins) {
      if (!afterTrusted.has(origin)) lostOrigins.add(origin);
    }

    const lostHosts = new Set();
    for (const origin of lostOrigins) {
      await pushRevokeToOrigin(origin);
      const host = extractHostname(origin);
      if (host) lostHosts.add(host);
    }
    for (const host of lostHosts) {
      await unregisterHostScriptIfUnused(host);
    }

    for (const origin of afterTrusted) {
      if (!beforeTrusted.has(origin)) {
        await activateOriginIfPermitted(latestState, origin);
      }
    }

    return { ok: true, state: latestState, results };
  }

  async function subscribeTrustedListFromInput({ url, signedList, tabId }) {
    const urlCheck = validateHttpsUrl(url);
    if (!urlCheck.ok) {
      return { ok: false, error: urlCheck.error };
    }

    const initial = await loadState();
    const existing = initial.trustedLists[urlCheck.url] || null;

    let verified;
    if (signedList && typeof signedList === 'object') {
      verified = await verifyTrustedList(signedList, {
        expectedPublisherId: existing ? existing.publisherId : undefined,
        minSequence: existing ? existing.sequence : undefined,
        nowMs: nowMs(),
        cryptoObj: env.crypto
      });
    } else {
      verified = await fetchAndVerifyTrustedList(urlCheck.url, {
        expectedPublisherId: existing ? existing.publisherId : undefined,
        minSequence: existing ? existing.sequence : undefined,
        nowMs: nowMs(),
        cryptoObj: env.crypto,
        fetchImpl: env.fetch
      });
    }
    if (!verified.ok) {
      return verified;
    }

    const committed = await withStateLock(async () => {
      await clearPendingIntentsUnlocked([pendingIntentKey('subscribe-list', urlCheck.url)]);
      const current = await loadStateUnlocked();
      const currentExisting = current.trustedLists[urlCheck.url] || null;
      if (currentExisting) {
        if (verified.list.publisher.id !== currentExisting.publisherId) {
          return { ok: false, error: 'Publisher key does not match the subscribed publisher.' };
        }
        if (verified.list.sequence < currentExisting.sequence) {
          return { ok: false, error: 'Trusted list sequence rollback rejected.' };
        }
      }
      const before = new Set(listAllTrustedOrigins(current, nowMs()));
      const res = upsertTrustedList(current, urlCheck.url, verified.list, {}, env.clock);
      if (!res.ok) return res;
      await saveStateUnlocked(res.state);
      const after = new Set(listAllTrustedOrigins(res.state, nowMs()));
      const lost = Array.from(before).filter((origin) => !after.has(origin));
      return { ok: true, state: res.state, list: res.list, lostOrigins: lost };
    });
    if (!committed.ok) return committed;

    const lostHosts = new Set();
    for (const origin of committed.lostOrigins) {
      await pushRevokeToOrigin(origin);
      const host = extractHostname(origin);
      if (host) lostHosts.add(host);
    }
    for (const host of lostHosts) {
      await unregisterHostScriptIfUnused(host);
    }

    const activatedOrigins = [];
    const pendingPermissionOrigins = [];
    for (const origin of committed.list.origins) {
      const trust = effectiveTrustForOrigin(committed.state, origin, nowMs());
      if (!trust.trusted) continue;
      const activated = await activateOriginIfPermitted(committed.state, origin, tabId);
      if (activated) {
        activatedOrigins.push(origin);
      } else {
        pendingPermissionOrigins.push(origin);
      }
    }

    return {
      ok: true,
      state: committed.state,
      list: committed.list,
      activatedOrigins,
      pendingPermissionOrigins
    };
  }

  function isTrustedPopupSender(sender) {
    if (!sender || typeof sender !== 'object') return false;
    if (sender.tab !== undefined) return false;
    if (env.extensionId && sender.id !== env.extensionId) return false;
    return true;
  }

  async function handlePopupMessage(msg, sender) {
    if (!isTrustedPopupSender(sender)) {
      return { ok: false, error: 'Unauthorized sender.' };
    }
    return runPopupCommand(msg);
  }

  async function runPopupCommand(msg) {
    if (!msg || typeof msg !== 'object') {
      return { ok: false, error: 'Malformed message.' };
    }

    switch (msg.type) {
      case 'aw-ext:get-state': {
        const state = await loadState();
        let pageInfo = null;
        if (typeof msg.tabId === 'number' && msg.tabId >= 0) {
          const ping = await safeSendToTab(msg.tabId, { type: 'aw-ext:ping' });
          if (ping && ping.ok) {
            pageInfo = ping;
          }
        }
        const exactOrigin = parseExactOrigin(msg.origin);
        const currentOriginTrust = exactOrigin
          ? effectiveTrustForOrigin(state, exactOrigin, nowMs())
          : null;
        const currentOriginHasPermission = exactOrigin ? await hasHostPermission(exactOrigin) : false;
        const keyRecord = await loadKeyRecord();
        const nostrRecord = await loadNostrRecord(keyRecord);
        const nostrProfile = await nostrProfileSummary(nostrRecord, keyRecord);
        return {
          ok: true,
          state,
          pageInfo,
          currentOriginTrust,
          currentOriginHasPermission,
          identity: identitySummary(keyRecord),
          nostrProfile,
          pendingRequests: listPendingRequests(),
          activeTabPeers: listActiveTabPeers(msg.tabId, state)
        };
      }

      case 'aw-ext:prepare-origin-permission': {
        const intent = normalizePendingPermissionIntent(msg, nowMs());
        if (!intent) {
          return { ok: false, error: 'Invalid pending permission intent.' };
        }
        await withStateLock(async () => {
          const { intents, popupIntent, popupExpired } = await loadPendingPermissionIntentsUnlocked();
          intents.set(intent.key, intent);
          const clearPopupKey =
            popupExpired ||
            Boolean(popupIntent && popupIntent.key === intent.key && popupIntent.requestedAt <= intent.requestedAt);
          await savePendingPermissionIntentsUnlocked(intents, clearPopupKey);
        });
        return { ok: true, intent };
      }

      case 'aw-ext:cancel-origin-permission': {
        const keys = resolveCancelKeys(msg);
        await withStateLock(async () => {
          await clearPendingIntentsUnlocked(keys);
        });
        return { ok: true };
      }

      case 'aw-ext:grant-origin': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Only https:// origins can be trusted.' };

        const hasPerm = await hasHostPermission(exactOrigin);
        if (!hasPerm) {
          return { ok: false, error: 'Browser host permission was not granted for this origin.' };
        }

        const res = await withStateLock(async () => {
          await clearPendingIntentsUnlocked([pendingIntentKey('grant', exactOrigin)]);
          const state = await loadStateUnlocked();
          const next = setSiteGrant(state, exactOrigin, {}, env.clock);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          clearRevokedOrigin(exactOrigin);
          return next;
        });
        if (!res.ok) return res;

        await activateOriginIfPermitted(res.state, exactOrigin, msg.tabId);

        return { ok: true, state: res.state, grant: res.grant };
      }

      case 'aw-ext:activate-origin': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Invalid origin.' };

        const hasPerm = await hasHostPermission(exactOrigin);
        if (!hasPerm) {
          return { ok: false, error: 'Browser host permission was not granted for this origin.' };
        }

        const checked = await withStateLock(async () => {
          await clearPendingIntentsUnlocked([pendingIntentKey('activate', exactOrigin)]);
          const state = await loadStateUnlocked();
          const trust = effectiveTrustForOrigin(state, exactOrigin, nowMs());
          if (!trust.trusted) {
            return { ok: false, error: 'Origin is not currently trusted.' };
          }
          return { ok: true, state, trust };
        });
        if (!checked.ok) return checked;

        await activateOriginIfPermitted(checked.state, exactOrigin, msg.tabId);
        return { ok: true, state: checked.state, trust: checked.trust };
      }

      case 'aw-ext:revoke-origin': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Invalid origin.' };
        const hostname = extractHostname(exactOrigin);

        const nextState = await withStateLock(async () => {
          await clearPendingIntentsUnlocked([
            pendingIntentKey('grant', exactOrigin),
            pendingIntentKey('activate', exactOrigin)
          ]);
          const state = await loadStateUnlocked();
          const res = revokeSiteGrant(state, exactOrigin, env.clock);
          await saveStateUnlocked(res.state);
          return res.state;
        });

        await pushRevokeToOrigin(exactOrigin);

        if (hostname) {
          await unregisterHostScriptIfUnused(hostname);
        }
        return { ok: true, state: nextState };
      }

      case 'aw-ext:revoke-all': {
        const { origins, hostnames, nextState } = await withStateLock(async () => {
          let current = await loadStateUnlocked();
          const list = Object.keys(current.grants);
          const keysToClear = [];
          const hosts = new Set();
          for (const origin of list) {
            const host = extractHostname(origin);
            if (host) hosts.add(host);
            keysToClear.push(pendingIntentKey('grant', origin));
            keysToClear.push(pendingIntentKey('activate', origin));
            current = revokeSiteGrant(current, origin, env.clock).state;
          }
          await clearPendingIntentsUnlocked(keysToClear);
          await saveStateUnlocked(current);
          return { origins: list, hostnames: hosts, nextState: current };
        });

        for (const origin of origins) {
          await pushRevokeToOrigin(origin);
        }
        for (const hostname of hostnames) {
          await unregisterHostScriptIfUnused(hostname);
        }
        return { ok: true, state: nextState };
      }

      case 'aw-ext:preview-trusted-list': {
        const urlCheck = validateHttpsUrl(msg.url);
        if (!urlCheck.ok) {
          return { ok: false, error: urlCheck.error };
        }

        const current = await loadState();
        const existing = current.trustedLists[urlCheck.url] || null;
        const fetched = await fetchAndVerifyTrustedList(urlCheck.url, {
          expectedPublisherId: existing ? existing.publisherId : undefined,
          minSequence: existing ? existing.sequence : undefined,
          nowMs: nowMs(),
          cryptoObj: env.crypto,
          fetchImpl: env.fetch
        });
        if (!fetched.ok) {
          return fetched;
        }

        const deniedOrigins = [];
        const activatableOrigins = [];
        const missingPermissionOrigins = [];

        for (const origin of fetched.list.origins) {
          if (current.deniedOrigins[origin]) {
            deniedOrigins.push(origin);
          } else {
            activatableOrigins.push(origin);
            if (!(await hasHostPermission(origin))) {
              missingPermissionOrigins.push(origin);
            }
          }
        }

        return {
          ok: true,
          preview: {
            url: fetched.url,
            publisherId: fetched.list.publisher.id,
            publisherName: fetched.list.publisher.name,
            publisherFingerprint: fetched.list.publisher.fingerprint,
            publicKey: fetched.list.publisher.publicKey,
            sequence: fetched.list.sequence,
            issuedAt: fetched.list.issuedAt,
            expiresAt: fetched.list.expiresAt,
            origins: fetched.list.origins,
            alreadySubscribed: Boolean(existing),
            deniedOrigins,
            activatableOrigins,
            missingPermissionOrigins,
            signedList: fetched.signedList
          }
        };
      }

      case 'aw-ext:subscribe-trusted-list': {
        return subscribeTrustedListFromInput({
          url: msg.url,
          signedList: msg.signedList,
          tabId: msg.tabId
        });
      }

      case 'aw-ext:refresh-trusted-lists': {
        return refreshTrustedLists({
          url: msg.url !== undefined ? msg.url : null,
          force: Boolean(msg.force)
        });
      }

      case 'aw-ext:unsubscribe-trusted-list': {
        const urlCheck = validateHttpsUrl(msg.url);
        const key = urlCheck.ok ? urlCheck.url : msg.url;

        const committed = await withStateLock(async () => {
          const current = await loadStateUnlocked();
          const before = new Set(listAllTrustedOrigins(current, nowMs()));
          const res = removeTrustedList(current, key);
          if (!res.ok) return res;
          await saveStateUnlocked(res.state);
          const after = new Set(listAllTrustedOrigins(res.state, nowMs()));
          const lostOrigins = Array.from(before).filter((origin) => !after.has(origin));
          const lostHosts = new Set();
          for (const origin of lostOrigins) {
            const host = extractHostname(origin);
            if (host) lostHosts.add(host);
          }
          return {
            ok: true,
            state: res.state,
            lostOrigins,
            lostHosts: Array.from(lostHosts)
          };
        });
        if (!committed.ok) return committed;

        for (const origin of committed.lostOrigins) {
          await pushRevokeToOrigin(origin);
        }
        for (const host of committed.lostHosts) {
          await unregisterHostScriptIfUnused(host);
        }

        return {
          ok: true,
          state: committed.state,
          revokedOrigins: committed.lostOrigins
        };
      }

      case 'aw-ext:set-guest-mode': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = setGuestMode(state, msg.enabled);
          await saveStateUnlocked(next.state);
          return next;
        });
        await pushStateToAllGrantedOrigins(res.state);
        const keyRecord = await loadKeyRecord();
        if (res.state.guestMode) {
          tabPeers.clear();
        }
        await pushIdentityStatusToAllOrigins(res.state, keyRecord, res.state.guestMode ? 'guest' : null);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:export-state': {
        const state = await loadState();
        return { ok: true, data: exportState(state, env.clock) };
      }

      case 'aw-ext:import-state': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = importState(state, msg.payload);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        await pushStateToAllGrantedOrigins(res.state);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:delete-all': {
        const { origins, hostnames, fresh } = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const list = listAllTrustedOrigins(state, nowMs());
          const hosts = new Set();
          for (const origin of list) {
            const host = extractHostname(origin);
            if (host) hosts.add(host);
          }
          const empty = deleteAllState();
          await saveStateUnlocked(empty);
          await clearAllPendingIntentsUnlocked();
          await keyStore.delete();
          await avatarStore.delete();
          await nostrStore.delete();
          return { origins: list, hostnames: hosts, fresh: empty };
        });

        for (const origin of origins) {
          await pushRevokeToOrigin(origin, 'deleted');
        }
        for (const hostname of hostnames) {
          await unregisterHostScriptIfUnused(hostname);
        }
        revokedTabs.clear();
        mutateRateMap.clear();
        pendingAvatarUploads.clear();
        avatarReadCache.clear();
        tabRequests.clear();
        tabPeers.clear();
        pendingRequests.clear();
        signedChallenges.clear();
        signRateMap.clear();
        return { ok: true, state: fresh, identity: identitySummary(null), nostrProfile: null, pendingRequests: [] };
      }

      case 'aw-ext:generate-identity': {
        const { state, keyRecord } = await withStateLock(async () => {
          const current = await loadStateUnlocked();
          const existing = await keyStore.get();
          if (existing) {
            if (!existing.privateKey || !existing.publicJwk || !isValidKeyId(existing.keyId)) {
              throw new Error('Stored account is unreadable. Creation cancelled.');
            }
            return { state: current, keyRecord: existing };
          }
          const record = await generateIdentityKeyRecord({
            cryptoObj: env.crypto,
            clock: env.clock
          });
          await keyStore.set(record);
          signedChallenges.clear();
          return { state: current, keyRecord: record };
        });
        await pushIdentityStatusToAllOrigins(state, keyRecord);
        return { ok: true, state, identity: identitySummary(keyRecord) };
      }

      case 'aw-ext:delete-identity': {
        const state = await withStateLock(async () => {
          const current = await loadStateUnlocked();
          await keyStore.delete();
          await nostrStore.delete();
          return current;
        });
        tabPeers.clear();
        pendingRequests.clear();
        signedChallenges.clear();
        await pushIdentityStatusToAllOrigins(state, null, 'deleted');
        return { ok: true, state, identity: identitySummary(null), nostrProfile: null, pendingRequests: [] };
      }

      case 'aw-ext:accept-contact': {
        const keyRecord = await loadKeyRecord();
        let candidatePub = null;
        let candidateKeyId = isValidKeyId(msg.keyId) ? msg.keyId : null;

        let preferredNickname = msg.nickname;
        if (typeof msg.requestId === 'string' && pendingRequests.has(msg.requestId)) {
          const req = pendingRequests.get(msg.requestId);
          candidatePub = req.publicKey;
          candidateKeyId = req.keyId;
          if (!preferredNickname && req.verifiedProfileName) {
            preferredNickname = req.verifiedProfileName;
          }
        }
        if (!candidatePub && candidateKeyId) {
          for (const peers of tabPeers.values()) {
            for (const info of peers.values()) {
              if (info.keyId === candidateKeyId) {
                candidatePub = info.publicKey;
                break;
              }
            }
            if (candidatePub) break;
          }
        }
        if (!candidatePub && msg.publicKey) {
          candidatePub = sanitizePublicJwk(msg.publicKey);
        }
        if (!candidatePub) {
          return { ok: false, error: 'Verified contact public key not found.' };
        }

        const verifiedKeyId = await computeKeyId(candidatePub, env.crypto);
        if (!verifiedKeyId || (candidateKeyId && candidateKeyId !== verifiedKeyId)) {
          return { ok: false, error: 'Contact public key does not match keyId.' };
        }
        if (keyRecord && verifiedKeyId === keyRecord.keyId) {
          return { ok: false, error: 'Cannot add your own identity key as a contact.' };
        }

        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = addOrUpdateContact(
            state,
            { keyId: verifiedKeyId, publicKey: candidatePub, nickname: preferredNickname },
            env.clock
          );
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;

        for (const [reqKey, req] of pendingRequests.entries()) {
          if (req.keyId === verifiedKeyId) pendingRequests.delete(reqKey);
        }
        await pushContactUpdateForKey(res.state, keyRecord, verifiedKeyId);
        return {
          ok: true,
          state: res.state,
          contact: res.contact,
          pendingRequests: listPendingRequests()
        };
      }

      case 'aw-ext:dismiss-request': {
        if (typeof msg.requestId === 'string') {
          pendingRequests.delete(msg.requestId);
        }
        return { ok: true, pendingRequests: listPendingRequests() };
      }

      case 'aw-ext:remove-contact': {
        if (!isValidKeyId(msg.keyId)) return { ok: false, error: 'Invalid contact keyId.' };
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = removeContact(state, msg.keyId);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        const keyRecord = await loadKeyRecord();
        await pushContactUpdateForKey(res.state, keyRecord, msg.keyId);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:nostr-preview': {
        const keyRecord = await loadKeyRecord();
        if (!keyRecord) {
          return { ok: false, error: 'Create an A-Worlds account before linking a public profile.' };
        }
        const relayRes = parseRelayInput(msg.relays);
        if (!relayRes.ok) return relayRes;
        const storedRecord = await loadNostrRecord(keyRecord);
        const keyInput = resolveNostrKeyInput({
          existingKey: msg.existingKey,
          existingKeyMode: msg.existingKeyMode,
          storedRecord
        });
        if (!keyInput.ok) return keyInput;

        if (keyInput.mode === 'readonly') {
          const bindingRes = await signAccountBinding({
            keyRecord,
            nostrPubkey: keyInput.pubkey,
            cryptoObj: env.crypto
          });
          if (!bindingRes.ok) return bindingRes;
          return {
            ok: true,
            preview: {
              mode: 'readonly',
              pubkey: keyInput.pubkey,
              npub: encodeNpub(keyInput.pubkey),
              isNewKey: false,
              keyId: keyRecord.keyId,
              fingerprint: keyRecord.fingerprint,
              relays: relayRes.relays,
              binding: bindingRes.binding,
              profile: null
            }
          };
        }

        const draftRes = validateProfileDraft(msg.profile);
        if (!draftRes.ok) return draftRes;
        return {
          ok: true,
          preview: {
            mode: keyInput.mode,
            pubkey: keyInput.pubkey,
            npub: keyInput.pubkey ? encodeNpub(keyInput.pubkey) : null,
            isNewKey: keyInput.isNewKey,
            keyId: keyRecord.keyId,
            fingerprint: keyRecord.fingerprint,
            relays: relayRes.relays,
            profile: draftRes.profile
          }
        };
      }

      case 'aw-ext:nostr-publish': {
        const keyRecord = await loadKeyRecord();
        if (!keyRecord) {
          return { ok: false, error: 'Create an A-Worlds account before linking a public profile.' };
        }
        const relayRes = parseRelayInput(msg.relays);
        if (!relayRes.ok) return relayRes;
        const storedRecord = await loadNostrRecord(keyRecord);
        const keyInput = resolveNostrKeyInput({
          existingKey: msg.existingKey,
          existingKeyMode: msg.existingKeyMode,
          storedRecord
        });
        if (!keyInput.ok) return keyInput;

        if (keyInput.mode === 'readonly') {
          const bindingRes = await signAccountBinding({
            keyRecord,
            nostrPubkey: keyInput.pubkey,
            cryptoObj: env.crypto
          });
          if (!bindingRes.ok) return bindingRes;

          const fetched = await fetchProfile(keyInput.pubkey, relayRes.relays, {
            expectedKeyId: keyRecord.keyId,
            expectedPublicJwk: keyRecord.publicJwk,
            WebSocket: env.WebSocket,
            timeoutMs: env.relayTimeoutMs,
            allowLocalWs: Boolean(env.allowLocalWs),
            cryptoObj: env.crypto
          });

          const record = {
            mode: 'readonly',
            pubkey: keyInput.pubkey,
            secretKeyHex: null,
            keyId: keyRecord.keyId,
            relays: relayRes.relays,
            draft: fetched.profile
              ? {
                  name: fetched.profile.name,
                  about: fetched.profile.about,
                  picture: fetched.profile.picture,
                  banner: fetched.profile.banner,
                  links: fetched.profile.links
                }
              : null,
            binding: bindingRes.binding,
            signedEvent: fetched.bound ? fetched.event : null,
            publishedRelays: fetched.bound && fetched.relay ? [fetched.relay] : [],
            linkedAt: nowIso(),
            publishedAt: fetched.bound ? nowIso() : null
          };

          const state = await withStateLock(async () => {
            await nostrStore.set(record);
            return loadStateUnlocked();
          });
          await pushIdentityStatusToAllOrigins(state, keyRecord);
          return {
            ok: true,
            nostrProfile: await nostrProfileSummary(record, keyRecord),
            fetchResult: {
              ok: fetched.ok,
              bound: Boolean(fetched.bound),
              relay: fetched.relay || null,
              errors: fetched.errors || []
            }
          };
        }

        const draftRes = validateProfileDraft(msg.profile);
        if (!draftRes.ok) return draftRes;

        let secretKeyHex = keyInput.secretKeyHex;
        if (!secretKeyHex) {
          secretKeyHex = generateNostrKeypair(env.crypto).secretKeyHex;
        }
        const created = await createSignedProfileEvent({
          keyRecord,
          nostrSecretKeyHex: secretKeyHex,
          profile: draftRes.profile,
          createdAt: Math.floor(nowMs() / 1000),
          cryptoObj: env.crypto
        });
        if (!created.ok) return created;

        const selfCheck = await verifyBoundProfileEvent(created.event, {
          expectedKeyId: keyRecord.keyId,
          expectedPublicJwk: keyRecord.publicJwk,
          cryptoObj: env.crypto
        });
        if (!selfCheck.ok) {
          return { ok: false, error: `Profile self-verification failed: ${selfCheck.reason}` };
        }

        const record = {
          mode: keyInput.mode,
          pubkey: created.profile.pubkey,
          secretKeyHex,
          keyId: keyRecord.keyId,
          relays: relayRes.relays,
          draft: draftRes.profile,
          binding: null,
          signedEvent: created.event,
          publishedRelays: [],
          linkedAt: storedRecord && storedRecord.pubkey === created.profile.pubkey && storedRecord.linkedAt
            ? storedRecord.linkedAt
            : nowIso(),
          publishedAt: null
        };

        const state = await withStateLock(async () => {
          await nostrStore.set(record);
          return loadStateUnlocked();
        });

        const publishResult = await publishProfile(created.event, relayRes.relays, {
          WebSocket: env.WebSocket,
          timeoutMs: env.relayTimeoutMs,
          allowLocalWs: Boolean(env.allowLocalWs),
          cryptoObj: env.crypto
        });

        record.publishedRelays = publishResult.publishedRelays || [];
        if (record.publishedRelays.length > 0) {
          record.publishedAt = nowIso();
        }
        await withStateLock(async () => {
          const currentRec = await nostrStore.get();
          if (currentRec && currentRec.pubkey === record.pubkey && currentRec.keyId === keyRecord.keyId) {
            await nostrStore.set(record);
          }
        });

        await pushIdentityStatusToAllOrigins(state, keyRecord);
        return {
          ok: true,
          nostrProfile: await nostrProfileSummary(record, keyRecord),
          publishResult
        };
      }

      case 'aw-ext:nostr-refresh': {
        const keyRecord = await loadKeyRecord();
        if (!keyRecord) return { ok: false, error: 'No A-Worlds account available.' };
        const storedRecord = await loadNostrRecord(keyRecord);
        if (!storedRecord) return { ok: false, error: 'No linked Nostr profile found.' };
        const relays = sanitizeRelays(storedRecord.relays, {
          fallbackToDefault: true,
          allowLocalWs: Boolean(env.allowLocalWs)
        });
        const fetched = await fetchProfile(storedRecord.pubkey, relays, {
          expectedKeyId: keyRecord.keyId,
          expectedPublicJwk: keyRecord.publicJwk,
          WebSocket: env.WebSocket,
          timeoutMs: env.relayTimeoutMs,
          allowLocalWs: Boolean(env.allowLocalWs),
          cryptoObj: env.crypto
        });
        let updated = false;
        const nextRecord = { ...storedRecord };
        if (fetched.ok && fetched.bound && fetched.event) {
          const currentCreatedAt = storedRecord.signedEvent ? storedRecord.signedEvent.created_at : -1;
          if (fetched.event.created_at >= currentCreatedAt) {
            nextRecord.signedEvent = fetched.event;
            nextRecord.draft = {
              name: fetched.profile.name,
              about: fetched.profile.about,
              picture: fetched.profile.picture,
              banner: fetched.profile.banner,
              links: fetched.profile.links
            };
            nextRecord.publishedRelays = fetched.relay ? [fetched.relay] : nextRecord.publishedRelays;
            nextRecord.publishedAt = nowIso();
            updated = true;
          }
        }
        if (updated) {
          const state = await withStateLock(async () => {
            await nostrStore.set(nextRecord);
            return loadStateUnlocked();
          });
          await pushIdentityStatusToAllOrigins(state, keyRecord);
        }
        return {
          ok: true,
          updated,
          nostrProfile: await nostrProfileSummary(updated ? nextRecord : storedRecord, keyRecord),
          fetchResult: {
            ok: fetched.ok,
            bound: Boolean(fetched.bound),
            relay: fetched.relay || null,
            errors: fetched.errors || []
          }
        };
      }

      case 'aw-ext:nostr-unlink': {
        const keyRecord = await loadKeyRecord();
        const state = await withStateLock(async () => {
          await nostrStore.delete();
          return loadStateUnlocked();
        });
        await pushIdentityStatusToAllOrigins(state, keyRecord);
        return { ok: true, nostrProfile: null };
      }

      default:
        return { ok: false, error: `Unknown command: ${String(msg.type)}` };
    }
  }

  async function handlePermissionsAdded(permissions) {
    if (!permissions || !Array.isArray(permissions.origins) || permissions.origins.length === 0) {
      return { ok: true, completed: [] };
    }

    const grantedExactOrigins = new Set();
    const grantedHostPatterns = new Set();
    for (const rawPattern of permissions.origins) {
      const parsed = parsePermissionOriginPattern(rawPattern);
      if (!parsed) continue;
      grantedExactOrigins.add(parsed.exactOrigin);
      grantedHostPatterns.add(parsed.hostPattern);
    }

    if (grantedExactOrigins.size === 0 && grantedHostPatterns.size === 0) {
      return { ok: true, completed: [] };
    }

    const lockedResult = await withStateLock(async () => {
      const { intents, popupIntent, hadExpired, popupExpired } = await loadPendingPermissionIntentsUnlocked();
      const postLockActions = [];
      let intentsChanged = hadExpired;
      let clearPopupKey = popupExpired;
      let state = null;
      let stateDirty = false;

      for (const [key, intent] of Array.from(intents.entries())) {
        if (!doesIntentMatchGrantedOrigins(intent, grantedExactOrigins, grantedHostPatterns)) {
          continue;
        }
        intents.delete(key);
        intentsChanged = true;
        if (popupIntent && popupIntent.key === key) {
          clearPopupKey = true;
        }

        if (intent.action === 'grant') {
          const hasPerm = await hasHostPermission(intent.origin);
          if (!hasPerm) continue;
          if (!state) state = await loadStateUnlocked();
          const next = setSiteGrant(state, intent.origin, {}, env.clock);
          if (!next.ok) continue;
          state = next.state;
          stateDirty = true;
          clearRevokedOrigin(intent.origin);
          postLockActions.push({
            action: 'grant',
            origin: intent.origin,
            tabId: intent.tabId
          });
        } else if (intent.action === 'activate') {
          const hasPerm = await hasHostPermission(intent.origin);
          if (!hasPerm) continue;
          if (!state) state = await loadStateUnlocked();
          const trust = effectiveTrustForOrigin(state, intent.origin, nowMs());
          if (!trust.trusted) continue;
          postLockActions.push({
            action: 'activate',
            origin: intent.origin,
            tabId: intent.tabId
          });
        } else if (intent.action === 'subscribe-list') {
          postLockActions.push({
            action: 'subscribe-list',
            url: intent.url,
            signedList: intent.signedList,
            tabId: intent.tabId
          });
        }
      }

      if (stateDirty && state) {
        await saveStateUnlocked(state);
      }
      if (intentsChanged || clearPopupKey) {
        await savePendingPermissionIntentsUnlocked(intents, clearPopupKey);
      }

      return { state, postLockActions };
    });

    const completed = [];
    for (const action of lockedResult.postLockActions) {
      if (action.action === 'grant') {
        await activateOriginIfPermitted(lockedResult.state, action.origin, action.tabId);
        completed.push({ action: 'grant', origin: action.origin });
      } else if (action.action === 'activate') {
        await activateOriginIfPermitted(lockedResult.state, action.origin, action.tabId);
        completed.push({ action: 'activate', origin: action.origin });
      } else if (action.action === 'subscribe-list') {
        const res = await subscribeTrustedListFromInput({
          url: action.url,
          signedList: action.signedList,
          tabId: action.tabId
        });
        if (res.ok) {
          completed.push({ action: 'subscribe-list', url: action.url });
        }
      }
    }

    return { ok: true, completed };
  }

  async function reconcileScripts() {
    const { state, revokedOrigins, activeHostnames, activeOrigins } = await withStateLock(async () => {
      let current = await loadStateUnlocked();
      let changed = false;
      const revoked = new Set();
      const hostnames = new Set();
      const keptOrigins = [];

      for (const origin of Object.keys(current.grants)) {
        const hostname = extractHostname(origin);
        const hasPerm = await hasHostPermission(origin);
        if (!hasPerm) {
          current = revokeSiteGrant(current, origin, env.clock).state;
          revoked.add(origin);
          changed = true;
        } else if (hostname) {
          hostnames.add(hostname);
          keptOrigins.push(origin);
        }
      }

      for (const origin of listAllTrustedOrigins(current, nowMs())) {
        if (current.grants[origin]) continue;
        const hostname = extractHostname(origin);
        const hasPerm = await hasHostPermission(origin);
        if (hasPerm && hostname) {
          hostnames.add(hostname);
          keptOrigins.push(origin);
        }
      }

      for (const origin of collectTrackedTabOrigins()) {
        if (!(await isOriginEffectivelyActive(current, origin))) {
          revoked.add(origin);
        }
      }

      if (changed) {
        await saveStateUnlocked(current);
      }

      return {
        state: current,
        revokedOrigins: Array.from(revoked),
        activeHostnames: hostnames,
        activeOrigins: keptOrigins
      };
    });

    for (const origin of activeOrigins) {
      await ensureHostScriptRegistered(origin);
    }

    for (const origin of revokedOrigins) {
      await pushRevokeToOrigin(origin);
    }

    const registered = await env.scripting.getRegisteredContentScripts();
    const toRemove = [];
    for (const script of registered || []) {
      if (typeof script.id === 'string' && script.id.startsWith('aw-host-')) {
        const stillNeeded = Array.from(activeHostnames).some(
          (host) => hostnameToScriptId(host) === script.id
        );
        if (!stillNeeded) toRemove.push(script.id);
      }
    }
    if (toRemove.length > 0) {
      await env.scripting.unregisterContentScripts({ ids: toRemove });
    }

    return state;
  }

  function handleTabRemoved(tabId) {
    revokedTabs.delete(tabId);
    tabRequests.delete(tabId);
    tabPeers.delete(tabId);
  }

  function handleMessage(msg, sender) {
    if (sender && sender.tab !== undefined) {
      return handleContentMessage(msg, sender);
    }
    return handlePopupMessage(msg, sender);
  }

  return {
    loadState,
    handleContentMessage,
    handlePopupMessage,
    handleMessage,
    handlePermissionsAdded,
    refreshTrustedLists,
    reconcileScripts,
    handleTabRemoved
  };
}
