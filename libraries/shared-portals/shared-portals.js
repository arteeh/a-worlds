/**
 * A-Worlds Shared Portals Library (Phase 3 — Optional room-replicated portals)
 *
 * Classic script for A-Frame 1.8.0. Registers `aw-shared-portals` on `<a-scene>`.
 * Optional layer on top of `aw-portals`, `aw-menu`, and `window.AWorldsRoom`.
 * Zero external dependencies, zero extra globals, never transmits `Only me`
 * portals or unrelated saved sites.
 */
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

  var PROTOCOL_VERSION = 1;
  var MENU_PANEL_ID = 'shared-portals';
  var MAX_PORTAL_ID_LENGTH = 64;
  var MAX_OWNER_LABEL_LENGTH = 32;
  var MAX_SYNC_ITEMS = 16;

  function round4(n) {
    return Math.round(n * 10000) / 10000;
  }

  function sanitizeShortString(raw, maxLen) {
    if (typeof raw !== 'string') return '';
    var cleaned = raw.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned.length > maxLen) {
      cleaned = cleaned.slice(0, maxLen).trim();
    }
    return cleaned;
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    var bytes = 0;
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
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
    var norm = String(raw).trim().toLowerCase();
    if (norm === 'only-me' || norm === 'only_me' || norm === 'only me' || norm === 'private') {
      return { ok: true, audience: 'only-me' };
    }
    if (norm === 'anyone-here' || norm === 'anyone_here' || norm === 'anyone here' || norm === 'anyone' || norm === 'room') {
      return { ok: true, audience: 'anyone-here' };
    }
    return {
      ok: false,
      code: 'unsupported-audience',
      message: 'Only "Only me" and "Anyone here" are available; enable Identity to share with verified friends.'
    };
  }

  function parseWirePosition(rawPos) {
    if (Array.isArray(rawPos) && rawPos.length === 3) {
      var ax = Number(rawPos[0]);
      var ay = Number(rawPos[1]);
      var az = Number(rawPos[2]);
      if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(az)) {
        return { x: ax, y: ay, z: az };
      }
      return null;
    }
    if (rawPos && typeof rawPos === 'object') {
      var ox = Number(rawPos.x);
      var oy = Number(rawPos.y);
      var oz = Number(rawPos.z);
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
      var self = this;

      this._nextAudience = 'only-me';
      this._hideRemotePortals = false;
      this._localShared = new Map();       // localPortalId -> portal snapshot
      this._remoteByKey = new Map();       // remoteKey -> { peerId, remoteId, portalId, cached }
      this._dismissedRemoteKeys = new Map(); // remoteKey -> cached remote portal cfg
      this._peerRates = new Map();         // peerId -> number[] (new placement timestamps)
      this._peerMsgRates = new Map();      // peerId -> number[] (total portal msg timestamps)
      this._peerHelloAt = new Map();       // peerId -> last sync sent in response to hello
      this._retryQueue = new Map();        // queueKey -> retry entry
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
        var name = evt && evt.detail && evt.detail.name;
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

      // Best-effort notify peers that our shared portals are gone
      var self = this;
      this._localShared.forEach(function (_snap, localId) {
        self._broadcastRemove(localId, 'removed');
      });
      this._localShared.clear();

      var portals = this._getPortals();
      if (portals) {
        if (typeof portals.setAudienceAdapter === 'function') {
          portals.setAudienceAdapter(null);
        }
        if (typeof portals.setRemotePortalsHidden === 'function') {
          portals.setRemotePortalsHidden(false);
        }
        var remoteKeys = Array.from(this._remoteByKey.keys());
        for (var i = 0; i < remoteKeys.length; i++) {
          portals.removeRemotePortal(remoteKeys[i], 'removed');
        }
      }
      this._remoteByKey.clear();
      this._dismissedRemoteKeys.clear();
      this._peerRates.clear();
      this._peerMsgRates.clear();
      this._peerHelloAt.clear();

      var menu = this._getMenu();
      if (menu && typeof menu.unregisterPanel === 'function') {
        menu.unregisterPanel(MENU_PANEL_ID);
      }
      this._menuRegistered = false;
      this._portalsAttached = false;
    },

    // --- Public API ---

    getNextAudience: function () {
      return this._nextAudience;
    },

    setNextAudience: function (audience) {
      var check = normalizeNextAudience(audience);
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
      var nextHidden = Boolean(hidden);
      this._hideRemotePortals = nextHidden;
      var portals = this._getPortals();
      if (portals && typeof portals.setRemotePortalsHidden === 'function') {
        portals.setRemotePortalsHidden(nextHidden);
      }
      this._refreshMenu();
      this._emitChange();
      return this._hideRemotePortals;
    },

    getLocalSharedPortals: function () {
      var now = Date.now();
      var list = [];
      var expired = [];
      this._localShared.forEach(function (snap, id) {
        if (snap.expiresAt <= now) {
          expired.push(id);
        } else {
          list.push(snap);
        }
      });
      for (var i = 0; i < expired.length; i++) {
        this._localShared.delete(expired[i]);
      }
      return list;
    },

    getRemotePortals: function () {
      var portals = this._getPortals();
      if (portals && typeof portals.getRemotePortals === 'function') {
        return portals.getRemotePortals();
      }
      return [];
    },

    dismissMySharedPortals: function () {
      var portals = this._getPortals();
      var ids = Array.from(this._localShared.keys());
      var count = 0;
      for (var i = 0; i < ids.length; i++) {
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
      var cleared = this._dismissedRemoteKeys.size;
      if (cleared === 0) return 0;
      var cachedEntries = Array.from(this._dismissedRemoteKeys.entries());
      this._dismissedRemoteKeys.clear();

      var room = this._getRoom();
      var portals = this._getPortals();
      var now = Date.now();
      for (var i = 0; i < cachedEntries.length; i++) {
        var key = cachedEntries[i][0];
        var cached = cachedEntries[i][1];
        if (!cached || !portals || typeof portals.upsertRemotePortal !== 'function') continue;
        if (room && this._isPeerBlocked(room, cached.ownerId)) continue;
        if (cached.audience === 'friends' && !verifiedFriend(cached.ownerId)) continue;
        var remSec = (cached.expiresAt - now) / 1000;
        if (remSec <= 1) continue;
        var res = portals.upsertRemotePortal({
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
            cached: cached
          });
        }
      }

      if (room) {
        var peers = this._getEligiblePeers(room);
        for (var j = 0; j < peers.length; j++) {
          this._sendHello(peers[j]);
        }
      }
      this._refreshMenu();
      return cleared;
    },

    getState: function () {
      var room = this._getRoom();
      var peers = room ? this._getEligiblePeers(room) : [];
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

    // --- Component & Menu wiring ---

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
      var room = window.AWorldsRoom;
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
      } catch (err) {
        return false;
      }
    },

    _getEligiblePeers: function (room) {
      if (!room) return [];
      var raw = [];
      try {
        raw = room.peers();
      } catch (err) {
        raw = [];
      }
      if (!Array.isArray(raw)) return [];
      var localId = '';
      try {
        localId = String(room.localId() || '');
      } catch (err) {
        localId = '';
      }
      var list = [];
      for (var i = 0; i < raw.length; i++) {
        var pid = raw[i];
        if (typeof pid !== 'string' || !pid || pid === localId) continue;
        if (this._isPeerBlocked(room, pid)) continue;
        list.push(pid);
      }
      return list;
    },

    _attachPortals: function () {
      var portals = this._getPortals();
      if (!portals || typeof portals.setAudienceAdapter !== 'function') return;
      var self = this;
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
      var wasAttached = this._portalsAttached;
      this._portalsAttached = true;
      if (!wasAttached && this._remoteByKey.size === 0 && this._getRoom()) {
        var peers = this._getEligiblePeers(this._getRoom());
        for (var i = 0; i < peers.length; i++) {
          this._sendHello(peers[i]);
        }
      }
    },

    chooseAudience: function (destination) {
      var menu = this._getMenu();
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
      var self = this;
      var dest = this._destination;
      var last = this._lastAudience;
      try { last = window.localStorage.getItem('aw.portal.lastAudience') || last; } catch (_) {}
      if (!this._available(last)) last = 'only-me';
      function choice(value, label) {
        return {
          type: 'button', id: 'audience-' + value,
          label: (value === last ? '●  ' : '○  ') + label,
          disabled: !self._available(value),
          onClick: function () {
            if (self._destination !== dest) return;
            var audience = self._available(value) ? value : 'only-me';
            var menu = self._getMenu();
            menu.selectPanel('saved-sites');
            menu.close();
            var preview = self._getPortals().startPlacement({
              url: dest.url, title: dest.title, audience: audience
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
      var menu = this._getMenu();
      if (!menu || typeof menu.registerPanel !== 'function') return;
      var self = this;
      menu.registerPanel({
        id: MENU_PANEL_ID,
        title: 'Portals',
        order: 20,
        getItems: function () {
          var st = self.getState();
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
      var menu = this._getMenu();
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

    // --- Local portal lifecycle ---

    _handlePortalPlaced: function (detail) {
      if (this._rememberOnConfirm && detail && !detail.isRemote) {
        this._lastAudience = detail.audience;
        this._rememberOnConfirm = false;
        try { window.localStorage.setItem('aw.portal.lastAudience', detail.audience); } catch (_) {}
      }
      // Programmatic placements still default to private.
      this._resetNextAudience();

      if (!detail || detail.isRemote) return;
      // Strict opt-in: NEVER broadcast Only me portals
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
          var prev = this._remoteByKey.get(detail.remoteKey);
          this._remoteByKey.delete(detail.remoteKey);
          if (detail.reason === 'user') {
            this._dismissedRemoteKeys.set(detail.remoteKey, prev ? prev.cached : null);
          }
        }
        this._refreshMenu();
        return;
      }

      // Only broadcast removals for portals that were actually shared
      if (detail.id && this._localShared.has(detail.id)) {
        this._broadcastRemove(detail.id, detail.reason || 'user');
        this._localShared.delete(detail.id);
        this._refreshMenu();
      }
    },

    // --- Room lifecycle ---

    _handleRoomReady: function () {
      var room = this._getRoom();
      if (!room) return;
      var peers = this._getEligiblePeers(room);
      for (var i = 0; i < peers.length; i++) {
        this._sendHello(peers[i]);
        this._sendSyncToPeer(peers[i]);
      }
      this._refreshMenu();
    },

    _handlePeerJoin: function (detail) {
      var peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      var room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return;
      this._sendHello(peerId);
      this._sendSyncToPeer(peerId);
      this._refreshMenu();
    },

    _handlePeerChannelOpen: function (detail) {
      var peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      var room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return;
      this._processRetries(true);
      this._sendHello(peerId);
      this._sendSyncToPeer(peerId);
    },

    _handlePeerLeave: function (detail) {
      var peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      this._removePortalsFromPeer(peerId, 'peer-left');
      this._purgePeerState(peerId, true);
      this._refreshMenu();
    },

    _handlePeerBlock: function (detail) {
      var peerId = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!peerId) return;
      var blocked = Boolean(detail && detail.blocked);
      if (blocked) {
        this._removePortalsFromPeer(peerId, 'peer-blocked');
        this._purgePeerState(peerId, false);
      } else {
        var room = this._getRoom();
        if (room && this._getEligiblePeers(room).indexOf(peerId) !== -1) {
          this._sendHello(peerId);
          this._sendSyncToPeer(peerId);
        }
      }
      this._refreshMenu();
    },

    _removePortalsFromPeer: function (peerId, reason) {
      var portals = this._getPortals();
      var toRemove = [];
      this._remoteByKey.forEach(function (entry, key) {
        if (entry.peerId === peerId) {
          toRemove.push(key);
        }
      });
      for (var i = 0; i < toRemove.length; i++) {
        var key = toRemove[i];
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

      var dropQueue = [];
      this._retryQueue.forEach(function (entry, qKey) {
        if (entry.peerId === peerId) dropQueue.push(qKey);
      });
      for (var i = 0; i < dropQueue.length; i++) {
        this._retryQueue.delete(dropQueue[i]);
      }

      if (clearDismissals) {
        var prefix = peerId + ':';
        var dropKeys = [];
        this._dismissedRemoteKeys.forEach(function (_val, rk) {
          if (rk.indexOf(prefix) === 0) dropKeys.push(rk);
        });
        for (var j = 0; j < dropKeys.length; j++) {
          this._dismissedRemoteKeys.delete(dropKeys[j]);
        }
      }
    },

    // --- Outbound messaging ---

    _resolveOwnerLabel: function (room) {
      var configured = sanitizeShortString(this.data.ownerLabel, MAX_OWNER_LABEL_LENGTH);
      if (configured) return configured;
      if (room && typeof room.localId === 'function') {
        try {
          var lid = sanitizeShortString(String(room.localId() || ''), 12);
          if (lid) return lid;
        } catch (err) {
          // fallback below
        }
      }
      return 'Visitor';
    },

    _updateFriends: function () {
      var portals = this._getPortals();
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
      var room = this._getRoom();
      this._getEligiblePeers(room).forEach(id => {
        if (verifiedFriend(id)) this._sendSyncToPeer(id);
        else this._localShared.forEach(snap => {
          if (snap.audience === 'friends' && snap.recipients && snap.recipients.delete(id)) {
            this._sendToPeer(id, {v: PROTOCOL_VERSION, t:'remove', id:snap.id},
              {queueKey:id+':portal:'+snap.id, type:'remove', portalId:snap.id});
          }
        });
      });
      this._refreshMenu();
    },

    _serializePortalForWire: function (snap, now, room, peerId) {
      // Filter BEFORE serialization, including sync and every queued retry.
      if (snap.audience === 'friends') {
        if (!verifiedFriend(peerId)) return null;
        if (!snap.recipients) snap.recipients = new Set();
        snap.recipients.add(peerId);
      } else if (snap.audience !== 'anyone-here') return null;
      var ttlMs = Math.floor(snap.expiresAt - now);
      if (!Number.isFinite(ttlMs) || ttlMs <= 1000) return null;
      return {
        id: snap.id,
        audience: snap.audience,
        url: snap.url,
        title: snap.title,
        owner: this._resolveOwnerLabel(room),
        position: [round4(snap.position.x), round4(snap.position.y), round4(snap.position.z)],
        rotationY: round4(snap.rotationY),
        ttlMs: ttlMs
      };
    },

    _broadcastUpsert: function (localId) {
      var room = this._getRoom();
      if (!room) return;
      var snap = this._localShared.get(localId);
      if (!snap) return;
      var peers = this._getEligiblePeers(room);
      for (var i = 0; i < peers.length; i++) {
        var wire = this._serializePortalForWire(snap, Date.now(), room, peers[i]);
        if (!wire) continue;
        var payload = { v: PROTOCOL_VERSION, t: 'upsert', portal: wire };
        this._sendToPeer(peers[i], payload, {
          queueKey: peers[i] + ':portal:' + localId,
          type: 'upsert',
          portalId: localId
        });
      }
    },

    _broadcastRemove: function (localId, reason) {
      var room = this._getRoom();
      if (!room) return;
      var payload = {
        v: PROTOCOL_VERSION,
        t: 'remove',
        id: localId,
        reason: sanitizeShortString(reason || 'user', 24) || 'user'
      };
      var peers = this._getEligiblePeers(room);
      for (var i = 0; i < peers.length; i++) {
        var snap = this._localShared.get(localId);
        if (!snap || (snap.audience === 'friends' && !snap.recipients?.has(peers[i]))) continue;
        this._sendToPeer(peers[i], payload, {
          queueKey: peers[i] + ':portal:' + localId,
          type: 'remove',
          portalId: localId
        });
      }
    },

    _sendHello: function (peerId) {
      var payload = { v: PROTOCOL_VERSION, t: 'hello' };
      this._sendToPeer(peerId, payload, {
        queueKey: peerId + ':hello',
        type: 'hello',
        portalId: null
      });
    },

    _sendSyncToPeer: function (peerId) {
      var room = this._getRoom();
      if (!room) return;
      var active = this.getLocalSharedPortals();
      if (active.length === 0) return;

      var now = Date.now();
      var chunks = [];
      var current = [];
      for (var i = 0; i < active.length; i++) {
        var wire = this._serializePortalForWire(active[i], now, room, peerId);
        if (!wire) continue;
        var candidate = current.concat([wire]);
        var candidateJson = JSON.stringify({ v: PROTOCOL_VERSION, t: 'sync', portals: candidate });
        if (utf8ByteLength(candidateJson) > this.data.maxMessageBytes && current.length > 0) {
          chunks.push(current);
          current = [wire];
        } else if (utf8ByteLength(candidateJson) <= this.data.maxMessageBytes) {
          current = candidate;
        }
      }
      if (current.length > 0) chunks.push(current);

      var allSent = chunks.length > 0;
      for (var c = 0; c < chunks.length; c++) {
        var payload = { v: PROTOCOL_VERSION, t: 'sync', portals: chunks[c] };
        var ok = this._sendToPeer(peerId, payload, {
          queueKey: peerId + ':sync:' + c,
          type: 'sync',
          portalId: null
        });
        if (!ok) allSent = false;
      }
      return allSent;
    },

    _sendToPeer: function (peerId, payload, meta) {
      var room = this._getRoom();
      if (!room || this._isPeerBlocked(room, peerId)) return false;

      var serialized;
      try {
        serialized = JSON.stringify(payload);
      } catch (err) {
        return false;
      }
      if (utf8ByteLength(serialized) > this.data.maxMessageBytes) {
        return false;
      }

      var ok = false;
      try {
        ok = Boolean(room.send(peerId, 'portal', payload));
      } catch (err) {
        ok = false;
      }

      if (ok) {
        if (meta && meta.queueKey) {
          this._retryQueue.delete(meta.queueKey);
        }
        return true;
      }

      // Backpressure or transient channel not open: queue bounded retry
      if (meta && meta.queueKey && this.data.maxRetries > 0) {
        var existing = this._retryQueue.get(meta.queueKey);
        var attempts = existing ? existing.attempts : 0;
        if (attempts < this.data.maxRetries) {
          this._retryQueue.set(meta.queueKey, {
            peerId: peerId,
            type: meta.type,
            portalId: meta.portalId || null,
            payload: payload,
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
      var self = this;
      this._retryTimer = setTimeout(function () {
        self._retryTimer = null;
        self._processRetries(false);
      }, Math.max(20, this.data.retryDelayMs));
    },

    _processRetries: function (forceAll) {
      if (this._retryQueue.size === 0) return;
      var room = this._getRoom();
      if (!room) {
        this._retryQueue.clear();
        return;
      }

      var eligible = new Set(this._getEligiblePeers(room));
      var now = Date.now();
      var entries = Array.from(this._retryQueue.entries());

      for (var i = 0; i < entries.length; i++) {
        var qKey = entries[i][0];
        var entry = entries[i][1];
        if (!forceAll && entry.dueAt > now) continue;

        if (!eligible.has(entry.peerId)) {
          this._retryQueue.delete(qKey);
          continue;
        }

        // Refresh time-sensitive payloads before retrying
        var payload = entry.payload;
        if (entry.type === 'upsert') {
          var snap = this._localShared.get(entry.portalId);
          if (!snap) {
            this._retryQueue.delete(qKey);
            continue;
          }
          var wire = this._serializePortalForWire(snap, now, room, entry.peerId);
          if (!wire) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'upsert', portal: wire };
        } else if (entry.type === 'sync') {
          var active = this.getLocalSharedPortals();
          if (active.length === 0) {
            this._retryQueue.delete(qKey);
            continue;
          }
          var list = [];
          for (var j = 0; j < active.length; j++) {
            var w = this._serializePortalForWire(active[j], now, room, entry.peerId);
            if (w) list.push(w);
          }
          if (list.length === 0) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'sync', portals: list };
        }

        var serialized;
        try {
          serialized = JSON.stringify(payload);
        } catch (err) {
          this._retryQueue.delete(qKey);
          continue;
        }
        if (utf8ByteLength(serialized) > this.data.maxMessageBytes) {
          this._retryQueue.delete(qKey);
          continue;
        }

        var sent = false;
        try {
          sent = Boolean(room.send(entry.peerId, 'portal', payload));
        } catch (err) {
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

    // --- Inbound messaging & validation ---

    _checkInboundMessageRate: function (peerId, now) {
      var windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      var maxMsgs = Math.max(6, this.data.rateLimitCount * 6);
      var list = this._peerMsgRates.get(peerId) || [];
      var cutoff = now - windowMs;
      var pruned = [];
      for (var i = 0; i < list.length; i++) {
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
      var windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      var list = this._peerRates.get(peerId) || [];
      var cutoff = now - windowMs;
      var pruned = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] > cutoff) pruned.push(list[i]);
      }
      this._peerRates.set(peerId, pruned);
      return pruned.length < this.data.rateLimitCount;
    },

    _recordNewPlacementFromPeer: function (peerId, now) {
      var list = this._peerRates.get(peerId) || [];
      list.push(now);
      this._peerRates.set(peerId, list);
    },

    _countRemotePortalsForPeer: function (peerId) {
      var count = 0;
      this._remoteByKey.forEach(function (entry) {
        if (entry.peerId === peerId) count++;
      });
      return count;
    },

    _handlePeerMessage: function (detail) {
      if (!detail || detail.kind !== 'portal') return;
      var peerId = typeof detail.id === 'string' ? detail.id.trim() : '';
      if (!peerId) return;

      var room = this._getRoom();
      if (room) {
        if (this._isPeerBlocked(room, peerId)) return;
        try {
          if (room.localId() === peerId) return;
        } catch (err) {
          // ignore
        }
      }

      var data = detail.data;
      if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION || typeof data.t !== 'string') {
        return;
      }

      var now = Date.now();
      if (!this._checkInboundMessageRate(peerId, now)) return;

      if (data.t === 'upsert') {
        this._applyRemotePortalPayload(peerId, data.portal, now);
      } else if (data.t === 'sync') {
        if (!Array.isArray(data.portals)) return;
        var limit = Math.min(data.portals.length, MAX_SYNC_ITEMS);
        for (var i = 0; i < limit; i++) {
          this._applyRemotePortalPayload(peerId, data.portals[i], now);
        }
      } else if (data.t === 'remove') {
        var remoteId = sanitizeShortString(data.id, MAX_PORTAL_ID_LENGTH);
        if (!remoteId) return;
        var key = peerId + ':' + remoteId;
        this._dismissedRemoteKeys.delete(key);
        if (this._remoteByKey.has(key)) {
          this._remoteByKey.delete(key);
          var portals = this._getPortals();
          if (portals && typeof portals.removeRemotePortal === 'function') {
            portals.removeRemotePortal(key, 'peer-removed');
          }
          this._refreshMenu();
        }
      } else if (data.t === 'hello') {
        if (this.getLocalSharedPortals().length === 0) return;
        var lastHello = this._peerHelloAt.get(peerId) || 0;
        if (now - lastHello < this.data.helloCooldownMs) return;
        if (this._sendSyncToPeer(peerId)) {
          this._peerHelloAt.set(peerId, now);
        }
      }
    },

    _applyRemotePortalPayload: function (peerId, rawPortal, now) {
      var portals = this._getPortals();
      if (!portals || typeof portals.upsertRemotePortal !== 'function') return false;
      if (!rawPortal || typeof rawPortal !== 'object') return false;

      var audience = rawPortal.audience === undefined ? 'anyone-here' : rawPortal.audience;
      if (audience !== 'anyone-here' && !(audience === 'friends' && verifiedFriend(peerId))) return false;
      var remoteId = sanitizeShortString(rawPortal.id, MAX_PORTAL_ID_LENGTH);
      if (!remoteId) return false;
      var remoteKey = peerId + ':' + remoteId;

      // Respect local per-portal hide/dismissal
      if (this._dismissedRemoteKeys.has(remoteKey)) {
        return false;
      }

      var pos = parseWirePosition(rawPortal.position);
      if (!pos) return false;

      var rotY = Number(rawPortal.rotationY);
      if (!Number.isFinite(rotY)) return false;

      var ttlMs = Number(rawPortal.ttlMs);
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
      var ttlSec = Math.min(this.data.maxRemoteTtl, Math.max(1, ttlMs / 1000));

      var isExisting = this._remoteByKey.has(remoteKey);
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

      var ownerLabel = sanitizeShortString(rawPortal.owner, MAX_OWNER_LABEL_LENGTH) || peerId.slice(0, 12);

      var res = portals.upsertRemotePortal({
        audience: audience,
        ownerId: peerId,
        ownerLabel: ownerLabel,
        remoteId: remoteId,
        remoteKey: remoteKey,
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
        peerId: peerId,
        remoteId: remoteId,
        portalId: res.portal.id,
        cached: {
          audience: audience,
          ownerId: peerId,
          ownerLabel: ownerLabel,
          remoteId: remoteId,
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
