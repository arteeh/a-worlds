(function (root) {
  'use strict';

  const REQUIRED_HUMANOID_BONES = Object.freeze([
    'hips',
    'spine',
    'head',
    'leftUpperLeg',
    'leftLowerLeg',
    'leftFoot',
    'rightUpperLeg',
    'rightLowerLeg',
    'rightFoot',
    'leftUpperArm',
    'leftLowerArm',
    'leftHand',
    'rightUpperArm',
    'rightLowerArm',
    'rightHand'
  ]);

  const HUMANOID_BONE_PARENTS = Object.freeze({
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

  const STRICT_PARENT_REQUIRED = new Set([
    'upperChest',
    'leftThumbProximal',
    'leftThumbDistal',
    'leftIndexIntermediate',
    'leftIndexDistal',
    'leftMiddleIntermediate',
    'leftMiddleDistal',
    'leftRingIntermediate',
    'leftRingDistal',
    'leftLittleIntermediate',
    'leftLittleDistal',
    'rightThumbProximal',
    'rightThumbDistal',
    'rightIndexIntermediate',
    'rightIndexDistal',
    'rightMiddleIntermediate',
    'rightMiddleDistal',
    'rightRingIntermediate',
    'rightRingDistal',
    'rightLittleIntermediate',
    'rightLittleDistal'
  ]);

  const ALL_HUMANOID_BONES = Object.freeze(Object.keys(HUMANOID_BONE_PARENTS));
  const ALL_BONE_SET = new Set(ALL_HUMANOID_BONES);
  const REQUIRED_SET = new Set(REQUIRED_HUMANOID_BONES);

  const CENTER_ALIASES = {
    hips: 'hips',
    hip: 'hips',
    pelvis: 'hips',
    roothips: 'hips',
    spine: 'spine',
    spine0: 'spine',
    spine01: 'spine',
    spine1: 'spine',
    lowerback: 'spine',
    chest: 'chest',
    spine02: 'chest',
    spine2: 'chest',
    torso: 'chest',
    upperchest: 'upperChest',
    spine03: 'upperChest',
    spine3: 'upperChest',
    chest2: 'upperChest',
    neck: 'neck',
    neck01: 'neck',
    neck1: 'neck',
    head: 'head',
    jaw: 'jaw'
  };

  const LIMB_ALIASES = {
    eye: 'Eye',
    eyeball: 'Eye',
    shoulder: 'Shoulder',
    clavicle: 'Shoulder',
    collar: 'Shoulder',
    upperarm: 'UpperArm',
    arm: 'UpperArm',
    uarm: 'UpperArm',
    uparm: 'UpperArm',
    humerus: 'UpperArm',
    lowerarm: 'LowerArm',
    forearm: 'LowerArm',
    elbow: 'LowerArm',
    larm: 'LowerArm',
    loarm: 'LowerArm',
    hand: 'Hand',
    wrist: 'Hand',
    upperleg: 'UpperLeg',
    upleg: 'UpperLeg',
    thigh: 'UpperLeg',
    uleg: 'UpperLeg',
    leg: 'UpperLeg',
    lowerleg: 'LowerLeg',
    calf: 'LowerLeg',
    shin: 'LowerLeg',
    knee: 'LowerLeg',
    foot: 'Foot',
    ankle: 'Foot',
    toes: 'Toes',
    toe: 'Toes',
    toebase: 'Toes',
    ball: 'Toes',
    thumbmetacarpal: 'ThumbMetacarpal',
    thumb0: 'ThumbMetacarpal',
    thumb01: 'ThumbMetacarpal',
    thumb1: 'ThumbMetacarpal',
    thumb: 'ThumbMetacarpal',
    thumbproximal: 'ThumbProximal',
    thumb02: 'ThumbProximal',
    thumb2: 'ThumbProximal',
    thumbdistal: 'ThumbDistal',
    thumb03: 'ThumbDistal',
    thumb3: 'ThumbDistal',
    indexproximal: 'IndexProximal',
    indexfinger0: 'IndexProximal',
    index0: 'IndexProximal',
    index01: 'IndexProximal',
    index1: 'IndexProximal',
    index: 'IndexProximal',
    indexintermediate: 'IndexIntermediate',
    indexfinger1: 'IndexIntermediate',
    index02: 'IndexIntermediate',
    index2: 'IndexIntermediate',
    indexdistal: 'IndexDistal',
    indexfinger2: 'IndexDistal',
    index03: 'IndexDistal',
    index3: 'IndexDistal',
    middleproximal: 'MiddleProximal',
    middlefinger0: 'MiddleProximal',
    middle0: 'MiddleProximal',
    middle01: 'MiddleProximal',
    middle1: 'MiddleProximal',
    middle: 'MiddleProximal',
    middleintermediate: 'MiddleIntermediate',
    middlefinger1: 'MiddleIntermediate',
    middle02: 'MiddleIntermediate',
    middle2: 'MiddleIntermediate',
    middledistal: 'MiddleDistal',
    middlefinger2: 'MiddleDistal',
    middle03: 'MiddleDistal',
    middle3: 'MiddleDistal',
    ringproximal: 'RingProximal',
    ringfinger0: 'RingProximal',
    ring0: 'RingProximal',
    ring01: 'RingProximal',
    ring1: 'RingProximal',
    ring: 'RingProximal',
    ringintermediate: 'RingIntermediate',
    ringfinger1: 'RingIntermediate',
    ring02: 'RingIntermediate',
    ring2: 'RingIntermediate',
    ringdistal: 'RingDistal',
    ringfinger2: 'RingDistal',
    ring03: 'RingDistal',
    ring3: 'RingDistal',
    littleproximal: 'LittleProximal',
    pinkyfinger0: 'LittleProximal',
    pinky0: 'LittleProximal',
    pinky01: 'LittleProximal',
    pinky1: 'LittleProximal',
    little01: 'LittleProximal',
    little1: 'LittleProximal',
    pinky: 'LittleProximal',
    little: 'LittleProximal',
    littleintermediate: 'LittleIntermediate',
    pinkyfinger1: 'LittleIntermediate',
    pinky02: 'LittleIntermediate',
    pinky2: 'LittleIntermediate',
    little02: 'LittleIntermediate',
    little2: 'LittleIntermediate',
    littledistal: 'LittleDistal',
    pinkyfinger2: 'LittleDistal',
    pinky03: 'LittleDistal',
    pinky3: 'LittleDistal',
    little03: 'LittleDistal',
    little3: 'LittleDistal'
  };

  const MMD_BONE_ALIASES = {
    下半身: 'hips',
    腰: 'hips',
    上半身: 'spine',
    上半身2: 'chest',
    首: 'neck',
    頭: 'head',
    左目: 'leftEye',
    右目: 'rightEye',
    左肩: 'leftShoulder',
    左腕: 'leftUpperArm',
    左ひじ: 'leftLowerArm',
    左手首: 'leftHand',
    右肩: 'rightShoulder',
    右腕: 'rightUpperArm',
    右ひじ: 'rightLowerArm',
    右手首: 'rightHand',
    左足: 'leftUpperLeg',
    左ひざ: 'leftLowerLeg',
    左足首: 'leftFoot',
    左つま先: 'leftToes',
    右足: 'rightUpperLeg',
    右ひざ: 'rightLowerLeg',
    右足首: 'rightFoot',
    右つま先: 'rightToes'
  };

  const TINY_WHITE_PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  const SPRING_NAME_RE =
    /(tail|shippo|hair|kami|bang|ponytail|twintail|braid|ahoge|ear|mimi|ribbon|skirt|cape|cloak|scarf|wing|feather|tassel|sleeve|fringe|tuft|headphys|fluff|coat|belt|chain|dangle|cloth|mane|whisker|scarf|bow)/i;
  const SPRING_EXCLUDE_RE =
    /(eye|lid|brow|mouth|tongue|teeth|jaw|ik|pole|target|ctrl|control|twist|roll|helper|camera|light|root|armature|weapon|sword|shield|prop)/i;

  let threeDepsPromise = null;

  function loadThreeDeps() {
    if (!threeDepsPromise) {
      threeDepsPromise = Promise.all([
        import('three'),
        import('three/addons/loaders/FBXLoader.js'),
        import('three/addons/loaders/GLTFLoader.js')
      ]).then(function (mods) {
        return {
          THREE: mods[0],
          FBXLoader: mods[1].FBXLoader,
          GLTFLoader: mods[2].GLTFLoader
        };
      });
    }
    return threeDepsPromise;
  }

  function normalizeLookupKey(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u3000-\u9fff]+/g, '');
  }

  function matchHumanoidBoneName(rawName) {
    if (!rawName || typeof rawName !== 'string') return null;
    const trimmed = rawName.trim();
    if (ALL_BONE_SET.has(trimmed)) return trimmed;
    if (MMD_BONE_ALIASES[trimmed]) return MMD_BONE_ALIASES[trimmed];

    if (/(^|[_\-.\s])(end|nub|twist|roll|aim|sec|helper|ik|pole|target|phys|collider)([_\-.\s]|$)/i.test(trimmed)) {
      return null;
    }

    const isMixamo = /^mixamorig\d*[:_]?/i.test(trimmed);
    let s = trimmed.replace(
      /^(mixamorig\d*[:_]?|j_bip_|bip\d+_|valvebiped_|cc_base_|def[-_.]|org[-_.]|mch[-_.]|armature[:_.]?|skeleton[:_.]?)/i,
      ''
    );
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
          side = tok === 'l' || tok === 'left' ? 'left' : 'right';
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

    let cleaned = rest.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleaned) return null;
    if (!side) {
      return CENTER_ALIASES[cleaned] || null;
    }
    if (isMixamo && cleaned === 'leg') {
      return side + 'LowerLeg';
    }
    if (/^hand(thumb|index|middle|ring|pinky|little)/.test(cleaned)) {
      cleaned = cleaned.slice(4);
    }
    const suffix = LIMB_ALIASES[cleaned];
    return suffix ? side + suffix : null;
  }

  function isObjDescendant(ancestor, obj) {
    let cur = obj ? obj.parent : null;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  }

  function srgbChannelToLinear(c) {
    const v = Math.max(0, Math.min(1, Number(c) || 0));
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function srgbRgbToLinear(rgb) {
    return [srgbChannelToLinear(rgb[0]), srgbChannelToLinear(rgb[1]), srgbChannelToLinear(rgb[2])];
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function deduplicateClonedFbxBones(sceneRoot, meshRecords) {
    const canonicalMap = new Map();
    const toRemove = [];

    function visit(obj, parentCanonical) {
      let canon = obj;
      const isDuplicateClone = Boolean(
        parentCanonical &&
        obj.name &&
        parentCanonical.name === obj.name &&
        !obj.isMesh &&
        obj.position.lengthSq() < 1e-6 &&
        Math.abs(obj.quaternion.w) > 0.9995 &&
        Math.abs(obj.scale.x - 1) < 1e-3 &&
        Math.abs(obj.scale.y - 1) < 1e-3 &&
        Math.abs(obj.scale.z - 1) < 1e-3
      );

      if (isDuplicateClone) {
        canon = parentCanonical;
        canonicalMap.set(obj, canon);
        toRemove.push({ obj, canon });
      }

      const kids = obj.children.slice();
      for (let i = 0; i < kids.length; i++) {
        visit(kids[i], canon);
      }
    }

    visit(sceneRoot, null);

    for (let i = 0; i < toRemove.length; i++) {
      const item = toRemove[i];
      const kids = item.obj.children.slice();
      for (let k = 0; k < kids.length; k++) {
        if (!canonicalMap.has(kids[k])) {
          item.canon.add(kids[k]);
        }
      }
      if (item.obj.parent) {
        item.obj.parent.remove(item.obj);
      }
    }

    if (canonicalMap.size > 0) {
      for (let r = 0; r < meshRecords.length; r++) {
        const rec = meshRecords[r];
        if (!rec.isSkinned) continue;
        for (let b = 0; b < rec.bones.length; b++) {
          const mapped = canonicalMap.get(rec.bones[b]);
          if (mapped) rec.bones[b] = mapped;
        }
      }
      sceneRoot.updateMatrixWorld(true);
    }
  }

  function collectSkeletonNodes(sceneRoot) {
    const boneSet = new Set();
    const skinBoneSet = new Set();
    const allNodes = [];

    sceneRoot.traverse(function (obj) {
      if (obj === sceneRoot) return;
      allNodes.push(obj);
      if (obj.isBone) boneSet.add(obj);
    });
    sceneRoot.traverse(function (obj) {
      if (obj.isSkinnedMesh && obj.skeleton && Array.isArray(obj.skeleton.bones)) {
        for (let i = 0; i < obj.skeleton.bones.length; i++) {
          const b = obj.skeleton.bones[i];
          if (b && b.parent) {
            boneSet.add(b);
            skinBoneSet.add(b);
          }
        }
      }
    });

    return {
      bones: Array.from(boneSet),
      skinBoneSet,
      allNodes
    };
  }

  function resolveHumanoidMapping(sceneRoot, unityCtx, boneOverrides, existingVrmMap) {
    const info = collectSkeletonNodes(sceneRoot);
    const allCandidates = info.bones.length > 0 ? info.bones.slice() : info.allNodes.slice();
    const nodeByExact = new Map();
    const nodeByLower = new Map();
    const nodeByNorm = new Map();

    function registerNode(obj) {
      if (!obj || !obj.name) return;
      const exact = obj.name;
      const lower = exact.trim().toLowerCase();
      const norm = normalizeLookupKey(exact);
      if (!nodeByExact.has(exact)) nodeByExact.set(exact, obj);
      if (lower && !nodeByLower.has(lower)) nodeByLower.set(lower, obj);
      if (norm && !nodeByNorm.has(norm)) nodeByNorm.set(norm, obj);
    }

    for (let i = 0; i < info.bones.length; i++) registerNode(info.bones[i]);
    for (let i = 0; i < info.allNodes.length; i++) registerNode(info.allNodes[i]);

    function findNodeByName(name) {
      if (!name) return null;
      if (nodeByExact.has(name)) return nodeByExact.get(name);
      const lower = String(name).trim().toLowerCase();
      if (nodeByLower.has(lower)) return nodeByLower.get(lower);
      const norm = normalizeLookupKey(name);
      if (norm && nodeByNorm.has(norm)) return nodeByNorm.get(norm);
      return null;
    }

    const mapped = {};
    const usedNodes = new Set();

    function tryAssign(vrmBone, obj, force) {
      if (!ALL_BONE_SET.has(vrmBone) || !obj) return false;
      if (obj.isMesh && !obj.isBone && !info.skinBoneSet.has(obj)) return false;
      if (!force && mapped[vrmBone]) return false;
      if (!force && usedNodes.has(obj)) return false;
      if (force) {
        const prevKeys = Object.keys(mapped);
        for (let k = 0; k < prevKeys.length; k++) {
          if (mapped[prevKeys[k]] === obj) delete mapped[prevKeys[k]];
        }
        if (mapped[vrmBone]) usedNodes.delete(mapped[vrmBone]);
      }
      mapped[vrmBone] = obj;
      usedNodes.add(obj);
      return true;
    }

    if (boneOverrides && typeof boneOverrides === 'object') {
      const ovKeys = Object.keys(boneOverrides);
      for (let i = 0; i < ovKeys.length; i++) {
        const bk = ovKeys[i];
        const targetName = boneOverrides[bk];
        if (!targetName) continue;
        const found = findNodeByName(targetName);
        if (found) tryAssign(bk, found, true);
      }
    }

    if (existingVrmMap && typeof existingVrmMap === 'object') {
      const eKeys = Object.keys(existingVrmMap);
      for (let i = 0; i < eKeys.length; i++) {
        const bk = eKeys[i];
        if (mapped[bk]) continue;
        const obj = existingVrmMap[bk];
        if (obj) tryAssign(bk, obj, false);
      }
    }

    const unityMap = (unityCtx && unityCtx.humanBoneMap) || {};
    const orderedVrmKeys = REQUIRED_HUMANOID_BONES.concat(
      ALL_HUMANOID_BONES.filter(function (b) {
        return !REQUIRED_SET.has(b);
      })
    );
    for (let i = 0; i < orderedVrmKeys.length; i++) {
      const vrmBone = orderedVrmKeys[i];
      if (mapped[vrmBone]) continue;
      const srcName = unityMap[vrmBone];
      if (!srcName) continue;
      const found = findNodeByName(srcName);
      if (found) tryAssign(vrmBone, found, false);
    }

    for (let i = 0; i < allCandidates.length; i++) {
      const obj = allCandidates[i];
      if (usedNodes.has(obj)) continue;
      const matched = matchHumanoidBoneName(obj.name);
      if (matched && !mapped[matched]) {
        tryAssign(matched, obj, false);
      }
    }

    if (mapped.hips && /armature|root|skeleton/i.test(mapped.hips.name)) {
      const betterHips = mapped.hips.children.find(function (ch) {
        if (!ch.isBone && !info.skinBoneSet.has(ch)) return false;
        if (usedNodes.has(ch)) return false;
        if (!/hips?|pelvis|下半身|腰/i.test(ch.name)) return false;
        const okSpine = !mapped.spine || isObjDescendant(ch, mapped.spine);
        const okLL = !mapped.leftUpperLeg || isObjDescendant(ch, mapped.leftUpperLeg);
        const okRL = !mapped.rightUpperLeg || isObjDescendant(ch, mapped.rightUpperLeg);
        return okSpine && okLL && okRL;
      });
      if (betterHips) {
        usedNodes.delete(mapped.hips);
        mapped.hips = betterHips;
        usedNodes.add(betterHips);
      }
    }

    if (!mapped.hips && mapped.spine && mapped.spine.parent && mapped.spine.parent !== sceneRoot) {
      tryAssign('hips', mapped.spine.parent, false);
    }
    if (!mapped.spine && mapped.hips && mapped.chest) {
      let cur = mapped.chest.parent;
      while (cur && cur !== mapped.hips) {
        if (!usedNodes.has(cur)) {
          tryAssign('spine', cur, false);
          break;
        }
        cur = cur.parent;
      }
      if (!mapped.spine) {
        mapped.spine = mapped.chest;
        delete mapped.chest;
      }
    }

    let changed = true;
    let guard = 0;
    while (changed && guard < 12) {
      changed = false;
      guard++;

      for (let i = 0; i < ALL_HUMANOID_BONES.length; i++) {
        const boneKey = ALL_HUMANOID_BONES[i];
        const obj = mapped[boneKey];
        if (!obj) continue;
        const allowedParents = HUMANOID_BONE_PARENTS[boneKey];
        if (!allowedParents) continue;

        if (STRICT_PARENT_REQUIRED.has(boneKey)) {
          const strictParent = allowedParents[0];
          if (!mapped[strictParent]) {
            if (boneKey === 'upperChest' && !mapped.chest) {
              mapped.chest = obj;
              delete mapped.upperChest;
            } else {
              delete mapped[boneKey];
              usedNodes.delete(obj);
            }
            changed = true;
            continue;
          }
        }

        const nearestParentKey = allowedParents.find(function (p) {
          return Boolean(mapped[p]);
        });
        if (nearestParentKey) {
          const parentObj = mapped[nearestParentKey];
          if (!isObjDescendant(parentObj, obj)) {
            if (!REQUIRED_SET.has(boneKey)) {
              delete mapped[boneKey];
              usedNodes.delete(obj);
              changed = true;
            }
          }
        }
      }
    }

    const candidateList =
      info.bones.length > 0
        ? info.bones
        : info.allNodes.filter(function (n) {
            return !n.isMesh;
          });

    return {
      mapped,
      bones: candidateList,
      skinBoneSet: info.skinBoneSet
    };
  }

  function computeSkinnedRestBounds(THREE, sceneRoot, meshRecords) {
    sceneRoot.updateMatrixWorld(true);
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const v = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    const m = new THREE.Matrix4();

    for (let r = 0; r < meshRecords.length; r++) {
      const rec = meshRecords[r];
      const posAttr = rec.mesh.geometry.attributes.position;
      if (!posAttr) continue;
      const step = Math.max(1, Math.floor(posAttr.count / 1200));

      if (rec.isSkinned) {
        const boneMats = rec.bones.map(function (b, idx) {
          return new THREE.Matrix4()
            .multiplyMatrices(b.matrixWorld, rec.origBoneInverses[idx])
            .multiply(rec.origBindMatrix);
        });
        const skinIdx = rec.mesh.geometry.attributes.skinIndex;
        const skinWgt = rec.mesh.geometry.attributes.skinWeight;

        for (let i = 0; i < posAttr.count; i += step) {
          v.fromBufferAttribute(posAttr, i);
          let wx = 0;
          let wy = 0;
          let wz = 0;
          let wSum = 0;
          if (skinIdx && skinWgt) {
            const idxs = [skinIdx.getX(i), skinIdx.getY(i), skinIdx.getZ(i), skinIdx.getW(i)];
            const wgts = [skinWgt.getX(i), skinWgt.getY(i), skinWgt.getZ(i), skinWgt.getW(i)];
            for (let k = 0; k < 4; k++) {
              const w = wgts[k];
              if (w <= 1e-6) continue;
              const bm = boneMats[idxs[k]];
              if (!bm) continue;
              tmp.copy(v).applyMatrix4(bm);
              wx += tmp.x * w;
              wy += tmp.y * w;
              wz += tmp.z * w;
              wSum += w;
            }
          }
          if (wSum > 1e-5) {
            tmp.set(wx / wSum, wy / wSum, wz / wSum);
          } else {
            tmp.copy(v).applyMatrix4(rec.mesh.matrixWorld);
          }
          min.min(tmp);
          max.max(tmp);
        }
      } else {
        m.copy(rec.mesh.matrixWorld);
        for (let i = 0; i < posAttr.count; i += step) {
          tmp.fromBufferAttribute(posAttr, i).applyMatrix4(m);
          min.min(tmp);
          max.max(tmp);
        }
      }
    }

    if (!Number.isFinite(min.y)) {
      return { min: new THREE.Vector3(-0.5, 0, -0.5), max: new THREE.Vector3(0.5, 1.6, 0.5), height: 1.6 };
    }
    return { min, max, height: Math.max(0.001, max.y - min.y) };
  }

  function applyWorldDeltaRotation(THREE, bone, deltaWorldQuat) {
    if (!bone || !bone.parent) return;
    bone.updateMatrixWorld(true);
    const parentWorldQuat = new THREE.Quaternion();
    bone.parent.getWorldQuaternion(parentWorldQuat);
    const invParentQuat = parentWorldQuat.clone().invert();
    const boneWorldQuat = new THREE.Quaternion();
    bone.getWorldQuaternion(boneWorldQuat);
    const nextWorldQuat = deltaWorldQuat.clone().multiply(boneWorldQuat).normalize();
    bone.quaternion.copy(invParentQuat.multiply(nextWorldQuat).normalize());
    bone.updateMatrixWorld(true);
  }

  function enforceArmTPose(THREE, sceneRoot, mappedBones) {
    sceneRoot.updateMatrixWorld(true);
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const q = new THREE.Quaternion();

    function alignSegment(fromKey, toKey, targetVec, minDeg, maxDeg) {
      const bFrom = mappedBones[fromKey];
      const bTo = mappedBones[toKey];
      if (!bFrom || !bTo) return;
      bFrom.getWorldPosition(pA);
      bTo.getWorldPosition(pB);
      dir.subVectors(pB, pA);
      if (dir.lengthSq() < 1e-6) return;
      dir.normalize();
      const dot = clamp(dir.dot(targetVec), -1, 1);
      const angleDeg = Math.acos(dot) * (180 / Math.PI);
      if (angleDeg < minDeg || angleDeg > maxDeg) return;
      q.setFromUnitVectors(dir, targetVec);
      applyWorldDeltaRotation(THREE, bFrom, q);
    }

    const posX = new THREE.Vector3(1, 0, 0);
    const negX = new THREE.Vector3(-1, 0, 0);

    alignSegment('leftUpperArm', 'leftLowerArm', posX, 2, 78);
    alignSegment('leftLowerArm', 'leftHand', posX, 2, 65);
    alignSegment('rightUpperArm', 'rightLowerArm', negX, 2, 78);
    alignSegment('rightLowerArm', 'rightHand', negX, 2, 65);
    sceneRoot.updateMatrixWorld(true);
  }

  function computeNormalMatrix3FromElements(m) {
    const a00 = m[0],
      a01 = m[4],
      a02 = m[8];
    const a10 = m[1],
      a11 = m[5],
      a12 = m[9];
    const a20 = m[2],
      a21 = m[6],
      a22 = m[10];

    const c00 = a11 * a22 - a12 * a21;
    const c01 = -(a10 * a22 - a12 * a20);
    const c02 = a10 * a21 - a11 * a20;
    const c10 = -(a01 * a22 - a02 * a21);
    const c11 = a00 * a22 - a02 * a20;
    const c12 = -(a00 * a21 - a01 * a20);
    const c20 = a01 * a12 - a02 * a11;
    const c21 = -(a00 * a12 - a02 * a10);
    const c22 = a00 * a11 - a01 * a10;

    const det = a00 * c00 + a01 * c01 + a02 * c02;
    if (Math.abs(det) < 1e-10) {
      return [a00, a10, a20, a01, a11, a21, a02, a12, a22];
    }
    const invDet = 1 / det;
    return [
      c00 * invDet,
      c01 * invDet,
      c02 * invDet,
      c10 * invDet,
      c11 * invDet,
      c12 * invDet,
      c20 * invDet,
      c21 * invDet,
      c22 * invDet
    ];
  }

  function bakeMeshGeometry(THREE, rec, shiftVec, flipUvY, parentBoneWorldPos) {
    const geom = rec.mesh.geometry;
    const posAttr = geom.attributes.position;
    const normAttr = geom.attributes.normal;
    const uvAttr = geom.attributes.uv;
    const count = posAttr.count;

    const outPos = new Float32Array(count * 3);
    const outNorm = new Float32Array(count * 3);
    const outUv = uvAttr ? new Float32Array(count * 2) : null;
    const outJoints = rec.isSkinned ? new Uint16Array(count * 4) : null;
    const outWeights = rec.isSkinned ? new Float32Array(count * 4) : null;

    const morphDict = rec.mesh.morphTargetDictionary || {};
    const morphPosAttrs = (geom.morphAttributes && geom.morphAttributes.position) || [];
    const morphRelative = geom.morphTargetsRelative !== false;
    const morphNames = new Array(morphPosAttrs.length);
    const dictKeys = Object.keys(morphDict);
    for (let i = 0; i < dictKeys.length; i++) {
      const idx = morphDict[dictKeys[i]];
      if (idx >= 0 && idx < morphPosAttrs.length) {
        morphNames[idx] = dictKeys[i];
      }
    }
    for (let i = 0; i < morphPosAttrs.length; i++) {
      if (!morphNames[i]) morphNames[i] = morphPosAttrs[i].name || 'morph_' + i;
    }
    const outMorphs = morphPosAttrs.map(function () {
      return new Float32Array(count * 3);
    });

    const offX = parentBoneWorldPos ? parentBoneWorldPos.x : 0;
    const offY = parentBoneWorldPos ? parentBoneWorldPos.y : 0;
    const offZ = parentBoneWorldPos ? parentBoneWorldPos.z : 0;

    let invertWinding = false;

    if (rec.isSkinned) {
      const skinIdx = geom.attributes.skinIndex;
      const skinWgt = geom.attributes.skinWeight;
      const boneMats = rec.bones.map(function (b, idx) {
        return new THREE.Matrix4()
          .multiplyMatrices(b.matrixWorld, rec.origBoneInverses[idx])
          .multiply(rec.origBindMatrix).elements;
      });
      const fallbackMat = rec.mesh.matrixWorld.elements;
      const blended = new Float64Array(16);

      for (let i = 0; i < count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);

        let w0 = 0,
          w1 = 0,
          w2 = 0,
          w3 = 0;
        let j0 = 0,
          j1 = 0,
          j2 = 0,
          j3 = 0;
        if (skinIdx && skinWgt) {
          j0 = Math.max(0, Math.min(rec.bones.length - 1, Math.round(skinIdx.getX(i))));
          j1 = Math.max(0, Math.min(rec.bones.length - 1, Math.round(skinIdx.getY(i))));
          j2 = Math.max(0, Math.min(rec.bones.length - 1, Math.round(skinIdx.getZ(i))));
          j3 = Math.max(0, Math.min(rec.bones.length - 1, Math.round(skinIdx.getW(i))));
          w0 = Math.max(0, skinWgt.getX(i));
          w1 = Math.max(0, skinWgt.getY(i));
          w2 = Math.max(0, skinWgt.getZ(i));
          w3 = Math.max(0, skinWgt.getW(i));
        }

        const wSum = w0 + w1 + w2 + w3;
        if (wSum > 1e-6) {
          const invW = 1 / wSum;
          w0 *= invW;
          w1 *= invW;
          w2 *= invW;
          w3 *= invW;
          outJoints[i * 4] = j0;
          outJoints[i * 4 + 1] = j1;
          outJoints[i * 4 + 2] = j2;
          outJoints[i * 4 + 3] = j3;
          outWeights[i * 4] = w0;
          outWeights[i * 4 + 1] = w1;
          outWeights[i * 4 + 2] = w2;
          outWeights[i * 4 + 3] = w3;

          const m0 = boneMats[j0];
          const m1 = boneMats[j1];
          const m2 = boneMats[j2];
          const m3 = boneMats[j3];
          for (let e = 0; e < 16; e++) {
            blended[e] = m0[e] * w0 + m1[e] * w1 + m2[e] * w2 + m3[e] * w3;
          }
        } else {
          outJoints[i * 4] = 0;
          outWeights[i * 4] = 1;
          for (let e = 0; e < 16; e++) blended[e] = fallbackMat[e];
        }

        outPos[i * 3] = blended[0] * vx + blended[4] * vy + blended[8] * vz + blended[12] + shiftVec.x;
        outPos[i * 3 + 1] = blended[1] * vx + blended[5] * vy + blended[9] * vz + blended[13] + shiftVec.y;
        outPos[i * 3 + 2] = blended[2] * vx + blended[6] * vy + blended[10] * vz + blended[14] + shiftVec.z;

        if (normAttr) {
          const nx = normAttr.getX(i);
          const ny = normAttr.getY(i);
          const nz = normAttr.getZ(i);
          const nm = computeNormalMatrix3FromElements(blended);
          let rx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
          let ry = nm[1] * nx + nm[4] * ny + nm[7] * nz;
          let rz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
          const rLen = Math.hypot(rx, ry, rz);
          if (rLen > 1e-6) {
            rx /= rLen;
            ry /= rLen;
            rz /= rLen;
          } else {
            rx = 0;
            ry = 1;
            rz = 0;
          }
          outNorm[i * 3] = rx;
          outNorm[i * 3 + 1] = ry;
          outNorm[i * 3 + 2] = rz;
        }

        for (let t = 0; t < morphPosAttrs.length; t++) {
          const mp = morphPosAttrs[t];
          let dx = mp.getX(i);
          let dy = mp.getY(i);
          let dz = mp.getZ(i);
          if (!morphRelative) {
            dx -= vx;
            dy -= vy;
            dz -= vz;
          }
          outMorphs[t][i * 3] = blended[0] * dx + blended[4] * dy + blended[8] * dz;
          outMorphs[t][i * 3 + 1] = blended[1] * dx + blended[5] * dy + blended[9] * dz;
          outMorphs[t][i * 3 + 2] = blended[2] * dx + blended[6] * dy + blended[10] * dz;
        }
      }
    } else {
      const m = rec.mesh.matrixWorld.elements;
      const det3 =
        m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
      if (det3 < 0) invertWinding = true;
      const nm = computeNormalMatrix3FromElements(m);

      for (let i = 0; i < count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);
        outPos[i * 3] = m[0] * vx + m[4] * vy + m[8] * vz + m[12] + shiftVec.x - offX;
        outPos[i * 3 + 1] = m[1] * vx + m[5] * vy + m[9] * vz + m[13] + shiftVec.y - offY;
        outPos[i * 3 + 2] = m[2] * vx + m[6] * vy + m[10] * vz + m[14] + shiftVec.z - offZ;

        if (normAttr) {
          const nx = normAttr.getX(i);
          const ny = normAttr.getY(i);
          const nz = normAttr.getZ(i);
          let rx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
          let ry = nm[1] * nx + nm[4] * ny + nm[7] * nz;
          let rz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
          const rLen = Math.hypot(rx, ry, rz);
          if (rLen > 1e-6) {
            rx /= rLen;
            ry /= rLen;
            rz /= rLen;
          } else {
            rx = 0;
            ry = 1;
            rz = 0;
          }
          outNorm[i * 3] = rx;
          outNorm[i * 3 + 1] = ry;
          outNorm[i * 3 + 2] = rz;
        }

        for (let t = 0; t < morphPosAttrs.length; t++) {
          const mp = morphPosAttrs[t];
          let dx = mp.getX(i);
          let dy = mp.getY(i);
          let dz = mp.getZ(i);
          if (!morphRelative) {
            dx -= vx;
            dy -= vy;
            dz -= vz;
          }
          outMorphs[t][i * 3] = m[0] * dx + m[4] * dy + m[8] * dz;
          outMorphs[t][i * 3 + 1] = m[1] * dx + m[5] * dy + m[9] * dz;
          outMorphs[t][i * 3 + 2] = m[2] * dx + m[6] * dy + m[10] * dz;
        }
      }
    }

    if (uvAttr) {
      for (let i = 0; i < count; i++) {
        outUv[i * 2] = uvAttr.getX(i);
        outUv[i * 2 + 1] = flipUvY ? 1 - uvAttr.getY(i) : uvAttr.getY(i);
      }
    }

    let rawIndices;
    if (geom.index) {
      rawIndices = geom.index.array;
    } else {
      rawIndices = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
      for (let i = 0; i < count; i++) rawIndices[i] = i;
    }

    if (!normAttr) {
      const accum = new Float32Array(count * 3);
      for (let i = 0; i + 2 < rawIndices.length; i += 3) {
        const i0 = rawIndices[i];
        const i1 = invertWinding ? rawIndices[i + 2] : rawIndices[i + 1];
        const i2 = invertWinding ? rawIndices[i + 1] : rawIndices[i + 2];
        const ax = outPos[i0 * 3],
          ay = outPos[i0 * 3 + 1],
          az = outPos[i0 * 3 + 2];
        const bx = outPos[i1 * 3],
          by = outPos[i1 * 3 + 1],
          bz = outPos[i1 * 3 + 2];
        const cx = outPos[i2 * 3],
          cy = outPos[i2 * 3 + 1],
          cz = outPos[i2 * 3 + 2];
        const e1x = bx - ax,
          e1y = by - ay,
          e1z = bz - az;
        const e2x = cx - ax,
          e2y = cy - ay,
          e2z = cz - az;
        const fx = e1y * e2z - e1z * e2y;
        const fy = e1z * e2x - e1x * e2z;
        const fz = e1x * e2y - e1y * e2x;
        accum[i0 * 3] += fx;
        accum[i0 * 3 + 1] += fy;
        accum[i0 * 3 + 2] += fz;
        accum[i1 * 3] += fx;
        accum[i1 * 3 + 1] += fy;
        accum[i1 * 3 + 2] += fz;
        accum[i2 * 3] += fx;
        accum[i2 * 3 + 1] += fy;
        accum[i2 * 3 + 2] += fz;
      }
      for (let i = 0; i < count; i++) {
        const nx = accum[i * 3],
          ny = accum[i * 3 + 1],
          nz = accum[i * 3 + 2];
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-6) {
          outNorm[i * 3] = nx / l;
          outNorm[i * 3 + 1] = ny / l;
          outNorm[i * 3 + 2] = nz / l;
        } else {
          outNorm[i * 3 + 1] = 1;
        }
      }
    }

    const meshMats = Array.isArray(rec.mesh.material) ? rec.mesh.material : [rec.mesh.material];
    const groups =
      geom.groups && geom.groups.length > 0 ? geom.groups : [{ start: 0, count: rawIndices.length, materialIndex: 0 }];

    const primitives = [];
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      const start = Math.max(0, grp.start);
      const len = Math.min(rawIndices.length - start, grp.count);
      if (len < 3) continue;
      const triLen = Math.floor(len / 3) * 3;
      const use32 = count > 65535;
      const subIdx = use32 ? new Uint32Array(triLen) : new Uint16Array(triLen);
      for (let k = 0; k < triLen; k += 3) {
        subIdx[k] = rawIndices[start + k];
        subIdx[k + 1] = invertWinding ? rawIndices[start + k + 2] : rawIndices[start + k + 1];
        subIdx[k + 2] = invertWinding ? rawIndices[start + k + 1] : rawIndices[start + k + 2];
      }
      const matSlot =
        Number.isInteger(grp.materialIndex) && grp.materialIndex >= 0 && grp.materialIndex < meshMats.length
          ? grp.materialIndex
          : 0;
      primitives.push({
        indices: subIdx,
        materialObj: meshMats[matSlot] || null,
        materialSlot: matSlot
      });
    }

    return {
      name: rec.mesh.name || 'Mesh',
      isSkinned: rec.isSkinned,
      bones: rec.bones,
      parentBone: rec.parentBone || null,
      positions: outPos,
      normals: outNorm,
      uvs: outUv,
      joints: outJoints,
      weights: outWeights,
      morphNames,
      morphDeltas: outMorphs,
      primitives
    };
  }

  function compactDuplicateVertices(baked) {
    const count = Math.floor(baked.positions.length / 3);
    if (count < 12) return baked;

    const pos = baked.positions;
    const norm = baked.normals;
    const uv = baked.uvs;
    const joints = baked.joints;
    const weights = baked.weights;

    const keyToNew = new Map();
    const remap = new Uint32Array(count);
    const keepOld = [];

    for (let i = 0; i < count; i++) {
      let key =
        Math.round(pos[i * 3] * 10000) +
        ',' +
        Math.round(pos[i * 3 + 1] * 10000) +
        ',' +
        Math.round(pos[i * 3 + 2] * 10000) +
        '|' +
        Math.round(norm[i * 3] * 1000) +
        ',' +
        Math.round(norm[i * 3 + 1] * 1000) +
        ',' +
        Math.round(norm[i * 3 + 2] * 1000);
      if (uv) {
        key += '|' + Math.round(uv[i * 2] * 10000) + ',' + Math.round(uv[i * 2 + 1] * 10000);
      }
      if (joints && weights) {
        key +=
          '|' +
          joints[i * 4] +
          ',' +
          joints[i * 4 + 1] +
          ',' +
          joints[i * 4 + 2] +
          ',' +
          joints[i * 4 + 3] +
          '|' +
          Math.round(weights[i * 4] * 1000) +
          ',' +
          Math.round(weights[i * 4 + 1] * 1000) +
          ',' +
          Math.round(weights[i * 4 + 2] * 1000) +
          ',' +
          Math.round(weights[i * 4 + 3] * 1000);
      }
      let ni = keyToNew.get(key);
      if (ni === undefined) {
        ni = keepOld.length;
        keyToNew.set(key, ni);
        keepOld.push(i);
      }
      remap[i] = ni;
    }

    const nextCount = keepOld.length;
    if (nextCount >= count * 0.95) return baked;

    const nPos = new Float32Array(nextCount * 3);
    const nNorm = new Float32Array(nextCount * 3);
    const nUv = uv ? new Float32Array(nextCount * 2) : null;
    const nJoints = joints ? new Uint16Array(nextCount * 4) : null;
    const nWeights = weights ? new Float32Array(nextCount * 4) : null;

    for (let ni = 0; ni < nextCount; ni++) {
      const oi = keepOld[ni];
      nPos[ni * 3] = pos[oi * 3];
      nPos[ni * 3 + 1] = pos[oi * 3 + 1];
      nPos[ni * 3 + 2] = pos[oi * 3 + 2];
      nNorm[ni * 3] = norm[oi * 3];
      nNorm[ni * 3 + 1] = norm[oi * 3 + 1];
      nNorm[ni * 3 + 2] = norm[oi * 3 + 2];
      if (nUv) {
        nUv[ni * 2] = uv[oi * 2];
        nUv[ni * 2 + 1] = uv[oi * 2 + 1];
      }
      if (nJoints && nWeights) {
        nJoints[ni * 4] = joints[oi * 4];
        nJoints[ni * 4 + 1] = joints[oi * 4 + 1];
        nJoints[ni * 4 + 2] = joints[oi * 4 + 2];
        nJoints[ni * 4 + 3] = joints[oi * 4 + 3];
        nWeights[ni * 4] = weights[oi * 4];
        nWeights[ni * 4 + 1] = weights[oi * 4 + 1];
        nWeights[ni * 4 + 2] = weights[oi * 4 + 2];
        nWeights[ni * 4 + 3] = weights[oi * 4 + 3];
      }
    }

    const use32 = nextCount > 65535;
    for (let p = 0; p < baked.primitives.length; p++) {
      const oldIdx = baked.primitives[p].indices;
      const newIdx = use32 ? new Uint32Array(oldIdx.length) : new Uint16Array(oldIdx.length);
      for (let k = 0; k < oldIdx.length; k++) {
        newIdx[k] = remap[oldIdx[k]];
      }
      baked.primitives[p].indices = newIdx;
    }

    if (baked.morphDeltas.length > 0) {
      const nextMorphs = baked.morphDeltas.map(function (oldM) {
        const nm = new Float32Array(nextCount * 3);
        for (let ni = 0; ni < nextCount; ni++) {
          const oi = keepOld[ni];
          nm[ni * 3] = oldM[oi * 3];
          nm[ni * 3 + 1] = oldM[oi * 3 + 1];
          nm[ni * 3 + 2] = oldM[oi * 3 + 2];
        }
        return nm;
      });
      baked.morphDeltas = nextMorphs;
    }

    baked.positions = nPos;
    baked.normals = nNorm;
    baked.uvs = nUv;
    baked.joints = nJoints;
    baked.weights = nWeights;
    return baked;
  }

  function matchUnityMaterial(threeMat, slotIndex, unityCtx, usedUnityMats) {
    if (!unityCtx) return null;
    const rawName = (threeMat && threeMat.name ? threeMat.name : '').trim();
    const lower = rawName.toLowerCase();
    const norm = normalizeLookupKey(rawName);

    if (lower && unityCtx.externalObjects && unityCtx.externalObjects[lower]) {
      const extMat = unityCtx.materialsByGuid.get(unityCtx.externalObjects[lower]);
      if (extMat) return extMat;
    }

    if (lower && unityCtx.materialsByName.has(lower)) {
      return unityCtx.materialsByName.get(lower);
    }

    if (norm) {
      for (let i = 0; i < unityCtx.materialsList.length; i++) {
        const um = unityCtx.materialsList[i];
        const uNorm = normalizeLookupKey(um.name);
        if (uNorm && uNorm === norm) return um;
      }
    }

    if (unityCtx.materialSlotOverrides && unityCtx.materialSlotOverrides.length > 0) {
      const bySlot = unityCtx.materialSlotOverrides.filter(function (o) {
        return o.slotIndex === slotIndex;
      });
      if (bySlot.length === 1) {
        const slotMat = unityCtx.materialsByGuid.get(bySlot[0].matGuid);
        if (slotMat) return slotMat;
      } else if (bySlot.length > 1 && norm) {
        for (let i = 0; i < bySlot.length; i++) {
          const sm = unityCtx.materialsByGuid.get(bySlot[i].matGuid);
          if (sm && (normalizeLookupKey(sm.name).includes(norm) || norm.includes(normalizeLookupKey(sm.name)))) {
            return sm;
          }
        }
      }
    }

    if (norm && norm.length >= 2) {
      let best = null;
      let bestScore = 0;
      const singular = norm.endsWith('s') && norm.length > 3 ? norm.slice(0, -1) : norm;

      for (let i = 0; i < unityCtx.materialsList.length; i++) {
        const um = unityCtx.materialsList[i];
        if (/skybox|plane|floor|stage/i.test(um.name)) continue;
        const uNorm = normalizeLookupKey(um.name)
          .replace(/mat(erial)?$/i, '')
          .replace(/mtl$/i, '');
        if (!uNorm) continue;
        let score = 0;
        if (uNorm === norm || uNorm === singular) score = 100;
        else if (uNorm.includes(norm) || norm.includes(uNorm)) score = 70;
        else if (singular.length >= 3 && (uNorm.includes(singular) || singular.includes(uNorm))) score = 60;
        if (score > bestScore) {
          bestScore = score;
          best = um;
        }
      }
      if (best) return best;
    }

    if (unityCtx.materialsList.length > 0) {
      const candidateAvatarMats = unityCtx.materialsList.filter(function (um) {
        return !/skybox|plane|floor|stage/i.test(um.name) && !usedUnityMats.has(um);
      });
      const texturedCandidates = candidateAvatarMats.filter(function (um) {
        return Boolean(um.texEnvs._MainTex || um.texEnvs._BaseMap);
      });
      if (texturedCandidates.length === 1 && !/glass|eye|black|eyebrow|clip/i.test(lower)) {
        return texturedCandidates[0];
      }
    }

    return null;
  }

  function findHeuristicTexturesForMaterial(matName, unityCtx) {
    const out = { albedo: null, normal: null, metallicSmoothness: null, occlusion: null, emissive: null };
    if (!unityCtx || !unityCtx.texturesList || unityCtx.texturesList.length === 0) return out;

    const cleanMat = normalizeLookupKey(matName)
      .replace(/^m(?=[a-z])/, '')
      .replace(/mat(erial)?$/, '')
      .replace(/mtl$/, '');
    const singular = cleanMat.endsWith('s') && cleanMat.length > 3 ? cleanMat.slice(0, -1) : cleanMat;
    const isDarkUntexturedHint = /eyeglass|eyebrow|hairclip|black/i.test(cleanMat);

    const candidates = unityCtx.texturesList.filter(function (t) {
      return !/gradient|ramp|uv|mask|shadingmask|skybox|plane/i.test(t.basename);
    });

    function classifyTex(t) {
      const b = t.basename.toLowerCase();
      if (/(normal|bump|_nrm|_n$)/i.test(b)) return 'normal';
      if (/(metallicsmoothness|metallicgloss|_metallic|_met|_rough)/i.test(b)) return 'metallicSmoothness';
      if (/(ambientocclusion|_ao$|_occ)/i.test(b)) return 'occlusion';
      if (/(emissive|emission|_emit)/i.test(b)) return 'emissive';
      return 'albedo';
    }

    for (let i = 0; i < candidates.length; i++) {
      const t = candidates[i];
      const tNorm = normalizeLookupKey(t.basename);
      const role = classifyTex(t);
      const matched =
        cleanMat.length >= 2 &&
        (tNorm === cleanMat || tNorm.includes(cleanMat) || (singular.length >= 3 && tNorm.includes(singular)));
      if (matched && !out[role]) {
        out[role] = t;
      }
    }

    if (!out.albedo && !isDarkUntexturedHint) {
      const albedoPool = candidates.filter(function (t) {
        return classifyTex(t) === 'albedo';
      });
      if (albedoPool.length === 1) {
        out.albedo = albedoPool[0];
      }
    }

    return out;
  }

  async function buildGltfMaterials(bakedMeshes, unityCtx, texEncoder, options) {
    const shaderMode = (options && options.shaderMode) || 'auto';
    const gltfMaterials = [];
    const gltfTextures = [];
    const gltfSamplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    const texIdxByImageIdx = new Map();
    const matIdxByKey = new Map();
    const usedUnityMats = new Set();
    let usesMToon = false;

    function getOrCreateTexture(imgIdx) {
      if (imgIdx === null || imgIdx === undefined) return null;
      if (texIdxByImageIdx.has(imgIdx)) return texIdxByImageIdx.get(imgIdx);
      const idx = gltfTextures.length;
      const imgMeta = texEncoder.getImages()[imgIdx];
      const texObj = { sampler: 0 };
      if (imgMeta && imgMeta.mimeType === 'image/webp') {
        texObj.extensions = { EXT_texture_webp: { source: imgIdx } };
      } else {
        texObj.source = imgIdx;
      }
      gltfTextures.push(texObj);
      texIdxByImageIdx.set(imgIdx, idx);
      return idx;
    }

    const materialRefs = [];
    for (let m = 0; m < bakedMeshes.length; m++) {
      const prims = bakedMeshes[m].primitives;
      for (let p = 0; p < prims.length; p++) {
        materialRefs.push(prims[p]);
      }
    }

    const matchedUnityPerRef = new Map();
    for (let i = 0; i < materialRefs.length; i++) {
      const ref = materialRefs[i];
      const tMat = ref.materialObj;
      const key = tMat ? tMat.uuid || tMat.name + '#' + ref.materialSlot : 'default#' + ref.materialSlot;
      if (matchedUnityPerRef.has(key)) continue;
      const uMat = matchUnityMaterial(tMat, ref.materialSlot, unityCtx, usedUnityMats);
      if (uMat) usedUnityMats.add(uMat);
      matchedUnityPerRef.set(key, uMat);
    }

    for (let i = 0; i < materialRefs.length; i++) {
      const ref = materialRefs[i];
      const tMat = ref.materialObj;
      const key = tMat ? tMat.uuid || tMat.name + '#' + ref.materialSlot : 'default#' + ref.materialSlot;

      if (matIdxByKey.has(key)) {
        ref.gltfMaterialIndex = matIdxByKey.get(key);
        continue;
      }

      const matName = tMat && tMat.name ? tMat.name : 'Material_' + gltfMaterials.length;
      let uMat = matchedUnityPerRef.get(key) || null;
      if (!uMat) {
        uMat = matchUnityMaterial(tMat, ref.materialSlot, unityCtx, usedUnityMats);
        if (uMat) usedUnityMats.add(uMat);
      }

      let albedoAsset = null;
      let normalAsset = null;
      let metallicAsset = null;
      let occlusionAsset = null;
      let emissiveAsset = null;

      if (uMat && unityCtx) {
        const te = uMat.texEnvs || {};
        const mainRef = te._MainTex || te._BaseMap || te._AlbedoMap;
        if (mainRef && mainRef.guid) albedoAsset = unityCtx.texturesByGuid.get(mainRef.guid) || null;
        const bumpRef = te._BumpMap || te._NormalMap;
        if (bumpRef && bumpRef.guid) normalAsset = unityCtx.texturesByGuid.get(bumpRef.guid) || null;
        const metRef = te._MetallicGlossMap || te._MetallicMap;
        if (metRef && metRef.guid) metallicAsset = unityCtx.texturesByGuid.get(metRef.guid) || null;
        const occRef = te._OcclusionMap;
        if (occRef && occRef.guid) occlusionAsset = unityCtx.texturesByGuid.get(occRef.guid) || null;
        const emRef = te._EmissionMap;
        if (emRef && emRef.guid) emissiveAsset = unityCtx.texturesByGuid.get(emRef.guid) || null;
      }

      if (!albedoAsset && !uMat) {
        const heur = findHeuristicTexturesForMaterial(matName, unityCtx);
        albedoAsset = heur.albedo;
        if (!normalAsset) normalAsset = heur.normal;
        if (!metallicAsset) metallicAsset = heur.metallicSmoothness;
        if (!occlusionAsset) occlusionAsset = heur.occlusion;
        if (!emissiveAsset) emissiveAsset = heur.emissive;
      }

      const floats = (uMat && uMat.floats) || {};
      const colors = (uMat && uMat.colors) || {};
      const tags = (uMat && uMat.stringTagMap) || {};
      const kw = (uMat && uMat.shaderKeywords) || '';

      let baseColorSrgb = [1, 1, 1, 1];
      if (colors._Color) {
        baseColorSrgb = colors._Color.slice(0, 4);
      } else if (colors._BaseColor) {
        baseColorSrgb = colors._BaseColor.slice(0, 4);
      } else if (tMat && tMat.color) {
        baseColorSrgb = [tMat.color.r, tMat.color.g, tMat.color.b, tMat.opacity !== undefined ? tMat.opacity : 1];
      }

      let alphaMode = 'OPAQUE';
      const alphaCutoff = clamp(floats._Cutoff !== undefined ? floats._Cutoff : 0.5, 0.05, 0.95);
      const renderType = (tags.RenderType || '').toLowerCase();
      const modeVal =
        floats._Mode !== undefined
          ? Math.round(floats._Mode)
          : floats._BlendMode !== undefined
            ? Math.round(floats._BlendMode)
            : -1;

      if (
        /_ALPHABLEND_ON|_ALPHAPREMULTIPLY_ON/i.test(kw) ||
        renderType === 'transparent' ||
        modeVal === 2 ||
        modeVal === 3 ||
        (tMat && tMat.transparent)
      ) {
        alphaMode = 'BLEND';
      } else if (
        /_ALPHATEST_ON/i.test(kw) ||
        renderType === 'transparentcutout' ||
        modeVal === 1 ||
        (tMat && tMat.alphaTest > 0)
      ) {
        alphaMode = 'MASK';
      }

      const wantAlpha = alphaMode !== 'OPAQUE';
      let baseImgIdx = null;
      if (albedoAsset) {
        baseImgIdx = await texEncoder.encodeStandardTexture(albedoAsset, 'albedo', wantAlpha);
      } else if (tMat && tMat.map) {
        baseImgIdx = await texEncoder.encodeEmbeddedThreeTexture(tMat.map, 'albedo', wantAlpha);
      }

      if (alphaMode === 'MASK' && albedoAsset && (albedoAsset.ext === '.jpg' || albedoAsset.ext === '.jpeg')) {
        alphaMode = 'OPAQUE';
      }
      if (alphaMode === 'MASK' && !albedoAsset && !(tMat && tMat.map)) {
        alphaMode = 'OPAQUE';
      }
      if (alphaMode === 'BLEND' && baseImgIdx !== null) {
        const imgInfo = texEncoder.getImages()[baseImgIdx];
        if (imgInfo && imgInfo.mimeType === 'image/jpeg' && baseColorSrgb[3] >= 0.99) {
          alphaMode = 'OPAQUE';
        }
      }

      let normalImgIdx = null;
      if (normalAsset) {
        normalImgIdx = await texEncoder.encodeStandardTexture(normalAsset, 'normal', false);
      } else if (tMat && tMat.normalMap) {
        normalImgIdx = await texEncoder.encodeEmbeddedThreeTexture(tMat.normalMap, 'normal', false);
      }

      let mrImgIdx = null;
      let metallicFactor = floats._Metallic !== undefined ? clamp(floats._Metallic, 0, 1) : 0;
      const gloss =
        floats._Glossiness !== undefined
          ? floats._Glossiness
          : floats._Smoothness !== undefined
            ? floats._Smoothness
            : 0.3;
      let roughnessFactor = clamp(1 - gloss, 0.08, 1);

      if (metallicAsset) {
        const glossMapScale = floats._GlossMapScale !== undefined ? floats._GlossMapScale : 1;
        mrImgIdx = await texEncoder.encodeUnityMetallicSmoothness(metallicAsset, glossMapScale, 1);
        metallicFactor = 1;
        roughnessFactor = 1;
      }

      let occImgIdx = null;
      if (occlusionAsset) {
        occImgIdx = await texEncoder.encodeStandardTexture(occlusionAsset, 'occlusion', false);
      }

      let emissiveImgIdx = null;
      if (emissiveAsset) {
        emissiveImgIdx = await texEncoder.encodeStandardTexture(emissiveAsset, 'emissive', false);
      } else if (tMat && tMat.emissiveMap) {
        emissiveImgIdx = await texEncoder.encodeEmbeddedThreeTexture(tMat.emissiveMap, 'emissive', false);
      }

      const baseLin = srgbRgbToLinear(baseColorSrgb);
      const baseAlpha = alphaMode === 'OPAQUE' ? 1 : clamp(baseColorSrgb[3], 0, 1);

      const gltfMat = {
        name: matName,
        pbrMetallicRoughness: {
          baseColorFactor: [baseLin[0], baseLin[1], baseLin[2], baseAlpha],
          metallicFactor,
          roughnessFactor
        }
      };

      const baseTexIdx = getOrCreateTexture(baseImgIdx);
      if (baseTexIdx !== null) {
        gltfMat.pbrMetallicRoughness.baseColorTexture = { index: baseTexIdx };
      }

      const mrTexIdx = getOrCreateTexture(mrImgIdx);
      if (mrTexIdx !== null) {
        gltfMat.pbrMetallicRoughness.metallicRoughnessTexture = { index: mrTexIdx };
      }

      const normalTexIdx = getOrCreateTexture(normalImgIdx);
      if (normalTexIdx !== null) {
        gltfMat.normalTexture = {
          index: normalTexIdx,
          scale: floats._BumpScale !== undefined ? clamp(floats._BumpScale, 0, 3) : 1
        };
      }

      const occTexIdx = getOrCreateTexture(occImgIdx);
      if (occTexIdx !== null) {
        gltfMat.occlusionTexture = {
          index: occTexIdx,
          strength: floats._OcclusionStrength !== undefined ? clamp(floats._OcclusionStrength, 0, 1) : 1
        };
      }

      const emTexIdx = getOrCreateTexture(emissiveImgIdx);
      if (emTexIdx !== null) {
        const emCol = colors._EmissionColor ? srgbRgbToLinear(colors._EmissionColor) : [1, 1, 1];
        const emBright = Math.max(emCol[0], emCol[1], emCol[2]);
        gltfMat.emissiveTexture = { index: emTexIdx };
        gltfMat.emissiveFactor = emBright > 0.02 ? emCol : [1, 1, 1];
      } else if (/_EMISSION/i.test(kw) && colors._EmissionColor) {
        const emCol = srgbRgbToLinear(colors._EmissionColor);
        if (Math.max(emCol[0], emCol[1], emCol[2]) > 0.02) {
          gltfMat.emissiveFactor = emCol;
        }
      }

      if (alphaMode === 'MASK') {
        gltfMat.alphaMode = 'MASK';
        gltfMat.alphaCutoff = alphaCutoff;
      } else if (alphaMode === 'BLEND') {
        gltfMat.alphaMode = 'BLEND';
      }

      const cullVal =
        floats._Cull !== undefined
          ? Math.round(floats._Cull)
          : floats._CullMode !== undefined
            ? Math.round(floats._CullMode)
            : -1;
      const doubleSided =
        cullVal === 0 ||
        alphaMode !== 'OPAQUE' ||
        /hair|blush|ear|tail|skirt|cape|ribbon|wing|feather|cloth/i.test(matName) ||
        Boolean(tMat && tMat.side === 2);
      if (doubleSided) {
        gltfMat.doubleSided = true;
      }

      const useMToon = shaderMode === 'mtoon' || (shaderMode === 'auto' && Boolean(uMat && uMat.isToon));

      if (useMToon) {
        usesMToon = true;
        const shadeSrc = colors._ShadeColor || colors._1st_ShadeColor || colors._ShadowColor;
        const shadeLin = shadeSrc
          ? srgbRgbToLinear(shadeSrc)
          : [baseLin[0] * 0.76, baseLin[1] * 0.74, baseLin[2] * 0.8];

        const mtoonExt = {
          specVersion: '1.0',
          transparentWithZWrite: false,
          renderQueueOffsetNumber: alphaMode === 'BLEND' ? 2 : 0,
          shadeColorFactor: shadeLin,
          shadingShiftFactor: -0.05,
          shadingToonyFactor: 0.78,
          giEqualizationFactor: 0.7,
          parametricRimColorFactor: [0, 0, 0],
          parametricRimFresnelPowerFactor: 5,
          parametricRimLiftFactor: 0,
          rimLightingMixFactor: 1,
          outlineWidthMode: 'none',
          outlineWidthFactor: 0,
          outlineColorFactor: [0, 0, 0],
          outlineLightingMixFactor: 1
        };
        if (baseTexIdx !== null) {
          mtoonExt.shadeMultiplyTexture = { index: baseTexIdx };
        }
        gltfMat.extensions = { VRMC_materials_mtoon: mtoonExt };
      }

      const matIndex = gltfMaterials.length;
      gltfMaterials.push(gltfMat);
      matIdxByKey.set(key, matIndex);
      ref.gltfMaterialIndex = matIndex;
    }

    if (gltfMaterials.length === 0) {
      gltfMaterials.push({
        name: 'DefaultMaterial',
        pbrMetallicRoughness: {
          baseColorFactor: [0.8, 0.8, 0.8, 1],
          metallicFactor: 0,
          roughnessFactor: 0.8
        }
      });
    }

    return {
      materials: gltfMaterials,
      textures: gltfTextures,
      samplers: gltfTextures.length > 0 ? gltfSamplers : [],
      usesMToon
    };
  }

  function matchExpressionPreset(rawName) {
    const s = String(rawName || '').trim();
    const low = s.toLowerCase();
    const clean = low.replace(/[^a-z0-9\u3000-\u9fff\uff66-\uff9f]+/g, '');

    if (/^(vrc)?v?aa$|^visemeaa$|^moutha$|^a$|^あ$/.test(clean) || /(^|[._\s])v_aa$/i.test(low)) return 'aa';
    if (/^(vrc)?v?ih$|^visemeih$|^mouthi$|^i$|^い$/.test(clean) || /(^|[._\s])v_ih$/i.test(low)) return 'ih';
    if (/^(vrc)?v?ou$|^visemeou$|^mouthu$|^u$|^う$/.test(clean) || /(^|[._\s])v_ou$/i.test(low)) return 'ou';
    if (/^(vrc)?v?ee?$|^visemeee?$|^mouthe$|^e$|^え$/.test(clean) || /(^|[._\s])v_ee?$/i.test(low)) return 'ee';
    if (/^(vrc)?v?oh$|^visemeoh$|^moutho$|^o$|^お$/.test(clean) || /(^|[._\s])v_oh$/i.test(low)) return 'oh';

    if (/^(vrc)?blinkleft$|^blinkl$|^winkleft$|^winkl$|^ウィンク2?$|^ウィンク２$|^ウィンク左$/i.test(clean)) {
      return 'blinkLeft';
    }
    if (
      /^(vrc)?blinkright$|^blinkr$|^winkright$|^winkr$|^ウィンク右$|^ｳｨﾝｸ2右$|^ｳｨﾝｸ２右$|^ウィンク２右$/i.test(clean)
    ) {
      return 'blinkRight';
    }
    if (/^(vrc)?blink$|^eyesclosed?$|^eyeclose$|^まばたき$|^瞬き$/i.test(clean)) return 'blink';

    if (/^(happy|smile|joy|laugh|fun|笑い|笑顔|にっこり|ﾆｯｺﾘ)$/.test(clean) || /smile|happy|joy|笑い/.test(clean)) {
      return 'happy';
    }
    if (/^(angry|anger|mad|怒り|怒る|おこ)$/.test(clean) || /angry|anger|怒り/.test(clean)) return 'angry';
    if (/^(sad|sorrow|cry|悲しみ|悲しい|困る|困り|泣き)$/.test(clean) || /sorrow|sad|悲しみ|困る/.test(clean)) {
      return 'sad';
    }
    if (/^(surprised|surprise|shock|びっくり|驚き|おどろき)$/.test(clean) || /surprise|びっくり|驚き/.test(clean)) {
      return 'surprised';
    }
    if (/^(relaxed|calm|peace|なごみ|安らぎ)$/.test(clean)) return 'relaxed';
    if (/^(neutral|default)$/.test(clean)) return 'neutral';
    return null;
  }

  function buildExpressionsAndCompactMorphs(bakedMeshes, meshNodeIndices, unityCtx, options, existingVrmExpressions) {
    const convertExpressions = !options || options.convertExpressions !== false;
    const stripUnused = !options || options.removeUnusedMorphTargets !== false;

    if (!convertExpressions) {
      for (let m = 0; m < bakedMeshes.length; m++) {
        if (stripUnused) {
          bakedMeshes[m].morphNames = [];
          bakedMeshes[m].morphDeltas = [];
        }
      }
      return { expressions: null, presetCount: 0, customCount: 0, presetNames: [] };
    }

    const visemeNames = (unityCtx && unityCtx.visemeBlendShapes) || [];
    const visemeByName = {};
    if (visemeNames.length >= 15) {
      if (visemeNames[10]) visemeByName[visemeNames[10].toLowerCase()] = 'aa';
      if (visemeNames[11]) visemeByName[visemeNames[11].toLowerCase()] = 'ee';
      if (visemeNames[12]) visemeByName[visemeNames[12].toLowerCase()] = 'ih';
      if (visemeNames[13]) visemeByName[visemeNames[13].toLowerCase()] = 'oh';
      if (visemeNames[14]) visemeByName[visemeNames[14].toLowerCase()] = 'ou';
    }
    const eyelidsBlinkIdx =
      unityCtx && Number.isInteger(unityCtx.eyelidsBlinkIndex) ? unityCtx.eyelidsBlinkIndex : null;

    const presetBinds = {};
    const customBinds = {};
    const usedTargetsPerMesh = bakedMeshes.map(function () {
      return new Set();
    });

    if (existingVrmExpressions && typeof existingVrmExpressions === 'object') {
      const eKeys = Object.keys(existingVrmExpressions);
      for (let k = 0; k < eKeys.length; k++) {
        const preset = eKeys[k];
        const eList = existingVrmExpressions[preset] || [];
        for (let i = 0; i < eList.length; i++) {
          const item = eList[i];
          if (!item || !item.obj || !Number.isInteger(item.targetIndex)) continue;
          for (let m = 0; m < bakedMeshes.length; m++) {
            const sm = bakedMeshes[m].sourceMesh;
            if (!sm) continue;
            if (sm !== item.obj && !isObjDescendant(item.obj, sm)) continue;
            if (item.targetIndex < 0 || item.targetIndex >= bakedMeshes[m].morphDeltas.length) continue;
            if (!presetBinds[preset]) presetBinds[preset] = [];
            const nodeIdx = meshNodeIndices[m];
            const dup = presetBinds[preset].some(function (b) {
              return b.node === nodeIdx && b.origIndex === item.targetIndex;
            });
            if (!dup) {
              presetBinds[preset].push({
                node: nodeIdx,
                origIndex: item.targetIndex,
                meshIdx: m,
                weight: clamp(item.weight === undefined ? 1 : item.weight, 0, 1)
              });
              usedTargetsPerMesh[m].add(item.targetIndex);
            }
          }
        }
      }
    }

    for (let m = 0; m < bakedMeshes.length; m++) {
      const bm = bakedMeshes[m];
      const nodeIdx = meshNodeIndices[m];
      for (let t = 0; t < bm.morphNames.length; t++) {
        const rawName = bm.morphNames[t] || 'morph_' + t;
        const low = rawName.toLowerCase();
        let preset = visemeByName[low] || matchExpressionPreset(rawName);
        if (!preset && eyelidsBlinkIdx !== null && t === eyelidsBlinkIdx && !presetBinds.blink) {
          preset = 'blink';
        }

        if (preset) {
          if (!presetBinds[preset]) presetBinds[preset] = [];
          const alreadyHasNode = presetBinds[preset].some(function (b) {
            return b.node === nodeIdx;
          });
          if (!alreadyHasNode) {
            presetBinds[preset].push({ node: nodeIdx, origIndex: t, meshIdx: m, weight: 1 });
            usedTargetsPerMesh[m].add(t);
          }
        } else if (!stripUnused) {
          const customKey = rawName.replace(/[^a-zA-Z0-9_\-.]/g, '_') || 'expr_' + t;
          if (!customBinds[customKey] && !presetBinds[customKey]) {
            customBinds[customKey] = [{ node: nodeIdx, origIndex: t, meshIdx: m, weight: 1 }];
            usedTargetsPerMesh[m].add(t);
          }
        }
      }
    }

    if (!presetBinds.blink && presetBinds.blinkLeft && presetBinds.blinkRight) {
      presetBinds.blink = presetBinds.blinkLeft.concat(presetBinds.blinkRight).map(function (b) {
        return { node: b.node, origIndex: b.origIndex, meshIdx: b.meshIdx, weight: 1 };
      });
    }

    const indexRemaps = [];
    for (let m = 0; m < bakedMeshes.length; m++) {
      const bm = bakedMeshes[m];
      const remap = new Map();
      const nextNames = [];
      const nextDeltas = [];
      const keepSet = usedTargetsPerMesh[m];

      for (let t = 0; t < bm.morphNames.length; t++) {
        if (stripUnused && !keepSet.has(t)) continue;
        remap.set(t, nextNames.length);
        nextNames.push(bm.morphNames[t]);
        nextDeltas.push(bm.morphDeltas[t]);
      }
      bm.morphNames = nextNames;
      bm.morphDeltas = nextDeltas;
      indexRemaps.push(remap);
    }

    function finalizeEntry(list, isMouthOrEmotion) {
      const binds = [];
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const newIdx = indexRemaps[b.meshIdx].get(b.origIndex);
        if (newIdx !== undefined) {
          binds.push({ node: b.node, index: newIdx, weight: b.weight });
        }
      }
      if (binds.length === 0) return null;
      return {
        isBinary: false,
        overrideBlink: isMouthOrEmotion === 'emotion' ? 'blend' : 'none',
        overrideLookAt: 'none',
        overrideMouth: 'none',
        morphTargetBinds: binds
      };
    }

    const presetOut = {};
    const presetNames = Object.keys(presetBinds);
    const emotions = new Set(['happy', 'angry', 'sad', 'relaxed', 'surprised']);
    for (let i = 0; i < presetNames.length; i++) {
      const k = presetNames[i];
      const entry = finalizeEntry(presetBinds[k], emotions.has(k) ? 'emotion' : 'other');
      if (entry) presetOut[k] = entry;
    }

    const customOut = {};
    const customNames = Object.keys(customBinds);
    for (let i = 0; i < customNames.length; i++) {
      const k = customNames[i];
      const entry = finalizeEntry(customBinds[k], 'other');
      if (entry) customOut[k] = entry;
    }

    const finalPresetNames = Object.keys(presetOut);
    const finalCustomNames = Object.keys(customOut);
    if (finalPresetNames.length === 0 && finalCustomNames.length === 0) {
      return { expressions: null, presetCount: 0, customCount: 0, presetNames: [] };
    }

    const exprObj = { preset: presetOut };
    if (finalCustomNames.length > 0) exprObj.custom = customOut;
    return {
      expressions: exprObj,
      presetCount: finalPresetNames.length,
      customCount: finalCustomNames.length,
      presetNames: finalPresetNames
    };
  }

  function buildSpringBonesExtension(
    gltfNodes,
    boneEntries,
    boneIndexByObj,
    mappedBones,
    unityCtx,
    avatarHeight,
    options
  ) {
    if (options && options.convertPhysics === false) {
      return { ext: null, springCount: 0, jointCount: 0 };
    }

    const forbidden = new Set();
    const mappedKeys = Object.keys(mappedBones);
    for (let i = 0; i < mappedKeys.length; i++) {
      let cur = mappedBones[mappedKeys[i]];
      while (cur) {
        forbidden.add(cur);
        cur = cur.parent;
      }
    }

    const physList = (unityCtx && unityCtx.physBones) || [];
    const physByName = new Map();
    let defaultStiffness = 0.75;
    let defaultDrag = 0.42;
    let defaultRadius = 0.025;

    if (physList.length > 0) {
      let sumPull = 0;
      let sumSpring = 0;
      let sumRad = 0;
      for (let i = 0; i < physList.length; i++) {
        const pb = physList[i];
        sumPull += clamp(pb.pull, 0.05, 1);
        sumSpring += clamp(pb.spring, 0.05, 1);
        sumRad += clamp(pb.radius, 0.01, 0.08);
        if (pb.rootName) {
          physByName.set(normalizeLookupKey(pb.rootName), pb);
        }
      }
      defaultStiffness = clamp((sumPull / physList.length) * 2.6, 0.35, 1.8);
      defaultDrag = clamp(1 - (sumSpring / physList.length) * 0.7, 0.25, 0.75);
      defaultRadius = clamp(sumRad / physList.length, 0.015, 0.06);
    }

    const childBonesMap = new Map();
    for (let i = 0; i < boneEntries.length; i++) {
      const be = boneEntries[i];
      if (!childBonesMap.has(be.obj)) childBonesMap.set(be.obj, []);
      if (be.parentObj && boneIndexByObj.has(be.parentObj)) {
        if (!childBonesMap.has(be.parentObj)) childBonesMap.set(be.parentObj, []);
        childBonesMap.get(be.parentObj).push(be.obj);
      }
    }

    function isSecondaryCandidate(obj) {
      if (!obj || forbidden.has(obj)) return false;
      const n = obj.name || '';
      if (SPRING_EXCLUDE_RE.test(n)) return false;
      if (physByName.has(normalizeLookupKey(n))) return true;
      return SPRING_NAME_RE.test(n);
    }

    const candidateRoots = [];
    for (let i = 0; i < boneEntries.length; i++) {
      const be = boneEntries[i];
      if (!isSecondaryCandidate(be.obj)) continue;
      if (be.parentObj && isSecondaryCandidate(be.parentObj)) continue;
      candidateRoots.push(be.obj);
    }

    if (candidateRoots.length === 0) {
      return { ext: null, springCount: 0, jointCount: 0 };
    }

    const colliders = [];
    const colliderGroups = [];
    const scaleH = clamp(avatarHeight / 1.6, 0.4, 1.5);

    function addSphereCollider(boneKey, offset, radius) {
      const bObj = mappedBones[boneKey];
      if (!bObj) return -1;
      const idx = boneIndexByObj.get(bObj);
      if (idx === undefined) return -1;
      const cIdx = colliders.length;
      colliders.push({
        node: idx,
        shape: {
          sphere: {
            offset: [offset[0] * scaleH, offset[1] * scaleH, offset[2] * scaleH],
            radius: radius * scaleH
          }
        }
      });
      return cIdx;
    }

    const bodyColliderIds = [];
    const headCol = addSphereCollider('head', [0, 0.06, 0], 0.11);
    if (headCol >= 0) bodyColliderIds.push(headCol);
    const chestCol = addSphereCollider(mappedBones.chest ? 'chest' : 'spine', [0, 0.04, 0], 0.14);
    if (chestCol >= 0) bodyColliderIds.push(chestCol);
    const hipsCol = addSphereCollider('hips', [0, 0, 0], 0.13);
    if (hipsCol >= 0) bodyColliderIds.push(hipsCol);

    if (bodyColliderIds.length > 0) {
      colliderGroups.push({ name: 'BodyColliders', colliders: bodyColliderIds });
    }

    const worldPosByObj = new Map();
    for (let i = 0; i < boneEntries.length; i++) {
      worldPosByObj.set(boneEntries[i].obj, boneEntries[i].worldPos);
    }

    const springs = [];
    let totalJoints = 0;
    const MAX_TOTAL_JOINTS = 92;

    function buildBranchChains(startObj, tuning) {
      const stack = [[startObj]];
      const chains = [];
      while (stack.length > 0) {
        const path = stack.pop();
        const tip = path[path.length - 1];
        const kids = (childBonesMap.get(tip) || []).filter(function (k) {
          return !forbidden.has(k) && !SPRING_EXCLUDE_RE.test(k.name || '');
        });
        if (kids.length === 0 || path.length >= 10) {
          chains.push(path);
        } else if (kids.length === 1) {
          stack.push(path.concat([kids[0]]));
        } else {
          for (let c = 0; c < kids.length; c++) {
            if (path.length === 1 && /headphys/i.test(tip.name || '')) {
              stack.push([kids[c]]);
            } else {
              stack.push(path.concat([kids[c]]));
            }
          }
        }
      }

      for (let c = 0; c < chains.length; c++) {
        if (totalJoints >= MAX_TOTAL_JOINTS) break;
        const chain = chains[c];
        const jointNodes = [];

        for (let j = 0; j < chain.length; j++) {
          const nIdx = boneIndexByObj.get(chain[j]);
          if (nIdx !== undefined) jointNodes.push(nIdx);
        }

        if (jointNodes.length === 1) {
          const leafObj = chain[0];
          const leafNodeIdx = jointNodes[0];
          const leafWp = worldPosByObj.get(leafObj);
          const parentWp = leafObj.parent ? worldPosByObj.get(leafObj.parent) : null;
          let dx = 0,
            dy = -0.06 * scaleH,
            dz = -0.02 * scaleH;
          if (leafWp && parentWp) {
            const vx = leafWp.x - parentWp.x;
            const vy = leafWp.y - parentWp.y;
            const vz = leafWp.z - parentWp.z;
            const vLen = Math.hypot(vx, vy, vz);
            if (vLen > 0.005) {
              const tipLen = 0.06 * scaleH;
              dx = (vx / vLen) * tipLen;
              dy = (vy / vLen) * tipLen;
              dz = (vz / vLen) * tipLen;
            }
          }
          const tipIdx = gltfNodes.length;
          gltfNodes.push({
            name: (leafObj.name || 'Spring') + '_Tip',
            translation: [dx, dy, dz]
          });
          if (!gltfNodes[leafNodeIdx].children) gltfNodes[leafNodeIdx].children = [];
          gltfNodes[leafNodeIdx].children.push(tipIdx);
          jointNodes.push(tipIdx);
        }

        if (jointNodes.length < 2) continue;
        if (totalJoints + jointNodes.length > MAX_TOTAL_JOINTS) {
          const allow = MAX_TOTAL_JOINTS - totalJoints;
          if (allow < 2) break;
          jointNodes.length = allow;
        }

        const isTail = /tail|shippo/i.test(chain[0].name || '');
        const isEar = /ear|mimi/i.test(chain[0].name || '');
        const joints = jointNodes.map(function (nIdx, idx) {
          const t = jointNodes.length > 1 ? idx / (jointNodes.length - 1) : 0;
          return {
            node: nIdx,
            hitRadius: tuning.radius,
            stiffness: Number((tuning.stiffness * (isEar ? 1.25 : isTail ? 0.85 : 1.0) * (1 - t * 0.35)).toFixed(3)),
            gravityPower: isEar ? 0.02 : isTail ? 0.05 : 0.12,
            gravityDir: [0, -1, 0],
            dragForce: Number(clamp(tuning.dragForce, 0.25, 0.8).toFixed(3))
          };
        });

        springs.push({
          name: chain[0].name || 'Spring_' + springs.length,
          joints,
          colliderGroups: colliderGroups.length > 0 ? [0] : []
        });
        totalJoints += joints.length;
      }
    }

    for (let i = 0; i < candidateRoots.length; i++) {
      const rObj = candidateRoots[i];
      const pb = physByName.get(normalizeLookupKey(rObj.name));
      const tuning = pb
        ? {
            stiffness: clamp(pb.pull * 2.6, 0.35, 1.8),
            dragForce: clamp(1 - pb.spring * 0.7, 0.25, 0.8),
            radius: clamp(pb.radius, 0.015, 0.06)
          }
        : {
            stiffness: defaultStiffness,
            dragForce: defaultDrag,
            radius: defaultRadius
          };
      buildBranchChains(rObj, tuning);
    }

    if (springs.length === 0) {
      return { ext: null, springCount: 0, jointCount: 0 };
    }

    const ext = {
      specVersion: '1.0',
      springs
    };
    if (colliders.length > 0) {
      ext.colliders = colliders;
      ext.colliderGroups = colliderGroups;
    }

    return {
      ext,
      springCount: springs.length,
      jointCount: totalJoints
    };
  }

  function computeVec3MinMax(arr) {
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i],
        y = arr[i + 1],
        z = arr[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }

  function buildGlbBinary(gltfJson, chunks, totalByteLength) {
    const binBuf = new Uint8Array(totalByteLength);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      binBuf.set(chunks[i], offset);
      offset += chunks[i].byteLength;
      const pad = (4 - (offset % 4)) % 4;
      offset += pad;
    }

    const jsonBytes = new TextEncoder().encode(JSON.stringify(gltfJson));
    const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
    const jsonChunkLen = jsonBytes.byteLength + jsonPad;
    const binPad = (4 - (binBuf.byteLength % 4)) % 4;
    const binChunkLen = binBuf.byteLength + binPad;
    const totalLen = 12 + 8 + jsonChunkLen + 8 + binChunkLen;

    const out = new Uint8Array(totalLen);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, totalLen, true);

    dv.setUint32(12, jsonChunkLen, true);
    dv.setUint32(16, 0x4e4f534a, true);
    out.set(jsonBytes, 20);
    for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20;

    const binHeaderOff = 20 + jsonChunkLen;
    dv.setUint32(binHeaderOff, binChunkLen, true);
    dv.setUint32(binHeaderOff + 4, 0x004e4942, true);
    out.set(binBuf, binHeaderOff + 8);
    return out;
  }

  function validateExportedVrm(gltfJson, byteLength, imagesMeta, statsExtra) {
    const errors = [];
    const warnings = [];
    const vrm = gltfJson.extensions && gltfJson.extensions.VRMC_vrm;
    if (!vrm) errors.push('Missing VRMC_vrm extension.');
    const humanBones = vrm && vrm.humanoid && vrm.humanoid.humanBones ? vrm.humanoid.humanBones : {};
    const mappedKeys = Object.keys(humanBones);
    const requiredMapped = REQUIRED_HUMANOID_BONES.filter(function (k) {
      return k in humanBones;
    });
    if (requiredMapped.length < REQUIRED_HUMANOID_BONES.length) {
      const missing = REQUIRED_HUMANOID_BONES.filter(function (k) {
        return !(k in humanBones);
      });
      errors.push('Missing required humanoid bones: ' + missing.join(', '));
    }

    let maxTexDim = 0;
    for (let i = 0; i < imagesMeta.length; i++) {
      maxTexDim = Math.max(maxTexDim, imagesMeta[i].width, imagesMeta[i].height);
    }

    if (statsExtra.triangles > 70000) {
      warnings.push(
        'High triangle count (' + statsExtra.triangles.toLocaleString() + ' tris); Quest headsets prefer < 32,000 tris.'
      );
    }

    return {
      vrm1Valid: errors.length === 0,
      sharingReady: errors.length === 0,
      byteLength,
      triangles: statsExtra.triangles,
      vertices: statsExtra.vertices,
      meshes: gltfJson.meshes.length,
      materials: gltfJson.materials.length,
      textures: imagesMeta.length,
      maxTextureDimension: maxTexDim,
      mappedBoneCount: mappedKeys.length,
      requiredBoneCount: requiredMapped.length,
      requiredTotal: REQUIRED_HUMANOID_BONES.length,
      expressionPresets: statsExtra.presetNames,
      expressionCount: statsExtra.presetCount + statsExtra.customCount,
      springCount: statsExtra.springCount,
      springJointCount: statsExtra.springJointCount,
      heightMeters: Number(statsExtra.heightMeters.toFixed(3)),
      minY: Number(statsExtra.minY.toFixed(4)),
      facing: '+Z',
      errors,
      warnings
    };
  }

  async function convertBundleToVrm(bundle, options, onProgress) {
    const progress = typeof onProgress === 'function' ? onProgress : function () {};
    const opts = options || {};

    progress('Loading 3D conversion engine...');
    const deps = await loadThreeDeps();
    const THREE = deps.THREE;

    const isGltfInput =
      bundle.kind === 'gltf' || (bundle.fbxFiles.length === 0 && bundle.glbFiles && bundle.glbFiles.length > 0);
    let selectedEntry;
    if (isGltfInput) {
      selectedEntry = bundle.glbFiles[0];
    } else {
      const fbxIndex =
        Number.isInteger(opts.fbxIndex) && opts.fbxIndex >= 0 && opts.fbxIndex < bundle.fbxFiles.length
          ? opts.fbxIndex
          : 0;
      selectedEntry = bundle.fbxFiles[fbxIndex];
    }
    if (!selectedEntry || !selectedEntry.assetBytes) {
      throw new Error('No convertible FBX, GLB, or VRM model found in the selected package.');
    }

    progress('Analyzing Unity metadata & materials...');
    const unityCtx =
      root.AWVrmUnity && !isGltfInput ? root.AWVrmUnity.analyzeUnityPackage(bundle, selectedEntry) : null;

    const manager = new THREE.LoadingManager();
    manager.setURLModifier(function (url) {
      if (!url || url.startsWith('blob:') || url.startsWith('data:')) return url;
      return TINY_WHITE_PNG;
    });

    let loadedScene = null;
    let existingVrmMap = null;
    let existingVrmExpressions = null;
    const rawBuf = selectedEntry.assetBytes.buffer.slice(
      selectedEntry.assetBytes.byteOffset,
      selectedEntry.assetBytes.byteOffset + selectedEntry.assetBytes.byteLength
    );

    if (isGltfInput) {
      progress('Parsing glTF / VRM source...');
      const gltfLoader = new deps.GLTFLoader(manager);
      const gltf = await new Promise(function (resolve, reject) {
        gltfLoader.parse(rawBuf, '', resolve, reject);
      });
      loadedScene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
      const json = gltf.parser && gltf.parser.json;
      const VRM0_THUMB_REMAP = {
        leftThumbProximal: 'leftThumbMetacarpal',
        leftThumbIntermediate: 'leftThumbProximal',
        rightThumbProximal: 'rightThumbMetacarpal',
        rightThumbIntermediate: 'rightThumbProximal'
      };
      const VRM0_EXPR_REMAP = {
        a: 'aa',
        i: 'ih',
        u: 'ou',
        e: 'ee',
        o: 'oh',
        blink: 'blink',
        blink_l: 'blinkLeft',
        blink_r: 'blinkRight',
        joy: 'happy',
        angry: 'angry',
        sorrow: 'sad',
        fun: 'relaxed',
        neutral: 'neutral'
      };
      async function getGltfNodeObj(nIdx) {
        if (!Number.isInteger(nIdx)) return null;
        if (gltf.parser && typeof gltf.parser.getDependency === 'function') {
          try {
            const dep = await gltf.parser.getDependency('node', nIdx);
            if (dep) return dep;
          } catch (_e) {
            return null;
          }
        }
        const targetName = json && json.nodes && json.nodes[nIdx] ? json.nodes[nIdx].name : null;
        return targetName ? loadedScene.getObjectByName(targetName) : null;
      }
      if (
        json &&
        json.extensions &&
        json.extensions.VRMC_vrm &&
        json.extensions.VRMC_vrm.humanoid &&
        json.extensions.VRMC_vrm.humanoid.humanBones
      ) {
        existingVrmMap = {};
        const hb = json.extensions.VRMC_vrm.humanoid.humanBones;
        const keys = Object.keys(hb);
        for (let i = 0; i < keys.length; i++) {
          const nIdx = hb[keys[i]] && hb[keys[i]].node;
          const found = await getGltfNodeObj(nIdx);
          if (found) existingVrmMap[keys[i]] = found;
        }
      } else if (
        json &&
        json.extensions &&
        json.extensions.VRM &&
        json.extensions.VRM.humanoid &&
        Array.isArray(json.extensions.VRM.humanoid.humanBones)
      ) {
        existingVrmMap = {};
        const hbList = json.extensions.VRM.humanoid.humanBones;
        for (let i = 0; i < hbList.length; i++) {
          const item = hbList[i];
          if (!item || typeof item.bone !== 'string' || !Number.isInteger(item.node)) continue;
          const mappedKey = VRM0_THUMB_REMAP[item.bone] || item.bone;
          if (!ALL_BONE_SET.has(mappedKey)) continue;
          const found = await getGltfNodeObj(item.node);
          if (found) existingVrmMap[mappedKey] = found;
        }
      }
      if (
        json &&
        json.extensions &&
        json.extensions.VRMC_vrm &&
        json.extensions.VRMC_vrm.expressions &&
        json.extensions.VRMC_vrm.expressions.preset
      ) {
        existingVrmExpressions = {};
        const presets = json.extensions.VRMC_vrm.expressions.preset;
        const pKeys = Object.keys(presets);
        for (let i = 0; i < pKeys.length; i++) {
          const pk = pKeys[i];
          const pDef = presets[pk];
          if (!pDef || !Array.isArray(pDef.morphTargetBinds)) continue;
          const binds = [];
          for (let b = 0; b < pDef.morphTargetBinds.length; b++) {
            const bind = pDef.morphTargetBinds[b];
            const obj = await getGltfNodeObj(bind.node);
            if (!obj || !Number.isInteger(bind.index)) continue;
            binds.push({ obj, targetIndex: bind.index, weight: clamp(Number(bind.weight) || 1, 0, 1) });
          }
          if (binds.length > 0) existingVrmExpressions[pk] = binds;
        }
      } else if (
        json &&
        json.extensions &&
        json.extensions.VRM &&
        json.extensions.VRM.blendShapeMaster &&
        Array.isArray(json.extensions.VRM.blendShapeMaster.blendShapeGroups)
      ) {
        existingVrmExpressions = {};
        const groups = json.extensions.VRM.blendShapeMaster.blendShapeGroups;
        const meshNodesByMeshIdx = new Map();
        if (Array.isArray(json.nodes)) {
          for (let ni = 0; ni < json.nodes.length; ni++) {
            if (Number.isInteger(json.nodes[ni].mesh)) {
              const mIdx = json.nodes[ni].mesh;
              const obj = await getGltfNodeObj(ni);
              if (obj) {
                if (!meshNodesByMeshIdx.has(mIdx)) meshNodesByMeshIdx.set(mIdx, []);
                meshNodesByMeshIdx.get(mIdx).push(obj);
              }
            }
          }
        }
        for (let g = 0; g < groups.length; g++) {
          const grp = groups[g];
          if (!grp || !Array.isArray(grp.binds) || grp.binds.length === 0) continue;
          const rawPreset = String(grp.presetName || grp.name || '').toLowerCase();
          const preset = VRM0_EXPR_REMAP[rawPreset] || matchExpressionPreset(grp.presetName || grp.name);
          if (!preset) continue;
          if (!existingVrmExpressions[preset]) existingVrmExpressions[preset] = [];
          for (let b = 0; b < grp.binds.length; b++) {
            const bind = grp.binds[b];
            if (!Number.isInteger(bind.mesh) || !Number.isInteger(bind.index)) continue;
            const objs = meshNodesByMeshIdx.get(bind.mesh) || [];
            const w = clamp((bind.weight === undefined ? 100 : Number(bind.weight)) / 100, 0, 1);
            if (w <= 0) continue;
            for (let oi = 0; oi < objs.length; oi++) {
              existingVrmExpressions[preset].push({ obj: objs[oi], targetIndex: bind.index, weight: w });
            }
          }
        }
      }
    } else {
      progress('Parsing FBX geometry & skeleton...');
      const fbxLoader = new deps.FBXLoader(manager);
      loadedScene = fbxLoader.parse(rawBuf, '');
    }

    const sceneRoot = new THREE.Group();
    sceneRoot.name = 'AvatarImportRoot';
    sceneRoot.add(loadedScene);

    const stripList = [];
    loadedScene.traverse(function (obj) {
      if (obj.isLight || obj.isCamera) stripList.push(obj);
    });
    for (let i = 0; i < stripList.length; i++) {
      if (stripList[i].parent) stripList[i].parent.remove(stripList[i]);
    }

    sceneRoot.updateMatrixWorld(true);

    const meshRecords = [];
    loadedScene.traverse(function (obj) {
      if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes || !obj.geometry.attributes.position) return;
      if (obj.geometry.attributes.position.count === 0) return;
      const isSkinned = Boolean(
        obj.isSkinnedMesh && obj.skeleton && obj.skeleton.bones && obj.skeleton.bones.length > 0
      );
      if (isSkinned) {
        meshRecords.push({
          mesh: obj,
          isSkinned: true,
          bones: obj.skeleton.bones.slice(),
          origBindMatrix: obj.bindMatrix.clone(),
          origBoneInverses: obj.skeleton.boneInverses.map(function (m) {
            return m.clone();
          })
        });
      } else {
        meshRecords.push({
          mesh: obj,
          isSkinned: false,
          bones: []
        });
      }
    });

    if (meshRecords.length === 0) {
      throw new Error('No renderable meshes found inside ' + selectedEntry.pathname);
    }

    deduplicateClonedFbxBones(sceneRoot, meshRecords);

    progress('Mapping VRM 1.0 humanoid bones...');
    const rigInfo = resolveHumanoidMapping(sceneRoot, unityCtx, opts.boneOverrides, existingVrmMap);
    const mappedBones = rigInfo.mapped;

    const initialBounds = computeSkinnedRestBounds(THREE, sceneRoot, meshRecords);
    let scaleFactor = 1;
    while (initialBounds.height * scaleFactor > 4.0) {
      scaleFactor *= 0.1;
    }
    while (initialBounds.height * scaleFactor < 0.45) {
      scaleFactor *= 10;
    }
    if (scaleFactor !== 1) {
      sceneRoot.scale.setScalar(scaleFactor);
      sceneRoot.updateMatrixWorld(true);
    }

    let facingYaw = 0;
    const leftRef = mappedBones.leftUpperArm || mappedBones.leftUpperLeg || mappedBones.leftEye;
    const rightRef = mappedBones.rightUpperArm || mappedBones.rightUpperLeg || mappedBones.rightEye;
    if (leftRef && rightRef) {
      const lp = new THREE.Vector3();
      const rp = new THREE.Vector3();
      leftRef.getWorldPosition(lp);
      rightRef.getWorldPosition(rp);
      const dx = lp.x - rp.x;
      const dz = lp.z - rp.z;
      if (Math.hypot(dx, dz) > 0.02) {
        facingYaw = Math.atan2(dz, dx);
        if (Math.abs(facingYaw) > 0.01) {
          sceneRoot.rotation.y += facingYaw;
          sceneRoot.updateMatrixWorld(true);
        }
      }
    }

    if (opts.enforceTPose !== false) {
      progress('Normalizing rest pose to VRM 1.0 T-Pose...');
      enforceArmTPose(THREE, sceneRoot, mappedBones);
    }

    const postBounds = computeSkinnedRestBounds(THREE, sceneRoot, meshRecords);
    let centerX = (postBounds.min.x + postBounds.max.x) * 0.5;
    let centerZ = 0;
    if (mappedBones.hips) {
      const hp = new THREE.Vector3();
      mappedBones.hips.getWorldPosition(hp);
      centerX = hp.x;
      if (Math.abs(hp.z) > 0.25) centerZ = hp.z;
    }
    const shiftVec = new THREE.Vector3(-centerX, -postBounds.min.y, -centerZ);

    const allExportBonesSet = new Set();
    for (let r = 0; r < meshRecords.length; r++) {
      if (meshRecords[r].isSkinned) {
        for (let b = 0; b < meshRecords[r].bones.length; b++) {
          allExportBonesSet.add(meshRecords[r].bones[b]);
        }
      }
    }
    const mappedKeys = Object.keys(mappedBones);
    for (let i = 0; i < mappedKeys.length; i++) {
      allExportBonesSet.add(mappedBones[mappedKeys[i]]);
    }
    for (let i = 0; i < rigInfo.bones.length; i++) {
      allExportBonesSet.add(rigInfo.bones[i]);
    }

    const extraAncestors = [];
    allExportBonesSet.forEach(function (b) {
      let p = b.parent;
      while (p && p !== sceneRoot && p !== loadedScene) {
        if (!allExportBonesSet.has(p)) extraAncestors.push(p);
        p = p.parent;
      }
    });
    for (let i = 0; i < extraAncestors.length; i++) {
      allExportBonesSet.add(extraAncestors[i]);
    }

    const orderedBones = [];
    sceneRoot.traverse(function (obj) {
      if (allExportBonesSet.has(obj)) orderedBones.push(obj);
    });

    const boneEntries = orderedBones.map(function (obj) {
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      wp.add(shiftVec);
      return {
        obj,
        parentObj: obj.parent && allExportBonesSet.has(obj.parent) ? obj.parent : null,
        worldPos: wp
      };
    });

    const boneEntryByObj = new Map();
    for (let i = 0; i < boneEntries.length; i++) {
      boneEntryByObj.set(boneEntries[i].obj, boneEntries[i]);
    }

    for (let r = 0; r < meshRecords.length; r++) {
      const rec = meshRecords[r];
      if (!rec.isSkinned) {
        let p = rec.mesh.parent;
        while (p && p !== sceneRoot) {
          if (allExportBonesSet.has(p)) {
            rec.parentBone = p;
            break;
          }
          p = p.parent;
        }
      }
    }

    progress('Baking mesh geometry & morph targets...');
    const flipUvY = !isGltfInput;
    const bakedMeshes = [];
    let actualMinY = Infinity;
    let actualMaxY = -Infinity;

    for (let r = 0; r < meshRecords.length; r++) {
      const rec = meshRecords[r];
      const pEntry = rec.parentBone ? boneEntryByObj.get(rec.parentBone) : null;
      const baked = compactDuplicateVertices(
        bakeMeshGeometry(THREE, rec, shiftVec, flipUvY, pEntry ? pEntry.worldPos : null)
      );
      if (baked.primitives.length === 0) continue;
      baked.sourceMesh = rec.mesh;
      const pos = baked.positions;
      const pyOff = pEntry ? pEntry.worldPos.y : 0;
      for (let i = 1; i < pos.length; i += 3) {
        const y = pos[i] + pyOff;
        if (y < actualMinY) actualMinY = y;
        if (y > actualMaxY) actualMaxY = y;
      }
      bakedMeshes.push(baked);
    }

    if (Number.isFinite(actualMinY) && Math.abs(actualMinY) > 1e-4) {
      for (let m = 0; m < bakedMeshes.length; m++) {
        if (bakedMeshes[m].parentBone) continue;
        const pos = bakedMeshes[m].positions;
        for (let i = 1; i < pos.length; i += 3) pos[i] -= actualMinY;
      }
      for (let b = 0; b < boneEntries.length; b++) {
        boneEntries[b].worldPos.y -= actualMinY;
      }
      shiftVec.y -= actualMinY;
      actualMaxY -= actualMinY;
      actualMinY = 0;
    }

    const avatarHeight = Number.isFinite(actualMaxY) ? Math.max(0.1, actualMaxY - actualMinY) : postBounds.height;

    progress('Decoding & compressing textures...');
    const texEncoder = root.AWVrmTextures.createTextureEncoder({
      maxTextureSize: opts.maxTextureSize || 1024,
      textureFormat: opts.textureFormat || 'auto'
    });
    const matPack = await buildGltfMaterials(bakedMeshes, unityCtx, texEncoder, opts);

    progress('Assembling VRM 1.0 skeleton & extensions...');
    const gltfNodes = [];
    const rootChildren = [];
    const boneIndexByObj = new Map();

    for (let i = 0; i < boneEntries.length; i++) {
      boneIndexByObj.set(boneEntries[i].obj, i);
      gltfNodes.push({
        name: boneEntries[i].obj.name || 'Bone_' + i,
        translation: [0, 0, 0]
      });
    }

    for (let i = 0; i < boneEntries.length; i++) {
      const be = boneEntries[i];
      if (be.parentObj && boneIndexByObj.has(be.parentObj)) {
        const pIdx = boneIndexByObj.get(be.parentObj);
        const pWp = boneEntries[pIdx].worldPos;
        gltfNodes[i].translation = [be.worldPos.x - pWp.x, be.worldPos.y - pWp.y, be.worldPos.z - pWp.z];
        if (!gltfNodes[pIdx].children) gltfNodes[pIdx].children = [];
        gltfNodes[pIdx].children.push(i);
      } else {
        gltfNodes[i].translation = [be.worldPos.x, be.worldPos.y, be.worldPos.z];
        rootChildren.push(i);
      }
    }

    const meshNodeIndices = [];
    const gltfSkins = [];
    const skinIbmArrays = [];

    for (let m = 0; m < bakedMeshes.length; m++) {
      const bm = bakedMeshes[m];
      const nodeIdx = gltfNodes.length;
      const nodeObj = {
        name: bm.name,
        mesh: m
      };

      if (bm.isSkinned) {
        const joints = [];
        const ibm = new Float32Array(bm.bones.length * 16);
        for (let b = 0; b < bm.bones.length; b++) {
          const bObj = bm.bones[b];
          const jIdx = boneIndexByObj.get(bObj);
          joints.push(jIdx !== undefined ? jIdx : 0);
          const wp = boneEntryByObj.has(bObj) ? boneEntryByObj.get(bObj).worldPos : new THREE.Vector3();
          const o = b * 16;
          ibm[o] = 1;
          ibm[o + 5] = 1;
          ibm[o + 10] = 1;
          ibm[o + 12] = -wp.x;
          ibm[o + 13] = -wp.y;
          ibm[o + 14] = -wp.z;
          ibm[o + 15] = 1;
        }
        const skinIdx = gltfSkins.length;
        gltfSkins.push({
          joints,
          inverseBindMatrices: -1
        });
        skinIbmArrays.push(ibm);
        nodeObj.skin = skinIdx;
        rootChildren.push(nodeIdx);
      } else if (bm.parentBone && boneIndexByObj.has(bm.parentBone)) {
        const pIdx = boneIndexByObj.get(bm.parentBone);
        if (!gltfNodes[pIdx].children) gltfNodes[pIdx].children = [];
        gltfNodes[pIdx].children.push(nodeIdx);
      } else {
        rootChildren.push(nodeIdx);
      }

      gltfNodes.push(nodeObj);
      meshNodeIndices.push(nodeIdx);
    }

    const exprPack = buildExpressionsAndCompactMorphs(
      bakedMeshes,
      meshNodeIndices,
      unityCtx,
      opts,
      existingVrmExpressions
    );
    const springPack = buildSpringBonesExtension(
      gltfNodes,
      boneEntries,
      boneIndexByObj,
      mappedBones,
      unityCtx,
      avatarHeight,
      opts
    );

    const chunks = [];
    let byteOffset = 0;
    const bufferViews = [];
    const accessors = [];

    function pushBytes(u8, target) {
      const aligned = (byteOffset + 3) & ~3;
      const bvIdx = bufferViews.length;
      const bv = {
        buffer: 0,
        byteOffset: aligned,
        byteLength: u8.byteLength
      };
      if (target) bv.target = target;
      bufferViews.push(bv);
      chunks.push(u8);
      byteOffset = aligned + u8.byteLength;
      const pad = (4 - (byteOffset % 4)) % 4;
      byteOffset += pad;
      return bvIdx;
    }

    function pushAccessor(typedArray, componentType, type, target, computeBounds) {
      const u8 = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
      const bvIdx = pushBytes(u8, target);
      const compCount = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : type === 'VEC3' ? 3 : type === 'VEC4' ? 4 : 16;
      const acc = {
        bufferView: bvIdx,
        componentType,
        count: Math.floor(typedArray.length / compCount),
        type
      };
      if (computeBounds && type === 'VEC3') {
        const mm = computeVec3MinMax(typedArray);
        acc.min = mm.min;
        acc.max = mm.max;
      }
      const accIdx = accessors.length;
      accessors.push(acc);
      return accIdx;
    }

    for (let s = 0; s < gltfSkins.length; s++) {
      gltfSkins[s].inverseBindMatrices = pushAccessor(skinIbmArrays[s], 5126, 'MAT4', 0, false);
    }

    const gltfMeshes = [];
    let totalTriangles = 0;
    let totalVertices = 0;

    for (let m = 0; m < bakedMeshes.length; m++) {
      const bm = bakedMeshes[m];
      totalVertices += Math.floor(bm.positions.length / 3);

      const posAcc = pushAccessor(bm.positions, 5126, 'VEC3', 34962, true);
      const normAcc = pushAccessor(bm.normals, 5126, 'VEC3', 34962, false);
      const uvAcc = bm.uvs ? pushAccessor(bm.uvs, 5126, 'VEC2', 34962, false) : null;
      const jointsAcc = bm.joints ? pushAccessor(bm.joints, 5123, 'VEC4', 34962, false) : null;
      const weightsAcc = bm.weights ? pushAccessor(bm.weights, 5126, 'VEC4', 34962, false) : null;

      const targetAccessors = [];
      for (let t = 0; t < bm.morphDeltas.length; t++) {
        const tAcc = pushAccessor(bm.morphDeltas[t], 5126, 'VEC3', 34962, true);
        targetAccessors.push({ POSITION: tAcc });
      }

      const primitives = [];
      for (let p = 0; p < bm.primitives.length; p++) {
        const pr = bm.primitives[p];
        totalTriangles += Math.floor(pr.indices.length / 3);
        const compType = pr.indices instanceof Uint32Array ? 5125 : 5123;
        const idxAcc = pushAccessor(pr.indices, compType, 'SCALAR', 34963, false);
        const attrs = {
          POSITION: posAcc,
          NORMAL: normAcc
        };
        if (uvAcc !== null) attrs.TEXCOORD_0 = uvAcc;
        if (jointsAcc !== null && weightsAcc !== null) {
          attrs.JOINTS_0 = jointsAcc;
          attrs.WEIGHTS_0 = weightsAcc;
        }
        const primObj = {
          attributes: attrs,
          indices: idxAcc,
          material: Number.isInteger(pr.gltfMaterialIndex) ? pr.gltfMaterialIndex : 0
        };
        if (targetAccessors.length > 0) {
          primObj.targets = targetAccessors;
        }
        primitives.push(primObj);
      }

      const meshObj = {
        name: bm.name,
        primitives
      };
      if (bm.morphNames.length > 0) {
        meshObj.weights = bm.morphNames.map(function () {
          return 0;
        });
        meshObj.extras = { targetNames: bm.morphNames };
      }
      gltfMeshes.push(meshObj);
    }

    const encodedImages = texEncoder.getImages();
    const gltfImages = [];
    for (let i = 0; i < encodedImages.length; i++) {
      const img = encodedImages[i];
      const bvIdx = pushBytes(img.bytes, 0);
      gltfImages.push({
        bufferView: bvIdx,
        mimeType: img.mimeType
      });
    }

    const humanBonesJson = {};
    for (let i = 0; i < ALL_HUMANOID_BONES.length; i++) {
      const bk = ALL_HUMANOID_BONES[i];
      const bObj = mappedBones[bk];
      if (bObj && boneIndexByObj.has(bObj)) {
        humanBonesJson[bk] = { node: boneIndexByObj.get(bObj) };
      }
    }

    let lookAtOffset = [0, 0.08 * clamp(avatarHeight / 1.6, 0.5, 1.4), 0.06 * clamp(avatarHeight / 1.6, 0.5, 1.4)];
    const headEntry = mappedBones.head ? boneEntryByObj.get(mappedBones.head) : null;
    if (headEntry) {
      if (unityCtx && unityCtx.viewPosition) {
        const vp = new THREE.Vector3(
          unityCtx.viewPosition.x * scaleFactor,
          unityCtx.viewPosition.y * scaleFactor,
          unityCtx.viewPosition.z * scaleFactor
        );
        if (Math.abs(facingYaw) > 0.01) {
          vp.applyAxisAngle(new THREE.Vector3(0, 1, 0), facingYaw);
        }
        vp.add(shiftVec);
        const dx = vp.x - headEntry.worldPos.x;
        const dy = vp.y - headEntry.worldPos.y;
        const dz = vp.z - headEntry.worldPos.z;
        if (Math.abs(dx) < 0.25 && dy > -0.2 && dy < 0.45 && Math.abs(dz) < 0.4) {
          lookAtOffset = [Number(dx.toFixed(4)), Number(dy.toFixed(4)), Number(Math.abs(dz).toFixed(4))];
        }
      } else if (mappedBones.leftEye && mappedBones.rightEye) {
        const le = boneEntryByObj.get(mappedBones.leftEye);
        const re = boneEntryByObj.get(mappedBones.rightEye);
        if (le && re) {
          lookAtOffset = [
            Number(((le.worldPos.x + re.worldPos.x) * 0.5 - headEntry.worldPos.x).toFixed(4)),
            Number(((le.worldPos.y + re.worldPos.y) * 0.5 - headEntry.worldPos.y).toFixed(4)),
            Number(((le.worldPos.z + re.worldPos.z) * 0.5 - headEntry.worldPos.z).toFixed(4))
          ];
        }
      }
    }

    const lookAtType = mappedBones.leftEye && mappedBones.rightEye ? 'bone' : 'expression';
    const lookAtOutScale = lookAtType === 'bone' ? 10 : 1;

    const cleanTitle =
      (opts.title || '').trim() ||
      (root.AWVrmUnpack ? root.AWVrmUnpack.getBaseNameNoExt(selectedEntry.pathname) : 'Converted Avatar');
    const cleanAuthor = (opts.author || '').trim() || 'VRChat Creator';

    const vrmcVrm = {
      specVersion: '1.0',
      meta: {
        name: cleanTitle,
        version: '1.0',
        authors: [cleanAuthor],
        licenseUrl: 'https://vrm.dev/licenses/1.0/',
        avatarPermission: 'onlyAuthor',
        allowExcessivelyViolentUsage: false,
        allowExcessivelySexualUsage: false,
        commercialUsage: 'personalNonProfit',
        allowPoliticalOrReligiousUsage: false,
        allowAntisocialOrHateUsage: false,
        creditNotation: 'required',
        allowRedistribution: false,
        modification: 'prohibited'
      },
      humanoid: {
        humanBones: humanBonesJson
      },
      firstPerson: {
        meshAnnotations: meshNodeIndices.map(function (nIdx) {
          return { node: nIdx, type: 'auto' };
        })
      },
      lookAt: {
        offsetFromHeadBone: lookAtOffset,
        type: lookAtType,
        rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: lookAtOutScale },
        rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: lookAtOutScale },
        rangeMapVerticalDown: { inputMaxValue: 90, outputScale: lookAtOutScale },
        rangeMapVerticalUp: { inputMaxValue: 90, outputScale: lookAtOutScale }
      }
    };
    if (exprPack.expressions) {
      vrmcVrm.expressions = exprPack.expressions;
    }

    const extensionsUsed = ['VRMC_vrm'];
    const extensions = { VRMC_vrm: vrmcVrm };

    if (matPack.usesMToon) {
      extensionsUsed.push('VRMC_materials_mtoon');
    }
    if (springPack.ext) {
      extensionsUsed.push('VRMC_springBone');
      extensions.VRMC_springBone = springPack.ext;
    }
    const extensionsRequired = [];
    if (texEncoder.usesWebp()) {
      extensionsUsed.push('EXT_texture_webp');
      extensionsRequired.push('EXT_texture_webp');
    }

    const gltfJson = {
      asset: {
        version: '2.0',
        generator: 'A-Worlds VRChat-to-VRM Studio 1.0'
      },
      scene: 0,
      scenes: [{ name: cleanTitle, nodes: rootChildren }],
      nodes: gltfNodes,
      meshes: gltfMeshes,
      materials: matPack.materials,
      accessors,
      bufferViews,
      buffers: [{ byteLength: byteOffset }],
      extensionsUsed,
      extensions
    };
    if (extensionsRequired.length > 0) gltfJson.extensionsRequired = extensionsRequired;
    if (gltfSkins.length > 0) gltfJson.skins = gltfSkins;
    if (gltfImages.length > 0) gltfJson.images = gltfImages;
    if (matPack.textures.length > 0) gltfJson.textures = matPack.textures;
    if (matPack.samplers.length > 0) gltfJson.samplers = matPack.samplers;

    progress('Writing VRM 1.0 binary...');
    const vrmBytes = buildGlbBinary(gltfJson, chunks, byteOffset);

    const report = validateExportedVrm(gltfJson, vrmBytes.byteLength, encodedImages, {
      triangles: totalTriangles,
      vertices: totalVertices,
      presetNames: exprPack.presetNames,
      presetCount: exprPack.presetCount,
      customCount: exprPack.customCount,
      springCount: springPack.springCount,
      springJointCount: springPack.jointCount,
      heightMeters: avatarHeight,
      minY: actualMinY,
      usesWebp: texEncoder.usesWebp()
    });

    const mappedBoneNames = {};
    for (let i = 0; i < ALL_HUMANOID_BONES.length; i++) {
      const bk = ALL_HUMANOID_BONES[i];
      if (mappedBones[bk]) mappedBoneNames[bk] = mappedBones[bk].name;
    }

    const allBoneNames = orderedBones
      .map(function (b) {
        return b.name;
      })
      .filter(Boolean);

    return {
      bytes: vrmBytes,
      title: cleanTitle,
      author: cleanAuthor,
      filename:
        cleanTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') + '.vrm',
      selectedModelPath: selectedEntry.pathname,
      report,
      mappedBoneNames,
      allBoneNames
    };
  }

  root.AWVrmRig = {
    REQUIRED_HUMANOID_BONES,
    ALL_HUMANOID_BONES,
    HUMANOID_BONE_PARENTS,
    matchHumanoidBoneName,
    convertBundleToVrm
  };
})(window);
