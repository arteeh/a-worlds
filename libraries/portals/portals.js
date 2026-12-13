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

  const THREE = AFRAME.THREE;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const MAX_URL_LENGTH = 2048;
  const MAX_TITLE_LENGTH = 48;
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const WHITESPACE_RE = /\s/;
  const LOOPBACK_HOSTS = {
    localhost: true,
    '127.0.0.1': true,
    '[::1]': true,
    '::1': true
  };
  const RETURN_STORAGE_KEY = 'aw-portals:last-nav';
  const STYLE_ID = 'aw-portals-styles';

  const COLOR_VALID = '#6ef7cf';
  const COLOR_VALID_GLOW = '#29d9a8';
  const COLOR_SHARED = '#63b3ff';
  const COLOR_INVALID = '#ff5c6c';
  const COLOR_FRAME = '#1a2a3a';
  const MAX_OWNER_LABEL_LENGTH = 32;
  const MAX_REMOTE_COORD = 10000;
  const MAX_TERRAIN_DELTA = 2.5;

  const REASON_MESSAGES = {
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
    const allowLocalhost = options && options.allowLocalhost === true;
    if (typeof rawUrl !== 'string') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must be a string.' };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: false, code: 'empty-url', message: 'Destination URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, code: 'url-too-long', message: 'Destination URL is too long.' };
    }
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
      return { ok: false, code: 'invalid-url', message: 'Destination URL contains invalid characters.' };
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, code: 'invalid-url', message: 'Destination URL is not a valid absolute URL.' };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        code: 'credentials-not-allowed',
        message: 'Destination URL must not include embedded credentials.'
      };
    }

    const proto = parsed.protocol.toLowerCase();
    const host = (parsed.hostname || '').toLowerCase();

    if (proto === 'http:') {
      if (!allowLocalhost || LOOPBACK_HOSTS[host] !== true) {
        return {
          ok: false,
          code: 'insecure-protocol',
          message: 'Only HTTPS destinations are allowed.'
        };
      }
    } else if (proto !== 'https:') {
      return {
        ok: false,
        code: 'unsafe-protocol',
        message: 'Unsafe URL protocol (' + proto + ') rejected.'
      };
    }

    if (!host || parsed.origin === 'null') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must have a valid host.' };
    }

    let displayPath = (parsed.pathname || '/') + (parsed.search || '');
    if (displayPath.length > 44) {
      displayPath = displayPath.slice(0, 41) + '...';
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      hostname: parsed.hostname,
      displayPath
    };
  }

  function sanitizeTitle(rawTitle, fallback) {
    if (typeof rawTitle !== 'string') {
      return fallback || 'Portal';
    }
    let cleaned = rawTitle.replace(/[\p{Cc}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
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
    let cleaned = rawOwner.replace(/[\p{Cc}]+/gu, ' ').replace(/\s+/gu, ' ').trim();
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
    const normalized = String(rawAudience).trim().toLowerCase();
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
    const t = (groundY - origin.y) / direction.y;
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
    const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function parsePositionAttr(attr) {
    if (!attr) return null;
    if (typeof attr === 'object' && Number.isFinite(attr.x) && Number.isFinite(attr.y) && Number.isFinite(attr.z)) {
      return { x: attr.x, y: attr.y, z: attr.z };
    }
    if (typeof attr === 'string') {
      const parts = attr.trim().split(/\s+/).map(Number);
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
      const v = el.object3D.getWorldPosition(tmpVec || new THREE.Vector3());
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
    let radius = defaultRadius;
    if (!el) return radius;
    if (typeof el.getAttribute === 'function') {
      const raw = el.getAttribute('data-aw-radius');
      if (raw !== null && raw !== undefined && raw !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          radius = Math.max(radius, parsed);
        }
      }
    }
    if (el.components && attrName && el.components[attrName] && el.components[attrName].data) {
      const compR = Number(el.components[attrName].data.radius);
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
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return null;
    drawFn(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return { texture: tex, canvas, ctx };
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
    let str = text;
    while (str.length > 3 && ctx.measureText(str + '\u2026').width > maxWidth) {
      str = str.slice(0, -1);
    }
    return str + '\u2026';
  }

  function drawPortalCard(ctx, w, h, data) {
    ctx.clearRect(0, 0, w, h);

    drawRoundedRect(ctx, 10, 10, w - 20, h - 20, 26);
    ctx.fillStyle = 'rgba(13, 21, 34, 0.94)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = data.accent || COLOR_VALID;
    ctx.stroke();

    ctx.font = '700 38px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#f2f7ff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const titleText = truncateText(ctx, data.title || 'Portal', w - 250);
    ctx.fillText(titleText, 38, 60);

    const badgeLabel = data.audienceLabel || 'Only me';
    const isSharedBadge = Boolean(data.isShared);
    ctx.font = '600 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    const badgeW = Math.max(122, ctx.measureText(badgeLabel).width + 36);
    drawRoundedRect(ctx, w - badgeW - 34, 36, badgeW, 44, 22);
    ctx.fillStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.20)' : 'rgba(110, 247, 207, 0.16)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.65)' : 'rgba(110, 247, 207, 0.55)';
    ctx.stroke();
    ctx.fillStyle = isSharedBadge ? '#bfe0ff' : '#9fffe4';
    ctx.textAlign = 'center';
    ctx.fillText(badgeLabel, w - badgeW / 2 - 34, 59);

    ctx.textAlign = 'left';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = COLOR_VALID;

    ctx.fillText(data.origin || '', 38, 120, w - 76);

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
      const baseSub = data.subtitle || (data.displayPath && data.displayPath !== '/' ? data.displayPath : 'Temporary portal');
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
    const cx = w / 2;
    const cy = h / 2;
    const grad = ctx.createRadialGradient(cx, cy, w * 0.04, cx, cy, w * 0.5);
    grad.addColorStop(0, 'rgba(124, 255, 213, 0.55)');
    grad.addColorStop(0.45, 'rgba(38, 166, 174, 0.34)');
    grad.addColorStop(0.82, 'rgba(18, 42, 72, 0.55)');
    grad.addColorStop(1, 'rgba(110, 247, 207, 0.85)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(180, 255, 236, 0.28)';
    ctx.lineWidth = 4;
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.1 * i, i * 0.8, i * 0.8 + Math.PI * 1.15);
      ctx.stroke();
    }
  }

  function applyPlaneCanvasTexture(el, texObj, opacity) {
    if (!el || !texObj) return;
    const apply = function () {
      const mesh = el.getObject3D && el.getObject3D('mesh');
      if (!mesh || !mesh.material) return;
      mesh.material.map = texObj.texture;
      mesh.material.transparent = true;
      mesh.material.opacity = opacity === undefined ? 1 : opacity;
      mesh.material.needsUpdate = true;
    };

    if (el.hasLoaded) apply();
    else el.addEventListener('loaded', apply, { once: true });
  }

  function disposeResources(texList) {
    if (!texList) return;
    for (let i = 0; i < texList.length; i++) {
      const item = texList[i];
      if (item && item.texture && typeof item.texture.dispose === 'function') {
        item.texture.dispose();
      }
    }
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || !document.head) return null;
    const existing = document.getElementById(STYLE_ID);
    if (existing) return existing;
    const style = document.createElement('style');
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
      const self = this;

      this.validate = function () {
        return true;
      };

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

      this._hasPointerAim = false;
      this._pointerNdc = THREE && THREE.Vector2 ? new THREE.Vector2(0, 0) : { x: 0, y: 0 };
      this._pointerDownInfo = null;
      this._raycaster = THREE && THREE.Raycaster ? new THREE.Raycaster() : null;
      this._tmpVecA = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpVecB = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpQuat = THREE && THREE.Quaternion ? new THREE.Quaternion() : null;

      this._containerEl = document.createElement('a-entity');
      this._containerEl.setAttribute('data-aw-portals-container', '');
      this.el.appendChild(this._containerEl);

      this._styleEl = ensureStyles();
      this._overlayRoot = this._createOverlayRoot();

      this._onPortalPlace = function (evt) {
        const detail = (evt && evt.detail) || {};
        self.startPlacement({
          url: detail.url,
          title: detail.title,
          audience: detail.audience,
          ttl: detail.ttl
        });
      };

      this._onMenuChange = function (evt) {
        const open = Boolean(evt && evt.detail && evt.detail.open);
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

    validateUrl: function (url) {
      return validatePortalUrl(url, { allowLocalhost: this.data.allowLocalhost });
    },

    validatePoint: function (point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      const viewerPos = this._getViewerPosition();
      const viewerDist = distXZ(point, viewerPos);
      if (viewerDist < this.data.minDistance) {
        return { valid: false, reason: 'too-close', message: REASON_MESSAGES['too-close'] };
      }
      if (viewerDist > this.data.maxDistance) {
        return { valid: false, reason: 'too-far', message: REASON_MESSAGES['too-far'] };
      }

      if (typeof this.validate === 'function') {
        let hookOk;
        try {
          hookOk = Boolean(this.validate({ x: point.x, y: point.y, z: point.z }));
        } catch {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      const spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (let i = 0; i < spawns.length; i++) {
        const spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          const spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(point, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      const people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (let j = 0; j < people.length; j++) {
        const personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          const personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(point, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      const portalsIter = this._portals.values();
      let next = portalsIter.next();
      while (!next.done) {
        const existing = next.value;
        if (!existing.hidden && distXZ(point, existing.position) < this.data.portalClearance) {
          return { valid: false, reason: 'portal-overlap', message: REASON_MESSAGES['portal-overlap'] };
        }
        next = portalsIter.next();
      }

      return { valid: true, reason: 'ok', message: REASON_MESSAGES.ok };
    },

    validateRemotePoint: function (point, options) {
      const opts = options || {};
      if (
        !point ||
        !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z) ||
        Math.abs(point.x) > MAX_REMOTE_COORD || Math.abs(point.y) > MAX_REMOTE_COORD || Math.abs(point.z) > MAX_REMOTE_COORD
      ) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      let groundY = this.data.groundY;
      if (typeof this.groundHeight === 'function') {
        let sampledY;
        try {
          sampledY = this.groundHeight(point.x, point.z);
        } catch {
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

      const snapped = { x: point.x, y: groundY, z: point.z };

      if (typeof this.validate === 'function') {
        let hookOk;
        try {
          hookOk = Boolean(this.validate({ x: snapped.x, y: snapped.y, z: snapped.z }));
        } catch {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      const spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (let i = 0; i < spawns.length; i++) {
        const spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          const spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(snapped, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      const people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (let j = 0; j < people.length; j++) {
        const personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          const personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(snapped, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      const ignoreKey = opts.ignoreRemoteKey || null;
      const portalsIter = this._portals.values();
      let next = portalsIter.next();
      while (!next.done) {
        const existing = next.value;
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
      const allowFriends = this._audienceAdapter && this._audienceAdapter.allowFriends;
      const allowAnyoneHere = Boolean(this._audienceAdapter && this._audienceAdapter.allowAnyoneHere);
      const hasExplicit = rawAudience !== undefined && rawAudience !== null && rawAudience !== '';
      if (hasExplicit) {
        return validateAudience(rawAudience, allowAnyoneHere, allowFriends);
      }
      if (useDefaultAdapter && this._audienceAdapter && this._audienceAdapter.resolveDefaultAudience) {
        let resolved;
        try {
          resolved = this._audienceAdapter.resolveDefaultAudience();
        } catch {
          resolved = 'only-me';
        }
        return validateAudience(resolved, allowAnyoneHere, allowFriends);
      }
      return validateAudience('only-me', allowAnyoneHere, allowFriends);
    },

    _countLocalPortals: function () {
      let count = 0;
      this._portals.forEach(function (p) {
        if (!p.isRemote) count++;
      });
      return count;
    },

    _countRemotePortals: function () {
      let count = 0;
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
      const list = [];
      this._portals.forEach(function (p) {
        list.push(snapshotPortal(p));
      });
      return list;
    },

    getLocalPortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        if (!p.isRemote) list.push(snapshotPortal(p));
      });
      return list;
    },

    getRemotePortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        if (p.isRemote) list.push(snapshotPortal(p));
      });
      return list;
    },

    areRemotePortalsHidden: function () {
      return Boolean(this._remotePortalsHidden);
    },

    setRemotePortalsHidden: function (hidden) {
      const nextHidden = Boolean(hidden);
      if (this._remotePortalsHidden === nextHidden) {
        return nextHidden;
      }
      this._remotePortalsHidden = nextHidden;
      const self = this;
      this._portals.forEach(function (portal) {
        if (portal.isRemote) {
          self._applyRemoteHiddenState(portal, nextHidden);
        }
      });
      if (nextHidden && this._confirmPortalId) {
        const confirming = this._portals.get(this._confirmPortalId);
        if (confirming && confirming.isRemote) {
          this.closeConfirm();
        }
      }
      if (nextHidden && this._hoverPortalHit) {
        const hovered = this._portals.get(this._hoverPortalHit.portalId);
        if (hovered && hovered.isRemote) {
          this._setDesktopHover(null);
        }
      }
      this._refreshRaycasters();
      return nextHidden;
    },

    upsertRemotePortal: function (cfg) {
      const opts = cfg || {};
      if (typeof opts.ownerId !== 'string' || !opts.ownerId.trim()) {
        return { ok: false, code: 'invalid-owner', message: 'Remote portal ownerId is required.' };
      }
      const ownerId = opts.ownerId.trim();
      const remoteKey = typeof opts.remoteKey === 'string' && opts.remoteKey.trim()
        ? opts.remoteKey.trim()
        : (ownerId + ':' + String(opts.remoteId || ''));
      if (!remoteKey || remoteKey === ownerId + ':') {
        return { ok: false, code: 'invalid-key', message: 'Remote portal identifier is required.' };
      }

      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const rotY = Number(opts.rotationY);
      if (!Number.isFinite(rotY)) {
        return { ok: false, code: 'invalid-rotation', message: 'Remote portal rotation must be finite.' };
      }

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        return { ok: false, code: 'expired', message: 'Remote portal TTL must be positive.' };
      }
      ttlSec = Math.max(1, ttlSec);

      const pointCheck = this.validateRemotePoint(opts.position, { ignoreRemoteKey: remoteKey });
      if (!pointCheck.valid) {
        return { ok: false, code: pointCheck.reason, message: pointCheck.message };
      }

      const title = sanitizeTitle(opts.title, urlCheck.hostname);
      const ownerLabel = sanitizeOwnerLabel(opts.ownerLabel, ownerId.slice(0, 12));
      const now = Date.now();
      const existingId = this._remoteKeyToId.get(remoteKey);
      const existing = existingId ? this._portals.get(existingId) : null;

      if (existing && existing.isRemote) {
        const changedDest = existing.url !== urlCheck.url;
        const movedFar = distXZ(existing.position, pointCheck.point) > 0.25;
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

      const snap = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title,
        audience: opts.audience === 'friends' ? 'friends' : 'anyone-here',
        audienceLabel: opts.audience === 'friends' ? 'Friends' : 'Anyone here',
        ttl: ttlSec,
        position: pointCheck.point,
        rotationY: rotY,
        isRemote: true,
        ownerId,
        ownerLabel,
        remoteKey,
        hidden: this._remotePortalsHidden
      });

      this._remoteKeyToId.set(remoteKey, snap.id);
      return { ok: true, portal: snap, updated: false };
    },

    removeRemotePortal: function (idOrKey, reason) {
      const id = this._remoteKeyToId.get(idOrKey) || idOrKey;
      const portal = this._portals.get(id);
      if (!portal || !portal.isRemote) return false;
      return this.dismissPortal(id, reason || 'remote-removed');
    },

    startPlacement: function (options) {
      const opts = options || {};
      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        this._showToast(urlCheck.message, true);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const hasExplicitAudience = opts.audience !== undefined && opts.audience !== null && opts.audience !== '';
      if (hasExplicitAudience) {
        const explicitCheck = this._resolveAudience(opts.audience, false);
        if (!explicitCheck.ok) {
          this._emitError(explicitCheck.code, explicitCheck.message, urlCheck.url);
          this._showToast(explicitCheck.message, true);
          return { ok: false, code: explicitCheck.code, message: explicitCheck.message };
        }
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        const limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached — dismiss one first.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        this._showToast(limitMsg, true);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      if (this._confirmPortalId) {
        this.closeConfirm();
      }
      if (this._placing) {
        this.cancelPlacement('replaced');
      }

      const audienceCheck = this._resolveAudience(opts.audience, true);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        this._showToast(audienceCheck.message, true);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        ttlSec = this.data.defaultTtl;
      }
      ttlSec = Math.max(10, ttlSec);

      const title = sanitizeTitle(opts.title, urlCheck.hostname);
      const initialPoint = this._getDefaultPreviewPoint();
      const viewerPos = this._getViewerPosition();
      const baseYaw = Math.atan2(viewerPos.x - initialPoint.x, viewerPos.z - initialPoint.z);

      this._placing = {
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title,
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
      const cancelled = this._placing;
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
      let deg = Number(degrees);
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
      const state = this._placing;
      if (!state.aimValid) {
        this._emitError('aim-ground', REASON_MESSAGES['aim-ground'], state.url);
        this._showToast(REASON_MESSAGES['aim-ground'], true);
        return null;
      }

      const check = this.validatePoint(state.point);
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
      const placedResult = this._createPortalRecord({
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
      const opts = options || {};
      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const audienceCheck = this._resolveAudience(opts.audience, false);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        const limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      const point = opts.position || { x: 0, y: this.data.groundY, z: -3 };
      const check = this.validatePoint(point);
      if (!check.valid) {
        this._emitError('invalid-placement', check.message, urlCheck.url);
        return { ok: false, code: check.reason, message: check.message };
      }

      const viewerPos = this._getViewerPosition();
      const rotationY = Number.isFinite(opts.rotationY)
        ? opts.rotationY
        : Math.atan2(viewerPos.x - point.x, viewerPos.z - point.z);

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) ttlSec = this.data.defaultTtl;
      ttlSec = Math.max(10, ttlSec);

      const portal = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: sanitizeTitle(opts.title, urlCheck.hostname),
        audience: audienceCheck.audience,
        audienceLabel: audienceCheck.label,
        ttl: ttlSec,
        position: { x: point.x, y: point.y, z: point.z },
        rotationY
      });

      return { ok: true, portal };
    },

    openConfirm: function (id, method) {
      const portal = this._portals.get(id);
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
      const self = this;
      const opts = options || {};
      const portal = this._portals.get(id);
      if (!portal || portal.hidden) {
        return Promise.resolve({ ok: false, reason: 'not-found' });
      }

      const urlCheck = this.validateUrl(portal.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, portal.url);
        return Promise.resolve({ ok: false, blocked: true, reason: urlCheck.code });
      }

      if (opts.confirm) {
        this.openConfirm(id, opts.method || 'api');
        return Promise.resolve({ ok: true, pendingConfirm: true });
      }

      const method = opts.method || 'button';
      const snap = snapshotPortal(portal);
      const enterEvt = new CustomEvent('aw-portal-enter', {
        bubbles: true,
        cancelable: true,
        detail: {
          id: portal.id,
          url: portal.url,
          origin: portal.origin,
          title: portal.title,
          audience: portal.audience,
          method
        }
      });

      const allowed = this.el.dispatchEvent(enterEvt);
      if (!allowed) {
        this._handleNavigationBlocked(portal, 'prevented', 'Navigation was cancelled by the site. Use the direct link below if you still want to visit.');
        return Promise.resolve({ ok: false, blocked: true, reason: 'prevented' });
      }

      this._navigating = true;
      const wasInVR = this._isInVR();
      this._saveReturnHint(portal, wasInVR);
      this._renderConfirmDialog(portal, method, true, 'Opening ' + portal.origin + '\u2026');
      this._destroyVRConfirmPanel();

      const performNav = function () {
        let result;
        try {
          result = self.navigate(portal.url, snap);
        } catch {
          self._handleNavigationBlocked(portal, 'error', 'Browser blocked automatic navigation. Use the link below to open the destination directly.');
          return { ok: false, blocked: true, reason: 'error' };
        }

        if (result === false) {
          self._handleNavigationBlocked(portal, 'blocked', 'Navigation was blocked. Use the link below to open the destination directly.');
          return { ok: false, blocked: true, reason: 'blocked' };
        }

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

      const xrSession = this._getActiveXRSession();
      if (xrSession && typeof xrSession.end === 'function') {
        return this._endXRSessionSafely(xrSession, 600).then(performNav);
      }
      return Promise.resolve(performNav());
    },

    dismissPortal: function (id, reason) {
      const portal = this._portals.get(id);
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

      const dismissDetail = {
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
      const ids = Array.from(this._portals.keys());
      for (let i = 0; i < ids.length; i++) {
        this.dismissPortal(ids[i], reason || 'api');
      }
      return ids.length;
    },

    tick: function (time, delta) {
      const now = Date.now();
      const dt = Math.min(0.1, (delta || 16) / 1000);

      if (this._placing) {
        this._tickPlacement(time, dt);
      }

      if (this._portals.size > 0) {
        this._tickPortals(now, time, dt);
      }
    },

    _tickPlacement: function (time) {
      if (!this._placing) return;

      if (!this._placing.manualPoint) {
        const aim = this._computeAimPoint();
        if (aim) {
          this._applyPreviewState(aim.point, aim.aimValid);
        }
      } else {

        const recheck = this.validatePoint(this._placing.point);
        if (recheck.valid !== this._placing.validation.valid || recheck.reason !== this._placing.validation.reason) {
          this._placing.validation = recheck;
          this._updatePreviewVisuals();
          this._renderPlacementHud();
        }
      }

      if (this._preview && this._preview.apertureEl) {
        const mesh = this._preview.apertureEl.getObject3D && this._preview.apertureEl.getObject3D('mesh');
        if (mesh && mesh.material) {
          mesh.material.opacity = 0.24 + 0.08 * Math.sin((time || 0) * 0.005);
        }
      }
    },

    _computeAimPoint: function () {
      const groundY = this.data.groundY;

      if (this._isInVR()) {
        const otherHand = this._activeHand === 'right' ? 'left' : 'right';
        let ctrlRay;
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

        const vrCamRay = this._getCameraForwardRay();
        if (vrCamRay) {
          return this._rayToGroundAim(vrCamRay.origin, vrCamRay.direction, groundY);
        }
      }

      if (this._hasPointerAim && this._raycaster && this.el.camera) {
        this._raycaster.setFromCamera(this._pointerNdc, this.el.camera);
        return this._rayToGroundAim(this._raycaster.ray.origin, this._raycaster.ray.direction, groundY);
      }

      return { point: this._getDefaultPreviewPoint(), aimValid: true };
    },

    _rayToGroundAim: function (origin, direction, groundY) {
      const hit = intersectGroundPlane(origin, direction, groundY);
      if (hit) {
        return { point: { x: hit.x, y: groundY, z: hit.z }, aimValid: true };
      }

      const horizLen = Math.hypot(direction.x, direction.z);
      const dx = horizLen > 1e-4 ? direction.x / horizLen : 0;
      const dz = horizLen > 1e-4 ? direction.z / horizLen : -1;
      const fallbackDist = Math.min(this.data.maxDistance, 6);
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

      const prevValid = this._placing.validation.valid;
      const prevReason = this._placing.validation.reason;
      const prevAimValid = this._placing.aimValid;

      this._placing.point = { x: point.x, y: point.y, z: point.z };
      this._placing.aimValid = aimValid !== false;
      if (this._placing.aimValid && typeof this.groundHeight === 'function') {
        let height;
        try { height = this.groundHeight(this._placing.point); } catch (_) { height = null; }
        if (Number.isFinite(height)) this._placing.point.y = height;
        else this._placing.aimValid = false;
      }

      let validation;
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
      const viewerPos = this._getViewerPosition();
      const p = this._placing.point;
      const faceYaw = Math.atan2(viewerPos.x - p.x, viewerPos.z - p.z);
      this._placing.rotationY = faceYaw + this._placing.yawOffset;

      this._preview.rootEl.setAttribute('position', p.x + ' ' + p.y + ' ' + p.z);
      this._preview.rootEl.setAttribute('rotation', '0 ' + (this._placing.rotationY * RAD2DEG) + ' 0');
    },

    _buildPreviewEntity: function () {
      this._destroyPreviewEntity();
      const self = this;
      const root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-preview', '');

      const footRing = document.createElement('a-ring');
      footRing.setAttribute('radius-inner', '0.62');
      footRing.setAttribute('radius-outer', '0.73');
      footRing.setAttribute('rotation', '-90 0 0');
      footRing.setAttribute('position', '0 0.02 0');
      footRing.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.85; side: double; transparent: true');
      root.appendChild(footRing);

      const arrow = document.createElement('a-triangle');
      arrow.setAttribute('vertex-a', '0 0 0.98');
      arrow.setAttribute('vertex-b', '-0.18 0 0.75');
      arrow.setAttribute('vertex-c', '0.18 0 0.75');
      arrow.setAttribute('position', '0 0.025 0');
      arrow.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.9; side: double; transparent: true');
      root.appendChild(arrow);

      const ring = document.createElement('a-torus');
      ring.setAttribute('radius', '0.68');
      ring.setAttribute('radius-tubular', '0.045');
      ring.setAttribute('segments-radial', '12');
      ring.setAttribute('segments-tubular', '40');
      ring.setAttribute('scale', '1 1.55 1');
      ring.setAttribute('position', '0 1.12 0');
      ring.setAttribute('material', 'color: ' + COLOR_VALID + '; emissive: ' + COLOR_VALID_GLOW + '; emissiveIntensity: 0.55; opacity: 0.82; transparent: true');
      root.appendChild(ring);

      const aperture = document.createElement('a-circle');
      aperture.setAttribute('radius', '0.63');
      aperture.setAttribute('segments', '32');
      aperture.setAttribute('scale', '1 1.50 1');
      aperture.setAttribute('position', '0 1.12 0');
      aperture.setAttribute('material', 'color: ' + COLOR_VALID + '; shader: flat; opacity: 0.25; side: double; transparent: true');
      root.appendChild(aperture);

      const cardTex = createCanvasTexture(768, 256, function () {});
      const card = document.createElement('a-plane');
      card.setAttribute('width', '1.68');
      card.setAttribute('height', '0.56');
      card.setAttribute('position', '0 2.52 0');
      card.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(card, cardTex, 1);
      root.appendChild(card);

      const vrBar = document.createElement('a-entity');
      vrBar.setAttribute('position', '0 2.12 0.03');
      vrBar.setAttribute('visible', this._isInVR() ? 'true' : 'false');

      const textures = [];
      if (cardTex) textures.push(cardTex);

      const makeVRBtn = function (label, x, bg, border, fg, onClick) {
        const bTex = createCanvasTexture(220, 84, function (ctx, w, h) {
          drawButtonTexture(ctx, w, h, label, bg, border, fg);
        });
        if (bTex) textures.push(bTex);
        const btn = document.createElement('a-plane');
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
        cardTex,
        vrBarEl: vrBar,
        textures
      };

      this._updatePreviewVisuals();
    },

    _updatePreviewVisuals: function () {
      if (!this._preview || !this._placing) return;
      const valid = Boolean(this._placing.validation && this._placing.validation.valid);
      const color = valid ? COLOR_VALID : COLOR_INVALID;
      const glow = valid ? COLOR_VALID_GLOW : '#cc2941';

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
      const p = this._placing;
      const valid = Boolean(p.validation && p.validation.valid);
      const statusText = valid ? '' : '\u2715 ' + p.validation.message;
      const hintText = this._isInVR()
        ? 'Trigger: Place \u00b7 Grip: Rotate \u00b7 B: Cancel'
        : 'Click: Place \u00b7 Scroll / [ ]: Rotate \u00b7 Esc: Cancel';

      const isShared = p.audience !== 'only-me';
      const previewAccent = !valid ? COLOR_INVALID : (isShared ? COLOR_SHARED : COLOR_VALID);
      const audienceHint = p.audience === 'friends' ? 'Verified friends only · ' : isShared ? 'Shared with room \u00b7 ' : '';
      drawPortalCard(this._preview.cardTex.ctx, 768, 256, {
        title: p.title,
        origin: p.origin,
        audienceLabel: p.audienceLabel,
        isShared,
        accent: previewAccent,
        statusText,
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

    _createPortalRecord: function (cfg) {
      const self = this;
      const id = 'aw-portal-' + (++this._portalSeq);
      const now = Date.now();
      const expiresAt = now + cfg.ttl * 1000;

      const root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-id', id);
      root.setAttribute('position', cfg.position.x + ' ' + cfg.position.y + ' ' + cfg.position.z);
      root.setAttribute('rotation', '0 ' + (cfg.rotationY * RAD2DEG) + ' 0');

      const textures = [];

      const base = document.createElement('a-circle');
      base.setAttribute('radius', '0.72');
      base.setAttribute('rotation', '-90 0 0');
      base.setAttribute('position', '0 0.015 0');
      base.setAttribute('material', 'color: #101b29; roughness: 0.85; side: double');
      root.appendChild(base);

      const portalAccent = cfg.audience !== 'only-me' ? COLOR_SHARED : COLOR_VALID;
      const baseRim = document.createElement('a-ring');
      baseRim.setAttribute('radius-inner', '0.66');
      baseRim.setAttribute('radius-outer', '0.74');
      baseRim.setAttribute('rotation', '-90 0 0');
      baseRim.setAttribute('position', '0 0.022 0');
      baseRim.setAttribute('material', 'color: ' + portalAccent + '; shader: flat; opacity: 0.78; side: double; transparent: true');
      root.appendChild(baseRim);

      const outerArch = document.createElement('a-torus');
      outerArch.setAttribute('radius', '0.68');
      outerArch.setAttribute('radius-tubular', '0.055');
      outerArch.setAttribute('segments-radial', '14');
      outerArch.setAttribute('segments-tubular', '48');
      outerArch.setAttribute('scale', '1 1.55 1');
      outerArch.setAttribute('position', '0 1.12 0');
      outerArch.setAttribute('material', 'color: ' + COLOR_FRAME + '; metalness: 0.55; roughness: 0.35; emissive: #0e3b3a; emissiveIntensity: 0.4');
      root.appendChild(outerArch);

      const innerRim = document.createElement('a-torus');
      innerRim.setAttribute('radius', '0.63');
      innerRim.setAttribute('radius-tubular', '0.022');
      innerRim.setAttribute('segments-radial', '10');
      innerRim.setAttribute('segments-tubular', '44');
      innerRim.setAttribute('scale', '1 1.55 1');
      innerRim.setAttribute('position', '0 1.12 0');
      innerRim.setAttribute('material', 'color: #7cffd5; emissive: #3ef0c2; emissiveIntensity: 0.85; shader: flat');
      root.appendChild(innerRim);

      const apertureTex = createCanvasTexture(256, 256, drawApertureTexture);
      if (apertureTex) textures.push(apertureTex);
      const aperture = document.createElement('a-circle');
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

      const cardTex = createCanvasTexture(768, 224, function () {});
      if (cardTex) textures.push(cardTex);
      const card = document.createElement('a-plane');
      card.setAttribute('width', '1.72');
      card.setAttribute('height', '0.50');
      card.setAttribute('position', '0 2.50 0.01');
      card.setAttribute('material', 'shader: flat; transparent: true');
      applyPlaneCanvasTexture(card, cardTex, 1);
      root.appendChild(card);

      const cardBack = document.createElement('a-plane');
      cardBack.setAttribute('width', '1.72');
      cardBack.setAttribute('height', '0.50');
      cardBack.setAttribute('position', '0 2.50 -0.01');
      cardBack.setAttribute('rotation', '0 180 0');
      cardBack.setAttribute('material', 'shader: flat; transparent: true');
      applyPlaneCanvasTexture(cardBack, cardTex, 1);
      root.appendChild(cardBack);

      const enterTex = createCanvasTexture(320, 112, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Enter \u2192', '#26cfa0', '#8cffdf', '#07181d');
      });
      const dismissTex = createCanvasTexture(320, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, cfg.isRemote ? 'Hide \u00d7' : 'Dismiss \u00d7', 'rgba(42, 18, 28, 0.94)', '#ff6b7a', '#ffd0d6');
      });
      if (enterTex) textures.push(enterTex);
      if (dismissTex) textures.push(dismissTex);

      const enterBtn = document.createElement('a-plane');
      enterBtn.setAttribute('class', 'aw-hit');
      enterBtn.setAttribute('data-aw-portal-id', id);
      enterBtn.setAttribute('data-aw-portal-action', 'enter');
      enterBtn.setAttribute('width', '0.50');
      enterBtn.setAttribute('height', '0.175');
      enterBtn.setAttribute('position', '1.04 1.44 0.02');
      enterBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(enterBtn, enterTex, 1);
      root.appendChild(enterBtn);

      const dismissBtn = document.createElement('a-plane');
      dismissBtn.setAttribute('class', 'aw-hit');
      dismissBtn.setAttribute('data-aw-portal-id', id);
      dismissBtn.setAttribute('data-aw-portal-action', 'dismiss');
      dismissBtn.setAttribute('width', '0.50');
      dismissBtn.setAttribute('height', '0.15');
      dismissBtn.setAttribute('position', '1.04 1.22 0.02');
      dismissBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(dismissBtn, dismissTex, 1);
      root.appendChild(dismissBtn);

      const bindXRHit = function (el, action) {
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

      const portal = {
        id,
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
        expiresAt,
        el: root,
        apertureEl: aperture,
        enterBtnEl: enterBtn,
        dismissBtnEl: dismissBtn,
        cardTex,
        textures,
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

      const snap = snapshotPortal(portal);
      this._emit(portal.isRemote ? 'aw-portal-remote-placed' : 'aw-portal-placed', snap);
      return snap;
    },

    _applyRemoteHiddenState: function (portal, hidden) {
      portal.hidden = Boolean(hidden);
      if (portal.el) {
        portal.el.setAttribute('visible', portal.hidden ? 'false' : 'true');
      }
      const hitEls = [portal.apertureEl, portal.enterBtnEl, portal.dismissBtnEl];
      for (let i = 0; i < hitEls.length; i++) {
        const el = hitEls[i];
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
      const rays = this.el.querySelectorAll('[raycaster]');
      for (let i = 0; i < rays.length; i++) {
        const comp = rays[i].components && rays[i].components.raycaster;
        if (comp && typeof comp.refreshObjects === 'function') {
          comp.refreshObjects();
        }
      }
    },

    _refreshPortalCard: function (portal, now) {
      if (!portal.cardTex) return;
      const rem = portal.expiresAt - now;
      const isShared = portal.audience !== 'only-me';
      const subtitle = portal.isRemote && portal.ownerLabel
        ? 'From ' + portal.ownerLabel
        : null;
      drawPortalCard(portal.cardTex.ctx, 768, 224, {
        title: portal.title,
        origin: portal.origin,
        displayPath: portal.displayPath,
        subtitle,
        audienceLabel: portal.audienceLabel,
        isShared,
        accent: rem <= 30000 ? '#ffb86c' : (isShared ? COLOR_SHARED : COLOR_VALID),
        countdown: formatCountdown(rem),
        expiringSoon: rem <= 30000
      });
      portal.cardTex.texture.needsUpdate = true;
    },

    _tickPortals: function (now, _time, dt) {
      const expiredIds = [];
      const shouldUpdateCountdown = now - this._lastCountdownTick >= 1000;
      if (shouldUpdateCountdown) {
        this._lastCountdownTick = now;
      }

      const checkWalk = !this._menuOpen && !this._placing && !this._confirmPortalId && !this._navigating;
      const viewerPos = checkWalk ? this._getViewerPosition() : null;
      const viewerFwd = checkWalk ? this._getCameraForwardXZ() : null;
      const self = this;

      this._portals.forEach(function (portal) {
        if (now >= portal.expiresAt) {
          expiredIds.push(portal.id);
          return;
        }

        if (shouldUpdateCountdown) {
          self._refreshPortalCard(portal, now);
        }

        if (portal.apertureEl && portal.apertureEl.object3D) {

          const mesh = portal.apertureEl.getObject3D('mesh');
          const map = mesh && mesh.material && mesh.material.map;
          if (map && map.center) {
            map.center.set(0.5, 0.5);
            map.rotation += dt * 0.45;
          }
        }

        if (!portal.hidden && checkWalk && viewerPos) {
          self._checkPortalWalkThrough(portal, viewerPos, viewerFwd, now);
        }
      });

      for (let i = 0; i < expiredIds.length; i++) {
        this.dismissPortal(expiredIds[i], 'expired');
      }
    },

    _checkPortalWalkThrough: function (portal, viewerPos, viewerFwd, now) {
      const dx = viewerPos.x - portal.position.x;
      const dz = viewerPos.z - portal.position.z;
      const dist = Math.hypot(dx, dz);

      const outsideThreshold = Math.max(1.1, this.data.minDistance * 0.8);
      if (dist >= outsideThreshold) {
        portal.wasOutside = true;
      }

      const cos = Math.cos(portal.rotationY);
      const sin = Math.sin(portal.rotationY);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      const prevZ = portal.lastLocalZ;
      portal.lastLocalZ = localZ;

      if (this.data.walkEntry === 'off') return;
      if (!portal.wasOutside) return;
      if ((now - portal.createdAt) / 1000 < this.data.armDelay) return;
      if (now - portal.lastWalkPromptAt < 3000) return;
      if (prevZ === null) return;

      const crossed = (prevZ > 0 && localZ <= 0) || (prevZ < 0 && localZ >= 0);
      if (!crossed) return;
      if (Math.abs(localX) > 0.62) return;
      if (Math.abs(viewerPos.y - (portal.position.y + 1.15)) > 1.25) return;

      if (viewerFwd) {
        const normalX = Math.sin(portal.rotationY);
        const normalZ = Math.cos(portal.rotationY);

        const travelSign = prevZ > 0 ? -1 : 1;
        const dot = viewerFwd.x * (normalX * travelSign) + viewerFwd.z * (normalZ * travelSign);
        if (dot < 0.2) return;
      }

      portal.lastWalkPromptAt = now;
      this.openConfirm(portal.id, 'walk');
    },

    _handlePortalAction: function (id, action, method) {
      const portal = this._portals.get(id);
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

    _bindControllers: function () {
      const self = this;
      const bindOne = function (selector, hand) {
        const el = self.el.querySelector ? self.el.querySelector(selector) : null;
        if (!el) return;

        const onConnected = function () {
          self._connectedHands[hand] = true;
          self._activeHand = hand;
        };
        const onDisconnected = function () {
          self._connectedHands[hand] = false;
        };
        const onTrigger = function () {
          if (!self._placing || self._menuOpen) return;
          self._activeHand = hand;

          if (self._isControllerHittingPreviewButton(el)) {
            return;
          }
          self.confirmPlacement();
        };
        const onBButton = function () {
          if (self._placing) {
            self.cancelPlacement('user');
          } else if (self._confirmPortalId) {
            self.closeConfirm();
          }
        };
        const onGrip = function () {
          if (self._placing) {
            self.rotatePreview(hand === 'right' ? 15 : -15);
          }
        };

        const pairs = [
          ['controllerconnected', onConnected],
          ['controllerdisconnected', onDisconnected],
          ['triggerdown', onTrigger],
          ['bbuttondown', onBButton],
          ['gripdown', onGrip]
        ];
        for (let i = 0; i < pairs.length; i++) {
          el.addEventListener(pairs[i][0], pairs[i][1]);
          self._controllerListeners.push({ el, event: pairs[i][0], fn: pairs[i][1] });
        }
      };

      bindOne(this.data.leftHandSelector, 'left');
      bindOne(this.data.rightHandSelector, 'right');
    },

    _unbindControllers: function () {
      for (let i = 0; i < this._controllerListeners.length; i++) {
        const item = this._controllerListeners[i];
        item.el.removeEventListener(item.event, item.fn);
      }
      this._controllerListeners = [];
    },

    _isControllerHittingPreviewButton: function (ctrlEl) {
      const rc = ctrlEl && ctrlEl.components && ctrlEl.components.raycaster;
      if (!rc || !rc.intersectedEls) return false;
      for (let i = 0; i < rc.intersectedEls.length; i++) {
        const hitEl = rc.intersectedEls[i];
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
      const canvas = this._getCanvas();
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      this._pointerNdc.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      this._pointerNdc.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;

      if (this._placing) {
        this._hasPointerAim = true;
        this._placing.manualPoint = false;
        return;
      }

      if (!this._menuOpen && !this._confirmPortalId && this._portals.size > 0 && evt.target === canvas) {
        const hit = this._raycastPortalsDesktop(this._pointerNdc);
        this._setDesktopHover(hit);
      } else if (this._hoverPortalHit) {
        this._setDesktopHover(null);
      }
    },

    _handlePointerDown: function (evt) {
      if (this._isInVR()) return;
      const canvas = this._getCanvas();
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
      const down = this._pointerDownInfo;
      this._pointerDownInfo = null;
      if (!down) return;

      const canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;

      const moveDist = Math.hypot(evt.clientX - down.x, evt.clientY - down.y);
      if (moveDist > 8) return;

      const rect = canvas.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        this._pointerNdc.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
        this._pointerNdc.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      }

      if (this._placing && !this._menuOpen) {
        if (down.button === 2) {
          this.cancelPlacement('user');
          return;
        }
        if (down.button === 0) {
          this._hasPointerAim = true;
          this._placing.manualPoint = false;
          const prevPoint = this._placing.point;
          const aim = this._computeAimPoint();
          if (aim) {
            this._applyPreviewState(aim.point, aim.aimValid);
          }
          if (down.pointerType === 'touch') {

            if (prevPoint && aim && distXZ(prevPoint, aim.point) < 0.65) {
              this.confirmPlacement();
            }
          } else {
            this.confirmPlacement();
          }
        }
        return;
      }

      if (!this._menuOpen && !this._confirmPortalId && down.button === 0 && this._portals.size > 0) {
        const hit = this._raycastPortalsDesktop(this._pointerNdc);
        if (hit) {
          this._handlePortalAction(hit.portalId, hit.action, down.pointerType === 'touch' ? 'touch' : 'click');
        }
      }
    },

    _handleWheel: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      const canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      const step = evt.deltaY > 0 ? 15 : -15;
      this.rotatePreview(step);
    },

    _handleContextMenu: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      const canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      this.cancelPlacement('user');
    },

    _raycastPortalsDesktop: function (ndc) {
      if (!this._raycaster || !this.el.camera) return null;
      const meshes = [];
      const meshToTarget = new Map();

      this._portals.forEach(function (portal) {
        if (portal.hidden) return;
        for (let i = 0; i < portal.hitTargets.length; i++) {
          const target = portal.hitTargets[i];
          const mesh = target.el && target.el.getObject3D && target.el.getObject3D('mesh');
          if (mesh) {
            meshes.push(mesh);
            meshToTarget.set(mesh, target);
          }
        }
      });

      if (meshes.length === 0) return null;
      this._raycaster.setFromCamera(ndc, this.el.camera);
      const hits = this._raycaster.intersectObjects(meshes, false);
      if (!hits || hits.length === 0) return null;

      return meshToTarget.get(hits[0].object) || null;
    },

    _setDesktopHover: function (target) {
      if (this._hoverPortalHit === target) return;
      if (this._hoverPortalHit && this._hoverPortalHit.action !== 'aperture') {
        this._hoverPortalHit.el.setAttribute('scale', '1 1 1');
      }
      this._hoverPortalHit = target;
      const canvas = this._getCanvas();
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
      const canvas = this._getCanvas();
      if (canvas && canvas.style.cursor === 'pointer') {
        canvas.style.cursor = '';
      }
      this._cursorOwned = false;
    },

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
        reason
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

      const now = Date.now();
      const expired = [];
      this._portals.forEach(function (p) {
        if (now >= p.expiresAt) expired.push(p.id);
      });
      for (let i = 0; i < expired.length; i++) {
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
      } catch {

      }
    },

    _checkReturnBanner: function () {
      let raw = null;
      try {
        if (typeof sessionStorage !== 'undefined') {
          raw = sessionStorage.getItem(RETURN_STORAGE_KEY);
          if (raw) sessionStorage.removeItem(RETURN_STORAGE_KEY);
        }
      } catch {
        return;
      }
      if (!raw) return;

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || !parsed.wasInVR || Date.now() - (parsed.at || 0) > 10 * 60 * 1000) {
        return;
      }

      const self = this;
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
        let settled = false;
        const done = function () {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = setTimeout(done, timeoutMs || 600);
        try {
          Promise.resolve(session.end()).then(function () {
            clearTimeout(timer);
            done();
          }, function () {
            clearTimeout(timer);
            done();
          });
        } catch {
          clearTimeout(timer);
          done();
        }
      });
    },

    _showVRConfirmPanel: function (portal) {
      this._destroyVRConfirmPanel();
      const self = this;
      const panel = document.createElement('a-entity');
      panel.setAttribute('data-aw-portal-vr-confirm', portal.id);

      const eye = this._getViewerPosition();
      const fwd = this._getCameraForwardXZ();
      const yaw = Math.atan2(-fwd.x, -fwd.z);
      panel.setAttribute('position', [eye.x + 1.6 * fwd.x, eye.y, eye.z + 1.6 * fwd.z].join(' '));
      panel.setAttribute('rotation', '0 ' + (yaw * RAD2DEG) + ' 0');

      const textures = [];
      const cardTex = createCanvasTexture(768, 240, function (ctx, w, h) {
        const isShared = portal.audience !== 'only-me';
        drawPortalCard(ctx, w, h, {
          title: 'Enter ' + portal.title + '?',
          origin: portal.origin,
          audienceLabel: portal.audienceLabel,
          isShared,
          accent: isShared ? COLOR_SHARED : COLOR_VALID,
          statusText: portal.isRemote && portal.ownerLabel
            ? 'Shared by ' + portal.ownerLabel + ' \u00b7 Select Confirm to leave'
            : 'Select Confirm to leave this site',
          hintText: portal.url
        });
      });
      if (cardTex) textures.push(cardTex);

      const card = document.createElement('a-plane');
      card.setAttribute('width', '1.48');
      card.setAttribute('height', '0.46');
      card.setAttribute('position', '0 0.14 0');
      card.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(card, cardTex, 1);
      panel.appendChild(card);

      const confirmTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Confirm Enter', '#26cfa0', '#8cffdf', '#07181d');
      });
      const stayTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawButtonTexture(ctx, w, h, 'Stay here', 'rgba(26,38,56,0.95)', '#8fa4bd', '#eef6ff');
      });
      if (confirmTex) textures.push(confirmTex);
      if (stayTex) textures.push(stayTex);

      const confirmBtn = document.createElement('a-plane');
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

      const stayBtn = document.createElement('a-plane');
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
      this._confirmVRPanel = { el: panel, textures };
    },

    _destroyVRConfirmPanel: function () {
      if (!this._confirmVRPanel) return;
      if (this._confirmVRPanel.el && this._confirmVRPanel.el.parentNode) {
        this._confirmVRPanel.el.parentNode.removeChild(this._confirmVRPanel.el);
      }
      disposeResources(this._confirmVRPanel.textures);
      this._confirmVRPanel = null;
    },

    _createOverlayRoot: function () {
      if (typeof document === 'undefined' || !document.body) return null;
      const root = document.createElement('div');
      root.className = 'aw-portals-root';
      root.setAttribute('data-aw-portals-ui', '');
      document.body.appendChild(root);
      return root;
    },

    _updateHudVisibility: function () {
      if (!this._overlayRoot) return;
      const hud = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (hud) {
        hud.style.display = this._isInVR() ? 'none' : '';
      }
    },

    _renderPlacementHud: function () {
      if (!this._overlayRoot || !this._placing) return;
      this._clearPlacementHud();

      const self = this;
      const p = this._placing;
      const valid = Boolean(p.validation && p.validation.valid);

      const hud = document.createElement('div');
      hud.className = 'aw-portals-hud' + (valid ? '' : ' is-invalid');
      hud.setAttribute('data-aw-portals-hud', '');
      hud.setAttribute('role', 'region');
      hud.setAttribute('aria-label', 'Portal placement controls');
      if (this._isInVR()) {
        hud.style.display = 'none';
      }

      const top = document.createElement('div');
      top.className = 'aw-portals-hud-top';

      const dest = document.createElement('div');
      dest.className = 'aw-portals-hud-dest';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'aw-portals-hud-title';
      titleSpan.textContent = p.title;
      dest.appendChild(titleSpan);

      const originSpan = document.createElement('span');
      originSpan.className = 'aw-portals-origin';
      originSpan.textContent = p.origin;
      dest.appendChild(originSpan);

      const badge = document.createElement('span');
      badge.className = 'aw-portals-badge' + (p.audience !== 'only-me' ? ' is-shared' : '');
      badge.setAttribute('data-aw-portals-audience', p.audience);
      badge.textContent = p.audienceLabel;
      dest.appendChild(badge);

      top.appendChild(dest);

      const status = document.createElement('div');
      status.className = 'aw-portals-status';
      status.textContent = valid ? '' : '\u2715 ' + p.validation.message;
      if (!valid) top.appendChild(status);
      hud.appendChild(top);

      const actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      const rotLeft = document.createElement('button');
      rotLeft.type = 'button';
      rotLeft.className = 'aw-portals-btn';
      rotLeft.textContent = '\u27f2 -15\u00b0';
      rotLeft.addEventListener('click', function () { self.rotatePreview(-15); });
      actions.appendChild(rotLeft);

      const rotRight = document.createElement('button');
      rotRight.type = 'button';
      rotRight.className = 'aw-portals-btn';
      rotRight.textContent = '\u27f3 +15\u00b0';
      rotRight.addEventListener('click', function () { self.rotatePreview(15); });
      actions.appendChild(rotRight);

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'aw-portals-btn aw-portals-btn-primary';
      confirmBtn.textContent = 'Place portal';
      confirmBtn.disabled = !valid;
      confirmBtn.addEventListener('click', function () { self.confirmPlacement(); });
      actions.appendChild(confirmBtn);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'aw-portals-btn aw-portals-btn-danger';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () { self.cancelPlacement('user'); });
      actions.appendChild(cancelBtn);

      hud.appendChild(actions);

      const hint = document.createElement('div');
      hint.className = 'aw-portals-hint';
      hint.textContent = 'Aim at clear ground \u00b7 Drag to look \u00b7 Scroll or [ ] to rotate \u00b7 Click to place \u00b7 Esc to cancel';
      hud.appendChild(hint);

      this._overlayRoot.appendChild(hud);
    },

    _clearPlacementHud: function () {
      if (!this._overlayRoot) return;
      const existing = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _renderConfirmDialog: function (portal, method, isNavigating, noticeMessage) {
      if (!this._overlayRoot) return;
      this._clearConfirmDialog();

      const self = this;
      const backdrop = document.createElement('div');
      backdrop.className = 'aw-portals-backdrop';
      backdrop.setAttribute('data-aw-portals-confirm', portal.id);

      const dialog = document.createElement('div');
      dialog.className = 'aw-portals-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Enter portal destination');

      const heading = document.createElement('h2');
      heading.textContent = isNavigating ? 'Travelling to ' + portal.title : 'Enter portal to ' + portal.title + '?';
      dialog.appendChild(heading);

      const urlBox = document.createElement('div');
      urlBox.className = 'aw-portals-url-box';

      const originRow = document.createElement('div');
      originRow.style.display = 'flex';
      originRow.style.alignItems = 'center';
      originRow.style.justifyContent = 'space-between';
      originRow.style.gap = '8px';

      const originEl = document.createElement('span');
      originEl.className = 'aw-portals-origin';
      originEl.setAttribute('data-aw-portals-origin', '');
      originEl.textContent = portal.origin;
      originRow.appendChild(originEl);

      const badge = document.createElement('span');
      badge.className = 'aw-portals-badge' + (portal.audience !== 'only-me' ? ' is-shared' : '');
      badge.textContent = portal.audienceLabel;
      originRow.appendChild(badge);
      urlBox.appendChild(originRow);

      if (portal.isRemote && portal.ownerLabel) {
        const ownerLine = document.createElement('div');
        ownerLine.className = 'aw-portals-hint';
        ownerLine.setAttribute('data-aw-portals-owner', portal.ownerId || '');
        ownerLine.textContent = 'Shared by ' + portal.ownerLabel;
        urlBox.appendChild(ownerLine);
      }

      const fullUrl = document.createElement('div');
      fullUrl.className = 'aw-portals-full-url';
      fullUrl.textContent = portal.url;
      urlBox.appendChild(fullUrl);
      dialog.appendChild(urlBox);

      if (noticeMessage) {
        const notice = document.createElement('div');
        notice.className = 'aw-portals-hint';
        notice.style.color = isNavigating ? '#9fffe4' : '#ffb3bc';
        notice.textContent = noticeMessage;
        dialog.appendChild(notice);
      }

      const directLink = document.createElement('a');
      directLink.className = 'aw-portals-link';
      directLink.setAttribute('data-aw-portals-direct-link', '');
      directLink.href = portal.url;
      directLink.rel = 'noopener noreferrer';
      directLink.textContent = 'Open link directly: ' + portal.origin;
      dialog.appendChild(directLink);

      const actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      if (!isNavigating) {
        const enterBtn = document.createElement('button');
        enterBtn.type = 'button';
        enterBtn.className = 'aw-portals-btn aw-portals-btn-primary';
        enterBtn.setAttribute('data-aw-portals-enter-btn', '');
        enterBtn.textContent = 'Enter destination';
        enterBtn.addEventListener('click', function () {
          self.enterPortal(portal.id, { method: method === 'walk' ? 'walk-confirm' : 'dialog-confirm' });
        });
        actions.appendChild(enterBtn);
      }

      const stayBtn = document.createElement('button');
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

      const dismissBtn = document.createElement('button');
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
      const existing = this._overlayRoot.querySelector('[data-aw-portals-confirm]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _showToast: function (message, isError, actionBtn) {
      if (!this._overlayRoot) return;
      const existing = this._overlayRoot.querySelector('[data-aw-portals-toast]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }

      const toast = document.createElement('div');
      toast.className = 'aw-portals-toast' + (isError ? ' is-error' : '');
      toast.setAttribute('data-aw-portals-toast', '');
      toast.setAttribute('role', 'status');

      const text = document.createElement('span');
      text.textContent = message;
      toast.appendChild(text);

      if (actionBtn && actionBtn.label && typeof actionBtn.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'aw-portals-btn aw-portals-btn-primary';
        btn.textContent = actionBtn.label;
        btn.addEventListener('click', function () {
          actionBtn.onClick();
          if (toast.parentNode) toast.parentNode.removeChild(toast);
        });
        toast.appendChild(btn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'aw-portals-btn';
      closeBtn.textContent = '\u00d7';
      closeBtn.setAttribute('aria-label', 'Close notification');
      closeBtn.addEventListener('click', function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      });
      toast.appendChild(closeBtn);

      this._overlayRoot.appendChild(toast);

      const duration = actionBtn ? 10000 : 4000;
      this._toastTimer = setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, duration);
    },

    _isInVR: function () {
      return Boolean((this.el && typeof this.el.is === 'function' && this.el.is('vr-mode')) || this._getActiveXRSession());
    },

    _getCanvas: function () {
      return (this.el && this.el.canvas) || null;
    },

    _getViewerPosition: function () {
      const camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
      let pos = getEntityWorldPosition(camEl, this._tmpVecA);
      if (pos) return pos;

      if (this.el.camera && typeof this.el.camera.getWorldPosition === 'function') {
        const v = this.el.camera.getWorldPosition(this._tmpVecA);
        if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
          return { x: v.x, y: v.y, z: v.z };
        }
      }

      const rigEl = this.el.querySelector ? this.el.querySelector(this.data.rigSelector) : null;
      pos = getEntityWorldPosition(rigEl, this._tmpVecA);
      if (pos) return pos;

      return { x: 0, y: 1.6, z: 0 };
    },

    _getCameraForwardXZ: function () {
      const ray = this._getCameraForwardRay();
      if (!ray) return { x: 0, z: -1 };
      const len = Math.hypot(ray.direction.x, ray.direction.z);
      if (len < 1e-4) return { x: 0, z: -1 };
      return { x: ray.direction.x / len, z: ray.direction.z / len };
    },

    _getCameraForwardRay: function () {
      let obj = null;
      const camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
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
      const origin = obj.getWorldPosition(this._tmpVecA);
      const quat = obj.getWorldQuaternion(this._tmpQuat);
      const dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
      return {
        origin: { x: origin.x, y: origin.y, z: origin.z },
        direction: { x: dir.x, y: dir.y, z: dir.z }
      };
    },

    _getControllerRay: function (hand) {
      const selector = hand === 'left' ? this.data.leftHandSelector : this.data.rightHandSelector;
      const ctrl = this.el.querySelector ? this.el.querySelector(selector) : null;
      if (!ctrl) return null;

      const rc = ctrl.components && ctrl.components.raycaster && ctrl.components.raycaster.raycaster;
      if (rc && rc.ray && rc.ray.origin && rc.ray.direction) {
        const dLen = Math.hypot(rc.ray.direction.x, rc.ray.direction.y, rc.ray.direction.z);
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
        const origin = ctrl.object3D.getWorldPosition(this._tmpVecA);
        const quat = ctrl.object3D.getWorldQuaternion(this._tmpQuat);
        const dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
        return {
          origin: { x: origin.x, y: origin.y, z: origin.z },
          direction: { x: dir.x, y: dir.y, z: dir.z }
        };
      }
      return null;
    },

    _getDefaultPreviewPoint: function () {
      const viewer = this._getViewerPosition();
      const fwd = this._getCameraForwardXZ();
      const dist = Math.max(this.data.minDistance + 1.4, 3.0);
      return {
        x: viewer.x + fwd.x * dist,
        y: this.data.groundY,
        z: viewer.z + fwd.z * dist
      };
    },

    _emit: function (name, detail) {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') return;
      this.el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
    },

    _emitError: function (code, message, url) {
      this._emit('aw-portal-error', { code, message, url: url || '' });
    }
  });

  function snapshotPortal(p) {
    const snap = {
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
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
  }
})();
