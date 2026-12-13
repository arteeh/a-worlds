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
  addAvatar,
  addSavedSite,
  clearHistory,
  deleteAllState,
  exportState,
  importState,
  listOriginsForHostname,
  normalizeState,
  recordHistoryVisit,
  removeAvatar,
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

  async function pushRevokeToOrigin(exactOrigin) {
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
      if (res && res.delivered) delivered++;
    }
    return delivered;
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
        return { active: isApproved };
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
        return { ok: true, state, pageInfo };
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
          return { origins: list, hostnames: hosts, fresh: empty };
        });

        for (const origin of origins) {
          await pushRevokeToOrigin(origin);
        }
        for (const hostname of hostnames) {
          await unregisterHostScriptIfUnused(hostname);
        }
        revokedTabs.clear();
        tabRequests.clear();
        return { ok: true, state: fresh };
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
