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
  const MAX_PORTAL_ID_LENGTH = 64;
  const MAX_OWNER_LABEL_LENGTH = 32;
  const MAX_SYNC_ITEMS = 24;
  const SHOW_PORTALS_STORAGE_KEY = 'aw.portal.showPortals';
  const LAST_AUDIENCE_STORAGE_KEY = 'aw.portal.lastAudience';

  function round4(n) {
    return Math.round(n * 10000) / 10000;
  }

  function sanitizeShortString(raw, maxLen) {
    if (typeof raw !== 'string') return '';
    let cleaned = raw
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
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
      return (
        !!window.AWorldsIdentity &&
        typeof window.AWorldsIdentity.isFriend === 'function' &&
        window.AWorldsIdentity.getLocal().active === true
      );
    } catch (_) {
      return false;
    }
  }

  function verifiedFriend(id) {
    try {
      return !!hasIdentity() && window.AWorldsIdentity.isFriend(id) === true;
    } catch (_) {
      return false;
    }
  }

  function normalizeNextAudience(raw) {
    if (raw === 'friends' && hasIdentity()) return { ok: true, audience: 'friends' };
    if (raw === undefined || raw === null || raw === '') {
      return { ok: true, audience: 'only-me' };
    }
    const norm = String(raw).trim().toLowerCase();
    if (norm === 'only-me' || norm === 'only_me' || norm === 'only me' || norm === 'private') {
      return { ok: true, audience: 'only-me' };
    }
    if (
      norm === 'anyone-here' ||
      norm === 'anyone_here' ||
      norm === 'anyone here' ||
      norm === 'anyone' ||
      norm === 'room'
    ) {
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

  function readClientPreferences() {
    try {
      if (window.AWorldsClient && typeof window.AWorldsClient.getState === 'function') {
        const st = window.AWorldsClient.getState();
        if (st && st.trusted && st.selection && st.selection.preferences) {
          return st.selection.preferences;
        }
      }
    } catch (_) {}
    return null;
  }

  function persistClientPreference(patch) {
    try {
      if (
        window.AWorldsClient &&
        typeof window.AWorldsClient.isTrusted === 'function' &&
        window.AWorldsClient.isTrusted() &&
        typeof window.AWorldsClient.updatePreferences === 'function'
      ) {
        const res = window.AWorldsClient.updatePreferences(patch);
        if (res && typeof res.catch === 'function') {
          res.catch(function () {});
        }
        return true;
      }
    } catch (_) {}
    return false;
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
      this._lastAudience = 'only-me';
      this._rememberOnConfirm = false;
      this._destination = null;
      this._showPortals = this._readInitialShowPortals();
      this._hideRemotePortals = !this._showPortals;
      this._localShared = new Map();
      this._remoteByKey = new Map();
      this._dismissedRemoteKeys = new Map();
      this._removedKeys = new Map();
      this._peerRates = new Map();
      this._peerMsgRates = new Map();
      this._peerHelloAt = new Map();
      this._retryQueue = new Map();
      this._retryTimer = null;
      this._portalsAttached = false;

      this._onFriendsChange = function () {
        self._updateFriends();
      };
      this._onClientChange = function (evt) {
        self._handleClientChange(evt && evt.detail);
      };
      this._onRoomReady = function () {
        self._handleRoomReady();
      };
      this._onRelaySnapshot = function (evt) {
        self._handleRelaySnapshot(evt && evt.detail);
      };
      this._onRelayRemove = function (evt) {
        self._handleRelayRemove(evt && evt.detail);
      };
      this._onPeerJoin = function (evt) {
        self._handlePeerJoin(evt && evt.detail);
      };
      this._onPeerChannelOpen = function (evt) {
        self._handlePeerChannelOpen(evt && evt.detail);
      };
      this._onPeerLeave = function (evt) {
        self._handlePeerLeave(evt && evt.detail);
      };
      this._onPeerBlock = function (evt) {
        self._handlePeerBlock(evt && evt.detail);
      };
      this._onPeerMessage = function (evt) {
        self._handlePeerMessage(evt && evt.detail);
      };
      this._onPortalPlaced = function (evt) {
        self._handlePortalPlaced(evt && evt.detail);
      };
      this._onPortalUpdated = function (evt) {
        self._handlePortalUpdated(evt && evt.detail);
      };
      this._onPortalCancel = function () {
        self._rememberOnConfirm = false;
        self._resetNextAudience();
      };
      this._onMenuClosed = function (evt) {
        if (!evt.detail?.open) self._destination = null;
      };
      this._onPortalDismissed = function (evt) {
        self._handlePortalDismissed(evt && evt.detail);
      };
      this._onComponentInitialized = function (evt) {
        const name = evt && evt.detail && evt.detail.name;
        if (name === 'aw-portals') self._attachPortals();
      };
      this._onLoaded = function () {
        self._attachPortals();
      };

      this.el.addEventListener('aw-room-ready', this._onRoomReady);
      this.el.addEventListener('aw-room-portals-snapshot', this._onRelaySnapshot);
      this.el.addEventListener('aw-room-portal-remove', this._onRelayRemove);
      this.el.addEventListener('aw-client-change', this._onClientChange);
      this.el.addEventListener('aw-friends-change', this._onFriendsChange);
      this.el.addEventListener('aw-identity-change', this._onFriendsChange);
      this.el.addEventListener('aw-peer-join', this._onPeerJoin);
      this.el.addEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
      this.el.addEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.addEventListener('aw-peer-block', this._onPeerBlock);
      this.el.addEventListener('aw-peer-message', this._onPeerMessage);
      this.el.addEventListener('aw-menu-change', this._onMenuClosed);
      this.el.addEventListener('aw-portal-placed', this._onPortalPlaced);
      this.el.addEventListener('aw-portal-updated', this._onPortalUpdated);
      this.el.addEventListener('aw-portal-placement-cancel', this._onPortalCancel);
      this.el.addEventListener('aw-portal-dismissed', this._onPortalDismissed);
      this.el.addEventListener('componentinitialized', this._onComponentInitialized);
      this.el.addEventListener('loaded', this._onLoaded);

      this._attachPortals();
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
      this.el.removeEventListener('aw-room-portals-snapshot', this._onRelaySnapshot);
      this.el.removeEventListener('aw-room-portal-remove', this._onRelayRemove);
      this.el.removeEventListener('aw-client-change', this._onClientChange);
      this.el.removeEventListener('aw-friends-change', this._onFriendsChange);
      this.el.removeEventListener('aw-identity-change', this._onFriendsChange);
      this.el.removeEventListener('aw-peer-join', this._onPeerJoin);
      this.el.removeEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
      this.el.removeEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.removeEventListener('aw-peer-block', this._onPeerBlock);
      this.el.removeEventListener('aw-peer-message', this._onPeerMessage);
      this.el.removeEventListener('aw-menu-change', this._onMenuClosed);
      this.el.removeEventListener('aw-portal-placed', this._onPortalPlaced);
      this.el.removeEventListener('aw-portal-updated', this._onPortalUpdated);
      this.el.removeEventListener('aw-portal-placement-cancel', this._onPortalCancel);
      this.el.removeEventListener('aw-portal-dismissed', this._onPortalDismissed);
      this.el.removeEventListener('componentinitialized', this._onComponentInitialized);
      this.el.removeEventListener('loaded', this._onLoaded);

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
      this._removedKeys.clear();
      this._peerRates.clear();
      this._peerMsgRates.clear();
      this._peerHelloAt.clear();
      this._portalsAttached = false;
    },

    _readInitialShowPortals: function () {
      const prefs = readClientPreferences();
      if (prefs && typeof prefs.showPortals === 'boolean') {
        return prefs.showPortals;
      }
      try {
        const stored = window.localStorage.getItem(SHOW_PORTALS_STORAGE_KEY);
        if (stored === 'false') return false;
        if (stored === 'true') return true;
      } catch (_) {}
      return true;
    },

    _handleClientChange: function (detail) {
      const prefs =
        detail && detail.trusted && detail.selection && detail.selection.preferences
          ? detail.selection.preferences
          : readClientPreferences();
      if (!prefs) return;
      if (typeof prefs.showPortals === 'boolean' && prefs.showPortals !== this._showPortals) {
        this._applyShowPortals(prefs.showPortals, false);
      }
      if (typeof prefs.portalAudience === 'string') {
        this._lastAudience = prefs.portalAudience;
      }
    },

    _applyShowPortals: function (show, persist) {
      const nextShow = Boolean(show);
      this._showPortals = nextShow;
      this._hideRemotePortals = !nextShow;
      const portals = this._getPortals();
      if (portals && typeof portals.setRemotePortalsHidden === 'function') {
        portals.setRemotePortalsHidden(!nextShow);
      }
      if (persist) {
        persistClientPreference({ showPortals: nextShow });
        try {
          window.localStorage.setItem(SHOW_PORTALS_STORAGE_KEY, nextShow ? 'true' : 'false');
        } catch (_) {}
      }
      this._refreshMenu();
      this._emitChange();
      return this._showPortals;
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

    applyClientPreferences: function (prefs) {
      if (!prefs || typeof prefs !== 'object') return false;
      if (typeof prefs.showPortals === 'boolean' && prefs.showPortals !== this._showPortals) {
        this._applyShowPortals(prefs.showPortals, false);
      }
      if (typeof prefs.portalAudience === 'string') {
        this._lastAudience = prefs.portalAudience;
      }
      return true;
    },

    getShowPortals: function () {
      return Boolean(this._showPortals);
    },

    setShowPortals: function (show) {
      const nextShow = Boolean(show);
      if (nextShow === this._showPortals) return this._showPortals;
      return this._applyShowPortals(nextShow, true);
    },

    getHideRemotePortals: function () {
      return !this.getShowPortals();
    },

    setHideRemotePortals: function (hidden) {
      this.setShowPortals(!hidden);
      return !this.getShowPortals();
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

    getActiveRoomPortals: function () {
      const now = Date.now();
      this._pruneExpiredState(now);
      const list = [];
      const self = this;
      this._remoteByKey.forEach(function (entry, key) {
        if (!entry || !entry.cached || entry.cached.audience !== 'anyone-here') return;
        if (entry.cached.expiresAt <= now) return;
        if (self._removedKeys.has(key)) return;
        list.push(entry);
      });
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
          const snap = this._localShared.get(ids[i]);
          this._broadcastRemove(ids[i], 'user');
          if (snap) {
            this._recordTombstone(this._localPortalKey(snap), snap.expiresAt);
            if (snap.audience === 'anyone-here') this._removeFromRelay(snap);
          }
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
      this._pruneExpiredState(now);
      for (let i = 0; i < cachedEntries.length; i++) {
        const key = cachedEntries[i][0];
        const cached = cachedEntries[i][1];
        if (!cached || !portals || typeof portals.upsertRemotePortal !== 'function') continue;
        if (this._removedKeys.has(key)) continue;
        if (room && this._isPeerBlocked(room, cached.ownerId)) continue;
        if (cached.audience === 'friends' && !hasIdentity()) continue;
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
            originPeerId: cached.ownerId,
            portalKey: key,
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
        showPortals: this._showPortals,
        hideRemotePortals: !this._showPortals,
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
      return this.el && this.el.components && this.el.components['aw-menu'] ? this.el.components['aw-menu'] : null;
    },

    _getRoom: function () {
      if (typeof window === 'undefined' || !window.AWorldsRoom) return null;
      const room = window.AWorldsRoom;
      if (typeof room.peers !== 'function' || typeof room.localId !== 'function' || typeof room.send !== 'function') {
        return null;
      }
      return room;
    },

    _getLocalId: function (room) {
      const activeRoom = room || this._getRoom();
      if (!activeRoom || typeof activeRoom.localId !== 'function') return '';
      try {
        return sanitizeShortString(String(activeRoom.localId() || ''), MAX_PORTAL_ID_LENGTH);
      } catch {
        return '';
      }
    },

    _localPortalKey: function (snap, room) {
      if (snap && snap.portalKey) return snap.portalKey;
      const ownerId = (snap && snap.ownerId) || this._getLocalId(room);
      const id = snap ? snap.id : '';
      return ownerId && id ? ownerId + ':' + id : id;
    },

    _isPeerBlocked: function (room, peerId) {
      if (!room || !peerId || typeof room.isBlocked !== 'function') return false;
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
      const localId = this._getLocalId(room);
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
        canConfirm: function (audience) {
          return !self._rememberOnConfirm || self._available(audience);
        },
        allowFriends: !!hasIdentity(),
        resolveDefaultAudience: function () {
          return self._nextAudience;
        }
      });
      if (typeof portals.setRemotePortalsHidden === 'function') {
        portals.setRemotePortalsHidden(!this._showPortals);
      }
      const wasAttached = this._portalsAttached;
      this._portalsAttached = true;
      const room = this._getRoom();
      if (!wasAttached && room) {
        this._ingestRoomSnapshot(room);
        if (this._remoteByKey.size === 0) {
          const peers = this._getEligiblePeers(room);
          for (let i = 0; i < peers.length; i++) {
            this._sendHello(peers[i]);
          }
        }
      }
    },

    _resolveRememberedAudience: function () {
      let last = this._lastAudience;
      const prefs = readClientPreferences();
      if (prefs && typeof prefs.portalAudience === 'string') {
        last = prefs.portalAudience;
      } else {
        try {
          last = window.localStorage.getItem(LAST_AUDIENCE_STORAGE_KEY) || last;
        } catch (_) {}
      }
      if (!this._available(last)) last = 'only-me';
      return last;
    },

    _rememberAudience: function (audience) {
      if (audience !== 'only-me' && audience !== 'friends' && audience !== 'anyone-here') return;
      this._lastAudience = audience;
      persistClientPreference({ portalAudience: audience });
      try {
        window.localStorage.setItem(LAST_AUDIENCE_STORAGE_KEY, audience);
      } catch (_) {}
    },

    chooseAudience: function (destination) {
      if (!destination || !destination.url) return false;
      const menu = this._getMenu();
      const portals = this._getPortals();
      if (!portals || typeof portals.startPlacement !== 'function') return false;

      let selectedAudience = this._resolveRememberedAudience();

      if (!menu || !menu.isOpen || typeof menu.openModal !== 'function') {
        if (menu && menu.isOpen && typeof menu.close === 'function') {
          menu.close();
        }
        const preview = portals.startPlacement({
          url: destination.url,
          title: destination.title,
          audience: selectedAudience
        });
        this._rememberOnConfirm = Boolean(preview && preview.ok);
        return true;
      }

      const self = this;
      this._destination = destination;
      let subtitle;
      try {
        subtitle = new URL(destination.url).host;
      } catch {
        subtitle = destination.title || '';
      }

      menu.openModal({
        id: 'portal-audience',
        title: 'Place portal',
        subtitle,
        getItems: function () {
          return [
            {
              type: 'radio',
              id: 'portal-audience-radio',
              label: 'Who can see this portal?',
              value: selectedAudience,
              options: [
                { value: 'only-me', label: 'Only me' },
                { value: 'friends', label: 'Friends', disabled: !self._available('friends') },
                { value: 'anyone-here', label: 'Anyone here', disabled: !self._available('anyone-here') }
              ],
              onChange: function (val) {
                if (self._available(val)) {
                  selectedAudience = val;
                  menu.refresh();
                }
              }
            }
          ];
        },
        getActions: function () {
          return [
            {
              id: 'cancel',
              label: 'Cancel',
              variant: 'secondary',
              onClick: function () {
                self._destination = null;
                menu.closeModal();
              }
            },
            {
              id: 'place',
              label: 'Place',
              variant: 'primary',
              onClick: function () {
                if (self._destination !== destination) return;
                const audience = self._available(selectedAudience) ? selectedAudience : 'only-me';
                self._destination = null;
                self._rememberAudience(audience);
                menu.closeModal();
                menu.close();
                const preview = portals.startPlacement({
                  url: destination.url,
                  title: destination.title,
                  audience
                });
                self._rememberOnConfirm = Boolean(preview && preview.ok);
              }
            }
          ];
        },
        onClose: function () {
          self._destination = null;
        }
      });
      return true;
    },

    _available: function (audience) {
      if (audience === 'only-me') return true;
      return (
        Boolean(this._getRoom()?.localId()) && (audience === 'anyone-here' || (audience === 'friends' && hasIdentity()))
      );
    },

    _refreshMenu: function () {
      const menu = this._getMenu();
      if (menu && typeof menu.refresh === 'function') {
        menu.refresh();
      }
    },

    _emitChange: function () {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') return;
      this.el.dispatchEvent(
        new CustomEvent('aw-shared-portals-change', {
          bubbles: true,
          detail: this.getState()
        })
      );
    },

    _resetNextAudience: function () {
      if (this._nextAudience !== 'only-me') {
        this._nextAudience = 'only-me';
        this._refreshMenu();
        this._emitChange();
      }
    },

    _pruneExpiredState: function (now) {
      const expiredTombstones = [];
      this._removedKeys.forEach(function (expiresAt, key) {
        if (expiresAt <= now) expiredTombstones.push(key);
      });
      for (let i = 0; i < expiredTombstones.length; i++) {
        this._removedKeys.delete(expiredTombstones[i]);
      }

      const expiredRemote = [];
      this._remoteByKey.forEach(function (entry, key) {
        if (!entry || !entry.cached || entry.cached.expiresAt <= now) {
          expiredRemote.push(key);
        }
      });
      for (let j = 0; j < expiredRemote.length; j++) {
        this._remoteByKey.delete(expiredRemote[j]);
      }
    },

    _recordTombstone: function (portalKey, expiresAt) {
      if (typeof portalKey !== 'string' || !portalKey) return;
      const now = Date.now();
      const maxExpiry = now + Math.max(1000, this.data.maxRemoteTtl * 1000);
      const target = Number.isFinite(expiresAt) && expiresAt > now ? Math.min(maxExpiry, expiresAt) : maxExpiry;
      this._removedKeys.set(portalKey, target);
    },

    _handlePortalPlaced: function (detail) {
      if (!detail || detail.isStatic) return;
      if (this._rememberOnConfirm && !detail.isRemote) {
        this._rememberOnConfirm = false;
        this._rememberAudience(detail.audience);
      }

      this._resetNextAudience();

      if (!detail || detail.isRemote) return;
      if (detail.audience !== 'anyone-here' && detail.audience !== 'friends') return;
      if (typeof detail.id !== 'string' || !detail.id) return;

      const room = this._getRoom();
      const ownerId = this._getLocalId(room);
      const ownerLabel = this._resolveOwnerLabel(room);
      const portalKey = ownerId ? ownerId + ':' + detail.id : detail.id;

      this._removedKeys.delete(portalKey);
      this._localShared.set(detail.id, {
        id: detail.id,
        portalKey,
        ownerId,
        ownerLabel,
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
        createdAt: detail.createdAt || Date.now(),
        expiresAt: detail.expiresAt
      });

      this._broadcastUpsert(detail.id);
      if (detail.audience === 'anyone-here') {
        this._publishLocalToRelay(detail.id);
      }
      this._refreshMenu();
      this._emitChange();
    },

    _handlePortalUpdated: function (detail) {
      if (!detail || detail.isStatic || detail.isRemote || !detail.id) return;
      const snap = this._localShared.get(detail.id);
      if (!snap) return;
      const nextTitle = sanitizeShortString(detail.title, 64);
      if (!nextTitle || nextTitle === snap.title) return;
      snap.title = nextTitle;
      this._broadcastUpsert(detail.id);
      if (snap.audience === 'anyone-here') {
        this._publishLocalToRelay(detail.id);
      }
    },

    _handlePortalDismissed: function (detail) {
      if (!detail || detail.isStatic) return;

      if (detail.isRemote) {
        if (detail.remoteKey) {
          const prev = this._remoteByKey.get(detail.remoteKey);
          this._remoteByKey.delete(detail.remoteKey);
          if (detail.reason === 'user') {
            this._dismissedRemoteKeys.set(detail.remoteKey, prev ? prev.cached : null);
          }
        }
        this._refreshMenu();
        this._emitChange();
        return;
      }

      if (detail.id && this._localShared.has(detail.id)) {
        const snap = this._localShared.get(detail.id);
        const reason = detail.reason || 'user';
        if (reason === 'user' || reason === 'identity-ended') {
          const key = this._localPortalKey(snap);
          this._recordTombstone(key, snap ? snap.expiresAt : undefined);
          this._broadcastRemove(detail.id, reason);
          if (snap && snap.audience === 'anyone-here') {
            this._removeFromRelay(snap);
          }
        }
        this._localShared.delete(detail.id);
        this._refreshMenu();
        this._emitChange();
      }
    },

    _ingestRoomSnapshot: function (room) {
      if (!room || typeof room.getRoomPortals !== 'function') return;
      let list;
      try {
        list = room.getRoomPortals();
      } catch {
        list = [];
      }
      if (!Array.isArray(list) || list.length === 0) return;
      this._handleRelaySnapshot({ portals: list });
    },

    _handleRelaySnapshot: function (detail) {
      if (!detail || !Array.isArray(detail.portals)) return;
      const now = Date.now();
      const limit = Math.min(detail.portals.length, MAX_SYNC_ITEMS);
      for (let i = 0; i < limit; i++) {
        const raw = detail.portals[i];
        if (!raw || typeof raw !== 'object') continue;
        const ownerId = sanitizeShortString(raw.ownerId, MAX_PORTAL_ID_LENGTH);
        if (!ownerId) continue;
        this._applyRemotePortalPayload(ownerId, raw, now, 'relay');
      }
    },

    _handleRelayRemove: function (detail) {
      if (!detail || typeof detail !== 'object') return;
      const ownerId = sanitizeShortString(detail.ownerId, MAX_PORTAL_ID_LENGTH);
      const remoteId = sanitizeShortString(detail.id, MAX_PORTAL_ID_LENGTH);
      const key =
        sanitizeShortString(detail.portalKey, MAX_PORTAL_ID_LENGTH * 2 + 1) ||
        (ownerId && remoteId ? ownerId + ':' + remoteId : '');
      if (!key) return;
      this._recordTombstone(key, Date.now() + this.data.maxRemoteTtl * 1000);
      this._dismissedRemoteKeys.delete(key);
      if (this._remoteByKey.has(key)) {
        this._remoteByKey.delete(key);
        const portals = this._getPortals();
        if (portals && typeof portals.removeRemotePortal === 'function') {
          portals.removeRemotePortal(key, 'peer-removed');
        }
        this._refreshMenu();
        this._emitChange();
      }
    },

    _publishLocalToRelay: function (localId) {
      const room = this._getRoom();
      if (!room || typeof room.publishPortal !== 'function') return false;
      const snap = this._localShared.get(localId);
      if (!snap || snap.audience !== 'anyone-here') return false;
      const now = Date.now();
      const ownerId = this._getLocalId(room);
      if (ownerId && !snap.ownerId) {
        snap.ownerId = ownerId;
        snap.portalKey = ownerId + ':' + snap.id;
      }
      const wire = this._serializeLocalForWire(snap, now, room, '');
      if (!wire) return false;
      try {
        return Boolean(room.publishPortal(wire));
      } catch {
        return false;
      }
    },

    _removeFromRelay: function (snap) {
      const room = this._getRoom();
      if (!room || typeof room.removePortal !== 'function' || !snap) return false;
      try {
        return Boolean(room.removePortal(this._localPortalKey(snap, room)));
      } catch {
        return false;
      }
    },

    _handleRoomReady: function () {
      const room = this._getRoom();
      if (!room) return;
      const localId = this._getLocalId(room);
      const localActive = this.getLocalSharedPortals();
      for (let k = 0; k < localActive.length; k++) {
        const snap = localActive[k];
        if (localId && !snap.ownerId) {
          snap.ownerId = localId;
          snap.portalKey = localId + ':' + snap.id;
        }
        if (snap.audience === 'anyone-here') {
          this._publishLocalToRelay(snap.id);
        }
      }
      this._ingestRoomSnapshot(room);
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
      this._purgePeerState(peerId, false);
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
        if (entry.originPeerId === peerId || entry.peerId === peerId) {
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
      this._localShared.forEach(function (snap) {
        if (snap.recipients) snap.recipients.delete(peerId);
      });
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

    _resolveOwnerLabel: function () {
      const configured = sanitizeShortString(this.data.ownerLabel, MAX_OWNER_LABEL_LENGTH);
      if (configured) return configured;
      return '';
    },

    _updateFriends: function () {
      const portals = this._getPortals();
      this._attachPortals();
      const identityActive = hasIdentity();
      if (!identityActive) {
        if (this._nextAudience === 'friends') this._resetNextAudience();
        if (portals?.getPlacementState?.()?.audience === 'friends') portals.cancelPlacement('identity-ended');
        this._localShared.forEach(function (snap) {
          if (snap.audience === 'friends') portals?.dismissPortal(snap.id, 'identity-ended');
        });
      }

      const room = this._getRoom();
      const presentPeers = new Set(room ? this._getEligiblePeers(room) : []);
      const self = this;

      this._remoteByKey.forEach(function (entry, key) {
        if (entry.cached.audience !== 'friends') return;
        const ownerId = entry.originPeerId || entry.peerId;
        if (!identityActive || (presentPeers.has(ownerId) && !verifiedFriend(ownerId))) {
          portals?.removeRemotePortal(key, 'revoked');
        }
      });

      this._dismissedRemoteKeys.forEach(function (entry, key) {
        if (!entry || entry.audience !== 'friends') return;
        if (!identityActive || (presentPeers.has(entry.ownerId) && !verifiedFriend(entry.ownerId))) {
          self._dismissedRemoteKeys.delete(key);
        }
      });

      this._getEligiblePeers(room).forEach(function (id) {
        if (verifiedFriend(id)) {
          self._sendSyncToPeer(id);
        } else {
          self._localShared.forEach(function (snap) {
            if (snap.audience === 'friends' && snap.recipients && snap.recipients.delete(id)) {
              self._sendToPeer(
                id,
                {
                  v: PROTOCOL_VERSION,
                  t: 'remove',
                  id: snap.id,
                  ownerId: snap.ownerId || self._getLocalId(room),
                  portalKey: self._localPortalKey(snap, room)
                },
                {
                  queueKey: id + ':portal:' + snap.id,
                  type: 'remove',
                  portalId: snap.id
                }
              );
            }
          });
        }
      });
      this._refreshMenu();
    },

    _serializeLocalForWire: function (snap, now, room, peerId) {
      if (snap.audience === 'friends') {
        if (!peerId || !verifiedFriend(peerId)) return null;
        if (!snap.recipients) snap.recipients = new Set();
        snap.recipients.add(peerId);
      } else if (snap.audience !== 'anyone-here') {
        return null;
      }
      const ttlMs = Math.floor(snap.expiresAt - now);
      if (!Number.isFinite(ttlMs) || ttlMs <= 1000) return null;
      const ownerId = snap.ownerId || this._getLocalId(room);
      const portalKey = ownerId ? ownerId + ':' + snap.id : snap.id;
      return {
        id: snap.id,
        ownerId,
        portalKey,
        audience: snap.audience,
        url: snap.url,
        title: snap.title,
        owner: snap.ownerLabel || this._resolveOwnerLabel(room),
        position: [round4(snap.position.x), round4(snap.position.y), round4(snap.position.z)],
        rotationY: round4(snap.rotationY),
        ttlMs,
        createdAt: snap.createdAt || now
      };
    },

    _serializeRemoteForWire: function (entry, now) {
      if (!entry || !entry.cached || entry.cached.audience !== 'anyone-here') return null;
      const c = entry.cached;
      const ttlMs = Math.floor(c.expiresAt - now);
      if (!Number.isFinite(ttlMs) || ttlMs <= 1000) return null;
      const ownerId = entry.originPeerId || c.ownerId;
      const portalKey = entry.portalKey || ownerId + ':' + c.remoteId;
      return {
        id: c.remoteId,
        ownerId,
        portalKey,
        audience: 'anyone-here',
        url: c.url,
        title: c.title,
        owner: c.ownerLabel,
        position: [round4(c.position.x), round4(c.position.y), round4(c.position.z)],
        rotationY: round4(c.rotationY),
        ttlMs,
        createdAt: c.createdAt || now
      };
    },

    _getSyncablePortalsForPeer: function (peerId, now) {
      const room = this._getRoom();
      if (!room) return [];
      this._pruneExpiredState(now);
      const wires = [];
      const seenKeys = new Set();

      const localActive = this.getLocalSharedPortals();
      for (let i = 0; i < localActive.length; i++) {
        const wire = this._serializeLocalForWire(localActive[i], now, room, peerId);
        if (!wire || seenKeys.has(wire.portalKey)) continue;
        seenKeys.add(wire.portalKey);
        wires.push(wire);
      }

      const remoteActive = this.getActiveRoomPortals();
      for (let j = 0; j < remoteActive.length; j++) {
        const entry = remoteActive[j];
        if (!entry || entry.originPeerId === peerId) continue;
        const wire = this._serializeRemoteForWire(entry, now);
        if (!wire || seenKeys.has(wire.portalKey)) continue;
        seenKeys.add(wire.portalKey);
        wires.push(wire);
      }

      return wires;
    },

    _broadcastUpsert: function (localId) {
      const room = this._getRoom();
      if (!room) return;
      const snap = this._localShared.get(localId);
      if (!snap) return;
      const peers = this._getEligiblePeers(room);
      const now = Date.now();
      for (let i = 0; i < peers.length; i++) {
        const wire = this._serializeLocalForWire(snap, now, room, peers[i]);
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
      const snap = this._localShared.get(localId);
      if (!snap) return;
      const ownerId = snap.ownerId || this._getLocalId(room);
      const payload = {
        v: PROTOCOL_VERSION,
        t: 'remove',
        id: localId,
        ownerId,
        portalKey: this._localPortalKey(snap, room),
        reason: sanitizeShortString(reason || 'user', 24) || 'user'
      };
      const peers = this._getEligiblePeers(room);
      for (let i = 0; i < peers.length; i++) {
        if (snap.audience === 'friends' && !snap.recipients?.has(peers[i])) continue;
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
      if (!room) return false;
      const now = Date.now();
      const wires = this._getSyncablePortalsForPeer(peerId, now);
      if (wires.length === 0) return false;

      const chunks = [];
      let current = [];
      for (let i = 0; i < wires.length; i++) {
        const wire = wires[i];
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
      this._retryTimer = setTimeout(
        function () {
          self._retryTimer = null;
          self._processRetries(false);
        },
        Math.max(20, this.data.retryDelayMs)
      );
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
          const wire = this._serializeLocalForWire(snap, now, room, entry.peerId);
          if (!wire) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'upsert', portal: wire };
        } else if (entry.type === 'sync') {
          const list = this._getSyncablePortalsForPeer(entry.peerId, now);
          if (list.length === 0) {
            this._retryQueue.delete(qKey);
            continue;
          }
          payload = { v: PROTOCOL_VERSION, t: 'sync', portals: list };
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
          entry.attempts += 1;
          entry.payload = payload;
          entry.dueAt = now + this.data.retryDelayMs * entry.attempts;
        }
      }

      if (this._retryQueue.size > 0) {
        this._scheduleRetries();
      }
    },

    _checkInboundMessageRate: function (peerId, now) {
      const windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      const maxMsgs = Math.max(12, this.data.rateLimitCount * 6);
      const list = this._peerMsgRates.get(peerId) || [];
      const fresh = [];
      for (let i = 0; i < list.length; i++) {
        if (now - list[i] < windowMs) fresh.push(list[i]);
      }
      if (fresh.length >= maxMsgs) {
        this._peerMsgRates.set(peerId, fresh);
        return false;
      }
      fresh.push(now);
      this._peerMsgRates.set(peerId, fresh);
      return true;
    },

    _canAcceptNewPlacementFromPeer: function (peerId, now) {
      const windowMs = Math.max(1000, this.data.rateLimitWindowMs);
      const list = this._peerRates.get(peerId) || [];
      const fresh = [];
      for (let i = 0; i < list.length; i++) {
        if (now - list[i] < windowMs) fresh.push(list[i]);
      }
      this._peerRates.set(peerId, fresh);
      return fresh.length < this.data.rateLimitCount;
    },

    _recordNewPlacementFromPeer: function (peerId, now) {
      const list = this._peerRates.get(peerId) || [];
      list.push(now);
      this._peerRates.set(peerId, list);
    },

    _countRemotePortalsForPeer: function (originPeerId) {
      let count = 0;
      this._remoteByKey.forEach(function (entry) {
        if ((entry.originPeerId || entry.peerId) === originPeerId) count++;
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
        const localId = this._getLocalId(room);
        if (localId && localId === peerId) return;
      }

      const data = detail.data;
      if (!data || typeof data !== 'object' || data.v !== PROTOCOL_VERSION || typeof data.t !== 'string') {
        return;
      }

      const now = Date.now();
      if (!this._checkInboundMessageRate(peerId, now)) return;

      if (data.t === 'upsert') {
        this._applyRemotePortalPayload(peerId, data.portal, now, 'p2p');
      } else if (data.t === 'sync') {
        if (!Array.isArray(data.portals)) return;
        const limit = Math.min(data.portals.length, MAX_SYNC_ITEMS);
        for (let i = 0; i < limit; i++) {
          this._applyRemotePortalPayload(peerId, data.portals[i], now, 'sync');
        }
      } else if (data.t === 'remove') {
        const remoteId = sanitizeShortString(data.id, MAX_PORTAL_ID_LENGTH);
        if (!remoteId) return;
        const key = peerId + ':' + remoteId;
        this._recordTombstone(key, now + this.data.maxRemoteTtl * 1000);
        this._dismissedRemoteKeys.delete(key);
        if (this._remoteByKey.has(key)) {
          this._remoteByKey.delete(key);
          const portals = this._getPortals();
          if (portals && typeof portals.removeRemotePortal === 'function') {
            portals.removeRemotePortal(key, 'peer-removed');
          }
          this._refreshMenu();
          this._emitChange();
        }
      } else if (data.t === 'hello') {
        if (this._getSyncablePortalsForPeer(peerId, now).length === 0) return;
        const lastHello = this._peerHelloAt.get(peerId) || 0;
        if (now - lastHello < this.data.helloCooldownMs) return;
        if (this._sendSyncToPeer(peerId)) {
          this._peerHelloAt.set(peerId, now);
        }
      }
    },

    _applyRemotePortalPayload: function (senderPeerId, rawPortal, now, source) {
      const portals = this._getPortals();
      if (!portals || typeof portals.upsertRemotePortal !== 'function') return false;
      if (!rawPortal || typeof rawPortal !== 'object') return false;

      const audience = rawPortal.audience === undefined ? 'anyone-here' : rawPortal.audience;
      let originPeerId;
      if (audience === 'friends') {
        if (source === 'relay' || !senderPeerId || !verifiedFriend(senderPeerId)) return false;
        const declaredOwner = sanitizeShortString(rawPortal.ownerId, MAX_PORTAL_ID_LENGTH);
        if (declaredOwner && declaredOwner !== senderPeerId) return false;
        originPeerId = senderPeerId;
      } else if (audience === 'anyone-here') {
        originPeerId = sanitizeShortString(rawPortal.ownerId, MAX_PORTAL_ID_LENGTH) || senderPeerId;
      } else {
        return false;
      }

      if (!originPeerId) return false;

      const remoteId = sanitizeShortString(rawPortal.id, MAX_PORTAL_ID_LENGTH);
      if (!remoteId) return false;

      const room = this._getRoom();
      const localId = this._getLocalId(room);
      if (localId && originPeerId === localId) {
        return false;
      }

      if (room && this._isPeerBlocked(room, originPeerId)) {
        return false;
      }

      const remoteKey = originPeerId + ':' + remoteId;
      this._pruneExpiredState(now);

      if (this._removedKeys.has(remoteKey) || this._dismissedRemoteKeys.has(remoteKey)) {
        return false;
      }

      const pos = parseWirePosition(rawPortal.position);
      if (!pos) return false;

      const rotY = Number(rawPortal.rotationY);
      if (!Number.isFinite(rotY)) return false;

      const ttlMs = Number(rawPortal.ttlMs);
      if (!Number.isFinite(ttlMs) || ttlMs <= 0) return false;
      const ttlSec = Math.min(this.data.maxRemoteTtl, Math.max(1, ttlMs / 1000));

      const existing = this._remoteByKey.get(remoteKey);
      const isExisting = Boolean(existing);
      if (isExisting) {
        if (source !== 'p2p' || senderPeerId !== originPeerId) {
          return true;
        }
      } else {
        if (this._countRemotePortalsForPeer(originPeerId) >= this.data.maxRemotePerPeer) {
          return false;
        }
        if (this._remoteByKey.size >= this.data.maxRemoteTotal) {
          return false;
        }
        if (!this._canAcceptNewPlacementFromPeer(originPeerId, now)) {
          return false;
        }
      }

      const rawOwner = sanitizeShortString(rawPortal.owner, MAX_OWNER_LABEL_LENGTH);
      const ownerLabel =
        rawOwner && rawOwner !== originPeerId && rawOwner !== originPeerId.slice(0, 12) ? rawOwner : '';
      const createdAt = Number.isFinite(Number(rawPortal.createdAt)) ? Number(rawPortal.createdAt) : now;

      const res = portals.upsertRemotePortal({
        audience,
        ownerId: originPeerId,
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
        this._recordNewPlacementFromPeer(originPeerId, now);
      }
      this._remoteByKey.set(remoteKey, {
        peerId: originPeerId,
        originPeerId,
        portalKey: remoteKey,
        remoteId,
        portalId: res.portal.id,
        cached: {
          audience,
          ownerId: originPeerId,
          ownerLabel,
          remoteId,
          portalKey: remoteKey,
          url: res.portal.url,
          title: res.portal.title,
          position: res.portal.position,
          rotationY: res.portal.rotationY,
          createdAt,
          expiresAt: res.portal.expiresAt
        }
      });
      this._refreshMenu();
      this._emitChange();
      return true;
    }
  });
})();
