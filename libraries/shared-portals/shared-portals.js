(function () {
  'use strict';

  if (typeof AFRAME === 'undefined') {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[aw-shared-portals] AFRAME global not found; skipping registration.');
    }
    return;
  }

  if (AFRAME.components && AFRAME.components['aw-shared-portals']) {
    return;
  }

  const PROTOCOL_VERSION = 1;
  const MENU_PANEL_ID = 'shared-portals';
  const MAX_PORTAL_ID_LENGTH = 64;
  const MAX_OWNER_LABEL_LENGTH = 32;
  const MAX_SYNC_ITEMS = 16;

  function round4(n) {
    return Math.round(n * 10000) / 10000;
  }

  function sanitizeShortString(raw, maxLen) {
    if (typeof raw !== 'string') return '';
    let cleaned = raw.replace(/[\p{Cc}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
    if (cleaned.length > maxLen) {
      cleaned = cleaned.slice(0, maxLen).trim();
    }
    return cleaned;
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    }
    return bytes;
  }

  function hasIdentity() {
    try {
      return !!window.AWorldsIdentity && typeof window.AWorldsIdentity.isFriend === 'function' &&
        window.AWorldsIdentity.getLocal().active === true;
    } catch (_) { return false; }
  }

  function verifiedFriend(id) {
    try { return !!hasIdentity() && window.AWorldsIdentity.isFriend(id) === true; }
    catch (_) { return false; }
  }

  function normalizeNextAudience(raw) {
    if (raw === 'friends' && hasIdentity()) return {ok:true, audience:'friends'};
    if (raw === undefined || raw === null || raw === '') {
      return { ok: true, audience: 'only-me' };
    }
    const norm = String(raw).trim().toLowerCase();
    if (norm === 'only-me' || norm === 'only_me' || norm === 'only me' || norm === 'private') {
      return { ok: true, audience: 'only-me' };
    }
    if (norm === 'anyone-here' || norm === 'anyone_here' || norm === 'anyone here' || norm === 'anyone' || norm === 'room') {
      return { ok: true, audience: 'anyone-here' };
    }
    return {
      ok: false,
      code: 'unsupported-audience',
      message: 'Only "Only me" and "Anyone here" are available; sign in to share with verified friends.'
    };
  }

  function parseWirePosition(rawPos) {
    if (Array.isArray(rawPos) && rawPos.length === 3) {
      const ax = Number(rawPos[0]);
      const ay = Number(rawPos[1]);
      const az = Number(rawPos[2]);
      if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(az)) {
        return { x: ax, y: ay, z: az };
      }
      return null;
    }
    if (rawPos && typeof rawPos === 'object') {
      const ox = Number(rawPos.x);
      const oy = Number(rawPos.y);
      const oz = Number(rawPos.z);
      if (Number.isFinite(ox) && Number.isFinite(oy) && Number.isFinite(oz)) {
        return { x: ox, y: oy, z: oz };
      }
    }
    return null;
  }

  AFRAME.registerComponent('aw-shared-portals', {
    schema: {
      maxRemotePerPeer: { type: 'int', default: 2 },
      maxRemoteTotal: { type: 'int', default: 12 },
      maxRemoteTtl: { type: 'number', default: 600 },
      rateLimitCount: { type: 'int', default: 3 },
      rateLimitWindowMs: { type: 'number', default: 30000 },
      helloCooldownMs: { type: 'number', default: 5000 },
      maxMessageBytes: { type: 'int', default: 14000 },
      retryDelayMs: { type: 'number', default: 250 },
      maxRetries: { type: 'int', default: 6 },
      ownerLabel: { type: 'string', default: '' }
    },

    init: function () {
      const self = this;

      this._nextAudience = 'only-me';
      this._hideRemotePortals = false;
      this._localShared = new Map();
      this._remoteByKey = new Map();
      this._dismissedRemoteKeys = new Map();
      this._peerRates = new Map();
      this._peerMsgRates = new Map();
      this._peerHelloAt = new Map();
      this._retryQueue = new Map();
      this._retryTimer = null;
      this._portalsAttached = false;
      this._menuRegistered = false;

      this._onFriendsChange = function () { self._updateFriends(); };
      this._onRoomReady = function () { self._handleRoomReady(); };
      this._onPeerJoin = function (evt) { self._handlePeerJoin(evt && evt.detail); };
      this._onPeerChannelOpen = function (evt) { self._handlePeerChannelOpen(evt && evt.detail); };
      this._onPeerLeave = function (evt) { self._handlePeerLeave(evt && evt.detail); };
      this._onPeerBlock = function (evt) { self._handlePeerBlock(evt && evt.detail); };
      this._onPeerMessage = function (evt) { self._handlePeerMessage(evt && evt.detail); };
      this._onPortalPlaced = function (evt) { self._handlePortalPlaced(evt && evt.detail); };
      this._onPortalCancel = function () { self._rememberOnConfirm = false; self._resetNextAudience(); };
      this._onMenuClosed = function (evt) {
        if (!evt.detail?.open) self._destination = null;
      };
      this.el.addEventListener('aw-menu-change', this._onMenuClosed);
      this._onPortalDismissed = function (evt) { self._handlePortalDismissed(evt && evt.detail); };
      this._onComponentInitialized = function (evt) {
        const name = evt && evt.detail && evt.detail.name;
        if (name === 'aw-portals') self._attachPortals();
        if (name === 'aw-menu') self._registerMenuPanel();
      };
      this._onLoaded = function () {
        self._attachPortals();
        self._registerMenuPanel();
      };

      this.el.addEventListener('aw-room-ready', this._onRoomReady);
      this.el.addEventListener('aw-friends-change', this._onFriendsChange);
      this.el.addEventListener('aw-identity-change', this._onFriendsChange);
      this.el.addEventListener('aw-peer-join', this._onPeerJoin);
      this.el.addEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
      this.el.addEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.addEventListener('aw-peer-block', this._onPeerBlock);
      this.el.addEventListener('aw-peer-message', this._onPeerMessage);
      this.el.addEventListener('aw-portal-placed', this._onPortalPlaced);
      this.el.addEventListener('aw-portal-placement-cancel', this._onPortalCancel);
      this.el.addEventListener('aw-portal-dismissed', this._onPortalDismissed);
      this.el.addEventListener('componentinitialized', this._onComponentInitialized);
      this.el.addEventListener('loaded', this._onLoaded);

      this._attachPortals();
      this._registerMenuPanel();
      if (this._getRoom()) {
        this._handleRoomReady();
      }
    },

    remove: function () {
      if (this._retryTimer) {
        clearTimeout(this._retryTimer);
        this._retryTimer = null;
      }
      this._retryQueue.clear();

      this.el.removeEventListener('aw-room-ready', this._onRoomReady);
      this.el.removeEventListener('aw-friends-change', this._onFriendsChange);
      this.el.removeEventListener('aw-identity-change', this._onFriendsChange);
      this.el.removeEventListener('aw-peer-join', this._onPeerJoin);
      this.el.removeEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
      this.el.removeEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.removeEventListener('aw-peer-block', this._onPeerBlock);
      this.el.removeEventListener('aw-peer-message', this._onPeerMessage);
      this.el.removeEventListener('aw-menu-change', this._onMenuClosed);
      this.el.removeEventListener('aw-portal-placed', this._onPortalPlaced);
      this.el.removeEventListener('aw-portal-placement-cancel', this._onPortalCancel);
      this.el.removeEventListener('aw-portal-dismissed', this._onPortalDismissed);
      this.el.removeEventListener('componentinitialized', this._onComponentInitialized);
      this.el.removeEventListener('loaded', this._onLoaded);

      const self = this;
      this._localShared.forEach(function (_snap, localId) {
        self._broadcastRemove(localId, 'removed');
      });
      this._localShared.clear();

      const portals = this._getPortals();
      if (portals) {
        if (typeof portals.setAudienceAdapter === 'function') {
          portals.setAudienceAdapter(null);
        }
        if (typeof portals.setRemotePortalsHidden === 'function') {
          portals.setRemotePortalsHidden(false);
        }
        const remoteKeys = Array.from(this._remoteByKey.keys());
        for (let i = 0; i < remoteKeys.length; i++) {
          portals.removeRemotePortal(remoteKeys[i], 'removed');
        }
      }
      this._remoteByKey.clear();
      this._dismissedRemoteKeys.clear();
      this._peerRates.clear();
      this._peerMsgRates.clear();
      this._peerHelloAt.clear();

      const menu = this._getMenu();
      if (menu && typeof menu.unregisterPanel === 'function') {
        menu.unregisterPanel(MENU_PANEL_ID);
      }
      this._menuRegistered = false;
      this._portalsAttached = false;
    },

    getNextAudience: function () {
      return this._nextAudience;
    },

    setNextAudience: function (audience) {
      const check = normalizeNextAudience(audience);
      if (!check.ok) {
        return check;
      }
      if (this._nextAudience !== check.audience) {
        this._nextAudience = check.audience;
        this._refreshMenu();
        this._emitChange();
      }
      return { ok: true, audience: this._nextAudience };
    },

    getHideRemotePortals: function () {
      return Boolean(this._hideRemotePortals);
    },

    setHideRemotePortals: function (hidden) {
      const nextHidden = Boolean(hidden);
      this._hideRemotePortals = nextHidden;
      const portals = this._getPortals();
      if (portals && typeof portals.setRemotePortalsHidden === 'function') {
        portals.setRemotePortalsHidden(nextHidden);
      }
      this._refreshMenu();
      this._emitChange();
      return this._hideRemotePortals;
    },

    getLocalSharedPortals: function () {
      const now = Date.now();
      const list = [];
      const expired = [];
      this._localShared.forEach(function (snap, id) {
        if (snap.expiresAt <= now) {
          expired.push(id);
        } else {
          list.push(snap);
        }
      });
      for (let i = 0; i < expired.length; i++) {
        this._localShared.delete(expired[i]);
      }
      return list;
    },

    getRemotePortals: function () {
      const portals = this._getPortals();
      if (portals && typeof portals.getRemotePortals === 'function') {
        return portals.getRemotePortals();
      }
      return [];
    },

    dismissMySharedPortals: function () {
      const portals = this._getPortals();
      const ids = Array.from(this._localShared.keys());
      let count = 0;
      for (let i = 0; i < ids.length; i++) {
        if (portals && typeof portals.dismissPortal === 'function') {
          if (portals.dismissPortal(ids[i], 'user')) {
            count++;
          }
        } else {
          this._broadcastRemove(ids[i], 'user');
          this._localShared.delete(ids[i]);
          count++;
        }
      }
      this._refreshMenu();
      return count;
    },

    clearLocalRemoteDismissals: function () {
      const cleared = this._dismissedRemoteKeys.size;
      if (cleared === 0) return 0;
      const cachedEntries = Array.from(this._dismissedRemoteKeys.entries());
      this._dismissedRemoteKeys.clear();

      const room = this._getRoom();
      const portals = this._getPortals();
      const now = Date.now();
      for (let i = 0; i < cachedEntries.length; i++) {
        const key = cachedEntries[i][0];
        const cached = cachedEntries[i][1];
        if (!cached || !portals || typeof portals.upsertRemotePortal !== 'function') continue;
        if (room && this._isPeerBlocked(room, cached.ownerId)) continue;
        if (cached.audience === 'friends' && !verifiedFriend(cached.ownerId)) continue;
        const remSec = (cached.expiresAt - now) / 1000;
        if (remSec <= 1) continue;
        const res = portals.upsertRemotePortal({
          audience: cached.audience,
          ownerId: cached.ownerId,
          ownerLabel: cached.ownerLabel,
          remoteId: cached.remoteId,
          remoteKey: key,
          url: cached.url,
          title: cached.title,
          position: cached.position,
          rotationY: cached.rotationY,
          ttl: Math.min(this.data.maxRemoteTtl, remSec)
        });
        if (res && res.ok) {
          this._remoteByKey.set(key, {
            peerId: cached.ownerId,
            remoteId: cached.remoteId,
            portalId: res.portal.id,
            cached
          });
        }
      }

      if (room) {
        const peers = this._getEligiblePeers(room);
        for (let j = 0; j < peers.length; j++) {
          this._sendHello(peers[j]);
        }
      }
      this._refreshMenu();
      return cleared;
    },

    getState: function () {
      const room = this._getRoom();
      const peers = room ? this._getEligiblePeers(room) : [];
      return {
        nextAudience: this._nextAudience,
        hideRemotePortals: this._hideRemotePortals,
        roomReady: Boolean(room),
        peerCount: peers.length,
        localSharedCount: this.getLocalSharedPortals().length,
        remotePortalCount: this._remoteByKey.size,
        dismissedRemoteCount: this._dismissedRemoteKeys.size
      };
    },

    flushRetries: function () {
      this._processRetries(true);
    },

    _getPortals: function () {
      return this.el && this.el.components && this.el.components['aw-portals']
        ? this.el.components['aw-portals']
        : null;
    },

    _getMenu: function () {
      return this.el && this.el.components && this.el.components['aw-menu']
        ? this.el.components['aw-menu']
        : null;
    },

    _getRoom: function () {
      if (typeof window === 'undefined' || !window.AWorldsRoom) return null;
      const room = window.AWorldsRoom;
      if (
        typeof room.peers !== 'function' ||
        typeof room.localId !== 'function' ||
        typeof room.send !== 'function'
      ) {
        return null;
      }
      return room;
    },

    _isPeerBlocked: function (room, peerId) {
      if (!room || typeof room.isBlocked !== 'function') return false;
      try {
        return Boolean(room.isBlocked(peerId));
      } catch {
        return false;
      }
    },

    _getEligiblePeers: function (room) {
      if (!room) return [];
      let raw;
      try {
        raw = room.peers();
      } catch {
        raw = [];
      }
      if (!Array.isArray(raw)) return [];
      let localId;
      try {
        localId = String(room.localId() || '');
      } catch {
        localId = '';
      }
      const list = [];
      for (let i = 0; i < raw.length; i++) {
        const pid = raw[i];
        if (typeof pid !== 'string' || !pid || pid === localId) continue;
        if (this._isPeerBlocked(room, pid)) continue;
        list.push(pid);
      }
      return list;
    },

    _attachPortals: function () {
      const portals = this._getPortals();
      if (!portals || typeof portals.setAudienceAdapter !== 'function') return;
      const self = this;
      portals.setAudienceAdapter({
        allowAnyoneHere: true,
        canConfirm: function (audience) { return !self._rememberOnConfirm || self._available(audience); },
        allowFriends: !!hasIdentity(),
        resolveDefaultAudience: function () {
          return self._nextAudience;
        }
      });
      if (typeof portals.setRemotePortalsHidden === 'function') {
        portals.setRemotePortalsHidden(this._hideRemotePortals);
      }
      const wasAttached = this._portalsAttached;
      this._portalsAttached = true;
      if (!wasAttached && this._remoteByKey.size === 0 && this._getRoom()) {
        const peers = this._getEligiblePeers(this._getRoom());
        for (let i = 0; i < peers.length; i++) {
          this._sendHello(peers[i]);
        }
      }
    },

    chooseAudience: function (destination) {
      const menu = this._getMenu();
      if (!menu || !menu.isOpen || !this._menuRegistered) return false;
      this._destination = destination;
      menu.selectPanel(MENU_PANEL_ID);
      return true;
    },

    _available: function (audience) {
      if (audience === 'only-me') return true;
      return Boolean(this._getRoom()?.localId()) &&
        (audience === 'anyone-here' || (audience === 'friends' && hasIdentity()));
    },

    _choices: function () {
      const self = this;
      const dest = this._destination;
      let last = this._lastAudience;
      const clientState = window.AWorldsClient && typeof window.AWorldsClient.getState === 'function'
        ? window.AWorldsClient.getState()
        : null;
      if (clientState && clientState.trusted && clientState.selection && clientState.selection.preferences &&
          clientState.selection.preferences.portalAudience) {
        last = clientState.selection.preferences.portalAudience;
      } else {
        try { last = window.localStorage.getItem('aw.portal.lastAudience') || last; } catch (_) {}
      }
      if (!this._available(last)) last = 'only-me';
      function choice(value, label) {
        return {
          type: 'button', id: 'audience-' + value,
          label: (value === last ? '●  ' : '○  ') + label,
          disabled: !self._available(value),
          onClick: function () {
            if (self._destination !== dest) return;
            const audience = self._available(value) ? value : 'only-me';
            const menu = self._getMenu();
            menu.selectPanel('saved-sites');
            menu.close();
            const preview = self._getPortals().startPlacement({
              url: dest.url, title: dest.title, audience
            });
            self._rememberOnConfirm = Boolean(preview?.ok);
          }
        };
      }
      return [
        { type: 'text', text: 'Who can see this portal?   ·   ' + new URL(dest.url).host },
        choice('only-me', 'Only me'), choice('friends', 'Friends'), choice('anyone-here', 'Anyone here'),
        { type: 'button', id: 'cancel-audience', label: 'Cancel', onClick: function () {
          self._destination = null;
          self._getMenu().selectPanel('saved-sites');
        } }
      ];
    },

    _registerMenuPanel: function () {
      const menu = this._getMenu();
      if (!menu || typeof menu.registerPanel !== 'function') return;
      const self = this;
      menu.registerPanel({
        id: MENU_PANEL_ID,
        title: 'Portals',
        order: 20,
        getItems: function () {
          const st = self.getState();
          if (self._destination) return self._choices();
          return [
            {
              type: 'toggle',
              id: 'hide-remote-portals',
              label: 'Hide other visitors’ portals',
              value: st.hideRemotePortals,
              onChange: function (val) {
                self.setHideRemotePortals(val);
              }
            },
            {
              type: 'button',
              id: 'dismiss-my-shared',
              label: 'Remove my shared portals (' + st.localSharedCount + ')',
              disabled: st.localSharedCount === 0,
              onClick: function () {
                self.dismissMySharedPortals();
              }
            },
            {
              type: 'button',
              id: 'restore-hidden-remote',
              label: 'Restore hidden remote portals (' + st.dismissedRemoteCount + ')',
              disabled: st.dismissedRemoteCount === 0,
              onClick: function () {
                self.clearLocalRemoteDismissals();
              }
            }
          ];
        }
      });
      this._menuRegistered = true;
    },

    _refreshMenu: function () {
      const menu = this._getMenu();
      if (menu && typeof menu.refresh === 'function') {
        menu.refresh();
      }
    },

    _emitChange: function () {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') return;
      this.el.dispatchEvent(new CustomEvent('aw-shared-portals-change', {
        bubbles: true,
        detail: this.getState()
      }));
    },

    _resetNextAudience: function () {
      if (this._nextAudience !== 'only-me') {
        this._nextAudience = 'only-me';
        this._refreshMenu();
        this._emitChange();
      }
    },

    _handlePortalPlaced: function (detail) {
      if (this._rememberOnConfirm && detail && !detail.isRemote) {
        this._lastAudience = detail.audience;
        this._rememberOnConfirm = false;
        if (window.AWorldsClient && typeof window.AWorldsClient.isTrusted === 'function' && window.AWorldsClient.isTrusted()) {
          window.AWorldsClient.updatePreferences({ portalAudience: detail.audience });
        } else {
          try { window.localStorage.setItem('aw.portal.lastAudience', detail.audience); } catch (_) {}
        }
      }

      this._resetNextAudience();

      if (!detail || detail.isRemote) return;

      if (detail.audience !== 'anyone-here' && detail.audience !== 'friends') return;
      if (typeof detail.id !== 'string' || !detail.id) return;

      this._localShared.set(detail.id, {
        id: detail.id,
        url: detail.url,
        origin: detail.origin,
        title: detail.title,
        audience: detail.audience,
        position: {
          x: detail.position.x,
          y: detail.position.y,
          z: detail.position.z
        },
        rotationY: detail.rotationY,
        createdAt: detail.createdAt,
        expiresAt: detail.expiresAt
      });

      this._broadcastUpsert(detail.id);
      this._refreshMenu();
    },

    _handlePortalDismissed: function (detail) {
      if (!detail) return;

      if (detail.isRemote) {
        if (detail.remoteKey) {
          const prev = this._remoteByKey.get(detail.remoteKey);
          this._remoteByKey.delete(detail.remoteKey);
          if (detail.reason === 'user') {
            this._dismissedRemoteKeys.set(detail.remoteKey, prev ? prev.cached : null);
          }
        }
        this._refreshMenu();
        return;
      }

      if (detail.id && this._localShared.has(detail.id)) {
        this._broadcastRemove(detail.id, detail.reason || 'user');
        this._localShared.delete(detail.id);
        this._refreshMenu();
      }
    },

    _handleRoomReady: function () {
      const room = this._getRoom();
      if (!room) return;
      const peers = this._getEligiblePeers(room);
      for (let i = 0; i < peers.length; i++) {
        this._sendHello(peers[i]);
        this._sendSyncToPeer(peers[i]);
      }
      this._refreshMenu();
    },

    _handlePeerJoin: function (detail) {
      const peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      const room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return;
      this._sendHello(peerId);
      this._sendSyncToPeer(peerId);
      this._refreshMenu();
    },

    _handlePeerChannelOpen: function (detail) {
      const peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      const room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return;
      this._processRetries(true);
      this._sendHello(peerId);
      this._sendSyncToPeer(peerId);
    },

    _handlePeerLeave: function (detail) {
      const peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      this._removePortalsFromPeer(peerId, 'peer-left');
      this._purgePeerState(peerId, true);
      this._refreshMenu();
    },

    _handlePeerBlock: function (detail) {
      const peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      const blocked = Boolean(detail && detail.blocked);
      if (blocked) {
        this._removePortalsFromPeer(peerId, 'peer-blocked');
        this._purgePeerState(peerId, false);
      } else {
        const room = this._getRoom();
        if (room && this._getEligiblePeers(room).indexOf(peerId) !== -1) {
          this._sendHello(peerId);
          this._sendSyncToPeer(peerId);
        }
      }
      this._refreshMenu();
    },

    _removePortalsFromPeer: function (peerId, reason) {
      const portals = this._getPortals();
      const toRemove = [];
      this._remoteByKey.forEach(function (entry, key) {
        if (entry.peerId === peerId) {
          toRemove.push(key);
        }
      });
      for (let i = 0; i < toRemove.length; i++) {
        const key = toRemove[i];
        this._remoteByKey.delete(key);
        if (portals && typeof portals.removeRemotePortal === 'function') {
          portals.removeRemotePortal(key, reason);
        }
      }
    },

    _purgePeerState: function (peerId, clearDismissals) {
      this._localShared.forEach(snap => snap.recipients?.delete(peerId));
      this._peerRates.delete(peerId);
      this._peerMsgRates.delete(peerId);
      this._peerHelloAt.delete(peerId);

      const dropQueue = [];
      this._retryQueue.forEach(function (entry, qKey) {
        if (entry.peerId === peerId) dropQueue.push(qKey);
      });
      for (let i = 0; i < dropQueue.length; i++) {
        this._retryQueue.delete(dropQueue[i]);
      }

      if (clearDismissals) {
        const prefix = peerId + ':';
        const dropKeys = [];
        this._dismissedRemoteKeys.forEach(function (_val, rk) {
          if (rk.indexOf(prefix) === 0) dropKeys.push(rk);
        });
        for (let j = 0; j < dropKeys.length; j++) {
          this._dismissedRemoteKeys.delete(dropKeys[j]);
        }
      }
    },

    _resolveOwnerLabel: function (room) {
      const configured = sanitizeShortString(this.data.ownerLabel, MAX_OWNER_LABEL_LENGTH);
      if (configured) return configured;
      if (room && typeof room.localId === 'function') {
        try {
          const lid = sanitizeShortString(String(room.localId() || ''), 12);
          if (lid) return lid;
        } catch {

        }
      }
      return 'Visitor';
    },

    _updateFriends: function () {
      const portals = this._getPortals();
      this._attachPortals();
      if (!hasIdentity()) {
        if (this._nextAudience === 'friends') this._resetNextAudience();
        if (portals?.getPlacementState?.()?.audience === 'friends') portals.cancelPlacement('identity-ended');
        this._localShared.forEach(snap => {
          if (snap.audience === 'friends') portals?.dismissPortal(snap.id, 'identity-ended');
        });
      }
      this._remoteByKey.forEach(function (entry, key) {
        if (entry.cached.audience === 'friends' && !verifiedFriend(entry.peerId)) {
          portals?.removeRemotePortal(key, 'revoked');
        }
      });
      this._dismissedRemoteKeys.forEach((entry, key) => {
        if (entry && entry.audience === 'friends' && !verifiedFriend(entry.ownerId)) this._dismissedRemoteKeys.delete(key);
      });
      const room = this._getRoom();
      this._getEligiblePeers(room).forEach(id => {
        if (verifiedFriend(id)) this._sendSyncToPeer(id);
        else {this._localShared.forEach(snap => {
          if (snap.audience === 'friends' && snap.recipients && snap.recipients.delete(id)) {
            this._sendToPeer(id, {v: PROTOCOL_VERSION, t:'remove', id:snap.id},
              {queueKey:id+':portal:'+snap.id, type:'remove', portalId:snap.id});
          }
        });}
      });
      this._refreshMenu();
    },

    _serializePortalForWire: function (snap, now, room, peerId) {

      if (snap.audience === 'friends') {
        if (!verifiedFriend(peerId)) return null;
        if (!snap.recipients) snap.recipients = new Set();
        snap.recipients.add(peerId);
      } else if (snap.audience !== 'anyone-here') return null;
      const ttlMs = Math.floor(snap.expiresAt - now);
      if (!Number.isFinite(ttlMs) || ttlMs <= 1000) return null;
      return {
        id: snap.id,
        audience: snap.audience,
        url: snap.url,
        title: snap.title,
        owner: this._resolveOwnerLabel(room),
        position: [round4(snap.position.x), round4(snap.position.y), round4(snap.position.z)],
        rotationY: round4(snap.rotationY),
        ttlMs
      };
    },

    _broadcastUpsert: function (localId) {
      const room = this._getRoom();
      if (!room) return;
      const snap = this._localShared.get(localId);
      if (!snap) return;
      const peers = this._getEligiblePeers(room);
      for (let i = 0; i < peers.length; i++) {
        const wire = this._serializePortalForWire(snap, Date.now(), room, peers[i]);
        if (!wire) continue;
        const payload = { v: PROTOCOL_VERSION, t: 'upsert', portal: wire };
        this._sendToPeer(peers[i], payload, {
          queueKey: peers[i] + ':portal:' + localId,
          type: 'upsert',
          portalId: localId
        });
      }
    },

    _broadcastRemove: function (localId, reason) {
      const room = this._getRoom();
      if (!room) return;
      const payload = {
        v: PROTOCOL_VERSION,
        t: 'remove',
        id: localId,
        reason: sanitizeShortString(reason || 'user', 24) || 'user'
      };
      const peers = this._getEligiblePeers(room);
      for (let i = 0; i < peers.length; i++) {
        const snap = this._localShared.get(localId);
        if (!snap || (snap.audience === 'friends' && !snap.recipients?.has(peers[i]))) continue;
        this._sendToPeer(peers[i], payload, {
          queueKey: peers[i] + ':portal:' + localId,
          type: 'remove',
          portalId: localId
        });
      }
    },

    _sendHello: function (peerId) {
      const payload = { v: PROTOCOL_VERSION, t: 'hello' };
      this._sendToPeer(peerId, payload, {
        queueKey: peerId + ':hello',
        type: 'hello',
        portalId: null
      });
    },

    _sendSyncToPeer: function (peerId) {
      const room = this._getRoom();
      if (!room) return;
      const active = this.getLocalSharedPortals();
      if (active.length === 0) return;

      const now = Date.now();
      const chunks = [];
      let current = [];
      for (let i = 0; i < active.length; i++) {
        const wire = this._serializePortalForWire(active[i], now, room, peerId);
        if (!wire) continue;
        const candidate = current.concat([wire]);
        const candidateJson = JSON.stringify({ v: PROTOCOL_VERSION, t: 'sync', portals: candidate });
        if (utf8ByteLength(candidateJson) > this.data.maxMessageBytes && current.length > 0) {
          chunks.push(current);
          current = [wire];
        } else if (utf8ByteLength(candidateJson) <= this.data.maxMessageBytes) {
          current = candidate;
        }
      }
      if (current.length > 0) chunks.push(current);

      let allSent = chunks.length > 0;
      for (let c = 0; c < chunks.length; c++) {
        const payload = { v: PROTOCOL_VERSION, t: 'sync', portals: chunks[c] };
        const ok = this._sendToPeer(peerId, payload, {
          queueKey: peerId + ':sync:' + c,
          type: 'sync',
          portalId: null
        });
        if (!ok) allSent = false;
      }
      return allSent;
    },

    _sendToPeer: function (peerId, payload, meta) {
      const room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return false;

      let serialized;
      try {
        serialized = JSON.stringify(payload);
      } catch {
        return false;
      }
      if (utf8ByteLength(serialized) > this.data.maxMessageBytes) {
        return false;
      }

      let ok;
      try {
        ok = Boolean(room.send(peerId, 'portal', payload));
      } catch {
        ok = false;
      }

      if (ok) {
        if (meta && meta.queueKey) {
          this._retryQueue.delete(meta.queueKey);
        }
        return true;
      }

      if (meta && meta.queueKey && this.data.maxRetries > 0) {
        const existing = this._retryQueue.get(meta.queueKey);
        const attempts = existing ? existing.attempts : 0;
        if (attempts < this.data.maxRetries) {
          this._retryQueue.set(meta.queueKey, {
            peerId,
            type: meta.type,
            portalId: meta.portalId || null,
            payload,
            attempts: attempts + 1,
            dueAt: Date.now() + this.data.retryDelayMs * (attempts + 1)
          });
          this._scheduleRetries();
        }
      }
      return false;
    },

    _scheduleRetries: function () {
      if (this._retryTimer || this._retryQueue.size === 0) return;
      const self = this;
      this._retryTimer = setTimeout(function () {
        self._retryTimer = null;
        self._processRetries(false);
      }, Math.max(20, this.data.retryDelayMs));
    },

    _processRetries: function (forceAll) {
      if (this._retryQueue.size === 0) return;
      const room = this._getRoom();
      if (!room) {
        this._retryQueue.clear();
        return;
      }

      const eligible = new Set(this._getEligiblePeers(room));
      const now = Date.now();
      const entries = Array.from(this._retryQueue.entries());

      for (let i = 0; i < entries.length; i++) {
        const qKey = entries[i][0];
        const entry = entries[i][1];
        if (!forceAll && entry.dueAt > now) continue;

        if (!eligible.has(entry.peerId)) {
          this._retryQueue.delete(qKey);
          continue;
        }

        let payload = entry.payload;
        if (entry.type === 'upsert') {
          const snap = this._localShared.get(entry.portalId);
          if (!snap) {
            this._retryQueue.delete(qKey);
            continue;
          }
          const wire = this._serializePortalForWire(snap, now, room, entry.peerId);
          if (!wire) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'upsert', portal: wire };
        } else if (entry.type === 'sync') {
          const active = this.getLocalSharedPortals();
          if (active.length === 0) {
            this._retryQueue.delete(qKey);
            continue;
          }
          const list = [];
          for (let j = 0; j < active.length; j++) {
            const w = this._serializePortalForWire(active[j], now, room, entry.peerId);
            if (w) list.push(w);
          }
          if (list.length === 0) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'sync', portals: list };
        }

        let serialized;
        try {
          serialized = JSON.stringify(payload);
        } catch {
          this._retryQueue.delete(qKey);
          continue;
        }
        if (utf8ByteLength(serialized) > this.data.maxMessageBytes) {
          this._retryQueue.delete(qKey);
          continue;
        }

        let sent;
        try {
          sent = Boolean(room.send(entry.peerId, 'portal', payload));
        } catch {
          sent = false;
        }

        if (sent) {
          this._retryQueue.delete(qKey);
        } else if (entry.attempts >= this.data.maxRetries) {
          this._retryQueue.delete(qKey);
        } else {
          entry.payload = payload;
          entry.attempts += 1;
          entry.dueAt = now + this.data.retryDelayMs * entry.attempts;
        }
      }

      if (this._retryQueue.size > 0) {
        this._scheduleRetries();
      }
    },

    _checkInboundMessageRate: function (peerId, now) {
      const windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      const maxMsgs = Math.max(6, this.data.rateLimitCount * 6);
      const list = this._peerMsgRates.get(peerId) || [];
      const cutoff = now - windowMs;
      const pruned = [];
      for (let i = 0; i < list.length; i++) {
        if (list[i] > cutoff) pruned.push(list[i]);
      }
      if (pruned.length >= maxMsgs) {
        this._peerMsgRates.set(peerId, pruned);
        return false;
      }
      pruned.push(now);
      this._peerMsgRates.set(peerId, pruned);
      return true;
    },

    _canAcceptNewPlacementFromPeer: function (peerId, now) {
      const windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      const list = this._peerRates.get(peerId) || [];
      const cutoff = now - windowMs;
      const pruned = [];
      for (let i = 0; i < list.length; i++) {
        if (list[i] > cutoff) pruned.push(list[i]);
      }
      this._peerRates.set(peerId, pruned);
      return pruned.length < this.data.rateLimitCount;
    },

    _recordNewPlacementFromPeer: function (peerId, now) {
      const list = this._peerRates.get(peerId) || [];
      list.push(now);
      this._peerRates.set(peerId, list);
    },

    _countRemotePortalsForPeer: function (peerId) {
      let count = 0;
      this._remoteByKey.forEach(function (entry) {
        if (entry.peerId === peerId) count++;
      });
      return count;
    },

    _handlePeerMessage: function (detail) {
      if (!detail || detail.kind !== 'portal') return;
      const peerId = typeof detail.id === 'string' ? detail.id.trim() : '';
      if (!peerId) return;

      const room = this._getRoom();
      if (room) {
        if (this._isPeerBlocked(room, peerId)) return;
        try {
          if (room.localId() === peerId) return;
        } catch {

        }
      }

      const data = detail.data;
      if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION || typeof data.t !== 'string') {
        return;
      }

      const now = Date.now();
      if (!this._checkInboundMessageRate(peerId, now)) return;

      if (data.t === 'upsert') {
        this._applyRemotePortalPayload(peerId, data.portal, now);
      } else if (data.t === 'sync') {
        if (!Array.isArray(data.portals)) return;
        const limit = Math.min(data.portals.length, MAX_SYNC_ITEMS);
        for (let i = 0; i < limit; i++) {
          this._applyRemotePortalPayload(peerId, data.portals[i], now);
        }
      } else if (data.t === 'remove') {
        const remoteId = sanitizeShortString(data.id, MAX_PORTAL_ID_LENGTH);
        if (!remoteId) return;
        const key = peerId + ':' + remoteId;
        this._dismissedRemoteKeys.delete(key);
        if (this._remoteByKey.has(key)) {
          this._remoteByKey.delete(key);
          const portals = this._getPortals();
          if (portals && typeof portals.removeRemotePortal === 'function') {
            portals.removeRemotePortal(key, 'peer-removed');
          }
          this._refreshMenu();
        }
      } else if (data.t === 'hello') {
        if (this.getLocalSharedPortals().length === 0) return;
        const lastHello = this._peerHelloAt.get(peerId) || 0;
        if (now - lastHello < this.data.helloCooldownMs) return;
        if (this._sendSyncToPeer(peerId)) {
          this._peerHelloAt.set(peerId, now);
        }
      }
    },

    _applyRemotePortalPayload: function (peerId, rawPortal, now) {
      const portals = this._getPortals();
      if (!portals || typeof portals.upsertRemotePortal !== 'function') return false;
      if (!rawPortal || typeof rawPortal !== 'object') return false;

      const audience = rawPortal.audience === undefined ? 'anyone-here' : rawPortal.audience;
      if (audience !== 'anyone-here' && !(audience === 'friends' && verifiedFriend(peerId))) return false;
      const remoteId = sanitizeShortString(rawPortal.id, MAX_PORTAL_ID_LENGTH);
      if (!remoteId) return false;
      const remoteKey = peerId + ':' + remoteId;

      if (this._dismissedRemoteKeys.has(remoteKey)) {
        return false;
      }

      const pos = parseWirePosition(rawPortal.position);
      if (!pos) return false;

      const rotY = Number(rawPortal.rotationY);
      if (!Number.isFinite(rotY)) return false;

      const ttlMs = Number(rawPortal.ttlMs);
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
      const ttlSec = Math.min(this.data.maxRemoteTtl, Math.max(1, ttlMs / 1000));

      const isExisting = this._remoteByKey.has(remoteKey);
      if (!isExisting) {
        if (this._countRemotePortalsForPeer(peerId) >= this.data.maxRemotePerPeer) {
          return false;
        }
        if (this._remoteByKey.size >= this.data.maxRemoteTotal) {
          return false;
        }
        if (!this._canAcceptNewPlacementFromPeer(peerId, now)) {
          return false;
        }
      }

      const ownerLabel = sanitizeShortString(rawPortal.owner, MAX_OWNER_LABEL_LENGTH) || peerId.slice(0, 12);

      const res = portals.upsertRemotePortal({
        audience,
        ownerId: peerId,
        ownerLabel,
        remoteId,
        remoteKey,
        url: rawPortal.url,
        title: rawPortal.title,
        position: pos,
        rotationY: rotY,
        ttl: ttlSec
      });

      if (!res || !res.ok) {
        return false;
      }

      if (!isExisting) {
        this._recordNewPlacementFromPeer(peerId, now);
      }
      this._remoteByKey.set(remoteKey, {
        peerId,
        remoteId,
        portalId: res.portal.id,
        cached: {
          audience,
          ownerId: peerId,
          ownerLabel,
          remoteId,
          url: res.portal.url,
          title: res.portal.title,
          position: res.portal.position,
          rotationY: res.portal.rotationY,
          expiresAt: res.portal.expiresAt
        }
      });
      this._refreshMenu();
      return true;
    }
  });
})();
