/**
 * A-Worlds Portals Library (Phase 1 — Standalone personal portals)
 *
 * Classic script for A-Frame 1.8.0. Registers the `aw-portals` component on `<a-scene>`.
 * Zero external dependencies beyond A-Frame 1.8.0 (and its bundled THREE).
 *
 * Scene DOM events (bubbling):
 *  - Consumes: `aw-portal-place` ({ url, title?, audience?, ttl? })
 *  - Consumes: `aw-menu-change` ({ open: boolean }) — cancels active placement on open
 *  - Emits:    `aw-portal-placement-start`, `aw-portal-placement-cancel`,
 *              `aw-portal-placed`, `aw-portal-enter` (cancelable),
 *              `aw-portal-navigation-blocked`, `aw-portal-dismissed`, `aw-portal-error`
 */
(function () {
  'use strict';

  if (typeof AFRAME === 'undefined') {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[aw-portals] AFRAME global not found; skipping registration.');
    }
    return;
  }

  if (AFRAME.components && AFRAME.components['aw-portals']) {
    return;
  }

  var THREE = AFRAME.THREE;
  var DEG2RAD = Math.PI / 180;
  var RAD2DEG = 180 / Math.PI;
  var MAX_URL_LENGTH = 2048;
  var MAX_TITLE_LENGTH = 48;
  var CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
  var WHITESPACE_RE = /\s/;
  var LOOPBACK_HOSTS = {
    localhost: true,
    '127.0.0.1': true,
    '[::1]': true,
    '::1': true
  };
  var RETURN_STORAGE_KEY = 'aw-portals:last-nav';
  var STYLE_ID = 'aw-portals-styles';

  var COLOR_VALID = '#6ef7cf';
  var COLOR_VALID_GLOW = '#29d9a8';
  var COLOR_SHARED = '#63b3ff';
  var COLOR_INVALID = '#ff5c6c';
  var COLOR_FRAME = '#1a2a3a';
  var MAX_OWNER_LABEL_LENGTH = 32;
  var MAX_REMOTE_COORD = 10000;
  var MAX_TERRAIN_DELTA = 2.5;

  var REASON_MESSAGES = {
    ok: '',
    'invalid-point': 'Aim at a valid ground surface.',
    'invalid-terrain': 'Portal position is not on valid terrain.',
    'aim-ground': 'Aim down toward the ground to place.',
    'too-close': 'Too close to you — step back or aim further.',
    'too-far': 'Too far away — aim closer.',
    'out-of-bounds': 'Outside allowed site bounds.',
    'spawn-point': 'Cannot place a portal on a spawn point.',
    person: 'Cannot place a portal on a person.',
    'portal-overlap': 'Too close to another portal.',
    'max-remote-portals': 'Maximum remote portals reached.'
  };

  function validatePortalUrl(rawUrl, options) {
    var allowLocalhost = options && options.allowLocalhost === true;
    if (typeof rawUrl !== 'string') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must be a string.' };
    }
    var trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: false, code: 'empty-url', message: 'Destination URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, code: 'url-too-long', message: 'Destination URL is too long.' };
    }
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
      return { ok: false, code: 'invalid-url', message: 'Destination URL contains invalid characters.' };
    }

    var parsed;
    try {
      parsed = new URL(trimmed);
    } catch (err) {
      return { ok: false, code: 'invalid-url', message: 'Destination URL is not a valid absolute URL.' };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        code: 'credentials-not-allowed',
        message: 'Destination URL must not include embedded credentials.'
      };
    }

    var proto = parsed.protocol.toLowerCase();
    var host = (parsed.hostname || '').toLowerCase();

    if (proto === 'https:') {
      // Allowed.
    } else if (proto === 'http:') {
      if (!allowLocalhost || LOOPBACK_HOSTS[host] !== true) {
        return {
          ok: false,
          code: 'insecure-protocol',
          message: 'Only HTTPS destinations are allowed.'
        };
      }
    } else {
      return {
        ok: false,
        code: 'unsafe-protocol',
        message: 'Unsafe URL protocol (' + proto + ') rejected.'
      };
    }

    if (!host || parsed.origin === 'null') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must have a valid host.' };
    }

    var displayPath = (parsed.pathname || '/') + (parsed.search || '');
    if (displayPath.length > 44) {
      displayPath = displayPath.slice(0, 41) + '...';
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      hostname: parsed.hostname,
      displayPath: displayPath
    };
  }

  function sanitizeTitle(rawTitle, fallback) {
    if (typeof rawTitle !== 'string') {
      return fallback || 'Portal';
    }
    var cleaned = rawTitle.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      return fallback || 'Portal';
    }
    if (cleaned.length > MAX_TITLE_LENGTH) {
      cleaned = cleaned.slice(0, MAX_TITLE_LENGTH - 1).trim() + '\u2026';
    }
    return cleaned;
  }

  function sanitizeOwnerLabel(rawOwner, fallback) {
    if (typeof rawOwner !== 'string') {
      return fallback || 'Visitor';
    }
    var cleaned = rawOwner.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      return fallback || 'Visitor';
    }
    if (cleaned.length > MAX_OWNER_LABEL_LENGTH) {
      cleaned = cleaned.slice(0, MAX_OWNER_LABEL_LENGTH - 1).trim() + '\u2026';
    }
    return cleaned;
  }

  function validateAudience(rawAudience, allowAnyoneHere, allowFriends) {
    if (rawAudience === undefined || rawAudience === null || rawAudience === '') {
      return { ok: true, audience: 'only-me', label: 'Only me' };
    }
    var normalized = String(rawAudience).trim().toLowerCase();
    if (normalized === 'friends' && allowFriends === true) {
      return { ok: true, audience: 'friends', label: 'Friends' };
    }
    if (normalized === 'only-me' || normalized === 'only_me' || normalized === 'only me' || normalized === 'private') {
      return { ok: true, audience: 'only-me', label: 'Only me' };
    }
    if (
      allowAnyoneHere === true &&
      (normalized === 'anyone-here' || normalized === 'anyone_here' || normalized === 'anyone here' || normalized === 'anyone' || normalized === 'room')
    ) {
      return { ok: true, audience: 'anyone-here', label: 'Anyone here' };
    }
    return {
      ok: false,
      code: 'unsupported-audience',
      message: allowAnyoneHere === true
        ? 'Only "Only me" and "Anyone here" audiences are supported; Friends requires verified delivery.'
        : 'Only "Only me" personal portals are supported without a room or identity adapter.'
    };
  }

  function intersectGroundPlane(origin, direction, groundY) {
    if (!origin || !direction) return null;
    if (Math.abs(direction.y) < 1e-5) return null;
    var t = (groundY - origin.y) / direction.y;
    if (!Number.isFinite(t) || t <= 0) return null;
    return {
      x: origin.x + direction.x * t,
      y: groundY,
      z: origin.z + direction.z * t,
      distance: t
    };
  }

  function distXZ(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function formatCountdown(msRemaining) {
    var totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function parsePositionAttr(attr) {
    if (!attr) return null;
    if (typeof attr === 'object' && Number.isFinite(attr.x) && Number.isFinite(attr.y) && Number.isFinite(attr.z)) {
      return { x: attr.x, y: attr.y, z: attr.z };
    }
    if (typeof attr === 'string') {
      var parts = attr.trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        return { x: parts[0], y: parts[1], z: parts[2] };
      }
    }
    return null;
  }

  function getEntityWorldPosition(el, tmpVec) {
    if (!el) return null;
    if (el.object3D && typeof el.object3D.getWorldPosition === 'function') {
      if (typeof el.object3D.updateWorldMatrix === 'function') {
        el.object3D.updateWorldMatrix(true, false);
      }
      var v = el.object3D.getWorldPosition(tmpVec || new THREE.Vector3());
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
        return { x: v.x, y: v.y, z: v.z };
      }
    }
    if (typeof el.getAttribute === 'function') {
      return parsePositionAttr(el.getAttribute('position'));
    }
    return null;
  }

  function getEntityClearance(el, defaultRadius, attrName) {
    var radius = defaultRadius;
    if (!el) return radius;
    if (typeof el.getAttribute === 'function') {
      var raw = el.getAttribute('data-aw-radius');
      if (raw !== null && raw !== undefined && raw !== '') {
        var parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          radius = Math.max(radius, parsed);
        }
      }
    }
    if (el.components && attrName && el.components[attrName] && el.components[attrName].data) {
      var compR = Number(el.components[attrName].data.radius);
      if (Number.isFinite(compR) && compR > 0) {
        radius = Math.max(radius, compR);
      }
    }
    return radius;
  }

  function createCanvasTexture(width, height, drawFn) {
    if (typeof document === 'undefined' || !THREE || !THREE.CanvasTexture) {
      return null;
    }
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    var ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return null;
    drawFn(ctx, width, height);
    var tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return { texture: tex, canvas: canvas, ctx: ctx };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    var str = text;
    while (str.length > 3 && ctx.measureText(str + '\u2026').width > maxWidth) {
      str = str.slice(0, -1);
    }
    return str + '\u2026';
  }

  function drawPortalCard(ctx, w, h, data) {
    ctx.clearRect(0, 0, w, h);

    // Card background
    drawRoundedRect(ctx, 10, 10, w - 20, h - 20, 26);
    ctx.fillStyle = 'rgba(13, 21, 34, 0.94)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = data.accent || COLOR_VALID;
    ctx.stroke();

    // Top row: Title + Audience badge
    ctx.font = '700 38px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#f2f7ff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    var titleText = truncateText(ctx, data.title || 'Portal', w - 250);
    ctx.fillText(titleText, 38, 60);

    // Audience badge
    var badgeLabel = data.audienceLabel || 'Only me';
    var isSharedBadge = Boolean(data.isShared);
    ctx.font = '600 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    var badgeW = Math.max(122, ctx.measureText(badgeLabel).width + 36);
    drawRoundedRect(ctx, w - badgeW - 34, 36, badgeW, 44, 22);
    ctx.fillStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.20)' : 'rgba(110, 247, 207, 0.16)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.65)' : 'rgba(110, 247, 207, 0.55)';
    ctx.stroke();
    ctx.fillStyle = isSharedBadge ? '#bfe0ff' : '#9fffe4';
    ctx.textAlign = 'center';
    ctx.fillText(badgeLabel, w - badgeW / 2 - 34, 59);

    // Verified Origin (most prominent security info)
    ctx.textAlign = 'left';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = COLOR_VALID;
    // Never elide the end of the hostname.
    ctx.fillText(data.origin || '', 38, 120, w - 76);

    // Path or status line
    if (data.statusText) {
      drawRoundedRect(ctx, 36, 152, w - 72, 46, 14);
      ctx.fillStyle = data.isInvalid ? 'rgba(255, 92, 108, 0.22)' : 'rgba(110, 247, 207, 0.16)';
      ctx.fill();
      ctx.font = '600 25px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = data.isInvalid ? '#ff9aa4' : '#b7ffea';
      ctx.fillText(truncateText(ctx, data.statusText, w - 104), 52, 176);
    } else {
      ctx.font = '500 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = '#9bb0c9';
      var baseSub = data.subtitle || (data.displayPath && data.displayPath !== '/' ? data.displayPath : 'Temporary portal');
      ctx.fillText(truncateText(ctx, baseSub, w - 230), 38, 174);

      if (data.countdown) {
        ctx.textAlign = 'right';
        ctx.font = '700 26px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillStyle = data.expiringSoon ? '#ffb86c' : '#cde0f5';
        ctx.fillText('Expires ' + data.countdown, w - 38, 174);
      }
    }

    if (data.hintText) {
      ctx.textAlign = 'left';
      ctx.font = '500 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = '#8fa4bd';
      ctx.fillText(truncateText(ctx, data.hintText, w - 76), 38, h - 34);
    }
  }

  function drawButtonTexture(ctx, w, h, label, bg, border, fg) {
    ctx.clearRect(0, 0, w, h);
    drawRoundedRect(ctx, 6, 6, w - 12, h - 12, 22);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.font = '700 34px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, h / 2 + 1);
  }

  function drawApertureTexture(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    var cx = w / 2;
    var cy = h / 2;
    var grad = ctx.createRadialGradient(cx, cy, w * 0.04, cx, cy, w * 0.5);
    grad.addColorStop(0, 'rgba(124, 255, 213, 0.55)');
    grad.addColorStop(0.45, 'rgba(38, 166, 174, 0.34)');
    grad.addColorStop(0.82, 'rgba(18, 42, 72, 0.55)');
    grad.addColorStop(1, 'rgba(110, 247, 207, 0.85)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle concentric arcs for motion depth
    ctx.strokeStyle = 'rgba(180, 255, 236, 0.28)';
    ctx.lineWidth = 4;
    for (var i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.1 * i, i * 0.8, i * 0.8 + Math.PI * 1.15);
      ctx.stroke();
    }
  }

  function applyPlaneCanvasTexture(el, texObj, opacity) {
    if (!el || !texObj) return;
    var apply = function () {
      var mesh = el.getObject3D && el.getObject3D('mesh');
      if (!mesh || !mesh.material) return;
      mesh.material.map = texObj.texture;
      mesh.material.transparent = true;
      mesh.material.opacity = opacity === undefined ? 1 : opacity;
      mesh.material.needsUpdate = true;
    };
    // object3dset fires before A-Frame installs the final shader material.
    // Wait for loaded or the next material update replaces the texture.
    if (el.hasLoaded) apply();
    else el.addEventListener('loaded', apply, { once: true });
  }

  function disposeResources(texList) {
    if (!texList) return;
    for (var i = 0; i < texList.length; i++) {
      var item = texList[i];
      if (item && item.texture && typeof item.texture.dispose === 'function') {
        item.texture.dispose();
      }
    }
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || !document.head) return null;
    var existing = document.getElementById(STYLE_ID);
    if (existing) return existing;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.aw-portals-root{position:fixed;inset:0;pointer-events:none;z-index:9990;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#eef6ff;}',
      '.aw-portals-hud{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);pointer-events:auto;background:rgba(13,21,34,0.92);border:1px solid rgba(110,247,207,0.45);border-radius:16px;padding:12px 16px;box-shadow:0 12px 32px rgba(0,0,0,0.45);backdrop-filter:blur(10px);max-width:min(94vw,640px);width:max-content;display:flex;flex-direction:column;gap:8px;}',
      '.aw-portals-hud.is-invalid{border-color:rgba(255,92,108,0.65);}',
      '.aw-portals-hud-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
      '.aw-portals-hud-dest{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:14px;}',
      '.aw-portals-hud-title{font-weight:700;color:#fff;}',
      '.aw-portals-origin{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#6ef7cf;font-weight:700;word-break:break-all;}',
      '.aw-portals-badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(110,247,207,0.16);border:1px solid rgba(110,247,207,0.45);color:#9fffe4;}',
      '.aw-portals-badge.is-shared{background:rgba(99,179,255,0.2);border-color:rgba(99,179,255,0.65);color:#bfe0ff;}',
      '.aw-portals-status{font-size:13px;font-weight:600;color:#9fffe4;}',
      '.aw-portals-hud.is-invalid .aw-portals-status{color:#ff9aa4;}',
      '.aw-portals-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
      '.aw-portals-btn{appearance:none;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#eef6ff;border-radius:10px;padding:7px 12px;font-size:13px;font-weight:600;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s;}',
      '.aw-portals-btn:hover:not(:disabled){background:rgba(255,255,255,0.16);border-color:rgba(255,255,255,0.38);}',
      '.aw-portals-btn:disabled{opacity:0.45;cursor:not-allowed;}',
      '.aw-portals-btn-primary{background:#29d9a8;border-color:#6ef7cf;color:#08161c;}',
      '.aw-portals-btn-primary:hover:not(:disabled){background:#6ef7cf;}',
      '.aw-portals-btn-danger{background:rgba(255,92,108,0.18);border-color:rgba(255,92,108,0.55);color:#ffb3bc;}',
      '.aw-portals-hint{font-size:12px;color:#96adc7;}',
      '.aw-portals-backdrop{position:fixed;inset:0;background:rgba(6,10,18,0.62);pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:16px;}',
      '.aw-portals-dialog{background:#0f1928;border:1px solid rgba(110,247,207,0.5);border-radius:18px;padding:20px 22px;max-width:460px;width:100%;box-shadow:0 20px 48px rgba(0,0,0,0.55);display:flex;flex-direction:column;gap:12px;}',
      '.aw-portals-dialog h2{margin:0;font-size:19px;color:#fff;}',
      '.aw-portals-url-box{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;}',
      '.aw-portals-full-url{font-size:12px;color:#9bb0c9;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
      '.aw-portals-link{color:#7cffd5;text-decoration:underline;font-size:13px;font-weight:600;word-break:break-all;}',
      '.aw-portals-link:hover{color:#c2ffec;}',
      '.aw-portals-toast{position:fixed;top:18px;left:50%;transform:translateX(-50%);pointer-events:auto;background:rgba(13,21,34,0.95);border:1px solid rgba(110,247,207,0.45);border-radius:12px;padding:10px 14px;display:flex;align-items:center;gap:10px;font-size:13px;box-shadow:0 10px 28px rgba(0,0,0,0.4);max-width:min(92vw,540px);}',
      '.aw-portals-toast.is-error{border-color:rgba(255,92,108,0.65);color:#ffb3bc;}'
    ].join('\n');
    document.head.appendChild(style);
    return style;
  }

  AFRAME.registerComponent('aw-portals', {
    schema: {
      groundY: { type: 'number', default: 0 },
      defaultTtl: { type: 'number', default: 300 },
      maxPortals: { type: 'int', default: 5 },
      maxRemotePortals: { type: 'int', default: 12 },
      minDistance: { type: 'number', default: 1.4 },
      maxDistance: { type: 'number', default: 14 },
      spawnClearance: { type: 'number', default: 1.5 },
      personClearance: { type: 'number', default: 1.3 },
      portalClearance: { type: 'number', default: 1.5 },
      armDelay: { type: 'number', default: 1.5 },
      walkEntry: { type: 'string', default: 'confirm' },
      allowLocalhost: { type: 'boolean', default: false },
      cameraSelector: { type: 'string', default: '#camera' },
      rigSelector: { type: 'string', default: '#rig' },
      leftHandSelector: { type: 'string', default: '#left' },
      rightHandSelector: { type: 'string', default: '#right' }
    },

    init: function () {
      var self = this;

      // Public settable site-bounds validation hook: (point: {x, y, z}) => boolean
      this.validate = function () {
        return true;
      };

      // Public settable navigation hook (default: window.location.assign)
      this.navigate = function (url) {
        if (typeof window !== 'undefined' && window.location && typeof window.location.assign === 'function') {
          window.location.assign(url);
          return true;
        }
        return false;
      };

      this._portals = new Map();
      this._remoteKeyToId = new Map();
      this._audienceAdapter = null;
      this._remotePortalsHidden = false;
      this._portalSeq = 0;
      this._placing = null;
      this._preview = null;
      this._menuOpen = false;
      this._activeHand = 'right';
      this._connectedHands = { left: false, right: false };
      this._confirmPortalId = null;
      this._confirmVRPanel = null;
      this._navigating = false;
      this._navTimer = null;
      this._toastTimer = null;
      this._lastCountdownTick = 0;
      this._hoverPortalHit = null;
      this._cursorOwned = false;

      // Desktop pointer state
      this._hasPointerAim = false;
      this._pointerNdc = THREE && THREE.Vector2 ? new THREE.Vector2(0, 0) : { x: 0, y: 0 };
      this._pointerDownInfo = null;
      this._raycaster = THREE && THREE.Raycaster ? new THREE.Raycaster() : null;
      this._tmpVecA = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpVecB = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpQuat = THREE && THREE.Quaternion ? new THREE.Quaternion() : null;

      // Scene container for portal entities
      this._containerEl = document.createElement('a-entity');
      this._containerEl.setAttribute('data-aw-portals-container', '');
      this.el.appendChild(this._containerEl);

      // DOM HUD overlay
      this._styleEl = ensureStyles();
      this._overlayRoot = this._createOverlayRoot();

      // Bound listeners
      this._onPortalPlace = function (evt) {
        var detail = (evt && evt.detail) || {};
        self.startPlacement({
          url: detail.url,
          title: detail.title,
          audience: detail.audience,
          ttl: detail.ttl
        });
      };

      this._onMenuChange = function (evt) {
        var open = Boolean(evt && evt.detail && evt.detail.open);
        self._menuOpen = open;
        if (open) {
          if (self._placing) {
            self.cancelPlacement('menu-open');
          }
          if (self._confirmPortalId) {
            self.closeConfirm();
          }
        }
      };

      this._onEnterVR = function () {
        if (self._controllerListeners.length === 0) { self._bindControllers(); }
        self._updateHudVisibility();
        if (self._placing && self._preview) {
          self._refreshPreviewCard();
        }
      };

      this._onExitVR = function () {
        self._updateHudVisibility();
        if (self._placing && self._preview) {
          self._refreshPreviewCard();
        }
      };

      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onPointerMove = this._handlePointerMove.bind(this);
      this._onPointerDown = this._handlePointerDown.bind(this);
      this._onPointerUp = this._handlePointerUp.bind(this);
      this._onWheel = this._handleWheel.bind(this);
      this._onContextMenu = this._handleContextMenu.bind(this);
      this._onPageShow = this._handlePageShow.bind(this);
      this._onPageHide = this._handlePageHide.bind(this);

      this._controllerListeners = [];

      // Attach listeners
      this.el.addEventListener('aw-portal-place', this._onPortalPlace);
      this.el.addEventListener('aw-menu-change', this._onMenuChange);
      this.el.addEventListener('enter-vr', this._onEnterVR);
      this.el.addEventListener('exit-vr', this._onExitVR);

      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('pointermove', this._onPointerMove);
        window.addEventListener('pointerdown', this._onPointerDown);
        window.addEventListener('pointerup', this._onPointerUp);
        window.addEventListener('wheel', this._onWheel, { passive: false });
        window.addEventListener('contextmenu', this._onContextMenu);
        window.addEventListener('pageshow', this._onPageShow);
        window.addEventListener('pagehide', this._onPageHide);
      }

      this._bindControllers();
      this._checkReturnBanner();
    },

    remove: function () {
      if (this._placing) {
        this.cancelPlacement('removed');
      }
      this.closeConfirm();
      this.dismissAll('removed');
      this._audienceAdapter = null;
      this._remoteKeyToId.clear();

      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }

      this.el.removeEventListener('aw-portal-place', this._onPortalPlace);
      this.el.removeEventListener('aw-menu-change', this._onMenuChange);
      this.el.removeEventListener('enter-vr', this._onEnterVR);
      this.el.removeEventListener('exit-vr', this._onExitVR);

      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('pointermove', this._onPointerMove);
        window.removeEventListener('pointerdown', this._onPointerDown);
        window.removeEventListener('pointerup', this._onPointerUp);
        window.removeEventListener('wheel', this._onWheel);
        window.removeEventListener('contextmenu', this._onContextMenu);
        window.removeEventListener('pageshow', this._onPageShow);
        window.removeEventListener('pagehide', this._onPageHide);
      }

      this._unbindControllers();
      this._restoreCursor();

      if (this._containerEl && this._containerEl.parentNode) {
        this._containerEl.parentNode.removeChild(this._containerEl);
      }
      this._containerEl = null;

      if (this._overlayRoot && this._overlayRoot.parentNode) {
        this._overlayRoot.parentNode.removeChild(this._overlayRoot);
      }
      this._overlayRoot = null;
      if (this._styleEl && this._styleEl.parentNode && typeof document !== "undefined" && !document.querySelector("[data-aw-portals-ui]")) {
        this._styleEl.parentNode.removeChild(this._styleEl);
      }
      this._styleEl = null;
    },

    // --- Public API ---

    validateUrl: function (url) {
      return validatePortalUrl(url, { allowLocalhost: this.data.allowLocalhost });
    },

    validatePoint: function (point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      var viewerPos = this._getViewerPosition();
      var viewerDist = distXZ(point, viewerPos);
      if (viewerDist < this.data.minDistance) {
        return { valid: false, reason: 'too-close', message: REASON_MESSAGES['too-close'] };
      }
      if (viewerDist > this.data.maxDistance) {
        return { valid: false, reason: 'too-far', message: REASON_MESSAGES['too-far'] };
      }

      // Custom settable site bounds hook
      if (typeof this.validate === 'function') {
        var hookOk = false;
        try {
          hookOk = Boolean(this.validate({ x: point.x, y: point.y, z: point.z }));
        } catch (err) {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      // Reject placement on or near [aw-spawn]
      var spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (var i = 0; i < spawns.length; i++) {
        var spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          var spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(point, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      // Reject placement on or near [aw-person]
      var people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (var j = 0; j < people.length; j++) {
        var personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          var personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(point, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      // Avoid overlapping existing visible portals
      var portalsIter = this._portals.values();
      var next = portalsIter.next();
      while (!next.done) {
        var existing = next.value;
        if (!existing.hidden && distXZ(point, existing.position) < this.data.portalClearance) {
          return { valid: false, reason: 'portal-overlap', message: REASON_MESSAGES['portal-overlap'] };
        }
        next = portalsIter.next();
      }

      return { valid: true, reason: 'ok', message: REASON_MESSAGES.ok };
    },

    validateRemotePoint: function (point, options) {
      var opts = options || {};
      if (
        !point ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z) ||
        Math.abs(point.x) > MAX_REMOTE_COORD || Math.abs(point.y) > MAX_REMOTE_COORD || Math.abs(point.z) > MAX_REMOTE_COORD
      ) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      var groundY = this.data.groundY;
      if (typeof this.groundHeight === 'function') {
        var sampledY = NaN;
        try {
          sampledY = this.groundHeight(point.x, point.z);
        } catch (err) {
          sampledY = NaN;
        }
        if (!Number.isFinite(sampledY)) {
          return { valid: false, reason: 'invalid-terrain', message: REASON_MESSAGES['invalid-terrain'] };
        }
        groundY = sampledY;
      }

      if (Math.abs(point.y - groundY) > MAX_TERRAIN_DELTA) {
        return { valid: false, reason: 'invalid-terrain', message: REASON_MESSAGES['invalid-terrain'] };
      }

      var snapped = { x: point.x, y: groundY, z: point.z };

      if (typeof this.validate === 'function') {
        var hookOk = false;
        try {
          hookOk = Boolean(this.validate({ x: snapped.x, y: snapped.y, z: snapped.z }));
        } catch (err) {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      var spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (var i = 0; i < spawns.length; i++) {
        var spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          var spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(snapped, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      var people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (var j = 0; j < people.length; j++) {
        var personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          var personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(snapped, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      var ignoreKey = opts.ignoreRemoteKey || null;
      var portalsIter = this._portals.values();
      var next = portalsIter.next();
      while (!next.done) {
        var existing = next.value;
        if (!(ignoreKey && existing.remoteKey === ignoreKey) && distXZ(snapped, existing.position) < this.data.portalClearance) {
          return { valid: false, reason: 'portal-overlap', message: REASON_MESSAGES['portal-overlap'] };
        }
        next = portalsIter.next();
      }

      return { valid: true, reason: 'ok', message: REASON_MESSAGES.ok, point: snapped };
    },

    setAudienceAdapter: function (adapter) {
      if (!adapter || typeof adapter !== 'object') {
        this._audienceAdapter = null;
        return;
      }
      this._audienceAdapter = {
        allowAnyoneHere: Boolean(adapter.allowAnyoneHere),
        canConfirm: typeof adapter.canConfirm === 'function' ? adapter.canConfirm : null,
        allowFriends: adapter.allowFriends === true,
        resolveDefaultAudience: typeof adapter.resolveDefaultAudience === 'function' ? adapter.resolveDefaultAudience : null
      };
    },

    _resolveAudience: function (rawAudience, useDefaultAdapter) {
      var allowFriends = this._audienceAdapter && this._audienceAdapter.allowFriends;
      var allowAnyoneHere = Boolean(this._audienceAdapter && this._audienceAdapter.allowAnyoneHere);
      var hasExplicit = rawAudience !== undefined && rawAudience !== null && rawAudience !== '';
      if (hasExplicit) {
        return validateAudience(rawAudience, allowAnyoneHere, allowFriends);
      }
      if (useDefaultAdapter && this._audienceAdapter && this._audienceAdapter.resolveDefaultAudience) {
        var resolved = 'only-me';
        try {
          resolved = this._audienceAdapter.resolveDefaultAudience();
        } catch (err) {
          resolved = 'only-me';
        }
        return validateAudience(resolved, allowAnyoneHere, allowFriends);
      }
      return validateAudience('only-me', allowAnyoneHere, allowFriends);
    },

    _countLocalPortals: function () {
      var count = 0;
      this._portals.forEach(function (p) {
        if (!p.isRemote) count++;
      });
      return count;
    },

    _countRemotePortals: function () {
      var count = 0;
      this._portals.forEach(function (p) {
        if (p.isRemote) count++;
      });
      return count;
    },

    isPlacing: function () {
      return Boolean(this._placing);
    },

    getPlacementState: function () {
      if (!this._placing) return null;
      return {
        url: this._placing.url,
        origin: this._placing.origin,
        title: this._placing.title,
        audience: this._placing.audience,
        audienceLabel: this._placing.audienceLabel,
        valid: Boolean(this._placing.validation && this._placing.validation.valid)
      };
    },

    getPortals: function () {
      var list = [];
      this._portals.forEach(function (p) {
        list.push(snapshotPortal(p));
      });
      return list;
    },

    getLocalPortals: function () {
      var list = [];
      this._portals.forEach(function (p) {
        if (!p.isRemote) list.push(snapshotPortal(p));
      });
      return list;
    },

    getRemotePortals: function () {
      var list = [];
      this._portals.forEach(function (p) {
        if (p.isRemote) list.push(snapshotPortal(p));
      });
      return list;
    },

    areRemotePortalsHidden: function () {
      return Boolean(this._remotePortalsHidden);
    },

    setRemotePortalsHidden: function (hidden) {
      var nextHidden = Boolean(hidden);
      if (this._remotePortalsHidden === nextHidden) {
        return nextHidden;
      }
      this._remotePortalsHidden = nextHidden;
      var self = this;
      this._portals.forEach(function (portal) {
        if (portal.isRemote) {
          self._applyRemoteHiddenState(portal, nextHidden);
        }
      });
      if (nextHidden && this._confirmPortalId) {
        var confirming = this._portals.get(this._confirmPortalId);
        if (confirming && confirming.isRemote) {
          this.closeConfirm();
        }
      }
      if (nextHidden && this._hoverPortalHit) {
        var hovered = this._portals.get(this._hoverPortalHit.portalId);
        if (hovered && hovered.isRemote) {
          this._setDesktopHover(null);
        }
      }
      this._refreshRaycasters();
      return nextHidden;
    },

    upsertRemotePortal: function (cfg) {
      var opts = cfg || {};
      if (typeof opts.ownerId !== 'string' || !opts.ownerId.trim()) {
        return { ok: false, code: 'invalid-owner', message: 'Remote portal ownerId is required.' };
      }
      var ownerId = opts.ownerId.trim();
      var remoteKey = typeof opts.remoteKey === 'string' && opts.remoteKey.trim()
        ? opts.remoteKey.trim()
        : (ownerId + ':' + String(opts.remoteId || ''));
      if (!remoteKey || remoteKey === ownerId + ':') {
        return { ok: false, code: 'invalid-key', message: 'Remote portal identifier is required.' };
      }

      var urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      var rotY = Number(opts.rotationY);
      if (!Number.isFinite(rotY)) {
        return { ok: false, code: 'invalid-rotation', message: 'Remote portal rotation must be finite.' };
      }

      var ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        return { ok: false, code: 'expired', message: 'Remote portal TTL must be positive.' };
      }
      ttlSec = Math.max(1, ttlSec);

      var pointCheck = this.validateRemotePoint(opts.position, { ignoreRemoteKey: remoteKey });
      if (!pointCheck.valid) {
        return { ok: false, code: pointCheck.reason, message: pointCheck.message };
      }

      var title = sanitizeTitle(opts.title, urlCheck.hostname);
      var ownerLabel = sanitizeOwnerLabel(opts.ownerLabel, ownerId.slice(0, 12));
      var now = Date.now();
      var existingId = this._remoteKeyToId.get(remoteKey);
      var existing = existingId ? this._portals.get(existingId) : null;

      if (existing && existing.isRemote) {
        var changedDest = existing.url !== urlCheck.url;
        var movedFar = distXZ(existing.position, pointCheck.point) > 0.25;
        if (changedDest && this._confirmPortalId === existing.id) this.closeConfirm();
        existing.url = urlCheck.url;
        existing.origin = urlCheck.origin;
        existing.hostname = urlCheck.hostname;
        existing.displayPath = urlCheck.displayPath;
        existing.title = title;
        existing.ownerLabel = ownerLabel;
        existing.position = { x: pointCheck.point.x, y: pointCheck.point.y, z: pointCheck.point.z };
        existing.rotationY = rotY;
        existing.expiresAt = now + ttlSec * 1000;
        if (changedDest || movedFar) {
          existing.createdAt = now;
          existing.wasOutside = false;
          existing.lastLocalZ = null;
        }
        if (existing.el) {
          existing.el.setAttribute('position', existing.position.x + ' ' + existing.position.y + ' ' + existing.position.z);
          existing.el.setAttribute('rotation', '0 ' + (existing.rotationY * RAD2DEG) + ' 0');
        }
        this._refreshPortalCard(existing, now);
        return { ok: true, portal: snapshotPortal(existing), updated: true };
      }

      if (this._countRemotePortals() >= this.data.maxRemotePortals) {
        return { ok: false, code: 'max-remote-portals', message: REASON_MESSAGES['max-remote-portals'] };
      }

      var snap = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: title,
        audience: opts.audience === 'friends' ? 'friends' : 'anyone-here',
        audienceLabel: opts.audience === 'friends' ? 'Friends' : 'Anyone here',
        ttl: ttlSec,
        position: pointCheck.point,
        rotationY: rotY,
        isRemote: true,
        ownerId: ownerId,
        ownerLabel: ownerLabel,
        remoteKey: remoteKey,
        hidden: this._remotePortalsHidden
      });

      this._remoteKeyToId.set(remoteKey, snap.id);
      return { ok: true, portal: snap, updated: false };
    },

    removeRemotePortal: function (idOrKey, reason) {
      var id = this._remoteKeyToId.get(idOrKey) || idOrKey;
      var portal = this._portals.get(id);
      if (!portal || !portal.isRemote) return false;
      return this.dismissPortal(id, reason || 'remote-removed');
    },

    startPlacement: function (options) {
      var opts = options || {};
      var urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        this._showToast(urlCheck.message, true);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      // Validate explicit audience before disturbing any existing preview
      var hasExplicitAudience = opts.audience !== undefined && opts.audience !== null && opts.audience !== '';
      if (hasExplicitAudience) {
        var explicitCheck = this._resolveAudience(opts.audience, false);
        if (!explicitCheck.ok) {
          this._emitError(explicitCheck.code, explicitCheck.message, urlCheck.url);
          this._showToast(explicitCheck.message, true);
          return { ok: false, code: explicitCheck.code, message: explicitCheck.message };
        }
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        var limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached — dismiss one first.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        this._showToast(limitMsg, true);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      // Close any open confirm dialog & replace existing preview cleanly
      if (this._confirmPortalId) {
        this.closeConfirm();
      }
      if (this._placing) {
        this.cancelPlacement('replaced');
      }

      var audienceCheck = this._resolveAudience(opts.audience, true);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        this._showToast(audienceCheck.message, true);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      var ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        ttlSec = this.data.defaultTtl;
      }
      ttlSec = Math.max(10, ttlSec);

      var title = sanitizeTitle(opts.title, urlCheck.hostname);
      var initialPoint = this._getDefaultPreviewPoint();
      var viewerPos = this._getViewerPosition();
      var baseYaw = Math.atan2(viewerPos.x - initialPoint.x, viewerPos.z - initialPoint.z);

      this._placing = {
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: title,
        audience: audienceCheck.audience,
        audienceLabel: audienceCheck.label,
        ttl: ttlSec,
        point: initialPoint,
        yawOffset: 0,
        rotationY: baseYaw,
        validation: { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] },
        aimValid: true,
        manualPoint: false
      };

      this._buildPreviewEntity();
      this._applyPreviewState(initialPoint, true);
      this._renderPlacementHud();

      this._emit('aw-portal-placement-start', {
        url: this._placing.url,
        origin: this._placing.origin,
        title: this._placing.title,
        audience: this._placing.audience
      });

      return { ok: true };
    },

    cancelPlacement: function (reason) {
      if (!this._placing) return false;
      var cancelled = this._placing;
      this._placing = null;
      this._destroyPreviewEntity();
      this._clearPlacementHud();
      this._emit('aw-portal-placement-cancel', {
        reason: reason || 'user',
        url: cancelled.url,
        origin: cancelled.origin
      });
      return true;
    },

    rotatePreview: function (degrees) {
      if (!this._placing) return 0;
      var deg = Number(degrees);
      if (!Number.isFinite(deg)) deg = 15;
      this._placing.yawOffset += deg * DEG2RAD;
      this._syncPreviewTransform();
      return this._placing.rotationY;
    },

    setPreviewPoint: function (point) {
      if (!this._placing) {
        return { valid: false, reason: 'not-placing', message: 'No active portal placement.' };
      }
      this._placing.manualPoint = true;
      return this._applyPreviewState(point, true);
    },

    confirmPlacement: function () {
      if (!this._placing) return null;
      var state = this._placing;
      if (!state.aimValid) {
        this._emitError('aim-ground', REASON_MESSAGES['aim-ground'], state.url);
        this._showToast(REASON_MESSAGES['aim-ground'], true);
        return null;
      }

      var check = this.validatePoint(state.point);
      state.validation = check;
      this._updatePreviewVisuals();
      this._renderPlacementHud();

      if (!check.valid) {
        this._emitError('invalid-placement', check.message, state.url);
        this._showToast(check.message, true);
        return null;
      }

      if (state.audience !== 'only-me' && (!this._audienceAdapter ||
          (this._audienceAdapter.canConfirm && !this._audienceAdapter.canConfirm(state.audience)))) {
        state.audience = 'only-me';
        state.audienceLabel = 'Only me';
      }
      var placedResult = this._createPortalRecord({
        url: state.url,
        origin: state.origin,
        hostname: state.hostname,
        displayPath: state.displayPath,
        title: state.title,
        audience: state.audience,
        audienceLabel: state.audienceLabel,
        ttl: state.ttl,
        position: { x: state.point.x, y: state.point.y, z: state.point.z },
        rotationY: state.rotationY
      });

      this._placing = null;
      this._destroyPreviewEntity();
      this._clearPlacementHud();
      return placedResult;
    },

    placePortal: function (options) {
      var opts = options || {};
      var urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      var audienceCheck = this._resolveAudience(opts.audience, false);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        var limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      var point = opts.position || { x: 0, y: this.data.groundY, z: -3 };
      var check = this.validatePoint(point);
      if (!check.valid) {
        this._emitError('invalid-placement', check.message, urlCheck.url);
        return { ok: false, code: check.reason, message: check.message };
      }

      var viewerPos = this._getViewerPosition();
      var rotationY = Number.isFinite(opts.rotationY)
        ? opts.rotationY
        : Math.atan2(viewerPos.x - point.x, viewerPos.z - point.z);

      var ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) ttlSec = this.data.defaultTtl;
      ttlSec = Math.max(10, ttlSec);

      var portal = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: sanitizeTitle(opts.title, urlCheck.hostname),
        audience: audienceCheck.audience,
        audienceLabel: audienceCheck.label,
        ttl: ttlSec,
        position: { x: point.x, y: point.y, z: point.z },
        rotationY: rotationY
      });

      return { ok: true, portal: portal };
    },

    openConfirm: function (id, method) {
      var portal = this._portals.get(id);
      if (!portal || portal.hidden || this._menuOpen) return false;
      this.closeConfirm();
      this._confirmPortalId = id;
      this._emit('aw-portal-confirm-change', { open: true });
      this._renderConfirmDialog(portal, method || 'portal', false, null);
      if (this._isInVR()) {
        this._showVRConfirmPanel(portal);
      }
      return true;
    },

    closeConfirm: function () {
      if (this._confirmPortalId) this._emit('aw-portal-confirm-change', { open: false });
      this._confirmPortalId = null;
      this._clearConfirmDialog();
      this._destroyVRConfirmPanel();
    },

    enterPortal: function (id, options) {
      var self = this;
      var opts = options || {};
      var portal = this._portals.get(id);
      if (!portal || portal.hidden) {
        return Promise.resolve({ ok: false, reason: 'not-found' });
      }

      // Defense-in-depth URL re-check
      var urlCheck = this.validateUrl(portal.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, portal.url);
        return Promise.resolve({ ok: false, blocked: true, reason: urlCheck.code });
      }

      if (opts.confirm) {
        this.openConfirm(id, opts.method || 'api');
        return Promise.resolve({ ok: true, pendingConfirm: true });
      }

      var method = opts.method || 'button';
      var snap = snapshotPortal(portal);
      var enterEvt = new CustomEvent('aw-portal-enter', {
        bubbles: true,
        cancelable: true,
        detail: {
          id: portal.id,
          url: portal.url,
          origin: portal.origin,
          title: portal.title,
          audience: portal.audience,
          method: method
        }
      });

      var allowed = this.el.dispatchEvent(enterEvt);
      if (!allowed) {
        this._handleNavigationBlocked(portal, 'prevented', 'Navigation was cancelled by the site. Use the direct link below if you still want to visit.');
        return Promise.resolve({ ok: false, blocked: true, reason: 'prevented' });
      }

      this._navigating = true;
      var wasInVR = this._isInVR();
      this._saveReturnHint(portal, wasInVR);
      this._renderConfirmDialog(portal, method, true, 'Opening ' + portal.origin + '\u2026');
      this._destroyVRConfirmPanel();

      var performNav = function () {
        var result;
        try {
          result = self.navigate(portal.url, snap);
        } catch (err) {
          self._handleNavigationBlocked(portal, 'error', 'Browser blocked automatic navigation. Use the link below to open the destination directly.');
          return { ok: false, blocked: true, reason: 'error' };
        }

        if (result === false) {
          self._handleNavigationBlocked(portal, 'blocked', 'Navigation was blocked. Use the link below to open the destination directly.');
          return { ok: false, blocked: true, reason: 'blocked' };
        }

        // If still on this page after 1200ms, surface the ordinary fallback link
        if (self._navTimer) clearTimeout(self._navTimer);
        self._navTimer = setTimeout(function () {
          self._navTimer = null;
          if (!self._navigating) return;
          self._handleNavigationBlocked(
            portal,
            'timeout',
            'Automatic navigation did not complete. Use the direct link below to continue, or close to stay here.'
          );
        }, 1200);

        return { ok: true, url: portal.url, origin: portal.origin };
      };

      var xrSession = this._getActiveXRSession();
      if (xrSession && typeof xrSession.end === 'function') {
        return this._endXRSessionSafely(xrSession, 600).then(performNav);
      }
      return Promise.resolve(performNav());
    },

    dismissPortal: function (id, reason) {
      var portal = this._portals.get(id);
      if (!portal) return false;

      if (this._confirmPortalId === id) {
        this.closeConfirm();
      }
      if (this._hoverPortalHit && this._hoverPortalHit.portalId === id) {
        this._hoverPortalHit = null;
        this._restoreCursor();
      }

      this._portals.delete(id);
      if (portal.remoteKey && this._remoteKeyToId.get(portal.remoteKey) === id) {
        this._remoteKeyToId.delete(portal.remoteKey);
      }
      if (portal.el && portal.el.parentNode) {
        portal.el.parentNode.removeChild(portal.el);
      }
      disposeResources(portal.textures);

      var dismissDetail = {
        id: portal.id,
        url: portal.url,
        origin: portal.origin,
        title: portal.title,
        audience: portal.audience,
        reason: reason || 'user'
      };
      if (portal.isRemote) {
        dismissDetail.isRemote = true;
        dismissDetail.ownerId = portal.ownerId;
        dismissDetail.remoteKey = portal.remoteKey;
      }
      this._emit('aw-portal-dismissed', dismissDetail);

      return true;
    },

    dismissAll: function (reason) {
      var ids = Array.from(this._portals.keys());
      for (var i = 0; i < ids.length; i++) {
        this.dismissPortal(ids[i], reason || 'api');
      }
      return ids.length;
    },

    // --- Frame loop ---

    tick: function (time, delta) {
      var now = Date.now();
      var dt = Math.min(0.1, (delta || 16) / 1000);

      // 1. Update placement preview aim & pulse
      if (this._placing) {
        this._tickPlacement(time, dt);
      }

      // 2. Expiry & animation & safe walk-through check on placed portals
      if (this._portals.size > 0) {
        this._tickPortals(now, time, dt);
      }
    },

    // --- Internal: Placement ---

    _tickPlacement: function (time) {
      if (!this._placing) return;

      if (!this._placing.manualPoint) {
        var aim = this._computeAimPoint();
        if (aim) {
          this._applyPreviewState(aim.point, aim.aimValid);
        }
      } else {
        // Re-validate continuously in case viewer, people, or bounds moved
        var recheck = this.validatePoint(this._placing.point);
        if (recheck.valid !== this._placing.validation.valid || recheck.reason !== this._placing.validation.reason) {
          this._placing.validation = recheck;
          this._updatePreviewVisuals();
          this._renderPlacementHud();
        }
      }

      // Subtle preview pulse
      if (this._preview && this._preview.apertureEl) {
        var mesh = this._preview.apertureEl.getObject3D && this._preview.apertureEl.getObject3D('mesh');
        if (mesh && mesh.material) {
          mesh.material.opacity = 0.24 + 0.08 * Math.sin((time || 0) * 0.005);
        }
      }
    },

    _computeAimPoint: function () {
      var groundY = this.data.groundY;

      // 1. Immersive VR: aim from active connected hand controller raycaster / pose
      if (this._isInVR()) {
        var otherHand = this._activeHand === 'right' ? 'left' : 'right';
        var ctrlRay = null;
        if (this._connectedHands[this._activeHand]) {
          ctrlRay = this._getControllerRay(this._activeHand);
        } else if (this._connectedHands[otherHand]) {
          ctrlRay = this._getControllerRay(otherHand);
        } else {
          ctrlRay = this._getControllerRay(this._activeHand) || this._getControllerRay(otherHand);
        }
        if (ctrlRay) {
          return this._rayToGroundAim(ctrlRay.origin, ctrlRay.direction, groundY);
        }
        // Fallback to gaze in headset-only VR
        var vrCamRay = this._getCameraForwardRay();
        if (vrCamRay) {
          return this._rayToGroundAim(vrCamRay.origin, vrCamRay.direction, groundY);
        }
      }

      // 2. Desktop/touch: pointer ray if user moved pointer
      if (this._hasPointerAim && this._raycaster && this.el.camera) {
        this._raycaster.setFromCamera(this._pointerNdc, this.el.camera);
        return this._rayToGroundAim(this._raycaster.ray.origin, this._raycaster.ray.direction, groundY);
      }

      // 3. Initial default: comfortably in front of camera on ground
      return { point: this._getDefaultPreviewPoint(), aimValid: true };
    },

    _rayToGroundAim: function (origin, direction, groundY) {
      var hit = intersectGroundPlane(origin, direction, groundY);
      if (hit) {
        return { point: { x: hit.x, y: groundY, z: hit.z }, aimValid: true };
      }
      // Pointing above horizon: project horizontally so preview stays visible but marked invalid
      var horizLen = Math.hypot(direction.x, direction.z);
      var dx = horizLen > 1e-4 ? direction.x / horizLen : 0;
      var dz = horizLen > 1e-4 ? direction.z / horizLen : -1;
      var fallbackDist = Math.min(this.data.maxDistance, 6);
      return {
        point: {
          x: origin.x + dx * fallbackDist,
          y: groundY,
          z: origin.z + dz * fallbackDist
        },
        aimValid: false
      };
    },

    _applyPreviewState: function (point, aimValid) {
      if (!this._placing) return { valid: false, reason: 'not-placing', message: 'Not placing.' };

      var prevValid = this._placing.validation.valid;
      var prevReason = this._placing.validation.reason;
      var prevAimValid = this._placing.aimValid;

      this._placing.point = { x: point.x, y: point.y, z: point.z };
      this._placing.aimValid = aimValid !== false;
      if (this._placing.aimValid && typeof this.groundHeight === 'function') {
        var height;
        try { height = this.groundHeight(this._placing.point); } catch (_) { height = null; }
        if (Number.isFinite(height)) this._placing.point.y = height;
        else this._placing.aimValid = false;
      }

      var validation;
      if (!this._placing.aimValid) {
        validation = { valid: false, reason: 'aim-ground', message: REASON_MESSAGES['aim-ground'] };
      } else {
        validation = this.validatePoint(this._placing.point);
      }
      this._placing.validation = validation;

      this._syncPreviewTransform();

      if (prevValid !== validation.valid || prevReason !== validation.reason || prevAimValid !== this._placing.aimValid) {
        this._updatePreviewVisuals();
        this._renderPlacementHud();
      }
      return validation;
    },

    _syncPreviewTransform: function () {
      if (!this._placing || !this._preview) return;
      var viewerPos = this._getViewerPosition();
      var p = this._placing.point;
      var faceYaw = Math.atan2(viewerPos.x - p.x, viewerPos.z - p.z);
      this._placing.rotationY = faceYaw + this._placing.yawOffset;

      this._preview.rootEl.setAttribute('position', p.x + ' ' + p.y + ' ' + p.z);
      this._preview.rootEl.setAttribute('rotation', '0 ' + (this._placing.rotationY * RAD2DEG) + ' 0');
    },

    _buildPreviewEntity: function () {
      this._destroyPreviewEntity();
      var self = this;
      var root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-preview', '');

      // Ground footprint ring
      var footRing = document.createElement('a-ring');
      footRing.setAttribute('radius-inner', '0.62');
      footRing.setAttribute('radius-outer', '0.73');
      footRing.setAttribute('rotation', '-90 0 0');
      footRing.setAttribute('position', '0 0.02 0');
      footRing.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.85; side: double; transparent: true');
      root.appendChild(footRing);

      // Forward orientation arrow on ground
      var arrow = document.createElement('a-triangle');
      arrow.setAttribute('vertex-a', '0 0 0.98');
      arrow.setAttribute('vertex-b', '-0.18 0 0.75');
      arrow.setAttribute('vertex-c', '0.18 0 0.75');
      arrow.setAttribute('position', '0 0.025 0');
      arrow.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.9; side: double; transparent: true');
      root.appendChild(arrow);

      // Portal arch torus
      var ring = document.createElement('a-torus');
      ring.setAttribute('radius', '0.68');
      ring.setAttribute('radius-tubular', '0.045');
      ring.setAttribute('segments-radial', '12');
      ring.setAttribute('segments-tubular', '40');
      ring.setAttribute('scale', '1 1.55 1');
      ring.setAttribute('position', '0 1.12 0');
      ring.setAttribute('material', 'color: ' + COLOR_VALID + '; emissive: ' + COLOR_VALID_GLOW + '; emissiveIntensity: 0.55; opacity: 0.82; transparent: true');
      root.appendChild(ring);

      // Ghost aperture
      var aperture = document.createElement('a-circle');
      aperture.setAttribute('radius', '0.63');
      aperture.setAttribute('segments', '32');
      aperture.setAttribute('scale', '1 1.50 1');
      aperture.setAttribute('position', '0 1.12 0');
      aperture.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.25; side: double; transparent: true');
      root.appendChild(aperture);

      // Floating status card above preview
      var cardTex = createCanvasTexture(768, 256, function () {});
      var card = document.createElement('a-plane');
      card.setAttribute('width', '1.68');
      card.setAttribute('height', '0.56');
      card.setAttribute('position', '0 2.52 0');
      card.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(card, cardTex, 1);
      root.appendChild(card);

      // In-VR quick action bar under status card (.aw-hit clickable via XR laser)
      var vrBar = document.createElement('a-entity');
      vrBar.setAttribute('position', '0 2.12 0.03');
      vrBar.setAttribute('visible', this._isInVR() ? 'true' : 'false');

      var textures = [];
      if (cardTex) textures.push(cardTex);

      var makeVRBtn = function (label, x, bg, border, fg, onClick) {
        var bTex = createCanvasTexture(220, 84, function (ctx, w, h) {
          drawButtonTexture(ctx, w, h, label, bg, border, fg);
        });
        if (bTex) textures.push(bTex);
        var btn = document.createElement('a-plane');
        btn.setAttribute('class', 'aw-hit');
        btn.setAttribute('data-aw-portal-preview-btn', 'true');
        btn.setAttribute('width', '0.38');
        btn.setAttribute('height', '0.145');
        btn.setAttribute('position', x + ' 0 0');
        btn.setAttribute('material', 'shader: flat; transparent: true; side: double');
        applyPlaneCanvasTexture(btn, bTex, 1);
        btn.addEventListener('click', function (evt) {
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          onClick();
        });
        vrBar.appendChild(btn);
        return btn;
      };

      makeVRBtn('-15\u00b0', -0.44, 'rgba(19,32,48,0.95)', '#6ef7cf', '#eef6ff', function () {
        self.rotatePreview(-15);
      });
      makeVRBtn('+15\u00b0', 0, 'rgba(19,32,48,0.95)', '#6ef7cf', '#eef6ff', function () {
        self.rotatePreview(15);
      });
      makeVRBtn('Cancel', 0.44, 'rgba(68,20,30,0.95)', '#ff5c6c', '#ffd6dc', function () {
        self.cancelPlacement('user');
      });

      root.appendChild(vrBar);
      this._containerEl.appendChild(root);

      this._preview = {
        rootEl: root,
        footRingEl: footRing,
        arrowEl: arrow,
        ringEl: ring,
        apertureEl: aperture,
        cardEl: card,
        cardTex: cardTex,
        vrBarEl: vrBar,
        textures: textures
      };

      this._updatePreviewVisuals();
    },

    _updatePreviewVisuals: function () {
      if (!this._preview || !this._placing) return;
      var valid = Boolean(this._placing.validation && this._placing.validation.valid);
      var color = valid ? COLOR_VALID : COLOR_INVALID;
      var glow = valid ? COLOR_VALID_GLOW : '#cc2941';

      this._preview.footRingEl.setAttribute('material', 'color', color);
      this._preview.arrowEl.setAttribute('material', 'color', color);
      this._preview.ringEl.setAttribute('material', 'color', color);
      this._preview.ringEl.setAttribute('material', 'emissive', glow);
      this._preview.apertureEl.setAttribute('material', 'color', color);
      if (this._preview.vrBarEl) {
        this._preview.vrBarEl.setAttribute('visible', this._isInVR() ? 'true' : 'false');
      }

      this._refreshPreviewCard();
    },

    _refreshPreviewCard: function () {
      if (!this._preview || !this._preview.cardTex || !this._placing) return;
      var p = this._placing;
      var valid = Boolean(p.validation && p.validation.valid);
      var statusText = valid ? '' : '\u2715 ' + p.validation.message;
      var hintText = this._isInVR()
        ? 'Trigger: Place \u00b7 A/X/Grip: Rotate \u00b7 B: Cancel'
        : 'Click: Place \u00b7 Scroll / [ ]: Rotate \u00b7 Esc: Cancel';

      var isShared = p.audience !== 'only-me';
      var previewAccent = !valid ? COLOR_INVALID : (isShared ? COLOR_SHARED : COLOR_VALID);
      var audienceHint = p.audience === 'friends' ? 'Verified friends only · ' : isShared ? 'Shared with room \u00b7 ' : '';
      drawPortalCard(this._preview.cardTex.ctx, 768, 256, {
        title: p.title,
        origin: p.origin,
        audienceLabel: p.audienceLabel,
        isShared: isShared,
        accent: previewAccent,
        statusText: statusText,
        isInvalid: !valid,
        hintText: audienceHint + hintText
      });
      this._preview.cardTex.texture.needsUpdate = true;
    },

    _destroyPreviewEntity: function () {
      if (!this._preview) return;
      if (this._preview.rootEl && this._preview.rootEl.parentNode) {
        this._preview.rootEl.parentNode.removeChild(this._preview.rootEl);
      }
      disposeResources(this._preview.textures);
      this._preview = null;
    },

    // --- Internal: Placed Portals ---

    _createPortalRecord: function (cfg) {
      var self = this;
      var id = 'aw-portal-' + (++this._portalSeq);
      var now = Date.now();
      var expiresAt = now + cfg.ttl * 1000;

      var root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-id', id);
      root.setAttribute('position', cfg.position.x + ' ' + cfg.position.y + ' ' + cfg.position.z);
      root.setAttribute('rotation', '0 ' + (cfg.rotationY * RAD2DEG) + ' 0');

      var textures = [];

      // Threshold base disc + glowing rim
      var base = document.createElement('a-circle');
      base.setAttribute('radius', '0.72');
      base.setAttribute('rotation', '-90 0 0');
      base.setAttribute('position', '0 0.015 0');
      base.setAttribute('material', 'color: #101b29; roughness: 0.85; side: double');
      root.appendChild(base);

      var portalAccent = cfg.audience !== 'only-me' ? COLOR_SHARED : COLOR_VALID;
      var baseRim = document.createElement('a-ring');
      baseRim.setAttribute('radius-inner', '0.66');
      baseRim.setAttribute('radius-outer', '0.74');
      baseRim.setAttribute('rotation', '-90 0 0');
      baseRim.setAttribute('position', '0 0.022 0');
      baseRim.setAttribute('material', 'color: ' + portalAccent + '; shader: flat; opacity: 0.78; side: double; transparent: true');
      root.appendChild(baseRim);

      // Outer metallic arch
      var outerArch = document.createElement('a-torus');
      outerArch.setAttribute('radius', '0.68');
      outerArch.setAttribute('radius-tubular', '0.055');
      outerArch.setAttribute('segments-radial', '14');
      outerArch.setAttribute('segments-tubular', '48');
      outerArch.setAttribute('scale', '1 1.55 1');
      outerArch.setAttribute('position', '0 1.12 0');
      outerArch.setAttribute('material', 'color: ' + COLOR_FRAME + '; metalness: 0.55; roughness: 0.35; emissive: #0e3b3a; emissiveIntensity: 0.4');
      root.appendChild(outerArch);

      // Inner glowing rim
      var innerRim = document.createElement('a-torus');
      innerRim.setAttribute('radius', '0.63');
      innerRim.setAttribute('radius-tubular', '0.022');
      innerRim.setAttribute('segments-radial', '10');
      innerRim.setAttribute('segments-tubular', '44');
      innerRim.setAttribute('scale', '1 1.55 1');
      innerRim.setAttribute('position', '0 1.12 0');
      innerRim.setAttribute('material', 'color: #7cffd5; emissive: #3ef0c2; emissiveIntensity: 0.85; shader: flat');
      root.appendChild(innerRim);

      // Portal interior aperture (.aw-hit -> opens deliberate confirmation)
      var apertureTex = createCanvasTexture(256, 256, drawApertureTexture);
      if (apertureTex) textures.push(apertureTex);
      var aperture = document.createElement('a-circle');
      aperture.setAttribute('class', 'aw-hit');
      aperture.setAttribute('data-aw-portal-id', id);
      aperture.setAttribute('data-aw-portal-action', 'aperture');
      aperture.setAttribute('radius', '0.61');
      aperture.setAttribute('segments', '36');
      aperture.setAttribute('scale', '1 1.50 1');
      aperture.setAttribute('position', '0 1.12 0');
      aperture.setAttribute('material', 'color: #7cffd5; shader: flat; opacity: 0.72; side: double; transparent: true');
      applyPlaneCanvasTexture(aperture, apertureTex, 0.78);
      root.appendChild(aperture);

      // Destination origin & countdown header plaque
      var cardTex = createCanvasTexture(768, 224, function () {});
      if (cardTex) textures.push(cardTex);
      var card = document.createElement('a-plane');
      card.setAttribute('width', '1.72');
      card.setAttribute('height', '0.50');
      card.setAttribute('position', '0 2.50 0.01');
      card.setAttribute('material', 'shader: flat; transparent: true');
      applyPlaneCanvasTexture(card, cardTex, 1);
      root.appendChild(card);

      var cardBack = document.createElement('a-plane');
      cardBack.setAttribute('width', '1.72');
      cardBack.setAttribute('height', '0.50');
      cardBack.setAttribute('position', '0 2.50 -0.01');
      cardBack.setAttribute('rotation', '0 180 0');
      cardBack.setAttribute('material', 'shader: flat; transparent: true');
      applyPlaneCanvasTexture(cardBack, cardTex, 1);
      root.appendChild(cardBack);

      // Interactive Enter & Dismiss buttons mounted cleanly at chest height
      var enterTex = createCanvasTexture(320, 112, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Enter \u2192', '#26cfa0', '#8cffdf', '#07181d');
      });
      var dismissTex = createCanvasTexture(320, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, cfg.isRemote ? 'Hide \u00d7' : 'Dismiss \u00d7', 'rgba(42, 18, 28, 0.94)', '#ff6b7a', '#ffd0d6');
      });
      if (enterTex) textures.push(enterTex);
      if (dismissTex) textures.push(dismissTex);

      var enterBtn = document.createElement('a-plane');
      enterBtn.setAttribute('class', 'aw-hit');
      enterBtn.setAttribute('data-aw-portal-id', id);
      enterBtn.setAttribute('data-aw-portal-action', 'enter');
      enterBtn.setAttribute('width', '0.50');
      enterBtn.setAttribute('height', '0.175');
      enterBtn.setAttribute('position', '1.04 1.44 0.02');
      enterBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(enterBtn, enterTex, 1);
      root.appendChild(enterBtn);

      var dismissBtn = document.createElement('a-plane');
      dismissBtn.setAttribute('class', 'aw-hit');
      dismissBtn.setAttribute('data-aw-portal-id', id);
      dismissBtn.setAttribute('data-aw-portal-action', 'dismiss');
      dismissBtn.setAttribute('width', '0.50');
      dismissBtn.setAttribute('height', '0.15');
      dismissBtn.setAttribute('position', '1.04 1.22 0.02');
      dismissBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(dismissBtn, dismissTex, 1);
      root.appendChild(dismissBtn);

      // XR laser-controls click & hover listeners
      var bindXRHit = function (el, action) {
        el.addEventListener('click', function (evt) {
          if (self._menuOpen || self._placing) return;
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          self._handlePortalAction(id, action, 'xr-click');
        });
        el.addEventListener('raycaster-intersected', function () {
          if (action !== 'aperture') {
            el.setAttribute('scale', '1.07 1.07 1');
          }
        });
        el.addEventListener('raycaster-intersected-cleared', function () {
          if (action !== 'aperture') {
            el.setAttribute('scale', '1 1 1');
          }
        });
      };

      bindXRHit(aperture, 'aperture');
      bindXRHit(enterBtn, 'enter');
      bindXRHit(dismissBtn, 'dismiss');

      this._containerEl.appendChild(root);

      var portal = {
        id: id,
        url: cfg.url,
        origin: cfg.origin,
        hostname: cfg.hostname,
        displayPath: cfg.displayPath,
        title: cfg.title,
        audience: cfg.audience,
        audienceLabel: cfg.audienceLabel,
        isRemote: Boolean(cfg.isRemote),
        ownerId: cfg.ownerId || null,
        ownerLabel: cfg.ownerLabel || null,
        remoteKey: cfg.remoteKey || null,
        hidden: false,
        position: { x: cfg.position.x, y: cfg.position.y, z: cfg.position.z },
        rotationY: cfg.rotationY,
        createdAt: now,
        expiresAt: expiresAt,
        el: root,
        apertureEl: aperture,
        enterBtnEl: enterBtn,
        dismissBtnEl: dismissBtn,
        cardTex: cardTex,
        textures: textures,
        hitTargets: [
          { el: enterBtn, action: 'enter', portalId: id },
          { el: dismissBtn, action: 'dismiss', portalId: id },
          { el: aperture, action: 'aperture', portalId: id }
        ],
        wasOutside: false,
        lastLocalZ: null,
        lastWalkPromptAt: 0
      };

      if (cfg.hidden) {
        this._applyRemoteHiddenState(portal, true);
      }

      this._portals.set(id, portal);
      this._refreshPortalCard(portal, now);

      var snap = snapshotPortal(portal);
      this._emit(portal.isRemote ? 'aw-portal-remote-placed' : 'aw-portal-placed', snap);
      return snap;
    },

    _applyRemoteHiddenState: function (portal, hidden) {
      portal.hidden = Boolean(hidden);
      if (portal.el) {
        portal.el.setAttribute('visible', portal.hidden ? 'false' : 'true');
      }
      var hitEls = [portal.apertureEl, portal.enterBtnEl, portal.dismissBtnEl];
      for (var i = 0; i < hitEls.length; i++) {
        var el = hitEls[i];
        if (!el) continue;
        if (portal.hidden) {
          el.setAttribute('class', '');
        } else {
          el.setAttribute('class', 'aw-hit');
        }
      }
    },

    _refreshRaycasters: function () {
      if (!this.el || typeof this.el.querySelectorAll !== 'function') return;
      var rays = this.el.querySelectorAll('[raycaster]');
      for (var i = 0; i < rays.length; i++) {
        var comp = rays[i].components && rays[i].components.raycaster;
        if (comp && typeof comp.refreshObjects === 'function') {
          comp.refreshObjects();
        }
      }
    },

    _refreshPortalCard: function (portal, now) {
      if (!portal.cardTex) return;
      var rem = portal.expiresAt - now;
      var isShared = portal.audience !== 'only-me';
      var subtitle = portal.isRemote && portal.ownerLabel
        ? 'From ' + portal.ownerLabel
        : null;
      drawPortalCard(portal.cardTex.ctx, 768, 224, {
        title: portal.title,
        origin: portal.origin,
        displayPath: portal.displayPath,
        subtitle: subtitle,
        audienceLabel: portal.audienceLabel,
        isShared: isShared,
        accent: rem <= 30000 ? '#ffb86c' : (isShared ? COLOR_SHARED : COLOR_VALID),
        countdown: formatCountdown(rem),
        expiringSoon: rem <= 30000
      });
      portal.cardTex.texture.needsUpdate = true;
    },

    _tickPortals: function (now, time, dt) {
      var expiredIds = [];
      var shouldUpdateCountdown = now - this._lastCountdownTick >= 1000;
      if (shouldUpdateCountdown) {
        this._lastCountdownTick = now;
      }

      var checkWalk = !this._menuOpen && !this._placing && !this._confirmPortalId && !this._navigating;
      var viewerPos = checkWalk ? this._getViewerPosition() : null;
      var viewerFwd = checkWalk ? this._getCameraForwardXZ() : null;
      var self = this;

      this._portals.forEach(function (portal) {
        if (now >= portal.expiresAt) {
          expiredIds.push(portal.id);
          return;
        }

        if (shouldUpdateCountdown) {
          self._refreshPortalCard(portal, now);
        }

        // Gentle portal vortex spin
        if (portal.apertureEl && portal.apertureEl.object3D) {
          // Rotate the texture, not the nonuniformly scaled ellipse.
          var mesh = portal.apertureEl.getObject3D('mesh');
          var map = mesh && mesh.material && mesh.material.map;
          if (map && map.center) {
            map.center.set(0.5, 0.5);
            map.rotation += dt * 0.45;
          }
        }

        if (!portal.hidden && checkWalk && viewerPos) {
          self._checkPortalWalkThrough(portal, viewerPos, viewerFwd, now);
        }
      });

      for (var i = 0; i < expiredIds.length; i++) {
        this.dismissPortal(expiredIds[i], 'expired');
      }
    },

    _checkPortalWalkThrough: function (portal, viewerPos, viewerFwd, now) {
      var dx = viewerPos.x - portal.position.x;
      var dz = viewerPos.z - portal.position.z;
      var dist = Math.hypot(dx, dz);

      // Must be observed outside portal clearance before walk-through can ever arm
      var outsideThreshold = Math.max(1.1, this.data.minDistance * 0.8);
      if (dist >= outsideThreshold) {
        portal.wasOutside = true;
      }

      // Compute viewer position in portal's local horizontal space
      var cos = Math.cos(portal.rotationY);
      var sin = Math.sin(portal.rotationY);
      var localX = dx * cos - dz * sin;
      var localZ = dx * sin + dz * cos;

      var prevZ = portal.lastLocalZ;
      portal.lastLocalZ = localZ;

      if (this.data.walkEntry === 'off') return;
      if (!portal.wasOutside) return;
      if ((now - portal.createdAt) / 1000 < this.data.armDelay) return;
      if (now - portal.lastWalkPromptAt < 3000) return;
      if (prevZ === null) return;

      // Crossed the doorway plane (z=0) inside the aperture bounds
      var crossed = (prevZ > 0 && localZ <= 0) || (prevZ < 0 && localZ >= 0);
      if (!crossed) return;
      if (Math.abs(localX) > 0.62) return;
      if (Math.abs(viewerPos.y - (portal.position.y + 1.15)) > 1.25) return;

      // Require roughly forward-facing entry (prevents accidental backing into a portal)
      if (viewerFwd) {
        var normalX = Math.sin(portal.rotationY);
        var normalZ = Math.cos(portal.rotationY);
        // Expected traversal direction is opposite the side we came from
        var travelSign = prevZ > 0 ? -1 : 1;
        var dot = viewerFwd.x * (normalX * travelSign) + viewerFwd.z * (normalZ * travelSign);
        if (dot < 0.2) return;
      }

      portal.lastWalkPromptAt = now;
      this.openConfirm(portal.id, 'walk');
    },

    _handlePortalAction: function (id, action, method) {
      var portal = this._portals.get(id);
      if (!portal || portal.hidden) return;
      if (action === 'dismiss') {
        this.dismissPortal(id, 'user');
      } else if (action === 'enter') {
        if (portal.isRemote) {
          this.openConfirm(id, method || 'button');
        } else {
          this.enterPortal(id, { method: method || 'button' });
        }
      } else if (action === 'aperture') {
        this.openConfirm(id, method || 'aperture');
      }
    },

    // --- Internal: Desktop, Touch & XR Input ---

    _bindControllers: function () {
      var self = this;
      var bindOne = function (selector, hand) {
        var el = self.el.querySelector ? self.el.querySelector(selector) : null;
        if (!el) return;

        var onConnected = function () {
          self._connectedHands[hand] = true;
          self._activeHand = hand;
        };
        var onDisconnected = function () {
          self._connectedHands[hand] = false;
        };
        var onTrigger = function () {
          if (!self._placing || self._menuOpen) return;
          self._activeHand = hand;
          // If raycaster is currently aiming at one of the preview VR buttons, let click handle it
          if (self._isControllerHittingPreviewButton(el)) {
            return;
          }
          self.confirmPlacement();
        };
        var onBButton = function () {
          if (self._placing) {
            self.cancelPlacement('user');
          } else if (self._confirmPortalId) {
            self.closeConfirm();
          }
        };
        var onAButton = function () {
          if (self._placing) self.rotatePreview(15);
        };
        var onXButton = function () {
          if (self._placing) self.rotatePreview(-15);
        };
        var onGrip = function () {
          if (self._placing) {
            self.rotatePreview(hand === 'right' ? 15 : -15);
          }
        };

        var pairs = [
          ['controllerconnected', onConnected],
          ['controllerdisconnected', onDisconnected],
          ['triggerdown', onTrigger],
          ['bbuttondown', onBButton],
          ['abuttondown', onAButton],
          ['xbuttondown', onXButton],
          ['gripdown', onGrip]
        ];
        for (var i = 0; i < pairs.length; i++) {
          el.addEventListener(pairs[i][0], pairs[i][1]);
          self._controllerListeners.push({ el: el, event: pairs[i][0], fn: pairs[i][1] });
        }
      };

      bindOne(this.data.leftHandSelector, 'left');
      bindOne(this.data.rightHandSelector, 'right');
    },

    _unbindControllers: function () {
      for (var i = 0; i < this._controllerListeners.length; i++) {
        var item = this._controllerListeners[i];
        item.el.removeEventListener(item.event, item.fn);
      }
      this._controllerListeners = [];
    },

    _isControllerHittingPreviewButton: function (ctrlEl) {
      var rc = ctrlEl && ctrlEl.components && ctrlEl.components.raycaster;
      if (!rc || !rc.intersectedEls) return false;
      for (var i = 0; i < rc.intersectedEls.length; i++) {
        var hitEl = rc.intersectedEls[i];
        if (hitEl && hitEl.getAttribute && hitEl.getAttribute('data-aw-portal-preview-btn') === 'true') {
          return true;
        }
      }
      return false;
    },

    _handleKeyDown: function (evt) {
      if (this._confirmPortalId && evt.key === 'Escape') {
        evt.preventDefault();
        this.closeConfirm();
        return;
      }
      if (!this._placing || this._menuOpen) return;
      if (isEditableTarget(evt.target)) return;

      if (evt.key === 'Escape') {
        evt.preventDefault();
        this.cancelPlacement('user');
      } else if (evt.key === 'Enter') {
        evt.preventDefault();
        this.confirmPlacement();
      } else if (evt.key === '[' || evt.key === ',') {
        evt.preventDefault();
        this.rotatePreview(-15);
      } else if (evt.key === ']' || evt.key === '.') {
        evt.preventDefault();
        this.rotatePreview(15);
      } else if (evt.key === 'r' || evt.key === 'R') {
        evt.preventDefault();
        this.rotatePreview(evt.shiftKey ? -15 : 15);
      }
    },

    _handlePointerMove: function (evt) {
      if (this._isInVR()) return;
      var canvas = this._getCanvas();
      if (!canvas) return;
      var rect = canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      this._pointerNdc.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      this._pointerNdc.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;

      if (this._placing) {
        this._hasPointerAim = true;
        this._placing.manualPoint = false;
        return;
      }

      if (!this._menuOpen && !this._confirmPortalId && this._portals.size > 0 && evt.target === canvas) {
        var hit = this._raycastPortalsDesktop(this._pointerNdc);
        this._setDesktopHover(hit);
      } else if (this._hoverPortalHit) {
        this._setDesktopHover(null);
      }
    },

    _handlePointerDown: function (evt) {
      if (this._isInVR()) return;
      var canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      if (evt.button !== 0 && evt.button !== 2) return;

      this._pointerDownInfo = {
        x: evt.clientX,
        y: evt.clientY,
        button: evt.button,
        pointerType: evt.pointerType || 'mouse',
        pointerId: evt.pointerId
      };
    },

    _handlePointerUp: function (evt) {
      if (this._isInVR()) return;
      var down = this._pointerDownInfo;
      this._pointerDownInfo = null;
      if (!down) return;

      var canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;

      var moveDist = Math.hypot(evt.clientX - down.x, evt.clientY - down.y);
      if (moveDist > 8) return; // Dragged to look around — do not click/place

      var rect = canvas.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        this._pointerNdc.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
        this._pointerNdc.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      }

      // Placement mode pointer handling
      if (this._placing && !this._menuOpen) {
        if (down.button === 2) {
          this.cancelPlacement('user');
          return;
        }
        if (down.button === 0) {
          this._hasPointerAim = true;
          this._placing.manualPoint = false;
          var prevPoint = this._placing.point;
          var aim = this._computeAimPoint();
          if (aim) {
            this._applyPreviewState(aim.point, aim.aimValid);
          }
          if (down.pointerType === 'touch') {
            // On touch: first tap aims preview; tapping near current preview confirms (or use HUD Place button)
            if (prevPoint && aim && distXZ(prevPoint, aim.point) < 0.65) {
              this.confirmPlacement();
            }
          } else {
            this.confirmPlacement();
          }
        }
        return;
      }

      // Placed portal desktop/touch click raycast
      if (!this._menuOpen && !this._confirmPortalId && down.button === 0 && this._portals.size > 0) {
        var hit = this._raycastPortalsDesktop(this._pointerNdc);
        if (hit) {
          this._handlePortalAction(hit.portalId, hit.action, down.pointerType === 'touch' ? 'touch' : 'click');
        }
      }
    },

    _handleWheel: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      var canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      var step = evt.deltaY > 0 ? 15 : -15;
      this.rotatePreview(step);
    },

    _handleContextMenu: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      var canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      this.cancelPlacement('user');
    },

    _raycastPortalsDesktop: function (ndc) {
      if (!this._raycaster || !this.el.camera) return null;
      var meshes = [];
      var meshToTarget = new Map();

      this._portals.forEach(function (portal) {
        if (portal.hidden) return;
        for (var i = 0; i < portal.hitTargets.length; i++) {
          var target = portal.hitTargets[i];
          var mesh = target.el && target.el.getObject3D && target.el.getObject3D('mesh');
          if (mesh) {
            meshes.push(mesh);
            meshToTarget.set(mesh, target);
          }
        }
      });

      if (meshes.length === 0) return null;
      this._raycaster.setFromCamera(ndc, this.el.camera);
      var hits = this._raycaster.intersectObjects(meshes, false);
      if (!hits || hits.length === 0) return null;

      return meshToTarget.get(hits[0].object) || null;
    },

    _setDesktopHover: function (target) {
      if (this._hoverPortalHit === target) return;
      if (this._hoverPortalHit && this._hoverPortalHit.action !== 'aperture') {
        this._hoverPortalHit.el.setAttribute('scale', '1 1 1');
      }
      this._hoverPortalHit = target;
      var canvas = this._getCanvas();
      if (target) {
        if (target.action !== 'aperture') {
          target.el.setAttribute('scale', '1.07 1.07 1');
        }
        if (canvas) {
          canvas.style.cursor = 'pointer';
          this._cursorOwned = true;
        }
      } else {
        this._restoreCursor();
      }
    },

    _restoreCursor: function () {
      if (!this._cursorOwned) return;
      var canvas = this._getCanvas();
      if (canvas && canvas.style.cursor === 'pointer') {
        canvas.style.cursor = '';
      }
      this._cursorOwned = false;
    },

    // --- Internal: Navigation, Back & XR Re-entry ---

    _handleNavigationBlocked: function (portal, reason, message) {
      this._navigating = false;
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      this._confirmPortalId = portal.id;
      this._emit('aw-portal-confirm-change', { open: true });
      this._renderConfirmDialog(portal, 'blocked', false, message);
      this._emit('aw-portal-navigation-blocked', {
        id: portal.id,
        url: portal.url,
        origin: portal.origin,
        reason: reason
      });
    },

    _handlePageShow: function (evt) {
      this._navigating = false;
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      if (this._confirmPortalId) {
        this.closeConfirm();
      }
      // Purge any portals that expired while away
      var now = Date.now();
      var expired = [];
      this._portals.forEach(function (p) {
        if (now >= p.expiresAt) expired.push(p.id);
      });
      for (var i = 0; i < expired.length; i++) {
        this.dismissPortal(expired[i], 'expired');
      }
      if (evt && evt.persisted) {
        this._checkReturnBanner();
      }
    },

    _handlePageHide: function () {
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
    },

    _saveReturnHint: function (portal, wasInVR) {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(RETURN_STORAGE_KEY, JSON.stringify({
            toOrigin: portal.origin,
            toTitle: portal.title,
            wasInVR: Boolean(wasInVR),
            at: Date.now()
          }));
        }
      } catch (err) {
        // Ignore storage restrictions
      }
    },

    _checkReturnBanner: function () {
      var raw = null;
      try {
        if (typeof sessionStorage !== 'undefined') {
          raw = sessionStorage.getItem(RETURN_STORAGE_KEY);
          if (raw) sessionStorage.removeItem(RETURN_STORAGE_KEY);
        }
      } catch (err) {
        return;
      }
      if (!raw) return;

      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return;
      }
      if (!parsed || !parsed.wasInVR || Date.now() - (parsed.at || 0) > 10 * 60 * 1000) {
        return;
      }

      var self = this;
      this._showToast('Returned from ' + (parsed.toOrigin || 'destination') + '.', false, {
        label: 'Enter VR',
        onClick: function () {
          if (typeof self.el.enterVR === 'function') {
            self.el.enterVR();
          }
        }
      });
    },

    _getActiveXRSession: function () {
      if (this.el && this.el.xrSession) return this.el.xrSession;
      if (this.el && this.el.renderer && this.el.renderer.xr && typeof this.el.renderer.xr.getSession === 'function') {
        return this.el.renderer.xr.getSession();
      }
      return null;
    },

    _endXRSessionSafely: function (session, timeoutMs) {
      return new Promise(function (resolve) {
        var settled = false;
        var done = function () {
          if (settled) return;
          settled = true;
          resolve();
        };
        var timer = setTimeout(done, timeoutMs || 600);
        try {
          Promise.resolve(session.end()).then(function () {
            clearTimeout(timer);
            done();
          }, function () {
            clearTimeout(timer);
            done();
          });
        } catch (err) {
          clearTimeout(timer);
          done();
        }
      });
    },

    // --- Internal: In-VR Confirm Panel ---

    _showVRConfirmPanel: function (portal) {
      this._destroyVRConfirmPanel();
      var self = this;
      var panel = document.createElement('a-entity');
      panel.setAttribute('data-aw-portal-vr-confirm', portal.id);

      // After crossing, the portal itself is behind the visitor.
      var eye = this._getViewerPosition();
      var fwd = this._getCameraForwardXZ();
      var yaw = Math.atan2(-fwd.x, -fwd.z);
      panel.setAttribute('position', [eye.x + 1.6 * fwd.x, eye.y, eye.z + 1.6 * fwd.z].join(' '));
      panel.setAttribute('rotation', '0 ' + (yaw * RAD2DEG) + ' 0');

      var textures = [];
      var cardTex = createCanvasTexture(768, 240, function (ctx, w, h) {
        var isShared = portal.audience !== 'only-me';
        drawPortalCard(ctx, w, h, {
          title: 'Enter ' + portal.title + '?',
          origin: portal.origin,
          audienceLabel: portal.audienceLabel,
          isShared: isShared,
          accent: isShared ? COLOR_SHARED : COLOR_VALID,
          statusText: portal.isRemote && portal.ownerLabel
            ? 'Shared by ' + portal.ownerLabel + ' \u00b7 Select Confirm to leave'
            : 'Select Confirm to leave this site',
          hintText: portal.url
        });
      });
      if (cardTex) textures.push(cardTex);

      var card = document.createElement('a-plane');
      card.setAttribute('width', '1.48');
      card.setAttribute('height', '0.46');
      card.setAttribute('position', '0 0.14 0');
      card.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(card, cardTex, 1);
      panel.appendChild(card);

      var confirmTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Confirm Enter', '#26cfa0', '#8cffdf', '#07181d');
      });
      var stayTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Stay here', 'rgba(26,38,56,0.95)', '#8fa4bd', '#eef6ff');
      });
      if (confirmTex) textures.push(confirmTex);
      if (stayTex) textures.push(stayTex);

      var confirmBtn = document.createElement('a-plane');
      confirmBtn.setAttribute('class', 'aw-hit');
      confirmBtn.setAttribute('width', '0.56');
      confirmBtn.setAttribute('height', '0.17');
      confirmBtn.setAttribute('position', '-0.32 -0.22 0.02');
      confirmBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(confirmBtn, confirmTex, 1);
      confirmBtn.addEventListener('click', function (evt) {
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        self.enterPortal(portal.id, { method: 'vr-confirm' });
      });
      panel.appendChild(confirmBtn);

      var stayBtn = document.createElement('a-plane');
      stayBtn.setAttribute('class', 'aw-hit');
      stayBtn.setAttribute('width', '0.56');
      stayBtn.setAttribute('height', '0.17');
      stayBtn.setAttribute('position', '0.32 -0.22 0.02');
      stayBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(stayBtn, stayTex, 1);
      stayBtn.addEventListener('click', function (evt) {
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        self.closeConfirm();
      });
      panel.appendChild(stayBtn);

      this._containerEl.appendChild(panel);
      this._confirmVRPanel = { el: panel, textures: textures };
    },

    _destroyVRConfirmPanel: function () {
      if (!this._confirmVRPanel) return;
      if (this._confirmVRPanel.el && this._confirmVRPanel.el.parentNode) {
        this._confirmVRPanel.el.parentNode.removeChild(this._confirmVRPanel.el);
      }
      disposeResources(this._confirmVRPanel.textures);
      this._confirmVRPanel = null;
    },

    // --- Internal: DOM HUD & Dialogs (Desktop/Touch + Blocked Fallback) ---

    _createOverlayRoot: function () {
      if (typeof document === 'undefined' || !document.body) return null;
      var root = document.createElement('div');
      root.className = 'aw-portals-root';
      root.setAttribute('data-aw-portals-ui', '');
      document.body.appendChild(root);
      return root;
    },

    _updateHudVisibility: function () {
      if (!this._overlayRoot) return;
      var hud = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (hud) {
        hud.style.display = this._isInVR() ? 'none' : '';
      }
    },

    _renderPlacementHud: function () {
      if (!this._overlayRoot || !this._placing) return;
      this._clearPlacementHud();

      var self = this;
      var p = this._placing;
      var valid = Boolean(p.validation && p.validation.valid);

      var hud = document.createElement('div');
      hud.className = 'aw-portals-hud' + (valid ? '' : ' is-invalid');
      hud.setAttribute('data-aw-portals-hud', '');
      hud.setAttribute('role', 'region');
      hud.setAttribute('aria-label', 'Portal placement controls');
      if (this._isInVR()) {
        hud.style.display = 'none';
      }

      var top = document.createElement('div');
      top.className = 'aw-portals-hud-top';

      var dest = document.createElement('div');
      dest.className = 'aw-portals-hud-dest';

      var titleSpan = document.createElement('span');
      titleSpan.className = 'aw-portals-hud-title';
      titleSpan.textContent = p.title;
      dest.appendChild(titleSpan);

      var originSpan = document.createElement('span');
      originSpan.className = 'aw-portals-origin';
      originSpan.textContent = p.origin;
      dest.appendChild(originSpan);

      var badge = document.createElement('span');
      badge.className = 'aw-portals-badge' + (p.audience !== 'only-me' ? ' is-shared' : '');
      badge.setAttribute('data-aw-portals-audience', p.audience);
      badge.textContent = p.audienceLabel;
      dest.appendChild(badge);

      top.appendChild(dest);

      var status = document.createElement('div');
      status.className = 'aw-portals-status';
      status.textContent = valid ? '' : '\u2715 ' + p.validation.message;
      if (!valid) top.appendChild(status);
      hud.appendChild(top);

      var actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      var rotLeft = document.createElement('button');
      rotLeft.type = 'button';
      rotLeft.className = 'aw-portals-btn';
      rotLeft.textContent = '\u27f2 -15\u00b0';
      rotLeft.addEventListener('click', function () { self.rotatePreview(-15); });
      actions.appendChild(rotLeft);

      var rotRight = document.createElement('button');
      rotRight.type = 'button';
      rotRight.className = 'aw-portals-btn';
      rotRight.textContent = '\u27f3 +15\u00b0';
      rotRight.addEventListener('click', function () { self.rotatePreview(15); });
      actions.appendChild(rotRight);

      var confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'aw-portals-btn aw-portals-btn-primary';
      confirmBtn.textContent = 'Place portal';
      confirmBtn.disabled = !valid;
      confirmBtn.addEventListener('click', function () { self.confirmPlacement(); });
      actions.appendChild(confirmBtn);

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'aw-portals-btn aw-portals-btn-danger';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () { self.cancelPlacement('user'); });
      actions.appendChild(cancelBtn);

      hud.appendChild(actions);

      var hint = document.createElement('div');
      hint.className = 'aw-portals-hint';
      hint.textContent = 'Aim at clear ground \u00b7 Drag to look \u00b7 Scroll or [ ] to rotate \u00b7 Click to place \u00b7 Esc to cancel';
      hud.appendChild(hint);

      this._overlayRoot.appendChild(hud);
    },

    _clearPlacementHud: function () {
      if (!this._overlayRoot) return;
      var existing = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _renderConfirmDialog: function (portal, method, isNavigating, noticeMessage) {
      if (!this._overlayRoot) return;
      this._clearConfirmDialog();

      var self = this;
      var backdrop = document.createElement('div');
      backdrop.className = 'aw-portals-backdrop';
      backdrop.setAttribute('data-aw-portals-confirm', portal.id);

      var dialog = document.createElement('div');
      dialog.className = 'aw-portals-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Enter portal destination');

      var heading = document.createElement('h2');
      heading.textContent = isNavigating ? 'Travelling to ' + portal.title : 'Enter portal to ' + portal.title + '?';
      dialog.appendChild(heading);

      var urlBox = document.createElement('div');
      urlBox.className = 'aw-portals-url-box';

      var originRow = document.createElement('div');
      originRow.style.display = 'flex';
      originRow.style.alignItems = 'center';
      originRow.style.justifyContent = 'space-between';
      originRow.style.gap = '8px';

      var originEl = document.createElement('span');
      originEl.className = 'aw-portals-origin';
      originEl.setAttribute('data-aw-portals-origin', '');
      originEl.textContent = portal.origin;
      originRow.appendChild(originEl);

      var badge = document.createElement('span');
      badge.className = 'aw-portals-badge' + (portal.audience !== 'only-me' ? ' is-shared' : '');
      badge.textContent = portal.audienceLabel;
      originRow.appendChild(badge);
      urlBox.appendChild(originRow);

      if (portal.isRemote && portal.ownerLabel) {
        var ownerLine = document.createElement('div');
        ownerLine.className = 'aw-portals-hint';
        ownerLine.setAttribute('data-aw-portals-owner', portal.ownerId || '');
        ownerLine.textContent = 'Shared by ' + portal.ownerLabel;
        urlBox.appendChild(ownerLine);
      }

      var fullUrl = document.createElement('div');
      fullUrl.className = 'aw-portals-full-url';
      fullUrl.textContent = portal.url;
      urlBox.appendChild(fullUrl);
      dialog.appendChild(urlBox);

      if (noticeMessage) {
        var notice = document.createElement('div');
        notice.className = 'aw-portals-hint';
        notice.style.color = isNavigating ? '#9fffe4' : '#ffb3bc';
        notice.textContent = noticeMessage;
        dialog.appendChild(notice);
      }

      // Ordinary clickable link — always present so standard browser navigation & Back keep working
      var directLink = document.createElement('a');
      directLink.className = 'aw-portals-link';
      directLink.setAttribute('data-aw-portals-direct-link', '');
      directLink.href = portal.url;
      directLink.rel = 'noopener noreferrer';
      directLink.textContent = 'Open link directly: ' + portal.origin;
      dialog.appendChild(directLink);

      var actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      if (!isNavigating) {
        var enterBtn = document.createElement('button');
        enterBtn.type = 'button';
        enterBtn.className = 'aw-portals-btn aw-portals-btn-primary';
        enterBtn.setAttribute('data-aw-portals-enter-btn', '');
        enterBtn.textContent = 'Enter destination';
        enterBtn.addEventListener('click', function () {
          self.enterPortal(portal.id, { method: method === 'walk' ? 'walk-confirm' : 'dialog-confirm' });
        });
        actions.appendChild(enterBtn);
      }

      var stayBtn = document.createElement('button');
      stayBtn.type = 'button';
      stayBtn.className = 'aw-portals-btn';
      stayBtn.textContent = isNavigating ? 'Cancel' : 'Stay here';
      stayBtn.addEventListener('click', function () {
        self._navigating = false;
        if (self._navTimer) {
          clearTimeout(self._navTimer);
          self._navTimer = null;
        }
        self.closeConfirm();
      });
      actions.appendChild(stayBtn);

      var dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'aw-portals-btn aw-portals-btn-danger';
      dismissBtn.textContent = portal.isRemote ? 'Hide portal' : 'Dismiss portal';
      dismissBtn.addEventListener('click', function () {
        self.dismissPortal(portal.id, 'user');
      });
      actions.appendChild(dismissBtn);

      dialog.appendChild(actions);
      backdrop.appendChild(dialog);
      backdrop.addEventListener('click', function (evt) {
        if (evt.target === backdrop) {
          self.closeConfirm();
        }
      });

      this._overlayRoot.appendChild(backdrop);
    },

    _clearConfirmDialog: function () {
      if (!this._overlayRoot) return;
      var existing = this._overlayRoot.querySelector('[data-aw-portals-confirm]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _showToast: function (message, isError, actionBtn) {
      if (!this._overlayRoot) return;
      var existing = this._overlayRoot.querySelector('[data-aw-portals-toast]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }

      var toast = document.createElement('div');
      toast.className = 'aw-portals-toast' + (isError ? ' is-error' : '');
      toast.setAttribute('data-aw-portals-toast', '');
      toast.setAttribute('role', 'status');

      var text = document.createElement('span');
      text.textContent = message;
      toast.appendChild(text);

      if (actionBtn && actionBtn.label && typeof actionBtn.onClick === 'function') {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'aw-portals-btn aw-portals-btn-primary';
        btn.textContent = actionBtn.label;
        btn.addEventListener('click', function () {
          actionBtn.onClick();
          if (toast.parentNode) toast.parentNode.removeChild(toast);
        });
        toast.appendChild(btn);
      }

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'aw-portals-btn';
      closeBtn.textContent = '\u00d7';
      closeBtn.setAttribute('aria-label', 'Close notification');
      closeBtn.addEventListener('click', function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      });
      toast.appendChild(closeBtn);

      this._overlayRoot.appendChild(toast);

      var duration = actionBtn ? 10000 : 4000;
      this._toastTimer = setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, duration);
    },

    // --- Internal: Scene / Geometry Helpers ---

    _isInVR: function () {
      return Boolean((this.el && typeof this.el.is === 'function' && this.el.is('vr-mode')) || this._getActiveXRSession());
    },

    _getCanvas: function () {
      return (this.el && this.el.canvas) || null;
    },

    _getViewerPosition: function () {
      var camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
      var pos = getEntityWorldPosition(camEl, this._tmpVecA);
      if (pos) return pos;

      if (this.el.camera && typeof this.el.camera.getWorldPosition === 'function') {
        var v = this.el.camera.getWorldPosition(this._tmpVecA);
        if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
          return { x: v.x, y: v.y, z: v.z };
        }
      }

      var rigEl = this.el.querySelector ? this.el.querySelector(this.data.rigSelector) : null;
      pos = getEntityWorldPosition(rigEl, this._tmpVecA);
      if (pos) return pos;

      return { x: 0, y: 1.6, z: 0 };
    },

    _getCameraForwardXZ: function () {
      var ray = this._getCameraForwardRay();
      if (!ray) return { x: 0, z: -1 };
      var len = Math.hypot(ray.direction.x, ray.direction.z);
      if (len < 1e-4) return { x: 0, z: -1 };
      return { x: ray.direction.x / len, z: ray.direction.z / len };
    },

    _getCameraForwardRay: function () {
      var obj = null;
      var camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
      if (camEl && camEl.object3D) {
        obj = camEl.object3D;
      } else if (this.el.camera) {
        obj = this.el.camera;
      }
      if (!obj || typeof obj.getWorldPosition !== 'function' || typeof obj.getWorldQuaternion !== 'function') {
        return null;
      }
      if (typeof obj.updateWorldMatrix === 'function') {
        obj.updateWorldMatrix(true, false);
      }
      var origin = obj.getWorldPosition(this._tmpVecA);
      var quat = obj.getWorldQuaternion(this._tmpQuat);
      var dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
      return {
        origin: { x: origin.x, y: origin.y, z: origin.z },
        direction: { x: dir.x, y: dir.y, z: dir.z }
      };
    },

    _getControllerRay: function (hand) {
      var selector = hand === 'left' ? this.data.leftHandSelector : this.data.rightHandSelector;
      var ctrl = this.el.querySelector ? this.el.querySelector(selector) : null;
      if (!ctrl) return null;

      // Prefer A-Frame raycaster's configured target ray if initialized
      var rc = ctrl.components && ctrl.components.raycaster && ctrl.components.raycaster.raycaster;
      if (rc && rc.ray && rc.ray.origin && rc.ray.direction) {
        var dLen = Math.hypot(rc.ray.direction.x, rc.ray.direction.y, rc.ray.direction.z);
        if (dLen > 0.1) {
          return {
            origin: { x: rc.ray.origin.x, y: rc.ray.origin.y, z: rc.ray.origin.z },
            direction: { x: rc.ray.direction.x / dLen, y: rc.ray.direction.y / dLen, z: rc.ray.direction.z / dLen }
          };
        }
      }

      if (ctrl.object3D && typeof ctrl.object3D.getWorldPosition === 'function' && typeof ctrl.object3D.getWorldQuaternion === 'function') {
        if (typeof ctrl.object3D.updateWorldMatrix === 'function') {
          ctrl.object3D.updateWorldMatrix(true, false);
        }
        var origin = ctrl.object3D.getWorldPosition(this._tmpVecA);
        var quat = ctrl.object3D.getWorldQuaternion(this._tmpQuat);
        var dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
        return {
          origin: { x: origin.x, y: origin.y, z: origin.z },
          direction: { x: dir.x, y: dir.y, z: dir.z }
        };
      }
      return null;
    },

    _getDefaultPreviewPoint: function () {
      var viewer = this._getViewerPosition();
      var fwd = this._getCameraForwardXZ();
      var dist = Math.max(this.data.minDistance + 1.4, 3.0);
      return {
        x: viewer.x + fwd.x * dist,
        y: this.data.groundY,
        z: viewer.z + fwd.z * dist
      };
    },

    _emit: function (name, detail) {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') return;
      this.el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail: detail }));
    },

    _emitError: function (code, message, url) {
      this._emit('aw-portal-error', { code: code, message: message, url: url || '' });
    }
  });

  function snapshotPortal(p) {
    var snap = {
      id: p.id,
      url: p.url,
      origin: p.origin,
      title: p.title,
      audience: p.audience,
      position: { x: p.position.x, y: p.position.y, z: p.position.z },
      rotationY: p.rotationY,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt
    };
    if (p.isRemote) {
      snap.isRemote = true;
      snap.ownerId = p.ownerId;
      snap.ownerLabel = p.ownerLabel;
      snap.remoteKey = p.remoteKey;
      snap.hidden = Boolean(p.hidden);
    }
    return snap;
  }

  function isEditableTarget(target) {
    if (!target) return false;
    var tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
  }
})();
