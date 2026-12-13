#!/usr/bin/env node
/**
 * A-Worlds VRM 1.0 Inspector & Minimal GLB-to-VRM1 Wrapper
 *
 * Zero-dependency Node ESM tool for checking VRM 1.0 (`VRMC_vrm`) spec
 * compliance and A-Worlds (`aw-avatar` + `aw-sharing`) readiness, and for
 * wrapping an authorized humanoid GLB into a minimal VRM 1.0 binary.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const GLB_MAGIC = 0x46546c67; // 'glTF'
export const GLB_VERSION = 2;
export const CHUNK_JSON = 0x4e4f534a; // 'JSON'
export const CHUNK_BIN = 0x004e4942;  // 'BIN\0'

export const REQUIRED_HUMANOID_BONES = Object.freeze([
  'hips', 'spine', 'head',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand'
]);

/**
 * Official VRM 1.0 humanoid bone hierarchy (bone -> nearest allowed humanoid ancestor chain).
 * Per VRMC_vrm-1.0/humanoid.md, optional intermediate bones may be omitted unless marked
 * "Needs Parent Bone = Yes" (upperChest requires chest; distal/intermediate finger bones
 * require their parent finger bone).
 */
export const HUMANOID_BONE_PARENTS = Object.freeze({
  hips: null,
  spine: ['hips'],
  chest: ['spine'],
  upperChest: ['chest'],
  neck: ['upperChest', 'chest', 'spine'],
  head: ['neck', 'upperChest', 'chest', 'spine'],
  leftEye: ['head'],
  rightEye: ['head'],
  jaw: ['head'],
  leftUpperLeg: ['hips'],
  leftLowerLeg: ['leftUpperLeg'],
  leftFoot: ['leftLowerLeg'],
  leftToes: ['leftFoot'],
  rightUpperLeg: ['hips'],
  rightLowerLeg: ['rightUpperLeg'],
  rightFoot: ['rightLowerLeg'],
  rightToes: ['rightFoot'],
  leftShoulder: ['upperChest', 'chest', 'spine'],
  leftUpperArm: ['leftShoulder', 'upperChest', 'chest', 'spine'],
  leftLowerArm: ['leftUpperArm'],
  leftHand: ['leftLowerArm'],
  rightShoulder: ['upperChest', 'chest', 'spine'],
  rightUpperArm: ['rightShoulder', 'upperChest', 'chest', 'spine'],
  rightLowerArm: ['rightUpperArm'],
  rightHand: ['rightLowerArm'],
  leftThumbMetacarpal: ['leftHand'],
  leftThumbProximal: ['leftThumbMetacarpal'],
  leftThumbDistal: ['leftThumbProximal'],
  leftIndexProximal: ['leftHand'],
  leftIndexIntermediate: ['leftIndexProximal'],
  leftIndexDistal: ['leftIndexIntermediate'],
  leftMiddleProximal: ['leftHand'],
  leftMiddleIntermediate: ['leftMiddleProximal'],
  leftMiddleDistal: ['leftMiddleIntermediate'],
  leftRingProximal: ['leftHand'],
  leftRingIntermediate: ['leftRingProximal'],
  leftRingDistal: ['leftRingIntermediate'],
  leftLittleProximal: ['leftHand'],
  leftLittleIntermediate: ['leftLittleProximal'],
  leftLittleDistal: ['leftLittleIntermediate'],
  rightThumbMetacarpal: ['rightHand'],
  rightThumbProximal: ['rightThumbMetacarpal'],
  rightThumbDistal: ['rightThumbProximal'],
  rightIndexProximal: ['rightHand'],
  rightIndexIntermediate: ['rightIndexProximal'],
  rightIndexDistal: ['rightIndexIntermediate'],
  rightMiddleProximal: ['rightHand'],
  rightMiddleIntermediate: ['rightMiddleProximal'],
  rightMiddleDistal: ['rightMiddleIntermediate'],
  rightRingProximal: ['rightHand'],
  rightRingIntermediate: ['rightRingProximal'],
  rightRingDistal: ['rightRingIntermediate'],
  rightLittleProximal: ['rightHand'],
  rightLittleIntermediate: ['rightLittleProximal'],
  rightLittleDistal: ['rightLittleIntermediate']
});

export const STRICT_PARENT_REQUIRED = Object.freeze(new Set([
  'upperChest',
  'leftThumbProximal', 'leftThumbDistal',
  'leftIndexIntermediate', 'leftIndexDistal',
  'leftMiddleIntermediate', 'leftMiddleDistal',
  'leftRingIntermediate', 'leftRingDistal',
  'leftLittleIntermediate', 'leftLittleDistal',
  'rightThumbProximal', 'rightThumbDistal',
  'rightIndexIntermediate', 'rightIndexDistal',
  'rightMiddleIntermediate', 'rightMiddleDistal',
  'rightRingIntermediate', 'rightRingDistal',
  'rightLittleIntermediate', 'rightLittleDistal'
]));

export const ALL_HUMANOID_BONES = Object.freeze(Object.keys(HUMANOID_BONE_PARENTS));

export const VRM1_META_ENUMS = Object.freeze({
  avatarPermission: ['onlyAuthor', 'onlySeparatelyLicensedPerson', 'everyone'],
  commercialUsage: ['personalNonProfit', 'personalProfit', 'corporation'],
  creditNotation: ['required', 'unnecessary'],
  modification: ['prohibited', 'allowModification', 'allowModificationRedistribution']
});

export const VRM1_FIRST_PERSON_TYPES = Object.freeze([
  'auto', 'both', 'thirdPersonOnly', 'firstPersonOnly'
]);

export const AW_SHARING_BUDGETS = Object.freeze({
  maxBytes: 4 * 1024 * 1024,
  maxNearbyBytes: 2621440,
  maxNodes: 256,
  maxMeshes: 64,
  maxVertices: 65536,
  maxTriangles: 50000,
  maxTextures: 16,
  maxTextureDimension: 2048,
  maxTexturePixels: 8 * 1024 * 1024,
  maxLights: 4
});

export const AW_SHARING_ALLOWED_EXTENSIONS = Object.freeze(new Set([
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_specular',
  'KHR_materials_ior',
  'KHR_materials_pbrSpecularGlossiness',
  'KHR_texture_transform',
  'KHR_lights_punctual',
  'VRMC_vrm',
  'VRM',
  'VRMC_node_constraint'
]));

const CENTER_ALIASES = {
  hips: 'hips', hip: 'hips', pelvis: 'hips', roothips: 'hips',
  spine: 'spine', spine0: 'spine', spine1: 'spine', lowerback: 'spine',
  chest: 'chest', spine2: 'chest', torso: 'chest',
  upperchest: 'upperChest', spine3: 'upperChest', chest2: 'upperChest',
  neck: 'neck', neck1: 'neck',
  head: 'head',
  jaw: 'jaw'
};

const LIMB_ALIASES = {
  eye: 'Eye', eyeball: 'Eye',
  shoulder: 'Shoulder', clavicle: 'Shoulder', collar: 'Shoulder',
  upperarm: 'UpperArm', arm: 'UpperArm', uarm: 'UpperArm', uparm: 'UpperArm', humerus: 'UpperArm',
  lowerarm: 'LowerArm', forearm: 'LowerArm', elbow: 'LowerArm', larm: 'LowerArm', loarm: 'LowerArm',
  hand: 'Hand', wrist: 'Hand',
  upperleg: 'UpperLeg', upleg: 'UpperLeg', thigh: 'UpperLeg', uleg: 'UpperLeg',
  lowerleg: 'LowerLeg', leg: 'LowerLeg', calf: 'LowerLeg', shin: 'LowerLeg', knee: 'LowerLeg',
  foot: 'Foot', ankle: 'Foot',
  toes: 'Toes', toe: 'Toes', toebase: 'Toes', ball: 'Toes',
  thumbmetacarpal: 'ThumbMetacarpal', thumb1: 'ThumbMetacarpal',
  thumbproximal: 'ThumbProximal', thumb2: 'ThumbProximal',
  thumbdistal: 'ThumbDistal', thumb3: 'ThumbDistal',
  indexproximal: 'IndexProximal', index1: 'IndexProximal',
  indexintermediate: 'IndexIntermediate', index2: 'IndexIntermediate',
  indexdistal: 'IndexDistal', index3: 'IndexDistal',
  middleproximal: 'MiddleProximal', middle1: 'MiddleProximal',
  middleintermediate: 'MiddleIntermediate', middle2: 'MiddleIntermediate',
  middledistal: 'MiddleDistal', middle3: 'MiddleDistal',
  ringproximal: 'RingProximal', ring1: 'RingProximal',
  ringintermediate: 'RingIntermediate', ring2: 'RingIntermediate',
  ringdistal: 'RingDistal', ring3: 'RingDistal',
  littleproximal: 'LittleProximal', pinky1: 'LittleProximal', little1: 'LittleProximal',
  littleintermediate: 'LittleIntermediate', pinky2: 'LittleIntermediate', little2: 'LittleIntermediate',
  littledistal: 'LittleDistal', pinky3: 'LittleDistal', little3: 'LittleDistal'
};

const ALL_BONE_SET = new Set(ALL_HUMANOID_BONES);

export function matchHumanoidBoneName(rawName) {
  if (!rawName || typeof rawName !== 'string') return null;
  if (ALL_BONE_SET.has(rawName)) return rawName;

  let s = rawName.trim();
  if (/(^|[_\-.])(end|nub|twist|roll|aim|sec|helper|ik|pole|target)([_\-.]|$)/i.test(s)) {
    return null;
  }
  s = s.replace(/^(mixamorig\d*[:_]?|j_bip_|bip\d+_|valvebiped_|cc_base_|def[-_.]|org[-_.]|mch[-_.]|armature[:_.]?|skeleton[:_.]?)/i, '');
  s = s.replace(/^c_/i, '');

  let side = null;
  let rest = s;
  const pre = rest.match(/^(left|right)[\s_.\-:]*(.+)$/i);
  if (pre) {
    side = pre[1].toLowerCase();
    rest = pre[2];
  } else {
    const shortPre = rest.match(/^([lr])[\s_.\-:]+(.+)$/i);
    if (shortPre) {
      side = shortPre[1].toLowerCase() === 'l' ? 'left' : 'right';
      rest = shortPre[2];
    } else {
      const suf = rest.match(/^(.+?)[\s_.\-:]+(left|right|[lr])(?:\.\d+)?$/i);
      if (suf) {
        const tok = suf[2].toLowerCase();
        side = (tok === 'l' || tok === 'left') ? 'left' : 'right';
        rest = suf[1];
      } else {
        const camel = rest.match(/^(.+?)(Left|Right)$/);
        if (camel) {
          side = camel[2].toLowerCase();
          rest = camel[1];
        }
      }
    }
  }

  const cleaned = rest.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return null;
  if (!side) {
    return CENTER_ALIASES[cleaned] || null;
  }
  const suffix = LIMB_ALIASES[cleaned];
  return suffix ? side + suffix : null;
}

export function parseGlb(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 20) {
    throw new Error('GLB file is too small (< 20 bytes)');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new Error(`Invalid GLB magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, true);
  if (version !== GLB_VERSION) {
    throw new Error(`Unsupported GLB version: ${version}`);
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength !== bytes.byteLength) {
    throw new Error(`GLB length header (${totalLength}) does not match file size (${bytes.byteLength})`);
  }
  if (totalLength % 4 !== 0) {
    throw new Error('GLB total length is not 4-byte aligned');
  }

  let offset = 12;
  let json = null;
  let bin = null;
  let chunkIndex = 0;

  while (offset < totalLength) {
    if (offset + 8 > totalLength) {
      throw new Error('Truncated GLB chunk header');
    }
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (chunkLen % 4 !== 0) {
      throw new Error(`GLB chunk ${chunkIndex} length (${chunkLen}) is not 4-byte aligned`);
    }
    if (offset + chunkLen > totalLength) {
      throw new Error(`GLB chunk ${chunkIndex} extends past end of file`);
    }
    const payload = bytes.subarray(offset, offset + chunkLen);
    if (chunkIndex === 0) {
      if (chunkType !== CHUNK_JSON) {
        throw new Error('First GLB chunk must be JSON');
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(payload);
      json = JSON.parse(text);
    } else if (chunkType === CHUNK_BIN) {
      if (bin !== null) {
        throw new Error('Multiple BIN chunks are not allowed in glTF 2.0');
      }
      bin = payload;
    }
    offset += chunkLen;
    chunkIndex += 1;
  }

  if (!json || typeof json !== 'object') {
    throw new Error('Missing JSON chunk in GLB');
  }
  return { json, bin, byteLength: bytes.byteLength };
}

export function buildGlb(json, bin = null) {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binBytes = bin ? (bin instanceof Uint8Array ? bin : new Uint8Array(bin)) : null;
  const binPad = binBytes ? (4 - (binBytes.byteLength % 4)) % 4 : 0;
  const binChunkLen = binBytes ? binBytes.byteLength + binPad : 0;

  const totalLen = 12 + 8 + jsonChunkLen + (binBytes ? 8 + binChunkLen : 0);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLen, true);

  let offset = 12;
  view.setUint32(offset, jsonChunkLen, true);
  view.setUint32(offset + 4, CHUNK_JSON, true);
  offset += 8;
  out.set(jsonRaw, offset);
  offset += jsonRaw.byteLength;
  for (let i = 0; i < jsonPad; i++) out[offset++] = 0x20;

  if (binBytes) {
    view.setUint32(offset, binChunkLen, true);
    view.setUint32(offset + 4, CHUNK_BIN, true);
    offset += 8;
    out.set(binBytes, offset);
    offset += binBytes.byteLength;
    for (let i = 0; i < binPad; i++) out[offset++] = 0x00;
  }

  return out;
}

export function readImageDimensions(bytes, mimeType) {
  if (!bytes || bytes.byteLength < 12) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // PNG
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  ) {
    return { width: v.getUint32(16, false), height: v.getUint32(20, false), format: 'image/png' };
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2;
    while (off + 4 <= bytes.byteLength) {
      if (bytes[off] !== 0xff) break;
      while (off < bytes.byteLength && bytes[off] === 0xff) off++;
      if (off >= bytes.byteLength) break;
      const marker = bytes[off++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (off + 2 > bytes.byteLength) break;
      const segLen = v.getUint16(off, false);
      if (segLen < 2 || off + segLen > bytes.byteLength) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && segLen >= 7) {
        return { width: v.getUint16(off + 5, false), height: v.getUint16(off + 3, false), format: 'image/jpeg' };
      }
      off += segLen;
    }
  }

  // WebP
  if (
    bytes.byteLength >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X' && bytes.byteLength >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return { width: w, height: h, format: 'image/webp' };
    }
    if (chunk === 'VP8 ' && bytes.byteLength >= 30) {
      return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff, format: 'image/webp' };
    }
    if (chunk === 'VP8L' && bytes.byteLength >= 25) {
      const bits = v.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: 'image/webp' };
    }
  }

  return mimeType ? null : null;
}

function quatToMat4(q) {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    0, 0, 0, 1
  ];
}

function mulMat4(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

function computeWorldPositions(nodes) {
  const parentMap = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const ch = nodes[i]?.children;
    if (Array.isArray(ch)) {
      for (const c of ch) parentMap.set(c, i);
    }
  }
  const cache = new Map();
  const visiting = new Set();

  function getWorld(idx) {
    if (cache.has(idx)) return cache.get(idx);
    if (visiting.has(idx)) return null; // cycle
    visiting.add(idx);
    const n = nodes[idx] || {};
    let local;
    if (Array.isArray(n.matrix) && n.matrix.length === 16) {
      local = n.matrix.slice();
    } else {
      const t = n.translation || [0, 0, 0];
      const r = n.rotation || [0, 0, 0, 1];
      const s = n.scale || [1, 1, 1];
      local = quatToMat4(r);
      local[0] *= s[0]; local[1] *= s[0]; local[2] *= s[0];
      local[4] *= s[1]; local[5] *= s[1]; local[6] *= s[1];
      local[8] *= s[2]; local[9] *= s[2]; local[10] *= s[2];
      local[12] = t[0]; local[13] = t[1]; local[14] = t[2];
    }
    const p = parentMap.get(idx);
    const wm = p === undefined ? local : (() => {
      const pm = getWorld(p);
      return pm ? mulMat4(pm, local) : null;
    })();
    visiting.delete(idx);
    cache.set(idx, wm);
    return wm;
  }

  const pos = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const wm = getWorld(i);
    if (wm) pos.set(i, [wm[12], wm[13], wm[14]]);
  }
  return { parentMap, positions: pos };
}

function isAncestor(parentMap, candidateAncestor, nodeIdx) {
  const seen = new Set();
  let cur = parentMap.get(nodeIdx);
  while (cur !== undefined && !seen.has(cur)) {
    if (cur === candidateAncestor) return true;
    seen.add(cur);
    cur = parentMap.get(cur);
  }
  return false;
}

export function validateHumanoidHierarchy(humanBones, parentMap, nodeCount) {
  const errors = [];
  const usedNodes = new Map();

  for (const [bone, entry] of Object.entries(humanBones)) {
    if (!ALL_BONE_SET.has(bone)) {
      errors.push(`Unknown VRMC_vrm humanoid bone key: ${bone}`);
      continue;
    }
    const idx = entry && typeof entry === 'object' ? entry.node : entry;
    if (!Number.isInteger(idx) || idx < 0 || idx >= nodeCount) {
      errors.push(`Humanoid bone "${bone}" references out-of-range node ${idx}`);
      continue;
    }
    if (usedNodes.has(idx)) {
      errors.push(`Duplicate humanoid node assignment: node ${idx} mapped to both "${usedNodes.get(idx)}" and "${bone}"`);
    } else {
      usedNodes.set(idx, bone);
    }
  }

  for (const req of REQUIRED_HUMANOID_BONES) {
    if (!(req in humanBones)) {
      errors.push(`Missing required VRM 1.0 humanoid bone: ${req}`);
    }
  }

  for (const [bone, entry] of Object.entries(humanBones)) {
    const allowedParents = HUMANOID_BONE_PARENTS[bone];
    if (!allowedParents) continue;
    const idx = entry && typeof entry === 'object' ? entry.node : entry;
    if (!Number.isInteger(idx) || idx < 0 || idx >= nodeCount) continue;

    if (STRICT_PARENT_REQUIRED.has(bone)) {
      const strictParent = allowedParents[0];
      if (!(strictParent in humanBones)) {
        errors.push(`Humanoid bone "${bone}" requires parent bone "${strictParent}" to be mapped`);
        continue;
      }
    }

    const nearestMappedParent = allowedParents.find((p) => p in humanBones);
    if (nearestMappedParent) {
      const pEntry = humanBones[nearestMappedParent];
      const pIdx = pEntry && typeof pEntry === 'object' ? pEntry.node : pEntry;
      if (Number.isInteger(pIdx) && !isAncestor(parentMap, pIdx, idx)) {
        errors.push(`Humanoid bone "${bone}" (node ${idx}) is not a descendant of "${nearestMappedParent}" (node ${pIdx})`);
      }
    }
  }

  return errors;
}

function hasNestedUri(value, seen = new Set()) {
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((v) => hasNestedUri(v, seen));
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'uri' && typeof v === 'string') return true;
    if (v && typeof v === 'object' && hasNestedUri(v, seen)) return true;
  }
  return false;
}

export function inspectVrmBuffer(input, opts = {}) {
  const budgets = { ...AW_SHARING_BUDGETS, ...(opts.budgets || {}) };
  const errors = [];
  const warnings = [];
  const sharingIssues = [];

  let parsed;
  try {
    parsed = parseGlb(input);
  } catch (err) {
    return {
      ok: false,
      format: 'invalid',
      vrm1Valid: false,
      sharingPublicReady: false,
      sharingNearbyReady: false,
      stats: { byteLength: input?.byteLength || 0 },
      meta: null,
      extensions: { used: [], required: [], unsupportedForSharing: [] },
      errors: [err.message],
      warnings: [],
      sharingIssues: [err.message]
    };
  }

  const { json, bin, byteLength } = parsed;
  const nodes = Array.isArray(json.nodes) ? json.nodes : [];
  const meshes = Array.isArray(json.meshes) ? json.meshes : [];
  const images = Array.isArray(json.images) ? json.images : [];
  const textures = Array.isArray(json.textures) ? json.textures : [];
  const accessors = Array.isArray(json.accessors) ? json.accessors : [];
  const bufferViews = Array.isArray(json.bufferViews) ? json.bufferViews : [];
  const skins = Array.isArray(json.skins) ? json.skins : [];
  const animations = Array.isArray(json.animations) ? json.animations : [];
  const cameras = Array.isArray(json.cameras) ? json.cameras : [];
  const extensionsUsed = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  const extensionsRequired = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  const exts = json.extensions && typeof json.extensions === 'object' ? json.extensions : {};

  if (!json.asset || json.asset.version !== '2.0') {
    errors.push(`glTF asset.version must be "2.0" (found ${JSON.stringify(json.asset?.version)})`);
  }

  let format = 'gltf';
  if (exts.VRMC_vrm) format = 'vrm1';
  else if (exts.VRM) format = 'vrm0';

  // Geometry stats & bounds
  let totalTriangles = 0;
  let totalVertices = 0;
  let totalMorphTargets = 0;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const m of meshes) {
    if (!Array.isArray(m?.primitives)) continue;
    for (const p of m.primitives) {
      const posIdx = p?.attributes?.POSITION;
      if (Number.isInteger(posIdx) && accessors[posIdx]) {
        const acc = accessors[posIdx];
        totalVertices += acc.count || 0;
        if (Array.isArray(acc.min) && acc.min.length >= 2) minY = Math.min(minY, acc.min[1]);
        if (Array.isArray(acc.max) && acc.max.length >= 2) maxY = Math.max(maxY, acc.max[1]);
      }
      if (Number.isInteger(p?.indices) && accessors[p.indices]) {
        totalTriangles += Math.floor((accessors[p.indices].count || 0) / 3);
      } else if (Number.isInteger(posIdx) && accessors[posIdx]) {
        totalTriangles += Math.floor((accessors[posIdx].count || 0) / 3);
      }
      if (Array.isArray(p?.targets)) {
        totalMorphTargets = Math.max(totalMorphTargets, p.targets.length);
      }
    }
  }

  // Texture dimension checks
  let maxTextureDimension = 0;
  let totalTexturePixels = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (img?.uri) {
      sharingIssues.push(`Image ${i} uses external/data URI (rejected by aw-sharing)`);
      continue;
    }
    if (Number.isInteger(img?.bufferView) && bufferViews[img.bufferView] && bin) {
      const bv = bufferViews[img.bufferView];
      const off = bv.byteOffset || 0;
      const len = bv.byteLength || 0;
      if (off + len <= bin.byteLength) {
        const dims = readImageDimensions(bin.subarray(off, off + len), img.mimeType);
        if (dims) {
          maxTextureDimension = Math.max(maxTextureDimension, dims.width, dims.height);
          totalTexturePixels += dims.width * dims.height;
        }
      }
    }
  }

  // Lights count
  const lightDefs = Array.isArray(exts.KHR_lights_punctual?.lights) ? exts.KHR_lights_punctual.lights.length : 0;
  let lightInstances = 0;
  for (const n of nodes) {
    if (n?.extensions?.KHR_lights_punctual) lightInstances += 1;
  }
  const lightsCount = Math.max(lightDefs, lightInstances);

  // Node transforms & hierarchy
  const { parentMap, positions } = computeWorldPositions(nodes);
  let nonUniformScaleNodes = 0;
  let floatDriftScaleNodes = 0;
  for (let i = 0; i < nodes.length; i++) {
    const s = nodes[i]?.scale;
    if (Array.isArray(s) && s.length === 3) {
      const [sx, sy, sz] = s;
      const nonPos = !(sx > 0 && sy > 0 && sz > 0);
      const nonUniform = Math.abs(sx - sy) > 1e-4 || Math.abs(sy - sz) > 1e-4 || Math.abs(sx - sz) > 1e-4;
      if (nonPos || nonUniform) {
        nonUniformScaleNodes += 1;
        if (format === 'vrm1') {
          errors.push(`Node ${i} ("${nodes[i].name || ''}") violates VRM 1.0 positive uniform scale: [${s.join(', ')}]`);
        } else {
          warnings.push(`Node ${i} ("${nodes[i].name || ''}") has non-uniform or non-positive scale: [${s.join(', ')}]`);
        }
      } else if (sx !== sy || sy !== sz) {
        floatDriftScaleNodes += 1;
      }
    }
  }
  if (floatDriftScaleNodes > 0) {
    warnings.push(`${floatDriftScaleNodes} node(s) have minor float32 scale drift (< 1e-4); wrap normalizes these to exact uniform scale`);
  }

  // Extensions compatibility
  const allDeclaredExt = Array.from(new Set([...extensionsUsed, ...extensionsRequired, ...Object.keys(exts)]));
  const unsupportedForSharing = allDeclaredExt.filter((e) => !AW_SHARING_ALLOWED_EXTENSIONS.has(e));
  for (const ext of unsupportedForSharing) {
    sharingIssues.push(`Extension "${ext}" is not in aw-sharing allowlist`);
  }

  // VRM 1.0 specific validation
  let vrmErrors = [];
  let metaSummary = null;
  let mappedBoneCount = 0;
  let requiredBoneCount = 0;
  let facing = 'unknown';

  if (format === 'vrm1') {
    const vrm = exts.VRMC_vrm;
    if (!extensionsUsed.includes('VRMC_vrm')) {
      vrmErrors.push('extensionsUsed must include "VRMC_vrm"');
    }
    if (extensionsRequired.includes('VRMC_vrm')) {
      warnings.push('VRMC_vrm is in extensionsRequired; VRM 1.0 recommends listing it only in extensionsUsed');
    }
    if (vrm.specVersion !== '1.0') {
      vrmErrors.push(`VRMC_vrm.specVersion must be "1.0" (found ${JSON.stringify(vrm.specVersion)})`);
    }

    // Meta checks
    const meta = vrm.meta;
    if (!meta || typeof meta !== 'object') {
      vrmErrors.push('VRMC_vrm.meta is required');
    } else {
      if (typeof meta.name !== 'string' || meta.name.trim().length === 0) {
        vrmErrors.push('VRMC_vrm.meta.name must be a non-empty string');
      }
      if (!Array.isArray(meta.authors) || meta.authors.length === 0 || meta.authors.some((a) => typeof a !== 'string' || !a.trim())) {
        vrmErrors.push('VRMC_vrm.meta.authors must be a non-empty array of non-empty strings');
      }
      if (typeof meta.licenseUrl !== 'string' || meta.licenseUrl.trim().length === 0) {
        vrmErrors.push('VRMC_vrm.meta.licenseUrl must be a non-empty string');
      }
      for (const [field, allowed] of Object.entries(VRM1_META_ENUMS)) {
        if (meta[field] !== undefined && !allowed.includes(meta[field])) {
          vrmErrors.push(`VRMC_vrm.meta.${field} has invalid value "${meta[field]}"`);
        }
      }
      if (meta.allowRedistribution !== undefined && typeof meta.allowRedistribution !== 'boolean') {
        vrmErrors.push('VRMC_vrm.meta.allowRedistribution must be a boolean');
      }
      if (meta.thumbnailImage !== undefined) {
        if (!Number.isInteger(meta.thumbnailImage) || meta.thumbnailImage < 0 || meta.thumbnailImage >= images.length) {
          vrmErrors.push(`VRMC_vrm.meta.thumbnailImage (${meta.thumbnailImage}) is out of range`);
        }
      }
      metaSummary = {
        name: meta.name || null,
        version: meta.version || null,
        authors: Array.isArray(meta.authors) ? meta.authors : [],
        licenseUrl: meta.licenseUrl || null,
        avatarPermission: meta.avatarPermission ?? 'onlyAuthor',
        commercialUsage: meta.commercialUsage ?? 'personalNonProfit',
        allowRedistribution: meta.allowRedistribution ?? false,
        modification: meta.modification ?? 'prohibited',
        creditNotation: meta.creditNotation ?? 'required'
      };
    }

    // Humanoid checks
    const humanBones = vrm.humanoid?.humanBones;
    if (!humanBones || typeof humanBones !== 'object') {
      vrmErrors.push('VRMC_vrm.humanoid.humanBones is required');
    } else {
      mappedBoneCount = Object.keys(humanBones).length;
      requiredBoneCount = REQUIRED_HUMANOID_BONES.filter((b) => b in humanBones).length;
      vrmErrors.push(...validateHumanoidHierarchy(humanBones, parentMap, nodes.length));

      // Facing and T-pose heuristics
      const lArm = positions.get(humanBones.leftUpperArm?.node);
      const rArm = positions.get(humanBones.rightUpperArm?.node);
      const lHand = positions.get(humanBones.leftHand?.node);
      const rHand = positions.get(humanBones.rightHand?.node);
      if (lArm && rArm) {
        const dx = lArm[0] - rArm[0];
        if (dx > 0.05) facing = '+Z';
        else if (dx < -0.05) facing = '-Z';
        else facing = 'ambiguous';
        if (facing === '-Z') {
          warnings.push('Avatar appears to face -Z; VRM 1.0 specifies +Z forward (aw-avatar auto-aligns, but other VRM 1.0 apps expect +Z)');
        }
      }
      if (lArm && lHand && rArm && rHand) {
        const lDrop = Math.abs(lArm[1] - lHand[1]);
        const rDrop = Math.abs(rArm[1] - rHand[1]);
        if (lDrop > 0.15 || rDrop > 0.15) {
          warnings.push('Arms are not horizontal (possible A-pose); VRM 1.0 T-pose recommends arms extended horizontally along X');
        }
      }
    }

    // FirstPerson meshAnnotations checks
    if (vrm.firstPerson !== undefined) {
      const anns = vrm.firstPerson?.meshAnnotations;
      if (anns !== undefined) {
        if (!Array.isArray(anns)) {
          vrmErrors.push('VRMC_vrm.firstPerson.meshAnnotations must be an array');
        } else {
          for (let i = 0; i < anns.length; i++) {
            const a = anns[i];
            if (!Number.isInteger(a?.node) || a.node < 0 || a.node >= nodes.length) {
              vrmErrors.push(`firstPerson.meshAnnotations[${i}].node is out of range`);
            } else if (nodes[a.node]?.mesh === undefined) {
              vrmErrors.push(`firstPerson.meshAnnotations[${i}] references node ${a.node} which has no mesh`);
            }
            if (!VRM1_FIRST_PERSON_TYPES.includes(a?.type)) {
              vrmErrors.push(`firstPerson.meshAnnotations[${i}].type "${a?.type}" is invalid`);
            }
          }
        }
      }
    } else {
      warnings.push('VRMC_vrm.firstPerson is omitted (aw-avatar falls back to head skin-weight splitting)');
    }

    if (!vrm.expressions || !vrm.expressions.preset || Object.keys(vrm.expressions.preset).length === 0) {
      warnings.push('No VRMC_vrm.expressions presets defined (lip-sync/blink/emotions unavailable in expression-capable VRM apps)');
    }
    if (animations.length > 0) {
      warnings.push(`File contains ${animations.length} glTF animation(s); VRM 1.0 ignores glTF animations`);
    }
    if (cameras.length > 0) {
      warnings.push(`File contains ${cameras.length} glTF camera(s); VRM 1.0 ignores cameras and aw-sharing rejects them`);
    }
    if (extensionsRequired.includes('KHR_lights_punctual')) {
      warnings.push('KHR_lights_punctual is listed in extensionsRequired; move to extensionsUsed so loaders without punctual lights still open it');
    }
  } else if (format === 'vrm0') {
    const list = Array.isArray(exts.VRM?.humanoid?.humanBones) ? exts.VRM.humanoid.humanBones : [];
    mappedBoneCount = list.length;
    const mapped = new Set(list.map((b) => b?.bone));
    requiredBoneCount = REQUIRED_HUMANOID_BONES.filter((b) => mapped.has(b)).length;
    warnings.push('Legacy VRM 0.x detected; prefer VRM 1.0 (VRMC_vrm) for new exports');
  } else {
    // Plain glTF: detect by bone names
    const mapped = mapHumanoidBonesFromJson(json);
    mappedBoneCount = Object.keys(mapped).length;
    requiredBoneCount = REQUIRED_HUMANOID_BONES.filter((b) => b in mapped).length;
    const lArm = positions.get(mapped.leftUpperArm?.node);
    const rArm = positions.get(mapped.rightUpperArm?.node);
    if (lArm && rArm) {
      const dx = lArm[0] - rArm[0];
      facing = dx > 0.05 ? '+Z' : (dx < -0.05 ? '-Z' : 'ambiguous');
    }
  }

  errors.push(...vrmErrors);

  // Grounding & scale check
  const heightMeters = Number.isFinite(minY) && Number.isFinite(maxY) ? Number((maxY - minY).toFixed(4)) : null;
  if (Number.isFinite(minY) && Math.abs(minY) > 0.05) {
    warnings.push(`Lowest mesh vertex is at Y = ${minY.toFixed(3)} m (VRM 1.0 expects feet grounded at Y = 0.0)`);
  }
  if (heightMeters !== null && (heightMeters < 0.5 || heightMeters > 3.0)) {
    warnings.push(`Avatar height is ${heightMeters} m (check 1 unit = 1 meter scale)`);
  }

  // A-Worlds aw-sharing budget checks
  if (hasNestedUri(json)) {
    sharingIssues.push('Contains external or data URI (aw-sharing requires self-contained binary GLB)');
  }
  if (cameras.length > 0) {
    sharingIssues.push(`Contains ${cameras.length} camera(s) (rejected by aw-sharing)`);
  }
  if (byteLength > budgets.maxBytes) {
    sharingIssues.push(`Size ${(byteLength / 1048576).toFixed(2)} MiB exceeds aw-sharing public-url budget (${(budgets.maxBytes / 1048576).toFixed(2)} MiB)`);
  }
  if (nodes.length > budgets.maxNodes) {
    sharingIssues.push(`Node count ${nodes.length} exceeds aw-sharing budget (${budgets.maxNodes})`);
  }
  if (meshes.length > budgets.maxMeshes) {
    sharingIssues.push(`Mesh count ${meshes.length} exceeds aw-sharing budget (${budgets.maxMeshes})`);
  }
  if (totalVertices > budgets.maxVertices) {
    sharingIssues.push(`Vertex count ${totalVertices} exceeds aw-sharing budget (${budgets.maxVertices})`);
  }
  if (totalTriangles > budgets.maxTriangles) {
    sharingIssues.push(`Triangle count ${totalTriangles} exceeds aw-sharing budget (${budgets.maxTriangles})`);
  }
  if (images.length > budgets.maxTextures || textures.length > budgets.maxTextures) {
    sharingIssues.push(`Texture/image count (${Math.max(images.length, textures.length)}) exceeds aw-sharing budget (${budgets.maxTextures})`);
  }
  if (maxTextureDimension > budgets.maxTextureDimension) {
    sharingIssues.push(`Max texture dimension ${maxTextureDimension}px exceeds aw-sharing budget (${budgets.maxTextureDimension}px)`);
  }
  if (totalTexturePixels > budgets.maxTexturePixels) {
    sharingIssues.push(`Total texture pixels (${totalTexturePixels}) exceeds aw-sharing budget (${budgets.maxTexturePixels})`);
  }
  if (lightsCount > budgets.maxLights) {
    sharingIssues.push(`Light count ${lightsCount} exceeds aw-sharing budget (${budgets.maxLights})`);
  }

  const sharingPublicReady = errors.length === 0 && sharingIssues.length === 0;
  const sharingNearbyReady = sharingPublicReady && byteLength <= budgets.maxNearbyBytes;
  if (sharingPublicReady && !sharingNearbyReady) {
    warnings.push(`Size ${(byteLength / 1048576).toFixed(2)} MiB fits public-url sharing (<= 4 MiB) but exceeds nearby WebRTC cap (2.5 MiB)`);
  }

  return {
    ok: errors.length === 0,
    format,
    vrm1Valid: format === 'vrm1' && vrmErrors.length === 0 && nonUniformScaleNodes === 0,
    sharingPublicReady,
    sharingNearbyReady,
    stats: {
      byteLength,
      nodes: nodes.length,
      meshes: meshes.length,
      triangles: totalTriangles,
      vertices: totalVertices,
      textures: Math.max(images.length, textures.length),
      maxTextureDimension,
      totalTexturePixels,
      lights: lightsCount,
      skins: skins.length,
      animations: animations.length,
      cameras: cameras.length,
      morphTargets: totalMorphTargets,
      mappedBoneCount,
      requiredBoneCount,
      heightMeters,
      minY: Number.isFinite(minY) ? Number(minY.toFixed(4)) : null,
      facing
    },
    meta: metaSummary,
    extensions: {
      used: extensionsUsed,
      required: extensionsRequired,
      unsupportedForSharing
    },
    errors,
    warnings,
    sharingIssues
  };
}

export function mapHumanoidBonesFromJson(json) {
  const nodes = Array.isArray(json?.nodes) ? json.nodes : [];
  const mapped = {};
  const skinJoints = [];
  const skinSet = new Set();

  if (Array.isArray(json?.skins)) {
    for (const skin of json.skins) {
      if (!Array.isArray(skin?.joints)) continue;
      for (const j of skin.joints) {
        if (!skinSet.has(j)) {
          skinSet.add(j);
          skinJoints.push(j);
        }
      }
    }
  }

  for (const idx of skinJoints) {
    const name = nodes[idx]?.name;
    const bone = matchHumanoidBoneName(name);
    if (bone && !(bone in mapped)) mapped[bone] = { node: idx };
  }
  for (let i = 0; i < nodes.length; i++) {
    if (skinSet.has(i)) continue;
    const bone = matchHumanoidBoneName(nodes[i]?.name);
    if (bone && !(bone in mapped)) mapped[bone] = { node: i };
  }
  return mapped;
}

export function wrapGlbAsVrm1(input, opts = {}) {
  const parsed = parseGlb(input);
  const json = structuredClone(parsed.json);
  const nodes = Array.isArray(json.nodes) ? json.nodes : [];

  const humanBones = mapHumanoidBonesFromJson(json);
  const { parentMap } = computeWorldPositions(nodes);
  const hierarchyErrors = validateHumanoidHierarchy(humanBones, parentMap, nodes.length);
  if (hierarchyErrors.length > 0) {
    throw new Error(`Cannot wrap as VRM 1.0:\n- ${hierarchyErrors.join('\n- ')}`);
  }

  // Normalize tiny float32 scale jitter so every node satisfies VRM 1.0 Definition 2.1
  let normalizedScaleNodes = 0;
  for (let i = 0; i < nodes.length; i++) {
    const s = nodes[i]?.scale;
    if (!Array.isArray(s) || s.length !== 3) continue;
    const [sx, sy, sz] = s;
    if (!(sx > 0 && sy > 0 && sz > 0)) {
      throw new Error(`Node ${i} ("${nodes[i].name || ''}") has non-positive scale [${s.join(', ')}]`);
    }
    if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4 && Math.abs(sz - 1) < 1e-4) {
      delete nodes[i].scale;
      normalizedScaleNodes += 1;
    } else if (Math.abs(sx - sy) < 1e-4 && Math.abs(sy - sz) < 1e-4) {
      const avg = Number(((sx + sy + sz) / 3).toFixed(6));
      nodes[i].scale = [avg, avg, avg];
      normalizedScaleNodes += 1;
    } else {
      throw new Error(`Node ${i} ("${nodes[i].name || ''}") has non-uniform scale [${s.join(', ')}]; apply scale before exporting`);
    }
  }

  // Remove unused cameras (rejected by aw-sharing and unused in VRM 1.0)
  if (Array.isArray(json.cameras)) {
    delete json.cameras;
    for (const n of nodes) {
      if (n && 'camera' in n) delete n.camera;
    }
  }

  if (opts.stripAnimations && Array.isArray(json.animations)) {
    delete json.animations;
  }

  if (opts.stripLights) {
    if (json.extensions && 'KHR_lights_punctual' in json.extensions) {
      delete json.extensions.KHR_lights_punctual;
    }
    for (const n of nodes) {
      if (n?.extensions && 'KHR_lights_punctual' in n.extensions) {
        delete n.extensions.KHR_lights_punctual;
        if (Object.keys(n.extensions).length === 0) delete n.extensions;
      }
    }
    if (Array.isArray(json.extensionsUsed)) {
      json.extensionsUsed = json.extensionsUsed.filter((e) => e !== 'KHR_lights_punctual');
    }
    if (Array.isArray(json.extensionsRequired)) {
      json.extensionsRequired = json.extensionsRequired.filter((e) => e !== 'KHR_lights_punctual');
    }
  } else if (Array.isArray(json.extensionsRequired)) {
    // Move KHR_lights_punctual from required to used so non-light VRM viewers still load
    if (json.extensionsRequired.includes('KHR_lights_punctual')) {
      json.extensionsRequired = json.extensionsRequired.filter((e) => e !== 'KHR_lights_punctual');
      if (json.extensionsRequired.length === 0) delete json.extensionsRequired;
      json.extensionsUsed = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
      if (!json.extensionsUsed.includes('KHR_lights_punctual')) {
        json.extensionsUsed.push('KHR_lights_punctual');
      }
    }
  }

  const authors = Array.isArray(opts.authors) && opts.authors.length > 0
    ? opts.authors
    : [opts.author || 'Unknown Author'];

  const meta = {
    name: opts.name || 'Untitled VRM Avatar',
    version: opts.version || '1.0',
    authors,
    licenseUrl: opts.licenseUrl || 'https://vrm.dev/licenses/1.0/',
    avatarPermission: opts.avatarPermission || 'onlyAuthor',
    allowExcessivelyViolentUsage: Boolean(opts.allowExcessivelyViolentUsage),
    allowExcessivelySexualUsage: Boolean(opts.allowExcessivelySexualUsage),
    commercialUsage: opts.commercialUsage || 'personalNonProfit',
    allowPoliticalOrReligiousUsage: Boolean(opts.allowPoliticalOrReligiousUsage),
    allowAntisocialOrHateUsage: Boolean(opts.allowAntisocialOrHateUsage),
    creditNotation: opts.creditNotation || 'required',
    allowRedistribution: Boolean(opts.allowRedistribution),
    modification: opts.modification || 'prohibited'
  };
  if (opts.copyrightInformation) {
    meta.copyrightInformation = opts.copyrightInformation;
  }

  const fpType = VRM1_FIRST_PERSON_TYPES.includes(opts.firstPersonType) ? opts.firstPersonType : 'auto';
  const meshAnnotations = [];
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i] && Number.isInteger(nodes[i].mesh)) {
      meshAnnotations.push({ node: i, type: fpType });
    }
  }

  const vrm1 = {
    specVersion: '1.0',
    meta,
    humanoid: { humanBones },
    firstPerson: { meshAnnotations }
  };

  if (humanBones.leftEye && humanBones.rightEye) {
    vrm1.lookAt = {
      offsetFromHeadBone: [0, 0.06, 0],
      type: 'bone',
      rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 10 },
      rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 10 },
      rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 10 },
      rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 10 }
    };
  }

  json.extensions = json.extensions && typeof json.extensions === 'object' ? json.extensions : {};
  json.extensions.VRMC_vrm = vrm1;
  json.extensionsUsed = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  if (!json.extensionsUsed.includes('VRMC_vrm')) {
    json.extensionsUsed.push('VRMC_vrm');
  }

  const outBytes = buildGlb(json, parsed.bin);
  const report = inspectVrmBuffer(outBytes);
  return { bytes: outBytes, report, mappedBones: Object.keys(humanBones), normalizedScaleNodes };
}

function formatReport(filePath, r) {
  const lines = [];
  lines.push(`File: ${filePath}`);
  lines.push(`Format: ${r.format} | Spec OK: ${r.ok ? 'yes' : 'no'} | VRM 1.0 valid: ${r.vrm1Valid ? 'yes' : 'no'}`);
  lines.push(`A-Worlds sharing: public-url=${r.sharingPublicReady ? 'ready' : 'blocked'}, nearby=${r.sharingNearbyReady ? 'ready' : 'blocked'}`);
  const s = r.stats;
  lines.push(
    `Stats: ${(s.byteLength / 1048576).toFixed(2)} MiB, ${s.triangles} tris, ${s.vertices} verts, ` +
    `${s.meshes} meshes, ${s.nodes} nodes, ${s.textures} textures (max ${s.maxTextureDimension}px), ${s.lights} lights`
  );
  lines.push(
    `Rig: ${s.mappedBoneCount} humanoid bones (${s.requiredBoneCount}/${REQUIRED_HUMANOID_BONES.length} required), ` +
    `height=${s.heightMeters ?? '?'}m, minY=${s.minY ?? '?'}m, facing=${s.facing}`
  );
  if (r.meta) {
    lines.push(
      `Meta: "${r.meta.name}" by [${r.meta.authors.join(', ')}] | ` +
      `permission=${r.meta.avatarPermission}, redistribution=${r.meta.allowRedistribution}, modification=${r.meta.modification}`
    );
  }
  if (r.extensions.used.length > 0) {
    lines.push(`Extensions used: ${r.extensions.used.join(', ')}`);
  }
  if (r.extensions.required.length > 0) {
    lines.push(`Extensions required: ${r.extensions.required.join(', ')}`);
  }
  if (r.errors.length > 0) {
    lines.push('Errors:');
    for (const e of r.errors) lines.push(`  - ${e}`);
  }
  if (r.sharingIssues.length > 0) {
    lines.push('A-Worlds sharing blockers:');
    for (const e of r.sharingIssues) lines.push(`  - ${e}`);
  }
  if (r.warnings.length > 0) {
    lines.push('Warnings:');
    for (const w of r.warnings) lines.push(`  - ${w}`);
  }
  return lines.join('\n');
}

function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (['json', 'strip-lights', 'strip-animations', 'allow-redistribution', 'help'].includes(key)) {
        flags[key] = true;
      } else if (i + 1 < argv.length) {
        flags[key] = argv[++i];
      } else {
        throw new Error(`Missing value for --${key}`);
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function usage() {
  return [
    'Usage:',
    '  node tools/vrm/vrm-tool.mjs inspect <file.vrm|file.glb> [--json]',
    '  node tools/vrm/vrm-tool.mjs wrap <input.glb> <output.vrm> [--name "..."] [--author "..."] [--version "..."] [--license-url "..."] [--strip-lights] [--strip-animations] [--json]'
  ].join('\n');
}

async function main(argv) {
  const { positional, flags } = parseCliArgs(argv);
  const cmd = positional[0];
  if (!cmd || flags.help) {
    console.log(usage());
    return 0;
  }

  if (cmd === 'inspect') {
    const file = positional[1];
    if (!file) throw new Error('inspect requires a file path');
    const bytes = fs.readFileSync(file);
    const report = inspectVrmBuffer(bytes);
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatReport(file, report));
    }
    return report.ok ? 0 : 1;
  }

  if (cmd === 'wrap') {
    const inFile = positional[1];
    const outFile = positional[2];
    if (!inFile || !outFile) throw new Error('wrap requires <input.glb> <output.vrm>');
    const inBytes = fs.readFileSync(inFile);
    const result = wrapGlbAsVrm1(inBytes, {
      name: flags.name || path.basename(outFile, path.extname(outFile)),
      author: flags.author || 'Unknown Author',
      version: flags.version || '1.0',
      licenseUrl: flags['license-url'] || 'https://vrm.dev/licenses/1.0/',
      allowRedistribution: Boolean(flags['allow-redistribution']),
      stripLights: Boolean(flags['strip-lights']),
      stripAnimations: Boolean(flags['strip-animations'])
    });
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, result.bytes);
    if (flags.json) {
      console.log(JSON.stringify({
        output: outFile,
        mappedBoneCount: result.mappedBones.length,
        normalizedScaleNodes: result.normalizedScaleNodes,
        report: result.report
      }, null, 2));
    } else {
      console.log(`Wrote ${outFile} (${result.mappedBones.length} humanoid bones, ${result.normalizedScaleNodes} scale-normalized nodes)`);
      console.log(formatReport(outFile, result.report));
    }
    return result.report.vrm1Valid ? 0 : 1;
  }

  throw new Error(`Unknown command: ${cmd}\n${usage()}`);
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      console.error(err.message);
      process.exitCode = 1;
    }
  );
}
