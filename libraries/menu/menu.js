(function (global) {
  'use strict';

  const MAIN_CANVAS_W = 1024;
  const MAIN_CANVAS_H = 700;
  const KB_CANVAS_W = 1024;
  const KB_CANVAS_H = 380;
  const CANVAS_DPR = 2;
  const MAX_VISIBLE_TABS = 5;
  const VR_HINT_CANVAS_W = 256;
  const VR_HINT_CANVAS_H = 96;
  const VR_HINT_WORLD_W = 0.12;
  const VR_HINT_WORLD_H = 0.045;
  const VR_CONTROLLER_COMPONENTS = [
    'laser-controls',
    'hand-controls',
    'meta-touch-controls',
    'oculus-touch-controls',
    'pico-controls',
    'valve-index-controls',
    'windows-motion-controls',
    'hp-mixed-reality-controls',
    'vive-controls',
    'tracked-controls',
    'tracked-controls-webxr'
  ];

  const CORE_EXPRESSION_PRESETS = [
    { name: 'happy', label: 'Happy' },
    { name: 'relaxed', label: 'Relaxed' },
    { name: 'surprised', label: 'Surprised' },
    { name: 'angry', label: 'Angry' },
    { name: 'sad', label: 'Sad' }
  ];

  const MAX_CUSTOM_EXPRESSIONS = 6;

  function formatExpressionLabel(name) {
    if (typeof name !== 'string') return '';
    const spaced = name
      .replace(/[_-]+/g, ' ')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .trim();
    if (!spaced) return '';
    const titled = spaced.charAt(0).toUpperCase() + spaced.slice(1);
    return titled.length > 16 ? titled.slice(0, 15) + '…' : titled;
  }

  function pushButtonRows(items, buttons, rowSize) {
    for (let i = 0; i < buttons.length; i += rowSize) {
      items.push({
        type: 'button-row',
        buttons: buttons.slice(i, i + rowSize)
      });
    }
  }

  const CONTENT_LEFT = 16;
  const CONTENT_TOP = 90;
  const CONTENT_WIDTH = MAIN_CANVAS_W - 32;
  const CONTENT_BOTTOM = MAIN_CANVAS_H - 16;
  const CONTENT_HEIGHT = CONTENT_BOTTOM - CONTENT_TOP;
  const MAX_URL_LENGTH = 2048;
  const MAX_TITLE_LENGTH = 80;
  const DEFAULT_MAX_INPUT_LENGTH = 512;
  const POINTER_TAP_SLOP_PX = 14;
  const XR_DRAG_SLOP_PX = 18;
  const SCROLL_KEY_STEP = 90;
  const SCROLL_WHEEL_LINE_PX = 32;
  const CLICK_DEDUPE_MS = 45;
  const KB_GAP_M = 0.035;
  const DEFAULT_EXTENSION_URL = 'https://github.com/arteeh/a-worlds/releases';
  const MAX_CACHED_IMAGES = 24;
  const PROFILE_BANNER_H = 128;
  const PROFILE_AVATAR_D = 80;

  const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  const DEFAULT_THEME = {
    colors: {
      bg: 'rgba(13, 19, 32, 0.96)',
      backPlane: '#0d1320',
      panelBorder: 'rgba(148, 163, 184, 0.34)',
      surface: '#162033',
      surfaceHover: '#1f2d45',
      surfaceElevated: '#263349',
      surfaceBorder: 'rgba(148, 163, 184, 0.22)',
      inputBg: '#0b111e',
      inputBorder: 'rgba(148, 163, 184, 0.26)',
      inputHover: '#64748b',
      inputFocus: '#38bdf8',
      text: '#f8fafc',
      muted: '#cbd5e1',
      dim: '#64748b',
      accent: '#0284c7',
      accentHover: '#0ea5e9',
      accentText: '#7dd3fc',
      accentSoft: 'rgba(14, 165, 233, 0.16)',
      accentBorder: 'rgba(56, 189, 248, 0.42)',
      secondary: '#263349',
      secondaryHover: '#334461',
      ghostBg: 'rgba(22, 32, 51, 0.72)',
      ghostHover: '#263349',
      danger: '#b91c1c',
      dangerHover: '#dc2626',
      dangerSoft: 'rgba(239, 68, 68, 0.16)',
      dangerBorder: 'rgba(248, 113, 113, 0.36)',
      dangerText: '#fca5a5',
      success: '#16a34a',
      successSoft: 'rgba(34, 197, 94, 0.16)',
      successBorder: 'rgba(74, 222, 128, 0.36)',
      successText: '#86efac',
      warn: '#d97706',
      warnSoft: 'rgba(245, 158, 11, 0.16)',
      warnBorder: 'rgba(251, 191, 36, 0.36)',
      warnText: '#fcd34d',
      infoSoft: 'rgba(14, 165, 233, 0.14)',
      infoBorder: 'rgba(56, 189, 248, 0.34)',
      infoText: '#bae6fd',
      divider: 'rgba(148, 163, 184, 0.18)',
      focusRing: '#7dd3fc',
      disabledBg: 'rgba(15, 23, 42, 0.44)',
      disabledText: 'rgba(100, 116, 139, 0.5)',
      disabledBorder: 'rgba(148, 163, 184, 0.12)',
      switchTrackOff: '#0d1320',
      switchTrackOn: '#0284c7',
      switchTrackDanger: '#b91c1c',
      switchThumb: '#f8fafc',
      segmentTrackBg: '#0d1320',
      segmentTrackBorder: 'rgba(148, 163, 184, 0.22)',
      segmentActiveBg: '#263349',
      segmentActiveBorder: 'rgba(148, 163, 184, 0.42)',
      segmentActiveSheen: 'rgba(255, 255, 255, 0.14)',
      segmentHoverBg: 'rgba(38, 51, 73, 0.55)',
      segmentInactiveText: '#94a3b8',
      scrollbarTrack: 'rgba(148, 163, 184, 0.12)',
      scrollbarThumb: 'rgba(148, 163, 184, 0.38)',
      backdrop: 'rgba(5, 10, 20, 0.72)',
      modalBg: '#121b2d',
      modalBorder: 'rgba(148, 163, 184, 0.38)',
      keyBg: '#162033',
      keyHover: '#263349',
      keySpecial: '#0d1320',
      keySpecialHover: '#1c283d',
      hudBg: 'rgba(13, 19, 32, 0.9)',
      hudBorder: 'rgba(148, 163, 184, 0.4)',
      hudText: '#f8fafc'
    },
    radii: {
      panel: 26,
      modal: 22,
      card: 14,
      control: 12,
      small: 10,
      checkbox: 7,
      pill: 999
    },
    spacing: {
      padX: 28,
      padY: 14,
      rowGap: 10,
      innerPadX: 20,
      buttonGap: 12
    },
    fonts: {
      sans: FONT_SANS,
      mono: FONT_MONO
    },
    heights: {
      heading: 38,
      text: 56,
      button: 58,
      toggle: 68,
      toggleDesc: 84,
      checkbox: 64,
      checkboxSub: 80,
      radioHeader: 32,
      radioOption: 56,
      radioOptionSub: 70,
      segmented: 68,
      segmentedSub: 82,
      segmentedStacked: 104,
      segmentedStackedSub: 120,
      slider: 112,
      stepper: 68,
      stepperSub: 82,
      input: 94,
      inputNoLabel: 66,
      sortable: 86,
      link: 76
    },
    borders: {
      thin: 1,
      normal: 1.5,
      focus: 2.25,
      panel: 2.5
    },
    elevation: {
      modalShadowColor: 'rgba(0, 0, 0, 0.56)',
      modalShadowBlur: 34,
      modalShadowOffsetY: 12,
      pillShadowColor: 'rgba(0, 0, 0, 0.36)',
      pillShadowBlur: 8,
      pillShadowOffsetY: 2
    }
  };

  const BARE_HOST_RE = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/?#].*)?$/;

  const KEYBOARD_ROWS = [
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

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === null || proto === Object.prototype;
  }

  function cloneTheme(src) {
    const out = {};
    const sections = Object.keys(src);
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const val = src[sec];
      out[sec] = isPlainObject(val) ? Object.assign({}, val) : val;
    }
    return out;
  }

  function mergeTheme(base, overrides) {
    const next = cloneTheme(base);
    if (!isPlainObject(overrides)) {
      return next;
    }
    const sections = Object.keys(overrides);
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      if (!Object.prototype.hasOwnProperty.call(next, sec)) {
        continue;
      }
      const patch = overrides[sec];
      if (isPlainObject(next[sec]) && isPlainObject(patch)) {
        const keys = Object.keys(patch);
        for (let k = 0; k < keys.length; k++) {
          const key = keys[k];
          if (Object.prototype.hasOwnProperty.call(next[sec], key) && patch[key] !== undefined) {
            next[sec][key] = patch[key];
          }
        }
      }
    }
    return next;
  }

  function sanitizeTitle(raw, fallback) {
    let str = typeof raw === 'string' ? raw : '';
    str = str
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (str.length > MAX_TITLE_LENGTH) {
      str = str.slice(0, MAX_TITLE_LENGTH).trim();
    }
    if (!str && fallback) {
      return sanitizeTitle(fallback, 'Untitled site');
    }
    return str || 'Untitled site';
  }

  function defaultTitleFromUrl(parsed) {
    return parsed.hostname || 'Site';
  }

  function normalizeHttpsUrl(raw, allowImplicitHttps) {
    if (typeof raw !== 'string') {
      return { ok: false, error: 'Enter a valid https:// URL.' };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, error: 'URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'URL is too long.' };
    }
    if (/[\s\p{Cc}]/u.test(trimmed)) {
      return { ok: false, error: 'URL cannot contain spaces or control characters.' };
    }

    let candidate = trimmed;
    if (allowImplicitHttps && candidate.indexOf('://') === -1 && candidate.indexOf(':') === -1) {
      if (BARE_HOST_RE.test(candidate)) {
        candidate = 'https://' + candidate;
      }
    }

    let parsed;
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
      const parsed = new URL(site.url);
      const suffix =
        parsed.pathname === '/' && !parsed.search && !parsed.hash ? '' : parsed.pathname + parsed.search + parsed.hash;
      return parsed.origin + suffix;
    } catch (_err) {
      return site.origin || site.url;
    }
  }

  function makeSiteId(url, index) {
    let hash = 2166136261;
    for (let i = 0; i < url.length; i++) {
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
    let storageObj = null;
    let available = false;

    try {
      if (
        win &&
        win.localStorage &&
        typeof win.localStorage.getItem === 'function' &&
        typeof win.localStorage.setItem === 'function'
      ) {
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
          const raw = storageObj.getItem(storageKey);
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

  function parseStoredSites(raw) {
    if (!Array.isArray(raw)) {
      return [];
    }
    const list = [];
    const seen = Object.create(null);
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') {
        continue;
      }
      const check = normalizeHttpsUrl(item.url, false);
      if (!check.ok || seen[check.url]) {
        continue;
      }
      seen[check.url] = true;
      list.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : makeSiteId(check.url, list.length),
        url: check.url,
        title: sanitizeTitle(item.title, check.defaultTitle),
        origin: check.origin,
        addedAt: typeof item.addedAt === 'number' && isFinite(item.addedAt) ? item.addedAt : Date.now()
      });
    }
    return list;
  }

  function isEditableDomElement(el) {
    if (!el || typeof el !== 'object') {
      return false;
    }
    const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.isContentEditable) {
      return true;
    }
    return false;
  }

  function computeMenuPose(camPos, camForward, distance) {
    let fx = camForward.x;
    let fz = camForward.z;
    const len = Math.sqrt(fx * fx + fz * fz);
    if (len < 0.001) {
      fx = 0;
      fz = -1;
    } else {
      fx /= len;
      fz /= len;
    }
    const dist = typeof distance === 'number' && isFinite(distance) && distance > 0.2 ? distance : 1.5;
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
    let fx = camForward.x;
    let fy = camForward.y;
    let fz = camForward.z;
    const len = Math.sqrt(fx * fx + fy * fy + fz * fz);
    if (len < 1e-6) {
      fx = 0;
      fy = 0;
      fz = -1;
    } else {
      fx /= len;
      fy /= len;
      fz /= len;
    }
    const dist = typeof distance === 'number' && isFinite(distance) && distance > 0.2 ? distance : 1.5;
    const shift = typeof yShift === 'number' && isFinite(yShift) ? yShift : 0;
    const horiz = Math.sqrt(fx * fx + fz * fz);
    const pitchRad = Math.atan2(fy, horiz);
    const yawRad =
      horiz > 1e-5
        ? Math.atan2(-fx, -fz)
        : typeof fallbackYawRad === 'number' && isFinite(fallbackYawRad)
          ? fallbackYawRad
          : 0;
    const upX = Math.sin(pitchRad) * Math.sin(yawRad);
    const upY = Math.cos(pitchRad);
    const upZ = Math.sin(pitchRad) * Math.cos(yawRad);
    const rad2deg = 180 / Math.PI;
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
      yawRad
    };
  }

  function clampTabOffset(offset, totalPanels, maxVisible, activeIndex, ensureActive) {
    const maxOffset = Math.max(0, totalPanels - maxVisible);
    let next = typeof offset === 'number' && isFinite(offset) ? Math.floor(offset) : 0;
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
    const top = Math.max(region.y, clipRect.top);
    const bottom = Math.min(region.y + region.h, clipRect.bottom);
    if (bottom <= top) {
      return null;
    }
    const left = typeof clipRect.left === 'number' ? Math.max(region.x, clipRect.left) : region.x;
    const right =
      typeof clipRect.right === 'number' ? Math.min(region.x + region.w, clipRect.right) : region.x + region.w;
    if (right <= left) {
      return null;
    }
    return {
      id: region.id,
      x: left,
      y: top,
      w: right - left,
      h: bottom - top,
      action: region.action,
      payload: region.payload,
      disabled: Boolean(region.disabled)
    };
  }

  function computeResponsiveFit(opts) {
    if (opts.inXr) {
      return { scale: 1, yShift: 0 };
    }
    const dist =
      typeof opts.distance === 'number' && isFinite(opts.distance) && opts.distance > 0.2 ? opts.distance : 1.5;
    const fovDeg =
      typeof opts.fovDeg === 'number' && isFinite(opts.fovDeg) && opts.fovDeg > 10 && opts.fovDeg < 160
        ? opts.fovDeg
        : 80;
    const aspect = typeof opts.aspect === 'number' && isFinite(opts.aspect) && opts.aspect > 0.2 ? opts.aspect : 1.333;

    const visH = 2 * dist * Math.tan((fovDeg * Math.PI) / 360);
    const visW = visH * aspect;

    const widthFill = aspect < 0.85 ? 0.94 : 0.84;
    const heightFill = opts.keyboardActive ? 0.84 : 0.78;
    const kbHeight = opts.width * (KB_CANVAS_H / KB_CANVAS_W);
    const totalH = opts.keyboardActive ? opts.height + KB_GAP_M + kbHeight : opts.height;

    const scaleW = (visW * widthFill) / opts.width;
    const scaleH = (visH * heightFill) / totalH;
    let scale = Math.min(scaleW, scaleH);
    if (!isFinite(scale) || scale <= 0) {
      scale = 1;
    }
    scale = Math.max(0.25, Math.min(2.4, scale));

    const yShift = opts.keyboardActive ? (kbHeight + KB_GAP_M) * 0.45 * scale : 0;
    return { scale, yShift };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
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

  function drawCloseIcon(ctx, cx, cy, size, color) {
    const half = size / 2;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - half, cy - half);
    ctx.lineTo(cx + half, cy + half);
    ctx.moveTo(cx + half, cy - half);
    ctx.lineTo(cx - half, cy + half);
    ctx.stroke();
    ctx.restore();
  }

  function drawKeycapIcon(ctx, cx, cy, size, label, theme) {
    const c = theme.colors;
    const fonts = theme.fonts;
    const w = size;
    const h = size;
    const x = cx - w / 2;
    const y = cy - h / 2 - 1;
    const lip = Math.max(2, Math.round(size * 0.09));
    const radius = Math.max(5, Math.round(size * 0.22));
    ctx.save();
    fillRoundRect(ctx, x, y + lip, w, h, radius, 'rgba(2, 6, 23, 0.72)', null, 0);
    fillRoundRect(ctx, x, y, w, h, radius, c.surfaceElevated, c.panelBorder, 1.8);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + radius, y + 1.5);
    ctx.lineTo(x + w - radius, y + 1.5);
    ctx.stroke();
    ctx.fillStyle = c.text;
    ctx.font = '700 ' + Math.round(size * 0.5) + 'px ' + fonts.mono;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || 'M', cx, y + h / 2 + 1);
    ctx.restore();
  }

  function drawVrButtonIcon(ctx, cx, cy, radius, label, theme) {
    const c = theme.colors;
    const fonts = theme.fonts;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy + Math.max(1.5, radius * 0.08), radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = c.surfaceElevated;
    ctx.fill();
    ctx.lineWidth = Math.max(2, radius * 0.12);
    ctx.strokeStyle = c.text;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius - Math.max(2, radius * 0.14), -Math.PI * 0.82, -Math.PI * 0.18);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = Math.max(1.2, radius * 0.08);
    ctx.stroke();

    ctx.fillStyle = c.text;
    ctx.font = '700 ' + Math.round(radius * 1.15) + 'px ' + fonts.sans;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label || 'Y', cx, cy + 1);
    ctx.restore();
  }

  function getControllerHand(el) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    for (let i = 0; i < VR_CONTROLLER_COMPONENTS.length; i++) {
      const name = VR_CONTROLLER_COMPONENTS[i];
      const comp = el.components && el.components[name];
      if (comp && comp.data && (comp.data.hand === 'left' || comp.data.hand === 'right')) {
        return comp.data.hand;
      }
      const attr = el.getAttribute(name);
      if (!attr) continue;
      if (typeof attr === 'object' && (attr.hand === 'left' || attr.hand === 'right')) {
        return attr.hand;
      }
      if (typeof attr === 'string') {
        const match = attr.match(/(?:^|;)\s*hand\s*:\s*(left|right)\b/i);
        if (match) return match[1].toLowerCase();
      }
    }
    return null;
  }

  function drawCheckmark(ctx, x, y, size, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + size * 0.22, y + size * 0.52);
    ctx.lineTo(x + size * 0.43, y + size * 0.73);
    ctx.lineTo(x + size * 0.8, y + size * 0.28);
    ctx.stroke();
    ctx.restore();
  }

  function drawChevronIcon(ctx, cx, cy, dir, size, color) {
    const half = size / 2;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (dir === 'left') {
      ctx.moveTo(cx + half * 0.55, cy - half);
      ctx.lineTo(cx - half * 0.55, cy);
      ctx.lineTo(cx + half * 0.55, cy + half);
    } else if (dir === 'right') {
      ctx.moveTo(cx - half * 0.55, cy - half);
      ctx.lineTo(cx + half * 0.55, cy);
      ctx.lineTo(cx - half * 0.55, cy + half);
    } else if (dir === 'up') {
      ctx.moveTo(cx - half, cy + half * 0.45);
      ctx.lineTo(cx, cy - half * 0.55);
      ctx.lineTo(cx + half, cy + half * 0.45);
    } else {
      ctx.moveTo(cx - half, cy - half * 0.45);
      ctx.lineTo(cx, cy + half * 0.55);
      ctx.lineTo(cx + half, cy - half * 0.45);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawKeyboardIcon(ctx, cx, cy, color) {
    const w = 26;
    const h = 18;
    const x = cx - w / 2;
    const y = cy - h / 2;
    ctx.save();
    roundRectPath(ctx, x, y, w, h, 3.5);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = color;
    for (let col = 0; col < 5; col++) {
      ctx.fillRect(x + 3.5 + col * 4.2, y + 4, 2.4, 2.4);
    }
    for (let col2 = 0; col2 < 4; col2++) {
      ctx.fillRect(x + 5.2 + col2 * 4.2, y + 8.2, 2.4, 2.4);
    }
    ctx.fillRect(x + 7, y + 12.6, 12, 2.2);
    ctx.restore();
  }

  function measureTextWidth(ctx, text) {
    if (ctx && typeof ctx.measureText === 'function') {
      const m = ctx.measureText(text);
      if (m && typeof m.width === 'number') {
        return m.width;
      }
    }
    return String(text).length * 10;
  }

  function truncateText(ctx, text, maxWidth) {
    const str = String(text || '');
    if (measureTextWidth(ctx, str) <= maxWidth) {
      return str;
    }
    const ellipsis = '...';
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (measureTextWidth(ctx, str.slice(0, mid) + ellipsis) <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return str.slice(0, Math.max(0, lo)) + ellipsis;
  }

  function wrapTextLines(ctx, text, maxWidth, maxLines) {
    const str = String(text || '').trim();
    if (!str) {
      return [''];
    }
    const limit = typeof maxLines === 'number' && maxLines > 0 ? maxLines : 3;
    if (measureTextWidth(ctx, str) <= maxWidth) {
      return [str];
    }
    const words = str.split(/\s+/);
    const lines = [];
    let current = '';
    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      const candidate = current ? current + ' ' + word : word;
      if (measureTextWidth(ctx, candidate) <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
        if (lines.length === limit - 1) {
          const rest = words.slice(i).join(' ');
          lines.push(truncateText(ctx, rest, maxWidth));
          return lines;
        }
      }
    }
    if (current) {
      lines.push(truncateText(ctx, current, maxWidth));
    }
    return lines.length > 0 ? lines : [''];
  }

  function uvToCanvasPoint(uv, width, height) {
    return {
      x: uv.x * width,
      y: (1 - uv.y) * height
    };
  }

  function clampSliderValue(val, min, max, step) {
    let next = typeof val === 'number' && isFinite(val) ? val : min;
    if (next < min) next = min;
    if (next > max) next = max;
    if (typeof step === 'number' && isFinite(step) && step > 0) {
      const steps = Math.round((next - min) / step);
      next = min + steps * step;
      if (next < min) next = min;
      if (next > max) next = max;
      next = Math.round(next * 1e6) / 1e6;
    }
    return next;
  }

  function computeSliderValueFromX(canvasX, trackX, trackW, min, max, step) {
    if (trackW <= 0 || max <= min) {
      return min;
    }
    const frac = Math.max(0, Math.min(1, (canvasX - trackX) / trackW));
    return clampSliderValue(min + frac * (max - min), min, max, step);
  }

  function computeSortableDropIndex(dragCenterY, slots, fallbackIndex, totalCount) {
    if (!Array.isArray(slots) || slots.length === 0 || totalCount <= 1) {
      return fallbackIndex;
    }
    const sorted = slots.slice().sort(function (a, b) {
      return a.index - b.index;
    });
    for (let i = 0; i < sorted.length; i++) {
      const mid = sorted[i].y + sorted[i].h / 2;
      if (dragCenterY < mid) {
        return Math.max(0, Math.min(totalCount - 1, sorted[i].index));
      }
    }
    return Math.max(0, Math.min(totalCount - 1, sorted[sorted.length - 1].index));
  }

  function hitTestRegions(regions, x, y) {
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (!r.disabled && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        return r;
      }
    }
    return null;
  }

  function normalizeWidgetType(rawType) {
    if (rawType === 'multi-toggle') {
      return 'segmented';
    }
    return rawType || 'text';
  }

  function resolveToneColors(theme, tone) {
    const c = theme.colors;
    if (tone === 'danger' || tone === 'error') {
      return { bg: c.dangerSoft, border: c.dangerBorder, text: c.dangerText };
    }
    if (tone === 'warn') {
      return { bg: c.warnSoft, border: c.warnBorder, text: c.warnText };
    }
    if (tone === 'success') {
      return { bg: c.successSoft, border: c.successBorder, text: c.successText };
    }
    if (tone === 'info') {
      return { bg: c.infoSoft, border: c.infoBorder, text: c.infoText };
    }
    if (tone === 'accent') {
      return { bg: c.accentSoft, border: c.accentBorder, text: c.accentText };
    }
    if (tone === 'disabled') {
      return { bg: c.disabledBg, border: c.disabledBorder, text: c.disabledText };
    }
    return { bg: c.surface, border: c.surfaceBorder, text: c.muted };
  }

  function drawCoverImage(ctx, img, x, y, w, h) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih || w <= 0 || h <= 0) {
      return false;
    }
    const scale = Math.max(w / iw, h / ih);
    const sw = w / scale;
    const sh = h / scale;
    const sx = (iw - sw) / 2;
    const sy = (ih - sh) / 2;
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    return true;
  }

  function formatLinkLabel(url) {
    try {
      const parsed = new URL(url);
      const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
      return parsed.host + path;
    } catch (_err) {
      return String(url || '');
    }
  }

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
      openOnStart: { type: 'boolean', default: false },
      extensionUrl: { type: 'string', default: DEFAULT_EXTENSION_URL },
      requireExtension: { type: 'boolean', default: true }
    },

    init: function () {
      this._THREE = AFRAME.THREE || global.THREE;
      this._theme = cloneTheme(DEFAULT_THEME);
      this.isOpen = false;
      this._mode = 'list';
      this._activePanelId = 'saved-sites';
      this._scrollY = 0;
      this._maxScrollY = 0;
      this._modal = null;
      this._modalScrollY = 0;
      this._modalMaxScrollY = 0;
      this._modalBodyRect = null;
      this._tabOffset = 0;
      this._activeClipRect = null;
      this._statusMessage = '';
      this._statusTone = 'info';
      this._formError = '';
      this._formUrl = '';
      this._focusedInput = null;
      this._keyboardVisible = false;
      this._kbShift = false;
      this._hoveredRegion = { main: null, keyboard: null };
      this._lastXrUv = { main: null, keyboard: null };
      this._activeRaycasters = { main: new Set(), keyboard: new Set() };
      this._xrRayListeners = new Map();
      this._xrDrag = null;
      this._suppressNextXrClickUntil = 0;
      this._suppressCanvasInputUntil = 0;
      this._regions = { main: [], keyboard: [] };
      this._customPanels = [];
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._pointerDown = null;
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._sortableSlots = Object.create(null);
      this._dirtyMain = true;
      this._dirtyKeyboard = true;
      this._canvas = null;
      this._hudButton = null;
      this._hudLabelEl = null;
      this._hudKeycapEl = null;
      this._hudObserver = null;
      this._hudRepositionRaf = 0;
      this._vrHintEl = null;
      this._vrHintParent = null;
      this._vrHintCanvas = null;
      this._vrHintCtx = null;
      this._vrHintMeshBundle = null;
      this._vrHintVisible = false;
      this._vrHintLastCheck = 0;
      this._inXr = false;
      this._basePose = null;
      this._lastFlatYawRad = 0;
      this._controlsSuspended = false;
      this._suspendedLookControls = [];
      this._suspendedWasdControls = [];
      this._savedTouchAction = null;
      this._imageCache = new Map();

      this._storage = createSafeStorage(global, this.data.storageKey);
      this.storageAvailable = this._storage.isAvailable();
      this._syncedWithClient = false;
      this._sites = parseStoredSites(this._storage.readJson(this.data.storageKey, []));

      this._refreshCurrentName();

      this._onMenuToggleEvent = this._onMenuToggleEvent.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onPaste = this._onPaste.bind(this);
      this._onResize = this._onResize.bind(this);
      this._onWindowBlur = this._onWindowBlur.bind(this);
      this._onRenderStart = this._onRenderStart.bind(this);
      this._onSceneLoaded = this._onSceneLoaded.bind(this);
      this._onAvatarLoaded = this._onAvatarLoaded.bind(this);
      this._onAvatarLocalChange = this._onAvatarLocalChange.bind(this);
      this._onAvatarExpressionChange = this._onAvatarExpressionChange.bind(this);
      this._expressionsPanelRegistered = false;
      this._onEnterVr = this._onEnterVr.bind(this);
      this._onExitVr = this._onExitVr.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onPointerCancel = this._onPointerCancel.bind(this);
      this._onWheel = this._onWheel.bind(this);
      this._onCanvasInputBlock = this._onCanvasInputBlock.bind(this);
      this._onHudButtonClick = this._onHudButtonClick.bind(this);
      this._onHudButtonEnter = this._onHudButtonEnter.bind(this);
      this._onHudButtonLeave = this._onHudButtonLeave.bind(this);
      this._onVrHintClick = this._onVrHintClick.bind(this);
      this._onMainRayEnter = this._makeRayEnterHandler('main');
      this._onMainRayLeave = this._makeRayLeaveHandler('main');
      this._onMainXrClick = this._makeXrClickHandler('main');
      this._onMainXrMouseDown = this._onMainXrMouseDown.bind(this);
      this._onMainXrMouseUp = this._onMainXrMouseUp.bind(this);
      this._onKbRayEnter = this._makeRayEnterHandler('keyboard');
      this._onKbRayLeave = this._makeRayLeaveHandler('keyboard');
      this._onKbXrClick = this._makeXrClickHandler('keyboard');

      this._buildEntities();
      this._syncHudButton();
      this._syncVrHintBadge();

      this.el.addEventListener('aw-menu-toggle', this._onMenuToggleEvent);
      this.el.addEventListener('renderstart', this._onRenderStart);
      this.el.addEventListener('loaded', this._onSceneLoaded);
      this.el.addEventListener('aw-avatar-loaded', this._onAvatarLoaded);
      this.el.addEventListener('aw-avatar-local-change', this._onAvatarLocalChange);
      this.el.addEventListener('aw-avatar-expression-change', this._onAvatarExpressionChange);
      this.el.addEventListener('enter-vr', this._onEnterVr);
      this.el.addEventListener('exit-vr', this._onExitVr);

      if (global.addEventListener) {
        global.addEventListener('keydown', this._onKeyDown);
        global.addEventListener('paste', this._onPaste);
        global.addEventListener('resize', this._onResize);
        global.addEventListener('orientationchange', this._onResize);
        global.addEventListener('blur', this._onWindowBlur);
      }

      if (this.el.canvas) {
        this._attachCanvasListeners(this.el.canvas);
      }

      this._syncExpressionsPanel();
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
        this._syncVrHintBadge();
      }
      if (oldData.toggleKey !== this.data.toggleKey) {
        this._updateHudButtonState();
      }
      if (oldData.hitClass !== this.data.hitClass) {
        this._updateHitTargets(oldData.hitClass);
        this._syncVrHintBadge(oldData.hitClass);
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
        if (
          this._isInXr() &&
          this.data.showButton &&
          (!this._vrHintEl || !this._vrHintParent || !this._vrHintParent.parentNode)
        ) {
          const now = Date.now();
          if (now - this._vrHintLastCheck >= 250) {
            this._vrHintLastCheck = now;
            this._syncVrHintBadge();
          }
        }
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
      this.el.removeEventListener('loaded', this._onSceneLoaded);
      this.el.removeEventListener('aw-avatar-loaded', this._onAvatarLoaded);
      this.el.removeEventListener('aw-avatar-local-change', this._onAvatarLocalChange);
      this.el.removeEventListener('aw-avatar-expression-change', this._onAvatarExpressionChange);
      this.el.removeEventListener('enter-vr', this._onEnterVr);
      this.el.removeEventListener('exit-vr', this._onExitVr);

      if (global.removeEventListener) {
        global.removeEventListener('keydown', this._onKeyDown);
        global.removeEventListener('paste', this._onPaste);
        global.removeEventListener('resize', this._onResize);
        global.removeEventListener('orientationchange', this._onResize);
        global.removeEventListener('blur', this._onWindowBlur);
      }

      this._detachCanvasListeners();
      this._removeHudButton();
      this._destroyVrHintBadge();
      this._destroyEntities();
      this._clearImageCache();
    },

    isExtensionTrusted: function () {
      const client = global.AWorldsClient;
      if (client && typeof client.getState === 'function') {
        try {
          const st = client.getState();
          if (st && st.trusted) {
            return true;
          }
        } catch (_err) {
          return this._syncedWithClient;
        }
      }
      return this._syncedWithClient;
    },

    getExtensionUrl: function () {
      const check = normalizeHttpsUrl(this.data.extensionUrl || DEFAULT_EXTENSION_URL, false);
      return check.ok ? check.url : DEFAULT_EXTENSION_URL;
    },

    openExtensionInstall: function () {
      const url = this.getExtensionUrl();
      this._emitSceneEvent('aw-menu-extension-install', { url, inXr: this._isInXr() });
      if (!this._isInXr() && typeof global.open === 'function') {
        try {
          global.open(url, '_blank', 'noopener,noreferrer');
          const doc = global.document;
          if (doc && doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
            try {
              doc.exitPointerLock();
            } catch {}
          }
          return true;
        } catch (_err) {
          this._setStatus('Could not open ' + url, 'warn');
        }
      }
      const self = this;
      this.openModal({
        id: 'extension-install',
        title: 'Get the browser extension',
        subtitle: 'Open this address in your browser:',
        width: 720,
        items: [
          { type: 'text', text: url, tone: 'info' },
          { type: 'text', text: 'It keeps your avatars, saved sites, settings and account across worlds.' }
        ],
        actions: [
          {
            id: 'extension-install-close',
            label: 'Close',
            variant: 'primary',
            onClick: function () {
              self.closeModal('close');
            }
          }
        ]
      });
      return false;
    },

    _clearImageCache: function () {
      if (!this._imageCache) {
        return;
      }
      this._imageCache.forEach(function (entry) {
        if (entry && entry.img) {
          entry.img.onload = null;
          entry.img.onerror = null;
        }
      });
      this._imageCache.clear();
    },

    _getCachedImage: function (url) {
      if (typeof url !== 'string' || !/^https:\/\//i.test(url) || url.length > MAX_URL_LENGTH) {
        return null;
      }
      if (!this._imageCache) {
        this._imageCache = new Map();
      }
      const existing = this._imageCache.get(url);
      if (existing) {
        return existing.status === 'loaded' ? existing.img : null;
      }
      if (typeof global.Image !== 'function') {
        return null;
      }
      if (this._imageCache.size >= MAX_CACHED_IMAGES) {
        const oldestKey = this._imageCache.keys().next().value;
        const oldest = this._imageCache.get(oldestKey);
        if (oldest && oldest.img) {
          oldest.img.onload = null;
          oldest.img.onerror = null;
        }
        this._imageCache.delete(oldestKey);
      }
      const img = new global.Image();
      const entry = { img, status: 'loading' };
      this._imageCache.set(url, entry);
      const self = this;
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = function () {
        entry.status = 'loaded';
        self._markDirty(true, false);
      };
      img.onerror = function () {
        entry.status = 'error';
        self._markDirty(true, false);
      };
      img.src = url;
      return null;
    },

    _layoutBanner: function (ctx, item, w) {
      const hasAction = Boolean(item.actionLabel);
      let btnW = 0;
      if (hasAction) {
        ctx.font = '600 19px ' + this._theme.fonts.sans;
        btnW = Math.max(
          150,
          Math.min(Math.round(w * 0.42), Math.ceil(measureTextWidth(ctx, String(item.actionLabel))) + 44)
        );
      }
      const textX = 30;
      const textW = Math.max(120, w - textX - 18 - (hasAction ? btnW + 18 : 0));
      ctx.font = '700 20px ' + this._theme.fonts.sans;
      const titleLines = wrapTextLines(ctx, item.text || item.label || '', textW, 2);
      let subLines = [];
      const sub = item.subtitle || item.description || '';
      if (sub) {
        ctx.font = '500 17px ' + this._theme.fonts.sans;
        subLines = wrapTextLines(ctx, sub, textW, 2);
      }
      const contentH = titleLines.length * 26 + (subLines.length > 0 ? 6 + subLines.length * 22 : 0);
      const h = Math.max(hasAction ? 76 : 60, contentH + 36);
      return { h, btnW, textX, textW, titleLines, subLines };
    },

    _drawBannerCard: function (ctx, item, x, y, w, layout, regionId) {
      const r = this._theme.radii;
      const b = this._theme.borders;
      const tone = item.tone || 'info';
      const tc = resolveToneColors(this._theme, tone);
      const lay = layout || this._layoutBanner(ctx, item, w);
      const h = lay.h;
      fillRoundRect(ctx, x, y, w, h, r.card, tc.bg, tc.border, b.normal);
      fillRoundRect(ctx, x + 10, y + 14, 5, h - 28, 3, tc.text);

      const contentH = lay.titleLines.length * 26 + (lay.subLines.length > 0 ? 6 + lay.subLines.length * 22 : 0);
      let ty = y + (h - contentH) / 2 + 13;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = tone === 'disabled' ? tc.text : this._theme.colors.text;
      ctx.font = '700 20px ' + this._theme.fonts.sans;
      for (let i = 0; i < lay.titleLines.length; i++) {
        ctx.fillText(lay.titleLines[i], x + lay.textX, ty);
        ty += 26;
      }
      if (lay.subLines.length > 0) {
        ty += 4;
        ctx.fillStyle = tc.text;
        ctx.font = '500 17px ' + this._theme.fonts.sans;
        for (let i = 0; i < lay.subLines.length; i++) {
          ctx.fillText(lay.subLines[i], x + lay.textX, ty);
          ty += 22;
        }
      }

      if (item.actionLabel) {
        const btnH = 48;
        this._drawButton(ctx, 'main', {
          id: regionId,
          x: x + w - 16 - lay.btnW,
          y: y + Math.round((h - btnH) / 2),
          w: lay.btnW,
          h: btnH,
          label: String(item.actionLabel),
          fontSize: 19,
          variant: item.actionVariant || (tone === 'danger' ? 'danger' : 'primary'),
          disabled: Boolean(item.disabled),
          action: 'custom-banner-action',
          payload: item
        });
      }
      return h;
    },

    _layoutProfileCard: function (ctx, item, w) {
      const pad = 24;
      const aboutW = w - pad * 2;
      let aboutLines = [];
      if (item.about) {
        ctx.font = '400 19px ' + this._theme.fonts.sans;
        aboutLines = wrapTextLines(ctx, item.about, aboutW, 3);
      }
      const links = Array.isArray(item.links)
        ? item.links
            .filter(function (l) {
              return typeof l === 'string' && l;
            })
            .slice(0, 3)
        : [];
      const infoTop = PROFILE_BANNER_H + PROFILE_AVATAR_D / 2 + 20;
      let h = infoTop;
      if (aboutLines.length > 0) {
        h += aboutLines.length * 26;
      }
      if (links.length > 0) {
        h += 6 + links.length * 24;
      }
      h += 18;
      return { h: Math.max(h, PROFILE_BANNER_H + PROFILE_AVATAR_D / 2 + 26), pad, aboutLines, links, infoTop };
    },

    _drawProfileCard: function (ctx, item, x, y, w, layout) {
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;
      const lay = layout || this._layoutProfileCard(ctx, item, w);
      const h = lay.h;
      const disabled = Boolean(item.disabled);

      ctx.save();
      if (disabled) {
        ctx.globalAlpha = 0.45;
      }
      fillRoundRect(ctx, x, y, w, h, r.card, c.surface, null);

      ctx.save();
      roundRectPath(ctx, x, y, w, h, r.card);
      ctx.clip();
      const bannerImg = this._getCachedImage(item.bannerUrl);
      let bannerDrawn = false;
      if (bannerImg) {
        try {
          bannerDrawn = drawCoverImage(ctx, bannerImg, x, y, w, PROFILE_BANNER_H);
        } catch (_err) {
          bannerDrawn = false;
        }
      }
      if (!bannerDrawn) {
        const grad = ctx.createLinearGradient(x, y, x + w, y + PROFILE_BANNER_H);
        grad.addColorStop(0, c.accent);
        grad.addColorStop(0.55, c.surfaceElevated);
        grad.addColorStop(1, c.backPlane);
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, w, PROFILE_BANNER_H);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        for (let i = 0; i < 6; i++) {
          ctx.beginPath();
          ctx.arc(
            x + w * (0.15 + i * 0.16),
            y + PROFILE_BANNER_H * (i % 2 === 0 ? 0.3 : 0.75),
            34 + (i % 3) * 14,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
      const shade = ctx.createLinearGradient(0, y + PROFILE_BANNER_H - 40, 0, y + PROFILE_BANNER_H);
      shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      shade.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
      ctx.fillStyle = shade;
      ctx.fillRect(x, y + PROFILE_BANNER_H - 40, w, 40);
      ctx.restore();

      roundRectPath(ctx, x, y, w, h, r.card);
      ctx.strokeStyle = c.surfaceBorder;
      ctx.lineWidth = b.normal;
      ctx.stroke();

      const radius = PROFILE_AVATAR_D / 2;
      const cx = x + lay.pad + radius;
      const cy = y + PROFILE_BANNER_H;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 5, 0, Math.PI * 2);
      ctx.fillStyle = c.backPlane;
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      const picImg = this._getCachedImage(item.pictureUrl);
      let picDrawn = false;
      if (picImg) {
        try {
          picDrawn = drawCoverImage(ctx, picImg, cx - radius, cy - radius, PROFILE_AVATAR_D, PROFILE_AVATAR_D);
        } catch (_err) {
          picDrawn = false;
        }
      }
      if (!picDrawn) {
        ctx.fillStyle = c.surfaceElevated;
        ctx.fillRect(cx - radius, cy - radius, PROFILE_AVATAR_D, PROFILE_AVATAR_D);
        ctx.fillStyle = c.dim;
        ctx.beginPath();
        ctx.arc(cx, cy - 10, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy + 34, 28, Math.PI, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 1, 0, Math.PI * 2);
      ctx.strokeStyle = c.surfaceBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      const nameX = x + lay.pad + PROFILE_AVATAR_D + 18;
      const rowY = y + PROFILE_BANNER_H + 28;
      let pillW = 0;
      if (item.statusBadge) {
        const tc = resolveToneColors(this._theme, item.statusTone || 'success');
        ctx.font = '600 15px ' + this._theme.fonts.sans;
        pillW = Math.ceil(measureTextWidth(ctx, String(item.statusBadge))) + 26;
        const pillX = x + w - lay.pad - pillW;
        fillRoundRect(ctx, pillX, rowY - 15, pillW, 30, r.pill, tc.bg, tc.border, 1);
        ctx.fillStyle = tc.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(item.statusBadge), pillX + pillW / 2, rowY + 1);
      }
      ctx.fillStyle = c.text;
      ctx.font = '700 26px ' + this._theme.fonts.sans;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const nameMaxW = x + w - lay.pad - (pillW ? pillW + 14 : 0) - nameX;
      ctx.fillText(truncateText(ctx, item.name || '', Math.max(60, nameMaxW)), nameX, rowY);

      let ty = y + lay.infoTop + 13;
      if (lay.aboutLines.length > 0) {
        ctx.fillStyle = c.muted;
        ctx.font = '400 19px ' + this._theme.fonts.sans;
        for (let i = 0; i < lay.aboutLines.length; i++) {
          ctx.fillText(lay.aboutLines[i], x + lay.pad, ty);
          ty += 26;
        }
      }
      if (lay.links.length > 0) {
        ty += 6;
        ctx.fillStyle = c.accentText;
        ctx.font = '500 16px ' + this._theme.fonts.mono;
        for (let i = 0; i < lay.links.length; i++) {
          ctx.fillText(truncateText(ctx, formatLinkLabel(lay.links[i]), w - lay.pad * 2), x + lay.pad, ty - 1);
          ty += 24;
        }
      }
      ctx.restore();
      return h;
    },

    getTheme: function () {
      return cloneTheme(this._theme);
    },

    setTheme: function (overrides) {
      if (overrides === null || overrides === undefined) {
        this._theme = cloneTheme(DEFAULT_THEME);
      } else {
        this._theme = mergeTheme(this._theme, overrides);
      }
      if (this._backMeshBundle && this._backMeshBundle.material && this._backMeshBundle.material.color) {
        this._backMeshBundle.material.color.set(this._theme.colors.backPlane);
      }
      this._applyHudButtonTheme();
      this._renderVrHintBadge();
      this._markDirty(true, true);
      if (this.isOpen) {
        this._renderMain();
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
      return this.getTheme();
    },

    openModal: function (spec) {
      if (!spec || typeof spec !== 'object') {
        return false;
      }
      if (this._modal) {
        this.closeModal('replaced');
      }
      this._modal = {
        id: typeof spec.id === 'string' && spec.id.trim() ? spec.id.trim() : 'modal',
        title: typeof spec.title === 'string' ? spec.title : '',
        subtitle: typeof spec.subtitle === 'string' ? spec.subtitle : '',
        width: typeof spec.width === 'number' && isFinite(spec.width) ? spec.width : 720,
        items: Array.isArray(spec.items) ? spec.items : [],
        getItems: typeof spec.getItems === 'function' ? spec.getItems : null,
        actions: Array.isArray(spec.actions) ? spec.actions : [],
        getActions: typeof spec.getActions === 'function' ? spec.getActions : null,
        dismissible: spec.dismissible !== false,
        onClose: typeof spec.onClose === 'function' ? spec.onClose : null
      };
      this._modalScrollY = 0;
      this._modalMaxScrollY = 0;
      this._modalBodyRect = null;
      this._focusedInput = null;
      this._keyboardVisible = false;
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._hoveredRegion.main = null;

      if (!this.isOpen) {
        this.open();
      } else {
        this._syncKeyboardVisibility();
        this._syncLayoutForMode();
        this._updateHitTargets();
        this._markDirty(true, true);
        this._renderMain();
      }
      return true;
    },

    closeModal: function (reason) {
      if (!this._modal) {
        return false;
      }
      const closing = this._modal;
      this._modal = null;
      this._modalScrollY = 0;
      this._modalMaxScrollY = 0;
      this._modalBodyRect = null;
      if (this._focusedInput && this._focusedInput.scope === 'modal') {
        this._focusedInput = null;
      }
      this._keyboardVisible = this._activePanelId === 'saved-sites' && this._mode === 'add';
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._hoveredRegion.main = null;
      this._syncKeyboardVisibility();
      this._syncLayoutForMode();
      this._updateHitTargets();
      this._markDirty(true, true);
      if (this.isOpen) {
        this._renderMain();
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
      if (closing.onClose) {
        closing.onClose(reason || 'close', this);
      }
      return true;
    },

    isModalOpen: function () {
      return Boolean(this._modal);
    },

    isMenuOpen: function () {
      return !!this.isOpen;
    },

    open: function () {
      if (this.isOpen) {
        this._syncPoseForMode();
        this._markDirty(true, true);
        return true;
      }
      this.isOpen = true;
      this._pointerDown = null;
      this._xrDrag = null;
      this._sliderDrag = null;
      this._sortableDrag = null;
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
      this._syncVrHintBadge();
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
      const closingModal = this._modal;
      this._modal = null;
      this._modalScrollY = 0;
      this._modalMaxScrollY = 0;
      this._modalBodyRect = null;
      this._focusedInput = null;
      this._keyboardVisible = false;
      this.isOpen = false;
      this._hoveredRegion.main = null;
      this._hoveredRegion.keyboard = null;
      this._clearXrRayListeners();
      this._activeRaycasters.main.clear();
      this._activeRaycasters.keyboard.clear();
      this._pointerDown = null;
      this._xrDrag = null;
      this._sliderDrag = null;
      this._sortableDrag = null;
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
      this._syncVrHintBadge();
      if (closingModal && closingModal.onClose) {
        closingModal.onClose('menu-close', this);
      }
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
      const check = normalizeHttpsUrl(url, false);
      if (!check.ok) {
        return null;
      }
      const existing = this._findSiteByUrl(check.url);
      if (existing) {
        return cloneSite(existing);
      }
      const site = {
        id: makeSiteId(check.url, this._sites.length),
        url: check.url,
        title: sanitizeTitle(title, check.defaultTitle),
        origin: check.origin,
        addedAt: Date.now()
      };
      this._sites.push(site);
      if (this._syncedWithClient && global.AWorldsClient && typeof global.AWorldsClient.saveSite === 'function') {
        global.AWorldsClient.saveSite(site.url, site.title);
      } else {
        this._persistSites();
      }
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return cloneSite(site);
    },

    setSyncedSites: function (list) {
      if (!Array.isArray(list)) return;
      const next = [];
      const seen = Object.create(null);
      for (let i = 0; i < list.length; i++) {
        const raw = list[i];
        if (!raw || typeof raw !== 'object') continue;
        const check = normalizeHttpsUrl(raw.url, false);
        if (!check.ok || seen[check.url]) continue;
        seen[check.url] = true;
        next.push({
          id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : makeSiteId(check.url, next.length),
          url: check.url,
          title: sanitizeTitle(raw.name || raw.title, check.defaultTitle),
          origin: check.origin,
          addedAt: typeof raw.addedAt === 'number' ? raw.addedAt : Date.now()
        });
      }
      this._syncedWithClient = true;
      this._sites = next;
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    clearSyncedSites: function () {
      if (!this._syncedWithClient) return;
      this._syncedWithClient = false;
      this._sites = parseStoredSites(this._storage.readJson(this.data.storageKey, []));
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _refreshCurrentName: async function () {
      const here = normalizeHttpsUrl(global.location?.href || '', false);
      if (!here.ok) return;
      const site = this._findSiteByUrl(here.url);
      if (!site) return;
      let name = sanitizeTitle(global.document?.title, here.defaultTitle);

      try {
        const link = global.document.querySelector('link[rel~="a-worlds"]');
        if (link && new URL(link.href).origin === here.origin) {
          const res = await global.fetch(link.href, {
            credentials: 'omit',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
            signal: global.AbortSignal.timeout(3500)
          });
          if (res.ok && Number(res.headers.get('Content-Length')) <= 32768) {
            const json = await res.text();
            if (json.length <= 32768) {
              const manifest = JSON.parse(json);
              if (manifest.manifestVersion === '1.0' && new URL(manifest.url).origin === here.origin) {
                name = sanitizeTitle(manifest.name, name);
              }
            }
          }
        }
      } catch (_) {}
      if (this._findSiteByUrl(here.url) !== site || site.title === name) return;
      site.title = name;
      if (this._syncedWithClient && global.AWorldsClient && typeof global.AWorldsClient.saveSite === 'function') {
        global.AWorldsClient.saveSite(site.url, site.title);
      } else {
        this._persistSites();
      }
      this._markDirty(true, false);
      if (this.isOpen) this._renderMain();
    },

    removeSite: function (idOrUrl) {
      const idx = this._findSiteIndex(idOrUrl);
      if (idx === -1) {
        return false;
      }
      const removed = this._sites.splice(idx, 1)[0];
      if (this._syncedWithClient && global.AWorldsClient && typeof global.AWorldsClient.removeSite === 'function') {
        global.AWorldsClient.removeSite({ id: removed.id, url: removed.url });
      } else {
        this._persistSites();
      }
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
      const loc = global.location && typeof global.location.href === 'string' ? global.location.href : '';
      const check = normalizeHttpsUrl(loc, false);
      if (!check.ok) {
        this._setStatus('Only https:// sites can be saved.', 'error');
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return null;
      }
      const existing = this._findSiteByUrl(check.url);
      if (existing) {
        this._setStatus('Already saved: ' + existing.title, 'info');
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return cloneSite(existing);
      }
      const docTitle = global.document && typeof global.document.title === 'string' ? global.document.title : '';
      const added = this.addSite(check.url, docTitle || check.defaultTitle);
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
      let url;
      let title;

      if (idOrUrlOrObj && typeof idOrUrlOrObj === 'object') {
        const checkObj = normalizeHttpsUrl(idOrUrlOrObj.url, false);
        if (!checkObj.ok) {
          return false;
        }
        url = checkObj.url;
        title = sanitizeTitle(idOrUrlOrObj.title, checkObj.defaultTitle);
      } else {
        const site = this._findSite(idOrUrlOrObj);
        if (site) {
          url = site.url;
          title = site.title;
        } else {
          const checkRaw = normalizeHttpsUrl(idOrUrlOrObj, false);
          if (!checkRaw.ok) {
            return false;
          }
          url = checkRaw.url;
          title = checkRaw.defaultTitle;
        }
      }

      const shared = this.el.components && this.el.components['aw-shared-portals'];
      if (this.isOpen && shared?.chooseAudience?.({ url, title })) return true;

      if (this.isOpen) {
        this.close();
      }
      this._emitSceneEvent('aw-portal-place', { url, title });
      return true;
    },

    registerPanel: function (panelDef) {
      if (!panelDef || typeof panelDef !== 'object') {
        return false;
      }
      const id = typeof panelDef.id === 'string' ? panelDef.id.trim() : '';
      if (!id || id === 'saved-sites') {
        return false;
      }
      const entry = {
        id,
        title: sanitizeTitle(panelDef.title, id),
        order: typeof panelDef.order === 'number' && isFinite(panelDef.order) ? panelDef.order : 100,
        items: Array.isArray(panelDef.items) ? panelDef.items : [],
        getItems: typeof panelDef.getItems === 'function' ? panelDef.getItems : null
      };

      let replaced = false;
      for (let i = 0; i < this._customPanels.length; i++) {
        if (this._customPanels[i].id === id) {
          this._customPanels[i] = entry;
          replaced = true;
          break;
        }
      }
      if (!replaced) {
        this._customPanels.push(entry);
      }
      this._customPanels.sort(function (a, b) {
        return a.order - b.order;
      });
      this._tabOffset = clampTabOffset(this._tabOffset, this.getPanels().length, MAX_VISIBLE_TABS, -1, false);
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
      return true;
    },

    unregisterPanel: function (id) {
      for (let i = 0; i < this._customPanels.length; i++) {
        if (this._customPanels[i].id === id) {
          this._customPanels.splice(i, 1);
          if (this._activePanelId === id) {
            this._activePanelId = 'saved-sites';
            this._mode = 'list';
            this._scrollY = 0;
            this._maxScrollY = 0;
            this._focusedInput = null;
            this._keyboardVisible = false;
          }
          this._tabOffset = clampTabOffset(this._tabOffset, this.getPanels().length, MAX_VISIBLE_TABS, -1, false);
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

    getPanels: function () {
      const panels = [{ id: 'saved-sites', title: 'Saved sites', builtin: true }];
      for (let i = 0; i < this._customPanels.length; i++) {
        panels.push({
          id: this._customPanels[i].id,
          title: this._customPanels[i].title,
          builtin: false
        });
      }
      return panels;
    },

    selectPanel: function (id) {
      const panels = this.getPanels();
      for (let i = 0; i < panels.length; i++) {
        if (panels[i].id === id) {
          this._activePanelId = id;
          this._mode = 'list';
          this._scrollY = 0;
          this._maxScrollY = 0;
          if (!this._modal) {
            this._focusedInput = null;
            this._keyboardVisible = false;
          }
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

    _buildEntities: function () {
      const doc = global.document;
      if (!doc) {
        return;
      }
      const THREE = this._THREE;

      this._rootEl = doc.createElement('a-entity');
      this._rootEl.setAttribute('data-aw-menu-root', '');
      this._rootEl.setAttribute('visible', false);

      this._mainEl = doc.createElement('a-entity');
      this._mainEl.setAttribute('data-aw-menu-panel', 'main');
      this._mainCanvas = doc.createElement('canvas');
      this._mainCanvas.width = MAIN_CANVAS_W * CANVAS_DPR;
      this._mainCanvas.height = MAIN_CANVAS_H * CANVAS_DPR;
      this._mainCtx = this._mainCanvas.getContext('2d');

      this._kbEl = doc.createElement('a-entity');
      this._kbEl.setAttribute('data-aw-menu-panel', 'keyboard');
      this._kbEl.setAttribute('visible', false);
      this._kbCanvas = doc.createElement('canvas');
      this._kbCanvas.width = KB_CANVAS_W * CANVAS_DPR;
      this._kbCanvas.height = KB_CANVAS_H * CANVAS_DPR;
      this._kbCtx = this._kbCanvas.getContext('2d');

      this._backEl = doc.createElement('a-entity');
      this._backEl.setAttribute('data-aw-menu-back', '');

      if (THREE) {
        this._mainMeshBundle = this._createPanelMesh(this._mainCanvas, this.data.width, this.data.height, 900);
        this._mainEl.setObject3D('mesh', this._mainMeshBundle.mesh);

        const kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
        this._kbMeshBundle = this._createPanelMesh(this._kbCanvas, this.data.width, kbHeight, 901);
        this._kbEl.setObject3D('mesh', this._kbMeshBundle.mesh);

        const backGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
        const backMat = new THREE.MeshBasicMaterial({
          color: this._theme.colors.backPlane,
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
      const THREE = this._THREE;
      const texture = new THREE.CanvasTexture(canvas);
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

      const geometry = new THREE.PlaneGeometry(width, height);
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.FrontSide
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = typeof renderOrder === 'number' ? renderOrder : 900;
      mesh.frustumCulled = false;
      return {
        texture,
        geometry,
        material,
        mesh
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
      const kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
      const yOffset = -(this.data.height / 2 + kbHeight / 2 + KB_GAP_M);
      if (this._isInXr()) {
        this._kbEl.setAttribute('position', '0 ' + yOffset.toFixed(4) + ' 0.055');
        this._kbEl.setAttribute('rotation', '-14 0 0');
      } else {
        this._kbEl.setAttribute('position', '0 ' + yOffset.toFixed(4) + ' 0');
        this._kbEl.setAttribute('rotation', '0 0 0');
      }
    },

    _updatePlaneDimensions: function () {
      const THREE = this._THREE;
      if (!THREE || !this._mainMeshBundle || !this._kbMeshBundle) {
        return;
      }
      const newMainGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
      if (this._mainMeshBundle.geometry && this._mainMeshBundle.geometry.dispose) {
        this._mainMeshBundle.geometry.dispose();
      }
      this._mainMeshBundle.geometry = newMainGeo;
      this._mainMeshBundle.mesh.geometry = newMainGeo;

      const kbHeight = this.data.width * (KB_CANVAS_H / KB_CANVAS_W);
      const newKbGeo = new THREE.PlaneGeometry(this.data.width, kbHeight);
      if (this._kbMeshBundle.geometry && this._kbMeshBundle.geometry.dispose) {
        this._kbMeshBundle.geometry.dispose();
      }
      this._kbMeshBundle.geometry = newKbGeo;
      this._kbMeshBundle.mesh.geometry = newKbGeo;

      if (this._backMeshBundle) {
        const newBackGeo = new THREE.PlaneGeometry(this.data.width, this.data.height);
        if (this._backMeshBundle.geometry && this._backMeshBundle.geometry.dispose) {
          this._backMeshBundle.geometry.dispose();
        }
        this._backMeshBundle.geometry = newBackGeo;
        this._backMeshBundle.mesh.geometry = newBackGeo;
      }

      this._positionKeyboardRelative();
    },

    _computeCurrentFit: function () {
      const camera = this.el && this.el.camera;
      let aspect = 1.333;
      if (this._canvas && this._canvas.clientWidth > 0 && this._canvas.clientHeight > 0) {
        aspect = this._canvas.clientWidth / this._canvas.clientHeight;
      } else if (global.innerWidth > 0 && global.innerHeight > 0) {
        aspect = global.innerWidth / global.innerHeight;
      } else if (camera && typeof camera.aspect === 'number' && isFinite(camera.aspect) && camera.aspect > 0.2) {
        aspect = camera.aspect;
      }
      const fovDeg = camera && typeof camera.fov === 'number' && isFinite(camera.fov) ? camera.fov : 80;
      return computeResponsiveFit({
        inXr: this._isInXr(),
        distance: this.data.distance,
        fovDeg,
        aspect,
        width: this.data.width,
        height: this.data.height,
        keyboardActive: this._isKeyboardActive()
      });
    },

    _applyResponsiveFit: function () {
      if (!this._rootEl || !this._basePose) {
        return;
      }
      if (!this._isInXr()) {
        this._syncFlatScreenPose();
        return;
      }
      this._rootEl.setAttribute('scale', { x: 1, y: 1, z: 1 });
      this._rootEl.setAttribute('position', this._basePose.position);
      if (this._rootEl.object3D) {
        if (this._rootEl.object3D.scale && typeof this._rootEl.object3D.scale.set === 'function') {
          this._rootEl.object3D.scale.set(1, 1, 1);
        }
        if (this._rootEl.object3D.position && typeof this._rootEl.object3D.position.set === 'function') {
          this._rootEl.object3D.position.set(
            this._basePose.position.x,
            this._basePose.position.y,
            this._basePose.position.z
          );
        }
        if (typeof this._rootEl.object3D.updateMatrixWorld === 'function') {
          this._rootEl.object3D.updateMatrixWorld(true);
        }
      }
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
      const THREE = this._THREE;
      const camera = this.el && this.el.camera;
      const fit = this._computeCurrentFit();
      const dist =
        typeof this.data.distance === 'number' && isFinite(this.data.distance) && this.data.distance > 0.2
          ? this.data.distance
          : 1.5;

      let camPos = { x: 0, y: 1.6, z: 0 };
      let camForward = { x: 0, y: 0, z: -1 };
      let camQuat = null;

      if (camera && THREE && typeof THREE.Vector3 === 'function') {
        const posVec = new THREE.Vector3();
        const dirVec = new THREE.Vector3();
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

      let pos;
      let rotDeg;
      if (camQuat && THREE && typeof THREE.Vector3 === 'function' && typeof THREE.Euler === 'function') {
        const fwdVec = new THREE.Vector3(0, 0, -1).applyQuaternion(camQuat);
        const upVec = new THREE.Vector3(0, 1, 0).applyQuaternion(camQuat);
        pos = {
          x: camPos.x + fwdVec.x * dist + upVec.x * fit.yShift,
          y: camPos.y + fwdVec.y * dist + upVec.y * fit.yShift,
          z: camPos.z + fwdVec.z * dist + upVec.z * fit.yShift
        };
        const euler = new THREE.Euler(0, 0, 0, 'YXZ').setFromQuaternion(camQuat, 'YXZ');
        const rad2deg = 180 / Math.PI;
        rotDeg = {
          x: euler.x * rad2deg,
          y: euler.y * rad2deg,
          z: euler.z * rad2deg
        };
        this._lastFlatYawRad = euler.y;
      } else {
        const pinned = computeCameraPinnedPose(camPos, camForward, dist, fit.yShift, this._lastFlatYawRad);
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
        if (
          camQuat &&
          this._rootEl.object3D.quaternion &&
          typeof this._rootEl.object3D.quaternion.copy === 'function'
        ) {
          this._rootEl.object3D.quaternion.copy(camQuat);
        } else if (this._rootEl.object3D.rotation && typeof this._rootEl.object3D.rotation.set === 'function') {
          const deg2rad = Math.PI / 180;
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
      const THREE = this._THREE;
      const camera = this.el && this.el.camera;
      let camPos = { x: 0, y: 1.6, z: 0 };
      let camForward = { x: 0, y: 0, z: -1 };

      if (camera && THREE && typeof THREE.Vector3 === 'function') {
        const posVec = new THREE.Vector3();
        const dirVec = new THREE.Vector3();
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

      const pose = computeMenuPose(camPos, camForward, this.data.distance);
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

    _collectControlEntities: function (componentName) {
      const found = [];
      const seen = new Set();
      function add(el) {
        if (!el || seen.has(el)) return;
        const hasComp = Boolean(el.components && el.components[componentName]);
        const hasAttr = typeof el.hasAttribute === 'function' && el.hasAttribute(componentName);
        if (hasComp || hasAttr) {
          seen.add(el);
          found.push(el);
        }
      }
      if (this.el && this.el.camera && this.el.camera.el) {
        add(this.el.camera.el);
      }
      if (this.el && typeof this.el.querySelectorAll === 'function') {
        const list = this.el.querySelectorAll('[' + componentName + ']');
        for (let i = 0; i < list.length; i++) {
          add(list[i]);
        }
      }
      return found;
    },

    _isControlComponentEnabled: function (el, componentName) {
      const comp = el && el.components && el.components[componentName];
      if (comp && comp.data && typeof comp.data.enabled === 'boolean') {
        return comp.data.enabled;
      }
      if (el && typeof el.getAttribute === 'function') {
        const attr = el.getAttribute(componentName);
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

      const doc = global.document;
      if (doc && doc.pointerLockElement && typeof doc.exitPointerLock === 'function') {
        try {
          doc.exitPointerLock();
        } catch {}
      }

      const lookEls = this._collectControlEntities('look-controls');
      for (let i = 0; i < lookEls.length; i++) {
        const el = lookEls[i];
        if (!this._isControlComponentEnabled(el, 'look-controls')) {
          continue;
        }
        this._suspendedLookControls.push(el);
        const lc = el.components && el.components['look-controls'];
        if (lc) {
          if ('mouseDown' in lc) lc.mouseDown = false;
          if ('touchStarted' in lc) lc.touchStarted = false;
          if ('pointerLocked' in lc) lc.pointerLocked = false;
        }
        if (typeof el.setAttribute === 'function') {
          el.setAttribute('look-controls', 'enabled', false);
        }
        if (lc && lc.data) {
          lc.data.enabled = false;
        }
      }

      const wasdEls = this._collectControlEntities('wasd-controls');
      for (let j = 0; j < wasdEls.length; j++) {
        const wel = wasdEls[j];
        if (!this._isControlComponentEnabled(wel, 'wasd-controls')) {
          continue;
        }
        this._suspendedWasdControls.push(wel);
        const wc = wel.components && wel.components['wasd-controls'];
        if (wc && wc.keys && typeof wc.keys === 'object') {
          const keyNames = Object.keys(wc.keys);
          for (let k = 0; k < keyNames.length; k++) {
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

      const doc = global.document;
      const pointerLockedNow = Boolean(doc && doc.pointerLockElement);
      for (let i = 0; i < this._suspendedLookControls.length; i++) {
        const el = this._suspendedLookControls[i];
        const lc = el && el.components && el.components['look-controls'];
        if (lc) {
          if ('mouseDown' in lc) lc.mouseDown = false;
          if ('touchStarted' in lc) lc.touchStarted = false;
          if ('pointerLocked' in lc) lc.pointerLocked = pointerLockedNow;
        }
        if (el && typeof el.setAttribute === 'function') {
          el.setAttribute('look-controls', 'enabled', true);
        }
        if (lc && lc.data) {
          lc.data.enabled = true;
        }
      }
      this._suspendedLookControls = [];

      for (let j = 0; j < this._suspendedWasdControls.length; j++) {
        const wel = this._suspendedWasdControls[j];
        const wc = wel && wel.components && wel.components['wasd-controls'];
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

    _isTypingActive: function () {
      if (!this.isOpen) {
        return false;
      }
      if (this._modal) {
        return Boolean(this._focusedInput && this._focusedInput.scope === 'modal');
      }
      if (this._activePanelId === 'saved-sites' && this._mode === 'add') {
        return Boolean(this._focusedInput && this._focusedInput.scope === 'add-site');
      }
      return Boolean(this._focusedInput && this._focusedInput.scope === 'panel');
    },

    _isKeyboardActive: function () {
      return this._keyboardVisible && this._isTypingActive();
    },

    _syncKeyboardVisibility: function () {
      if (!this._kbEl) {
        return;
      }
      const show = this._isKeyboardActive();
      this._kbEl.setAttribute('visible', show);
      if (!show) {
        this._hoveredRegion.keyboard = null;
        this._activeRaycasters.keyboard.clear();
      }
    },

    _updateHitTargets: function (previousHitClass) {
      const hitClass = this.data.hitClass || 'aw-hit';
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
      const els = this.el.querySelectorAll('[raycaster]');
      for (let i = 0; i < els.length; i++) {
        const rc = els[i].components && els[i].components.raycaster;
        if (rc && typeof rc.refreshObjects === 'function') {
          rc.refreshObjects();
        }
      }
    },

    _getToggleKeyLabel: function () {
      const raw = typeof this.data.toggleKey === 'string' ? this.data.toggleKey.trim() : '';
      return (raw || 'm').toUpperCase();
    },

    _isCoarseTouchOnly: function () {
      if (typeof global.matchMedia !== 'function') {
        return false;
      }
      try {
        return Boolean(global.matchMedia('(hover: none) and (pointer: coarse)').matches);
      } catch (_err) {
        return false;
      }
    },

    _applyHudButtonTheme: function () {
      if (!this._hudButton) {
        return;
      }
      const c = this._theme.colors;
      this._hudButton.style.border = '1px solid ' + c.hudBorder;
      this._hudButton.style.background = c.hudBg;
      this._hudButton.style.color = c.hudText;
      this._hudButton.style.fontFamily = this._theme.fonts.sans;
      if (this._hudKeycapEl) {
        this._hudKeycapEl.style.border = '1px solid ' + c.hudBorder;
        this._hudKeycapEl.style.background = c.surfaceElevated;
        this._hudKeycapEl.style.color = c.hudText;
        this._hudKeycapEl.style.fontFamily = this._theme.fonts.mono;
        this._hudKeycapEl.style.boxShadow = '0 2px 0 rgba(2, 6, 23, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.16)';
      }
    },

    _syncHudButton: function () {
      if (!this.data.showButton) {
        this._removeHudButton();
        return;
      }
      const doc = global.document;
      if (!doc || !doc.body || this._hudButton) {
        return;
      }
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'aw-menu-toggle-btn';
      btn.setAttribute('aria-label', 'Open menu');
      btn.setAttribute('aria-expanded', 'false');
      btn.style.position = 'fixed';
      btn.style.top = 'auto';
      btn.style.left = 'auto';
      btn.style.bottom = 'max(20px, env(safe-area-inset-bottom))';
      btn.style.right = 'max(20px, env(safe-area-inset-right))';
      btn.style.zIndex = '9990';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
      btn.style.gap = '8px';
      btn.style.height = '36px';
      btn.style.padding = '0 12px 0 15px';
      btn.style.boxSizing = 'border-box';
      btn.style.borderRadius = '999px';
      btn.style.fontSize = '14px';
      btn.style.fontWeight = '600';
      btn.style.letterSpacing = '0.01em';
      btn.style.lineHeight = '1';
      btn.style.cursor = 'pointer';
      btn.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.35)';
      btn.style.userSelect = 'none';
      btn.style.touchAction = 'manipulation';
      btn.style.transition = 'background-color 120ms ease, border-color 120ms ease';

      const labelEl = doc.createElement('span');
      labelEl.className = 'aw-menu-toggle-label';
      labelEl.textContent = 'Menu';

      const keycapEl = doc.createElement('kbd');
      keycapEl.className = 'aw-menu-keycap';
      keycapEl.setAttribute('aria-hidden', 'true');
      keycapEl.textContent = this._getToggleKeyLabel();
      keycapEl.style.display = 'inline-flex';
      keycapEl.style.alignItems = 'center';
      keycapEl.style.justifyContent = 'center';
      keycapEl.style.minWidth = '20px';
      keycapEl.style.height = '20px';
      keycapEl.style.padding = '0 4px';
      keycapEl.style.boxSizing = 'border-box';
      keycapEl.style.borderRadius = '5px';
      keycapEl.style.fontSize = '11px';
      keycapEl.style.fontWeight = '700';
      keycapEl.style.lineHeight = '1';
      keycapEl.style.transform = 'translateY(-0.5px)';

      btn.appendChild(labelEl);
      btn.appendChild(keycapEl);

      btn.addEventListener('click', this._onHudButtonClick);
      btn.addEventListener('pointerenter', this._onHudButtonEnter);
      btn.addEventListener('pointerleave', this._onHudButtonLeave);
      doc.body.appendChild(btn);
      this._hudButton = btn;
      this._hudLabelEl = labelEl;
      this._hudKeycapEl = keycapEl;
      this._applyHudButtonTheme();
      this._observeVrButtons();
      this._updateHudButtonState();
    },

    _onHudButtonEnter: function () {
      if (!this._hudButton) return;
      this._hudButton.style.background = this._theme.colors.surfaceElevated;
      this._hudButton.style.borderColor = this._theme.colors.focusRing;
    },

    _onHudButtonLeave: function () {
      this._applyHudButtonTheme();
    },

    _observeVrButtons: function () {
      if (this._hudObserver || !this.el) {
        return;
      }
      const MO = global.MutationObserver;
      if (typeof MO !== 'function') {
        return;
      }
      const self = this;
      try {
        this._hudObserver = new MO(function () {
          self._scheduleHudReposition();
        });
        this._hudObserver.observe(this.el, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style']
        });
      } catch (_err) {
        this._hudObserver = null;
      }
    },

    _scheduleHudReposition: function () {
      if (!this._hudButton) {
        return;
      }
      if (this._hudRepositionRaf && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(this._hudRepositionRaf);
      }
      const self = this;
      if (typeof global.requestAnimationFrame === 'function') {
        this._hudRepositionRaf = global.requestAnimationFrame(function () {
          self._hudRepositionRaf = 0;
          self._positionHudButton();
        });
      } else {
        this._positionHudButton();
      }
    },

    _findVisibleBottomRightVrButtons: function () {
      const doc = global.document;
      if (!doc || typeof doc.querySelectorAll !== 'function') {
        return [];
      }
      const vw = global.innerWidth || (doc.documentElement && doc.documentElement.clientWidth) || 0;
      const vh = global.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 0;
      if (vw <= 0 || vh <= 0) {
        return [];
      }
      const nodes = doc.querySelectorAll('.a-enter-vr-button, .a-enter-ar-button');
      const matches = [];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node || typeof node.getBoundingClientRect !== 'function') {
          continue;
        }
        let hidden = false;
        let cur = node;
        while (cur && cur.nodeType === 1) {
          if (cur.classList && cur.classList.contains('a-hidden')) {
            hidden = true;
            break;
          }
          if (typeof global.getComputedStyle === 'function') {
            const cs = global.getComputedStyle(cur);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) {
              hidden = true;
              break;
            }
          }
          cur = cur.parentElement;
        }
        if (hidden) {
          continue;
        }
        const rect = node.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) {
          continue;
        }
        if (rect.bottom >= vh - 140 && rect.right >= vw - 260) {
          matches.push(rect);
        }
      }
      return matches;
    },

    _positionHudButton: function () {
      if (!this._hudButton) {
        return;
      }
      const doc = global.document;
      const vw = global.innerWidth || (doc && doc.documentElement && doc.documentElement.clientWidth) || 0;
      const vh = global.innerHeight || (doc && doc.documentElement && doc.documentElement.clientHeight) || 0;
      const vrRects = this._findVisibleBottomRightVrButtons();

      this._hudButton.style.top = 'auto';
      this._hudButton.style.left = 'auto';

      if (vrRects.length > 0 && vw > 0 && vh > 0) {
        let minLeft = vrRects[0].left;
        let refBottom = vrRects[0].bottom;
        let refHeight = vrRects[0].height;
        for (let i = 1; i < vrRects.length; i++) {
          if (vrRects[i].left < minLeft) {
            minLeft = vrRects[i].left;
          }
          if (vrRects[i].bottom > refBottom) {
            refBottom = vrRects[i].bottom;
          }
          if (vrRects[i].height > refHeight) {
            refHeight = vrRects[i].height;
          }
        }
        const gap = 12;
        const rightPx = Math.max(20, Math.ceil(vw - minLeft + gap));
        const bottomPx = Math.max(12, Math.round(vh - refBottom));
        const heightPx = Math.max(34, Math.min(48, Math.round(refHeight)));
        this._hudButton.style.right = rightPx + 'px';
        this._hudButton.style.bottom = bottomPx + 'px';
        this._hudButton.style.height = heightPx + 'px';
      } else {
        this._hudButton.style.right = 'max(20px, env(safe-area-inset-right))';
        this._hudButton.style.bottom = 'max(20px, env(safe-area-inset-bottom))';
        this._hudButton.style.height = '36px';
      }
    },

    _updateHudButtonState: function () {
      if (!this._hudButton) {
        return;
      }
      const hidden = this._isInXr() || this.isOpen;
      const showKeycap = !this._isCoarseTouchOnly();
      const keyLabel = this._getToggleKeyLabel();
      if (this._hudLabelEl) {
        this._hudLabelEl.textContent = 'Menu';
      }
      if (this._hudKeycapEl) {
        this._hudKeycapEl.textContent = keyLabel;
        this._hudKeycapEl.style.display = showKeycap ? 'inline-flex' : 'none';
      }
      this._hudButton.style.padding = showKeycap ? '0 12px 0 15px' : '0 16px';
      this._hudButton.setAttribute('aria-label', showKeycap ? 'Open menu (' + keyLabel + ')' : 'Open menu');
      this._hudButton.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
      this._hudButton.style.display = hidden ? 'none' : 'inline-flex';
      if (!hidden) {
        this._positionHudButton();
        this._scheduleHudReposition();
      }
    },

    _removeHudButton: function () {
      if (this._hudObserver) {
        try {
          this._hudObserver.disconnect();
        } catch (_err) {}
        this._hudObserver = null;
      }
      if (this._hudRepositionRaf && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(this._hudRepositionRaf);
        this._hudRepositionRaf = 0;
      }
      if (!this._hudButton) {
        return;
      }
      this._hudButton.removeEventListener('click', this._onHudButtonClick);
      this._hudButton.removeEventListener('pointerenter', this._onHudButtonEnter);
      this._hudButton.removeEventListener('pointerleave', this._onHudButtonLeave);
      if (this._hudButton.parentNode) {
        this._hudButton.parentNode.removeChild(this._hudButton);
      }
      this._hudButton = null;
      this._hudLabelEl = null;
      this._hudKeycapEl = null;
    },

    _findLeftControllerEl: function () {
      const rootEl = this.el || global.document;
      if (!rootEl || typeof rootEl.querySelector !== 'function') {
        return null;
      }
      const idSelectors = ['#left', '#left-hand'];
      for (let i = 0; i < idSelectors.length; i++) {
        let found;
        try {
          found = rootEl.querySelector(idSelectors[i]);
        } catch (_err) {
          found = null;
        }
        if (found) {
          const hand = getControllerHand(found);
          if (!hand || hand === 'left') {
            return found;
          }
        }
      }
      if (typeof rootEl.querySelectorAll !== 'function') {
        return null;
      }
      const attrSelector = VR_CONTROLLER_COMPONENTS.map(function (c) {
        return '[' + c + ']';
      }).join(',');
      let candidates;
      try {
        candidates = rootEl.querySelectorAll(attrSelector);
      } catch (_err) {
        candidates = [];
      }
      for (let j = 0; j < candidates.length; j++) {
        if (getControllerHand(candidates[j]) === 'left') {
          return candidates[j];
        }
      }
      return null;
    },

    _renderVrHintBadge: function () {
      const ctx = this._vrHintCtx;
      if (!ctx) {
        return;
      }
      const w = VR_HINT_CANVAS_W;
      const h = VR_HINT_CANVAS_H;
      const c = this._theme.colors;
      ctx.clearRect(0, 0, w, h);

      fillRoundRect(ctx, 4, 6, w - 8, h - 12, (h - 12) / 2, c.hudBg, c.hudBorder, 3);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(48, 8);
      ctx.lineTo(w - 48, 8);
      ctx.stroke();

      ctx.fillStyle = c.hudText;
      ctx.font = '600 34px ' + this._theme.fonts.sans;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Menu', 36, h / 2 + 1);

      drawVrButtonIcon(ctx, 196, h / 2, 26, 'Y', this._theme);

      if (this._vrHintMeshBundle && this._vrHintMeshBundle.texture) {
        this._vrHintMeshBundle.texture.needsUpdate = true;
      }
    },

    _ensureVrHintBadge: function (parentEl) {
      const doc = global.document;
      if (!doc || !parentEl) {
        return null;
      }
      if (!this._vrHintEl) {
        const el = doc.createElement('a-entity');
        el.setAttribute('data-aw-menu-vr-hint', '');
        el.setAttribute('position', '0.03 0.055 0.02');
        el.setAttribute('rotation', '-35 18 0');
        el.setAttribute('visible', false);

        const canvas = doc.createElement('canvas');
        canvas.width = VR_HINT_CANVAS_W;
        canvas.height = VR_HINT_CANVAS_H;
        const ctx = canvas.getContext('2d');

        this._vrHintEl = el;
        this._vrHintCanvas = canvas;
        this._vrHintCtx = ctx;

        const THREE = this._THREE;
        if (THREE) {
          const texture = new THREE.CanvasTexture(canvas);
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

          const geometry = new THREE.PlaneGeometry(VR_HINT_WORLD_W, VR_HINT_WORLD_H);
          const material = new THREE.MeshBasicMaterial({
            map: texture,
            depthTest: true,
            depthWrite: false,
            transparent: true,
            side: THREE.DoubleSide
          });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.renderOrder = 10;
          this._vrHintMeshBundle = { texture, geometry, material, mesh };
          el.setObject3D('mesh', mesh);
        }

        el.addEventListener('click', this._onVrHintClick);
        this._renderVrHintBadge();
      }

      if (this._vrHintParent !== parentEl || this._vrHintEl.parentNode !== parentEl) {
        if (this._vrHintEl.parentNode) {
          this._vrHintEl.parentNode.removeChild(this._vrHintEl);
        }
        parentEl.appendChild(this._vrHintEl);
        this._vrHintParent = parentEl;
      }
      return this._vrHintEl;
    },

    _syncVrHintBadge: function (previousHitClass) {
      if (!this.data.showButton) {
        this._destroyVrHintBadge();
        return;
      }
      const hitClass = this.data.hitClass || 'aw-hit';
      if (this._vrHintEl && previousHitClass && previousHitClass !== hitClass && this._vrHintEl.classList) {
        this._vrHintEl.classList.remove(previousHitClass);
      }
      const shouldShow = this._isInXr() && !this.isOpen && this.data.showButton;
      if (shouldShow) {
        const leftCtrl = this._findLeftControllerEl();
        if (!leftCtrl) {
          return;
        }
        const el = this._ensureVrHintBadge(leftCtrl);
        if (!el) {
          return;
        }
        const changed = !this._vrHintVisible;
        this._vrHintVisible = true;
        el.setAttribute('visible', true);
        if (el.object3D) {
          el.object3D.visible = true;
        }
        if (el.classList && hitClass) {
          el.classList.add(hitClass);
        }
        if (changed) {
          this._refreshSceneRaycasters();
        }
      } else if (this._vrHintEl) {
        const changed = this._vrHintVisible;
        this._vrHintVisible = false;
        this._vrHintEl.setAttribute('visible', false);
        if (this._vrHintEl.object3D) {
          this._vrHintEl.object3D.visible = false;
        }
        if (this._vrHintEl.classList && hitClass) {
          this._vrHintEl.classList.remove(hitClass);
        }
        if (changed) {
          this._refreshSceneRaycasters();
        }
      }
    },

    _onVrHintClick: function (evt) {
      if (!this._isInXr() || this.isOpen) {
        return;
      }
      if (evt) {
        if (typeof evt.preventDefault === 'function') evt.preventDefault();
        if (typeof evt.stopPropagation === 'function') evt.stopPropagation();
      }
      this.open();
    },

    _destroyVrHintBadge: function () {
      const hadVisible = this._vrHintVisible;
      this._vrHintVisible = false;
      if (this._vrHintEl) {
        this._vrHintEl.removeEventListener('click', this._onVrHintClick);
        this._disposeBundle(this._vrHintEl, this._vrHintMeshBundle);
        if (this._vrHintEl.parentNode) {
          this._vrHintEl.parentNode.removeChild(this._vrHintEl);
        }
      }
      this._vrHintEl = null;
      this._vrHintParent = null;
      this._vrHintCanvas = null;
      this._vrHintCtx = null;
      this._vrHintMeshBundle = null;
      if (hadVisible) {
        this._refreshSceneRaycasters();
      }
    },

    _onHudButtonClick: function (evt) {
      if (evt) {
        evt.preventDefault();
        evt.stopPropagation();
      }
      this.open();
    },

    _onMenuToggleEvent: function () {
      this.toggle();
    },

    _onResize: function () {
      this._positionHudButton();
      if (this.isOpen) {
        this._syncLayoutForMode();
      }
    },

    _onWindowBlur: function () {
      this._pointerDown = null;
      this._xrDrag = null;
      this._cancelWidgetDrags();
    },

    _cancelWidgetDrags: function () {
      const had = Boolean(this._sliderDrag || this._sortableDrag);
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._resetCanvasCursor();
      if (had && this.isOpen) {
        this._markDirty(true, false);
        this._renderMain();
      }
    },

    _onEnterVr: function () {
      this._inXr = true;
      this._pointerDown = null;
      this._xrDrag = null;
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._restoreFlatScreenControls();
      this._resetCanvasCursor();
      this._updateHudButtonState();
      this._syncVrHintBadge();
      if (this.isOpen) {
        this._positionKeyboardRelative();
        if (this._backEl) {
          this._backEl.setAttribute('visible', true);
        }
        this._positionInFrontOfCamera();
        this._markDirty(true, false);
        this._renderMain();
      }
    },

    _onExitVr: function () {
      this._inXr = false;
      this._xrDrag = null;
      this._sliderDrag = null;
      this._sortableDrag = null;
      this._lastActivation = { time: 0, regionId: null, source: null };
      this._clearXrRayListeners();
      this._updateHudButtonState();
      this._syncVrHintBadge();
      if (this.isOpen) {
        this._suspendFlatScreenControls();
        this._positionKeyboardRelative();
        if (this._backEl) {
          this._backEl.setAttribute('visible', false);
        }
        this._syncFlatScreenPose();
        this._markDirty(true, false);
        this._renderMain();
      }
    },

    _isInXr: function () {
      if (this._inXr) {
        return true;
      }
      return Boolean(this.el && typeof this.el.is === 'function' && this.el.is('vr-mode'));
    },

    _onSceneLoaded: function () {
      this._scheduleHudReposition();
      this._syncExpressionsPanel();
    },

    _getLocalAvatarEl: function () {
      const isExcluded = function (el) {
        return (
          typeof el.hasAttribute === 'function' &&
          (el.hasAttribute('data-aw-stand-proxy') || el.hasAttribute('data-aw-remote'))
        );
      };
      const doc = global.document;
      if (doc && typeof doc.getElementById === 'function') {
        const byId = doc.getElementById('rig');
        if (byId && byId.components && byId.components['aw-avatar'] && !isExcluded(byId)) return byId;
      }
      if (this.el && typeof this.el.querySelector === 'function') {
        const rig = this.el.querySelector('#rig');
        if (rig && rig.components && rig.components['aw-avatar'] && !isExcluded(rig)) return rig;
        const any = this.el.querySelector(
          '[aw-avatar]:not([data-aw-stand-proxy]):not([data-aw-remote]):not([aw-person])'
        );
        if (any && any.components && any.components['aw-avatar']) return any;
      }
      return null;
    },

    _getLocalAvatar: function () {
      const el = this._getLocalAvatarEl();
      const comp = el && el.components && el.components['aw-avatar'];
      if (!comp || typeof comp.getExpressions !== 'function' || typeof comp.setExpression !== 'function') {
        return null;
      }
      return comp;
    },

    _isLocalAvatarEvent: function (evt) {
      if (!evt || !evt.target) return true;
      const target = evt.target;
      if (typeof target.hasAttribute === 'function') {
        if (target.hasAttribute('data-aw-stand-proxy') || target.hasAttribute('data-aw-remote')) {
          return false;
        }
      }
      const localEl = this._getLocalAvatarEl();
      if (localEl) {
        return target === localEl || target === this.el;
      }
      if (typeof target.hasAttribute === 'function' && target.hasAttribute('aw-person')) {
        return false;
      }
      return target === this.el;
    },

    _onAvatarLoaded: function (evt) {
      if (!this._isLocalAvatarEvent(evt)) return;
      this._syncExpressionsPanel();
    },

    _onAvatarLocalChange: function () {
      this._syncExpressionsPanel();
    },

    _onAvatarExpressionChange: function (evt) {
      if (!this._isLocalAvatarEvent(evt)) return;
      if (this._expressionsPanelRegistered && this.isOpen) {
        this.refresh();
      }
    },

    getExpressionItems: function () {
      const avatar = this._getLocalAvatar();
      if (!avatar) return [];
      const exprs = avatar.getExpressions();
      if (!exprs || typeof exprs !== 'object') return [];

      const presetSet = {};
      const presetList = Array.isArray(exprs.preset) ? exprs.preset : [];
      for (let i = 0; i < presetList.length; i++) {
        presetSet[presetList[i]] = true;
      }

      const availableCore = [];
      for (let c = 0; c < CORE_EXPRESSION_PRESETS.length; c++) {
        if (presetSet[CORE_EXPRESSION_PRESETS[c].name]) {
          availableCore.push(CORE_EXPRESSION_PRESETS[c]);
        }
      }

      const rawCustom = Array.isArray(exprs.custom) ? exprs.custom : [];
      const availableCustom = rawCustom.slice(0, MAX_CUSTOM_EXPRESSIONS);

      if (availableCore.length === 0 && availableCustom.length === 0) {
        return [];
      }

      const self = this;
      const state = typeof avatar.getExpressionState === 'function' ? avatar.getExpressionState() : null;
      const activeName = state && typeof state.activeExpression === 'string' ? state.activeExpression : null;

      const items = [
        { type: 'heading', text: 'Expressions' },
        {
          type: 'text',
          text: activeName ? 'Active: ' + formatExpressionLabel(activeName) : 'Active: Neutral',
          tone: activeName ? 'accent' : 'muted'
        }
      ];

      function toggleExpression(name) {
        const av = self._getLocalAvatar();
        if (!av) return;
        const curState = typeof av.getExpressionState === 'function' ? av.getExpressionState() : null;
        const curActive = curState ? curState.activeExpression : null;
        if (!name || name === 'neutral' || curActive === name) {
          if (typeof av.clearExpressions === 'function') av.clearExpressions();
        } else {
          if (typeof av.clearExpressions === 'function') av.clearExpressions();
          av.setExpression(name, 1);
        }
        self.refresh();
      }

      const coreButtons = [
        {
          id: 'expr-neutral',
          label: 'Neutral',
          variant: !activeName ? 'primary' : 'secondary',
          onClick: function () {
            toggleExpression('neutral');
          }
        }
      ];

      for (let j = 0; j < availableCore.length; j++) {
        const preset = availableCore[j];
        coreButtons.push({
          id: 'expr-' + preset.name,
          label: preset.label,
          variant: activeName === preset.name ? 'primary' : 'secondary',
          onClick: function () {
            toggleExpression(preset.name);
          }
        });
      }
      pushButtonRows(items, coreButtons, 3);

      if (availableCustom.length > 0) {
        items.push({ type: 'heading', text: 'Custom' });
        const customButtons = [];
        for (let k = 0; k < availableCustom.length; k++) {
          const customName = availableCustom[k];
          customButtons.push({
            id: 'expr-custom-' + k,
            label: formatExpressionLabel(customName) || customName,
            variant: activeName === customName ? 'primary' : 'secondary',
            onClick: function () {
              toggleExpression(customName);
            }
          });
        }
        pushButtonRows(items, customButtons, 3);
      }

      return items;
    },

    _syncExpressionsPanel: function () {
      const items = this.getExpressionItems();
      const self = this;
      if (items.length > 0) {
        if (!this._expressionsPanelRegistered) {
          this._expressionsPanelRegistered = true;
          this.registerPanel({
            id: 'expressions',
            title: 'Expressions',
            order: 35,
            getItems: function () {
              return self.getExpressionItems();
            }
          });
        } else if (this.isOpen) {
          this.refresh();
        }
      } else if (this._expressionsPanelRegistered) {
        this._expressionsPanelRegistered = false;
        this.unregisterPanel('expressions');
      }
    },

    _onRenderStart: function () {
      if (this.el && this.el.canvas) {
        this._attachCanvasListeners(this.el.canvas);
      }
      this._scheduleHudReposition();
    },

    _attachCanvasListeners: function (canvas) {
      if (!canvas || this._canvas === canvas) {
        return;
      }
      this._detachCanvasListeners();
      this._canvas = canvas;
      const passiveFalseCapture = { capture: true, passive: false };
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
      if (this._canvas && this._canvas.style) {
        this._canvas.style.cursor = '';
      }
    },

    _onCanvasInputBlock: function (evt) {
      if (this._isInXr()) {
        return;
      }
      if (!this.isOpen && Date.now() > this._suppressCanvasInputUntil) {
        return;
      }
      if (evt.stopImmediatePropagation) {
        evt.stopImmediatePropagation();
      } else if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault && evt.cancelable !== false) {
        evt.preventDefault();
      }
    },

    _onWheel: function (evt) {
      if (!this.isOpen || this._isInXr()) {
        return;
      }
      if (evt.stopImmediatePropagation) {
        evt.stopImmediatePropagation();
      } else if (evt.stopPropagation) {
        evt.stopPropagation();
      }
      if (evt.preventDefault && evt.cancelable !== false) {
        evt.preventDefault();
      }
      let dy = typeof evt.deltaY === 'number' ? evt.deltaY : 0;
      if (evt.deltaMode === 1) {
        dy *= SCROLL_WHEEL_LINE_PX;
      } else if (evt.deltaMode === 2) {
        dy *= CONTENT_HEIGHT * 0.85;
      }
      if (dy !== 0) {
        this._scrollBy(dy);
      }
    },

    _raycastDesktopPointer: function (clientX, clientY) {
      const THREE = this._THREE;
      const camera = this.el && this.el.camera;
      if (!THREE || !camera || !this._canvas || !this.isOpen) {
        return null;
      }
      if (this._rootEl && this._rootEl.object3D && typeof this._rootEl.object3D.updateMatrixWorld === 'function') {
        this._rootEl.object3D.updateMatrixWorld(true);
      }
      const rect = this._canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return null;
      }
      const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

      const raycaster = this._desktopRaycaster || (this._desktopRaycaster = new THREE.Raycaster());
      const pointer = this._desktopPointer || (this._desktopPointer = new THREE.Vector2());
      pointer.set(ndcX, ndcY);
      raycaster.setFromCamera(pointer, camera);

      const targets = [];
      if (this._mainMeshBundle && this._mainMeshBundle.mesh) {
        targets.push(this._mainMeshBundle.mesh);
      }
      if (this._isKeyboardActive() && this._kbMeshBundle && this._kbMeshBundle.mesh) {
        targets.push(this._kbMeshBundle.mesh);
      }
      if (targets.length === 0) {
        return null;
      }

      const hits = raycaster.intersectObjects(targets, false);
      if (!hits || hits.length === 0 || !hits[0].uv) {
        return null;
      }
      const hit = hits[0];
      const target = hit.object === this._mainMeshBundle.mesh ? 'main' : 'keyboard';
      return { target, uv: hit.uv };
    },

    _isPointInScrollableArea: function (pt) {
      if (this._modal) {
        const r = this._modalBodyRect;
        return Boolean(r && pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h);
      }
      return pt.y >= CONTENT_TOP && pt.y <= CONTENT_BOTTOM;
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
      const hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);
      if (!hit) {
        this._pointerDown = {
          pointerId: evt.pointerId,
          clientX: evt.clientX,
          clientY: evt.clientY,
          outside: true,
          dragging: false
        };
        return;
      }
      const pt =
        hit.target === 'main'
          ? uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H)
          : uvToCanvasPoint(hit.uv, KB_CANVAS_W, KB_CANVAS_H);
      const region = this._regionAtUv(hit.target, hit.uv);
      if (
        hit.target === 'main' &&
        region &&
        !region.disabled &&
        region.action === 'custom-slider-track' &&
        region.payload
      ) {
        const sp = region.payload;
        const nextVal = computeSliderValueFromX(pt.x, sp.trackX, sp.trackW, sp.min, sp.max, sp.step);
        this._sliderDrag = {
          id: sp.id,
          item: sp.item,
          trackX: sp.trackX,
          trackW: sp.trackW,
          min: sp.min,
          max: sp.max,
          step: sp.step,
          value: nextVal,
          lastClientX: evt.clientX,
          lastCanvasX: pt.x,
          source: 'pointer',
          pointerId: evt.pointerId,
          rcEl: null
        };
        if (sp.item && typeof sp.item.onInput === 'function') {
          sp.item.onInput(nextVal, this);
        }
        this._pointerDown = null;
        if (this._canvas && this._canvas.style) {
          this._canvas.style.cursor = 'ew-resize';
        }
        this._markDirty(true, false);
        this._renderMain();
        return;
      }

      if (
        hit.target === 'main' &&
        region &&
        !region.disabled &&
        region.action === 'custom-sortable-drag' &&
        region.payload &&
        region.payload.count > 1
      ) {
        const dp = region.payload;
        this._sortableDrag = {
          listId: dp.listId,
          fromIndex: dp.index,
          toIndex: dp.index,
          count: dp.count,
          startCanvasY: pt.y,
          currentCanvasY: pt.y,
          lastClientY: evt.clientY,
          pointerOffsetY: Math.max(0, Math.min(dp.cardH, pt.y - dp.cardY)),
          cardX: dp.cardX,
          cardW: dp.cardW,
          cardH: dp.cardH,
          title: dp.title,
          subtitle: dp.subtitle,
          badge: dp.badge,
          active: false,
          source: 'pointer',
          pointerId: evt.pointerId,
          rcEl: null,
          onReorder: dp.onReorder
        };
        this._pointerDown = null;
        if (this._canvas && this._canvas.style) {
          this._canvas.style.cursor = 'grabbing';
        }
        return;
      }

      this._pointerDown = {
        pointerId: evt.pointerId,
        clientX: evt.clientX,
        clientY: evt.clientY,
        lastClientY: evt.clientY,
        lastCanvasY: pt.y,
        target: hit.target,
        uv: { x: hit.uv.x, y: hit.uv.y },
        regionId: region ? region.id : null,
        inContent: hit.target === 'main' && this._isPointInScrollableArea(pt),
        outside: false,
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
      const hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);

      if (this._sliderDrag && this._sliderDrag.source === 'pointer') {
        const sd = this._sliderDrag;
        if (sd.pointerId === undefined || evt.pointerId === undefined || sd.pointerId === evt.pointerId) {
          let nextX = sd.lastCanvasX;
          if (hit && hit.target === 'main') {
            nextX = uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H).x;
          } else if (typeof evt.clientX === 'number' && evt.clientX !== sd.lastClientX) {
            const rect =
              this._canvas && this._canvas.getBoundingClientRect ? this._canvas.getBoundingClientRect() : null;
            const scaleX = rect && rect.width > 0 ? MAIN_CANVAS_W / (rect.width * 0.84) : 1;
            nextX = sd.lastCanvasX + (evt.clientX - sd.lastClientX) * scaleX;
          }
          sd.lastClientX = evt.clientX;
          sd.lastCanvasX = nextX;
          const nextVal = computeSliderValueFromX(nextX, sd.trackX, sd.trackW, sd.min, sd.max, sd.step);
          if (nextVal !== sd.value) {
            sd.value = nextVal;
            if (sd.item && typeof sd.item.onInput === 'function') {
              sd.item.onInput(nextVal, this);
            }
          }
          this._markDirty(true, false);
          this._renderMain();
          return;
        }
      }

      if (this._sortableDrag && this._sortableDrag.source === 'pointer') {
        const dd = this._sortableDrag;
        if (dd.pointerId === undefined || evt.pointerId === undefined || dd.pointerId === evt.pointerId) {
          let nextY = dd.currentCanvasY;
          if (hit && hit.target === 'main') {
            nextY = uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H).y;
          } else if (typeof evt.clientY === 'number' && evt.clientY !== dd.lastClientY) {
            const rect =
              this._canvas && this._canvas.getBoundingClientRect ? this._canvas.getBoundingClientRect() : null;
            const scaleY = rect && rect.height > 0 ? MAIN_CANVAS_H / (rect.height * 0.78) : 1;
            nextY = dd.currentCanvasY + (evt.clientY - dd.lastClientY) * scaleY;
          }
          dd.lastClientY = evt.clientY;
          dd.currentCanvasY = nextY;
          if (!dd.active && Math.abs(nextY - dd.startCanvasY) > 6) {
            dd.active = true;
            this._setHover('main', null);
          }
          if (dd.active) {
            const scrollBounds = this._getActiveScrollBounds();
            if (nextY < scrollBounds.top + 34 && scrollBounds.scrollY > 0) {
              this._scrollBy(-14);
            } else if (nextY > scrollBounds.bottom - 34 && scrollBounds.scrollY < scrollBounds.maxScrollY) {
              this._scrollBy(14);
            }
            const dragCenterY = nextY - dd.pointerOffsetY + dd.cardH / 2;
            const slots = this._sortableSlots[dd.listId] || [];
            dd.toIndex = computeSortableDropIndex(dragCenterY, slots, dd.toIndex, dd.count);
            this._markDirty(true, false);
            this._renderMain();
          }
          return;
        }
      }

      if (this._pointerDown) {
        const down = this._pointerDown;
        if (down.pointerId === undefined || evt.pointerId === undefined || down.pointerId === evt.pointerId) {
          const dx = evt.clientX - down.clientX;
          const dy = evt.clientY - down.clientY;
          if (!down.dragging && Math.sqrt(dx * dx + dy * dy) > POINTER_TAP_SLOP_PX) {
            down.dragging = true;
            this._setHover('main', null);
            this._setHover('keyboard', null);
            this._resetCanvasCursor();
          }
          if (down.outside) {
            return;
          }
          if (down.dragging && down.inContent) {
            let deltaCanvasY = 0;
            if (hit && hit.target === 'main') {
              const nextPt = uvToCanvasPoint(hit.uv, MAIN_CANVAS_W, MAIN_CANVAS_H);
              const uvDelta = down.lastCanvasY - nextPt.y;
              if (Math.abs(uvDelta) > 0.01) {
                deltaCanvasY = uvDelta;
                down.lastCanvasY = nextPt.y;
              }
            }
            if (deltaCanvasY === 0 && typeof evt.clientY === 'number' && evt.clientY !== down.lastClientY) {
              const rect =
                this._canvas && this._canvas.getBoundingClientRect ? this._canvas.getBoundingClientRect() : null;
              const scaleY = rect && rect.height > 0 ? MAIN_CANVAS_H / (rect.height * 0.78) : 1;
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
      const other = hit.target === 'main' ? 'keyboard' : 'main';
      this._setHover(other, null);
      const region = this._regionAtUv(hit.target, hit.uv);
      this._setHover(hit.target, region ? region.id : null);
      if (this._canvas && this._canvas.style) {
        if (!region || region.action === 'modal-card-eat') {
          this._canvas.style.cursor = '';
        } else if (region.action === 'custom-slider-track') {
          this._canvas.style.cursor = 'ew-resize';
        } else if (region.action === 'custom-sortable-drag') {
          this._canvas.style.cursor = 'grab';
        } else if (region.action === 'custom-input-focus') {
          this._canvas.style.cursor = 'text';
        } else {
          this._canvas.style.cursor = 'pointer';
        }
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
      if (this._sliderDrag && this._sliderDrag.source === 'pointer') {
        const sd = this._sliderDrag;
        if (sd.pointerId === undefined || evt.pointerId === undefined || sd.pointerId === evt.pointerId) {
          this._sliderDrag = null;
          this._resetCanvasCursor();
          if (sd.item && typeof sd.item.onChange === 'function') {
            sd.item.onChange(sd.value, this);
          }
          this._markDirty(true, false);
          if (this.isOpen) {
            this._renderMain();
          }
        }
        return;
      }

      if (this._sortableDrag && this._sortableDrag.source === 'pointer') {
        const dd = this._sortableDrag;
        if (dd.pointerId === undefined || evt.pointerId === undefined || dd.pointerId === evt.pointerId) {
          this._sortableDrag = null;
          this._resetCanvasCursor();
          if (dd.active && dd.toIndex !== dd.fromIndex && typeof dd.onReorder === 'function') {
            dd.onReorder(dd.fromIndex, dd.toIndex, this);
          }
          this._markDirty(true, false);
          if (this.isOpen) {
            this._renderMain();
          }
        }
        return;
      }

      if (!this._pointerDown) {
        return;
      }
      const down = this._pointerDown;
      this._pointerDown = null;
      if (down.pointerId !== undefined && evt.pointerId !== undefined && down.pointerId !== evt.pointerId) {
        return;
      }
      const dx = evt.clientX - down.clientX;
      const dy = evt.clientY - down.clientY;
      if (down.dragging || Math.sqrt(dx * dx + dy * dy) > POINTER_TAP_SLOP_PX) {
        return;
      }

      const hit = this._raycastDesktopPointer(evt.clientX, evt.clientY);
      if (down.outside) {
        if (!hit) {
          this._suppressCanvasInputUntil = Date.now() + 260;
          if (this._modal) {
            if (this._modal.dismissible) {
              this.closeModal('outside');
            }
          } else {
            this.close();
          }
        }
        return;
      }

      const target = hit ? hit.target : down.target;
      const uv = hit ? hit.uv : down.uv;
      this._activateAtUv(target, uv, 'pointer');
    },

    _onPointerCancel: function (evt) {
      if (this.isOpen && !this._isInXr() && evt && evt.stopPropagation) {
        evt.stopPropagation();
      }
      this._pointerDown = null;
      this._cancelWidgetDrags();
    },

    _attachXrRayListener: function (rcEl) {
      if (!rcEl || typeof rcEl.addEventListener !== 'function' || this._xrRayListeners.has(rcEl)) {
        return;
      }
      const self = this;
      const onDown = function () {
        self._startXrDrag(rcEl, null);
      };
      const onUp = function () {
        self._endXrDrag(rcEl);
      };
      rcEl.addEventListener('triggerdown', onDown);
      rcEl.addEventListener('triggerup', onUp);
      this._xrRayListeners.set(rcEl, { onDown, onUp });
    },

    _detachXrRayListener: function (rcEl) {
      const entry = this._xrRayListeners.get(rcEl);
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
      if (
        preferredRcEl &&
        preferredRcEl.components &&
        preferredRcEl.components.raycaster &&
        typeof preferredRcEl.components.raycaster.getIntersection === 'function'
      ) {
        const direct = preferredRcEl.components.raycaster.getIntersection(this._mainEl);
        if (direct && direct.uv) {
          return direct.uv;
        }
      }
      let found = null;
      const mainEl = this._mainEl;
      this._activeRaycasters.main.forEach(function (rcEl) {
        if (
          !found &&
          rcEl &&
          rcEl.components &&
          rcEl.components.raycaster &&
          typeof rcEl.components.raycaster.getIntersection === 'function'
        ) {
          const inter = rcEl.components.raycaster.getIntersection(mainEl);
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
      const uv = this._getXrMainUv(rcEl, evtUv);
      if (!uv) {
        return;
      }
      const pt = uvToCanvasPoint(uv, MAIN_CANVAS_W, MAIN_CANVAS_H);
      const region = hitTestRegions(this._regions.main, pt.x, pt.y);
      if (region && !region.disabled && region.action === 'custom-slider-track' && region.payload) {
        const sp = region.payload;
        const nextVal = computeSliderValueFromX(pt.x, sp.trackX, sp.trackW, sp.min, sp.max, sp.step);
        this._sliderDrag = {
          id: sp.id,
          item: sp.item,
          trackX: sp.trackX,
          trackW: sp.trackW,
          min: sp.min,
          max: sp.max,
          step: sp.step,
          value: nextVal,
          lastClientX: 0,
          lastCanvasX: pt.x,
          source: 'xr',
          pointerId: undefined,
          rcEl: rcEl || null
        };
        if (sp.item && typeof sp.item.onInput === 'function') {
          sp.item.onInput(nextVal, this);
        }
        this._markDirty(true, false);
        this._renderMain();
        return;
      }
      if (
        region &&
        !region.disabled &&
        region.action === 'custom-sortable-drag' &&
        region.payload &&
        region.payload.count > 1
      ) {
        const dp = region.payload;
        this._sortableDrag = {
          listId: dp.listId,
          fromIndex: dp.index,
          toIndex: dp.index,
          count: dp.count,
          startCanvasY: pt.y,
          currentCanvasY: pt.y,
          lastClientY: 0,
          pointerOffsetY: Math.max(0, Math.min(dp.cardH, pt.y - dp.cardY)),
          cardX: dp.cardX,
          cardW: dp.cardW,
          cardH: dp.cardH,
          title: dp.title,
          subtitle: dp.subtitle,
          badge: dp.badge,
          active: false,
          source: 'xr',
          pointerId: undefined,
          rcEl: rcEl || null,
          onReorder: dp.onReorder
        };
        return;
      }
      this._xrDrag = {
        rcEl: rcEl || null,
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        lastCanvasY: pt.y,
        inContent: this._isPointInScrollableArea(pt),
        dragging: false
      };
    },

    _endXrDrag: function (rcEl) {
      if (this._sliderDrag && this._sliderDrag.source === 'xr') {
        if (!rcEl || !this._sliderDrag.rcEl || this._sliderDrag.rcEl === rcEl) {
          const sd = this._sliderDrag;
          this._sliderDrag = null;
          this._suppressNextXrClickUntil = Date.now() + 250;
          if (sd.item && typeof sd.item.onChange === 'function') {
            sd.item.onChange(sd.value, this);
          }
          this._markDirty(true, false);
          if (this.isOpen) {
            this._renderMain();
          }
        }
        return;
      }
      if (this._sortableDrag && this._sortableDrag.source === 'xr') {
        if (!rcEl || !this._sortableDrag.rcEl || this._sortableDrag.rcEl === rcEl) {
          const dd = this._sortableDrag;
          this._sortableDrag = null;
          if (dd.active) {
            this._suppressNextXrClickUntil = Date.now() + 250;
            if (dd.toIndex !== dd.fromIndex && typeof dd.onReorder === 'function') {
              dd.onReorder(dd.fromIndex, dd.toIndex, this);
            }
          }
          this._markDirty(true, false);
          if (this.isOpen) {
            this._renderMain();
          }
        }
        return;
      }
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
      const rcEl = evt && evt.detail && (evt.detail.cursorEl || evt.detail.el);
      const uv = evt && evt.detail && evt.detail.intersection && evt.detail.intersection.uv;
      this._startXrDrag(rcEl || null, uv || null);
    },

    _onMainXrMouseUp: function (evt) {
      const rcEl = evt && evt.detail && (evt.detail.cursorEl || evt.detail.el);
      this._endXrDrag(rcEl || null);
    },

    _makeRayEnterHandler: function (target) {
      const self = this;
      return function (evt) {
        const rcEl = evt && evt.detail && evt.detail.el;
        if (rcEl) {
          self._activeRaycasters[target].add(rcEl);
          if (target === 'main') {
            self._attachXrRayListener(rcEl);
          }
        }
      };
    },

    _makeRayLeaveHandler: function (target) {
      const self = this;
      return function (evt) {
        const rcEl = evt && evt.detail && evt.detail.el;
        if (rcEl) {
          self._activeRaycasters[target].delete(rcEl);
          if (target === 'main') {
            self._detachXrRayListener(rcEl);
            if (self._sliderDrag && self._sliderDrag.source === 'xr' && self._sliderDrag.rcEl === rcEl) {
              self._endXrDrag(rcEl);
            }
            if (self._sortableDrag && self._sortableDrag.source === 'xr' && self._sortableDrag.rcEl === rcEl) {
              self._endXrDrag(rcEl);
            }
            if (self._xrDrag && self._xrDrag.rcEl === rcEl) {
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
      const self = this;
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
        let uv = evt && evt.detail && evt.detail.intersection && evt.detail.intersection.uv;
        if (!uv) {
          const planeEl = target === 'main' ? self._mainEl : self._kbEl;
          self._activeRaycasters[target].forEach(function (rcEl) {
            if (
              !uv &&
              rcEl.components &&
              rcEl.components.raycaster &&
              typeof rcEl.components.raycaster.getIntersection === 'function'
            ) {
              const inter = rcEl.components.raycaster.getIntersection(planeEl);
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
      const set = this._activeRaycasters[target];
      if (!set || set.size === 0 || !planeEl) {
        return;
      }
      let foundUv = null;
      const activeDragRc =
        target === 'main'
          ? (this._sliderDrag && this._sliderDrag.rcEl) ||
            (this._sortableDrag && this._sortableDrag.rcEl) ||
            (this._xrDrag && this._xrDrag.rcEl) ||
            null
          : null;
      if (
        activeDragRc &&
        activeDragRc.components &&
        activeDragRc.components.raycaster &&
        typeof activeDragRc.components.raycaster.getIntersection === 'function'
      ) {
        const dragInter = activeDragRc.components.raycaster.getIntersection(planeEl);
        if (dragInter && dragInter.uv) {
          foundUv = dragInter.uv;
        }
      }
      if (!foundUv) {
        set.forEach(function (rcEl) {
          if (foundUv) {
            return;
          }
          const rc = rcEl && rcEl.components && rcEl.components.raycaster;
          if (rc && typeof rc.getIntersection === 'function') {
            const inter = rc.getIntersection(planeEl);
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
      const pt = uvToCanvasPoint(foundUv, width, height);

      if (target === 'main' && this._sliderDrag && this._sliderDrag.source === 'xr') {
        const sd = this._sliderDrag;
        const nextVal = computeSliderValueFromX(pt.x, sd.trackX, sd.trackW, sd.min, sd.max, sd.step);
        if (nextVal !== sd.value) {
          sd.value = nextVal;
          if (sd.item && typeof sd.item.onInput === 'function') {
            sd.item.onInput(nextVal, this);
          }
          this._markDirty(true, false);
        }
        return;
      }

      if (target === 'main' && this._sortableDrag && this._sortableDrag.source === 'xr') {
        const dd = this._sortableDrag;
        dd.currentCanvasY = pt.y;
        if (!dd.active && Math.abs(pt.y - dd.startCanvasY) > 10) {
          dd.active = true;
          this._setHover('main', null);
        }
        if (dd.active) {
          const scrollBounds = this._getActiveScrollBounds();
          if (pt.y < scrollBounds.top + 34 && scrollBounds.scrollY > 0) {
            this._scrollBy(-14);
          } else if (pt.y > scrollBounds.bottom - 34 && scrollBounds.scrollY < scrollBounds.maxScrollY) {
            this._scrollBy(14);
          }
          const dragCenterY = pt.y - dd.pointerOffsetY + dd.cardH / 2;
          const slots = this._sortableSlots[dd.listId] || [];
          dd.toIndex = computeSortableDropIndex(dragCenterY, slots, dd.toIndex, dd.count);
          this._markDirty(true, false);
        }
        return;
      }

      if (target === 'main' && this._xrDrag) {
        const drag = this._xrDrag;
        const dx = pt.x - drag.startCanvasX;
        const dy = pt.y - drag.startCanvasY;
        if (!drag.dragging && Math.sqrt(dx * dx + dy * dy) > XR_DRAG_SLOP_PX) {
          drag.dragging = true;
          this._setHover('main', null);
        }
        if (drag.dragging && drag.inContent) {
          const deltaY = drag.lastCanvasY - pt.y;
          drag.lastCanvasY = pt.y;
          if (Math.abs(deltaY) > 0.01) {
            this._scrollBy(deltaY);
          }
          return;
        }
      }

      const region = hitTestRegions(this._regions[target], pt.x, pt.y);
      this._setHover(target, region ? region.id : null);
    },

    _onKeyDown: function (evt) {
      if (!evt) {
        return;
      }
      if (isEditableDomElement(evt.target)) {
        return;
      }

      const key = evt.key || '';
      const typing = this._isTypingActive();

      if (typing) {
        if (evt.ctrlKey || evt.metaKey || evt.altKey) {
          return;
        }
        if (key === 'Escape') {
          evt.preventDefault();
          if (this._modal) {
            if (this._modal.dismissible) {
              this.closeModal('escape');
            } else {
              this._blurInput();
            }
          } else if (this._activePanelId === 'saved-sites' && this._mode === 'add') {
            this._cancelForm();
          } else {
            this._blurInput();
          }
          return;
        }
        if (key === 'Enter') {
          evt.preventDefault();
          this._submitActiveInput();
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

      if (this.isOpen && key === 'Escape') {
        evt.preventDefault();
        if (this._modal) {
          if (this._modal.dismissible) {
            this.closeModal('escape');
          }
        } else if (this._activePanelId === 'saved-sites' && this._mode === 'add') {
          this._cancelForm();
        } else {
          this.close();
        }
        return;
      }

      const toggleKey = (this.data.toggleKey || 'm').toLowerCase();
      if (toggleKey && key.toLowerCase() === toggleKey) {
        evt.preventDefault();
        this.toggle();
        return;
      }

      if (this.isOpen) {
        const scrollBounds = this._getActiveScrollBounds();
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
          this._scrollBy(Math.floor(scrollBounds.viewH * 0.85));
          return;
        }
        if (key === 'PageUp') {
          evt.preventDefault();
          this._scrollBy(-Math.floor(scrollBounds.viewH * 0.85));
          return;
        }
        if (key === 'Home') {
          evt.preventDefault();
          this._scrollTo(0);
          return;
        }
        if (key === 'End') {
          evt.preventDefault();
          this._scrollTo(scrollBounds.maxScrollY);
          return;
        }
        if (!this._modal && (key === 'ArrowLeft' || key === 'ArrowRight')) {
          const panels = this.getPanels();
          if (panels.length > 1) {
            let curIdx = -1;
            for (let pi = 0; pi < panels.length; pi++) {
              if (panels[pi].id === this._activePanelId) {
                curIdx = pi;
                break;
              }
            }
            const step = key === 'ArrowRight' ? 1 : -1;
            const nextIdx = Math.max(0, Math.min(panels.length - 1, curIdx + step));
            if (nextIdx !== curIdx && nextIdx >= 0) {
              evt.preventDefault();
              this.selectPanel(panels[nextIdx].id);
            }
          }
        }
      }
    },

    _onPaste: function (evt) {
      if (!this._isTypingActive()) {
        return;
      }
      if (isEditableDomElement(evt.target)) {
        return;
      }
      const text =
        evt.clipboardData && typeof evt.clipboardData.getData === 'function' ? evt.clipboardData.getData('text') : '';
      if (!text) {
        return;
      }
      evt.preventDefault();
      this._appendToField(text.replace(/[\r\n]+/g, ' ').trim());
    },

    _regionAtUv: function (target, uv) {
      if (!uv) {
        return null;
      }
      const w = target === 'main' ? MAIN_CANVAS_W : KB_CANVAS_W;
      const h = target === 'main' ? MAIN_CANVAS_H : KB_CANVAS_H;
      const pt = uvToCanvasPoint(uv, w, h);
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
      const region = this._regionAtUv(target, uv);
      if (!region) {
        if (target === 'main' && this._focusedInput && this._focusedInput.scope !== 'add-site') {
          this._blurInput();
        }
        return false;
      }
      const now = Date.now();
      if (
        this._lastActivation.regionId === region.id &&
        this._lastActivation.source !== source &&
        now - this._lastActivation.time < CLICK_DEDUPE_MS
      ) {
        return false;
      }
      this._lastActivation = { time: now, regionId: region.id, source };
      this._handleRegionAction(region);
      return true;
    },

    _focusInputWidget: function (payload, openKeyboard) {
      if (!payload || !payload.id) {
        return;
      }
      const prevId = this._focusedInput ? this._focusedInput.id : null;
      const value =
        typeof payload.value === 'string'
          ? payload.value
          : payload.item && typeof payload.item.value === 'string'
            ? payload.item.value
            : '';
      this._focusedInput = {
        id: payload.id,
        scope: payload.scope || (this._modal ? 'modal' : 'panel'),
        item: payload.item || null,
        value,
        maxLength:
          typeof payload.maxLength === 'number' && payload.maxLength > 0 ? payload.maxLength : DEFAULT_MAX_INPUT_LENGTH
      };
      if (openKeyboard === true) {
        this._keyboardVisible = true;
      } else if (openKeyboard === 'toggle') {
        this._keyboardVisible = prevId === payload.id ? !this._keyboardVisible : true;
      } else if (this._isInXr()) {
        this._keyboardVisible = true;
      }
      this._syncKeyboardVisibility();
      this._syncLayoutForMode();
      this._updateHitTargets();
      this._markDirty(true, true);
      if (this.isOpen) {
        this._renderMain();
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
    },

    _blurInput: function () {
      if (!this._focusedInput && !this._keyboardVisible) {
        return;
      }
      this._focusedInput = null;
      this._keyboardVisible = false;
      this._syncKeyboardVisibility();
      this._syncLayoutForMode();
      this._updateHitTargets();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _blurNonFormInput: function () {
      if (this._focusedInput && this._focusedInput.scope !== 'add-site') {
        this._focusedInput = null;
        this._keyboardVisible = false;
        this._syncKeyboardVisibility();
        this._syncLayoutForMode();
        this._updateHitTargets();
      }
    },

    _handleRegionAction: function (region) {
      const action = region.action;
      const payload = region.payload;
      if (
        action !== 'custom-input-focus' &&
        action !== 'custom-input-kb' &&
        action !== 'toggle-keyboard' &&
        action !== 'kb-char' &&
        action !== 'kb-backspace' &&
        action !== 'kb-clear' &&
        action !== 'kb-shift' &&
        action !== 'kb-submit' &&
        action !== 'modal-card-eat'
      ) {
        this._blurNonFormInput();
      }

      if (action === 'modal-card-eat') {
        if (this._focusedInput && this._focusedInput.scope === 'modal') {
          this._blurInput();
        }
        return;
      }
      if (action === 'modal-backdrop') {
        if (this._modal && this._modal.dismissible) {
          this.closeModal('backdrop');
        }
        return;
      }
      if (action === 'modal-close') {
        if (this._modal && this._modal.dismissible) {
          this.closeModal('close-button');
        }
        return;
      }
      if (action === 'modal-action') {
        if (payload && !payload.disabled) {
          if (typeof payload.onClick === 'function') {
            payload.onClick(this);
          }
          if (payload.closeOnClick && this._modal) {
            this.closeModal('action');
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'close') {
        this._suppressCanvasInputUntil = Date.now() + 220;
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
        this.addCurrentPage();
        return;
      }
      if (action === 'open-add') {
        this._mode = 'add';
        this._scrollY = 0;
        this._maxScrollY = 0;
        this._formUrl = '';
        this._formError = '';
        this._focusedInput = {
          id: 'field-url',
          scope: 'add-site',
          item: null,
          value: '',
          maxLength: MAX_URL_LENGTH
        };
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
        this.placePortal(payload);
        return;
      }
      if (action === 'forget-site') {
        const targetSite = this._findSite(payload);
        if (!targetSite) {
          return;
        }
        const self = this;
        this.openModal({
          id: 'confirm-forget-site',
          title: 'Forget site?',
          subtitle: targetSite.title,
          width: 620,
          items: [
            {
              type: 'text',
              text: formatDisplayUrl(targetSite),
              tone: 'muted'
            }
          ],
          actions: [
            {
              id: 'modal-forget-cancel',
              label: 'Cancel',
              variant: 'secondary',
              onClick: function () {
                self.closeModal('cancel');
              }
            },
            {
              id: 'modal-forget-confirm',
              label: 'Forget',
              variant: 'danger',
              onClick: function () {
                self.removeSite(targetSite.id);
                self._setStatus('Forgot ' + targetSite.title, 'info');
                self.closeModal('confirm');
              }
            }
          ]
        });
        return;
      }
      if (action === 'custom-input-focus') {
        this._focusInputWidget(payload, false);
        return;
      }
      if (action === 'custom-input-kb') {
        this._focusInputWidget(payload, 'toggle');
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
        this._clearActiveField();
        return;
      }
      if (action === 'kb-shift') {
        this._kbShift = !this._kbShift;
        this._markDirty(false, true);
        this._renderKeyboard();
        return;
      }
      if (action === 'kb-submit') {
        this._submitActiveInput();
        return;
      }

      if (action === 'custom-slider-track' || action === 'custom-sortable-drag') {
        return;
      }
      if (action === 'custom-slider-step') {
        if (payload && payload.item && !payload.item.disabled) {
          const item = payload.item;
          const min = typeof item.min === 'number' && isFinite(item.min) ? item.min : 0;
          const max = typeof item.max === 'number' && isFinite(item.max) ? item.max : 100;
          const step = typeof item.step === 'number' && isFinite(item.step) && item.step > 0 ? item.step : 1;
          const cur = typeof item.value === 'number' && isFinite(item.value) ? item.value : min;
          const next = clampSliderValue(cur + payload.delta, min, max, step);
          item.value = next;
          if (typeof item.onChange === 'function') {
            item.onChange(next, this);
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-stepper-step') {
        if (payload && payload.item && !payload.item.disabled) {
          const item = payload.item;
          const min = typeof item.min === 'number' && isFinite(item.min) ? item.min : 0;
          const max = typeof item.max === 'number' && isFinite(item.max) ? item.max : 100;
          const step = typeof item.step === 'number' && isFinite(item.step) && item.step > 0 ? item.step : 1;
          const cur = typeof item.value === 'number' && isFinite(item.value) ? item.value : min;
          const next = clampSliderValue(cur + payload.delta, min, max, step);
          if (next !== cur) {
            item.value = next;
            if (typeof item.onChange === 'function') {
              item.onChange(next, this);
            }
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-checkbox') {
        if (payload && !payload.disabled) {
          const current = Boolean(payload.checked !== undefined ? payload.checked : payload.value);
          const nextVal = !current;
          payload.checked = nextVal;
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
      if (action === 'custom-radio-select') {
        if (payload && payload.item && !payload.item.disabled) {
          if (payload.item.value !== payload.value) {
            payload.item.value = payload.value;
            if (typeof payload.item.onChange === 'function') {
              payload.item.onChange(payload.value, this);
            }
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-segmented-select') {
        if (payload && payload.item && !payload.item.disabled) {
          if (payload.item.value !== payload.value || payload.item.allowReselect) {
            payload.item.value = payload.value;
            if (typeof payload.item.onChange === 'function') {
              payload.item.onChange(payload.value, this);
            }
          }
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-sortable-move') {
        if (payload && typeof payload.onReorder === 'function' && payload.fromIndex !== payload.toIndex) {
          payload.onReorder(payload.fromIndex, payload.toIndex, this);
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-sortable-action') {
        if (payload && typeof payload.onAction === 'function') {
          payload.onAction(this);
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
        return;
      }
      if (action === 'custom-banner-action') {
        if (payload && !payload.disabled && typeof payload.onAction === 'function') {
          payload.onAction(this);
        }
        this._markDirty(true, false);
        if (this.isOpen) {
          this._renderMain();
        }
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
        if (payload && !payload.disabled) {
          const nextVal = !payload.value;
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
          const saved = this.addSite(payload.url, payload.label);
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

    _setActiveInputValue: function (nextValue) {
      if (!this._focusedInput) {
        return;
      }
      const fi = this._focusedInput;
      const clamped = nextValue.length > fi.maxLength ? nextValue.slice(0, fi.maxLength) : nextValue;
      fi.value = clamped;
      if (fi.scope === 'add-site') {
        this._formUrl = clamped;
        this._formError = '';
      } else if (fi.item) {
        fi.item.value = clamped;
        if (typeof fi.item.onChange === 'function') {
          fi.item.onChange(clamped, this);
        }
      }
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _appendToField: function (text) {
      if (!text || !this._focusedInput) {
        return;
      }
      const cur =
        this._focusedInput.scope === 'add-site'
          ? this._formUrl
          : typeof this._focusedInput.value === 'string'
            ? this._focusedInput.value
            : '';
      this._setActiveInputValue(cur + text);
      if (this._kbShift) {
        this._kbShift = false;
        this._dirtyKeyboard = true;
        if (this._isKeyboardActive()) {
          this._renderKeyboard();
        }
      }
    },

    _backspaceField: function () {
      if (!this._focusedInput) {
        return;
      }
      const cur =
        this._focusedInput.scope === 'add-site'
          ? this._formUrl
          : typeof this._focusedInput.value === 'string'
            ? this._focusedInput.value
            : '';
      this._setActiveInputValue(cur.slice(0, -1));
    },

    _clearActiveField: function () {
      if (!this._focusedInput) {
        return;
      }
      this._setActiveInputValue('');
    },

    _submitActiveInput: function () {
      if (!this._focusedInput) {
        return;
      }
      if (this._focusedInput.scope === 'add-site') {
        this._submitForm();
        return;
      }
      const fi = this._focusedInput;
      const val = typeof fi.value === 'string' ? fi.value : '';
      if (fi.item && typeof fi.item.onSubmit === 'function') {
        fi.item.onSubmit(val, this);
      }
      this._keyboardVisible = false;
      this._syncKeyboardVisibility();
      this._syncLayoutForMode();
      this._updateHitTargets();
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _cancelForm: function () {
      this._mode = 'list';
      this._formError = '';
      this._focusedInput = null;
      this._keyboardVisible = false;
      this._syncKeyboardVisibility();
      this._applyResponsiveFit();
      this._updateHitTargets();
      this._markDirty(true, false);
      this._renderMain();
    },

    _submitForm: function () {
      if (this._mode === 'add') {
        const check = normalizeHttpsUrl(this._formUrl, true);
        if (!check.ok) {
          this._formError = check.error;
          this._markDirty(true, false);
          this._renderMain();
          return;
        }
        const existing = this._findSiteByUrl(check.url);
        if (existing) {
          this._setStatus('Already saved: ' + existing.title, 'info');
          this._cancelForm();
          return;
        }
        const added = this.addSite(check.url, check.defaultTitle);
        if (added) {
          this._setStatus('Saved ' + added.title, 'success');
        }
        this._cancelForm();
      }
    },

    _ensureValidActivePanel: function () {
      const panels = this.getPanels();
      for (let i = 0; i < panels.length; i++) {
        if (panels[i].id === this._activePanelId) {
          return;
        }
      }
      this._activePanelId = 'saved-sites';
      this._mode = 'list';
    },

    _findSiteByUrl: function (normalizedUrl) {
      for (let i = 0; i < this._sites.length; i++) {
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
      for (let i = 0; i < this._sites.length; i++) {
        if (this._sites[i].id === idOrUrl || this._sites[i].url === idOrUrl) {
          return i;
        }
      }
      const check = normalizeHttpsUrl(idOrUrl, false);
      if (check.ok) {
        for (let j = 0; j < this._sites.length; j++) {
          if (this._sites[j].url === check.url) {
            return j;
          }
        }
      }
      return -1;
    },

    _findSite: function (idOrUrl) {
      const idx = this._findSiteIndex(idOrUrl);
      return idx >= 0 ? this._sites[idx] : null;
    },

    _persistSites: function () {
      this._storage.writeJson(this.data.storageKey, this._sites);
      this.storageAvailable = this._storage.isAvailable();
    },

    _ensureActiveTabVisible: function () {
      const panels = this.getPanels();
      let activeIdx = -1;
      for (let i = 0; i < panels.length; i++) {
        if (panels[i].id === this._activePanelId) {
          activeIdx = i;
          break;
        }
      }
      this._tabOffset = clampTabOffset(this._tabOffset, panels.length, MAX_VISIBLE_TABS, activeIdx, true);
    },

    _shiftTabs: function (delta) {
      const panels = this.getPanels();
      const next = clampTabOffset(this._tabOffset + delta, panels.length, MAX_VISIBLE_TABS, -1, false);
      if (next === this._tabOffset) {
        return;
      }
      this._tabOffset = next;
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _getActiveScrollBounds: function () {
      if (this._modal && this._modalBodyRect) {
        return {
          top: this._modalBodyRect.y,
          bottom: this._modalBodyRect.y + this._modalBodyRect.h,
          viewH: this._modalBodyRect.h,
          scrollY: this._modalScrollY,
          maxScrollY: this._modalMaxScrollY
        };
      }
      return {
        top: CONTENT_TOP,
        bottom: CONTENT_BOTTOM,
        viewH: CONTENT_HEIGHT,
        scrollY: this._scrollY,
        maxScrollY: this._maxScrollY
      };
    },

    _scrollBy: function (deltaPx) {
      if (typeof deltaPx !== 'number' || !isFinite(deltaPx) || deltaPx === 0) {
        return;
      }
      const cur = this._modal ? this._modalScrollY : this._scrollY;
      this._scrollTo(cur + deltaPx);
    },

    _scrollTo: function (nextY) {
      if (this._modal) {
        const clampedModal = Math.max(0, Math.min(this._modalMaxScrollY, nextY));
        if (Math.abs(clampedModal - this._modalScrollY) < 0.01) {
          return;
        }
        this._modalScrollY = clampedModal;
      } else {
        const clamped = Math.max(0, Math.min(this._maxScrollY, nextY));
        if (Math.abs(clamped - this._scrollY) < 0.01) {
          return;
        }
        this._scrollY = clamped;
      }
      this._markDirty(true, false);
      if (this.isOpen) {
        this._renderMain();
      }
    },

    _beginClipRect: function (ctx, x, y, w, h) {
      this._activeClipRect = { left: x, right: x + w, top: y, bottom: y + h };
      if (typeof ctx.save === 'function') {
        ctx.save();
      }
      if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
      }
    },

    _beginContentClip: function (ctx) {
      this._beginClipRect(ctx, CONTENT_LEFT, CONTENT_TOP, CONTENT_WIDTH, CONTENT_HEIGHT);
    },

    _endContentClip: function (ctx) {
      this._activeClipRect = null;
      if (typeof ctx.restore === 'function') {
        ctx.restore();
      }
    },

    _drawScrollbar: function (ctx, x, top, height, scrollY, maxScrollY) {
      if (maxScrollY <= 1 || height <= 20) {
        return;
      }
      const c = this._theme.colors;
      const trackW = 5;
      const totalH = height + maxScrollY;
      const thumbH = Math.max(36, Math.round((height / totalH) * height));
      const frac = scrollY / maxScrollY;
      const thumbY = top + Math.round(frac * (height - thumbH));
      fillRoundRect(ctx, x, top + 4, trackW, height - 8, 3, c.scrollbarTrack);
      fillRoundRect(ctx, x, thumbY, trackW, thumbH, 3, c.scrollbarThumb);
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
      const CustomEventCtor = global.CustomEvent;
      let evt;
      if (typeof CustomEventCtor === 'function') {
        evt = new CustomEventCtor(name, { bubbles: true, detail });
      } else {
        evt = { type: name, bubbles: true, detail };
      }
      this.el.dispatchEvent(evt);
    },

    _addRegion: function (target, region) {
      const clipped =
        target === 'main' && this._activeClipRect ? clipRegionToRect(region, this._activeClipRect) : region;
      if (clipped) {
        this._regions[target].push(clipped);
      }
    },

    _drawButton: function (ctx, target, opts) {
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;
      const hovered = this._hoveredRegion[target] === opts.id && !opts.disabled;
      let fill = opts.fill || c.secondary;
      let hoverFill = opts.hoverFill || c.secondaryHover;
      let textColor = opts.textColor || c.text;
      let stroke = opts.stroke || c.surfaceBorder;

      if (opts.variant === 'primary' || opts.variant === 'active') {
        fill = c.accent;
        hoverFill = c.accentHover;
        stroke = c.accentBorder;
      } else if (opts.variant === 'danger') {
        fill = c.danger;
        hoverFill = c.dangerHover;
        stroke = c.dangerBorder;
      } else if (opts.variant === 'ghost') {
        fill = c.ghostBg;
        hoverFill = c.ghostHover;
        stroke = opts.stroke !== undefined ? opts.stroke : c.surfaceBorder;
      }

      if (opts.disabled) {
        fill = c.disabledBg;
        textColor = c.disabledText;
        stroke = c.disabledBorder;
      }

      fillRoundRect(
        ctx,
        opts.x,
        opts.y,
        opts.w,
        opts.h,
        opts.radius !== undefined ? opts.radius : r.control,
        hovered ? hoverFill : fill,
        hovered ? c.focusRing : stroke,
        hovered ? b.focus : b.normal
      );

      if (opts.icon === 'close') {
        drawCloseIcon(ctx, opts.x + opts.w / 2, opts.y + opts.h / 2, opts.iconSize || 16, textColor);
      } else if (
        opts.icon === 'chevron-left' ||
        opts.icon === 'chevron-right' ||
        opts.icon === 'chevron-up' ||
        opts.icon === 'chevron-down'
      ) {
        const dir = opts.icon.slice('chevron-'.length);
        drawChevronIcon(ctx, opts.x + opts.w / 2, opts.y + opts.h / 2, dir, opts.iconSize || 14, textColor);
      } else if (opts.icon === 'keyboard') {
        drawKeyboardIcon(ctx, opts.x + opts.w / 2, opts.y + opts.h / 2, textColor);
      } else {
        ctx.fillStyle = textColor;
        ctx.font =
          (opts.fontWeight || '600') +
          ' ' +
          (opts.fontSize || 21) +
          'px ' +
          (opts.fontFamily || this._theme.fonts.sans);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = truncateText(ctx, opts.label, opts.w - 18);
        ctx.fillText(label, opts.x + opts.w / 2, opts.y + opts.h / 2 + 1);
      }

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
      const ctx = this._mainCtx;
      if (!ctx) {
        return;
      }
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;

      ctx.setTransform(CANVAS_DPR, 0, 0, CANVAS_DPR, 0, 0);
      ctx.clearRect(0, 0, MAIN_CANVAS_W, MAIN_CANVAS_H);

      const modalOpen = Boolean(this._modal);
      const savedHover = this._hoveredRegion.main;
      if (modalOpen) {
        this._hoveredRegion.main = null;
      }
      this._regions.main = [];

      fillRoundRect(ctx, 2, 2, MAIN_CANVAS_W - 4, MAIN_CANVAS_H - 4, r.panel, c.bg, c.panelBorder, b.panel);

      this._renderHeader(ctx);

      ctx.strokeStyle = c.divider;
      ctx.lineWidth = b.normal;
      ctx.beginPath();
      ctx.moveTo(24, 88);
      ctx.lineTo(MAIN_CANVAS_W - 24, 88);
      ctx.stroke();

      if (this._activePanelId === 'saved-sites') {
        if (this._mode === 'list' || (this.data.requireExtension && !this.isExtensionTrusted())) {
          this._renderSavedSitesList(ctx);
        } else {
          this._renderSiteForm(ctx);
        }
      } else {
        this._renderCustomPanel(ctx);
      }

      if (modalOpen) {
        this._hoveredRegion.main = savedHover;
        this._regions.main = [];
        this._renderModalOverlay(ctx);
      }

      if (this._mainMeshBundle && this._mainMeshBundle.texture) {
        this._mainMeshBundle.texture.needsUpdate = true;
      }
    },

    _renderHeader: function (ctx) {
      const panels = this.getPanels();
      const overflow = panels.length > MAX_VISIBLE_TABS;
      const maxOffset = Math.max(0, panels.length - MAX_VISIBLE_TABS);
      this._tabOffset = clampTabOffset(this._tabOffset, panels.length, MAX_VISIBLE_TABS, -1, false);

      const start = overflow ? this._tabOffset : 0;
      const visibleCount = overflow ? MAX_VISIBLE_TABS : panels.length;
      const end = Math.min(start + visibleCount, panels.length);

      const inXr = this._isInXr();
      const showShortcutHint = inXr || !this._isCoarseTouchOnly();
      let tabX = overflow ? 80 : 26;
      const tabGap = overflow ? 8 : 10;
      const nextBtnX = showShortcutHint ? 830 : 882;
      const stripRight = overflow ? nextBtnX - 8 : showShortcutHint ? 878 : 928;
      const available = stripRight - tabX;
      const tabW = Math.min(200, Math.floor((available + tabGap) / Math.max(1, end - start)) - tabGap);

      if (overflow) {
        const atStart = this._tabOffset <= 0;
        const atEnd = this._tabOffset >= maxOffset;
        this._drawButton(ctx, 'main', {
          id: 'btn-tabs-prev',
          x: 26,
          y: 20,
          w: 46,
          h: 48,
          icon: 'chevron-left',
          iconSize: 15,
          variant: 'ghost',
          disabled: atStart,
          action: 'tabs-prev'
        });
        this._drawButton(ctx, 'main', {
          id: 'btn-tabs-next',
          x: nextBtnX,
          y: 20,
          w: 46,
          h: 48,
          icon: 'chevron-right',
          iconSize: 15,
          variant: 'ghost',
          disabled: atEnd,
          action: 'tabs-next'
        });
      }

      for (let i = start; i < end; i++) {
        const panel = panels[i];
        const isActive = panel.id === this._activePanelId;
        this._drawButton(ctx, 'main', {
          id: 'tab-' + panel.id,
          x: tabX,
          y: 20,
          w: tabW,
          h: 48,
          label: panel.title,
          fontSize: overflow ? 19 : 20,
          variant: isActive ? 'active' : 'ghost',
          action: 'select-panel',
          payload: panel.id
        });
        tabX += tabW + tabGap;
      }

      if (showShortcutHint) {
        if (inXr) {
          drawVrButtonIcon(ctx, 908, 44, 17, 'Y', this._theme);
        } else {
          drawKeycapIcon(ctx, 908, 44, 34, this._getToggleKeyLabel(), this._theme);
        }
      }

      this._drawButton(ctx, 'main', {
        id: 'btn-close',
        x: 940,
        y: 20,
        w: 56,
        h: 48,
        icon: 'close',
        iconSize: 16,
        variant: 'ghost',
        action: 'close'
      });
    },

    _renderSavedSitesLocked: function (ctx) {
      const c = this._theme.colors;
      const r = this._theme.radii;
      const sp = this._theme.spacing;
      this._scrollY = 0;
      this._maxScrollY = 0;
      const contentW = MAIN_CANVAS_W - sp.padX * 2;
      this._beginContentClip(ctx);
      const self = this;
      const bannerItem = {
        id: 'saved-sites-extension',
        tone: 'info',
        text: 'Install the browser extension to save sites across worlds.',
        actionLabel: 'Get extension',
        onAction: function () {
          self.openExtensionInstall();
        }
      };
      let y = CONTENT_TOP + sp.padY;
      y += this._drawBannerCard(ctx, bannerItem, sp.padX, y, contentW, null, 'saved-sites-banner') + 16;

      this._drawButton(ctx, 'main', {
        id: 'btn-save-current',
        x: sp.padX,
        y,
        w: 248,
        h: 52,
        label: '+ Save this site',
        fontSize: 20,
        variant: 'primary',
        disabled: true,
        action: 'save-current'
      });
      this._drawButton(ctx, 'main', {
        id: 'btn-open-add',
        x: sp.padX + 260,
        y,
        w: 204,
        h: 52,
        label: '+ Add site',
        fontSize: 20,
        variant: 'secondary',
        disabled: true,
        action: 'open-add'
      });
      y += 52 + 16;

      fillRoundRect(ctx, sp.padX, y, contentW, 120, r.card, c.disabledBg, c.disabledBorder, this._theme.borders.normal);
      ctx.setLineDash([8, 8]);
      roundRectPath(ctx, sp.padX + 8, y + 8, contentW - 16, 104, r.small);
      ctx.strokeStyle = c.disabledBorder;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = c.dim;
      ctx.font = '600 22px ' + this._theme.fonts.sans;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Extension required', sp.padX + contentW / 2, y + 48);
      ctx.font = '500 17px ' + this._theme.fonts.sans;
      ctx.fillText(
        'Saved sites follow you between worlds once the extension trusts this site.',
        sp.padX + contentW / 2,
        y + 80
      );
      this._endContentClip(ctx);
    },

    _renderSavedSitesList: function (ctx) {
      if (this.data.requireExtension && !this.isExtensionTrusted()) {
        this._renderSavedSitesLocked(ctx);
        return;
      }
      const c = this._theme.colors;
      const r = this._theme.radii;
      const sp = this._theme.spacing;
      const topPad = sp.padY;
      const actionH = 52;
      let bannerText = this._statusTone === 'error' || this._statusTone === 'warn' ? this._statusMessage : '';
      let bannerTone = this._statusTone;
      if (!bannerText && !this.storageAvailable) {
        bannerText = 'Session only — storage unavailable.';
        bannerTone = 'warn';
      }

      let listOffset = topPad + actionH + 16;
      if (bannerText) {
        listOffset += 46;
      }

      const cardH = 100;
      const cardGap = 12;
      const bottomPad = 16;
      const totalContentH =
        this._sites.length === 0
          ? listOffset + 136
          : listOffset + this._sites.length * cardH + Math.max(0, this._sites.length - 1) * cardGap + bottomPad;

      this._maxScrollY = Math.max(0, totalContentH - CONTENT_HEIGHT);
      if (this._scrollY > this._maxScrollY) {
        this._scrollY = this._maxScrollY;
      }
      if (this._scrollY < 0) {
        this._scrollY = 0;
      }

      this._beginContentClip(ctx);

      const actionY = CONTENT_TOP + topPad - this._scrollY;
      if (actionY + actionH > CONTENT_TOP && actionY < CONTENT_BOTTOM) {
        this._drawButton(ctx, 'main', {
          id: 'btn-save-current',
          x: sp.padX,
          y: actionY,
          w: 248,
          h: actionH,
          label: '+ Save this site',
          fontSize: 20,
          variant: 'primary',
          action: 'save-current'
        });

        this._drawButton(ctx, 'main', {
          id: 'btn-open-add',
          x: sp.padX + 260,
          y: actionY,
          w: 204,
          h: actionH,
          label: '+ Add site',
          fontSize: 20,
          variant: 'secondary',
          action: 'open-add'
        });
      }

      if (bannerText) {
        const bannerY = actionY + actionH + 12;
        if (bannerY + 34 > CONTENT_TOP && bannerY < CONTENT_BOTTOM) {
          const tc = resolveToneColors(this._theme, bannerTone);
          fillRoundRect(ctx, sp.padX, bannerY, MAIN_CANVAS_W - sp.padX * 2, 34, r.small, tc.bg, tc.border, 1);
          ctx.fillStyle = tc.text;
          ctx.font = '500 18px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, bannerText, MAIN_CANVAS_W - sp.padX * 2 - 28), sp.padX + 14, bannerY + 18);
        }
      }

      const contentW = MAIN_CANVAS_W - sp.padX * 2 - (this._maxScrollY > 0 ? 12 : 0);

      if (this._sites.length === 0) {
        const emptyY = CONTENT_TOP + listOffset - this._scrollY;
        fillRoundRect(
          ctx,
          sp.padX,
          emptyY,
          contentW,
          120,
          r.card,
          c.surface,
          c.surfaceBorder,
          this._theme.borders.normal
        );
        ctx.fillStyle = c.muted;
        ctx.font = '600 22px ' + this._theme.fonts.sans;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No saved sites', sp.padX + contentW / 2, emptyY + 60);
        this._endContentClip(ctx);
        return;
      }

      const hasPortals = Boolean(this.el.components['aw-portals']);
      const forgetW = 114;
      const placeW = 180;
      const rightPad = 18;
      const btnGap = 12;
      const textMaxW = hasPortals
        ? contentW - 20 - placeW - forgetW - btnGap - rightPad - 18
        : contentW - 20 - forgetW - rightPad - 18;

      for (let i = 0; i < this._sites.length; i++) {
        const site = this._sites[i];
        const y = CONTENT_TOP + listOffset + i * (cardH + cardGap) - this._scrollY;
        if (y + cardH <= CONTENT_TOP || y >= CONTENT_BOTTOM) {
          continue;
        }

        fillRoundRect(ctx, sp.padX, y, contentW, cardH, r.card, c.surface, c.surfaceBorder, this._theme.borders.normal);

        ctx.fillStyle = c.text;
        ctx.font = '700 24px ' + this._theme.fonts.sans;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, site.title, textMaxW), sp.padX + 20, y + 34);

        ctx.fillStyle = c.muted;
        ctx.font = '500 18px ' + this._theme.fonts.mono;
        ctx.fillText(truncateText(ctx, formatDisplayUrl(site), textMaxW), sp.padX + 20, y + 69);

        const forgetX = sp.padX + contentW - rightPad - forgetW;
        if (hasPortals) {
          this._drawButton(ctx, 'main', {
            id: 'place-' + site.id,
            x: forgetX - btnGap - placeW,
            y: y + 22,
            w: placeW,
            h: 56,
            label: 'Place portal',
            fontSize: 20,
            variant: 'primary',
            action: 'place-portal',
            payload: site.id
          });
        }

        this._drawButton(ctx, 'main', {
          id: 'forget-' + site.id,
          x: forgetX,
          y: y + 22,
          w: forgetW,
          h: 56,
          label: 'Forget',
          fontSize: 19,
          variant: 'ghost',
          textColor: c.dangerText,
          action: 'forget-site',
          payload: site.id
        });
      }

      this._endContentClip(ctx);
      this._drawScrollbar(
        ctx,
        MAIN_CANVAS_W - 16,
        CONTENT_TOP + 6,
        CONTENT_HEIGHT - 12,
        this._scrollY,
        this._maxScrollY
      );
    },

    _renderSiteForm: function (ctx) {
      this._maxScrollY = 0;
      this._scrollY = 0;
      const c = this._theme.colors;
      const sp = this._theme.spacing;
      const contentW = MAIN_CANVAS_W - sp.padX * 2;
      this._beginContentClip(ctx);

      ctx.fillStyle = c.text;
      ctx.font = '700 26px ' + this._theme.fonts.sans;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Add site', sp.padX, 124);

      const inputY = 156;
      const inputH = this._theme.heights.input;
      this._drawInputWidget(
        ctx,
        {
          id: 'field-url',
          scope: 'add-site',
          label: 'Site address (https://)',
          value: this._formUrl,
          placeholder: 'https://greenhouse.a-worlds.org/',
          mono: true,
          error: this._formError,
          maxLength: MAX_URL_LENGTH,
          showKeyboardToggle: true
        },
        sp.padX,
        inputY,
        contentW,
        inputH
      );

      let nextY = inputY + inputH + 18;
      if (this._formError) {
        const tc = resolveToneColors(this._theme, 'danger');
        fillRoundRect(ctx, sp.padX, nextY - 6, contentW, 40, this._theme.radii.small, tc.bg, tc.border, 1);
        ctx.fillStyle = tc.text;
        ctx.font = '500 19px ' + this._theme.fonts.sans;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, this._formError, contentW - 32), sp.padX + 16, nextY + 14);
        nextY += 50;
      }

      this._drawButton(ctx, 'main', {
        id: 'btn-form-save',
        x: sp.padX,
        y: nextY,
        w: 186,
        h: 56,
        label: 'Save site',
        fontSize: 21,
        variant: 'primary',
        action: 'form-save'
      });

      this._drawButton(ctx, 'main', {
        id: 'btn-form-cancel',
        x: sp.padX + 200,
        y: nextY,
        w: 154,
        h: 56,
        label: 'Cancel',
        fontSize: 21,
        variant: 'secondary',
        action: 'form-cancel'
      });

      this._endContentClip(ctx);
    },

    _computeSegmentedLayout: function (ctx, item, containerW) {
      const options = Array.isArray(item.options) ? item.options : [];
      const hasLabel = Boolean(item.label);
      const hasSubtitle = Boolean(item.subtitle || item.description);
      const innerPad = 20;
      const trackPad = 4;
      const segMinW = 86;

      ctx.font = '600 19px ' + this._theme.fonts.sans;
      let maxOptW = segMinW;
      for (let i = 0; i < options.length; i++) {
        const lbl = options[i] && options[i].label !== undefined ? String(options[i].label) : '';
        const w = Math.ceil(measureTextWidth(ctx, lbl)) + 34;
        if (w > maxOptW) {
          maxOptW = w;
        }
      }
      const naturalTrackW = Math.max(240, maxOptW * Math.max(1, options.length) + trackPad * 2);

      if (!hasLabel) {
        return {
          mode: 'full',
          trackW: containerW,
          rowH: this._theme.heights.segmented - 12
        };
      }

      ctx.font = '600 21px ' + this._theme.fonts.sans;
      const labelNeedW = Math.min(340, Math.max(170, Math.ceil(measureTextWidth(ctx, String(item.label))) + 32));
      const maxInlineTrackW = containerW - innerPad * 2 - labelNeedW - 18;
      const stacked =
        Boolean(item.stacked) || maxInlineTrackW < Math.min(naturalTrackW, Math.max(220, options.length * 88));

      if (stacked) {
        return {
          mode: 'stacked',
          trackW: containerW - innerPad * 2,
          rowH: hasSubtitle ? this._theme.heights.segmentedStackedSub : this._theme.heights.segmentedStacked
        };
      }

      const trackW = Math.min(
        maxInlineTrackW,
        Math.max(Math.min(naturalTrackW, maxInlineTrackW), Math.min(maxInlineTrackW, 320))
      );
      return {
        mode: 'inline',
        trackW,
        rowH: hasSubtitle ? this._theme.heights.segmentedSub : this._theme.heights.segmented
      };
    },

    _measureWidgetRows: function (ctx, rawItems, opts) {
      const list = Array.isArray(rawItems) ? rawItems : [];
      const containerW = opts.containerW;
      const skipTitle = opts.skipTitleLower || '';
      const h = this._theme.heights;
      const sp = this._theme.spacing;
      const rows = [];
      let cursorY = typeof opts.topPad === 'number' ? opts.topPad : sp.padY;

      for (let idx = 0; idx < list.length; idx++) {
        const raw = list[idx];
        if (!raw || typeof raw !== 'object') {
          continue;
        }
        const type = normalizeWidgetType(raw.type);
        if (rows.length === 0 && skipTitle && type === 'heading') {
          const headingText = String(raw.text || raw.label || '')
            .trim()
            .toLowerCase();
          if (headingText && headingText === skipTitle) {
            continue;
          }
        }

        let rowH = 64;
        let gap = sp.rowGap;
        let meta = null;

        if (type === 'heading') {
          rowH = h.heading;
          gap = 6;
        } else if (type === 'text') {
          ctx.font = '400 20px ' + this._theme.fonts.sans;
          const lines = wrapTextLines(ctx, raw.text || raw.label || '', containerW - 40, 3);
          rowH = Math.max(h.text, lines.length * 26 + 26);
          meta = { lines };
        } else if (type === 'button' || type === 'button-row') {
          rowH = h.button;
        } else if (type === 'toggle') {
          rowH = raw.description || raw.subtitle ? h.toggleDesc : h.toggle;
        } else if (type === 'checkbox') {
          rowH = raw.subtitle || raw.description ? h.checkboxSub : h.checkbox;
        } else if (type === 'radio') {
          const options = Array.isArray(raw.options) ? raw.options : [];
          let totalH = raw.label ? h.radioHeader + 8 : 0;
          const optHeights = [];
          for (let oi = 0; oi < options.length; oi++) {
            const oh =
              options[oi] && (options[oi].subtitle || options[oi].description) ? h.radioOptionSub : h.radioOption;
            optHeights.push(oh);
            totalH += oh;
          }
          if (options.length === 0) {
            totalH += h.radioOption;
          }
          rowH = totalH;
          meta = { optHeights };
        } else if (type === 'segmented') {
          const segLayout = this._computeSegmentedLayout(ctx, raw, containerW);
          rowH = segLayout.rowH;
          meta = segLayout;
        } else if (type === 'slider') {
          rowH = h.slider;
        } else if (type === 'stepper') {
          rowH = raw.subtitle || raw.description ? h.stepperSub : h.stepper;
        } else if (type === 'input') {
          const hasLabel = Boolean(raw.label);
          const hasErr = Boolean(raw.error);
          rowH = (hasLabel ? h.input : h.inputNoLabel) + (hasErr ? 28 : 0);
        } else if (type === 'sortable') {
          rowH = h.sortable;
        } else if (type === 'link') {
          rowH = h.link;
        } else if (type === 'banner') {
          const bLay = this._layoutBanner(ctx, raw, containerW);
          rowH = bLay.h;
          meta = bLay;
        } else if (type === 'profile-card') {
          const pLay = this._layoutProfileCard(ctx, raw, containerW);
          rowH = pLay.h;
          meta = pLay;
        }

        rows.push({ index: idx, item: raw, type, offsetY: cursorY, h: rowH, meta });
        cursorY += rowH + gap;
      }

      const bottomPad = typeof opts.bottomPad === 'number' ? opts.bottomPad : 14;
      const totalHeight = rows.length > 0 ? cursorY - sp.rowGap + bottomPad : 0;
      return { rows, totalHeight };
    },

    _drawInputWidget: function (ctx, opts, x, y, w, _h) {
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;
      const inputId = opts.id;
      const focused = Boolean(this._focusedInput && this._focusedInput.id === inputId);
      const disabled = Boolean(opts.disabled);
      const hasLabel = Boolean(opts.label);
      const boxY = hasLabel ? y + 26 : y;
      const boxH = 62;
      const showKbBtn = opts.showKeyboardToggle !== false && !disabled;
      const kbBtnW = showKbBtn ? 54 : 0;
      const kbGap = showKbBtn ? 8 : 0;
      const fieldW = w - kbBtnW - kbGap;

      if (focused && opts.item) {
        this._focusedInput.item = opts.item;
        if (typeof opts.value === 'string') {
          this._focusedInput.value = opts.value;
        }
      }

      if (hasLabel) {
        ctx.fillStyle = c.muted;
        ctx.font = '600 18px ' + this._theme.fonts.sans;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, opts.label, w), x, y + 10);
      }

      const hovered = this._hoveredRegion.main === inputId && !disabled;
      const border = opts.error ? c.dangerHover : focused ? c.inputFocus : hovered ? c.inputHover : c.inputBorder;
      fillRoundRect(
        ctx,
        x,
        boxY,
        fieldW,
        boxH,
        r.control,
        disabled ? c.disabledBg : c.inputBg,
        border,
        focused ? b.focus : b.normal
      );

      const rawVal = typeof opts.value === 'string' ? opts.value : '';
      const hasValue = rawVal.length > 0;
      const placeholder = typeof opts.placeholder === 'string' ? opts.placeholder : '';
      const display = hasValue ? rawVal : placeholder;
      ctx.fillStyle = disabled ? c.disabledText : hasValue ? c.text : c.dim;
      ctx.font = '500 22px ' + (opts.mono ? this._theme.fonts.mono : this._theme.fonts.sans);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      const maxTextW = Math.max(40, fieldW - 34);
      let shown = display;
      if (hasValue && measureTextWidth(ctx, shown + '|') > maxTextW) {
        let cut = shown.length;
        while (cut > 1 && measureTextWidth(ctx, '...' + shown.slice(shown.length - cut) + '|') > maxTextW) {
          cut--;
        }
        shown = '...' + shown.slice(shown.length - cut);
      }
      if (focused) {
        shown = hasValue ? shown + '|' : '|';
        if (!hasValue) {
          ctx.fillStyle = c.inputFocus;
        }
      }
      ctx.fillText(shown, x + 16, boxY + boxH / 2 + 1);

      this._addRegion('main', {
        id: inputId,
        x,
        y: boxY,
        w: fieldW,
        h: boxH,
        action: 'custom-input-focus',
        payload: {
          id: inputId,
          scope: opts.scope || (this._modal ? 'modal' : 'panel'),
          item: opts.item || null,
          value: rawVal,
          maxLength: opts.maxLength
        },
        disabled
      });

      if (showKbBtn) {
        const kbActive = focused && this._keyboardVisible;
        this._drawButton(ctx, 'main', {
          id: inputId + '-kb',
          x: x + fieldW + kbGap,
          y: boxY,
          w: kbBtnW,
          h: boxH,
          icon: 'keyboard',
          variant: kbActive ? 'active' : 'ghost',
          action: 'custom-input-kb',
          payload: {
            id: inputId,
            scope: opts.scope || (this._modal ? 'modal' : 'panel'),
            item: opts.item || null,
            value: rawVal,
            maxLength: opts.maxLength
          },
          disabled
        });
      }

      if (opts.error && opts.scope !== 'add-site') {
        ctx.fillStyle = c.dangerText;
        ctx.font = '500 17px ' + this._theme.fonts.sans;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, opts.error, w), x + 4, boxY + boxH + 16);
      }
    },

    _renderWidgetRows: function (ctx, rows, opts) {
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;
      const sp = this._theme.spacing;
      const el = this._theme.elevation;
      const containerX = opts.containerX;
      const containerW = opts.containerW;
      const originY = opts.originY;
      const scrollY = opts.scrollY;
      const clipTop = opts.clipTop;
      const clipBottom = opts.clipBottom;
      const idPrefix = opts.idPrefix || 'custom';
      const scope = opts.scope || 'panel';

      this._sortableSlots = Object.create(null);
      for (let sr = 0; sr < rows.length; sr++) {
        const sEntry = rows[sr];
        if (sEntry.type === 'sortable') {
          const listId = sEntry.item.listId || 'default';
          if (!this._sortableSlots[listId]) {
            this._sortableSlots[listId] = [];
          }
          this._sortableSlots[listId].push({
            index: typeof sEntry.item.index === 'number' ? sEntry.item.index : sr,
            y: originY + sEntry.offsetY - scrollY,
            h: sEntry.h
          });
        }
      }

      for (let ri = 0; ri < rows.length; ri++) {
        const entry = rows[ri];
        const item = entry.item;
        const j = entry.index;
        const type = entry.type;
        const rowH = entry.h;
        const rowY = originY + entry.offsetY - scrollY;

        if (rowY + rowH <= clipTop || rowY >= clipBottom) {
          continue;
        }

        if (type === 'heading') {
          ctx.fillStyle = c.accentText;
          ctx.font = '700 20px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateText(ctx, item.text || item.label || '', containerW - 8),
            containerX + 2,
            rowY + rowH * 0.6
          );
        } else if (type === 'text') {
          const tc = resolveToneColors(this._theme, item.tone);
          fillRoundRect(ctx, containerX, rowY, containerW, rowH, r.card, tc.bg, tc.border, b.normal);
          ctx.fillStyle = tc.text;
          ctx.font = '400 20px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const lines = (entry.meta && entry.meta.lines) || [
            truncateText(ctx, item.text || item.label || '', containerW - 40)
          ];
          const lineH = 26;
          const startTextY = rowY + rowH / 2 - ((lines.length - 1) * lineH) / 2;
          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], containerX + 20, startTextY + li * lineH);
          }
        } else if (type === 'button') {
          this._drawButton(ctx, 'main', {
            id: idPrefix + '-btn-' + (item.id || j),
            x: containerX,
            y: rowY,
            w: containerW,
            h: rowH,
            label: item.label || 'Action',
            fontSize: 21,
            variant: item.primary ? 'primary' : item.variant || 'secondary',
            disabled: Boolean(item.disabled),
            action: 'custom-button',
            payload: item
          });
        } else if (type === 'button-row') {
          const btns = Array.isArray(item.buttons) ? item.buttons : [];
          if (btns.length > 0) {
            const btnGap = sp.buttonGap;
            let totalWeight = 0;
            for (let bi = 0; bi < btns.length; bi++) {
              totalWeight += typeof btns[bi].weight === 'number' && btns[bi].weight > 0 ? btns[bi].weight : 1;
            }
            const availW = containerW - btnGap * (btns.length - 1);
            let bx = containerX;
            for (let bi = 0; bi < btns.length; bi++) {
              const btn = btns[bi];
              const wgt = typeof btn.weight === 'number' && btn.weight > 0 ? btn.weight : 1;
              const bw =
                bi === btns.length - 1 ? containerX + containerW - bx : Math.floor(availW * (wgt / totalWeight));
              this._drawButton(ctx, 'main', {
                id: idPrefix + '-btn-' + (btn.id || j + '-' + bi),
                x: bx,
                y: rowY,
                w: bw,
                h: rowH,
                label: btn.label || 'Action',
                fontSize: 20,
                variant: btn.primary ? 'primary' : btn.variant || 'secondary',
                disabled: Boolean(btn.disabled),
                action: 'custom-button',
                payload: btn
              });
              bx += bw + btnGap;
            }
          }
        } else if (type === 'toggle') {
          const toggleId = idPrefix + '-toggle-' + (item.id || j);
          const disabled = Boolean(item.disabled);
          const hovered = this._hoveredRegion.main === toggleId && !disabled;
          const isOn = Boolean(item.value);
          const desc = item.description || item.subtitle || '';

          fillRoundRect(
            ctx,
            containerX,
            rowY,
            containerW,
            rowH,
            r.card,
            disabled ? c.disabledBg : hovered ? c.surfaceHover : c.surface,
            hovered ? c.focusRing : disabled ? c.disabledBorder : c.surfaceBorder,
            hovered ? b.focus : b.normal
          );

          const trackW = 68;
          const trackH = 36;
          const trackX = containerX + containerW - 20 - trackW;
          const trackY = rowY + (rowH - trackH) / 2;
          const textMaxW = Math.max(100, trackX - containerX - 36);

          ctx.fillStyle = disabled ? c.disabledText : c.text;
          ctx.font = '600 21px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateText(ctx, item.label || 'Setting', textMaxW),
            containerX + 20,
            desc ? rowY + 29 : rowY + rowH / 2 + 1
          );

          if (desc) {
            ctx.fillStyle = disabled ? c.disabledText : c.muted;
            ctx.font = '400 17px ' + this._theme.fonts.sans;
            ctx.fillText(truncateText(ctx, desc, textMaxW), containerX + 20, rowY + 58);
          }

          const onColor = item.variant === 'danger' ? c.switchTrackDanger : c.switchTrackOn;
          const trackFill = disabled ? c.disabledBg : isOn ? onColor : c.switchTrackOff;
          const trackBorder = isOn
            ? item.variant === 'danger'
              ? c.dangerBorder
              : c.accentBorder
            : hovered
              ? c.inputHover
              : c.segmentTrackBorder;
          fillRoundRect(ctx, trackX, trackY, trackW, trackH, trackH / 2, trackFill, trackBorder, b.normal);

          const thumbR = 13.5;
          const thumbCx = isOn ? trackX + trackW - trackH / 2 : trackX + trackH / 2;
          const thumbCy = trackY + trackH / 2;
          ctx.save();
          ctx.shadowColor = el.pillShadowColor;
          ctx.shadowBlur = 5;
          ctx.shadowOffsetY = 1;
          ctx.beginPath();
          ctx.arc(thumbCx, thumbCy, thumbR, 0, Math.PI * 2);
          ctx.fillStyle = disabled ? c.dim : isOn ? c.switchThumb : c.muted;
          ctx.fill();
          ctx.restore();

          this._addRegion('main', {
            id: toggleId,
            x: containerX,
            y: rowY,
            w: containerW,
            h: rowH,
            action: 'custom-toggle',
            payload: item,
            disabled
          });
        } else if (type === 'checkbox') {
          const checkId = idPrefix + '-checkbox-' + (item.id || j);
          const disabled = Boolean(item.disabled);
          const hovered = this._hoveredRegion.main === checkId && !disabled;
          const checked = Boolean(item.checked !== undefined ? item.checked : item.value);
          const subtitle = item.subtitle || item.description || '';

          fillRoundRect(
            ctx,
            containerX,
            rowY,
            containerW,
            rowH,
            r.card,
            disabled ? c.disabledBg : hovered ? c.surfaceHover : c.surface,
            hovered ? c.focusRing : disabled ? c.disabledBorder : c.surfaceBorder,
            hovered ? b.focus : b.normal
          );

          const boxSize = 28;
          const boxX = containerX + 20;
          const boxY = rowY + (rowH - boxSize) / 2;
          const boxFill = disabled ? c.disabledBg : checked ? (hovered ? c.accentHover : c.accent) : c.inputBg;
          const boxStroke = disabled
            ? c.disabledBorder
            : checked
              ? c.accentBorder
              : hovered
                ? c.focusRing
                : c.inputBorder;
          fillRoundRect(ctx, boxX, boxY, boxSize, boxSize, r.checkbox, boxFill, boxStroke, checked ? b.thin : b.normal);
          if (checked) {
            drawCheckmark(ctx, boxX, boxY, boxSize, disabled ? c.disabledText : c.text);
          }

          const textX = boxX + boxSize + 16;
          const textMaxW = Math.max(80, containerX + containerW - textX - 20);
          ctx.fillStyle = disabled ? c.disabledText : c.text;
          ctx.font = '600 21px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateText(ctx, item.label || 'Option', textMaxW),
            textX,
            subtitle ? rowY + 27 : rowY + rowH / 2 + 1
          );

          if (subtitle) {
            ctx.fillStyle = disabled ? c.disabledText : c.muted;
            ctx.font = '400 17px ' + this._theme.fonts.sans;
            ctx.fillText(truncateText(ctx, subtitle, textMaxW), textX, rowY + 55);
          }

          this._addRegion('main', {
            id: checkId,
            x: containerX,
            y: rowY,
            w: containerW,
            h: rowH,
            action: 'custom-checkbox',
            payload: item,
            disabled
          });
        } else if (type === 'radio') {
          const options = Array.isArray(item.options) ? item.options : [];
          const groupDisabled = Boolean(item.disabled);
          let optStartY = rowY;
          if (item.label) {
            ctx.fillStyle = c.muted;
            ctx.font = '600 18px ' + this._theme.fonts.sans;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(truncateText(ctx, item.label, containerW - 8), containerX + 4, rowY + 14);
            optStartY += this._theme.heights.radioHeader + 8;
          }
          const cardH = rowY + rowH - optStartY;
          fillRoundRect(ctx, containerX, optStartY, containerW, cardH, r.card, c.surface, c.surfaceBorder, b.normal);

          const optHeights = (entry.meta && entry.meta.optHeights) || [];
          let curOptY = optStartY;
          for (let oi = 0; oi < options.length; oi++) {
            const opt = options[oi];
            const oh = optHeights[oi] || this._theme.heights.radioOption;
            const optDisabled = groupDisabled || Boolean(opt && opt.disabled);
            const optId = idPrefix + '-radio-' + (item.id || j) + '-' + oi;
            const selected = opt && item.value === opt.value;
            const hovered = this._hoveredRegion.main === optId && !optDisabled;
            const optSub = opt && (opt.subtitle || opt.description) ? String(opt.subtitle || opt.description) : '';

            if (hovered) {
              const inset = 3;
              fillRoundRect(
                ctx,
                containerX + inset,
                curOptY + inset,
                containerW - inset * 2,
                oh - inset * 2,
                r.small,
                c.surfaceHover
              );
            }
            if (oi > 0) {
              ctx.strokeStyle = c.divider;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(containerX + 18, curOptY);
              ctx.lineTo(containerX + containerW - 18, curOptY);
              ctx.stroke();
            }

            const ringCx = containerX + 34;
            const ringCy = curOptY + oh / 2;
            const ringR = 13;
            ctx.beginPath();
            ctx.arc(ringCx, ringCy, ringR, 0, Math.PI * 2);
            ctx.fillStyle = optDisabled ? c.disabledBg : selected ? c.accentSoft : c.inputBg;
            ctx.fill();
            ctx.lineWidth = selected ? 2.5 : 2;
            ctx.strokeStyle = optDisabled
              ? c.disabledBorder
              : selected
                ? c.accentHover
                : hovered
                  ? c.focusRing
                  : c.inputBorder;
            ctx.stroke();

            if (selected) {
              ctx.beginPath();
              ctx.arc(ringCx, ringCy, 6.2, 0, Math.PI * 2);
              ctx.fillStyle = optDisabled ? c.disabledText : c.accentHover;
              ctx.fill();
            }

            const textX = containerX + 62;
            const textMaxW = Math.max(80, containerX + containerW - textX - 20);
            ctx.fillStyle = optDisabled ? c.disabledText : selected ? c.text : c.muted;
            ctx.font = (selected ? '600 ' : '500 ') + '20px ' + this._theme.fonts.sans;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(
              truncateText(ctx, (opt && opt.label) || '', textMaxW),
              textX,
              optSub ? curOptY + 24 : curOptY + oh / 2 + 1
            );

            if (optSub) {
              ctx.fillStyle = optDisabled ? c.disabledText : c.dim;
              ctx.font = '400 16px ' + this._theme.fonts.sans;
              ctx.fillText(truncateText(ctx, optSub, textMaxW), textX, curOptY + 49);
            }

            this._addRegion('main', {
              id: optId,
              x: containerX,
              y: curOptY,
              w: containerW,
              h: oh,
              action: 'custom-radio-select',
              payload: { item, value: opt ? opt.value : undefined },
              disabled: optDisabled
            });

            curOptY += oh;
          }
        } else if (type === 'segmented') {
          const options = Array.isArray(item.options) ? item.options : [];
          const segLayout = entry.meta || this._computeSegmentedLayout(ctx, item, containerW);
          const groupDisabled = Boolean(item.disabled);
          const subtitle = item.subtitle || item.description || '';
          const trackH = 46;
          let trackX = containerX;
          let trackY = rowY + (rowH - trackH) / 2;
          let trackW = segLayout.trackW;

          if (segLayout.mode === 'inline' || segLayout.mode === 'stacked') {
            fillRoundRect(ctx, containerX, rowY, containerW, rowH, r.card, c.surface, c.surfaceBorder, b.normal);
            const labelMaxW = segLayout.mode === 'inline' ? Math.max(100, containerW - trackW - 56) : containerW - 40;
            ctx.fillStyle = groupDisabled ? c.disabledText : c.text;
            ctx.font = '600 21px ' + this._theme.fonts.sans;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            if (segLayout.mode === 'inline') {
              ctx.fillText(
                truncateText(ctx, item.label || '', labelMaxW),
                containerX + 20,
                subtitle ? rowY + 28 : rowY + rowH / 2 + 1
              );
              if (subtitle) {
                const subTone = item.subtitleTone ? resolveToneColors(this._theme, item.subtitleTone).text : c.muted;
                ctx.fillStyle = groupDisabled ? c.disabledText : subTone;
                ctx.font = '500 16px ' + this._theme.fonts.sans;
                ctx.fillText(truncateText(ctx, subtitle, labelMaxW), containerX + 20, rowY + 56);
              }
              trackX = containerX + containerW - 18 - trackW;
              trackY = rowY + (rowH - trackH) / 2;
            } else {
              ctx.fillText(truncateText(ctx, item.label || '', labelMaxW), containerX + 20, rowY + 25);
              if (subtitle) {
                const subTone = item.subtitleTone ? resolveToneColors(this._theme, item.subtitleTone).text : c.muted;
                ctx.fillStyle = groupDisabled ? c.disabledText : subTone;
                ctx.font = '500 16px ' + this._theme.fonts.sans;
                ctx.fillText(truncateText(ctx, subtitle, labelMaxW), containerX + 20, rowY + 48);
              }
              trackX = containerX + 20;
              trackW = containerW - 40;
              trackY = rowY + rowH - trackH - 14;
            }
          }

          const outerRadius = Math.min(23, trackH / 2);
          fillRoundRect(
            ctx,
            trackX,
            trackY,
            trackW,
            trackH,
            outerRadius,
            c.segmentTrackBg,
            c.segmentTrackBorder,
            b.thin
          );

          if (options.length > 0) {
            const pad = 4;
            const innerW = trackW - pad * 2;
            const segH = trackH - pad * 2;
            const innerRadius = Math.max(8, outerRadius - pad);
            const segW = innerW / options.length;

            for (let si = 0; si < options.length; si++) {
              const opt = options[si];
              const optDisabled = groupDisabled || Boolean(opt && opt.disabled);
              const segId = idPrefix + '-seg-' + (item.id || j) + '-' + si;
              const sx = trackX + pad + si * segW;
              const sw = si === options.length - 1 ? trackX + trackW - pad - sx : segW;
              const sy = trackY + pad;
              const isSelected = opt && item.value === opt.value;
              const isHovered = this._hoveredRegion.main === segId && !optDisabled;

              if (isSelected) {
                ctx.save();
                ctx.shadowColor = el.pillShadowColor;
                ctx.shadowBlur = el.pillShadowBlur;
                ctx.shadowOffsetY = el.pillShadowOffsetY;
                fillRoundRect(
                  ctx,
                  sx,
                  sy,
                  sw,
                  segH,
                  innerRadius,
                  c.segmentActiveBg,
                  isHovered ? c.focusRing : c.segmentActiveBorder,
                  b.thin
                );
                ctx.restore();

                ctx.save();
                roundRectPath(ctx, sx + 0.5, sy + 0.5, sw - 1, segH - 1, Math.max(6, innerRadius - 0.5));
                ctx.clip();
                ctx.strokeStyle = c.segmentActiveSheen;
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(sx + innerRadius * 0.6, sy + 1);
                ctx.lineTo(sx + sw - innerRadius * 0.6, sy + 1);
                ctx.stroke();
                ctx.restore();
              } else if (isHovered) {
                fillRoundRect(ctx, sx, sy, sw, segH, innerRadius, c.segmentHoverBg);
              }

              ctx.fillStyle = optDisabled
                ? c.disabledText
                : isSelected
                  ? c.text
                  : isHovered
                    ? c.muted
                    : c.segmentInactiveText;
              ctx.font = (isSelected ? '600 ' : '500 ') + '18px ' + this._theme.fonts.sans;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              const optLabel = truncateText(ctx, (opt && opt.label) || '', Math.max(24, sw - 16));
              ctx.fillText(optLabel, sx + sw / 2, sy + segH / 2 + 1);

              this._addRegion('main', {
                id: segId,
                x: sx,
                y: trackY,
                w: sw,
                h: trackH,
                action: 'custom-segmented-select',
                payload: { item, value: opt ? opt.value : undefined },
                disabled: optDisabled
              });
            }
          }
        } else if (type === 'slider') {
          const sliderId = idPrefix + '-slider-' + (item.id || j);
          const min = typeof item.min === 'number' && isFinite(item.min) ? item.min : 0;
          const max = typeof item.max === 'number' && isFinite(item.max) ? item.max : 100;
          const step = typeof item.step === 'number' && isFinite(item.step) && item.step > 0 ? item.step : 1;
          const isDraggingThis = Boolean(this._sliderDrag && this._sliderDrag.id === sliderId);
          const activeVal = isDraggingThis
            ? this._sliderDrag.value
            : clampSliderValue(typeof item.value === 'number' ? item.value : min, min, max, step);
          const frac = max > min ? Math.max(0, Math.min(1, (activeVal - min) / (max - min))) : 0;
          const valLabel =
            typeof item.formatValue === 'function'
              ? String(item.formatValue(activeVal))
              : isDraggingThis
                ? String(activeVal)
                : String(item.valueText !== undefined ? item.valueText : activeVal);
          const showButtons = item.showButtons !== false;

          fillRoundRect(
            ctx,
            containerX,
            rowY,
            containerW,
            rowH,
            r.card,
            c.surface,
            isDraggingThis ? c.inputFocus : c.surfaceBorder,
            isDraggingThis ? b.focus : b.normal
          );

          ctx.font = '700 19px ' + this._theme.fonts.sans;
          const pillW = Math.min(260, Math.max(96, measureTextWidth(ctx, valLabel) + 30));
          const pillX = containerX + containerW - 20 - pillW;
          fillRoundRect(ctx, pillX, rowY + 12, pillW, 34, r.small, c.accentSoft, c.accentBorder, b.thin);
          ctx.fillStyle = c.accentText;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, valLabel, pillW - 14), pillX + pillW / 2, rowY + 30);

          const labelMaxW = Math.max(80, pillX - containerX - 34);
          ctx.fillStyle = item.disabled ? c.disabledText : c.text;
          ctx.font = '600 21px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.label || 'Setting', labelMaxW), containerX + 20, rowY + 30);

          let trackX = containerX + 24;
          let trackW = containerW - 48;
          if (showButtons) {
            const btnW = 48;
            const btnH = 40;
            this._drawButton(ctx, 'main', {
              id: sliderId + '-dec',
              x: containerX + 20,
              y: rowY + 58,
              w: btnW,
              h: btnH,
              radius: r.small,
              label: '-',
              fontSize: 24,
              variant: 'secondary',
              disabled: Boolean(item.disabled) || activeVal <= min + 1e-6,
              action: 'custom-slider-step',
              payload: { item, delta: -step }
            });
            this._drawButton(ctx, 'main', {
              id: sliderId + '-inc',
              x: containerX + containerW - 20 - btnW,
              y: rowY + 58,
              w: btnW,
              h: btnH,
              radius: r.small,
              label: '+',
              fontSize: 24,
              variant: 'secondary',
              disabled: Boolean(item.disabled) || activeVal >= max - 1e-6,
              action: 'custom-slider-step',
              payload: { item, delta: step }
            });
            trackX = containerX + 20 + btnW + 22;
            trackW = containerW - (20 + btnW + 22) * 2;
          }

          const trackCenterY = rowY + 78;
          const trackHovered = this._hoveredRegion.main === sliderId && !item.disabled;

          fillRoundRect(ctx, trackX, trackCenterY - 6, trackW, 12, 6, c.inputBg, c.surfaceBorder, b.thin);
          const fillW = Math.max(0, Math.round(trackW * frac));
          if (fillW > 0) {
            fillRoundRect(
              ctx,
              trackX,
              trackCenterY - 6,
              Math.max(12, fillW),
              12,
              6,
              isDraggingThis || trackHovered ? c.accentHover : c.accent
            );
          }

          const stepCount = step > 0 ? Math.round((max - min) / step) : 0;
          if (stepCount > 1 && stepCount <= 12) {
            for (let ti = 0; ti <= stepCount; ti++) {
              const tx = trackX + (trackW * ti) / stepCount;
              ctx.beginPath();
              ctx.arc(tx, trackCenterY, 2.8, 0, Math.PI * 2);
              ctx.fillStyle = ti / stepCount <= frac + 1e-6 ? 'rgba(248, 250, 252, 0.72)' : 'rgba(148, 163, 184, 0.35)';
              ctx.fill();
            }
          }

          const thumbX = trackX + trackW * frac;
          const thumbR = isDraggingThis || trackHovered ? 15.5 : 13.5;
          ctx.save();
          ctx.shadowColor = el.pillShadowColor;
          ctx.shadowBlur = 6;
          ctx.shadowOffsetY = 1;
          ctx.beginPath();
          ctx.arc(thumbX, trackCenterY, thumbR, 0, Math.PI * 2);
          ctx.fillStyle = item.disabled ? c.dim : c.text;
          ctx.fill();
          ctx.restore();
          ctx.lineWidth = isDraggingThis ? 3.2 : 2.4;
          ctx.strokeStyle = isDraggingThis || trackHovered ? c.inputFocus : c.accent;
          ctx.stroke();

          this._addRegion('main', {
            id: sliderId,
            x: trackX - 14,
            y: rowY + 52,
            w: trackW + 28,
            h: 52,
            action: 'custom-slider-track',
            payload: { id: sliderId, item, trackX, trackW, min, max, step },
            disabled: Boolean(item.disabled)
          });
        } else if (type === 'stepper') {
          const stepperId = idPrefix + '-stepper-' + (item.id || j);
          const disabled = Boolean(item.disabled);
          const min = typeof item.min === 'number' && isFinite(item.min) ? item.min : 0;
          const max = typeof item.max === 'number' && isFinite(item.max) ? item.max : 100;
          const step = typeof item.step === 'number' && isFinite(item.step) && item.step > 0 ? item.step : 1;
          const curVal = clampSliderValue(typeof item.value === 'number' ? item.value : min, min, max, step);
          const valText = typeof item.formatValue === 'function' ? String(item.formatValue(curVal)) : String(curVal);
          const subtitle = item.subtitle || item.description || '';

          fillRoundRect(ctx, containerX, rowY, containerW, rowH, r.card, c.surface, c.surfaceBorder, b.normal);

          ctx.font = '600 19px ' + this._theme.fonts.sans;
          const readoutW = Math.min(160, Math.max(78, Math.ceil(measureTextWidth(ctx, valText)) + 28));
          const btnW = 44;
          const groupW = btnW * 2 + readoutW + 12;
          const groupH = 44;
          const groupX = containerX + containerW - 18 - groupW;
          const groupY = rowY + (rowH - groupH) / 2;

          const labelMaxW = Math.max(100, groupX - containerX - 34);
          ctx.fillStyle = disabled ? c.disabledText : c.text;
          ctx.font = '600 21px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateText(ctx, item.label || 'Value', labelMaxW),
            containerX + 20,
            subtitle ? rowY + 28 : rowY + rowH / 2 + 1
          );

          if (subtitle) {
            ctx.fillStyle = disabled ? c.disabledText : c.muted;
            ctx.font = '400 16px ' + this._theme.fonts.sans;
            ctx.fillText(truncateText(ctx, subtitle, labelMaxW), containerX + 20, rowY + 56);
          }

          fillRoundRect(ctx, groupX, groupY, groupW, groupH, r.control, c.segmentTrackBg, c.segmentTrackBorder, b.thin);

          this._drawButton(ctx, 'main', {
            id: stepperId + '-dec',
            x: groupX + 4,
            y: groupY + 4,
            w: btnW,
            h: groupH - 8,
            radius: r.small - 1,
            label: '-',
            fontSize: 24,
            variant: 'secondary',
            disabled: disabled || curVal <= min + 1e-6,
            action: 'custom-stepper-step',
            payload: { item, delta: -step }
          });

          ctx.fillStyle = disabled ? c.disabledText : c.text;
          ctx.font = '600 19px ' + this._theme.fonts.sans;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateText(ctx, valText, readoutW - 8),
            groupX + 6 + btnW + readoutW / 2,
            groupY + groupH / 2 + 1
          );

          this._drawButton(ctx, 'main', {
            id: stepperId + '-inc',
            x: groupX + groupW - 4 - btnW,
            y: groupY + 4,
            w: btnW,
            h: groupH - 8,
            radius: r.small - 1,
            label: '+',
            fontSize: 24,
            variant: 'secondary',
            disabled: disabled || curVal >= max - 1e-6,
            action: 'custom-stepper-step',
            payload: { item, delta: step }
          });
        } else if (type === 'input') {
          const inputId = idPrefix + '-input-' + (item.id || j);
          this._drawInputWidget(
            ctx,
            {
              id: inputId,
              scope,
              item,
              label: item.label || '',
              value: typeof item.value === 'string' ? item.value : '',
              placeholder: item.placeholder || '',
              mono: Boolean(item.mono),
              disabled: Boolean(item.disabled),
              error: item.error || '',
              maxLength: item.maxLength,
              showKeyboardToggle: item.showKeyboardToggle
            },
            containerX,
            rowY,
            containerW,
            rowH
          );
        } else if (type === 'sortable') {
          const listId = item.listId || 'default';
          const itemIdx = typeof item.index === 'number' ? item.index : j;
          const totalCount = typeof item.count === 'number' ? item.count : 1;
          const isBeingDragged = Boolean(
            this._sortableDrag &&
            this._sortableDrag.active &&
            this._sortableDrag.listId === listId &&
            this._sortableDrag.fromIndex === itemIdx
          );
          const dragRegionId = idPrefix + '-sort-drag-' + (item.id || j);
          const dragHovered = this._hoveredRegion.main === dragRegionId && !item.disabled && totalCount > 1;

          if (isBeingDragged) {
            fillRoundRect(ctx, containerX, rowY, containerW, rowH, r.card, c.accentSoft, c.accentBorder, b.focus);
          } else {
            fillRoundRect(
              ctx,
              containerX,
              rowY,
              containerW,
              rowH,
              r.card,
              dragHovered ? c.surfaceHover : c.surface,
              dragHovered ? c.focusRing : c.surfaceBorder,
              dragHovered ? b.focus : b.normal
            );

            const gripColor = totalCount > 1 ? (dragHovered ? c.focusRing : c.muted) : c.dim;
            for (let gy = 0; gy < 3; gy++) {
              fillRoundRect(ctx, containerX + 18, rowY + 29 + gy * 12, 22, 3.5, 2, gripColor);
            }

            const actW = 132;
            const moveW = 46;
            const rightEdge = containerX + containerW - 18;
            const actX = rightEdge - actW;
            const dnX = actX - 10 - moveW;
            const upX = dnX - 8 - moveW;
            const dragZoneW = Math.max(120, upX - containerX - 10);

            const badgeText = item.badge || '#' + (itemIdx + 1);
            const isPrimary = itemIdx === 0;
            ctx.font = '700 15px ' + this._theme.fonts.sans;
            const bW = Math.min(128, Math.max(76, measureTextWidth(ctx, badgeText) + 20));
            const badgeX = containerX + 56;
            fillRoundRect(
              ctx,
              badgeX,
              rowY + 14,
              bW,
              28,
              8,
              isPrimary ? c.accentSoft : 'rgba(148, 163, 184, 0.14)',
              isPrimary ? c.accentBorder : c.surfaceBorder,
              b.thin
            );
            ctx.fillStyle = isPrimary ? c.accentText : c.muted;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeText, badgeX + bW / 2, rowY + 29);

            const titleX = badgeX + bW + 12;
            const titleMaxW = Math.max(80, upX - titleX - 14);
            ctx.fillStyle = c.text;
            ctx.font = '600 20px ' + this._theme.fonts.sans;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(truncateText(ctx, item.title || item.label || 'Item', titleMaxW), titleX, rowY + 29);

            if (item.subtitle) {
              ctx.fillStyle = c.muted;
              ctx.font = '500 16px ' + this._theme.fonts.mono;
              ctx.fillText(truncateText(ctx, item.subtitle, Math.max(100, upX - badgeX - 14)), badgeX, rowY + 62);
            }

            if (totalCount > 1) {
              this._addRegion('main', {
                id: dragRegionId,
                x: containerX,
                y: rowY,
                w: dragZoneW,
                h: rowH,
                action: 'custom-sortable-drag',
                payload: {
                  listId,
                  index: itemIdx,
                  count: totalCount,
                  cardX: containerX,
                  cardW: containerW,
                  cardY: rowY,
                  cardH: rowH,
                  title: item.title || item.label || 'Item',
                  subtitle: item.subtitle || '',
                  badge: badgeText,
                  onReorder: item.onReorder
                },
                disabled: Boolean(item.disabled)
              });
            }

            this._drawButton(ctx, 'main', {
              id: idPrefix + '-sort-up-' + (item.id || j),
              x: upX,
              y: rowY + 18,
              w: moveW,
              h: 50,
              radius: r.small,
              icon: 'chevron-up',
              iconSize: 13,
              variant: 'ghost',
              disabled: Boolean(item.disabled) || itemIdx <= 0,
              action: 'custom-sortable-move',
              payload: { fromIndex: itemIdx, toIndex: itemIdx - 1, onReorder: item.onReorder }
            });

            this._drawButton(ctx, 'main', {
              id: idPrefix + '-sort-dn-' + (item.id || j),
              x: dnX,
              y: rowY + 18,
              w: moveW,
              h: 50,
              radius: r.small,
              icon: 'chevron-down',
              iconSize: 13,
              variant: 'ghost',
              disabled: Boolean(item.disabled) || itemIdx >= totalCount - 1,
              action: 'custom-sortable-move',
              payload: { fromIndex: itemIdx, toIndex: itemIdx + 1, onReorder: item.onReorder }
            });

            this._drawButton(ctx, 'main', {
              id: idPrefix + '-sort-act-' + (item.id || j),
              x: actX,
              y: rowY + 18,
              w: actW,
              h: 50,
              radius: r.small,
              label: item.actionLabel || 'Remove',
              fontSize: 19,
              variant: item.actionVariant || 'danger',
              disabled: Boolean(item.disabled),
              action: 'custom-sortable-action',
              payload: item
            });
          }
        } else if (type === 'banner') {
          this._drawBannerCard(
            ctx,
            item,
            containerX,
            rowY,
            containerW,
            entry.meta,
            idPrefix + '-banner-' + (item.id || j)
          );
        } else if (type === 'profile-card') {
          this._drawProfileCard(ctx, item, containerX, rowY, containerW, entry.meta);
        } else if (type === 'link') {
          fillRoundRect(ctx, containerX, rowY, containerW, rowH, r.card, c.surface, c.surfaceBorder, b.normal);
          const hasPortals = Boolean(this.el.components['aw-portals']);
          const saveW = 124;
          const placeW = 172;
          const saveX = containerX + containerW - 18 - saveW;
          const textMaxW = hasPortals
            ? Math.max(100, saveX - 12 - placeW - containerX - 36)
            : Math.max(100, saveX - containerX - 36);

          ctx.fillStyle = c.text;
          ctx.font = '600 21px ' + this._theme.fonts.sans;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(truncateText(ctx, item.label || item.url || 'Link', textMaxW), containerX + 20, rowY + 26);

          ctx.fillStyle = c.muted;
          ctx.font = '500 16px ' + this._theme.fonts.mono;
          ctx.fillText(truncateText(ctx, item.url || '', textMaxW), containerX + 20, rowY + 54);

          if (hasPortals) {
            this._drawButton(ctx, 'main', {
              id: idPrefix + '-link-place-' + (item.id || j),
              x: saveX - 12 - placeW,
              y: rowY + 13,
              w: placeW,
              h: 50,
              label: 'Place portal',
              fontSize: 19,
              variant: 'primary',
              action: 'custom-link-place',
              payload: item
            });
          }

          this._drawButton(ctx, 'main', {
            id: idPrefix + '-link-save-' + (item.id || j),
            x: saveX,
            y: rowY + 13,
            w: saveW,
            h: 50,
            label: 'Save',
            fontSize: 19,
            variant: 'secondary',
            disabled: this.data.requireExtension && !this.isExtensionTrusted(),
            action: 'custom-link-save',
            payload: item
          });
        }
      }

      if (this._sortableDrag && this._sortableDrag.active) {
        const dd = this._sortableDrag;
        const slots = this._sortableSlots[dd.listId] || [];
        const sorted = slots.slice().sort(function (a, b2) {
          return a.index - b2.index;
        });
        let lineY = null;
        for (let si = 0; si < sorted.length; si++) {
          if (sorted[si].index === dd.toIndex) {
            lineY = dd.toIndex > dd.fromIndex ? sorted[si].y + sorted[si].h + 5 : sorted[si].y - 5;
            break;
          }
        }
        if (lineY !== null) {
          fillRoundRect(ctx, containerX, lineY - 2.5, containerW, 5, 3, c.inputFocus);
          ctx.beginPath();
          ctx.arc(containerX + 4, lineY, 6, 0, Math.PI * 2);
          ctx.arc(containerX + containerW - 4, lineY, 6, 0, Math.PI * 2);
          ctx.fillStyle = c.inputFocus;
          ctx.fill();
        }
        const floatY = Math.max(
          clipTop + 4,
          Math.min(clipBottom - dd.cardH - 4, dd.currentCanvasY - dd.pointerOffsetY)
        );
        fillRoundRect(
          ctx,
          containerX + 8,
          floatY,
          containerW - 16,
          dd.cardH,
          r.card,
          c.surfaceElevated,
          c.inputFocus,
          b.focus
        );
        for (let gy = 0; gy < 3; gy++) {
          fillRoundRect(ctx, containerX + 26, floatY + 29 + gy * 12, 22, 3.5, 2, c.accentText);
        }
        ctx.fillStyle = c.text;
        ctx.font = '700 20px ' + this._theme.fonts.sans;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, dd.title, containerW - 110), containerX + 66, floatY + 29);
        if (dd.subtitle) {
          ctx.fillStyle = c.accentText;
          ctx.font = '500 16px ' + this._theme.fonts.mono;
          ctx.fillText(truncateText(ctx, dd.subtitle, containerW - 110), containerX + 66, floatY + 62);
        }
      }
    },

    _renderCustomPanel: function (ctx) {
      let panel = null;
      for (let i = 0; i < this._customPanels.length; i++) {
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

      let rawItems = panel.getItems ? panel.getItems(this) : panel.items;
      if (!Array.isArray(rawItems)) {
        rawItems = [];
      }

      const sp = this._theme.spacing;
      const baseW = MAIN_CANVAS_W - sp.padX * 2;
      const titleLower = String(panel.title || '')
        .trim()
        .toLowerCase();
      let measured = this._measureWidgetRows(ctx, rawItems, {
        containerW: baseW,
        skipTitleLower: titleLower,
        topPad: sp.padY,
        bottomPad: 16
      });

      const needsScroll = measured.totalHeight > CONTENT_HEIGHT;
      const containerW = needsScroll ? baseW - 12 : baseW;
      if (needsScroll) {
        measured = this._measureWidgetRows(ctx, rawItems, {
          containerW,
          skipTitleLower: titleLower,
          topPad: sp.padY,
          bottomPad: 16
        });
      }

      this._maxScrollY = Math.max(0, measured.totalHeight - CONTENT_HEIGHT);
      if (this._scrollY > this._maxScrollY) {
        this._scrollY = this._maxScrollY;
      }
      if (this._scrollY < 0) {
        this._scrollY = 0;
      }

      this._beginContentClip(ctx);
      this._renderWidgetRows(ctx, measured.rows, {
        containerX: sp.padX,
        containerW,
        originY: CONTENT_TOP,
        scrollY: this._scrollY,
        clipTop: CONTENT_TOP,
        clipBottom: CONTENT_BOTTOM,
        idPrefix: 'custom',
        scope: 'panel'
      });
      this._endContentClip(ctx);

      this._drawScrollbar(
        ctx,
        MAIN_CANVAS_W - 16,
        CONTENT_TOP + 6,
        CONTENT_HEIGHT - 12,
        this._scrollY,
        this._maxScrollY
      );
    },

    _renderModalOverlay: function (ctx) {
      const modal = this._modal;
      if (!modal) {
        return;
      }
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;
      const sp = this._theme.spacing;
      const el = this._theme.elevation;

      ctx.save();
      roundRectPath(ctx, 2, 2, MAIN_CANVAS_W - 4, MAIN_CANVAS_H - 4, r.panel);
      ctx.clip();
      ctx.fillStyle = c.backdrop;
      ctx.fillRect(0, 0, MAIN_CANVAS_W, MAIN_CANVAS_H);
      ctx.restore();

      this._addRegion('main', {
        id: 'modal-backdrop',
        x: 0,
        y: 0,
        w: MAIN_CANVAS_W,
        h: MAIN_CANVAS_H,
        action: 'modal-backdrop',
        payload: null,
        disabled: false
      });

      const modalW = Math.max(440, Math.min(MAIN_CANVAS_W - 72, Math.round(modal.width)));
      const padX = 28;
      const innerW = modalW - padX * 2;
      const rawItems = modal.getItems ? modal.getItems(this) : modal.items;
      const rawActions = modal.getActions ? modal.getActions(this) : modal.actions;
      const actions = Array.isArray(rawActions) ? rawActions : [];

      const headerH = modal.subtitle ? 92 : 68;
      const footerH = actions.length > 0 ? 84 : 18;
      const maxModalH = MAIN_CANVAS_H - 64;
      const maxBodyH = Math.max(120, maxModalH - headerH - footerH);

      let measured = this._measureWidgetRows(ctx, rawItems, {
        containerW: innerW,
        topPad: 12,
        bottomPad: 14
      });
      const needsScroll = measured.totalHeight > maxBodyH;
      const bodyWidgetW = needsScroll ? innerW - 12 : innerW;
      if (needsScroll) {
        measured = this._measureWidgetRows(ctx, rawItems, {
          containerW: bodyWidgetW,
          topPad: 12,
          bottomPad: 14
        });
      }

      const bodyH = Math.min(maxBodyH, Math.max(measured.rows.length > 0 ? 64 : 12, measured.totalHeight));
      const modalH = headerH + bodyH + footerH;
      const modalX = Math.round((MAIN_CANVAS_W - modalW) / 2);
      const modalY = Math.round((MAIN_CANVAS_H - modalH) / 2);

      this._modalMaxScrollY = Math.max(0, measured.totalHeight - bodyH);
      if (this._modalScrollY > this._modalMaxScrollY) {
        this._modalScrollY = this._modalMaxScrollY;
      }
      if (this._modalScrollY < 0) {
        this._modalScrollY = 0;
      }

      ctx.save();
      ctx.shadowColor = el.modalShadowColor;
      ctx.shadowBlur = el.modalShadowBlur;
      ctx.shadowOffsetY = el.modalShadowOffsetY;
      fillRoundRect(ctx, modalX, modalY, modalW, modalH, r.modal, c.modalBg, c.modalBorder, b.normal);
      ctx.restore();

      this._addRegion('main', {
        id: 'modal-card-eat',
        x: modalX,
        y: modalY,
        w: modalW,
        h: modalH,
        action: 'modal-card-eat',
        payload: null,
        disabled: false
      });

      const titleMaxW = modalW - padX * 2 - (modal.dismissible ? 56 : 0);
      ctx.fillStyle = c.text;
      ctx.font = '700 25px ' + this._theme.fonts.sans;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateText(ctx, modal.title || '', titleMaxW), modalX + padX, modalY + (modal.subtitle ? 34 : 36));

      if (modal.subtitle) {
        ctx.fillStyle = c.muted;
        ctx.font = '500 18px ' + this._theme.fonts.sans;
        ctx.fillText(truncateText(ctx, modal.subtitle, titleMaxW), modalX + padX, modalY + 66);
      }

      if (modal.dismissible) {
        this._drawButton(ctx, 'main', {
          id: 'modal-btn-close',
          x: modalX + modalW - padX - 42,
          y: modalY + 15,
          w: 42,
          h: 42,
          radius: r.small,
          icon: 'close',
          iconSize: 14,
          variant: 'ghost',
          action: 'modal-close'
        });
      }

      const bodyY = modalY + headerH;
      this._modalBodyRect = { x: modalX + padX - 8, y: bodyY, w: innerW + 16, h: bodyH };

      ctx.strokeStyle = c.divider;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(modalX + padX, bodyY);
      ctx.lineTo(modalX + modalW - padX, bodyY);
      ctx.stroke();

      if (measured.rows.length > 0) {
        this._beginClipRect(ctx, modalX + padX - 4, bodyY, innerW + 8, bodyH);
        this._renderWidgetRows(ctx, measured.rows, {
          containerX: modalX + padX,
          containerW: bodyWidgetW,
          originY: bodyY,
          scrollY: this._modalScrollY,
          clipTop: bodyY,
          clipBottom: bodyY + bodyH,
          idPrefix: 'modal',
          scope: 'modal'
        });
        this._endContentClip(ctx);
        this._drawScrollbar(ctx, modalX + modalW - 16, bodyY + 4, bodyH - 8, this._modalScrollY, this._modalMaxScrollY);
      }

      if (actions.length > 0) {
        const footerY = bodyY + bodyH;
        ctx.strokeStyle = c.divider;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(modalX + padX, footerY);
        ctx.lineTo(modalX + modalW - padX, footerY);
        ctx.stroke();

        const btnGap = sp.buttonGap;
        let totalWeight = 0;
        for (let ai = 0; ai < actions.length; ai++) {
          totalWeight += typeof actions[ai].weight === 'number' && actions[ai].weight > 0 ? actions[ai].weight : 1;
        }
        const availW = innerW - btnGap * (actions.length - 1);
        let ax = modalX + padX;
        const btnH = 52;
        const btnY = footerY + Math.round((footerH - btnH) / 2);

        for (let ai = 0; ai < actions.length; ai++) {
          const act = actions[ai];
          const wgt = typeof act.weight === 'number' && act.weight > 0 ? act.weight : 1;
          const aw = ai === actions.length - 1 ? modalX + padX + innerW - ax : Math.floor(availW * (wgt / totalWeight));
          this._drawButton(ctx, 'main', {
            id: 'modal-act-' + (act.id || ai),
            x: ax,
            y: btnY,
            w: aw,
            h: btnH,
            label: act.label || 'OK',
            fontSize: 20,
            variant: act.primary ? 'primary' : act.variant || 'secondary',
            disabled: Boolean(act.disabled),
            action: 'modal-action',
            payload: act
          });
          ax += aw + btnGap;
        }
      }
    },

    _renderKeyboard: function () {
      this._dirtyKeyboard = false;
      const ctx = this._kbCtx;
      if (!ctx) {
        return;
      }
      const c = this._theme.colors;
      const r = this._theme.radii;
      const b = this._theme.borders;

      ctx.setTransform(CANVAS_DPR, 0, 0, CANVAS_DPR, 0, 0);
      this._regions.keyboard = [];
      ctx.clearRect(0, 0, KB_CANVAS_W, KB_CANVAS_H);

      fillRoundRect(ctx, 2, 2, KB_CANVAS_W - 4, KB_CANVAS_H - 4, r.panel - 2, c.bg, c.panelBorder, b.panel);

      const padX = 18;
      const padY = 16;
      const rowGap = 10;
      const keyGap = 8;
      const rowCount = KEYBOARD_ROWS.length;
      const rowH = Math.floor((KB_CANVAS_H - padY * 2 - rowGap * (rowCount - 1)) / rowCount);
      const innerW = KB_CANVAS_W - padX * 2;

      for (let rowIdx = 0; rowIdx < rowCount; rowIdx++) {
        const row = KEYBOARD_ROWS[rowIdx];
        let totalUnits = 0;
        for (let k = 0; k < row.length; k++) {
          totalUnits += row[k].w || 1;
        }
        const availW = innerW - keyGap * (row.length - 1);
        let x = padX;
        const y = padY + rowIdx * (rowH + rowGap);

        for (let j = 0; j < row.length; j++) {
          const key = row[j];
          const unitW = (key.w || 1) / totalUnits;
          let keyW = Math.floor(availW * unitW);
          if (j === row.length - 1) {
            keyW = padX + innerW - x;
          }

          const isShiftKey = key.action === 'shift';
          const label = key.alpha && this._kbShift ? key.label.toUpperCase() : key.label;
          const charVal = key.alpha && this._kbShift ? key.value.toUpperCase() : key.value;

          let action = 'kb-char';
          let payload = charVal;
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

          let variant = 'secondary';
          if (key.primary || (isShiftKey && this._kbShift)) {
            variant = 'primary';
          } else if (key.special) {
            variant = 'ghost';
          }

          this._drawButton(ctx, 'keyboard', {
            id: 'kb-' + rowIdx + '-' + j,
            x,
            y,
            w: keyW,
            h: rowH,
            radius: r.small,
            label,
            fontSize: label.length > 3 ? 19 : 24,
            fontWeight: '600',
            variant,
            fill: key.special ? c.keySpecial : c.keyBg,
            hoverFill: key.special ? c.keySpecialHover : c.keyHover,
            stroke: c.surfaceBorder,
            action,
            payload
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
