(function (root) {
  'use strict';

  let fflateModulePromise = null;

  function loadFflate() {
    if (!fflateModulePromise) {
      fflateModulePromise = import('three/addons/libs/fflate.module.js');
    }
    return fflateModulePromise;
  }

  async function decompressWithStream(bytes, format) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function gunzipBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength >= 2 && !(u8[0] === 0x1f && u8[1] === 0x8b)) {
      return u8;
    }
    if (typeof DecompressionStream === 'function') {
      try {
        return await decompressWithStream(u8, 'gzip');
      } catch (_err) {}
    }
    const fflate = await loadFflate();
    return fflate.gunzipSync(u8);
  }

  async function inflateRawBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof DecompressionStream === 'function') {
      try {
        return await decompressWithStream(u8, 'deflate-raw');
      } catch (_err) {}
    }
    const fflate = await loadFflate();
    return fflate.inflateSync(u8);
  }

  function decodePathnameBytes(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (_err) {
      try {
        text = new TextDecoder('shift_jis').decode(u8);
      } catch (_err2) {
        let out = '';
        for (let i = 0; i < u8.length; i++) {
          const c = u8[i];
          out += (c >= 0x20 && c < 0x7f) || c === 0x0a || c === 0x0d ? String.fromCharCode(c) : '_';
        }
        text = out;
      }
    }
    const firstLine = text.split(/\r?\n/)[0] || '';
    return firstLine.trim().replace(/\\/g, '/');
  }

  function decodeTextSafe(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    try {
      return new TextDecoder('utf-8').decode(u8);
    } catch (_err) {
      let out = '';
      for (let i = 0; i < u8.length; i++) {
        out += String.fromCharCode(u8[i]);
      }
      return out;
    }
  }

  function readAsciiNullTerm(bytes, start, length) {
    let end = start;
    const limit = Math.min(bytes.length, start + length);
    while (end < limit && bytes[end] !== 0) end++;
    let s = '';
    for (let i = start; i < end; i++) {
      s += String.fromCharCode(bytes[i]);
    }
    return s;
  }

  function parseTarSize(bytes, start, length) {
    if (bytes[start] & 0x80) {
      let val = 0;
      for (let i = 1; i < length; i++) {
        val = val * 256 + bytes[start + i];
      }
      return val;
    }
    const str = readAsciiNullTerm(bytes, start, length).trim();
    if (!str) return 0;
    const parsed = parseInt(str, 8);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }

  function parsePaxPath(data) {
    const text = decodeTextSafe(data);
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const idx = lines[i].indexOf(' path=');
      if (idx !== -1) {
        return lines[i].slice(idx + 6).trim();
      }
    }
    return null;
  }

  function parseTarEntries(tarBytes) {
    const u8 = tarBytes instanceof Uint8Array ? tarBytes : new Uint8Array(tarBytes);
    const files = [];
    let offset = 0;
    let pendingLongName = null;
    let pendingPaxPath = null;

    while (offset + 512 <= u8.length) {
      let allZero = true;
      for (let i = 0; i < 512; i++) {
        if (u8[offset + i] !== 0) {
          allZero = false;
          break;
        }
      }
      if (allZero) break;

      let name = readAsciiNullTerm(u8, offset, 100);
      const prefix = readAsciiNullTerm(u8, offset + 345, 155);
      if (prefix) name = prefix + '/' + name;

      const size = parseTarSize(u8, offset + 124, 12);
      const typeFlag = String.fromCharCode(u8[offset + 156]);
      offset += 512;

      const dataEnd = Math.min(u8.length, offset + size);
      const data = u8.subarray(offset, dataEnd);
      offset += Math.ceil(size / 512) * 512;

      if (typeFlag === 'L') {
        pendingLongName = readAsciiNullTerm(data, 0, data.length);
        continue;
      }
      if (typeFlag === 'x' || typeFlag === 'g') {
        const pax = parsePaxPath(data);
        if (pax) pendingPaxPath = pax;
        continue;
      }

      if (pendingPaxPath) {
        name = pendingPaxPath;
        pendingPaxPath = null;
      } else if (pendingLongName) {
        name = pendingLongName;
        pendingLongName = null;
      }

      if (typeFlag === '5') continue;
      files.push({ name: name.replace(/^\.\//, ''), data });
    }
    return files;
  }

  function getExt(pathname) {
    const base = pathname.split('/').pop() || '';
    const dot = base.lastIndexOf('.');
    return dot >= 0 ? base.slice(dot).toLowerCase() : '';
  }

  function getBaseNameNoExt(pathname) {
    const base = pathname.split('/').pop() || pathname;
    const dot = base.lastIndexOf('.');
    return dot >= 0 ? base.slice(0, dot) : base;
  }

  function scoreFbxCandidate(entry, sceneReferencedGuids) {
    let score = 0;
    const lowerPath = entry.pathname.toLowerCase();
    const meta = entry.metaText || '';
    const humanMatches = meta.match(/humanName:\s*\S+/g);
    if (humanMatches && humanMatches.length > 0) {
      score += 1000 + humanMatches.length * 25;
    }
    if (sceneReferencedGuids.has(entry.guid)) {
      score += 350;
    }
    if (entry.size > 0) {
      score += Math.log10(entry.size + 1) * 40;
    }
    if (/(sword|shield|weapon|prop|collider|plane|floor|stage|skybox|camera|cube|sphere)/i.test(lowerPath)) {
      score -= 220;
    }
    return score;
  }

  async function unpackUnityPackage(bytes, packageName) {
    const tarBytes = await gunzipBytes(bytes);
    const tarFiles = parseTarEntries(tarBytes);
    const rawByGuid = new Map();

    for (let i = 0; i < tarFiles.length; i++) {
      const item = tarFiles[i];
      const parts = item.name.split('/').filter(Boolean);
      if (parts.length < 2) continue;
      const guid = parts[0].toLowerCase();
      const key = parts[1];
      let rec = rawByGuid.get(guid);
      if (!rec) {
        rec = { guid };
        rawByGuid.set(guid, rec);
      }
      rec[key] = item.data;
    }

    const entriesByGuid = new Map();
    const assets = [];
    const sceneTextBlobs = [];

    rawByGuid.forEach(function (rec, guid) {
      if (!rec.pathname) return;
      const pathname = decodePathnameBytes(rec.pathname);
      if (!pathname) return;
      const ext = getExt(pathname);
      const assetBytes = rec.asset || null;
      const metaText = rec['asset.meta'] ? decodeTextSafe(rec['asset.meta']) : '';
      const entry = {
        guid,
        pathname,
        ext,
        size: assetBytes ? assetBytes.byteLength : 0,
        assetBytes,
        metaText
      };
      entriesByGuid.set(guid, entry);
      assets.push(entry);
      if ((ext === '.unity' || ext === '.prefab') && assetBytes && assetBytes.byteLength >= 5) {
        const head = readAsciiNullTerm(assetBytes, 0, 5);
        if (head === '%YAML') {
          sceneTextBlobs.push(decodeTextSafe(assetBytes));
        }
      }
    });

    const sceneReferencedGuids = new Set();
    const guidRe = /guid:\s*([0-9a-f]{32})/gi;
    for (let s = 0; s < sceneTextBlobs.length; s++) {
      let m = guidRe.exec(sceneTextBlobs[s]);
      while (m) {
        sceneReferencedGuids.add(m[1].toLowerCase());
        m = guidRe.exec(sceneTextBlobs[s]);
      }
    }

    const fbxFiles = assets
      .filter(function (a) {
        return a.ext === '.fbx' && a.assetBytes && a.assetBytes.byteLength > 0;
      })
      .sort(function (a, b) {
        return scoreFbxCandidate(b, sceneReferencedGuids) - scoreFbxCandidate(a, sceneReferencedGuids);
      });

    return {
      kind: 'unitypackage',
      name: packageName || 'avatar.unitypackage',
      entriesByGuid,
      assets,
      fbxFiles
    };
  }

  function findZipEocd(u8) {
    const minOff = Math.max(0, u8.length - 65557);
    for (let i = u8.length - 22; i >= minOff; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
        return i;
      }
    }
    return -1;
  }

  function readUint64LE(dv, offset) {
    const lo = dv.getUint32(offset, true);
    const hi = dv.getUint32(offset + 4, true);
    return hi * 4294967296 + lo;
  }

  function parseZipDirectory(zipBytes) {
    const u8 = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const eocd = findZipEocd(u8);
    if (eocd < 0) {
      throw new Error('Invalid ZIP archive: End of Central Directory not found.');
    }

    let cdCount = dv.getUint16(eocd + 10, true);
    let cdOffset = dv.getUint32(eocd + 16, true);

    if (cdOffset === 0xffffffff || cdCount === 0xffff) {
      const locOff = eocd - 20;
      if (locOff >= 0 && dv.getUint32(locOff, true) === 0x07064b50) {
        const z64Off = readUint64LE(dv, locOff + 8);
        if (z64Off + 56 <= u8.length && dv.getUint32(z64Off, true) === 0x06064b50) {
          cdCount = readUint64LE(dv, z64Off + 32);
          cdOffset = readUint64LE(dv, z64Off + 48);
        }
      }
    }

    const entries = [];
    let off = cdOffset;
    for (let i = 0; i < cdCount; i++) {
      if (off + 46 > u8.length || dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      let compSize = dv.getUint32(off + 20, true);
      let uncompSize = dv.getUint32(off + 24, true);
      const nameLen = dv.getUint16(off + 28, true);
      const extraLen = dv.getUint16(off + 30, true);
      const cmtLen = dv.getUint16(off + 32, true);
      let localOff = dv.getUint32(off + 42, true);
      const name = decodePathnameBytes(u8.subarray(off + 46, off + 46 + nameLen));

      if (extraLen > 0 && (compSize === 0xffffffff || uncompSize === 0xffffffff || localOff === 0xffffffff)) {
        let ex = off + 46 + nameLen;
        const exEnd = ex + extraLen;
        while (ex + 4 <= exEnd) {
          const id = dv.getUint16(ex, true);
          const sz = dv.getUint16(ex + 2, true);
          ex += 4;
          if (id === 0x0001) {
            let p = ex;
            if (uncompSize === 0xffffffff && p + 8 <= ex + sz) {
              uncompSize = readUint64LE(dv, p);
              p += 8;
            }
            if (compSize === 0xffffffff && p + 8 <= ex + sz) {
              compSize = readUint64LE(dv, p);
              p += 8;
            }
            if (localOff === 0xffffffff && p + 8 <= ex + sz) {
              localOff = readUint64LE(dv, p);
            }
            break;
          }
          ex += sz;
        }
      }

      if (!name.endsWith('/')) {
        entries.push({
          name,
          ext: getExt(name),
          method,
          compSize,
          uncompSize,
          localOff
        });
      }
      off += 46 + nameLen + extraLen + cmtLen;
    }

    return { u8, dv, entries };
  }

  async function extractZipEntry(zipDir, entry) {
    const dv = zipDir.dv;
    const u8 = zipDir.u8;
    const lo = entry.localOff;
    if (lo + 30 > u8.length || dv.getUint32(lo, true) !== 0x04034b50) {
      throw new Error('Corrupt ZIP local file header for ' + entry.name);
    }
    const lhNameLen = dv.getUint16(lo + 26, true);
    const lhExtraLen = dv.getUint16(lo + 28, true);
    const start = lo + 30 + lhNameLen + lhExtraLen;
    const slice = u8.subarray(start, start + entry.compSize);
    if (entry.method === 0) return slice;
    if (entry.method === 8) return await inflateRawBytes(slice);
    throw new Error('Unsupported ZIP compression method ' + entry.method + ' for ' + entry.name);
  }

  function scoreUnityPackageName(name) {
    const lower = name.toLowerCase();
    let s = 0;
    if (/\bpc\b|pc\.unitypackage|desktop/i.test(lower)) s += 200;
    if (/quest|android|mobile/i.test(lower)) s -= 50;
    if (/backup|old|deprecated/i.test(lower)) s -= 150;
    return s;
  }

  function makeSyntheticGuid(index, pathname) {
    let hash = 2166136261 + index * 16777619;
    for (let i = 0; i < pathname.length; i++) {
      hash ^= pathname.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const hexA = (hash >>> 0).toString(16).padStart(8, '0');
    const hexB = (index >>> 0).toString(16).padStart(8, '0');
    return ('0000000000000000' + hexA + hexB).slice(-32);
  }

  function buildLooseBundle(items, bundleName) {
    const entriesByGuid = new Map();
    const assets = [];
    const metaByPath = new Map();

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.pathname.toLowerCase().endsWith('.meta')) {
        const target = it.pathname.slice(0, -5).toLowerCase();
        metaByPath.set(target, decodeTextSafe(it.bytes));
      }
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.pathname.toLowerCase().endsWith('.meta')) continue;
      const ext = getExt(it.pathname);
      const metaText = metaByPath.get(it.pathname.toLowerCase()) || '';
      const guidMatch = metaText.match(/guid:\s*([0-9a-f]{32})/i);
      const guid = guidMatch ? guidMatch[1].toLowerCase() : makeSyntheticGuid(i + 1, it.pathname);
      const entry = {
        guid,
        pathname: it.pathname,
        ext,
        size: it.bytes.byteLength,
        assetBytes: it.bytes,
        metaText
      };
      entriesByGuid.set(guid, entry);
      assets.push(entry);
    }

    const fbxFiles = assets
      .filter(function (a) {
        return a.ext === '.fbx';
      })
      .sort(function (a, b) {
        return b.size - a.size;
      });

    const glbFiles = assets
      .filter(function (a) {
        return a.ext === '.glb' || a.ext === '.vrm';
      })
      .sort(function (a, b) {
        return b.size - a.size;
      });

    return {
      kind: glbFiles.length > 0 && fbxFiles.length === 0 ? 'gltf' : 'loose',
      name: bundleName || 'avatar',
      entriesByGuid,
      assets,
      fbxFiles,
      glbFiles
    };
  }

  async function ingestFiles(fileList, onProgress) {
    const files = Array.from(fileList || []);
    if (files.length === 0) {
      throw new Error('No files selected.');
    }

    const progress = typeof onProgress === 'function' ? onProgress : function () {};

    if (files.length === 1) {
      const file = files[0];
      const ext = getExt(file.name);
      progress('Reading ' + file.name + '...');
      const buf = new Uint8Array(await file.arrayBuffer());

      if (ext === '.unitypackage') {
        progress('Unpacking Unity package...');
        const pkg = await unpackUnityPackage(buf, file.name);
        return {
          archiveName: file.name,
          kind: 'unitypackage',
          sources: [
            {
              id: 'pkg-0',
              label: file.name,
              kind: 'unitypackage',
              load: async function () {
                return pkg;
              },
              cached: pkg
            }
          ],
          hasBlendFiles: false
        };
      }

      if (ext === '.zip') {
        progress('Inspecting ZIP archive...');
        const zipDir = parseZipDirectory(buf);
        const upkgEntries = zipDir.entries
          .filter(function (e) {
            return e.ext === '.unitypackage' && !e.name.startsWith('__MACOSX/');
          })
          .sort(function (a, b) {
            const diff = scoreUnityPackageName(b.name) - scoreUnityPackageName(a.name);
            return diff !== 0 ? diff : b.uncompSize - a.uncompSize;
          });

        const hasBlendFiles = zipDir.entries.some(function (e) {
          return e.ext === '.blend';
        });

        if (upkgEntries.length > 0) {
          const sources = upkgEntries.map(function (entry, idx) {
            const srcObj = {
              id: 'zip-pkg-' + idx,
              label: entry.name.split('/').pop() || entry.name,
              fullPath: entry.name,
              kind: 'unitypackage',
              cached: null,
              load: async function () {
                if (srcObj.cached) return srcObj.cached;
                progress('Extracting ' + srcObj.label + ' from ZIP...');
                const rawPkg = await extractZipEntry(zipDir, entry);
                progress('Unpacking ' + srcObj.label + '...');
                srcObj.cached = await unpackUnityPackage(rawPkg, srcObj.label);
                return srcObj.cached;
              }
            };
            return srcObj;
          });

          return {
            archiveName: file.name,
            kind: 'zip',
            sources,
            hasBlendFiles
          };
        }

        const supportedExts = new Set([
          '.fbx',
          '.glb',
          '.vrm',
          '.png',
          '.jpg',
          '.jpeg',
          '.tga',
          '.webp',
          '.mat',
          '.unity',
          '.prefab',
          '.meta'
        ]);
        const looseEntries = zipDir.entries.filter(function (e) {
          if (e.name.startsWith('__MACOSX/')) return false;
          if (e.name.toLowerCase().endsWith('.meta')) return true;
          return supportedExts.has(e.ext);
        });
        if (looseEntries.length === 0) {
          throw new Error('No .unitypackage, .fbx, .glb, or .vrm files found inside ' + file.name + '.');
        }
        const extracted = [];
        for (let i = 0; i < looseEntries.length; i++) {
          const e = looseEntries[i];
          const bytes = await extractZipEntry(zipDir, e);
          extracted.push({ pathname: e.name, bytes });
        }
        const bundle = buildLooseBundle(extracted, file.name);
        return {
          archiveName: file.name,
          kind: bundle.kind,
          sources: [
            {
              id: 'zip-loose-0',
              label: file.name,
              kind: bundle.kind,
              cached: bundle,
              load: async function () {
                return bundle;
              }
            }
          ],
          hasBlendFiles
        };
      }

      if (ext === '.glb' || ext === '.vrm') {
        const bundle = buildLooseBundle([{ pathname: file.name, bytes: buf }], file.name);
        return {
          archiveName: file.name,
          kind: 'gltf',
          sources: [
            {
              id: 'gltf-0',
              label: file.name,
              kind: 'gltf',
              cached: bundle,
              load: async function () {
                return bundle;
              }
            }
          ],
          hasBlendFiles: false
        };
      }

      if (ext === '.fbx') {
        const bundle = buildLooseBundle([{ pathname: file.name, bytes: buf }], file.name);
        return {
          archiveName: file.name,
          kind: 'loose',
          sources: [
            {
              id: 'fbx-0',
              label: file.name,
              kind: 'loose',
              cached: bundle,
              load: async function () {
                return bundle;
              }
            }
          ],
          hasBlendFiles: false
        };
      }

      throw new Error(
        'Unsupported file type: ' + file.name + '. Drop a .unitypackage, .zip, .fbx, .glb, or .vrm file.'
      );
    }

    const items = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      progress('Reading ' + f.name + '...');
      const b = new Uint8Array(await f.arrayBuffer());
      items.push({ pathname: f.webkitRelativePath || f.name, bytes: b });
    }
    const primaryName = (
      items.find(function (it) {
        const e = getExt(it.pathname);
        return e === '.fbx' || e === '.glb' || e === '.vrm';
      }) || items[0]
    ).pathname;
    const bundle = buildLooseBundle(items, getBaseNameNoExt(primaryName));
    if (bundle.fbxFiles.length === 0 && bundle.glbFiles.length === 0) {
      throw new Error('Dropped files did not include an .fbx, .glb, or .vrm model.');
    }
    return {
      archiveName: bundle.name,
      kind: bundle.kind,
      sources: [
        {
          id: 'multi-0',
          label: bundle.name,
          kind: bundle.kind,
          cached: bundle,
          load: async function () {
            return bundle;
          }
        }
      ],
      hasBlendFiles: false
    };
  }

  root.AWVrmUnpack = {
    gunzipBytes,
    inflateRawBytes,
    decodePathnameBytes,
    decodeTextSafe,
    parseTarEntries,
    unpackUnityPackage,
    parseZipDirectory,
    extractZipEntry,
    ingestFiles,
    getExt,
    getBaseNameNoExt
  };
})(window);
