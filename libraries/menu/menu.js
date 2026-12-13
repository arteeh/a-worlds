/* global AFRAME */
/**
 * A-Worlds In-Scene Menu (aw-menu)
 *
 * Standalone A-Frame 1.8.0 classic script implementing an in-scene 3D menu,
 * local per-origin saved-sites manager, author-registered site panels, and an
 * in-scene virtual keyboard for WebXR, desktop pointer, and touch input.
 *
 * Scene DOM bubbling events:
 *   Listens:
 *     - aw-menu-toggle
 *   Emits:
 *     - aw-menu-change   detail: { open: boolean }
 *     - aw-portal-place  detail: { url: string, title: string }
 */
(function (global) {
  'use strict';

  var MAIN_CANVAS_W = 1024;
  var MAIN_CANVAS_H = 700;
  var KB_CANVAS_W = 1024;
  var KB_CANVAS_H = 380;
  var MAX_VISIBLE_TABS = 5;
  var CONTENT_LEFT = 16;
  var CONTENT_TOP = 90;
  var CONTENT_WIDTH = MAIN_CANVAS_W - 32;
  var CONTENT_BOTTOM = MAIN_CANVAS_H - 16;
  var CONTENT_HEIGHT = CONTENT_BOTTOM - CONTENT_TOP;
  var MAX_URL_LENGTH = 2048;
  var MAX_TITLE_LENGTH = 80;
  var POINTER_TAP_SLOP_PX = 14;
  var XR_DRAG_SLOP_PX = 18;
  var SCROLL_KEY_STEP = 90;
  var SCROLL_WHEEL_LINE_PX = 32;
  var CLICK_DEDUPE_MS = 45;
  var KB_GAP_M = 0.035;

  var COLORS = {
    bg: 'rgba(15, 23, 42, 0.96)',
    panelBorder: 'rgba(148, 163, 184, 0.36)',
    card: '#1e293b',
    cardHover: '#26354c',
    cardBorder: 'rgba(148, 163, 184, 0.24)',
    inputBg: '#0b1220',
    inputFocus: '#38bdf8',
    text: '#f8fafc',
    muted: '#cbd5e1',
    dim: '#64748b',
    accent: '#0284c7',
    accentHover: '#0ea5e9',
    accentSoft: 'rgba(14, 165, 233, 0.18)',
    secondary: '#334155',
    secondaryHover: '#475569',
    danger: '#b91c1c',
    dangerHover: '#dc2626',
    dangerSoft: 'rgba(239, 68, 68, 0.16)',
    dangerText: '#fca5a5',
    successSoft: 'rgba(34, 197, 94, 0.16)',
    successText: '#86efac',
    warnSoft: 'rgba(245, 158, 11, 0.16)',
    warnText: '#fcd34d',
    divider: 'rgba(148, 163, 184, 0.22)',
    keyBg: '#1e293b',
    keyHover: '#334155',
    keySpecial: '#0f172a',
    keySpecialHover: '#1e293b'
  };

  var FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  var FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  var BARE_HOST_RE = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/?#].*)?$/;

  var KEYBOARD_ROWS = [
    [
      { label: 'https://', value: 'https://', w: 1.75, special: true },
      { label: '.com', value: '.com', w: 1.15, special: true },
      { label: '.org', value: '.org', w: 1.15, special: true },
      { label: '.net', value: '.net', w: 1.15, special: true },
      { label: '/', value: '/', w: 0.9, special: true },
      { label: '.', value: '.', w: 0.9, special: true },
      { label: '-', value: '-', w: 0.9, special: true },
      { label: '_', value: '_', w: 0.9, special: true },
      { label: ':', value: ':', w: 0.9, special: true }
    ],
    [
      { label: '1', value: '1' },
      { label: '2', value: '2' },
      { label: '3', value: '3' },
      { label: '4', value: '4' },
      { label: '5', value: '5' },
      { label: '6', value: '6' },
      { label: '7', value: '7' },
      { label: '8', value: '8' },
      { label: '9', value: '9' },
      { label: '0', value: '0' },
      { label: 'Back', action: 'backspace', w: 1.5, special: true }
    ],
    [
      { label: 'q', value: 'q', alpha: true },
      { label: 'w', value: 'w', alpha: true },
      { label: 'e', value: 'e', alpha: true },
      { label: 'r', value: 'r', alpha: true },
      { label: 't', value: 't', alpha: true },
      { label: 'y', value: 'y', alpha: true },
      { label: 'u', value: 'u', alpha: true },
      { label: 'i', value: 'i', alpha: true },
      { label: 'o', value: 'o', alpha: true },
      { label: 'p', value: 'p', alpha: true }
    ],
    [
      { label: 'a', value: 'a', alpha: true },
      { label: 's', value: 's', alpha: true },
      { label: 'd', value: 'd', alpha: true },
      { label: 'f', value: 'f', alpha: true },
      { label: 'g', value: 'g', alpha: true },
      { label: 'h', value: 'h', alpha: true },
      { label: 'j', value: 'j', alpha: true },
      { label: 'k', value: 'k', alpha: true },
      { label: 'l', value: 'l', alpha: true },
      { label: 'Clear', action: 'clear', w: 1.5, special: true }
    ],
    [
      { label: 'Shift', action: 'shift', w: 1.5, special: true },
      { label: 'z', value: 'z', alpha: true },
      { label: 'x', value: 'x', alpha: true },
      { label: 'c', value: 'c', alpha: true },
      { label: 'v', value: 'v', alpha: true },
      { label: 'b', value: 'b', alpha: true },
      { label: 'n', value: 'n', alpha: true },
      { label: 'm', value: 'm', alpha: true },
      { label: 'Space', value: ' ', w: 2.0, special: true },
      { label: 'Done', action: 'submit', w: 1.6, primary: true }
    ]
  ];

  // ---------------------------------------------------------------------------
  // Pure helpers
  // ---------------------------------------------------------------------------

  function sanitizeTitle(raw, fallback) {
    var str = typeof raw === 'string' ? raw : '';
    str = str.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (str.length > MAX_TITLE_LENGTH) {
      str = str.slice(0, MAX_TITLE_LENGTH).trim();
    }
    if (!str && fallback) {
      return sanitizeTitle(fallback, 'Untitled site');
    }
    return str || 'Untitled site';
  }

  function defaultTitleFromUrl(parsed) {
    var host = parsed.hostname || 'Site';
    if (parsed.pathname && parsed.pathname !== '/') {
      var trimmedPath = parsed.pathname.replace(/\/+$/, '');
      if (trimmedPath && trimmedPath.length <= 28) {
        return host + trimmedPath;
      }
    }
    return host;
  }

  function normalizeHttpsUrl(raw, allowImplicitHttps) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Enter a valid https:// URL.' };
    }
    var trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, error: 'URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'URL is too long.' };
    }
    if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) {
      return { ok: false, error: 'URL cannot contain spaces or control characters.' };
    }

    var candidate = trimmed;
    if (allowImplicitHttps && candidate.indexOf('://') === -1 && candidate.indexOf(':') === -1) {
      if (BARE_HOST_RE.test(candidate)) {
        candidate = 'https://' + candidate;
      }
    }

    var parsed;
    try {
      parsed = new URL(candidate);
    } catch (_err) {
      return { ok: false, error: 'Enter a valid https:// URL.' };
    }

    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only https:// destinations are supported.' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
    }
    if (!parsed.hostname) {
      return { ok: false, error: 'URL must include a hostname.' };
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      hostname: parsed.hostname,
      defaultTitle: defaultTitleFromUrl(parsed)
    };
  }

  function formatDisplayUrl(site) {
    try {
      var parsed = new URL(site.url);
      var suffix = parsed.pathname === '/' && !parsed.search && !parsed.hash
        ? ''
        : parsed.pathname + parsed.search + parsed.hash;
      return parsed.origin + suffix;
    } catch (_err) {
      return site.origin || site.url;
    }
  }

  function makeSiteId(url, index) {
    var hash = 2166136261;
    for (var i = 0; i < url.length; i++) {
      hash ^= url.charCodeAt(i);
      hash = (hash + (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) >>> 0;
    }
    return 'site-' + hash.toString(36) + (index ? '-' + index : '');
  }

  function cloneSite(site) {
    return {
      id: site.id,
      url: site.url,
      title: site.title,
      origin: site.origin,
      addedAt: site.addedAt
    };
  }

  function createSafeStorage(win, key) {
    var storageObj = null;
    var available = false;

    try {
      if (win && win.localStorage &&
          typeof win.localStorage.getItem === 'function' &&
          typeof win.localStorage.setItem === 'function') {
        storageObj = win.localStorage;
        storageObj.getItem(key);
        available = true;
      }
    } catch (_err) {
      storageObj = null;
      available = false;
    }

    return {
      isAvailable: function () {
        return available;
      },
      readJson: function (storageKey, fallbackValue) {
        if (!available || !storageObj) {
          return fallbackValue;
        }
        try {
          var raw = storageObj.getItem(storageKey);
          if (raw === null || raw === undefined || raw === '') {
            return fallbackValue;
          }
          return JSON.parse(raw);
        } catch (_err) {
          return fallbackValue;
        }
      },
      writeJson: function (storageKey, value) {
        if (!available || !storageObj) {
          return false;
        }
        try {
          storageObj.setItem(storageKey, JSON.stringify(value));
          return true;
        } catch (_err) {
          available = false;
          return false;
        }
      }
    };
  }

  function parseStoredSites(rawList) {
    if (!Array.isArray(rawList)) {
      return [];
    }
    var seen = Object.create(null);
    var result = [];
    for (var i = 0; i < rawList.length; i++) {
      var entry = rawList[i];
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      var check = normalizeHttpsUrl(entry.url, false);
      if (!check.ok || seen[check.url]) {
        continue;
      }
      seen[check.url] = true;
      var id = typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : makeSiteId(check.url, result.length);
      result.push({
        id: id,
        url: check.url,
        title: sanitizeTitle(entry.title, check.defaultTitle),
        origin: check.origin,
        addedAt: typeof entry.addedAt === 'number' && isFinite(entry.addedAt) ? entry.addedAt : Date.now()
      });
    }
    return result;
  }

  function isEditableDomElement(el) {
    if (!el || typeof el !== 'object') {
      return false;
    }
    var tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.isContentEditable) {
      return true;
    }
    return false;
  }

  function computeMenuPose(camPos, camForward, distance) {
    var fx = camForward.x;
    var fz = camForward.z;
    var len = Math.sqrt(fx * fx + fz * fz);
    if (len < 0.001) {
      fx = 0;
      fz = -1;
    } else {
      fx /= len;
      fz /= len;
    }
    var dist = typeof distance === 'number' && isFinite(distance) && distance > 0.2 ? distance : 1.5;
    return {
      position: {
        x: camPos.x + fx * dist,
        y: camPos.y - 0.05,
        z: camPos.z + fz * dist
      },
      rotationYRad: Math.atan2(-fx, -fz),
      rotationYDeg: Math.atan2(-fx, -fz) * (180 / Math.PI)
    };
  }

  function computeCameraPinnedPose(camPos, camForward, distance, yShift, fallbackYawRad) {
    var fx = camForward.x;
    var fy = camForward.y;
    var fz = camForward.z;
    var len = Math.sqrt(fx * fx + fy * fy + fz * fz);
    if (len < 1e-6) {
      fx = 0;
      fy = 0;
      fz = -1;
    } else {
      fx /= len;
      fy /= len;
      fz /= len;
    }
    var dist = typeof distance === 'number' && isFinite(distance) && distance > 0.2 ? distance : 1.5;
    var shift = typeof yShift === 'number' && isFinite(yShift) ? yShift : 0;
    var horiz = Math.sqrt(fx * fx + fz * fz);
    var pitchRad = Math.atan2(fy, horiz);
    var yawRad = horiz > 1e-5
      ? Math.atan2(-fx, -fz)
      : (typeof fallbackYawRad === 'number' && isFinite(fallbackYawRad) ? fallbackYawRad : 0);
    var upX = Math.sin(pitchRad) * Math.sin(yawRad);
    var upY = Math.cos(pitchRad);
    var upZ = Math.sin(pitchRad) * Math.cos(yawRad);
    var rad2deg = 180 / Math.PI;
    return {
      position: {
        x: camPos.x + fx * dist + upX * shift,
        y: camPos.y + fy * dist + upY * shift,
        z: camPos.z + fz * dist + upZ * shift
      },
      rotationDeg: {
        x: pitchRad * rad2deg,
        y: yawRad * rad2deg,
        z: 0
      },
      yawRad: yawRad
    };
  }

  function clampTabOffset(offset, totalPanels, maxVisible, activeIndex, ensureActive) {
    var maxOffset = Math.max(0, totalPanels - maxVisible);
    var next = typeof offset === 'number' && isFinite(offset) ? Math.floor(offset) : 0;
    if (next < 0) next = 0;
    if (next > maxOffset) next = maxOffset;
    if (ensureActive && typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < totalPanels) {
      if (activeIndex < next) {
        next = activeIndex;
      } else if (activeIndex >= next + maxVisible) {
        next = activeIndex - maxVisible + 1;
      }
      if (next < 0) next = 0;
      if (next > maxOffset) next = maxOffset;
    }
    return next;
  }

  function clipRegionToRect(region, clipRect) {
    if (!clipRect) {
      return region;
    }
    var top = Math.max(region.y, clipRect.top);
    var bottom = Math.min(region.y + region.h, clipRect.bottom);
    if (bottom <= top) {
      return null;
    }
    return {
      id: region.id,
      x: region.x,
      y: top,
      w: region.w,
      h: bottom - top,
      action: region.action,
      payload: region.payload,
      disabled: Boolean(region.disabled)
    };
  }

  function computeResponsiveFit(opts) {
    // Keep physical 1:1 scale in immersive XR sessions.
    if (opts.inXr) {
      return { scale: 1, yShift: 0 };
    }
    var dist = typeof opts.distance === 'number' && isFinite(opts.distance) && opts.distance > 0.2
      ? opts.distance
      : 1.5;
    var fovDeg = typeof opts.fovDeg === 'number' && isFinite(opts.fovDeg) && opts.fovDeg > 10 && opts.fovDeg < 160
      ? opts.fovDeg
      : 80;
    var aspect = typeof opts.aspect === 'number' && isFinite(opts.aspect) && opts.aspect > 0.2
      ? opts.aspect
      : 1.333;

    var visH = 2 * dist * Math.tan((fovDeg * Math.PI) / 360);
    var visW = visH * aspect;

    // Portrait phones get near full width; desktop fills ~84% width / ~78% height.
    var widthFill = aspect < 0.85 ? 0.94 : 0.84;
    var heightFill = opts.keyboardActive ? 0.84 : 0.78;
    var kbHeight = opts.width * (KB_CANVAS_H / KB_CANVAS_W);
    var totalH = opts.keyboardActive ? (opts.height + KB_GAP_M + kbHeight) : opts.height;

    var scaleW = (visW * widthFill) / opts.width;
    var scaleH = (visH * heightFill) / totalH;
    var scale = Math.min(scaleW, scaleH);
    if (!isFinite(scale) || scale <= 0) {
      scale = 1;
    }
    scale = Math.max(0.25, Math.min(2.4, scale));

    // When keyboard is open below the main panel, shift the assembly slightly up
    // so main + keyboard stay vertically centered in the viewport.
    var yShift = opts.keyboardActive ? ((kbHeight + KB_GAP_M) * 0.45 * scale) : 0;
    return { scale: scale, yShift: yShift };
  }

  // ---------------------------------------------------------------------------
  // Canvas drawing helpers
  // ---------------------------------------------------------------------------

  function roundRectPath(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fill, stroke, lineWidth) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth || 1.5;
      ctx.stroke();
    }
  }

  function measureTextWidth(ctx, text) {
    if (ctx && typeof ctx.measureText === 'function') {
      var m = ctx.measureText(text);
      if (m && typeof m.width === 'number') {
        return m.width;
      }
    }
    return String(text).length * 10;
  }

  function truncateText(ctx, text, maxWidth) {
    var str = String(text || '');
    if (measureTextWidth(ctx, str) <= maxWidth) {
      return str;
    }
    var ellipsis = '...';
    var lo = 0;
    var hi = str.length;
    while (lo < hi) {
      var mid = Math.ceil((lo + hi) / 2);
      if (measureTextWidth(ctx, str.slice(0, mid) + ellipsis) <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return str.slice(0, Math.max(0, lo)) + ellipsis;
  }

  function uvToCanvasPoint(uv, width, height) {
    return {
      x: uv.x * width,
      y: (1 - uv.y) * height
    };
  }

  function hitTestRegions(regions, x, y) {
    for (var i = regions.length - 1; i >= 0; i--) {
      var r = regions[i];
      if (!r.disabled && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return r;
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // A-Frame component registration
  // ---------------------------------------------------------------------------

  if (typeof AFRAME === 'undefined' || !AFRAME || typeof AFRAME.registerComponent !== 'function') {
    return;
  }

  AFRAME.registerComponent('aw-menu', {
    schema: {
      distance: { type: 'number', default: 1.5 },
      width: { type: 'number', default: 1.28 },
      height: { type: 'number', default: 0.88 },
      storageKey: { type: 'string', default: 'aw-menu:sites:v1' },
      toggleKey: { type: 'string', default: 'm' },
      showButton: { type: 'boolean', default: true },
      hitClass: { type: 'string', default: 'aw-hit' },
      openOnStart: { type: 'boolean', default: false }
    },

    init: function () {
      this._THREE = AFRAME.THREE || global.THREE;
      this.isOpen = false;
      this._mode = 'list'; // 'list' | 'add'
      this._activePanelId = 'saved-sites';
      this._scrollY = 0;
      this._maxScrollY = 0;
      this._tabOffset = 0;
      this._activeClipRect = null;
      this._confirmForgetId = null;
      this._statusMessage = '';
      this._statusTone = 'info';
      this._formError = '';
      this._formUrl = '';
      this._focusedField = 'url';
      this._keyboardVisible = true;
      this._kbShift = false;
      this._hoveredRegion = { main: null, keyboard: null };
      this._lastXrUv = { main: null, keyboard: null };
      this._activeRaycasters = { main: new Set(), keyboard: new Set() };
      this._xrRayListeners = new Map();
      this._xrDrag = null;
      this._suppressNextXrClickUntil = 0;
      this._regions = { main: [], keyboard: [] };
      this._customPanels = [];
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._pointerDown = null;
      this._dirtyMain = true;
      this._dirtyKeyboard = true;
      this._canvas = null;
      this._hudButton = null;
      this._inXr = false;
      this._basePose = null;
      this._lastFlatYawRad = 0;
      this._controlsSuspended = false;
      this._suspendedLookControls = [];
      this._suspendedWasdControls = [];
      this._savedTouchAction = null;

      // Storage (per-origin localStorage with graceful in-memory fallback)
      this._storage = createSafeStorage(global, this.data.storageKey);
      this.storageAvailable = this._storage.isAvailable();
      this._sites = parseStoredSites(this._storage.readJson(this.data.storageKey, []));

      this._refreshCurrentName();

      // Bind event handlers
      this._onMenuToggleEvent = this._onMenuToggleEvent.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onPaste = this._onPaste.bind(this);
      this._onResize = this._onResize.bind(this);
      this._onWindowBlur = this._onWindowBlur.bind(this);
      this._onRenderStart = this._onRenderStart.bind(this);
      this._onEnterVr = this._onEnterVr.bind(this);
      this._onExitVr = this._onExitVr.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onPointerCancel = this._onPointerCancel.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onCanvasInputBlock = this._onCanvasInputBlock.bind(this);
      this._onHudButtonClick = this._onHudButtonClick.bind(this);
      this._onMainRayEnter = this._makeRayEnterHandler('main');
      this._onMainRayLeave = this._makeRayLeaveHandler('main');
      this._onMainXrClick = this._makeXrClickHandler('main');
      this._onMainXrMouseDown = this._onMainXrMouseDown.bind(this);
      this._onMainXrMouseUp = this._onMainXrMouseUp.bind(this);
      this._onKbRayEnter = this._makeRayEnterHandler('keyboard');
      this._onKbRayLeave = this._makeRayLeaveHandler('keyboard');
      this._onKbXrClick = this._makeXrClickHandler('keyboard');

      // Build 3D scene nodes and optional HUD button
      this._buildEntities();
      this._syncHudButton();

      // Register listeners
      this.el.addEventListener('aw-menu-toggle', this._onMenuToggleEvent);
      this.el.addEventListener('renderstart', this._onRenderStart);
      this.el.addEventListener('enter-vr', this._onEnterVr);
      this.el.addEventListener('exit-vr', this._onExitVr);

      if (global.addEventListener) {
        global.addEventListener('keydown', this._onKeyDown);
        global.addEventListener('paste', this._onPaste);
        global.addEventListener('resize', this._onResize);
        global.addEventListener('blur', this._onWindowBlur);
      }

      if (this.el.canvas) {
        this._attachCanvasListeners(this.el.canvas);
      }

      this._renderMain();
      this._renderKeyboard();

      if (this.data.openOnStart) {
        this.open();
      }
    },

    update: function (oldData) {
      if (!oldData || Object.keys(oldData).length === 0) {
        return;
      }
      if (oldData.showButton !== this.data.showButton) {
        this._syncHudButton();
      }
      if (oldData.hitClass !== this.data.hitClass) {
        this._updateHitTargets(oldData.hitClass);
      }
      if (oldData.width !== this.data.width || oldData.height !== this.data.height) {
        this._updatePlaneDimensions();
      }
      if (this.isOpen) {
        this._syncLayoutForMode();
      }
      this._markDirty(true, true);
    },

    tick: function () {
      if (!this.isOpen) {
        return;
      }
      if (!this._isInXr()) {
        this._syncFlatScreenPose();
      }
      this._pollActiveRaycaster('main', this._mainEl, MAIN_CANVAS_W, MAIN_CANVAS_H);
      if (this._isKeyboardActive()) {
        this._pollActiveRaycaster('keyboard', this._kbEl, KB_CANVAS_W, KB_CANVAS_H);
      }
      if (this._dirtyMain) {
        this._renderMain();
      }
      if (this._dirtyKeyboard && this._isKeyboardActive()) {
        this._renderKeyboard();
      }
    },

    remove: function () {
      if (this.isOpen) {
        this.close();
      } else {
        this._restoreFlatScreenControls();
        this._clearXrRayListeners();
      }

      this.el.removeEventListener('aw-menu-toggle', this._onMenuToggleEvent);
      this.el.removeEventListener('renderstart', this._onRenderStart);
      this.el.removeEventListener('enter-vr', this._onEnterVr);
      this.el.removeEventListener('exit-vr', this._onExitVr);

      if (global.removeEventListener) {
        global.removeEventListener('keydown', this._onKeyDown);
        global.removeEventListener('paste', this._onPaste);
        global.removeEventListener('resize', this._onResize);
        global.removeEventListener('blur', this._onWindowBlur);
      }

      this._detachCanvasListeners();
      this._removeHudButton();
      this._destroyEntities();
    },

    // -------------------------------------------------------------------------
    // Public API
    // -------------------------------------------------------------------------

    open: function () {
      if (this.isOpen) {
        this._syncPoseForMode();
        this._markDirty(true, true);
        return true;
      }
      this.isOpen = true;
      this._confirmForgetId = null;
      this._pointerDown = null;
      this._xrDrag = null;
      this._ensureValidActivePanel();
      this._ensureActiveTabVisible();
      if (!this._isInXr()) {
        this._suspendFlatScreenControls();
      }
      this._syncKeyboardVisibility();
      this._positionKeyboardRelative();
      if (this._backEl) {
        this._backEl.setAttribute('visible', this._isInXr());
      }
      this._syncPoseForMode();
      if (this._rootEl) {
        this._rootEl.setAttribute('visible', true);
      }
      this._updateHitTargets();
      this._updateHudButtonState();
      this._markDirty(true, true);
      this._renderMain();
      if (this._isKeyboardActive()) {
        this._renderKeyboard();
      }
      this._emitSceneEvent('aw-menu-change', { open: true });
      return true;
    },

    close: function () {
      if (!this.isOpen) {
        return false;
      }
      this.isOpen = false;
      this._confirmForgetId = null;
      this._hoveredRegion.main = null;
      this._hoveredRegion.keyboard = null;
      this._clearXrRayListeners();
      this._activeRaycasters.main.clear();
      this._activeRaycasters.keyboard.clear();
      this._pointerDown = null;
      this._xrDrag = null;
      this._suppressNextXrClickUntil = 0;

      this._restoreFlatScreenControls();

      if (this._rootEl) {
        this._rootEl.setAttribute('visible', false);
      }
      if (this._kbEl) {
        this._kbEl.setAttribute('visible', false);
      }
      this._updateHitTargets();
      this._resetCanvasCursor();
      this._updateHudButtonState();
      this._emitSceneEvent('aw-menu-change', { open: false });
      return true;
    },

    toggle: function () {
      if (this.isOpen) {
        this.close();
      } else {
        this.open();
      }
      return this.isOpen;
    },

    addSite: function (url, title) {
      var check = normalizeHttpsUrl(url, false);
      if (!check.ok) {
        return null;
      }
      var existing = this._findSiteByUrl(check.url);
      if (existing) {
        return cloneSite(existing);
      }
      var site = {
        id: makeSiteId(check.url, this._sites.length),
        url: check.url,
        title: sanitizeTitle(title, check.defaultTitle),
        origin: check.origin,
        addedAt: Date.now()
      };
      this._sites.push(site);
      this._persistSites();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return cloneSite(site);
    },

    _refreshCurrentName: async function () {
      var here = normalizeHttpsUrl(global.location?.href || '', false);
      if (!here.ok) return;
      var site = this._findSiteByUrl(here.url);
      if (!site) return;
      var name = sanitizeTitle(global.document?.title, here.defaultTitle);
      // Only request the current site's declared manifest, never saved destinations.
      try {
        var link = global.document.querySelector('link[rel~="a-worlds"]');
        if (link && new URL(link.href).origin === here.origin) {
          var res = await global.fetch(link.href, {
            credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
            signal: global.AbortSignal.timeout(3500)
          });
          if (res.ok && Number(res.headers.get('Content-Length')) <= 32768) {
            var json = await res.text();
            if (json.length <= 32768) {
              var manifest = JSON.parse(json);
              if (manifest.manifestVersion === '1.0' && new URL(manifest.url).origin === here.origin) {
                name = sanitizeTitle(manifest.name, name);
              }
            }
          }
        }
      } catch (_) { /* Missing or invalid metadata: use the document title. */ }
      if (this._findSiteByUrl(here.url) !== site || site.title === name) return;
      site.title = name;
      this._persistSites();
      this._markDirty(true, false);
      if (this.isOpen) this._renderMain();
    },

    removeSite: function (idOrUrl) {
      var idx = this._findSiteIndex(idOrUrl);
      if (idx === -1) {
        return false;
      }
      var removed = this._sites.splice(idx, 1)[0];
      if (this._confirmForgetId === removed.id) {
        this._confirmForgetId = null;
      }
      this._persistSites();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return true;
    },

    forgetSite: function (idOrUrl) {
      return this.removeSite(idOrUrl);
    },

    getSites: function () {
      return this._sites.map(cloneSite);
    },

    addCurrentPage: function () {
      var loc = global.location && typeof global.location.href === 'string' ? global.location.href : '';
      var check = normalizeHttpsUrl(loc, false);
      if (!check.ok) {
        this._setStatus('Only https:// sites can be saved.', 'error');
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return null;
      }
      var existing = this._findSiteByUrl(check.url);
      if (existing) {
        this._setStatus('Already saved: ' + existing.title, 'info');
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return cloneSite(existing);
      }
      var docTitle = global.document && typeof global.document.title === 'string' ? global.document.title : '';
      var added = this.addSite(check.url, docTitle || check.defaultTitle);
      if (added) {
        this._refreshCurrentName();
        this._setStatus('Saved ' + added.title, 'success');
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
      }
      return added;
    },

    placePortal: function (idOrUrlOrObj) {
      var url = '';
      var title = '';

      if (idOrUrlOrObj && typeof idOrUrlOrObj === 'object') {
        var checkObj = normalizeHttpsUrl(idOrUrlOrObj.url, false);
        if (!checkObj.ok) {
          return false;
        }
        url = checkObj.url;
        title = sanitizeTitle(idOrUrlOrObj.title, checkObj.defaultTitle);
      } else {
        var site = this._findSite(idOrUrlOrObj);
        if (site) {
          url = site.url;
          title = site.title;
        } else {
          var checkRaw = normalizeHttpsUrl(idOrUrlOrObj, false);
          if (!checkRaw.ok) {
            return false;
          }
          url = checkRaw.url;
          title = checkRaw.defaultTitle;
        }
      }

      var shared = this.el.components && this.el.components['aw-shared-portals'];
      if (this.isOpen && shared?.chooseAudience?.({url: url, title: title})) return true;
      // Close first so controls resume and menu .aw-hit targets are cleared
      // before portals enters placement mode.
      if (this.isOpen) {
        this.close();
      }
      this._emitSceneEvent('aw-portal-place', { url: url, title: title });
      return true;
    },

    registerPanel: function (panelDef) {
      if (!panelDef || typeof panelDef !== 'object') {
        return false;
      }
      var id = typeof panelDef.id === 'string' ? panelDef.id.trim() : '';
      if (!id || id === 'saved-sites') {
        return false;
      }
      var entry = {
        id: id,
        title: sanitizeTitle(panelDef.title, id),
        order: typeof panelDef.order === 'number' && isFinite(panelDef.order) ? panelDef.order : 100,
        items: Array.isArray(panelDef.items) ? panelDef.items : null,
        getItems: typeof panelDef.getItems === 'function' ? panelDef.getItems : null
      };
      var idx = -1;
      for (var i = 0; i < this._customPanels.length; i++) {
        if (this._customPanels[i].id === id) {
          idx = i;
          break;
        }
      }
      if (idx >= 0) {
        this._customPanels[idx] = entry;
      } else {
        this._customPanels.push(entry);
      }
      this._customPanels.sort(function (a, b) {
        return a.order - b.order;
      });
      this._ensureActiveTabVisible();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return true;
    },

    unregisterPanel: function (id) {
      var key = typeof id === 'string' ? id.trim() : '';
      var idx = -1;
      for (var i = 0; i < this._customPanels.length; i++) {
        if (this._customPanels[i].id === key) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        return false;
      }
      this._customPanels.splice(idx, 1);
      this._ensureValidActivePanel();
      this._ensureActiveTabVisible();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return true;
    },

    getPanels: function () {
      var panels = [
        { id: 'saved-sites', title: 'Saved sites', builtin: true }
      ];
      for (var i = 0; i < this._customPanels.length; i++) {
        panels.push({
          id: this._customPanels[i].id,
          title: this._customPanels[i].title,
          builtin: false
        });
      }
      return panels;
    },

    selectPanel: function (id) {
      var panels = this.getPanels();
      for (var i = 0; i < panels.length; i++) {
        if (panels[i].id === id) {
          this._activePanelId = id;
          this._mode = 'list';
          this._scrollY = 0;
          this._maxScrollY = 0;
          this._confirmForgetId = null;
          this._ensureActiveTabVisible();
          this._syncKeyboardVisibility();
          this._syncLayoutForMode();
          this._updateHitTargets();
          this._markDirty(true, false);
          if (this.isOpen) {
            this._renderMain();
          }
          return true;
        }
      }
      return false;
    },

    refresh: function () {
      this._ensureValidActivePanel();
      this._tabOffset = clampTabOffset(this._tabOffset, this.getPanels().length, MAX_VISIBLE_TABS, -1, false);
      this._markDirty(true, true);
      if (this.isOpen) {
        this._syncLayoutForMode();
        this._renderMain();
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
    },

    // -------------------------------------------------------------------------
    // Scene entity & Three.js mesh lifecycle
    // -------------------------------------------------------------------------

    _buildEntities: function () {
      var doc = global.document;
      if (!doc) {
        return;
      }
      var THREE = this._THREE;

      this._rootEl = doc.createElement('a-entity');
      this._rootEl.setAttribute('data-aw-menu-root', '');
      this._rootEl.setAttribute('visible', false);

      this._mainEl = doc.createElement('a-entity');
      this._mainEl.setAttribute('data-aw-menu-panel', 'main');
      this._mainCanvas = doc.createElement('canvas');
      this._mainCanvas.width = MAIN_CANVAS_W;
      this._mainCanvas.height = MAIN_CANVAS_H;
      this._mainCtx = this._mainCanvas.getContext('2d');

      this._kbEl = doc.createElement('a-entity');
      this._kbEl.setAttribute('data-aw-menu-panel', 'keyboard');
      this._kbEl.setAttribute('visible', false);
      this._kbCanvas = doc.createElement('canvas');
      this._kbCanvas.width = KB_CANVAS_W;
      this._kbCanvas.height = KB_CANVAS_H;
      this._kbCtx = this._kbCanvas.getContext('2d');

      this._backEl = doc.createElement('a-entity');
      this._backEl.setAttribute('data-aw-menu-back', '');

      if (THREE) {
        this._mainMeshBundle = this._createPanelMesh(
          this._mainCanvas,
          this.data.width,
          this.data.height,
          900
        );
        this._mainEl.setObject3D('mesh', this._mainMeshBundle.mesh);

        var kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
        this._kbMeshBundle = this._createPanelMesh(
          this._kbCanvas,
          this.data.width,
          kbHeight,
          901
        );
        this._kbEl.setObject3D('mesh', this._kbMeshBundle.mesh);

        var backGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
        var backMat = new THREE.MeshBasicMaterial({
          color: 0x0f172a,
          transparent: true,
          opacity: 0.92,
          side: THREE.FrontSide
        });
        this._backMeshBundle = {
          geometry: backGeo,
          material: backMat,
          mesh: new THREE.Mesh(backGeo, backMat)
        };
        this._backEl.setObject3D('mesh', this._backMeshBundle.mesh);
        this._backEl.setAttribute('position', '0 0 -0.004');
        this._backEl.setAttribute('rotation', '0 180 0');
      }

      this._positionKeyboardRelative();

      this._mainEl.addEventListener('raycaster-intersected', this._onMainRayEnter);
      this._mainEl.addEventListener('raycaster-intersected-cleared', this._onMainRayLeave);
      this._mainEl.addEventListener('mousedown', this._onMainXrMouseDown);
      this._mainEl.addEventListener('mouseup', this._onMainXrMouseUp);
      this._mainEl.addEventListener('click', this._onMainXrClick);

      this._kbEl.addEventListener('raycaster-intersected', this._onKbRayEnter);
      this._kbEl.addEventListener('raycaster-intersected-cleared', this._onKbRayLeave);
      this._kbEl.addEventListener('click', this._onKbXrClick);

      this._rootEl.appendChild(this._backEl);
      this._rootEl.appendChild(this._mainEl);
      this._rootEl.appendChild(this._kbEl);
      this.el.appendChild(this._rootEl);
    },

    _createPanelMesh: function (canvas, width, height, renderOrder) {
      var THREE = this._THREE;
      var texture = new THREE.CanvasTexture(canvas);
      if (THREE.SRGBColorSpace !== undefined) {
        texture.colorSpace = THREE.SRGBColorSpace;
      } else if (THREE.sRGBEncoding !== undefined) {
        texture.encoding = THREE.sRGBEncoding;
      }
      if (THREE.LinearFilter !== undefined) {
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
      }
      texture.generateMipmaps = false;

      var geometry = new THREE.PlaneGeometry(width, height);
      var material = new THREE.MeshBasicMaterial({
        map: texture,
        // A modal must stay legible even beside a wall or inside a doorway.
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.FrontSide
      });
      var mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = typeof renderOrder === 'number' ? renderOrder : 900;
      mesh.frustumCulled = false;
      return {
        texture: texture,
        geometry: geometry,
        material: material,
        mesh: mesh
      };
    },

    _disposeBundle: function (el, bundle) {
      if (!bundle) {
        return;
      }
      if (el && typeof el.removeObject3D === 'function') {
        el.removeObject3D('mesh');
      }
      if (bundle.texture && typeof bundle.texture.dispose === 'function') {
        bundle.texture.dispose();
      }
      if (bundle.material && typeof bundle.material.dispose === 'function') {
        bundle.material.dispose();
      }
      if (bundle.geometry && typeof bundle.geometry.dispose === 'function') {
        bundle.geometry.dispose();
      }
    },

    _destroyEntities: function () {
      if (this._mainEl) {
        this._mainEl.removeEventListener('raycaster-intersected', this._onMainRayEnter);
        this._mainEl.removeEventListener('raycaster-intersected-cleared', this._onMainRayLeave);
        this._mainEl.removeEventListener('mousedown', this._onMainXrMouseDown);
        this._mainEl.removeEventListener('mouseup', this._onMainXrMouseUp);
        this._mainEl.removeEventListener('click', this._onMainXrClick);
      }
      if (this._kbEl) {
        this._kbEl.removeEventListener('raycaster-intersected', this._onKbRayEnter);
        this._kbEl.removeEventListener('raycaster-intersected-cleared', this._onKbRayLeave);
        this._kbEl.removeEventListener('click', this._onKbXrClick);
      }

      this._disposeBundle(this._mainEl, this._mainMeshBundle);
      this._disposeBundle(this._kbEl, this._kbMeshBundle);
      this._disposeBundle(this._backEl, this._backMeshBundle);
      this._mainMeshBundle = null;
      this._kbMeshBundle = null;
      this._backMeshBundle = null;

      if (this._rootEl && this._rootEl.parentNode) {
        this._rootEl.parentNode.removeChild(this._rootEl);
      }
      this._rootEl = null;
      this._mainEl = null;
      this._kbEl = null;
      this._backEl = null;
      this._refreshSceneRaycasters();
    },

    _positionKeyboardRelative: function () {
      if (!this._kbEl) {
        return;
      }
      var kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
      var yOffset = -(this.data.height / 2 + kbHeight / 2 + KB_GAP_M);
      if (this._isInXr()) {
        this._kbEl.setAttribute('position', '0 ' + yOffset.toFixed(4) + ' 0.055');
        this._kbEl.setAttribute('rotation', '-14 0 0');
      } else {
        this._kbEl.setAttribute('position', '0 ' + yOffset.toFixed(4) + ' 0');
        this._kbEl.setAttribute('rotation', '0 0 0');
      }
    },

    _updatePlaneDimensions: function () {
      var THREE = this._THREE;
      if (!THREE || !this._mainMeshBundle || !this._kbMeshBundle) {
        return;
      }
      var newMainGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
      if (this._mainMeshBundle.geometry && this._mainMeshBundle.geometry.dispose) {
        this._mainMeshBundle.geometry.dispose();
      }
      this._mainMeshBundle.geometry = newMainGeo;
      this._mainMeshBundle.mesh.geometry = newMainGeo;

      var kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
      var newKbGeo = new THREE.PlaneGeometry(this.data.width, kbHeight);
      if (this._kbMeshBundle.geometry && this._kbMeshBundle.geometry.dispose) {
        this._kbMeshBundle.geometry.dispose();
      }
      this._kbMeshBundle.geometry = newKbGeo;
      this._kbMeshBundle.mesh.geometry = newKbGeo;

      if (this._backMeshBundle) {
        var newBackGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
        if (this._backMeshBundle.geometry && this._backMeshBundle.geometry.dispose) {
          this._backMeshBundle.geometry.dispose();
        }
        this._backMeshBundle.geometry = newBackGeo;
        this._backMeshBundle.mesh.geometry = newBackGeo;
      }
      this._positionKeyboardRelative();
    },

    _getViewportAspect: function () {
      if (this._canvas && typeof this._canvas.getBoundingClientRect === 'function') {
        var rect = this._canvas.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          return rect.width / rect.height;
        }
      }
      var camera = this.el && this.el.camera;
      if (camera && typeof camera.aspect === 'number' && isFinite(camera.aspect) && camera.aspect > 0) {
        return camera.aspect;
      }
      if (global.innerWidth > 0 && global.innerHeight > 0) {
        return global.innerWidth / global.innerHeight;
      }
      return 1.333;
    },

    _computeCurrentFit: function () {
      var camera = this.el && this.el.camera;
      var fovDeg = camera && typeof camera.fov === 'number' ? camera.fov : 80;
      return computeResponsiveFit({
        inXr: this._isInXr(),
        distance: this.data.distance,
        fovDeg: fovDeg,
        aspect: this._getViewportAspect(),
        width: this.data.width,
        height: this.data.height,
        keyboardActive: this._isKeyboardActive()
      });
    },

    _applyResponsiveFit: function () {
      if (!this._rootEl) {
        return;
      }
      if (!this._isInXr()) {
        this._syncFlatScreenPose();
        return;
      }
      if (!this._basePose) {
        return;
      }
      var fit = this._computeCurrentFit();
      this._rootEl.setAttribute('scale', { x: fit.scale, y: fit.scale, z: fit.scale });
      this._rootEl.setAttribute('position', {
        x: this._basePose.position.x,
        y: this._basePose.position.y + fit.yShift,
        z: this._basePose.position.z
      });
    },

    _syncPoseForMode: function () {
      if (this._isInXr()) {
        this._positionInFrontOfCamera();
      } else {
        this._syncFlatScreenPose();
      }
    },

    _syncLayoutForMode: function () {
      if (this._isInXr()) {
        this._applyResponsiveFit();
      } else {
        this._syncFlatScreenPose();
      }
    },

    _syncFlatScreenPose: function () {
      if (!this._rootEl) {
        return;
      }
      var THREE = this._THREE;
      var camera = this.el && this.el.camera;
      var fit = this._computeCurrentFit();
      var dist = typeof this.data.distance === 'number' && isFinite(this.data.distance) && this.data.distance > 0.2
        ? this.data.distance
        : 1.5;

      var camPos = { x: 0, y: 1.6, z: 0 };
      var camForward = { x: 0, y: 0, z: -1 };
      var camQuat = null;

      if (camera && THREE && typeof THREE.Vector3 === 'function') {
        var posVec = new THREE.Vector3();
        var dirVec = new THREE.Vector3();
        if (typeof camera.updateMatrixWorld === 'function') {
          camera.updateMatrixWorld(true);
        }
        if (typeof camera.getWorldPosition === 'function') {
          camera.getWorldPosition(posVec);
          camPos = { x: posVec.x, y: posVec.y, z: posVec.z };
        }
        if (typeof camera.getWorldQuaternion === 'function' && typeof THREE.Quaternion === 'function') {
          camQuat = new THREE.Quaternion();
          camera.getWorldQuaternion(camQuat);
        }
        if (typeof camera.getWorldDirection === 'function') {
          camera.getWorldDirection(dirVec);
          camForward = { x: dirVec.x, y: dirVec.y, z: dirVec.z };
        }
      }

      var pos;
      var rotDeg;
      if (camQuat && THREE && typeof THREE.Vector3 === 'function' && typeof THREE.Euler === 'function') {
        var fwdVec = new THREE.Vector3(0, 0, -1).applyQuaternion(camQuat);
        var upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(camQuat);
        pos = {
          x: camPos.x + fwdVec.x * dist + upVec.x * fit.yShift,
          y: camPos.y + fwdVec.y * dist + upVec.y * fit.yShift,
          z: camPos.z + fwdVec.z * dist + upVec.z * fit.yShift
        };
        var euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(camQuat, 'YXZ');
        var rad2deg = 180 / Math.PI;
        rotDeg = {
          x: euler.x * rad2deg,
          y: euler.y * rad2deg,
          z: euler.z * rad2deg
        };
        this._lastFlatYawRad = euler.y;
      } else {
        var pinned = computeCameraPinnedPose(camPos, camForward, dist, fit.yShift, this._lastFlatYawRad);
        pos = pinned.position;
        rotDeg = pinned.rotationDeg;
        this._lastFlatYawRad = pinned.yawRad;
      }

      this._basePose = { position: pos, rotationDeg: rotDeg };
      this._rootEl.setAttribute('position', pos);
      this._rootEl.setAttribute('rotation', rotDeg);
      this._rootEl.setAttribute('scale', { x: fit.scale, y: fit.scale, z: fit.scale });

      if (this._rootEl.object3D) {
        if (this._rootEl.object3D.position && typeof this._rootEl.object3D.position.set === 'function') {
          this._rootEl.object3D.position.set(pos.x, pos.y, pos.z);
        }
        if (camQuat && this._rootEl.object3D.quaternion && typeof this._rootEl.object3D.quaternion.copy === 'function') {
          this._rootEl.object3D.quaternion.copy(camQuat);
        } else if (this._rootEl.object3D.rotation && typeof this._rootEl.object3D.rotation.set === 'function') {
          var deg2rad = Math.PI / 180;
          this._rootEl.object3D.rotation.set(rotDeg.x * deg2rad, rotDeg.y * deg2rad, rotDeg.z * deg2rad, 'YXZ');
        }
        if (this._rootEl.object3D.scale && typeof this._rootEl.object3D.scale.set === 'function') {
          this._rootEl.object3D.scale.set(fit.scale, fit.scale, fit.scale);
        }
        if (typeof this._rootEl.object3D.updateMatrixWorld === 'function') {
          this._rootEl.object3D.updateMatrixWorld(true);
        }
      }
    },

    _positionInFrontOfCamera: function () {
      if (!this._rootEl) {
        return;
      }
      var THREE = this._THREE;
      var camera = this.el && this.el.camera;
      var camPos = { x: 0, y: 1.6, z: 0 };
      var camForward = { x: 0, y: 0, z: -1 };

      if (camera && THREE && typeof THREE.Vector3 === 'function') {
        var posVec = new THREE.Vector3();
        var dirVec = new THREE.Vector3();
        if (typeof camera.updateMatrixWorld === 'function') {
          camera.updateMatrixWorld(true);
        }
        if (typeof camera.getWorldPosition === 'function') {
          camera.getWorldPosition(posVec);
          camPos = { x: posVec.x, y: posVec.y, z: posVec.z };
        }
        if (typeof camera.getWorldDirection === 'function') {
          camera.getWorldDirection(dirVec);
          camForward = { x: dirVec.x, y: dirVec.y, z: dirVec.z };
        }
      }

      var pose = computeMenuPose(camPos, camForward, this.data.distance);
      this._basePose = pose;
      this._rootEl.setAttribute('position', pose.position);
      this._rootEl.setAttribute('rotation', { x: 0, y: pose.rotationYDeg, z: 0 });
      this._rootEl.setAttribute('scale', { x: 1, y: 1, z: 1 });
      if (this._rootEl.object3D) {
        if (this._rootEl.object3D.position && typeof this._rootEl.object3D.position.set === 'function') {
          this._rootEl.object3D.position.set(pose.position.x, pose.position.y, pose.position.z);
        }
        if (this._rootEl.object3D.rotation && typeof this._rootEl.object3D.rotation.set === 'function') {
          this._rootEl.object3D.rotation.set(0, pose.rotationYRad, 0, 'YXZ');
        }
        if (this._rootEl.object3D.scale && typeof this._rootEl.object3D.scale.set === 'function') {
          this._rootEl.object3D.scale.set(1, 1, 1);
        }
        if (typeof this._rootEl.object3D.updateMatrixWorld === 'function') {
          this._rootEl.object3D.updateMatrixWorld(true);
        }
      }
      this._applyResponsiveFit();
    },

    // -------------------------------------------------------------------------
    // Flat-screen look, pointer-lock & movement capture
    // -------------------------------------------------------------------------

    _collectControlEntities: function (componentName) {
      var found = [];
      var seen = new Set();
      function add(el) {
        if (!el || seen.has(el)) return;
        var hasComp = Boolean(el.components && el.components[componentName]);
        var hasAttr = typeof el.hasAttribute === 'function' && el.hasAttribute(componentName);
        if (hasComp || hasAttr) {
          seen.add(el);
          found.push(el);
        }
      }
      if (this.el && this.el.camera && this.el.camera.el) {
        add(this.el.camera.el);
      }
      if (this.el && typeof this.el.querySelectorAll === 'function') {
        var list = this.el.querySelectorAll('[' + componentName + ']');
        for (var i = 0; i < list.length; i++) {
          add(list[i]);
        }
      }
      return found;
    },

    _isControlComponentEnabled: function (el, componentName) {
      var comp = el && el.components && el.components[componentName];
      if (comp && comp.data && typeof comp.data.enabled === 'boolean') {
        return comp.data.enabled;
      }
      if (el && typeof el.getAttribute === 'function') {
        var attr = el.getAttribute(componentName);
        if (attr && typeof attr === 'object' && typeof attr.enabled === 'boolean') {
          return attr.enabled;
        }
        if (typeof attr === 'string' && /enabled\s*:\s*false/i.test(attr)) {
          return false;
        }
      }
      return true;
    },

    _suspendFlatScreenControls: function () {
      if (this._controlsSuspended) {
        return;
      }
      this._controlsSuspended = true;
      this._suspendedLookControls = [];
      this._suspendedWasdControls = [];

      var doc = global.document;
      if (doc && doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
        try {
          doc.exitPointerLock();
        } catch (err) {
          // Ignore pointer lock exit errors in headless/sandboxed environments.
        }
      }

      var lookEls = this._collectControlEntities('look-controls');
      for (var i = 0; i < lookEls.length; i++) {
        var el = lookEls[i];
        if (!this._isControlComponentEnabled(el, 'look-controls')) {
          continue;
        }
        this._suspendedLookControls.push(el);
        var lc = el.components && el.components['look-controls'];
        if (lc) {
          if ('mouseDown' in lc) lc.mouseDown = false;
          if ('touchStarted' in lc) lc.touchStarted = false;
        }
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('look-controls', 'enabled', false);
        }
        if (lc && lc.data) {
          lc.data.enabled = false;
        }
      }

      var wasdEls = this._collectControlEntities('wasd-controls');
      for (var j = 0; j < wasdEls.length; j++) {
        var wel = wasdEls[j];
        if (!this._isControlComponentEnabled(wel, 'wasd-controls')) {
          continue;
        }
        this._suspendedWasdControls.push(wel);
        var wc = wel.components && wel.components['wasd-controls'];
        if (wc && wc.keys && typeof wc.keys === 'object') {
          var keyNames = Object.keys(wc.keys);
          for (var k = 0; k < keyNames.length; k++) {
            delete wc.keys[keyNames[k]];
          }
        }
        if (typeof wel.setAttribute === 'function') {
          wel.setAttribute('wasd-controls', 'enabled', false);
        }
        if (wc && wc.data) {
          wc.data.enabled = false;
        }
      }

      if (this._canvas && this._canvas.style) {
        this._savedTouchAction = this._canvas.style.touchAction || '';
        this._canvas.style.touchAction = 'none';
      }
    },

    _restoreFlatScreenControls: function () {
      if (!this._controlsSuspended) {
        return;
      }
      this._controlsSuspended = false;

      for (var i = 0; i < this._suspendedLookControls.length; i++) {
        var el = this._suspendedLookControls[i];
        var lc = el && el.components && el.components['look-controls'];
        if (lc) {
          if ('mouseDown' in lc) lc.mouseDown = false;
          if ('touchStarted' in lc) lc.touchStarted = false;
        }
        if (el && typeof el.setAttribute === 'function') {
          el.setAttribute('look-controls', 'enabled', true);
        }
        if (lc && lc.data) {
          lc.data.enabled = true;
        }
      }
      this._suspendedLookControls = [];

      for (var j = 0; j < this._suspendedWasdControls.length; j++) {
        var wel = this._suspendedWasdControls[j];
        var wc = wel && wel.components && wel.components['wasd-controls'];
        if (wel && typeof wel.setAttribute === 'function') {
          wel.setAttribute('wasd-controls', 'enabled', true);
        }
        if (wc && wc.data) {
          wc.data.enabled = true;
        }
      }
      this._suspendedWasdControls = [];

      if (this._canvas && this._canvas.style && this._savedTouchAction !== null) {
        this._canvas.style.touchAction = this._savedTouchAction;
      }
      this._savedTouchAction = null;
    },

    // -------------------------------------------------------------------------
    // Hit target management (.aw-hit) & raycaster refresh
    // -------------------------------------------------------------------------

    _isKeyboardActive: function () {
      return this.isOpen &&
        this._activePanelId === 'saved-sites' &&
        (this._mode === 'add') &&
        this._keyboardVisible;
    },

    _syncKeyboardVisibility: function () {
      if (!this._kbEl) {
        return;
      }
      var show = this._isKeyboardActive();
      this._kbEl.setAttribute('visible', show);
      if (!show) {
        this._hoveredRegion.keyboard = null;
        this._activeRaycasters.keyboard.clear();
      }
    },

    _updateHitTargets: function (previousHitClass) {
      var hitClass = this.data.hitClass || 'aw-hit';
      if (previousHitClass && previousHitClass !== hitClass) {
        if (this._mainEl && this._mainEl.classList) {
          this._mainEl.classList.remove(previousHitClass);
        }
        if (this._kbEl && this._kbEl.classList) {
          this._kbEl.classList.remove(previousHitClass);
        }
      }

      if (this._mainEl && this._mainEl.classList) {
        if (this.isOpen) {
          this._mainEl.classList.add(hitClass);
        } else {
          this._mainEl.classList.remove(hitClass);
        }
      }

      if (this._kbEl && this._kbEl.classList) {
        if (this._isKeyboardActive()) {
          this._kbEl.classList.add(hitClass);
        } else {
          this._kbEl.classList.remove(hitClass);
        }
      }

      this._refreshSceneRaycasters();
    },

    _refreshSceneRaycasters: function () {
      if (!this.el || typeof this.el.querySelectorAll !== 'function') {
        return;
      }
      var els = this.el.querySelectorAll('[raycaster]');
      for (var i = 0; i < els.length; i++) {
        var rc = els[i].components && els[i].components.raycaster;
        if (rc && typeof rc.refreshObjects === 'function') {
          rc.refreshObjects();
        }
      }
    },

    // -------------------------------------------------------------------------
    // HUD toggle button (desktop & touch)
    // -------------------------------------------------------------------------

    _syncHudButton: function () {
      if (!this.data.showButton) {
        this._removeHudButton();
        return;
      }
      var doc = global.document;
      if (!doc || !doc.body || this._hudButton) {
        return;
      }
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'aw-menu-toggle-btn';
      btn.textContent = 'Menu';
      btn.setAttribute('aria-label', 'Toggle A-Worlds menu');
      btn.setAttribute('aria-expanded', 'false');
      btn.style.position = 'fixed';
      btn.style.top = '16px';
      btn.style.left = '16px';
      btn.style.zIndex = '9990';
      btn.style.padding = '10px 16px';
      btn.style.borderRadius = '999px';
      btn.style.border = '1px solid rgba(148, 163, 184, 0.4)';
      btn.style.background = 'rgba(15, 23, 42, 0.88)';
      btn.style.color = '#f8fafc';
      btn.style.fontFamily = FONT_SANS;
      btn.style.fontSize = '14px';
      btn.style.fontWeight = '600';
      btn.style.letterSpacing = '0.01em';
      btn.style.cursor = 'pointer';
      btn.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.35)';
      btn.style.userSelect = 'none';
      btn.style.touchAction = 'manipulation';

      btn.addEventListener('click', this._onHudButtonClick);
      doc.body.appendChild(btn);
      this._hudButton = btn;
      this._updateHudButtonState();
    },

    _updateHudButtonState: function () {
      if (!this._hudButton) {
        return;
      }
      this._hudButton.textContent = this.isOpen ? 'Close menu' : 'Menu';
      this._hudButton.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
      this._hudButton.style.display = this._inXr ? 'none' : '';
    },

    _removeHudButton: function () {
      if (!this._hudButton) {
        return;
      }
      this._hudButton.removeEventListener('click', this._onHudButtonClick);
      if (this._hudButton.parentNode) {
        this._hudButton.parentNode.removeChild(this._hudButton);
      }
      this._hudButton = null;
    },

    _onHudButtonClick: function (evt) {
      if (evt) {
        evt.preventDefault();
        evt.stopPropagation();
      }
      this.toggle();
    },

    // -------------------------------------------------------------------------
    // Scene, keyboard, VR, XR ray & desktop pointer listeners
    // -------------------------------------------------------------------------

    _onMenuToggleEvent: function () {
      this.toggle();
    },

    _onResize: function () {
      if (this.isOpen) {
        this._syncLayoutForMode();
      }
    },

    _onWindowBlur: function () {
      this._pointerDown = null;
      this._xrDrag = null;
    },

    _onEnterVr: function () {
      this._inXr = true;
      this._pointerDown = null;
      this._xrDrag = null;
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._restoreFlatScreenControls();
      this._resetCanvasCursor();
      this._updateHudButtonState();
      if (this.isOpen) {
        this._positionKeyboardRelative();
        if (this._backEl) {
          this._backEl.setAttribute('visible', true);
        }
        this._positionInFrontOfCamera();
      }
    },

    _onExitVr: function () {
      this._inXr = false;
      this._xrDrag = null;
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._clearXrRayListeners();
      this._updateHudButtonState();
      if (this.isOpen) {
        this._suspendFlatScreenControls();
        this._positionKeyboardRelative();
        if (this._backEl) {
          this._backEl.setAttribute('visible', false);
        }
        this._syncFlatScreenPose();
      }
    },

    _isInXr: function () {
      if (this._inXr) {
        return true;
      }
      return Boolean(this.el && typeof this.el.is === 'function' && this.el.is('vr-mode'));
    },

    _onRenderStart: function () {
      if (this.el && this.el.canvas) {
        this._attachCanvasListeners(this.el.canvas);
      }
    },

    _attachCanvasListeners: function (canvas) {
      if (!canvas || this._canvas === canvas) {
        return;
      }
      this._detachCanvasListeners();
      this._canvas = canvas;
      var passiveFalseCapture = { capture: true, passive: false };
      canvas.addEventListener('pointerdown', this._onPointerDown, true);
      canvas.addEventListener('pointermove', this._onPointerMove, true);
      canvas.addEventListener('pointerup', this._onPointerUp, true);
      canvas.addEventListener('pointercancel', this._onPointerCancel, true);
      canvas.addEventListener('wheel', this._onWheel, passiveFalseCapture);
      canvas.addEventListener('mousedown', this._onCanvasInputBlock, true);
      canvas.addEventListener('mousemove', this._onCanvasInputBlock, true);
      canvas.addEventListener('mouseup', this._onCanvasInputBlock, true);
      canvas.addEventListener('click', this._onCanvasInputBlock, true);
      canvas.addEventListener('touchstart', this._onCanvasInputBlock, passiveFalseCapture);
      canvas.addEventListener('touchmove', this._onCanvasInputBlock, passiveFalseCapture);
      canvas.addEventListener('touchend', this._onCanvasInputBlock, passiveFalseCapture);
      canvas.addEventListener('touchcancel', this._onCanvasInputBlock, passiveFalseCapture);
      if (this._controlsSuspended && canvas.style) {
        this._savedTouchAction = canvas.style.touchAction || '';
        canvas.style.touchAction = 'none';
      }
    },

    _detachCanvasListeners: function () {
      if (!this._canvas) {
        return;
      }
      this._resetCanvasCursor();
      if (this._savedTouchAction !== null && this._canvas.style) {
        this._canvas.style.touchAction = this._savedTouchAction;
        this._savedTouchAction = null;
      }
      this._canvas.removeEventListener('pointerdown', this._onPointerDown, true);
      this._canvas.removeEventListener('pointermove', this._onPointerMove, true);
      this._canvas.removeEventListener('pointerup', this._onPointerUp, true);
      this._canvas.removeEventListener('pointercancel', this._onPointerCancel, true);
      this._canvas.removeEventListener('wheel', this._onWheel, true);
      this._canvas.removeEventListener('mousedown', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('mousemove', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('mouseup', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('click', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('touchstart', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('touchmove', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('touchend', this._onCanvasInputBlock, true);
      this._canvas.removeEventListener('touchcancel', this._onCanvasInputBlock, true);
      this._canvas = null;
    },

    _resetCanvasCursor: function () {
      if (this._canvas && this._canvas.style && this._canvas.style.cursor === 'pointer') {
        this._canvas.style.cursor = '';
      }
    },

    _onCanvasInputBlock: function (evt) {
      if (!this.isOpen || this._isInXr() || !evt) {
        return;
      }
      if (evt.stopImmediatePropagation) {
        evt.stopImmediatePropagation();
      } else if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault) {
        evt.preventDefault();
      }
    },

    _onWheel: function (evt) {
      if (!this.isOpen || this._isInXr() || !evt) {
        return;
      }
      if (evt.stopImmediatePropagation) {
        evt.stopImmediatePropagation();
      } else if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault) {
        evt.preventDefault();
      }
      var delta = typeof evt.deltaY === 'number' && isFinite(evt.deltaY) ? evt.deltaY : 0;
      if (evt.deltaMode === 1) {
        delta *= SCROLL_WHEEL_LINE_PX;
      } else if (evt.deltaMode === 2) {
        delta *= CONTENT_HEIGHT;
      }
      if (delta !== 0) {
        this._scrollBy(delta);
      }
    },

    _raycastDesktopPointer: function (clientX, clientY) {
      var THREE = this._THREE;
      var camera = this.el && this.el.camera;
      if (!THREE || !camera || !this._canvas || !this.isOpen) {
        return null;
      }
      if (this._rootEl && this._rootEl.object3D && typeof this._rootEl.object3D.updateMatrixWorld === 'function') {
        this._rootEl.object3D.updateMatrixWorld(true);
      }
      var rect = this._canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return null;
      }
      var ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      var ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

      var raycaster = this._desktopRaycaster || (this._desktopRaycaster = new THREE.Raycaster());
      var pointer = this._desktopPointer || (this._desktopPointer = new THREE.Vector2());
      pointer.set(ndcX, ndcY);
      raycaster.setFromCamera(pointer, camera);

      var targets = [];
      if (this._mainMeshBundle && this._mainMeshBundle.mesh) {
        targets.push(this._mainMeshBundle.mesh);
      }
      if (this._isKeyboardActive() && this._kbMeshBundle && this._kbMeshBundle.mesh) {
        targets.push(this._kbMeshBundle.mesh);
      }
      if (targets.length === 0) {
        return null;
      }

      var hits = raycaster.intersectObjects(targets, false);
      if (!hits || hits.length === 0 || !hits[0].uv) {
        return null;
      }
      var hit = hits[0];
      var target = hit.object === this._mainMeshBundle.mesh ? 'main' : 'keyboard';
      return { target: target, uv: hit.uv };
    },

    _onPointerDown: function (evt) {
      if (!this.isOpen || this._isInXr()) {
        return;
      }
      if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault) {
        evt.preventDefault();
      }
      if (typeof evt.button === 'number' && evt.button !== 0) {
        return;
      }
      var hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);
      if (!hit) {
        this._pointerDown = null;
        return;
      }
      var pt = hit.target === 'main'
        ? uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H)
        : uvToCanvasPoint(hit.uv, KB_CANVAS_W, KB_CANVAS_H);
      var region = this._regionAtUv(hit.target, hit.uv);
      this._pointerDown = {
        pointerId: evt.pointerId,
        clientX: evt.clientX,
        clientY: evt.clientY,
        lastClientY: evt.clientY,
        lastCanvasY: pt.y,
        target: hit.target,
        uv: { x: hit.uv.x, y: hit.uv.y },
        regionId: region ? region.id : null,
        inContent: hit.target === 'main' && pt.y >= CONTENT_TOP && pt.y <= CONTENT_BOTTOM,
        dragging: false
      };
      this._setHover(hit.target, region ? region.id : null);
    },

    _onPointerMove: function (evt) {
      if (!this.isOpen || this._isInXr()) {
        return;
      }
      if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault) {
        evt.preventDefault();
      }
      var hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);

      if (this._pointerDown) {
        var down = this._pointerDown;
        if (down.pointerId === undefined || evt.pointerId === undefined || down.pointerId === evt.pointerId) {
          var dx = evt.clientX - down.clientX;
          var dy = evt.clientY - down.clientY;
          if (!down.dragging && Math.sqrt(dx * dx + dy * dy) > POINTER_TAP_SLOP_PX) {
            down.dragging = true;
            this._setHover('main', null);
            this._setHover('keyboard', null);
            this._resetCanvasCursor();
          }
          if (down.dragging && down.inContent) {
            var deltaCanvasY = 0;
            if (hit && hit.target === 'main') {
              var nextPt = uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H);
              var uvDelta = down.lastCanvasY - nextPt.y;
              if (Math.abs(uvDelta) > 0.01) {
                deltaCanvasY = uvDelta;
                down.lastCanvasY = nextPt.y;
              }
            }
            if (deltaCanvasY === 0 && typeof evt.clientY === 'number' && evt.clientY !== down.lastClientY) {
              var rect = this._canvas && this._canvas.getBoundingClientRect ? this._canvas.getBoundingClientRect() : null;
              var scaleY = rect && rect.height > 0 ? (MAIN_CANVAS_H / (rect.height * 0.78)) : 1;
              deltaCanvasY = (down.lastClientY - evt.clientY) * scaleY;
            }
            down.lastClientY = evt.clientY;
            if (deltaCanvasY !== 0) {
              this._scrollBy(deltaCanvasY);
            }
            return;
          }
        }
      }

      if (!hit) {
        this._setHover('main', null);
        this._setHover('keyboard', null);
        this._resetCanvasCursor();
        return;
      }
      var other = hit.target === 'main' ? 'keyboard' : 'main';
      this._setHover(other, null);
      var region = this._regionAtUv(hit.target, hit.uv);
      this._setHover(hit.target, region ? region.id : null);
      if (this._canvas && this._canvas.style) {
        this._canvas.style.cursor = region ? 'pointer' : '';
      }
    },

    _onPointerUp: function (evt) {
      if (!this.isOpen || this._isInXr()) {
        this._pointerDown = null;
        return;
      }
      if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault) {
        evt.preventDefault();
      }
      if (!this._pointerDown) {
        return;
      }
      var down = this._pointerDown;
      this._pointerDown = null;
      if (down.pointerId !== undefined && evt.pointerId !== undefined && down.pointerId !== evt.pointerId) {
        return;
      }
      var dx = evt.clientX - down.clientX;
      var dy = evt.clientY - down.clientY;
      if (down.dragging || Math.sqrt(dx * dx + dy * dy) > POINTER_TAP_SLOP_PX) {
        return;
      }

      var hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);
      var target = hit ? hit.target : down.target;
      var uv = hit ? hit.uv : down.uv;
      this._activateAtUv(target, uv, 'pointer');
    },

    _onPointerCancel: function (evt) {
      if (this.isOpen && !this._isInXr() && evt && evt.stopPropagation) {
        evt.stopPropagation();
      }
      this._pointerDown = null;
    },

    _attachXrRayListener: function (rcEl) {
      if (!rcEl || typeof rcEl.addEventListener !== 'function' || this._xrRayListeners.has(rcEl)) {
        return;
      }
      var self = this;
      var onDown = function () {
        self._startXrDrag(rcEl, null);
      };
      var onUp = function () {
        self._endXrDrag(rcEl);
      };
      rcEl.addEventListener('triggerdown', onDown);
      rcEl.addEventListener('triggerup', onUp);
      this._xrRayListeners.set(rcEl, { onDown: onDown, onUp: onUp });
    },

    _detachXrRayListener: function (rcEl) {
      var entry = this._xrRayListeners.get(rcEl);
      if (!entry) {
        return;
      }
      if (rcEl && typeof rcEl.removeEventListener === 'function') {
        rcEl.removeEventListener('triggerdown', entry.onDown);
        rcEl.removeEventListener('triggerup', entry.onUp);
      }
      this._xrRayListeners.delete(rcEl);
    },

    _clearXrRayListeners: function () {
      this._xrRayListeners.forEach(function (entry, rcEl) {
        if (rcEl && typeof rcEl.removeEventListener === 'function') {
          rcEl.removeEventListener('triggerdown', entry.onDown);
          rcEl.removeEventListener('triggerup', entry.onUp);
        }
      });
      this._xrRayListeners.clear();
    },

    _getXrMainUv: function (preferredRcEl, fallbackUv) {
      if (fallbackUv) {
        return fallbackUv;
      }
      if (preferredRcEl && preferredRcEl.components && preferredRcEl.components.raycaster &&
          typeof preferredRcEl.components.raycaster.getIntersection === 'function') {
        var direct = preferredRcEl.components.raycaster.getIntersection(this._mainEl);
        if (direct && direct.uv) {
          return direct.uv;
        }
      }
      var found = null;
      var mainEl = this._mainEl;
      this._activeRaycasters.main.forEach(function (rcEl) {
        if (!found && rcEl && rcEl.components && rcEl.components.raycaster &&
            typeof rcEl.components.raycaster.getIntersection === 'function') {
          var inter = rcEl.components.raycaster.getIntersection(mainEl);
          if (inter && inter.uv) {
            found = inter.uv;
          }
        }
      });
      return found || this._lastXrUv.main;
    },

    _startXrDrag: function (rcEl, evtUv) {
      if (!this.isOpen) {
        return;
      }
      if (this._xrDrag && (!rcEl || this._xrDrag.rcEl === rcEl)) {
        return;
      }
      this._suppressNextXrClickUntil = 0;
      var uv = this._getXrMainUv(rcEl, evtUv);
      if (!uv) {
        return;
      }
      var pt = uvToCanvasPoint(uv, MAIN_CANVAS_W, MAIN_CANVAS_H);
      this._xrDrag = {
        rcEl: rcEl || null,
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        lastCanvasY: pt.y,
        inContent: pt.y >= CONTENT_TOP && pt.y <= CONTENT_BOTTOM,
        dragging: false
      };
    },

    _endXrDrag: function (rcEl) {
      if (!this._xrDrag) {
        return;
      }
      if (rcEl && this._xrDrag.rcEl && this._xrDrag.rcEl !== rcEl) {
        return;
      }
      if (this._xrDrag.dragging) {
        this._suppressNextXrClickUntil = Date.now() + 250;
      }
      this._xrDrag = null;
    },

    _onMainXrMouseDown: function (evt) {
      if (!this.isOpen) {
        return;
      }
      var rcEl = evt && evt.detail && (evt.detail.cursorEl || evt.detail.el);
      var uv = evt && evt.detail && evt.detail.intersection && evt.detail.intersection.uv;
      this._startXrDrag(rcEl, uv);
    },

    _onMainXrMouseUp: function (evt) {
      var rcEl = evt && evt.detail && (evt.detail.cursorEl || evt.detail.el);
      this._endXrDrag(rcEl);
    },

    _makeRayEnterHandler: function (target) {
      var self = this;
      return function (evt) {
        var rcEl = evt && evt.detail && evt.detail.el;
        if (rcEl) {
          self._activeRaycasters[target].add(rcEl);
          if (target === 'main') {
            self._attachXrRayListener(rcEl);
          }
        }
      };
    },

    _makeRayLeaveHandler: function (target) {
      var self = this;
      return function (evt) {
        var rcEl = evt && evt.detail && evt.detail.el;
        if (rcEl) {
          self._activeRaycasters[target].delete(rcEl);
          if (target === 'main') {
            self._detachXrRayListener(rcEl);
            if (self._xrDrag && (!self._xrDrag.rcEl || self._xrDrag.rcEl === rcEl)) {
              self._endXrDrag(rcEl);
            }
          }
        }
        if (self._activeRaycasters[target].size === 0) {
          self._setHover(target, null);
        }
      };
    },

    _makeXrClickHandler: function (target) {
      var self = this;
      return function (evt) {
        if (!self.isOpen) {
          return;
        }
        if (target === 'main' && self._suppressNextXrClickUntil > Date.now()) {
          self._suppressNextXrClickUntil = 0;
          return;
        }
        if (target === 'main' && self._xrDrag && self._xrDrag.dragging) {
          self._xrDrag = null;
          return;
        }
        var uv = evt && evt.detail && evt.detail.intersection && evt.detail.intersection.uv;
        if (!uv) {
          var planeEl = target === 'main' ? self._mainEl : self._kbEl;
          self._activeRaycasters[target].forEach(function (rcEl) {
            if (!uv && rcEl.components && rcEl.components.raycaster &&
                typeof rcEl.components.raycaster.getIntersection === 'function') {
              var inter = rcEl.components.raycaster.getIntersection(planeEl);
              if (inter && inter.uv) {
                uv = inter.uv;
              }
            }
          });
        }
        if (!uv) {
          uv = self._lastXrUv[target];
        }
        if (uv) {
          self._activateAtUv(target, uv, 'xr');
        }
      };
    },

    _pollActiveRaycaster: function (target, planeEl, width, height) {
      var set = this._activeRaycasters[target];
      if (!set || set.size === 0 || !planeEl) {
        return;
      }
      var foundUv = null;
      var activeDragRc = target === 'main' && this._xrDrag ? this._xrDrag.rcEl : null;
      if (activeDragRc && activeDragRc.components && activeDragRc.components.raycaster &&
          typeof activeDragRc.components.raycaster.getIntersection === 'function') {
        var dragInter = activeDragRc.components.raycaster.getIntersection(planeEl);
        if (dragInter && dragInter.uv) {
          foundUv = dragInter.uv;
        }
      }
      if (!foundUv) {
        set.forEach(function (rcEl) {
          if (foundUv) {
            return;
          }
          var rc = rcEl && rcEl.components && rcEl.components.raycaster;
          if (rc && typeof rc.getIntersection === 'function') {
            var inter = rc.getIntersection(planeEl);
            if (inter && inter.uv) {
              foundUv = inter.uv;
            }
          }
        });
      }
      if (!foundUv) {
        this._setHover(target, null);
        return;
      }
      this._lastXrUv[target] = { x: foundUv.x, y: foundUv.y };
      var pt = uvToCanvasPoint(foundUv, width, height);

      if (target === 'main' && this._xrDrag) {
        var drag = this._xrDrag;
        var dx = pt.x - drag.startCanvasX;
        var dy = pt.y - drag.startCanvasY;
        if (!drag.dragging && Math.sqrt(dx * dx + dy * dy) > XR_DRAG_SLOP_PX) {
          drag.dragging = true;
          this._setHover('main', null);
        }
        if (drag.dragging && drag.inContent) {
          var deltaY = drag.lastCanvasY - pt.y;
          drag.lastCanvasY = pt.y;
          if (Math.abs(deltaY) > 0.01) {
            this._scrollBy(deltaY);
          }
          return;
        }
      }

      var region = hitTestRegions(this._regions[target], pt.x, pt.y);
      this._setHover(target, region ? region.id : null);
    },

    _onKeyDown: function (evt) {
      if (!evt) {
        return;
      }
      if (isEditableDomElement(evt.target)) {
        return;
      }

      var key = evt.key || '';
      var isEditing = this.isOpen &&
        this._activePanelId === 'saved-sites' &&
        (this._mode === 'add');

      if (isEditing) {
        if (evt.ctrlKey || evt.metaKey || evt.altKey) {
          return;
        }
        if (key === 'Escape') {
          evt.preventDefault();
          this._cancelForm();
          return;
        }
        if (key === 'Enter') {
          evt.preventDefault();
          this._submitForm();
          return;
        }
        if (key === 'Backspace') {
          evt.preventDefault();
          this._backspaceField();
          return;
        }
        if (key.length === 1) {
          evt.preventDefault();
          this._appendToField(key);
        }
        return;
      }

      if (evt.ctrlKey || evt.metaKey || evt.altKey) {
        return;
      }

      var toggleKey = (this.data.toggleKey || 'm').toLowerCase();
      if (toggleKey && key.toLowerCase() === toggleKey) {
        evt.preventDefault();
        this.toggle();
        return;
      }

      if (this.isOpen && key === 'Escape') {
        evt.preventDefault();
        this.close();
        return;
      }

      if (this.isOpen) {
        if (key === 'ArrowDown') {
          evt.preventDefault();
          this._scrollBy(SCROLL_KEY_STEP);
          return;
        }
        if (key === 'ArrowUp') {
          evt.preventDefault();
          this._scrollBy(-SCROLL_KEY_STEP);
          return;
        }
        if (key === 'PageDown') {
          evt.preventDefault();
          this._scrollBy(Math.floor(CONTENT_HEIGHT * 0.85));
          return;
        }
        if (key === 'PageUp') {
          evt.preventDefault();
          this._scrollBy(-Math.floor(CONTENT_HEIGHT * 0.85));
          return;
        }
        if (key === 'Home') {
          evt.preventDefault();
          this._scrollTo(0);
          return;
        }
        if (key === 'End') {
          evt.preventDefault();
          this._scrollTo(this._maxScrollY);
          return;
        }
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          var panels = this.getPanels();
          if (panels.length > 1) {
            var curIdx = -1;
            for (var pi = 0; pi < panels.length; pi++) {
              if (panels[pi].id === this._activePanelId) {
                curIdx = pi;
                break;
              }
            }
            var step = key === 'ArrowRight' ? 1 : -1;
            var nextIdx = Math.max(0, Math.min(panels.length - 1, curIdx + step));
            if (nextIdx !== curIdx && nextIdx >= 0) {
              evt.preventDefault();
              this.selectPanel(panels[nextIdx].id);
            }
          }
        }
      }
    },

    _onPaste: function (evt) {
      if (!this.isOpen || this._activePanelId !== 'saved-sites' ||
          (this._mode !== 'add')) {
        return;
      }
      if (isEditableDomElement(evt.target)) {
        return;
      }
      var text = evt.clipboardData && typeof evt.clipboardData.getData === 'function'
        ? evt.clipboardData.getData('text')
        : '';
      if (!text) {
        return;
      }
      evt.preventDefault();
      this._appendToField(text.replace(/[\r\n]+/g, ' ').trim());
    },

    // -------------------------------------------------------------------------
    // UI Actions & State Transitions
    // -------------------------------------------------------------------------

    _regionAtUv: function (target, uv) {
      if (!uv) {
        return null;
      }
      var w = target === 'main' ? MAIN_CANVAS_W : KB_CANVAS_W;
      var h = target === 'main' ? MAIN_CANVAS_H : KB_CANVAS_H;
      var pt = uvToCanvasPoint(uv, w, h);
      return hitTestRegions(this._regions[target], pt.x, pt.y);
    },

    _setHover: function (target, regionId) {
      if (this._hoveredRegion[target] === regionId) {
        return;
      }
      this._hoveredRegion[target] = regionId;
      if (target === 'main') {
        this._dirtyMain = true;
      } else {
        this._dirtyKeyboard = true;
      }
    },

    _activateAtUv: function (target, uv, source) {
      var region = this._regionAtUv(target, uv);
      if (!region) {
        return false;
      }
      var now = Date.now();
      if (this._lastActivation.regionId === region.id &&
          this._lastActivation.source !== source &&
          now - this._lastActivation.time < CLICK_DEDUPE_MS) {
        return false;
      }
      this._lastActivation = { time: now, regionId: region.id, source: source };
      this._handleRegionAction(region);
      return true;
    },

    _handleRegionAction: function (region) {
      var action = region.action;
      var payload = region.payload;

      if (action === 'close') {
        this.close();
        return;
      }
      if (action === 'select-panel') {
        this.selectPanel(payload);
        return;
      }
      if (action === 'tabs-prev') {
        this._shiftTabs(-1);
        return;
      }
      if (action === 'tabs-next') {
        this._shiftTabs(1);
        return;
      }
      if (action === 'save-current') {
        this._confirmForgetId = null;
        this.addCurrentPage();
        return;
      }
      if (action === 'open-add') {
        this._confirmForgetId = null;
        this._mode = 'add';
        this._scrollY = 0;
        this._maxScrollY = 0;
        this._formUrl = '';
        this._formError = '';
        this._focusedField = 'url';
        this._keyboardVisible = true;
        this._syncKeyboardVisibility();
        this._syncLayoutForMode();
        this._updateHitTargets();
        this._markDirty(true, true);
        this._renderMain();
        this._renderKeyboard();
        return;
      }
      if (action === 'place-portal') {
        this._confirmForgetId = null;
        this.placePortal(payload);
        return;
      }
      if (action === 'forget-site') {
        if (this._confirmForgetId === payload) {
          var targetSite = this._findSite(payload);
          this.removeSite(payload);
          if (targetSite) {
            this._setStatus('Forgot ' + targetSite.title, 'info');
          }
          this._markDirty(true, false);
          this._renderMain();
        } else {
          this._confirmForgetId = payload;
          this._markDirty(true, false);
          this._renderMain();
        }
        return;
      }

      if (action === 'focus-field') {
        this._focusedField = payload;
        this._markDirty(true, false);
        this._renderMain();
        return;
      }
      if (action === 'toggle-keyboard') {
        this._keyboardVisible = !this._keyboardVisible;
        this._syncKeyboardVisibility();
        this._applyResponsiveFit();
        this._updateHitTargets();
        this._markDirty(true, true);
        this._renderMain();
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
        return;
      }
      if (action === 'form-save') {
        this._submitForm();
        return;
      }
      if (action === 'form-cancel') {
        this._cancelForm();
        return;
      }
      if (action === 'kb-char') {
        this._appendToField(payload);
        return;
      }
      if (action === 'kb-backspace') {
        this._backspaceField();
        return;
      }
      if (action === 'kb-clear') {
        if (this._focusedField === 'url') {
          this._formUrl = '';
        }
        this._formError = '';
        this._markDirty(true, false);
        this._renderMain();
        return;
      }
      if (action === 'kb-shift') {
        this._kbShift = !this._kbShift;
        this._markDirty(false, true);
        this._renderKeyboard();
        return;
      }
      if (action === 'kb-submit') {
        this._submitForm();
        return;
      }

      if (action === 'custom-button') {
        if (payload && typeof payload.onClick === 'function') {
          payload.onClick(this);
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-toggle') {
        if (payload) {
          var nextVal = !Boolean(payload.value);
          payload.value = nextVal;
          if (typeof payload.onChange === 'function') {
            payload.onChange(nextVal, this);
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-link-place') {
        if (payload && payload.url) {
          this.placePortal({ url: payload.url, title: payload.label });
        }
        return;
      }
      if (action === 'custom-link-save') {
        if (payload && payload.url) {
          var saved = this.addSite(payload.url, payload.label);
          if (saved) {
            this._setStatus('Saved ' + saved.title, 'success');
          } else {
            this._setStatus('Only https:// destinations can be saved.', 'error');
          }
          this._markDirty(true, false);
          this._renderMain();
        }
      }
    },

    _appendToField: function (text) {
      if (!text) {
        return;
      }
      if (this._focusedField === 'url') {
        if (this._formUrl.length + text.length <= MAX_URL_LENGTH) {
          this._formUrl += text;
        }
      }
      if (this._kbShift) {
        this._kbShift = false;
        this._dirtyKeyboard = true;
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
      this._formError = '';
      this._markDirty(true, false);
      this._renderMain();
    },

    _backspaceField: function () {
      if (this._focusedField === 'url') {
        this._formUrl = this._formUrl.slice(0, -1);
      }
      this._formError = '';
      this._markDirty(true, false);
      this._renderMain();
    },

    _cancelForm: function () {
      this._mode = 'list';
      this._formError = '';
      this._syncKeyboardVisibility();
      this._applyResponsiveFit();
      this._updateHitTargets();
      this._markDirty(true, false);
      this._renderMain();
    },

    _submitForm: function () {
      if (this._mode === 'add') {
        var check = normalizeHttpsUrl(this._formUrl, true);
        if (!check.ok) {
          this._formError = check.error;
          this._markDirty(true, false);
          this._renderMain();
          return;
        }
        var existing = this._findSiteByUrl(check.url);
        if (existing) {
          this._setStatus('Already saved: ' + existing.title, 'info');
          this._cancelForm();
          return;
        }
        var added = this.addSite(check.url, check.defaultTitle);
        if (added) {
          this._setStatus('Saved ' + added.title, 'success');
        }
        this._cancelForm();
        return;
      }

    },

    // -------------------------------------------------------------------------
    // Data helpers
    // -------------------------------------------------------------------------

    _ensureValidActivePanel: function () {
      var panels = this.getPanels();
      for (var i = 0; i < panels.length; i++) {
        if (panels[i].id === this._activePanelId) {
          return;
        }
      }
      this._activePanelId = 'saved-sites';
      this._mode = 'list';
    },

    _findSiteByUrl: function (normalizedUrl) {
      for (var i = 0; i < this._sites.length; i++) {
        if (this._sites[i].url === normalizedUrl) {
          return this._sites[i];
        }
      }
      return null;
    },

    _findSiteIndex: function (idOrUrl) {
      if (typeof idOrUrl !== 'string' || !idOrUrl) {
        return -1;
      }
      for (var i = 0; i < this._sites.length; i++) {
        if (this._sites[i].id === idOrUrl || this._sites[i].url === idOrUrl) {
          return i;
        }
      }
      var check = normalizeHttpsUrl(idOrUrl, false);
      if (check.ok) {
        for (var j = 0; j < this._sites.length; j++) {
          if (this._sites[j].url === check.url) {
            return j;
          }
        }
      }
      return -1;
    },

    _findSite: function (idOrUrl) {
      var idx = this._findSiteIndex(idOrUrl);
      return idx >= 0 ? this._sites[idx] : null;
    },

    _persistSites: function () {
      this._storage.writeJson(this.data.storageKey, this._sites);
      this.storageAvailable = this._storage.isAvailable();
    },

    _ensureActiveTabVisible: function () {
      var panels = this.getPanels();
      var activeIdx = -1;
      for (var i = 0; i < panels.length; i++) {
        if (panels[i].id === this._activePanelId) {
          activeIdx = i;
          break;
        }
      }
      this._tabOffset = clampTabOffset(this._tabOffset, panels.length, MAX_VISIBLE_TABS, activeIdx, true);
    },

    _shiftTabs: function (delta) {
      var panels = this.getPanels();
      var next = clampTabOffset(this._tabOffset + delta, panels.length, MAX_VISIBLE_TABS, -1, false);
      if (next === this._tabOffset) {
        return;
      }
      this._tabOffset = next;
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _scrollBy: function (deltaPx) {
      if (typeof deltaPx !== 'number' || !isFinite(deltaPx) || deltaPx === 0) {
        return;
      }
      this._scrollTo(this._scrollY + deltaPx);
    },

    _scrollTo: function (nextY) {
      var clamped = Math.max(0, Math.min(this._maxScrollY, nextY));
      if (Math.abs(clamped - this._scrollY) < 0.01) {
        return;
      }
      this._scrollY = clamped;
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _beginContentClip: function (ctx) {
      this._activeClipRect = { top: CONTENT_TOP, bottom: CONTENT_BOTTOM };
      if (typeof ctx.save === 'function') {
        ctx.save();
      }
      if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
        ctx.beginPath();
        ctx.rect(CONTENT_LEFT, CONTENT_TOP, CONTENT_WIDTH, CONTENT_HEIGHT);
        ctx.clip();
      }
    },

    _endContentClip: function (ctx) {
      this._activeClipRect = null;
      if (typeof ctx.restore === 'function') {
        ctx.restore();
      }
    },

    _setStatus: function (msg, tone) {
      this._statusMessage = msg || '';
      this._statusTone = tone || 'info';
    },

    _markDirty: function (main, keyboard) {
      if (main) {
        this._dirtyMain = true;
      }
      if (keyboard) {
        this._dirtyKeyboard = true;
      }
    },

    _emitSceneEvent: function (name, detail) {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') {
        return;
      }
      var CustomEventCtor = global.CustomEvent;
      var evt;
      if (typeof CustomEventCtor === 'function') {
        evt = new CustomEventCtor(name, { bubbles: true, detail: detail });
      } else {
        evt = { type: name, bubbles: true, detail: detail };
      }
      this.el.dispatchEvent(evt);
    },

    // -------------------------------------------------------------------------
    // Canvas rendering: Main Panel
    // -------------------------------------------------------------------------

    _addRegion: function (target, region) {
      var clipped = target === 'main' && this._activeClipRect
        ? clipRegionToRect(region, this._activeClipRect)
        : region;
      if (clipped) {
        this._regions[target].push(clipped);
      }
    },

    _drawButton: function (ctx, target, opts) {
      var hovered = this._hoveredRegion[target] === opts.id && !opts.disabled;
      var fill = opts.fill || COLORS.secondary;
      var hoverFill = opts.hoverFill || COLORS.secondaryHover;
      var textColor = opts.textColor || COLORS.text;
      var stroke = opts.stroke || null;

      if (opts.variant === 'primary') {
        fill = COLORS.accent;
        hoverFill = COLORS.accentHover;
      } else if (opts.variant === 'danger') {
        fill = COLORS.danger;
        hoverFill = COLORS.dangerHover;
      } else if (opts.variant === 'ghost') {
        fill = 'rgba(30, 41, 59, 0.72)';
        hoverFill = '#334155';
        stroke = COLORS.cardBorder;
      } else if (opts.variant === 'active') {
        fill = COLORS.accent;
        hoverFill = COLORS.accentHover;
      }

      if (opts.disabled) {
        fill = 'rgba(15, 23, 42, 0.42)';
        textColor = 'rgba(100, 116, 139, 0.45)';
        stroke = 'rgba(148, 163, 184, 0.12)';
      }

      fillRoundRect(
        ctx,
        opts.x,
        opts.y,
        opts.w,
        opts.h,
        opts.radius || 12,
        hovered ? hoverFill : fill,
        hovered ? '#7dd3fc' : stroke,
        hovered ? 2 : 1.5
      );

      ctx.fillStyle = textColor;
      ctx.font = (opts.fontWeight || '600') + ' ' + (opts.fontSize || 22) + 'px ' + (opts.fontFamily || FONT_SANS);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var label = truncateText(ctx, opts.label, opts.w - 18);
      ctx.fillText(label, opts.x + opts.w / 2, opts.y + opts.h / 2 + 1);

      if (opts.action) {
        this._addRegion(target, {
          id: opts.id,
          x: opts.x,
          y: opts.y,
          w: opts.w,
          h: opts.h,
          action: opts.action,
          payload: opts.payload,
          disabled: Boolean(opts.disabled)
        });
      }
    },

    _renderMain: function () {
      this._dirtyMain = false;
      var ctx = this._mainCtx;
      if (!ctx) {
        return;
      }
      this._regions.main = [];

      ctx.clearRect(0, 0, MAIN_CANVAS_W, MAIN_CANVAS_H);

      fillRoundRect(ctx, 2, 2, MAIN_CANVAS_W - 4, MAIN_CANVAS_H - 4, 28, COLORS.bg, COLORS.panelBorder, 2.5);

      this._renderHeader(ctx);

      ctx.strokeStyle = COLORS.divider;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(24, 88);
      ctx.lineTo(MAIN_CANVAS_W - 24, 88);
      ctx.stroke();

      if (this._activePanelId === 'saved-sites') {
        if (this._mode === 'list') {
          this._renderSavedSitesList(ctx);
        } else {
          this._renderSiteForm(ctx);
        }
      } else {
        this._renderCustomPanel(ctx);
      }

      if (this._mainMeshBundle && this._mainMeshBundle.texture) {
        this._mainMeshBundle.texture.needsUpdate = true;
      }
    },

    _renderHeader: function (ctx) {
      var panels = this.getPanels();
      var overflow = panels.length > MAX_VISIBLE_TABS;
      var maxOffset = Math.max(0, panels.length - MAX_VISIBLE_TABS);
      this._tabOffset = clampTabOffset(this._tabOffset, panels.length, MAX_VISIBLE_TABS, -1, false);

      var start = overflow ? this._tabOffset : 0;
      var visibleCount = overflow ? MAX_VISIBLE_TABS : panels.length;
      var end = Math.min(start + visibleCount, panels.length);

      var tabX = overflow ? 80 : 26;
      var tabGap = overflow ? 8 : 10;
      var stripRight = overflow ? 874 : 928;
      var available = stripRight - tabX;
      var tabW = Math.min(200, Math.floor((available + tabGap) / Math.max(1, end - start)) - tabGap);

      if (overflow) {
        var atStart = this._tabOffset <= 0;
        var atEnd = this._tabOffset >= maxOffset;
        this._drawButton(ctx, 'main', {
          id: 'btn-tabs-prev',
          x: 26,
          y: 20,
          w: 46,
          h: 48,
          radius: 12,
          label: '<',
          fontSize: 24,
          fontWeight: '700',
          variant: 'ghost',
          stroke: atStart ? null : 'rgba(148, 163, 184, 0.45)',
          disabled: atStart,
          action: 'tabs-prev'
        });
        this._drawButton(ctx, 'main', {
          id: 'btn-tabs-next',
          x: 882,
          y: 20,
          w: 46,
          h: 48,
          radius: 12,
          label: '>',
          fontSize: 24,
          fontWeight: '700',
          variant: 'ghost',
          stroke: atEnd ? null : 'rgba(148, 163, 184, 0.45)',
          disabled: atEnd,
          action: 'tabs-next'
        });
      }

      for (var i = start; i < end; i++) {
        var panel = panels[i];
        var isActive = panel.id === this._activePanelId;
        this._drawButton(ctx, 'main', {
          id: 'tab-' + panel.id,
          x: tabX,
          y: 20,
          w: tabW,
          h: 48,
          radius: 12,
          label: panel.title,
          fontSize: overflow ? 20 : 21,
          variant: isActive ? 'active' : 'ghost',
          action: 'select-panel',
          payload: panel.id
        });
        tabX += tabW + tabGap;
      }

      this._drawButton(ctx, 'main', {
        id: 'btn-close',
        x: 940,
        y: 20,
        w: 56,
        h: 48,
        radius: 12,
        label: 'X',
        fontSize: 22,
        variant: 'ghost',
        action: 'close'
      });
    },

    _renderSavedSitesList: function (ctx) {
      var topPad = 14;
      var actionH = 52;
      var bannerText = (this._statusTone === 'error' || this._statusTone === 'warn') ? this._statusMessage : '';
      var bannerTone = this._statusTone;
      if (!bannerText && !this.storageAvailable) {
        bannerText = 'Session only - storage unavailable.';
        bannerTone = 'warn';
      }

      var listOffset = topPad + actionH + 16;
      if (bannerText) {
        listOffset += 46;
      }

      var cardH = 104;
      var cardGap = 12;
      var bottomPad = 16;
      var totalContentH = this._sites.length === 0
        ? (listOffset + 140)
        : (listOffset + this._sites.length * cardH + Math.max(0, this._sites.length - 1) * cardGap + bottomPad);

      this._maxScrollY = Math.max(0, totalContentH - CONTENT_HEIGHT);
      if (this._scrollY > this._maxScrollY) {
        this._scrollY = this._maxScrollY;
      }
      if (this._scrollY < 0) {
        this._scrollY = 0;
      }

      this._beginContentClip(ctx);

      var actionY = CONTENT_TOP + topPad - this._scrollY;
      if (actionY + actionH > CONTENT_TOP && actionY < CONTENT_BOTTOM) {
        this._drawButton(ctx, 'main', {
          id: 'btn-save-current',
          x: 28,
          y: actionY,
          w: 248,
          h: actionH,
          label: '+ Save this site',
          fontSize: 21,
          variant: 'primary',
          action: 'save-current'
        });

        this._drawButton(ctx, 'main', {
          id: 'btn-open-add',
          x: 290,
          y: actionY,
          w: 186,
          h: actionH,
          label: '+ Add URL',
          fontSize: 21,
          variant: 'secondary',
          action: 'open-add'
        });
      }

      if (bannerText) {
        var bannerY = CONTENT_TOP + topPad + actionH + 12 - this._scrollY;
        if (bannerY + 38 > CONTENT_TOP && bannerY < CONTENT_BOTTOM) {
          var bFill = bannerTone === 'error' ? COLORS.dangerSoft : COLORS.warnSoft;
          var bColor = bannerTone === 'error' ? COLORS.dangerText : COLORS.warnText;
          fillRoundRect(ctx, 28, bannerY, 968, 38, 10, bFill);
          ctx.fillStyle = bColor;
          ctx.font = '500 19px ' + FONT_SANS;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, bannerText, 936), 44, bannerY + 19);
        }
      }

      if (this._sites.length === 0) {
        var emptyY = CONTENT_TOP + listOffset - this._scrollY;
        fillRoundRect(ctx, 28, emptyY, 968, 124, 16, COLORS.card, COLORS.cardBorder, 1.5);
        ctx.fillStyle = COLORS.muted;
        ctx.font = '600 24px ' + FONT_SANS;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No saved sites', MAIN_CANVAS_W / 2, emptyY + 62);
        this._endContentClip(ctx);
        return;
      }

      for (var i = 0; i < this._sites.length; i++) {
        var site = this._sites[i];
        var y = CONTENT_TOP + listOffset + i * (cardH + cardGap) - this._scrollY;
        if (y + cardH <= CONTENT_TOP || y >= CONTENT_BOTTOM) {
          continue;
        }

        fillRoundRect(ctx, 28, y, 968, cardH, 16, COLORS.card, COLORS.cardBorder, 1.5);

        ctx.fillStyle = COLORS.text;
        ctx.font = '700 26px ' + FONT_SANS;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, site.title, 600), 48, y + 35);

        ctx.fillStyle = COLORS.muted;
        ctx.font = '500 20px ' + FONT_MONO;
        ctx.fillText(truncateText(ctx, formatDisplayUrl(site), 600), 48, y + 72);

        if (this.el.components['aw-portals']) this._drawButton(ctx, 'main', {
          id: 'place-' + site.id,
          x: 662,
          y: y + 23,
          w: 186,
          h: 58,
          label: 'Place portal',
          fontSize: 21,
          variant: 'primary',
          action: 'place-portal',
          payload: site.id
        });

        var confirming = this._confirmForgetId === site.id;
        this._drawButton(ctx, 'main', {
          id: 'forget-' + site.id,
          x: 864,
          y: y + 23,
          w: 116,
          h: 58,
          label: confirming ? 'Confirm?' : 'Forget',
          fontSize: 20,
          variant: confirming ? 'danger' : 'ghost',
          textColor: confirming ? COLORS.text : COLORS.dangerText,
          action: 'forget-site',
          payload: site.id
        });
      }

      this._endContentClip(ctx);
    },

    _renderSiteForm: function (ctx) {
      this._maxScrollY = 0;
      this._scrollY = 0;
      this._beginContentClip(ctx);

      ctx.fillStyle = COLORS.text;
      ctx.font = '700 28px ' + FONT_SANS;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add site', 28, 126);

      var y = 166;
      {
        this._renderInputBox(ctx, {
          id: 'field-url',
          label: 'Destination URL (https://)',
          value: this._formUrl,
          placeholder: 'https://greenhouse.arteeh.com/',
          focused: this._focusedField === 'url',
          x: 28,
          y: y,
          w: 968,
          h: 66,
          field: 'url',
          mono: true
        });
        y += 116;
      }
      var nextY = y;
      if (this._formError) {
        fillRoundRect(ctx, 28, nextY - 6, 968, 42, 10, COLORS.dangerSoft);
        ctx.fillStyle = COLORS.dangerText;
        ctx.font = '500 20px ' + FONT_SANS;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, this._formError, 936), 44, nextY + 15);
        nextY += 54;
      }

      this._drawButton(ctx, 'main', {
        id: 'btn-form-save',
        x: 28,
        y: nextY,
        w: 186,
        h: 58,
        label: 'Save site',
        fontSize: 22,
        variant: 'primary',
        action: 'form-save'
      });

      this._drawButton(ctx, 'main', {
        id: 'btn-form-cancel',
        x: 230,
        y: nextY,
        w: 154,
        h: 58,
        label: 'Cancel',
        fontSize: 22,
        variant: 'secondary',
        action: 'form-cancel'
      });

      this._drawButton(ctx, 'main', {
        id: 'btn-toggle-kb',
        x: 400,
        y: nextY,
        w: 236,
        h: 58,
        label: this._keyboardVisible ? 'Hide keyboard' : 'Show keyboard',
        fontSize: 20,
        variant: 'ghost',
        action: 'toggle-keyboard'
      });

      this._endContentClip(ctx);
    },

    _renderInputBox: function (ctx, opts) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = '600 19px ' + FONT_SANS;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.label, opts.x, opts.y);

      var boxY = opts.y + 20;
      var hovered = this._hoveredRegion.main === opts.id;
      var border = opts.focused ? COLORS.inputFocus : (hovered ? '#64748b' : COLORS.cardBorder);
      fillRoundRect(ctx, opts.x, boxY, opts.w, opts.h, 14, COLORS.inputBg, border, opts.focused ? 2.5 : 1.5);

      var hasValue = Boolean(opts.value);
      var display = hasValue ? opts.value : opts.placeholder;
      ctx.fillStyle = hasValue ? COLORS.text : COLORS.dim;
      ctx.font = '500 24px ' + (opts.mono ? FONT_MONO : FONT_SANS);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      var maxTextW = opts.w - 36;
      var shown = display;
      if (hasValue && measureTextWidth(ctx, shown + '|') > maxTextW) {
        var cut = shown.length;
        while (cut > 1 && measureTextWidth(ctx, '...' + shown.slice(shown.length - cut) + '|') > maxTextW) {
          cut--;
        }
        shown = '...' + shown.slice(shown.length - cut);
      }
      if (opts.focused) {
        shown = hasValue ? shown + '|' : '|';
        if (!hasValue) {
          ctx.fillStyle = COLORS.inputFocus;
        }
      }
      ctx.fillText(shown, opts.x + 18, boxY + opts.h / 2 + 1);

      this._addRegion('main', {
        id: opts.id,
        x: opts.x,
        y: boxY,
        w: opts.w,
        h: opts.h,
        action: 'focus-field',
        payload: opts.field
      });
    },

    _renderCustomPanel: function (ctx) {
      var panel = null;
      for (var i = 0; i < this._customPanels.length; i++) {
        if (this._customPanels[i].id === this._activePanelId) {
          panel = this._customPanels[i];
          break;
        }
      }
      if (!panel) {
        this._maxScrollY = 0;
        this._scrollY = 0;
        return;
      }

      var rawItems = panel.getItems ? panel.getItems(this) : panel.items;
      if (!Array.isArray(rawItems)) {
        rawItems = [];
      }

      var titleLower = String(panel.title || '').trim().toLowerCase();
      var rows = [];
      var cursorY = 14;
      for (var idx = 0; idx < rawItems.length; idx++) {
        var raw = rawItems[idx];
        if (!raw || typeof raw !== 'object') {
          continue;
        }
        var itemType = raw.type || 'text';
        // Skip a redundant leading heading that repeats the active tab title.
        if (rows.length === 0 && itemType === 'heading') {
          var headingText = String(raw.text || raw.label || '').trim().toLowerCase();
          if (headingText && headingText === titleLower) {
            continue;
          }
        }
        var rowH = 68;
        var gap = 10;
        if (itemType === 'heading') {
          rowH = 42;
          gap = 8;
        } else if (itemType === 'text') {
          rowH = 62;
        } else if (itemType === 'button') {
          rowH = 62;
        } else if (itemType === 'link') {
          rowH = 74;
        }
        rows.push({ index: idx, item: raw, type: itemType, offsetY: cursorY, h: rowH });
        cursorY += rowH + gap;
      }

      var totalContentH = rows.length > 0 ? (cursorY - 10 + 16) : 0;
      this._maxScrollY = Math.max(0, totalContentH - CONTENT_HEIGHT);
      if (this._scrollY > this._maxScrollY) {
        this._scrollY = this._maxScrollY;
      }
      if (this._scrollY < 0) {
        this._scrollY = 0;
      }

      this._beginContentClip(ctx);

      for (var r = 0; r < rows.length; r++) {
        var entry = rows[r];
        var item = entry.item;
        var j = entry.index;
        var type = entry.type;
        var rowH = entry.h;
        var rowY = CONTENT_TOP + entry.offsetY - this._scrollY;

        if (rowY + rowH <= CONTENT_TOP || rowY >= CONTENT_BOTTOM) {
          continue;
        }

        if (type === 'heading') {
          ctx.fillStyle = '#7dd3fc';
          ctx.font = '700 22px ' + FONT_SANS;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.text || item.label || '', 960), 28, rowY + rowH / 2);
        } else if (type === 'text') {
          fillRoundRect(ctx, 28, rowY, 968, rowH, 14, COLORS.card, COLORS.cardBorder, 1.5);
          ctx.fillStyle = COLORS.muted;
          ctx.font = '400 21px ' + FONT_SANS;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.text || item.label || '', 928), 48, rowY + rowH / 2);
        } else if (type === 'button') {
          this._drawButton(ctx, 'main', {
            id: 'custom-btn-' + (item.id || j),
            x: 28,
            y: rowY + 2,
            w: 968,
            h: 58,
            label: item.label || 'Action',
            fontSize: 22,
            variant: item.primary ? 'primary' : 'secondary',
            disabled: Boolean(item.disabled),
            action: 'custom-button',
            payload: item
          });
        } else if (type === 'toggle') {
          fillRoundRect(ctx, 28, rowY, 968, rowH, 14, COLORS.card, COLORS.cardBorder, 1.5);
          ctx.fillStyle = COLORS.text;
          ctx.font = '600 22px ' + FONT_SANS;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.label || 'Setting', 740), 48, rowY + rowH / 2);

          this._drawButton(ctx, 'main', {
            id: 'custom-toggle-' + (item.id || j),
            x: 840,
            y: rowY + 9,
            w: 136,
            h: 50,
            label: item.value ? 'On' : 'Off',
            fontSize: 21,
            variant: item.value ? 'active' : 'ghost',
            action: 'custom-toggle',
            payload: item
          });
        } else if (type === 'link') {
          fillRoundRect(ctx, 28, rowY, 968, rowH, 14, COLORS.card, COLORS.cardBorder, 1.5);
          ctx.fillStyle = COLORS.text;
          ctx.font = '600 22px ' + FONT_SANS;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.label || item.url || 'Link', 560), 48, rowY + 25);

          ctx.fillStyle = COLORS.muted;
          ctx.font = '500 17px ' + FONT_MONO;
          ctx.fillText(truncateText(ctx, item.url || '', 560), 48, rowY + 53);

          if (this.el.components['aw-portals']) this._drawButton(ctx, 'main', {
            id: 'custom-link-place-' + (item.id || j),
            x: 650,
            y: rowY + 12,
            w: 178,
            h: 50,
            label: 'Place portal',
            fontSize: 20,
            variant: 'primary',
            action: 'custom-link-place',
            payload: item
          });

          this._drawButton(ctx, 'main', {
            id: 'custom-link-save-' + (item.id || j),
            x: 840,
            y: rowY + 12,
            w: 136,
            h: 50,
            label: 'Save',
            fontSize: 20,
            variant: 'secondary',
            action: 'custom-link-save',
            payload: item
          });
        }
      }

      this._endContentClip(ctx);
    },

    // -------------------------------------------------------------------------
    // Canvas rendering: Virtual XR Keyboard
    // -------------------------------------------------------------------------

    _renderKeyboard: function () {
      this._dirtyKeyboard = false;
      var ctx = this._kbCtx;
      if (!ctx) {
        return;
      }
      this._regions.keyboard = [];
      ctx.clearRect(0, 0, KB_CANVAS_W, KB_CANVAS_H);

      fillRoundRect(ctx, 2, 2, KB_CANVAS_W - 4, KB_CANVAS_H - 4, 24, COLORS.bg, COLORS.panelBorder, 2.5);

      var padX = 18;
      var padY = 16;
      var rowGap = 10;
      var keyGap = 8;
      var rowCount = KEYBOARD_ROWS.length;
      var rowH = Math.floor((KB_CANVAS_H - padY * 2 - rowGap * (rowCount - 1)) / rowCount);
      var innerW = KB_CANVAS_W - padX * 2;

      for (var r = 0; r < rowCount; r++) {
        var row = KEYBOARD_ROWS[r];
        var totalUnits = 0;
        for (var k = 0; k < row.length; k++) {
          totalUnits += row[k].w || 1;
        }
        var availW = innerW - keyGap * (row.length - 1);
        var x = padX;
        var y = padY + r * (rowH + rowGap);

        for (var j = 0; j < row.length; j++) {
          var key = row[j];
          var unitW = (key.w || 1) / totalUnits;
          var keyW = Math.floor(availW * unitW);
          if (j === row.length - 1) {
            keyW = padX + innerW - x;
          }

          var isShiftKey = key.action === 'shift';
          var label = key.alpha && this._kbShift ? key.label.toUpperCase() : key.label;
          var charVal = key.alpha && this._kbShift ? key.value.toUpperCase() : key.value;

          var action = 'kb-char';
          var payload = charVal;
          if (key.action === 'backspace') {
            action = 'kb-backspace';
            payload = null;
          } else if (key.action === 'clear') {
            action = 'kb-clear';
            payload = null;
          } else if (key.action === 'shift') {
            action = 'kb-shift';
            payload = null;
          } else if (key.action === 'submit') {
            action = 'kb-submit';
            payload = null;
          }

          var variant = 'secondary';
          if (key.primary || (isShiftKey && this._kbShift)) {
            variant = 'primary';
          } else if (key.special) {
            variant = 'ghost';
          }

          this._drawButton(ctx, 'keyboard', {
            id: 'kb-' + r + '-' + j,
            x: x,
            y: y,
            w: keyW,
            h: rowH,
            radius: 10,
            label: label,
            fontSize: label.length > 3 ? 20 : 25,
            fontWeight: '600',
            variant: variant,
            fill: key.special ? COLORS.keySpecial : COLORS.keyBg,
            hoverFill: key.special ? COLORS.keySpecialHover : COLORS.keyHover,
            stroke: COLORS.cardBorder,
            action: action,
            payload: payload
          });

          x += keyW + keyGap;
        }
      }

      if (this._kbMeshBundle && this._kbMeshBundle.texture) {
        this._kbMeshBundle.texture.needsUpdate = true;
      }
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
