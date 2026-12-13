/**
 * Background service-worker orchestration for the A-Worlds Personal Client.
 * Takes an injected Chrome-compatible `env` adapter so all origin checks,
 * permission boundaries, script registration, serialization, and push flows
 * can be unit-tested in Node.
 */

import {
  buildClientResponse,
  CAPABILITIES,
  extractHostname,
  extractVerifiedSenderOrigin,
  hostnameToScriptId,
  originToHostPattern,
  parseClientRequest,
  parseExactOrigin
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
import { createMemoryKeyStore } from './keystore.js';
import {
  addAvatar,
  addOrUpdateContact,
  addSavedSite,
  clearHistory,
  deleteAllState,
  exportState,
  getContact,
  importState,
  listOriginsForHostname,
  normalizeState,
  recordHistoryVisit,
  removeAvatar,
  removeContact,
  renameContact,
  removeSavedSite,
  renameSavedSite,
  resolveSelectionForOrigin,
  revokeSiteGrant,
  selectActiveAvatar,
  setGuestMode,
  setHistoryEnabled,
  setSiteGrant,
  STORAGE_KEY,
  updatePreferences
} from './state.js';

export function createController(env) {
  const revokedTabs = new Map(); // tabId -> Set<exactOrigin>
  const tabRequests = new Map(); // tabId -> { origin, capabilities }
  const tabPeers = new Map(); // tabId -> Map<peerId, verifiedPeerInfo>
  const pendingRequests = new Map(); // `${origin}|${keyId}` -> request
  const signedChallenges = new Map(); // `${origin}|${challengerPeerId}|${nonce}` -> expiresAt
  const signRateMap = new Map(); // origin -> number[] timestamps
  const keyStore = env.keyStore || createMemoryKeyStore();

  const MAX_PENDING_REQUESTS = 64;
  const MAX_SIGNED_CHALLENGES = 512;
  const MAX_SIGNS_PER_MINUTE = 60;

  function nowMs() {
    return typeof env.now === 'function' ? env.now() : Date.now();
  }

  function nowIso() {
    return typeof env.clock === 'function' ? env.clock() : new Date(nowMs()).toISOString();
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

  function canUseIdentityForOrigin(state, exactOrigin, keyRecord) {
    if (!keyRecord || state.guestMode) return false;
    const grant = state.grants[exactOrigin];
    return Boolean(grant && grant.capabilities && grant.capabilities.identity);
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
        localNickname: contact ? contact.nickname : null
      });
    }
    return out;
  }

  // Serialize every storage read-modify-write so concurrent history writes,
  // revocations, and permission reconciliations can never clobber newer state.
  let stateQueue = Promise.resolve();
  function withStateLock(fn) {
    const run = stateQueue.then(fn, fn);
    stateQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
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
    const id = hostnameToScriptId(hostname);
    const existing = await env.scripting.getRegisteredContentScripts({ ids: [id] });
    if (Array.isArray(existing) && existing.length > 0) {
      return true;
    }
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
  }

  async function unregisterHostScriptIfUnused(hostname) {
    const latestState = await loadState();
    const remaining = listOriginsForHostname(latestState, hostname);
    if (remaining.length > 0) return false;
    const id = hostnameToScriptId(hostname);
    try {
      const existing = await env.scripting.getRegisteredContentScripts({ ids: [id] });
      if (Array.isArray(existing) && existing.length > 0) {
        await env.scripting.unregisterContentScripts({ ids: [id] });
      }
    } catch {
      // Ignore if already unregistered.
    }
    const pattern = `https://${hostname}/*`;
    try {
      const hasPerm = await env.permissions.contains({ origins: [pattern] });
      if (hasPerm) {
        await env.permissions.remove({ origins: [pattern] });
      }
    } catch {
      // Ignore permission removal errors when already revoked.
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
        // Host permission may already have been removed externally.
      }
    }

    // Also include tabs we already observed connected on this exact origin,
    // so external permission removal still pushes guest fallback to live tabs.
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
    const active = canUseIdentityForOrigin(state, exactOrigin, keyRecord);
    if (!active) {
      clearTabPeersForOrigin(exactOrigin);
    }
    const tabs = await queryExactOriginTabs(exactOrigin);
    let delivered = 0;
    for (const tab of tabs) {
      const res = await safeSendToTab(tab.id, {
        type: 'aw-ext:push-identity-status',
        expectedOrigin: exactOrigin,
        active,
        keyId: active ? keyRecord.keyId : null,
        fingerprint: active ? keyRecord.fingerprint : null,
        reason: active ? null : reason || (state.guestMode ? 'guest' : !keyRecord ? 'no-key' : 'disabled')
      });
      if (res && res.delivered) delivered++;
    }
    return delivered;
  }

  async function pushIdentityStatusToAllOrigins(state, keyRecord, reason = null) {
    for (const origin of Object.keys(state.grants)) {
      await pushIdentityStatusToOrigin(state, origin, keyRecord, reason);
    }
  }

  async function pushContactUpdateForKey(state, keyRecord, targetKeyId) {
    const contact = getContact(state, targetKeyId);
    for (const [tabId, peers] of tabPeers.entries()) {
      for (const info of peers.values()) {
        if (info.keyId !== targetKeyId) continue;
        if (!canUseIdentityForOrigin(state, info.origin, keyRecord)) continue;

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

  async function pushStateToOrigin(state, exactOrigin) {
    const tabs = await queryExactOriginTabs(exactOrigin);
    let delivered = 0;
    for (const tab of tabs) {
      if (state.guestMode) {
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
      const resolved = resolveSelectionForOrigin(state, exactOrigin, requestedCaps);
      const res = await safeSendToTab(tab.id, {
        type: 'aw-ext:push-response',
        expectedOrigin: exactOrigin,
        status: resolved.status,
        selection: resolved.selection
      });
      if (res && res.delivered) delivered++;
    }
    return delivered;
  }

  async function pushStateToAllGrantedOrigins(state, filterFn = null) {
    const origins = Object.keys(state.grants);
    for (const origin of origins) {
      if (filterFn && !filterFn(state.grants[origin])) continue;
      await pushStateToOrigin(state, origin);
    }
  }

  /**
   * Handles messages arriving from content scripts (untrusted webpage boundary).
   * Enforces exact origin (including port), top frame only, serialized state access,
   * and NEVER requests browser host permissions.
   */
  async function handleContentMessage(msg, sender) {
    if (!msg || typeof msg !== 'object') return { ignore: true };

    const verified = extractVerifiedSenderOrigin(sender);
    if (!verified.ok) {
      return { ignore: true, error: verified.error };
    }

    const { origin: exactOrigin, tabId, url } = verified;

    return withStateLock(async () => {
      let state = await loadStateUnlocked();

      if (msg.type === 'aw-ext:bridge-init') {
        const isApproved = Boolean(state.grants[exactOrigin]);
        const keyRecord = await loadKeyRecord();
        const idActive = canUseIdentityForOrigin(state, exactOrigin, keyRecord);
        return {
          active: isApproved,
          identity: idActive
            ? { active: true, keyId: keyRecord.keyId, fingerprint: keyRecord.fingerprint }
            : { active: false }
        };
      }

      if (msg.type === 'aw-ext:identity-status-request') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = Boolean(state.grants[exactOrigin]);
        const wasRevoked = revokedTabs.get(tabId)?.has(exactOrigin) === true;
        if (!isApproved && !wasRevoked) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (canUseIdentityForOrigin(state, exactOrigin, keyRecord)) {
          return {
            reply: {
              requestId: msg.requestId,
              status: 'ok',
              active: true,
              keyId: keyRecord.keyId,
              fingerprint: keyRecord.fingerprint,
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
        const isApproved = Boolean(state.grants[exactOrigin]);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityForOrigin(state, exactOrigin, keyRecord)) {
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

        // Always bind the verified sender origin, never any page-supplied origin.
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
        return {
          reply: {
            requestId: msg.requestId,
            status: 'ok',
            proof: signed.proof
          }
        };
      }

      if (msg.type === 'aw-ext:identity-verify-peer') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = Boolean(state.grants[exactOrigin]);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityForOrigin(state, exactOrigin, keyRecord)) {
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

        // Cryptographic proof gate: never query state.contacts without verifying a fresh origin-bound proof!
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
        peersForTab.set(msg.peerId, {
          origin: exactOrigin,
          peerId: msg.peerId,
          keyId: verified.keyId,
          fingerprint: verified.fingerprint,
          publicKey: verified.publicKey,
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
            friendAttest
          }
        };
      }

      if (msg.type === 'aw-ext:identity-propose-contact') {
        if (!isValidNonce(msg.requestId)) return { ignore: true };
        const isApproved = Boolean(state.grants[exactOrigin]);
        if (!isApproved) return { ignore: true };

        const keyRecord = await loadKeyRecord();
        if (!canUseIdentityForOrigin(state, exactOrigin, keyRecord)) {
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

        const isApproved = Boolean(state.grants[exactOrigin]);
        const wasRevoked = revokedTabs.get(tabId)?.has(exactOrigin) === true;

        if (!isApproved && !wasRevoked) {
          // Unapproved origin (including a different port on a granted hostname) stays silent.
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

        if (state.historyEnabled && !state.guestMode) {
          const next = recordHistoryVisit(
            state,
            { url, title: sender.tab && sender.tab.title ? sender.tab.title : exactOrigin },
            env.clock
          );
          if (next !== state) {
            state = await saveStateUnlocked(next);
          }
        }

        const resolved = resolveSelectionForOrigin(state, exactOrigin, parsed.capabilities);
        return {
          response: buildClientResponse({
            nonce: parsed.nonce,
            status: resolved.status,
            selection: resolved.selection
          })
        };
      }

      return { ignore: true };
    });
  }

  /**
   * Verifies that an administrative message comes from trusted extension UI (popup), not a tab.
   */
  function isTrustedPopupSender(sender) {
    if (!sender || typeof sender !== 'object') return false;
    if (sender.tab !== undefined) return false;
    if (env.extensionId && sender.id !== env.extensionId) return false;
    return true;
  }

  /**
   * Handles messages from the trusted popup UI.
   */
  async function handlePopupMessage(msg, sender) {
    if (!isTrustedPopupSender(sender)) {
      return { ok: false, error: 'Unauthorized sender.' };
    }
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
        const keyRecord = await loadKeyRecord();
        return {
          ok: true,
          state,
          pageInfo,
          identity: identitySummary(keyRecord),
          pendingRequests: listPendingRequests(),
          activeTabPeers: listActiveTabPeers(msg.tabId, state)
        };
      }

      case 'aw-ext:grant-origin': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Only https:// origins can be approved.' };

        const pattern = originToHostPattern(exactOrigin);
        const hasPerm = await env.permissions.contains({ origins: [pattern] });
        if (!hasPerm) {
          return { ok: false, error: 'Browser host permission was not granted for this origin.' };
        }

        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = setSiteGrant(
            state,
            exactOrigin,
            { capabilities: msg.capabilities, avatarId: msg.avatarId },
            env.clock
          );
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          clearRevokedOrigin(exactOrigin);
          return next;
        });
        if (!res.ok) return res;

        await ensureHostScriptRegistered(exactOrigin);

        const matchingTabs = await queryExactOriginTabs(exactOrigin);
        const targetTabIds = new Set(matchingTabs.map((t) => t.id));
        if (typeof msg.tabId === 'number' && msg.tabId >= 0) {
          try {
            const activeTab = await env.tabs.get(msg.tabId);
            if (activeTab && parseExactOrigin(activeTab.url) === exactOrigin) {
              targetTabIds.add(activeTab.id);
            }
          } catch {
            // Ignore if tab closed.
          }
        }

        for (const tabId of targetTabIds) {
          const ping = await safeSendToTab(tabId, { type: 'aw-ext:ping' });
          if (!ping || !ping.ok) {
            await injectContentScriptIntoTab(tabId);
          } else if (ping.hasNonce) {
            await pushStateToOrigin(res.state, exactOrigin);
          } else {
            await safeSendToTab(tabId, {
              type: 'aw-ext:push-ready',
              expectedOrigin: exactOrigin
            });
          }
        }

        if (res.grant && res.grant.capabilities && res.grant.capabilities.identity) {
          const keyRecord = await loadKeyRecord();
          await pushIdentityStatusToOrigin(res.state, exactOrigin, keyRecord);
        }

        return { ok: true, state: res.state, grant: res.grant };
      }

      case 'aw-ext:update-grant': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Invalid origin.' };

        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          if (!state.grants[exactOrigin]) {
            return { ok: false, error: 'Site is not currently approved.' };
          }
          const next = setSiteGrant(
            state,
            exactOrigin,
            { capabilities: msg.capabilities, avatarId: msg.avatarId },
            env.clock
          );
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;

        await pushStateToOrigin(res.state, exactOrigin);
        const keyRecord = await loadKeyRecord();
        await pushIdentityStatusToOrigin(res.state, exactOrigin, keyRecord, 'disabled');
        return { ok: true, state: res.state, grant: res.grant };
      }

      case 'aw-ext:revoke-origin': {
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Invalid origin.' };
        const hostname = extractHostname(exactOrigin);

        const nextState = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const res = revokeSiteGrant(state, exactOrigin);
          await saveStateUnlocked(res.state);
          return res.state;
        });

        // Push revocation to live tabs BEFORE removing host permission.
        await pushRevokeToOrigin(exactOrigin);

        if (hostname) {
          await unregisterHostScriptIfUnused(hostname);
        }
        return { ok: true, state: nextState };
      }

      case 'aw-ext:revoke-all': {
        const { origins, hostnames, nextState } = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const list = Object.keys(state.grants);
          const hosts = new Set();
          for (const origin of list) {
            const host = extractHostname(origin);
            if (host) hosts.add(host);
          }
          const cleared = { ...state, grants: {} };
          await saveStateUnlocked(cleared);
          return { origins: list, hostnames: hosts, nextState: cleared };
        });

        for (const origin of origins) {
          await pushRevokeToOrigin(origin);
        }
        for (const hostname of hostnames) {
          await unregisterHostScriptIfUnused(hostname);
        }
        return { ok: true, state: nextState };
      }

      case 'aw-ext:add-avatar': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = addAvatar(state, msg, env.clock);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        await pushStateToAllGrantedOrigins(res.state, (g) => g.capabilities.avatar);
        return { ok: true, state: res.state, avatar: res.avatar };
      }

      case 'aw-ext:remove-avatar': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = removeAvatar(state, msg.id);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        await pushStateToAllGrantedOrigins(res.state, (g) => g.capabilities.avatar);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:select-avatar': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = selectActiveAvatar(state, msg.id);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        await pushStateToAllGrantedOrigins(res.state, (g) => g.capabilities.avatar && !g.avatarId);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:update-preferences': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = updatePreferences(state, msg.preferences || {});
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        await pushStateToAllGrantedOrigins(res.state, (g) => g.capabilities.preferences);
        return { ok: true, state: res.state };
      }

      case 'aw-ext:add-saved-site': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = addSavedSite(state, msg, env.clock);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        // Never broadcast saved sites automatically.
        return { ok: true, state: res.state, site: res.site };
      }

      case 'aw-ext:rename-saved-site': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = renameSavedSite(state, msg.id, msg.name);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        return { ok: true, state: res.state };
      }

      case 'aw-ext:remove-saved-site': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = removeSavedSite(state, msg.id);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        return { ok: true, state: res.state };
      }

      case 'aw-ext:send-destination': {
        const state = await loadState();
        if (state.guestMode) {
          return { ok: false, error: 'Guest mode is active. Disable Guest mode to send a saved site.' };
        }
        const exactOrigin = parseExactOrigin(msg.origin);
        if (!exactOrigin) return { ok: false, error: 'Invalid target origin.' };
        const grant = state.grants[exactOrigin];
        if (!grant || !grant.capabilities.destination) {
          return { ok: false, error: 'This site is not granted permission to receive saved sites.' };
        }
        const site = state.savedSites.find((item) => item.id === msg.siteId);
        if (!site) return { ok: false, error: 'Saved site not found.' };

        if (typeof msg.tabId !== 'number' || msg.tabId < 0) {
          return { ok: false, error: 'No active tab selected.' };
        }
        const tab = await env.tabs.get(msg.tabId);
        if (!tab || parseExactOrigin(tab.url) !== exactOrigin) {
          return { ok: false, error: 'Active tab origin no longer matches the approved site.' };
        }

        // Build authoritative snapshot including approved avatar + preferences + the single
        // destination; content.js filters to capabilities the page actually requested.
        const resolved = resolveSelectionForOrigin(state, exactOrigin, CAPABILITIES, {
          destination: { name: site.name, url: site.url }
        });
        if (resolved.status !== 'ok' || !resolved.selection.destination) {
          return { ok: false, error: 'Destination could not be validated.' };
        }

        const delivery = await safeSendToTab(tab.id, {
          type: 'aw-ext:push-response',
          expectedOrigin: exactOrigin,
          status: 'ok',
          selection: resolved.selection,
          requireCapability: 'destination'
        });

        if (!delivery) {
          return { ok: false, error: 'Could not reach the page. Reload the tab and try again.' };
        }
        if (!delivery.delivered) {
          if (delivery.reason === 'capability-not-requested') {
            return { ok: false, error: 'This page did not request the destination capability.' };
          }
          return { ok: false, error: 'This page has not connected to the A-Worlds client yet.' };
        }
        return {
          ok: true,
          delivered: true,
          destination: resolved.selection.destination,
          selection: resolved.selection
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

      case 'aw-ext:set-history-enabled': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = setHistoryEnabled(state, msg.enabled);
          await saveStateUnlocked(next.state);
          return next;
        });
        return { ok: true, state: res.state };
      }

      case 'aw-ext:clear-history': {
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = clearHistory(state);
          await saveStateUnlocked(next.state);
          return next;
        });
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
          const list = Object.keys(state.grants);
          const hosts = new Set();
          for (const origin of list) {
            const host = extractHostname(origin);
            if (host) hosts.add(host);
          }
          const empty = deleteAllState();
          await saveStateUnlocked(empty);
          await keyStore.delete();
          return { origins: list, hostnames: hosts, fresh: empty };
        });

        for (const origin of origins) {
          await pushRevokeToOrigin(origin, 'deleted');
        }
        for (const hostname of hostnames) {
          await unregisterHostScriptIfUnused(hostname);
        }
        revokedTabs.clear();
        tabRequests.clear();
        tabPeers.clear();
        pendingRequests.clear();
        signedChallenges.clear();
        signRateMap.clear();
        return { ok: true, state: fresh, identity: identitySummary(null), pendingRequests: [] };
      }

      case 'aw-ext:generate-identity': {
        const { state, keyRecord } = await withStateLock(async () => {
          const current = await loadStateUnlocked();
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
          return current;
        });
        tabPeers.clear();
        pendingRequests.clear();
        signedChallenges.clear();
        await pushIdentityStatusToAllOrigins(state, null, 'deleted');
        return { ok: true, state, identity: identitySummary(null), pendingRequests: [] };
      }

      case 'aw-ext:accept-contact': {
        const keyRecord = await loadKeyRecord();
        let candidatePub = null;
        let candidateKeyId = isValidKeyId(msg.keyId) ? msg.keyId : null;

        if (typeof msg.requestId === 'string' && pendingRequests.has(msg.requestId)) {
          const req = pendingRequests.get(msg.requestId);
          candidatePub = req.publicKey;
          candidateKeyId = req.keyId;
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
            { keyId: verifiedKeyId, publicKey: candidatePub, nickname: msg.nickname },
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

      case 'aw-ext:rename-contact': {
        if (!isValidKeyId(msg.keyId)) return { ok: false, error: 'Invalid contact keyId.' };
        const res = await withStateLock(async () => {
          const state = await loadStateUnlocked();
          const next = renameContact(state, msg.keyId, msg.nickname);
          if (!next.ok) return next;
          await saveStateUnlocked(next.state);
          return next;
        });
        if (!res.ok) return res;
        const keyRecord = await loadKeyRecord();
        await pushContactUpdateForKey(res.state, keyRecord, msg.keyId);
        return { ok: true, state: res.state, contact: res.contact };
      }

      default:
        return { ok: false, error: `Unknown command: ${String(msg.type)}` };
    }
  }

  /**
   * Reconciles stored grants and registered runtime content scripts against actual Chrome permissions.
   * When host permissions are removed externally (e.g. via chrome://extensions), revokes the grants
   * and pushes guest fallback (`status: 'revoked'`) to any live connected tabs on those origins.
   */
  async function reconcileScripts() {
    const { state, revokedOrigins, activeHostnames, activeOrigins } = await withStateLock(async () => {
      let current = await loadStateUnlocked();
      let changed = false;
      const revoked = [];
      const hostnames = new Set();
      const keptOrigins = [];

      for (const origin of Object.keys(current.grants)) {
        const pattern = originToHostPattern(origin);
        const hostname = extractHostname(origin);
        const hasPerm = pattern ? await env.permissions.contains({ origins: [pattern] }) : false;
        if (!hasPerm) {
          current = revokeSiteGrant(current, origin).state;
          revoked.push(origin);
          changed = true;
        } else if (hostname) {
          hostnames.add(hostname);
          keptOrigins.push(origin);
        }
      }

      if (changed) {
        await saveStateUnlocked(current);
      }

      return {
        state: current,
        revokedOrigins: revoked,
        activeHostnames: hostnames,
        activeOrigins: keptOrigins
      };
    });

    for (const origin of activeOrigins) {
      await ensureHostScriptRegistered(origin);
    }

    // Push guest fallback to live tabs whose host permissions were removed externally.
    for (const origin of revokedOrigins) {
      await pushRevokeToOrigin(origin);
    }

    // Remove any orphaned aw-host-* content scripts that no longer have an approved grant.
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
    reconcileScripts,
    handleTabRemoved
  };
}
