(function (global) {
  'use strict';

  const GLB_MAGIC = 0x46546c67;
  const GLB_VERSION = 2;
  const CHUNK_JSON = 0x4e4f534a;
  const CHUNK_BIN = 0x004e4942;

  const WIRE_VERSION = 3;
  const LEGACY_WIRE_VERSION = 2;
  const MAX_AVATAR_LIST = 16;
  const DEFAULT_MAX_PEER_AVATAR_BYTES = 100 * 1024 * 1024;
  const MAX_FINITE_PEER_AVATAR_BYTES = 4 * 1024 * 1024 * 1024;
  const PEER_LIMIT_STOPS = Object.freeze([
    0,
    2 * 1024 * 1024,
    5 * 1024 * 1024,
    10 * 1024 * 1024,
    20 * 1024 * 1024,
    50 * 1024 * 1024,
    100 * 1024 * 1024,
    250 * 1024 * 1024,
    -1
  ]);
  const LOCAL_PEER_LIMIT_KEY = 'aw-sharing:peer-limit:v1';
  const MAX_WIRE_JSON_BYTES = 15360;
  const DEFAULT_CHUNK_BYTES = 10240;

  const ALLOWED_EXTENSIONS = Object.freeze({
    KHR_materials_unlit: true,
    KHR_materials_emissive_strength: true,
    KHR_materials_specular: true,
    KHR_materials_ior: true,
    KHR_materials_pbrSpecularGlossiness: true,
    KHR_texture_transform: true,
    KHR_lights_punctual: true,
    KHR_materials_clearcoat: true,
    KHR_materials_sheen: true,
    KHR_materials_transmission: true,
    KHR_materials_volume: true,
    VRMC_vrm: true,
    VRM: true,
    VRMC_node_constraint: true,
    VRMC_springBone: true,
    VRMC_springBone_extended_collider: true,
    VRMC_materials_mtoon: true,
    KHR_draco_mesh_compression: true,
    EXT_meshopt_compression: true,
    KHR_texture_basisu: true,
    EXT_texture_webp: true
  });

  const KTX2_MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  const MESHOPT_MODES = { ATTRIBUTES: true, TRIANGLES: true, INDICES: true };
  const MESHOPT_FILTERS = { NONE: true, OCTAHEDRAL: true, QUATERNION: true, EXPONENTIAL: true };

  const COMPONENT_BYTES = {
    5120: 1,
    5121: 1,
    5122: 2,
    5123: 2,
    5125: 4,
    5126: 4
  };

  const TYPE_COMPONENTS = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
    MAT2: 4,
    MAT3: 9,
    MAT4: 16
  };

  const PNG_KEEP_CHUNKS = {
    IHDR: true,
    PLTE: true,
    tRNS: true,
    gAMA: true,
    cHRM: true,
    sRGB: true,
    sBIT: true,
    bKGD: true,
    IDAT: true,
    IEND: true
  };

  const HEX_SHA256_RE = /^[0-9a-f]{64}$/;
  const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
  const MAX_URL_LENGTH = 2048;
  const URL_CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const IPV4_LITERAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

  function isLoopbackHostname(host) {
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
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

  function getLoopbackPageOrigin() {
    try {
      const loc = global && global.location;
      if (!loc || !loc.href || !loc.origin || loc.origin === 'null') return '';
      const pageUrl = new URL(loc.href);
      if (pageUrl.protocol !== 'http:' && pageUrl.protocol !== 'https:') return '';
      const pageHost = pageUrl.hostname.toLowerCase().replace(/\.+$/, '');
      if (!isLoopbackHostname(pageHost)) return '';
      return pageUrl.origin;
    } catch (_err) {
      return '';
    }
  }

  function validatePublicAvatarUrl(raw, options) {
    const allowLocalhost = Boolean(options && options.allowLocalhost);
    const allowSameOriginLoopback = Boolean(options && options.allowSameOriginLoopback);
    const warnOnLoopbackReject = Boolean(options && options.warnOnLoopbackReject);
    const baseUrl = options && typeof options.baseUrl === 'string' ? options.baseUrl.trim() : '';
    if (typeof raw !== 'string') {
      return { ok: false, error: 'URL must be a string.' };
    }
    if (raw.length === 0 || raw.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'URL length is out of range.' };
    }
    if (URL_CONTROL_CHARS_RE.test(raw)) {
      return { ok: false, error: 'URL contains control characters.' };
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'URL length is out of range.' };
    }
    let parsed;
    try {
      if (baseUrl) {
        const parsedBase = new URL(baseUrl);
        if (parsedBase.protocol === 'http:' || parsedBase.protocol === 'https:') {
          parsed = new URL(trimmed, parsedBase.href);
        } else {
          parsed = new URL(trimmed);
        }
      } else {
        parsed = new URL(trimmed);
      }
    } catch (_err) {
      return { ok: false, error: 'URL is malformed.' };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
    }
    if (!parsed.hostname || parsed.origin === 'null') {
      return { ok: false, error: 'URL must have a valid hostname.' };
    }
    if (parsed.href.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'Normalized URL exceeds limit.' };
    }
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (isLoopbackHostname(host)) {
      const pageOrigin = allowSameOriginLoopback ? getLoopbackPageOrigin() : '';
      const sameOriginAllowed = Boolean(pageOrigin && parsed.origin === pageOrigin);
      if (allowLocalhost || sameOriginAllowed) {
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return { ok: false, error: 'Only https:// URLs are allowed.' };
        }
        return { ok: true, url: parsed.href, hostname: host };
      }
      if (warnOnLoopbackReject && typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn(
          '[aw-sharing] Rejected cross-origin loopback avatar URL (' +
            parsed.origin +
            '). Add aw-sharing="allowLocalhost: true" for cross-origin local testing.'
        );
      }
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only https:// URLs are allowed.' };
    }
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
      return { ok: false, error: 'Avatar URL must use a public HTTPS hostname.' };
    }
    if (IPV4_LITERAL_RE.test(host)) {
      return { ok: false, error: 'Raw IPv4 avatar URLs are not allowed.' };
    }
    if (host.startsWith('[') && host.endsWith(']')) {
      if (isPrivateOrLoopbackIpv6(host)) {
        return { ok: false, error: 'Private or loopback IPv6 avatar URLs are not allowed.' };
      }
    } else if (host.indexOf(':') !== -1 || host.indexOf('.') === -1) {
      return { ok: false, error: 'Avatar URL must use a public HTTPS hostname.' };
    }
    return { ok: true, url: parsed.href, hostname: host };
  }

  function deriveNameFromUrl(urlStr) {
    try {
      const parsed = new URL(urlStr);
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length > 0) {
        let last = segs[segs.length - 1];
        try {
          last = decodeURIComponent(last);
        } catch (_e) {}
        last = last.replace(/\.(vrm|glb)$/i, '');
        const clean = sanitizeAvatarName(last);
        if (clean) return clean;
      }
    } catch (_err) {}
    return 'Custom avatar';
  }

  function resolveOptionalMaxBytes(options) {
    if (!options || typeof options !== 'object') return Infinity;
    const raw = options.maxBytes;
    if (raw === -1 || raw === null || raw === undefined) return Infinity;
    if (typeof raw === 'number' && isFinite(raw) && raw >= 0) return raw;
    return Infinity;
  }

  function sanitizePeerLimitBytes(raw) {
    if (raw === null || raw === -1 || raw === Infinity) return -1;
    if (typeof raw !== 'number' || !isFinite(raw)) return null;
    const n = Math.floor(raw);
    if (n === -1) return -1;
    if (n < 0 || n > MAX_FINITE_PEER_AVATAR_BYTES) return null;
    return n;
  }

  function peerLimitToStopIndex(limitBytes) {
    if (limitBytes === -1 || limitBytes === Infinity) return PEER_LIMIT_STOPS.length - 1;
    if (limitBytes <= 0) return 0;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < PEER_LIMIT_STOPS.length - 1; i++) {
      const diff = Math.abs(PEER_LIMIT_STOPS[i] - limitBytes);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function formatPeerLimitLabel(limitBytes) {
    if (limitBytes === -1 || limitBytes === Infinity) return 'Unlimited';
    if (limitBytes === 0) return 'Off (default only)';
    if (limitBytes >= 1024 * 1024) {
      const mib = limitBytes / (1024 * 1024);
      return (Math.abs(mib - Math.round(mib)) < 0.05 ? Math.round(mib) : mib.toFixed(1)) + ' MiB';
    }
    return formatBytes(limitBytes);
  }

  function formatCompactCount(n) {
    if (typeof n !== 'number' || !isFinite(n) || n < 0) return '';
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(Math.round(n));
  }

  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return null;
  }

  function formatBytes(n) {
    if (!isFinite(n) || n < 0) return '0 B';
    if (n < 1024) return Math.round(n) + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KiB';
    return (n / (1024 * 1024)).toFixed(2) + ' MiB';
  }

  function isSafeInt(v) {
    return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= 0x7fffffff;
  }

  function readAscii(bytes, offset, len) {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[offset + i]);
    return s;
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

  function base64ToBytes(b64, maxDecodedBytes) {
    if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) return null;
    if (!BASE64_RE.test(b64)) return null;
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    const est = (b64.length / 4) * 3 - pad;
    if (typeof maxDecodedBytes === 'number' && est > maxDecodedBytes) return null;
    try {
      const bin = global.atob(b64);
      if (typeof maxDecodedBytes === 'number' && bin.length > maxDecodedBytes) return null;
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (_err) {
      return null;
    }
  }

  function sha256Hex(input) {
    const bytes = toUint8Array(input);
    if (!bytes) return Promise.reject(new Error('Expected binary input for SHA-256'));
    const subtle = global.crypto && global.crypto.subtle;
    if (!subtle || typeof subtle.digest !== 'function') {
      return Promise.reject(new Error('WebCrypto SHA-256 unavailable'));
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return subtle.digest('SHA-256', copy.buffer).then(function (hashBuf) {
      const arr = new Uint8Array(hashBuf);
      let hex = '';
      for (let i = 0; i < arr.length; i++) {
        hex += arr[i].toString(16).padStart(2, '0');
      }
      return hex;
    });
  }

  function inspectPng(bytes) {
    if (bytes.length < 33) return { ok: false, reason: 'PNG truncated' };
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let s = 0; s < 8; s++) {
      if (bytes[s] !== sig[s]) return { ok: false, reason: 'Invalid PNG signature' };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 8;
    let width = 0;
    let height = 0;
    let sawIhdr = false;
    let sawIdat = false;
    let sawIend = false;
    let chunkCount = 0;
    while (pos < bytes.length) {
      if (pos + 12 > bytes.length) return { ok: false, reason: 'PNG chunk truncated' };
      if (++chunkCount > 4096) return { ok: false, reason: 'Too many PNG chunks' };
      const len = dv.getUint32(pos, false);
      if (len > 0x7fffffff || pos + 12 + len > bytes.length) {
        return { ok: false, reason: 'PNG chunk length out of bounds' };
      }
      const type = readAscii(bytes, pos + 4, 4);
      if (!/^[A-Za-z]{4}$/.test(type)) return { ok: false, reason: 'Invalid PNG chunk type' };
      if (!sawIhdr) {
        if (type !== 'IHDR' || len !== 13) return { ok: false, reason: 'PNG must begin with valid IHDR' };
        width = dv.getUint32(pos + 8, false);
        height = dv.getUint32(pos + 12, false);
        const bitDepth = bytes[pos + 16];
        const colorType = bytes[pos + 17];
        const comp = bytes[pos + 18];
        const filt = bytes[pos + 19];
        const interlace = bytes[pos + 20];
        if (comp !== 0 || filt !== 0 || (interlace !== 0 && interlace !== 1)) {
          return { ok: false, reason: 'Invalid PNG IHDR parameters' };
        }
        if ([1, 2, 4, 8, 16].indexOf(bitDepth) === -1 || [0, 2, 3, 4, 6].indexOf(colorType) === -1) {
          return { ok: false, reason: 'Invalid PNG bit depth or color type' };
        }
        sawIhdr = true;
      } else if (type === 'IDAT') {
        sawIdat = true;
      } else if (type === 'IEND') {
        if (len !== 0) return { ok: false, reason: 'Invalid PNG IEND chunk' };
        sawIend = true;
        pos += 12;
        if (pos !== bytes.length) return { ok: false, reason: 'Trailing bytes after PNG IEND' };
        break;
      }
      pos += 12 + len;
    }
    if (!sawIhdr || !sawIdat || !sawIend) return { ok: false, reason: 'Incomplete PNG stream' };
    return { ok: true, mimeType: 'image/png', width, height };
  }

  function stripPngMetadata(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const kept = [bytes.subarray(0, 8)];
    let total = 8;
    let pos = 8;
    while (pos + 12 <= bytes.length) {
      const len = dv.getUint32(pos, false);
      const type = readAscii(bytes, pos + 4, 4);
      const end = pos + 12 + len;
      if (PNG_KEEP_CHUNKS[type]) {
        kept.push(bytes.subarray(pos, end));
        total += end - pos;
      }
      pos = end;
      if (type === 'IEND') break;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < kept.length; i++) {
      out.set(kept[i], off);
      off += kept[i].length;
    }
    return out;
  }

  function inspectJpeg(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return { ok: false, reason: 'Invalid JPEG SOI' };
    }
    let pos = 2;
    let width = 0;
    let height = 0;
    let foundSof = false;
    let foundSos = false;
    let segCount = 0;
    while (pos < bytes.length) {
      if (++segCount > 2048) return { ok: false, reason: 'Too many JPEG segments' };
      if (bytes[pos] !== 0xff) return { ok: false, reason: 'Malformed JPEG marker' };
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) return { ok: false, reason: 'Truncated JPEG marker' };
      const marker = bytes[pos++];
      if (marker === 0xd9) break;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
      if (pos + 2 > bytes.length) return { ok: false, reason: 'Truncated JPEG segment length' };
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) {
        return { ok: false, reason: 'JPEG segment length out of bounds' };
      }

      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (segLen < 8) return { ok: false, reason: 'Truncated JPEG SOF' };
        height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        width = (bytes[pos + 5] << 8) | bytes[pos + 6];
        foundSof = true;
      }
      pos += segLen;
      if (marker === 0xda) {
        foundSos = true;
        break;
      }
    }
    if (!foundSof || !foundSos) return { ok: false, reason: 'Incomplete JPEG image' };

    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
      return { ok: false, reason: 'JPEG missing trailing EOI' };
    }
    return { ok: true, mimeType: 'image/jpeg', width, height };
  }

  function stripJpegMetadata(bytes) {
    const parts = [bytes.subarray(0, 2)];
    let total = 2;
    let pos = 2;
    while (pos < bytes.length) {
      const segStart = pos;
      if (bytes[pos] !== 0xff) break;
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) break;
      const marker = bytes[pos++];
      if (marker === 0xd9) {
        const eoi = bytes.subarray(segStart, pos);
        parts.push(eoi);
        total += eoi.length;
        break;
      }
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
        const standalone = bytes.subarray(segStart, pos);
        parts.push(standalone);
        total += standalone.length;
        continue;
      }
      if (pos + 2 > bytes.length) break;
      const segLen = (bytes[pos] << 8) | bytes[pos + 1];
      const segEnd = pos + segLen;
      if (marker === 0xda) {
        const tail = bytes.subarray(segStart);
        parts.push(tail);
        total += tail.length;
        break;
      }

      const isMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (!isMeta) {
        const seg = bytes.subarray(segStart, segEnd);
        parts.push(seg);
        total += seg.length;
      }
      pos = segEnd;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], off);
      off += parts[i].length;
    }
    return out;
  }

  function inspectWebp(bytes) {
    if (bytes.length < 20) return { ok: false, reason: 'WebP truncated' };
    if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WEBP') {
      return { ok: false, reason: 'Invalid WebP RIFF header' };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const riffSize = dv.getUint32(4, true);
    const riffEnd = riffSize + 8;
    if (riffEnd < 20 || riffEnd > bytes.length || bytes.length - riffEnd > 1) {
      return { ok: false, reason: 'WebP RIFF size mismatch' };
    }
    const chunkType = readAscii(bytes, 12, 4);
    const chunkSize = dv.getUint32(16, true);
    if (20 + chunkSize > riffEnd) return { ok: false, reason: 'WebP chunk truncated' };
    let width;
    let height;
    if (chunkType === 'VP8 ') {
      if (chunkSize < 10) return { ok: false, reason: 'WebP VP8 truncated' };
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
        return { ok: false, reason: 'Invalid WebP VP8 start code' };
      }
      width = dv.getUint16(26, true) & 0x3fff;
      height = dv.getUint16(28, true) & 0x3fff;
    } else if (chunkType === 'VP8L') {
      if (chunkSize < 5 || bytes[20] !== 0x2f) return { ok: false, reason: 'Invalid WebP VP8L header' };
      const bits = dv.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (chunkType === 'VP8X') {
      if (chunkSize < 10) return { ok: false, reason: 'Invalid WebP VP8X header' };
      width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
      height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    } else {
      return { ok: false, reason: 'Unsupported WebP chunk: ' + chunkType };
    }
    if (!width || !height) return { ok: false, reason: 'Invalid WebP dimensions' };
    return { ok: true, mimeType: 'image/webp', width, height };
  }

  function stripWebpMetadata(bytes) {
    if (!bytes || bytes.length < 20) return bytes;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const riffEnd = Math.min(bytes.length, dv.getUint32(4, true) + 8);
    const chunks = [];
    let total = 12;
    let pos = 12;
    while (pos + 8 <= riffEnd) {
      const type = readAscii(bytes, pos, 4);
      const size = dv.getUint32(pos + 4, true);
      const payloadEnd = pos + 8 + size;
      if (payloadEnd > bytes.length) break;
      const pad = size & 1;
      const nextPos = payloadEnd + pad;
      if (type !== 'EXIF' && type !== 'XMP ' && type !== 'ICCP') {
        const copy = new Uint8Array(8 + size + pad);
        copy.set(bytes.subarray(pos, payloadEnd), 0);
        if (type === 'VP8X' && copy.length >= 12) {
          copy[8] = copy[8] & ~(0x20 | 0x08 | 0x04);
        }
        chunks.push(copy);
        total += copy.length;
      }
      pos = nextPos;
    }
    if (chunks.length === 0) return bytes;
    const out = new Uint8Array(total);
    out.set([0x52, 0x49, 0x46, 0x46], 0);
    new DataView(out.buffer).setUint32(4, total - 8, true);
    out.set([0x57, 0x45, 0x42, 0x50], 8);
    let off = 12;
    for (let i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].length;
    }
    return out;
  }

  function isKtx2Magic(bytes) {
    if (!bytes || bytes.length < 12) return false;
    for (let i = 0; i < 12; i++) {
      if (bytes[i] !== KTX2_MAGIC[i]) return false;
    }
    return true;
  }

  function inspectKtx2(bytes) {
    if (!isKtx2Magic(bytes) || bytes.length < 80) {
      return { ok: false, reason: 'Truncated or invalid KTX2 image header' };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = dv.getUint32(20, true);
    const height = dv.getUint32(24, true);
    if (width < 1 || height < 1) {
      return { ok: false, reason: 'Invalid KTX2 dimensions' };
    }
    return { ok: true, mimeType: 'image/ktx2', width, height };
  }

  function inspectImageBytes(bytes) {
    if (!bytes || bytes.length < 12) return { ok: false, reason: 'Embedded image too small' };
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return inspectPng(bytes);
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return inspectJpeg(bytes);
    }
    if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
      return inspectWebp(bytes);
    }
    if (isKtx2Magic(bytes)) {
      return inspectKtx2(bytes);
    }
    return { ok: false, reason: 'Unsupported embedded image format (only PNG, JPEG, WebP, KTX2 allowed)' };
  }

  function stripImageMetadata(bytes, mimeType) {
    if (mimeType === 'image/png') return stripPngMetadata(bytes);
    if (mimeType === 'image/jpeg') return stripJpegMetadata(bytes);
    if (mimeType === 'image/webp') return stripWebpMetadata(bytes);
    return bytes;
  }

  function hasUnsafeJsonKeyOrUri(value, depth) {
    if (depth > 32) return 'JSON nesting too deep';
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const arrErr = hasUnsafeJsonKeyOrUri(value[i], depth + 1);
        if (arrErr) return arrErr;
      }
      return null;
    }
    const keys = Object.keys(value);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return 'Disallowed prototype key in glTF JSON';
      }
      if (key === 'uri') {
        return 'External or embedded URI references are not allowed in shared GLB';
      }
      const err = hasUnsafeJsonKeyOrUri(value[key], depth + 1);
      if (err) return err;
    }
    return null;
  }

  function checkExtensionsObject(extObj) {
    if (extObj === undefined) return null;
    if (!extObj || typeof extObj !== 'object' || Array.isArray(extObj)) {
      return 'Malformed extensions object';
    }
    const keys = Object.keys(extObj);
    for (let i = 0; i < keys.length; i++) {
      if (!ALLOWED_EXTENSIONS[keys[i]]) {
        return 'Unsupported glTF extension: ' + keys[i];
      }
    }
    return null;
  }

  function parseAndValidateGlb(input, options) {
    const maxBytes = resolveOptionalMaxBytes(options);
    const bytes = toUint8Array(input);
    if (!bytes || bytes.byteLength < 12) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB smaller than 12-byte header' };
    }
    if (bytes.byteLength > maxBytes) {
      return {
        ok: false,
        code: 'LIMIT_BYTES',
        reason: 'GLB exceeds size limit (' + formatBytes(bytes.byteLength) + ' > ' + formatBytes(maxBytes) + ')'
      };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== GLB_MAGIC) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid GLB magic header' };
    }
    if (dv.getUint32(4, true) !== GLB_VERSION) {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Only glTF 2.0 GLB is supported' };
    }
    const hdrLen = dv.getUint32(8, true);
    if (hdrLen < 20 || hdrLen > bytes.byteLength || bytes.byteLength - hdrLen > 3) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB header length mismatch' };
    }
    if (bytes.byteLength < 20) {
      return { ok: false, code: 'MALFORMED', reason: 'Missing GLB JSON chunk' };
    }

    const jsonLen = dv.getUint32(12, true);
    const jsonType = dv.getUint32(16, true);
    if (jsonType !== CHUNK_JSON || jsonLen === 0) {
      return { ok: false, code: 'MALFORMED', reason: 'First GLB chunk must be JSON' };
    }
    if (20 + jsonLen > hdrLen) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB JSON chunk out of bounds' };
    }

    let bin = new Uint8Array(0);
    const binOffset = 20 + jsonLen;
    if (binOffset < hdrLen) {
      if (binOffset + 8 > hdrLen) {
        return { ok: false, code: 'MALFORMED', reason: 'Truncated BIN chunk header' };
      }
      const binLen = dv.getUint32(binOffset, true);
      const binType = dv.getUint32(binOffset + 4, true);
      if (binType !== CHUNK_BIN) {
        return { ok: false, code: 'MALFORMED', reason: 'Second GLB chunk must be BIN' };
      }
      const binEnd = binOffset + 8 + binLen;
      if (binEnd > bytes.byteLength || binEnd > hdrLen || bytes.byteLength - binEnd > 3) {
        return { ok: false, code: 'MALFORMED', reason: 'Unexpected trailing chunks or bytes in GLB' };
      }
      bin = bytes.subarray(binOffset + 8, binEnd);
    }

    let jsonText;
    try {
      jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLen));
    } catch (_err) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid UTF-8 in GLB JSON chunk' };
    }

    let json;
    try {
      json = JSON.parse(jsonText);
    } catch (_err) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid JSON in GLB' };
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB JSON root must be an object' };
    }

    const keyErr = hasUnsafeJsonKeyOrUri(json, 0);
    if (keyErr) {
      return { ok: false, code: 'EXTERNAL_URI', reason: keyErr };
    }

    if (!json.asset || typeof json.asset !== 'object' || json.asset.version !== '2.0') {
      return { ok: false, code: 'UNSUPPORTED', reason: 'GLB asset.version must be 2.0' };
    }
    if (json.asset.minVersion !== undefined && json.asset.minVersion !== '2.0') {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Unsupported glTF minVersion' };
    }
    if (Array.isArray(json.cameras) && json.cameras.length > 0) {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Embedded glTF cameras are not allowed in avatars' };
    }

    const extLists = [json.extensionsRequired, json.extensionsUsed];
    for (let el = 0; el < extLists.length; el++) {
      const list = extLists[el];
      if (list === undefined) continue;
      if (!Array.isArray(list)) return { ok: false, code: 'MALFORMED', reason: 'Malformed extension list' };
      for (let ei = 0; ei < list.length; ei++) {
        if (typeof list[ei] !== 'string' || !ALLOWED_EXTENSIONS[list[ei]]) {
          return {
            ok: false,
            code: 'UNSUPPORTED_EXTENSION',
            reason: 'Unsupported glTF extension: ' + String(list[ei])
          };
        }
      }
    }
    const topExtErr = checkExtensionsObject(json.extensions);
    if (topExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: topExtErr };

    const buffers = json.buffers || [];
    if (!Array.isArray(buffers)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed buffers' };
    }
    let declaredBinLen = 0;
    const fallbackBufferSet = {};
    for (let bi = 0; bi < buffers.length; bi++) {
      const buf = buffers[bi];
      if (!buf || typeof buf !== 'object' || buf.uri !== undefined || !isSafeInt(buf.byteLength)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid embedded buffer descriptor' };
      }
      const bExtErr = checkExtensionsObject(buf.extensions);
      if (bExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: bExtErr };
      const isMeshoptFallback = Boolean(
        buf.extensions &&
        buf.extensions.EXT_meshopt_compression &&
        buf.extensions.EXT_meshopt_compression.fallback === true
      );
      if (bi === 0) {
        if (isMeshoptFallback) {
          return { ok: false, code: 'MALFORMED', reason: 'Buffer 0 cannot be a meshopt fallback buffer in GLB' };
        }
        if (buf.byteLength > bin.byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Buffer byteLength exceeds BIN chunk' };
        }
        declaredBinLen = buf.byteLength;
      } else if (isMeshoptFallback) {
        if (buf.byteLength > 256 * 1024 * 1024) {
          return { ok: false, code: 'MALFORMED', reason: 'Meshopt fallback buffer exceeds limit' };
        }
        fallbackBufferSet[bi] = true;
      } else {
        return { ok: false, code: 'UNSUPPORTED', reason: 'Shared GLB may contain at most one embedded buffer' };
      }
    }

    const bufferViews = json.bufferViews || [];
    if (!Array.isArray(bufferViews)) return { ok: false, code: 'MALFORMED', reason: 'Malformed bufferViews' };
    for (let bvi = 0; bvi < bufferViews.length; bvi++) {
      const bv = bufferViews[bvi];
      if (!bv || typeof bv !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView' };
      const bvExtErr = checkExtensionsObject(bv.extensions);
      if (bvExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: bvExtErr };
      const bvOff = bv.byteOffset === undefined ? 0 : bv.byteOffset;
      const bvLen = bv.byteLength;
      const mo = bv.extensions && bv.extensions.EXT_meshopt_compression;
      if (mo !== undefined) {
        if (!mo || typeof mo !== 'object' || Array.isArray(mo)) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid EXT_meshopt_compression descriptor' };
        }
        if (mo.buffer !== 0 || buffers.length < 1) {
          return { ok: false, code: 'MALFORMED', reason: 'EXT_meshopt_compression must reference embedded buffer 0' };
        }
        const moOff = mo.byteOffset === undefined ? 0 : mo.byteOffset;
        if (!isSafeInt(moOff) || !isSafeInt(mo.byteLength) || moOff + mo.byteLength > declaredBinLen) {
          return { ok: false, code: 'MALFORMED', reason: 'EXT_meshopt_compression byte range out of bounds' };
        }
        if (!isSafeInt(mo.byteStride) || mo.byteStride < 1 || mo.byteStride > 256) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid EXT_meshopt_compression byteStride' };
        }
        if (!isSafeInt(mo.count) || !MESHOPT_MODES[mo.mode]) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid EXT_meshopt_compression count or mode' };
        }
        if (mo.filter !== undefined && !MESHOPT_FILTERS[mo.filter]) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid EXT_meshopt_compression filter' };
        }
        if (!isSafeInt(bv.buffer) || bv.buffer >= buffers.length) {
          return { ok: false, code: 'MALFORMED', reason: 'bufferView references missing buffer' };
        }
        if (!isSafeInt(bvOff) || !isSafeInt(bvLen) || bvLen > 256 * 1024 * 1024) {
          return { ok: false, code: 'MALFORMED', reason: 'bufferView out of bounds' };
        }
        if (fallbackBufferSet[bv.buffer] && bvOff + bvLen > buffers[bv.buffer].byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'bufferView exceeds fallback buffer bounds' };
        }
      } else {
        if (bv.buffer !== 0 || buffers.length < 1) {
          return { ok: false, code: 'MALFORMED', reason: 'bufferView references missing buffer' };
        }
        if (!isSafeInt(bvOff) || !isSafeInt(bvLen) || bvOff + bvLen > declaredBinLen) {
          return { ok: false, code: 'MALFORMED', reason: 'bufferView out of bounds' };
        }
      }
      if (bv.byteStride !== undefined) {
        if (!isSafeInt(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView byteStride' };
        }
      }
    }

    const accessors = json.accessors || [];
    if (!Array.isArray(accessors)) return { ok: false, code: 'MALFORMED', reason: 'Malformed accessors' };
    for (let ai = 0; ai < accessors.length; ai++) {
      const acc = accessors[ai];
      if (!acc || typeof acc !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor' };
      const accExtErr = checkExtensionsObject(acc.extensions);
      if (accExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: accExtErr };
      const cBytes = COMPONENT_BYTES[acc.componentType];
      const nComps = TYPE_COMPONENTS[acc.type];
      if (!cBytes || !nComps || !isSafeInt(acc.count)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor componentType/type/count' };
      }
      const elemSize = cBytes * nComps;
      if (acc.bufferView !== undefined) {
        if (!isSafeInt(acc.bufferView) || acc.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Accessor bufferView out of range' };
        }
        const accBv = bufferViews[acc.bufferView];
        const accOff = acc.byteOffset === undefined ? 0 : acc.byteOffset;
        if (!isSafeInt(accOff)) return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor byteOffset' };
        const stride = accBv.byteStride !== undefined ? accBv.byteStride : elemSize;
        if (stride < elemSize) return { ok: false, code: 'MALFORMED', reason: 'Accessor stride smaller than element' };
        const span = acc.count === 0 ? 0 : (acc.count - 1) * stride + elemSize;
        if (accOff + span > accBv.byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Accessor exceeds bufferView bounds' };
        }
      }
      if (acc.sparse !== undefined) {
        const sp = acc.sparse;
        if (
          !sp ||
          typeof sp !== 'object' ||
          !isSafeInt(sp.count) ||
          sp.count > acc.count ||
          !sp.indices ||
          !sp.values
        ) {
          return { ok: false, code: 'MALFORMED', reason: 'Malformed sparse accessor' };
        }
        const spIdxBytes =
          sp.indices.componentType === 5121
            ? 1
            : sp.indices.componentType === 5123
              ? 2
              : sp.indices.componentType === 5125
                ? 4
                : 0;
        if (!spIdxBytes || !isSafeInt(sp.indices.bufferView) || sp.indices.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid sparse indices bufferView' };
        }
        const spIdxOff = sp.indices.byteOffset === undefined ? 0 : sp.indices.byteOffset;
        if (!isSafeInt(spIdxOff) || spIdxOff + sp.count * spIdxBytes > bufferViews[sp.indices.bufferView].byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Sparse indices out of bounds' };
        }
        if (!isSafeInt(sp.values.bufferView) || sp.values.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid sparse values bufferView' };
        }
        const spValOff = sp.values.byteOffset === undefined ? 0 : sp.values.byteOffset;
        if (!isSafeInt(spValOff) || spValOff + sp.count * elemSize > bufferViews[sp.values.bufferView].byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Sparse values out of bounds' };
        }
      }
    }

    const meshes = json.meshes || [];
    if (!Array.isArray(meshes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed meshes' };
    const materials = json.materials || [];
    if (!Array.isArray(materials)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed materials' };
    }

    let totalPrimitives = 0;
    let totalVertices = 0;
    let totalTriangles = 0;
    let totalMorphTargets = 0;
    for (let mi = 0; mi < meshes.length; mi++) {
      const mesh = meshes[mi];
      if (!mesh || typeof mesh !== 'object' || !Array.isArray(mesh.primitives)) {
        return { ok: false, code: 'MALFORMED', reason: 'Malformed mesh' };
      }
      const mExtErr = checkExtensionsObject(mesh.extensions);
      if (mExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: mExtErr };
      for (let pi = 0; pi < mesh.primitives.length; pi++) {
        const prim = mesh.primitives[pi];
        if (!prim || typeof prim !== 'object' || !prim.attributes || typeof prim.attributes !== 'object') {
          return { ok: false, code: 'MALFORMED', reason: 'Malformed mesh primitive' };
        }
        const pExtErr = checkExtensionsObject(prim.extensions);
        if (pExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: pExtErr };
        if (prim.extensions && prim.extensions.KHR_draco_mesh_compression !== undefined) {
          const draco = prim.extensions.KHR_draco_mesh_compression;
          if (!draco || typeof draco !== 'object' || Array.isArray(draco)) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid KHR_draco_mesh_compression descriptor' };
          }
          if (!isSafeInt(draco.bufferView) || draco.bufferView >= bufferViews.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Draco bufferView out of range' };
          }
          const dracoBv = bufferViews[draco.bufferView];
          if (dracoBv.buffer !== 0 || (dracoBv.extensions && dracoBv.extensions.EXT_meshopt_compression)) {
            return { ok: false, code: 'MALFORMED', reason: 'Draco bufferView must reside directly in embedded buffer' };
          }
          if (!draco.attributes || typeof draco.attributes !== 'object' || Array.isArray(draco.attributes)) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid Draco attributes map' };
          }
          const dKeys = Object.keys(draco.attributes);
          for (let dk = 0; dk < dKeys.length; dk++) {
            if (!isSafeInt(draco.attributes[dKeys[dk]])) {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid Draco attribute ID' };
            }
          }
        }
        totalPrimitives++;
        const mode = prim.mode === undefined ? 4 : prim.mode;
        if (!isSafeInt(mode) || mode > 6) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive mode' };
        }
        const attrKeys = Object.keys(prim.attributes);
        const posAccIdx = prim.attributes.POSITION;
        if (!isSafeInt(posAccIdx) || posAccIdx >= accessors.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Primitive missing valid POSITION accessor' };
        }
        for (let ak = 0; ak < attrKeys.length; ak++) {
          const aIdx = prim.attributes[attrKeys[ak]];
          if (!isSafeInt(aIdx) || aIdx >= accessors.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive attribute accessor' };
          }
        }
        const vCount = accessors[posAccIdx].count;
        totalVertices += vCount;
        let drawCount = vCount;
        if (prim.indices !== undefined) {
          if (!isSafeInt(prim.indices) || prim.indices >= accessors.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive indices accessor' };
          }
          drawCount = accessors[prim.indices].count;
        }
        let tris;
        if (mode === 4) tris = Math.floor(drawCount / 3);
        else if (mode === 5 || mode === 6) tris = Math.max(0, drawCount - 2);
        else tris = Math.floor(drawCount / 3);
        totalTriangles += tris;
        if (prim.material !== undefined && (!isSafeInt(prim.material) || prim.material >= materials.length)) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive material index' };
        }
        if (prim.targets !== undefined) {
          if (!Array.isArray(prim.targets)) return { ok: false, code: 'MALFORMED', reason: 'Malformed morph targets' };
          totalMorphTargets += prim.targets.length;
          for (let ti = 0; ti < prim.targets.length; ti++) {
            const tgt = prim.targets[ti];
            if (!tgt || typeof tgt !== 'object') {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid morph target' };
            }
            const tKeys = Object.keys(tgt);
            for (let tk = 0; tk < tKeys.length; tk++) {
              const tAcc = tgt[tKeys[tk]];
              if (!isSafeInt(tAcc) || tAcc >= accessors.length) {
                return { ok: false, code: 'MALFORMED', reason: 'Invalid morph target accessor' };
              }
            }
          }
        }
      }
    }

    let lightDefs = [];
    if (json.extensions && json.extensions.KHR_lights_punctual) {
      const lp = json.extensions.KHR_lights_punctual;
      if (!lp || typeof lp !== 'object' || !Array.isArray(lp.lights)) {
        return { ok: false, code: 'MALFORMED', reason: 'Malformed KHR_lights_punctual' };
      }
      lightDefs = lp.lights;
      for (let li = 0; li < lightDefs.length; li++) {
        const lt = lightDefs[li];
        if (!lt || typeof lt !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid light entry' };
        if (lt.type !== 'point' && lt.type !== 'spot' && lt.type !== 'directional') {
          return { ok: false, code: 'MALFORMED', reason: 'Unsupported light type' };
        }
        const intensity = lt.intensity === undefined ? 1 : lt.intensity;
        if (typeof intensity !== 'number' || !isFinite(intensity) || intensity < 0) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid light intensity' };
        }
        if (lt.range !== undefined) {
          if (typeof lt.range !== 'number' || !isFinite(lt.range) || lt.range <= 0) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid light range' };
          }
        }
        if (lt.color !== undefined) {
          if (!Array.isArray(lt.color) || lt.color.length !== 3) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid light color' };
          }
          for (let ci = 0; ci < 3; ci++) {
            if (typeof lt.color[ci] !== 'number' || !isFinite(lt.color[ci]) || lt.color[ci] < 0 || lt.color[ci] > 1) {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid light color channel' };
            }
          }
        }
      }
    }

    const nodes = json.nodes || [];
    if (!Array.isArray(nodes)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed nodes' };
    }
    const skins = json.skins || [];
    if (!Array.isArray(skins)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed skins' };
    }
    const parentOf = new Int32Array(nodes.length);
    parentOf.fill(-1);
    let lightInstances = 0;
    for (let ni = 0; ni < nodes.length; ni++) {
      const node = nodes[ni];
      if (!node || typeof node !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid node' };
      const nExtErr = checkExtensionsObject(node.extensions);
      if (nExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: nExtErr };
      if (node.camera !== undefined) {
        return { ok: false, code: 'UNSUPPORTED', reason: 'Node camera references are not allowed' };
      }
      if (node.mesh !== undefined && (!isSafeInt(node.mesh) || node.mesh >= meshes.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid node mesh index' };
      }
      if (node.skin !== undefined && (!isSafeInt(node.skin) || node.skin >= skins.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid node skin index' };
      }
      if (node.extensions && node.extensions.KHR_lights_punctual) {
        const lIdx = node.extensions.KHR_lights_punctual.light;
        if (!isSafeInt(lIdx) || lIdx >= lightDefs.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid node light index' };
        }
        lightInstances++;
      }
      if (node.children !== undefined) {
        if (!Array.isArray(node.children)) return { ok: false, code: 'MALFORMED', reason: 'Invalid node children' };
        for (let nci = 0; nci < node.children.length; nci++) {
          const ch = node.children[nci];
          if (!isSafeInt(ch) || ch >= nodes.length || ch === ni) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid node child index' };
          }
          if (parentOf[ch] !== -1) {
            return { ok: false, code: 'MALFORMED', reason: 'Node has multiple parents' };
          }
          parentOf[ch] = ni;
        }
      }
    }

    const color = new Uint8Array(nodes.length);
    for (let start = 0; start < nodes.length; start++) {
      if (color[start] !== 0) continue;
      const stack = [[start, 0]];
      color[start] = 1;
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        const curr = top[0];
        const cIdx = top[1];
        const chList = nodes[curr].children || [];
        if (cIdx < chList.length) {
          top[1]++;
          const nxt = chList[cIdx];
          if (color[nxt] === 1) {
            return { ok: false, code: 'MALFORMED', reason: 'Cyclic node hierarchy detected' };
          }
          if (color[nxt] === 0) {
            color[nxt] = 1;
            stack.push([nxt, 0]);
          }
        } else {
          color[curr] = 2;
          stack.pop();
        }
      }
    }

    let totalJoints = 0;
    for (let si = 0; si < skins.length; si++) {
      const sk = skins[si];
      if (!sk || typeof sk !== 'object' || !Array.isArray(sk.joints)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid skin' };
      }
      totalJoints += sk.joints.length;
      for (let ji = 0; ji < sk.joints.length; ji++) {
        if (!isSafeInt(sk.joints[ji]) || sk.joints[ji] >= nodes.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid skin joint node index' };
        }
      }
      if (
        sk.inverseBindMatrices !== undefined &&
        (!isSafeInt(sk.inverseBindMatrices) || sk.inverseBindMatrices >= accessors.length)
      ) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid skin inverseBindMatrices accessor' };
      }
    }

    const animations = json.animations || [];
    if (!Array.isArray(animations)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed animations' };
    }
    for (let ani = 0; ani < animations.length; ani++) {
      const anim = animations[ani];
      if (!anim || typeof anim !== 'object' || !Array.isArray(anim.channels) || !Array.isArray(anim.samplers)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid animation' };
      }
      for (let asi = 0; asi < anim.samplers.length; asi++) {
        const asmp = anim.samplers[asi];
        if (
          !asmp ||
          !isSafeInt(asmp.input) ||
          asmp.input >= accessors.length ||
          !isSafeInt(asmp.output) ||
          asmp.output >= accessors.length
        ) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation sampler accessor' };
        }
      }
      for (let aci = 0; aci < anim.channels.length; aci++) {
        const ach = anim.channels[aci];
        if (!ach || !isSafeInt(ach.sampler) || ach.sampler >= anim.samplers.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation channel sampler' };
        }
        if (
          ach.target &&
          ach.target.node !== undefined &&
          (!isSafeInt(ach.target.node) || ach.target.node >= nodes.length)
        ) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation channel target node' };
        }
      }
    }

    const scenes = json.scenes || [];
    if (!Array.isArray(scenes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed scenes' };
    for (let sci = 0; sci < scenes.length; sci++) {
      const sc = scenes[sci];
      if (!sc || typeof sc !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid scene' };
      if (sc.nodes !== undefined) {
        if (!Array.isArray(sc.nodes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed scene nodes' };
        for (let scni = 0; scni < sc.nodes.length; scni++) {
          if (!isSafeInt(sc.nodes[scni]) || sc.nodes[scni] >= nodes.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid scene node index' };
          }
        }
      }
    }

    const images = json.images || [];
    const textures = json.textures || [];
    const samplers = json.samplers || [];
    if (!Array.isArray(images) || !Array.isArray(textures) || !Array.isArray(samplers)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed images/textures/samplers' };
    }

    let totalPixels = 0;
    let maxTextureDimension = 0;
    const imageInfos = [];
    for (let ii = 0; ii < images.length; ii++) {
      const img = images[ii];
      if (!img || typeof img !== 'object' || img.uri !== undefined) {
        return { ok: false, code: 'EXTERNAL_URI', reason: 'Images must be embedded via bufferView without URI' };
      }
      const iExtErr = checkExtensionsObject(img.extensions);
      if (iExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: iExtErr };
      if (!isSafeInt(img.bufferView) || img.bufferView >= bufferViews.length) {
        return { ok: false, code: 'MALFORMED', reason: 'Image bufferView out of range' };
      }
      const imgBv = bufferViews[img.bufferView];
      if (imgBv.buffer !== 0 || (imgBv.extensions && imgBv.extensions.EXT_meshopt_compression)) {
        return { ok: false, code: 'MALFORMED', reason: 'Image bufferView must reside directly in embedded buffer' };
      }
      const imgOff = imgBv.byteOffset === undefined ? 0 : imgBv.byteOffset;
      const imgSlice = bin.subarray(imgOff, imgOff + imgBv.byteLength);
      const info = inspectImageBytes(imgSlice);
      if (!info.ok) {
        return { ok: false, code: 'MALFORMED_IMAGE', reason: info.reason };
      }
      if (img.mimeType && img.mimeType !== info.mimeType) {
        return { ok: false, code: 'MALFORMED_IMAGE', reason: 'Image mimeType does not match binary header' };
      }
      if (info.width < 1 || info.height < 1) {
        return {
          ok: false,
          code: 'MALFORMED_IMAGE',
          reason: 'Invalid texture dimensions (' + info.width + 'x' + info.height + ')'
        };
      }
      if (info.width > maxTextureDimension) maxTextureDimension = info.width;
      if (info.height > maxTextureDimension) maxTextureDimension = info.height;
      totalPixels += info.width * info.height;
      imageInfos.push(info);
    }

    for (let txi = 0; txi < textures.length; txi++) {
      const tx = textures[txi];
      if (!tx || typeof tx !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid texture' };
      const tExtErr = checkExtensionsObject(tx.extensions);
      if (tExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: tExtErr };
      if (tx.source !== undefined && (!isSafeInt(tx.source) || tx.source >= images.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid texture source image index' };
      }
      if (tx.sampler !== undefined && (!isSafeInt(tx.sampler) || tx.sampler >= samplers.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid texture sampler index' };
      }
      if (tx.extensions && tx.extensions.KHR_texture_basisu !== undefined) {
        const basisu = tx.extensions.KHR_texture_basisu;
        if (
          !basisu ||
          typeof basisu !== 'object' ||
          Array.isArray(basisu) ||
          !isSafeInt(basisu.source) ||
          basisu.source >= images.length
        ) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid KHR_texture_basisu source image index' };
        }
      }
      if (tx.extensions && tx.extensions.EXT_texture_webp !== undefined) {
        const webp = tx.extensions.EXT_texture_webp;
        if (
          !webp ||
          typeof webp !== 'object' ||
          Array.isArray(webp) ||
          !isSafeInt(webp.source) ||
          webp.source >= images.length
        ) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid EXT_texture_webp source image index' };
        }
        if (imageInfos[webp.source].mimeType !== 'image/webp') {
          return { ok: false, code: 'MALFORMED_IMAGE', reason: 'EXT_texture_webp source image must be image/webp' };
        }
      }
    }

    for (let mati = 0; mati < materials.length; mati++) {
      const mat = materials[mati];
      if (!mat || typeof mat !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid material' };
      const matExtErr = checkExtensionsObject(mat.extensions);
      if (matExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: matExtErr };
      let badTexRef = false;
      collectMaterialTextureRefs(mat, function (texInfo) {
        if (!texInfo || !isSafeInt(texInfo.index) || texInfo.index >= textures.length) badTexRef = true;
      });
      if (badTexRef) return { ok: false, code: 'MALFORMED', reason: 'Invalid material texture index' };
    }

    if (json.extensions && json.extensions.VRM && Array.isArray(json.extensions.VRM.materialProperties)) {
      const v0Mats = json.extensions.VRM.materialProperties;
      for (let vmi = 0; vmi < v0Mats.length; vmi++) {
        const vmp = v0Mats[vmi];
        if (!vmp || typeof vmp !== 'object' || !vmp.textureProperties || typeof vmp.textureProperties !== 'object') {
          continue;
        }
        const tKeys = Object.keys(vmp.textureProperties);
        for (let tki = 0; tki < tKeys.length; tki++) {
          const tIdx = vmp.textureProperties[tKeys[tki]];
          if (typeof tIdx === 'number' && Number.isFinite(tIdx) && tIdx >= 0) {
            if (!isSafeInt(tIdx) || tIdx >= textures.length) {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid VRM materialProperties texture index' };
            }
          }
        }
      }
    }

    return {
      ok: true,
      stats: {
        bytes: bytes.byteLength,
        jsonBytes: jsonLen,
        nodes: nodes.length,
        meshes: meshes.length,
        primitives: totalPrimitives,
        vertices: totalVertices,
        triangles: totalTriangles,
        morphTargets: totalMorphTargets,
        materials: materials.length,
        skins: skins.length,
        joints: totalJoints,
        animations: animations.length,
        textures: textures.length,
        images: images.length,
        texturePixels: totalPixels,
        maxTextureDimension,
        lights: lightDefs.length,
        lightInstances
      },
      parsed: {
        json,
        bin,
        imageInfos
      }
    };
  }

  function validateGlb(input, options) {
    const res = parseAndValidateGlb(input, options);
    if (!res.ok) return res;
    return { ok: true, stats: res.stats };
  }

  function cloneStrippingExtras(value, counter) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      const arr = new Array(value.length);
      for (let i = 0; i < value.length; i++) {
        arr[i] = cloneStrippingExtras(value[i], counter);
      }
      return arr;
    }
    const out = {};
    const keys = Object.keys(value);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (key === 'extras') {
        counter.removedExtras++;
        continue;
      }
      out[key] = cloneStrippingExtras(value[key], counter);
    }
    return out;
  }

  function sanitizeBoneName(name) {
    if (typeof name !== 'string') return undefined;
    const s = name.replace(/[^\x20-\x7e]/g, '').trim();
    if (!s) return undefined;
    return s.length > 64 ? s.slice(0, 64) : s;
  }

  function collectMaterialTextureRefs(mat, callback) {
    if (!mat || typeof mat !== 'object') return;
    const pbr = mat.pbrMetallicRoughness;
    if (pbr) {
      if (pbr.baseColorTexture) callback(pbr.baseColorTexture);
      if (pbr.metallicRoughnessTexture) callback(pbr.metallicRoughnessTexture);
    }
    if (mat.normalTexture) callback(mat.normalTexture);
    if (mat.occlusionTexture) callback(mat.occlusionTexture);
    if (mat.emissiveTexture) callback(mat.emissiveTexture);
    if (mat.extensions) {
      const spec = mat.extensions.KHR_materials_specular;
      if (spec) {
        if (spec.specularTexture) callback(spec.specularTexture);
        if (spec.specularColorTexture) callback(spec.specularColorTexture);
      }
      const sg = mat.extensions.KHR_materials_pbrSpecularGlossiness;
      if (sg) {
        if (sg.diffuseTexture) callback(sg.diffuseTexture);
        if (sg.specularGlossinessTexture) callback(sg.specularGlossinessTexture);
      }
      const mtoon = mat.extensions.VRMC_materials_mtoon;
      if (mtoon) {
        if (mtoon.shadeMultiplyTexture) callback(mtoon.shadeMultiplyTexture);
        if (mtoon.shadingShiftTexture) callback(mtoon.shadingShiftTexture);
        if (mtoon.matcapTexture) callback(mtoon.matcapTexture);
        if (mtoon.rimMultiplyTexture) callback(mtoon.rimMultiplyTexture);
        if (mtoon.outlineWidthMultiplyTexture) callback(mtoon.outlineWidthMultiplyTexture);
        if (mtoon.uvAnimationMaskTexture) callback(mtoon.uvAnimationMaskTexture);
      }
      const cc = mat.extensions.KHR_materials_clearcoat;
      if (cc) {
        if (cc.clearcoatTexture) callback(cc.clearcoatTexture);
        if (cc.clearcoatRoughnessTexture) callback(cc.clearcoatRoughnessTexture);
        if (cc.clearcoatNormalTexture) callback(cc.clearcoatNormalTexture);
      }
      const sheen = mat.extensions.KHR_materials_sheen;
      if (sheen) {
        if (sheen.sheenColorTexture) callback(sheen.sheenColorTexture);
        if (sheen.sheenRoughnessTexture) callback(sheen.sheenRoughnessTexture);
      }
      const trans = mat.extensions.KHR_materials_transmission;
      if (trans && trans.transmissionTexture) {
        callback(trans.transmissionTexture);
      }
      const vol = mat.extensions.KHR_materials_volume;
      if (vol && vol.thicknessTexture) {
        callback(vol.thicknessTexture);
      }
    }
  }

  function collectUsedExtensions(value, set) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) collectUsedExtensions(value[i], set);
      return;
    }
    if (value.extensions && typeof value.extensions === 'object') {
      const ek = Object.keys(value.extensions);
      for (let j = 0; j < ek.length; j++) set[ek[j]] = true;
    }
    const keys = Object.keys(value);
    for (let k = 0; k < keys.length; k++) {
      if (keys[k] !== 'extensionsUsed' && keys[k] !== 'extensionsRequired') {
        collectUsedExtensions(value[keys[k]], set);
      }
    }
  }

  function sanitizeMToonTexInfo(raw, allowScale) {
    if (!raw || typeof raw !== 'object' || !isSafeInt(raw.index)) return undefined;
    const out = { index: raw.index };
    if (isSafeInt(raw.texCoord) && raw.texCoord <= 8) out.texCoord = raw.texCoord;
    if (allowScale && typeof raw.scale === 'number' && Number.isFinite(raw.scale)) {
      out.scale = Math.max(-100, Math.min(100, raw.scale));
    }
    if (
      raw.extensions &&
      typeof raw.extensions === 'object' &&
      raw.extensions.KHR_texture_transform &&
      typeof raw.extensions.KHR_texture_transform === 'object'
    ) {
      const xt = raw.extensions.KHR_texture_transform;
      const cleanXt = {};
      if (
        Array.isArray(xt.offset) &&
        xt.offset.length === 2 &&
        Number.isFinite(xt.offset[0]) &&
        Number.isFinite(xt.offset[1])
      ) {
        cleanXt.offset = [Math.max(-1e4, Math.min(1e4, xt.offset[0])), Math.max(-1e4, Math.min(1e4, xt.offset[1]))];
      }
      if (
        Array.isArray(xt.scale) &&
        xt.scale.length === 2 &&
        Number.isFinite(xt.scale[0]) &&
        Number.isFinite(xt.scale[1])
      ) {
        cleanXt.scale = [Math.max(-1e4, Math.min(1e4, xt.scale[0])), Math.max(-1e4, Math.min(1e4, xt.scale[1]))];
      }
      if (typeof xt.rotation === 'number' && Number.isFinite(xt.rotation)) {
        cleanXt.rotation = Math.max(-1e4, Math.min(1e4, xt.rotation));
      }
      if (isSafeInt(xt.texCoord) && xt.texCoord <= 8) cleanXt.texCoord = xt.texCoord;
      if (Object.keys(cleanXt).length > 0) {
        out.extensions = { KHR_texture_transform: cleanXt };
      }
    }
    return out;
  }

  function sanitizeVec3(arr, lo, hi) {
    if (!Array.isArray(arr) || arr.length !== 3) return undefined;
    const out = [];
    for (let i = 0; i < 3; i++) {
      if (typeof arr[i] !== 'number' || !Number.isFinite(arr[i])) return undefined;
      out.push(Math.max(lo, Math.min(hi, arr[i])));
    }
    return out;
  }

  function sanitizeMToonV1Extension(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const out = {};
    if (typeof raw.specVersion === 'string') out.specVersion = raw.specVersion.slice(0, 16);
    if (typeof raw.transparentWithZWrite === 'boolean') out.transparentWithZWrite = raw.transparentWithZWrite;
    if (typeof raw.renderQueueOffsetNumber === 'number' && Number.isFinite(raw.renderQueueOffsetNumber)) {
      out.renderQueueOffsetNumber = Math.max(-9, Math.min(9, Math.round(raw.renderQueueOffsetNumber)));
    }
    const shadeCol = sanitizeVec3(raw.shadeColorFactor, 0, 100);
    if (shadeCol) out.shadeColorFactor = shadeCol;
    const shadeTex = sanitizeMToonTexInfo(raw.shadeMultiplyTexture, false);
    if (shadeTex) out.shadeMultiplyTexture = shadeTex;
    if (typeof raw.shadingShiftFactor === 'number' && Number.isFinite(raw.shadingShiftFactor)) {
      out.shadingShiftFactor = Math.max(-1, Math.min(1, raw.shadingShiftFactor));
    }
    const shiftTex = sanitizeMToonTexInfo(raw.shadingShiftTexture, true);
    if (shiftTex) out.shadingShiftTexture = shiftTex;
    if (typeof raw.shadingToonyFactor === 'number' && Number.isFinite(raw.shadingToonyFactor)) {
      out.shadingToonyFactor = Math.max(0, Math.min(1, raw.shadingToonyFactor));
    }
    if (typeof raw.giEqualizationFactor === 'number' && Number.isFinite(raw.giEqualizationFactor)) {
      out.giEqualizationFactor = Math.max(0, Math.min(1, raw.giEqualizationFactor));
    }
    const matcapCol = sanitizeVec3(raw.matcapFactor, 0, 100);
    if (matcapCol) out.matcapFactor = matcapCol;
    const matcapTex = sanitizeMToonTexInfo(raw.matcapTexture, false);
    if (matcapTex) out.matcapTexture = matcapTex;
    const rimCol = sanitizeVec3(raw.parametricRimColorFactor, 0, 100);
    if (rimCol) out.parametricRimColorFactor = rimCol;
    if (
      typeof raw.parametricRimFresnelPowerFactor === 'number' &&
      Number.isFinite(raw.parametricRimFresnelPowerFactor)
    ) {
      out.parametricRimFresnelPowerFactor = Math.max(0, Math.min(1000, raw.parametricRimFresnelPowerFactor));
    }
    if (typeof raw.parametricRimLiftFactor === 'number' && Number.isFinite(raw.parametricRimLiftFactor)) {
      out.parametricRimLiftFactor = Math.max(-100, Math.min(100, raw.parametricRimLiftFactor));
    }
    const rimTex = sanitizeMToonTexInfo(raw.rimMultiplyTexture, false);
    if (rimTex) out.rimMultiplyTexture = rimTex;
    if (typeof raw.rimLightingMixFactor === 'number' && Number.isFinite(raw.rimLightingMixFactor)) {
      out.rimLightingMixFactor = Math.max(0, Math.min(1, raw.rimLightingMixFactor));
    }
    if (
      raw.outlineWidthMode === 'none' ||
      raw.outlineWidthMode === 'worldCoordinates' ||
      raw.outlineWidthMode === 'screenCoordinates'
    ) {
      out.outlineWidthMode = raw.outlineWidthMode;
    }
    if (typeof raw.outlineWidthFactor === 'number' && Number.isFinite(raw.outlineWidthFactor)) {
      out.outlineWidthFactor = Math.max(0, Math.min(100, raw.outlineWidthFactor));
    }
    const owTex = sanitizeMToonTexInfo(raw.outlineWidthMultiplyTexture, false);
    if (owTex) out.outlineWidthMultiplyTexture = owTex;
    const owCol = sanitizeVec3(raw.outlineColorFactor, 0, 100);
    if (owCol) out.outlineColorFactor = owCol;
    if (typeof raw.outlineLightingMixFactor === 'number' && Number.isFinite(raw.outlineLightingMixFactor)) {
      out.outlineLightingMixFactor = Math.max(0, Math.min(1, raw.outlineLightingMixFactor));
    }
    const uvMaskTex = sanitizeMToonTexInfo(raw.uvAnimationMaskTexture, false);
    if (uvMaskTex) out.uvAnimationMaskTexture = uvMaskTex;
    if (typeof raw.uvAnimationScrollXSpeedFactor === 'number' && Number.isFinite(raw.uvAnimationScrollXSpeedFactor)) {
      out.uvAnimationScrollXSpeedFactor = Math.max(-1e4, Math.min(1e4, raw.uvAnimationScrollXSpeedFactor));
    }
    if (typeof raw.uvAnimationScrollYSpeedFactor === 'number' && Number.isFinite(raw.uvAnimationScrollYSpeedFactor)) {
      out.uvAnimationScrollYSpeedFactor = Math.max(-1e4, Math.min(1e4, raw.uvAnimationScrollYSpeedFactor));
    }
    if (typeof raw.uvAnimationRotationSpeedFactor === 'number' && Number.isFinite(raw.uvAnimationRotationSpeedFactor)) {
      out.uvAnimationRotationSpeedFactor = Math.max(-1e4, Math.min(1e4, raw.uvAnimationRotationSpeedFactor));
    }
    return out;
  }

  function isSafePropKey(k) {
    return typeof k === 'string' && k.length > 0 && k.length <= 64 && /^[A-Za-z0-9_.-/ ]+$/.test(k);
  }

  function sanitizeVrm0MaterialProperties(list, textureCount) {
    if (!Array.isArray(list)) return undefined;
    const out = [];
    const cap = Math.min(list.length, 512);
    for (let i = 0; i < cap; i++) {
      const mp = list[i];
      if (!mp || typeof mp !== 'object') {
        out.push({});
        continue;
      }
      const cleanMp = {};
      if (typeof mp.shader === 'string' && mp.shader.length <= 64 && /^[A-Za-z0-9_./ -]+$/.test(mp.shader)) {
        cleanMp.shader = mp.shader;
      }
      if (typeof mp.renderQueue === 'number' && Number.isFinite(mp.renderQueue)) {
        cleanMp.renderQueue = Math.max(0, Math.min(5000, Math.round(mp.renderQueue)));
      }
      if (mp.floatProperties && typeof mp.floatProperties === 'object' && !Array.isArray(mp.floatProperties)) {
        const fp = {};
        const keys = Object.keys(mp.floatProperties);
        let kept = 0;
        for (let k = 0; k < keys.length && kept < 64; k++) {
          const key = keys[k];
          const val = mp.floatProperties[key];
          if (isSafePropKey(key) && typeof val === 'number' && Number.isFinite(val)) {
            fp[key] = Math.max(-1e6, Math.min(1e6, val));
            kept++;
          }
        }
        cleanMp.floatProperties = fp;
      }
      if (mp.vectorProperties && typeof mp.vectorProperties === 'object' && !Array.isArray(mp.vectorProperties)) {
        const vp = {};
        const keys = Object.keys(mp.vectorProperties);
        let kept = 0;
        for (let k = 0; k < keys.length && kept < 64; k++) {
          const key = keys[k];
          const arr = mp.vectorProperties[key];
          if (isSafePropKey(key) && Array.isArray(arr) && arr.length >= 1 && arr.length <= 4) {
            const vec = [];
            let valid = true;
            for (let vi = 0; vi < arr.length; vi++) {
              if (typeof arr[vi] !== 'number' || !Number.isFinite(arr[vi])) {
                valid = false;
                break;
              }
              vec.push(Math.max(-1e6, Math.min(1e6, arr[vi])));
            }
            if (valid) {
              vp[key] = vec;
              kept++;
            }
          }
        }
        cleanMp.vectorProperties = vp;
      }
      if (mp.textureProperties && typeof mp.textureProperties === 'object' && !Array.isArray(mp.textureProperties)) {
        const tp = {};
        const keys = Object.keys(mp.textureProperties);
        let kept = 0;
        for (let k = 0; k < keys.length && kept < 32; k++) {
          const key = keys[k];
          const idx = mp.textureProperties[key];
          if (isSafePropKey(key) && isSafeInt(idx) && idx < textureCount) {
            tp[key] = idx;
            kept++;
          }
        }
        cleanMp.textureProperties = tp;
      }
      if (mp.keywordMap && typeof mp.keywordMap === 'object' && !Array.isArray(mp.keywordMap)) {
        const km = {};
        const keys = Object.keys(mp.keywordMap);
        let kept = 0;
        for (let k = 0; k < keys.length && kept < 32; k++) {
          const key = keys[k];
          const val = mp.keywordMap[key];
          if (isSafePropKey(key) && typeof val === 'boolean') {
            km[key] = val;
            kept++;
          }
        }
        cleanMp.keywordMap = km;
      }
      if (mp.tagMap && typeof mp.tagMap === 'object' && !Array.isArray(mp.tagMap)) {
        const tm = {};
        const keys = Object.keys(mp.tagMap);
        let kept = 0;
        for (let k = 0; k < keys.length && kept < 16; k++) {
          const key = keys[k];
          const val = mp.tagMap[key];
          if (isSafePropKey(key) && typeof val === 'string' && val.length <= 64 && /^[A-Za-z0-9_./ -]*$/.test(val)) {
            tm[key] = val;
            kept++;
          }
        }
        cleanMp.tagMap = tm;
      }
      out.push(cleanMp);
    }
    return out;
  }

  const VRM1_EXPRESSION_PRESET_WHITELIST = {
    happy: true,
    angry: true,
    sad: true,
    relaxed: true,
    surprised: true,
    neutral: true,
    aa: true,
    ih: true,
    ou: true,
    ee: true,
    oh: true,
    blink: true,
    blinkLeft: true,
    blinkRight: true,
    lookUp: true,
    lookDown: true,
    lookLeft: true,
    lookRight: true
  };

  const VRM1_MATERIAL_COLOR_TYPE_WHITELIST = {
    color: true,
    emissionColor: true,
    shadeColor: true,
    matcapColor: true,
    rimColor: true,
    outlineColor: true
  };

  const VRM1_OVERRIDE_WHITELIST = { none: true, block: true, blend: true };

  const VRM0_PRESET_WHITELIST = {
    unknown: true,
    neutral: true,
    a: true,
    i: true,
    u: true,
    e: true,
    o: true,
    blink: true,
    joy: true,
    angry: true,
    sorrow: true,
    fun: true,
    lookup: true,
    lookdown: true,
    lookleft: true,
    lookright: true,
    blink_l: true,
    blink_r: true
  };

  const VRM0_MATERIAL_PROP_WHITELIST = {
    _Color: true,
    _LitColor: true,
    _EmissionColor: true,
    _ShadeColor: true,
    _RimColor: true,
    _OutlineColor: true,
    _MainTex_ST: true,
    _ShadeTexture_ST: true,
    _EmissionMap_ST: true
  };

  function sanitizeExpressionName(raw) {
    if (typeof raw !== 'string') return '';
    const cleaned = raw
      .replace(/[^A-Za-z0-9_ -]/g, '')
      .trim()
      .slice(0, 64);
    if (!cleaned || cleaned === '__proto__' || cleaned === 'constructor' || cleaned === 'prototype') {
      return '';
    }
    return cleaned;
  }

  function sanitizeFiniteArray(arr, len) {
    if (!Array.isArray(arr) || arr.length < len) return null;
    const out = [];
    for (let i = 0; i < len; i++) {
      const n = Number(arr[i]);
      if (!Number.isFinite(n)) return null;
      out.push(n);
    }
    return out;
  }

  function sanitizeVrm1ExpressionEntry(raw, nodeCount, materialCount) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    if (typeof raw.isBinary === 'boolean') out.isBinary = raw.isBinary;
    if (typeof raw.overrideBlink === 'string' && VRM1_OVERRIDE_WHITELIST[raw.overrideBlink]) {
      out.overrideBlink = raw.overrideBlink;
    }
    if (typeof raw.overrideMouth === 'string' && VRM1_OVERRIDE_WHITELIST[raw.overrideMouth]) {
      out.overrideMouth = raw.overrideMouth;
    }
    if (typeof raw.overrideLookAt === 'string' && VRM1_OVERRIDE_WHITELIST[raw.overrideLookAt]) {
      out.overrideLookAt = raw.overrideLookAt;
    }

    if (Array.isArray(raw.morphTargetBinds)) {
      const binds = [];
      for (let i = 0; i < raw.morphTargetBinds.length && binds.length < 256; i++) {
        const b = raw.morphTargetBinds[i];
        if (!b || typeof b !== 'object') continue;
        if (!isSafeInt(b.node) || b.node < 0 || b.node >= nodeCount) continue;
        if (!isSafeInt(b.index) || b.index < 0 || b.index > 4096) continue;
        const w = Number(b.weight);
        if (!Number.isFinite(w)) continue;
        binds.push({ node: b.node, index: b.index, weight: Math.max(0, Math.min(1, w)) });
      }
      if (binds.length > 0) out.morphTargetBinds = binds;
    }

    if (Array.isArray(raw.materialColorBinds)) {
      const mcBinds = [];
      for (let j = 0; j < raw.materialColorBinds.length && mcBinds.length < 128; j++) {
        const mc = raw.materialColorBinds[j];
        if (!mc || typeof mc !== 'object') continue;
        if (!isSafeInt(mc.material) || mc.material < 0 || mc.material >= materialCount) continue;
        if (typeof mc.type !== 'string' || !VRM1_MATERIAL_COLOR_TYPE_WHITELIST[mc.type]) continue;
        const tv = sanitizeFiniteArray(mc.targetValue, 4);
        if (!tv) continue;
        mcBinds.push({ material: mc.material, type: mc.type, targetValue: tv });
      }
      if (mcBinds.length > 0) out.materialColorBinds = mcBinds;
    }

    if (Array.isArray(raw.textureTransformBinds)) {
      const ttBinds = [];
      for (let k = 0; k < raw.textureTransformBinds.length && ttBinds.length < 128; k++) {
        const tt = raw.textureTransformBinds[k];
        if (!tt || typeof tt !== 'object') continue;
        if (!isSafeInt(tt.material) || tt.material < 0 || tt.material >= materialCount) continue;
        const entry = { material: tt.material };
        const scale = sanitizeFiniteArray(tt.scale, 2);
        const offset = sanitizeFiniteArray(tt.offset, 2);
        if (scale) entry.scale = scale;
        if (offset) entry.offset = offset;
        ttBinds.push(entry);
      }
      if (ttBinds.length > 0) out.textureTransformBinds = ttBinds;
    }

    return out;
  }

  function sanitizeVrm1Expressions(exprs, nodeCount, materialCount) {
    if (!exprs || typeof exprs !== 'object' || Array.isArray(exprs)) return null;
    const out = {};
    let hasAny = false;

    if (exprs.preset && typeof exprs.preset === 'object' && !Array.isArray(exprs.preset)) {
      const cleanPreset = {};
      const pKeys = Object.keys(exprs.preset);
      let pCount = 0;
      for (let i = 0; i < pKeys.length; i++) {
        const k = pKeys[i];
        if (!VRM1_EXPRESSION_PRESET_WHITELIST[k]) continue;
        const entry = sanitizeVrm1ExpressionEntry(exprs.preset[k], nodeCount, materialCount);
        if (entry) {
          cleanPreset[k] = entry;
          pCount++;
        }
      }
      if (pCount > 0) {
        out.preset = cleanPreset;
        hasAny = true;
      }
    }

    if (exprs.custom && typeof exprs.custom === 'object' && !Array.isArray(exprs.custom)) {
      const cleanCustom = {};
      const cKeys = Object.keys(exprs.custom);
      let cCount = 0;
      for (let j = 0; j < cKeys.length && cCount < 64; j++) {
        const safeKey = sanitizeExpressionName(cKeys[j]);
        if (!safeKey || cleanCustom[safeKey]) continue;
        const entry = sanitizeVrm1ExpressionEntry(exprs.custom[cKeys[j]], nodeCount, materialCount);
        if (entry) {
          cleanCustom[safeKey] = entry;
          cCount++;
        }
      }
      if (cCount > 0) {
        out.custom = cleanCustom;
        hasAny = true;
      }
    }

    return hasAny ? out : null;
  }

  function sanitizeVrm1RangeMap(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    if (typeof raw.inputMaxValue === 'number' && Number.isFinite(raw.inputMaxValue) && raw.inputMaxValue > 0) {
      out.inputMaxValue = raw.inputMaxValue;
    }
    if (typeof raw.outputScale === 'number' && Number.isFinite(raw.outputScale)) {
      out.outputScale = raw.outputScale;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function sanitizeVrm1LookAt(lookAt) {
    if (!lookAt || typeof lookAt !== 'object' || Array.isArray(lookAt)) return null;
    const out = {};
    if (lookAt.type === 'bone' || lookAt.type === 'expression') {
      out.type = lookAt.type;
    }
    const off = sanitizeFiniteArray(lookAt.offsetFromHeadBone, 3);
    if (off) out.offsetFromHeadBone = off;
    const rmKeys = ['rangeMapHorizontalInner', 'rangeMapHorizontalOuter', 'rangeMapVerticalDown', 'rangeMapVerticalUp'];
    for (let i = 0; i < rmKeys.length; i++) {
      const rm = sanitizeVrm1RangeMap(lookAt[rmKeys[i]]);
      if (rm) out[rmKeys[i]] = rm;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function sanitizeVrm0RangeMap(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    if (typeof raw.xRange === 'number' && Number.isFinite(raw.xRange) && raw.xRange > 0) {
      out.xRange = raw.xRange;
    }
    if (typeof raw.yRange === 'number' && Number.isFinite(raw.yRange)) {
      out.yRange = raw.yRange;
    }
    if (Array.isArray(raw.curve) && raw.curve.length <= 32) {
      const curve = [];
      let valid = true;
      for (let i = 0; i < raw.curve.length; i++) {
        const v = Number(raw.curve[i]);
        if (!Number.isFinite(v)) {
          valid = false;
          break;
        }
        curve.push(v);
      }
      if (valid && curve.length > 0) out.curve = curve;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function sanitizeVrm0FirstPerson(fp, nodeCount, meshCount) {
    if (!fp || typeof fp !== 'object' || Array.isArray(fp)) return null;
    const out = {};
    if (isSafeInt(fp.firstPersonBone) && fp.firstPersonBone >= 0 && fp.firstPersonBone < nodeCount) {
      out.firstPersonBone = fp.firstPersonBone;
    }
    if (fp.firstPersonBoneOffset && typeof fp.firstPersonBoneOffset === 'object') {
      const ox = Number(fp.firstPersonBoneOffset.x);
      const oy = Number(fp.firstPersonBoneOffset.y);
      const oz = Number(fp.firstPersonBoneOffset.z);
      if (Number.isFinite(ox) && Number.isFinite(oy) && Number.isFinite(oz)) {
        out.firstPersonBoneOffset = { x: ox, y: oy, z: oz };
      }
    }
    if (Array.isArray(fp.meshAnnotations)) {
      const anns = [];
      for (let i = 0; i < fp.meshAnnotations.length && anns.length < 512; i++) {
        const a = fp.meshAnnotations[i];
        if (!a || typeof a !== 'object') continue;
        if (!isSafeInt(a.mesh) || a.mesh < 0 || a.mesh >= meshCount) continue;
        const flag = typeof a.firstPersonFlag === 'string' ? a.firstPersonFlag : 'Auto';
        anns.push({ mesh: a.mesh, firstPersonFlag: flag });
      }
      out.meshAnnotations = anns;
    }
    if (fp.lookAtTypeName === 'Bone' || fp.lookAtTypeName === 'BlendShape') {
      out.lookAtTypeName = fp.lookAtTypeName;
    }
    const rmKeys = ['lookAtHorizontalInner', 'lookAtHorizontalOuter', 'lookAtVerticalDown', 'lookAtVerticalUp'];
    for (let k = 0; k < rmKeys.length; k++) {
      const rm = sanitizeVrm0RangeMap(fp[rmKeys[k]]);
      if (rm) out[rmKeys[k]] = rm;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function sanitizeVrm0BlendShapeMaster(bsm, meshCount, origMaterials) {
    if (!bsm || typeof bsm !== 'object' || !Array.isArray(bsm.blendShapeGroups)) {
      return { cleanMaster: null, referencedMaterialIndices: [] };
    }
    const matNameToIndex = {};
    const matList = Array.isArray(origMaterials) ? origMaterials : [];
    for (let mi = 0; mi < matList.length; mi++) {
      const m = matList[mi];
      if (m && typeof m.name === 'string' && m.name.length > 0 && matNameToIndex[m.name] === undefined) {
        matNameToIndex[m.name] = mi;
      }
    }

    const referencedSet = {};
    const groups = [];
    for (let gi = 0; gi < bsm.blendShapeGroups.length && groups.length < 128; gi++) {
      const g = bsm.blendShapeGroups[gi];
      if (!g || typeof g !== 'object') continue;
      const rawPreset = typeof g.presetName === 'string' ? g.presetName.trim().toLowerCase() : 'unknown';
      const presetName = VRM0_PRESET_WHITELIST[rawPreset] ? rawPreset : 'unknown';
      const safeName = sanitizeExpressionName(g.name) || presetName;

      const binds = [];
      if (Array.isArray(g.binds)) {
        for (let bi = 0; bi < g.binds.length && binds.length < 256; bi++) {
          const b = g.binds[bi];
          if (!b || typeof b !== 'object') continue;
          if (!isSafeInt(b.mesh) || b.mesh < 0 || b.mesh >= meshCount) continue;
          if (!isSafeInt(b.index) || b.index < 0 || b.index > 4096) continue;
          const w = Number(b.weight);
          if (!Number.isFinite(w)) continue;
          binds.push({ mesh: b.mesh, index: b.index, weight: Math.max(0, Math.min(100, w)) });
        }
      }

      const materialValues = [];
      if (Array.isArray(g.materialValues)) {
        for (let mvi = 0; mvi < g.materialValues.length && materialValues.length < 128; mvi++) {
          const mv = g.materialValues[mvi];
          if (!mv || typeof mv !== 'object') continue;
          if (typeof mv.propertyName !== 'string' || !VRM0_MATERIAL_PROP_WHITELIST[mv.propertyName]) continue;
          const tv = sanitizeFiniteArray(mv.targetValue, 4);
          if (!tv) continue;
          let matIdx = null;
          if (isSafeInt(mv.material) && mv.material >= 0 && mv.material < matList.length) {
            matIdx = mv.material;
          } else if (typeof mv.materialName === 'string' && matNameToIndex[mv.materialName] !== undefined) {
            matIdx = matNameToIndex[mv.materialName];
          }
          if (matIdx === null) continue;
          referencedSet[matIdx] = true;
          materialValues.push({
            material: matIdx,
            materialName: 'm' + matIdx,
            propertyName: mv.propertyName,
            targetValue: tv
          });
        }
      }

      groups.push({
        name: safeName,
        presetName,
        isBinary: Boolean(g.isBinary),
        binds,
        materialValues
      });
    }

    const referencedMaterialIndices = Object.keys(referencedSet).map(Number);
    return {
      cleanMaster: groups.length > 0 ? { blendShapeGroups: groups } : null,
      referencedMaterialIndices
    };
  }

  function stripAndReconstructGlb(input, options) {
    const res = parseAndValidateGlb(input, options);
    if (!res.ok) return res;

    const origBytes = toUint8Array(input).byteLength;
    const origBin = res.parsed.bin;
    const origImageInfos = res.parsed.imageInfos;
    const counter = { removedExtras: 0 };
    const clean = cloneStrippingExtras(res.parsed.json, counter);

    clean.asset = { version: '2.0' };
    delete clean.cameras;

    const nodeCount = Array.isArray(clean.nodes) ? clean.nodes.length : 0;
    const meshCount = Array.isArray(clean.meshes) ? clean.meshes.length : 0;
    const materialCount = Array.isArray(clean.materials) ? clean.materials.length : 0;
    let vrm0RefMaterials = [];

    if (clean.extensions) {
      if (clean.extensions.VRMC_vrm) {
        const v1 = clean.extensions.VRMC_vrm;
        const cleanV1 = {};
        if (typeof v1.specVersion === 'string') cleanV1.specVersion = v1.specVersion;
        if (v1.humanoid) cleanV1.humanoid = v1.humanoid;
        if (v1.firstPerson) cleanV1.firstPerson = v1.firstPerson;
        const cleanExpr1 = sanitizeVrm1Expressions(v1.expressions, nodeCount, materialCount);
        if (cleanExpr1) cleanV1.expressions = cleanExpr1;
        const cleanLookAt1 = sanitizeVrm1LookAt(v1.lookAt);
        if (cleanLookAt1) cleanV1.lookAt = cleanLookAt1;
        clean.extensions.VRMC_vrm = cleanV1;
      }
      if (clean.extensions.VRM) {
        const v0 = clean.extensions.VRM;
        const cleanV0 = {};
        if (typeof v0.specVersion === 'string') cleanV0.specVersion = v0.specVersion;
        if (v0.humanoid) cleanV0.humanoid = v0.humanoid;
        const cleanFp0 = sanitizeVrm0FirstPerson(v0.firstPerson, nodeCount, meshCount);
        if (cleanFp0) cleanV0.firstPerson = cleanFp0;
        const bsmRes = sanitizeVrm0BlendShapeMaster(v0.blendShapeMaster, meshCount, clean.materials);
        if (bsmRes.cleanMaster) cleanV0.blendShapeMaster = bsmRes.cleanMaster;
        vrm0RefMaterials = bsmRes.referencedMaterialIndices;
        if (v0.secondaryAnimation && typeof v0.secondaryAnimation === 'object') {
          const sa = v0.secondaryAnimation;
          const cleanSa = {};
          if (Array.isArray(sa.colliderGroups)) cleanSa.colliderGroups = sa.colliderGroups;
          if (Array.isArray(sa.boneGroups)) {
            for (let bgi = 0; bgi < sa.boneGroups.length; bgi++) {
              if (sa.boneGroups[bgi] && typeof sa.boneGroups[bgi] === 'object') {
                delete sa.boneGroups[bgi].comment;
              }
            }
            cleanSa.boneGroups = sa.boneGroups;
          }
          cleanV0.secondaryAnimation = cleanSa;
        }
        if (Array.isArray(v0.materialProperties)) {
          const origTexCount = Array.isArray(clean.textures) ? clean.textures.length : 0;
          cleanV0.materialProperties = sanitizeVrm0MaterialProperties(v0.materialProperties, origTexCount);
        }
        clean.extensions.VRM = cleanV0;
      }
      if (clean.extensions.VRMC_springBone && typeof clean.extensions.VRMC_springBone === 'object') {
        const sb = clean.extensions.VRMC_springBone;
        const cleanSb = {};
        if (typeof sb.specVersion === 'string') cleanSb.specVersion = sb.specVersion;
        if (Array.isArray(sb.colliders)) cleanSb.colliders = sb.colliders;
        if (Array.isArray(sb.colliderGroups)) {
          for (let cgi = 0; cgi < sb.colliderGroups.length; cgi++) {
            if (sb.colliderGroups[cgi] && typeof sb.colliderGroups[cgi] === 'object') {
              delete sb.colliderGroups[cgi].name;
            }
          }
          cleanSb.colliderGroups = sb.colliderGroups;
        }
        if (Array.isArray(sb.springs)) {
          for (let spi = 0; spi < sb.springs.length; spi++) {
            if (sb.springs[spi] && typeof sb.springs[spi] === 'object') {
              delete sb.springs[spi].name;
            }
          }
          cleanSb.springs = sb.springs;
        }
        clean.extensions.VRMC_springBone = cleanSb;
      }
      if (clean.extensions.KHR_lights_punctual && Array.isArray(clean.extensions.KHR_lights_punctual.lights)) {
        for (let li = 0; li < clean.extensions.KHR_lights_punctual.lights.length; li++) {
          delete clean.extensions.KHR_lights_punctual.lights[li].name;
        }
      }
    }

    const stripNameArrays = [
      'scenes',
      'meshes',
      'materials',
      'textures',
      'images',
      'samplers',
      'skins',
      'animations',
      'accessors',
      'bufferViews',
      'buffers'
    ];
    for (let sni = 0; sni < stripNameArrays.length; sni++) {
      const list = clean[stripNameArrays[sni]];
      if (Array.isArray(list)) {
        for (let j = 0; j < list.length; j++) {
          if (list[j] && typeof list[j] === 'object') delete list[j].name;
        }
      }
    }
    if (vrm0RefMaterials.length > 0 && Array.isArray(clean.materials)) {
      for (let rmi = 0; rmi < vrm0RefMaterials.length; rmi++) {
        const idx = vrm0RefMaterials[rmi];
        if (clean.materials[idx] && typeof clean.materials[idx] === 'object') {
          clean.materials[idx].name = 'm' + idx;
        }
      }
    }
    if (Array.isArray(clean.nodes)) {
      for (let ni = 0; ni < clean.nodes.length; ni++) {
        const safeName = sanitizeBoneName(clean.nodes[ni].name);
        if (safeName) clean.nodes[ni].name = safeName;
        else delete clean.nodes[ni].name;
      }
    }

    const usedAccessors = {};
    const usedTextures = {};
    const usedImages = {};
    const usedSamplers = {};

    (clean.meshes || []).forEach(function (mesh) {
      (mesh.primitives || []).forEach(function (prim) {
        if (prim.indices !== undefined) usedAccessors[prim.indices] = true;
        const ak = Object.keys(prim.attributes || {});
        for (let i = 0; i < ak.length; i++) usedAccessors[prim.attributes[ak[i]]] = true;
        (prim.targets || []).forEach(function (t) {
          const tk = Object.keys(t);
          for (let i = 0; i < tk.length; i++) usedAccessors[t[tk[i]]] = true;
        });
      });
    });
    (clean.skins || []).forEach(function (sk) {
      if (sk.inverseBindMatrices !== undefined) usedAccessors[sk.inverseBindMatrices] = true;
    });
    (clean.animations || []).forEach(function (anim) {
      (anim.samplers || []).forEach(function (smp) {
        usedAccessors[smp.input] = true;
        usedAccessors[smp.output] = true;
      });
    });
    (clean.materials || []).forEach(function (mat) {
      if (mat && mat.extensions && mat.extensions.VRMC_materials_mtoon) {
        mat.extensions.VRMC_materials_mtoon = sanitizeMToonV1Extension(mat.extensions.VRMC_materials_mtoon);
      }
      collectMaterialTextureRefs(mat, function (texInfo) {
        if (isSafeInt(texInfo.index)) usedTextures[texInfo.index] = true;
      });
    });
    if (clean.extensions && clean.extensions.VRM && Array.isArray(clean.extensions.VRM.materialProperties)) {
      const v0Mats = clean.extensions.VRM.materialProperties;
      for (let vmi = 0; vmi < v0Mats.length; vmi++) {
        const tp = v0Mats[vmi] && v0Mats[vmi].textureProperties;
        if (!tp) continue;
        const tKeys = Object.keys(tp);
        for (let tki = 0; tki < tKeys.length; tki++) {
          const idx = tp[tKeys[tki]];
          if (isSafeInt(idx)) usedTextures[idx] = true;
        }
      }
    }

    const origTextures = clean.textures || [];
    Object.keys(usedTextures).forEach(function (k) {
      const tx = origTextures[Number(k)];
      if (tx) {
        if (isSafeInt(tx.source)) usedImages[tx.source] = true;
        if (tx.extensions && tx.extensions.KHR_texture_basisu && isSafeInt(tx.extensions.KHR_texture_basisu.source)) {
          usedImages[tx.extensions.KHR_texture_basisu.source] = true;
        }
        if (tx.extensions && tx.extensions.EXT_texture_webp && isSafeInt(tx.extensions.EXT_texture_webp.source)) {
          usedImages[tx.extensions.EXT_texture_webp.source] = true;
        }
        if (isSafeInt(tx.sampler)) usedSamplers[tx.sampler] = true;
      }
    });

    const origAccessors = clean.accessors || [];
    const newAccessors = [];
    const accMap = {};
    for (let ai = 0; ai < origAccessors.length; ai++) {
      if (usedAccessors[ai]) {
        accMap[ai] = newAccessors.length;
        newAccessors.push(origAccessors[ai]);
      }
    }
    const removedAccessors = origAccessors.length - newAccessors.length;
    if (newAccessors.length > 0) clean.accessors = newAccessors;
    else delete clean.accessors;

    (clean.meshes || []).forEach(function (mesh) {
      (mesh.primitives || []).forEach(function (prim) {
        if (prim.indices !== undefined) prim.indices = accMap[prim.indices];
        const ak = Object.keys(prim.attributes || {});
        for (let i = 0; i < ak.length; i++) prim.attributes[ak[i]] = accMap[prim.attributes[ak[i]]];
        (prim.targets || []).forEach(function (t) {
          const tk = Object.keys(t);
          for (let i = 0; i < tk.length; i++) t[tk[i]] = accMap[t[tk[i]]];
        });
      });
    });
    (clean.skins || []).forEach(function (sk) {
      if (sk.inverseBindMatrices !== undefined) sk.inverseBindMatrices = accMap[sk.inverseBindMatrices];
    });
    (clean.animations || []).forEach(function (anim) {
      (anim.samplers || []).forEach(function (smp) {
        smp.input = accMap[smp.input];
        smp.output = accMap[smp.output];
      });
    });

    const origSamplers = clean.samplers || [];
    const newSamplers = [];
    const smpMap = {};
    for (let spi = 0; spi < origSamplers.length; spi++) {
      if (usedSamplers[spi]) {
        smpMap[spi] = newSamplers.length;
        newSamplers.push(origSamplers[spi]);
      }
    }
    if (newSamplers.length > 0) clean.samplers = newSamplers;
    else delete clean.samplers;

    const origImages = clean.images || [];
    const origBvs = clean.bufferViews || [];
    const newImages = [];
    const strippedImagePayloads = [];
    const imgMap = {};
    let strippedImageBytes = 0;
    for (let ii = 0; ii < origImages.length; ii++) {
      if (!usedImages[ii]) continue;
      const oldBv = origBvs[origImages[ii].bufferView];
      const oldOff = oldBv.byteOffset === undefined ? 0 : oldBv.byteOffset;
      const rawImg = origBin.subarray(oldOff, oldOff + oldBv.byteLength);
      const mime = origImageInfos[ii].mimeType;
      const strippedImg = stripImageMetadata(rawImg, mime);
      strippedImageBytes += Math.max(0, rawImg.byteLength - strippedImg.byteLength);
      imgMap[ii] = newImages.length;
      newImages.push({ mimeType: mime, bufferView: -1 });
      strippedImagePayloads.push(strippedImg);
    }
    const removedImages = origImages.length - newImages.length;

    const newTextures = [];
    const texMap = {};
    for (let txi = 0; txi < origTextures.length; txi++) {
      if (!usedTextures[txi]) continue;
      const tClone = Object.assign({}, origTextures[txi]);
      if (tClone.source !== undefined) tClone.source = imgMap[tClone.source];
      if (tClone.sampler !== undefined) tClone.sampler = smpMap[tClone.sampler];
      if (tClone.extensions && tClone.extensions.KHR_texture_basisu) {
        tClone.extensions = Object.assign({}, tClone.extensions, {
          KHR_texture_basisu: Object.assign({}, tClone.extensions.KHR_texture_basisu, {
            source: imgMap[tClone.extensions.KHR_texture_basisu.source]
          })
        });
      }
      if (tClone.extensions && tClone.extensions.EXT_texture_webp) {
        tClone.extensions = Object.assign({}, tClone.extensions, {
          EXT_texture_webp: Object.assign({}, tClone.extensions.EXT_texture_webp, {
            source: imgMap[tClone.extensions.EXT_texture_webp.source]
          })
        });
      }
      texMap[txi] = newTextures.length;
      newTextures.push(tClone);
    }
    if (newTextures.length > 0) clean.textures = newTextures;
    else delete clean.textures;

    (clean.materials || []).forEach(function (mat) {
      collectMaterialTextureRefs(mat, function (texInfo) {
        texInfo.index = texMap[texInfo.index];
      });
    });
    if (clean.extensions && clean.extensions.VRM && Array.isArray(clean.extensions.VRM.materialProperties)) {
      const v0Mats = clean.extensions.VRM.materialProperties;
      for (let vmi = 0; vmi < v0Mats.length; vmi++) {
        const tp = v0Mats[vmi] && v0Mats[vmi].textureProperties;
        if (!tp) continue;
        const tKeys = Object.keys(tp);
        for (let tki = 0; tki < tKeys.length; tki++) {
          const k = tKeys[tki];
          tp[k] = texMap[tp[k]];
        }
      }
    }

    const newBvs = [];
    const bvMap = {};
    const binParts = [];
    let cursor = 0;
    let fallbackCursor = 0;

    function appendAlignedBytes(slice) {
      const pad = (4 - (cursor % 4)) % 4;
      if (pad > 0) {
        binParts.push(new Uint8Array(pad));
        cursor += pad;
      }
      const startOffset = cursor;
      binParts.push(slice);
      cursor += slice.byteLength;
      return startOffset;
    }

    function appendAligned(slice, target, byteStride) {
      const startOffset = appendAlignedBytes(slice);
      const entry = { buffer: 0, byteOffset: startOffset, byteLength: slice.byteLength };
      if (byteStride !== undefined) entry.byteStride = byteStride;
      if (target !== undefined) entry.target = target;
      const idx = newBvs.length;
      newBvs.push(entry);
      return idx;
    }

    function ensureAccessorBv(oldBvIdx) {
      if (bvMap[oldBvIdx] !== undefined) return bvMap[oldBvIdx];
      const oldBv = origBvs[oldBvIdx];
      const mo = oldBv.extensions && oldBv.extensions.EXT_meshopt_compression;
      if (mo) {
        const moOff = mo.byteOffset === undefined ? 0 : mo.byteOffset;
        const compSlice = origBin.subarray(moOff, moOff + mo.byteLength);
        const compStart = appendAlignedBytes(compSlice);
        const fbPad = (4 - (fallbackCursor % 4)) % 4;
        fallbackCursor += fbPad;
        const fbOff = fallbackCursor;
        fallbackCursor += oldBv.byteLength;
        const moOut = {
          buffer: 0,
          byteOffset: compStart,
          byteLength: mo.byteLength,
          byteStride: mo.byteStride,
          count: mo.count,
          mode: mo.mode
        };
        if (mo.filter !== undefined) moOut.filter = mo.filter;
        const entry = {
          buffer: 1,
          byteOffset: fbOff,
          byteLength: oldBv.byteLength,
          extensions: { EXT_meshopt_compression: moOut }
        };
        if (oldBv.byteStride !== undefined) entry.byteStride = oldBv.byteStride;
        if (oldBv.target !== undefined) entry.target = oldBv.target;
        const newIdx = newBvs.length;
        newBvs.push(entry);
        bvMap[oldBvIdx] = newIdx;
        return newIdx;
      }
      const off = oldBv.byteOffset === undefined ? 0 : oldBv.byteOffset;
      const slice = origBin.subarray(off, off + oldBv.byteLength);
      const newIdx = appendAligned(slice, oldBv.target, oldBv.byteStride);
      bvMap[oldBvIdx] = newIdx;
      return newIdx;
    }

    for (let na = 0; na < newAccessors.length; na++) {
      const a = newAccessors[na];
      if (a.bufferView !== undefined) a.bufferView = ensureAccessorBv(a.bufferView);
      if (a.sparse) {
        a.sparse.indices.bufferView = ensureAccessorBv(a.sparse.indices.bufferView);
        a.sparse.values.bufferView = ensureAccessorBv(a.sparse.values.bufferView);
      }
    }
    (clean.meshes || []).forEach(function (mesh) {
      (mesh.primitives || []).forEach(function (prim) {
        if (prim.extensions && prim.extensions.KHR_draco_mesh_compression) {
          const draco = prim.extensions.KHR_draco_mesh_compression;
          draco.bufferView = ensureAccessorBv(draco.bufferView);
        }
      });
    });
    for (let ni2 = 0; ni2 < newImages.length; ni2++) {
      newImages[ni2].bufferView = appendAligned(strippedImagePayloads[ni2], undefined, undefined);
    }

    if (newImages.length > 0) clean.images = newImages;
    else delete clean.images;

    const removedBufferViews = origBvs.length - newBvs.length;
    if (newBvs.length > 0) {
      clean.bufferViews = newBvs;
      const tailPad = (4 - (cursor % 4)) % 4;
      if (tailPad > 0) {
        binParts.push(new Uint8Array(tailPad));
        cursor += tailPad;
      }
      if (fallbackCursor > 0) {
        clean.buffers = [
          { byteLength: cursor },
          { byteLength: fallbackCursor, extensions: { EXT_meshopt_compression: { fallback: true } } }
        ];
      } else {
        clean.buffers = [{ byteLength: cursor }];
      }
    } else {
      delete clean.bufferViews;
      delete clean.buffers;
    }

    const remainingExtSet = {};
    collectUsedExtensions(clean, remainingExtSet);
    const remExts = Object.keys(remainingExtSet);
    if (remExts.length > 0) {
      clean.extensionsUsed = remExts;
      const prevReq = Array.isArray(clean.extensionsRequired) ? clean.extensionsRequired : [];
      const nextReq = prevReq.filter(function (e) {
        return !!remainingExtSet[e];
      });
      if (nextReq.length > 0) clean.extensionsRequired = nextReq;
      else delete clean.extensionsRequired;
    } else {
      delete clean.extensionsUsed;
      delete clean.extensionsRequired;
    }

    const jsonRaw = new TextEncoder().encode(JSON.stringify(clean));
    const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
    const jsonChunkLen = jsonRaw.byteLength + jsonPad;
    const hasBin = cursor > 0;
    const totalLen = 12 + 8 + jsonChunkLen + (hasBin ? 8 + cursor : 0);

    const out = new Uint8Array(totalLen);
    const outDv = new DataView(out.buffer);
    outDv.setUint32(0, GLB_MAGIC, true);
    outDv.setUint32(4, GLB_VERSION, true);
    outDv.setUint32(8, totalLen, true);
    outDv.setUint32(12, jsonChunkLen, true);
    outDv.setUint32(16, CHUNK_JSON, true);
    out.set(jsonRaw, 20);
    for (let jp = 0; jp < jsonPad; jp++) out[20 + jsonRaw.byteLength + jp] = 0x20;

    if (hasBin) {
      const binHdr = 20 + jsonChunkLen;
      outDv.setUint32(binHdr, cursor, true);
      outDv.setUint32(binHdr + 4, CHUNK_BIN, true);
      let binOff = binHdr + 8;
      for (let bp = 0; bp < binParts.length; bp++) {
        out.set(binParts[bp], binOff);
        binOff += binParts[bp].byteLength;
      }
    }

    const verify = parseAndValidateGlb(out, options);
    if (!verify.ok) {
      return { ok: false, code: 'RECONSTRUCT_FAILED', reason: 'Reconstructed GLB failed validation: ' + verify.reason };
    }

    return {
      ok: true,
      bytes: out,
      stats: verify.stats,
      stripped: {
        bytesSaved: Math.max(0, origBytes - out.byteLength),
        removedImages,
        removedBufferViews,
        removedAccessors,
        removedExtras: counter.removedExtras,
        strippedImageBytes
      }
    };
  }

  const LOCAL_DB_NAME = 'aw-avatar-local-v1';
  const LOCAL_STORE_NAME = 'avatars';
  const LOCAL_LEGACY_KEY = 'active';
  const LOCAL_LIST_KEY = 'list';
  const LOCAL_BIN_PREFIX = 'bin:';
  const MAX_AVATAR_NAME_LENGTH = 48;
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;

  function sanitizeAvatarName(raw) {
    if (typeof raw !== 'string') return null;
    const base = raw.replace(/^.*[\\/]/, '');
    const cleaned = base.replace(CONTROL_CHARS_RE, '').trim();
    if (!cleaned) return null;
    return cleaned.slice(0, MAX_AVATAR_NAME_LENGTH);
  }

  function sanitizeAvatarStats(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    const keys = ['triangles', 'vertices', 'textures', 'texturePixels', 'meshes', 'materials', 'joints'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = raw[k];
      if (typeof v === 'number' && isFinite(v) && v >= 0 && Math.floor(v) === v) {
        out[k] = v;
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  function isQuotaError(err) {
    return Boolean(err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014));
  }

  function readLocalPeerLimit(storage) {
    try {
      const st = storage || global.localStorage || null;
      if (!st || typeof st.getItem !== 'function') return DEFAULT_MAX_PEER_AVATAR_BYTES;
      const raw = st.getItem(LOCAL_PEER_LIMIT_KEY);
      if (raw === null || raw === '') return DEFAULT_MAX_PEER_AVATAR_BYTES;
      const parsed = Number(raw);
      const clean = sanitizePeerLimitBytes(parsed);
      return clean !== null ? clean : DEFAULT_MAX_PEER_AVATAR_BYTES;
    } catch (_err) {
      return DEFAULT_MAX_PEER_AVATAR_BYTES;
    }
  }

  function writeLocalPeerLimit(limitBytes, storage) {
    try {
      const st = storage || global.localStorage || null;
      if (!st || typeof st.setItem !== 'function') return;
      st.setItem(LOCAL_PEER_LIMIT_KEY, String(limitBytes));
    } catch (_err) {}
  }

  function createLocalAvatarStore(options) {
    const opts = options || {};
    const dbName = opts.dbName || LOCAL_DB_NAME;
    const storeName = opts.storeName || LOCAL_STORE_NAME;
    const allowLocalhost = Boolean(opts.allowLocalhost);
    const idb =
      opts.indexedDB !== undefined ? opts.indexedDB : typeof global.indexedDB !== 'undefined' ? global.indexedDB : null;

    let dbPromise = null;
    let memoryList = [];

    function openDb() {
      if (!idb || typeof idb.open !== 'function') {
        return Promise.reject(new Error('IndexedDB unavailable'));
      }
      if (!dbPromise) {
        dbPromise = new Promise(function (resolve, reject) {
          let req;
          try {
            req = idb.open(dbName, 1);
          } catch (err) {
            dbPromise = null;
            reject(err);
            return;
          }
          req.onupgradeneeded = function () {
            const db = req.result;
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName);
            }
          };
          req.onsuccess = function () {
            resolve(req.result);
          };
          req.onerror = function () {
            dbPromise = null;
            reject(req.error || new Error('Failed to open local avatar store'));
          };
        });
      }
      return dbPromise;
    }

    function runTx(mode, fn) {
      return openDb().then(function (db) {
        return new Promise(function (resolve, reject) {
          let tx;
          let req;
          try {
            tx = db.transaction(storeName, mode);
            const store = tx.objectStore(storeName);
            req = fn(store);
          } catch (err) {
            reject(err);
            return;
          }
          let result;
          if (req && typeof req === 'object') {
            req.onsuccess = function () {
              result = req.result;
            };
            req.onerror = function () {
              reject(req.error || new Error('IndexedDB request failed'));
            };
          }
          tx.oncomplete = function () {
            resolve(result);
          };
          tx.onerror = function () {
            reject(tx.error || new Error('IndexedDB transaction failed'));
          };
          tx.onabort = function () {
            reject(tx.error || new Error('IndexedDB transaction aborted'));
          };
        });
      });
    }

    function normalizeRecord(rec) {
      if (!rec || typeof rec !== 'object') return null;
      if (typeof rec.sha256 !== 'string' || !HEX_SHA256_RE.test(rec.sha256)) return null;
      if (rec.url !== undefined && rec.url !== null) {
        const urlCheck = validatePublicAvatarUrl(rec.url, { allowLocalhost, allowSameOriginLoopback: true });
        if (!urlCheck.ok) return null;
        if (typeof rec.bytes !== 'number' || !Number.isSafeInteger(rec.bytes) || rec.bytes < 20) return null;
        const out = {
          sha256: rec.sha256,
          bytes: rec.bytes,
          name: sanitizeAvatarName(rec.name) || 'Custom avatar',
          updatedAt: typeof rec.updatedAt === 'string' && rec.updatedAt ? rec.updatedAt : new Date().toISOString(),
          url: urlCheck.url
        };
        const stats = sanitizeAvatarStats(rec.stats);
        if (stats) out.stats = stats;
        return out;
      }
      const view = toUint8Array(rec.data);
      if (!view || view.byteLength === 0) return null;
      const copy = new Uint8Array(view.byteLength);
      copy.set(view);
      const out = {
        data: copy,
        sha256: rec.sha256,
        bytes: copy.byteLength,
        name: sanitizeAvatarName(rec.name) || 'Custom avatar',
        updatedAt: typeof rec.updatedAt === 'string' && rec.updatedAt ? rec.updatedAt : new Date().toISOString()
      };
      const stats = sanitizeAvatarStats(rec.stats);
      if (stats) out.stats = stats;
      return out;
    }

    function cloneMemoryList() {
      return memoryList
        .map(function (item) {
          return normalizeRecord(item);
        })
        .filter(Boolean);
    }

    function getList() {
      if (!idb) {
        return Promise.resolve(cloneMemoryList());
      }
      return runTx('readonly', function (store) {
        return store.get(LOCAL_LIST_KEY);
      })
        .then(function (listRec) {
          if (listRec && Array.isArray(listRec.order)) {
            const order = listRec.order.filter(function (h) {
              return typeof h === 'string' && HEX_SHA256_RE.test(h);
            });
            return Promise.all(
              order.map(function (h) {
                return runTx('readonly', function (store) {
                  return store.get(LOCAL_BIN_PREFIX + h);
                })
                  .then(function (rec) {
                    return normalizeRecord(rec);
                  })
                  .catch(function () {
                    return null;
                  });
              })
            ).then(function (items) {
              const valid = items.filter(Boolean);
              memoryList = valid;
              return valid;
            });
          }
          return runTx('readonly', function (store) {
            return store.get(LOCAL_LEGACY_KEY);
          }).then(function (legacy) {
            const clean = normalizeRecord(legacy);
            if (clean) {
              memoryList = [clean];
              return [clean];
            }
            return cloneMemoryList();
          });
        })
        .catch(function () {
          return cloneMemoryList();
        });
    }

    function saveList(items) {
      const cleanList = [];
      const seen = Object.create(null);
      for (let i = 0; i < (items || []).length && cleanList.length < MAX_AVATAR_LIST; i++) {
        const clean = normalizeRecord(items[i]);
        if (!clean || seen[clean.sha256]) continue;
        seen[clean.sha256] = true;
        cleanList.push(clean);
      }
      memoryList = cleanList;
      if (!idb) {
        return Promise.resolve({
          persisted: false,
          fallback: 'memory',
          reason: 'Local storage unavailable; avatars kept for this session only.'
        });
      }
      const keepKeys = new Set([LOCAL_LIST_KEY]);
      const order = [];
      for (let i = 0; i < cleanList.length; i++) {
        order.push(cleanList[i].sha256);
        keepKeys.add(LOCAL_BIN_PREFIX + cleanList[i].sha256);
      }
      return runTx('readonly', function (store) {
        return store.getAllKeys();
      })
        .catch(function () {
          return [];
        })
        .then(function (existingKeys) {
          const toDelete = Array.isArray(existingKeys)
            ? existingKeys.filter(function (k) {
                return !keepKeys.has(k);
              })
            : [];
          return runTx('readwrite', function (store) {
            for (let i = 0; i < cleanList.length; i++) {
              const item = cleanList[i];
              store.put(item, LOCAL_BIN_PREFIX + item.sha256);
            }
            store.put({ order }, LOCAL_LIST_KEY);
            for (let d = 0; d < toDelete.length; d++) {
              store.delete(toDelete[d]);
            }
            return null;
          });
        })
        .then(function () {
          return { persisted: true };
        })
        .catch(function (err) {
          return {
            persisted: false,
            fallback: 'memory',
            reason: isQuotaError(err)
              ? 'Browser storage is full; avatars kept for this session only.'
              : 'Could not persist avatars; kept for this session only.'
          };
        });
    }

    function clear() {
      memoryList = [];
      if (!idb) return Promise.resolve();
      return runTx('readwrite', function (store) {
        return store.clear();
      }).catch(function () {});
    }

    return {
      getList,
      saveList,
      clear,
      get: function () {
        return getList().then(function (list) {
          return list.length > 0 ? list[0] : null;
        });
      },
      set: function (rec) {
        return saveList(rec ? [rec] : []);
      },
      delete: clear
    };
  }

  function createSharingController(options) {
    const opts = options || {};
    const chunkSize =
      isSafeInt(opts.chunkSize) && opts.chunkSize >= 512 && opts.chunkSize <= 10240
        ? opts.chunkSize
        : DEFAULT_CHUNK_BYTES;
    const chunkIntervalMs =
      typeof opts.chunkIntervalMs === 'number' && opts.chunkIntervalMs >= 0 ? opts.chunkIntervalMs : 10;
    const maxBackpressureRetries = typeof opts.maxBackpressureRetries === 'number' ? opts.maxBackpressureRetries : 120;
    const maxConcurrentOutgoing = typeof opts.maxConcurrentOutgoing === 'number' ? opts.maxConcurrentOutgoing : 2;
    const maxConcurrentIncoming = typeof opts.maxConcurrentIncoming === 'number' ? opts.maxConcurrentIncoming : 3;
    const transferTimeoutMs = typeof opts.transferTimeoutMs === 'number' ? opts.transferTimeoutMs : 30000;
    const controlWindowMs = typeof opts.controlWindowMs === 'number' ? opts.controlWindowMs : 10000;
    const maxControlPerWindow = typeof opts.maxControlPerWindow === 'number' ? opts.maxControlPerWindow : 24;
    const maxReqRetries = typeof opts.maxReqRetries === 'number' ? opts.maxReqRetries : 3;
    const reqRetryDelayMs = typeof opts.reqRetryDelayMs === 'number' ? opts.reqRetryDelayMs : 500;
    const allowLocalhost = Boolean(opts.allowLocalhost);

    const urlApi = opts.URL || global.URL;
    const BlobCtor = opts.Blob || global.Blob;
    const fetchImpl = opts.fetch || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    const AbortControllerCtor = opts.AbortController || global.AbortController || null;
    const nowFn =
      opts.now ||
      function () {
        return Date.now();
      };
    const setTimer =
      opts.setTimeout ||
      function (fn, ms) {
        return global.setTimeout(fn, ms);
      };
    const clearTimer =
      opts.clearTimeout ||
      function (id) {
        global.clearTimeout(id);
      };

    const getRoom =
      opts.getRoom ||
      function () {
        return global.AWorldsRoom || null;
      };
    const getClient =
      opts.getClient ||
      function () {
        return global.AWorldsClient || null;
      };
    const localStore = opts.localStore || createLocalAvatarStore({ indexedDB: opts.indexedDB, allowLocalhost });
    const applyLocalAvatar = opts.applyLocalAvatar || function () {};
    const setLocalAvatarOverride = opts.setLocalAvatarOverride || function () {};
    const applyRemoteAvatar = opts.applyRemoteAvatar || function () {};
    const openFileChooserImpl = opts.openFileChooser || function () {};
    const emitEvent = opts.emitEvent || function () {};
    const onStateChange = opts.onStateChange || function () {};

    let maxPeerAvatarBytes =
      opts.maxPeerAvatarBytes !== undefined
        ? (sanitizePeerLimitBytes(opts.maxPeerAvatarBytes) ?? DEFAULT_MAX_PEER_AVATAR_BYTES)
        : readLocalPeerLimit(opts.localStorage);

    let localAvatars = [];
    let ephemeralAvatar = null;
    let localAvatarSource = 'local';
    let localPrimarySha = null;
    let localBlobUrl = null;
    let localGen = 0;
    let syncGen = 0;
    let primaryHydrateGen = 0;
    const activeProcessingOps = new Set();
    let isProcessing = false;
    let lastError = '';
    let storageNotice = '';
    let localRestoreAttempted = false;
    let destroyed = false;

    const urlBytesCache = new Map();
    const urlToHashCache = new Map();

    const peerAnnouncements = new Map();
    const peerFailedHashes = new Map();
    const peerSkippedByLimit = new Set();
    const peerLoaded = new Map();
    const incomingTransfers = new Map();
    let incomingQueue = [];
    const reqRetryTimers = new Map();
    const outgoingTransfers = new Map();
    let outgoingQueue = [];
    const controlRate = new Map();
    const peerGen = new Map();

    function bumpPeerGen(peerId) {
      const next = (peerGen.get(peerId) || 0) + 1;
      peerGen.set(peerId, next);
      return next;
    }

    function currentPeerGen(peerId) {
      return peerGen.get(peerId) || 0;
    }

    function notify() {
      if (!destroyed) onStateChange();
    }

    function beginProcessing() {
      const token = {};
      activeProcessingOps.add(token);
      isProcessing = true;
      notify();
      return token;
    }

    function endProcessing(token) {
      if (!activeProcessingOps.delete(token)) return;
      isProcessing = activeProcessingOps.size > 0;
      notify();
    }

    function runProcessingOp(fn) {
      const token = beginProcessing();
      let promise;
      try {
        promise = Promise.resolve(fn());
      } catch (err) {
        endProcessing(token);
        return Promise.reject(err);
      }
      return promise.then(
        function (val) {
          endProcessing(token);
          return val;
        },
        function (err) {
          endProcessing(token);
          throw err;
        }
      );
    }

    function revokeBlobUrl(blobUrl) {
      if (blobUrl && urlApi && typeof urlApi.revokeObjectURL === 'function') {
        try {
          urlApi.revokeObjectURL(blobUrl);
        } catch (_e) {}
      }
    }

    function createBlobUrl(bytes) {
      if (!BlobCtor || !urlApi || typeof urlApi.createObjectURL !== 'function') {
        throw new Error('Blob/URL API unavailable');
      }
      const blob = new BlobCtor([bytes], { type: 'model/gltf-binary' });
      return urlApi.createObjectURL(blob);
    }

    function revokeLocalBlobUrl() {
      if (localBlobUrl) {
        const old = localBlobUrl;
        localBlobUrl = null;
        localPrimarySha = null;
        revokeBlobUrl(old);
      }
    }

    function isClientTrusted() {
      const client = getClient();
      if (!client || typeof client.getState !== 'function') return false;
      const st = client.getState();
      return Boolean(st && st.trusted);
    }

    function isKnownUnblockedPeer(peerId) {
      if (!peerId || typeof peerId !== 'string') return false;
      const room = getRoom();
      if (!room) return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      if (typeof room.peers === 'function') {
        const list = room.peers();
        if (Array.isArray(list) && list.indexOf(peerId) === -1) return false;
      }
      return true;
    }

    function safeSend(peerId, payload) {
      const room = getRoom();
      if (!room || typeof room.send !== 'function') return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      try {
        const encoded = JSON.stringify(payload);
        if (encoded.length > MAX_WIRE_JSON_BYTES) return false;
        return !!room.send(peerId, 'avatar', payload);
      } catch (_e) {
        return false;
      }
    }

    function allowControlMessage(peerId) {
      const t = nowFn();
      let arr = controlRate.get(peerId);
      if (!arr) {
        arr = [];
        controlRate.set(peerId, arr);
      }
      while (arr.length > 0 && t - arr[0] > controlWindowMs) arr.shift();
      if (arr.length >= maxControlPerWindow) return false;
      arr.push(t);
      return true;
    }

    function totalIncomingBufferedBytes() {
      let sum = 0;
      incomingTransfers.forEach(function (tr) {
        sum += tr.totalBytes;
      });
      return sum;
    }

    function effectiveIncomingMemoryCap() {
      if (maxPeerAvatarBytes === -1) return 256 * 1024 * 1024;
      return Math.max(64 * 1024 * 1024, maxPeerAvatarBytes * 2);
    }

    function clearReqRetry(peerId) {
      const timer = reqRetryTimers.get(peerId);
      if (timer) {
        clearTimer(timer);
        reqRetryTimers.delete(peerId);
      }
    }

    function removeIncomingQueued(peerId) {
      incomingQueue = incomingQueue.filter(function (entry) {
        return entry.peerId !== peerId;
      });
    }

    function cancelIncoming(peerId) {
      bumpPeerGen(peerId);
      clearReqRetry(peerId);
      removeIncomingQueued(peerId);
      const tr = incomingTransfers.get(peerId);
      if (tr) {
        if (tr.timer) clearTimer(tr.timer);
        if (tr.abortController) {
          try {
            tr.abortController.abort();
          } catch (_e) {}
        }
        incomingTransfers.delete(peerId);
      }
    }

    function cancelOutgoing(peerId) {
      const out = outgoingTransfers.get(peerId);
      if (out) {
        if (out.timer) clearTimer(out.timer);
        outgoingTransfers.delete(peerId);
      }
      outgoingQueue = outgoingQueue.filter(function (q) {
        return q.peerId !== peerId;
      });
      pumpOutgoingQueue();
    }

    function cancelAllOutgoing() {
      outgoingTransfers.forEach(function (out) {
        if (out.timer) clearTimer(out.timer);
      });
      outgoingTransfers.clear();
      outgoingQueue = [];
    }

    function findLocalAvatarByHash(sha256) {
      if (ephemeralAvatar && ephemeralAvatar.sha256 === sha256) return ephemeralAvatar;
      for (let i = 0; i < localAvatars.length; i++) {
        if (localAvatars[i].sha256 === sha256) return localAvatars[i];
      }
      return null;
    }

    function activeWornAvatar() {
      return ephemeralAvatar || (localAvatars.length > 0 ? localAvatars[0] : null);
    }

    function cacheUrlBytes(sha256, url, rawBytes, renderBytes, stats) {
      if (!sha256 || !rawBytes || !renderBytes) return;
      if (urlBytesCache.size >= MAX_AVATAR_LIST && !urlBytesCache.has(sha256)) {
        const oldest = urlBytesCache.keys().next().value;
        if (oldest !== undefined) urlBytesCache.delete(oldest);
      }
      urlBytesCache.set(sha256, {
        rawBytes,
        renderBytes,
        stats: stats || null,
        url: url || null
      });
      if (url) {
        urlToHashCache.set(url, sha256);
      }
    }

    function getLocalBaseUrl() {
      try {
        if (global && global.location && typeof global.location.href === 'string') {
          return global.location.href;
        }
      } catch (_err) {}
      return '';
    }

    function localUrlValidationOptions(warn, customBaseUrl) {
      const base = typeof customBaseUrl === 'string' && customBaseUrl.trim() ? customBaseUrl.trim() : getLocalBaseUrl();
      return {
        allowLocalhost,
        allowSameOriginLoopback: true,
        baseUrl: base,
        warnOnLoopbackReject: Boolean(warn)
      };
    }

    function fetchHostedAvatarBytes(url, fetchOpts) {
      const fOpts = fetchOpts || {};
      const urlCheck = validatePublicAvatarUrl(url, fOpts.urlValidation || { allowLocalhost });
      if (!urlCheck.ok) {
        return Promise.resolve({ ok: false, code: 'INVALID_URL', reason: urlCheck.error });
      }
      if (!fetchImpl) {
        return Promise.resolve({ ok: false, code: 'FETCH_UNAVAILABLE', reason: 'Fetch API unavailable.' });
      }
      const expectedBytes =
        typeof fOpts.expectedBytes === 'number' && isFinite(fOpts.expectedBytes) && fOpts.expectedBytes >= 20
          ? fOpts.expectedBytes
          : null;
      const maxBytes =
        typeof fOpts.maxBytes === 'number' && isFinite(fOpts.maxBytes) && fOpts.maxBytes >= 0
          ? fOpts.maxBytes
          : Infinity;
      if (expectedBytes !== null && expectedBytes > maxBytes) {
        return Promise.resolve({ ok: false, code: 'LIMIT_BYTES', reason: 'Avatar exceeds max avatar size.' });
      }
      const byteCap = expectedBytes !== null ? Math.min(expectedBytes, maxBytes) : maxBytes;
      const timeout = typeof fOpts.timeoutMs === 'number' && fOpts.timeoutMs > 0 ? fOpts.timeoutMs : transferTimeoutMs;
      const ac = AbortControllerCtor ? new AbortControllerCtor() : null;
      let timedOut = false;
      let externalAborted = false;
      const extSignal = fOpts.signal || null;
      function onExternalAbort() {
        externalAborted = true;
        if (ac) {
          try {
            ac.abort();
          } catch (_e) {}
        }
      }
      if (extSignal) {
        if (extSignal.aborted) {
          return Promise.resolve({ ok: false, code: 'ABORTED', reason: 'Aborted.' });
        }
        if (typeof extSignal.addEventListener === 'function') {
          extSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      const timer = setTimer(function () {
        timedOut = true;
        if (ac) {
          try {
            ac.abort();
          } catch (_e) {}
        }
      }, timeout);

      function cleanup() {
        clearTimer(timer);
        if (extSignal && typeof extSignal.removeEventListener === 'function') {
          extSignal.removeEventListener('abort', onExternalAbort);
        }
      }

      const init = {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer'
      };
      if (ac) init.signal = ac.signal;

      const awAvatar = global && global.AWorldsAvatar ? global.AWorldsAvatar : null;
      const cachedAb =
        !fOpts.forceReload && awAvatar && typeof awAvatar.getCachedBuffer === 'function'
          ? awAvatar.getCachedBuffer(urlCheck.url)
          : null;
      const useCached = Boolean(
        cachedAb &&
        cachedAb.byteLength >= 20 &&
        cachedAb.byteLength <= byteCap &&
        (expectedBytes === null || cachedAb.byteLength === expectedBytes)
      );

      function fetchFromNetwork() {
        return Promise.resolve()
          .then(function () {
            return fetchImpl(urlCheck.url, init);
          })
          .then(function (response) {
            if (!response || !response.ok) {
              const statusCode = response && typeof response.status === 'number' ? response.status : 0;
              return { ok: false, code: 'FETCH_HTTP', reason: 'Could not download avatar (HTTP ' + statusCode + ').' };
            }
            const clHeader =
              response.headers && typeof response.headers.get === 'function'
                ? response.headers.get('content-length')
                : null;
            if (clHeader !== null && clHeader !== '') {
              const cl = Number(clHeader);
              if (isFinite(cl) && cl > byteCap) {
                if (ac) {
                  try {
                    ac.abort();
                  } catch (_e) {}
                }
                return { ok: false, code: 'LIMIT_BYTES', reason: 'Avatar exceeds byte limit.' };
              }
            }
            if (response.body && typeof response.body.getReader === 'function') {
              const reader = response.body.getReader();
              const parts = [];
              let total = 0;
              function readLoop() {
                return reader.read().then(function (step) {
                  if (!step || step.done) {
                    const merged = new Uint8Array(total);
                    let off = 0;
                    for (let pi = 0; pi < parts.length; pi++) {
                      merged.set(parts[pi], off);
                      off += parts[pi].byteLength;
                    }
                    return { ok: true, bytes: merged, fromCache: false };
                  }
                  const chunk = toUint8Array(step.value);
                  if (chunk && chunk.byteLength > 0) {
                    total += chunk.byteLength;
                    if (total > byteCap) {
                      try {
                        reader.cancel();
                      } catch (_e) {}
                      if (ac) {
                        try {
                          ac.abort();
                        } catch (_e2) {}
                      }
                      return {
                        ok: false,
                        code: 'LIMIT_BYTES',
                        reason: 'Avatar exceeded byte limit while downloading.'
                      };
                    }
                    parts.push(chunk);
                  }
                  return readLoop();
                });
              }
              return readLoop();
            }
            return response.arrayBuffer().then(function (ab) {
              const buf = new Uint8Array(ab);
              if (buf.byteLength > byteCap) {
                return { ok: false, code: 'LIMIT_BYTES', reason: 'Avatar exceeds byte limit.' };
              }
              return { ok: true, bytes: buf, fromCache: false };
            });
          });
      }

      function validateReadRes(readRes) {
        if (!readRes || !readRes.ok) return readRes || { ok: false, code: 'FETCH_FAILED', reason: 'Download failed.' };
        const bytes = readRes.bytes;
        if (bytes.byteLength < 20) {
          return { ok: false, code: 'MALFORMED', reason: 'Downloaded avatar is too small.' };
        }
        if (expectedBytes !== null && bytes.byteLength !== expectedBytes) {
          return { ok: false, code: 'SIZE_MISMATCH', reason: 'Avatar byte length mismatch.' };
        }
        function storeInAvatarCache() {
          if (!readRes.fromCache && awAvatar && typeof awAvatar.setCachedBuffer === 'function') {
            try {
              const ab =
                bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
                  ? bytes.buffer
                  : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
              awAvatar.setCachedBuffer(urlCheck.url, ab);
            } catch (_e) {}
          }
        }
        if (typeof fOpts.expectedSha256 === 'string') {
          return sha256Hex(bytes).then(function (actualHash) {
            if (actualHash !== fOpts.expectedSha256) {
              if (readRes.fromCache) {
                return fetchFromNetwork().then(validateReadRes);
              }
              return { ok: false, code: 'HASH_MISMATCH', reason: 'SHA-256 content hash mismatch.' };
            }
            storeInAvatarCache();
            return { ok: true, bytes, sha256: actualHash, url: urlCheck.url };
          });
        }
        storeInAvatarCache();
        return { ok: true, bytes, url: urlCheck.url };
      }

      const initialRead = useCached
        ? Promise.resolve({ ok: true, bytes: new Uint8Array(cachedAb), fromCache: true })
        : fetchFromNetwork();

      return initialRead
        .then(validateReadRes)
        .catch(function (err) {
          if (externalAborted) {
            return { ok: false, code: 'ABORTED', reason: 'Aborted.' };
          }
          if (timedOut) {
            return { ok: false, code: 'TIMEOUT', reason: 'Timed out downloading avatar.' };
          }
          return {
            ok: false,
            code: 'FETCH_FAILED',
            reason: err && err.message ? err.message : 'Could not download avatar.'
          };
        })
        .finally(cleanup);
    }

    function resetPeerAvatar(peerId, keepAnnouncement) {
      cancelIncoming(peerId);
      if (!keepAnnouncement) {
        peerAnnouncements.delete(peerId);
        peerFailedHashes.delete(peerId);
        peerSkippedByLimit.delete(peerId);
      }
      const loaded = peerLoaded.get(peerId);
      if (loaded) {
        revokeBlobUrl(loaded.blobUrl);
        peerLoaded.delete(peerId);
      }
      applyRemoteAvatar(peerId, '');
      pumpIncomingQueue();
      notify();
    }

    function buildLocalWireMessage() {
      const ordered = [];
      const seen = Object.create(null);
      if (ephemeralAvatar && ephemeralAvatar.sha256) {
        ordered.push(ephemeralAvatar);
        seen[ephemeralAvatar.sha256] = true;
      }
      for (let i = 0; i < localAvatars.length && ordered.length < MAX_AVATAR_LIST; i++) {
        const a = localAvatars[i];
        if (!a || !a.sha256 || seen[a.sha256]) continue;
        seen[a.sha256] = true;
        ordered.push(a);
      }
      const shareable = [];
      for (let j = 0; j < ordered.length; j++) {
        const a = ordered[j];
        if (a.bytes) {
          const item = {
            sha256: a.sha256,
            bytes: a.size,
            chunks: a.totalChunks,
            chunkSize: a.chunkSize
          };
          if (a.url) item.url = a.url;
          shareable.push(item);
        } else if (a.url) {
          shareable.push({
            sha256: a.sha256,
            bytes: a.size,
            chunks: 0,
            chunkSize: a.chunkSize,
            url: a.url
          });
        }
      }
      if (shareable.length > 0) {
        return {
          v: WIRE_VERSION,
          t: 'avatars',
          list: shareable
        };
      }
      return { v: WIRE_VERSION, t: 'guest' };
    }

    function announceToPeer(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) return false;
      return safeSend(peerId, buildLocalWireMessage());
    }

    function broadcastLocalState() {
      const room = getRoom();
      if (!room || typeof room.peers !== 'function') return;
      const msg = buildLocalWireMessage();
      const peers = room.peers();
      if (!Array.isArray(peers)) return;
      for (let i = 0; i < peers.length; i++) {
        if (typeof room.isBlocked === 'function' && room.isBlocked(peers[i])) continue;
        safeSend(peers[i], msg);
      }
    }

    function listSignature(list) {
      let s = '';
      for (let i = 0; i < list.length; i++) {
        s += list[i].sha256 + ':' + (list[i].bytes ? '1' : '0') + ':' + (list[i].url || '') + ';';
      }
      return s;
    }

    function entryToPublicMeta(a) {
      if (!a) return null;
      const out = {
        sha256: a.sha256,
        bytes: a.size,
        name: a.name,
        stats: a.stats,
        updatedAt: a.updatedAt,
        source: a.source
      };
      if (a.url) out.url = a.url;
      return out;
    }

    function emitLocalAvatarChange() {
      const active = activeWornAvatar();
      emitEvent('aw-avatar-local-change', {
        avatar: entryToPublicMeta(active),
        avatars: localAvatars.map(entryToPublicMeta)
      });
    }

    function makeLocalEntry(record, source) {
      const data = record.data || null;
      const renderData = record.renderData || data || null;
      const byteLen = data ? data.byteLength : record.bytes;
      let cleanUrl = null;
      if (record.url !== undefined && record.url !== null) {
        const uCheck = validatePublicAvatarUrl(record.url, localUrlValidationOptions(false));
        if (uCheck.ok) cleanUrl = uCheck.url;
      }
      return {
        bytes: data,
        renderBytes: renderData,
        size: byteLen,
        sha256: record.sha256,
        name: sanitizeAvatarName(record.name) || 'Custom avatar',
        stats: sanitizeAvatarStats(record.stats),
        updatedAt: record.updatedAt || new Date().toISOString(),
        totalChunks: data ? Math.max(1, Math.ceil(byteLen / chunkSize)) : 0,
        chunkSize,
        url: cleanUrl,
        source
      };
    }

    function entryToRecord(a) {
      const rec = {
        data: a.bytes,
        renderData: a.renderBytes,
        sha256: a.sha256,
        bytes: a.size,
        name: a.name,
        stats: a.stats,
        updatedAt: a.updatedAt
      };
      if (a.url) rec.url = a.url;
      return rec;
    }

    function applyLocalBlobBytes(sha256, renderBytes) {
      if (!renderBytes) return;
      if (localPrimarySha === sha256 && localBlobUrl) return;
      const nextUrl = createBlobUrl(renderBytes);
      const prevUrl = localBlobUrl;
      localBlobUrl = nextUrl;
      localPrimarySha = sha256;
      applyLocalAvatar(nextUrl);
      revokeBlobUrl(prevUrl);
    }

    function hydratePrimaryUrlAvatar(entry) {
      if (!entry || !entry.url || destroyed) return;
      const cached = urlBytesCache.get(entry.sha256);
      if (cached && cached.rawBytes && cached.renderBytes) {
        entry.bytes = cached.rawBytes;
        entry.renderBytes = cached.renderBytes;
        entry.totalChunks = Math.max(1, Math.ceil(cached.rawBytes.byteLength / chunkSize));
        if (!entry.stats && cached.stats) entry.stats = cached.stats;
        applyLocalBlobBytes(entry.sha256, cached.renderBytes);
        broadcastLocalState();
        notify();
        return;
      }
      const hGen = ++primaryHydrateGen;
      const targetSha = entry.sha256;
      const targetUrl = entry.url;
      const targetSize = entry.size;
      fetchHostedAvatarBytes(targetUrl, {
        expectedBytes: targetSize,
        expectedSha256: targetSha,
        timeoutMs: transferTimeoutMs,
        urlValidation: localUrlValidationOptions(false)
      })
        .then(function (fRes) {
          if (destroyed || hGen !== primaryHydrateGen) return;
          if (!fRes || !fRes.ok) return;
          const sRes = stripAndReconstructGlb(fRes.bytes);
          if (!sRes.ok) return;
          const cleanStats = sanitizeAvatarStats(sRes.stats);
          cacheUrlBytes(targetSha, targetUrl, fRes.bytes, sRes.bytes, cleanStats);
          if (destroyed || hGen !== primaryHydrateGen) return;
          const active = activeWornAvatar();
          if (!active || active.sha256 !== targetSha) return;
          active.bytes = fRes.bytes;
          active.renderBytes = sRes.bytes;
          active.totalChunks = Math.max(1, Math.ceil(fRes.bytes.byteLength / chunkSize));
          if (!active.stats && cleanStats) active.stats = cleanStats;
          applyLocalBlobBytes(active.sha256, active.renderBytes);
          broadcastLocalState();
          notify();
        })
        .catch(function () {});
    }

    function applyEffectiveLocalDom(shouldApplySavedDom) {
      if (ephemeralAvatar) {
        setLocalAvatarOverride(true);
        const renderBuf = ephemeralAvatar.renderBytes || ephemeralAvatar.bytes;
        if (renderBuf) {
          applyLocalBlobBytes(ephemeralAvatar.sha256, renderBuf);
        }
        return;
      }
      setLocalAvatarOverride(false);
      const primary = localAvatars.length > 0 ? localAvatars[0] : null;
      if (primary && primary.url) {
        const renderBuf = primary.renderBytes || primary.bytes;
        if (renderBuf) {
          applyLocalBlobBytes(primary.sha256, renderBuf);
        } else {
          revokeLocalBlobUrl();
          hydratePrimaryUrlAvatar(primary);
        }
        return;
      }
      if (shouldApplySavedDom) {
        if (primary && (primary.renderBytes || primary.bytes)) {
          applyLocalBlobBytes(primary.sha256, primary.renderBytes || primary.bytes);
        } else {
          revokeLocalBlobUrl();
          applyLocalAvatar('');
        }
      } else {
        revokeLocalBlobUrl();
      }
    }

    function setLocalAvatarList(records, source, shouldApplyLocalDom, options) {
      const clearEphemeral = Boolean(options && options.clearEphemeral);
      const prevSig = listSignature(localAvatars);
      const prevSource = localAvatarSource;
      const hadEphemeral = Boolean(ephemeralAvatar);
      const nextList = [];
      const seenSha = Object.create(null);
      const seenUrl = Object.create(null);
      for (let i = 0; i < records.length && nextList.length < MAX_AVATAR_LIST; i++) {
        const rec = records[i];
        if (!rec || !HEX_SHA256_RE.test(rec.sha256) || seenSha[rec.sha256]) continue;
        const entry = makeLocalEntry(rec, source);
        if (entry.url && seenUrl[entry.url]) continue;
        seenSha[entry.sha256] = true;
        if (entry.url) seenUrl[entry.url] = true;
        nextList.push(entry);
      }

      const nextSig = listSignature(nextList);
      if (clearEphemeral) {
        ephemeralAvatar = null;
      }
      localAvatars = nextList;
      localAvatarSource = source;
      syncGen++;
      primaryHydrateGen++;

      applyEffectiveLocalDom(shouldApplyLocalDom);

      outgoingTransfers.forEach(function (tr, peerId) {
        if (!findLocalAvatarByHash(tr.sha256)) {
          cancelOutgoing(peerId);
        }
      });

      if (prevSig !== nextSig || prevSource !== source || (hadEphemeral && !ephemeralAvatar)) {
        broadcastLocalState();
        emitLocalAvatarChange();
      }

      lastError = '';
      notify();
    }

    function clearLocalAvatarState(shouldResetLocalDom, options) {
      if (options && options.keepEphemeral && ephemeralAvatar) {
        const hadSaved = localAvatars.length > 0;
        syncGen++;
        primaryHydrateGen++;
        localAvatars = [];
        outgoingTransfers.forEach(function (tr, peerId) {
          if (!findLocalAvatarByHash(tr.sha256)) {
            cancelOutgoing(peerId);
          }
        });
        applyEffectiveLocalDom(shouldResetLocalDom);
        if (hadSaved) {
          broadcastLocalState();
        }
        emitLocalAvatarChange();
        notify();
        return;
      }
      const hadAny = localAvatars.length > 0 || Boolean(ephemeralAvatar);
      syncGen++;
      primaryHydrateGen++;
      ephemeralAvatar = null;
      setLocalAvatarOverride(false);
      cancelAllOutgoing();
      revokeLocalBlobUrl();
      localAvatars = [];
      if (shouldResetLocalDom) {
        applyLocalAvatar('');
      }
      if (hadAny) {
        broadcastLocalState();
      }
      emitEvent('aw-avatar-local-change', { avatar: null, avatars: [] });
      notify();
    }

    function persistLocalList(entries) {
      const records = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.url) {
          records.push({
            sha256: e.sha256,
            bytes: e.size,
            name: e.name,
            stats: e.stats,
            updatedAt: e.updatedAt,
            url: e.url
          });
        } else if (e.bytes) {
          records.push({
            data: e.bytes,
            sha256: e.sha256,
            bytes: e.size,
            name: e.name,
            stats: e.stats,
            updatedAt: e.updatedAt
          });
        }
      }
      return localStore.saveList(records).then(function (saveRes) {
        if (destroyed) return;
        storageNotice = saveRes && saveRes.persisted === false && saveRes.reason ? saveRes.reason : '';
        notify();
      });
    }

    function fetchAndPrepareHostedAvatar(rawUrl, urlOptions) {
      const uOpts = urlOptions || {};
      const localValidation = localUrlValidationOptions(true, uOpts.baseUrl);
      const urlCheck = validatePublicAvatarUrl(rawUrl, localValidation);
      if (!urlCheck.ok) {
        return Promise.resolve({ ok: false, error: urlCheck.error });
      }
      const normUrl = urlCheck.url;
      const customName = sanitizeAvatarName(uOpts.name);
      const cachedHash = !uOpts.forceReload ? urlToHashCache.get(normUrl) : null;
      const cached = cachedHash ? urlBytesCache.get(cachedHash) : null;
      if (cached && cached.rawBytes && cached.renderBytes) {
        return Promise.resolve({
          ok: true,
          url: normUrl,
          rawBytes: cached.rawBytes,
          renderBytes: cached.renderBytes,
          sha256: cachedHash,
          bytes: cached.rawBytes.byteLength,
          stats: cached.stats,
          name: customName || deriveNameFromUrl(normUrl)
        });
      }
      return fetchHostedAvatarBytes(normUrl, {
        timeoutMs: transferTimeoutMs,
        forceReload: Boolean(uOpts.forceReload),
        urlValidation: localUrlValidationOptions(false, uOpts.baseUrl)
      })
        .then(function (fRes) {
          if (!fRes || !fRes.ok) {
            return { ok: false, error: (fRes && fRes.reason) || 'Could not download avatar.' };
          }
          const sRes = stripAndReconstructGlb(fRes.bytes);
          if (!sRes.ok) {
            return { ok: false, error: sRes.reason || 'Avatar failed validation.' };
          }
          return sha256Hex(fRes.bytes).then(function (sha256) {
            const stats = sanitizeAvatarStats(sRes.stats);
            cacheUrlBytes(sha256, normUrl, fRes.bytes, sRes.bytes, stats);
            return {
              ok: true,
              url: normUrl,
              rawBytes: fRes.bytes,
              renderBytes: sRes.bytes,
              sha256,
              bytes: fRes.bytes.byteLength,
              stats,
              name: customName || deriveNameFromUrl(normUrl)
            };
          });
        })
        .catch(function (err) {
          return {
            ok: false,
            error: err && err.message ? err.message : 'Could not load avatar.'
          };
        });
    }

    function wearAvatarFromUrl(rawUrl, urlOptions) {
      if (destroyed) {
        return Promise.resolve({ ok: false, error: 'Destroyed.' });
      }
      const gen = ++localGen;
      lastError = '';
      return runProcessingOp(function () {
        return fetchAndPrepareHostedAvatar(rawUrl, urlOptions)
          .then(function (prep) {
            if (destroyed || gen !== localGen) {
              return { ok: false, error: 'Superseded by newer selection.' };
            }
            if (!prep || !prep.ok) {
              lastError = (prep && prep.error) || 'Could not load avatar.';
              return { ok: false, error: lastError };
            }
            const updatedAt = new Date().toISOString();
            ephemeralAvatar = makeLocalEntry(
              {
                data: prep.rawBytes,
                renderData: prep.renderBytes,
                sha256: prep.sha256,
                bytes: prep.bytes,
                name: prep.name,
                stats: prep.stats,
                updatedAt,
                url: prep.url
              },
              'ephemeral'
            );
            primaryHydrateGen++;
            applyEffectiveLocalDom(true);
            broadcastLocalState();
            emitLocalAvatarChange();
            lastError = '';
            return {
              ok: true,
              entry: {
                sha256: ephemeralAvatar.sha256,
                bytes: ephemeralAvatar.size,
                name: ephemeralAvatar.name,
                stats: ephemeralAvatar.stats,
                url: ephemeralAvatar.url,
                updatedAt: ephemeralAvatar.updatedAt
              }
            };
          })
          .catch(function (err) {
            if (destroyed || gen !== localGen) {
              return { ok: false, error: 'Superseded by newer selection.' };
            }
            lastError = err && err.message ? err.message : 'Could not load avatar.';
            return { ok: false, error: lastError };
          });
      });
    }

    function mergeAppendRecord(record) {
      const out = [];
      let replaced = false;
      for (let i = 0; i < localAvatars.length; i++) {
        const a = localAvatars[i];
        if (a.sha256 === record.sha256 || (record.url && a.url === record.url)) {
          if (!replaced) {
            out.push(record);
            replaced = true;
          }
          continue;
        }
        out.push(entryToRecord(a));
      }
      if (!replaced) out.push(record);
      return out.slice(0, MAX_AVATAR_LIST);
    }

    function saveAvatarFromUrl(rawUrl, urlOptions) {
      if (destroyed) {
        return Promise.resolve({ ok: false, error: 'Destroyed.' });
      }
      if (!isClientTrusted()) {
        return Promise.resolve({
          ok: false,
          code: 'EXTENSION_REQUIRED',
          error: 'Install the browser extension to save avatars across worlds.'
        });
      }
      const gen = ++localGen;
      lastError = '';
      storageNotice = '';
      return runProcessingOp(function () {
        return fetchAndPrepareHostedAvatar(rawUrl, urlOptions)
          .then(function (prep) {
            if (destroyed || gen !== localGen) {
              return { ok: false, error: 'Superseded by newer selection.' };
            }
            if (!prep || !prep.ok) {
              lastError = (prep && prep.error) || 'Could not load avatar.';
              return { ok: false, error: lastError };
            }
            const alreadySaved = localAvatars.some(function (a) {
              return a.url === prep.url || a.sha256 === prep.sha256;
            });
            if (!alreadySaved && localAvatars.length >= MAX_AVATAR_LIST) {
              lastError = 'Avatar list is full (max ' + MAX_AVATAR_LIST + ' avatars). Remove one first.';
              return { ok: false, code: 'LIST_FULL', error: lastError };
            }
            const updatedAt = new Date().toISOString();
            const record = {
              data: prep.rawBytes,
              renderData: prep.renderBytes,
              sha256: prep.sha256,
              bytes: prep.bytes,
              name: prep.name,
              stats: prep.stats,
              updatedAt,
              url: prep.url
            };
            const client = getClient();
            if (!isClientTrusted() || !client || typeof client.addAvatarUrl !== 'function') {
              return {
                ok: false,
                code: 'EXTENSION_REQUIRED',
                error: 'Install the browser extension to save avatars across worlds.'
              };
            }
            return client
              .addAvatarUrl({
                url: prep.url,
                sha256: prep.sha256,
                bytes: prep.bytes,
                name: prep.name,
                stats: prep.stats
              })
              .then(function (reply) {
                if (destroyed || gen !== localGen) {
                  return { ok: false, error: 'Superseded by newer selection.' };
                }
                if (!reply || !reply.ok) {
                  lastError = (reply && reply.error) || 'Could not save avatar in browser helper.';
                  return { ok: false, error: lastError };
                }
                storageNotice = '';
                setLocalAvatarList(mergeAppendRecord(record), 'extension', false);
                let position = -1;
                for (let i = 0; i < localAvatars.length; i++) {
                  if (localAvatars[i].sha256 === prep.sha256) {
                    position = i;
                    break;
                  }
                }
                return {
                  ok: true,
                  alreadySaved,
                  position,
                  entry: {
                    sha256: prep.sha256,
                    bytes: prep.bytes,
                    name: prep.name,
                    stats: prep.stats,
                    url: prep.url,
                    updatedAt
                  }
                };
              });
          })
          .catch(function (err) {
            if (destroyed || gen !== localGen) {
              return { ok: false, error: 'Superseded by newer selection.' };
            }
            lastError = err && err.message ? err.message : 'Could not save avatar in browser helper.';
            return { ok: false, error: lastError };
          });
      });
    }

    function setSiteOverrideAvatar(rawUrl, urlOptions) {
      return wearAvatarFromUrl(rawUrl, urlOptions);
    }

    function clearSiteOverride() {
      if (!ephemeralAvatar) {
        return Promise.resolve({ ok: true, changed: false });
      }
      localGen++;
      ephemeralAvatar = null;
      primaryHydrateGen++;
      const primary = localAvatars.length > 0 ? localAvatars[0] : null;
      const primaryLoaded = Boolean(primary && (primary.renderBytes || primary.bytes));
      const trusted = isClientTrusted();
      applyEffectiveLocalDom(primaryLoaded || !primary || !trusted);
      if (primary && !primaryLoaded && !primary.url && trusted) {
        const client = getClient();
        if (client && typeof client.sync === 'function') client.sync();
      }
      outgoingTransfers.forEach(function (tr, peerId) {
        if (!findLocalAvatarByHash(tr.sha256)) {
          cancelOutgoing(peerId);
        }
      });
      broadcastLocalState();
      emitLocalAvatarChange();
      lastError = '';
      notify();
      return Promise.resolve({ ok: true, changed: true });
    }

    function getSiteOverride() {
      return ephemeralAvatar ? entryToPublicMeta(ephemeralAvatar) : null;
    }

    function hasSavedAvatarUrl(rawUrl) {
      const check = validatePublicAvatarUrl(rawUrl, localUrlValidationOptions(false));
      if (!check.ok) return false;
      for (let i = 0; i < localAvatars.length; i++) {
        if (localAvatars[i].url === check.url) return true;
      }
      return false;
    }

    function isWearingUrl(rawUrl) {
      const check = validatePublicAvatarUrl(rawUrl, localUrlValidationOptions(false));
      if (!check.ok) return false;
      const active = activeWornAvatar();
      return Boolean(active && active.url === check.url);
    }

    function addLocalAvatarBytes(rawBytes, rawName, addOpts) {
      const replaceMode = Boolean(addOpts && addOpts.replace);
      const bytesView = toUint8Array(rawBytes);
      if (!bytesView || bytesView.byteLength < 20) {
        lastError = 'File is not a valid GLB/VRM avatar.';
        notify();
        return Promise.resolve({ ok: false, code: 'MALFORMED', reason: lastError });
      }
      if (!replaceMode && localAvatars.length >= MAX_AVATAR_LIST) {
        lastError = 'Avatar list is full (max ' + MAX_AVATAR_LIST + ' avatars). Remove one first.';
        notify();
        return Promise.resolve({ ok: false, code: 'LIST_FULL', reason: lastError });
      }
      let sRes;
      try {
        sRes = stripAndReconstructGlb(bytesView);
      } catch (err) {
        lastError = err && err.message ? err.message : 'Avatar failed validation.';
        notify();
        return Promise.resolve({ ok: false, code: 'MALFORMED', reason: lastError });
      }
      if (!sRes.ok) {
        lastError = sRes.reason || 'Avatar failed validation.';
        notify();
        return Promise.resolve({ ok: false, code: sRes.code, reason: lastError });
      }

      const name = sanitizeAvatarName(rawName) || 'Custom avatar';
      const gen = ++localGen;
      lastError = '';
      storageNotice = '';

      return runProcessingOp(function () {
        return sha256Hex(sRes.bytes)
          .then(function (sha256) {
            if (destroyed || gen !== localGen) {
              return { ok: false, reason: 'Superseded by newer selection' };
            }
            const nowStr = new Date().toISOString();
            const stats = sanitizeAvatarStats(sRes.stats);
            const record = {
              data: sRes.bytes,
              sha256,
              bytes: sRes.bytes.byteLength,
              name,
              stats,
              updatedAt: nowStr
            };

            if (isClientTrusted()) {
              const client = getClient();
              const fn =
                replaceMode && client && typeof client.setAvatar === 'function'
                  ? client.setAvatar
                  : client && typeof client.addAvatar === 'function'
                    ? client.addAvatar
                    : null;
              if (fn) {
                return fn(record).then(function (reply) {
                  if (destroyed || gen !== localGen) {
                    return { ok: false, reason: 'Superseded by newer selection' };
                  }
                  if (!reply || !reply.ok) {
                    lastError = (reply && reply.error) || 'Could not save avatar in browser helper.';
                    return { ok: false, reason: lastError };
                  }
                  storageNotice = '';
                  const nextRecords = replaceMode
                    ? [record]
                    : localAvatars
                        .filter(function (a) {
                          return a.sha256 !== sha256;
                        })
                        .map(entryToRecord)
                        .concat([record]);
                  setLocalAvatarList(nextRecords, 'extension', false);
                  return { ok: true, sha256, bytes: record.bytes, stats };
                });
              }
            }

            const existingRecords = replaceMode
              ? []
              : localAvatars
                  .filter(function (a) {
                    return a.sha256 !== sha256;
                  })
                  .map(entryToRecord);
            existingRecords.push(record);

            setLocalAvatarList(existingRecords, 'local', true);
            return persistLocalList(localAvatars).then(function () {
              if (destroyed || gen !== localGen) {
                return { ok: false, reason: 'Superseded by newer selection' };
              }
              return {
                ok: true,
                sha256,
                bytes: record.bytes,
                stats,
                persisted: !storageNotice
              };
            });
          })
          .catch(function (err) {
            if (destroyed || gen !== localGen) {
              return { ok: false, reason: 'Superseded by newer selection' };
            }
            lastError = err && err.message ? err.message : 'Failed to process avatar.';
            return { ok: false, reason: lastError };
          });
      });
    }

    function readFileAsBytes(file) {
      if (typeof file.arrayBuffer === 'function') {
        return file.arrayBuffer().then(function (ab) {
          return new Uint8Array(ab);
        });
      }
      if (typeof FileReader !== 'undefined') {
        return new Promise(function (resolve, reject) {
          const fr = new FileReader();
          fr.onload = function () {
            resolve(new Uint8Array(fr.result));
          };
          fr.onerror = function () {
            reject(fr.error || new Error('Failed to read file'));
          };
          fr.readAsArrayBuffer(file);
        });
      }
      return Promise.reject(new Error('File reading unavailable in this browser.'));
    }

    function addLocalAvatarFile(file, addOpts) {
      if (!file) {
        return Promise.resolve({ ok: false, reason: 'No file selected.' });
      }
      lastError = '';
      return runProcessingOp(function () {
        return readFileAsBytes(file)
          .then(function (bytes) {
            return addLocalAvatarBytes(bytes, file.name || 'Custom avatar', addOpts);
          })
          .catch(function (err) {
            lastError = err && err.message ? err.message : 'Could not read selected file.';
            return { ok: false, reason: lastError };
          });
      });
    }

    function addLocalAvatarFiles(files) {
      const list = files ? Array.prototype.slice.call(files) : [];
      if (list.length === 0) return Promise.resolve([]);
      const results = [];
      let chain = Promise.resolve();
      for (let i = 0; i < list.length; i++) {
        (function (f) {
          chain = chain.then(function () {
            return addLocalAvatarFile(f)
              .then(function (res) {
                results.push(res);
              })
              .catch(function (err) {
                const reason = err && err.message ? err.message : 'Could not read selected file.';
                results.push({ ok: false, reason });
              });
          });
        })(list[i]);
      }
      return chain.then(function () {
        return results;
      });
    }

    function selectLocalAvatarBytes(rawBytes, rawName) {
      return addLocalAvatarBytes(rawBytes, rawName, { replace: false });
    }

    function selectLocalAvatarFile(file) {
      return addLocalAvatarFile(file, { replace: false });
    }

    function removeLocalAvatar(sha256) {
      if (typeof sha256 !== 'string' || !HEX_SHA256_RE.test(sha256)) {
        return Promise.resolve({ ok: false, reason: 'Invalid avatar checksum.' });
      }
      const gen = ++localGen;
      lastError = '';
      return runProcessingOp(function () {
        if (isClientTrusted()) {
          const client = getClient();
          if (client && typeof client.removeAvatar === 'function') {
            return client
              .removeAvatar(sha256)
              .then(function (reply) {
                if (destroyed || gen !== localGen) {
                  return { ok: false, reason: 'Superseded' };
                }
                if (!reply || !reply.ok) {
                  lastError = (reply && reply.error) || 'Could not remove avatar.';
                  return { ok: false, reason: lastError };
                }
                const remaining = localAvatars
                  .filter(function (a) {
                    return a.sha256 !== sha256;
                  })
                  .map(entryToRecord);
                setLocalAvatarList(remaining, 'extension', false);
                return { ok: true };
              })
              .catch(function (err) {
                if (destroyed || gen !== localGen) {
                  return { ok: false, reason: 'Superseded' };
                }
                lastError = err && err.message ? err.message : 'Could not remove avatar.';
                return { ok: false, reason: lastError };
              });
          }
        }

        const nextList = localAvatars.filter(function (a) {
          return a.sha256 !== sha256;
        });
        const records = nextList.map(entryToRecord);
        setLocalAvatarList(records, 'local', true);
        return persistLocalList(localAvatars)
          .then(function () {
            return { ok: true };
          })
          .catch(function (err) {
            if (destroyed || gen !== localGen) {
              return { ok: false, reason: 'Superseded' };
            }
            lastError = err && err.message ? err.message : 'Could not remove avatar.';
            return { ok: false, reason: lastError };
          });
      });
    }

    function reorderLocalAvatars(fromIndex, toIndex) {
      if (
        typeof fromIndex !== 'number' ||
        typeof toIndex !== 'number' ||
        fromIndex < 0 ||
        fromIndex >= localAvatars.length ||
        toIndex < 0 ||
        toIndex >= localAvatars.length ||
        fromIndex === toIndex
      ) {
        return Promise.resolve({ ok: false, reason: 'Invalid reorder indices.' });
      }
      const nextOrder = localAvatars.slice();
      const moved = nextOrder.splice(fromIndex, 1)[0];
      nextOrder.splice(toIndex, 0, moved);
      const orderHashes = nextOrder.map(function (a) {
        return a.sha256;
      });
      return reorderLocalAvatarsByHash(orderHashes);
    }

    function reorderLocalAvatarsByHash(orderHashes) {
      if (!Array.isArray(orderHashes) || orderHashes.length === 0) {
        return Promise.resolve({ ok: false, reason: 'Invalid order.' });
      }
      const byHash = new Map();
      for (let i = 0; i < localAvatars.length; i++) {
        byHash.set(localAvatars[i].sha256, localAvatars[i]);
      }
      const next = [];
      const seen = new Set();
      for (let i = 0; i < orderHashes.length; i++) {
        const h = orderHashes[i];
        if (byHash.has(h) && !seen.has(h)) {
          seen.add(h);
          next.push(byHash.get(h));
        }
      }
      for (let i = 0; i < localAvatars.length; i++) {
        if (!seen.has(localAvatars[i].sha256)) {
          seen.add(localAvatars[i].sha256);
          next.push(localAvatars[i]);
        }
      }

      const records = next.map(entryToRecord);
      const hashes = records.map(function (r) {
        return r.sha256;
      });

      if (isClientTrusted()) {
        const client = getClient();
        if (client && typeof client.reorderAvatars === 'function') {
          setLocalAvatarList(records, 'extension', false);
          return client
            .reorderAvatars(hashes)
            .then(function (reply) {
              if (!reply || !reply.ok) {
                lastError = (reply && reply.error) || 'Could not reorder avatars.';
                notify();
                return { ok: false, reason: lastError };
              }
              return { ok: true };
            })
            .catch(function (err) {
              lastError = err && err.message ? err.message : 'Could not reorder avatars.';
              notify();
              return { ok: false, reason: lastError };
            });
        }
      }

      setLocalAvatarList(records, 'local', true);
      return persistLocalList(localAvatars)
        .then(function () {
          return { ok: true };
        })
        .catch(function (err) {
          lastError = err && err.message ? err.message : 'Could not reorder avatars.';
          notify();
          return { ok: false, reason: lastError };
        });
    }

    function useGuest() {
      const gen = ++localGen;
      lastError = '';
      storageNotice = '';
      return runProcessingOp(function () {
        if (isClientTrusted()) {
          const client = getClient();
          const clearFn =
            client && (typeof client.clearAvatars === 'function' ? client.clearAvatars : client.clearAvatar);
          if (typeof clearFn === 'function') {
            return clearFn()
              .then(function (reply) {
                if (destroyed || gen !== localGen) {
                  return { ok: false, reason: 'Superseded' };
                }
                if (!reply || !reply.ok) {
                  lastError = (reply && reply.error) || 'Could not reset avatar to default.';
                  return { ok: false, reason: lastError };
                }
                return localStore.clear().then(function () {
                  clearLocalAvatarState(true);
                  return { ok: true };
                });
              })
              .catch(function (err) {
                if (destroyed || gen !== localGen) {
                  return { ok: false, reason: 'Superseded' };
                }
                lastError = err && err.message ? err.message : 'Could not reset avatar to default.';
                return { ok: false, reason: lastError };
              });
          }
        }

        return localStore
          .clear()
          .then(function () {
            if (destroyed || gen !== localGen) {
              return { ok: false, reason: 'Superseded' };
            }
            clearLocalAvatarState(true);
            return { ok: true };
          })
          .catch(function (err) {
            if (destroyed || gen !== localGen) {
              return { ok: false, reason: 'Superseded' };
            }
            lastError = err && err.message ? err.message : 'Could not reset avatar to default.';
            return { ok: false, reason: lastError };
          });
      });
    }

    function restoreFromLocalStore() {
      if (destroyed || localRestoreAttempted || isClientTrusted()) {
        return Promise.resolve({ ok: false });
      }
      localRestoreAttempted = true;
      const gen = ++syncGen;
      return localStore
        .getList()
        .then(function (list) {
          if (destroyed || gen !== syncGen || isClientTrusted() || !Array.isArray(list) || list.length === 0) {
            return { ok: false };
          }
          const validated = [];
          let chain = Promise.resolve();
          for (let i = 0; i < list.length; i++) {
            (function (rec) {
              chain = chain.then(function () {
                if (rec.url) {
                  const urlCheck = validatePublicAvatarUrl(rec.url, localUrlValidationOptions(false));
                  if (!urlCheck.ok || !HEX_SHA256_RE.test(rec.sha256) || !isSafeInt(rec.bytes) || rec.bytes < 20) {
                    return;
                  }
                  const cached = urlBytesCache.get(rec.sha256);
                  validated.push({
                    data: cached ? cached.rawBytes : null,
                    renderData: cached ? cached.renderBytes : null,
                    sha256: rec.sha256,
                    bytes: rec.bytes,
                    name: sanitizeAvatarName(rec.name) || 'Custom avatar',
                    stats: (cached && cached.stats) || sanitizeAvatarStats(rec.stats) || null,
                    updatedAt: rec.updatedAt,
                    url: urlCheck.url
                  });
                  return;
                }
                if (!rec.data) return;
                const sRes = stripAndReconstructGlb(rec.data);
                if (!sRes.ok) return;
                return sha256Hex(sRes.bytes).then(function (actualHash) {
                  validated.push({
                    data: sRes.bytes,
                    renderData: sRes.bytes,
                    sha256: actualHash,
                    bytes: sRes.bytes.byteLength,
                    name: sanitizeAvatarName(rec.name) || 'Custom avatar',
                    stats: sanitizeAvatarStats(sRes.stats) || rec.stats || null,
                    updatedAt: rec.updatedAt
                  });
                });
              });
            })(list[i]);
          }
          return chain.then(function () {
            if (destroyed || gen !== syncGen || isClientTrusted()) return { ok: false };
            if (validated.length === 0) {
              return localStore.clear().then(function () {
                return { ok: false };
              });
            }
            setLocalAvatarList(validated, 'local', true);
            return { ok: true, count: validated.length };
          });
        })
        .catch(function () {
          return { ok: false };
        });
    }

    function applyClientPreferences(prefs) {
      if (!prefs || typeof prefs !== 'object') return;
      if (prefs.maxPeerAvatarBytes !== undefined) {
        const clean = sanitizePeerLimitBytes(prefs.maxPeerAvatarBytes);
        if (clean !== null && clean !== maxPeerAvatarBytes) {
          maxPeerAvatarBytes = clean;
          writeLocalPeerLimit(clean, opts.localStorage);
          reevaluateAllPeers();
          notify();
        }
      }
    }

    function setMaxPeerAvatarBytes(rawBytes) {
      const clean = sanitizePeerLimitBytes(rawBytes);
      if (clean === null) return false;
      const changed = clean !== maxPeerAvatarBytes;
      maxPeerAvatarBytes = clean;
      writeLocalPeerLimit(clean, opts.localStorage);
      if (changed) {
        reevaluateAllPeers();
        emitEvent('aw-avatar-limit-change', { maxPeerAvatarBytes: clean });
      }
      const client = getClient();
      if (client && typeof client.updatePreferences === 'function') {
        client.updatePreferences({ maxPeerAvatarBytes: clean });
      }
      notify();
      return true;
    }

    function getMaxPeerAvatarBytes() {
      return maxPeerAvatarBytes;
    }

    function syncFromClient(clientState, avatarListOrSingle) {
      if (destroyed) return;
      const client = getClient();
      const state = clientState || (client && typeof client.getState === 'function' ? client.getState() : null);

      if (state && state.selection && state.selection.preferences) {
        applyClientPreferences(state.selection.preferences);
      }

      if (!state) {
        restoreFromLocalStore();
        return;
      }

      if (state.trusted) {
        localRestoreAttempted = true;
        let list;
        if (Array.isArray(avatarListOrSingle)) {
          list = avatarListOrSingle;
        } else if (avatarListOrSingle && (avatarListOrSingle.data || avatarListOrSingle.url)) {
          list = [avatarListOrSingle];
        } else if (client && typeof client.getAvatarList === 'function') {
          list = client.getAvatarList();
        } else if (client && typeof client.getAvatarData === 'function') {
          const single = client.getAvatarData();
          list = single ? [single] : [];
        } else {
          list = [];
        }

        if (list.length === 0) {
          storageNotice = '';
          clearLocalAvatarState(false, { keepEphemeral: true });
          return;
        }

        const existingByHash = new Map();
        for (let i = 0; i < localAvatars.length; i++) {
          if (localAvatars[i].bytes) existingByHash.set(localAvatars[i].sha256, localAvatars[i]);
        }

        const gen = ++syncGen;
        const processed = [];
        let chain = Promise.resolve();
        for (let i = 0; i < list.length && i < MAX_AVATAR_LIST; i++) {
          (function (item) {
            chain = chain.then(function () {
              if (!item || !HEX_SHA256_RE.test(item.sha256)) return;
              let hostedUrl = null;
              if (typeof item.url === 'string') {
                const uCheck = validatePublicAvatarUrl(item.url, localUrlValidationOptions(false));
                if (uCheck.ok) hostedUrl = uCheck.url;
              }
              const cached = existingByHash.get(item.sha256);
              const urlCached = hostedUrl ? urlBytesCache.get(item.sha256) : null;
              if (urlCached && urlCached.rawBytes && urlCached.renderBytes) {
                processed.push({
                  data: urlCached.rawBytes,
                  renderData: urlCached.renderBytes,
                  sha256: item.sha256,
                  bytes: urlCached.rawBytes.byteLength,
                  name: sanitizeAvatarName(item.name) || (cached ? cached.name : 'Custom avatar'),
                  stats: urlCached.stats || sanitizeAvatarStats(item.stats),
                  updatedAt: item.updatedAt || (cached ? cached.updatedAt : undefined),
                  url: hostedUrl
                });
                return;
              }
              if (cached && cached.bytes) {
                const rec = {
                  data: cached.bytes,
                  renderData: cached.renderBytes || cached.bytes,
                  sha256: cached.sha256,
                  bytes: cached.size,
                  name: sanitizeAvatarName(item.name) || cached.name,
                  stats: cached.stats || sanitizeAvatarStats(item.stats),
                  updatedAt: item.updatedAt || cached.updatedAt
                };
                if (hostedUrl) rec.url = hostedUrl;
                processed.push(rec);
                return;
              }
              if (!item.data) {
                const rec = {
                  data: null,
                  renderData: null,
                  sha256: item.sha256,
                  bytes: item.bytes,
                  name: sanitizeAvatarName(item.name) || 'Custom avatar',
                  stats: sanitizeAvatarStats(item.stats),
                  updatedAt: item.updatedAt
                };
                if (hostedUrl) rec.url = hostedUrl;
                processed.push(rec);
                return;
              }
              const sRes = stripAndReconstructGlb(item.data);
              if (!sRes.ok) return;
              return sha256Hex(sRes.bytes).then(function (hash) {
                const rec = {
                  data: sRes.bytes,
                  renderData: sRes.bytes,
                  sha256: hash,
                  bytes: sRes.bytes.byteLength,
                  name: sanitizeAvatarName(item.name) || 'Custom avatar',
                  stats: sanitizeAvatarStats(sRes.stats) || sanitizeAvatarStats(item.stats),
                  updatedAt: item.updatedAt
                };
                if (hostedUrl) rec.url = hostedUrl;
                processed.push(rec);
              });
            });
          })(list[i]);
        }

        chain
          .then(function () {
            if (destroyed || gen !== syncGen || !isClientTrusted()) return;
            storageNotice = '';
            setLocalAvatarList(processed, 'extension', false);
          })
          .catch(function () {});
        return;
      }

      if (state.status === 'revoked' || state.status === 'denied' || state.status === 'incompatible') {
        localRestoreAttempted = true;
        storageNotice = '';
        clearLocalAvatarState(false, { keepEphemeral: true });
        return;
      }

      if (state.status === 'unavailable' || state.status === 'idle') {
        restoreFromLocalStore();
      }
    }

    function pumpOutgoingQueue() {
      if (destroyed || (localAvatars.length === 0 && !ephemeralAvatar)) return;
      while (outgoingTransfers.size < maxConcurrentOutgoing && outgoingQueue.length > 0) {
        const next = outgoingQueue.shift();
        if (!isKnownUnblockedPeer(next.peerId)) continue;
        const target = findLocalAvatarByHash(next.sha256);
        if (!target || !target.bytes) continue;
        if (outgoingTransfers.has(next.peerId)) continue;
        startOutgoingTransfer(next.peerId, target);
      }
    }

    function startOutgoingTransfer(peerId, avatarEntry) {
      if (!avatarEntry || !avatarEntry.bytes) return;
      const tr = {
        sha256: avatarEntry.sha256,
        bytes: avatarEntry.bytes,
        totalChunks: avatarEntry.totalChunks,
        chunkSize: avatarEntry.chunkSize,
        nextIdx: 0,
        retries: 0,
        timer: null
      };
      outgoingTransfers.set(peerId, tr);

      function step() {
        tr.timer = null;
        if (destroyed || outgoingTransfers.get(peerId) !== tr) return;
        if (!findLocalAvatarByHash(tr.sha256) || !isKnownUnblockedPeer(peerId)) {
          outgoingTransfers.delete(peerId);
          pumpOutgoingQueue();
          return;
        }
        if (tr.nextIdx >= tr.totalChunks) {
          outgoingTransfers.delete(peerId);
          emitEvent('aw-avatar-sent', { id: peerId, sha256: tr.sha256, bytes: tr.bytes.byteLength });
          pumpOutgoingQueue();
          return;
        }
        let sentAny = false;
        for (let burst = 0; burst < 16 && tr.nextIdx < tr.totalChunks; burst++) {
          const start = tr.nextIdx * tr.chunkSize;
          const end = Math.min(start + tr.chunkSize, tr.bytes.byteLength);
          const slice = tr.bytes.subarray(start, end);
          const ok = safeSend(peerId, {
            v: WIRE_VERSION,
            t: 'chunk',
            sha256: tr.sha256,
            i: tr.nextIdx,
            n: tr.totalChunks,
            b64: bytesToBase64(slice)
          });
          if (ok) {
            tr.nextIdx++;
            tr.retries = 0;
            sentAny = true;
          } else {
            break;
          }
        }
        if (tr.nextIdx >= tr.totalChunks) {
          outgoingTransfers.delete(peerId);
          emitEvent('aw-avatar-sent', { id: peerId, sha256: tr.sha256, bytes: tr.bytes.byteLength });
          pumpOutgoingQueue();
        } else if (sentAny) {
          tr.timer = setTimer(step, chunkIntervalMs);
        } else {
          tr.retries++;
          if (tr.retries > maxBackpressureRetries) {
            outgoingTransfers.delete(peerId);
            pumpOutgoingQueue();
            return;
          }
          const backoff = Math.min(500, Math.max(chunkIntervalMs, 25) * Math.pow(2, Math.min(tr.retries - 1, 4)));
          tr.timer = setTimer(step, backoff);
        }
      }

      tr.timer = setTimer(step, 0);
    }

    function fitsPeerLimit(byteSize) {
      if (maxPeerAvatarBytes === -1) return true;
      if (maxPeerAvatarBytes === 0) return false;
      return byteSize <= maxPeerAvatarBytes;
    }

    function selectBestCandidateForPeer(peerId) {
      const list = peerAnnouncements.get(peerId);
      if (!Array.isArray(list) || list.length === 0) return { candidate: null, skippedByLimit: false };
      const failed = peerFailedHashes.get(peerId);
      let hadUnfailed = false;
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (failed && failed.has(entry.sha256)) continue;
        hadUnfailed = true;
        if (fitsPeerLimit(entry.bytes)) {
          return { candidate: entry, skippedByLimit: false };
        }
      }
      return { candidate: null, skippedByLimit: hadUnfailed };
    }

    function evaluatePeerAvatar(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) return;
      const pick = selectBestCandidateForPeer(peerId);
      const selected = pick.candidate;
      const loaded = peerLoaded.get(peerId);

      if (!selected) {
        if (pick.skippedByLimit) {
          peerSkippedByLimit.add(peerId);
          emitEvent('aw-avatar-rejected', {
            id: peerId,
            code: 'LIMIT_BYTES',
            reason: 'Peer avatars exceed max avatar size (' + formatPeerLimitLabel(maxPeerAvatarBytes) + ')'
          });
        } else {
          peerSkippedByLimit.delete(peerId);
        }
        resetPeerAvatar(peerId, true);
        return;
      }

      peerSkippedByLimit.delete(peerId);

      if (loaded && loaded.sha256 === selected.sha256) {
        cancelIncoming(peerId);
        notify();
        return;
      }

      if (loaded && !fitsPeerLimit(loaded.bytes)) {
        revokeBlobUrl(loaded.blobUrl);
        peerLoaded.delete(peerId);
        applyRemoteAvatar(peerId, '');
      }

      const active = incomingTransfers.get(peerId);
      if (active && active.sha256 === selected.sha256) {
        return;
      }

      cancelIncoming(peerId);
      incomingQueue.push({
        peerId,
        sha256: selected.sha256,
        bytes: selected.bytes,
        chunks: selected.chunks,
        chunkSize: selected.chunkSize,
        url: selected.url || null,
        retries: 0
      });
      pumpIncomingQueue();
      notify();
    }

    function reevaluateAllPeers() {
      peerAnnouncements.forEach(function (_list, peerId) {
        evaluatePeerAvatar(peerId);
      });
    }

    function scheduleIncomingRetry(entry) {
      if (destroyed || !isKnownUnblockedPeer(entry.peerId)) return;
      const pick = selectBestCandidateForPeer(entry.peerId);
      if (!pick.candidate || pick.candidate.sha256 !== entry.sha256) return;
      if (entry.retries >= maxReqRetries) return;
      clearReqRetry(entry.peerId);
      const nextEntry = Object.assign({}, entry, { retries: (entry.retries || 0) + 1 });
      const timer = setTimer(function () {
        reqRetryTimers.delete(entry.peerId);
        if (destroyed || !isKnownUnblockedPeer(entry.peerId)) return;
        const curPick = selectBestCandidateForPeer(entry.peerId);
        if (!curPick.candidate || curPick.candidate.sha256 !== nextEntry.sha256) return;
        const loaded = peerLoaded.get(entry.peerId);
        if (loaded && loaded.sha256 === nextEntry.sha256) return;
        if (incomingTransfers.has(entry.peerId)) return;
        removeIncomingQueued(entry.peerId);
        incomingQueue.push(nextEntry);
        pumpIncomingQueue();
      }, reqRetryDelayMs * nextEntry.retries);
      reqRetryTimers.set(entry.peerId, timer);
    }

    function pumpIncomingQueue() {
      if (destroyed) return;
      const memCap = effectiveIncomingMemoryCap();
      let idx = 0;
      while (idx < incomingQueue.length && incomingTransfers.size < maxConcurrentIncoming) {
        const entry = incomingQueue[idx];
        if (!isKnownUnblockedPeer(entry.peerId)) {
          incomingQueue.splice(idx, 1);
          continue;
        }
        const pick = selectBestCandidateForPeer(entry.peerId);
        if (!pick.candidate || pick.candidate.sha256 !== entry.sha256) {
          incomingQueue.splice(idx, 1);
          continue;
        }
        const loaded = peerLoaded.get(entry.peerId);
        if (loaded && loaded.sha256 === entry.sha256) {
          incomingQueue.splice(idx, 1);
          continue;
        }
        if (incomingTransfers.has(entry.peerId)) {
          incomingQueue.splice(idx, 1);
          continue;
        }
        if (incomingTransfers.size > 0 && totalIncomingBufferedBytes() + entry.bytes > memCap) {
          idx++;
          continue;
        }
        incomingQueue.splice(idx, 1);
        startIncomingRequest(entry);
      }
    }

    function startIncomingP2pRequest(entry) {
      const peerId = entry.peerId;
      clearReqRetry(peerId);
      const gen = bumpPeerGen(peerId);
      const tr = {
        mode: 'p2p',
        gen,
        sha256: entry.sha256,
        totalBytes: entry.bytes,
        totalChunks: entry.chunks,
        chunkSize: entry.chunkSize,
        chunks: new Array(entry.chunks),
        receivedChunks: 0,
        receivedBytes: 0,
        entry,
        timer: null
      };
      tr.timer = setTimer(function () {
        if (incomingTransfers.get(peerId) === tr) {
          incomingTransfers.delete(peerId);
          emitEvent('aw-avatar-rejected', { id: peerId, code: 'TIMEOUT', reason: 'Avatar transfer timed out' });
          pumpIncomingQueue();
          notify();
        }
      }, transferTimeoutMs);
      incomingTransfers.set(peerId, tr);
      const sent = safeSend(peerId, {
        v: WIRE_VERSION,
        t: 'req',
        sha256: entry.sha256
      });
      if (!sent) {
        if (tr.timer) clearTimer(tr.timer);
        incomingTransfers.delete(peerId);
        scheduleIncomingRetry(entry);
        return;
      }
      notify();
    }

    function startIncomingRequest(entry) {
      const peerId = entry.peerId;
      if (entry.url) {
        clearReqRetry(peerId);
        const gen = bumpPeerGen(peerId);
        const ac = AbortControllerCtor ? new AbortControllerCtor() : null;
        const tr = {
          mode: 'https',
          gen,
          sha256: entry.sha256,
          totalBytes: entry.bytes,
          entry,
          abortController: ac,
          timer: null
        };
        incomingTransfers.set(peerId, tr);
        notify();
        const limitBytes = maxPeerAvatarBytes === -1 ? Infinity : maxPeerAvatarBytes;
        fetchHostedAvatarBytes(entry.url, {
          expectedBytes: entry.bytes,
          maxBytes: limitBytes,
          expectedSha256: entry.sha256,
          timeoutMs: transferTimeoutMs,
          signal: ac ? ac.signal : null
        }).then(function (fRes) {
          if (incomingTransfers.get(peerId) === tr) {
            incomingTransfers.delete(peerId);
          }
          if (destroyed || gen !== currentPeerGen(peerId) || !isKnownUnblockedPeer(peerId)) {
            pumpIncomingQueue();
            return;
          }
          if (fRes && fRes.ok) {
            pumpIncomingQueue();
            verifyAndApplyRemoteBytes(peerId, fRes.bytes, entry, gen);
            return;
          }
          if (entry.chunks > 0) {
            const p2pEntry = Object.assign({}, entry, { url: null });
            startIncomingP2pRequest(p2pEntry);
            return;
          }
          pumpIncomingQueue();
          markPeerHashFailedAndRetry(
            peerId,
            entry.sha256,
            (fRes && fRes.code) || 'FETCH_FAILED',
            (fRes && fRes.reason) || 'Could not download peer avatar'
          );
        });
        return;
      }
      if (entry.chunks > 0) {
        startIncomingP2pRequest(entry);
        return;
      }
      markPeerHashFailedAndRetry(peerId, entry.sha256, 'MALFORMED', 'Peer avatar has no available source');
    }

    function markPeerHashFailedAndRetry(peerId, sha256, code, reason) {
      let set = peerFailedHashes.get(peerId);
      if (!set) {
        set = new Set();
        peerFailedHashes.set(peerId, set);
      }
      set.add(sha256);
      emitEvent('aw-avatar-rejected', { id: peerId, code, reason });
      evaluatePeerAvatar(peerId);
    }

    function verifyAndApplyRemoteBytes(peerId, bytes, entry, expectedGen) {
      const gen = expectedGen !== undefined ? expectedGen : currentPeerGen(peerId);
      if (bytes.byteLength !== entry.bytes) {
        markPeerHashFailedAndRetry(peerId, entry.sha256, 'SIZE_MISMATCH', 'Avatar byte length mismatch');
        return Promise.resolve({ ok: false, code: 'SIZE_MISMATCH' });
      }
      if (!fitsPeerLimit(bytes.byteLength)) {
        evaluatePeerAvatar(peerId);
        return Promise.resolve({ ok: false, code: 'LIMIT_BYTES' });
      }
      return sha256Hex(bytes)
        .then(function (actualHash) {
          if (destroyed || gen !== currentPeerGen(peerId) || !isKnownUnblockedPeer(peerId)) {
            return { ok: false, reason: 'Transfer cancelled or peer departed' };
          }
          if (actualHash !== entry.sha256) {
            markPeerHashFailedAndRetry(peerId, entry.sha256, 'HASH_MISMATCH', 'SHA-256 content hash mismatch');
            return { ok: false, code: 'HASH_MISMATCH' };
          }
          const limitOpt = maxPeerAvatarBytes === -1 ? {} : { maxBytes: maxPeerAvatarBytes };
          const sRes = stripAndReconstructGlb(bytes, limitOpt);
          if (!sRes.ok) {
            markPeerHashFailedAndRetry(peerId, entry.sha256, sRes.code, sRes.reason);
            return { ok: false, code: sRes.code, reason: sRes.reason };
          }
          let blobUrl;
          try {
            blobUrl = createBlobUrl(sRes.bytes);
          } catch (err) {
            resetPeerAvatar(peerId, true);
            const msg = err && err.message ? err.message : 'Could not create avatar blob URL';
            emitEvent('aw-avatar-rejected', { id: peerId, code: 'BLOB_FAILED', reason: msg });
            return { ok: false, reason: msg };
          }
          if (destroyed || gen !== currentPeerGen(peerId) || !isKnownUnblockedPeer(peerId)) {
            revokeBlobUrl(blobUrl);
            return { ok: false, reason: 'Transfer cancelled or peer departed' };
          }
          const prev = peerLoaded.get(peerId);
          peerLoaded.set(peerId, {
            sha256: entry.sha256,
            blobUrl,
            bytes: sRes.bytes.byteLength
          });
          applyRemoteAvatar(peerId, blobUrl);
          if (prev && prev.blobUrl !== blobUrl) {
            revokeBlobUrl(prev.blobUrl);
          }
          emitEvent('aw-avatar-received', {
            id: peerId,
            sha256: entry.sha256,
            bytes: sRes.bytes.byteLength,
            stats: sRes.stats
          });
          notify();
          return { ok: true, sha256: entry.sha256, bytes: sRes.bytes.byteLength };
        })
        .catch(function () {
          if (!destroyed && gen === currentPeerGen(peerId)) {
            resetPeerAvatar(peerId, true);
          }
          return { ok: false, reason: 'Verification failed' };
        });
    }

    function parseAnnouncedCandidate(raw) {
      if (!raw || typeof raw !== 'object') return null;
      if (typeof raw.sha256 !== 'string' || !HEX_SHA256_RE.test(raw.sha256)) return null;
      if (!isSafeInt(raw.bytes) || raw.bytes < 20) return null;
      let cleanUrl = null;
      if (raw.url !== undefined && raw.url !== null) {
        const urlCheck = validatePublicAvatarUrl(raw.url, { allowLocalhost });
        if (urlCheck.ok) cleanUrl = urlCheck.url;
      }
      if (raw.chunks === 0) {
        if (!cleanUrl) return null;
        return {
          sha256: raw.sha256,
          bytes: raw.bytes,
          chunks: 0,
          chunkSize: isSafeInt(raw.chunkSize) ? raw.chunkSize : 0,
          url: cleanUrl
        };
      }
      if (!isSafeInt(raw.chunkSize) || raw.chunkSize < 512 || raw.chunkSize > 10240) return null;
      const expectedChunks = Math.ceil(raw.bytes / raw.chunkSize);
      if (!isSafeInt(raw.chunks) || raw.chunks !== expectedChunks) return null;
      const out = {
        sha256: raw.sha256,
        bytes: raw.bytes,
        chunks: raw.chunks,
        chunkSize: raw.chunkSize
      };
      if (cleanUrl) out.url = cleanUrl;
      return out;
    }

    function handlePeerJoin(peerId) {
      if (destroyed || !peerId) return;
      announceToPeer(peerId);
    }

    function handlePeerChannelOpen(peerId) {
      if (destroyed || !peerId) return;
      announceToPeer(peerId);
      if (peerAnnouncements.has(peerId)) {
        evaluatePeerAvatar(peerId);
      }
    }

    function handlePeerLeave(peerId) {
      if (!peerId) return;
      cancelOutgoing(peerId);
      resetPeerAvatar(peerId, false);
      controlRate.delete(peerId);
      peerGen.delete(peerId);
    }

    function handlePeerBlock(peerId, blocked) {
      if (!peerId) return;
      if (blocked) {
        cancelOutgoing(peerId);
        resetPeerAvatar(peerId, false);
      } else {
        announceToPeer(peerId);
      }
    }

    function handleRoomReady() {
      if (destroyed) return;
      broadcastLocalState();
    }

    function handleRoomDisconnect() {
      cancelAllOutgoing();
      incomingTransfers.forEach(function (tr) {
        if (tr.timer) clearTimer(tr.timer);
        if (tr.abortController) {
          try {
            tr.abortController.abort();
          } catch (_e) {}
        }
      });
      incomingTransfers.clear();
      incomingQueue = [];
      reqRetryTimers.forEach(function (timer) {
        clearTimer(timer);
      });
      reqRetryTimers.clear();
      peerLoaded.forEach(function (loaded) {
        revokeBlobUrl(loaded.blobUrl);
      });
      peerLoaded.clear();
      peerAnnouncements.clear();
      peerFailedHashes.clear();
      peerSkippedByLimit.clear();
      controlRate.clear();
      peerGen.clear();
      notify();
    }

    function handlePeerMessage(peerId, data) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) return;
      if (!data || typeof data !== 'object') return;
      if (data.v !== WIRE_VERSION && data.v !== LEGACY_WIRE_VERSION) return;

      const t = data.t;
      if (t !== 'chunk') {
        if (!allowControlMessage(peerId)) return;
      }

      if (t === 'guest') {
        resetPeerAvatar(peerId, false);
        return;
      }

      if (t === 'avatars') {
        if (!Array.isArray(data.list)) return;
        const parsedList = [];
        const seen = Object.create(null);
        for (let i = 0; i < data.list.length && parsedList.length < MAX_AVATAR_LIST; i++) {
          const item = parseAnnouncedCandidate(data.list[i]);
          if (!item || seen[item.sha256]) continue;
          seen[item.sha256] = true;
          parsedList.push(item);
        }
        if (parsedList.length === 0) {
          resetPeerAvatar(peerId, false);
          return;
        }
        peerAnnouncements.set(peerId, parsedList);
        peerFailedHashes.delete(peerId);
        evaluatePeerAvatar(peerId);
        return;
      }

      if (t === 'avatar') {
        const single = parseAnnouncedCandidate(data);
        if (!single) return;
        peerAnnouncements.set(peerId, [single]);
        peerFailedHashes.delete(peerId);
        evaluatePeerAvatar(peerId);
        return;
      }

      if (t === 'req') {
        if (typeof data.sha256 !== 'string' || !HEX_SHA256_RE.test(data.sha256)) return;
        const requested = findLocalAvatarByHash(data.sha256);
        if (!requested || !requested.bytes) return;
        const activeOut = outgoingTransfers.get(peerId);
        if (activeOut) {
          if (activeOut.sha256 === data.sha256) return;
          cancelOutgoing(peerId);
        }
        for (let qi = 0; qi < outgoingQueue.length; qi++) {
          if (outgoingQueue[qi].peerId === peerId) {
            if (outgoingQueue[qi].sha256 === data.sha256) return;
            outgoingQueue.splice(qi, 1);
            break;
          }
        }
        if (outgoingQueue.length >= 16) return;
        outgoingQueue.push({ peerId, sha256: data.sha256 });
        pumpOutgoingQueue();
        return;
      }

      if (t === 'chunk') {
        const tr = incomingTransfers.get(peerId);
        if (!tr || tr.mode !== 'p2p') return;
        if (data.sha256 !== tr.sha256 || data.n !== tr.totalChunks) return;
        if (!isSafeInt(data.i) || data.i >= tr.totalChunks) {
          markPeerHashFailedAndRetry(peerId, tr.sha256, 'MALFORMED', 'Invalid chunk index');
          return;
        }
        if (tr.chunks[data.i] !== undefined) return;
        const decoded = base64ToBytes(data.b64, tr.chunkSize);
        if (!decoded || decoded.byteLength === 0) {
          markPeerHashFailedAndRetry(peerId, tr.sha256, 'MALFORMED', 'Malformed or oversized chunk');
          return;
        }
        if (tr.receivedBytes + decoded.byteLength > tr.totalBytes) {
          markPeerHashFailedAndRetry(peerId, tr.sha256, 'SIZE_MISMATCH', 'Chunk stream exceeded declared size');
          return;
        }
        tr.chunks[data.i] = decoded;
        tr.receivedChunks++;
        tr.receivedBytes += decoded.byteLength;

        if (tr.timer) clearTimer(tr.timer);
        if (tr.receivedChunks < tr.totalChunks) {
          tr.timer = setTimer(function () {
            if (incomingTransfers.get(peerId) === tr) {
              incomingTransfers.delete(peerId);
              emitEvent('aw-avatar-rejected', { id: peerId, code: 'TIMEOUT', reason: 'Avatar transfer timed out' });
              pumpIncomingQueue();
              notify();
            }
          }, transferTimeoutMs);
          return;
        }

        incomingTransfers.delete(peerId);
        pumpIncomingQueue();
        if (tr.receivedBytes !== tr.totalBytes) {
          markPeerHashFailedAndRetry(peerId, tr.sha256, 'SIZE_MISMATCH', 'Reassembled size mismatch');
          return;
        }
        const merged = new Uint8Array(tr.totalBytes);
        let off = 0;
        for (let ci = 0; ci < tr.totalChunks; ci++) {
          merged.set(tr.chunks[ci], off);
          off += tr.chunks[ci].byteLength;
        }
        verifyAndApplyRemoteBytes(peerId, merged, tr.entry, tr.gen);
      }
    }

    function formatAvatarSubtitle(entry) {
      const parts = [formatBytes(entry.size)];
      if (entry.stats) {
        if (typeof entry.stats.triangles === 'number' && entry.stats.triangles > 0) {
          parts.push(formatCompactCount(entry.stats.triangles) + ' tris');
        }
        if (typeof entry.stats.textures === 'number' && entry.stats.textures > 0) {
          parts.push(entry.stats.textures + ' tex');
        }
      }
      if (!entry.bytes && !entry.url) {
        parts.push('loading...');
      }
      return parts.join(' · ');
    }

    function openExtensionInstallFrom(menu) {
      if (menu && typeof menu.openExtensionInstall === 'function') {
        menu.openExtensionInstall();
      }
    }

    function confirmUseDefault(menu) {
      if (localAvatars.length === 0 || !menu || typeof menu.openModal !== 'function') {
        useGuest();
        return;
      }
      menu.openModal({
        id: 'avatar-use-default',
        title: 'Use the default avatar?',
        subtitle: 'This clears your saved avatar list.',
        width: 640,
        items: [
          {
            type: 'text',
            text:
              localAvatars.length === 1
                ? '1 saved avatar will be removed.'
                : localAvatars.length + ' saved avatars will be removed.'
          }
        ],
        actions: [
          {
            id: 'avatar-use-default-cancel',
            label: 'Cancel',
            variant: 'secondary',
            onClick: function () {
              menu.closeModal('cancel');
            }
          },
          {
            id: 'avatar-use-default-confirm',
            label: 'Clear list',
            variant: 'danger',
            onClick: function () {
              menu.closeModal('confirm');
              useGuest();
            }
          }
        ]
      });
    }

    function getMenuItems() {
      const trusted = isClientTrusted();
      const primary = localAvatars.length > 0 ? localAvatars[0] : null;
      const fallbackCount = Math.max(0, localAvatars.length - 1);
      let wearingText;
      if (ephemeralAvatar) {
        wearingText = 'Wearing: ' + ephemeralAvatar.name + ' (world avatar)';
      } else if (primary) {
        wearingText =
          'Wearing: ' +
          primary.name +
          ' (' +
          formatBytes(primary.size) +
          ')' +
          (fallbackCount > 0 ? ' · ' + fallbackCount + (fallbackCount === 1 ? ' fallback' : ' fallbacks') : '');
      } else {
        wearingText = 'Wearing: Default';
      }
      const hasAnyAvatar = localAvatars.length > 0 || Boolean(ephemeralAvatar);

      const items = [];

      if (!trusted) {
        items.push({
          type: 'banner',
          id: 'avatar-extension-banner',
          tone: 'info',
          text: 'Install the browser extension to save your avatars across worlds.',
          actionLabel: 'Get extension',
          onAction: openExtensionInstallFrom
        });
      }

      if (ephemeralAvatar) {
        items.push({
          type: 'banner',
          id: 'avatar-world-override',
          tone: 'accent',
          text: 'World avatar: ' + ephemeralAvatar.name,
          subtitle: 'Only here, for now. Your saved list is unchanged.',
          actionLabel: 'Return to my avatar',
          onAction: function () {
            clearSiteOverride();
          }
        });
      }

      items.push({ type: 'heading', text: 'Your avatars' });
      items.push({ type: 'text', text: wearingText });

      if (storageNotice) {
        items.push({ type: 'text', text: storageNotice, tone: 'warn' });
      }

      if (lastError) {
        items.push({ type: 'text', text: lastError, tone: 'danger' });
      }

      items.push({
        type: 'button-row',
        buttons: [
          {
            id: 'avatar-add-file',
            label: isProcessing ? 'Processing...' : '+ Add avatar (GLB/VRM)',
            primary: trusted,
            weight: 1.65,
            disabled: !trusted || isProcessing || localAvatars.length >= MAX_AVATAR_LIST,
            onClick: function () {
              openFileChooserImpl();
            }
          },
          {
            id: 'avatar-use-default',
            label: hasAnyAvatar ? 'Use default' : 'Using default',
            variant: 'secondary',
            weight: 1,
            disabled: isProcessing || !hasAnyAvatar,
            onClick: function (menu) {
              confirmUseDefault(menu);
            }
          }
        ]
      });

      if (!trusted && localAvatars.length === 0) {
        items.push({ type: 'text', text: 'Extension required to keep a saved avatar list.', tone: 'disabled' });
      }

      for (let i = 0; i < localAvatars.length; i++) {
        const entry = localAvatars[i];
        items.push({
          type: 'sortable',
          id: 'avatar-slot-' + entry.sha256.slice(0, 12),
          listId: 'avatar-fallbacks',
          index: i,
          count: localAvatars.length,
          badge: i === 0 ? '#1 Primary' : '#' + (i + 1) + ' Fallback',
          title: entry.name,
          subtitle: formatAvatarSubtitle(entry),
          actionLabel: 'Remove',
          actionVariant: 'danger',
          disabled: isProcessing || !trusted,
          onAction: function () {
            removeLocalAvatar(entry.sha256);
          },
          onReorder: function (fromIdx, toIdx) {
            reorderLocalAvatars(fromIdx, toIdx);
          }
        });
      }

      items.push({ type: 'heading', text: "Other people's avatars" });

      const stopIdx = peerLimitToStopIndex(maxPeerAvatarBytes);
      items.push({
        type: 'slider',
        id: 'avatar-max-peer-bytes',
        label: 'Max avatar size',
        min: 0,
        max: PEER_LIMIT_STOPS.length - 1,
        step: 1,
        value: stopIdx,
        valueText: formatPeerLimitLabel(maxPeerAvatarBytes),
        formatValue: function (idx) {
          const clamped = Math.max(0, Math.min(PEER_LIMIT_STOPS.length - 1, Math.round(idx)));
          return formatPeerLimitLabel(PEER_LIMIT_STOPS[clamped]);
        },
        onChange: function (idx) {
          const clamped = Math.max(0, Math.min(PEER_LIMIT_STOPS.length - 1, Math.round(idx)));
          setMaxPeerAvatarBytes(PEER_LIMIT_STOPS[clamped]);
        }
      });

      const loadedCount = peerLoaded.size;
      const skippedCount = peerSkippedByLimit.size;
      if (loadedCount > 0 || skippedCount > 0) {
        const parts = [];
        if (loadedCount > 0) parts.push(loadedCount + ' custom loaded');
        if (skippedCount > 0) parts.push(skippedCount + ' over limit');
        items.push({ type: 'text', text: parts.join(' · ') });
      }

      return items;
    }

    function getState() {
      const loaded = [];
      peerLoaded.forEach(function (l, id) {
        loaded.push({ peerId: id, sha256: l.sha256, bytes: l.bytes });
      });
      const active = activeWornAvatar();
      return {
        localAvatar: active
          ? (function () {
              const out = {
                sha256: active.sha256,
                bytes: active.size,
                name: active.name,
                stats: active.stats,
                source: active.source,
                chunks: active.totalChunks
              };
              if (active.url) out.url = active.url;
              return out;
            })()
          : null,
        localAvatars: localAvatars.map(function (a) {
          const out = {
            sha256: a.sha256,
            bytes: a.size,
            name: a.name,
            stats: a.stats,
            source: a.source,
            chunks: a.totalChunks,
            loaded: Boolean(a.bytes)
          };
          if (a.url) out.url = a.url;
          return out;
        }),
        siteOverride: getSiteOverride(),
        canSave: isClientTrusted(),
        maxPeerAvatarBytes,
        skippedByLimit: Array.from(peerSkippedByLimit),
        loaded,
        incomingCount: incomingTransfers.size,
        incomingQueued: incomingQueue.length,
        outgoingCount: outgoingTransfers.size,
        outgoingQueued: outgoingQueue.length,
        isProcessing,
        storageNotice,
        lastError
      };
    }

    function destroy() {
      destroyed = true;
      activeProcessingOps.clear();
      isProcessing = false;
      localGen++;
      syncGen++;
      primaryHydrateGen++;
      ephemeralAvatar = null;
      setLocalAvatarOverride(false);
      cancelAllOutgoing();
      revokeLocalBlobUrl();
      incomingTransfers.forEach(function (tr) {
        if (tr.timer) clearTimer(tr.timer);
        if (tr.abortController) {
          try {
            tr.abortController.abort();
          } catch (_e) {}
        }
      });
      incomingTransfers.clear();
      incomingQueue = [];
      reqRetryTimers.forEach(function (timer) {
        clearTimer(timer);
      });
      reqRetryTimers.clear();
      peerLoaded.forEach(function (loaded) {
        revokeBlobUrl(loaded.blobUrl);
      });
      peerLoaded.clear();
      peerAnnouncements.clear();
      peerFailedHashes.clear();
      peerSkippedByLimit.clear();
      controlRate.clear();
      peerGen.clear();
    }

    return {
      addLocalAvatarFile,
      addLocalAvatarFiles,
      addLocalAvatarBytes,
      removeLocalAvatar,
      reorderLocalAvatars,
      reorderLocalAvatarsByHash,
      selectLocalAvatarFile,
      selectLocalAvatarBytes,
      wearAvatarFromUrl,
      setSiteOverrideAvatar,
      clearSiteOverride,
      getSiteOverride,
      saveAvatarFromUrl,
      hasSavedAvatarUrl,
      isWearingUrl,
      useGuest,
      setMaxPeerAvatarBytes,
      getMaxPeerAvatarBytes,
      applyClientPreferences,
      syncFromClient,
      restoreFromLocalStore,
      handlePeerJoin,
      handlePeerChannelOpen,
      handlePeerLeave,
      handlePeerBlock,
      handlePeerMessage,
      handleRoomReady,
      handleRoomDisconnect,
      getMenuItems,
      getState,
      destroy
    };
  }

  if (typeof AFRAME !== 'undefined' && AFRAME && typeof AFRAME.registerComponent === 'function') {
    AFRAME.registerComponent('aw-sharing', {
      schema: {
        rig: { type: 'string', default: '#rig' },
        chunkIntervalMs: { type: 'int', default: 10 },
        allowLocalhost: { type: 'boolean', default: false }
      },

      init: function () {
        const self = this;
        const scene = this.el;
        this._panelRegistered = false;
        this._fileInput = null;

        this._ensureFileInput = function () {
          if (self._fileInput) return self._fileInput;
          const doc = global.document;
          if (!doc || typeof doc.createElement !== 'function') return null;
          const input = doc.createElement('input');
          input.type = 'file';
          input.multiple = true;
          input.accept = '.glb,.vrm,model/gltf-binary';
          input.style.display = 'none';
          input.setAttribute('aria-hidden', 'true');
          input.tabIndex = -1;
          self._onFileChange = function () {
            const files = input.files ? Array.prototype.slice.call(input.files) : [];
            input.value = '';
            if (files.length === 0 || !self._controller) return;
            self._controller.addLocalAvatarFiles(files);
          };
          self._onFileCancel = function () {
            input.value = '';
          };
          input.addEventListener('change', self._onFileChange);
          input.addEventListener('cancel', self._onFileCancel);
          if (doc.body) {
            doc.body.appendChild(input);
          }
          self._fileInput = input;
          return input;
        };

        this._openFileChooser = function () {
          const input = self._ensureFileInput();
          if (!input) return;
          input.value = '';
          input.click();
        };

        this._controller = createSharingController({
          chunkIntervalMs: this.data.chunkIntervalMs,
          allowLocalhost: Boolean(this.data.allowLocalhost),
          getRoom: function () {
            return global.AWorldsRoom || null;
          },
          getClient: function () {
            return global.AWorldsClient || null;
          },
          openFileChooser: this._openFileChooser,
          setLocalAvatarOverride: function (enabled) {
            const rigEl = self.data.rig && global.document ? global.document.querySelector(self.data.rig) : null;
            if (!rigEl) return;
            if (enabled) rigEl.setAttribute('data-aw-avatar-override', 'true');
            else rigEl.removeAttribute('data-aw-avatar-override');
          },
          applyLocalAvatar: function (blobUrl) {
            const rigEl = self.data.rig && global.document ? global.document.querySelector(self.data.rig) : null;
            if (!rigEl) return;
            rigEl.setAttribute('aw-avatar', 'src', blobUrl || '');
          },
          applyRemoteAvatar: function (peerId, blobUrl) {
            const room = global.AWorldsRoom;
            const rigEl = room && typeof room.rig === 'function' ? room.rig(peerId) : null;
            if (!rigEl) return;
            rigEl.setAttribute('aw-avatar', 'src', blobUrl || '');
          },
          emitEvent: function (name, detail) {
            scene.emit(name, detail, true);
          },
          onStateChange: function () {
            self._syncMenu();
          }
        });

        this._onPeerJoin = function (evt) {
          const id = evt && evt.detail && evt.detail.id;
          if (id) self._controller.handlePeerJoin(id);
        };
        this._onPeerChannelOpen = function (evt) {
          const id = evt && evt.detail && evt.detail.id;
          if (id) self._controller.handlePeerChannelOpen(id);
        };
        this._onPeerLeave = function (evt) {
          const id = evt && evt.detail && evt.detail.id;
          if (id) self._controller.handlePeerLeave(id);
        };
        this._onPeerBlock = function (evt) {
          const d = evt && evt.detail;
          if (d && d.id) self._controller.handlePeerBlock(d.id, Boolean(d.blocked));
        };
        this._onPeerMessage = function (evt) {
          const d = evt && evt.detail;
          if (d && d.kind === 'avatar' && d.id) {
            self._controller.handlePeerMessage(d.id, d.data);
          }
        };
        this._onRoomReady = function () {
          self._controller.handleRoomReady();
        };
        this._onRoomDisconnect = function () {
          self._controller.handleRoomDisconnect();
        };
        this._onClientChange = function (evt) {
          const client = global.AWorldsClient;
          const st =
            (evt && evt.detail) || (client && typeof client.getState === 'function' ? client.getState() : null);
          const avatarList =
            client && typeof client.getAvatarList === 'function'
              ? client.getAvatarList()
              : client && typeof client.getAvatarData === 'function' && client.getAvatarData()
                ? [client.getAvatarData()]
                : [];
          self._controller.syncFromClient(st, avatarList);
        };
        this._onComponentInitialized = function (evt) {
          if (evt && evt.detail && evt.detail.name === 'aw-menu') {
            self._registerMenuPanel();
          }
        };
        this._onSceneLoaded = function () {
          self._registerMenuPanel();
          self._syncInitialClient();
        };
        this._syncInitialClient = function () {
          const client = global.AWorldsClient;
          if (client && typeof client.getState === 'function') {
            const st = client.getState();
            const avatarList =
              typeof client.getAvatarList === 'function'
                ? client.getAvatarList()
                : typeof client.getAvatarData === 'function' && client.getAvatarData()
                  ? [client.getAvatarData()]
                  : [];
            self._controller.syncFromClient(st, avatarList);
          } else {
            self._controller.syncFromClient(null, null);
          }
        };

        scene.addEventListener('aw-peer-join', this._onPeerJoin);
        scene.addEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
        scene.addEventListener('aw-room-disconnect', this._onRoomDisconnect);
        scene.addEventListener('aw-client-change', this._onClientChange);
        scene.addEventListener('aw-peer-leave', this._onPeerLeave);
        scene.addEventListener('aw-peer-block', this._onPeerBlock);
        scene.addEventListener('aw-peer-message', this._onPeerMessage);
        scene.addEventListener('aw-room-ready', this._onRoomReady);
        scene.addEventListener('componentinitialized', this._onComponentInitialized);
        scene.addEventListener('loaded', this._onSceneLoaded);
        this._registerMenuPanel();
        if (scene.hasLoaded) {
          this._syncInitialClient();
        }
      },

      _registerMenuPanel: function () {
        const menu = this.el.components && this.el.components['aw-menu'];
        if (!menu || typeof menu.registerPanel !== 'function') return;
        const self = this;
        menu.registerPanel({
          id: 'avatars',
          title: 'Avatars',
          order: 30,
          getItems: function () {
            return self._controller ? self._controller.getMenuItems() : [];
          }
        });
        this._panelRegistered = true;
      },

      _syncMenu: function () {
        if (!this._panelRegistered) this._registerMenuPanel();
        const menu = this.el.components && this.el.components['aw-menu'];
        if (menu && typeof menu.refresh === 'function') menu.refresh();
      },

      chooseFile: function () {
        this._openFileChooser();
      },
      addLocalAvatarFile: function (file) {
        return this._controller.addLocalAvatarFile(file);
      },
      addLocalAvatarFiles: function (files) {
        return this._controller.addLocalAvatarFiles(files);
      },
      addLocalAvatarBytes: function (bytes, name) {
        return this._controller.addLocalAvatarBytes(bytes, name);
      },
      removeLocalAvatar: function (sha256) {
        return this._controller.removeLocalAvatar(sha256);
      },
      reorderLocalAvatars: function (fromIndex, toIndex) {
        return this._controller.reorderLocalAvatars(fromIndex, toIndex);
      },
      selectLocalAvatarFile: function (file) {
        return this._controller.selectLocalAvatarFile(file);
      },
      selectLocalAvatarBytes: function (bytes, name) {
        return this._controller.selectLocalAvatarBytes(bytes, name);
      },
      wearAvatarFromUrl: function (url, options) {
        return this._controller.wearAvatarFromUrl(url, options);
      },
      saveAvatarFromUrl: function (url, options) {
        return this._controller.saveAvatarFromUrl(url, options);
      },
      setSiteOverrideAvatar: function (url, options) {
        return this._controller.setSiteOverrideAvatar(url, options);
      },
      clearSiteOverride: function () {
        return this._controller.clearSiteOverride();
      },
      getSiteOverride: function () {
        return this._controller.getSiteOverride();
      },
      hasSavedAvatarUrl: function (url) {
        return this._controller.hasSavedAvatarUrl(url);
      },
      isWearingUrl: function (url) {
        return this._controller.isWearingUrl(url);
      },
      useGuest: function () {
        return this._controller.useGuest();
      },
      setMaxPeerAvatarBytes: function (bytes) {
        return this._controller.setMaxPeerAvatarBytes(bytes);
      },
      getMaxPeerAvatarBytes: function () {
        return this._controller.getMaxPeerAvatarBytes();
      },
      applyClientPreferences: function (prefs) {
        return this._controller.applyClientPreferences(prefs);
      },
      getState: function () {
        return this._controller.getState();
      },

      remove: function () {
        const scene = this.el;
        scene.removeEventListener('aw-peer-join', this._onPeerJoin);
        scene.removeEventListener('aw-peer-channel-open', this._onPeerChannelOpen);
        scene.removeEventListener('aw-room-disconnect', this._onRoomDisconnect);
        scene.removeEventListener('aw-client-change', this._onClientChange);
        scene.removeEventListener('aw-peer-leave', this._onPeerLeave);
        scene.removeEventListener('aw-peer-block', this._onPeerBlock);
        scene.removeEventListener('aw-peer-message', this._onPeerMessage);
        scene.removeEventListener('aw-room-ready', this._onRoomReady);
        scene.removeEventListener('componentinitialized', this._onComponentInitialized);
        scene.removeEventListener('loaded', this._onSceneLoaded);
        if (this._fileInput) {
          this._fileInput.removeEventListener('change', this._onFileChange);
          this._fileInput.removeEventListener('cancel', this._onFileCancel);
          if (this._fileInput.parentNode) {
            this._fileInput.parentNode.removeChild(this._fileInput);
          }
          this._fileInput = null;
        }
        const menu = scene.components && scene.components['aw-menu'];
        if (menu && typeof menu.unregisterPanel === 'function') {
          menu.unregisterPanel('avatars');
        }
        if (this._controller) {
          this._controller.destroy();
          this._controller = null;
        }
      }
    });
  }

  global.AWorldsSharing = {
    WIRE_VERSION,
    PEER_LIMIT_STOPS,
    DEFAULT_MAX_PEER_AVATAR_BYTES,
    ALLOWED_EXTENSIONS,
    MAX_WIRE_JSON_BYTES,
    validatePublicAvatarUrl,
    parseAndValidateGlb,
    validateGlb,
    stripAndReconstructGlb,
    inspectImageBytes,
    stripImageMetadata,
    createLocalAvatarStore,
    createSharingController
  };
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
