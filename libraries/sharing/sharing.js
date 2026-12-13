/*
 * A-Worlds Avatar Sharing (`aw-sharing`)
 *
 * Opt-in peer avatar sharing over `window.AWorldsRoom` (presence.js):
 *   - Disabled by default on load (others see the built-in guest robot).
 *   - Public URL mode: offers HTTPS URL + SHA-256 hash; recipients must
 *     explicitly consent after an IP-exposure warning before any fetch.
 *   - Stripped nearby mode: conservatively reconstructs a metadata-free,
 *     memory-only GLB copy and streams paced chunks over WebRTC only to
 *     consenting peers; discarded on departure, block, or revoke.
 *   - Enforces strict SHA-256 verification, zero embedded external URIs,
 *     binary image header checks, and byte/mesh/texture/light budgets.
 */
(function (global) {
  'use strict';

  var GLB_MAGIC = 0x46546c67; // 'glTF'
  var GLB_VERSION = 2;
  var CHUNK_JSON = 0x4e4f534a; // 'JSON'
  var CHUNK_BIN = 0x004e4942; // 'BIN\0'

  var WIRE_VERSION = 1;
  var MAX_WIRE_JSON_BYTES = 12288; // Leave headroom under room's 16 KiB limit
  var DEFAULT_CHUNK_BYTES = 6144; // 6 KiB raw -> 8192 B base64 -> ~8.3 KiB JSON
  var MAX_URL_LENGTH = 2048;

  var DEFAULT_BUDGETS = Object.freeze({
    maxBytes: 4 * 1024 * 1024,
    maxNearbyBytes: 2.5 * 1024 * 1024,
    maxJsonBytes: 512 * 1024,
    maxNodes: 256,
    maxMeshes: 64,
    maxPrimitives: 128,
    maxVertices: 65536,
    maxTriangles: 50000,
    maxMorphTargets: 16,
    maxMaterials: 32,
    maxSkins: 8,
    maxJoints: 160,
    maxAnimations: 16,
    maxAccessors: 512,
    maxBufferViews: 512,
    maxTextures: 16,
    maxTextureDimension: 2048,
    maxTexturePixels: 8 * 1024 * 1024,
    maxLights: 4,
    maxLightIntensity: 50,
    maxLightRange: 10
  });

  var ALLOWED_EXTENSIONS = Object.freeze({
    KHR_materials_unlit: true,
    KHR_materials_emissive_strength: true,
    KHR_materials_specular: true,
    KHR_materials_ior: true,
    KHR_materials_pbrSpecularGlossiness: true,
    KHR_texture_transform: true,
    KHR_lights_punctual: true,
    VRMC_vrm: true,
    VRM: true,
    VRMC_node_constraint: true
  });

  var COMPONENT_BYTES = {
    5120: 1, // BYTE
    5121: 1, // UNSIGNED_BYTE
    5122: 2, // SHORT
    5123: 2, // UNSIGNED_SHORT
    5125: 4, // UNSIGNED_INT
    5126: 4  // FLOAT
  };

  var TYPE_COMPONENTS = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
    MAT2: 4,
    MAT3: 9,
    MAT4: 16
  };

  var PNG_KEEP_CHUNKS = {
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

  var HEX_SHA256_RE = /^[0-9a-f]{64}$/;
  var BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

  function mergeBudgets(overrides) {
    var out = {};
    var keys = Object.keys(DEFAULT_BUDGETS);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var defVal = DEFAULT_BUDGETS[k];
      var ov = overrides && overrides[k];
      out[k] = (typeof ov === 'number' && isFinite(ov) && ov >= 0) ? Math.min(ov, defVal * 2) : defVal;
    }
    return out;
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

  function shortPeerId(id) {
    var s = String(id || '').replace(/[^\x20-\x7e]/g, '').trim();
    if (!s) return 'peer';
    return s.length > 10 ? s.slice(0, 10) : s;
  }

  function isSafeInt(v) {
    return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 0 && v <= 0x7fffffff;
  }

  function readAscii(bytes, offset, len) {
    var s = '';
    for (var i = 0; i < len; i++) s += String.fromCharCode(bytes[offset + i]);
    return s;
  }

  function bytesToBase64(bytes) {
    var bin = '';
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      var sub = bytes.subarray(i, Math.min(i + step, bytes.length));
      bin += String.fromCharCode.apply(null, sub);
    }
    return global.btoa(bin);
  }

  function base64ToBytes(b64, maxDecodedBytes) {
    if (typeof b64 !== 'string' || b64.length === 0 || (b64.length % 4) !== 0) return null;
    if (!BASE64_RE.test(b64)) return null;
    var pad = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
    var est = (b64.length / 4) * 3 - pad;
    if (typeof maxDecodedBytes === 'number' && est > maxDecodedBytes) return null;
    try {
      var bin = global.atob(b64);
      if (typeof maxDecodedBytes === 'number' && bin.length > maxDecodedBytes) return null;
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (_err) {
      return null;
    }
  }

  function sha256Hex(input) {
    var bytes = toUint8Array(input);
    if (!bytes) return Promise.reject(new Error('Expected binary input for SHA-256'));
    var subtle = global.crypto && global.crypto.subtle;
    if (!subtle || typeof subtle.digest !== 'function') {
      return Promise.reject(new Error('WebCrypto SHA-256 unavailable'));
    }
    var copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return subtle.digest('SHA-256', copy.buffer).then(function (hashBuf) {
      var arr = new Uint8Array(hashBuf);
      var hex = '';
      for (var i = 0; i < arr.length; i++) {
        hex += arr[i].toString(16).padStart(2, '0');
      }
      return hex;
    });
  }

  /* ---------- Strict public HTTPS URL validation ---------- */

  function isPrivateOrLocalHost(hostname) {
    var h = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!h) return true;
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
      return true;
    }
    // IPv6 literal (URL.hostname keeps brackets in browser/Node)
    if (h.startsWith('[') && h.endsWith(']')) {
      var v6 = h.slice(1, -1).toLowerCase();
      if (v6 === '::1' || v6 === '::' || v6.startsWith('fe80:') || v6.startsWith('fc') || v6.startsWith('fd')) {
        return true;
      }
      if (v6.startsWith('::ffff:')) {
        var mapped = v6.slice(7);
        if (isPrivateOrLocalHost(mapped)) return true;
      }
      return false;
    }
    // IPv4 dotted quad
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (m) {
      var a = Number(m[1]), b = Number(m[2]), c = Number(m[3]), d = Number(m[4]);
      if (a > 255 || b > 255 || c > 255 || d > 255) return true;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
      if (a >= 224) return true; // multicast/reserved
      return false;
    }
    // Reject single-label hostnames and integer/hex IP tricks
    if (h.indexOf('.') === -1) return true;
    if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
    return false;
  }

  function validatePublicAvatarUrl(rawUrl, options) {
    var allowLocalhost = !!(options && options.allowLocalhost);
    if (typeof rawUrl !== 'string') return { ok: false, reason: 'URL must be a string' };
    var trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
      return { ok: false, reason: 'Invalid URL characters or length' };
    }
    var parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_err) {
      return { ok: false, reason: 'Malformed URL' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Only HTTPS avatar URLs are allowed' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, reason: 'Embedded URL credentials are not allowed' };
    }
    if (isPrivateOrLocalHost(parsed.hostname)) {
      var hostLower = parsed.hostname.toLowerCase();
      var isLoopback = hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '[::1]';
      if (!(allowLocalhost && isLoopback)) {
        return { ok: false, reason: 'Avatar URL must use a public HTTPS host' };
      }
    }
    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      host: parsed.host
    };
  }

  /* ---------- Embedded image binary inspection & metadata stripping ---------- */

  function inspectPng(bytes) {
    if (bytes.length < 33) return { ok: false, reason: 'PNG truncated' };
    var sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (var s = 0; s < 8; s++) {
      if (bytes[s] !== sig[s]) return { ok: false, reason: 'Invalid PNG signature' };
    }
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var pos = 8;
    var width = 0;
    var height = 0;
    var sawIhdr = false;
    var sawIdat = false;
    var sawIend = false;
    var chunkCount = 0;
    while (pos < bytes.length) {
      if (pos + 12 > bytes.length) return { ok: false, reason: 'PNG chunk truncated' };
      if (++chunkCount > 4096) return { ok: false, reason: 'Too many PNG chunks' };
      var len = dv.getUint32(pos, false);
      if (len > 0x7fffffff || pos + 12 + len > bytes.length) {
        return { ok: false, reason: 'PNG chunk length out of bounds' };
      }
      var type = readAscii(bytes, pos + 4, 4);
      if (!/^[A-Za-z]{4}$/.test(type)) return { ok: false, reason: 'Invalid PNG chunk type' };
      if (!sawIhdr) {
        if (type !== 'IHDR' || len !== 13) return { ok: false, reason: 'PNG must begin with valid IHDR' };
        width = dv.getUint32(pos + 8, false);
        height = dv.getUint32(pos + 12, false);
        var bitDepth = bytes[pos + 16];
        var colorType = bytes[pos + 17];
        var comp = bytes[pos + 18];
        var filt = bytes[pos + 19];
        var interlace = bytes[pos + 20];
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
    return { ok: true, mimeType: 'image/png', width: width, height: height };
  }

  function stripPngMetadata(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var kept = [bytes.subarray(0, 8)];
    var total = 8;
    var pos = 8;
    while (pos + 12 <= bytes.length) {
      var len = dv.getUint32(pos, false);
      var type = readAscii(bytes, pos + 4, 4);
      var end = pos + 12 + len;
      if (PNG_KEEP_CHUNKS[type]) {
        kept.push(bytes.subarray(pos, end));
        total += (end - pos);
      }
      pos = end;
      if (type === 'IEND') break;
    }
    var out = new Uint8Array(total);
    var off = 0;
    for (var i = 0; i < kept.length; i++) {
      out.set(kept[i], off);
      off += kept[i].length;
    }
    return out;
  }

  function inspectJpeg(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      return { ok: false, reason: 'Invalid JPEG SOI' };
    }
    var pos = 2;
    var width = 0;
    var height = 0;
    var foundSof = false;
    var foundSos = false;
    var segCount = 0;
    while (pos < bytes.length) {
      if (++segCount > 2048) return { ok: false, reason: 'Too many JPEG segments' };
      if (bytes[pos] !== 0xff) return { ok: false, reason: 'Malformed JPEG marker' };
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) return { ok: false, reason: 'Truncated JPEG marker' };
      var marker = bytes[pos++];
      if (marker === 0xd9) break; // EOI
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) continue;
      if (pos + 2 > bytes.length) return { ok: false, reason: 'Truncated JPEG segment length' };
      var segLen = (bytes[pos] << 8) | bytes[pos + 1];
      if (segLen < 2 || pos + segLen > bytes.length) {
        return { ok: false, reason: 'JPEG segment length out of bounds' };
      }
      // SOF0..SOF3 (baseline/extended/progressive/lossless)
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        if (segLen < 8) return { ok: false, reason: 'Truncated JPEG SOF' };
        height = (bytes[pos + 3] << 8) | bytes[pos + 4];
        width = (bytes[pos + 5] << 8) | bytes[pos + 6];
        foundSof = true;
      }
      pos += segLen;
      if (marker === 0xda) { // SOS - scan entropy stream until EOI
        foundSos = true;
        break;
      }
    }
    if (!foundSof || !foundSos) return { ok: false, reason: 'Incomplete JPEG image' };
    // Verify JPEG ends cleanly with EOI (FF D9)
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
      return { ok: false, reason: 'JPEG missing trailing EOI' };
    }
    return { ok: true, mimeType: 'image/jpeg', width: width, height: height };
  }

  function stripJpegMetadata(bytes) {
    var parts = [bytes.subarray(0, 2)];
    var total = 2;
    var pos = 2;
    while (pos < bytes.length) {
      var segStart = pos;
      if (bytes[pos] !== 0xff) break;
      while (pos < bytes.length && bytes[pos] === 0xff) pos++;
      if (pos >= bytes.length) break;
      var marker = bytes[pos++];
      if (marker === 0xd9) {
        var eoi = bytes.subarray(segStart, pos);
        parts.push(eoi);
        total += eoi.length;
        break;
      }
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
        var standalone = bytes.subarray(segStart, pos);
        parts.push(standalone);
        total += standalone.length;
        continue;
      }
      if (pos + 2 > bytes.length) break;
      var segLen = (bytes[pos] << 8) | bytes[pos + 1];
      var segEnd = pos + segLen;
      if (marker === 0xda) {
        // Keep SOS and entire entropy stream to EOI
        var tail = bytes.subarray(segStart);
        parts.push(tail);
        total += tail.length;
        break;
      }
      // Drop APP1..APP15 (EXIF/XMP/IPTC/ICC) and COM (0xFE)
      var isMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
      if (!isMeta) {
        var seg = bytes.subarray(segStart, segEnd);
        parts.push(seg);
        total += seg.length;
      }
      pos = segEnd;
    }
    var out = new Uint8Array(total);
    var off = 0;
    for (var i = 0; i < parts.length; i++) {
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
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var riffSize = dv.getUint32(4, true);
    if (riffSize + 8 !== bytes.length) return { ok: false, reason: 'WebP RIFF size mismatch' };
    var chunkType = readAscii(bytes, 12, 4);
    var chunkSize = dv.getUint32(16, true);
    if (20 + chunkSize > bytes.length) return { ok: false, reason: 'WebP chunk truncated' };
    var width = 0;
    var height = 0;
    if (chunkType === 'VP8 ') {
      if (chunkSize < 10) return { ok: false, reason: 'WebP VP8 truncated' };
      if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
        return { ok: false, reason: 'Invalid WebP VP8 start code' };
      }
      width = dv.getUint16(26, true) & 0x3fff;
      height = dv.getUint16(28, true) & 0x3fff;
    } else if (chunkType === 'VP8L') {
      if (chunkSize < 5 || bytes[20] !== 0x2f) return { ok: false, reason: 'Invalid WebP VP8L header' };
      var bits = dv.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (chunkType === 'VP8X') {
      if (chunkSize < 10) return { ok: false, reason: 'Invalid WebP VP8X header' };
      width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
      height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    } else {
      return { ok: false, reason: 'Unsupported WebP chunk: ' + chunkType };
    }
    return { ok: true, mimeType: 'image/webp', width: width, height: height };
  }

  function stripWebpMetadata(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var chunks = [];
    var total = 12; // RIFF + size + WEBP
    var pos = 12;
    while (pos + 8 <= bytes.length) {
      var type = readAscii(bytes, pos, 4);
      var size = dv.getUint32(pos + 4, true);
      var padded = size + (size & 1);
      var end = pos + 8 + padded;
      if (end > bytes.length) break;
      if (type !== 'EXIF' && type !== 'XMP ' && type !== 'ICCP') {
        var copy = bytes.slice(pos, end);
        if (type === 'VP8X' && copy.length >= 12) {
          // Clear ICC (bit 5), EXIF (bit 3), XMP (bit 2) flags
          copy[8] = copy[8] & ~(0x20 | 0x08 | 0x04);
        }
        chunks.push(copy);
        total += copy.length;
      }
      pos = end;
    }
    var out = new Uint8Array(total);
    out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    new DataView(out.buffer).setUint32(4, total - 8, true);
    out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    var off = 12;
    for (var i = 0; i < chunks.length; i++) {
      out.set(chunks[i], off);
      off += chunks[i].length;
    }
    return out;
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
    return { ok: false, reason: 'Unsupported embedded image format (only PNG, JPEG, WebP allowed)' };
  }

  function stripImageMetadata(bytes, mimeType) {
    if (mimeType === 'image/png') return stripPngMetadata(bytes);
    if (mimeType === 'image/jpeg') return stripJpegMetadata(bytes);
    if (mimeType === 'image/webp') return stripWebpMetadata(bytes);
    return bytes;
  }

  /* ---------- Strict GLB parser, validator, and budgeter ---------- */

  function hasUnsafeJsonKeyOrUri(value, depth) {
    if (depth > 32) return 'JSON nesting too deep';
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        var arrErr = hasUnsafeJsonKeyOrUri(value[i], depth + 1);
        if (arrErr) return arrErr;
      }
      return null;
    }
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        return 'Disallowed prototype key in glTF JSON';
      }
      if (key === 'uri') {
        return 'External or embedded URI references are not allowed in shared GLB';
      }
      var err = hasUnsafeJsonKeyOrUri(value[key], depth + 1);
      if (err) return err;
    }
    return null;
  }

  function checkExtensionsObject(extObj) {
    if (extObj === undefined) return null;
    if (!extObj || typeof extObj !== 'object' || Array.isArray(extObj)) {
      return 'Malformed extensions object';
    }
    var keys = Object.keys(extObj);
    for (var i = 0; i < keys.length; i++) {
      if (!ALLOWED_EXTENSIONS[keys[i]]) {
        return 'Unsupported glTF extension: ' + keys[i];
      }
    }
    return null;
  }

  function parseAndValidateGlb(input, budgetOverrides) {
    var budgets = mergeBudgets(budgetOverrides);
    var bytes = toUint8Array(input);
    if (!bytes || bytes.byteLength < 12) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB smaller than 12-byte header' };
    }
    if (bytes.byteLength > budgets.maxBytes) {
      return { ok: false, code: 'BUDGET_BYTES', reason: 'GLB exceeds byte budget (' + bytes.byteLength + ' > ' + budgets.maxBytes + ')' };
    }
    if ((bytes.byteLength % 4) !== 0) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB byte length is not 4-byte aligned' };
    }
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== GLB_MAGIC) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid GLB magic header' };
    }
    if (dv.getUint32(4, true) !== GLB_VERSION) {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Only glTF 2.0 GLB is supported' };
    }
    if (dv.getUint32(8, true) !== bytes.byteLength) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB header length mismatch' };
    }
    if (bytes.byteLength < 20) {
      return { ok: false, code: 'MALFORMED', reason: 'Missing GLB JSON chunk' };
    }

    var jsonLen = dv.getUint32(12, true);
    var jsonType = dv.getUint32(16, true);
    if (jsonType !== CHUNK_JSON || (jsonLen % 4) !== 0 || jsonLen === 0) {
      return { ok: false, code: 'MALFORMED', reason: 'First GLB chunk must be aligned JSON' };
    }
    if (jsonLen > budgets.maxJsonBytes) {
      return { ok: false, code: 'BUDGET_JSON', reason: 'GLB JSON chunk exceeds budget' };
    }
    if (20 + jsonLen > bytes.byteLength) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB JSON chunk out of bounds' };
    }

    var bin = new Uint8Array(0);
    var binOffset = 20 + jsonLen;
    if (binOffset < bytes.byteLength) {
      if (binOffset + 8 > bytes.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Truncated BIN chunk header' };
      }
      var binLen = dv.getUint32(binOffset, true);
      var binType = dv.getUint32(binOffset + 4, true);
      if (binType !== CHUNK_BIN || (binLen % 4) !== 0) {
        return { ok: false, code: 'MALFORMED', reason: 'Second GLB chunk must be aligned BIN' };
      }
      if (binOffset + 8 + binLen !== bytes.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Unexpected trailing chunks or bytes in GLB' };
      }
      bin = bytes.subarray(binOffset + 8, binOffset + 8 + binLen);
    }

    var jsonText;
    try {
      jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLen));
    } catch (_err) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid UTF-8 in GLB JSON chunk' };
    }

    var json;
    try {
      json = JSON.parse(jsonText);
    } catch (_err) {
      return { ok: false, code: 'MALFORMED', reason: 'Invalid JSON in GLB' };
    }
    if (!json || typeof json !== 'object' || Array.isArray(json)) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB JSON root must be an object' };
    }

    var keyErr = hasUnsafeJsonKeyOrUri(json, 0);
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

    // Strict extensions allowlist
    var extLists = [json.extensionsRequired, json.extensionsUsed];
    for (var el = 0; el < extLists.length; el++) {
      var list = extLists[el];
      if (list === undefined) continue;
      if (!Array.isArray(list)) return { ok: false, code: 'MALFORMED', reason: 'Malformed extension list' };
      for (var ei = 0; ei < list.length; ei++) {
        if (typeof list[ei] !== 'string' || !ALLOWED_EXTENSIONS[list[ei]]) {
          return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: 'Unsupported glTF extension: ' + String(list[ei]) };
        }
      }
    }
    var topExtErr = checkExtensionsObject(json.extensions);
    if (topExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: topExtErr };

    // Buffers
    var buffers = json.buffers || [];
    if (!Array.isArray(buffers) || buffers.length > 1) {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Shared GLB may contain at most one embedded buffer' };
    }
    var declaredBinLen = 0;
    if (buffers.length === 1) {
      var b0 = buffers[0];
      if (!b0 || typeof b0 !== 'object' || b0.uri !== undefined || !isSafeInt(b0.byteLength)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid embedded buffer descriptor' };
      }
      if (b0.byteLength > bin.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Buffer byteLength exceeds BIN chunk' };
      }
      declaredBinLen = b0.byteLength;
    }

    // BufferViews
    var bufferViews = json.bufferViews || [];
    if (!Array.isArray(bufferViews)) return { ok: false, code: 'MALFORMED', reason: 'Malformed bufferViews' };
    if (bufferViews.length > budgets.maxBufferViews) {
      return { ok: false, code: 'BUDGET_BUFFERVIEWS', reason: 'Too many bufferViews' };
    }
    for (var bvi = 0; bvi < bufferViews.length; bvi++) {
      var bv = bufferViews[bvi];
      if (!bv || typeof bv !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView' };
      var bvExtErr = checkExtensionsObject(bv.extensions);
      if (bvExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: bvExtErr };
      if (bv.buffer !== 0 || buffers.length !== 1) {
        return { ok: false, code: 'MALFORMED', reason: 'bufferView references missing buffer' };
      }
      var bvOff = bv.byteOffset === undefined ? 0 : bv.byteOffset;
      var bvLen = bv.byteLength;
      if (!isSafeInt(bvOff) || !isSafeInt(bvLen) || bvOff + bvLen > declaredBinLen) {
        return { ok: false, code: 'MALFORMED', reason: 'bufferView out of bounds' };
      }
      if (bv.byteStride !== undefined) {
        if (!isSafeInt(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || (bv.byteStride % 4) !== 0) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView byteStride' };
        }
      }
    }

    // Accessors
    var accessors = json.accessors || [];
    if (!Array.isArray(accessors)) return { ok: false, code: 'MALFORMED', reason: 'Malformed accessors' };
    if (accessors.length > budgets.maxAccessors) {
      return { ok: false, code: 'BUDGET_ACCESSORS', reason: 'Too many accessors' };
    }
    for (var ai = 0; ai < accessors.length; ai++) {
      var acc = accessors[ai];
      if (!acc || typeof acc !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor' };
      var accExtErr = checkExtensionsObject(acc.extensions);
      if (accExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: accExtErr };
      var cBytes = COMPONENT_BYTES[acc.componentType];
      var nComps = TYPE_COMPONENTS[acc.type];
      if (!cBytes || !nComps || !isSafeInt(acc.count)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor componentType/type/count' };
      }
      var elemSize = cBytes * nComps;
      if (acc.bufferView !== undefined) {
        if (!isSafeInt(acc.bufferView) || acc.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Accessor bufferView out of range' };
        }
        var accBv = bufferViews[acc.bufferView];
        var accOff = acc.byteOffset === undefined ? 0 : acc.byteOffset;
        if (!isSafeInt(accOff)) return { ok: false, code: 'MALFORMED', reason: 'Invalid accessor byteOffset' };
        var stride = accBv.byteStride !== undefined ? accBv.byteStride : elemSize;
        if (stride < elemSize) return { ok: false, code: 'MALFORMED', reason: 'Accessor stride smaller than element' };
        var span = acc.count === 0 ? 0 : (acc.count - 1) * stride + elemSize;
        if (accOff + span > accBv.byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Accessor exceeds bufferView bounds' };
        }
      }
      if (acc.sparse !== undefined) {
        var sp = acc.sparse;
        if (!sp || typeof sp !== 'object' || !isSafeInt(sp.count) || sp.count > acc.count ||
          !sp.indices || !sp.values) {
          return { ok: false, code: 'MALFORMED', reason: 'Malformed sparse accessor' };
        }
        var spIdxBytes = (sp.indices.componentType === 5121 ? 1 :
          (sp.indices.componentType === 5123 ? 2 : (sp.indices.componentType === 5125 ? 4 : 0)));
        if (!spIdxBytes || !isSafeInt(sp.indices.bufferView) || sp.indices.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid sparse indices bufferView' };
        }
        var spIdxOff = sp.indices.byteOffset === undefined ? 0 : sp.indices.byteOffset;
        if (!isSafeInt(spIdxOff) || spIdxOff + sp.count * spIdxBytes > bufferViews[sp.indices.bufferView].byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Sparse indices out of bounds' };
        }
        if (!isSafeInt(sp.values.bufferView) || sp.values.bufferView >= bufferViews.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid sparse values bufferView' };
        }
        var spValOff = sp.values.byteOffset === undefined ? 0 : sp.values.byteOffset;
        if (!isSafeInt(spValOff) || spValOff + sp.count * elemSize > bufferViews[sp.values.bufferView].byteLength) {
          return { ok: false, code: 'MALFORMED', reason: 'Sparse values out of bounds' };
        }
      }
    }

    // Meshes, primitives, vertices, triangles, morph targets
    var meshes = json.meshes || [];
    if (!Array.isArray(meshes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed meshes' };
    if (meshes.length > budgets.maxMeshes) {
      return { ok: false, code: 'BUDGET_MESHES', reason: 'Mesh count exceeds budget' };
    }
    var materials = json.materials || [];
    if (!Array.isArray(materials) || materials.length > budgets.maxMaterials) {
      return { ok: false, code: 'BUDGET_MATERIALS', reason: 'Material count invalid or exceeds budget' };
    }

    var totalPrimitives = 0;
    var totalVertices = 0;
    var totalTriangles = 0;
    var totalIndices = 0;
    var totalMorphTargets = 0;
    for (var mi = 0; mi < meshes.length; mi++) {
      var mesh = meshes[mi];
      if (!mesh || typeof mesh !== 'object' || !Array.isArray(mesh.primitives)) {
        return { ok: false, code: 'MALFORMED', reason: 'Malformed mesh' };
      }
      var mExtErr = checkExtensionsObject(mesh.extensions);
      if (mExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: mExtErr };
      for (var pi = 0; pi < mesh.primitives.length; pi++) {
        var prim = mesh.primitives[pi];
        if (!prim || typeof prim !== 'object' || !prim.attributes || typeof prim.attributes !== 'object') {
          return { ok: false, code: 'MALFORMED', reason: 'Malformed mesh primitive' };
        }
        var pExtErr = checkExtensionsObject(prim.extensions);
        if (pExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: pExtErr };
        totalPrimitives++;
        if (totalPrimitives > budgets.maxPrimitives) {
          return { ok: false, code: 'BUDGET_PRIMITIVES', reason: 'Primitive count exceeds budget' };
        }
        var mode = prim.mode === undefined ? 4 : prim.mode;
        if (!isSafeInt(mode) || mode > 6) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive mode' };
        }
        var attrKeys = Object.keys(prim.attributes);
        var posAccIdx = prim.attributes.POSITION;
        if (!isSafeInt(posAccIdx) || posAccIdx >= accessors.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Primitive missing valid POSITION accessor' };
        }
        for (var ak = 0; ak < attrKeys.length; ak++) {
          var aIdx = prim.attributes[attrKeys[ak]];
          if (!isSafeInt(aIdx) || aIdx >= accessors.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive attribute accessor' };
          }
        }
        var vCount = accessors[posAccIdx].count;
        totalVertices += vCount;
        if (totalVertices > budgets.maxVertices) {
          return { ok: false, code: 'BUDGET_VERTICES', reason: 'Vertex count exceeds budget' };
        }
        var drawCount = vCount;
        if (prim.indices !== undefined) {
          if (!isSafeInt(prim.indices) || prim.indices >= accessors.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive indices accessor' };
          }
          drawCount = accessors[prim.indices].count;
        }
        totalIndices += drawCount;
        if (totalIndices > budgets.maxTriangles * 3) {
          return { ok: false, code: 'BUDGET_TRIANGLES', reason: 'Index/geometry count exceeds triangle budget' };
        }
        var tris = 0;
        if (mode === 4) tris = Math.floor(drawCount / 3);
        else if (mode === 5 || mode === 6) tris = Math.max(0, drawCount - 2);
        else tris = Math.floor(drawCount / 3);
        totalTriangles += tris;
        if (totalTriangles > budgets.maxTriangles) {
          return { ok: false, code: 'BUDGET_TRIANGLES', reason: 'Triangle count exceeds budget' };
        }
        if (prim.material !== undefined && (!isSafeInt(prim.material) || prim.material >= materials.length)) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid primitive material index' };
        }
        if (prim.targets !== undefined) {
          if (!Array.isArray(prim.targets)) return { ok: false, code: 'MALFORMED', reason: 'Malformed morph targets' };
          totalMorphTargets += prim.targets.length;
          if (totalMorphTargets > budgets.maxMorphTargets) {
            return { ok: false, code: 'BUDGET_MORPHS', reason: 'Morph target count exceeds budget' };
          }
          for (var ti = 0; ti < prim.targets.length; ti++) {
            var tgt = prim.targets[ti];
            if (!tgt || typeof tgt !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid morph target' };
            var tKeys = Object.keys(tgt);
            for (var tk = 0; tk < tKeys.length; tk++) {
              var tAcc = tgt[tKeys[tk]];
              if (!isSafeInt(tAcc) || tAcc >= accessors.length) {
                return { ok: false, code: 'MALFORMED', reason: 'Invalid morph target accessor' };
              }
            }
          }
        }
      }
    }

    // Lights (KHR_lights_punctual)
    var lightDefs = [];
    if (json.extensions && json.extensions.KHR_lights_punctual) {
      var lp = json.extensions.KHR_lights_punctual;
      if (!lp || typeof lp !== 'object' || !Array.isArray(lp.lights)) {
        return { ok: false, code: 'MALFORMED', reason: 'Malformed KHR_lights_punctual' };
      }
      lightDefs = lp.lights;
      if (lightDefs.length > budgets.maxLights) {
        return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light count exceeds budget' };
      }
      for (var li = 0; li < lightDefs.length; li++) {
        var lt = lightDefs[li];
        if (!lt || typeof lt !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid light entry' };
        if (lt.type !== 'point' && lt.type !== 'spot' && lt.type !== 'directional') {
          return { ok: false, code: 'MALFORMED', reason: 'Unsupported light type' };
        }
        var intensity = lt.intensity === undefined ? 1 : lt.intensity;
        if (typeof intensity !== 'number' || !isFinite(intensity) || intensity < 0 || intensity > budgets.maxLightIntensity) {
          return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light intensity exceeds budget' };
        }
        if (lt.range !== undefined) {
          if (typeof lt.range !== 'number' || !isFinite(lt.range) || lt.range <= 0 || lt.range > budgets.maxLightRange) {
            return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light range exceeds budget' };
          }
        }
        if (lt.color !== undefined) {
          if (!Array.isArray(lt.color) || lt.color.length !== 3) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid light color' };
          }
          for (var ci = 0; ci < 3; ci++) {
            if (typeof lt.color[ci] !== 'number' || !isFinite(lt.color[ci]) || lt.color[ci] < 0 || lt.color[ci] > 1) {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid light color channel' };
            }
          }
        }
      }
    }

    // Nodes, hierarchy acyclicity, and light instances
    var nodes = json.nodes || [];
    if (!Array.isArray(nodes) || nodes.length > budgets.maxNodes) {
      return { ok: false, code: 'BUDGET_NODES', reason: 'Node count invalid or exceeds budget' };
    }
    var skins = json.skins || [];
    if (!Array.isArray(skins) || skins.length > budgets.maxSkins) {
      return { ok: false, code: 'BUDGET_SKINS', reason: 'Skin count invalid or exceeds budget' };
    }
    var parentOf = new Int32Array(nodes.length);
    parentOf.fill(-1);
    var lightInstances = 0;
    for (var ni = 0; ni < nodes.length; ni++) {
      var node = nodes[ni];
      if (!node || typeof node !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid node' };
      var nExtErr = checkExtensionsObject(node.extensions);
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
        var lIdx = node.extensions.KHR_lights_punctual.light;
        if (!isSafeInt(lIdx) || lIdx >= lightDefs.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid node light index' };
        }
        lightInstances++;
        if (lightInstances > budgets.maxLights) {
          return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light instance count exceeds budget' };
        }
      }
      if (node.children !== undefined) {
        if (!Array.isArray(node.children)) return { ok: false, code: 'MALFORMED', reason: 'Invalid node children' };
        for (var nci = 0; nci < node.children.length; nci++) {
          var ch = node.children[nci];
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
    // 3-color cycle check (covers disconnected cycles too)
    var color = new Uint8Array(nodes.length);
    for (var start = 0; start < nodes.length; start++) {
      if (color[start] !== 0) continue;
      var stack = [[start, 0]];
      color[start] = 1;
      while (stack.length > 0) {
        var top = stack[stack.length - 1];
        var curr = top[0];
        var cIdx = top[1];
        var chList = nodes[curr].children || [];
        if (cIdx < chList.length) {
          top[1]++;
          var nxt = chList[cIdx];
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

    // Skins
    var totalJoints = 0;
    for (var si = 0; si < skins.length; si++) {
      var sk = skins[si];
      if (!sk || typeof sk !== 'object' || !Array.isArray(sk.joints)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid skin' };
      }
      totalJoints += sk.joints.length;
      if (totalJoints > budgets.maxJoints) {
        return { ok: false, code: 'BUDGET_JOINTS', reason: 'Joint count exceeds budget' };
      }
      for (var ji = 0; ji < sk.joints.length; ji++) {
        if (!isSafeInt(sk.joints[ji]) || sk.joints[ji] >= nodes.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid skin joint node index' };
        }
      }
      if (sk.inverseBindMatrices !== undefined &&
        (!isSafeInt(sk.inverseBindMatrices) || sk.inverseBindMatrices >= accessors.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid skin inverseBindMatrices accessor' };
      }
    }

    // Animations
    var animations = json.animations || [];
    if (!Array.isArray(animations) || animations.length > budgets.maxAnimations) {
      return { ok: false, code: 'BUDGET_ANIMATIONS', reason: 'Animation count invalid or exceeds budget' };
    }
    for (var ani = 0; ani < animations.length; ani++) {
      var anim = animations[ani];
      if (!anim || typeof anim !== 'object' || !Array.isArray(anim.channels) || !Array.isArray(anim.samplers)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid animation' };
      }
      for (var asi = 0; asi < anim.samplers.length; asi++) {
        var asmp = anim.samplers[asi];
        if (!asmp || !isSafeInt(asmp.input) || asmp.input >= accessors.length ||
          !isSafeInt(asmp.output) || asmp.output >= accessors.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation sampler accessor' };
        }
      }
      for (var aci = 0; aci < anim.channels.length; aci++) {
        var ach = anim.channels[aci];
        if (!ach || !isSafeInt(ach.sampler) || ach.sampler >= anim.samplers.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation channel sampler' };
        }
        if (ach.target && ach.target.node !== undefined &&
          (!isSafeInt(ach.target.node) || ach.target.node >= nodes.length)) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation channel target node' };
        }
      }
    }

    // Scenes
    var scenes = json.scenes || [];
    if (!Array.isArray(scenes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed scenes' };
    for (var sci = 0; sci < scenes.length; sci++) {
      var sc = scenes[sci];
      if (!sc || typeof sc !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid scene' };
      if (sc.nodes !== undefined) {
        if (!Array.isArray(sc.nodes)) return { ok: false, code: 'MALFORMED', reason: 'Malformed scene nodes' };
        for (var scni = 0; scni < sc.nodes.length; scni++) {
          if (!isSafeInt(sc.nodes[scni]) || sc.nodes[scni] >= nodes.length) {
            return { ok: false, code: 'MALFORMED', reason: 'Invalid scene node index' };
          }
        }
      }
    }

    // Materials & Textures & Embedded Images
    var images = json.images || [];
    var textures = json.textures || [];
    var samplers = json.samplers || [];
    if (!Array.isArray(images) || !Array.isArray(textures) || !Array.isArray(samplers)) {
      return { ok: false, code: 'MALFORMED', reason: 'Malformed images/textures/samplers' };
    }
    if (images.length > budgets.maxTextures || textures.length > budgets.maxTextures) {
      return { ok: false, code: 'BUDGET_TEXTURES', reason: 'Texture/image count exceeds budget' };
    }

    var totalPixels = 0;
    var imageInfos = [];
    for (var ii = 0; ii < images.length; ii++) {
      var img = images[ii];
      if (!img || typeof img !== 'object' || img.uri !== undefined) {
        return { ok: false, code: 'EXTERNAL_URI', reason: 'Images must be embedded via bufferView without URI' };
      }
      var iExtErr = checkExtensionsObject(img.extensions);
      if (iExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: iExtErr };
      if (!isSafeInt(img.bufferView) || img.bufferView >= bufferViews.length) {
        return { ok: false, code: 'MALFORMED', reason: 'Image bufferView out of range' };
      }
      var imgBv = bufferViews[img.bufferView];
      var imgOff = imgBv.byteOffset === undefined ? 0 : imgBv.byteOffset;
      var imgSlice = bin.subarray(imgOff, imgOff + imgBv.byteLength);
      var info = inspectImageBytes(imgSlice);
      if (!info.ok) {
        return { ok: false, code: 'MALFORMED_IMAGE', reason: info.reason };
      }
      if (img.mimeType && img.mimeType !== info.mimeType) {
        return { ok: false, code: 'MALFORMED_IMAGE', reason: 'Image mimeType does not match binary header' };
      }
      if (info.width < 1 || info.height < 1 ||
        info.width > budgets.maxTextureDimension || info.height > budgets.maxTextureDimension) {
        return { ok: false, code: 'BUDGET_TEXTURE_DIM', reason: 'Texture dimension exceeds budget (' + info.width + 'x' + info.height + ')' };
      }
      totalPixels += info.width * info.height;
      if (totalPixels > budgets.maxTexturePixels) {
        return { ok: false, code: 'BUDGET_TEXTURE_PIXELS', reason: 'Total decoded texture pixels exceed budget' };
      }
      imageInfos.push(info);
    }

    for (var txi = 0; txi < textures.length; txi++) {
      var tx = textures[txi];
      if (!tx || typeof tx !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid texture' };
      var tExtErr = checkExtensionsObject(tx.extensions);
      if (tExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: tExtErr };
      if (tx.source !== undefined && (!isSafeInt(tx.source) || tx.source >= images.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid texture source image index' };
      }
      if (tx.sampler !== undefined && (!isSafeInt(tx.sampler) || tx.sampler >= samplers.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid texture sampler index' };
      }
    }

    for (var mati = 0; mati < materials.length; mati++) {
      var mat = materials[mati];
      if (!mat || typeof mat !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid material' };
      var matExtErr = checkExtensionsObject(mat.extensions);
      if (matExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: matExtErr };
      var badTexRef = false;
      collectMaterialTextureRefs(mat, function (texInfo) {
        if (!texInfo || !isSafeInt(texInfo.index) || texInfo.index >= textures.length) badTexRef = true;
      });
      if (badTexRef) return { ok: false, code: 'MALFORMED', reason: 'Invalid material texture index' };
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
        materials: materials.length,
        skins: skins.length,
        joints: totalJoints,
        animations: animations.length,
        textures: textures.length,
        images: images.length,
        texturePixels: totalPixels,
        lights: lightDefs.length,
        lightInstances: lightInstances
      },
      parsed: {
        json: json,
        bin: bin,
        imageInfos: imageInfos
      }
    };
  }

  function validateGlb(input, budgetOverrides) {
    var res = parseAndValidateGlb(input, budgetOverrides);
    if (!res.ok) return res;
    return { ok: true, stats: res.stats };
  }

  /* ---------- Conservative GLB stripping & binary reconstruction ---------- */

  function cloneStrippingExtras(value, counter) {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      var arr = new Array(value.length);
      for (var i = 0; i < value.length; i++) {
        arr[i] = cloneStrippingExtras(value[i], counter);
      }
      return arr;
    }
    var out = {};
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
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
    var s = name.replace(/[^\x20-\x7e]/g, '').trim();
    if (!s) return undefined;
    return s.length > 64 ? s.slice(0, 64) : s;
  }

  function collectMaterialTextureRefs(mat, callback) {
    if (!mat || typeof mat !== 'object') return;
    var pbr = mat.pbrMetallicRoughness;
    if (pbr) {
      if (pbr.baseColorTexture) callback(pbr.baseColorTexture);
      if (pbr.metallicRoughnessTexture) callback(pbr.metallicRoughnessTexture);
    }
    if (mat.normalTexture) callback(mat.normalTexture);
    if (mat.occlusionTexture) callback(mat.occlusionTexture);
    if (mat.emissiveTexture) callback(mat.emissiveTexture);
    if (mat.extensions) {
      var spec = mat.extensions.KHR_materials_specular;
      if (spec) {
        if (spec.specularTexture) callback(spec.specularTexture);
        if (spec.specularColorTexture) callback(spec.specularColorTexture);
      }
      var sg = mat.extensions.KHR_materials_pbrSpecularGlossiness;
      if (sg) {
        if (sg.diffuseTexture) callback(sg.diffuseTexture);
        if (sg.specularGlossinessTexture) callback(sg.specularGlossinessTexture);
      }
    }
  }

  function collectUsedExtensions(value, set) {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) collectUsedExtensions(value[i], set);
      return;
    }
    if (value.extensions && typeof value.extensions === 'object') {
      var ek = Object.keys(value.extensions);
      for (var j = 0; j < ek.length; j++) set[ek[j]] = true;
    }
    var keys = Object.keys(value);
    for (var k = 0; k < keys.length; k++) {
      if (keys[k] !== 'extensionsUsed' && keys[k] !== 'extensionsRequired') {
        collectUsedExtensions(value[keys[k]], set);
      }
    }
  }

  function stripAndReconstructGlb(input, budgetOverrides) {
    var budgets = mergeBudgets(budgetOverrides);
    var res = parseAndValidateGlb(input, budgets);
    if (!res.ok) return res;

    var origBytes = toUint8Array(input).byteLength;
    var origBin = res.parsed.bin;
    var origImageInfos = res.parsed.imageInfos;
    var counter = { removedExtras: 0 };
    var clean = cloneStrippingExtras(res.parsed.json, counter);

    // Minimal asset block (strips generator, copyright, extras)
    clean.asset = { version: '2.0' };
    delete clean.cameras;

    // Strip identifying metadata & thumbnails from VRM extensions if present
    if (clean.extensions) {
      if (clean.extensions.VRMC_vrm) {
        var v1 = clean.extensions.VRMC_vrm;
        var cleanV1 = {};
        if (typeof v1.specVersion === 'string') cleanV1.specVersion = v1.specVersion;
        if (v1.humanoid) cleanV1.humanoid = v1.humanoid;
        if (v1.firstPerson) cleanV1.firstPerson = v1.firstPerson;
        clean.extensions.VRMC_vrm = cleanV1;
      }
      if (clean.extensions.VRM) {
        var v0 = clean.extensions.VRM;
        var cleanV0 = {};
        if (typeof v0.specVersion === 'string') cleanV0.specVersion = v0.specVersion;
        if (v0.humanoid) cleanV0.humanoid = v0.humanoid;
        if (v0.firstPerson) cleanV0.firstPerson = v0.firstPerson;
        clean.extensions.VRM = cleanV0;
      }
      if (clean.extensions.KHR_lights_punctual && Array.isArray(clean.extensions.KHR_lights_punctual.lights)) {
        for (var li = 0; li < clean.extensions.KHR_lights_punctual.lights.length; li++) {
          delete clean.extensions.KHR_lights_punctual.lights[li].name;
        }
      }
    }

    // Strip non-bone names; sanitize node names (needed for humanoid bone detection)
    var stripNameArrays = ['scenes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'skins', 'animations', 'accessors', 'bufferViews', 'buffers'];
    for (var sni = 0; sni < stripNameArrays.length; sni++) {
      var list = clean[stripNameArrays[sni]];
      if (Array.isArray(list)) {
        for (var j = 0; j < list.length; j++) {
          if (list[j] && typeof list[j] === 'object') delete list[j].name;
        }
      }
    }
    if (Array.isArray(clean.nodes)) {
      for (var ni = 0; ni < clean.nodes.length; ni++) {
        var safeName = sanitizeBoneName(clean.nodes[ni].name);
        if (safeName) clean.nodes[ni].name = safeName;
        else delete clean.nodes[ni].name;
      }
    }

    // Reachability analysis for accessors, textures, images, samplers
    var usedAccessors = {};
    var usedTextures = {};
    var usedImages = {};
    var usedSamplers = {};

    (clean.meshes || []).forEach(function (mesh) {
      (mesh.primitives || []).forEach(function (prim) {
        if (prim.indices !== undefined) usedAccessors[prim.indices] = true;
        var ak = Object.keys(prim.attributes || {});
        for (var i = 0; i < ak.length; i++) usedAccessors[prim.attributes[ak[i]]] = true;
        (prim.targets || []).forEach(function (t) {
          var tk = Object.keys(t);
          for (var i = 0; i < tk.length; i++) usedAccessors[t[tk[i]]] = true;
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
      collectMaterialTextureRefs(mat, function (texInfo) {
        if (isSafeInt(texInfo.index)) usedTextures[texInfo.index] = true;
      });
    });

    var origTextures = clean.textures || [];
    Object.keys(usedTextures).forEach(function (k) {
      var tx = origTextures[Number(k)];
      if (tx) {
        if (isSafeInt(tx.source)) usedImages[tx.source] = true;
        if (isSafeInt(tx.sampler)) usedSamplers[tx.sampler] = true;
      }
    });

    // Compact accessors
    var origAccessors = clean.accessors || [];
    var newAccessors = [];
    var accMap = {};
    for (var ai = 0; ai < origAccessors.length; ai++) {
      if (usedAccessors[ai]) {
        accMap[ai] = newAccessors.length;
        newAccessors.push(origAccessors[ai]);
      }
    }
    var removedAccessors = origAccessors.length - newAccessors.length;
    if (newAccessors.length > 0) clean.accessors = newAccessors;
    else delete clean.accessors;

    // Remap accessor indices
    (clean.meshes || []).forEach(function (mesh) {
      (mesh.primitives || []).forEach(function (prim) {
        if (prim.indices !== undefined) prim.indices = accMap[prim.indices];
        var ak = Object.keys(prim.attributes || {});
        for (var i = 0; i < ak.length; i++) prim.attributes[ak[i]] = accMap[prim.attributes[ak[i]]];
        (prim.targets || []).forEach(function (t) {
          var tk = Object.keys(t);
          for (var i = 0; i < tk.length; i++) t[tk[i]] = accMap[t[tk[i]]];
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

    // Compact samplers, images (stripping metadata), and textures
    var origSamplers = clean.samplers || [];
    var newSamplers = [];
    var smpMap = {};
    for (var spi = 0; spi < origSamplers.length; spi++) {
      if (usedSamplers[spi]) {
        smpMap[spi] = newSamplers.length;
        newSamplers.push(origSamplers[spi]);
      }
    }
    if (newSamplers.length > 0) clean.samplers = newSamplers;
    else delete clean.samplers;

    var origImages = clean.images || [];
    var origBvs = clean.bufferViews || [];
    var newImages = [];
    var strippedImagePayloads = [];
    var imgMap = {};
    var strippedImageBytes = 0;
    for (var ii = 0; ii < origImages.length; ii++) {
      if (!usedImages[ii]) continue;
      var oldBv = origBvs[origImages[ii].bufferView];
      var oldOff = oldBv.byteOffset === undefined ? 0 : oldBv.byteOffset;
      var rawImg = origBin.subarray(oldOff, oldOff + oldBv.byteLength);
      var mime = origImageInfos[ii].mimeType;
      var strippedImg = stripImageMetadata(rawImg, mime);
      strippedImageBytes += Math.max(0, rawImg.byteLength - strippedImg.byteLength);
      imgMap[ii] = newImages.length;
      newImages.push({ mimeType: mime, bufferView: -1 });
      strippedImagePayloads.push(strippedImg);
    }
    var removedImages = origImages.length - newImages.length;

    var newTextures = [];
    var texMap = {};
    for (var txi = 0; txi < origTextures.length; txi++) {
      if (!usedTextures[txi]) continue;
      var tClone = Object.assign({}, origTextures[txi]);
      if (tClone.source !== undefined) tClone.source = imgMap[tClone.source];
      if (tClone.sampler !== undefined) tClone.sampler = smpMap[tClone.sampler];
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

    // Repack BIN chunk tightly from scratch: accessor bufferViews + stripped image payloads
    var newBvs = [];
    var bvMap = {};
    var binParts = [];
    var cursor = 0;

    function appendAligned(slice, target, byteStride) {
      var pad = (4 - (cursor % 4)) % 4;
      if (pad > 0) {
        binParts.push(new Uint8Array(pad));
        cursor += pad;
      }
      var entry = { buffer: 0, byteOffset: cursor, byteLength: slice.byteLength };
      if (byteStride !== undefined) entry.byteStride = byteStride;
      if (target !== undefined) entry.target = target;
      var idx = newBvs.length;
      newBvs.push(entry);
      binParts.push(slice);
      cursor += slice.byteLength;
      return idx;
    }

    function ensureAccessorBv(oldBvIdx) {
      if (bvMap[oldBvIdx] !== undefined) return bvMap[oldBvIdx];
      var oldBv = origBvs[oldBvIdx];
      var off = oldBv.byteOffset === undefined ? 0 : oldBv.byteOffset;
      var slice = origBin.subarray(off, off + oldBv.byteLength);
      var newIdx = appendAligned(slice, oldBv.target, oldBv.byteStride);
      bvMap[oldBvIdx] = newIdx;
      return newIdx;
    }

    for (var na = 0; na < newAccessors.length; na++) {
      var a = newAccessors[na];
      if (a.bufferView !== undefined) a.bufferView = ensureAccessorBv(a.bufferView);
      if (a.sparse) {
        a.sparse.indices.bufferView = ensureAccessorBv(a.sparse.indices.bufferView);
        a.sparse.values.bufferView = ensureAccessorBv(a.sparse.values.bufferView);
      }
    }
    for (var ni2 = 0; ni2 < newImages.length; ni2++) {
      newImages[ni2].bufferView = appendAligned(strippedImagePayloads[ni2], undefined, undefined);
    }

    if (newImages.length > 0) clean.images = newImages;
    else delete clean.images;

    var removedBufferViews = origBvs.length - newBvs.length;
    if (newBvs.length > 0) {
      clean.bufferViews = newBvs;
      var tailPad = (4 - (cursor % 4)) % 4;
      if (tailPad > 0) {
        binParts.push(new Uint8Array(tailPad));
        cursor += tailPad;
      }
      clean.buffers = [{ byteLength: cursor }];
    } else {
      delete clean.bufferViews;
      delete clean.buffers;
    }

    // Recompute extensionsUsed / extensionsRequired strictly from remaining extensions
    var remainingExtSet = {};
    collectUsedExtensions(clean, remainingExtSet);
    var remExts = Object.keys(remainingExtSet);
    if (remExts.length > 0) {
      clean.extensionsUsed = remExts;
      var prevReq = Array.isArray(clean.extensionsRequired) ? clean.extensionsRequired : [];
      var nextReq = prevReq.filter(function (e) { return !!remainingExtSet[e]; });
      if (nextReq.length > 0) clean.extensionsRequired = nextReq;
      else delete clean.extensionsRequired;
    } else {
      delete clean.extensionsUsed;
      delete clean.extensionsRequired;
    }

    // Assemble fresh GLB binary
    var jsonRaw = new TextEncoder().encode(JSON.stringify(clean));
    var jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
    var jsonChunkLen = jsonRaw.byteLength + jsonPad;
    var hasBin = cursor > 0;
    var totalLen = 12 + 8 + jsonChunkLen + (hasBin ? 8 + cursor : 0);

    var out = new Uint8Array(totalLen);
    var outDv = new DataView(out.buffer);
    outDv.setUint32(0, GLB_MAGIC, true);
    outDv.setUint32(4, GLB_VERSION, true);
    outDv.setUint32(8, totalLen, true);
    outDv.setUint32(12, jsonChunkLen, true);
    outDv.setUint32(16, CHUNK_JSON, true);
    out.set(jsonRaw, 20);
    for (var jp = 0; jp < jsonPad; jp++) out[20 + jsonRaw.byteLength + jp] = 0x20;

    if (hasBin) {
      var binHdr = 20 + jsonChunkLen;
      outDv.setUint32(binHdr, cursor, true);
      outDv.setUint32(binHdr + 4, CHUNK_BIN, true);
      var binOff = binHdr + 8;
      for (var bp = 0; bp < binParts.length; bp++) {
        out.set(binParts[bp], binOff);
        binOff += binParts[bp].byteLength;
      }
    }

    var verify = parseAndValidateGlb(out, budgets);
    if (!verify.ok) {
      return { ok: false, code: 'RECONSTRUCT_FAILED', reason: 'Reconstructed GLB failed validation: ' + verify.reason };
    }

    return {
      ok: true,
      bytes: out,
      stats: verify.stats,
      stripped: {
        bytesSaved: Math.max(0, origBytes - out.byteLength),
        removedImages: removedImages,
        removedBufferViews: removedBufferViews,
        removedAccessors: removedAccessors,
        removedExtras: counter.removedExtras,
        strippedImageBytes: strippedImageBytes
      }
    };
  }

  /* ---------- Bounded HTTPS fetch (no cookies, no redirects, hard byte cap) ---------- */

  function fetchBoundedGlb(fetchImpl, url, maxBytes, signal) {
    if (typeof fetchImpl !== 'function') {
      return Promise.reject(new Error('Fetch API unavailable'));
    }
    return fetchImpl(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error',
      signal: signal
    }).then(function (resp) {
      if (!resp || !resp.ok) {
        throw new Error('HTTP ' + (resp ? resp.status : 'error') + ' loading avatar');
      }
      if (resp.redirected) {
        throw new Error('Redirects are not allowed for avatar fetches');
      }
      var cl = resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get('content-length') : null;
      if (cl !== null && /^\d+$/.test(cl.trim()) && Number(cl.trim()) > maxBytes) {
        throw new Error('Avatar response Content-Length exceeds byte budget');
      }
      if (resp.body && typeof resp.body.getReader === 'function') {
        var reader = resp.body.getReader();
        var chunks = [];
        var total = 0;
        function pump() {
          return reader.read().then(function (step) {
            if (step.done) {
              var merged = new Uint8Array(total);
              var off = 0;
              for (var i = 0; i < chunks.length; i++) {
                merged.set(chunks[i], off);
                off += chunks[i].byteLength;
              }
              return merged;
            }
            var val = toUint8Array(step.value);
            if (!val) return pump();
            total += val.byteLength;
            if (total > maxBytes) {
              try { reader.cancel(); } catch (_e) {}
              throw new Error('Avatar response stream exceeded byte budget');
            }
            chunks.push(val);
            return pump();
          });
        }
        return pump();
      }
      return resp.arrayBuffer().then(function (ab) {
        if (ab.byteLength > maxBytes) {
          throw new Error('Avatar response exceeded byte budget');
        }
        return new Uint8Array(ab);
      });
    });
  }

  /* ---------- Core Sharing Controller (room + consent + chunking + menu) ---------- */

  function createSharingController(options) {
    var opts = options || {};
    var budgets = mergeBudgets(opts.budgets);
    var allowLocalhost = !!opts.allowLocalhost;
    var chunkSize = isSafeInt(opts.chunkSize) && opts.chunkSize >= 512 && opts.chunkSize <= 8192
      ? opts.chunkSize
      : DEFAULT_CHUNK_BYTES;
    var chunkIntervalMs = typeof opts.chunkIntervalMs === 'number' && opts.chunkIntervalMs >= 0
      ? opts.chunkIntervalMs : 25;
    var maxBackpressureRetries = typeof opts.maxBackpressureRetries === 'number' ? opts.maxBackpressureRetries : 40;
    var maxConcurrentOutgoing = typeof opts.maxConcurrentOutgoing === 'number' ? opts.maxConcurrentOutgoing : 2;
    var maxConcurrentIncoming = typeof opts.maxConcurrentIncoming === 'number' ? opts.maxConcurrentIncoming : 3;
    var maxTotalIncomingBytes = typeof opts.maxTotalIncomingBytes === 'number'
      ? opts.maxTotalIncomingBytes : 8 * 1024 * 1024;
    var transferTimeoutMs = typeof opts.transferTimeoutMs === 'number' ? opts.transferTimeoutMs : 30000;
    var controlWindowMs = typeof opts.controlWindowMs === 'number' ? opts.controlWindowMs : 10000;
    var maxControlPerWindow = typeof opts.maxControlPerWindow === 'number' ? opts.maxControlPerWindow : 12;

    var fetchImpl = opts.fetch || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    var urlApi = opts.URL || global.URL;
    var BlobCtor = opts.Blob || global.Blob;
    var nowFn = opts.now || function () { return Date.now(); };
    var setTimer = opts.setTimeout || function (fn, ms) { return global.setTimeout(fn, ms); };
    var clearTimer = opts.clearTimeout || function (id) { global.clearTimeout(id); };

    var getRoom = opts.getRoom || function () { return global.AWorldsRoom || null; };
    var getLocalAvatarSrc = opts.getLocalAvatarSrc || function () { return ''; };
    var applyRemoteAvatar = opts.applyRemoteAvatar || function () {};
    var emitEvent = opts.emitEvent || function () {};
    var onStateChange = opts.onStateChange || function () {};

    var shareMode = 'off'; // 'off' | 'public-url' | 'nearby' — NEVER auto-enabled!
    var preparedOffer = null; // { mode, url?, sha256, bytes, totalChunks?, chunkSize?, strippedBytes?, stats }
    var lastError = '';
    var destroyed = false;
    var shareGen = 0;

    // Peer state maps (memory only; cleared on leave/block/destroy)
    var peerOffers = new Map(); // peerId -> { peerId, mode, url?, host?, sha256, bytes, chunks?, chunkSize?, receivedAt }
    var peerLoaded = new Map(); // peerId -> { mode, sha256, blobUrl, host? }
    var incomingTransfers = new Map(); // peerId -> { sha256, totalBytes, totalChunks, chunkSize, chunks: Array, receivedChunks, receivedBytes, timer }
    var incomingFetches = new Map(); // peerId -> AbortController
    var outgoingTransfers = new Map(); // peerId -> { sha256, bytes, totalChunks, chunkSize, nextIdx, retries, timer }
    var outgoingQueue = []; // [{ peerId, sha256 }]
    var controlRate = new Map(); // peerId -> number[] timestamps
    var peerGen = new Map(); // peerId -> monotonic generation counter

    function bumpPeerGen(peerId) {
      var next = (peerGen.get(peerId) || 0) + 1;
      peerGen.set(peerId, next);
      return next;
    }

    function currentPeerGen(peerId) {
      return peerGen.get(peerId) || 0;
    }

    function notify() {
      if (!destroyed) onStateChange();
    }

    function revokeBlobUrl(blobUrl) {
      if (blobUrl && urlApi && typeof urlApi.revokeObjectURL === 'function') {
        try { urlApi.revokeObjectURL(blobUrl); } catch (_e) {}
      }
    }

    function createBlobUrl(bytes) {
      if (!BlobCtor || !urlApi || typeof urlApi.createObjectURL !== 'function') {
        throw new Error('Blob/URL API unavailable');
      }
      var blob = new BlobCtor([bytes], { type: 'model/gltf-binary' });
      return urlApi.createObjectURL(blob);
    }

    function safeSend(peerId, payload) {
      var room = getRoom();
      if (!room || typeof room.send !== 'function') return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      var encoded = JSON.stringify(payload);
      if (encoded.length > MAX_WIRE_JSON_BYTES) return false;
      return !!room.send(peerId, 'avatar', payload);
    }

    function isKnownUnblockedPeer(peerId) {
      var room = getRoom();
      if (!room || typeof peerId !== 'string' || !peerId) return false;
      if (typeof room.localId === 'function' && peerId === room.localId()) return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      if (typeof room.peers === 'function') {
        var list = room.peers();
        if (Array.isArray(list) && list.indexOf(peerId) === -1) return false;
      }
      return true;
    }

    function checkControlRate(peerId) {
      var t = nowFn();
      var list = controlRate.get(peerId) || [];
      var cutoff = t - controlWindowMs;
      var kept = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] >= cutoff) kept.push(list[i]);
      }
      if (kept.length >= maxControlPerWindow) {
        controlRate.set(peerId, kept);
        return false;
      }
      kept.push(t);
      controlRate.set(peerId, kept);
      return true;
    }

    function totalIncomingBufferedBytes() {
      var sum = 0;
      incomingTransfers.forEach(function (tr) { sum += tr.totalBytes; });
      return sum;
    }

    function cancelIncoming(peerId) {
      bumpPeerGen(peerId);
      var tr = incomingTransfers.get(peerId);
      if (tr) {
        if (tr.timer) clearTimer(tr.timer);
        incomingTransfers.delete(peerId);
      }
      var ac = incomingFetches.get(peerId);
      if (ac) {
        try { ac.abort(); } catch (_e) {}
        incomingFetches.delete(peerId);
      }
    }

    function cancelOutgoing(peerId) {
      var out = outgoingTransfers.get(peerId);
      if (out) {
        if (out.timer) clearTimer(out.timer);
        outgoingTransfers.delete(peerId);
      }
      outgoingQueue = outgoingQueue.filter(function (q) { return q.peerId !== peerId; });
      pumpOutgoingQueue();
    }

    function cancelAllOutgoing() {
      outgoingTransfers.forEach(function (out) {
        if (out.timer) clearTimer(out.timer);
      });
      outgoingTransfers.clear();
      outgoingQueue = [];
    }

    function resetPeerAvatar(peerId, keepOffer) {
      cancelIncoming(peerId);
      if (!keepOffer) peerOffers.delete(peerId);
      var loaded = peerLoaded.get(peerId);
      if (loaded) {
        revokeBlobUrl(loaded.blobUrl);
        peerLoaded.delete(peerId);
      }
      applyRemoteAvatar(peerId, '');
      notify();
    }

    function buildOfferWireMessage(offer) {
      if (!offer) return null;
      if (offer.mode === 'public-url') {
        return {
          v: WIRE_VERSION,
          t: 'offer',
          mode: 'public-url',
          url: offer.url,
          sha256: offer.sha256,
          bytes: offer.bytes
        };
      }
      if (offer.mode === 'nearby') {
        return {
          v: WIRE_VERSION,
          t: 'offer',
          mode: 'nearby',
          sha256: offer.sha256,
          bytes: offer.bytes,
          chunks: offer.totalChunks,
          chunkSize: offer.chunkSize
        };
      }
      return null;
    }

    function broadcastCurrentOffer() {
      var room = getRoom();
      if (!room || !preparedOffer || shareMode === 'off') return;
      var msg = buildOfferWireMessage(preparedOffer);
      if (!msg) return;
      var peers = typeof room.peers === 'function' ? room.peers() : [];
      for (var i = 0; i < peers.length; i++) {
        if (typeof room.isBlocked === 'function' && room.isBlocked(peers[i])) continue;
        safeSend(peers[i], msg);
      }
    }

    function broadcastRevoke() {
      var room = getRoom();
      if (!room) return;
      var peers = typeof room.peers === 'function' ? room.peers() : [];
      for (var i = 0; i < peers.length; i++) {
        if (typeof room.isBlocked === 'function' && room.isBlocked(peers[i])) continue;
        safeSend(peers[i], { v: WIRE_VERSION, t: 'revoke' });
      }
    }

    /* ---------- Sender: explicit opt-in modes ---------- */

    function setShareMode(mode, modeOpts) {
      var mOpts = modeOpts || {};
      var gen = ++shareGen;
      lastError = '';

      if (mode === 'off') {
        var wasActive = shareMode !== 'off' || preparedOffer !== null;
        shareMode = 'off';
        preparedOffer = null;
        cancelAllOutgoing();
        if (wasActive) broadcastRevoke();
        emitEvent('aw-avatar-share-mode', { mode: 'off' });
        notify();
        return Promise.resolve({ ok: true, mode: 'off' });
      }

      if (mode !== 'public-url' && mode !== 'nearby') {
        return Promise.resolve({ ok: false, reason: 'Unknown share mode: ' + String(mode) });
      }

      cancelAllOutgoing();

      var srcRaw = typeof mOpts.url === 'string' && mOpts.url.trim()
        ? mOpts.url.trim()
        : String(getLocalAvatarSrc() || '').trim();

      var loadSourcePromise;
      if (mode === 'nearby' && mOpts.bytes) {
        // Explicit in-memory binary override (e.g. caller/test supplied bytes)
        var raw = toUint8Array(mOpts.bytes);
        if (!raw) return Promise.resolve({ ok: false, reason: 'Invalid binary avatar input' });
        loadSourcePromise = Promise.resolve({ bytes: raw, url: null });
      } else {
        var urlCheck = validatePublicAvatarUrl(srcRaw, { allowLocalhost: allowLocalhost });
        if (!urlCheck.ok) {
          lastError = urlCheck.reason;
          notify();
          return Promise.resolve({ ok: false, reason: urlCheck.reason });
        }
        var maxFetch = mode === 'nearby' ? budgets.maxNearbyBytes : budgets.maxBytes;
        loadSourcePromise = fetchBoundedGlb(fetchImpl, urlCheck.url, maxFetch, undefined).then(function (bytes) {
          return { bytes: bytes, url: urlCheck.url };
        });
      }

      return loadSourcePromise.then(function (src) {
        if (destroyed || gen !== shareGen) return { ok: false, reason: 'Superseded' };
        if (mode === 'public-url') {
          var vRes = validateGlb(src.bytes, budgets);
          if (!vRes.ok) {
            lastError = vRes.reason;
            notify();
            return { ok: false, code: vRes.code, reason: vRes.reason };
          }
          return sha256Hex(src.bytes).then(function (hash) {
            if (destroyed || gen !== shareGen) return { ok: false, reason: 'Superseded' };
            shareMode = 'public-url';
            preparedOffer = {
              mode: 'public-url',
              url: src.url,
              sha256: hash,
              bytes: src.bytes.byteLength,
              stats: vRes.stats
            };
            broadcastCurrentOffer();
            emitEvent('aw-avatar-share-mode', { mode: 'public-url', sha256: hash, url: src.url, bytes: src.bytes.byteLength });
            notify();
            return { ok: true, mode: 'public-url', sha256: hash, url: src.url, bytes: src.bytes.byteLength };
          });
        }

        // mode === 'nearby': conservatively strip & reconstruct in memory
        var nearbyBudgets = Object.assign({}, budgets, { maxBytes: Math.min(budgets.maxBytes, budgets.maxNearbyBytes) });
        var sRes = stripAndReconstructGlb(src.bytes, nearbyBudgets);
        if (!sRes.ok) {
          lastError = sRes.reason;
          notify();
          return { ok: false, code: sRes.code, reason: sRes.reason };
        }
        return sha256Hex(sRes.bytes).then(function (hash) {
          if (destroyed || gen !== shareGen) return { ok: false, reason: 'Superseded' };
          var totalChunks = Math.ceil(sRes.bytes.byteLength / chunkSize);
          shareMode = 'nearby';
          preparedOffer = {
            mode: 'nearby',
            sha256: hash,
            bytes: sRes.bytes.byteLength,
            totalChunks: totalChunks,
            chunkSize: chunkSize,
            strippedBytes: sRes.bytes,
            stats: sRes.stats,
            stripped: sRes.stripped
          };
          broadcastCurrentOffer();
          emitEvent('aw-avatar-share-mode', {
            mode: 'nearby',
            sha256: hash,
            bytes: sRes.bytes.byteLength,
            chunks: totalChunks
          });
          notify();
          return {
            ok: true,
            mode: 'nearby',
            sha256: hash,
            bytes: sRes.bytes.byteLength,
            chunks: totalChunks,
            stripped: sRes.stripped
          };
        });
      }).catch(function (err) {
        var reason = (err && err.message) ? err.message : 'Failed to prepare avatar for sharing';
        lastError = reason;
        notify();
        return { ok: false, reason: reason };
      });
    }

    /* ---------- Sender: voice-friendly paced chunk streamer ---------- */

    function pumpOutgoingQueue() {
      if (destroyed || shareMode !== 'nearby' || !preparedOffer) return;
      while (outgoingTransfers.size < maxConcurrentOutgoing && outgoingQueue.length > 0) {
        var next = outgoingQueue.shift();
        if (!isKnownUnblockedPeer(next.peerId)) continue;
        if (next.sha256 !== preparedOffer.sha256) continue;
        if (outgoingTransfers.has(next.peerId)) continue;
        startOutgoingTransfer(next.peerId);
      }
    }

    function startOutgoingTransfer(peerId) {
      if (!preparedOffer || shareMode !== 'nearby' || !preparedOffer.strippedBytes) return;
      var tr = {
        sha256: preparedOffer.sha256,
        bytes: preparedOffer.strippedBytes,
        totalChunks: preparedOffer.totalChunks,
        chunkSize: preparedOffer.chunkSize,
        nextIdx: 0,
        retries: 0,
        timer: null
      };
      outgoingTransfers.set(peerId, tr);

      function step() {
        tr.timer = null;
        if (destroyed || outgoingTransfers.get(peerId) !== tr) return;
        if (shareMode !== 'nearby' || !preparedOffer || preparedOffer.sha256 !== tr.sha256 || !isKnownUnblockedPeer(peerId)) {
          outgoingTransfers.delete(peerId);
          pumpOutgoingQueue();
          return;
        }
        if (tr.nextIdx >= tr.totalChunks) {
          outgoingTransfers.delete(peerId);
          emitEvent('aw-avatar-share-sent', { id: peerId, sha256: tr.sha256, bytes: tr.bytes.byteLength });
          pumpOutgoingQueue();
          return;
        }
        var start = tr.nextIdx * tr.chunkSize;
        var end = Math.min(start + tr.chunkSize, tr.bytes.byteLength);
        var slice = tr.bytes.subarray(start, end);
        var ok = safeSend(peerId, {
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
          if (tr.nextIdx >= tr.totalChunks) {
            outgoingTransfers.delete(peerId);
            emitEvent('aw-avatar-share-sent', { id: peerId, sha256: tr.sha256, bytes: tr.bytes.byteLength });
            pumpOutgoingQueue();
          } else {
            tr.timer = setTimer(step, chunkIntervalMs);
          }
        } else {
          // Backpressure: yield cleanly so voice/pose traffic is not starved
          tr.retries++;
          if (tr.retries > maxBackpressureRetries) {
            outgoingTransfers.delete(peerId);
            pumpOutgoingQueue();
            return;
          }
          var backoff = Math.min(500, Math.max(chunkIntervalMs, 25) * Math.pow(2, Math.min(tr.retries - 1, 4)));
          tr.timer = setTimer(step, backoff);
        }
      }

      tr.timer = setTimer(step, 0);
    }

    /* ---------- Recipient: explicit consent before fetch or transfer ---------- */

    function acceptOffer(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) {
        return Promise.resolve({ ok: false, reason: 'Peer unavailable' });
      }
      var offer = peerOffers.get(peerId);
      if (!offer) {
        return Promise.resolve({ ok: false, reason: 'No pending offer from peer' });
      }

      if (offer.mode === 'public-url') {
        cancelIncoming(peerId);
        var fGen = currentPeerGen(peerId);
        var ac = typeof global.AbortController === 'function' ? new global.AbortController() : null;
        if (ac) incomingFetches.set(peerId, ac);
        notify();
        return fetchBoundedGlb(fetchImpl, offer.url, budgets.maxBytes, ac ? ac.signal : undefined)
          .then(function (bytes) {
            if (incomingFetches.get(peerId) === ac) incomingFetches.delete(peerId);
            if (destroyed || fGen !== currentPeerGen(peerId) || !isKnownUnblockedPeer(peerId)) {
              return { ok: false, reason: 'Transfer superseded, declined, or peer departed' };
            }
            return verifyAndApplyRemoteBytes(peerId, bytes, offer, fGen);
          })
          .catch(function (err) {
            incomingFetches.delete(peerId);
            var reason = (err && err.message) ? err.message : 'Fetch failed';
            emitEvent('aw-avatar-share-rejected', { id: peerId, reason: reason });
            notify();
            return { ok: false, reason: reason };
          });
      }

      if (offer.mode === 'nearby') {
        if (incomingTransfers.size >= maxConcurrentIncoming && !incomingTransfers.has(peerId)) {
          return Promise.resolve({ ok: false, reason: 'Too many concurrent nearby avatar transfers' });
        }
        if (totalIncomingBufferedBytes() + offer.bytes > maxTotalIncomingBytes) {
          return Promise.resolve({ ok: false, reason: 'Incoming avatar memory budget exceeded' });
        }
        cancelIncoming(peerId);
        var tr = {
          gen: currentPeerGen(peerId),
          sha256: offer.sha256,
          totalBytes: offer.bytes,
          totalChunks: offer.chunks,
          chunkSize: offer.chunkSize,
          chunks: new Array(offer.chunks),
          receivedChunks: 0,
          receivedBytes: 0,
          offer: offer,
          timer: null
        };
        tr.timer = setTimer(function () {
          if (incomingTransfers.get(peerId) === tr) {
            incomingTransfers.delete(peerId);
            emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Transfer timed out' });
            notify();
          }
        }, transferTimeoutMs);
        incomingTransfers.set(peerId, tr);
        var sent = safeSend(peerId, {
          v: WIRE_VERSION,
          t: 'accept',
          mode: 'nearby',
          sha256: offer.sha256
        });
        if (!sent) {
          cancelIncoming(peerId);
          notify();
          return Promise.resolve({ ok: false, reason: 'Could not send consent over WebRTC' });
        }
        notify();
        return Promise.resolve({ ok: true, pending: true });
      }

      return Promise.resolve({ ok: false, reason: 'Unsupported offer mode' });
    }

    function declineOffer(peerId) {
      var offer = peerOffers.get(peerId);
      cancelIncoming(peerId);
      peerOffers.delete(peerId);
      if (offer && isKnownUnblockedPeer(peerId)) {
        safeSend(peerId, { v: WIRE_VERSION, t: 'decline', sha256: offer.sha256 });
      }
      notify();
      return true;
    }

    function verifyAndApplyRemoteBytes(peerId, bytes, offer, expectedGen) {
      var gen = expectedGen !== undefined ? expectedGen : currentPeerGen(peerId);
      if (bytes.byteLength !== offer.bytes) {
        emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Avatar byte length mismatch' });
        notify();
        return Promise.resolve({ ok: false, code: 'SIZE_MISMATCH', reason: 'Avatar byte length mismatch' });
      }
      return sha256Hex(bytes).then(function (actualHash) {
        if (destroyed || gen !== currentPeerGen(peerId) || !isKnownUnblockedPeer(peerId)) {
          return { ok: false, reason: 'Transfer cancelled or peer departed' };
        }
        if (actualHash !== offer.sha256) {
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'SHA-256 content hash mismatch' });
          notify();
          return { ok: false, code: 'HASH_MISMATCH', reason: 'SHA-256 content hash mismatch' };
        }
        var activeBudgets = offer.mode === 'nearby'
          ? Object.assign({}, budgets, { maxBytes: Math.min(budgets.maxBytes, budgets.maxNearbyBytes) })
          : budgets;
        var vRes = validateGlb(bytes, activeBudgets);
        if (!vRes.ok) {
          emitEvent('aw-avatar-share-rejected', { id: peerId, code: vRes.code, reason: vRes.reason });
          notify();
          return { ok: false, code: vRes.code, reason: vRes.reason };
        }
        var blobUrl = createBlobUrl(bytes);
        var prev = peerLoaded.get(peerId);
        if (prev) revokeBlobUrl(prev.blobUrl);
        peerLoaded.set(peerId, {
          mode: offer.mode,
          sha256: actualHash,
          blobUrl: blobUrl,
          host: offer.host || null
        });
        peerOffers.delete(peerId);
        applyRemoteAvatar(peerId, blobUrl);
        emitEvent('aw-avatar-share-applied', {
          id: peerId,
          mode: offer.mode,
          sha256: actualHash,
          stats: vRes.stats
        });
        notify();
        return { ok: true, sha256: actualHash, blobUrl: blobUrl, stats: vRes.stats };
      });
    }

    /* ---------- Room event handlers ---------- */

    function handlePeerJoin(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) return;
      if (shareMode !== 'off' && preparedOffer) {
        var msg = buildOfferWireMessage(preparedOffer);
        if (msg) safeSend(peerId, msg);
      }
    }

    function handlePeerLeave(peerId) {
      cancelOutgoing(peerId);
      resetPeerAvatar(peerId, false);
      controlRate.delete(peerId);
    }

    function handlePeerBlock(peerId, blocked) {
      if (blocked) {
        cancelOutgoing(peerId);
        resetPeerAvatar(peerId, false);
        controlRate.delete(peerId);
      }
    }

    function handlePeerMessage(peerId, data) {
      if (destroyed || !data || typeof data !== 'object' || data.v !== WIRE_VERSION) return;
      if (!isKnownUnblockedPeer(peerId)) return;

      var t = data.t;
      if (t !== 'chunk' && !checkControlRate(peerId)) return;

      if (t === 'offer') {
        if (typeof data.sha256 !== 'string' || !HEX_SHA256_RE.test(data.sha256)) return;
        if (!isSafeInt(data.bytes) || data.bytes < 12) return;

        if (data.mode === 'public-url') {
          if (data.bytes > budgets.maxBytes) return;
          var urlCheck = validatePublicAvatarUrl(data.url, { allowLocalhost: allowLocalhost });
          if (!urlCheck.ok) return;
          // Do NOT fetch automatically! Record offer for explicit recipient consent.
          peerOffers.set(peerId, {
            peerId: peerId,
            mode: 'public-url',
            url: urlCheck.url,
            host: urlCheck.host,
            sha256: data.sha256,
            bytes: data.bytes,
            receivedAt: nowFn()
          });
          emitEvent('aw-avatar-share-offer', {
            id: peerId,
            mode: 'public-url',
            host: urlCheck.host,
            bytes: data.bytes,
            sha256: data.sha256
          });
          notify();
          return;
        }

        if (data.mode === 'nearby') {
          if (data.bytes > Math.min(budgets.maxBytes, budgets.maxNearbyBytes)) return;
          if (!isSafeInt(data.chunkSize) || data.chunkSize < 512 || data.chunkSize > 8192) return;
          var expectedChunks = Math.ceil(data.bytes / data.chunkSize);
          if (!isSafeInt(data.chunks) || data.chunks !== expectedChunks || data.chunks > 600) return;
          peerOffers.set(peerId, {
            peerId: peerId,
            mode: 'nearby',
            sha256: data.sha256,
            bytes: data.bytes,
            chunks: data.chunks,
            chunkSize: data.chunkSize,
            receivedAt: nowFn()
          });
          emitEvent('aw-avatar-share-offer', {
            id: peerId,
            mode: 'nearby',
            bytes: data.bytes,
            chunks: data.chunks,
            sha256: data.sha256
          });
          notify();
          return;
        }
        return;
      }

      if (t === 'accept') {
        if (shareMode !== 'nearby' || !preparedOffer) return;
        if (data.mode !== 'nearby' || data.sha256 !== preparedOffer.sha256) return;
        if (outgoingTransfers.has(peerId)) return;
        for (var qi = 0; qi < outgoingQueue.length; qi++) {
          if (outgoingQueue[qi].peerId === peerId) return;
        }
        if (outgoingQueue.length >= 8) return;
        outgoingQueue.push({ peerId: peerId, sha256: data.sha256 });
        pumpOutgoingQueue();
        return;
      }

      if (t === 'decline') {
        cancelOutgoing(peerId);
        return;
      }

      if (t === 'revoke') {
        resetPeerAvatar(peerId, false);
        return;
      }

      if (t === 'chunk') {
        // Reject unsolicited chunks: transfer MUST have been explicitly accepted!
        var tr = incomingTransfers.get(peerId);
        if (!tr) return;
        if (data.sha256 !== tr.sha256 || data.n !== tr.totalChunks) return;
        if (!isSafeInt(data.i) || data.i >= tr.totalChunks) {
          cancelIncoming(peerId);
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Invalid chunk index' });
          notify();
          return;
        }
        if (tr.chunks[data.i] !== undefined) return; // Ignore duplicate chunk cleanly
        var decoded = base64ToBytes(data.b64, tr.chunkSize);
        if (!decoded || decoded.byteLength === 0) {
          cancelIncoming(peerId);
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Malformed or oversized chunk' });
          notify();
          return;
        }
        if (tr.receivedBytes + decoded.byteLength > tr.totalBytes) {
          cancelIncoming(peerId);
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Chunk stream exceeded declared size' });
          notify();
          return;
        }
        tr.chunks[data.i] = decoded;
        tr.receivedChunks++;
        tr.receivedBytes += decoded.byteLength;

        // Refresh inactivity timer
        if (tr.timer) clearTimer(tr.timer);
        if (tr.receivedChunks < tr.totalChunks) {
          tr.timer = setTimer(function () {
            if (incomingTransfers.get(peerId) === tr) {
              incomingTransfers.delete(peerId);
              emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Transfer timed out' });
              notify();
            }
          }, transferTimeoutMs);
          if (tr.receivedChunks === 1 || (tr.receivedChunks % 20) === 0) notify();
          return;
        }

        // Complete! Reassemble and verify hash + GLB budgets
        incomingTransfers.delete(peerId);
        if (tr.receivedBytes !== tr.totalBytes) {
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Reassembled size mismatch' });
          notify();
          return;
        }
        var merged = new Uint8Array(tr.totalBytes);
        var off = 0;
        for (var ci = 0; ci < tr.totalChunks; ci++) {
          merged.set(tr.chunks[ci], off);
          off += tr.chunks[ci].byteLength;
        }
        verifyAndApplyRemoteBytes(peerId, merged, tr.offer, tr.gen);
      }
    }

    /* ---------- Menu panel items (`aw-menu` -> 'Avatars') ---------- */

    function getMenuItems() {
      var items = [
        { type: 'heading', text: 'Your avatar sharing' },
        {
          type: 'text',
          text: shareMode === 'off'
            ? 'Mode: Off (others see guest robot).'
            : (shareMode === 'public-url'
              ? 'Mode: Public URL (' + formatBytes(preparedOffer ? preparedOffer.bytes : 0) + ').'
              : 'Mode: Stripped nearby copy (' + formatBytes(preparedOffer ? preparedOffer.bytes : 0) + ', memory-only).')
        },
        {
          type: 'text',
          text: shareMode === 'nearby'
            ? 'Note: Consenting peers receive the file in memory and can copy it.'
            : 'Public URL: loading connects to that host (reveals viewer IP). Nearby: peers can copy it.'
        }
      ];

      if (lastError) {
        items.push({ type: 'text', text: 'Last error: ' + lastError });
      }

      items.push({
        type: 'button',
        id: 'share-off',
        label: shareMode === 'off' ? 'Off (active)' : 'Stop sharing (robot only)',
        disabled: shareMode === 'off',
        onClick: function () { setShareMode('off'); }
      });
      items.push({
        type: 'button',
        id: 'share-public',
        label: shareMode === 'public-url' ? 'Public URL (active)' : 'Share public HTTPS URL',
        primary: shareMode === 'public-url',
        onClick: function () { setShareMode('public-url'); }
      });
      items.push({
        type: 'button',
        id: 'share-nearby',
        label: shareMode === 'nearby' ? 'Stripped nearby (active)' : 'Share stripped nearby copy',
        primary: shareMode === 'nearby',
        onClick: function () { setShareMode('nearby'); }
      });

      items.push({ type: 'heading', text: 'Peer avatars' });
      var anyPeerRow = false;

      peerOffers.forEach(function (offer, peerId) {
        if (!isKnownUnblockedPeer(peerId)) return;
        anyPeerRow = true;
        var labelId = shortPeerId(peerId);
        var inProg = incomingTransfers.get(peerId);
        var fetching = incomingFetches.has(peerId);
        if (inProg) {
          var pct = Math.round((inProg.receivedChunks / Math.max(1, inProg.totalChunks)) * 100);
          items.push({ type: 'text', text: labelId + ': receiving nearby copy (' + pct + '%)' });
          items.push({
            type: 'button',
            id: 'cancel-' + labelId,
            label: 'Cancel ' + labelId,
            onClick: function () { declineOffer(peerId); }
          });
        } else if (fetching) {
          items.push({ type: 'text', text: labelId + ': fetching from ' + offer.host + '...' });
          items.push({
            type: 'button',
            id: 'cancel-' + labelId,
            label: 'Cancel ' + labelId,
            onClick: function () { declineOffer(peerId); }
          });
        } else {
          var desc = offer.mode === 'public-url'
            ? labelId + ': ' + offer.host + ' (' + formatBytes(offer.bytes) + ') - exposes your IP to host.'
            : labelId + ': nearby stripped copy (' + formatBytes(offer.bytes) + ', memory-only).';
          items.push({ type: 'text', text: desc });
          items.push({
            type: 'button',
            id: 'accept-' + labelId,
            label: 'Load ' + labelId + ' avatar',
            primary: true,
            onClick: function () { acceptOffer(peerId); }
          });
          items.push({
            type: 'button',
            id: 'decline-' + labelId,
            label: 'Decline ' + labelId,
            onClick: function () { declineOffer(peerId); }
          });
        }
      });

      peerLoaded.forEach(function (info, peerId) {
        if (!isKnownUnblockedPeer(peerId)) return;
        anyPeerRow = true;
        var labelId = shortPeerId(peerId);
        items.push({
          type: 'text',
          text: labelId + ': showing ' + (info.mode === 'public-url' ? info.host : 'nearby copy')
        });
        items.push({
          type: 'button',
          id: 'reset-' + labelId,
          label: 'Reset ' + labelId + ' to robot',
          onClick: function () { resetPeerAvatar(peerId, false); }
        });
      });

      if (!anyPeerRow) {
        items.push({ type: 'text', text: 'No peer avatar offers.' });
      }
      return items;
    }

    function getState() {
      var offers = [];
      peerOffers.forEach(function (o) {
        offers.push({
          peerId: o.peerId,
          mode: o.mode,
          host: o.host || null,
          bytes: o.bytes,
          sha256: o.sha256
        });
      });
      var loaded = [];
      peerLoaded.forEach(function (l, id) {
        loaded.push({ peerId: id, mode: l.mode, sha256: l.sha256, host: l.host });
      });
      return {
        shareMode: shareMode,
        prepared: preparedOffer ? {
          mode: preparedOffer.mode,
          sha256: preparedOffer.sha256,
          bytes: preparedOffer.bytes,
          url: preparedOffer.url || null,
          chunks: preparedOffer.totalChunks || 0
        } : null,
        offers: offers,
        loaded: loaded,
        incomingCount: incomingTransfers.size + incomingFetches.size,
        outgoingCount: outgoingTransfers.size,
        lastError: lastError
      };
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      shareGen++;
      cancelAllOutgoing();
      incomingTransfers.forEach(function (tr) { if (tr.timer) clearTimer(tr.timer); });
      incomingTransfers.clear();
      incomingFetches.forEach(function (ac) { try { ac.abort(); } catch (_e) {} });
      incomingFetches.clear();
      peerLoaded.forEach(function (loaded, peerId) {
        revokeBlobUrl(loaded.blobUrl);
        applyRemoteAvatar(peerId, '');
      });
      peerLoaded.clear();
      peerOffers.clear();
      controlRate.clear();
      preparedOffer = null;
      shareMode = 'off';
    }

    return {
      setShareMode: setShareMode,
      acceptOffer: acceptOffer,
      declineOffer: declineOffer,
      resetPeerAvatar: resetPeerAvatar,
      handlePeerJoin: handlePeerJoin,
      handlePeerLeave: handlePeerLeave,
      handlePeerBlock: handlePeerBlock,
      handlePeerMessage: handlePeerMessage,
      getMenuItems: getMenuItems,
      getState: getState,
      destroy: destroy
    };
  }

  /* ---------- A-Frame Scene Component (`aw-sharing`) ---------- */

  if (global.AFRAME && typeof global.AFRAME.registerComponent === 'function') {
    global.AFRAME.registerComponent('aw-sharing', {
      schema: {
        rig: { type: 'string', default: '#rig' },
        allowLocalhost: { type: 'boolean', default: false },
        maxBytes: { type: 'int', default: DEFAULT_BUDGETS.maxBytes },
        maxNearbyBytes: { type: 'int', default: DEFAULT_BUDGETS.maxNearbyBytes },
        maxTriangles: { type: 'int', default: DEFAULT_BUDGETS.maxTriangles },
        maxTextureDimension: { type: 'int', default: DEFAULT_BUDGETS.maxTextureDimension },
        maxLights: { type: 'int', default: DEFAULT_BUDGETS.maxLights },
        chunkIntervalMs: { type: 'int', default: 25 }
      },

      init: function () {
        var self = this;
        var scene = this.el;
        this._panelRegistered = false;

        this._controller = createSharingController({
          allowLocalhost: this.data.allowLocalhost,
          chunkIntervalMs: this.data.chunkIntervalMs,
          budgets: {
            maxBytes: this.data.maxBytes,
            maxNearbyBytes: this.data.maxNearbyBytes,
            maxTriangles: this.data.maxTriangles,
            maxTextureDimension: this.data.maxTextureDimension,
            maxLights: this.data.maxLights
          },
          getRoom: function () {
            return global.AWorldsRoom || null;
          },
          getLocalAvatarSrc: function () {
            var rig = scene.querySelector(self.data.rig);
            var comp = rig && rig.components && rig.components['aw-avatar'];
            return (comp && comp.data && comp.data.src) ? comp.data.src : '';
          },
          applyRemoteAvatar: function (peerId, url) {
            var room = global.AWorldsRoom;
            if (!room || typeof room.rig !== 'function') return;
            var rigEl = room.rig(peerId);
            if (!rigEl) return;
            if (rigEl.components && rigEl.components['aw-avatar'] && typeof rigEl.components['aw-avatar'].load === 'function') {
              rigEl.components['aw-avatar'].load(url);
            } else if (typeof rigEl.setAttribute === 'function') {
              rigEl.setAttribute('aw-avatar', 'src', url || '');
            }
          },
          emitEvent: function (name, detail) {
            if (typeof scene.emit === 'function') scene.emit(name, detail, false);
          },
          onStateChange: function () {
            self._syncMenu();
          }
        });

        // Consent is for the current model in this session, not a future
        // wardrobe choice. Invalidate pending preparations as well as offers.
        this._stopSharing = function () { self._controller.setShareMode('off'); };
        this._onAvatarChange = function (e) {
          if (e.target !== scene.querySelector(self.data.rig)) return;
          if (e.detail && e.detail.name === 'aw-avatar' &&
              e.detail.oldData && e.detail.newData &&
              e.detail.oldData.src !== e.detail.newData.src) self._stopSharing();
        };
        this._onClientChange = function (e) {
          if (e.detail && e.detail.source === 'none') self._stopSharing();
        };
        this._onPeerJoin = function (e) {
          var d = e && e.detail;
          if (d && d.id) self._controller.handlePeerJoin(d.id);
        };
        this._onPeerLeave = function (e) {
          var d = e && e.detail;
          if (d && d.id) self._controller.handlePeerLeave(d.id);
        };
        this._onPeerBlock = function (e) {
          var d = e && e.detail;
          if (d && d.id) self._controller.handlePeerBlock(d.id, !!d.blocked);
        };
        this._onPeerMessage = function (e) {
          var d = e && e.detail;
          if (d && d.kind === 'avatar' && d.id) {
            self._controller.handlePeerMessage(d.id, d.data);
          }
        };
        this._onRoomReady = function () {
          self._registerMenuPanel();
        };
        this._onComponentInitialized = function (e) {
          if (e && e.detail && e.detail.name === 'aw-menu') {
            self._registerMenuPanel();
          }
        };

        scene.addEventListener('aw-peer-join', this._onPeerJoin);
        scene.addEventListener('aw-room-disconnect', this._stopSharing);
        scene.addEventListener('componentchanged', this._onAvatarChange);
        scene.addEventListener('aw-client-change', this._onClientChange);
        scene.addEventListener('aw-peer-leave', this._onPeerLeave);
        scene.addEventListener('aw-peer-block', this._onPeerBlock);
        scene.addEventListener('aw-peer-message', this._onPeerMessage);
        scene.addEventListener('aw-room-ready', this._onRoomReady);
        scene.addEventListener('componentinitialized', this._onComponentInitialized);
        scene.addEventListener('loaded', this._onRoomReady);
        this._registerMenuPanel();
      },

      _registerMenuPanel: function () {
        var menu = this.el.components && this.el.components['aw-menu'];
        if (!menu || typeof menu.registerPanel !== 'function') return;
        var self = this;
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
        var menu = this.el.components && this.el.components['aw-menu'];
        if (menu && typeof menu.refresh === 'function') menu.refresh();
      },

      setShareMode: function (mode, opts) {
        return this._controller.setShareMode(mode, opts);
      },
      acceptOffer: function (peerId) {
        return this._controller.acceptOffer(peerId);
      },
      declineOffer: function (peerId) {
        return this._controller.declineOffer(peerId);
      },
      resetPeerAvatar: function (peerId) {
        return this._controller.resetPeerAvatar(peerId, false);
      },
      getState: function () {
        return this._controller.getState();
      },

      remove: function () {
        var scene = this.el;
        scene.removeEventListener('aw-peer-join', this._onPeerJoin);
        scene.removeEventListener('aw-room-disconnect', this._stopSharing);
        scene.removeEventListener('componentchanged', this._onAvatarChange);
        scene.removeEventListener('aw-client-change', this._onClientChange);
        scene.removeEventListener('aw-peer-leave', this._onPeerLeave);
        scene.removeEventListener('aw-peer-block', this._onPeerBlock);
        scene.removeEventListener('aw-peer-message', this._onPeerMessage);
        scene.removeEventListener('aw-room-ready', this._onRoomReady);
        scene.removeEventListener('componentinitialized', this._onComponentInitialized);
        scene.removeEventListener('loaded', this._onRoomReady);
        var menu = scene.components && scene.components['aw-menu'];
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
    DEFAULT_BUDGETS: DEFAULT_BUDGETS,
    ALLOWED_EXTENSIONS: ALLOWED_EXTENSIONS,
    MAX_WIRE_JSON_BYTES: MAX_WIRE_JSON_BYTES,
    validatePublicAvatarUrl: validatePublicAvatarUrl,
    validateGlb: validateGlb,
    stripAndReconstructGlb: stripAndReconstructGlb,
    inspectImageBytes: inspectImageBytes,
    stripImageMetadata: stripImageMetadata,
    sha256Hex: sha256Hex,
    createSharingController: createSharingController
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
