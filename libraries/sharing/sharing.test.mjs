import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARING_SRC = fs.readFileSync(path.join(__dirname, 'sharing.js'), 'utf8');
const V6_PATH = path.resolve(__dirname, '../../../V6.glb');
const HAS_V6 = fs.existsSync(V6_PATH);

function loadSharingEnv(extraGlobals = {}) {
  const registered = {};
  const ctx = {
    console,
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    TextDecoder: globalThis.TextDecoder,
    URL: globalThis.URL,
    Blob: globalThis.Blob,
    AbortController: globalThis.AbortController,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    Uint8Array,
    Int32Array,
    DataView,
    ArrayBuffer,
    Map,
    Promise,
    AFRAME: {
      registerComponent(name, def) {
        registered[name] = def;
      }
    },
    ...extraGlobals
  };
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInNewContext(SHARING_SRC, ctx, { filename: 'sharing.js' });
  return { api: ctx.AWorldsSharing, registered, ctx };
}

/* ---------- Binary builders for synthetic valid & hostile GLB/image fixtures ---------- */

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & (-(c & 1)));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, payload) {
  const data = payload || new Uint8Array(0);
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function concatBytes(parts) {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function makePng(width, height, extraChunks = []) {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // RGBA
  const idat = new Uint8Array([0x78, 0x9c, 0x63, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01]);
  return concatBytes([
    sig,
    pngChunk('IHDR', ihdr),
    ...extraChunks,
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0))
  ]);
}

function makeJpeg(width, height, withMeta = false) {
  const soi = new Uint8Array([0xff, 0xd8]);
  const app0 = new Uint8Array([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const app1 = new Uint8Array([0xff, 0xe1, 0x00, 0x0c, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x41, 0x42, 0x43, 0x44]);
  const com = new Uint8Array([0xff, 0xfe, 0x00, 0x08, 0x73, 0x65, 0x63, 0x72, 0x65, 0x74]);
  const sof0 = new Uint8Array([
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00
  ]);
  const sos = new Uint8Array([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0x11]);
  const eoi = new Uint8Array([0xff, 0xd9]);
  return concatBytes(withMeta ? [soi, app0, app1, com, sof0, sos, eoi] : [soi, app0, sof0, sos, eoi]);
}

function makeWebp(width, height, withMeta = false) {
  const chunks = [];
  const vp8x = new Uint8Array(18);
  vp8x.set([0x56, 0x50, 0x38, 0x58], 0); // VP8X
  new DataView(vp8x.buffer).setUint32(4, 10, true);
  vp8x[8] = withMeta ? (0x08 | 0x04) : 0; // EXIF | XMP flags
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8x[12] = wMinus1 & 0xff; vp8x[13] = (wMinus1 >> 8) & 0xff; vp8x[14] = (wMinus1 >> 16) & 0xff;
  vp8x[15] = hMinus1 & 0xff; vp8x[16] = (hMinus1 >> 8) & 0xff; vp8x[17] = (hMinus1 >> 16) & 0xff;
  chunks.push(vp8x);

  const vp8l = new Uint8Array(14);
  vp8l.set([0x56, 0x50, 0x38, 0x4c], 0);
  new DataView(vp8l.buffer).setUint32(4, 5, true);
  vp8l[8] = 0x2f;
  chunks.push(vp8l);

  if (withMeta) {
    const exif = new Uint8Array(12);
    exif.set([0x45, 0x58, 0x49, 0x46], 0);
    new DataView(exif.buffer).setUint32(4, 4, true);
    exif.set([0x53, 0x45, 0x43, 0x52], 8);
    chunks.push(exif);
  }

  const body = concatBytes(chunks);
  const hdr = new Uint8Array(12);
  hdr.set([0x52, 0x49, 0x46, 0x46], 0);
  new DataView(hdr.buffer).setUint32(4, 4 + body.byteLength, true);
  hdr.set([0x57, 0x45, 0x42, 0x50], 8);
  return concatBytes([hdr, body]);
}

function buildGlb(json, binBytes = new Uint8Array(0), extraChunks = []) {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunk = new Uint8Array(8 + jsonRaw.byteLength + jsonPad);
  const jdv = new DataView(jsonChunk.buffer);
  jdv.setUint32(0, jsonRaw.byteLength + jsonPad, true);
  jdv.setUint32(4, 0x4e4f534a, true);
  jsonChunk.set(jsonRaw, 8);
  jsonChunk.fill(0x20, 8 + jsonRaw.byteLength);

  const parts = [jsonChunk];
  if (binBytes && binBytes.byteLength > 0) {
    const binPad = (4 - (binBytes.byteLength % 4)) % 4;
    const binChunk = new Uint8Array(8 + binBytes.byteLength + binPad);
    const bdv = new DataView(binChunk.buffer);
    bdv.setUint32(0, binBytes.byteLength + binPad, true);
    bdv.setUint32(4, 0x004e4942, true);
    binChunk.set(binBytes, 8);
    parts.push(binChunk);
  }
  for (const c of extraChunks) parts.push(c);

  const body = concatBytes(parts);
  const header = new Uint8Array(12);
  const hdv = new DataView(header.buffer);
  hdv.setUint32(0, 0x46546c67, true);
  hdv.setUint32(4, 2, true);
  hdv.setUint32(8, 12 + body.byteLength, true);
  return concatBytes([header, body]);
}

function makeMinimalValidGlb(customize) {
  // 1 triangle (3 vertices * 3 floats = 36 bytes) + 3 uint16 indices (6 bytes)
  const verts = new Uint8Array(36);
  const idx = new Uint8Array(8);
  const img = makePng(4, 4);
  const bin = concatBytes([verts, idx, img]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'hips', mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0 },
        indices: 1,
        material: 0
      }]
    }],
    materials: [{
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } }
    }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
      { buffer: 0, byteOffset: 44, byteLength: img.byteLength }
    ],
    buffers: [{ byteLength: bin.byteLength }]
  };
  let finalBin = bin;
  if (customize) {
    const out = customize(json, bin);
    if (out) finalBin = out;
  }
  return buildGlb(json, finalBin);
}

/* ---------- 1. Public HTTPS URL validation ---------- */

test('validatePublicAvatarUrl allows public HTTPS and rejects private/non-HTTPS/credentials', () => {
  const { api } = loadSharingEnv();

  assert.equal(api.validatePublicAvatarUrl('https://cdn.example.com/avatars/eris.glb').ok, true);
  assert.equal(api.validatePublicAvatarUrl('http://cdn.example.com/eris.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('data:model/gltf-binary;base64,AAAA').ok, false);
  assert.equal(api.validatePublicAvatarUrl('file:///etc/passwd').ok, false);
  assert.equal(api.validatePublicAvatarUrl('blob:https://example.com/123').ok, false);
  assert.equal(api.validatePublicAvatarUrl('javascript:alert(1)').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://user:pass@cdn.example.com/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://localhost/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://127.0.0.1/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://10.0.0.1/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://192.168.1.5/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://172.16.0.1/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://[::1]/a.glb').ok, false);
  assert.equal(api.validatePublicAvatarUrl('https://intranet/a.glb').ok, false);

  // Explicit localhost opt-in only permits loopback, not RFC1918
  assert.equal(api.validatePublicAvatarUrl('https://localhost:8443/a.glb', { allowLocalhost: true }).ok, true);
  assert.equal(api.validatePublicAvatarUrl('https://127.0.0.1:8443/a.glb', { allowLocalhost: true }).ok, true);
  assert.equal(api.validatePublicAvatarUrl('https://192.168.1.5/a.glb', { allowLocalhost: true }).ok, false);
});

/* ---------- 2. GLB binary, external URI, extension, and budget validation ---------- */

test('validateGlb accepts valid minimal GLB and rejects malformed binary headers/chunks', () => {
  const { api } = loadSharingEnv();

  const okGlb = makeMinimalValidGlb();
  const res = api.validateGlb(okGlb);
  assert.equal(res.ok, true);
  assert.equal(res.stats.triangles, 1);
  assert.equal(res.stats.vertices, 3);
  assert.equal(res.stats.images, 1);
  assert.equal(res.stats.texturePixels, 16);

  // Truncated / bad magic / wrong version / header length mismatch / trailing bytes / extra chunk
  assert.equal(api.validateGlb(new Uint8Array(8)).ok, false);
  const badMagic = okGlb.slice();
  badMagic[0] = 0x00;
  assert.equal(api.validateGlb(badMagic).ok, false);

  const badVer = okGlb.slice();
  new DataView(badVer.buffer).setUint32(4, 1, true);
  assert.equal(api.validateGlb(badVer).ok, false);

  const trailing = concatBytes([okGlb, new Uint8Array([0, 0, 0, 0])]);
  assert.equal(api.validateGlb(trailing).ok, false);

  const extraChunk = new Uint8Array(12);
  new DataView(extraChunk.buffer).setUint32(0, 4, true);
  new DataView(extraChunk.buffer).setUint32(4, 0x58585858, true);
  const withExtra = buildGlb({ asset: { version: '2.0' } }, new Uint8Array(0), [extraChunk]);
  assert.equal(api.validateGlb(withExtra).ok, false);

  // Prototype pollution key in JSON
  const rawProtoJson = '{"asset":{"version":"2.0"},"__proto__":{"polluted":true}}';
  const pad = (4 - (rawProtoJson.length % 4)) % 4;
  const protoChunk = new Uint8Array(8 + rawProtoJson.length + pad);
  new DataView(protoChunk.buffer).setUint32(0, rawProtoJson.length + pad, true);
  new DataView(protoChunk.buffer).setUint32(4, 0x4e4f534a, true);
  protoChunk.set(new TextEncoder().encode(rawProtoJson), 8);
  protoChunk.fill(0x20, 8 + rawProtoJson.length);
  const protoHdr = new Uint8Array(12);
  new DataView(protoHdr.buffer).setUint32(0, 0x46546c67, true);
  new DataView(protoHdr.buffer).setUint32(4, 2, true);
  new DataView(protoHdr.buffer).setUint32(8, 12 + protoChunk.byteLength, true);
  assert.equal(api.validateGlb(concatBytes([protoHdr, protoChunk])).ok, false);
});

test('validateGlb rejects embedded external URIs, unsupported extensions, cameras, and cyclic nodes', () => {
  const { api } = loadSharingEnv();

  // External buffer URI
  const extBuf = makeMinimalValidGlb((j) => { j.buffers[0].uri = 'https://evil.example/a.bin'; });
  assert.equal(api.validateGlb(extBuf).code, 'EXTERNAL_URI');

  // External image URI (both https and data:)
  const extImg = makeMinimalValidGlb((j) => { j.images[0] = { uri: 'https://evil.example/track.png' }; });
  assert.equal(api.validateGlb(extImg).code, 'EXTERNAL_URI');
  const dataImg = makeMinimalValidGlb((j) => { j.images[0] = { uri: 'data:image/png;base64,AAAA' }; });
  assert.equal(api.validateGlb(dataImg).code, 'EXTERNAL_URI');

  // Unsupported extension (e.g., Draco compression hiding geometry count)
  const draco = makeMinimalValidGlb((j) => {
    j.extensionsUsed = ['KHR_draco_mesh_compression'];
    j.extensionsRequired = ['KHR_draco_mesh_compression'];
  });
  assert.equal(api.validateGlb(draco).code, 'UNSUPPORTED_EXTENSION');

  // Cameras rejected
  const camGlb = makeMinimalValidGlb((j) => { j.cameras = [{ type: 'perspective' }]; });
  assert.equal(api.validateGlb(camGlb).code, 'UNSUPPORTED');

  // Cyclic node graph (0 -> 1 -> 0)
  const cyclic = makeMinimalValidGlb((j) => {
    j.nodes = [{ children: [1] }, { children: [0] }];
  });
  assert.equal(api.validateGlb(cyclic).code, 'MALFORMED');

  // Out-of-bounds bufferView & accessor
  const oobBv = makeMinimalValidGlb((j) => { j.bufferViews[0].byteOffset = 999999; });
  assert.equal(api.validateGlb(oobBv).code, 'MALFORMED');
  const oobAcc = makeMinimalValidGlb((j) => { j.accessors[0].count = 99999; });
  assert.equal(api.validateGlb(oobAcc).code, 'MALFORMED');
});

test('validateGlb enforces texture decompression bomb, mime mismatch, mesh, and light budgets', () => {
  const { api } = loadSharingEnv();

  // Tiny PNG claiming 8192x8192 pixels (decompression bomb)
  const bombGlb = makeMinimalValidGlb((j, bin) => {
    const bombPng = makePng(8192, 8192);
    const nextBin = concatBytes([bin.subarray(0, 44), bombPng]);
    j.bufferViews[2].byteLength = bombPng.byteLength;
    j.buffers[0].byteLength = nextBin.byteLength;
    return nextBin;
  });
  assert.equal(api.validateGlb(bombGlb).code, 'BUDGET_TEXTURE_DIM');

  // MimeType mismatch (declares image/jpeg for PNG bytes)
  const mimeMismatch = makeMinimalValidGlb((j) => { j.images[0].mimeType = 'image/jpeg'; });
  assert.equal(api.validateGlb(mimeMismatch).code, 'MALFORMED_IMAGE');

  // Trailing garbage after PNG IEND
  const trailingPng = makeMinimalValidGlb((j, bin) => {
    const badPng = concatBytes([makePng(4, 4), new Uint8Array([1, 2, 3, 4])]);
    const nextBin = concatBytes([bin.subarray(0, 44), badPng]);
    j.bufferViews[2].byteLength = badPng.byteLength;
    j.buffers[0].byteLength = nextBin.byteLength;
    return nextBin;
  });
  assert.equal(api.validateGlb(trailingPng).code, 'MALFORMED_IMAGE');

  // Light count & light node instance budget
  const tooManyLightInstances = makeMinimalValidGlb((j) => {
    j.extensionsUsed = ['KHR_lights_punctual'];
    j.extensions = { KHR_lights_punctual: { lights: [{ type: 'point', intensity: 1, range: 1 }] } };
    j.nodes = [
      { mesh: 0 },
      { extensions: { KHR_lights_punctual: { light: 0 } } },
      { extensions: { KHR_lights_punctual: { light: 0 } } },
      { extensions: { KHR_lights_punctual: { light: 0 } } },
      { extensions: { KHR_lights_punctual: { light: 0 } } },
      { extensions: { KHR_lights_punctual: { light: 0 } } }
    ];
  });
  assert.equal(api.validateGlb(tooManyLightInstances).code, 'BUDGET_LIGHTS');

  // Excessive light intensity
  const brightLight = makeMinimalValidGlb((j) => {
    j.extensionsUsed = ['KHR_lights_punctual'];
    j.extensions = { KHR_lights_punctual: { lights: [{ type: 'point', intensity: 9999 }] } };
  });
  assert.equal(api.validateGlb(brightLight).code, 'BUDGET_LIGHTS');

  // Triangle budget
  assert.equal(api.validateGlb(makeMinimalValidGlb(), { maxTriangles: 0 }).code, 'BUDGET_TRIANGLES');
});

/* ---------- 3. Conservative stripping & reconstruction ---------- */

test('stripAndReconstructGlb strips extras, generator, VRM meta/thumbnail, unused bytes, and PNG/JPEG/WebP metadata', () => {
  const { api } = loadSharingEnv();

  const exifChunk = pngChunk('eXIf', new TextEncoder().encode('SECRET_CAMERA_EXIF'));
  const textChunk = pngChunk('tEXt', new TextEncoder().encode('Author\0AlicePrivate'));
  const dirtyPng = makePng(8, 8, [exifChunk, textChunk]);
  const dirtyJpeg = makeJpeg(8, 8, true);
  const dirtyWebp = makeWebp(8, 8, true);
  const unusedThumb = makePng(16, 16);
  const secretGap = new TextEncoder().encode('HIDDEN_UNUSED_GAP_BYTES_12345678');

  const verts = new Uint8Array(36);
  const idx = new Uint8Array(8);
  const bin = concatBytes([verts, idx, dirtyPng, secretGap, dirtyJpeg, dirtyWebp, unusedThumb]);

  let off = 0;
  const bvVerts = { buffer: 0, byteOffset: off, byteLength: 36 }; off += 36;
  const bvIdx = { buffer: 0, byteOffset: off, byteLength: 6 }; off += 8;
  const bvPng = { buffer: 0, byteOffset: off, byteLength: dirtyPng.byteLength }; off += dirtyPng.byteLength;
  off += secretGap.byteLength; // Unreferenced gap in BIN!
  const bvJpeg = { buffer: 0, byteOffset: off, byteLength: dirtyJpeg.byteLength }; off += dirtyJpeg.byteLength;
  const bvWebp = { buffer: 0, byteOffset: off, byteLength: dirtyWebp.byteLength }; off += dirtyWebp.byteLength;
  const bvThumb = { buffer: 0, byteOffset: off, byteLength: unusedThumb.byteLength };

  const dirtyGlb = buildGlb({
    asset: { version: '2.0', generator: 'PrivateExporter 9.9', copyright: 'Secret Owner', extras: { email: 'a@b.c' } },
    extras: { rootSecret: 'DO_NOT_LEAK' },
    extensionsUsed: ['VRMC_vrm'],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'PrivateAvatar', authors: ['Real Name'], contactInformation: 'phone', thumbnailImage: 3 },
        humanoid: { humanBones: { hips: { node: 0 } } }
      }
    },
    scene: 0,
    scenes: [{ name: 'SecretScene', nodes: [0] }],
    nodes: [{ name: 'hips', mesh: 0, extras: { note: 'hidden' } }],
    meshes: [{ name: 'SecretMesh', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{
      name: 'SecretMat',
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
      emissiveTexture: { index: 2 }
    }],
    textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
    images: [
      { name: 'img0', bufferView: 2, mimeType: 'image/png' },
      { name: 'img1', bufferView: 3, mimeType: 'image/jpeg' },
      { name: 'img2', bufferView: 4, mimeType: 'image/webp' },
      { name: 'thumb', bufferView: 5, mimeType: 'image/png' }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }
    ],
    bufferViews: [bvVerts, bvIdx, bvPng, bvJpeg, bvWebp, bvThumb],
    buffers: [{ byteLength: bin.byteLength }]
  }, bin);

  const res = api.stripAndReconstructGlb(dirtyGlb);
  assert.equal(res.ok, true);
  assert.equal(res.stripped.removedImages, 1); // thumbnail dropped
  assert.equal(res.stripped.removedBufferViews, 1);
  assert.ok(res.stripped.removedExtras >= 3);
  assert.ok(res.stripped.strippedImageBytes > 0);
  assert.ok(res.bytes.byteLength < dirtyGlb.byteLength);

  // Confirm none of the private strings survived anywhere in raw reconstructed bytes
  const rawAscii = Buffer.from(res.bytes).toString('latin1');
  for (const forbidden of [
    'PrivateExporter', 'Secret Owner', 'DO_NOT_LEAK', 'Real Name', 'SecretScene',
    'SecretMesh', 'SECRET_CAMERA_EXIF', 'AlicePrivate', 'HIDDEN_UNUSED_GAP', 'secret'
  ]) {
    assert.equal(rawAscii.includes(forbidden), false, `Reconstructed GLB leaked: ${forbidden}`);
  }
  // Confirm bone node name survived so aw-avatar still binds the rig
  assert.equal(rawAscii.includes('"hips"'), true);
  assert.equal(api.validateGlb(res.bytes).ok, true);
});

test('real scratch ../V6.glb validates, strips EXIF/generator cleanly, and enforces tighter budgets', { skip: !HAS_V6 }, () => {
  const { api } = loadSharingEnv();
  const v6Bytes = new Uint8Array(fs.readFileSync(V6_PATH));

  const valid = api.validateGlb(v6Bytes);
  assert.equal(valid.ok, true, valid.reason);
  assert.equal(valid.stats.meshes, 9);
  assert.equal(valid.stats.triangles, 13155);
  assert.equal(valid.stats.images, 2);
  assert.equal(valid.stats.texturePixels, 512 * 512 * 2);
  assert.equal(valid.stats.lights, 3);

  // Tighter budgets reject cleanly
  assert.equal(api.validateGlb(v6Bytes, { maxLights: 2 }).code, 'BUDGET_LIGHTS');
  assert.equal(api.validateGlb(v6Bytes, { maxTriangles: 5000 }).code, 'BUDGET_TRIANGLES');
  assert.equal(api.validateGlb(v6Bytes, { maxBytes: 100000 }).code, 'BUDGET_BYTES');

  // Reconstruct stripped copy
  const stripped = api.stripAndReconstructGlb(v6Bytes);
  assert.equal(stripped.ok, true, stripped.reason);
  assert.ok(stripped.stripped.strippedImageBytes > 0, 'Expected PNG eXIf/oFFs/pHYs chunks stripped');
  assert.ok(stripped.bytes.byteLength < v6Bytes.byteLength);

  const rawText = Buffer.from(stripped.bytes).toString('latin1');
  assert.equal(rawText.includes('Blender'), false);
  assert.equal(rawText.includes('eXIf'), false);
  assert.equal(rawText.includes('hips'), true);
  assert.equal(rawText.includes('head'), true);
  assert.equal(stripped.stats.lights, 3);
  assert.equal(api.validateGlb(stripped.bytes).ok, true);
});

/* ---------- 4. Two-peer room harness for consent, IP warning, backpressure & hostile wire tests ---------- */

function createMockNetwork({ dropEveryNthSend = 0 } = {}) {
  const nodes = new Map();
  let sendCounter = 0;
  const maxSeenWireBytes = { value: 0 };

  function makePeer(id) {
    const blocked = new Set();
    const remoteLoads = new Map();
    const events = [];
    const blobStore = new Map();
    let blobSeq = 0;

    const room = {
      localId: () => id,
      peers: () => [...nodes.keys()].filter((p) => p !== id),
      isBlocked: (pid) => blocked.has(pid),
      setBlocked: (pid, flag) => {
        if (flag) blocked.add(pid);
        else blocked.delete(pid);
        node.controller.handlePeerBlock(pid, !!flag);
      },
      send: (targetId, kind, data) => {
        assert.equal(kind, 'avatar');
        const wireBytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
        if (wireBytes > maxSeenWireBytes.value) maxSeenWireBytes.value = wireBytes;
        assert.ok(wireBytes < 16384, `Wire JSON exceeded 16 KiB limit: ${wireBytes}`);
        if (blocked.has(targetId)) return false;
        sendCounter++;
        if (dropEveryNthSend > 0 && (sendCounter % dropEveryNthSend) === 0) {
          return false; // Simulate WebRTC bufferedAmount backpressure
        }
        const dst = nodes.get(targetId);
        if (!dst) return false;
        // Deliver asynchronously to mimic network
        queueMicrotask(() => {
          if (!dst.room.isBlocked(id)) {
            dst.controller.handlePeerMessage(id, JSON.parse(JSON.stringify(data)));
          }
        });
        return true;
      }
    };

    const urlApi = {
      createObjectURL(blob) {
        const u = `blob:mem://${id}/${++blobSeq}`;
        blobStore.set(u, blob);
        return u;
      },
      revokeObjectURL(u) {
        blobStore.delete(u);
      }
    };

    const node = { id, room, remoteLoads, events, blobStore, urlApi, controller: null };
    nodes.set(id, node);
    return node;
  }

  return { makePeer, maxSeenWireBytes };
}

async function waitUntil(pred, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('Timed out waiting for condition');
}

test('Public URL sharing requires opt-in, discloses IP exposure, verifies SHA-256, and rejects tampering/oversize', async () => {
  const { api } = loadSharingEnv();
  const net = createMockNetwork();
  const alice = net.makePeer('alice-1');
  const bob = net.makePeer('bob-2');

  const glbBytes = makeMinimalValidGlb();
  const expectedHash = await api.sha256Hex(glbBytes);
  let bobFetchCount = 0;
  let serveTampered = false;
  let serveRedirect = false;

  const aliceFetch = async (url, init) => {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    return {
      ok: true,
      status: 200,
      redirected: false,
      headers: { get: () => String(glbBytes.byteLength) },
      arrayBuffer: async () => glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength)
    };
  };

  const bobFetch = async (url, init) => {
    bobFetchCount++;
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    if (serveRedirect) return { ok: true, status: 200, redirected: true, headers: { get: () => null } };
    const body = serveTampered ? concatBytes([glbBytes.subarray(0, glbBytes.byteLength - 1), new Uint8Array([0xff])]) : glbBytes;
    return {
      ok: true,
      status: 200,
      redirected: false,
      headers: { get: () => String(body.byteLength) },
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
    };
  };

  alice.controller = api.createSharingController({
    getRoom: () => alice.room,
    getLocalAvatarSrc: () => 'https://cdn.example.com/eris.glb',
    fetch: aliceFetch,
    URL: alice.urlApi,
    applyRemoteAvatar: (p, u) => alice.remoteLoads.set(p, u),
    emitEvent: (n, d) => alice.events.push({ n, d })
  });
  bob.controller = api.createSharingController({
    getRoom: () => bob.room,
    fetch: bobFetch,
    URL: bob.urlApi,
    applyRemoteAvatar: (p, u) => bob.remoteLoads.set(p, u),
    emitEvent: (n, d) => bob.events.push({ n, d })
  });

  // Disabled by default on load: peer join triggers NO offer
  assert.equal(alice.controller.getState().shareMode, 'off');
  alice.controller.handlePeerJoin('bob-2');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bob.controller.getState().offers.length, 0);

  // Alice explicitly opts in to Public URL sharing
  const res = await alice.controller.setShareMode('public-url');
  assert.equal(res.ok, true);
  assert.equal(res.sha256, expectedHash);
  await waitUntil(() => bob.controller.getState().offers.length === 1);

  // Bob must NOT have fetched anything yet before consenting!
  assert.equal(bobFetchCount, 0);
  const menuText = bob.controller.getMenuItems().map((it) => it.text || it.label || '').join('\n');
  assert.match(menuText, /cdn\.example\.com/);
  assert.match(menuText, /IP/i);

  // Tampered response fails SHA-256 verification and preserves robot fallback
  serveTampered = true;
  const badRes = await bob.controller.acceptOffer('alice-1');
  assert.equal(badRes.ok, false);
  assert.equal(badRes.code, 'HASH_MISMATCH');
  assert.equal(bob.remoteLoads.has('alice-1'), false);
  assert.equal(bob.blobStore.size, 0);

  // Redirect response rejected
  serveTampered = false;
  serveRedirect = true;
  const redirRes = await bob.controller.acceptOffer('alice-1');
  assert.equal(redirRes.ok, false);
  assert.equal(bob.blobStore.size, 0);

  // Valid fetch after explicit consent applies via ephemeral blob URL
  serveRedirect = false;
  const okRes = await bob.controller.acceptOffer('alice-1');
  assert.equal(okRes.ok, true);
  assert.equal(bob.blobStore.size, 1);
  assert.match(bob.remoteLoads.get('alice-1'), /^blob:mem:\/\/bob-2\//);

  // Alice stops sharing -> revoke reverts Bob to robot & revokes blob URL
  await alice.controller.setShareMode('off');
  await waitUntil(() => bob.remoteLoads.get('alice-1') === '');
  assert.equal(bob.blobStore.size, 0);

  alice.controller.destroy();
  bob.controller.destroy();
});

test('Stripped nearby sharing transfers real V6.glb with backpressure, copy warning, and departure/block cleanup', async () => {
  const { api } = loadSharingEnv();
  const payload = HAS_V6 ? new Uint8Array(fs.readFileSync(V6_PATH)) : makeMinimalValidGlb();

  // Simulate backpressure: 1 in 4 sends returns false and must retry cleanly
  const net = createMockNetwork({ dropEveryNthSend: 4 });
  const alice = net.makePeer('alice-near');
  const bob = net.makePeer('bob-near');

  alice.controller = api.createSharingController({
    getRoom: () => alice.room,
    getLocalAvatarSrc: () => 'https://cdn.example.com/v6.glb',
    chunkIntervalMs: 1,
    URL: alice.urlApi,
    fetch: async () => ({
      ok: true,
      status: 200,
      redirected: false,
      headers: { get: () => String(payload.byteLength) },
      arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
    }),
    applyRemoteAvatar: (p, u) => alice.remoteLoads.set(p, u),
    emitEvent: (n, d) => alice.events.push({ n, d })
  });

  bob.controller = api.createSharingController({
    getRoom: () => bob.room,
    URL: bob.urlApi,
    applyRemoteAvatar: (p, u) => bob.remoteLoads.set(p, u),
    emitEvent: (n, d) => bob.events.push({ n, d })
  });

  const prep = await alice.controller.setShareMode('nearby');
  assert.equal(prep.ok, true, prep.reason);
  assert.ok(prep.chunks >= 1);

  // Sender UI warns that recipients can copy the avatar
  const senderMenuText = alice.controller.getMenuItems().map((it) => it.text || it.label || '').join('\n');
  assert.match(senderMenuText, /can copy it/i);

  // Wait for offer to reach Bob, confirm NO chunks are sent before consent
  await waitUntil(() => bob.controller.getState().offers.length === 1);
  assert.equal(alice.controller.getState().outgoingCount, 0);
  assert.equal(bob.controller.getState().incomingCount, 0);

  // Bob explicitly consents
  const acc = await bob.controller.acceptOffer('alice-near');
  assert.equal(acc.ok, true);

  // Wait for paced transfer (with backpressure retries) + SHA-256 + validateGlb to complete
  await waitUntil(() => bob.controller.getState().loaded.length === 1, 8000);
  assert.equal(bob.blobStore.size, 1);
  assert.match(bob.remoteLoads.get('alice-near'), /^blob:mem:\/\/bob-near\//);
  assert.ok(net.maxSeenWireBytes.value <= api.MAX_WIRE_JSON_BYTES);

  // Peer leaves -> discards memory blob and reverts to robot
  bob.controller.handlePeerLeave('alice-near');
  assert.equal(bob.blobStore.size, 0);
  assert.equal(bob.remoteLoads.get('alice-near'), '');
  assert.equal(bob.controller.getState().loaded.length, 0);

  alice.controller.destroy();
  bob.controller.destroy();
});

test('Hostile wire inputs: unsolicited chunks, invalid indices, tampered chunks, blocking, and rate limits', async () => {
  const { api } = loadSharingEnv();
  const net = createMockNetwork();
  const mallory = net.makePeer('mallory-x');
  const bob = net.makePeer('bob-safe');

  bob.controller = api.createSharingController({
    getRoom: () => bob.room,
    URL: bob.urlApi,
    maxControlPerWindow: 4,
    applyRemoteAvatar: (p, u) => bob.remoteLoads.set(p, u),
    emitEvent: (n, d) => bob.events.push({ n, d })
  });
  mallory.controller = api.createSharingController({
    getRoom: () => mallory.room,
    URL: mallory.urlApi,
    applyRemoteAvatar: () => {},
    emitEvent: () => {}
  });

  const dummyHash = 'a'.repeat(64);
  // 1. Unsolicited chunk ignored
  bob.controller.handlePeerMessage('mallory-x', {
    v: 1, t: 'chunk', sha256: dummyHash, i: 0, n: 1, b64: 'AAAA'
  });
  assert.equal(bob.controller.getState().incomingCount, 0);

  // 2. Valid offer, consent, then hostile chunk index out-of-range -> rejected & cleared
  bob.controller.handlePeerMessage('mallory-x', {
    v: 1, t: 'offer', mode: 'nearby', sha256: dummyHash, bytes: 100, chunks: 1, chunkSize: 1024
  });
  assert.equal(bob.controller.getState().offers.length, 1);
  await bob.controller.acceptOffer('mallory-x');
  bob.controller.handlePeerMessage('mallory-x', {
    v: 1, t: 'chunk', sha256: dummyHash, i: 99, n: 1, b64: 'AAAA'
  });
  assert.equal(bob.controller.getState().incomingCount, 0);
  assert.ok(bob.events.some((e) => e.n === 'aw-avatar-share-rejected'));

  // 3. Control message flood rate-limited (limit 4 per window)
  const offerEventsBefore = bob.events.filter((e) => e.n === 'aw-avatar-share-offer').length;
  for (let i = 0; i < 15; i++) {
    bob.controller.handlePeerMessage('mallory-x', {
      v: 1, t: 'offer', mode: 'nearby', sha256: dummyHash, bytes: 100, chunks: 1, chunkSize: 1024
    });
  }
  const offerEventsAfter = bob.events.filter((e) => e.n === 'aw-avatar-share-offer').length;
  assert.ok(offerEventsAfter - offerEventsBefore <= 4, 'Offer flood was not rate limited');

  // 4. Blocking peer drops offers and ignores future messages
  bob.room.setBlocked('mallory-x', true);
  assert.equal(bob.controller.getState().offers.length, 0);
  assert.equal(bob.remoteLoads.get('mallory-x'), '');

  bob.controller.destroy();
  mallory.controller.destroy();
});

test('A-Frame aw-sharing component registers Avatars menu panel and cleans up on remove()', () => {
  const { registered, ctx } = loadSharingEnv();
  assert.ok(registered['aw-sharing']);

  const listeners = new Map();
  const panels = new Map();
  let refreshes = 0;
  const fakeMenu = {
    registerPanel(def) { panels.set(def.id, def); return true; },
    unregisterPanel(id) { panels.delete(id); return true; },
    refresh() { refreshes++; }
  };

  const scene = {
    components: { 'aw-menu': fakeMenu },
    querySelector: () => null,
    addEventListener(n, fn) { listeners.set(n, fn); },
    removeEventListener(n, fn) { if (listeners.get(n) === fn) listeners.delete(n); },
    emit() {}
  };

  ctx.AWorldsRoom = {
    localId: () => 'self',
    peers: () => [],
    isBlocked: () => false,
    rig: () => null,
    send: () => true
  };

  const inst = Object.create(registered['aw-sharing']);
  inst.el = scene;
  inst.data = {
    rig: '#rig',
    allowLocalhost: false,
    maxBytes: 4 * 1024 * 1024,
    maxNearbyBytes: 2.5 * 1024 * 1024,
    maxTriangles: 50000,
    maxTextureDimension: 2048,
    maxLights: 4,
    chunkIntervalMs: 25
  };
  inst.init();

  assert.equal(panels.has('avatars'), true);
  assert.equal(panels.get('avatars').title, 'Avatars');
  assert.equal(inst.getState().shareMode, 'off');
  const items = panels.get('avatars').getItems();
  assert.ok(items.some((i) => i.type === 'button' && i.id === 'share-public'));
  assert.ok(items.some((i) => i.type === 'button' && i.id === 'share-nearby'));

  const stops = [];
  inst._controller.setShareMode = mode => stops.push(mode);
  listeners.get('aw-room-disconnect')();
  listeners.get('aw-client-change')({detail:{source:'none'}});
  const localRig = {};
  scene.querySelector = () => localRig;
  const detail = {name:'aw-avatar', oldData:{src:'one'}, newData:{src:'two'}};
  listeners.get('componentchanged')({target:{}, detail});
  listeners.get('componentchanged')({target:localRig, detail});
  assert.deepEqual(stops, ['off', 'off', 'off']);
  inst.remove();
  assert.equal(panels.has('avatars'), false);
  assert.equal(listeners.size, 0);
  assert.ok(refreshes >= 0);
});

test('Streaming fetch aborts oversized responses without Content-Length and nearby tampered chunks fail SHA-256', async () => {
  const { api } = loadSharingEnv();
  const net = createMockNetwork();
  const alice = net.makePeer('alice-strm');
  const bob = net.makePeer('bob-strm');

  let streamCancelled = false;
  bob.controller = api.createSharingController({
    getRoom: () => bob.room,
    URL: bob.urlApi,
    budgets: { maxBytes: 1024, maxNearbyBytes: 1024 },
    maxConcurrentIncoming: 1,
    fetch: async () => ({
      ok: true,
      status: 200,
      redirected: false,
      headers: { get: () => null },
      body: {
        getReader() {
          let n = 0;
          return {
            async read() {
              n++;
              if (n > 5) return { done: true, value: undefined };
              return { done: false, value: new Uint8Array(600) };
            },
            cancel() { streamCancelled = true; }
          };
        }
      }
    }),
    applyRemoteAvatar: (p, u) => bob.remoteLoads.set(p, u),
    emitEvent: (n, d) => bob.events.push({ n, d })
  });
  alice.controller = api.createSharingController({
    getRoom: () => alice.room,
    URL: alice.urlApi,
    applyRemoteAvatar: () => {},
    emitEvent: () => {}
  });

  // 1. Streaming public-url response exceeding maxBytes aborts immediately
  bob.controller.handlePeerMessage('alice-strm', {
    v: 1, t: 'offer', mode: 'public-url', url: 'https://cdn.example.com/big.glb', sha256: 'b'.repeat(64), bytes: 512
  });
  const bigRes = await bob.controller.acceptOffer('alice-strm');
  assert.equal(bigRes.ok, false);
  assert.equal(streamCancelled, true);
  assert.equal(bob.blobStore.size, 0);

  // 2. Nearby tampered chunk triggers SHA-256 mismatch and discards buffer
  const validGlb = makeMinimalValidGlb();
  const realHash = await api.sha256Hex(validGlb);
  const tampered = validGlb.slice();
  tampered[tampered.length - 1] ^= 0x01;
  bob.controller.handlePeerMessage('alice-strm', {
    v: 1, t: 'offer', mode: 'nearby', sha256: realHash, bytes: validGlb.byteLength, chunks: 1, chunkSize: 1024
  });
  await bob.controller.acceptOffer('alice-strm');
  bob.controller.handlePeerMessage('alice-strm', {
    v: 1, t: 'chunk', sha256: realHash, i: 0, n: 1, b64: Buffer.from(tampered).toString('base64')
  });
  await waitUntil(() => bob.events.some((e) => e.n === 'aw-avatar-share-rejected' && /SHA-256/i.test(e.d.reason)));
  assert.equal(bob.blobStore.size, 0);
  assert.equal(bob.remoteLoads.has('alice-strm'), false);

  alice.controller.destroy();
  bob.controller.destroy();
});
