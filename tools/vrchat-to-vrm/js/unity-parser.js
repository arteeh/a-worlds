(function (root) {
  'use strict';

  const UNITY_HUMAN_TO_VRM1 = Object.freeze({
    Hips: 'hips',
    Spine: 'spine',
    Chest: 'chest',
    UpperChest: 'upperChest',
    Neck: 'neck',
    Head: 'head',
    LeftEye: 'leftEye',
    RightEye: 'rightEye',
    Jaw: 'jaw',
    LeftUpperLeg: 'leftUpperLeg',
    LeftLowerLeg: 'leftLowerLeg',
    LeftFoot: 'leftFoot',
    LeftToes: 'leftToes',
    RightUpperLeg: 'rightUpperLeg',
    RightLowerLeg: 'rightLowerLeg',
    RightFoot: 'rightFoot',
    RightToes: 'rightToes',
    LeftShoulder: 'leftShoulder',
    LeftUpperArm: 'leftUpperArm',
    LeftLowerArm: 'leftLowerArm',
    LeftHand: 'leftHand',
    RightShoulder: 'rightShoulder',
    RightUpperArm: 'rightUpperArm',
    RightLowerArm: 'rightLowerArm',
    RightHand: 'rightHand',
    LeftThumbProximal: 'leftThumbMetacarpal',
    LeftThumbIntermediate: 'leftThumbProximal',
    LeftThumbDistal: 'leftThumbDistal',
    LeftIndexProximal: 'leftIndexProximal',
    LeftIndexIntermediate: 'leftIndexIntermediate',
    LeftIndexDistal: 'leftIndexDistal',
    LeftMiddleProximal: 'leftMiddleProximal',
    LeftMiddleIntermediate: 'leftMiddleIntermediate',
    LeftMiddleDistal: 'leftMiddleDistal',
    LeftRingProximal: 'leftRingProximal',
    LeftRingIntermediate: 'leftRingIntermediate',
    LeftRingDistal: 'leftRingDistal',
    LeftLittleProximal: 'leftLittleProximal',
    LeftLittleIntermediate: 'leftLittleIntermediate',
    LeftLittleDistal: 'leftLittleDistal',
    RightThumbProximal: 'rightThumbMetacarpal',
    RightThumbIntermediate: 'rightThumbProximal',
    RightThumbDistal: 'rightThumbDistal',
    RightIndexProximal: 'rightIndexProximal',
    RightIndexIntermediate: 'rightIndexIntermediate',
    RightIndexDistal: 'rightIndexDistal',
    RightMiddleProximal: 'rightMiddleProximal',
    RightMiddleIntermediate: 'rightMiddleIntermediate',
    RightMiddleDistal: 'rightMiddleDistal',
    RightRingProximal: 'rightRingProximal',
    RightRingIntermediate: 'rightRingIntermediate',
    RightRingDistal: 'rightRingDistal',
    RightLittleProximal: 'rightLittleProximal',
    RightLittleIntermediate: 'rightLittleIntermediate',
    RightLittleDistal: 'rightLittleDistal'
  });

  const BUILTIN_STANDARD_SHADER_GUID = '0000000000000000f000000000000000';

  function mapUnityHumanName(rawName) {
    if (!rawName) return null;
    const compact = String(rawName).replace(/\s+/g, '');
    return UNITY_HUMAN_TO_VRM1[compact] || null;
  }

  function isYamlBytes(bytes) {
    if (!bytes || bytes.byteLength < 5) return false;
    return bytes[0] === 0x25 && bytes[1] === 0x59 && bytes[2] === 0x41 && bytes[3] === 0x4d && bytes[4] === 0x4c;
  }

  function decodeText(bytes) {
    if (root.AWVrmUnpack && typeof root.AWVrmUnpack.decodeTextSafe === 'function') {
      return root.AWVrmUnpack.decodeTextSafe(bytes);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function unquoteYaml(val) {
    const s = String(val || '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1);
    }
    return s;
  }

  function parseFbxMeta(metaText) {
    const result = {
      humanBoneMap: {},
      externalObjects: {},
      fileIdToName: {},
      globalScale: 1
    };
    if (!metaText || typeof metaText !== 'string') return result;

    const scaleMatch = metaText.match(/^\s*globalScale:\s*([0-9.eE+-]+)/m);
    if (scaleMatch) {
      const sc = Number(scaleMatch[1]);
      if (Number.isFinite(sc) && sc > 0) result.globalScale = sc;
    }

    const lines = metaText.split(/\r?\n/);
    let section = '';
    let pendingBoneName = null;
    let pendingExtName = null;
    let pendingInternalId = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (/^\s*human:\s*$/.test(line)) {
        section = 'human';
        pendingBoneName = null;
        continue;
      }
      if (/^\s*externalObjects:\s*$/.test(line)) {
        section = 'externalObjects';
        pendingExtName = null;
        continue;
      }
      if (/^\s*fileIDToRecycleName:\s*$/.test(line)) {
        section = 'recycle';
        continue;
      }
      if (/^\s*internalIDToNameTable:\s*$/.test(line)) {
        section = 'internalTable';
        pendingInternalId = null;
        continue;
      }
      if (/^\s*(skeleton|handles|collider|materials|animations|meshCompression|meshes|rig):/.test(line)) {
        section = '';
        continue;
      }

      if (section === 'human') {
        const bMatch = line.match(/^\s*-?\s*boneName:\s*(.+)$/);
        if (bMatch) {
          pendingBoneName = unquoteYaml(bMatch[1]);
          continue;
        }
        const hMatch = line.match(/^\s*humanName:\s*(.+)$/);
        if (hMatch && pendingBoneName) {
          const vrmBone = mapUnityHumanName(unquoteYaml(hMatch[1]));
          if (vrmBone && !result.humanBoneMap[vrmBone]) {
            result.humanBoneMap[vrmBone] = pendingBoneName;
          }
          pendingBoneName = null;
        }
      } else if (section === 'externalObjects') {
        const nMatch = line.match(/^\s*name:\s*(.+)$/);
        if (nMatch) {
          pendingExtName = unquoteYaml(nMatch[1]);
          continue;
        }
        const gMatch = line.match(/guid:\s*([0-9a-f]{32})/i);
        if (gMatch && pendingExtName) {
          result.externalObjects[pendingExtName.toLowerCase()] = gMatch[1].toLowerCase();
          pendingExtName = null;
        }
      } else if (section === 'recycle') {
        const rMatch = line.match(/^\s*(-?\d+):\s*(.+)$/);
        if (rMatch) {
          result.fileIdToName[rMatch[1]] = unquoteYaml(rMatch[2]);
        } else if (/^\s*\S/.test(line) && !/^\s{4,}/.test(line)) {
          section = '';
        }
      } else if (section === 'internalTable') {
        const idMatch = line.match(/^\s*-\s*first:\s*$/);
        if (idMatch) {
          pendingInternalId = null;
          continue;
        }
        const fidMatch = line.match(/^\s*\d+:\s*(-?\d+)\s*$/);
        if (fidMatch) {
          pendingInternalId = fidMatch[1];
          continue;
        }
        const secMatch = line.match(/^\s*second:\s*(.+)$/);
        if (secMatch && pendingInternalId !== null) {
          result.fileIdToName[pendingInternalId] = unquoteYaml(secMatch[1]);
          pendingInternalId = null;
        }
      }
    }

    return result;
  }

  function detectToonMaterial(mat) {
    const kw = (mat.shaderKeywords || '').toLowerCase();
    const tags = mat.stringTagMap || {};
    const floats = mat.floats || {};
    const colors = mat.colors || {};
    const tex = mat.texEnvs || {};

    if (tex._MetallicGlossMap && mat.shaderGuid === BUILTIN_STANDARD_SHADER_GUID) {
      return false;
    }
    if (mat.shaderGuid === BUILTIN_STANDARD_SHADER_GUID && !/toon|outline|poiyomi|lil|mtoon/i.test(kw)) {
      return false;
    }
    if (/tinted_outline|outline|toon|mtoon|poiyomi|liltoon|flatlit|cubed/i.test(kw)) {
      return true;
    }
    if (tags.VRCFallback && /toon/i.test(tags.VRCFallback)) {
      return true;
    }
    if (
      '_ToonRamp' in tex ||
      '_1st_ShadeMap' in tex ||
      '_ShadeTexture' in tex ||
      '_ShadowRamp' in tex ||
      '_ShadeColor' in colors ||
      '_1st_ShadeColor' in colors ||
      '_ShadowColor' in colors ||
      '_LightingCap' in floats ||
      '_OutlineMode' in floats ||
      '_OutlineWidth' in floats ||
      '_Shadow' in floats
    ) {
      return true;
    }
    return false;
  }

  function parseYamlMaterial(text, pathname, guid) {
    const mat = {
      guid: (guid || '').toLowerCase(),
      pathname: pathname || '',
      name: '',
      shaderGuid: '',
      shaderKeywords: '',
      stringTagMap: {},
      texEnvs: {},
      floats: {},
      colors: {},
      isToon: false
    };

    const nameMatch = text.match(/^\s*m_Name:\s*(.*)$/m);
    if (nameMatch) mat.name = unquoteYaml(nameMatch[1]);
    if (!mat.name && pathname) {
      const base = pathname.split('/').pop() || '';
      mat.name = base.replace(/\.mat$/i, '');
    }

    const shaderMatch = text.match(/^\s*m_Shader:.*guid:\s*([0-9a-f]{32})/m);
    if (shaderMatch) mat.shaderGuid = shaderMatch[1].toLowerCase();

    const kwMatch = text.match(/^\s*m_ShaderKeywords:\s*(.*)$/m);
    if (kwMatch) mat.shaderKeywords = unquoteYaml(kwMatch[1]);

    const lines = text.split(/\r?\n/);
    let block = '';
    let currentTexKey = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (/^\s*stringTagMap:\s*\{\s*\}\s*$/.test(line)) {
        block = '';
        continue;
      }
      if (/^\s*stringTagMap:\s*$/.test(line)) {
        block = 'tags';
        continue;
      }
      if (/^\s*m_TexEnvs:\s*$/.test(line)) {
        block = 'texEnvs';
        currentTexKey = null;
        continue;
      }
      if (/^\s*m_Floats:\s*$/.test(line)) {
        block = 'floats';
        currentTexKey = null;
        continue;
      }
      if (/^\s*m_Colors:\s*$/.test(line)) {
        block = 'colors';
        currentTexKey = null;
        continue;
      }
      if (/^\s*(disabledShaderPasses|m_SavedProperties|m_BuildTextureStacks):/.test(line)) {
        if (!/m_SavedProperties/.test(line)) block = '';
        continue;
      }

      if (block === 'tags') {
        const tm = line.match(/^\s{4,}([^:\s]+):\s*(.+)$/);
        if (tm) {
          mat.stringTagMap[tm[1]] = unquoteYaml(tm[2]);
        } else if (/^\s{0,2}\S/.test(line)) {
          block = '';
        }
      } else if (block === 'texEnvs') {
        const km = line.match(/^\s*-\s*([^:\s]+):\s*$/);
        if (km) {
          currentTexKey = km[1];
          continue;
        }
        if (currentTexKey) {
          const gm = line.match(/m_Texture:.*guid:\s*([0-9a-f]{32})/i);
          if (gm) {
            mat.texEnvs[currentTexKey] = {
              guid: gm[1].toLowerCase(),
              scale: [1, 1],
              offset: [0, 0]
            };
            continue;
          }
          const sm = line.match(/m_Scale:\s*\{\s*x:\s*([0-9.eE+-]+)\s*,\s*y:\s*([0-9.eE+-]+)\s*\}/);
          if (sm && mat.texEnvs[currentTexKey]) {
            mat.texEnvs[currentTexKey].scale = [Number(sm[1]) || 1, Number(sm[2]) || 1];
            continue;
          }
          const om = line.match(/m_Offset:\s*\{\s*x:\s*([0-9.eE+-]+)\s*,\s*y:\s*([0-9.eE+-]+)\s*\}/);
          if (om && mat.texEnvs[currentTexKey]) {
            mat.texEnvs[currentTexKey].offset = [Number(om[1]) || 0, Number(om[2]) || 0];
          }
        }
      } else if (block === 'floats') {
        const fm = line.match(/^\s*-\s*([^:\s]+):\s*([0-9.eE+-]+)\s*$/);
        if (fm) {
          const val = Number(fm[2]);
          if (Number.isFinite(val)) mat.floats[fm[1]] = val;
        }
      } else if (block === 'colors') {
        const cm = line.match(
          /^\s*-\s*([^:\s]+):\s*\{\s*r:\s*([0-9.eE+-]+)\s*,\s*g:\s*([0-9.eE+-]+)\s*,\s*b:\s*([0-9.eE+-]+)\s*,\s*a:\s*([0-9.eE+-]+)\s*\}/
        );
        if (cm) {
          mat.colors[cm[1]] = [Number(cm[2]) || 0, Number(cm[3]) || 0, Number(cm[4]) || 0, Number(cm[5]) || 0];
        }
      }
    }

    mat.isToon = detectToonMaterial(mat);
    return mat;
  }

  function decodeUnityBinaryGuid(bytes, offset) {
    let guid = '';
    for (let i = 0; i < 16; i++) {
      const b = bytes[offset + i];
      guid += (b & 0x0f).toString(16) + ((b >> 4) & 0x0f).toString(16);
    }
    return guid;
  }

  function parseBinarySerializedHeader(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.byteLength < 64) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const metaSize = dv.getUint32(0, false);
    const fileSize = dv.getUint32(4, false);
    const version = dv.getUint32(8, false);
    const dataOffset = dv.getUint32(12, false);
    if (version < 9 || version > 25 || fileSize > u8.byteLength + 16 || dataOffset >= u8.byteLength || metaSize === 0) {
      return null;
    }

    const bigEndian = u8[16] !== 0;
    const le = !bigEndian;
    let p = 20;
    if (version >= 22) {
      return null;
    }

    let unityVersion = '';
    while (p < u8.byteLength && u8[p] !== 0) {
      unityVersion += String.fromCharCode(u8[p++]);
    }
    p++;
    if (p + 5 > u8.byteLength) return null;
    p += 4;
    const hasTypeTree = u8[p++] !== 0;
    const typeCount = dv.getInt32(p, le);
    p += 4;
    if (typeCount < 0 || typeCount > 4096) return null;

    const types = [];
    for (let i = 0; i < typeCount; i++) {
      if (p + 20 > u8.byteLength) return null;
      const classId = dv.getInt32(p, le);
      p += 4;
      if (version >= 16) p += 1;
      if (version >= 17) p += 2;
      if (classId === 114 || classId < 0) p += 16;
      p += 16;
      if (hasTypeTree) {
        if (p + 8 > u8.byteLength) return null;
        const numNodes = dv.getInt32(p, le);
        const strBufLen = dv.getInt32(p + 4, le);
        p += 8;
        if (numNodes < 0 || strBufLen < 0) return null;
        const nodeStride = version >= 19 ? 32 : 24;
        p += numNodes * nodeStride + strBufLen;
      }
      types.push({ classId });
    }

    if (p + 4 > u8.byteLength) return null;
    const objCount = dv.getInt32(p, le);
    p += 4;
    if (objCount < 0 || objCount > 100000) return null;

    const objects = [];
    for (let i = 0; i < objCount; i++) {
      if (version >= 14) p = (p + 3) & ~3;
      if (p + 20 > u8.byteLength) return null;
      p += version >= 14 ? 8 : 4;
      const byteStart = dv.getUint32(p, le);
      p += 4;
      const byteSize = dv.getUint32(p, le);
      p += 4;
      const typeIdx = dv.getInt32(p, le);
      p += 4;
      if (version < 16) p += 2;
      if (version >= 11 && version < 17) p += 2;
      if (version === 15 || version === 16) p += 1;
      const classId = typeIdx >= 0 && typeIdx < types.length ? types[typeIdx].classId : typeIdx;
      objects.push({
        byteStart: dataOffset + byteStart,
        byteSize,
        typeIdx,
        classId
      });
    }

    if (version >= 11 && p + 4 <= u8.byteLength) {
      const scriptCount = dv.getInt32(p, le);
      p += 4;
      if (scriptCount >= 0 && scriptCount < 10000) {
        for (let i = 0; i < scriptCount; i++) {
          p += 4;
          if (version >= 14) {
            p = (p + 3) & ~3;
            p += 8;
          } else {
            p += 4;
          }
        }
      }
    }

    const externals = [];
    if (p + 4 <= u8.byteLength) {
      const extCount = dv.getInt32(p, le);
      p += 4;
      if (extCount >= 0 && extCount < 10000) {
        for (let i = 0; i < extCount; i++) {
          while (p < u8.byteLength && u8[p] !== 0) p++;
          p++;
          if (p + 20 > u8.byteLength) break;
          const guid = decodeUnityBinaryGuid(u8, p);
          p += 16;
          const type = dv.getInt32(p, le);
          p += 4;
          let extPath = '';
          while (p < u8.byteLength && u8[p] !== 0) {
            extPath += String.fromCharCode(u8[p++]);
          }
          p++;
          externals.push({ fileID: i + 1, guid, type, extPath });
        }
      }
    }

    return { u8, dv, le, version, unityVersion, dataOffset, objects, externals };
  }

  function parseBinaryMaterial(bytes, pathname, guid) {
    const parsed = parseBinarySerializedHeader(bytes);
    if (!parsed) return null;
    const matObj = parsed.objects.find(function (o) {
      return o.classId === 21;
    });
    if (!matObj) return null;

    const u8 = parsed.u8;
    const dv = parsed.dv;
    const le = parsed.le;
    const end = Math.min(u8.byteLength, matObj.byteStart + matObj.byteSize);

    function looksLikeStringAt(pos) {
      if (pos + 4 > end) return false;
      const len = dv.getInt32(pos, le);
      if (len < 0 || len > 256 || pos + 4 + len > end) return false;
      for (let i = 0; i < len; i++) {
        const c = u8[pos + 4 + i];
        if (c < 0x20 || c > 0x7e) return false;
      }
      return len > 0;
    }

    let q = matObj.byteStart;
    if (looksLikeStringAt(q + 28)) {
      q += 28;
    } else if (looksLikeStringAt(q + 20)) {
      q += 20;
    } else if (!looksLikeStringAt(q)) {
      q += 28;
    }

    function readStr() {
      if (q + 4 > end) throw new Error('EOF');
      const len = dv.getInt32(q, le);
      q += 4;
      if (len < 0 || q + len > end) throw new Error('Bad string length');
      const s = decodeText(u8.subarray(q, q + len));
      q += len;
      q = (q + 3) & ~3;
      return s;
    }

    const mat = {
      guid: (guid || '').toLowerCase(),
      pathname: pathname || '',
      name: '',
      shaderGuid: '',
      shaderKeywords: '',
      stringTagMap: {},
      texEnvs: {},
      floats: {},
      colors: {},
      isToon: false,
      externalGuids: parsed.externals.map(function (e) {
        return e.guid;
      })
    };

    try {
      mat.name = readStr();
      const shaderFileId = dv.getInt32(q, le);
      q += 4;
      q += parsed.version >= 14 ? 8 : 4;
      if (shaderFileId > 0 && parsed.externals[shaderFileId - 1]) {
        mat.shaderGuid = parsed.externals[shaderFileId - 1].guid;
      }
      mat.shaderKeywords = readStr();
      q += 4;
      if (parsed.version >= 17) {
        q += 2;
        q = (q + 3) & ~3;
      } else if (parsed.version >= 15) {
        q += 1;
        q = (q + 3) & ~3;
      }
      q += 4;

      if (parsed.version >= 17) {
        const tagCount = dv.getInt32(q, le);
        q += 4;
        if (tagCount >= 0 && tagCount < 256) {
          for (let i = 0; i < tagCount; i++) {
            const tk = readStr();
            mat.stringTagMap[tk] = readStr();
          }
        }
        const disCount = dv.getInt32(q, le);
        q += 4;
        if (disCount >= 0 && disCount < 256) {
          for (let i = 0; i < disCount; i++) readStr();
        }
      }

      const texCount = dv.getInt32(q, le);
      q += 4;
      if (texCount >= 0 && texCount < 512) {
        for (let i = 0; i < texCount; i++) {
          const prop = readStr();
          const fid = dv.getInt32(q, le);
          q += 4;
          q += parsed.version >= 14 ? 8 : 4;
          const sx = dv.getFloat32(q, le);
          const sy = dv.getFloat32(q + 4, le);
          const ox = dv.getFloat32(q + 8, le);
          const oy = dv.getFloat32(q + 12, le);
          q += 16;
          if (fid > 0 && parsed.externals[fid - 1]) {
            mat.texEnvs[prop] = {
              guid: parsed.externals[fid - 1].guid,
              scale: [sx || 1, sy || 1],
              offset: [ox || 0, oy || 0]
            };
          }
        }
      }

      const floatCount = dv.getInt32(q, le);
      q += 4;
      if (floatCount >= 0 && floatCount < 2048) {
        for (let i = 0; i < floatCount; i++) {
          const fk = readStr();
          mat.floats[fk] = dv.getFloat32(q, le);
          q += 4;
        }
      }

      const colorCount = dv.getInt32(q, le);
      q += 4;
      if (colorCount >= 0 && colorCount < 2048) {
        for (let i = 0; i < colorCount; i++) {
          const ck = readStr();
          mat.colors[ck] = [
            dv.getFloat32(q, le),
            dv.getFloat32(q + 4, le),
            dv.getFloat32(q + 8, le),
            dv.getFloat32(q + 12, le)
          ];
          q += 16;
        }
      }
    } catch (_err) {
      if (!mat.name && pathname) {
        mat.name = (pathname.split('/').pop() || '').replace(/\.mat$/i, '');
      }
    }

    mat.isToon = detectToonMaterial(mat);
    return mat;
  }

  function decodeEyelidsBlinkIndex(hexStr) {
    if (!hexStr || hexStr.length < 8) return null;
    const b0 = parseInt(hexStr.slice(0, 2), 16);
    const b1 = parseInt(hexStr.slice(2, 4), 16);
    const b2 = parseInt(hexStr.slice(4, 6), 16);
    const b3 = parseInt(hexStr.slice(6, 8), 16);
    if (![b0, b1, b2, b3].every(Number.isFinite)) return null;
    const val = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24) | 0;
    return val >= 0 && val < 2048 ? val : null;
  }

  function parseYamlScene(text, fileIdToName) {
    const out = {
      viewPosition: null,
      visemeBlendShapes: [],
      eyelidsBlinkIndex: null,
      physBones: [],
      materialSlotOverrides: []
    };
    if (!text) return out;

    const docs = text.split(/^--- !u!/m);
    const goNames = new Map();
    const tfToGo = new Map();
    const strippedTfToSource = new Map();

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      const hdr = doc.match(/^(\d+)\s+&(-?\d+)(\s+stripped)?/);
      if (!hdr) continue;
      const classId = hdr[1];
      const fileId = hdr[2];
      const stripped = !!hdr[3];

      if (classId === '1' && !stripped) {
        const nm = doc.match(/^\s*m_Name:\s*(.+)$/m);
        if (nm) goNames.set(fileId, unquoteYaml(nm[1]));
      } else if (classId === '4') {
        if (stripped) {
          const srcM = doc.match(/m_CorrespondingSourceObject:\s*\{fileID:\s*(-?\d+)/);
          if (srcM) strippedTfToSource.set(fileId, srcM[1]);
        } else {
          const gm = doc.match(/m_GameObject:\s*\{fileID:\s*(-?\d+)/);
          if (gm) tfToGo.set(fileId, gm[1]);
        }
      }
    }

    function resolveTransformName(tfId) {
      if (!tfId || tfId === '0') return null;
      const goId = tfToGo.get(tfId);
      if (goId && goNames.has(goId)) return goNames.get(goId);
      const srcId = strippedTfToSource.get(tfId);
      if (srcId && fileIdToName && fileIdToName[srcId]) return fileIdToName[srcId];
      return null;
    }

    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      if (!doc) continue;

      if (doc.indexOf('ViewPosition:') !== -1) {
        const vp = doc.match(
          /ViewPosition:\s*\{\s*x:\s*([0-9.eE+-]+)\s*,\s*y:\s*([0-9.eE+-]+)\s*,\s*z:\s*([0-9.eE+-]+)\s*\}/
        );
        if (vp) {
          out.viewPosition = { x: Number(vp[1]) || 0, y: Number(vp[2]) || 0, z: Number(vp[3]) || 0 };
        }
        const vbMatch = doc.match(/VisemeBlendShapes:\s*\n((?:\s*-\s*.+\n?)+)/);
        if (vbMatch) {
          const items = vbMatch[1]
            .split(/\r?\n/)
            .map(function (l) {
              const m = l.match(/^\s*-\s*(.+)$/);
              return m ? unquoteYaml(m[1]) : null;
            })
            .filter(Boolean);
          if (items.length > 0) out.visemeBlendShapes = items;
        }
        const ebMatch = doc.match(/eyelidsBlendshapes:\s*([0-9a-f]+)/i);
        if (ebMatch) {
          const idx = decodeEyelidsBlinkIndex(ebMatch[1]);
          if (idx !== null) out.eyelidsBlinkIndex = idx;
        }
      }

      if (doc.indexOf('rootTransform:') !== -1 && (doc.indexOf('pull:') !== -1 || doc.indexOf('immobile:') !== -1)) {
        const rt = doc.match(/rootTransform:\s*\{fileID:\s*(-?\d+)/);
        const hostGo = doc.match(/m_GameObject:\s*\{fileID:\s*(-?\d+)/);
        const pull = doc.match(/^\s*pull:\s*([0-9.eE+-]+)/m);
        const spring = doc.match(/^\s*spring:\s*([0-9.eE+-]+)/m);
        const stiffness = doc.match(/^\s*stiffness:\s*([0-9.eE+-]+)/m);
        const immobile = doc.match(/^\s*immobile:\s*([0-9.eE+-]+)/m);
        const gravity = doc.match(/^\s*gravity:\s*([0-9.eE+-]+)/m);
        const radius = doc.match(/^\s*radius:\s*([0-9.eE+-]+)/m);

        const rootName = resolveTransformName(rt ? rt[1] : null) || (hostGo && goNames.get(hostGo[1])) || null;
        out.physBones.push({
          kind: 'physbone',
          rootName,
          pull: pull ? Number(pull[1]) : 0.2,
          spring: spring ? Number(spring[1]) : 0.2,
          stiffness: stiffness ? Number(stiffness[1]) : 0.2,
          immobile: immobile ? Number(immobile[1]) : 0,
          gravity: gravity ? Number(gravity[1]) : 0,
          radius: radius ? Number(radius[1]) : 0.02
        });
      }

      if (doc.indexOf('m_Root:') !== -1 && doc.indexOf('m_Damping:') !== -1) {
        const rt = doc.match(/m_Root:\s*\{fileID:\s*(-?\d+)/);
        const damp = doc.match(/^\s*m_Damping:\s*([0-9.eE+-]+)/m);
        const elast = doc.match(/^\s*m_Elasticity:\s*([0-9.eE+-]+)/m);
        const stiff = doc.match(/^\s*m_Stiffness:\s*([0-9.eE+-]+)/m);
        const rad = doc.match(/^\s*m_Radius:\s*([0-9.eE+-]+)/m);
        out.physBones.push({
          kind: 'dynamicbone',
          rootName: resolveTransformName(rt ? rt[1] : null),
          pull: elast ? Number(elast[1]) : 0.15,
          spring: damp ? 1 - Number(damp[1]) : 0.5,
          stiffness: stiff ? Number(stiff[1]) : 0.15,
          immobile: 0,
          gravity: 0,
          radius: rad ? Number(rad[1]) : 0.02
        });
      }

      const modRe = /propertyPath:\s*m_Materials\.Array\.data\[(\d+)\][\s\S]{0,260}?guid:\s*([0-9a-f]{32})/g;
      let modM = modRe.exec(doc);
      while (modM) {
        out.materialSlotOverrides.push({
          slotIndex: Number(modM[1]),
          matGuid: modM[2].toLowerCase()
        });
        modM = modRe.exec(doc);
      }

      if (doc.indexOf('SkinnedMeshRenderer:') !== -1 || doc.indexOf('MeshRenderer:') !== -1) {
        const matsBlock = doc.match(/m_Materials:\s*\n((?:\s*-\s*\{[^\n]+\}\s*\n?)+)/);
        if (matsBlock) {
          const matLines = matsBlock[1].split(/\r?\n/);
          let slot = 0;
          for (let ml = 0; ml < matLines.length; ml++) {
            const mg = matLines[ml].match(/guid:\s*([0-9a-f]{32})/i);
            if (mg) {
              out.materialSlotOverrides.push({
                slotIndex: slot,
                matGuid: mg[1].toLowerCase()
              });
              slot++;
            } else if (matLines[ml].indexOf('fileID:') !== -1) {
              slot++;
            }
          }
        }
      }
    }

    return out;
  }

  function scanBinarySceneHints(bytes) {
    const out = {
      visemeBlendShapes: [],
      hasDynamicBone: false
    };
    if (!bytes || bytes.byteLength < 64) return out;
    let ascii = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      const c = bytes[i];
      ascii += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '\n';
    }
    if (/DynamicBone/i.test(ascii)) out.hasDynamicBone = true;
    const visemes = ascii.match(/vrc\.v_[a-z]+/gi);
    if (visemes && visemes.length > 0) {
      out.visemeBlendShapes = Array.from(new Set(visemes));
    }
    return out;
  }

  function analyzeUnityPackage(pkg, selectedFbxEntry) {
    const fbxMeta =
      selectedFbxEntry && selectedFbxEntry.metaText
        ? parseFbxMeta(selectedFbxEntry.metaText)
        : { humanBoneMap: {}, externalObjects: {}, fileIdToName: {}, globalScale: 1 };

    const materialsByGuid = new Map();
    const materialsByName = new Map();
    const materialsList = [];
    const texturesByGuid = new Map();
    const texturesList = [];
    const texExts = new Set(['.png', '.jpg', '.jpeg', '.tga', '.webp']);

    let viewPosition = null;
    let visemeBlendShapes = [];
    let eyelidsBlinkIndex = null;
    const physBones = [];
    const materialSlotOverrides = [];
    let hasBinaryDynamicBones = false;

    const assets = (pkg && pkg.assets) || [];
    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      if (!a.assetBytes || a.assetBytes.byteLength === 0) continue;

      if (texExts.has(a.ext)) {
        const texRec = {
          guid: a.guid,
          pathname: a.pathname,
          ext: a.ext,
          bytes: a.assetBytes,
          basename: (a.pathname.split('/').pop() || a.pathname).replace(/\.[^.]+$/, '')
        };
        texturesByGuid.set(a.guid, texRec);
        texturesList.push(texRec);
      } else if (a.ext === '.mat') {
        const parsedMat = isYamlBytes(a.assetBytes)
          ? parseYamlMaterial(decodeText(a.assetBytes), a.pathname, a.guid)
          : parseBinaryMaterial(a.assetBytes, a.pathname, a.guid);
        if (parsedMat) {
          materialsByGuid.set(a.guid, parsedMat);
          const lowerMatName = (parsedMat.name || '').trim().toLowerCase();
          if (lowerMatName && !materialsByName.has(lowerMatName)) {
            materialsByName.set(lowerMatName, parsedMat);
          }
          const fileBase = (a.pathname.split('/').pop() || '')
            .replace(/\.mat$/i, '')
            .trim()
            .toLowerCase();
          if (fileBase && !materialsByName.has(fileBase)) {
            materialsByName.set(fileBase, parsedMat);
          }
          materialsList.push(parsedMat);
        }
      } else if (a.ext === '.unity' || a.ext === '.prefab') {
        if (isYamlBytes(a.assetBytes)) {
          const sc = parseYamlScene(decodeText(a.assetBytes), fbxMeta.fileIdToName);
          if (sc.viewPosition && !viewPosition) viewPosition = sc.viewPosition;
          if (sc.visemeBlendShapes.length > visemeBlendShapes.length) {
            visemeBlendShapes = sc.visemeBlendShapes;
          }
          if (sc.eyelidsBlinkIndex !== null && eyelidsBlinkIndex === null) {
            eyelidsBlinkIndex = sc.eyelidsBlinkIndex;
          }
          for (let p = 0; p < sc.physBones.length; p++) physBones.push(sc.physBones[p]);
          for (let m = 0; m < sc.materialSlotOverrides.length; m++) {
            materialSlotOverrides.push(sc.materialSlotOverrides[m]);
          }
        } else {
          const hints = scanBinarySceneHints(a.assetBytes);
          if (hints.hasDynamicBone) hasBinaryDynamicBones = true;
          if (hints.visemeBlendShapes.length > visemeBlendShapes.length) {
            visemeBlendShapes = hints.visemeBlendShapes;
          }
        }
      }
    }

    const resolvedSlotOverrides = materialSlotOverrides.filter(function (o) {
      return materialsByGuid.has(o.matGuid);
    });

    return {
      fbxMeta,
      humanBoneMap: fbxMeta.humanBoneMap,
      externalObjects: fbxMeta.externalObjects,
      materialsByGuid,
      materialsByName,
      materialsList,
      texturesByGuid,
      texturesList,
      viewPosition,
      visemeBlendShapes,
      eyelidsBlinkIndex,
      physBones,
      hasBinaryDynamicBones,
      materialSlotOverrides: resolvedSlotOverrides
    };
  }

  root.AWVrmUnity = {
    UNITY_HUMAN_TO_VRM1,
    mapUnityHumanName,
    parseFbxMeta,
    parseYamlMaterial,
    parseBinaryMaterial,
    parseYamlScene,
    analyzeUnityPackage
  };
})(window);
