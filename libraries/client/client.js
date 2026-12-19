(function (global) {
  'use strict';

  const PROTOCOL_VERSION = 1;
  const MSG_REQUEST = 'aw-client:request';
  const MSG_RESPONSE = 'aw-client:response';
  const MSG_READY = 'aw-client:ready';
  const MSG_MUTATE = 'aw-client:mutate';
  const MSG_MUTATE_REPLY = 'aw-client:mutate-reply';
  const MSG_AVATAR_CHUNK = 'aw-client:avatar-chunk';
  const MSG_AVATAR_CHUNK_REPLY = 'aw-client:avatar-chunk-reply';

  const SUPPORTED_CAPABILITIES = Object.freeze(['avatar', 'preferences', 'savedSites', 'destination']);
  const VALID_STATUSES = Object.freeze(['ok', 'denied', 'revoked', 'incompatible']);

  const MIN_SPEED = 1;
  const MAX_SPEED = 5;
  const DEFAULT_SPEED = 3.2;
  const SPEED_STEP = 0.2;
  const VALID_SNAP_ANGLES = Object.freeze([15, 30, 45]);
  const DEFAULT_SNAP_ANGLE = 30;
  const VALID_PORTAL_AUDIENCES = Object.freeze(['only-me', 'friends', 'anyone-here']);
  const VALID_AVATAR_FILTERS = Object.freeze(['all', 'fallback', 'hidden']);
  const VALID_GRAPHICS_QUALITIES = Object.freeze(['low', 'medium', 'high', 'ultra']);
  const GRAPHICS_QUALITY_META = Object.freeze({
    low: Object.freeze({ label: 'Low', hint: 'Quest 2, PICO 4 & mobile · fastest' }),
    medium: Object.freeze({ label: 'Medium', hint: 'Quest 3, Vision Pro & Steam Frame · balanced' }),
    high: Object.freeze({ label: 'High', hint: 'Laptops & older PCVR · sharp shadows & PBR' }),
    ultra: Object.freeze({ label: 'Ultra', hint: 'Modern GPUs · max shadows, POM & detail' })
  });
  const MIN_NAME_LENGTH = 1;
  const MAX_NAME_LENGTH = 48;
  const MAX_URL_LENGTH = 2048;
  const MAX_SYNCED_SITES = 128;
  const DEFAULT_TIMEOUT_MS = 1500;
  const MUTATE_TIMEOUT_MS = 3500;
  const AVATAR_MUTATE_TIMEOUT_MS = 30000;
  const AVATAR_CHUNK_TIMEOUT_MS = 15000;
  const AVATAR_IPC_CHUNK_BYTES = 3 * 1024 * 1024;
  const MAX_AVATAR_LIST = 16;
  const MAX_FINITE_PEER_AVATAR_BYTES = 4 * 1024 * 1024 * 1024;
  const DEFAULT_MAX_PEER_AVATAR_BYTES = 100 * 1024 * 1024;
  const MAX_CONSECUTIVE_READY = 5;
  const LOCAL_PREFS_KEY = 'aw-client:local-prefs:v1';
  const GLB_MAGIC = 0x46546c67;
  const GLB_VERSION = 2;
  const CHUNK_JSON = 0x4e4f534a;
  const CHUNK_BIN = 0x004e4942;

  const NONCE_RE = /^[0-9a-f]{32}$/;
  const SHA256_RE = /^[0-9a-f]{64}$/;
  const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
  const CONTROL_CHAR_RE = /[\p{Cc}]/u;
  const HTTPS_SCHEME_RE = /^https:\/\//i;
  const IPV4_LITERAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

  function isPlainObject(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) {
      return true;
    }
    return Object.getPrototypeOf(proto) === null && Object.prototype.toString.call(value) === '[object Object]';
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeCapabilities(input) {
    if (!Array.isArray(input)) {
      return SUPPORTED_CAPABILITIES.slice();
    }
    const seen = Object.create(null);
    for (let i = 0; i < input.length; i++) {
      const cap = input[i];
      if (typeof cap === 'string' && SUPPORTED_CAPABILITIES.indexOf(cap) !== -1) {
        seen[cap] = true;
      }
    }
    const out = [];
    for (let j = 0; j < SUPPORTED_CAPABILITIES.length; j++) {
      if (seen[SUPPORTED_CAPABILITIES[j]]) {
        out.push(SUPPORTED_CAPABILITIES[j]);
      }
    }
    return out;
  }

  function validateHttpsUrl(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'url-type' };
    }
    if (raw.length === 0 || raw.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }
    if (CONTROL_CHAR_RE.test(raw)) {
      return { ok: false, reason: 'url-control-chars' };
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }
    if (!HTTPS_SCHEME_RE.test(trimmed)) {
      return { ok: false, reason: 'url-scheme' };
    }

    const afterScheme = trimmed.slice(8);
    const endAuth = afterScheme.search(/[/?#]/);
    const authority = endAuth === -1 ? afterScheme : afterScheme.slice(0, endAuth);
    if (authority.indexOf('@') !== -1) {
      return { ok: false, reason: 'url-credentials' };
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_err) {
      return { ok: false, reason: 'url-invalid' };
    }

    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'url-scheme' };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { ok: false, reason: 'url-credentials' };
    }
    if (!parsed.hostname) {
      return { ok: false, reason: 'url-host' };
    }
    if (parsed.href.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }

    return { ok: true, url: parsed.href, hostname: parsed.hostname.toLowerCase() };
  }

  function isPrivateOrLoopbackIpv6(hostname) {
    const inner = hostname.slice(1, -1).toLowerCase();
    if (!inner) return true;
    if (inner === '::' || inner === '::1') return true;
    if (inner.indexOf('::ffff:') !== -1 || inner.indexOf('0:0:0:0:0:ffff:') === 0) return true;
    const parts = inner.split('::');
    if (parts.length > 2) return true;
    const left = parts[0] ? parts[0].split(':') : [];
    const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
    const fill = 8 - (left.length + right.length);
    if (fill < 0 || (parts.length === 1 && fill !== 0)) return true;
    const rawGroups = left.concat(new Array(fill).fill('0'), right);
    if (rawGroups.length !== 8) return true;
    const groups = [];
    for (let i = 0; i < 8; i++) {
      const n = parseInt(rawGroups[i], 16);
      if (!Number.isInteger(n) || n < 0 || n > 0xffff) return true;
      groups.push(n);
    }
    const zeroPrefix5 = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
    if (zeroPrefix5 && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true;
    if (zeroPrefix5 && groups[5] === 0xffff) return true;
    if ((groups[0] & 0xfe00) === 0xfc00) return true;
    if ((groups[0] & 0xffc0) === 0xfe80) return true;
    return false;
  }

  function validatePublicAvatarUrl(raw) {
    const base = validateHttpsUrl(raw);
    if (!base.ok) return base;
    const host = base.hostname.replace(/\.+$/, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
      return { ok: false, reason: 'url-private-host' };
    }
    if (IPV4_LITERAL_RE.test(host)) {
      return { ok: false, reason: 'url-ipv4-literal' };
    }
    if (host.startsWith('[') && host.endsWith(']')) {
      if (isPrivateOrLoopbackIpv6(host)) {
        return { ok: false, reason: 'url-private-ipv6' };
      }
    } else if (host.indexOf(':') !== -1 || host.indexOf('.') === -1) {
      return { ok: false, reason: 'url-private-host' };
    }
    return base;
  }

  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      const sub = bytes.subarray(i, Math.min(i + step, bytes.length));
      bin += String.fromCharCode.apply(null, sub);
    }
    return global.btoa(bin);
  }

  function base64ToBytes(b64, maxBytes) {
    if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) return null;
    if (!BASE64_RE.test(b64)) return null;
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    const est = (b64.length / 4) * 3 - pad;
    if (est <= 0 || (typeof maxBytes === 'number' && est > maxBytes)) return null;
    try {
      const bin = global.atob(b64);
      if (bin.length === 0 || (typeof maxBytes === 'number' && bin.length > maxBytes)) return null;
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    } catch (_err) {
      return null;
    }
  }

  function sanitizeAvatarName(raw) {
    if (typeof raw !== 'string') return null;
    const base = raw.replace(/^.*[\\/]/, '');
    const cleaned = base.replace(CONTROL_CHAR_RE, '').trim();
    if (!cleaned) return null;
    return cleaned.slice(0, MAX_NAME_LENGTH);
  }

  function sanitizeAvatarStats(raw) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    const keys = ['triangles', 'vertices', 'textures', 'texturePixels', 'meshes', 'materials', 'joints'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && Math.floor(v) === v) {
        out[k] = v;
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function validateGlbHeader(bytes) {
    if (!bytes || bytes.byteLength < 20) {
      return false;
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== GLB_MAGIC) return false;
    if (dv.getUint32(4, true) !== GLB_VERSION) return false;
    const hdrLen = dv.getUint32(8, true);
    if (hdrLen < 20 || hdrLen > bytes.byteLength || bytes.byteLength - hdrLen > 3) return false;
    const jsonLen = dv.getUint32(12, true);
    const jsonType = dv.getUint32(16, true);
    if (jsonType !== CHUNK_JSON || jsonLen === 0 || 20 + jsonLen > hdrLen) {
      return false;
    }
    const binOffset = 20 + jsonLen;
    if (binOffset < hdrLen) {
      if (binOffset + 8 > hdrLen) return false;
      const binLen = dv.getUint32(binOffset, true);
      const binType = dv.getUint32(binOffset + 4, true);
      const binEnd = binOffset + 8 + binLen;
      if (binType !== CHUNK_BIN || binEnd > bytes.byteLength || binEnd > hdrLen || bytes.byteLength - binEnd > 3) {
        return false;
      }
    }
    return true;
  }

  function validateAvatarMetaEntry(raw) {
    if (!isPlainObject(raw)) return null;
    if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) return null;
    if (typeof raw.bytes !== 'number' || !Number.isSafeInteger(raw.bytes) || raw.bytes < 20) return null;
    const name = sanitizeAvatarName(raw.name) || 'Custom avatar';
    const updatedAt =
      typeof raw.updatedAt === 'string' &&
      raw.updatedAt.length > 0 &&
      raw.updatedAt.length <= 64 &&
      !CONTROL_CHAR_RE.test(raw.updatedAt)
        ? raw.updatedAt
        : null;
    const stats = sanitizeAvatarStats(raw.stats);
    const out = {
      sha256: raw.sha256,
      bytes: raw.bytes,
      name,
      updatedAt
    };
    if (stats) out.stats = stats;
    if (hasOwn(raw, 'url') && raw.url !== undefined && raw.url !== null) {
      const urlCheck = validatePublicAvatarUrl(raw.url);
      if (!urlCheck.ok) return null;
      out.url = urlCheck.url;
    }
    return out;
  }

  function validateAvatarList(raw) {
    if (!Array.isArray(raw)) return { ok: false, avatars: [] };
    const avatars = [];
    const seenSha = Object.create(null);
    const seenUrl = Object.create(null);
    for (let i = 0; i < raw.length && avatars.length < MAX_AVATAR_LIST; i++) {
      const entry = validateAvatarMetaEntry(raw[i]);
      if (!entry || seenSha[entry.sha256]) continue;
      if (entry.url && seenUrl[entry.url]) continue;
      seenSha[entry.sha256] = true;
      if (entry.url) seenUrl[entry.url] = true;
      avatars.push(entry);
    }
    return { ok: true, avatars };
  }

  function validateAvatarSelection(raw) {
    if (!isPlainObject(raw)) return { ok: false, reason: 'avatar-type' };
    const allowedKeys = {
      b64: true,
      data: true,
      url: true,
      sha256: true,
      bytes: true,
      name: true,
      stats: true,
      updatedAt: true
    };
    const keys = Object.keys(raw);
    const extraKeys = [];
    for (let i = 0; i < keys.length; i++) {
      if (!allowedKeys[keys[i]]) extraKeys.push('avatar.' + keys[i]);
    }
    let hostedUrl = null;
    if (hasOwn(raw, 'url') && raw.url !== undefined && raw.url !== null) {
      const uCheck = validatePublicAvatarUrl(raw.url);
      if (!uCheck.ok) {
        return { ok: false, reason: 'avatar.url', extraKeys };
      }
      hostedUrl = uCheck.url;
    }
    let bytesData = null;
    if (hasOwn(raw, 'data') && raw.data !== undefined && raw.data !== null) {
      const view = toUint8Array(raw.data);
      if (view && view.byteLength > 0) {
        bytesData = new Uint8Array(view.byteLength);
        bytesData.set(view);
      }
    } else if (hasOwn(raw, 'b64') && typeof raw.b64 === 'string') {
      bytesData = base64ToBytes(raw.b64);
    }
    if (bytesData) {
      if (!validateGlbHeader(bytesData)) {
        return { ok: false, reason: 'avatar.binary', extraKeys };
      }
    } else if (!hostedUrl) {
      return { ok: false, reason: 'avatar.binary', extraKeys };
    }
    if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) {
      return { ok: false, reason: 'avatar.sha256', extraKeys };
    }
    const byteLen = bytesData ? bytesData.byteLength : raw.bytes;
    if (typeof byteLen !== 'number' || !Number.isSafeInteger(byteLen) || byteLen < 20) {
      return { ok: false, reason: 'avatar.bytes', extraKeys };
    }
    if (bytesData && raw.bytes !== undefined && raw.bytes !== bytesData.byteLength) {
      return { ok: false, reason: 'avatar.bytes', extraKeys };
    }
    const name = sanitizeAvatarName(raw.name) || 'Custom avatar';
    const stats = sanitizeAvatarStats(raw.stats);
    const updatedAt =
      typeof raw.updatedAt === 'string' &&
      raw.updatedAt.length > 0 &&
      raw.updatedAt.length <= 64 &&
      !CONTROL_CHAR_RE.test(raw.updatedAt)
        ? raw.updatedAt
        : null;
    const avatar = {
      data: bytesData,
      sha256: raw.sha256,
      bytes: byteLen,
      name,
      updatedAt
    };
    if (stats) avatar.stats = stats;
    if (hostedUrl) avatar.url = hostedUrl;
    return {
      ok: true,
      extraKeys,
      avatar
    };
  }

  function validateDestinationName(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'name-type' };
    }
    if (CONTROL_CHAR_RE.test(raw)) {
      return { ok: false, reason: 'name-control-chars' };
    }
    const trimmed = raw.trim();
    if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
      return { ok: false, reason: 'name-length' };
    }
    return { ok: true, name: trimmed };
  }

  function validateSpeed(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return { ok: false, reason: 'speed-type' };
    }
    if (raw < MIN_SPEED || raw > MAX_SPEED) {
      return { ok: false, reason: 'speed-range' };
    }
    return { ok: true, value: Math.round(raw * 100) / 100 };
  }

  function validateSnapAngle(raw) {
    if (typeof raw !== 'number' || VALID_SNAP_ANGLES.indexOf(raw) === -1) {
      return { ok: false, reason: 'snapAngle-value' };
    }
    return { ok: true, value: raw };
  }

  function validateListenEnabled(raw) {
    if (typeof raw !== 'boolean') {
      return { ok: false, reason: 'listenEnabled-type' };
    }
    return { ok: true, value: raw };
  }

  function validateMaxPeerAvatarBytes(raw) {
    if (raw === null || raw === -1) {
      return { ok: true, value: -1 };
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
      return { ok: false, reason: 'maxPeerAvatarBytes-type' };
    }
    if (raw === -1) {
      return { ok: true, value: -1 };
    }
    if (raw < 0 || raw > MAX_FINITE_PEER_AVATAR_BYTES) {
      return { ok: false, reason: 'maxPeerAvatarBytes-range' };
    }
    return { ok: true, value: raw };
  }

  function validatePortalAudience(raw) {
    if (typeof raw !== 'string' || VALID_PORTAL_AUDIENCES.indexOf(raw) === -1) {
      return { ok: false, reason: 'portalAudience-value' };
    }
    return { ok: true, value: raw };
  }

  function validateShowPortals(raw) {
    if (typeof raw !== 'boolean') {
      return { ok: false, reason: 'showPortals-type' };
    }
    return { ok: true, value: raw };
  }

  function validatePersonalSpaceEnabled(raw) {
    if (typeof raw !== 'boolean') {
      return { ok: false, reason: 'personalSpaceEnabled-type' };
    }
    return { ok: true, value: raw };
  }

  function validateAvatarFilter(raw) {
    if (typeof raw !== 'string' || VALID_AVATAR_FILTERS.indexOf(raw) === -1) {
      return { ok: false, reason: 'avatarFilter-value' };
    }
    return { ok: true, value: raw };
  }

  function validateGraphicsQuality(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'graphicsQuality-type' };
    }
    const clean = raw.trim().toLowerCase();
    if (VALID_GRAPHICS_QUALITIES.indexOf(clean) === -1) {
      return { ok: false, reason: 'graphicsQuality-value' };
    }
    return { ok: true, value: clean };
  }

  function readQueryGraphicsQuality(win) {
    try {
      const search = win && win.location && typeof win.location.search === 'string' ? win.location.search : '';
      if (!search) return null;
      const params = new URLSearchParams(search);
      const raw = params.get('graphics') || params.get('quality');
      const checked = validateGraphicsQuality(raw);
      return checked.ok ? checked.value : null;
    } catch (_err) {
      return null;
    }
  }

  function classifyGraphicsQuality(userAgent, rendererString) {
    const ua = typeof userAgent === 'string' ? userAgent.toLowerCase() : '';
    const r = typeof rendererString === 'string' ? rendererString.toLowerCase() : '';

    if (/quest\s*3|quest\s*pro|steam\s*frame|steamframe|visionos|apple\s*vision/.test(ua)) {
      return 'medium';
    }
    if (/quest\s*[12]\b|\bquest\b|pacific|pico\s*4|pico\s*neo|\bpico\b|vive\s*focus|magic\s*leap/.test(ua)) {
      return 'low';
    }
    if (/oculusbrowser|mobile\s*vr|vrbrowser/.test(ua)) {
      return 'medium';
    }
    if (/iphone|ipod/.test(ua) || (/android/.test(ua) && /mobile/.test(ua))) {
      return 'low';
    }
    if (/ipad|android/.test(ua)) {
      return 'medium';
    }

    if (r) {
      if (/swiftshader|llvmpipe|softpipe|microsoft\s*basic\s*render|\bwarp\b|mesa\s*offscreen/.test(r)) {
        return 'low';
      }
      const isLaptop = /laptop|max-q|\bmobile\b/.test(r);
      const isUltraFlagship =
        /rtx\s*(30[89]0|40[89]0|50[89]0|a[456]\d{3}|pro\s*[456]\d{3}|[456]000\s*ada)|titan\s*rtx|rx\s*(69\d0|79\d0|90[789]0)|apple\s*m[2-9]\s*(max|ultra)/.test(
          r
        );
      const isUltraDesktop =
        !isLaptop &&
        /rtx\s*(30[67]0|40[67]0|50[67]0)|rx\s*(6[78]\d0|7[78]\d0|9060)|arc\s*b[57]\d{2}|apple\s*m[2-9]\s*pro/.test(r);
      if (isUltraFlagship || isUltraDesktop) {
        return 'ultra';
      }
      if (
        /\brtx\b|\bgtx\b|quadro|radeon\s*rx|radeon\s*pro|radeon\s*[678]80m|radeon\s*890m|arc\s*a\d|iris\s*xe|\bxe\s+graphics\b|apple\s*m[1-9]\b|geforce|nvidia|amd\s*radeon/.test(
          r
        )
      ) {
        return 'high';
      }
      if (/intel.*uhd|iris\s*plus|vega|adreno\s*[67]\d\d|apple\s*gpu/.test(r)) {
        return 'medium';
      }
      if (/intel.*hd\s*graphics|adreno\s*[1-5]\d\d|mali-|powervr/.test(r)) {
        return 'low';
      }
    }

    return 'high';
  }

  function probeWebGLRenderer(doc) {
    try {
      if (doc && typeof doc.querySelector === 'function') {
        const scene = doc.querySelector('a-scene');
        const gl =
          scene && scene.renderer && typeof scene.renderer.getContext === 'function'
            ? scene.renderer.getContext()
            : null;
        if (gl) {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          const str = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          if (typeof str === 'string' && str) return str;
        }
      }
    } catch (_err) {}
    try {
      if (doc && typeof doc.createElement === 'function') {
        const canvas = doc.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          const dbg = gl.getExtension('WEBGL_debug_renderer_info');
          const str = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          const lose = gl.getExtension('WEBGL_lose_context');
          if (lose && typeof lose.loseContext === 'function') lose.loseContext();
          if (typeof str === 'string' && str) return str;
        }
      }
    } catch (_err2) {}
    return '';
  }

  function validateSavedSites(raw) {
    if (!Array.isArray(raw)) return { ok: false, sites: [] };
    const sites = [];
    const seen = Object.create(null);
    for (let i = 0; i < raw.length && sites.length < MAX_SYNCED_SITES; i++) {
      const item = raw[i];
      if (!isPlainObject(item)) continue;
      const urlCheck = validateHttpsUrl(item.url);
      if (!urlCheck.ok || seen[urlCheck.url]) continue;
      const nameCheck = validateDestinationName(item.name);
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : 'site_' + sites.length;
      seen[urlCheck.url] = true;
      sites.push({
        id,
        name: nameCheck.ok ? nameCheck.name : urlCheck.hostname,
        url: urlCheck.url
      });
    }
    return { ok: true, sites };
  }

  function validateSelection(input, allowedCapabilities) {
    const allowedList =
      allowedCapabilities === undefined ? SUPPORTED_CAPABILITIES : normalizeCapabilities(allowedCapabilities);
    const allowed = Object.create(null);
    for (let i = 0; i < allowedList.length; i++) {
      allowed[allowedList[i]] = true;
    }

    const selection = {};
    const rejected = [];

    if (!isPlainObject(input)) {
      return { ok: false, selection, rejected: ['selection'] };
    }

    const keys = Object.keys(input);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (
        key !== 'avatar' &&
        key !== 'avatars' &&
        key !== 'preferences' &&
        key !== 'savedSites' &&
        key !== 'destination'
      ) {
        rejected.push(key);
      }
    }

    if (hasOwn(input, 'avatars') && input.avatars !== undefined && input.avatars !== null) {
      if (!allowed.avatar) {
        rejected.push('avatars');
      } else {
        const listCheck = validateAvatarList(input.avatars);
        if (listCheck.ok) {
          selection.avatars = listCheck.avatars;
        } else {
          rejected.push('avatars');
        }
      }
    }

    if (hasOwn(input, 'avatar') && input.avatar !== undefined && input.avatar !== null) {
      if (!allowed.avatar) {
        rejected.push('avatar');
      } else {
        const avCheck = validateAvatarSelection(input.avatar);
        if (avCheck.extraKeys && avCheck.extraKeys.length > 0) {
          for (let ak = 0; ak < avCheck.extraKeys.length; ak++) {
            rejected.push(avCheck.extraKeys[ak]);
          }
        }
        if (avCheck.ok) {
          selection.avatar = avCheck.avatar;
        } else {
          rejected.push(avCheck.reason || 'avatar');
        }
      }
    }

    if (hasOwn(input, 'preferences') && input.preferences !== undefined && input.preferences !== null) {
      if (!allowed.preferences) {
        rejected.push('preferences');
      } else if (!isPlainObject(input.preferences)) {
        rejected.push('preferences');
      } else {
        const prefs = {};
        const pKeys = Object.keys(input.preferences);
        for (let p = 0; p < pKeys.length; p++) {
          const pk = pKeys[p];
          if (
            pk !== 'speed' &&
            pk !== 'snapAngle' &&
            pk !== 'listenEnabled' &&
            pk !== 'portalAudience' &&
            pk !== 'maxPeerAvatarBytes' &&
            pk !== 'showPortals' &&
            pk !== 'personalSpaceEnabled' &&
            pk !== 'avatarFilter' &&
            pk !== 'graphicsQuality'
          ) {
            rejected.push('preferences.' + pk);
          }
        }
        if (hasOwn(input.preferences, 'speed') && input.preferences.speed !== undefined) {
          const sp = validateSpeed(input.preferences.speed);
          if (sp.ok) prefs.speed = sp.value;
          else rejected.push('preferences.speed');
        }
        if (hasOwn(input.preferences, 'snapAngle') && input.preferences.snapAngle !== undefined) {
          const sa = validateSnapAngle(input.preferences.snapAngle);
          if (sa.ok) prefs.snapAngle = sa.value;
          else rejected.push('preferences.snapAngle');
        }
        if (hasOwn(input.preferences, 'listenEnabled') && input.preferences.listenEnabled !== undefined) {
          const le = validateListenEnabled(input.preferences.listenEnabled);
          if (le.ok) prefs.listenEnabled = le.value;
          else rejected.push('preferences.listenEnabled');
        }
        if (hasOwn(input.preferences, 'portalAudience') && input.preferences.portalAudience !== undefined) {
          const pa = validatePortalAudience(input.preferences.portalAudience);
          if (pa.ok) prefs.portalAudience = pa.value;
          else rejected.push('preferences.portalAudience');
        }
        if (hasOwn(input.preferences, 'maxPeerAvatarBytes') && input.preferences.maxPeerAvatarBytes !== undefined) {
          const mp = validateMaxPeerAvatarBytes(input.preferences.maxPeerAvatarBytes);
          if (mp.ok) prefs.maxPeerAvatarBytes = mp.value;
          else rejected.push('preferences.maxPeerAvatarBytes');
        }
        if (hasOwn(input.preferences, 'showPortals') && input.preferences.showPortals !== undefined) {
          const sh = validateShowPortals(input.preferences.showPortals);
          if (sh.ok) prefs.showPortals = sh.value;
          else rejected.push('preferences.showPortals');
        }
        if (hasOwn(input.preferences, 'personalSpaceEnabled') && input.preferences.personalSpaceEnabled !== undefined) {
          const ps = validatePersonalSpaceEnabled(input.preferences.personalSpaceEnabled);
          if (ps.ok) prefs.personalSpaceEnabled = ps.value;
          else rejected.push('preferences.personalSpaceEnabled');
        }
        if (hasOwn(input.preferences, 'avatarFilter') && input.preferences.avatarFilter !== undefined) {
          const af = validateAvatarFilter(input.preferences.avatarFilter);
          if (af.ok) prefs.avatarFilter = af.value;
          else rejected.push('preferences.avatarFilter');
        }
        if (
          hasOwn(input.preferences, 'graphicsQuality') &&
          input.preferences.graphicsQuality !== undefined &&
          input.preferences.graphicsQuality !== null
        ) {
          const gq = validateGraphicsQuality(input.preferences.graphicsQuality);
          if (gq.ok) prefs.graphicsQuality = gq.value;
          else rejected.push('preferences.graphicsQuality');
        }
        if (Object.keys(prefs).length > 0) {
          selection.preferences = prefs;
        }
      }
    }

    if (hasOwn(input, 'savedSites') && input.savedSites !== undefined && input.savedSites !== null) {
      if (!allowed.savedSites) {
        rejected.push('savedSites');
      } else {
        const checkedSites = validateSavedSites(input.savedSites);
        if (checkedSites.ok) {
          selection.savedSites = checkedSites.sites;
        } else {
          rejected.push('savedSites');
        }
      }
    }

    if (hasOwn(input, 'destination') && input.destination !== undefined && input.destination !== null) {
      if (!allowed.destination) {
        rejected.push('destination');
      } else if (!isPlainObject(input.destination)) {
        rejected.push('destination');
      } else {
        const dName = validateDestinationName(input.destination.name);
        const dUrl = validateHttpsUrl(input.destination.url);
        if (!dName.ok) rejected.push('destination.name');
        if (!dUrl.ok) rejected.push('destination.url');
        if (dName.ok && dUrl.ok) {
          selection.destination = { name: dName.name, url: dUrl.url };
        }
      }
    }

    return {
      ok: rejected.length === 0,
      selection,
      rejected
    };
  }

  function getTrustedTopContext(win) {
    if (!win || typeof win.postMessage !== 'function' || typeof win.addEventListener !== 'function') {
      return { ok: false, reason: 'no-window' };
    }
    let isTop;
    try {
      isTop = win === win.top;
    } catch (_err) {
      isTop = false;
    }
    if (!isTop) {
      return { ok: false, reason: 'not-top-window' };
    }
    const origin = win.location && typeof win.location.origin === 'string' ? win.location.origin : '';
    if (!origin || origin === 'null') {
      return { ok: false, reason: 'opaque-origin' };
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch (_err) {
      return { ok: false, reason: 'invalid-origin' };
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== origin) {
      return { ok: false, reason: 'unsupported-origin' };
    }
    return { ok: true, win, origin };
  }

  function generateNonce(win) {
    const bytes = new Uint8Array(16);
    const cryptoObj = (win && win.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
      throw new Error('AWorldsClient requires crypto.getRandomValues for nonce generation.');
    }
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      hex += (b < 16 ? '0' : '') + b.toString(16);
    }
    return hex;
  }

  function readDeclarativeCapabilities(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return SUPPORTED_CAPABILITIES.slice();
    }
    const attr = doc.currentScript.getAttribute('data-aw-capabilities');
    if (!attr || !attr.trim()) {
      return SUPPORTED_CAPABILITIES.slice();
    }
    const parts = attr.split(',');
    const cleaned = [];
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (item) cleaned.push(item);
    }
    return normalizeCapabilities(cleaned);
  }

  function shouldAutoRequest(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return true;
    }
    const attr = doc.currentScript.getAttribute('data-aw-auto');
    if (typeof attr === 'string' && attr.trim().toLowerCase() === 'false') {
      return false;
    }
    return true;
  }

  function readLocalPrefs(win) {
    const out = {};
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return out;
      const raw = storage.getItem(LOCAL_PREFS_KEY);
      if (!raw) return out;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return out;
      const sp = validateSpeed(parsed.speed);
      if (sp.ok) out.speed = sp.value;
      const sa = validateSnapAngle(parsed.snapAngle);
      if (sa.ok) out.snapAngle = sa.value;
      const mp = validateMaxPeerAvatarBytes(parsed.maxPeerAvatarBytes);
      if (mp.ok) out.maxPeerAvatarBytes = mp.value;
      const sh = validateShowPortals(parsed.showPortals);
      if (sh.ok) out.showPortals = sh.value;
      const ps = validatePersonalSpaceEnabled(parsed.personalSpaceEnabled);
      if (ps.ok) out.personalSpaceEnabled = ps.value;
      const af = validateAvatarFilter(parsed.avatarFilter);
      if (af.ok) out.avatarFilter = af.value;
      const gq = validateGraphicsQuality(parsed.graphicsQuality);
      if (gq.ok) out.graphicsQuality = gq.value;
    } catch (_err) {}
    return out;
  }

  function writeLocalPrefs(win, prefs) {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      const toSave = {};
      if (prefs.speed !== undefined) toSave.speed = prefs.speed;
      if (prefs.snapAngle !== undefined) toSave.snapAngle = prefs.snapAngle;
      if (prefs.maxPeerAvatarBytes !== undefined) toSave.maxPeerAvatarBytes = prefs.maxPeerAvatarBytes;
      if (prefs.showPortals !== undefined) toSave.showPortals = prefs.showPortals;
      if (prefs.personalSpaceEnabled !== undefined) toSave.personalSpaceEnabled = prefs.personalSpaceEnabled;
      if (prefs.avatarFilter !== undefined) toSave.avatarFilter = prefs.avatarFilter;
      if (prefs.graphicsQuality !== undefined) toSave.graphicsQuality = prefs.graphicsQuality;
      storage.setItem(LOCAL_PREFS_KEY, JSON.stringify(toSave));
    } catch (_err) {}
  }

  function createClient(win, options) {
    const opts = isPlainObject(options) ? options : {};
    const doc = win && win.document ? win.document : null;
    const defaultCapabilities = normalizeCapabilities(
      opts.capabilities !== undefined ? opts.capabilities : readDeclarativeCapabilities(doc)
    );
    const defaultTimeoutMs =
      typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;

    let destroyed = false;
    let status = 'idle';
    let selectionSource = 'none';
    let currentRevision = 0;
    let latestNonce = null;
    let requestedCapabilities = defaultCapabilities.slice();
    let responseTimer = null;
    let inRequest = false;
    let consecutiveReadyCount = 0;

    let activeAvatar = null;
    let activeAvatarBlobUrl = null;
    let activeAvatarMetaList = [];
    const avatarBinaryCache = new Map();
    const avatarFetchPromises = new Map();
    const pendingChunkReads = new Map();
    let avatarEnforceGuest = false;
    let pendingGuestReset = false;
    let activePreferences = readLocalPrefs(win);
    let activeSavedSites = null;
    let activeDestination = null;
    let pendingDestination = null;
    let lastSettingsError = '';

    const controlsState = new WeakMap();
    const graphicsState = new WeakMap();
    const boundElements = new WeakSet();
    let cachedRecommendedGraphics = null;
    let queryGraphicsOverride = readQueryGraphicsQuality(win);
    let lastEmittedGraphicsQuality = null;
    const registeredMenus = new WeakSet();
    const pendingMutations = new Map();
    let mutationObserver = null;

    function getUrlApi() {
      return (win && win.URL) || global.URL || null;
    }

    function getBlobCtor() {
      return (win && win.Blob) || global.Blob || null;
    }

    function revokeAvatarBlobUrl(blobUrl) {
      const urlApi = getUrlApi();
      if (blobUrl && urlApi && typeof urlApi.revokeObjectURL === 'function') {
        try {
          urlApi.revokeObjectURL(blobUrl);
        } catch (_err) {}
      }
    }

    function createAvatarBlobUrl(bytes) {
      const urlApi = getUrlApi();
      const BlobCtor = getBlobCtor();
      if (!BlobCtor || !urlApi || typeof urlApi.createObjectURL !== 'function') {
        return null;
      }
      const blob = new BlobCtor([bytes], { type: 'model/gltf-binary' });
      return urlApi.createObjectURL(blob);
    }

    function clearActiveAvatarBlob() {
      const prevUrl = activeAvatarBlobUrl;
      activeAvatar = null;
      activeAvatarBlobUrl = null;
      revokeAvatarBlobUrl(prevUrl);
    }

    function pruneAvatarBinaryCache() {
      const keep = new Set();
      for (let i = 0; i < activeAvatarMetaList.length; i++) {
        keep.add(activeAvatarMetaList[i].sha256);
      }
      if (activeAvatar && activeAvatar.sha256) {
        keep.add(activeAvatar.sha256);
      }
      avatarBinaryCache.forEach(function (_val, key) {
        if (!keep.has(key)) {
          avatarBinaryCache.delete(key);
        }
      });
    }

    function setActiveAvatarRecord(nextAvatar) {
      if (!nextAvatar) {
        clearActiveAvatarBlob();
        return;
      }
      avatarBinaryCache.set(nextAvatar.sha256, nextAvatar.data);
      if (activeAvatar && activeAvatarBlobUrl && activeAvatar.sha256 === nextAvatar.sha256) {
        activeAvatar = {
          data: activeAvatar.data,
          sha256: activeAvatar.sha256,
          bytes: activeAvatar.bytes,
          name: nextAvatar.name,
          stats: nextAvatar.stats || activeAvatar.stats || null,
          updatedAt: nextAvatar.updatedAt
        };
        return;
      }
      const nextUrl = createAvatarBlobUrl(nextAvatar.data);
      if (!nextUrl) {
        clearActiveAvatarBlob();
        return;
      }
      const prevUrl = activeAvatarBlobUrl;
      activeAvatar = {
        data: nextAvatar.data,
        sha256: nextAvatar.sha256,
        bytes: nextAvatar.bytes,
        name: nextAvatar.name,
        stats: nextAvatar.stats || null,
        updatedAt: nextAvatar.updatedAt
      };
      activeAvatarBlobUrl = nextUrl;
      sync();
      revokeAvatarBlobUrl(prevUrl);
    }

    function refreshPrimaryAvatarFromCache() {
      if (activeAvatarMetaList.length === 0) {
        clearActiveAvatarBlob();
        return;
      }
      const primary = activeAvatarMetaList[0];
      const cached = avatarBinaryCache.get(primary.sha256);
      if (cached) {
        setActiveAvatarRecord({
          data: cached,
          sha256: primary.sha256,
          bytes: cached.byteLength,
          name: primary.name,
          stats: primary.stats || null,
          updatedAt: primary.updatedAt
        });
      } else {
        clearActiveAvatarBlob();
      }
    }

    function requestAvatarChunk(sha256, offset, length) {
      if (destroyed) return Promise.resolve({ ok: false, error: 'Destroyed.' });
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) return Promise.resolve({ ok: false, error: 'Unsupported context.' });
      const nonce = generateNonce(win);
      return new Promise(function (resolve) {
        const setT = win && typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        const timer = setT(function () {
          pendingChunkReads.delete(nonce);
          resolve({ ok: false, error: 'Timed out reading avatar chunk.' });
        }, AVATAR_CHUNK_TIMEOUT_MS);
        pendingChunkReads.set(nonce, { resolve, timer });
        ctx.win.postMessage(
          {
            type: MSG_AVATAR_CHUNK,
            version: PROTOCOL_VERSION,
            nonce,
            sha256,
            offset,
            length
          },
          ctx.origin
        );
      });
    }

    function fetchAvatarBinaryFromExtension(meta) {
      if (destroyed || !meta || !meta.sha256) return Promise.resolve(null);
      const existing = avatarBinaryCache.get(meta.sha256);
      if (existing && existing.byteLength === meta.bytes) {
        return Promise.resolve(existing);
      }
      if (avatarFetchPromises.has(meta.sha256)) {
        return avatarFetchPromises.get(meta.sha256);
      }
      const fetchP = (function () {
        const total = meta.bytes;
        const out = new Uint8Array(total);
        let offset = 0;
        function nextSlice() {
          if (destroyed || !isTrusted()) return Promise.resolve(null);
          if (offset >= total) {
            if (!validateGlbHeader(out)) return Promise.resolve(null);
            avatarBinaryCache.set(meta.sha256, out);
            refreshPrimaryAvatarFromCache();
            emitChange();
            return Promise.resolve(out);
          }
          const want = Math.min(AVATAR_IPC_CHUNK_BYTES, total - offset);
          return requestAvatarChunk(meta.sha256, offset, want).then(function (reply) {
            if (destroyed || !reply || !reply.ok || typeof reply.b64 !== 'string') {
              return null;
            }
            const part = base64ToBytes(reply.b64, want);
            if (!part || part.byteLength === 0 || offset + part.byteLength > total) {
              return null;
            }
            out.set(part, offset);
            offset += part.byteLength;
            return nextSlice();
          });
        }
        return nextSlice();
      })().finally(function () {
        avatarFetchPromises.delete(meta.sha256);
      });
      avatarFetchPromises.set(meta.sha256, fetchP);
      return fetchP;
    }

    function ensureAllAvatarBinariesLoaded() {
      for (let i = 0; i < activeAvatarMetaList.length; i++) {
        const meta = activeAvatarMetaList[i];
        if (meta.url) continue;
        if (!avatarBinaryCache.has(meta.sha256)) {
          fetchAvatarBinaryFromExtension(meta);
        }
      }
    }

    function clonePreferences(prefs) {
      const out = {};
      if (prefs.speed !== undefined) out.speed = prefs.speed;
      if (prefs.snapAngle !== undefined) out.snapAngle = prefs.snapAngle;
      if (prefs.listenEnabled !== undefined) out.listenEnabled = prefs.listenEnabled;
      if (prefs.portalAudience !== undefined) out.portalAudience = prefs.portalAudience;
      if (prefs.maxPeerAvatarBytes !== undefined) out.maxPeerAvatarBytes = prefs.maxPeerAvatarBytes;
      if (prefs.showPortals !== undefined) out.showPortals = prefs.showPortals;
      if (prefs.personalSpaceEnabled !== undefined) out.personalSpaceEnabled = prefs.personalSpaceEnabled;
      if (prefs.avatarFilter !== undefined) out.avatarFilter = prefs.avatarFilter;
      if (prefs.graphicsQuality !== undefined) out.graphicsQuality = prefs.graphicsQuality;
      return out;
    }

    function getRecommendedGraphicsQuality() {
      if (cachedRecommendedGraphics !== null) return cachedRecommendedGraphics;
      if (typeof opts.detectGraphicsQuality === 'function') {
        const custom = validateGraphicsQuality(opts.detectGraphicsQuality());
        if (custom.ok) {
          cachedRecommendedGraphics = custom.value;
          return cachedRecommendedGraphics;
        }
      }
      const ua = win && win.navigator && typeof win.navigator.userAgent === 'string' ? win.navigator.userAgent : '';
      const renderer = probeWebGLRenderer(doc);
      cachedRecommendedGraphics = classifyGraphicsQuality(ua, renderer);
      return cachedRecommendedGraphics;
    }

    function resolveEffectiveGraphicsQuality() {
      const recommended = getRecommendedGraphicsQuality();
      if (queryGraphicsOverride) {
        return { quality: queryGraphicsOverride, source: 'query', recommended };
      }
      if (activePreferences.graphicsQuality !== undefined) {
        return {
          quality: activePreferences.graphicsQuality,
          source: isTrusted() ? 'extension' : 'local',
          recommended
        };
      }
      return { quality: recommended, source: 'auto', recommended };
    }

    function getGraphicsQuality() {
      return resolveEffectiveGraphicsQuality().quality;
    }

    function cloneSavedSites(list) {
      if (!Array.isArray(list)) return null;
      return list.map(function (item) {
        return { id: item.id, name: item.name, url: item.url };
      });
    }

    function isTrusted() {
      return selectionSource === 'extension' && status === 'ok';
    }

    function getState() {
      const gfx = resolveEffectiveGraphicsQuality();
      return {
        version: PROTOCOL_VERSION,
        status,
        source: selectionSource,
        trusted: isTrusted(),
        revision: currentRevision,
        capabilities: requestedCapabilities.slice(),
        graphicsQuality: gfx.quality,
        graphicsQualitySource: gfx.source,
        recommendedGraphicsQuality: gfx.recommended,
        selection: {
          avatar:
            activeAvatar && activeAvatarBlobUrl
              ? {
                  url: activeAvatarBlobUrl,
                  sha256: activeAvatar.sha256,
                  bytes: activeAvatar.bytes,
                  name: activeAvatar.name,
                  stats: activeAvatar.stats || null,
                  updatedAt: activeAvatar.updatedAt
                }
              : activeAvatarMetaList.length > 0 && activeAvatarMetaList[0].url
                ? {
                    url: activeAvatarMetaList[0].url,
                    sha256: activeAvatarMetaList[0].sha256,
                    bytes: activeAvatarMetaList[0].bytes,
                    name: activeAvatarMetaList[0].name,
                    stats: activeAvatarMetaList[0].stats || null,
                    updatedAt: activeAvatarMetaList[0].updatedAt
                  }
                : null,
          avatars: activeAvatarMetaList.map(function (m) {
            const entry = {
              sha256: m.sha256,
              bytes: m.bytes,
              name: m.name,
              stats: m.stats || null,
              updatedAt: m.updatedAt,
              loaded: avatarBinaryCache.has(m.sha256)
            };
            if (m.url) entry.url = m.url;
            return entry;
          }),
          preferences: clonePreferences(activePreferences),
          savedSites: cloneSavedSites(activeSavedSites),
          destination: activeDestination ? { name: activeDestination.name, url: activeDestination.url } : null
        },
        pendingDestination: pendingDestination ? { name: pendingDestination.name, url: pendingDestination.url } : null
      };
    }

    function emitChange() {
      if (destroyed || !win) return;
      const detail = getState();
      const CustomEventCtor = win.CustomEvent || (typeof CustomEvent !== 'undefined' ? CustomEvent : null);
      if (typeof win.dispatchEvent === 'function' && CustomEventCtor) {
        try {
          win.dispatchEvent(new CustomEventCtor('aw-client-change', { detail }));
        } catch (_err) {}
      }
      const scene = doc && typeof doc.querySelector === 'function' ? doc.querySelector('a-scene') : null;
      if (scene && typeof scene.dispatchEvent === 'function' && CustomEventCtor) {
        try {
          scene.dispatchEvent(new CustomEventCtor('aw-client-change', { detail, bubbles: true }));
        } catch (_err2) {}
      }
      const prevGfx = lastEmittedGraphicsQuality;
      if (prevGfx !== null && detail.graphicsQuality !== prevGfx) {
        lastEmittedGraphicsQuality = detail.graphicsQuality;
        const gfxDetail = {
          quality: detail.graphicsQuality,
          previousQuality: prevGfx,
          source: detail.graphicsQualitySource,
          recommended: detail.recommendedGraphicsQuality
        };
        if (typeof win.dispatchEvent === 'function' && CustomEventCtor) {
          try {
            win.dispatchEvent(new CustomEventCtor('aw-graphics-quality-change', { detail: gfxDetail }));
          } catch (_err3) {}
        }
        if (scene && typeof scene.dispatchEvent === 'function' && CustomEventCtor) {
          try {
            scene.dispatchEvent(
              new CustomEventCtor('aw-graphics-quality-change', { detail: gfxDetail, bubbles: false })
            );
          } catch (_err4) {}
        }
      } else if (prevGfx === null) {
        lastEmittedGraphicsQuality = detail.graphicsQuality;
      }
      refreshSettingsPanels();
    }

    function queryAll(selector) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      try {
        return doc.querySelectorAll(selector) || [];
      } catch (_err) {
        return [];
      }
    }

    function isRemoteElement(el) {
      if (!el || typeof el.hasAttribute !== 'function') return false;
      if (el.hasAttribute('data-aw-remote') || el.hasAttribute('aw-remote')) return true;
      if (typeof el.getAttribute === 'function') {
        const id = el.getAttribute('id') || '';
        if (id.indexOf('aw-peer-') === 0) return true;
      }
      return false;
    }

    function applyAvatarToElement(el) {
      if (!el || isRemoteElement(el) || !el.components || !el.components['aw-avatar']) {
        return false;
      }
      const comp = el.components['aw-avatar'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }
      if (typeof el.hasAttribute === 'function' && el.hasAttribute('data-aw-avatar-override')) {
        return false;
      }
      if (activeAvatarBlobUrl) {
        if (comp.data.src !== activeAvatarBlobUrl) {
          el.setAttribute('aw-avatar', 'src', activeAvatarBlobUrl);
        }
        return true;
      }
      if (activeAvatarMetaList.length > 0 && activeAvatarMetaList[0] && activeAvatarMetaList[0].url) {
        return false;
      }
      if (avatarEnforceGuest || pendingGuestReset) {
        if (comp.data.src !== '') {
          el.setAttribute('aw-avatar', 'src', '');
        }
        if (pendingGuestReset && !avatarEnforceGuest) {
          pendingGuestReset = false;
        }
        return true;
      }
      return false;
    }

    function applyControlsToElement(el) {
      if (!el || isRemoteElement(el) || !el.components || !el.components['aw-controls']) {
        return false;
      }
      const comp = el.components['aw-controls'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }

      let rec = controlsState.get(el);
      let changed = false;

      if (activePreferences.speed !== undefined) {
        if (!rec) {
          rec = { speedApplied: false, origSpeed: undefined, snapAngleApplied: false, origSnapAngle: undefined };
          controlsState.set(el, rec);
        }
        if (!rec.speedApplied) {
          rec.origSpeed = comp.data.speed;
          rec.speedApplied = true;
        }
        if (comp.data.speed !== activePreferences.speed) {
          el.setAttribute('aw-controls', 'speed', activePreferences.speed);
          changed = true;
        }
      } else if (rec && rec.speedApplied) {
        const restoreSpeed = rec.origSpeed;
        rec.speedApplied = false;
        rec.origSpeed = undefined;
        if (restoreSpeed !== undefined && comp.data.speed !== restoreSpeed) {
          el.setAttribute('aw-controls', 'speed', restoreSpeed);
          changed = true;
        }
      }

      if (activePreferences.snapAngle !== undefined) {
        if (!rec) {
          rec = { speedApplied: false, origSpeed: undefined, snapAngleApplied: false, origSnapAngle: undefined };
          controlsState.set(el, rec);
        }
        if (!rec.snapAngleApplied) {
          rec.origSnapAngle = comp.data.snapAngle;
          rec.snapAngleApplied = true;
        }
        if (comp.data.snapAngle !== activePreferences.snapAngle) {
          el.setAttribute('aw-controls', 'snapAngle', activePreferences.snapAngle);
          changed = true;
        }
      } else if (rec && rec.snapAngleApplied) {
        const restoreSnap = rec.origSnapAngle;
        rec.snapAngleApplied = false;
        rec.origSnapAngle = undefined;
        if (restoreSnap !== undefined && comp.data.snapAngle !== restoreSnap) {
          el.setAttribute('aw-controls', 'snapAngle', restoreSnap);
          changed = true;
        }
      }

      return changed;
    }

    function applyVoiceToElement(el) {
      if (!el || !el.components || !el.components['aw-voice']) return false;
      const voice = el.components['aw-voice'];
      if (!voice) return false;
      const patch = {};
      let hasAny = false;
      if (activePreferences.listenEnabled !== undefined) {
        patch.listenEnabled = activePreferences.listenEnabled;
        hasAny = true;
      }
      if (activePreferences.personalSpaceEnabled !== undefined) {
        patch.personalSpaceEnabled = activePreferences.personalSpaceEnabled;
        hasAny = true;
      }
      if (activePreferences.avatarFilter !== undefined) {
        patch.avatarFilter = activePreferences.avatarFilter;
        hasAny = true;
      }
      if (!hasAny) return false;
      if (typeof voice.applyClientPreferences === 'function') {
        voice.applyClientPreferences(patch);
        return true;
      }
      if (patch.personalSpaceEnabled !== undefined && typeof voice.setPersonalSpaceEnabled === 'function') {
        voice.setPersonalSpaceEnabled(patch.personalSpaceEnabled);
      }
      if (patch.avatarFilter !== undefined && typeof voice.setAvatarFilter === 'function') {
        voice.setAvatarFilter(patch.avatarFilter);
      }
      return true;
    }

    function applySharedPortalsToElement(el) {
      if (!el || !el.components || !el.components['aw-shared-portals']) return false;
      const hasShow = activePreferences.showPortals !== undefined;
      const hasAudience = activePreferences.portalAudience !== undefined;
      if (!hasShow && !hasAudience) return false;
      const comp = el.components['aw-shared-portals'];
      if (!comp) return false;
      if (typeof comp.applyClientPreferences === 'function') {
        const patch = {};
        if (hasShow) patch.showPortals = activePreferences.showPortals;
        if (hasAudience) patch.portalAudience = activePreferences.portalAudience;
        comp.applyClientPreferences(patch);
        return true;
      }
      if (hasShow && typeof comp.setShowPortals === 'function') {
        comp.setShowPortals(activePreferences.showPortals);
        return true;
      }
      if (hasShow && typeof comp.setHideRemotePortals === 'function') {
        comp.setHideRemotePortals(!activePreferences.showPortals);
        return true;
      }
      return false;
    }

    function applyPortalsToElement(el) {
      if (!el || !el.components || !el.components['aw-portals']) return false;
      if (activePreferences.showPortals === undefined) return false;
      const comp = el.components['aw-portals'];
      if (!comp || typeof comp.setRemotePortalsHidden !== 'function') return false;
      comp.setRemotePortalsHidden(!activePreferences.showPortals);
      return true;
    }

    function applyGraphicsToElement(el, forceOverride) {
      if (!el || !el.components || !el.components['aw-graphics']) return false;
      const comp = el.components['aw-graphics'];
      const ctrl = comp && comp.controller ? comp.controller : null;
      if (!ctrl || typeof ctrl.setQuality !== 'function') return false;

      if (!forceOverride && queryGraphicsOverride) {
        return false;
      }

      const explicitPref = activePreferences.graphicsQuality;
      if (explicitPref !== undefined) {
        if (!graphicsState.has(el)) {
          const origRaw =
            comp.data && typeof comp.data.quality === 'string' ? comp.data.quality.trim().toLowerCase() : 'auto';
          graphicsState.set(el, { origQuality: origRaw || 'auto' });
        }
        if (forceOverride) {
          ctrl.setQuality(explicitPref, { clearQueryOverride: true });
        } else {
          ctrl.setQuality(explicitPref, { fromClient: true });
        }
        return true;
      }

      if (graphicsState.has(el) || forceOverride) {
        const rec = graphicsState.get(el);
        graphicsState.delete(el);
        const orig = rec
          ? rec.origQuality
          : comp.data && typeof comp.data.quality === 'string'
            ? comp.data.quality.trim().toLowerCase()
            : 'auto';
        const restoreTier = VALID_GRAPHICS_QUALITIES.indexOf(orig) !== -1 ? orig : getRecommendedGraphicsQuality();
        if (forceOverride) {
          ctrl.setQuality(restoreTier, { clearQueryOverride: true });
        } else {
          ctrl.setQuality(restoreTier, { fromClient: true });
        }
        return true;
      }

      return false;
    }

    function applyMenuSync(el) {
      if (!el || !el.components || !el.components['aw-menu']) return false;
      const menu = el.components['aw-menu'];
      if (!menu) return false;
      ensureSettingsPanel(menu);

      if (isTrusted() && Array.isArray(activeSavedSites)) {
        if (typeof menu.setSyncedSites === 'function') {
          menu.setSyncedSites(activeSavedSites);
        }
      } else if (typeof menu.clearSyncedSites === 'function') {
        menu.clearSyncedSites();
      }

      if (pendingDestination && typeof menu.addSite === 'function') {
        const dest = pendingDestination;
        pendingDestination = null;
        menu.addSite(dest.url, dest.name);
      }
      return true;
    }

    function currentDisplaySpeed() {
      if (activePreferences.speed !== undefined) return activePreferences.speed;
      const controlEls = queryAll('[aw-controls]');
      for (let i = 0; i < controlEls.length; i++) {
        const comp = controlEls[i].components && controlEls[i].components['aw-controls'];
        if (comp && comp.data && typeof comp.data.speed === 'number') return comp.data.speed;
      }
      return DEFAULT_SPEED;
    }

    function currentDisplaySnapAngle() {
      if (activePreferences.snapAngle !== undefined) return activePreferences.snapAngle;
      const controlEls = queryAll('[aw-controls]');
      for (let i = 0; i < controlEls.length; i++) {
        const comp = controlEls[i].components && controlEls[i].components['aw-controls'];
        if (comp && comp.data && typeof comp.data.snapAngle === 'number') return comp.data.snapAngle;
      }
      return DEFAULT_SNAP_ANGLE;
    }

    function hasPortalsOnScene() {
      return queryAll('[aw-portals]').length > 0 || queryAll('[aw-shared-portals]').length > 0;
    }

    function currentDisplayShowPortals() {
      if (activePreferences.showPortals !== undefined) return activePreferences.showPortals;
      const sharedEls = queryAll('[aw-shared-portals]');
      for (let i = 0; i < sharedEls.length; i++) {
        const comp = sharedEls[i].components && sharedEls[i].components['aw-shared-portals'];
        if (comp && typeof comp.getShowPortals === 'function') return Boolean(comp.getShowPortals());
        if (comp && typeof comp.getHideRemotePortals === 'function') return !comp.getHideRemotePortals();
      }
      const portalEls = queryAll('[aw-portals]');
      for (let j = 0; j < portalEls.length; j++) {
        const comp = portalEls[j].components && portalEls[j].components['aw-portals'];
        if (comp && typeof comp.areRemotePortalsHidden === 'function') return !comp.areRemotePortalsHidden();
      }
      return true;
    }

    function buildSettingsMenuItems() {
      const speed = currentDisplaySpeed();
      const snapAngle = currentDisplaySnapAngle();
      const items = [];
      if (!isTrusted()) {
        items.push({
          type: 'banner',
          id: 'settings-extension',
          tone: 'info',
          text: 'Install the browser extension to sync settings across worlds.',
          subtitle: 'Changes here stay on this site only.',
          actionLabel: 'Get extension',
          onAction: function (menu) {
            if (menu && typeof menu.openExtensionInstall === 'function') menu.openExtensionInstall();
          }
        });
      }
      const gfx = resolveEffectiveGraphicsQuality();
      const gfxMeta = GRAPHICS_QUALITY_META[gfx.quality] || GRAPHICS_QUALITY_META.high;
      let gfxSubtitle = gfxMeta.hint;
      if (gfx.source === 'query') {
        gfxSubtitle = 'URL override (?graphics=' + gfx.quality + ') · tap any tier to change';
      } else if (gfx.source === 'auto') {
        gfxSubtitle = 'Auto · ' + gfxMeta.hint;
      }
      items.push(
        {
          type: 'slider',
          id: 'settings-walk-speed',
          label: 'Walk speed',
          min: MIN_SPEED,
          max: MAX_SPEED,
          step: SPEED_STEP,
          value: speed,
          formatValue: function (v) {
            return Number(v).toFixed(1) + ' m/s';
          },
          onChange: function (v) {
            updatePreferences({ speed: v });
          }
        },
        {
          type: 'segmented',
          id: 'settings-snap-turn',
          label: 'Snap turn',
          value: snapAngle,
          options: VALID_SNAP_ANGLES.map(function (angle) {
            return { value: angle, label: angle + '°' };
          }),
          onChange: function (angle) {
            updatePreferences({ snapAngle: angle });
          }
        },
        {
          type: 'segmented',
          id: 'settings-graphics-quality',
          label: 'Graphics quality',
          subtitle: gfxSubtitle,
          stacked: true,
          value: gfx.quality,
          options: VALID_GRAPHICS_QUALITIES.map(function (tier) {
            return { value: tier, label: GRAPHICS_QUALITY_META[tier].label };
          }),
          onChange: function (tier) {
            updatePreferences({ graphicsQuality: tier });
          }
        }
      );

      if (hasPortalsOnScene()) {
        items.push({
          type: 'toggle',
          id: 'settings-show-portals',
          label: 'Show portals',
          value: currentDisplayShowPortals(),
          onChange: function (v) {
            updatePreferences({ showPortals: v });
          }
        });
      }

      if (lastSettingsError) {
        items.push({ type: 'text', text: lastSettingsError, tone: 'danger' });
      }
      return items;
    }

    function ensureSettingsPanel(menu) {
      if (!menu || typeof menu.registerPanel !== 'function' || registeredMenus.has(menu)) return;
      registeredMenus.add(menu);
      menu.registerPanel({
        id: 'settings',
        title: 'Settings',
        order: 50,
        getItems: buildSettingsMenuItems
      });
    }

    function refreshSettingsPanels() {
      const menuEls = queryAll('[aw-menu]');
      for (let i = 0; i < menuEls.length; i++) {
        const menu = menuEls[i].components && menuEls[i].components['aw-menu'];
        if (menu && typeof menu.refresh === 'function') {
          ensureSettingsPanel(menu);
          menu.refresh();
        }
      }
    }

    function onElementReady() {
      if (destroyed) return;
      sync();
    }

    function bindElementListeners(el) {
      if (!el || boundElements.has(el) || typeof el.addEventListener !== 'function') {
        return;
      }
      boundElements.add(el);
      el.addEventListener('loaded', onElementReady);
      el.addEventListener('componentinitialized', onElementReady);
    }

    function sync(forceGraphicsOverride) {
      if (destroyed || !doc) return;

      const scenes = queryAll('a-scene');
      for (let s = 0; s < scenes.length; s++) {
        bindElementListeners(scenes[s]);
      }

      const avatarEls = queryAll('[aw-avatar]');
      for (let a = 0; a < avatarEls.length; a++) {
        if (isRemoteElement(avatarEls[a])) continue;
        bindElementListeners(avatarEls[a]);
        applyAvatarToElement(avatarEls[a]);
      }

      const controlEls = queryAll('[aw-controls]');
      for (let c = 0; c < controlEls.length; c++) {
        if (isRemoteElement(controlEls[c])) continue;
        bindElementListeners(controlEls[c]);
        applyControlsToElement(controlEls[c]);
      }

      const voiceEls = queryAll('[aw-voice]');
      for (let v = 0; v < voiceEls.length; v++) {
        bindElementListeners(voiceEls[v]);
        applyVoiceToElement(voiceEls[v]);
      }

      const sharedPortalEls = queryAll('[aw-shared-portals]');
      for (let sp = 0; sp < sharedPortalEls.length; sp++) {
        bindElementListeners(sharedPortalEls[sp]);
        applySharedPortalsToElement(sharedPortalEls[sp]);
      }

      const portalEls = queryAll('[aw-portals]');
      for (let pe = 0; pe < portalEls.length; pe++) {
        bindElementListeners(portalEls[pe]);
        applyPortalsToElement(portalEls[pe]);
      }

      const sharingEls = queryAll('[aw-sharing]');
      for (let sh = 0; sh < sharingEls.length; sh++) {
        const sharingComp = sharingEls[sh] && sharingEls[sh].components && sharingEls[sh].components['aw-sharing'];
        if (
          sharingComp &&
          typeof sharingComp.applyClientPreferences === 'function' &&
          activePreferences.maxPeerAvatarBytes !== undefined
        ) {
          sharingComp.applyClientPreferences({ maxPeerAvatarBytes: activePreferences.maxPeerAvatarBytes });
        }
      }

      const graphicsEls = queryAll('[aw-graphics]');
      for (let g = 0; g < graphicsEls.length; g++) {
        bindElementListeners(graphicsEls[g]);
        applyGraphicsToElement(graphicsEls[g], Boolean(forceGraphicsOverride));
      }

      const menuEls = queryAll('[aw-menu]');
      for (let m = 0; m < menuEls.length; m++) {
        bindElementListeners(menuEls[m]);
        applyMenuSync(menuEls[m]);
      }
    }

    function restoreDefaults(enforceGuest, keepLocalPrefs) {
      activeAvatarMetaList = [];
      avatarBinaryCache.clear();
      clearActiveAvatarBlob();
      avatarEnforceGuest = false;
      pendingGuestReset = Boolean(enforceGuest);
      activePreferences = keepLocalPrefs ? readLocalPrefs(win) : {};
      activeSavedSites = null;
      activeDestination = null;
      pendingDestination = null;
      lastSettingsError = '';
      sync();
    }

    function applyValidatedSelection(validated, replaceMode, nextSource, nextStatus, nextRevision) {
      selectionSource = nextSource;
      if (nextStatus !== undefined) {
        status = nextStatus;
      }
      if (typeof nextRevision === 'number' && Number.isInteger(nextRevision) && nextRevision >= 0) {
        currentRevision = nextRevision;
      }
      lastSettingsError = '';

      if (replaceMode) {
        pendingGuestReset = false;
        if (hasOwn(validated, 'avatars') && Array.isArray(validated.avatars)) {
          activeAvatarMetaList = validated.avatars.slice();
          if (hasOwn(validated, 'avatar') && validated.avatar && validated.avatar.data) {
            avatarBinaryCache.set(validated.avatar.sha256, validated.avatar.data);
          }
          pruneAvatarBinaryCache();
          if (activeAvatarMetaList.length > 0) {
            avatarEnforceGuest = true;
            refreshPrimaryAvatarFromCache();
            if (nextSource === 'extension') {
              ensureAllAvatarBinariesLoaded();
            }
          } else {
            avatarEnforceGuest = nextSource === 'extension';
            pendingGuestReset = true;
            clearActiveAvatarBlob();
          }
        } else if (hasOwn(validated, 'avatar') && validated.avatar && (validated.avatar.data || validated.avatar.url)) {
          const singleMeta = {
            sha256: validated.avatar.sha256,
            bytes: validated.avatar.bytes,
            name: validated.avatar.name,
            stats: validated.avatar.stats || null,
            updatedAt: validated.avatar.updatedAt
          };
          if (validated.avatar.url) singleMeta.url = validated.avatar.url;
          activeAvatarMetaList = [singleMeta];
          avatarEnforceGuest = true;
          if (validated.avatar.data) {
            setActiveAvatarRecord(validated.avatar);
          } else {
            clearActiveAvatarBlob();
          }
        } else {
          activeAvatarMetaList = [];
          pruneAvatarBinaryCache();
          avatarEnforceGuest = nextSource === 'extension';
          pendingGuestReset = true;
          clearActiveAvatarBlob();
        }

        activePreferences =
          hasOwn(validated, 'preferences') && isPlainObject(validated.preferences)
            ? clonePreferences(validated.preferences)
            : {};

        activeSavedSites =
          hasOwn(validated, 'savedSites') && Array.isArray(validated.savedSites)
            ? cloneSavedSites(validated.savedSites)
            : null;

        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = { name: validated.destination.name, url: validated.destination.url };
          pendingDestination = { name: validated.destination.name, url: validated.destination.url };
        } else {
          activeDestination = null;
          pendingDestination = null;
        }
      } else {
        if (hasOwn(validated, 'avatars') && Array.isArray(validated.avatars)) {
          activeAvatarMetaList = validated.avatars.slice();
          pruneAvatarBinaryCache();
          if (activeAvatarMetaList.length > 0) {
            pendingGuestReset = false;
            avatarEnforceGuest = nextSource === 'extension';
            refreshPrimaryAvatarFromCache();
            if (nextSource === 'extension') {
              ensureAllAvatarBinariesLoaded();
            }
          } else {
            clearActiveAvatarBlob();
          }
        }
        if (hasOwn(validated, 'avatar') && validated.avatar && validated.avatar.data) {
          pendingGuestReset = false;
          avatarEnforceGuest = nextSource === 'extension';
          setActiveAvatarRecord(validated.avatar);
        }
        if (hasOwn(validated, 'preferences') && isPlainObject(validated.preferences)) {
          if (validated.preferences.speed !== undefined) {
            activePreferences.speed = validated.preferences.speed;
          }
          if (validated.preferences.snapAngle !== undefined) {
            activePreferences.snapAngle = validated.preferences.snapAngle;
          }
          if (validated.preferences.listenEnabled !== undefined) {
            activePreferences.listenEnabled = validated.preferences.listenEnabled;
          }
          if (validated.preferences.portalAudience !== undefined) {
            activePreferences.portalAudience = validated.preferences.portalAudience;
          }
          if (validated.preferences.maxPeerAvatarBytes !== undefined) {
            activePreferences.maxPeerAvatarBytes = validated.preferences.maxPeerAvatarBytes;
          }
          if (validated.preferences.showPortals !== undefined) {
            activePreferences.showPortals = validated.preferences.showPortals;
          }
          if (validated.preferences.personalSpaceEnabled !== undefined) {
            activePreferences.personalSpaceEnabled = validated.preferences.personalSpaceEnabled;
          }
          if (validated.preferences.avatarFilter !== undefined) {
            activePreferences.avatarFilter = validated.preferences.avatarFilter;
          }
          if (validated.preferences.graphicsQuality !== undefined) {
            activePreferences.graphicsQuality = validated.preferences.graphicsQuality;
          }
        }
        if (hasOwn(validated, 'savedSites') && Array.isArray(validated.savedSites)) {
          activeSavedSites = cloneSavedSites(validated.savedSites);
        }
        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = { name: validated.destination.name, url: validated.destination.url };
          pendingDestination = { name: validated.destination.name, url: validated.destination.url };
        }
      }

      sync();
      emitChange();
    }

    function clearResponseTimer() {
      if (responseTimer !== null) {
        if (win && typeof win.clearTimeout === 'function') {
          win.clearTimeout(responseTimer);
        } else if (typeof clearTimeout === 'function') {
          clearTimeout(responseTimer);
        }
        responseTimer = null;
      }
      inRequest = false;
    }

    function request(requestOptions) {
      if (destroyed) {
        return { sent: false, reason: 'destroyed' };
      }
      const reqOpts = isPlainObject(requestOptions) ? requestOptions : {};
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) {
        clearResponseTimer();
        status = 'idle';
        return { sent: false, reason: ctx.reason };
      }

      requestedCapabilities = normalizeCapabilities(
        reqOpts.capabilities !== undefined ? reqOpts.capabilities : defaultCapabilities
      );
      const timeoutMs =
        typeof reqOpts.timeoutMs === 'number' && reqOpts.timeoutMs >= 0 ? reqOpts.timeoutMs : defaultTimeoutMs;

      if (!reqOpts._fromReady) {
        consecutiveReadyCount = 0;
      }

      clearResponseTimer();
      latestNonce = generateNonce(win);
      inRequest = true;
      status = 'requesting';

      const setT = win && typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
      const nonceAtSend = latestNonce;
      responseTimer = setT(function () {
        responseTimer = null;
        if (destroyed || !inRequest || latestNonce !== nonceAtSend) return;
        inRequest = false;
        status = 'unavailable';
        if (selectionSource === 'extension') {
          selectionSource = 'none';
          restoreDefaults(true, true);
        }
        emitChange();
      }, timeoutMs);

      ctx.win.postMessage(
        {
          type: MSG_REQUEST,
          version: PROTOCOL_VERSION,
          nonce: latestNonce,
          capabilities: requestedCapabilities.slice()
        },
        ctx.origin
      );

      return { sent: true, nonce: latestNonce, capabilities: requestedCapabilities.slice() };
    }

    function mutate(action, payload) {
      if (destroyed) {
        return Promise.resolve({ ok: false, error: 'Client is destroyed.' });
      }
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, error: 'Site is not trusted.' });
      }
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) {
        return Promise.resolve({ ok: false, error: 'Unsupported page context.' });
      }

      const nonce = generateNonce(win);
      const timeoutMs =
        action === 'set-avatar' ||
        action === 'add-avatar' ||
        action === 'add-avatar-url' ||
        action === 'upload-avatar-chunk'
          ? AVATAR_MUTATE_TIMEOUT_MS
          : MUTATE_TIMEOUT_MS;
      return new Promise(function (resolve) {
        const setT = win && typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        const timer = setT(function () {
          pendingMutations.delete(nonce);
          resolve({ ok: false, error: 'Extension did not reply in time.' });
        }, timeoutMs);

        pendingMutations.set(nonce, { resolve, timer });
        ctx.win.postMessage(
          {
            type: MSG_MUTATE,
            version: PROTOCOL_VERSION,
            nonce,
            action,
            payload: isPlainObject(payload) ? payload : {}
          },
          ctx.origin
        );
      });
    }

    function updatePreferences(patch) {
      if (!isPlainObject(patch)) {
        return Promise.resolve({ ok: false, error: 'Preferences must be an object.' });
      }
      const clean = {};
      if (patch.speed !== undefined) {
        const sp = validateSpeed(patch.speed);
        if (!sp.ok) return Promise.resolve({ ok: false, error: 'Speed out of range.' });
        clean.speed = sp.value;
      }
      if (patch.snapAngle !== undefined) {
        const sa = validateSnapAngle(patch.snapAngle);
        if (!sa.ok) return Promise.resolve({ ok: false, error: 'Invalid snap turn angle.' });
        clean.snapAngle = sa.value;
      }
      if (patch.listenEnabled !== undefined) {
        const le = validateListenEnabled(patch.listenEnabled);
        if (!le.ok) return Promise.resolve({ ok: false, error: 'Invalid listen setting.' });
        clean.listenEnabled = le.value;
      }
      if (patch.portalAudience !== undefined) {
        const pa = validatePortalAudience(patch.portalAudience);
        if (!pa.ok) return Promise.resolve({ ok: false, error: 'Invalid portal audience.' });
        clean.portalAudience = pa.value;
      }
      if (patch.maxPeerAvatarBytes !== undefined) {
        const mp = validateMaxPeerAvatarBytes(patch.maxPeerAvatarBytes);
        if (!mp.ok) return Promise.resolve({ ok: false, error: 'Invalid max peer avatar size.' });
        clean.maxPeerAvatarBytes = mp.value;
      }
      if (patch.showPortals !== undefined) {
        const sh = validateShowPortals(patch.showPortals);
        if (!sh.ok) return Promise.resolve({ ok: false, error: 'Invalid portal visibility setting.' });
        clean.showPortals = sh.value;
      }
      if (patch.personalSpaceEnabled !== undefined) {
        const ps = validatePersonalSpaceEnabled(patch.personalSpaceEnabled);
        if (!ps.ok) return Promise.resolve({ ok: false, error: 'Invalid personal space setting.' });
        clean.personalSpaceEnabled = ps.value;
      }
      if (patch.avatarFilter !== undefined) {
        const af = validateAvatarFilter(patch.avatarFilter);
        if (!af.ok) return Promise.resolve({ ok: false, error: 'Invalid avatar filter.' });
        clean.avatarFilter = af.value;
      }
      let touchesGraphics = false;
      if (patch.graphicsQuality !== undefined) {
        if (patch.graphicsQuality === null) {
          clean.graphicsQuality = null;
          touchesGraphics = true;
        } else {
          const gq = validateGraphicsQuality(patch.graphicsQuality);
          if (!gq.ok) {
            return Promise.resolve({ ok: false, error: 'Graphics quality must be low, medium, high, or ultra.' });
          }
          clean.graphicsQuality = gq.value;
          touchesGraphics = true;
        }
      }
      if (Object.keys(clean).length === 0) {
        return Promise.resolve({ ok: false, error: 'No valid preference fields provided.' });
      }

      if (touchesGraphics) {
        queryGraphicsOverride = null;
      }

      if (isTrusted()) {
        const prev = clonePreferences(activePreferences);
        Object.assign(activePreferences, clean);
        if (clean.graphicsQuality === null) {
          delete activePreferences.graphicsQuality;
        }
        lastSettingsError = '';
        sync(touchesGraphics);
        emitChange();
        return mutate('update-preferences', clean).then(function (reply) {
          if (!reply || !reply.ok) {
            activePreferences = prev;
            lastSettingsError = (reply && reply.error) || 'Could not save setting.';
            sync(touchesGraphics);
            emitChange();
          }
          return reply || { ok: false, error: 'Could not save setting.' };
        });
      }

      Object.assign(activePreferences, clean);
      if (clean.graphicsQuality === null) {
        delete activePreferences.graphicsQuality;
      }
      writeLocalPrefs(win, activePreferences);
      lastSettingsError = '';
      sync(touchesGraphics);
      emitChange();
      return Promise.resolve({ ok: true, local: true });
    }

    function setGraphicsQuality(tier) {
      return updatePreferences({ graphicsQuality: tier });
    }

    function saveSite(url, name) {
      const checked = validateHttpsUrl(url);
      if (!checked.ok) {
        return Promise.resolve({ ok: false, error: 'Only https:// URLs can be saved.' });
      }
      const cleanName = validateDestinationName(name);
      const finalName = cleanName.ok ? cleanName.name : checked.hostname;
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true });
      }
      return mutate('add-saved-site', { url: checked.url, name: finalName });
    }

    function removeSite(target) {
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true });
      }
      const payload =
        typeof target === 'string' ? { id: target } : isPlainObject(target) ? { id: target.id, url: target.url } : {};
      return mutate('remove-saved-site', payload);
    }

    function getAvatarData() {
      if (activeAvatar && activeAvatarBlobUrl) {
        return {
          data: activeAvatar.data.slice(),
          sha256: activeAvatar.sha256,
          bytes: activeAvatar.bytes,
          name: activeAvatar.name,
          stats: activeAvatar.stats || null,
          updatedAt: activeAvatar.updatedAt,
          url: activeAvatarBlobUrl
        };
      }
      if (activeAvatarMetaList.length > 0 && activeAvatarMetaList[0].url) {
        const primary = activeAvatarMetaList[0];
        return {
          data: null,
          sha256: primary.sha256,
          bytes: primary.bytes,
          name: primary.name,
          stats: primary.stats || null,
          updatedAt: primary.updatedAt,
          url: primary.url
        };
      }
      return null;
    }

    function getAvatarList() {
      return activeAvatarMetaList.map(function (meta, idx) {
        const cached = avatarBinaryCache.get(meta.sha256) || null;
        return {
          sha256: meta.sha256,
          bytes: meta.bytes,
          name: meta.name,
          stats: meta.stats || null,
          updatedAt: meta.updatedAt,
          data: cached ? cached.slice() : null,
          url:
            meta.url || (idx === 0 && activeAvatar && activeAvatar.sha256 === meta.sha256 ? activeAvatarBlobUrl : null)
        };
      });
    }

    function uploadAvatarBinaryChunks(copy) {
      const uploadId = generateNonce(win);
      const totalChunks = Math.max(1, Math.ceil(copy.byteLength / AVATAR_IPC_CHUNK_BYTES));
      let idx = 0;
      function sendNext() {
        if (idx >= totalChunks) {
          return Promise.resolve({ ok: true, uploadId });
        }
        const start = idx * AVATAR_IPC_CHUNK_BYTES;
        const end = Math.min(start + AVATAR_IPC_CHUNK_BYTES, copy.byteLength);
        const b64 = bytesToBase64(copy.subarray(start, end));
        if (!b64) {
          return Promise.resolve({ ok: false, error: 'Could not encode avatar chunk.' });
        }
        const curIdx = idx;
        idx += 1;
        return mutate('upload-avatar-chunk', {
          uploadId,
          index: curIdx,
          totalChunks,
          b64
        }).then(function (reply) {
          if (!reply || !reply.ok) {
            return { ok: false, error: (reply && reply.error) || 'Could not upload avatar chunk.' };
          }
          return sendNext();
        });
      }
      return sendNext();
    }

    function addAvatar(input) {
      if (!isPlainObject(input)) {
        return Promise.resolve({ ok: false, error: 'Avatar payload must be an object.' });
      }
      const rawBytes = toUint8Array(input.data !== undefined ? input.data : input.bytes);
      if (!rawBytes || !validateGlbHeader(rawBytes)) {
        return Promise.resolve({ ok: false, error: 'Avatar must be a valid GLB/VRM binary.' });
      }
      if (typeof input.sha256 !== 'string' || !SHA256_RE.test(input.sha256)) {
        return Promise.resolve({ ok: false, error: 'Avatar checksum is required.' });
      }
      const name = sanitizeAvatarName(input.name) || 'Custom avatar';
      const stats = sanitizeAvatarStats(input.stats);
      const position = input.position === 'start' ? 'start' : 'end';
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      return uploadAvatarBinaryChunks(copy).then(function (up) {
        if (!up.ok) return up;
        const payload = {
          uploadId: up.uploadId,
          sha256: input.sha256,
          bytes: copy.byteLength,
          name,
          position
        };
        if (stats) payload.stats = stats;
        return mutate('add-avatar', payload).then(function (reply) {
          if (!reply || !reply.ok) {
            return { ok: false, error: (reply && reply.error) || 'Could not save avatar.' };
          }
          if (isTrusted()) {
            const nowStr = new Date().toISOString();
            avatarBinaryCache.set(input.sha256, copy);
            const nextList = activeAvatarMetaList.filter(function (m) {
              return m.sha256 !== input.sha256;
            });
            const entry = { sha256: input.sha256, bytes: copy.byteLength, name, stats, updatedAt: nowStr };
            if (position === 'start') nextList.unshift(entry);
            else nextList.push(entry);
            activeAvatarMetaList = nextList.slice(0, MAX_AVATAR_LIST);
            avatarEnforceGuest = true;
            pendingGuestReset = false;
            refreshPrimaryAvatarFromCache();
            sync();
            emitChange();
          }
          return {
            ok: true,
            revision: reply.revision,
            avatar: getState().selection.avatar,
            avatars: getState().selection.avatars
          };
        });
      });
    }

    function addAvatarUrl(input) {
      if (!isPlainObject(input)) {
        return Promise.resolve({ ok: false, error: 'Avatar payload must be an object.' });
      }
      const urlCheck = validatePublicAvatarUrl(input.url);
      if (!urlCheck.ok) {
        return Promise.resolve({ ok: false, error: 'Avatar URL must be a public https:// URL.' });
      }
      if (typeof input.sha256 !== 'string' || !SHA256_RE.test(input.sha256)) {
        return Promise.resolve({ ok: false, error: 'Avatar checksum is required.' });
      }
      if (typeof input.bytes !== 'number' || !Number.isSafeInteger(input.bytes) || input.bytes < 20) {
        return Promise.resolve({ ok: false, error: 'Avatar byte length is required.' });
      }
      const name = sanitizeAvatarName(input.name) || 'Custom avatar';
      const stats = sanitizeAvatarStats(input.stats);
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      const payload = {
        url: urlCheck.url,
        sha256: input.sha256,
        bytes: input.bytes,
        name
      };
      if (stats) payload.stats = stats;
      return mutate('add-avatar-url', payload).then(function (reply) {
        if (!reply || !reply.ok) {
          return { ok: false, error: (reply && reply.error) || 'Could not save avatar.' };
        }
        if (isTrusted()) {
          const nowStr = new Date().toISOString();
          const entry = {
            sha256: input.sha256,
            bytes: input.bytes,
            name,
            stats,
            updatedAt: nowStr,
            url: urlCheck.url
          };
          const nextList = [];
          let replaced = false;
          for (let i = 0; i < activeAvatarMetaList.length; i++) {
            const m = activeAvatarMetaList[i];
            if (m.sha256 === input.sha256 || m.url === urlCheck.url) {
              if (!replaced) {
                nextList.push(entry);
                replaced = true;
              }
              continue;
            }
            nextList.push(m);
          }
          if (!replaced) nextList.push(entry);
          activeAvatarMetaList = nextList.slice(0, MAX_AVATAR_LIST);
          avatarBinaryCache.delete(input.sha256);
          pruneAvatarBinaryCache();
          avatarEnforceGuest = true;
          pendingGuestReset = false;
          refreshPrimaryAvatarFromCache();
          sync();
          emitChange();
        }
        return {
          ok: true,
          revision: reply.revision,
          avatar: getState().selection.avatar,
          avatars: getState().selection.avatars
        };
      });
    }

    function removeAvatar(sha256) {
      if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) {
        return Promise.resolve({ ok: false, error: 'Invalid avatar checksum.' });
      }
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      return mutate('remove-avatar', { sha256 }).then(function (reply) {
        if (!reply || !reply.ok) {
          return { ok: false, error: (reply && reply.error) || 'Could not remove avatar.' };
        }
        activeAvatarMetaList = activeAvatarMetaList.filter(function (m) {
          return m.sha256 !== sha256;
        });
        pruneAvatarBinaryCache();
        if (activeAvatarMetaList.length > 0) {
          refreshPrimaryAvatarFromCache();
        } else {
          clearActiveAvatarBlob();
          avatarEnforceGuest = isTrusted();
          pendingGuestReset = true;
        }
        sync();
        emitChange();
        return { ok: true, revision: reply.revision };
      });
    }

    function reorderAvatars(orderHashes) {
      if (!Array.isArray(orderHashes)) {
        return Promise.resolve({ ok: false, error: 'Order must be an array.' });
      }
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      return mutate('reorder-avatars', { order: orderHashes.slice() }).then(function (reply) {
        if (!reply || !reply.ok) {
          return { ok: false, error: (reply && reply.error) || 'Could not reorder avatars.' };
        }
        const byHash = new Map();
        for (let i = 0; i < activeAvatarMetaList.length; i++) {
          byHash.set(activeAvatarMetaList[i].sha256, activeAvatarMetaList[i]);
        }
        const nextList = [];
        const seen = new Set();
        for (let i = 0; i < orderHashes.length; i++) {
          const h = orderHashes[i];
          if (byHash.has(h) && !seen.has(h)) {
            seen.add(h);
            nextList.push(byHash.get(h));
          }
        }
        for (let i = 0; i < activeAvatarMetaList.length; i++) {
          const m = activeAvatarMetaList[i];
          if (!seen.has(m.sha256)) {
            seen.add(m.sha256);
            nextList.push(m);
          }
        }
        activeAvatarMetaList = nextList;
        refreshPrimaryAvatarFromCache();
        sync();
        emitChange();
        return { ok: true, revision: reply.revision };
      });
    }

    function setAvatar(input) {
      if (!isPlainObject(input)) {
        return Promise.resolve({ ok: false, error: 'Avatar payload must be an object.' });
      }
      const rawBytes = toUint8Array(input.data !== undefined ? input.data : input.bytes);
      if (!rawBytes || !validateGlbHeader(rawBytes)) {
        return Promise.resolve({ ok: false, error: 'Avatar must be a valid GLB/VRM binary.' });
      }
      if (typeof input.sha256 !== 'string' || !SHA256_RE.test(input.sha256)) {
        return Promise.resolve({ ok: false, error: 'Avatar checksum is required.' });
      }
      const name = sanitizeAvatarName(input.name) || 'Custom avatar';
      const stats = sanitizeAvatarStats(input.stats);
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      const copy = new Uint8Array(rawBytes.byteLength);
      copy.set(rawBytes);
      return uploadAvatarBinaryChunks(copy).then(function (up) {
        if (!up.ok) return up;
        const payload = {
          uploadId: up.uploadId,
          sha256: input.sha256,
          bytes: copy.byteLength,
          name
        };
        if (stats) payload.stats = stats;
        return mutate('set-avatar', payload).then(function (reply) {
          if (!reply || !reply.ok) {
            return { ok: false, error: (reply && reply.error) || 'Could not save avatar.' };
          }
          if (isTrusted()) {
            const nowStr = new Date().toISOString();
            avatarBinaryCache.clear();
            avatarBinaryCache.set(input.sha256, copy);
            activeAvatarMetaList = [{ sha256: input.sha256, bytes: copy.byteLength, name, stats, updatedAt: nowStr }];
            avatarEnforceGuest = true;
            pendingGuestReset = false;
            refreshPrimaryAvatarFromCache();
            sync();
            emitChange();
          }
          return {
            ok: true,
            revision: reply.revision,
            avatar: getState().selection.avatar
          };
        });
      });
    }

    function clearAvatars() {
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true, error: 'Site is not trusted.' });
      }
      return mutate('clear-avatars', {}).then(function (reply) {
        if (!reply || !reply.ok) {
          return { ok: false, error: (reply && reply.error) || 'Could not reset avatar.' };
        }
        activeAvatarMetaList = [];
        avatarBinaryCache.clear();
        clearActiveAvatarBlob();
        avatarEnforceGuest = isTrusted();
        pendingGuestReset = true;
        sync();
        emitChange();
        return { ok: true, revision: reply.revision };
      });
    }

    function clearAvatar() {
      return clearAvatars();
    }

    function apply(selectionInput, applyOptions) {
      if (destroyed) {
        return { ok: false, applied: {}, rejected: ['destroyed'] };
      }
      const aOpts = isPlainObject(applyOptions) ? applyOptions : {};
      const allowed = aOpts.capabilities !== undefined ? aOpts.capabilities : SUPPORTED_CAPABILITIES;
      const replaceMode = aOpts.replace === true;
      const checked = validateSelection(selectionInput, allowed);
      if (!checked.ok && Object.keys(checked.selection).length === 0) {
        return { ok: false, applied: {}, rejected: checked.rejected };
      }
      clearResponseTimer();
      applyValidatedSelection(checked.selection, replaceMode, 'manual', 'ok');
      return {
        ok: checked.ok,
        applied: checked.selection,
        rejected: checked.rejected
      };
    }

    function reset(resetOptions) {
      if (destroyed) return;
      const rOpts = isPlainObject(resetOptions) ? resetOptions : {};
      clearResponseTimer();
      status = 'idle';
      selectionSource = 'none';
      currentRevision = 0;
      restoreDefaults(rOpts.enforceGuest !== false, false);
      emitChange();
    }

    function handleReadyMessage(data) {
      if (data.version !== PROTOCOL_VERSION) {
        clearResponseTimer();
        status = 'incompatible';
        selectionSource = 'none';
        restoreDefaults(true, true);
        emitChange();
        return;
      }
      if (consecutiveReadyCount >= MAX_CONSECUTIVE_READY) {
        return;
      }
      consecutiveReadyCount += 1;
      request({ capabilities: requestedCapabilities, _fromReady: true });
    }

    function handleResponseMessage(data) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce) || data.nonce !== latestNonce) {
        return;
      }

      clearResponseTimer();
      consecutiveReadyCount = 0;

      if (data.version !== PROTOCOL_VERSION) {
        status = 'incompatible';
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, true);
        emitChange();
        return;
      }

      const respStatus = data.status;
      if (typeof respStatus !== 'string' || VALID_STATUSES.indexOf(respStatus) === -1) {
        status = 'incompatible';
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, true);
        emitChange();
        return;
      }

      if (respStatus !== 'ok') {
        status = respStatus;
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, false);
        emitChange();
        return;
      }

      const respRevision =
        typeof data.revision === 'number' && Number.isInteger(data.revision) && data.revision >= 0 ? data.revision : 0;
      if (selectionSource === 'extension' && respRevision > 0 && respRevision < currentRevision) {
        return;
      }

      if (data.selection === undefined || data.selection === null) {
        applyValidatedSelection({}, true, 'extension', 'ok', respRevision);
        return;
      }

      const checked = validateSelection(data.selection, requestedCapabilities);
      applyValidatedSelection(checked.selection, true, 'extension', 'ok', respRevision);
    }

    function handleMutateReply(data) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;
      const pending = pendingMutations.get(data.nonce);
      if (!pending) return;
      pendingMutations.delete(data.nonce);
      const clearT = win && typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
      clearT(pending.timer);
      if (
        data.ok &&
        typeof data.revision === 'number' &&
        Number.isInteger(data.revision) &&
        data.revision > currentRevision
      ) {
        currentRevision = data.revision;
      }
      pending.resolve({
        ok: Boolean(data.ok),
        revision: typeof data.revision === 'number' ? data.revision : currentRevision,
        error: typeof data.error === 'string' ? data.error : undefined
      });
    }

    function onMessage(event) {
      if (destroyed || !event) return;
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) return;

      if (event.source !== ctx.win) return;
      if (event.origin !== ctx.origin) return;

      const data = event.data;
      if (!isPlainObject(data)) return;

      if (data.type === MSG_READY) {
        handleReadyMessage(data);
        return;
      }
      if (data.type === MSG_RESPONSE) {
        handleResponseMessage(data);
        return;
      }
      if (data.type === MSG_MUTATE_REPLY) {
        handleMutateReply(data);
        return;
      }
      if (data.type === MSG_AVATAR_CHUNK_REPLY) {
        if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;
        const pending = pendingChunkReads.get(data.nonce);
        if (!pending) return;
        pendingChunkReads.delete(data.nonce);
        const clearT = win && typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearT(pending.timer);
        pending.resolve(data);
      }
    }

    function onDomReady() {
      if (destroyed) return;
      sync();
    }

    function startDomObservation() {
      if (!doc) return;
      if (typeof doc.addEventListener === 'function' && doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', onDomReady);
      }
      const MO =
        win && typeof win.MutationObserver === 'function'
          ? win.MutationObserver
          : typeof MutationObserver === 'function'
            ? MutationObserver
            : null;
      const rootNode = doc.documentElement || doc.body;
      if (MO && rootNode) {
        try {
          mutationObserver = new MO(function () {
            if (!destroyed) sync();
          });
          mutationObserver.observe(rootNode, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: [
              'aw-avatar',
              'aw-controls',
              'aw-graphics',
              'aw-menu',
              'aw-voice',
              'aw-portals',
              'aw-shared-portals'
            ]
          });
        } catch (_err) {
          mutationObserver = null;
        }
      }
      sync();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearResponseTimer();
      clearActiveAvatarBlob();
      pendingMutations.forEach(function (entry) {
        const clearT = win && typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearT(entry.timer);
        entry.resolve({ ok: false, error: 'Destroyed.' });
      });
      pendingMutations.clear();
      pendingChunkReads.forEach(function (entry) {
        const clearT = win && typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        clearT(entry.timer);
        entry.resolve({ ok: false, error: 'Destroyed.' });
      });
      pendingChunkReads.clear();
      avatarBinaryCache.clear();
      activeAvatarMetaList = [];
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', onMessage);
      }
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('DOMContentLoaded', onDomReady);
      }
      if (mutationObserver) {
        try {
          mutationObserver.disconnect();
        } catch (_err) {}
        mutationObserver = null;
      }
    }

    lastEmittedGraphicsQuality = resolveEffectiveGraphicsQuality().quality;

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('message', onMessage);
    }
    startDomObservation();

    return Object.freeze({
      version: PROTOCOL_VERSION,
      capabilities: SUPPORTED_CAPABILITIES,
      DEFAULT_MAX_PEER_AVATAR_BYTES,
      VALID_GRAPHICS_QUALITIES,
      request,
      mutate,
      updatePreferences,
      getGraphicsQuality,
      getRecommendedGraphicsQuality,
      setGraphicsQuality,
      saveSite,
      removeSite,
      addAvatar,
      addAvatarUrl,
      removeAvatar,
      reorderAvatars,
      clearAvatars,
      getAvatarList,
      setAvatar,
      clearAvatar,
      getAvatarData,
      isTrusted,
      apply,
      reset,
      getState,
      sync,
      destroy,
      validateSelection
    });
  }

  if (global && global.AWorldsClient && global.AWorldsClient.__awClientAdapter === true) {
    return;
  }

  const autoClient = createClient(global, {});

  const api = Object.freeze({
    __awClientAdapter: true,
    version: PROTOCOL_VERSION,
    capabilities: SUPPORTED_CAPABILITIES,
    DEFAULT_MAX_PEER_AVATAR_BYTES,
    VALID_GRAPHICS_QUALITIES,
    request: autoClient.request,
    mutate: autoClient.mutate,
    updatePreferences: autoClient.updatePreferences,
    getGraphicsQuality: autoClient.getGraphicsQuality,
    getRecommendedGraphicsQuality: autoClient.getRecommendedGraphicsQuality,
    setGraphicsQuality: autoClient.setGraphicsQuality,
    classifyGraphicsQuality,
    saveSite: autoClient.saveSite,
    removeSite: autoClient.removeSite,
    addAvatar: autoClient.addAvatar,
    addAvatarUrl: autoClient.addAvatarUrl,
    removeAvatar: autoClient.removeAvatar,
    reorderAvatars: autoClient.reorderAvatars,
    clearAvatars: autoClient.clearAvatars,
    getAvatarList: autoClient.getAvatarList,
    setAvatar: autoClient.setAvatar,
    clearAvatar: autoClient.clearAvatar,
    getAvatarData: autoClient.getAvatarData,
    isTrusted: autoClient.isTrusted,
    apply: autoClient.apply,
    reset: autoClient.reset,
    getState: autoClient.getState,
    sync: autoClient.sync,
    destroy: autoClient.destroy,
    validateSelection,
    createClient: function (win, opts) {
      return createClient(win || global, opts);
    }
  });

  if (global) {
    global.AWorldsClient = api;
  }

  if (shouldAutoRequest(global && global.document)) {
    autoClient.request();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
