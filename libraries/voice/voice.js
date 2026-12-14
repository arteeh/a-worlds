(function (root) {
  'use strict';

  if (!root || !root.AFRAME) return;
  const AFRAME = root.AFRAME;
  const THREE = AFRAME.THREE || root.THREE;

  const MAX_SDP_BYTES = 12288;
  const MAX_CANDIDATE_BYTES = 1024;
  const MAX_SIGNAL_BYTES = 14336;
  const MAX_PENDING_ICE = 64;
  const MAX_OUTBOX = 32;
  const MAX_OUTBOX_RETRIES = 50;
  const OUTBOX_RETRY_MS = 100;
  const PERSONAL_SPACE_HYSTERESIS = 0.12;
  const AVATAR_MODES = ['all', 'fallback', 'hidden'];
  const MIC_MODES = ['off', 'on', 'ptt'];
  const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'click'];
  const SIGNAL_TYPES = { ready: 1, offer: 1, answer: 1, ice: 1, bye: 1 };

  function utf8ByteLength(str) {
    if (typeof str !== 'string') return 0;
    if (typeof root.TextEncoder === 'function') {
      return new root.TextEncoder().encode(str).length;
    }
    let bytes = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        bytes += 4;
        i++;
      } else bytes += 3;
    }
    return bytes;
  }

  function isPlainObject(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function isValidAudioSdp(sdp) {
    if (typeof sdp !== 'string' || sdp.length === 0) return false;
    if (utf8ByteLength(sdp) > MAX_SDP_BYTES) return false;
    const lines = sdp.split(/\r?\n/);
    let hasVersion = false;
    let hasAudio = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line === 'v=0') hasVersion = true;
      if (line.startsWith('m=audio ')) hasAudio = true;
      if (/^m=(video|application|text|image)\b/i.test(line)) return false;
    }
    return hasVersion && hasAudio;
  }

  function isRelayCandidateString(candidateStr) {
    if (candidateStr === '') return true;
    return /(?:^|\s)typ\s+relay(?:\s|$)/i.test(candidateStr);
  }

  function validateSignal(raw) {
    if (!isPlainObject(raw) || typeof raw.t !== 'string' || !SIGNAL_TYPES[raw.t]) return null;
    const t = raw.t;
    if (t === 'ready' || t === 'bye') return { t };
    if (t === 'offer' || t === 'answer') {
      if (!isValidAudioSdp(raw.sdp)) return null;
      return { t, sdp: raw.sdp };
    }
    if (t === 'ice') {
      if (raw.candidate === null) return { t: 'ice', candidate: null };
      if (!isPlainObject(raw.candidate)) return null;
      const c = raw.candidate;
      if (typeof c.candidate !== 'string' || utf8ByteLength(c.candidate) > MAX_CANDIDATE_BYTES) return null;
      if (c.sdpMid !== undefined && c.sdpMid !== null && (typeof c.sdpMid !== 'string' || c.sdpMid.length > 64)) return null;
      if (
        c.sdpMLineIndex !== undefined &&
        c.sdpMLineIndex !== null &&
        (typeof c.sdpMLineIndex !== 'number' || !Number.isInteger(c.sdpMLineIndex) || c.sdpMLineIndex < 0 || c.sdpMLineIndex > 16)
      ) {
        return null;
      }
      return {
        t: 'ice',
        candidate: {
          candidate: c.candidate,
          sdpMid: c.sdpMid == null ? null : c.sdpMid,
          sdpMLineIndex: c.sdpMLineIndex == null ? null : c.sdpMLineIndex
        }
      };
    }
    return null;
  }

  function computeAttenuation(distance, refDistance, maxDistance, rolloff) {
    const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
    const ref = Math.max(0.05, Number.isFinite(refDistance) ? refDistance : 1);
    const maxD = Math.max(ref + 0.1, Number.isFinite(maxDistance) ? maxDistance : 20);
    const rf = Math.max(0, Number.isFinite(rolloff) ? rolloff : 1.5);
    if (d >= maxD) return 0;
    const base = d <= ref ? 1 : ref / (ref + rf * (d - ref));
    const fadeStart = Math.max(ref, maxD * 0.85);
    const tail = d <= fadeStart ? 1 : Math.max(0, (maxD - d) / (maxD - fadeStart));
    return Math.max(0, Math.min(1, base * tail));
  }

  function computeTailGain(distance, refDistance, maxDistance) {
    const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
    const ref = Math.max(0.05, Number.isFinite(refDistance) ? refDistance : 1);
    const maxD = Math.max(ref + 0.1, Number.isFinite(maxDistance) ? maxDistance : 20);
    if (d >= maxD) return 0;
    const fadeStart = Math.max(ref, maxD * 0.85);
    if (d <= fadeStart) return 1;
    return Math.max(0, Math.min(1, (maxD - d) / (maxD - fadeStart)));
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
  }

  function isTurnUrl(u) {
    return typeof u === 'string' && /^turns?:/i.test(u.trim());
  }

  function cloneIceServer(entry, turnOnly) {
    if (!isPlainObject(entry)) return null;
    let urls = [];
    if (typeof entry.urls === 'string') urls = [entry.urls];
    else if (Array.isArray(entry.urls)) urls = entry.urls.filter((u) => typeof u === 'string');
    else if (typeof entry.url === 'string') urls = [entry.url];
    if (turnOnly) urls = urls.filter(isTurnUrl);
    if (urls.length === 0) return null;
    const out = { urls: urls.length === 1 ? urls[0] : urls };
    if (typeof entry.username === 'string') out.username = entry.username;
    if (typeof entry.credential === 'string') out.credential = entry.credential;
    if (typeof entry.credentialType === 'string') out.credentialType = entry.credentialType;
    return out;
  }

  function getEasyRtcHandle() {
    if (root.easyrtc && typeof root.easyrtc.getPeerConnectionByUserId === 'function') {
      return root.easyrtc;
    }
    const adapter = root.NAF && root.NAF.connection && root.NAF.connection.adapter;
    if (adapter && adapter._easyrtc && typeof adapter._easyrtc.getPeerConnectionByUserId === 'function') {
      return adapter._easyrtc;
    }
    return null;
  }

  function resolveLocalRtcConfig(peerId, requireRelay) {
    const rtc = getEasyRtcHandle();
    let cfg = null;
    if (rtc) {
      let pc;
      try {
        pc = rtc.getPeerConnectionByUserId(peerId);
        if (!pc || typeof pc.getConfiguration !== 'function') {
          return { ok: false, reason: 'easyrtc-pc-unavailable' };
        }
        cfg = pc.getConfiguration();
        if (!isPlainObject(cfg)) {
          return { ok: false, reason: 'easyrtc-config-unavailable' };
        }
      } catch (_err) {
        return { ok: false, reason: 'easyrtc-config-error' };
      }
    }

    const relayOnly = Boolean(requireRelay || (cfg && cfg.iceTransportPolicy === 'relay'));
    const rawServers = cfg && Array.isArray(cfg.iceServers) ? cfg.iceServers : [];
    const iceServers = [];
    for (let i = 0; i < rawServers.length; i++) {
      const item = cloneIceServer(rawServers[i], relayOnly);
      if (item) iceServers.push(item);
    }

    if (relayOnly) {
      if (iceServers.length === 0) {
        return { ok: false, reason: 'relay-servers-missing' };
      }
      return {
        ok: true,
        relayOnly: true,
        rtcConfig: { iceServers, iceTransportPolicy: 'relay' }
      };
    }

    return {
      ok: true,
      relayOnly: false,
      rtcConfig: { iceServers }
    };
  }

  function setAudioParam(param, value, fallbackObj, fallbackMethod, args) {
    if (param && typeof param.value === 'number') {
      param.value = value;
      return true;
    }
    if (fallbackObj && fallbackMethod && typeof fallbackObj[fallbackMethod] === 'function') {
      fallbackObj[fallbackMethod].apply(fallbackObj, args);
      return true;
    }
    return false;
  }

  function readWorldPosition(el, out) {
    if (!el || !el.object3D) return false;
    if (typeof el.object3D.getWorldPosition === 'function') {
      el.object3D.getWorldPosition(out);
      return true;
    }
    if (el.object3D.position) {
      out.set(el.object3D.position.x || 0, el.object3D.position.y || 0, el.object3D.position.z || 0);
      return true;
    }
    return false;
  }

  function formatPeerLabel(id, rig) {
    if (rig && rig.getAttribute) {
      const custom = rig.getAttribute('data-aw-name');
      if (typeof custom === 'string' && custom.trim()) return custom.trim().slice(0, 18);
    }
    const clean = String(id || '').replace(/[^a-zA-Z0-9._-]/g, '');
    return clean.length > 14 ? clean.slice(0, 14) : (clean || 'visitor');
  }

  function readAvatarSrc(rig) {
    if (!rig) return '';
    const comp = rig.components && rig.components['aw-avatar'];
    if (comp && comp.data && typeof comp.data.src === 'string') return comp.data.src.trim();
    if (typeof rig.getAttribute === 'function') {
      const attr = rig.getAttribute('aw-avatar');
      if (typeof attr === 'string') {
        const m = attr.match(/(?:^|;)\s*src\s*:\s*([^;]+)/);
        return m ? m[1].trim() : '';
      }
      if (isPlainObject(attr) && typeof attr.src === 'string') return attr.src.trim();
    }
    return '';
  }

  function formatKeyLabel(key) {
    const raw = String(key || 'v').trim();
    if (!raw || raw === ' ') return 'Space';
    if (raw.length === 1) return raw.toUpperCase();
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function formatXrControlLabel(hand, button) {
    const side = hand === 'right' ? 'Right' : 'Left';
    const raw = String(button || 'xbutton').trim().replace(/button$/i, '');
    const btn = raw ? (raw.length === 1 ? raw.toUpperCase() : raw.charAt(0).toUpperCase() + raw.slice(1)) : 'X';
    return side + ' ' + btn;
  }

  function readStoredListenPref(storageKey) {
    if (typeof storageKey !== 'string' || !storageKey) return null;
    try {
      const storage = root.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return null;
      const raw = storage.getItem(storageKey);
      if (typeof raw !== 'string' || !raw) return null;
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed) && typeof parsed.listenEnabled === 'boolean') {
        return parsed.listenEnabled;
      }
    } catch (_e) {}
    return null;
  }

  function writeStoredListenPref(storageKey, listenEnabled) {
    if (typeof storageKey !== 'string' || !storageKey) return false;
    try {
      const storage = root.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return false;
      storage.setItem(storageKey, JSON.stringify({ listenEnabled: Boolean(listenEnabled) }));
      return true;
    } catch (_e) {
      return false;
    }
  }

  AFRAME.registerComponent('aw-voice', {
    schema: {
      listen: { type: 'boolean', default: true },
      storageKey: { type: 'string', default: 'aw-voice:prefs:v1' },
      ptt: { type: 'boolean', default: true },
      pttKey: { type: 'string', default: 'v' },
      pttXrHand: { type: 'string', default: 'left' },
      pttXrButton: { type: 'string', default: 'xbutton' },
      personalSpace: { type: 'boolean', default: true },
      personalSpaceRadius: { type: 'number', default: 0.85 },
      avatarFilter: { type: 'string', default: 'all' },
      relayOnly: { type: 'boolean', default: false },
      refDistance: { type: 'number', default: 1.0 },
      maxDistance: { type: 'number', default: 20.0 },
      rolloffFactor: { type: 'number', default: 1.5 },
      distanceModel: { type: 'string', default: 'inverse' },
      peerHeadHeight: { type: 'number', default: 1.5 },
      menuPanel: { type: 'boolean', default: true }
    },

    init: function () {
      const storedListen = readStoredListenPref(this.data.storageKey);
      this._listenEnabled = storedListen !== null ? storedListen : Boolean(this.data.listen);
      this._playbackBlocked = false;
      this._playbackResumeArmed = false;
      this._micMode = 'off';
      this._micPendingMode = null;
      this._micRequestPromise = null;
      this._micEnabled = false;
      this._pttEnabled = Boolean(this.data.ptt);
      this._pttHeld = false;
      this._personalSpaceEnabled = Boolean(this.data.personalSpace);
      this._personalSpaceRadius = Math.max(0.2, Number(this.data.personalSpaceRadius) || 0.85);
      this._avatarFilter = AVATAR_MODES.indexOf(this.data.avatarFilter) >= 0 ? this.data.avatarFilter : 'all';
      this._lastError = '';
      this._micGen = 0;
      this._localStream = null;
      this._audioCtx = null;
      this._selectedPeerId = null;
      this._micMenuOpen = false;
      this._menuRegistered = false;
      this._lastFlushAt = 0;

      this._peers = new Map();
      this._muted = new Set();
      this._blocked = new Set();
      this._hiddenAvatars = new Set();

      this._camPos = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set: function (x, y, z) { this.x = x; this.y = y; this.z = z; } };
      this._camDir = THREE ? new THREE.Vector3(0, 0, -1) : { x: 0, y: 0, z: -1 };
      this._camUp = THREE ? new THREE.Vector3(0, 1, 0) : { x: 0, y: 1, z: 0 };
      this._camQuat = THREE && THREE.Quaternion ? new THREE.Quaternion() : null;
      this._peerPos = THREE ? new THREE.Vector3() : { x: 0, y: 0, z: 0, set: function (x, y, z) { this.x = x; this.y = y; this.z = z; } };

      this._xrEl = null;
      this._xrDownEvent = '';
      this._xrUpEvent = '';

      this._onPeerJoin = this._onPeerJoin.bind(this);
      this._onPeerLeave = this._onPeerLeave.bind(this);
      this._onPeerMessage = this._onPeerMessage.bind(this);
      this._onPeerBlock = this._onPeerBlock.bind(this);
      this._onRoomReady = this._onRoomReady.bind(this);
      this._onRoomDisconnect = this._onRoomDisconnect.bind(this);
      this._onAvatarLoaded = this._onAvatarLoaded.bind(this);
      this._onSceneLoaded = this._onSceneLoaded.bind(this);
      this._onEnterVr = this._onEnterVr.bind(this);
      this._onExitVr = this._onExitVr.bind(this);
      this._onPlaybackGesture = this._onPlaybackGesture.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onKeyUp = this._onKeyUp.bind(this);
      this._onWindowBlur = this._onWindowBlur.bind(this);
      this._onVisibilityChange = this._onVisibilityChange.bind(this);
      this._onPageHide = this._onPageHide.bind(this);
      this._onXrPttDown = this._onXrPttDown.bind(this);
      this._onXrPttUp = this._onXrPttUp.bind(this);
      this._onIdentityChange = this._onIdentityChange.bind(this);

      this.el.addEventListener('aw-peer-join', this._onPeerJoin);
      this.el.addEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.addEventListener('aw-peer-message', this._onPeerMessage);
      this.el.addEventListener('aw-peer-block', this._onPeerBlock);
      this.el.addEventListener('aw-room-ready', this._onRoomReady);
      this.el.addEventListener('aw-room-leave', this._onRoomDisconnect);
      this.el.addEventListener('aw-room-disconnect', this._onRoomDisconnect);
      this.el.addEventListener('aw-avatar-loaded', this._onAvatarLoaded);
      this.el.addEventListener('loaded', this._onSceneLoaded);
      this.el.addEventListener('enter-vr', this._onEnterVr);
      this.el.addEventListener('exit-vr', this._onExitVr);
      this.el.addEventListener('aw-peer-identity-change', this._onIdentityChange);
      this.el.addEventListener('aw-friends-change', this._onIdentityChange);
      this.el.addEventListener('aw-identity-change', this._onIdentityChange);

      if (root.addEventListener) {
        root.addEventListener('keydown', this._onKeyDown);
        root.addEventListener('keyup', this._onKeyUp);
        root.addEventListener('blur', this._onWindowBlur);
        root.addEventListener('pagehide', this._onPageHide);
        root.addEventListener('beforeunload', this._onPageHide);
      }
      if (root.document && root.document.addEventListener) {
        root.document.addEventListener('visibilitychange', this._onVisibilityChange);
      }

      if (this._listenEnabled) {
        this._armPlaybackResume();
      }
      this._bindXrPtt();
      this._syncMenuRegistration();
      this._syncFromRoom(false);
    },

    update: function (oldData) {
      if (!oldData) return;
      if (oldData.listen !== this.data.listen) {
        this._applyListenEnabled(Boolean(this.data.listen), false);
      }
      if (oldData.ptt !== this.data.ptt) {
        this._pttEnabled = Boolean(this.data.ptt);
        if (this._micEnabled) {
          this._micMode = this._pttEnabled ? 'ptt' : 'on';
          this._pttHeld = false;
        }
        this._syncMicTrackEnabled();
        this._refreshMenu(false);
      }
      if (oldData.personalSpace !== this.data.personalSpace) {
        this._personalSpaceEnabled = Boolean(this.data.personalSpace);
        this._reapplyAllPeerVisibility();
      }
      if (oldData.personalSpaceRadius !== this.data.personalSpaceRadius) {
        this._personalSpaceRadius = Math.max(0.2, Number(this.data.personalSpaceRadius) || 0.85);
      }
      if (oldData.avatarFilter !== this.data.avatarFilter && AVATAR_MODES.indexOf(this.data.avatarFilter) >= 0) {
        this.setAvatarFilter(this.data.avatarFilter);
      }
      if (oldData.pttXrHand !== this.data.pttXrHand || oldData.pttXrButton !== this.data.pttXrButton) {
        this._bindXrPtt();
        this._refreshMenu(false);
      }
      if (oldData.pttKey !== this.data.pttKey) {
        this._refreshMenu(false);
      }
      if (oldData.menuPanel !== this.data.menuPanel) {
        this._syncMenuRegistration();
      }
    },

    remove: function () {
      this._shutdownVoice(true);
      this._disarmPlaybackResume();
      this._unbindXrPtt();
      this._unregisterMenuPanel();

      this.el.removeEventListener('aw-peer-join', this._onPeerJoin);
      this.el.removeEventListener('aw-peer-leave', this._onPeerLeave);
      this.el.removeEventListener('aw-peer-message', this._onPeerMessage);
      this.el.removeEventListener('aw-peer-block', this._onPeerBlock);
      this.el.removeEventListener('aw-room-ready', this._onRoomReady);
      this.el.removeEventListener('aw-room-leave', this._onRoomDisconnect);
      this.el.removeEventListener('aw-room-disconnect', this._onRoomDisconnect);
      this.el.removeEventListener('aw-avatar-loaded', this._onAvatarLoaded);
      this.el.removeEventListener('loaded', this._onSceneLoaded);
      this.el.removeEventListener('enter-vr', this._onEnterVr);
      this.el.removeEventListener('exit-vr', this._onExitVr);
      this.el.removeEventListener('aw-peer-identity-change', this._onIdentityChange);
      this.el.removeEventListener('aw-friends-change', this._onIdentityChange);
      this.el.removeEventListener('aw-identity-change', this._onIdentityChange);

      if (root.removeEventListener) {
        root.removeEventListener('keydown', this._onKeyDown);
        root.removeEventListener('keyup', this._onKeyUp);
        root.removeEventListener('blur', this._onWindowBlur);
        root.removeEventListener('pagehide', this._onPageHide);
        root.removeEventListener('beforeunload', this._onPageHide);
      }
      if (root.document && root.document.removeEventListener) {
        root.document.removeEventListener('visibilitychange', this._onVisibilityChange);
      }
      this._peers.clear();
    },

    tick: function (time) {
      if (!this._menuRegistered && this.data.menuPanel) this._syncMenuRegistration();
      if (!this._xrEl) this._bindXrPtt();

      const now = typeof time === 'number' ? time : Date.now();
      if (now - this._lastFlushAt >= OUTBOX_RETRY_MS) {
        this._lastFlushAt = now;
        this._flushOutboxes();
      }

      if (this._peers.size === 0) return;

      const camEl = this._getCameraEl();
      const hasCam = readWorldPosition(camEl, this._camPos);
      if (hasCam && this._audioCtx && this._audioCtx.listener) {
        this._updateAudioListener(camEl);
      }

      const refD = this.data.refDistance;
      const maxD = this.data.maxDistance;
      const rolloff = this.data.rolloffFactor;
      const headH = Number(this.data.peerHeadHeight) || 0;
      const enterR = this._personalSpaceRadius;
      const exitR = enterR + PERSONAL_SPACE_HYSTERESIS;

      this._peers.forEach((peer, id) => {
        const room = this._getRoom();
        if (!peer.rig && room && typeof room.rig === 'function') peer.rig = room.rig(id) || null;
        if (peer.rig && !peer.safetyHidden && peer.rig.object3D && peer.rig.object3D.visible) {
          peer.hasBeenVisible = true;
        }
        if (readWorldPosition(peer.rig, this._peerPos)) {
          const px = this._peerPos.x;
          const py = this._peerPos.y + headH;
          const pz = this._peerPos.z;

          if (peer.panner) {
            setAudioParam(peer.panner.positionX, px, peer.panner, 'setPosition', [px, py, pz]);
            setAudioParam(peer.panner.positionY, py, null, null, null);
            setAudioParam(peer.panner.positionZ, pz, null, null, null);
          }

          if (hasCam) {
            const dist = Math.hypot(px - this._camPos.x, py - this._camPos.y, pz - this._camPos.z);
            peer.distance = dist;
            peer.attenuation = computeAttenuation(dist, refD, maxD, rolloff);

            const prevSpace = peer.inPersonalSpace;
            peer.inPersonalSpace = !this._personalSpaceEnabled ? false : (prevSpace ? dist < exitR : dist < enterR);
            if (peer.inPersonalSpace !== prevSpace) {
              this._applyPeerVisibility(peer);
              this._emitPeerSafety(peer);
            }
          }
        }
        this._updatePeerGain(peer);
      });
    },

    isVoiceActive: function () {
      return Boolean(this._listenEnabled || this._micEnabled);
    },

    isTransmitting: function () {
      return Boolean(
        this._micEnabled &&
        this._micMode !== 'off' &&
        this._getLiveMicTrack() &&
        (this._micMode === 'on' || this._pttHeld)
      );
    },

    getMicMode: function () {
      return this._micMode;
    },

    setListenEnabled: function (enabled) {
      const next = Boolean(enabled);
      this._applyListenEnabled(next, true);
      if (root.AWorldsClient && typeof root.AWorldsClient.isTrusted === 'function' && root.AWorldsClient.isTrusted()) {
        root.AWorldsClient.updatePreferences({ listenEnabled: next });
      }
    },

    applyClientPreferences: function (prefs) {
      if (!isPlainObject(prefs)) return;
      if (typeof prefs.listenEnabled === 'boolean') {
        this._applyListenEnabled(prefs.listenEnabled, false);
      }
    },

    _applyListenEnabled: function (next, persist) {
      if (persist) writeStoredListenPref(this.data.storageKey, next);
      if (this._listenEnabled === next) {
        if (next && this._playbackBlocked) this.resumePlayback();
        return;
      }
      this._listenEnabled = next;
      this._lastError = '';

      if (next) {
        this._ensureAudioContext();
        this._syncVoiceConnections();
        this._syncPlaybackBlockedState();
      } else {
        this._playbackBlocked = false;
        this._disarmPlaybackResume();
        if (!this._micEnabled) {
          this._teardownAllVoiceConnections(true);
        }
      }

      this._peers.forEach((peer) => this._updatePeerGain(peer));
      this._emitVoiceChange();
      this._refreshMenu(false);
    },

    resumePlayback: function () {
      const self = this;
      if (!this._listenEnabled) return Promise.resolve(false);

      const tasks = [];
      const ctx = this._getOrCreateAudioContext();
      if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        tasks.push(
          Promise.resolve()
            .then(function () { return ctx.resume(); })
            .catch(function () {})
        );
      }

      this._peers.forEach((peer) => {
        if (peer.remoteStream && !peer.sourceNode && ctx) {
          self._setupPeerAudioGraph(peer, peer.remoteStream, ctx);
        }
        if (peer.audioEl && (peer.audioPlayBlocked || peer.audioEl.paused) && typeof peer.audioEl.play === 'function') {
          const el = peer.audioEl;
          tasks.push(
            Promise.resolve()
              .then(function () { return el.play(); })
              .then(function () {
                if (peer.audioEl === el) peer.audioPlayBlocked = false;
              })
              .catch(function () {
                if (peer.audioEl === el) peer.audioPlayBlocked = true;
              })
          );
        }
      });

      return Promise.all(tasks).then(function () {
        self._syncPlaybackBlockedState();
        return !self._playbackBlocked;
      });
    },

    setMicMode: function (mode) {
      const self = this;
      if (MIC_MODES.indexOf(mode) < 0) return Promise.resolve(false);

      if (mode === 'off') {
        this.disableMic();
        return Promise.resolve(true);
      }

      this._lastError = '';

      if (this._micEnabled && this._getLiveMicTrack()) {
        const prevMode = this._micMode;
        const prevTx = this.isTransmitting();
        this._micPendingMode = null;
        this._micMode = mode;
        this._pttEnabled = (mode === 'ptt');
        this._pttHeld = false;
        this._syncMicTrackEnabled();
        if (prevMode !== mode || this.isTransmitting() !== prevTx) {
          this._emitVoiceChange();
          this._refreshMenu(false);
        }
        return Promise.resolve(true);
      }

      if (this._micPendingMode && this._micRequestPromise) {
        this._micPendingMode = mode;
        this._refreshMenu(false);
        return this._micRequestPromise;
      }

      const mediaDevices = root.navigator && root.navigator.mediaDevices;
      if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
        this._micMode = 'off';
        this._micEnabled = false;
        this._pttHeld = false;
        this._lastError = 'Microphone unavailable in this browser.';
        this._emitError('mic-unavailable', this._lastError);
        this._emitVoiceChange();
        this._refreshMenu(false);
        return Promise.resolve(false);
      }

      const gen = ++this._micGen;
      this._micPendingMode = mode;
      this._refreshMenu(false);

      let req;
      try {
        req = Promise.resolve(mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false
        }));
      } catch (syncErr) {
        req = Promise.reject(syncErr);
      }

      const promise = req
        .then(function (stream) {
          if (gen !== self._micGen || !self.el || !self._micPendingMode) {
            self._stopMediaStream(stream);
            return false;
          }
          const targetMode = self._micPendingMode;
          self._micPendingMode = null;
          self._micRequestPromise = null;
          self._stopMediaStream(self._localStream);
          self._localStream = stream;
          if (!self._getLiveMicTrack()) {
            self._stopMediaStream(stream);
            self._localStream = null;
            self._micMode = 'off';
            self._micEnabled = false;
            self._pttHeld = false;
            self._lastError = 'Microphone unavailable in this browser.';
            self._emitError('mic-unavailable', self._lastError);
            self._emitVoiceChange();
            self._refreshMenu(false);
            return false;
          }
          self._watchLocalStreamEnd(stream);
          self._micMode = targetMode;
          self._micEnabled = true;
          self._pttEnabled = (targetMode === 'ptt');
          self._pttHeld = false;
          self._syncMicTrackEnabled();
          if (self._listenEnabled) self._ensureAudioContext();
          self._syncVoiceConnections();
          self._emitVoiceChange();
          self._refreshMenu(false);
          return true;
        })
        .catch(function (err) {
          if (gen !== self._micGen) return false;
          self._micPendingMode = null;
          self._micRequestPromise = null;
          self._micMode = 'off';
          self._micEnabled = false;
          self._pttHeld = false;
          self._stopMediaStream(self._localStream);
          self._localStream = null;
          self._lastError = (err && err.message) ? String(err.message) : 'Microphone permission denied.';
          self._emitError('mic-denied', self._lastError);
          self._emitVoiceChange();
          self._refreshMenu(false);
          return false;
        });

      this._micRequestPromise = promise;
      return promise;
    },

    enableMic: function () {
      if (this._micEnabled && this._getLiveMicTrack()) return Promise.resolve(true);
      return this.setMicMode(this._pttEnabled ? 'ptt' : 'on');
    },

    disableMic: function () {
      this._micGen++;
      const wasActive =
        this._micMode !== 'off' ||
        this._micPendingMode !== null ||
        this._micEnabled ||
        Boolean(this._localStream) ||
        this._pttHeld;
      this._micPendingMode = null;
      this._micRequestPromise = null;
      this._micMode = 'off';
      this._micEnabled = false;
      this._pttHeld = false;
      this._lastError = '';
      this._stopMediaStream(this._localStream);
      this._localStream = null;

      this._peers.forEach((peer) => this._detachLocalTrackFromPeer(peer));
      if (!this._listenEnabled) this._teardownAllVoiceConnections(true);

      if (wasActive) {
        this._emitVoiceChange();
        this._refreshMenu(false);
      }
    },

    setPttEnabled: function (enabled) {
      const next = Boolean(enabled);
      if (this._pttEnabled === next) return;
      this._pttEnabled = next;
      if (this._micEnabled) {
        this._micMode = next ? 'ptt' : 'on';
      }
      if (!next) this._pttHeld = false;
      this._syncMicTrackEnabled();
      this._emitVoiceChange();
      this._refreshMenu(false);
    },

    setPttActive: function (held) {
      const next = Boolean(held) && this._micMode === 'ptt' && this._micEnabled;
      if (this._pttHeld === next) return;
      const prevTx = this.isTransmitting();
      this._pttHeld = next;
      this._syncMicTrackEnabled();
      this._emitVoiceChange();
      if (this.isTransmitting() !== prevTx) {
        this._refreshMenu(false);
      }
    },

    setMuted: function (id, muted) {
      if (typeof id !== 'string' || !id) return false;
      const next = Boolean(muted);
      if (next) this._muted.add(id);
      else this._muted.delete(id);
      const peer = this._peers.get(id);
      if (peer) {
        this._updatePeerGain(peer);
        this._emitPeerSafety(peer);
      }
      this._refreshMenu(false);
      return true;
    },

    isMuted: function (id) {
      return this._muted.has(id);
    },

    setBlocked: function (id, blocked) {
      if (typeof id !== 'string' || !id) return false;
      const next = Boolean(blocked);
      if (next) this._blocked.add(id);
      else this._blocked.delete(id);

      const room = this._getRoom();
      if (room && typeof room.setBlocked === 'function') {
        const cur = typeof room.isBlocked === 'function' ? Boolean(room.isBlocked(id)) : !next;
        if (cur !== next) room.setBlocked(id, next);
      }

      this._applyBlockState(id, next);
      this._refreshMenu(false);
      return true;
    },

    isBlocked: function (id) {
      if (this._blocked.has(id)) return true;
      const room = this._getRoom();
      return Boolean(room && typeof room.isBlocked === 'function' && room.isBlocked(id));
    },

    setAvatarHidden: function (id, hidden) {
      if (typeof id !== 'string' || !id) return false;
      const next = Boolean(hidden);
      if (next) this._hiddenAvatars.add(id);
      else this._hiddenAvatars.delete(id);
      const peer = this._peers.get(id);
      if (peer) {
        this._applyPeerVisibility(peer);
        this._emitPeerSafety(peer);
      }
      this._refreshMenu(false);
      return true;
    },

    isAvatarHidden: function (id) {
      return this._hiddenAvatars.has(id);
    },

    setAvatarFilter: function (mode) {
      if (AVATAR_MODES.indexOf(mode) < 0) return false;
      if (this._avatarFilter === mode) return true;
      this._avatarFilter = mode;
      this._reapplyAllPeerVisibility();
      this._emitVoiceChange();
      this._refreshMenu(false);
      return true;
    },

    setPersonalSpaceEnabled: function (enabled) {
      const next = Boolean(enabled);
      if (this._personalSpaceEnabled === next) return;
      this._personalSpaceEnabled = next;
      if (!next) {
        this._peers.forEach((peer) => { peer.inPersonalSpace = false; });
      }
      this._reapplyAllPeerVisibility();
      this._emitVoiceChange();
      this._refreshMenu(false);
    },

    setPersonalSpaceRadius: function (radius) {
      const val = Number(radius);
      if (!Number.isFinite(val) || val < 0.2 || val > 5) return false;
      this._personalSpaceRadius = val;
      return true;
    },

    getState: function () {
      return {
        listenEnabled: this._listenEnabled,
        playbackBlocked: this._playbackBlocked,
        micMode: this._micMode,
        micEnabled: this._micEnabled,
        pttEnabled: this._pttEnabled,
        pttHeld: this._pttHeld,
        pttControl: this._getPttControlLabel(),
        transmitting: this.isTransmitting(),
        personalSpaceEnabled: this._personalSpaceEnabled,
        personalSpaceRadius: this._personalSpaceRadius,
        avatarFilter: this._avatarFilter,
        lastError: this._lastError,
        peerCount: this._peers.size
      };
    },

    getPeerState: function (id) {
      const peer = this._peers.get(id);
      if (!peer) return null;
      return {
        id,
        muted: this.isMuted(id),
        blocked: this.isBlocked(id),
        avatarHidden: this.isAvatarHidden(id),
        inPersonalSpace: peer.inPersonalSpace,
        visible: peer.visible,
        connected: Boolean(peer.pc && (peer.pc.iceConnectionState === 'connected' || peer.pc.connectionState === 'connected')),
        hasVoicePc: Boolean(peer.pc),
        relayOnly: peer.relayOnly,
        distance: peer.distance,
        attenuation: peer.attenuation
      };
    },

    _getRoom: function () {
      return root.AWorldsRoom || null;
    },

    _getCameraEl: function () {
      if (this.el && typeof this.el.querySelector === 'function') {
        return this.el.querySelector('#camera') || this.el.cameraEl || null;
      }
      return null;
    },

    _isRoomRelayRequired: function () {
      const room = this._getRoom();
      return Boolean(this.data.relayOnly || (room && (room.relayOnly === true || room.iceTransportPolicy === 'relay')));
    },

    _onSceneLoaded: function () {
      this._bindXrPtt();
      this._syncMenuRegistration();
      this._syncFromRoom(false);
    },

    _onRoomReady: function () {
      this._syncFromRoom(true);
      this._refreshMenu(false);
    },

    _onRoomDisconnect: function () {
      const hadActiveMic =
        this._micMode !== 'off' ||
        this._micPendingMode !== null ||
        this._micEnabled ||
        Boolean(this._localStream) ||
        this._pttHeld;
      this._micGen++;
      this._micPendingMode = null;
      this._micRequestPromise = null;
      this._micMode = 'off';
      this._micEnabled = false;
      this._pttHeld = false;
      this._micMenuOpen = false;
      this._stopMediaStream(this._localStream);
      this._localStream = null;
      this._teardownAllVoiceConnections(false);
      this._peers.clear();
      this._selectedPeerId = null;
      this._syncPlaybackBlockedState();
      if (hadActiveMic) this._emitVoiceChange();
      this._refreshMenu(false);
    },

    _onPeerJoin: function (evt) {
      const detail = evt && evt.detail;
      const id = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!id) return;
      const room = this._getRoom();
      const rig = (detail && detail.rig) || (room && typeof room.rig === 'function' ? room.rig(id) : null) || null;
      const peer = this._ensurePeer(id, rig);

      if (this._blocked.has(id) && room && typeof room.setBlocked === 'function' && (!room.isBlocked || !room.isBlocked(id))) {
        room.setBlocked(id, true);
      } else if (room && typeof room.isBlocked === 'function' && room.isBlocked(id)) {
        this._blocked.add(id);
      }

      this._applyPeerVisibility(peer);
      if (this.isVoiceActive() && !this.isBlocked(id)) {
        this._connectPeerVoice(peer);
      }
      this._refreshMenu(false);
    },

    _onPeerLeave: function (evt) {
      const detail = evt && evt.detail;
      const id = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!id) return;
      const peer = this._peers.get(id);
      if (peer) {
        this._cleanupPeerVoice(peer, false);
        this._peers.delete(id);
      }
      if (this._selectedPeerId === id) this._selectedPeerId = null;
      this._refreshMenu(false);
    },

    _onPeerBlock: function (evt) {
      const detail = evt && evt.detail;
      const id = detail && typeof detail.id === 'string' ? detail.id : '';
      if (!id) return;
      const blocked = Boolean(detail.blocked);
      if (blocked) this._blocked.add(id);
      else this._blocked.delete(id);
      this._applyBlockState(id, blocked);
      this._refreshMenu(false);
    },

    _onAvatarLoaded: function (evt) {
      const target = evt && evt.target;
      const detail = evt && evt.detail;
      if (!target || !detail) return;
      this._peers.forEach((peer) => {
        if (peer.rig !== target) return;
        if (typeof detail.src === 'string' && detail.src.trim() && !detail.isFallback) {
          peer.savedAvatarSrc = detail.src.trim();
          if (this._avatarFilter === 'fallback') {
            peer.avatarForcedRobot = false;
          }
        }
        this._applyPeerVisibility(peer);
      });
    },

    _onPeerMessage: function (evt) {
      const detail = evt && evt.detail;
      if (!detail || detail.kind !== 'voice') return;
      const id = typeof detail.id === 'string' ? detail.id : '';
      if (!id || this.isBlocked(id)) return;

      const msg = validateSignal(detail.data);
      if (!msg) return;

      const room = this._getRoom();
      const peer = this._peers.get(id) || this._ensurePeer(id, room && typeof room.rig === 'function' ? room.rig(id) : null);

      if (msg.t === 'bye') {
        this._cleanupPeerVoice(peer, false);
        return;
      }
      if (!this.isVoiceActive()) return;
      this._handleVoiceSignal(peer, msg);
    },

    _syncFromRoom: function (isReconnect) {
      const room = this._getRoom();
      if (!room || typeof room.peers !== 'function') return;
      const ids = room.peers();
      if (!Array.isArray(ids)) return;

      const activeSet = new Set(ids);
      this._peers.forEach((peer, id) => {
        if (!activeSet.has(id)) {
          this._cleanupPeerVoice(peer, false);
          this._peers.delete(id);
        }
      });
      if (this._selectedPeerId && !activeSet.has(this._selectedPeerId) && !this._blocked.has(this._selectedPeerId)) {
        this._selectedPeerId = null;
      }

      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (typeof id !== 'string' || !id) continue;
        const rig = typeof room.rig === 'function' ? room.rig(id) : null;
        const peer = this._ensurePeer(id, rig);
        if (this._blocked.has(id)) {
          if (typeof room.setBlocked === 'function' && (!room.isBlocked || !room.isBlocked(id))) {
            room.setBlocked(id, true);
          }
          this._cleanupPeerVoice(peer, false);
        } else if (typeof room.isBlocked === 'function' && room.isBlocked(id)) {
          this._blocked.add(id);
          this._cleanupPeerVoice(peer, false);
        } else if (isReconnect && peer.pc) {
          const state = peer.pc.connectionState || peer.pc.iceConnectionState;
          if (state === 'failed' || state === 'closed' || state === 'disconnected') {
            this._cleanupPeerVoice(peer, false);
          }
        }
        this._applyPeerVisibility(peer);
      }

      if (this.isVoiceActive()) this._syncVoiceConnections();
    },

    _ensurePeer: function (id, rig) {
      let peer = this._peers.get(id);
      if (!peer) {
        peer = {
          id,
          rig: rig || null,
          pc: null,
          relayOnly: false,
          makingOffer: false,
          ignoreOffer: false,
          pendingIce: [],
          outbox: [],
          outboxRetries: 0,
          remoteStream: null,
          audioEl: null,
          audioPlayBlocked: false,
          sourceNode: null,
          panner: null,
          gainNode: null,
          distance: Infinity,
          attenuation: 0,
          inPersonalSpace: false,
          visible: true,
          safetyHidden: false,
          hasBeenVisible: Boolean(rig && rig.object3D && rig.object3D.visible),
          savedAvatarSrc: null,
          avatarForcedRobot: false
        };
        this._peers.set(id, peer);
      } else if (rig) {
        peer.rig = rig;
      }
      if (peer.rig && peer.savedAvatarSrc === null) {
        const src = readAvatarSrc(peer.rig);
        if (src) peer.savedAvatarSrc = src;
      }
      return peer;
    },

    _applyBlockState: function (id, blocked) {
      const peer = this._peers.get(id);
      if (!peer) return;
      if (blocked) {
        this._cleanupPeerVoice(peer, false);
        this._applyPeerVisibility(peer);
      } else {
        this._applyPeerVisibility(peer);
        if (this.isVoiceActive()) this._connectPeerVoice(peer);
      }
      this._emitPeerSafety(peer);
    },

    _reapplyAllPeerVisibility: function () {
      this._peers.forEach((peer) => {
        this._applyPeerVisibility(peer);
        this._emitPeerSafety(peer);
      });
    },

    _applyPeerVisibility: function (peer) {
      const hidden =
        this.isBlocked(peer.id) ||
        this._avatarFilter === 'hidden' ||
        this.isAvatarHidden(peer.id) ||
        (this._personalSpaceEnabled && peer.inPersonalSpace);

      peer.visible = !hidden;
      const rig = peer.rig;
      if (!rig) return;

      if (hidden) {
        if (!peer.safetyHidden) {
          if (rig.object3D && rig.object3D.visible) peer.hasBeenVisible = true;
          peer.safetyHidden = true;
        }
        if (typeof rig.setAttribute === 'function') {
          rig.setAttribute('aw-safety-hidden', '');
          rig.setAttribute('visible', false);
        }
        if (rig.object3D) rig.object3D.visible = false;
      } else {
        if (typeof rig.removeAttribute === 'function') {
          rig.removeAttribute('aw-safety-hidden');
        }
        if (peer.safetyHidden) {
          peer.safetyHidden = false;
          if (peer.hasBeenVisible) {
            if (rig.object3D) rig.object3D.visible = true;
            if (typeof rig.setAttribute === 'function') rig.setAttribute('visible', true);
          }
        }
      }

      const avatarComp = rig.components && rig.components['aw-avatar'];
      if (avatarComp && typeof avatarComp.load === 'function') {
        if (this._avatarFilter === 'fallback' && !hidden) {
          const currentSrc = readAvatarSrc(rig);
          if (currentSrc) peer.savedAvatarSrc = currentSrc;
          if (!peer.avatarForcedRobot) {
            peer.avatarForcedRobot = true;
            avatarComp.load('');
          }
        } else if (peer.avatarForcedRobot && this._avatarFilter === 'all') {
          peer.avatarForcedRobot = false;
          if (peer.savedAvatarSrc) avatarComp.load(peer.savedAvatarSrc);
        }
      }
    },

    _isPoliteWith: function (peerId) {
      const room = this._getRoom();
      const localId = room && typeof room.localId === 'function' ? String(room.localId() || '') : '';
      if (!localId) return true;
      return localId < peerId;
    },

    _syncVoiceConnections: function () {
      if (!this.isVoiceActive()) return;
      this._peers.forEach((peer) => {
        if (this.isBlocked(peer.id)) {
          this._cleanupPeerVoice(peer, false);
          return;
        }
        this._connectPeerVoice(peer);
      });
    },

    _connectPeerVoice: function (peer) {
      if (!this.isVoiceActive() || this.isBlocked(peer.id)) return;
      if (peer.pc) {
        this._attachLocalTrackToPeer(peer, true);
        return;
      }
      if (!this._isPoliteWith(peer.id)) {
        if (this._createPeerConnection(peer, true)) {
          this._sendOffer(peer);
        }
      } else {

        const resolved = resolveLocalRtcConfig(peer.id, this._isRoomRelayRequired());
        if (!resolved.ok) {
          this._lastError = 'Voice unavailable (' + resolved.reason + ').';
          this._emitError(resolved.reason, this._lastError);
          return;
        }
        this._sendSignal(peer, { t: 'ready' });
      }
    },

    _createPeerConnection: function (peer, asOfferer) {
      if (peer.pc) return peer.pc;
      const Ctor = root.RTCPeerConnection;
      if (typeof Ctor !== 'function') return null;

      const resolved = resolveLocalRtcConfig(peer.id, this._isRoomRelayRequired());
      if (!resolved.ok) {
        this._lastError = 'Voice unavailable (' + resolved.reason + ').';
        this._emitError(resolved.reason, this._lastError);
        return null;
      }

      const pc = new Ctor(resolved.rtcConfig);
      peer.pc = pc;
      peer.relayOnly = resolved.relayOnly;
      peer.pendingIce = [];
      peer.makingOffer = false;
      peer.ignoreOffer = false;

      const self = this;
      pc.onicecandidate = function (ev) {
        if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
        const cand = ev && ev.candidate
          ? {
              candidate: String(ev.candidate.candidate || ''),
              sdpMid: ev.candidate.sdpMid == null ? null : String(ev.candidate.sdpMid),
              sdpMLineIndex: ev.candidate.sdpMLineIndex == null ? null : ev.candidate.sdpMLineIndex
            }
          : null;
        if (cand) {
          if (utf8ByteLength(cand.candidate) > MAX_CANDIDATE_BYTES) return;
          if (peer.relayOnly && !isRelayCandidateString(cand.candidate)) return;
        }
        self._sendSignal(peer, { t: 'ice', candidate: cand });
      };

      pc.ontrack = function (ev) {
        if (peer.pc !== pc || self.isBlocked(peer.id)) return;
        const track = ev && ev.track;
        if (!track || track.kind !== 'audio') return;
        const stream =
          (ev.streams && ev.streams[0]) ||
          (typeof root.MediaStream === 'function' ? new root.MediaStream([track]) : { getAudioTracks: function () { return [track]; } });
        self._attachRemoteAudio(peer, stream);
      };

      const onFailed = function () {
        if (peer.pc !== pc) return;
        if (pc.iceConnectionState === 'failed' || pc.connectionState === 'failed') {
          self._cleanupPeerVoice(peer, false);
        }
      };
      pc.oniceconnectionstatechange = onFailed;
      pc.onconnectionstatechange = onFailed;

      if (asOfferer) {
        this._attachLocalTrackToPeer(peer, false);
      }
      return pc;
    },

    _getAudioTransceiver: function (pc) {
      if (!pc || typeof pc.getTransceivers !== 'function') return null;
      const list = pc.getTransceivers();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const kind = (t.sender && t.sender.track && t.sender.track.kind) || (t.receiver && t.receiver.track && t.receiver.track.kind) || t.kind;
        if (!kind || kind === 'audio') return t;
      }
      return null;
    },

    _attachLocalTrackToPeer: function (peer, renegotiate) {
      const pc = peer.pc;
      if (!pc || this.isBlocked(peer.id)) return;
      const track = this._getLiveMicTrack();

      let changed = false;
      const tx = this._getAudioTransceiver(pc);
      if (tx && tx.sender && typeof tx.sender.replaceTrack === 'function') {
        if (track && tx.sender.track !== track) {
          tx.sender.replaceTrack(track);
          if (tx.direction === 'recvonly' || tx.direction === 'inactive') {
            tx.direction = 'sendrecv';
            changed = true;
          }
        }
      } else if (track) {
        const senders = typeof pc.getSenders === 'function' ? pc.getSenders() : [];
        let audioSender = null;
        for (let i = 0; i < senders.length; i++) {
          if (senders[i].track && senders[i].track.kind === 'audio') {
            audioSender = senders[i];
            break;
          }
        }
        if (audioSender && typeof audioSender.replaceTrack === 'function') {
          if (audioSender.track !== track) audioSender.replaceTrack(track);
        } else if (typeof pc.addTrack === 'function') {
          pc.addTrack(track, this._localStream);
          changed = true;
        }
      } else if (!tx && typeof pc.addTransceiver === 'function') {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }

      if (renegotiate && changed && pc.signalingState === 'stable') {
        this._sendOffer(peer);
      }
    },

    _detachLocalTrackFromPeer: function (peer) {
      const pc = peer.pc;
      if (!pc) return;
      const tx = this._getAudioTransceiver(pc);
      if (tx && tx.sender && typeof tx.sender.replaceTrack === 'function') {
        try { tx.sender.replaceTrack(null); } catch (_e) {}
        if (tx.direction === 'sendrecv' || tx.direction === 'sendonly') {
          tx.direction = 'recvonly';
        }
      } else if (typeof pc.getSenders === 'function') {
        const senders = pc.getSenders();
        for (let i = 0; i < senders.length; i++) {
          if (senders[i] && typeof senders[i].replaceTrack === 'function') {
            try { senders[i].replaceTrack(null); } catch (_e) {}
          }
        }
      }
    },

    _sendOffer: function (peer) {
      const pc = peer.pc || this._createPeerConnection(peer, true);
      if (!pc || peer.makingOffer || this.isBlocked(peer.id)) return;
      peer.makingOffer = true;

      const self = this;
      const offerOpts = typeof pc.addTransceiver === 'function' ? undefined : { offerToReceiveAudio: true, offerToReceiveVideo: false };
      Promise.resolve()
        .then(function () { return pc.createOffer(offerOpts); })
        .then(function (offer) {
          if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
          if (!offer || !isValidAudioSdp(offer.sdp)) return;
          return pc.setLocalDescription(offer).then(function () {
            if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
            const sdp = (pc.localDescription && pc.localDescription.sdp) || offer.sdp;
            if (isValidAudioSdp(sdp)) self._sendSignal(peer, { t: 'offer', sdp });
          });
        })
        .catch(function () {})
        .then(function () { peer.makingOffer = false; });
    },

    _handleVoiceSignal: function (peer, msg) {
      const self = this;
      if (msg.t === 'ready') {
        if (!this._isPoliteWith(peer.id)) {
          if (peer.pc) {
            if (peer.pc.signalingState === 'have-local-offer' && peer.pc.localDescription && isValidAudioSdp(peer.pc.localDescription.sdp)) {
              this._sendSignal(peer, { t: 'offer', sdp: peer.pc.localDescription.sdp });
            } else if (peer.pc.signalingState === 'closed' || peer.pc.connectionState === 'failed' || peer.pc.iceConnectionState === 'failed') {
              this._cleanupPeerVoice(peer, false);
            }
          }
          if (!peer.pc && this._createPeerConnection(peer, true)) {
            this._sendOffer(peer);
          }
        }
        return;
      }

      const pc = peer.pc || this._createPeerConnection(peer, false);
      if (!pc) return;

      if (msg.t === 'offer') {
        const polite = this._isPoliteWith(peer.id);
        const collision = peer.makingOffer || pc.signalingState !== 'stable';
        peer.ignoreOffer = !polite && collision;
        if (peer.ignoreOffer) return;

        let prep = Promise.resolve();
        if (collision && polite && typeof pc.setLocalDescription === 'function') {
          prep = Promise.resolve(pc.setLocalDescription({ type: 'rollback' })).catch(function () {});
        }

        prep
          .then(function () {
            if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
            return pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
          })
          .then(function () {
            if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
            self._attachLocalTrackToPeer(peer, false);
            return self._drainPendingIce(peer).then(function () { return pc.createAnswer(); });
          })
          .then(function (answer) {
            if (!answer || peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
            if (!isValidAudioSdp(answer.sdp)) return;
            return pc.setLocalDescription(answer).then(function () {
              if (peer.pc !== pc || self.isBlocked(peer.id) || !self.isVoiceActive()) return;
              const sdp = (pc.localDescription && pc.localDescription.sdp) || answer.sdp;
              if (isValidAudioSdp(sdp)) self._sendSignal(peer, { t: 'answer', sdp });
            });
          })
          .catch(function () {});
        return;
      }

      if (msg.t === 'answer') {
        if (pc.signalingState !== 'have-local-offer') return;
        Promise.resolve()
          .then(function () { return pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp }); })
          .then(function () {
            if (peer.pc !== pc) return;
            return self._drainPendingIce(peer);
          })
          .catch(function () {});
        return;
      }

      if (msg.t === 'ice') {
        if (peer.ignoreOffer) return;
        if (peer.relayOnly && msg.candidate && !isRelayCandidateString(msg.candidate.candidate)) return;
        if (!pc.remoteDescription) {
          if (peer.pendingIce.length < MAX_PENDING_ICE) peer.pendingIce.push(msg.candidate);
          return;
        }
        if (typeof pc.addIceCandidate === 'function') {
          Promise.resolve(pc.addIceCandidate(msg.candidate)).catch(function () {});
        }
      }
    },

    _drainPendingIce: function (peer) {
      const pc = peer.pc;
      if (!pc || typeof pc.addIceCandidate !== 'function' || peer.pendingIce.length === 0) {
        return Promise.resolve();
      }
      const list = peer.pendingIce.splice(0, peer.pendingIce.length);
      return Promise.all(list.map(function (c) {
        return Promise.resolve(pc.addIceCandidate(c)).catch(function () {});
      }));
    },

    _sendSignal: function (peer, payload) {
      if (!peer || this.isBlocked(peer.id)) return false;
      const room = this._getRoom();
      if (!room || typeof room.send !== 'function') return false;
      if (utf8ByteLength(JSON.stringify(payload)) > MAX_SIGNAL_BYTES) return false;

      if (peer.outbox.length === 0 && room.send(peer.id, 'voice', payload)) {
        peer.outboxRetries = 0;
        return true;
      }

      if (payload.t === 'ready' || payload.t === 'bye') {
        if (peer.outbox.some((m) => m.t === payload.t)) return false;
      } else if (payload.t === 'offer' || payload.t === 'answer') {
        peer.outbox = peer.outbox.filter((m) => m.t !== payload.t);
      }
      if (peer.outbox.length >= MAX_OUTBOX) peer.outbox.shift();
      peer.outbox.push(payload);
      return false;
    },

    _flushOutboxes: function () {
      const room = this._getRoom();
      if (!room || typeof room.send !== 'function') return;
      this._peers.forEach((peer) => {
        if (peer.outbox.length === 0) return;
        if (this.isBlocked(peer.id)) {
          peer.outbox.length = 0;
          peer.outboxRetries = 0;
          return;
        }
        while (peer.outbox.length > 0) {
          if (room.send(peer.id, 'voice', peer.outbox[0])) {
            peer.outbox.shift();
            peer.outboxRetries = 0;
          } else {
            peer.outboxRetries++;
            if (peer.outboxRetries >= MAX_OUTBOX_RETRIES) {
              peer.outbox.length = 0;
              peer.outboxRetries = 0;
            }
            break;
          }
        }
      });
    },

    _teardownAllVoiceConnections: function (sendBye) {
      this._peers.forEach((peer) => this._cleanupPeerVoice(peer, sendBye));
    },

    _cleanupPeerVoice: function (peer, sendBye) {
      if (sendBye && peer.pc && !this.isBlocked(peer.id)) {
        const room = this._getRoom();
        if (room && typeof room.send === 'function') {
          try { room.send(peer.id, 'voice', { t: 'bye' }); } catch (_e) {}
        }
      }
      peer.outbox.length = 0;
      peer.outboxRetries = 0;
      peer.pendingIce.length = 0;
      peer.makingOffer = false;
      peer.ignoreOffer = false;
      peer.relayOnly = false;

      if (peer.pc) {
        const pc = peer.pc;
        peer.pc = null;
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        try { pc.close(); } catch (_e) {}
      }
      this._destroyPeerAudio(peer);
    },

    _shutdownVoice: function (sendBye) {
      this._micGen++;
      this._micPendingMode = null;
      this._micRequestPromise = null;
      this._micMode = 'off';
      this._micEnabled = false;
      this._listenEnabled = false;
      this._playbackBlocked = false;
      this._pttHeld = false;
      this._micMenuOpen = false;
      this._disarmPlaybackResume();
      this._stopMediaStream(this._localStream);
      this._localStream = null;
      this._teardownAllVoiceConnections(sendBye);
      if (this._audioCtx && typeof this._audioCtx.close === 'function') {
        try { this._audioCtx.close(); } catch (_e) {}
      }
      this._audioCtx = null;
    },

    _getLiveMicTrack: function () {
      if (!this._localStream || typeof this._localStream.getAudioTracks !== 'function') return null;
      const tracks = this._localStream.getAudioTracks();
      for (let i = 0; i < tracks.length; i++) {
        if (tracks[i] && tracks[i].readyState !== 'ended') return tracks[i];
      }
      return null;
    },

    _syncMicTrackEnabled: function () {
      const tx = this.isTransmitting();
      if (!this._localStream || typeof this._localStream.getAudioTracks !== 'function') return;
      const tracks = this._localStream.getAudioTracks();
      for (let i = 0; i < tracks.length; i++) {
        if (tracks[i]) tracks[i].enabled = tx;
      }
    },

    _watchLocalStreamEnd: function (stream) {
      const self = this;
      if (!stream || typeof stream.getAudioTracks !== 'function') return;
      const tracks = stream.getAudioTracks();
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (!track) continue;
        const onEnded = function () {
          if (self._localStream !== stream) return;
          if (!self._getLiveMicTrack()) {
            self.disableMic();
          }
        };
        track._awOnEnded = onEnded;
        if (typeof track.addEventListener === 'function') {
          track.addEventListener('ended', onEnded);
        } else {
          track.onended = onEnded;
        }
      }
    },

    _stopMediaStream: function (stream) {
      if (!stream || typeof stream.getTracks !== 'function') return;
      const tracks = stream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (!track) continue;
        if (track._awOnEnded) {
          if (typeof track.removeEventListener === 'function') {
            try { track.removeEventListener('ended', track._awOnEnded); } catch (_e) {}
          } else if (track.onended === track._awOnEnded) {
            track.onended = null;
          }
          track._awOnEnded = null;
        }
        if (typeof track.stop === 'function') {
          try { track.stop(); } catch (_e) {}
        }
      }
    },

    _getOrCreateAudioContext: function () {
      if (!this._audioCtx) {
        const Ctor = root.AudioContext || root.webkitAudioContext;
        if (typeof Ctor === 'function') {
          try {
            this._audioCtx = new Ctor();
          } catch (_e) {
            this._markPlaybackBlocked();
            return null;
          }
        }
      }
      return this._audioCtx;
    },

    _ensureAudioContext: function () {
      const self = this;
      const ctx = this._getOrCreateAudioContext();
      if (!ctx) return null;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          const res = ctx.resume();
          if (res && typeof res.then === 'function') {
            res
              .then(function () {
                if (self._audioCtx !== ctx) return;
                if (ctx.state === 'running') self._syncPlaybackBlockedState();
                else self._markPlaybackBlocked();
              })
              .catch(function () {
                if (self._audioCtx !== ctx) return;
                self._markPlaybackBlocked();
              });
          }
        } catch (_e) {
          this._markPlaybackBlocked();
        }
      }
      if (ctx.state === 'suspended') {
        this._markPlaybackBlocked();
      } else if (ctx.state === 'running') {
        this._syncPlaybackBlockedState();
      }
      return ctx;
    },

    _armPlaybackResume: function () {
      if (this._playbackResumeArmed || !root.addEventListener) return;
      this._playbackResumeArmed = true;
      for (let i = 0; i < GESTURE_EVENTS.length; i++) {
        root.addEventListener(GESTURE_EVENTS[i], this._onPlaybackGesture);
      }
    },

    _disarmPlaybackResume: function () {
      if (!this._playbackResumeArmed) return;
      this._playbackResumeArmed = false;
      if (root.removeEventListener) {
        for (let i = 0; i < GESTURE_EVENTS.length; i++) {
          root.removeEventListener(GESTURE_EVENTS[i], this._onPlaybackGesture);
        }
      }
    },

    _markPlaybackBlocked: function () {
      if (!this._listenEnabled) return;
      this._armPlaybackResume();
      if (!this._playbackBlocked) {
        this._playbackBlocked = true;
        this._emitVoiceChange();
        this._refreshMenu(false);
      }
    },

    _syncPlaybackBlockedState: function () {
      if (!this._listenEnabled) {
        this._disarmPlaybackResume();
        if (this._playbackBlocked) {
          this._playbackBlocked = false;
          this._emitVoiceChange();
          this._refreshMenu(false);
        }
        return;
      }
      let stillBlocked = false;
      if (this._audioCtx && this._audioCtx.state === 'suspended') {
        stillBlocked = true;
      }
      const hasAudioCtxCtor = typeof (root.AudioContext || root.webkitAudioContext) === 'function';
      this._peers.forEach((peer) => {
        if (peer.audioPlayBlocked) stillBlocked = true;
        if (peer.remoteStream && !peer.sourceNode && hasAudioCtxCtor && !this._audioCtx) {
          stillBlocked = true;
        }
      });

      if (stillBlocked) {
        this._armPlaybackResume();
      } else if (this._audioCtx && this._audioCtx.state === 'running') {
        this._disarmPlaybackResume();
      }

      if (this._playbackBlocked !== stillBlocked) {
        this._playbackBlocked = stillBlocked;
        this._emitVoiceChange();
        this._refreshMenu(false);
      }
    },

    _onPlaybackGesture: function () {
      if (!this._listenEnabled) {
        this._disarmPlaybackResume();
        return;
      }
      this.resumePlayback();
    },

    _updateAudioListener: function (camEl) {
      const listener = this._audioCtx && this._audioCtx.listener;
      if (!listener) return;

      setAudioParam(listener.positionX, this._camPos.x, listener, 'setPosition', [this._camPos.x, this._camPos.y, this._camPos.z]);
      setAudioParam(listener.positionY, this._camPos.y, null, null, null);
      setAudioParam(listener.positionZ, this._camPos.z, null, null, null);

      if (camEl && camEl.object3D && typeof camEl.object3D.getWorldQuaternion === 'function' && this._camQuat) {
        camEl.object3D.getWorldQuaternion(this._camQuat);
        this._camDir.set(0, 0, -1).applyQuaternion(this._camQuat).normalize();
        this._camUp.set(0, 1, 0).applyQuaternion(this._camQuat).normalize();
        setAudioParam(listener.forwardX, this._camDir.x, listener, 'setOrientation', [
          this._camDir.x, this._camDir.y, this._camDir.z,
          this._camUp.x, this._camUp.y, this._camUp.z
        ]);
        setAudioParam(listener.forwardY, this._camDir.y, null, null, null);
        setAudioParam(listener.forwardZ, this._camDir.z, null, null, null);
        setAudioParam(listener.upX, this._camUp.x, null, null, null);
        setAudioParam(listener.upY, this._camUp.y, null, null, null);
        setAudioParam(listener.upZ, this._camUp.z, null, null, null);
      }
    },

    _setupPeerAudioGraph: function (peer, stream, existingCtx) {
      const ctx = existingCtx || this._ensureAudioContext();
      if (!ctx || typeof ctx.createMediaStreamSource !== 'function' || typeof ctx.createPanner !== 'function' || typeof ctx.createGain !== 'function') {
        return;
      }
      if (peer.sourceNode) return;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const panner = ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = this.data.distanceModel || 'inverse';
        panner.refDistance = Math.max(0.05, Number(this.data.refDistance) || 1.0);
        panner.maxDistance = Math.max(panner.refDistance + 0.1, Number(this.data.maxDistance) || 20.0);
        panner.rolloffFactor = Math.max(0, Number(this.data.rolloffFactor) || 1.5);

        const gain = ctx.createGain();
        source.connect(panner);
        panner.connect(gain);
        gain.connect(ctx.destination);

        peer.sourceNode = source;
        peer.panner = panner;
        peer.gainNode = gain;
      } catch (_e) {}
    },

    _attachRemoteAudio: function (peer, stream) {
      const self = this;
      this._destroyPeerAudio(peer);
      peer.remoteStream = stream;

      if (root.document && typeof root.document.createElement === 'function') {
        try {
          const el = root.document.createElement('audio');
          el.autoplay = true;
          el.playsInline = true;
          el.muted = true;
          el.srcObject = stream;
          peer.audioEl = el;
          if (typeof el.play === 'function') {
            Promise.resolve()
              .then(function () { return el.play(); })
              .then(function () {
                if (peer.audioEl !== el) return;
                peer.audioPlayBlocked = false;
                self._syncPlaybackBlockedState();
              })
              .catch(function () {
                if (peer.audioEl !== el) return;
                peer.audioPlayBlocked = true;
                self._markPlaybackBlocked();
              });
          }
        } catch (_e) {}
      }

      if (this._listenEnabled) {
        this._setupPeerAudioGraph(peer, stream, null);
      }
      this._updatePeerGain(peer);
    },

    _updatePeerGain: function (peer) {
      const audible = this._listenEnabled && !this.isBlocked(peer.id) && !this.isMuted(peer.id);
      if (peer.remoteStream && typeof peer.remoteStream.getAudioTracks === 'function') {
        const tracks = peer.remoteStream.getAudioTracks();
        for (let i = 0; i < tracks.length; i++) {
          if (tracks[i]) tracks[i].enabled = audible;
        }
      }
      if (peer.gainNode && peer.gainNode.gain) {
        const tail = Number.isFinite(peer.distance)
          ? computeTailGain(peer.distance, this.data.refDistance, this.data.maxDistance)
          : 1;
        peer.gainNode.gain.value = audible ? tail : 0;
      }
    },

    _destroyPeerAudio: function (peer) {
      if (peer.sourceNode && typeof peer.sourceNode.disconnect === 'function') {
        try { peer.sourceNode.disconnect(); } catch (_e) {}
      }
      if (peer.panner && typeof peer.panner.disconnect === 'function') {
        try { peer.panner.disconnect(); } catch (_e) {}
      }
      if (peer.gainNode && typeof peer.gainNode.disconnect === 'function') {
        try { peer.gainNode.disconnect(); } catch (_e) {}
      }
      if (peer.audioEl) {
        try {
          if (typeof peer.audioEl.pause === 'function') peer.audioEl.pause();
          peer.audioEl.srcObject = null;
        } catch (_e) {}
      }
      peer.sourceNode = null;
      peer.panner = null;
      peer.gainNode = null;
      peer.audioEl = null;
      peer.audioPlayBlocked = false;
      peer.remoteStream = null;
    },

    _bindXrPtt: function () {
      this._unbindXrPtt();
      if (!this.el || typeof this.el.querySelector !== 'function') return;
      const hand = this.data.pttXrHand === 'right' ? '#right' : '#left';
      const el = this.el.querySelector(hand);
      if (!el || typeof el.addEventListener !== 'function') return;
      const btn = String(this.data.pttXrButton || 'xbutton').trim();
      if (!btn) return;
      this._xrEl = el;
      this._xrDownEvent = btn + 'down';
      this._xrUpEvent = btn + 'up';
      el.addEventListener(this._xrDownEvent, this._onXrPttDown);
      el.addEventListener(this._xrUpEvent, this._onXrPttUp);
    },

    _unbindXrPtt: function () {
      if (this._xrEl && typeof this._xrEl.removeEventListener === 'function') {
        if (this._xrDownEvent) this._xrEl.removeEventListener(this._xrDownEvent, this._onXrPttDown);
        if (this._xrUpEvent) this._xrEl.removeEventListener(this._xrUpEvent, this._onXrPttUp);
      }
      this._xrEl = null;
      this._xrDownEvent = '';
      this._xrUpEvent = '';
    },

    _isInVr: function () {
      if (!this.el) return false;
      if (typeof this.el.is === 'function' && this.el.is('vr-mode')) return true;
      if (this.el.renderer && this.el.renderer.xr && this.el.renderer.xr.isPresenting) return true;
      return false;
    },

    _getPttControlLabel: function () {
      if (this._isInVr()) {
        return 'Hold ' + formatXrControlLabel(this.data.pttXrHand, this.data.pttXrButton);
      }
      return 'Hold ' + formatKeyLabel(this.data.pttKey);
    },

    _onKeyDown: function (e) {
      if (this._micMode !== 'ptt' || !this._micEnabled) return;
      if (!e || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = String(this.data.pttKey || 'v').toLowerCase();
      if (!e.key || e.key.toLowerCase() !== key) return;
      if (isEditableTarget(e.target)) return;
      const menu = this.el.components && this.el.components['aw-menu'];
      if (menu && typeof menu._isKeyboardActive === 'function' && menu._isKeyboardActive()) return;
      this.setPttActive(true);
    },

    _onKeyUp: function (e) {
      if (!e || !e.key) return;
      const key = String(this.data.pttKey || 'v').toLowerCase();
      if (e.key.toLowerCase() !== key) return;
      this.setPttActive(false);
    },

    _onXrPttDown: function () {
      if (this._micMode !== 'ptt' || !this._micEnabled) return;
      this.setPttActive(true);
    },
    _onXrPttUp: function () { this.setPttActive(false); },
    _onWindowBlur: function () { this.setPttActive(false); },
    _onEnterVr: function () {
      this._refreshMenu(false);
      if (this._listenEnabled) this._onPlaybackGesture();
    },
    _onExitVr: function () {
      this.setPttActive(false);
      this._refreshMenu(false);
    },
    _onVisibilityChange: function () {
      if (root.document && root.document.hidden) this.setPttActive(false);
    },
    _onPageHide: function () { this._shutdownVoice(true); },

    _getMenu: function () {
      return (this.el && this.el.components && this.el.components['aw-menu']) || null;
    },

    _syncMenuRegistration: function () {
      const menu = this._getMenu();
      if (!menu || typeof menu.registerPanel !== 'function') return;
      if (!this.data.menuPanel) {
        this._unregisterMenuPanel();
        return;
      }
      if (this._menuRegistered) return;
      const self = this;
      const ok = menu.registerPanel({
        id: 'people',
        title: 'People',
        order: 20,
        getItems: function () { return self._buildPeoplePanelItems(); }
      });
      if (ok) this._menuRegistered = true;
    },

    _unregisterMenuPanel: function () {
      if (!this._menuRegistered) return;
      const menu = this._getMenu();
      if (menu && typeof menu.unregisterPanel === 'function') menu.unregisterPanel('people');
      this._menuRegistered = false;
    },

    _onIdentityChange: function () {
      this._refreshMenu();
    },

    _getIdentity: function () {
      if (this.el && this.el.components && this.el.components['aw-identity']) {
        return this.el.components['aw-identity'];
      }
      return root.AWorldsIdentity || null;
    },

    _resolvePeerPresentation: function (pid, peer, index) {
      const identity = this._getIdentity();
      const info = identity && typeof identity.getPeer === 'function' ? identity.getPeer(pid) : null;
      const resolvedName = identity && typeof identity.getPeerDisplayName === 'function'
        ? identity.getPeerDisplayName(pid)
        : (info && info.displayName) || null;
      const profile = info && info.profile && info.profile.verified ? info.profile : null;
      const monogramFn = root.AWorldsIdentity && root.AWorldsIdentity.protocol && root.AWorldsIdentity.protocol.profileMonogram;
      const monogram = profile && profile.name
        ? '[' + (typeof monogramFn === 'function' ? monogramFn(profile.name, info.keyId) : profile.name.slice(0, 2).toUpperCase()) + '] '
        : '';

      if (resolvedName) {
        return {
          label: monogram + resolvedName,
          info,
          profile
        };
      }
      if (info) {
        const num = typeof index === 'number' && index >= 0 ? index + 1 : 1;
        if (info.isFriend) return { label: 'Friend ' + num, info, profile };
        if (info.verified) return { label: 'Visitor ' + num, info, profile };
        const customAttr = peer && peer.rig && peer.rig.getAttribute ? peer.rig.getAttribute('data-aw-name') : '';
        if (typeof customAttr === 'string' && customAttr.trim()) {
          return { label: customAttr.trim().slice(0, 18), info, profile };
        }
        return { label: 'Guest ' + num, info, profile };
      }
      return {
        label: formatPeerLabel(pid, peer && peer.rig),
        info: null,
        profile: null
      };
    },

    _refreshMenu: function (resetPage) {
      const menu = this._getMenu();
      if (!menu || !this._menuRegistered) return;
      if (resetPage && typeof menu.selectPanel === 'function') menu.selectPanel('people');
      else if (typeof menu.refresh === 'function') menu.refresh();
    },

    _buildPeoplePanelItems: function () {
      const self = this;
      const listedIds = new Set();
      this._peers.forEach((_p, id) => listedIds.add(id));
      this._blocked.forEach((id) => listedIds.add(id));
      const sortedIds = Array.from(listedIds).sort();

      if (this._selectedPeerId) {
        const pid = this._selectedPeerId;
        const peer = this._peers.get(pid);
        const peerIdx = sortedIds.indexOf(pid);
        const pres = this._resolvePeerPresentation(pid, peer, peerIdx);
        const statusParts = [];
        if (pres.info && pres.info.isFriend) statusParts.push('Friend');
        else if (pres.profile) statusParts.push('Verified profile');
        if (this.isBlocked(pid)) statusParts.push('Blocked');
        if (this.isMuted(pid)) statusParts.push('Muted');
        if (this.isAvatarHidden(pid)) statusParts.push('Avatar hidden');
        if (peer && peer.inPersonalSpace) statusParts.push('Too close');
        if (statusParts.length === 0) statusParts.push(peer ? 'In room' : 'Not in room');

        const detailItems = [
          {
            type: 'button',
            id: 'people-back',
            label: '< Back to People',
            onClick: function () {
              self._selectedPeerId = null;
              self._refreshMenu(true);
            }
          },
          { type: 'heading', text: pres.label + ' (' + statusParts.join(', ') + ')' }
        ];
        if (pres.profile) {
          if (pres.profile.about) {
            detailItems.push({ type: 'text', text: pres.profile.about });
          }
          if (Array.isArray(pres.profile.links) && pres.profile.links.length > 0) {
            detailItems.push({ type: 'text', text: 'Links: ' + pres.profile.links.join(', ') });
          }
        }
        detailItems.push(
          {
            type: 'toggle',
            id: 'peer-mute',
            label: 'Mute voice',
            value: this.isMuted(pid),
            onChange: function (v) { self.setMuted(pid, v); }
          },
          {
            type: 'toggle',
            id: 'peer-hide-avatar',
            label: 'Hide avatar',
            value: this.isAvatarHidden(pid),
            onChange: function (v) { self.setAvatarHidden(pid, v); }
          },
          {
            type: 'toggle',
            id: 'peer-block',
            label: 'Block person',
            value: this.isBlocked(pid),
            onChange: function (v) { self.setBlocked(pid, v); }
          }
        );
        return detailItems;
      }

      const pttControl = this._getPttControlLabel();
      const transmitting = this.isTransmitting();

      if (this._micMenuOpen) {
        const micItems = [
          {
            type: 'button',
            id: 'mic-back',
            label: '< Back to People',
            onClick: function () {
              self._micMenuOpen = false;
              self._refreshMenu(true);
            }
          },
          { type: 'heading', text: this._formatMicSummary(pttControl, transmitting) },
          {
            type: 'button',
            id: 'voice-mic-off',
            label: this._micMode === 'off' ? 'Off (Current)' : 'Off',
            primary: this._micMode === 'off',
            onClick: function () {
              self.setMicMode('off');
              self._micMenuOpen = false;
              self._refreshMenu(true);
            }
          },
          {
            type: 'button',
            id: 'voice-mic-on',
            label: this._micMode === 'on'
              ? (transmitting ? 'On · Transmitting (Current)' : 'On (Current)')
              : 'On',
            primary: this._micMode === 'on',
            onClick: function () {
              self.setMicMode('on').then(function (ok) {
                if (ok) {
                  self._micMenuOpen = false;
                  self._refreshMenu(true);
                }
              });
            }
          },
          {
            type: 'button',
            id: 'voice-mic-ptt',
            label: 'Push-to-talk (' + pttControl + ')' + (this._micMode === 'ptt' ? (transmitting ? ' · Transmitting' : ' (Current)') : ''),
            primary: this._micMode === 'ptt',
            onClick: function () {
              self.setMicMode('ptt').then(function (ok) {
                if (ok) {
                  self._micMenuOpen = false;
                  self._refreshMenu(true);
                }
              });
            }
          }
        ];
        if (this._lastError) micItems.push({ type: 'text', text: this._lastError });
        return micItems;
      }

      const modeLabels = { all: 'All', fallback: 'Robots', hidden: 'Hidden' };
      const items = [
        { type: 'heading', text: 'Voice & Safety' },
        {
          type: 'toggle',
          id: 'voice-listen',
          label: 'Hear others',
          value: this._listenEnabled,
          onChange: function (v) { self.setListenEnabled(v); }
        }
      ];

      if (this._listenEnabled && this._playbackBlocked) {
        items.push({
          type: 'button',
          id: 'voice-resume-audio',
          label: 'Audio paused — select or press a key to hear others',
          primary: true,
          onClick: function () { self.resumePlayback(); }
        });
      }

      items.push(
        {
          type: 'button',
          id: 'voice-mic',
          label: this._formatMicSummary(pttControl, transmitting),
          primary: transmitting,
          onClick: function () {
            self._selectedPeerId = null;
            self._micMenuOpen = true;
            self._refreshMenu(true);
          }
        },
        {
          type: 'toggle',
          id: 'safety-space',
          label: 'Personal space',
          value: this._personalSpaceEnabled,
          onChange: function (v) { self.setPersonalSpaceEnabled(v); }
        },
        {
          type: 'button',
          id: 'safety-avatars',
          label: 'Avatars: ' + (modeLabels[this._avatarFilter] || 'All'),
          onClick: function () {
            const idx = (AVATAR_MODES.indexOf(self._avatarFilter) + 1) % AVATAR_MODES.length;
            self.setAvatarFilter(AVATAR_MODES[idx]);
          }
        }
      );

      if (this._lastError) items.push({ type: 'text', text: this._lastError });

      items.push({ type: 'heading', text: 'People (' + this._peers.size + ')' });
      if (sortedIds.length === 0) {
        items.push({ type: 'text', text: 'No other visitors in this room.' });
      } else {
        for (let i = 0; i < sortedIds.length; i++) {
          const pid = sortedIds[i];
          const peer = this._peers.get(pid);
          const pres = this._resolvePeerPresentation(pid, peer, i);
          const tags = [];
          if (pres.info && pres.info.isFriend) tags.push('Friend');
          else if (pres.profile) tags.push('Verified');
          if (this.isBlocked(pid)) tags.push('Blocked');
          if (this.isMuted(pid)) tags.push('Muted');
          if (this.isAvatarHidden(pid)) tags.push('Hidden');
          const suffix = tags.length ? ' [' + tags.join(', ') + ']' : '';
          items.push({
            type: 'button',
            id: 'person-' + pid,
            label: pres.label + suffix,
            onClick: function () {
              self._micMenuOpen = false;
              self._selectedPeerId = pid;
              self._refreshMenu(true);
            }
          });
        }
      }
      return items;
    },

    _formatMicSummary: function (pttControl, transmitting) {
      if (this._micPendingMode) return 'Microphone: Requesting permission...';
      if (this._micMode === 'on') {
        return transmitting ? 'Microphone: On · Transmitting' : 'Microphone: On';
      }
      if (this._micMode === 'ptt') {
        return transmitting
          ? 'Microphone: Push-to-talk · Transmitting (' + pttControl + ')'
          : 'Microphone: Push-to-talk (' + pttControl + ')';
      }
      return 'Microphone: Off';
    },

    _emit: function (name, detail) {
      if (!this.el) return;
      if (typeof this.el.emit === 'function') {
        this.el.emit(name, detail, true);
      } else if (typeof this.el.dispatchEvent === 'function') {
        this.el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
      }
    },

    _emitVoiceChange: function () {
      const s = this.getState();
      this._emit('aw-voice-change', {
        listenEnabled: s.listenEnabled,
        playbackBlocked: s.playbackBlocked,
        micMode: s.micMode,
        micEnabled: s.micEnabled,
        pttEnabled: s.pttEnabled,
        pttHeld: s.pttHeld,
        pttControl: s.pttControl,
        transmitting: s.transmitting,
        personalSpaceEnabled: s.personalSpaceEnabled,
        avatarFilter: s.avatarFilter
      });
    },

    _emitError: function (code, message) {
      this._emit('aw-voice-error', { code, message });
    },

    _emitPeerSafety: function (peer) {
      this._emit('aw-peer-safety-change', {
        id: peer.id,
        muted: this.isMuted(peer.id),
        blocked: this.isBlocked(peer.id),
        avatarHidden: this.isAvatarHidden(peer.id),
        inPersonalSpace: peer.inPersonalSpace,
        visible: peer.visible
      });
    }
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
