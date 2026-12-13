/* global AFRAME, THREE, NAF, easyrtc */
/* Shared A-Worlds room presence, negotiated WebRTC data channel, and remote pose sync. */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  var CHANNEL_ID = 64;
  var CHANNEL_LABEL = 'aw-room';
  var MAX_MESSAGE_BYTES = 16384; // 16 KiB total JSON UTF-8 bytes
  var MAX_BUFFERED_AMOUNT = 65536; // 64 KiB backpressure threshold
  var POSE_INTERVAL_MS = 80; // 12.5 Hz moving pose sync
  var POSE_KEEPALIVE_MS = 1000; // 1 Hz idle heartbeat
  var INTERP_RATE = 14; // exponential damping rate (1/s)
  var TELEPORT_SNAP_SQ = 16; // snap if > 4m jump
  var RECONNECT_BASE_MS = 1000;
  var RECONNECT_MAX_MS = 15000;
  var RECONNECT_MAX_ATTEMPTS = 10;
  var LEGACY_JOIN_FALLBACK_MS = 2000;

  var TEMPLATE_ID = '#visitor-robot-v1';
  var COLORS = [0x56c2ad, 0x729bf5, 0xefab61, 0xe27da8, 0xa595ef, 0xaec969, 0xec796f, 0x66c7e1];

  var VENDOR_SCRIPTS = [
    {
      global: 'io',
      src: 'https://cdn.jsdelivr.net/npm/socket.io-client@4.8.4/dist/socket.io.min.js',
      integrity: 'sha384-fBrXvbDtHoeKWJ/hcA6M+YGueiDW+h45I7V6F2kD1S8bOkrF9rZYPLVkCR6BLR/1'
    },
    {
      global: 'NAF',
      src: 'https://cdn.jsdelivr.net/npm/networked-aframe@0.14.3/dist/networked-aframe.min.js',
      integrity: 'sha384-vjyzizGdx9JQNFZt+LsRQDFowACHsSSO4oI8S3d7bXMDHfQrOl8W/HHfX/utpsey'
    },
    {
      global: 'easyrtc',
      src: 'https://cdn.jsdelivr.net/npm/open-easyrtc@2.1.8/api/easyrtc.js',
      integrity: 'sha384-E74Jf8LerNEYjORZIYeYt2sRp2ImuagDd7Uqri7HPoHq3k5DQxM+QCxZrWhrlni6'
    }
  ];

  var PEER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
  var ROOM_NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/;
  var ICE_URL_RE = /^(stuns?|turns?):[^\s\u0000-\u001f\u007f]+$/i;
  var PUBLIC_KINDS = Object.freeze({ portal: true, avatar: true, identity: true, voice: true });
  var ALL_KINDS = Object.freeze({ pose: true, portal: true, avatar: true, identity: true, voice: true });
  var LOOPBACK_HOSTS = Object.freeze({ localhost: true, '127.0.0.1': true, '::1': true, '[::1]': true });

  var textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function utf8ByteLength(str) {
    if (typeof str !== 'string') return Infinity;
    if (textEncoder) return textEncoder.encode(str).length;
    var bytes = 0;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) bytes += 1;
      else if (c < 0x800) bytes += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { bytes += 4; i++; }
      else bytes += 3;
    }
    return bytes;
  }

  function isValidPeerId(id) {
    return typeof id === 'string' && PEER_ID_RE.test(id);
  }

  function sanitizeRoom(room) {
    if (typeof room !== 'string') return 'default';
    var trimmed = room.trim();
    return ROOM_NAME_RE.test(trimmed) ? trimmed : 'default';
  }

  function validateServerUrl(raw, baseHref) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      var u = new URL(raw.trim(), baseHref || (root.location && root.location.href) || 'https://localhost/');
      if (u.username || u.password) return null;
      if (u.protocol === 'https:') return u.origin;
      if (u.protocol === 'http:' && LOOPBACK_HOSTS[u.hostname.toLowerCase()]) return u.origin;
      return null;
    } catch (_) {
      return null;
    }
  }

  function parseBoolean(val) {
    if (typeof val === 'boolean') return val;
    if (typeof val !== 'string') return false;
    var s = val.trim().toLowerCase();
    return s === '' || s === 'true' || s === '1' || s === 'yes';
  }

  function sanitizeIceEntry(entry) {
    if (typeof entry === 'string') {
      var single = entry.trim();
      return ICE_URL_RE.test(single) ? { urls: single } : null;
    }
    if (!entry || typeof entry !== 'object') return null;
    var rawUrls = entry.urls !== undefined ? entry.urls : entry.url;
    var urls = null;
    if (typeof rawUrls === 'string') {
      var s = rawUrls.trim();
      if (!ICE_URL_RE.test(s)) return null;
      urls = s;
    } else if (Array.isArray(rawUrls) && rawUrls.length > 0 && rawUrls.length <= 16) {
      urls = [];
      for (var i = 0; i < rawUrls.length; i++) {
        if (typeof rawUrls[i] !== 'string' || !ICE_URL_RE.test(rawUrls[i].trim())) return null;
        urls.push(rawUrls[i].trim());
      }
    } else {
      return null;
    }
    var out = { urls: urls };
    if (typeof entry.username === 'string' && entry.username.length <= 256) out.username = entry.username;
    if (typeof entry.credential === 'string' && entry.credential.length <= 256) out.credential = entry.credential;
    if (entry.credentialType === 'password') out.credentialType = 'password';
    return out;
  }

  function parseIceServers(input) {
    if (!input) return null;
    var list = input;
    if (typeof input === 'string') {
      var trimmed = input.trim();
      if (!trimmed) return null;
      if (trimmed[0] === '[' || trimmed[0] === '{') {
        try {
          list = JSON.parse(trimmed);
        } catch (_) {
          return null;
        }
      } else {
        list = trimmed.split(/[\s,]+/).filter(Boolean);
      }
    }
    if (list && typeof list === 'object' && !Array.isArray(list) && Array.isArray(list.iceServers)) {
      list = list.iceServers;
    }
    if (!Array.isArray(list) || list.length === 0 || list.length > 16) return null;
    var result = [];
    for (var i = 0; i < list.length; i++) {
      var clean = sanitizeIceEntry(list[i]);
      if (!clean) return null;
      result.push(clean);
    }
    return result;
  }

  function applyIceConfig(rtc, cfg) {
    if (!rtc) return;
    var relayOnly = Boolean(cfg && cfg.relayOnly);
    var iceServers = cfg && Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0 ? cfg.iceServers : null;
    if (typeof rtc.setPeerConnectionConfig === 'function') {
      rtc.setPeerConnectionConfig({
        iceTransportPolicy: relayOnly ? 'relay' : 'all',
        voiceActivityDetection: true
      });
    }
    if (iceServers) {
      if (typeof rtc.setUseFreshIceEachPeerConnection === 'function') {
        rtc.setUseFreshIceEachPeerConnection(false);
      }
      if (typeof rtc.setIceUsedInCalls === 'function') {
        rtc.setIceUsedInCalls({ iceServers: iceServers.map(function (e) { return Object.assign({}, e); }) });
      }
    } else if (typeof rtc.setUseFreshIceEachPeerConnection === 'function') {
      rtc.setUseFreshIceEachPeerConnection(true);
    }
  }

  function validateNafPacket(from, type, packet, localClientId) {
    if (!isValidPeerId(from) || from === localClientId) return null;
    var d = type === 'u' ? packet : (type === 'um' && packet && Array.isArray(packet.d) && packet.d.length === 1 ? packet.d[0] : null);
    if (!d || d.template !== TEMPLATE_ID || d.owner !== from) return null;
    var parts = {};
    var limits = [[0, 32], [1, 361]];
    for (var idx = 0; idx < limits.length; idx++) {
      var key = limits[idx][0];
      var limit = limits[idx][1];
      var v = d.components && d.components[key];
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) &&
          Math.abs(v.x) <= limit && Math.abs(v.y) <= limit && Math.abs(v.z) <= limit) {
        parts[key] = { x: v.x, y: v.y, z: v.z };
      }
    }
    var color = d.components && d.components[2];
    if (Number.isInteger(color) && color >= 0 && color < COLORS.length) {
      parts[2] = color;
    }
    var full = d.isFirstSync === true;
    if (full && (!parts[0] || !parts[1] || parts[2] === undefined)) return null;
    if (full) {
      parts.position = parts[0];
      parts.rotation = parts[1];
    }
    return {
      networkId: 'visitor-' + from,
      creator: from,
      owner: from,
      lastOwnerTime: 0,
      template: TEMPLATE_ID,
      persistent: false,
      parent: null,
      components: parts,
      isFirstSync: full
    };
  }

  function validatePoseTuple(arr, maxXZ, minY, maxY) {
    if (!Array.isArray(arr) || arr.length !== 7) return null;
    for (var i = 0; i < 7; i++) {
      if (typeof arr[i] !== 'number' || !Number.isFinite(arr[i])) return null;
    }
    if (Math.abs(arr[0]) > maxXZ || arr[1] < minY || arr[1] > maxY || Math.abs(arr[2]) > maxXZ) return null;
    var qLenSq = arr[3] * arr[3] + arr[4] * arr[4] + arr[5] * arr[5] + arr[6] * arr[6];
    if (qLenSq < 0.5 || qLenSq > 1.5) return null;
    var inv = 1 / Math.sqrt(qLenSq);
    return [arr[0], arr[1], arr[2], arr[3] * inv, arr[4] * inv, arr[5] * inv, arr[6] * inv];
  }

  function validatePosePayload(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    var r = validatePoseTuple(data.r, 500, -500, 500);
    var h = validatePoseTuple(data.h, 2.5, -0.5, 3.0);
    if (!r || !h) return null;
    var l = null;
    var rt = null;
    if (data.l !== undefined && data.l !== null) {
      l = validatePoseTuple(data.l, 2.5, -0.5, 3.0);
      if (!l) return null;
    }
    if (data.rt !== undefined && data.rt !== null) {
      rt = validatePoseTuple(data.rt, 2.5, -0.5, 3.0);
      if (!rt) return null;
    }
    return { r: r, h: h, l: l, rt: rt };
  }

  function roundPos(n) { return Math.round(n * 1000) / 1000; }
  function roundQuat(n) { return Math.round(n * 10000) / 10000; }

  function packTuple(pos, quat) {
    return [
      roundPos(pos.x), roundPos(pos.y), roundPos(pos.z),
      roundQuat(quat.x), roundQuat(quat.y), roundQuat(quat.z), roundQuat(quat.w)
    ];
  }

  function tupleChanged(a, b) {
    if (!a && !b) return false;
    if (!a || !b) return true;
    var dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
    if (dx * dx + dy * dy + dz * dz > 4e-6) return true; // > 2mm
    var dot = Math.abs(a[3] * b[3] + a[4] * b[4] + a[5] * b[5] + a[6] * b[6]);
    return dot < 0.99995;
  }

  function poseChanged(a, b) {
    if (!a || !b) return true;
    return tupleChanged(a.r, b.r) || tupleChanged(a.h, b.h) || tupleChanged(a.l, b.l) || tupleChanged(a.rt, b.rt);
  }

  function encodeEnvelope(kind, data) {
    if (ALL_KINDS[kind] !== true) return null;
    var json;
    try {
      json = JSON.stringify({ k: kind, d: data === undefined ? null : data });
    } catch (_) {
      return null;
    }
    if (typeof json !== 'string') return null;
    var bytes = utf8ByteLength(json);
    if (bytes > MAX_MESSAGE_BYTES) return null;
    return { json: json, bytes: bytes };
  }

  function decodeEnvelope(raw) {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_MESSAGE_BYTES) return null;
    if (utf8ByteLength(raw) > MAX_MESSAGE_BYTES) return null;
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    var kind = parsed.k;
    if (typeof kind !== 'string' || ALL_KINDS[kind] !== true) return null;
    return { kind: kind, data: parsed.d };
  }

  function emitSceneEvent(scene, name, detail) {
    if (!scene) return;
    if (typeof scene.emit === 'function') {
      scene.emit(name, detail, false);
    } else if (typeof scene.dispatchEvent === 'function' && typeof root.CustomEvent === 'function') {
      scene.dispatchEvent(new root.CustomEvent(name, { detail: detail, bubbles: false }));
    }
  }

  function setEntityVisible(el, vis) {
    if (!el) return;
    var want = Boolean(vis);
    var curAttr = typeof el.getAttribute === 'function' ? el.getAttribute('visible') : undefined;
    var curVis = curAttr !== undefined ? (curAttr !== false && curAttr !== 'false') : (el.object3D ? Boolean(el.object3D.visible) : undefined);
    if (curVis !== want && typeof el.setAttribute === 'function') el.setAttribute('visible', want);
    if (el.object3D && el.object3D.visible !== want) el.object3D.visible = want;
  }

  function lerpTupleInto(obj, target, alpha, snap, THREE_LIB) {
    if (!obj || !target) return;
    if (snap) {
      obj.position.set(target[0], target[1], target[2]);
      obj.quaternion.set(target[3], target[4], target[5], target[6]);
      return;
    }
    var dx = target[0] - obj.position.x;
    var dy = target[1] - obj.position.y;
    var dz = target[2] - obj.position.z;
    if (dx * dx + dy * dy + dz * dz > TELEPORT_SNAP_SQ) {
      obj.position.set(target[0], target[1], target[2]);
      obj.quaternion.set(target[3], target[4], target[5], target[6]);
      return;
    }
    obj.position.x += dx * alpha;
    obj.position.y += dy * alpha;
    obj.position.z += dz * alpha;
    if (THREE_LIB && typeof obj.quaternion.slerp === 'function') {
      var tq = lerpTupleInto._q || (lerpTupleInto._q = new THREE_LIB.Quaternion());
      tq.set(target[3], target[4], target[5], target[6]);
      obj.quaternion.slerp(tq, alpha);
    } else {
      // Pure fallback linear-nlerp when THREE is mocked without slerp
      var q = obj.quaternion;
      var dot = q.x * target[3] + q.y * target[4] + q.z * target[5] + q.w * target[6];
      var s = dot < 0 ? -1 : 1;
      var nx = q.x + (s * target[3] - q.x) * alpha;
      var ny = q.y + (s * target[4] - q.y) * alpha;
      var nz = q.z + (s * target[5] - q.z) * alpha;
      var nw = q.w + (s * target[6] - q.w) * alpha;
      var inv = 1 / (Math.hypot(nx, ny, nz, nw) || 1);
      q.x = nx * inv; q.y = ny * inv; q.z = nz * inv; q.w = nw * inv;
    }
  }

  function readScriptConfig(doc, dsOverride) {
    var script = doc && doc.currentScript;
    var ds = dsOverride || (script && script.dataset) || {};
    var metaServer = doc && doc.querySelector && doc.querySelector('meta[name="presence-server"]');
    var metaIce = doc && doc.querySelector && doc.querySelector('meta[name="presence-ice"]');
    var metaRelay = doc && doc.querySelector && doc.querySelector('meta[name="presence-relay-only"]');
    var rawServer = ds.server || (metaServer && metaServer.content) || '';
    var rawIce = ds.ice || (metaIce && metaIce.content) || '';
    var rawRelay = ds.relayOnly !== undefined ? ds.relayOnly : (metaRelay ? metaRelay.content : '');
    var autoConnect = ds.autoConnect !== 'false';
    return {
      room: sanitizeRoom(ds.room || 'default'),
      rawServer: rawServer,
      server: validateServerUrl(rawServer),
      iceServers: parseIceServers(rawIce),
      relayOnly: rawRelay !== '' ? parseBoolean(rawRelay) : false,
      autoConnect: autoConnect
    };
  }

  function registerLegacyRobot(AF) {
    if (!AF || !AF.THREE) return;
    var THREE_LIB = AF.THREE;

    function roundedBox(width, height, depth, radius, bevel) {
      var x = width / 2 - bevel;
      var y = height / 2 - bevel;
      var r = radius - bevel;
      var shape = new THREE_LIB.Shape();
      shape.moveTo(-x + r, -y);
      shape.lineTo(x - r, -y);
      shape.quadraticCurveTo(x, -y, x, -y + r);
      shape.lineTo(x, y - r);
      shape.quadraticCurveTo(x, y, x - r, y);
      shape.lineTo(-x + r, y);
      shape.quadraticCurveTo(-x, y, -x, y - r);
      shape.lineTo(-x, -y + r);
      shape.quadraticCurveTo(-x, -y, -x + r, -y);
      return new THREE_LIB.ExtrudeGeometry(shape, {
        depth: depth - 2 * bevel, bevelThickness: bevel, bevelSize: bevel,
        bevelSegments: 3, curveSegments: 5
      }).translate(0, 0, bevel - depth / 2);
    }

    if (!AF.components || !AF.components['visitor-robot']) {
      var shell = roundedBox(0.44, 0.36, 0.34, 0.095, 0.028);
      var bezel = roundedBox(0.37, 0.22, 0.05, 0.07, 0.013);
      var visor = roundedBox(0.33, 0.168, 0.036, 0.054, 0.009);
      var light = roundedBox(0.244, 0.020, 0.014, 0.009, 0.004);
      var collar = new THREE_LIB.CylinderGeometry(0.113, 0.147, 0.062, 24);
      var dark = new THREE_LIB.MeshStandardMaterial({ color: 0x33394c, roughness: 0.48 });
      var glass = new THREE_LIB.MeshStandardMaterial({ color: 0x101421, roughness: 0.32 });
      var glow = new THREE_LIB.MeshBasicMaterial({ color: 0xe4f6ff });

      AF.registerComponent('visitor-robot', {
        schema: { type: 'int', default: 0 },
        init: function () {
          if (this.el.hasAttribute('visitor-pose')) return;
          this.paint = new THREE_LIB.MeshStandardMaterial({ roughness: 0.46, emissiveIntensity: 0.24 });
          var head = new THREE_LIB.Group();
          var piece = function (geometry, material, y, z) {
            var mesh = new THREE_LIB.Mesh(geometry, material);
            mesh.position.set(0, y, z);
            head.add(mesh);
          };
          piece(shell, this.paint, 0, 0);
          piece(bezel, dark, -0.006, -0.164);
          piece(visor, glass, -0.006, -0.188);
          piece(light, glow, -0.012, -0.207);
          piece(collar, dark, -0.234, 0.014);
          this.el.setObject3D('robot', head);
        },
        update: function () {
          if (!this.paint) return;
          var color = COLORS[this.data] !== undefined ? COLORS[this.data] : COLORS[0];
          this.paint.color.setHex(color);
          this.paint.emissive.setHex(color);
        },
        remove: function () {
          this.el.removeObject3D('robot');
          if (this.paint) this.paint.dispose();
        }
      });
    }

    if (!AF.components || !AF.components['visitor-pose']) {
      AF.registerComponent('visitor-pose', {
        init: function () {
          this.quaternion = new THREE_LIB.Quaternion();
          this.el.object3D.rotation.order = 'YXZ';
        },
        play: function () { this.follow(); },
        tick: function () { this.follow(); },
        follow: function () {
          var camera = this.el.sceneEl && this.el.sceneEl.camera;
          if (!camera) return;
          camera.getWorldPosition(this.el.object3D.position);
          camera.getWorldQuaternion(this.quaternion);
          this.el.object3D.quaternion.copy(this.quaternion);
        }
      });
    }
  }

  function loadVendorScript(doc, spec) {
    if (root[spec.global]) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = doc.createElement('script');
      script.src = spec.src;
      script.integrity = spec.integrity;
      script.crossOrigin = 'anonymous';
      script.onload = resolve;
      script.onerror = reject;
      doc.head.appendChild(script);
    });
  }

  function createRoomManager(env) {
    var g = env || root;
    var doc = g.document || null;
    var scene = null;
    var peers = new Map();
    var blocked = new Set();
    var localClientId = '';
    var ready = false;
    var activeConfig = { server: null, room: 'default', iceServers: null, relayOnly: false };
    var localPoseEl = null;
    var lastSentPose = null;
    var lastSentAt = -POSE_INTERVAL_MS;
    var manualDisconnect = false;
    var reconnectTimer = null;
    var reconnectAttempts = 0;
    var nafWrapped = false;
    var bodyBound = false;
    var started = false;
    var adapterHooked = null;

    function getAF() { return g.AFRAME || null; }
    function getNAF() { return g.NAF || null; }
    function getRTC() { return g.easyrtc || null; }
    function hasAwAvatar() {
      var af = getAF();
      return Boolean(af && af.components && af.components['aw-avatar']);
    }

    function getLegacyEntity(id) {
      var naf = getNAF();
      if (naf && naf.entities && typeof naf.entities.getEntity === 'function') {
        var found = naf.entities.getEntity('visitor-' + id);
        if (found) return found;
      }
      if (doc && typeof doc.getElementById === 'function') {
        return doc.getElementById('naf-visitor-' + id);
      }
      return null;
    }

    function isPeerSafetyHidden(peer) {
      return Boolean(peer && peer.rig && typeof peer.rig.hasAttribute === 'function' && peer.rig.hasAttribute('aw-safety-hidden'));
    }

    function syncPeerVisibility(id) {
      var peer = peers.get(id);
      var legacy = getLegacyEntity(id);
      if (blocked.has(id) || isPeerSafetyHidden(peer)) {
        if (peer) setEntityVisible(peer.rig, false);
        if (legacy) setEntityVisible(legacy, false);
        return;
      }
      var showRemoteAvatar = Boolean(peer && peer.hasPose && hasAwAvatar());
      if (peer) setEntityVisible(peer.rig, showRemoteAvatar);
      if (legacy) setEntityVisible(legacy, !showRemoteAvatar);
    }

    function createRemoteRig(id) {
      if (!doc || !scene) return null;
      var rig = doc.createElement('a-entity');
      var headId = 'aw-remote-head-' + id;
      var leftId = 'aw-remote-left-' + id;
      var rightId = 'aw-remote-right-' + id;

      rig.setAttribute('aw-remote', id);
      rig.setAttribute('data-peer-id', id);
      rig.setAttribute('visible', false);

      var headEl = doc.createElement('a-entity');
      headEl.setAttribute('id', headId);
      headEl.setAttribute('data-aw-role', 'head');
      headEl.setAttribute('position', '0 1.6 0');

      var leftEl = doc.createElement('a-entity');
      leftEl.setAttribute('id', leftId);
      leftEl.setAttribute('data-aw-role', 'left');
      leftEl.setAttribute('position', '-0.25 1.1 -0.25');

      var rightEl = doc.createElement('a-entity');
      rightEl.setAttribute('id', rightId);
      rightEl.setAttribute('data-aw-role', 'right');
      rightEl.setAttribute('position', '0.25 1.1 -0.25');

      rig.appendChild(headEl);
      rig.appendChild(leftEl);
      rig.appendChild(rightEl);

      rig.setAttribute('aw-avatar', {
        src: '',
        firstPersonHide: false,
        trackHands: 'always',
        camera: '#' + headId,
        leftHand: '',
        rightHand: ''
      });

      scene.appendChild(rig);
      return {
        rig: rig,
        headEl: headEl,
        leftEl: leftEl,
        rightEl: rightEl,
        headSelector: '#' + headId,
        leftSelector: '#' + leftId,
        rightSelector: '#' + rightId
      };
    }

    function closePeerChannel(peer) {
      if (!peer || !peer.dc) return;
      var dc = peer.dc;
      peer.dc = null;
      peer.pc = null;
      dc.onopen = null;
      dc.onclose = null;
      dc.onerror = null;
      dc.onmessage = null;
      try { dc.close(); } catch (_) {}
    }

    function sendInternal(peer, kind, data) {
      if (!peer || !peer.dc || blocked.has(peer.id)) return false;
      var dc = peer.dc;
      if (dc.readyState !== 'open') return false;
      var encoded = encodeEnvelope(kind, data);
      if (!encoded) return false;
      var buffered = typeof dc.bufferedAmount === 'number' ? dc.bufferedAmount : 0;
      if (buffered >= MAX_BUFFERED_AMOUNT || buffered + encoded.bytes > MAX_BUFFERED_AMOUNT) {
        return false;
      }
      try {
        dc.send(encoded.json);
        return true;
      } catch (_) {
        return false;
      }
    }

    function handleIncomingChannelMessage(id, raw) {
      if (blocked.has(id)) return;
      var msg = decodeEnvelope(raw);
      if (!msg) return;
      if (msg.kind === 'pose') {
        var pose = validatePosePayload(msg.data);
        if (!pose) return;
        var peer = peers.get(id);
        if (!peer) return;
        var firstPose = !peer.hasPose;
        var leftJustTracked = Boolean(pose.l && !peer.trackedLeft);
        var rightJustTracked = Boolean(pose.rt && !peer.trackedRight);
        peer.targetPose = pose;
        peer.hasPose = true;

        var wantLeft = Boolean(pose.l);
        var wantRight = Boolean(pose.rt);
        if (wantLeft !== peer.trackedLeft) {
          peer.trackedLeft = wantLeft;
          if (peer.rig) peer.rig.setAttribute('aw-avatar', 'leftHand', wantLeft ? peer.leftSelector : '');
        }
        if (wantRight !== peer.trackedRight) {
          peer.trackedRight = wantRight;
          if (peer.rig) peer.rig.setAttribute('aw-avatar', 'rightHand', wantRight ? peer.rightSelector : '');
        }

        if (firstPose) {
          if (peer.rig) peer.rig.setAttribute('aw-person', '');
          var af = getAF();
          var tl = af && af.THREE;
          lerpTupleInto(peer.rig && peer.rig.object3D, pose.r, 1, true, tl);
          lerpTupleInto(peer.headEl && peer.headEl.object3D, pose.h, 1, true, tl);
          if (pose.l) lerpTupleInto(peer.leftEl && peer.leftEl.object3D, pose.l, 1, true, tl);
          if (pose.rt) lerpTupleInto(peer.rightEl && peer.rightEl.object3D, pose.rt, 1, true, tl);
          syncPeerVisibility(id);
        } else {
          var af2 = getAF();
          var tl2 = af2 && af2.THREE;
          if (leftJustTracked && pose.l) lerpTupleInto(peer.leftEl && peer.leftEl.object3D, pose.l, 1, true, tl2);
          if (rightJustTracked && pose.rt) lerpTupleInto(peer.rightEl && peer.rightEl.object3D, pose.rt, 1, true, tl2);
        }
        return;
      }
      emitSceneEvent(scene, 'aw-peer-message', { id: id, kind: msg.kind, data: msg.data });
    }

    function attachChannel(id) {
      var peer = peers.get(id);
      var rtc = getRTC();
      if (!peer || !rtc || typeof rtc.getPeerConnectionByUserId !== 'function') return false;
      var pc = rtc.getPeerConnectionByUserId(id);
      if (!pc || typeof pc.createDataChannel !== 'function') return false;
      if (pc.connectionState === 'closed' || pc.signalingState === 'closed') return false;
      if (peer.pc === pc) return Boolean(peer.dc && peer.dc.readyState !== 'closed');

      closePeerChannel(peer);
      var dc;
      try {
        dc = pc.createDataChannel(CHANNEL_LABEL, { negotiated: true, id: CHANNEL_ID, ordered: true });
      } catch (_) {
        return false;
      }
      peer.pc = pc;
      peer.dc = dc;
      var onChannelReady = function () {
        if (peers.get(id) !== peer) return;
        var sample = sampleLocalPose();
        if (sample) sendInternal(peer, 'pose', sample);
        if (!peer.joinEmitted) {
          emitPeerJoin(peer);
        } else {
          emitSceneEvent(scene, 'aw-peer-channel-open', { id: id, rig: peer.rig });
        }
      };
      dc.onopen = onChannelReady;
      dc.onmessage = function (ev) {
        handleIncomingChannelMessage(id, ev && ev.data);
      };
      dc.onclose = function () {
        if (peer.dc === dc) peer.dc = null;
      };
      dc.onerror = function () {};
      if (dc.readyState === 'open') {
        onChannelReady();
      }
      return true;
    }

    function clearJoinTimer(peer) {
      if (peer && peer.joinTimer !== null) {
        g.clearTimeout(peer.joinTimer);
        peer.joinTimer = null;
      }
    }

    function emitPeerJoin(peer) {
      if (!peer || peer.joinEmitted || peers.get(peer.id) !== peer) return;
      clearJoinTimer(peer);
      peer.joinEmitted = true;
      emitSceneEvent(scene, 'aw-peer-join', { id: peer.id, rig: peer.rig });
    }

    function handlePeerJoin(id) {
      if (!isValidPeerId(id) || (localClientId && id === localClientId)) return null;
      var existing = peers.get(id);
      if (existing) {
        attachChannel(id);
        syncPeerVisibility(id);
        return existing;
      }
      var dom = createRemoteRig(id) || {
        rig: null, headEl: null, leftEl: null, rightEl: null,
        headSelector: '', leftSelector: '', rightSelector: ''
      };
      var peer = {
        id: id,
        rig: dom.rig,
        headEl: dom.headEl,
        leftEl: dom.leftEl,
        rightEl: dom.rightEl,
        leftSelector: dom.leftSelector,
        rightSelector: dom.rightSelector,
        pc: null,
        dc: null,
        hasPose: false,
        trackedLeft: false,
        trackedRight: false,
        targetPose: null,
        joinEmitted: false,
        joinTimer: null
      };
      peers.set(id, peer);
      syncPeerVisibility(id);
      attachChannel(id);
      if (!peer.joinEmitted) {
        peer.joinTimer = g.setTimeout(function () {
          peer.joinTimer = null;
          emitPeerJoin(peer);
        }, LEGACY_JOIN_FALLBACK_MS);
      }
      return peer;
    }

    function handlePeerLeave(id) {
      var peer = peers.get(id);
      if (!peer) return false;
      clearJoinTimer(peer);
      peers.delete(id);
      closePeerChannel(peer);
      if (peer.rig && peer.rig.parentNode) {
        peer.rig.parentNode.removeChild(peer.rig);
      }
      emitSceneEvent(scene, 'aw-peer-leave', { id: id });
      return true;
    }

    function clearAllPeers() {
      var ids = Array.from(peers.keys());
      for (var i = 0; i < ids.length; i++) {
        handlePeerLeave(ids[i]);
      }
    }

    function getLocalRigPart(rigEl, selector) {
      if (!rigEl || typeof rigEl.querySelector !== 'function') return null;
      return rigEl.querySelector(selector);
    }

    function isLocalControllerTracked(rigEl, ctrlEl, side) {
      if (!ctrlEl || !ctrlEl.object3D) return false;
      var av = rigEl && rigEl.components && rigEl.components['aw-avatar'];
      if (av && typeof av.getState === 'function') {
        var st = av.getState();
        if (st && typeof st[side === 'left' ? 'trackedLeft' : 'trackedRight'] === 'boolean') {
          return st[side === 'left' ? 'trackedLeft' : 'trackedRight'];
        }
      }
      var tc = ctrlEl.components && (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
      if (tc && tc.controller) return true;
      var inVR = Boolean(scene && typeof scene.is === 'function' && scene.is('vr-mode'));
      if (inVR && ctrlEl.object3D.position) {
        var p = ctrlEl.object3D.position;
        if (p.x * p.x + p.y * p.y + p.z * p.z > 1e-5) return true;
      }
      return false;
    }

    function readWorldPose(obj, outPos, outQuat) {
      if (typeof obj.getWorldPosition === 'function') obj.getWorldPosition(outPos);
      else { outPos.x = obj.position.x; outPos.y = obj.position.y; outPos.z = obj.position.z; }
      if (typeof obj.getWorldQuaternion === 'function') obj.getWorldQuaternion(outQuat);
      else { outQuat.x = obj.quaternion.x; outQuat.y = obj.quaternion.y; outQuat.z = obj.quaternion.z; outQuat.w = obj.quaternion.w; }
    }

    function sampleLocalPose() {
      if (!scene || !doc) return null;
      var rigEl = doc.getElementById ? doc.getElementById('rig') : (scene.querySelector && scene.querySelector('#rig'));
      var pos = { x: 0, y: 0, z: 0 };
      var quat = { x: 0, y: 0, z: 0, w: 1 };
      var af = getAF();
      if (af && af.THREE) {
        pos = sampleLocalPose._p || (sampleLocalPose._p = new af.THREE.Vector3());
        quat = sampleLocalPose._q || (sampleLocalPose._q = new af.THREE.Quaternion());
      }

      if (rigEl && rigEl.object3D) {
        readWorldPose(rigEl.object3D, pos, quat);
        var r = packTuple(pos, quat);
        var camEl = getLocalRigPart(rigEl, '#camera') || getLocalRigPart(rigEl, '[camera]');
        var h;
        if (camEl && camEl.object3D) {
          h = packTuple(camEl.object3D.position, camEl.object3D.quaternion);
        } else {
          h = [0, 1.6, 0, 0, 0, 0, 1];
        }
        var payload = { r: r, h: h };
        var leftEl = getLocalRigPart(rigEl, '#left');
        if (isLocalControllerTracked(rigEl, leftEl, 'left')) {
          payload.l = packTuple(leftEl.object3D.position, leftEl.object3D.quaternion);
        }
        var rightEl = getLocalRigPart(rigEl, '#right');
        if (isLocalControllerTracked(rigEl, rightEl, 'right')) {
          payload.rt = packTuple(rightEl.object3D.position, rightEl.object3D.quaternion);
        }
        return payload;
      }

      if (scene.camera) {
        readWorldPose(scene.camera, pos, quat);
        var clampedY = Math.max(0.3, Math.min(2.5, pos.y));
        return {
          r: [roundPos(pos.x), 0, roundPos(pos.z), 0, 0, 0, 1],
          h: [0, roundPos(clampedY), 0, roundQuat(quat.x), roundQuat(quat.y), roundQuat(quat.z), roundQuat(quat.w)]
        };
      }
      return null;
    }

    function stepSync(nowMs, dtSec) {
      var af = getAF();
      var tl = af && af.THREE;
      var clampedDt = Math.min(0.1, Math.max(0.001, dtSec || 0.016));
      var alpha = 1 - Math.exp(-INTERP_RATE * clampedDt);

      peers.forEach(function (peer) {
        if (!peer.pc && peer.id) attachChannel(peer.id);
        if (!peer.hasPose || !peer.targetPose) return;
        var p = peer.targetPose;
        lerpTupleInto(peer.rig && peer.rig.object3D, p.r, alpha, false, tl);
        lerpTupleInto(peer.headEl && peer.headEl.object3D, p.h, alpha, false, tl);
        if (p.l) lerpTupleInto(peer.leftEl && peer.leftEl.object3D, p.l, alpha, false, tl);
        if (p.rt) lerpTupleInto(peer.rightEl && peer.rightEl.object3D, p.rt, alpha, false, tl);
      });

      if (!ready || peers.size === 0) return;
      var elapsed = nowMs - lastSentAt;
      if (elapsed < POSE_INTERVAL_MS) return;
      var current = sampleLocalPose();
      if (!current) return;
      if (!poseChanged(lastSentPose, current) && elapsed < POSE_KEEPALIVE_MS) return;
      lastSentPose = current;
      lastSentAt = nowMs;
      peers.forEach(function (peer) {
        sendInternal(peer, 'pose', current);
      });
    }

    function registerSyncComponent() {
      var af = getAF();
      if (!af || (af.components && af.components['aw-presence-sync'])) return;
      af.registerComponent('aw-presence-sync', {
        tick: function (time, delta) {
          stepSync(time, (delta || 16) / 1000);
        }
      });
    }

    function ensureLocalLegacyPose() {
      if (!doc || !scene) return;
      if (localPoseEl && localPoseEl.parentNode) {
        localPoseEl.parentNode.removeChild(localPoseEl);
      }
      var pose = doc.createElement('a-entity');
      pose.setAttribute('visitor-pose', '');
      var rand = 0;
      if (g.crypto && typeof g.crypto.getRandomValues === 'function') {
        rand = g.crypto.getRandomValues(new Uint8Array(1))[0] % COLORS.length;
      } else {
        rand = Math.floor(Math.random() * COLORS.length);
      }
      pose.setAttribute('visitor-robot', rand);
      pose.setAttribute('visible', false);
      pose.setAttribute('networked', { template: TEMPLATE_ID, attachTemplateToLocal: false });
      scene.appendChild(pose);
      localPoseEl = pose;
    }

    function hookEasyRtcListeners() {
      var rtc = getRTC();
      if (!rtc) return;
      if (adapterHooked === rtc.onPeerOpen && rtc.onPeerOpen && rtc.onPeerOpen._awWrapped) return;

      var prevPeerOpen = rtc.onPeerOpen;
      var wrappedOpen = function (id) {
        if (typeof prevPeerOpen === 'function') prevPeerOpen(id);
        handlePeerJoin(id);
        attachChannel(id);
      };
      wrappedOpen._awWrapped = true;
      if (typeof rtc.setPeerOpenListener === 'function') {
        rtc.setPeerOpenListener(wrappedOpen);
        adapterHooked = wrappedOpen;
      }

      var prevPeerClosed = rtc.onPeerClosed;
      var wrappedClosed = function (id) {
        if (typeof prevPeerClosed === 'function') prevPeerClosed(id);
        handlePeerLeave(id);
      };
      wrappedClosed._awWrapped = true;
      if (typeof rtc.setPeerClosedListener === 'function') {
        rtc.setPeerClosedListener(wrappedClosed);
      }

      if (typeof rtc.setDisconnectListener === 'function') {
        rtc.setDisconnectListener(function () {
          handleServerDisconnect();
        });
      }
    }

    function clearReconnectTimer() {
      if (reconnectTimer !== null) {
        g.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function scheduleReconnect() {
      if (manualDisconnect || !activeConfig.server) return;
      if (reconnectTimer !== null || reconnectAttempts >= RECONNECT_MAX_ATTEMPTS) return;
      var delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * Math.pow(2, reconnectAttempts));
      var jitter = Math.floor(Math.random() * 250);
      reconnectAttempts += 1;
      reconnectTimer = g.setTimeout(function () {
        reconnectTimer = null;
        attemptReconnect();
      }, delay + jitter);
    }

    function attemptReconnect() {
      if (manualDisconnect || !scene || !activeConfig.server) return;
      var rtc = getRTC();
      applyIceConfig(rtc, activeConfig);
      // EasyRTC 2.1.8 leaves webSocket set after unexpected disconnect,
      // but refuses a new connect() when that field is populated.
      if (rtc && rtc.webSocket && rtc.webSocket.connected === false) {
        var oldSocket = rtc.webSocket;
        rtc.webSocket = null;
        if (typeof oldSocket.disconnect === 'function') oldSocket.disconnect();
      }
      var ns = scene.components && scene.components['networked-scene'];
      if (ns && typeof ns.connect === 'function') {
        ns.connect();
      } else {
        emitSceneEvent(scene, 'connect', null);
      }
      hookEasyRtcListeners();
    }

    function handleServerDisconnect() {
      ready = false;
      clearAllPeers();
      if (localPoseEl && localPoseEl.parentNode) {
        localPoseEl.parentNode.removeChild(localPoseEl);
        localPoseEl = null;
      }
      emitSceneEvent(scene, 'aw-room-disconnect', { reason: 'disconnected' });
      scheduleReconnect();
    }

    function handleConnected() {
      var naf = getNAF();
      var rtc = getRTC();
      clearReconnectTimer();
      reconnectAttempts = 0;
      localClientId = (naf && naf.clientId) || (rtc && rtc.myEasyrtcid) || '';
      ready = Boolean(localClientId);
      lastSentPose = null;
      lastSentAt = -POSE_INTERVAL_MS;
      hookEasyRtcListeners();
      ensureLocalLegacyPose();
      emitSceneEvent(scene, 'aw-room-ready', {});
    }

    function bindBodyEvents() {
      if (bodyBound || !doc || !doc.body || typeof doc.body.addEventListener !== 'function') return;
      bodyBound = true;
      doc.body.addEventListener('connected', function () {
        handleConnected();
      });
      doc.body.addEventListener('clientConnected', function (ev) {
        var id = ev && ev.detail && ev.detail.clientId;
        if (id) {
          handlePeerJoin(id);
          attachChannel(id);
        }
      });
      doc.body.addEventListener('clientDisconnected', function (ev) {
        var id = ev && ev.detail && ev.detail.clientId;
        if (id) handlePeerLeave(id);
      });
      doc.body.addEventListener('entityCreated', function (ev) {
        var el = ev && ev.detail && ev.detail.el;
        var net = el && el.components && el.components.networked && el.components.networked.data;
        if (net && net.template === TEMPLATE_ID && isValidPeerId(net.owner)) {
          syncPeerVisibility(net.owner);
        }
      });
      if (typeof g.addEventListener === 'function') {
        g.addEventListener('online', function () {
          if (!ready && !manualDisconnect && activeConfig.server) {
            clearReconnectTimer();
            reconnectAttempts = 0;
            attemptReconnect();
          }
        });
      }
    }

    function wrapNafReceive() {
      var naf = getNAF();
      if (nafWrapped || !naf || !naf.connection || typeof naf.connection.receivedData !== 'function') return;
      nafWrapped = true;
      var receive = naf.connection.receivedData.bind(naf.connection);
      naf.connection.receivedData = function (from, type, packet, source) {
        if (blocked.has(from)) return;
        var clean = validateNafPacket(from, type, packet, naf.clientId);
        if (!clean) return;
        receive(from, 'u', clean, source);
        syncPeerVisibility(from);
      };
    }

    function ensureTemplateAndSchema() {
      if (!doc || !scene) return;
      var assets = scene.querySelector && scene.querySelector('a-assets');
      if (!assets) {
        assets = doc.createElement('a-assets');
        scene.appendChild(assets);
      }
      if (!doc.getElementById || !doc.getElementById(TEMPLATE_ID.slice(1))) {
        var tpl = doc.createElement('template');
        tpl.id = TEMPLATE_ID.slice(1);
        tpl.innerHTML = '<a-entity visitor-robot></a-entity>';
        assets.appendChild(tpl);
      }
      var naf = getNAF();
      if (naf && naf.schemas && typeof naf.schemas.add === 'function') {
        naf.schemas.add({ template: TEMPLATE_ID, components: ['position', 'rotation', 'visitor-robot'] });
      }
    }

    function connect(opts) {
      var cfg = opts || {};
      var targetScene = cfg.scene || scene || (doc && doc.querySelector && doc.querySelector('a-scene'));
      if (!targetScene) return Promise.resolve(false);
      scene = targetScene;

      var server = cfg.server !== undefined ? validateServerUrl(cfg.server) : activeConfig.server;
      if (!server) {
        if (g.console && typeof g.console.warn === 'function') {
          g.console.warn('Visitor presence needs an HTTPS relay.');
        }
        return Promise.resolve(false);
      }
      activeConfig = {
        server: server,
        room: sanitizeRoom(cfg.room !== undefined ? cfg.room : activeConfig.room),
        iceServers: cfg.iceServers !== undefined ? parseIceServers(cfg.iceServers) : activeConfig.iceServers,
        relayOnly: cfg.relayOnly !== undefined ? Boolean(cfg.relayOnly) : activeConfig.relayOnly
      };
      manualDisconnect = false;
      clearReconnectTimer();
      reconnectAttempts = 0;

      var chain = Promise.resolve();
      if (!cfg.skipVendorLoad && doc && doc.head) {
        VENDOR_SCRIPTS.forEach(function (spec) {
          chain = chain.then(function () { return loadVendorScript(doc, spec); });
        });
      }

      return chain.then(function () {
        var af = getAF();
        registerLegacyRobot(af);
        registerSyncComponent();
        if (typeof scene.setAttribute === 'function' && !scene.hasAttribute('aw-presence-sync')) {
          scene.setAttribute('aw-presence-sync', '');
        }
        ensureTemplateAndSchema();
        bindBodyEvents();
        wrapNafReceive();

        var rtc = getRTC();
        applyIceConfig(rtc, activeConfig);

        if (!started && typeof scene.addEventListener === 'function') {
          started = true;
          scene.addEventListener('adapter-ready', function (ev) {
            applyIceConfig(getRTC(), activeConfig);
            hookEasyRtcListeners();
            var adapter = (ev && ev.detail) || (getNAF() && getNAF().connection && getNAF().connection.adapter);
            if (adapter && typeof adapter.setServerConnectListeners === 'function' && !adapter._awConnectWrapped) {
              adapter._awConnectWrapped = true;
              var origSet = adapter.setServerConnectListeners.bind(adapter);
              adapter.setServerConnectListeners = function (ok, fail) {
                return origSet(ok, function () {
                  if (typeof fail === 'function') fail.apply(this, arguments);
                  if (!ready && !manualDisconnect) scheduleReconnect();
                });
              };
            }
          });
        }

        scene.setAttribute('networked-scene', {
          serverURL: activeConfig.server,
          room: activeConfig.room,
          app: activeConfig.room,
          adapter: 'easyrtc',
          audio: false,
          video: false
        });
        hookEasyRtcListeners();
        return true;
      });
    }

    function disconnect() {
      manualDisconnect = true;
      clearReconnectTimer();
      ready = false;
      localClientId = '';
      clearAllPeers();
      if (localPoseEl && localPoseEl.parentNode) {
        localPoseEl.parentNode.removeChild(localPoseEl);
        localPoseEl = null;
      }
      emitSceneEvent(scene, 'aw-room-disconnect', { reason: 'manual' });
      var naf = getNAF();
      if (naf && naf.connection && typeof naf.connection.disconnect === 'function') {
        try { naf.connection.disconnect(); } catch (_) {}
      }
      var rtc = getRTC();
      if (rtc && typeof rtc.disconnect === 'function') {
        try { rtc.disconnect(); } catch (_) {}
      }
    }

    var roomApi = {
      peers: function () {
        return Array.from(peers.keys());
      },
      localId: function () {
        return localClientId;
      },
      rig: function (id) {
        var peer = peers.get(id);
        return peer ? peer.rig : null;
      },
      send: function (id, kind, data) {
        if (!isValidPeerId(id) || PUBLIC_KINDS[kind] !== true || blocked.has(id)) return false;
        var peer = peers.get(id);
        return sendInternal(peer, kind, data);
      },
      isBlocked: function (id) {
        return isValidPeerId(id) ? blocked.has(id) : false;
      },
      setBlocked: function (id, value) {
        if (!isValidPeerId(id)) return false;
        var next = Boolean(value);
        if (next) blocked.add(id);
        else blocked.delete(id);
        syncPeerVisibility(id);
        emitSceneEvent(scene, 'aw-peer-block', { id: id, blocked: next });
        return next;
      },
      isReady: function () {
        return ready;
      },
      room: function () {
        return activeConfig.room;
      },
      config: function () {
        return {
          server: activeConfig.server,
          room: activeConfig.room,
          relayOnly: activeConfig.relayOnly,
          hasCustomIce: Boolean(activeConfig.iceServers && activeConfig.iceServers.length)
        };
      },
      connect: connect,
      disconnect: disconnect,
      reconnect: function () {
        manualDisconnect = false;
        clearReconnectTimer();
        reconnectAttempts = 0;
        attemptReconnect();
      },
      _stepSync: stepSync,
      _handlePeerJoin: handlePeerJoin,
      _handlePeerLeave: handlePeerLeave,
      _handleServerDisconnect: handleServerDisconnect,
      _attachChannel: attachChannel,
      _setScene: function (s) { scene = s; }
    };

    return roomApi;
  }

  // Create default browser singleton on window.AWorldsRoom + window.visitorPortal
  var defaultRoom = createRoomManager(root);
  root.AWorldsRoom = defaultRoom;

  // Counts a walk through a portal on the relay; nothing else is sent.
  root.visitorPortal = function (id) {
    var rtc = root.easyrtc;
    if (rtc && rtc.webSocket && typeof rtc.webSocket.emit === 'function') {
      rtc.webSocket.emit('portal', id);
    }
  };

  if (root.document && typeof root.addEventListener === 'function') {
    var initialDataset = Object.assign({}, (root.document.currentScript && root.document.currentScript.dataset) || {});
    root.addEventListener('DOMContentLoaded', function () {
      var scriptCfg = readScriptConfig(root.document, initialDataset);
      if (!scriptCfg.autoConnect || !scriptCfg.rawServer) return;
      var sceneEl = root.document.querySelector('a-scene');
      if (!sceneEl) return;
      var start = function () {
        defaultRoom.connect({
          scene: sceneEl,
          server: scriptCfg.rawServer,
          room: scriptCfg.room,
          iceServers: scriptCfg.iceServers,
          relayOnly: scriptCfg.relayOnly
        }).catch(function (err) {
          if (root.console && typeof root.console.warn === 'function') {
            root.console.warn('Visitor presence could not start.', err);
          }
        });
      };
      if (sceneEl.hasLoaded) start();
      else sceneEl.addEventListener('loaded', start, { once: true });
    }, { once: true });
  }

  return {
    CHANNEL_ID: CHANNEL_ID,
    CHANNEL_LABEL: CHANNEL_LABEL,
    MAX_MESSAGE_BYTES: MAX_MESSAGE_BYTES,
    MAX_BUFFERED_AMOUNT: MAX_BUFFERED_AMOUNT,
    POSE_INTERVAL_MS: POSE_INTERVAL_MS,
    VENDOR_SCRIPTS: VENDOR_SCRIPTS,
    createRoomManager: createRoomManager,
    validateServerUrl: validateServerUrl,
    parseIceServers: parseIceServers,
    applyIceConfig: applyIceConfig,
    validateNafPacket: validateNafPacket,
    validatePosePayload: validatePosePayload,
    encodeEnvelope: encodeEnvelope,
    decodeEnvelope: decodeEnvelope,
    utf8ByteLength: utf8ByteLength,
    sanitizeRoom: sanitizeRoom,
    isValidPeerId: isValidPeerId,
    readScriptConfig: readScriptConfig,
    AWorldsRoom: defaultRoom
  };
});
