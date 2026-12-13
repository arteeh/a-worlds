(function (global) {
  'use strict';

  const GLB_MAGIC = 0x46546c67;
  const GLB_VERSION = 2;
  const CHUNK_JSON = 0x4e4f534a;
  const CHUNK_BIN = 0x004e4942;

  const WIRE_VERSION = 1;
  const MAX_WIRE_JSON_BYTES = 12288;
  const DEFAULT_CHUNK_BYTES = 6144;
  const MAX_URL_LENGTH = 2048;

  const DEFAULT_BUDGETS = Object.freeze({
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

  const ALLOWED_EXTENSIONS = Object.freeze({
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

  function mergeBudgets(overrides) {
    const out = {};
    const keys = Object.keys(DEFAULT_BUDGETS);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const defVal = DEFAULT_BUDGETS[k];
      const ov = overrides && overrides[k];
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
    const s = String(id || '').replace(/[^\x20-\x7e]/g, '').trim();
    if (!s) return 'peer';
    return s.length > 10 ? s.slice(0, 10) : s;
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
    if (typeof b64 !== 'string' || b64.length === 0 || (b64.length % 4) !== 0) return null;
    if (!BASE64_RE.test(b64)) return null;
    const pad = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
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

  function isPrivateOrLocalHost(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!h) return true;
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
      return true;
    }

    if (h.startsWith('[') && h.endsWith(']')) {
      const v6 = h.slice(1, -1).toLowerCase();
      if (v6 === '::1' || v6 === '::' || v6.startsWith('fe80:') || v6.startsWith('fc') || v6.startsWith('fd')) {
        return true;
      }
      if (v6.startsWith('::ffff:')) {
        const mapped = v6.slice(7);
        if (isPrivateOrLocalHost(mapped)) return true;
      }
      return false;
    }

    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]), d = Number(m[4]);
      if (a > 255 || b > 255 || c > 255 || d > 255) return true;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }

    if (h.indexOf('.') === -1) return true;
    if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
    return false;
  }

  function validatePublicAvatarUrl(rawUrl, options) {
    const allowLocalhost = !!(options && options.allowLocalhost);
    if (typeof rawUrl !== 'string') return { ok: false, reason: 'URL must be a string' };
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\p{Cc}\s]/u.test(trimmed)) {
      return { ok: false, reason: 'Invalid URL characters or length' };
    }
    let parsed;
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
      const hostLower = parsed.hostname.toLowerCase();
      const isLoopback = hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '[::1]';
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
        total += (end - pos);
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

      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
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
    if (riffSize + 8 !== bytes.length) return { ok: false, reason: 'WebP RIFF size mismatch' };
    const chunkType = readAscii(bytes, 12, 4);
    const chunkSize = dv.getUint32(16, true);
    if (20 + chunkSize > bytes.length) return { ok: false, reason: 'WebP chunk truncated' };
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
    return { ok: true, mimeType: 'image/webp', width, height };
  }

  function stripWebpMetadata(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks = [];
    let total = 12;
    let pos = 12;
    while (pos + 8 <= bytes.length) {
      const type = readAscii(bytes, pos, 4);
      const size = dv.getUint32(pos + 4, true);
      const padded = size + (size & 1);
      const end = pos + 8 + padded;
      if (end > bytes.length) break;
      if (type !== 'EXIF' && type !== 'XMP ' && type !== 'ICCP') {
        const copy = bytes.slice(pos, end);
        if (type === 'VP8X' && copy.length >= 12) {

          copy[8] = copy[8] & ~(0x20 | 0x08 | 0x04);
        }
        chunks.push(copy);
        total += copy.length;
      }
      pos = end;
    }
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

  function parseAndValidateGlb(input, budgetOverrides) {
    const budgets = mergeBudgets(budgetOverrides);
    const bytes = toUint8Array(input);
    if (!bytes || bytes.byteLength < 12) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB smaller than 12-byte header' };
    }
    if (bytes.byteLength > budgets.maxBytes) {
      return { ok: false, code: 'BUDGET_BYTES', reason: 'GLB exceeds byte budget (' + bytes.byteLength + ' > ' + budgets.maxBytes + ')' };
    }
    if ((bytes.byteLength % 4) !== 0) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB byte length is not 4-byte aligned' };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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

    const jsonLen = dv.getUint32(12, true);
    const jsonType = dv.getUint32(16, true);
    if (jsonType !== CHUNK_JSON || (jsonLen % 4) !== 0 || jsonLen === 0) {
      return { ok: false, code: 'MALFORMED', reason: 'First GLB chunk must be aligned JSON' };
    }
    if (jsonLen > budgets.maxJsonBytes) {
      return { ok: false, code: 'BUDGET_JSON', reason: 'GLB JSON chunk exceeds budget' };
    }
    if (20 + jsonLen > bytes.byteLength) {
      return { ok: false, code: 'MALFORMED', reason: 'GLB JSON chunk out of bounds' };
    }

    let bin = new Uint8Array(0);
    const binOffset = 20 + jsonLen;
    if (binOffset < bytes.byteLength) {
      if (binOffset + 8 > bytes.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Truncated BIN chunk header' };
      }
      const binLen = dv.getUint32(binOffset, true);
      const binType = dv.getUint32(binOffset + 4, true);
      if (binType !== CHUNK_BIN || (binLen % 4) !== 0) {
        return { ok: false, code: 'MALFORMED', reason: 'Second GLB chunk must be aligned BIN' };
      }
      if (binOffset + 8 + binLen !== bytes.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Unexpected trailing chunks or bytes in GLB' };
      }
      bin = bytes.subarray(binOffset + 8, binOffset + 8 + binLen);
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
          return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: 'Unsupported glTF extension: ' + String(list[ei]) };
        }
      }
    }
    const topExtErr = checkExtensionsObject(json.extensions);
    if (topExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: topExtErr };

    const buffers = json.buffers || [];
    if (!Array.isArray(buffers) || buffers.length > 1) {
      return { ok: false, code: 'UNSUPPORTED', reason: 'Shared GLB may contain at most one embedded buffer' };
    }
    let declaredBinLen = 0;
    if (buffers.length === 1) {
      const b0 = buffers[0];
      if (!b0 || typeof b0 !== 'object' || b0.uri !== undefined || !isSafeInt(b0.byteLength)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid embedded buffer descriptor' };
      }
      if (b0.byteLength > bin.byteLength) {
        return { ok: false, code: 'MALFORMED', reason: 'Buffer byteLength exceeds BIN chunk' };
      }
      declaredBinLen = b0.byteLength;
    }

    const bufferViews = json.bufferViews || [];
    if (!Array.isArray(bufferViews)) return { ok: false, code: 'MALFORMED', reason: 'Malformed bufferViews' };
    if (bufferViews.length > budgets.maxBufferViews) {
      return { ok: false, code: 'BUDGET_BUFFERVIEWS', reason: 'Too many bufferViews' };
    }
    for (let bvi = 0; bvi < bufferViews.length; bvi++) {
      const bv = bufferViews[bvi];
      if (!bv || typeof bv !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView' };
      const bvExtErr = checkExtensionsObject(bv.extensions);
      if (bvExtErr) return { ok: false, code: 'UNSUPPORTED_EXTENSION', reason: bvExtErr };
      if (bv.buffer !== 0 || buffers.length !== 1) {
        return { ok: false, code: 'MALFORMED', reason: 'bufferView references missing buffer' };
      }
      const bvOff = bv.byteOffset === undefined ? 0 : bv.byteOffset;
      const bvLen = bv.byteLength;
      if (!isSafeInt(bvOff) || !isSafeInt(bvLen) || bvOff + bvLen > declaredBinLen) {
        return { ok: false, code: 'MALFORMED', reason: 'bufferView out of bounds' };
      }
      if (bv.byteStride !== undefined) {
        if (!isSafeInt(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || (bv.byteStride % 4) !== 0) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid bufferView byteStride' };
        }
      }
    }

    const accessors = json.accessors || [];
    if (!Array.isArray(accessors)) return { ok: false, code: 'MALFORMED', reason: 'Malformed accessors' };
    if (accessors.length > budgets.maxAccessors) {
      return { ok: false, code: 'BUDGET_ACCESSORS', reason: 'Too many accessors' };
    }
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
        if (!sp || typeof sp !== 'object' || !isSafeInt(sp.count) || sp.count > acc.count ||
          !sp.indices || !sp.values) {
          return { ok: false, code: 'MALFORMED', reason: 'Malformed sparse accessor' };
        }
        const spIdxBytes = (sp.indices.componentType === 5121 ? 1 :
          (sp.indices.componentType === 5123 ? 2 : (sp.indices.componentType === 5125 ? 4 : 0)));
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
    if (meshes.length > budgets.maxMeshes) {
      return { ok: false, code: 'BUDGET_MESHES', reason: 'Mesh count exceeds budget' };
    }
    const materials = json.materials || [];
    if (!Array.isArray(materials) || materials.length > budgets.maxMaterials) {
      return { ok: false, code: 'BUDGET_MATERIALS', reason: 'Material count invalid or exceeds budget' };
    }

    let totalPrimitives = 0;
    let totalVertices = 0;
    let totalTriangles = 0;
    let totalIndices = 0;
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
        totalPrimitives++;
        if (totalPrimitives > budgets.maxPrimitives) {
          return { ok: false, code: 'BUDGET_PRIMITIVES', reason: 'Primitive count exceeds budget' };
        }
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
        if (totalVertices > budgets.maxVertices) {
          return { ok: false, code: 'BUDGET_VERTICES', reason: 'Vertex count exceeds budget' };
        }
        let drawCount = vCount;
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
        let tris;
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
          for (let ti = 0; ti < prim.targets.length; ti++) {
            const tgt = prim.targets[ti];
            if (!tgt || typeof tgt !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid morph target' };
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
      if (lightDefs.length > budgets.maxLights) {
        return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light count exceeds budget' };
      }
      for (let li = 0; li < lightDefs.length; li++) {
        const lt = lightDefs[li];
        if (!lt || typeof lt !== 'object') return { ok: false, code: 'MALFORMED', reason: 'Invalid light entry' };
        if (lt.type !== 'point' && lt.type !== 'spot' && lt.type !== 'directional') {
          return { ok: false, code: 'MALFORMED', reason: 'Unsupported light type' };
        }
        const intensity = lt.intensity === undefined ? 1 : lt.intensity;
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
          for (let ci = 0; ci < 3; ci++) {
            if (typeof lt.color[ci] !== 'number' || !isFinite(lt.color[ci]) || lt.color[ci] < 0 || lt.color[ci] > 1) {
              return { ok: false, code: 'MALFORMED', reason: 'Invalid light color channel' };
            }
          }
        }
      }
    }

    const nodes = json.nodes || [];
    if (!Array.isArray(nodes) || nodes.length > budgets.maxNodes) {
      return { ok: false, code: 'BUDGET_NODES', reason: 'Node count invalid or exceeds budget' };
    }
    const skins = json.skins || [];
    if (!Array.isArray(skins) || skins.length > budgets.maxSkins) {
      return { ok: false, code: 'BUDGET_SKINS', reason: 'Skin count invalid or exceeds budget' };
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
        if (lightInstances > budgets.maxLights) {
          return { ok: false, code: 'BUDGET_LIGHTS', reason: 'Light instance count exceeds budget' };
        }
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
      if (totalJoints > budgets.maxJoints) {
        return { ok: false, code: 'BUDGET_JOINTS', reason: 'Joint count exceeds budget' };
      }
      for (let ji = 0; ji < sk.joints.length; ji++) {
        if (!isSafeInt(sk.joints[ji]) || sk.joints[ji] >= nodes.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid skin joint node index' };
        }
      }
      if (sk.inverseBindMatrices !== undefined &&
        (!isSafeInt(sk.inverseBindMatrices) || sk.inverseBindMatrices >= accessors.length)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid skin inverseBindMatrices accessor' };
      }
    }

    const animations = json.animations || [];
    if (!Array.isArray(animations) || animations.length > budgets.maxAnimations) {
      return { ok: false, code: 'BUDGET_ANIMATIONS', reason: 'Animation count invalid or exceeds budget' };
    }
    for (let ani = 0; ani < animations.length; ani++) {
      const anim = animations[ani];
      if (!anim || typeof anim !== 'object' || !Array.isArray(anim.channels) || !Array.isArray(anim.samplers)) {
        return { ok: false, code: 'MALFORMED', reason: 'Invalid animation' };
      }
      for (let asi = 0; asi < anim.samplers.length; asi++) {
        const asmp = anim.samplers[asi];
        if (!asmp || !isSafeInt(asmp.input) || asmp.input >= accessors.length ||
          !isSafeInt(asmp.output) || asmp.output >= accessors.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation sampler accessor' };
        }
      }
      for (let aci = 0; aci < anim.channels.length; aci++) {
        const ach = anim.channels[aci];
        if (!ach || !isSafeInt(ach.sampler) || ach.sampler >= anim.samplers.length) {
          return { ok: false, code: 'MALFORMED', reason: 'Invalid animation channel sampler' };
        }
        if (ach.target && ach.target.node !== undefined &&
          (!isSafeInt(ach.target.node) || ach.target.node >= nodes.length)) {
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
    if (images.length > budgets.maxTextures || textures.length > budgets.maxTextures) {
      return { ok: false, code: 'BUDGET_TEXTURES', reason: 'Texture/image count exceeds budget' };
    }

    let totalPixels = 0;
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
      const imgOff = imgBv.byteOffset === undefined ? 0 : imgBv.byteOffset;
      const imgSlice = bin.subarray(imgOff, imgOff + imgBv.byteLength);
      const info = inspectImageBytes(imgSlice);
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
        lightInstances
      },
      parsed: {
        json,
        bin,
        imageInfos
      }
    };
  }

  function validateGlb(input, budgetOverrides) {
    const res = parseAndValidateGlb(input, budgetOverrides);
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

  function stripAndReconstructGlb(input, budgetOverrides) {
    const budgets = mergeBudgets(budgetOverrides);
    const res = parseAndValidateGlb(input, budgets);
    if (!res.ok) return res;

    const origBytes = toUint8Array(input).byteLength;
    const origBin = res.parsed.bin;
    const origImageInfos = res.parsed.imageInfos;
    const counter = { removedExtras: 0 };
    const clean = cloneStrippingExtras(res.parsed.json, counter);

    clean.asset = { version: '2.0' };
    delete clean.cameras;

    if (clean.extensions) {
      if (clean.extensions.VRMC_vrm) {
        const v1 = clean.extensions.VRMC_vrm;
        const cleanV1 = {};
        if (typeof v1.specVersion === 'string') cleanV1.specVersion = v1.specVersion;
        if (v1.humanoid) cleanV1.humanoid = v1.humanoid;
        if (v1.firstPerson) cleanV1.firstPerson = v1.firstPerson;
        clean.extensions.VRMC_vrm = cleanV1;
      }
      if (clean.extensions.VRM) {
        const v0 = clean.extensions.VRM;
        const cleanV0 = {};
        if (typeof v0.specVersion === 'string') cleanV0.specVersion = v0.specVersion;
        if (v0.humanoid) cleanV0.humanoid = v0.humanoid;
        if (v0.firstPerson) cleanV0.firstPerson = v0.firstPerson;
        clean.extensions.VRM = cleanV0;
      }
      if (clean.extensions.KHR_lights_punctual && Array.isArray(clean.extensions.KHR_lights_punctual.lights)) {
        for (let li = 0; li < clean.extensions.KHR_lights_punctual.lights.length; li++) {
          delete clean.extensions.KHR_lights_punctual.lights[li].name;
        }
      }
    }

    const stripNameArrays = ['scenes', 'meshes', 'materials', 'textures', 'images', 'samplers', 'skins', 'animations', 'accessors', 'bufferViews', 'buffers'];
    for (let sni = 0; sni < stripNameArrays.length; sni++) {
      const list = clean[stripNameArrays[sni]];
      if (Array.isArray(list)) {
        for (let j = 0; j < list.length; j++) {
          if (list[j] && typeof list[j] === 'object') delete list[j].name;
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
      collectMaterialTextureRefs(mat, function (texInfo) {
        if (isSafeInt(texInfo.index)) usedTextures[texInfo.index] = true;
      });
    });

    const origTextures = clean.textures || [];
    Object.keys(usedTextures).forEach(function (k) {
      const tx = origTextures[Number(k)];
      if (tx) {
        if (isSafeInt(tx.source)) usedImages[tx.source] = true;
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

    const newBvs = [];
    const bvMap = {};
    const binParts = [];
    let cursor = 0;

    function appendAligned(slice, target, byteStride) {
      const pad = (4 - (cursor % 4)) % 4;
      if (pad > 0) {
        binParts.push(new Uint8Array(pad));
        cursor += pad;
      }
      const entry = { buffer: 0, byteOffset: cursor, byteLength: slice.byteLength };
      if (byteStride !== undefined) entry.byteStride = byteStride;
      if (target !== undefined) entry.target = target;
      const idx = newBvs.length;
      newBvs.push(entry);
      binParts.push(slice);
      cursor += slice.byteLength;
      return idx;
    }

    function ensureAccessorBv(oldBvIdx) {
      if (bvMap[oldBvIdx] !== undefined) return bvMap[oldBvIdx];
      const oldBv = origBvs[oldBvIdx];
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
      clean.buffers = [{ byteLength: cursor }];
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
      const nextReq = prevReq.filter(function (e) { return !!remainingExtSet[e]; });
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

    const verify = parseAndValidateGlb(out, budgets);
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
      signal
    }).then(function (resp) {
      if (!resp || !resp.ok) {
        throw new Error('HTTP ' + (resp ? resp.status : 'error') + ' loading avatar');
      }
      if (resp.redirected) {
        throw new Error('Redirects are not allowed for avatar fetches');
      }
      const cl = resp.headers && typeof resp.headers.get === 'function' ? resp.headers.get('content-length') : null;
      if (cl !== null && /^\d+$/.test(cl.trim()) && Number(cl.trim()) > maxBytes) {
        throw new Error('Avatar response Content-Length exceeds byte budget');
      }
      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        const chunks = [];
        let total = 0;
        function pump() {
          return reader.read().then(function (step) {
            if (step.done) {
              const merged = new Uint8Array(total);
              let off = 0;
              for (let i = 0; i < chunks.length; i++) {
                merged.set(chunks[i], off);
                off += chunks[i].byteLength;
              }
              return merged;
            }
            const val = toUint8Array(step.value);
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

  function createSharingController(options) {
    const opts = options || {};
    const budgets = mergeBudgets(opts.budgets);
    const allowLocalhost = !!opts.allowLocalhost;
    const chunkSize = isSafeInt(opts.chunkSize) && opts.chunkSize >= 512 && opts.chunkSize <= 8192
      ? opts.chunkSize
      : DEFAULT_CHUNK_BYTES;
    const chunkIntervalMs = typeof opts.chunkIntervalMs === 'number' && opts.chunkIntervalMs >= 0
      ? opts.chunkIntervalMs : 25;
    const maxBackpressureRetries = typeof opts.maxBackpressureRetries === 'number' ? opts.maxBackpressureRetries : 40;
    const maxConcurrentOutgoing = typeof opts.maxConcurrentOutgoing === 'number' ? opts.maxConcurrentOutgoing : 2;
    const maxConcurrentIncoming = typeof opts.maxConcurrentIncoming === 'number' ? opts.maxConcurrentIncoming : 3;
    const maxTotalIncomingBytes = typeof opts.maxTotalIncomingBytes === 'number'
      ? opts.maxTotalIncomingBytes : 8 * 1024 * 1024;
    const transferTimeoutMs = typeof opts.transferTimeoutMs === 'number' ? opts.transferTimeoutMs : 30000;
    const controlWindowMs = typeof opts.controlWindowMs === 'number' ? opts.controlWindowMs : 10000;
    const maxControlPerWindow = typeof opts.maxControlPerWindow === 'number' ? opts.maxControlPerWindow : 12;

    const fetchImpl = opts.fetch || (typeof global.fetch === 'function' ? global.fetch.bind(global) : null);
    const urlApi = opts.URL || global.URL;
    const BlobCtor = opts.Blob || global.Blob;
    const nowFn = opts.now || function () { return Date.now(); };
    const setTimer = opts.setTimeout || function (fn, ms) { return global.setTimeout(fn, ms); };
    const clearTimer = opts.clearTimeout || function (id) { global.clearTimeout(id); };

    const getRoom = opts.getRoom || function () { return global.AWorldsRoom || null; };
    const getLocalAvatarSrc = opts.getLocalAvatarSrc || function () { return ''; };
    const applyRemoteAvatar = opts.applyRemoteAvatar || function () {};
    const emitEvent = opts.emitEvent || function () {};
    const onStateChange = opts.onStateChange || function () {};

    let shareMode = 'off';
    let preparedOffer = null;
    let lastError = '';
    let destroyed = false;
    let shareGen = 0;

    const peerOffers = new Map();
    const peerLoaded = new Map();
    const incomingTransfers = new Map();
    const incomingFetches = new Map();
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

    function revokeBlobUrl(blobUrl) {
      if (blobUrl && urlApi && typeof urlApi.revokeObjectURL === 'function') {
        try { urlApi.revokeObjectURL(blobUrl); } catch (_e) {}
      }
    }

    function createBlobUrl(bytes) {
      if (!BlobCtor || !urlApi || typeof urlApi.createObjectURL !== 'function') {
        throw new Error('Blob/URL API unavailable');
      }
      const blob = new BlobCtor([bytes], { type: 'model/gltf-binary' });
      return urlApi.createObjectURL(blob);
    }

    function safeSend(peerId, payload) {
      const room = getRoom();
      if (!room || typeof room.send !== 'function') return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      const encoded = JSON.stringify(payload);
      if (encoded.length > MAX_WIRE_JSON_BYTES) return false;
      return !!room.send(peerId, 'avatar', payload);
    }

    function isKnownUnblockedPeer(peerId) {
      const room = getRoom();
      if (!room || typeof peerId !== 'string' || !peerId) return false;
      if (typeof room.localId === 'function' && peerId === room.localId()) return false;
      if (typeof room.isBlocked === 'function' && room.isBlocked(peerId)) return false;
      if (typeof room.peers === 'function') {
        const list = room.peers();
        if (Array.isArray(list) && list.indexOf(peerId) === -1) return false;
      }
      return true;
    }

    function checkControlRate(peerId) {
      const t = nowFn();
      const list = controlRate.get(peerId) || [];
      const cutoff = t - controlWindowMs;
      const kept = [];
      for (let i = 0; i < list.length; i++) {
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
      let sum = 0;
      incomingTransfers.forEach(function (tr) { sum += tr.totalBytes; });
      return sum;
    }

    function cancelIncoming(peerId) {
      bumpPeerGen(peerId);
      const tr = incomingTransfers.get(peerId);
      if (tr) {
        if (tr.timer) clearTimer(tr.timer);
        incomingTransfers.delete(peerId);
      }
      const ac = incomingFetches.get(peerId);
      if (ac) {
        try { ac.abort(); } catch (_e) {}
        incomingFetches.delete(peerId);
      }
    }

    function cancelOutgoing(peerId) {
      const out = outgoingTransfers.get(peerId);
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
      const loaded = peerLoaded.get(peerId);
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
      const room = getRoom();
      if (!room || !preparedOffer || shareMode === 'off') return;
      const msg = buildOfferWireMessage(preparedOffer);
      if (!msg) return;
      const peers = typeof room.peers === 'function' ? room.peers() : [];
      for (let i = 0; i < peers.length; i++) {
        if (typeof room.isBlocked === 'function' && room.isBlocked(peers[i])) continue;
        safeSend(peers[i], msg);
      }
    }

    function broadcastRevoke() {
      const room = getRoom();
      if (!room) return;
      const peers = typeof room.peers === 'function' ? room.peers() : [];
      for (let i = 0; i < peers.length; i++) {
        if (typeof room.isBlocked === 'function' && room.isBlocked(peers[i])) continue;
        safeSend(peers[i], { v: WIRE_VERSION, t: 'revoke' });
      }
    }

    function setShareMode(mode, modeOpts) {
      const mOpts = modeOpts || {};
      const gen = ++shareGen;
      lastError = '';

      if (mode === 'off') {
        const wasActive = shareMode !== 'off' || preparedOffer !== null;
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

      const srcRaw = typeof mOpts.url === 'string' && mOpts.url.trim()
        ? mOpts.url.trim()
        : String(getLocalAvatarSrc() || '').trim();

      let loadSourcePromise;
      if (mode === 'nearby' && mOpts.bytes) {

        const raw = toUint8Array(mOpts.bytes);
        if (!raw) return Promise.resolve({ ok: false, reason: 'Invalid binary avatar input' });
        loadSourcePromise = Promise.resolve({ bytes: raw, url: null });
      } else {
        const urlCheck = validatePublicAvatarUrl(srcRaw, { allowLocalhost });
        if (!urlCheck.ok) {
          lastError = urlCheck.reason;
          notify();
          return Promise.resolve({ ok: false, reason: urlCheck.reason });
        }
        const maxFetch = mode === 'nearby' ? budgets.maxNearbyBytes : budgets.maxBytes;
        loadSourcePromise = fetchBoundedGlb(fetchImpl, urlCheck.url, maxFetch, undefined).then(function (bytes) {
          return { bytes, url: urlCheck.url };
        });
      }

      return loadSourcePromise.then(function (src) {
        if (destroyed || gen !== shareGen) return { ok: false, reason: 'Superseded' };
        if (mode === 'public-url') {
          const vRes = validateGlb(src.bytes, budgets);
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

        const nearbyBudgets = Object.assign({}, budgets, { maxBytes: Math.min(budgets.maxBytes, budgets.maxNearbyBytes) });
        const sRes = stripAndReconstructGlb(src.bytes, nearbyBudgets);
        if (!sRes.ok) {
          lastError = sRes.reason;
          notify();
          return { ok: false, code: sRes.code, reason: sRes.reason };
        }
        return sha256Hex(sRes.bytes).then(function (hash) {
          if (destroyed || gen !== shareGen) return { ok: false, reason: 'Superseded' };
          const totalChunks = Math.ceil(sRes.bytes.byteLength / chunkSize);
          shareMode = 'nearby';
          preparedOffer = {
            mode: 'nearby',
            sha256: hash,
            bytes: sRes.bytes.byteLength,
            totalChunks,
            chunkSize,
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
        const reason = (err && err.message) ? err.message : 'Failed to prepare avatar for sharing';
        lastError = reason;
        notify();
        return { ok: false, reason };
      });
    }

    function pumpOutgoingQueue() {
      if (destroyed || shareMode !== 'nearby' || !preparedOffer) return;
      while (outgoingTransfers.size < maxConcurrentOutgoing && outgoingQueue.length > 0) {
        const next = outgoingQueue.shift();
        if (!isKnownUnblockedPeer(next.peerId)) continue;
        if (next.sha256 !== preparedOffer.sha256) continue;
        if (outgoingTransfers.has(next.peerId)) continue;
        startOutgoingTransfer(next.peerId);
      }
    }

    function startOutgoingTransfer(peerId) {
      if (!preparedOffer || shareMode !== 'nearby' || !preparedOffer.strippedBytes) return;
      const tr = {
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
          if (tr.nextIdx >= tr.totalChunks) {
            outgoingTransfers.delete(peerId);
            emitEvent('aw-avatar-share-sent', { id: peerId, sha256: tr.sha256, bytes: tr.bytes.byteLength });
            pumpOutgoingQueue();
          } else {
            tr.timer = setTimer(step, chunkIntervalMs);
          }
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

    function acceptOffer(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) {
        return Promise.resolve({ ok: false, reason: 'Peer unavailable' });
      }
      const offer = peerOffers.get(peerId);
      if (!offer) {
        return Promise.resolve({ ok: false, reason: 'No pending offer from peer' });
      }

      if (offer.mode === 'public-url') {
        cancelIncoming(peerId);
        const fGen = currentPeerGen(peerId);
        const ac = typeof global.AbortController === 'function' ? new global.AbortController() : null;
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
            const reason = (err && err.message) ? err.message : 'Fetch failed';
            emitEvent('aw-avatar-share-rejected', { id: peerId, reason });
            notify();
            return { ok: false, reason };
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
        const tr = {
          gen: currentPeerGen(peerId),
          sha256: offer.sha256,
          totalBytes: offer.bytes,
          totalChunks: offer.chunks,
          chunkSize: offer.chunkSize,
          chunks: new Array(offer.chunks),
          receivedChunks: 0,
          receivedBytes: 0,
          offer,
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
        const sent = safeSend(peerId, {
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
      const offer = peerOffers.get(peerId);
      cancelIncoming(peerId);
      peerOffers.delete(peerId);
      if (offer && isKnownUnblockedPeer(peerId)) {
        safeSend(peerId, { v: WIRE_VERSION, t: 'decline', sha256: offer.sha256 });
      }
      notify();
      return true;
    }

    function verifyAndApplyRemoteBytes(peerId, bytes, offer, expectedGen) {
      const gen = expectedGen !== undefined ? expectedGen : currentPeerGen(peerId);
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
        const activeBudgets = offer.mode === 'nearby'
          ? Object.assign({}, budgets, { maxBytes: Math.min(budgets.maxBytes, budgets.maxNearbyBytes) })
          : budgets;
        const vRes = validateGlb(bytes, activeBudgets);
        if (!vRes.ok) {
          emitEvent('aw-avatar-share-rejected', { id: peerId, code: vRes.code, reason: vRes.reason });
          notify();
          return { ok: false, code: vRes.code, reason: vRes.reason };
        }
        const blobUrl = createBlobUrl(bytes);
        const prev = peerLoaded.get(peerId);
        if (prev) revokeBlobUrl(prev.blobUrl);
        peerLoaded.set(peerId, {
          mode: offer.mode,
          sha256: actualHash,
          blobUrl,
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
        return { ok: true, sha256: actualHash, blobUrl, stats: vRes.stats };
      });
    }

    function handlePeerJoin(peerId) {
      if (destroyed || !isKnownUnblockedPeer(peerId)) return;
      if (shareMode !== 'off' && preparedOffer) {
        const msg = buildOfferWireMessage(preparedOffer);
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

      const t = data.t;
      if (t !== 'chunk' && !checkControlRate(peerId)) return;

      if (t === 'offer') {
        if (typeof data.sha256 !== 'string' || !HEX_SHA256_RE.test(data.sha256)) return;
        if (!isSafeInt(data.bytes) || data.bytes < 12) return;

        if (data.mode === 'public-url') {
          if (data.bytes > budgets.maxBytes) return;
          const urlCheck = validatePublicAvatarUrl(data.url, { allowLocalhost });
          if (!urlCheck.ok) return;

          peerOffers.set(peerId, {
            peerId,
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
          const expectedChunks = Math.ceil(data.bytes / data.chunkSize);
          if (!isSafeInt(data.chunks) || data.chunks !== expectedChunks || data.chunks > 600) return;
          peerOffers.set(peerId, {
            peerId,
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
        for (let qi = 0; qi < outgoingQueue.length; qi++) {
          if (outgoingQueue[qi].peerId === peerId) return;
        }
        if (outgoingQueue.length >= 8) return;
        outgoingQueue.push({ peerId, sha256: data.sha256 });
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

        const tr = incomingTransfers.get(peerId);
        if (!tr) return;
        if (data.sha256 !== tr.sha256 || data.n !== tr.totalChunks) return;
        if (!isSafeInt(data.i) || data.i >= tr.totalChunks) {
          cancelIncoming(peerId);
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Invalid chunk index' });
          notify();
          return;
        }
        if (tr.chunks[data.i] !== undefined) return;
        const decoded = base64ToBytes(data.b64, tr.chunkSize);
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

        incomingTransfers.delete(peerId);
        if (tr.receivedBytes !== tr.totalBytes) {
          emitEvent('aw-avatar-share-rejected', { id: peerId, reason: 'Reassembled size mismatch' });
          notify();
          return;
        }
        const merged = new Uint8Array(tr.totalBytes);
        let off = 0;
        for (let ci = 0; ci < tr.totalChunks; ci++) {
          merged.set(tr.chunks[ci], off);
          off += tr.chunks[ci].byteLength;
        }
        verifyAndApplyRemoteBytes(peerId, merged, tr.offer, tr.gen);
      }
    }

    function getMenuItems() {
      const items = [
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
      let anyPeerRow = false;

      peerOffers.forEach(function (offer, peerId) {
        if (!isKnownUnblockedPeer(peerId)) return;
        anyPeerRow = true;
        const labelId = shortPeerId(peerId);
        const inProg = incomingTransfers.get(peerId);
        const fetching = incomingFetches.has(peerId);
        if (inProg) {
          const pct = Math.round((inProg.receivedChunks / Math.max(1, inProg.totalChunks)) * 100);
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
          const desc = offer.mode === 'public-url'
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
        const labelId = shortPeerId(peerId);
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
      const offers = [];
      peerOffers.forEach(function (o) {
        offers.push({
          peerId: o.peerId,
          mode: o.mode,
          host: o.host || null,
          bytes: o.bytes,
          sha256: o.sha256
        });
      });
      const loaded = [];
      peerLoaded.forEach(function (l, id) {
        loaded.push({ peerId: id, mode: l.mode, sha256: l.sha256, host: l.host });
      });
      return {
        shareMode,
        prepared: preparedOffer ? {
          mode: preparedOffer.mode,
          sha256: preparedOffer.sha256,
          bytes: preparedOffer.bytes,
          url: preparedOffer.url || null,
          chunks: preparedOffer.totalChunks || 0
        } : null,
        offers,
        loaded,
        incomingCount: incomingTransfers.size + incomingFetches.size,
        outgoingCount: outgoingTransfers.size,
        lastError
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
      setShareMode,
      acceptOffer,
      declineOffer,
      resetPeerAvatar,
      handlePeerJoin,
      handlePeerLeave,
      handlePeerBlock,
      handlePeerMessage,
      getMenuItems,
      getState,
      destroy
    };
  }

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
        const self = this;
        const scene = this.el;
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
            const rig = scene.querySelector(self.data.rig);
            const comp = rig && rig.components && rig.components['aw-avatar'];
            return (comp && comp.data && comp.data.src) ? comp.data.src : '';
          },
          applyRemoteAvatar: function (peerId, url) {
            const room = global.AWorldsRoom;
            if (!room || typeof room.rig !== 'function') return;
            const rigEl = room.rig(peerId);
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
          const d = e && e.detail;
          if (d && d.id) self._controller.handlePeerJoin(d.id);
        };
        this._onPeerLeave = function (e) {
          const d = e && e.detail;
          if (d && d.id) self._controller.handlePeerLeave(d.id);
        };
        this._onPeerBlock = function (e) {
          const d = e && e.detail;
          if (d && d.id) self._controller.handlePeerBlock(d.id, !!d.blocked);
        };
        this._onPeerMessage = function (e) {
          const d = e && e.detail;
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
        const scene = this.el;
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
    DEFAULT_BUDGETS,
    ALLOWED_EXTENSIONS,
    MAX_WIRE_JSON_BYTES,
    validatePublicAvatarUrl,
    validateGlb,
    stripAndReconstructGlb,
    inspectImageBytes,
    stripImageMetadata,
    sha256Hex,
    createSharingController
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
