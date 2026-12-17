(function (root, factory) {
  'use strict';
  const api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : (typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null)
  );
  if (root && typeof root === 'object') {
    root.AWorldsAvatar = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (AFRAME, THREE_GLOBAL) {
  'use strict';

  const THIRD_PERSON_LAYER_DEFAULT = 10;
  const FIRST_PERSON_ONLY_LAYER_DEFAULT = 11;
  const mirrors = {};
  const springBones = {};
  let mirrorRenderingActive = false;

  function isMirrorRendering() {
    return mirrorRenderingActive;
  }

  function setMirrorRendering(active) {
    mirrorRenderingActive = !!active;
  }

  const FINGER_BONES = [
    'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal',
    'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
    'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal',
    'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
    'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
    'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal',
    'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal',
    'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal',
    'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal',
    'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal'
  ];

  const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'little'];

  const FINGER_CHAIN_DEFS = {
    thumb: [
      { suffix: 'ThumbMetacarpal', maxAngle: 0.55 },
      { suffix: 'ThumbProximal', maxAngle: 0.85 },
      { suffix: 'ThumbDistal', maxAngle: 1.0 }
    ],
    index: [
      { suffix: 'IndexProximal', maxAngle: 1.25 },
      { suffix: 'IndexIntermediate', maxAngle: 1.45 },
      { suffix: 'IndexDistal', maxAngle: 1.05 }
    ],
    middle: [
      { suffix: 'MiddleProximal', maxAngle: 1.25 },
      { suffix: 'MiddleIntermediate', maxAngle: 1.45 },
      { suffix: 'MiddleDistal', maxAngle: 1.05 }
    ],
    ring: [
      { suffix: 'RingProximal', maxAngle: 1.25 },
      { suffix: 'RingIntermediate', maxAngle: 1.45 },
      { suffix: 'RingDistal', maxAngle: 1.05 }
    ],
    little: [
      { suffix: 'LittleProximal', maxAngle: 1.25 },
      { suffix: 'LittleIntermediate', maxAngle: 1.45 },
      { suffix: 'LittleDistal', maxAngle: 1.05 }
    ]
  };

  const HAND_GESTURES = Object.freeze({
    neutral: Object.freeze({ thumb: 0.15, index: 0.15, middle: 0.2, ring: 0.25, little: 0.3 }),
    open: Object.freeze({ thumb: 0, index: 0, middle: 0, ring: 0, little: 0 }),
    fist: Object.freeze({ thumb: 0.92, index: 1, middle: 1, ring: 1, little: 1 }),
    point: Object.freeze({ thumb: 0.75, index: 0, middle: 0.98, ring: 1, little: 1 }),
    peace: Object.freeze({ thumb: 0.85, index: 0, middle: 0, ring: 1, little: 1 }),
    thumbsUp: Object.freeze({ thumb: 0, index: 1, middle: 1, ring: 1, little: 1 }),
    rockOn: Object.freeze({ thumb: 0.75, index: 0, middle: 1, ring: 1, little: 0 })
  });

  const HAND_GESTURE_LOOKUP = {
    neutral: 'neutral',
    open: 'open',
    fist: 'fist',
    point: 'point',
    peace: 'peace',
    thumbsup: 'thumbsUp',
    rockon: 'rockOn'
  };

  const VRM0_THUMB_REMAP = {
    leftThumbProximal: 'leftThumbMetacarpal',
    leftThumbIntermediate: 'leftThumbProximal',
    rightThumbProximal: 'rightThumbMetacarpal',
    rightThumbIntermediate: 'rightThumbProximal'
  };

  const XR_HAND_FINGER_JOINTS = {
    thumb: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
    index: ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'],
    middle: ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'],
    ring: ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'],
    little: ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip']
  };

  const CANONICAL_BONES = [
    'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
    'leftEye', 'rightEye',
    'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes'
  ].concat(FINGER_BONES);

  const CENTER_BONE_ALIASES = {
    hips: 'hips',
    hip: 'hips',
    pelvis: 'hips',
    roothips: 'hips',
    spine: 'spine',
    spine0: 'spine',
    spine1: 'spine',
    lowerback: 'spine',
    abdomen: 'spine',
    chest: 'chest',
    spine2: 'chest',
    torso: 'chest',
    upperchest: 'upperChest',
    spine3: 'upperChest',
    chest2: 'upperChest',
    neck: 'neck',
    neck1: 'neck',
    head: 'head',
    headtop: 'head'
  };

  const LIMB_BONE_ALIASES = {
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
    palm: 'Hand',
    palm2: 'Hand',
    upperleg: 'UpperLeg',
    upleg: 'UpperLeg',
    thigh: 'UpperLeg',
    uleg: 'UpperLeg',
    leg: 'LowerLeg',
    lowerleg: 'LowerLeg',
    calf: 'LowerLeg',
    shin: 'LowerLeg',
    knee: 'LowerLeg',
    lleg: 'LowerLeg',
    loleg: 'LowerLeg',
    foot: 'Foot',
    ankle: 'Foot',
    toes: 'Toes',
    toe: 'Toes',
    toebase: 'Toes',
    ball: 'Toes',
    thumbmetacarpal: 'ThumbMetacarpal',
    thumb1: 'ThumbMetacarpal',
    thumb01: 'ThumbMetacarpal',
    handthumb1: 'ThumbMetacarpal',
    handthumb01: 'ThumbMetacarpal',
    fthumb1: 'ThumbMetacarpal',
    fthumb01: 'ThumbMetacarpal',
    thumbfinger1: 'ThumbMetacarpal',
    thumbfinger01: 'ThumbMetacarpal',
    thumbproximal: 'ThumbProximal',
    thumbintermediate: 'ThumbProximal',
    thumb2: 'ThumbProximal',
    thumb02: 'ThumbProximal',
    handthumb2: 'ThumbProximal',
    handthumb02: 'ThumbProximal',
    fthumb2: 'ThumbProximal',
    fthumb02: 'ThumbProximal',
    thumbfinger2: 'ThumbProximal',
    thumbfinger02: 'ThumbProximal',
    thumbdistal: 'ThumbDistal',
    thumb3: 'ThumbDistal',
    thumb03: 'ThumbDistal',
    handthumb3: 'ThumbDistal',
    handthumb03: 'ThumbDistal',
    fthumb3: 'ThumbDistal',
    fthumb03: 'ThumbDistal',
    thumbfinger3: 'ThumbDistal',
    thumbfinger03: 'ThumbDistal',
    indexproximal: 'IndexProximal',
    index1: 'IndexProximal',
    index01: 'IndexProximal',
    handindex1: 'IndexProximal',
    handindex01: 'IndexProximal',
    findex1: 'IndexProximal',
    findex01: 'IndexProximal',
    indexfinger1: 'IndexProximal',
    indexfinger01: 'IndexProximal',
    indexintermediate: 'IndexIntermediate',
    index2: 'IndexIntermediate',
    index02: 'IndexIntermediate',
    handindex2: 'IndexIntermediate',
    handindex02: 'IndexIntermediate',
    findex2: 'IndexIntermediate',
    findex02: 'IndexIntermediate',
    indexfinger2: 'IndexIntermediate',
    indexfinger02: 'IndexIntermediate',
    indexdistal: 'IndexDistal',
    index3: 'IndexDistal',
    index03: 'IndexDistal',
    handindex3: 'IndexDistal',
    handindex03: 'IndexDistal',
    findex3: 'IndexDistal',
    findex03: 'IndexDistal',
    indexfinger3: 'IndexDistal',
    indexfinger03: 'IndexDistal',
    middleproximal: 'MiddleProximal',
    middle1: 'MiddleProximal',
    middle01: 'MiddleProximal',
    handmiddle1: 'MiddleProximal',
    handmiddle01: 'MiddleProximal',
    fmiddle1: 'MiddleProximal',
    fmiddle01: 'MiddleProximal',
    middlefinger1: 'MiddleProximal',
    middlefinger01: 'MiddleProximal',
    middleintermediate: 'MiddleIntermediate',
    middle2: 'MiddleIntermediate',
    middle02: 'MiddleIntermediate',
    handmiddle2: 'MiddleIntermediate',
    handmiddle02: 'MiddleIntermediate',
    fmiddle2: 'MiddleIntermediate',
    fmiddle02: 'MiddleIntermediate',
    middlefinger2: 'MiddleIntermediate',
    middlefinger02: 'MiddleIntermediate',
    middledistal: 'MiddleDistal',
    middle3: 'MiddleDistal',
    middle03: 'MiddleDistal',
    handmiddle3: 'MiddleDistal',
    handmiddle03: 'MiddleDistal',
    fmiddle3: 'MiddleDistal',
    fmiddle03: 'MiddleDistal',
    middlefinger3: 'MiddleDistal',
    middlefinger03: 'MiddleDistal',
    ringproximal: 'RingProximal',
    ring1: 'RingProximal',
    ring01: 'RingProximal',
    handring1: 'RingProximal',
    handring01: 'RingProximal',
    fring1: 'RingProximal',
    fring01: 'RingProximal',
    ringfinger1: 'RingProximal',
    ringfinger01: 'RingProximal',
    ringintermediate: 'RingIntermediate',
    ring2: 'RingIntermediate',
    ring02: 'RingIntermediate',
    handring2: 'RingIntermediate',
    handring02: 'RingIntermediate',
    fring2: 'RingIntermediate',
    fring02: 'RingIntermediate',
    ringfinger2: 'RingIntermediate',
    ringfinger02: 'RingIntermediate',
    ringdistal: 'RingDistal',
    ring3: 'RingDistal',
    ring03: 'RingDistal',
    handring3: 'RingDistal',
    handring03: 'RingDistal',
    fring3: 'RingDistal',
    fring03: 'RingDistal',
    ringfinger3: 'RingDistal',
    ringfinger03: 'RingDistal',
    littleproximal: 'LittleProximal',
    little1: 'LittleProximal',
    little01: 'LittleProximal',
    handlittle1: 'LittleProximal',
    handlittle01: 'LittleProximal',
    flittle1: 'LittleProximal',
    flittle01: 'LittleProximal',
    littlefinger1: 'LittleProximal',
    littlefinger01: 'LittleProximal',
    pinkyproximal: 'LittleProximal',
    pinky1: 'LittleProximal',
    pinky01: 'LittleProximal',
    handpinky1: 'LittleProximal',
    handpinky01: 'LittleProximal',
    fpinky1: 'LittleProximal',
    fpinky01: 'LittleProximal',
    pinkyfinger1: 'LittleProximal',
    pinkyfinger01: 'LittleProximal',
    littleintermediate: 'LittleIntermediate',
    little2: 'LittleIntermediate',
    little02: 'LittleIntermediate',
    handlittle2: 'LittleIntermediate',
    handlittle02: 'LittleIntermediate',
    flittle2: 'LittleIntermediate',
    flittle02: 'LittleIntermediate',
    littlefinger2: 'LittleIntermediate',
    littlefinger02: 'LittleIntermediate',
    pinkyintermediate: 'LittleIntermediate',
    pinky2: 'LittleIntermediate',
    pinky02: 'LittleIntermediate',
    handpinky2: 'LittleIntermediate',
    handpinky02: 'LittleIntermediate',
    fpinky2: 'LittleIntermediate',
    fpinky02: 'LittleIntermediate',
    pinkyfinger2: 'LittleIntermediate',
    pinkyfinger02: 'LittleIntermediate',
    littledistal: 'LittleDistal',
    little3: 'LittleDistal',
    little03: 'LittleDistal',
    handlittle3: 'LittleDistal',
    handlittle03: 'LittleDistal',
    flittle3: 'LittleDistal',
    flittle03: 'LittleDistal',
    littlefinger3: 'LittleDistal',
    littlefinger03: 'LittleDistal',
    pinkydistal: 'LittleDistal',
    pinky3: 'LittleDistal',
    pinky03: 'LittleDistal',
    handpinky3: 'LittleDistal',
    handpinky03: 'LittleDistal',
    fpinky3: 'LittleDistal',
    fpinky03: 'LittleDistal',
    pinkyfinger3: 'LittleDistal',
    pinkyfinger03: 'LittleDistal'
  };

  function matchBoneAlias(rawName) {
    if (!rawName || typeof rawName !== 'string') return null;

    if (CANONICAL_BONES.indexOf(rawName) !== -1) return rawName;

    let s = rawName.trim();

    s = s.replace(/^(mixamorig\d*[:_]?|j_bip_|bip\d+_|valvebiped_|cc_base_|def[-_.]|org[-_.]|mch[-_.]|armature[:_.]?|skeleton[:_.]?|character\d*[:_.]?|chr_)/i, '');

    s = s.replace(/^c_/i, '');

    let side = null;
    let rest = s;

    const preMatch = rest.match(/^(left|right)[\s_.\-:]*(.+)$/i);
    if (preMatch) {
      side = preMatch[1].toLowerCase();
      rest = preMatch[2];
    } else {
      const shortPre = rest.match(/^([lr])[\s_.\-:]+(.+)$/i);
      if (shortPre) {
        side = shortPre[1].toLowerCase() === 'l' ? 'left' : 'right';
        rest = shortPre[2];
      } else {

        const sufMatch = rest.match(/^(.+?)[\s_.\-:]+(left|right|[lr])(?:\.\d+)?$/i);
        if (sufMatch) {
          const tok = sufMatch[2].toLowerCase();
          side = (tok === 'l' || tok === 'left') ? 'left' : 'right';
          rest = sufMatch[1];
        } else {

          const camelSuf = rest.match(/^(.+?)(Left|Right)$/);
          if (camelSuf) {
            side = camelSuf[2].toLowerCase();
            rest = camelSuf[1];
          }
        }
      }
    }

    const cleaned = rest.replace(/\.\d{3,}$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (!cleaned) return null;

    if (/(end|nub|twist|roll|helper|ik|target|pole|ctrl)$/.test(cleaned)) {
      return null;
    }

    if (side) {
      const limbSuffix = LIMB_BONE_ALIASES[cleaned];
      if (limbSuffix) return side + limbSuffix;

      if (cleaned.indexOf('hand') === 0) {
        const sub = LIMB_BONE_ALIASES[cleaned.slice(4)];
        if (sub) return side + sub;
      }
      return null;
    }

    if (CENTER_BONE_ALIASES[cleaned]) {
      return CENTER_BONE_ALIASES[cleaned];
    }

    if (cleaned.indexOf('left') === 0) {
      const lSub = LIMB_BONE_ALIASES[cleaned.slice(4)];
      if (lSub) return 'left' + lSub;
    } else if (cleaned.indexOf('right') === 0) {
      const rSub = LIMB_BONE_ALIASES[cleaned.slice(5)];
      if (rSub) return 'right' + rSub;
    }

    return null;
  }

  function parseHumanoidFromGltfJson(json) {
    if (!json || typeof json !== 'object') {
      return { format: 'unknown', boneNodeIndices: {}, firstPerson: null, meta: null };
    }

    const exts = json.extensions || {};
    const boneNodeIndices = {};
    let firstPerson;
    let meta;
    let format = 'gltf';

    if (exts.VRMC_vrm && exts.VRMC_vrm.humanoid && exts.VRMC_vrm.humanoid.humanBones) {
      format = 'vrm1';
      const vrm1 = exts.VRMC_vrm;
      meta = vrm1.meta || null;
      const hb1 = vrm1.humanoid.humanBones;
      const keys1 = Object.keys(hb1);
      for (let i = 0; i < keys1.length; i++) {
        const k = keys1[i];
        const entry = hb1[k];
        if (entry && typeof entry.node === 'number') {
          boneNodeIndices[k] = entry.node;
        }
      }
      const fp1 = vrm1.firstPerson || {};
      const lookAt1 = vrm1.lookAt || {};
      firstPerson = {
        meshAnnotations: Array.isArray(fp1.meshAnnotations)
          ? fp1.meshAnnotations.map(function (a) {
            return { node: a.node, type: String(a.type || 'auto').toLowerCase() };
          })
          : [],
        eyeOffset: Array.isArray(lookAt1.offsetFromHeadBone)
          ? {
            x: Number(lookAt1.offsetFromHeadBone[0]) || 0,
            y: Number(lookAt1.offsetFromHeadBone[1]) || 0,
            z: Number(lookAt1.offsetFromHeadBone[2]) || 0
          }
          : null
      };
      return { format, boneNodeIndices, firstPerson, meta };
    }

    if (exts.VRM && exts.VRM.humanoid && Array.isArray(exts.VRM.humanoid.humanBones)) {
      format = 'vrm0';
      const vrm0 = exts.VRM;
      meta = vrm0.meta || null;
      const hb0 = vrm0.humanoid.humanBones;
      for (let j = 0; j < hb0.length; j++) {
        const b0 = hb0[j];
        if (b0 && b0.bone && typeof b0.node === 'number') {
          const mappedKey = VRM0_THUMB_REMAP[b0.bone] || b0.bone;
          boneNodeIndices[mappedKey] = b0.node;
        }
      }
      const fp0 = vrm0.firstPerson || {};
      const off0 = fp0.firstPersonBoneOffset || null;
      firstPerson = {
        boneNode: typeof fp0.firstPersonBone === 'number' ? fp0.firstPersonBone : null,
        eyeOffset: off0 ? { x: Number(off0.x) || 0, y: Number(off0.y) || 0, z: Number(off0.z) || 0 } : null,
        meshAnnotations: Array.isArray(fp0.meshAnnotations)
          ? fp0.meshAnnotations.map(function (a) {
            return { mesh: a.mesh, type: String(a.firstPersonFlag || 'auto').toLowerCase() };
          })
          : []
      };
      return { format, boneNodeIndices, firstPerson, meta };
    }

    const nodes = Array.isArray(json.nodes) ? json.nodes : [];
    const skinJointSet = {};
    const skinJointOrder = [];
    if (Array.isArray(json.skins)) {
      for (let s = 0; s < json.skins.length; s++) {
        const joints = json.skins[s] && json.skins[s].joints;
        if (Array.isArray(joints)) {
          for (let sj = 0; sj < joints.length; sj++) {
            const idx = joints[sj];
            if (!skinJointSet[idx]) {
              skinJointSet[idx] = true;
              skinJointOrder.push(idx);
            }
          }
        }
      }
    }

    const legacyThumbSeen = { left: false, right: false };
    function assignNodeBone(rawName, nodeIdx) {
      const matched = matchBoneAlias(rawName);
      if (!matched) return;
      if (matched === 'leftThumbProximal' || matched === 'rightThumbProximal') {
        const side = matched === 'leftThumbProximal' ? 'left' : 'right';
        const metaKey = side + 'ThumbMetacarpal';
        const isLegacyIntermediate = /thumb[\s_.-]*intermediate/i.test(rawName);
        if (isLegacyIntermediate) {
          legacyThumbSeen[side] = true;
          if (boneNodeIndices[matched] !== undefined && boneNodeIndices[metaKey] === undefined) {
            boneNodeIndices[metaKey] = boneNodeIndices[matched];
          }
          boneNodeIndices[matched] = nodeIdx;
          return;
        }
        if (legacyThumbSeen[side] && boneNodeIndices[metaKey] === undefined) {
          boneNodeIndices[metaKey] = nodeIdx;
          return;
        }
      }
      if (boneNodeIndices[matched] === undefined) {
        boneNodeIndices[matched] = nodeIdx;
      }
    }

    for (let p = 0; p < skinJointOrder.length; p++) {
      const jIdx = skinJointOrder[p];
      const jNode = nodes[jIdx];
      if (!jNode || !jNode.name) continue;
      assignNodeBone(jNode.name, jIdx);
    }

    for (let n = 0; n < nodes.length; n++) {
      if (skinJointSet[n]) continue;
      const node = nodes[n];
      if (!node || !node.name) continue;
      if (node.skin !== undefined) continue;
      if (skinJointOrder.length > 0 && node.mesh !== undefined) continue;
      assignNodeBone(node.name, n);
    }

    return { format, boneNodeIndices, firstPerson: null, meta: null };
  }

  function parseNodeConstraintsFromGltfJson(json) {
    const list = [];
    if (!json || !Array.isArray(json.nodes)) return list;
    for (let i = 0; i < json.nodes.length; i++) {
      const n = json.nodes[i];
      const ext = n && n.extensions && n.extensions.VRMC_node_constraint;
      if (!ext || !ext.constraint) continue;
      const c = ext.constraint;
      if (c.aim && typeof c.aim.source === "number") {
        list.push({
          dstNode: i,
          srcNode: c.aim.source,
          type: "aim",
          aimAxis: c.aim.aimAxis || "PositiveZ",
          weight: typeof c.aim.weight === "number" ? c.aim.weight : 1
        });
      } else if (c.roll && typeof c.roll.source === "number") {
        list.push({
          dstNode: i,
          srcNode: c.roll.source,
          type: "roll",
          rollAxis: c.roll.rollAxis || "X",
          weight: typeof c.roll.weight === "number" ? c.roll.weight : 1
        });
      } else if (c.rotation && typeof c.rotation.source === "number") {
        list.push({
          dstNode: i,
          srcNode: c.rotation.source,
          type: "rotation",
          weight: typeof c.rotation.weight === "number" ? c.rotation.weight : 1
        });
      }
    }
    return list;
  }

  function axisStringToVec(THREE, name) {
    switch (name) {
      case "PositiveX": case "X": return new THREE.Vector3(1, 0, 0);
      case "NegativeX": return new THREE.Vector3(-1, 0, 0);
      case "PositiveY": case "Y": return new THREE.Vector3(0, 1, 0);
      case "NegativeY": return new THREE.Vector3(0, -1, 0);
      case "NegativeZ": return new THREE.Vector3(0, 0, -1);
      case "PositiveZ": case "Z": default: return new THREE.Vector3(0, 0, 1);
    }
  }

  function buildRuntimeConstraints(THREE, rawList, nodeMap) {
    const runtime = [];
    if (!Array.isArray(rawList) || !nodeMap) return runtime;
    for (let i = 0; i < rawList.length; i++) {
      const def = rawList[i];
      const dst = nodeMap[def.dstNode];
      const src = nodeMap[def.srcNode];
      if (!dst || !src) continue;
      runtime.push({
        dst,
        src,
        type: def.type,
        axis: axisStringToVec(THREE, def.type === "aim" ? def.aimAxis : def.rollAxis),
        weight: Math.max(0, Math.min(1, def.weight)),
        dstRestQuat: dst.quaternion.clone(),
        invSrcRestQuat: src.quaternion.clone().invert()
      });
    }
    return runtime;
  }

  function applyRuntimeConstraints(THREE, constraints) {
    if (!constraints || constraints.length === 0) return;
    const tmpSrcPos = new THREE.Vector3();
    const tmpDstPos = new THREE.Vector3();
    const tmpFrom = new THREE.Vector3();
    const tmpTo = new THREE.Vector3();
    const tmpDelta = new THREE.Quaternion();
    const tmpTwist = new THREE.Quaternion();
    const tmpTarget = new THREE.Quaternion();
    const ident = new THREE.Quaternion();

    for (let i = 0; i < constraints.length; i++) {
      const c = constraints[i];
      const dst = c.dst;
      const src = c.src;
      if (c.type === "aim") {
        if (!dst.parent) continue;
        dst.parent.updateMatrixWorld(false);
        src.updateMatrixWorld(false);
        tmpSrcPos.setFromMatrixPosition(src.matrixWorld);
        dst.parent.worldToLocal(tmpSrcPos);
        tmpDstPos.copy(dst.position);
        tmpTo.subVectors(tmpSrcPos, tmpDstPos);
        if (tmpTo.lengthSq() < 1e-8) continue;
        tmpTo.normalize();
        tmpFrom.copy(c.axis).applyQuaternion(c.dstRestQuat).normalize();
        tmpDelta.setFromUnitVectors(tmpFrom, tmpTo);
        tmpTarget.copy(tmpDelta).multiply(c.dstRestQuat);
        dst.quaternion.copy(c.dstRestQuat).slerp(tmpTarget, c.weight);
        dst.updateMatrixWorld(false);
      } else if (c.type === "roll") {

        tmpDelta.copy(c.invSrcRestQuat).multiply(src.quaternion);
        const proj = tmpDelta.x * c.axis.x + tmpDelta.y * c.axis.y + tmpDelta.z * c.axis.z;
        tmpTwist.set(c.axis.x * proj, c.axis.y * proj, c.axis.z * proj, tmpDelta.w);
        if (tmpTwist.lengthSq() > 1e-8) {
          tmpTwist.normalize();
        } else {
          tmpTwist.copy(ident);
        }
        tmpTarget.copy(ident).slerp(tmpTwist, c.weight);
        dst.quaternion.copy(c.dstRestQuat).multiply(tmpTarget);
        dst.updateMatrixWorld(false);
      } else if (c.type === "rotation") {
        tmpDelta.copy(c.invSrcRestQuat).multiply(src.quaternion);
        tmpTarget.copy(ident).slerp(tmpDelta, c.weight);
        dst.quaternion.copy(c.dstRestQuat).multiply(tmpTarget);
        dst.updateMatrixWorld(false);
      }
    }
  }


  function parseVec3Array(arr, fx, fy, fz) {
    if (Array.isArray(arr) && arr.length >= 3) {
      const x = Number(arr[0]);
      const y = Number(arr[1]);
      const z = Number(arr[2]);
      return [
        Number.isFinite(x) ? x : fx,
        Number.isFinite(y) ? y : fy,
        Number.isFinite(z) ? z : fz
      ];
    }
    if (arr && typeof arr === 'object') {
      const x = Number(arr.x);
      const y = Number(arr.y);
      const z = Number(arr.z);
      return [
        Number.isFinite(x) ? x : fx,
        Number.isFinite(y) ? y : fy,
        Number.isFinite(z) ? z : fz
      ];
    }
    return [fx, fy, fz];
  }

  function parseSpringColliderShape(shapeObj) {
    if (!shapeObj || typeof shapeObj !== 'object') return null;
    if (shapeObj.plane && typeof shapeObj.plane === 'object') {
      const pl = shapeObj.plane;
      return {
        type: 'plane',
        offset: parseVec3Array(pl.offset, 0, 0, 0),
        normal: parseVec3Array(pl.normal, 0, 0, 1),
        radius: 0,
        inside: false
      };
    }
    if (shapeObj.capsule && typeof shapeObj.capsule === 'object') {
      const cap = shapeObj.capsule;
      return {
        type: 'capsule',
        offset: parseVec3Array(cap.offset, 0, 0, 0),
        tail: parseVec3Array(cap.tail, 0, 0, 0),
        radius: Math.max(0, Number(cap.radius) || 0),
        inside: !!cap.inside
      };
    }
    if (shapeObj.sphere && typeof shapeObj.sphere === 'object') {
      const sp = shapeObj.sphere;
      return {
        type: 'sphere',
        offset: parseVec3Array(sp.offset, 0, 0, 0),
        radius: Math.max(0, Number(sp.radius) || 0),
        inside: !!sp.inside
      };
    }
    return null;
  }

  function parseSpringBonesFromGltfJson(json) {
    if (!json || typeof json !== 'object' || !json.extensions) return null;
    const exts = json.extensions;

    if (exts.VRMC_springBone && typeof exts.VRMC_springBone === 'object') {
      const sb = exts.VRMC_springBone;
      const rawColliders = Array.isArray(sb.colliders) ? sb.colliders : [];
      const colliders = [];
      for (let i = 0; i < rawColliders.length; i++) {
        const c = rawColliders[i];
        if (!c || typeof c.node !== 'number') {
          colliders.push(null);
          continue;
        }
        const extShape = c.extensions && c.extensions.VRMC_springBone_extended_collider
          ? c.extensions.VRMC_springBone_extended_collider.shape
          : null;
        const parsedShape = parseSpringColliderShape(extShape) || parseSpringColliderShape(c.shape);
        if (!parsedShape) {
          colliders.push(null);
          continue;
        }
        colliders.push({
          node: c.node,
          type: parsedShape.type,
          offset: parsedShape.offset,
          tail: parsedShape.tail || null,
          normal: parsedShape.normal || null,
          radius: parsedShape.radius,
          inside: parsedShape.inside
        });
      }

      const rawGroups = Array.isArray(sb.colliderGroups) ? sb.colliderGroups : [];
      const colliderGroups = [];
      for (let g = 0; g < rawGroups.length; g++) {
        const grp = rawGroups[g];
        const ids = grp && Array.isArray(grp.colliders)
          ? grp.colliders.filter(function (idx) { return typeof idx === 'number'; })
          : [];
        colliderGroups.push(ids);
      }

      const rawSprings = Array.isArray(sb.springs) ? sb.springs : [];
      const springs = [];
      for (let s = 0; s < rawSprings.length; s++) {
        const sp = rawSprings[s];
        if (!sp || !Array.isArray(sp.joints) || sp.joints.length < 2) continue;
        const joints = [];
        for (let j = 0; j < sp.joints.length; j++) {
          const jt = sp.joints[j];
          if (!jt || typeof jt.node !== 'number') continue;
          const gdir = parseVec3Array(jt.gravityDir, 0, -1, 0);
          const glen = Math.hypot(gdir[0], gdir[1], gdir[2]);
          if (glen > 1e-6) {
            gdir[0] /= glen;
            gdir[1] /= glen;
            gdir[2] /= glen;
          } else {
            gdir[0] = 0;
            gdir[1] = -1;
            gdir[2] = 0;
          }
          joints.push({
            node: jt.node,
            hitRadius: Math.max(0, Number(jt.hitRadius) || 0),
            stiffness: typeof jt.stiffness === 'number' && Number.isFinite(jt.stiffness) ? Math.max(0, jt.stiffness) : 1,
            gravityPower: typeof jt.gravityPower === 'number' && Number.isFinite(jt.gravityPower) ? Math.max(0, jt.gravityPower) : 0,
            gravityDir: gdir,
            dragForce: typeof jt.dragForce === 'number' && Number.isFinite(jt.dragForce) ? Math.max(0, Math.min(1, jt.dragForce)) : 0.5
          });
        }
        if (joints.length < 2) continue;
        springs.push({
          center: typeof sp.center === 'number' ? sp.center : null,
          colliderGroups: Array.isArray(sp.colliderGroups)
            ? sp.colliderGroups.filter(function (idx) { return typeof idx === 'number'; })
            : [],
          joints
        });
      }

      if (springs.length === 0) return null;
      return { format: 'vrm1', colliders, colliderGroups, springs };
    }

    if (exts.VRM && exts.VRM.secondaryAnimation && typeof exts.VRM.secondaryAnimation === 'object') {
      const sa = exts.VRM.secondaryAnimation;
      const rawGroups = Array.isArray(sa.colliderGroups) ? sa.colliderGroups : [];
      const colliders = [];
      const colliderGroups = [];
      for (let g = 0; g < rawGroups.length; g++) {
        const grp = rawGroups[g];
        const ids = [];
        if (grp && typeof grp.node === 'number' && Array.isArray(grp.colliders)) {
          for (let ci = 0; ci < grp.colliders.length; ci++) {
            const c = grp.colliders[ci];
            if (!c) continue;
            const off = parseVec3Array(c.offset, 0, 0, 0);
            const idx = colliders.length;
            colliders.push({
              node: grp.node,
              type: 'sphere',
              offset: [off[0], off[1], -off[2]],
              tail: null,
              normal: null,
              radius: Math.max(0, Number(c.radius) || 0),
              inside: false
            });
            ids.push(idx);
          }
        }
        colliderGroups.push(ids);
      }

      const rawBoneGroups = Array.isArray(sa.boneGroups) ? sa.boneGroups : [];
      const boneGroups = [];
      for (let b = 0; b < rawBoneGroups.length; b++) {
        const bg = rawBoneGroups[b];
        if (!bg || !Array.isArray(bg.bones) || bg.bones.length === 0) continue;
        const roots = bg.bones.filter(function (idx) { return typeof idx === 'number'; });
        if (roots.length === 0) continue;
        const gdir = parseVec3Array(bg.gravityDir, 0, -1, 0);
        const glen = Math.hypot(gdir[0], gdir[1], gdir[2]);
        if (glen > 1e-6) {
          gdir[0] /= glen;
          gdir[1] /= glen;
          gdir[2] /= glen;
        } else {
          gdir[0] = 0;
          gdir[1] = -1;
          gdir[2] = 0;
        }
        const rawStiff = typeof bg.stiffiness === 'number' ? bg.stiffiness : bg.stiffness;
        boneGroups.push({
          center: typeof bg.center === 'number' && bg.center >= 0 ? bg.center : null,
          bones: roots,
          colliderGroups: Array.isArray(bg.colliderGroups)
            ? bg.colliderGroups.filter(function (idx) { return typeof idx === 'number'; })
            : [],
          hitRadius: Math.max(0, Number(bg.hitRadius) || 0),
          stiffness: typeof rawStiff === 'number' && Number.isFinite(rawStiff) ? Math.max(0, rawStiff) : 1,
          gravityPower: typeof bg.gravityPower === 'number' && Number.isFinite(bg.gravityPower) ? Math.max(0, bg.gravityPower) : 0,
          gravityDir: gdir,
          dragForce: typeof bg.dragForce === 'number' && Number.isFinite(bg.dragForce) ? Math.max(0, Math.min(1, bg.dragForce)) : 0.4
        });
      }

      if (boneGroups.length === 0) return null;
      return { format: 'vrm0', colliders, colliderGroups, boneGroups };
    }

    return null;
  }

  function objectAncestorDepth(obj) {
    let depth = 0;
    let cur = obj ? obj.parent : null;
    while (cur) {
      depth++;
      cur = cur.parent;
    }
    return depth;
  }

  function matrixWorldUniformScale(mat) {
    const e = mat.elements;
    const s = Math.hypot(e[0], e[1], e[2]);
    return s > 1e-6 ? s : 1;
  }

  function buildRuntimeSpringBones(THREE, parsed, nodeMap, wrapper) {
    if (!parsed || !nodeMap) return null;

    const runtimeColliders = [];
    for (let i = 0; i < parsed.colliders.length; i++) {
      const def = parsed.colliders[i];
      if (!def || !nodeMap[def.node]) {
        runtimeColliders.push(null);
        continue;
      }
      const normalVec = def.normal
        ? new THREE.Vector3(def.normal[0], def.normal[1], def.normal[2])
        : new THREE.Vector3(0, 0, 1);
      if (normalVec.lengthSq() > 1e-8) normalVec.normalize();
      else normalVec.set(0, 0, 1);
      runtimeColliders.push({
        node: nodeMap[def.node],
        type: def.type,
        offset: new THREE.Vector3(def.offset[0], def.offset[1], def.offset[2]),
        tail: def.tail ? new THREE.Vector3(def.tail[0], def.tail[1], def.tail[2]) : null,
        normal: normalVec,
        radius: def.radius,
        inside: !!def.inside
      });
    }

    function resolveColliderList(groupIndices) {
      const list = [];
      const seen = new Set();
      for (let g = 0; g < groupIndices.length; g++) {
        const idx = groupIndices[g];
        const grp = parsed.colliderGroups[idx];
        if (!Array.isArray(grp)) continue;
        for (let ci = 0; ci < grp.length; ci++) {
          const col = runtimeColliders[grp[ci]];
          if (col && !seen.has(col)) {
            seen.add(col);
            list.push(col);
          }
        }
      }
      return list;
    }

    const joints = [];
    const seenBones = new Set();

    function pushJoint(bone, child, settings, centerNode, colliders) {
      if (!bone || seenBones.has(bone)) return;
      seenBones.add(bone);
      joints.push({
        bone,
        child: child || null,
        center: centerNode || null,
        hitRadius: settings.hitRadius,
        stiffness: settings.stiffness,
        gravityPower: settings.gravityPower,
        gravityDir: new THREE.Vector3(settings.gravityDir[0], settings.gravityDir[1], settings.gravityDir[2]),
        dragForce: settings.dragForce,
        colliders,
        depth: objectAncestorDepth(bone),
        initialLocalMatrix: new THREE.Matrix4(),
        initialLocalRotation: new THREE.Quaternion(),
        initialLocalChildPosition: new THREE.Vector3(),
        boneAxis: new THREE.Vector3(0, -1, 0),
        currentTail: new THREE.Vector3(),
        prevTail: new THREE.Vector3(),
        initialized: false
      });
    }

    if (parsed.format === 'vrm1') {
      for (let s = 0; s < parsed.springs.length; s++) {
        const sp = parsed.springs[s];
        const centerNode = sp.center != null ? (nodeMap[sp.center] || null) : null;
        const cols = resolveColliderList(sp.colliderGroups);
        for (let j = 0; j < sp.joints.length - 1; j++) {
          const headDef = sp.joints[j];
          const tailDef = sp.joints[j + 1];
          const bone = nodeMap[headDef.node];
          const child = nodeMap[tailDef.node];
          if (!bone || !child) continue;
          pushJoint(bone, child, headDef, centerNode, cols);
        }
      }
    } else if (parsed.format === 'vrm0') {
      for (let b = 0; b < parsed.boneGroups.length; b++) {
        const bg = parsed.boneGroups[b];
        const centerNode = bg.center != null ? (nodeMap[bg.center] || null) : null;
        const cols = resolveColliderList(bg.colliderGroups);
        for (let r = 0; r < bg.bones.length; r++) {
          const rootObj = nodeMap[bg.bones[r]];
          if (!rootObj) continue;
          rootObj.traverse(function (obj) {
            const childObj = obj.children && obj.children.length > 0 ? obj.children[0] : null;
            pushJoint(obj, childObj, bg, centerNode, cols);
          });
        }
      }
    }

    if (joints.length === 0) return null;

    joints.sort(function (a, b) { return a.depth - b.depth; });

    const leafChildren = [];
    const jointBoneSet = new Set();
    for (let i = 0; i < joints.length; i++) jointBoneSet.add(joints[i].bone);
    for (let i = 0; i < joints.length; i++) {
      const chList = joints[i].bone.children;
      for (let c = 0; c < chList.length; c++) {
        if (!jointBoneSet.has(chList[c])) leafChildren.push(chList[c]);
      }
    }

    const tmpMatA = new THREE.Matrix4();
    const tmpMatB = new THREE.Matrix4();
    const tmpMatInv = new THREE.Matrix4();
    const tmpIdentity = new THREE.Matrix4();
    const tmpPosA = new THREE.Vector3();
    const tmpPosB = new THREE.Vector3();
    const tmpAxis = new THREE.Vector3();
    const tmpNextTail = new THREE.Vector3();
    const tmpInertia = new THREE.Vector3();
    const tmpColHead = new THREE.Vector3();
    const tmpColTail = new THREE.Vector3();
    const tmpColSeg = new THREE.Vector3();
    const tmpColDelta = new THREE.Vector3();
    const tmpColNormal = new THREE.Vector3();
    const tmpRootPos = new THREE.Vector3();
    const centerInvMap = new Map();

    function getCenterInverse(centerNode) {
      if (!centerNode) return tmpIdentity;
      let inv = centerInvMap.get(centerNode);
      if (!inv) {
        inv = new THREE.Matrix4();
        centerInvMap.set(centerNode, inv);
      }
      inv.copy(centerNode.matrixWorld).invert();
      return inv;
    }

    function refreshCenterInverses() {
      centerInvMap.forEach(function (inv, centerNode) {
        inv.copy(centerNode.matrixWorld).invert();
      });
    }

    function captureInitState() {
      if (wrapper) wrapper.updateMatrixWorld(true);
      for (let i = 0; i < joints.length; i++) {
        const jt = joints[i];
        jt.bone.updateMatrix();
        jt.initialLocalMatrix.copy(jt.bone.matrix);
        jt.initialLocalRotation.copy(jt.bone.quaternion);
        if (jt.child) {
          tmpPosA.setFromMatrixPosition(jt.child.matrixWorld);
          tmpMatInv.copy(jt.bone.matrixWorld).invert();
          jt.initialLocalChildPosition.copy(tmpPosA).applyMatrix4(tmpMatInv);
        } else {
          if (jt.bone.position.lengthSq() > 1e-8) {
            jt.initialLocalChildPosition.copy(jt.bone.position).normalize().multiplyScalar(0.07);
          } else {
            jt.initialLocalChildPosition.set(0, -0.07, 0);
          }
        }
        if (jt.initialLocalChildPosition.lengthSq() > 1e-10) {
          jt.boneAxis.copy(jt.initialLocalChildPosition).normalize();
        } else {
          jt.boneAxis.set(0, -1, 0);
        }
        tmpPosA.copy(jt.initialLocalChildPosition).applyMatrix4(jt.bone.matrixWorld);
        if (jt.center) {
          tmpPosA.applyMatrix4(getCenterInverse(jt.center));
        }
        jt.currentTail.copy(tmpPosA);
        jt.prevTail.copy(tmpPosA);
        jt.initialized = true;
      }
    }

    captureInitState();

    const runtime = {
      format: parsed.format,
      joints,
      colliders: runtimeColliders,
      needsReset: true,
      wasActive: false,
      activeJointCount: 0,
      hasLastRootPos: false,
      lastRootPos: new THREE.Vector3(),

      reset: function () {
        if (wrapper) wrapper.updateMatrixWorld(true);
        refreshCenterInverses();
        for (let i = 0; i < joints.length; i++) {
          const jt = joints[i];
          jt.bone.quaternion.copy(jt.initialLocalRotation);
          jt.bone.updateMatrix();
          const parentMat = jt.bone.parent ? jt.bone.parent.matrixWorld : tmpIdentity;
          jt.bone.matrixWorld.multiplyMatrices(parentMat, jt.bone.matrix);
          tmpPosA.copy(jt.initialLocalChildPosition).applyMatrix4(jt.bone.matrixWorld);
          if (jt.center) {
            tmpPosA.applyMatrix4(getCenterInverse(jt.center));
          }
          jt.currentTail.copy(tmpPosA);
          jt.prevTail.copy(tmpPosA);
        }
        for (let lc = 0; lc < leafChildren.length; lc++) {
          leafChildren[lc].updateMatrixWorld(true);
        }
        if (wrapper) {
          this.lastRootPos.setFromMatrixPosition(wrapper.matrixWorld);
          this.hasLastRootPos = true;
        }
        this.needsReset = false;
      },

      step: function (dtSeconds, maxJoints, stepHz, dynamicSpheres) {
        if (!(dtSeconds > 0)) return 0;
        if (wrapper) wrapper.updateMatrixWorld(true);
        const rootScale = wrapper ? matrixWorldUniformScale(wrapper.matrixWorld) : 1;
        if (wrapper) {
          tmpRootPos.setFromMatrixPosition(wrapper.matrixWorld);
          const jumpLimit = Math.max(0.5, 0.85 * rootScale);
          if (this.needsReset || !this.hasLastRootPos || tmpRootPos.distanceTo(this.lastRootPos) > jumpLimit) {
            this.reset();
            this.activeJointCount = 0;
            return 0;
          }
          this.lastRootPos.copy(tmpRootPos);
        } else if (this.needsReset) {
          this.reset();
          this.activeJointCount = 0;
          return 0;
        }

        const simCount = Math.min(joints.length, Math.max(0, maxJoints | 0));
        if (simCount <= 0) {
          if (this.wasActive) this.reset();
          this.wasActive = false;
          this.activeJointCount = 0;
          return 0;
        }

        if (simCount < joints.length) {
          for (let r = simCount; r < joints.length; r++) {
            const idleJt = joints[r];
            idleJt.bone.quaternion.copy(idleJt.initialLocalRotation);
          }
        }

        const clampedDt = Math.min(0.05, dtSeconds);
        const hz = Math.max(30, Math.min(180, Number(stepHz) || 60));
        const substeps = clampedDt <= (1.15 / hz) ? 1 : Math.min(4, Math.ceil(clampedDt * hz));
        const subDt = clampedDt / substeps;
        const dragExp = subDt * 60;

        for (let stepIdx = 0; stepIdx < substeps; stepIdx++) {
          refreshCenterInverses();
          for (let i = 0; i < simCount; i++) {
            const jt = joints[i];
            const bone = jt.bone;
            const parentMat = bone.parent ? bone.parent.matrixWorld : tmpIdentity;

            tmpMatA.multiplyMatrices(parentMat, jt.initialLocalMatrix);
            tmpMatInv.copy(tmpMatA).invert();
            tmpPosA.setFromMatrixPosition(bone.matrixWorld);

            const boneWorldScale = matrixWorldUniformScale(bone.matrixWorld);
            if (jt.child) {
              tmpPosB.setFromMatrixPosition(jt.child.matrixWorld);
            } else {
              tmpPosB.copy(jt.initialLocalChildPosition).applyMatrix4(bone.matrixWorld);
            }
            const worldBoneLength = tmpPosB.distanceTo(tmpPosA);
            if (!(worldBoneLength > 1e-6)) continue;

            tmpAxis.copy(jt.boneAxis).transformDirection(tmpMatA);
            const dragFactor = jt.dragForce >= 1 ? 0 : Math.pow(Math.max(0, 1 - jt.dragForce), dragExp);

            tmpInertia.subVectors(jt.currentTail, jt.prevTail).multiplyScalar(dragFactor);
            tmpNextTail.copy(jt.currentTail).add(tmpInertia);
            if (jt.center) {
              tmpNextTail.applyMatrix4(jt.center.matrixWorld);
            }
            tmpNextTail.addScaledVector(tmpAxis, jt.stiffness * subDt);
            tmpNextTail.addScaledVector(jt.gravityDir, jt.gravityPower * subDt);

            tmpNextTail.sub(tmpPosA);
            if (tmpNextTail.lengthSq() > 1e-12) {
              tmpNextTail.normalize().multiplyScalar(worldBoneLength).add(tmpPosA);
            } else {
              tmpNextTail.copy(tmpPosA).addScaledVector(tmpAxis, worldBoneLength);
            }

            const worldHitRadius = jt.hitRadius * boneWorldScale;
            const cols = jt.colliders;
            for (let c = 0; c < cols.length; c++) {
              const col = cols[c];
              const colMat = col.node.matrixWorld;
              const colScale = matrixWorldUniformScale(colMat);
              let dist = 0;
              if (col.type === 'sphere') {
                tmpColHead.copy(col.offset).applyMatrix4(colMat);
                const rWorld = col.radius * colScale;
                tmpColDelta.subVectors(tmpNextTail, tmpColHead);
                const len = tmpColDelta.length();
                dist = col.inside ? (rWorld - worldHitRadius - len) : (len - worldHitRadius - rWorld);
                if (dist < 0) {
                  if (len > 1e-8) {
                    tmpColDelta.multiplyScalar(1 / len);
                    if (col.inside) tmpColDelta.negate();
                  } else {
                    tmpColDelta.set(0, 1, 0);
                  }
                  tmpNextTail.addScaledVector(tmpColDelta, -dist);
                }
              } else if (col.type === 'capsule') {
                tmpColHead.copy(col.offset).applyMatrix4(colMat);
                tmpColTail.copy(col.tail).applyMatrix4(colMat);
                tmpColSeg.subVectors(tmpColTail, tmpColHead);
                const segLenSq = tmpColSeg.lengthSq();
                tmpColDelta.subVectors(tmpNextTail, tmpColHead);
                if (segLenSq > 1e-10) {
                  const dot = tmpColSeg.dot(tmpColDelta);
                  if (dot >= segLenSq) {
                    tmpColDelta.sub(tmpColSeg);
                  } else if (dot > 0) {
                    tmpColDelta.addScaledVector(tmpColSeg, -(dot / segLenSq));
                  }
                }
                const rWorld = col.radius * colScale;
                const len = tmpColDelta.length();
                dist = col.inside ? (rWorld - worldHitRadius - len) : (len - worldHitRadius - rWorld);
                if (dist < 0) {
                  if (len > 1e-8) {
                    tmpColDelta.multiplyScalar(1 / len);
                    if (col.inside) tmpColDelta.negate();
                  } else {
                    tmpColDelta.set(0, 1, 0);
                  }
                  tmpNextTail.addScaledVector(tmpColDelta, -dist);
                }
              } else if (col.type === 'plane') {
                tmpColHead.copy(col.offset).applyMatrix4(colMat);
                tmpColNormal.copy(col.normal).transformDirection(colMat);
                tmpColDelta.subVectors(tmpNextTail, tmpColHead);
                dist = tmpColDelta.dot(tmpColNormal) - worldHitRadius;
                if (dist < 0) {
                  tmpNextTail.addScaledVector(tmpColNormal, -dist);
                }
              }
              if (dist < 0) {
                tmpNextTail.sub(tmpPosA);
                if (tmpNextTail.lengthSq() > 1e-12) {
                  tmpNextTail.normalize().multiplyScalar(worldBoneLength).add(tmpPosA);
                } else {
                  tmpNextTail.copy(tmpPosA).addScaledVector(tmpAxis, worldBoneLength);
                }
              }
            }

            if (dynamicSpheres && dynamicSpheres.length > 0) {
              for (let dsIdx = 0; dsIdx < dynamicSpheres.length; dsIdx++) {
                const ds = dynamicSpheres[dsIdx];
                tmpColDelta.subVectors(tmpNextTail, ds.pos);
                const dLen = tmpColDelta.length();
                const dDist = dLen - worldHitRadius - ds.radius;
                if (dDist < 0) {
                  if (dLen > 1e-8) {
                    tmpColDelta.multiplyScalar(1 / dLen);
                  } else {
                    tmpColDelta.set(0, 1, 0);
                  }
                  tmpNextTail.addScaledVector(tmpColDelta, -dDist);
                  tmpNextTail.sub(tmpPosA);
                  if (tmpNextTail.lengthSq() > 1e-12) {
                    tmpNextTail.normalize().multiplyScalar(worldBoneLength).add(tmpPosA);
                  } else {
                    tmpNextTail.copy(tmpPosA).addScaledVector(tmpAxis, worldBoneLength);
                  }
                }
              }
            }

            jt.prevTail.copy(jt.currentTail);
            if (jt.center) {
              jt.currentTail.copy(tmpNextTail).applyMatrix4(getCenterInverse(jt.center));
            } else {
              jt.currentTail.copy(tmpNextTail);
            }

            tmpPosB.copy(tmpNextTail).applyMatrix4(tmpMatInv);
            if (tmpPosB.lengthSq() > 1e-12) {
              tmpPosB.normalize();
              bone.quaternion.setFromUnitVectors(jt.boneAxis, tmpPosB).premultiply(jt.initialLocalRotation);
            }
            bone.updateMatrix();
            bone.matrixWorld.multiplyMatrices(parentMat, bone.matrix);
          }

          for (let lc = 0; lc < leafChildren.length; lc++) {
            const childObj = leafChildren[lc];
            if (childObj.parent) {
              tmpMatB.copy(childObj.parent.matrixWorld);
              childObj.updateMatrix();
              childObj.matrixWorld.multiplyMatrices(tmpMatB, childObj.matrix);
              if (childObj.children && childObj.children.length > 0) {
                childObj.updateMatrixWorld(true);
              }
            }
          }
        }

        this.wasActive = true;
        this.activeJointCount = simCount;
        return simCount;
      }
    };

    return runtime;
  }

  function validateHumanoidRig(boneMap) {
    if (!boneMap || typeof boneMap !== 'object') {
      return { valid: false, missing: ['hips', 'head'], score: 0 };
    }
    const required = ['hips', 'head'];
    const missing = [];
    for (let i = 0; i < required.length; i++) {
      if (boneMap[required[i]] === undefined || boneMap[required[i]] === null) missing.push(required[i]);
    }
    const core = [
      'hips', 'spine', 'head',
      'leftUpperArm', 'leftLowerArm', 'leftHand',
      'rightUpperArm', 'rightLowerArm', 'rightHand',
      'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg'
    ];
    let score = 0;
    const has = function (k) { return boneMap[k] !== undefined && boneMap[k] !== null; };
    for (let j = 0; j < core.length; j++) {
      if (has(core[j])) score++;
    }

    const hasArms = has('leftUpperArm') && has('rightUpperArm');
    const hasLegs = has('leftUpperLeg') && has('rightUpperLeg');
    const valid = missing.length === 0 && (hasArms || hasLegs || has('spine'));
    return { valid, missing, score };
  }

  function detectFacingYaw(leftPos, rightPos, headPos, hipsPos, formatHint) {
    if (leftPos && rightPos) {
      const lx = leftPos.x - rightPos.x;
      const ly = leftPos.y - rightPos.y;
      const lz = leftPos.z - rightPos.z;
      let upx = 0, upy = 1, upz = 0;
      if (headPos && hipsPos) {
        const ux = headPos.x - hipsPos.x;
        const uy = headPos.y - hipsPos.y;
        const uz = headPos.z - hipsPos.z;
        const ulen = Math.hypot(ux, uy, uz);
        if (ulen > 1e-4) {
          upx = ux / ulen;
          upy = uy / ulen;
          upz = uz / ulen;
        }
      }

      let fx = ly * upz - lz * upy;
      let fz = lx * upy - ly * upx;
      const flen = Math.hypot(fx, fz);
      if (flen > 1e-4) {
        fx /= flen;
        fz /= flen;

        const angle = Math.atan2(fx, -fz);

        const snapped = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(angle - snapped) < 0.15) return snapped;
        return angle;
      }
    }
    if (formatHint === 'vrm0') return 0;
    return Math.PI;
  }

  function computeAutoScale(avatarEyeHeight, targetEyeHeight, minScale, maxScale) {
    const lo = typeof minScale === 'number' ? minScale : 0.5;
    const hi = typeof maxScale === 'number' ? maxScale : 2.2;
    if (!(avatarEyeHeight > 0.2) || !(targetEyeHeight > 0.2)) return 1;
    const s = targetEyeHeight / avatarEyeHeight;
    if (s < lo) return lo;
    if (s > hi) return hi;
    return s;
  }

  function solveTwoBoneIK(rootPos, targetPos, poleHint, len1, len2, outElbow) {
    const dx = targetPos.x - rootPos.x;
    const dy = targetPos.y - rootPos.y;
    const dz = targetPos.z - rootPos.z;
    const rawDist = Math.hypot(dx, dy, dz);

    const l1 = Math.max(1e-4, len1);
    const l2 = Math.max(1e-4, len2);
    const minDist = Math.max(0.01, Math.abs(l1 - l2) + 0.002);
    const maxDist = (l1 + l2) * 0.999;

    let dirX, dirY, dirZ;
    if (rawDist < 1e-6) {
      dirX = 0;
      dirY = -1;
      dirZ = 0;
    } else {
      dirX = dx / rawDist;
      dirY = dy / rawDist;
      dirZ = dz / rawDist;
    }

    const d = Math.min(Math.max(rawDist, minDist), maxDist);

    let cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    cosA = Math.min(1, Math.max(-1, cosA));
    const along = l1 * cosA;
    const perp = Math.sqrt(Math.max(0, l1 * l1 - along * along));

    const px = poleHint ? poleHint.x : 0;
    const py = poleHint ? poleHint.y : 0;
    const pz = poleHint ? poleHint.z : 1;
    const dot = px * dirX + py * dirY + pz * dirZ;
    let bx = px - dot * dirX;
    let by = py - dot * dirY;
    let bz = pz - dot * dirZ;
    let bLen = Math.hypot(bx, by, bz);

    if (bLen < 1e-5) {

      const ax = Math.abs(dirY) < 0.9 ? 0 : 1;
      const ay = Math.abs(dirY) < 0.9 ? 1 : 0;
      const az = 0;
      bx = ay * dirZ - az * dirY;
      by = az * dirX - ax * dirZ;
      bz = ax * dirY - ay * dirX;
      bLen = Math.hypot(bx, by, bz) || 1;
    }
    bx /= bLen;
    by /= bLen;
    bz /= bLen;

    const ex = rootPos.x + dirX * along + bx * perp;
    const ey = rootPos.y + dirY * along + by * perp;
    const ez = rootPos.z + dirZ * along + bz * perp;

    const elbow = outElbow || { x: 0, y: 0, z: 0 };
    elbow.x = ex;
    elbow.y = ey;
    elbow.z = ez;

    const end = {
      x: rootPos.x + dirX * d,
      y: rootPos.y + dirY * d,
      z: rootPos.z + dirZ * d
    };

    let cosKnee = (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2);
    cosKnee = Math.min(1, Math.max(-1, cosKnee));

    return {
      elbow,
      end,
      reachRatio: rawDist / (l1 + l2),
      bendAngle: Math.PI - Math.acos(cosKnee)
    };
  }

  function computeNaturalElbowPole(side, shoulderPos, handPos, forward, right, up) {
    const relX = handPos.x - shoulderPos.x;
    const relY = handPos.y - shoulderPos.y;
    const relZ = handPos.z - shoulderPos.z;

    const heightNorm = Math.max(-1, Math.min(1, relY / 0.45));
    const fwdProj = relX * forward.x + relY * forward.y + relZ * forward.z;
    const crossProj = (relX * right.x + relY * right.y + relZ * right.z) * side;

    const outWeight = 0.65 + (heightNorm > 0 ? heightNorm * 0.25 : 0) + (crossProj < 0 ? Math.min(0.4, -crossProj) : 0);
    const backWeight = 0.55 + Math.max(0, fwdProj * 0.4);
    const downWeight = 0.65 - Math.max(0, heightNorm * 0.35);

    const px = side * right.x * outWeight - forward.x * backWeight - up.x * downWeight;
    const py = side * right.y * outWeight - forward.y * backWeight - up.y * downWeight;
    const pz = side * right.z * outWeight - forward.z * backWeight - up.z * downWeight;
    const len = Math.hypot(px, py, pz) || 1;
    return { x: px / len, y: py / len, z: pz / len };
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function computeBodyYaw(headYaw, currentBodyYaw, maxNeckYaw, dt, followSpeed, isMoving) {
    const diff = wrapAngle(headYaw - currentBodyYaw);
    const deadzone = isMoving ? Math.min(maxNeckYaw * 0.25, 0.15) : maxNeckYaw;
    let excess = 0;
    if (diff > deadzone) excess = diff - deadzone;
    else if (diff < -deadzone) excess = diff + deadzone;
    else if (isMoving) excess = diff * 0.6;

    const rate = Math.max(0.1, followSpeed || 7);
    const alpha = 1 - Math.exp(-rate * Math.max(0, dt || 0.016));
    return wrapAngle(currentBodyYaw + excess * alpha);
  }

  function classifyHeadTriangles(indices, skinIndexArray, skinWeightArray, headJointSet, weightThreshold) {
    const thresh = typeof weightThreshold === 'number' ? weightThreshold : 0.05;
    const headIndices = [];
    const bodyIndices = [];
    const triCount = Math.floor(indices.length / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      let isHead = false;
      const verts = [i0, i1, i2];
      for (let c = 0; c < 3 && !isHead; c++) {
        const base = verts[c] * 4;
        for (let k = 0; k < 4; k++) {
          const jIdx = skinIndexArray[base + k];
          const w = skinWeightArray[base + k];
          if (w > thresh && headJointSet.has(jIdx)) {
            isHead = true;
            break;
          }
        }
      }
      if (isHead) {
        headIndices.push(i0, i1, i2);
      } else {
        bodyIndices.push(i0, i1, i2);
      }
    }

    return { headIndices, bodyIndices };
  }

  function disposeObject3D(root) {
    if (!root) return;
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    root.traverse(function (obj) {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (!m) continue;
          materials.add(m);
          const keys = Object.keys(m);
          for (let k = 0; k < keys.length; k++) {
            const val = m[keys[k]];
            if (val && val.isTexture) textures.add(val);
          }
        }
      }
    });

    textures.forEach(function (tex) { if (tex.dispose) tex.dispose(); });
    materials.forEach(function (mat) { if (mat.dispose) mat.dispose(); });
    geometries.forEach(function (geo) { if (geo.dispose) geo.dispose(); });
  }

  function buildRobotRig(THREE, thirdPersonLayer) {
    const root = new THREE.Group();
    root.name = 'AWRobotAvatar';

    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x263448,
      roughness: 0.42,
      metalness: 0.38
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x162030,
      roughness: 0.55,
      metalness: 0.5
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x7cffd5,
      emissive: 0x4de6b8,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.1
    });

    function mkBone(name, parent, x, y, z) {
      const b = new THREE.Bone();
      b.name = name;
      b.position.set(x, y, z);
      parent.add(b);
      return b;
    }

    function mkMesh(geo, mat, parent, x, y, z, layer) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x || 0, y || 0, z || 0);
      m.castShadow = true;
      m.receiveShadow = true;
      if (typeof layer === 'number') m.layers.set(layer);
      parent.add(m);
      return m;
    }

    const bones = {};
    bones.head = mkBone('head', root, 0, -0.095, 0);

    const headLayer = typeof thirdPersonLayer === 'number' ? thirdPersonLayer : THIRD_PERSON_LAYER_DEFAULT;
    mkMesh(new THREE.BoxGeometry(0.19, 0.21, 0.20), chassisMat, bones.head, 0, 0.095, 0, headLayer);

    mkMesh(new THREE.BoxGeometry(0.16, 0.055, 0.025), accentMat, bones.head, 0, 0.095, -0.098, headLayer);

    mkMesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12), trimMat, bones.head, -0.105, 0.095, 0, headLayer).rotation.z = Math.PI / 2;
    mkMesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12), trimMat, bones.head, 0.105, 0.095, 0, headLayer).rotation.z = Math.PI / 2;

    return {
      scene: root,
      bones,
      format: 'robot',
      firstPerson: {
        eyeOffset: { x: 0, y: 0.095, z: 0 },
        meshAnnotations: []
      }
    };
  }

  function resolveHumanoidBones(_THREE, gltf, parsed) {
    const bones = {};
    const nodeMap = {};
    const meshNodeMap = {};

    const associations = gltf && gltf.parser && gltf.parser.associations;
    if (associations && typeof associations.forEach === 'function') {
      associations.forEach(function (assoc, obj) {
        if (!assoc || !obj) return;
        if (typeof assoc.nodes === 'number' && !nodeMap[assoc.nodes]) {
          nodeMap[assoc.nodes] = obj;
        }
        if (typeof assoc.meshes === 'number') {
          if (!meshNodeMap[assoc.meshes]) meshNodeMap[assoc.meshes] = [];
          meshNodeMap[assoc.meshes].push(obj);
        }
      });
    }

    const keys = Object.keys(parsed.boneNodeIndices || {});
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const idx = parsed.boneNodeIndices[k];
      if (nodeMap[idx]) {
        bones[k] = nodeMap[idx];
      }
    }

    const sceneRoot = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (sceneRoot) {
      const skeletonBones = [];
      sceneRoot.traverse(function (obj) {
        if (obj.isSkinnedMesh && obj.skeleton && obj.skeleton.bones) {
          for (let b = 0; b < obj.skeleton.bones.length; b++) {
            skeletonBones.push(obj.skeleton.bones[b]);
          }
        }
      });
      const legacyThumbSeen = { left: false, right: false };
      function assignResolvedBone(obj) {
        if (!obj || !obj.name) return;
        const m = matchBoneAlias(obj.name);
        if (!m) return;
        if (m === 'leftThumbProximal' || m === 'rightThumbProximal') {
          const side = m === 'leftThumbProximal' ? 'left' : 'right';
          const metaKey = side + 'ThumbMetacarpal';
          const isLegacyIntermediate = /thumb[\s_.-]*intermediate/i.test(obj.name);
          if (isLegacyIntermediate) {
            legacyThumbSeen[side] = true;
            if (bones[m] && !bones[metaKey]) {
              bones[metaKey] = bones[m];
            }
            bones[m] = obj;
            return;
          }
          if (legacyThumbSeen[side] && !bones[metaKey]) {
            bones[metaKey] = obj;
            return;
          }
        }
        if (!bones[m]) bones[m] = obj;
      }
      for (let sb = 0; sb < skeletonBones.length; sb++) {
        assignResolvedBone(skeletonBones[sb]);
      }
      sceneRoot.traverse(function (obj) {
        if (!obj.name || obj.isSkinnedMesh) return;
        if (skeletonBones.length > 0) {
          if (obj.isMesh) return;
          if (obj.children && obj.children.some(function (ch) { return ch.isSkinnedMesh; })) return;
        }
        assignResolvedBone(obj);
      });
    }

    return { bones, nodeMap, meshNodeMap };
  }

  function setupFirstPersonVisibility(THREE, modelRoot, bones, firstPersonMeta, nodeMap, meshNodeMap, thirdPersonLayer, firstPersonOnlyLayer, hideHead) {
    const tpLayer = hideHead ? thirdPersonLayer : 0;
    const fpLayer = hideHead ? firstPersonOnlyLayer : 0;

    const headObjSet = new Set();
    if (bones.head) {
      bones.head.traverse(function (o) { headObjSet.add(o); });
    }

    if (bones.neck) headObjSet.add(bones.neck);

    const meshRules = new Map();
    if (firstPersonMeta && Array.isArray(firstPersonMeta.meshAnnotations)) {
      for (let i = 0; i < firstPersonMeta.meshAnnotations.length; i++) {
        const ann = firstPersonMeta.meshAnnotations[i];
        const rule = ann.type || 'auto';
        if (typeof ann.node === 'number' && nodeMap && nodeMap[ann.node]) {
          nodeMap[ann.node].traverse(function (o) {
            if (o.isMesh) meshRules.set(o, rule);
          });
        } else if (typeof ann.mesh === 'number' && meshNodeMap && meshNodeMap[ann.mesh]) {
          const arr = meshNodeMap[ann.mesh];
          for (let j = 0; j < arr.length; j++) {
            arr[j].traverse(function (o) {
              if (o.isMesh) meshRules.set(o, rule);
            });
          }
        }
      }
    }

    const meshes = [];
    modelRoot.traverse(function (obj) {
      if (obj.isMesh) meshes.push(obj);
    });

    const headMeshes = [];
    const fpOnlyMeshes = [];
    const spawnedClones = [];
    const cloneSourceMap = new Map();

    for (let m = 0; m < meshes.length; m++) {
      const mesh = meshes[m];
      mesh.frustumCulled = false;

      const explicitRule = meshRules.get(mesh);
      if (explicitRule === 'both') {
        mesh.layers.set(0);
        continue;
      }
      if (explicitRule === 'thirdpersononly') {
        mesh.layers.set(tpLayer);
        headMeshes.push(mesh);
        continue;
      }
      if (explicitRule === 'firstpersononly') {
        mesh.layers.set(fpLayer);
        fpOnlyMeshes.push(mesh);
        continue;
      }

      if (headObjSet.has(mesh)) {
        mesh.layers.set(tpLayer);
        headMeshes.push(mesh);
        continue;
      }

      if (mesh.isSkinnedMesh && mesh.skeleton && mesh.geometry && headObjSet.size > 0) {
        const skinIdxAttr = mesh.geometry.getAttribute('skinIndex');
        const skinWgtAttr = mesh.geometry.getAttribute('skinWeight');
        if (skinIdxAttr && skinWgtAttr) {
          const headJointIndices = new Set();
          const skBones = mesh.skeleton.bones;
          for (let b = 0; b < skBones.length; b++) {
            if (headObjSet.has(skBones[b])) headJointIndices.add(b);
          }

          if (headJointIndices.size > 0) {
            const indexAttr = mesh.geometry.getIndex();
            let indices;
            if (indexAttr) {
              indices = indexAttr.array;
            } else {
              const count = mesh.geometry.getAttribute('position').count;
              indices = new Uint32Array(count);
              for (let v = 0; v < count; v++) indices[v] = v;
            }

            const split = classifyHeadTriangles(indices, skinIdxAttr.array, skinWgtAttr.array, headJointIndices, 0.05);

            if (split.headIndices.length > 0 && split.bodyIndices.length === 0) {

              mesh.layers.set(tpLayer);
              headMeshes.push(mesh);
            } else if (split.headIndices.length > 0 && split.bodyIndices.length > 0) {

              const bodyGeo = mesh.geometry.clone();
              bodyGeo.setIndex(split.bodyIndices);
              bodyGeo.clearGroups();

              const headGeo = mesh.geometry.clone();
              headGeo.setIndex(split.headIndices);
              headGeo.clearGroups();

              mesh.geometry.dispose();
              mesh.geometry = bodyGeo;
              mesh.layers.set(0);

              const headMesh = new THREE.SkinnedMesh(headGeo, mesh.material);
              headMesh.name = (mesh.name || 'mesh') + '_headFP';
              headMesh.position.copy(mesh.position);
              headMesh.quaternion.copy(mesh.quaternion);
              headMesh.scale.copy(mesh.scale);
              headMesh.frustumCulled = false;
              headMesh.castShadow = mesh.castShadow;
              headMesh.receiveShadow = mesh.receiveShadow;
              headMesh.bind(mesh.skeleton, mesh.bindMatrix);
              headMesh.layers.set(tpLayer);
              if (mesh.parent) mesh.parent.add(headMesh);
              headMeshes.push(headMesh);
              spawnedClones.push(headMesh);
              cloneSourceMap.set(mesh, headMesh);
            }
          }
        }
      }
    }

    return {
      headMeshes,
      fpOnlyMeshes,
      spawnedClones,
      cloneSourceMap
    };
  }

  function captureBindPose(THREE, wrapper, modelRoot, bones, firstPersonMeta, format) {
    wrapper.position.set(0, 0, 0);
    wrapper.quaternion.identity();
    wrapper.scale.set(1, 1, 1);
    modelRoot.position.set(0, 0, 0);
    modelRoot.quaternion.identity();
    modelRoot.scale.set(1, 1, 1);
    wrapper.updateMatrixWorld(true);

    const leftArmPos = bones.leftUpperArm ? new THREE.Vector3().setFromMatrixPosition(bones.leftUpperArm.matrixWorld) : null;
    const rightArmPos = bones.rightUpperArm ? new THREE.Vector3().setFromMatrixPosition(bones.rightUpperArm.matrixWorld) : null;
    const headPos0 = bones.head ? new THREE.Vector3().setFromMatrixPosition(bones.head.matrixWorld) : null;
    const hipsPos0 = bones.hips ? new THREE.Vector3().setFromMatrixPosition(bones.hips.matrixWorld) : null;

    const facingYaw = detectFacingYaw(leftArmPos, rightArmPos, headPos0, hipsPos0, format);
    modelRoot.rotation.set(0, facingYaw, 0);
    wrapper.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(modelRoot);
    let floorY = isFinite(box.min.y) ? box.min.y : 0;
    if (bones.leftFoot || bones.rightFoot) {
      let footY = Infinity;
      if (bones.leftFoot) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftFoot.matrixWorld).y);
      if (bones.rightFoot) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightFoot.matrixWorld).y);
      if (bones.leftToes) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftToes.matrixWorld).y);
      if (bones.rightToes) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightToes.matrixWorld).y);

      if (!isFinite(floorY) || Math.abs(floorY) > 2.0) floorY = isFinite(footY) ? footY : 0;
    }
    modelRoot.position.y = -floorY;
    wrapper.updateMatrixWorld(true);

    const invWrapper = new THREE.Matrix4().copy(wrapper.matrixWorld).invert();
    const rest = {};
    const boneKeys = Object.keys(bones);
    for (let i = 0; i < boneKeys.length; i++) {
      const k = boneKeys[i];
      const b = bones[k];
      if (!b) continue;
      const localMat = new THREE.Matrix4().multiplyMatrices(invWrapper, b.matrixWorld);
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      localMat.decompose(pos, quat, scl);
      rest[k] = {
        bone: b,
        localPos: b.position.clone(),
        localQuat: b.quaternion.clone(),
        worldPos: pos,
        worldQuat: quat,
        invWorldQuat: quat.clone().invert()
      };
    }

    function measureSegment(fromKey, toKey, fallbackDir) {
      if (rest[fromKey] && rest[toKey]) {
        const v = new THREE.Vector3().subVectors(rest[toKey].worldPos, rest[fromKey].worldPos);
        const len = v.length();
        if (len > 1e-4) {
          return { dir: v.clone().divideScalar(len), len };
        }
      }
      return { dir: fallbackDir.clone().normalize(), len: 0.25 };
    }

    const segments = {
      leftUpperArm: measureSegment('leftUpperArm', 'leftLowerArm', new THREE.Vector3(-1, 0, 0)),
      leftLowerArm: measureSegment('leftLowerArm', 'leftHand', new THREE.Vector3(-1, 0, 0)),
      rightUpperArm: measureSegment('rightUpperArm', 'rightLowerArm', new THREE.Vector3(1, 0, 0)),
      rightLowerArm: measureSegment('rightLowerArm', 'rightHand', new THREE.Vector3(1, 0, 0)),
      leftUpperLeg: measureSegment('leftUpperLeg', 'leftLowerLeg', new THREE.Vector3(0, -1, 0)),
      leftLowerLeg: measureSegment('leftLowerLeg', 'leftFoot', new THREE.Vector3(0, -1, 0)),
      rightUpperLeg: measureSegment('rightUpperLeg', 'rightLowerLeg', new THREE.Vector3(0, -1, 0)),
      rightLowerLeg: measureSegment('rightLowerLeg', 'rightFoot', new THREE.Vector3(0, -1, 0))
    };

    function measureHandAxes(side) {
      const handKey = side + 'Hand';
      const lowerKey = side + 'LowerArm';
      const midKey = side + 'MiddleProximal';
      const idxKey = side + 'IndexProximal';
      let fwd;
      if (rest[handKey] && rest[midKey]) {
        fwd = new THREE.Vector3().subVectors(rest[midKey].worldPos, rest[handKey].worldPos);
      } else if (rest[handKey] && rest[idxKey]) {
        fwd = new THREE.Vector3().subVectors(rest[idxKey].worldPos, rest[handKey].worldPos);
      } else if (rest[handKey] && rest[lowerKey]) {
        fwd = new THREE.Vector3().subVectors(rest[handKey].worldPos, rest[lowerKey].worldPos);
      } else {
        fwd = new THREE.Vector3(side === 'left' ? -1 : 1, 0, 0);
      }
      if (fwd.lengthSq() < 1e-6) fwd.set(side === 'left' ? -1 : 1, 0, 0);
      fwd.normalize();

      let up = new THREE.Vector3(0, 1, 0);
      if (Math.abs(fwd.dot(up)) > 0.92) up.set(0, 0, -1);
      const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
      up = new THREE.Vector3().crossVectors(right, fwd).normalize();

      const basisMat = new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate());
      const basisQuat = new THREE.Quaternion().setFromRotationMatrix(basisMat);
      return { forward: fwd, up, basisQuat, invBasisQuat: basisQuat.clone().invert() };
    }

    const handAxes = {
      left: measureHandAxes('left'),
      right: measureHandAxes('right')
    };

    function measureHandFingers(side) {
      const sideSign = side === 'left' ? -1 : 1;
      const handKey = side + 'Hand';
      const handRest = rest[handKey];
      const handFwd = handAxes[side].forward.clone();

      let ulnarToRadial = null;
      const idxKey = side + 'IndexProximal';
      const midKey = side + 'MiddleProximal';
      const ringKey = side + 'RingProximal';
      const litKey = side + 'LittleProximal';
      const thumbKey = side + 'ThumbMetacarpal';
      const radialRest = rest[idxKey] || rest[thumbKey] || rest[midKey];
      const ulnarRest = rest[litKey] || rest[ringKey] || rest[midKey];
      if (radialRest && ulnarRest && radialRest !== ulnarRest) {
        const diff = new THREE.Vector3().subVectors(radialRest.worldPos, ulnarRest.worldPos);
        diff.addScaledVector(handFwd, -diff.dot(handFwd));
        if (diff.lengthSq() > 1e-8) {
          ulnarToRadial = diff.normalize();
        }
      }
      if (!ulnarToRadial) {
        ulnarToRadial = new THREE.Vector3(0, 0, -1);
        ulnarToRadial.addScaledVector(handFwd, -ulnarToRadial.dot(handFwd));
        if (ulnarToRadial.lengthSq() > 1e-8) ulnarToRadial.normalize();
        else ulnarToRadial.set(sideSign, 0, 0);
      }

      const palmInward = new THREE.Vector3();
      if (side === 'left') {
        palmInward.crossVectors(handFwd, ulnarToRadial);
      } else {
        palmInward.crossVectors(ulnarToRadial, handFwd);
      }
      if (palmInward.lengthSq() > 1e-8) {
        palmInward.normalize();
      } else {
        palmInward.set(0, -1, 0);
        palmInward.addScaledVector(handFwd, -palmInward.dot(handFwd));
        if (palmInward.lengthSq() > 1e-8) palmInward.normalize();
        else palmInward.set(0, 0, -1);
      }

      const thumbTargetDir = ulnarToRadial.clone().multiplyScalar(-0.75).addScaledVector(palmInward, 0.65);
      if (thumbTargetDir.lengthSq() > 1e-8) thumbTargetDir.normalize();
      else thumbTargetDir.copy(palmInward);

      const palmOffsetLocal = new THREE.Vector3();
      if (handRest) {
        const midProx = rest[midKey] || rest[idxKey];
        if (midProx) {
          const halfVec = new THREE.Vector3().subVectors(midProx.worldPos, handRest.worldPos).multiplyScalar(0.6);
          palmOffsetLocal.copy(halfVec).applyQuaternion(handRest.invWorldQuat);
        } else {
          palmOffsetLocal.copy(handFwd).multiplyScalar(0.045).applyQuaternion(handRest.invWorldQuat);
        }
      }

      const chains = {};
      let boneCount = 0;
      for (let f = 0; f < FINGER_NAMES.length; f++) {
        const fname = FINGER_NAMES[f];
        const defs = FINGER_CHAIN_DEFS[fname];
        const entries = [];
        let prevWorldDir = null;
        for (let d = 0; d < defs.length; d++) {
          const bKey = side + defs[d].suffix;
          const bRest = rest[bKey];
          if (!bRest) continue;
          let boneDir = null;
          if (d + 1 < defs.length) {
            const nextRest = rest[side + defs[d + 1].suffix];
            if (nextRest) {
              const v = new THREE.Vector3().subVectors(nextRest.worldPos, bRest.worldPos);
              if (v.lengthSq() > 1e-8) boneDir = v.normalize();
            }
          }
          if (!boneDir && bRest.bone.children && bRest.bone.children.length > 0) {
            const childWorld = new THREE.Vector3().setFromMatrixPosition(bRest.bone.children[0].matrixWorld);
            childWorld.applyMatrix4(invWrapper);
            const v2 = childWorld.sub(bRest.worldPos);
            if (v2.lengthSq() > 1e-8) boneDir = v2.normalize();
          }
          if (!boneDir) {
            boneDir = prevWorldDir ? prevWorldDir.clone() : handFwd.clone();
          }
          prevWorldDir = boneDir;

          const inwardTarget = fname === 'thumb' ? thumbTargetDir : palmInward;
          const worldAxis = new THREE.Vector3().crossVectors(boneDir, inwardTarget);
          if (worldAxis.lengthSq() < 1e-8) {
            worldAxis.crossVectors(handFwd, inwardTarget);
          }
          if (worldAxis.lengthSq() < 1e-8) {
            worldAxis.copy(ulnarToRadial).multiplyScalar(side === 'left' ? -1 : 1);
          } else {
            worldAxis.normalize();
          }

          const localCurlAxis = worldAxis.clone().applyQuaternion(bRest.invWorldQuat).normalize();
          entries.push({
            key: bKey,
            bone: bRest.bone,
            restLocalQuat: bRest.localQuat.clone(),
            localCurlAxis,
            worldCurlAxis: worldAxis,
            maxAngle: defs[d].maxAngle
          });
          boneCount++;
        }
        chains[fname] = entries;
      }

      return {
        palmInward,
        ulnarToRadial,
        palmOffsetLocal,
        chains,
        boneCount
      };
    }

    const fingers = {
      left: measureHandFingers('left'),
      right: measureHandFingers('right')
    };

    const headY = rest.head ? rest.head.worldPos.y : 1.46;
    const topY = isFinite(box.max.y) ? (box.max.y - floorY) : (headY + 0.18);
    const headSpan = Math.max(0.12, topY - headY);
    const defaultEyeOffY = Math.max(0.06, Math.min(headSpan * 0.45, headY * 0.35));
    let eyeHeight = headY + defaultEyeOffY;
    const eyeOffsetLocal = new THREE.Vector3(0, defaultEyeOffY, 0);

    if (rest.leftEye && rest.rightEye) {
      eyeHeight = 0.5 * (rest.leftEye.worldPos.y + rest.rightEye.worldPos.y);
      eyeOffsetLocal.set(
        0.5 * (rest.leftEye.worldPos.x + rest.rightEye.worldPos.x) - rest.head.worldPos.x,
        eyeHeight - headY,
        0.5 * (rest.leftEye.worldPos.z + rest.rightEye.worldPos.z) - rest.head.worldPos.z
      );
    } else if (firstPersonMeta && firstPersonMeta.eyeOffset && rest.head) {

      const off = new THREE.Vector3(
        firstPersonMeta.eyeOffset.x || 0,
        firstPersonMeta.eyeOffset.y || 0,
        firstPersonMeta.eyeOffset.z || 0
      );
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), facingYaw);
      eyeOffsetLocal.copy(off);
      eyeHeight = headY + Math.max(0.03, off.y);
    }

    const hipsY = rest.hips ? rest.hips.worldPos.y : 0.92;
    const shoulderWidth = (rest.leftUpperArm && rest.rightUpperArm)
      ? Math.abs(rest.leftUpperArm.worldPos.x - rest.rightUpperArm.worldPos.x)
      : 0.32;
    const footStanceX = (rest.leftFoot && rest.rightFoot)
      ? 0.5 * Math.abs(rest.leftFoot.worldPos.x - rest.rightFoot.worldPos.x)
      : 0.10;

    let eyeForwardOffset = 0.05;
    if (rest.head && ((rest.leftEye && rest.rightEye) || (firstPersonMeta && firstPersonMeta.eyeOffset && Math.abs(eyeOffsetLocal.z) > 1e-4))) {
      const measuredEyeFwd = -(rest.head.worldPos.z + eyeOffsetLocal.z);
      if (isFinite(measuredEyeFwd)) {
        eyeForwardOffset = Math.max(0, Math.min(0.09, measuredEyeFwd));
      }
    }

    return {
      facingYaw,
      floorY,
      eyeHeight,
      eyeOffsetLocal,
      eyeForwardOffset,
      hipsY,
      headToHipsY: headY - hipsY,
      shoulderWidth,
      footStanceX: Math.max(0.08, footStanceX),
      rest,
      segments,
      handAxes,
      fingers,
      fingerBoneCount: fingers.left.boneCount + fingers.right.boneCount
    };
  }

  function inspectGltfCompressionExtensions(input) {
    const result = { draco: false, meshopt: false, ktx2: false, extensions: [] };
    if (!input) return result;
    let bytes;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else {
      return result;
    }
    if (bytes.byteLength < 2) return result;
    let json = null;
    try {
      const dec = new TextDecoder('utf-8');
      if (bytes.byteLength >= 20 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) {
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const chunkLen = dv.getUint32(12, true);
        const chunkType = dv.getUint32(16, true);
        if (chunkType === 0x4e4f534a && 20 + chunkLen <= bytes.byteLength) {
          json = JSON.parse(dec.decode(bytes.subarray(20, 20 + chunkLen)));
        }
      } else {
        let firstNonWs = 0;
        while (firstNonWs < Math.min(bytes.byteLength, 32) && bytes[firstNonWs] <= 32) firstNonWs++;
        if (bytes[firstNonWs] === 0x7b) {
          json = JSON.parse(dec.decode(bytes));
        }
      }
    } catch (_err) {
      return result;
    }
    if (!json || typeof json !== 'object') return result;
    const seen = {};
    const lists = [json.extensionsUsed, json.extensionsRequired];
    for (let i = 0; i < lists.length; i++) {
      const arr = lists[i];
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        if (typeof arr[j] === 'string' && !seen[arr[j]]) {
          seen[arr[j]] = true;
          result.extensions.push(arr[j]);
        }
      }
    }
    result.draco = !!seen.KHR_draco_mesh_compression;
    result.meshopt = !!seen.EXT_meshopt_compression;
    result.ktx2 = !!seen.KHR_texture_basisu;
    return result;
  }

  const EXPLICIT_TOGGLE_RE = /^(toggle|prop|accessory)[_\-\s]+(.+)$/i;
  const PRIMARY_MESH_RE = /(?:^|[_\-\s.])(body|skin|torso|base|face|head|eye|eyes|eyelash|eyelashes|eyebrow|eyebrows|brow|brows|mouth|teeth|tongue|hair|bangs|scalp|cornea|iris|sclera|avatar|wear|cloth|clothes|outfit|dress|shirt|pants|skirt|shoes|socks|glove|gloves)(?:$|[_\-\s.\d])/i;

  function formatToggleLabel(rawName) {
    if (!rawName || typeof rawName !== 'string') return 'Accessory';
    const stripped = rawName.replace(/^(toggle|prop|accessory)[_\-\s]+/i, '');
    const spaced = stripped
      .replace(/[_-]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();
    return spaced || rawName.trim();
  }

  function discoverAvatarToggles(modelRoot, bones, fpState) {
    if (!modelRoot) return [];
    const mappedBones = new Set();
    if (bones && typeof bones === 'object') {
      const bk = Object.keys(bones);
      for (let i = 0; i < bk.length; i++) {
        if (bones[bk[i]]) mappedBones.add(bones[bk[i]]);
      }
    }
    const spawnedSet = new Set(fpState && Array.isArray(fpState.spawnedClones) ? fpState.spawnedClones : []);
    const cloneSourceMap = fpState && fpState.cloneSourceMap ? fpState.cloneSourceMap : null;

    function containsHumanoidBone(node) {
      let found = false;
      node.traverse(function (o) {
        if (mappedBones.has(o)) found = true;
      });
      return found;
    }

    function collectLinkedClones(node) {
      const clones = [];
      if (!cloneSourceMap) return clones;
      node.traverse(function (o) {
        const cl = cloneSourceMap.get(o);
        if (cl) clones.push(cl);
      });
      return clones;
    }

    const allMeshes = [];
    modelRoot.traverse(function (o) {
      if (o.isMesh && !spawnedSet.has(o)) allMeshes.push(o);
    });

    const usedIds = {};
    function makeUniqueId(base) {
      let id = base || 'Toggle';
      if (!usedIds[id]) {
        usedIds[id] = 1;
        return id;
      }
      let n = 2;
      while (usedIds[id + '_' + n]) n++;
      id = id + '_' + n;
      usedIds[id] = 1;
      return id;
    }

    const entries = [];
    const coveredNodes = new Set();

    function markCovered(node) {
      node.traverse(function (o) { coveredNodes.add(o); });
    }

    modelRoot.traverse(function (obj) {
      if (obj === modelRoot || spawnedSet.has(obj) || coveredNodes.has(obj)) return;
      if (!obj.name || !EXPLICIT_TOGGLE_RE.test(obj.name)) return;
      if (containsHumanoidBone(obj)) return;
      let hasRenderable = false;
      obj.traverse(function (ch) {
        if (ch.isMesh && !spawnedSet.has(ch)) hasRenderable = true;
      });
      if (!hasRenderable) return;
      if (entries.length >= 16) return;
      entries.push({
        id: makeUniqueId(obj.name.trim()),
        label: formatToggleLabel(obj.name),
        node: obj,
        clones: collectLinkedClones(obj),
        visible: obj.visible !== false
      });
      markCovered(obj);
    });

    if (allMeshes.length > 1 && entries.length < 16) {
      for (let m = 0; m < allMeshes.length; m++) {
        if (entries.length >= 16) break;
        const mesh = allMeshes[m];
        if (coveredNodes.has(mesh)) continue;
        const rawName = (mesh.name || '').trim();
        if (!rawName || PRIMARY_MESH_RE.test(rawName)) continue;
        if (containsHumanoidBone(mesh)) continue;
        entries.push({
          id: makeUniqueId(rawName),
          label: formatToggleLabel(rawName),
          node: mesh,
          clones: collectLinkedClones(mesh),
          visible: mesh.visible !== false
        });
        markCovered(mesh);
      }
    }

    return entries;
  }

  function registerComponents(AF, THREE) {
    if (!AF || !THREE) return;

    const _v1 = new THREE.Vector3();
    const _v4 = new THREE.Vector3();
    const _v5 = new THREE.Vector3();
    const _q1 = new THREE.Quaternion();
    const _q3 = new THREE.Quaternion();
    const _q4 = new THREE.Quaternion();
    const _m1 = new THREE.Matrix4();
    const _m2 = new THREE.Matrix4();
    const _e1 = new THREE.Euler(0, 0, 0, 'YXZ');
    const _upAxis = new THREE.Vector3(0, 1, 0);
    const _fwdAxis = new THREE.Vector3(0, 0, -1);
    const _rightAxis = new THREE.Vector3(1, 0, 0);

    const DRACO_DECODER_PATH = 'https://cdn.jsdelivr.net/npm/three@0.184.0/examples/jsm/libs/draco/gltf/';
    const KTX2_TRANSCODER_PATH = 'https://cdn.jsdelivr.net/npm/three@0.184.0/examples/jsm/libs/basis/';
    const MESHOPT_DECODER_URL = 'https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/meshopt_decoder.js';
    const MESHOPT_DECODER_SRI = 'sha384-8/5Wd41XTwfxh0YUoXTP6pxOoJ3aAY0FGLn2Q5ydAGcE/3eVYw68jYqJW4k6vizi';

    let sharedDracoLoader = null;
    const sharedKtx2Loaders = new WeakMap();
    let meshoptLoadPromise = null;

    function getSharedDracoLoader() {
      if (sharedDracoLoader) return sharedDracoLoader;
      if (typeof THREE.DRACOLoader !== 'function') return null;
      const dl = new THREE.DRACOLoader();
      dl.setDecoderPath(DRACO_DECODER_PATH);
      sharedDracoLoader = dl;
      return dl;
    }

    function getSharedKtx2Loader(sceneEl) {
      if (typeof THREE.KTX2Loader !== 'function') return null;
      const renderer = sceneEl && sceneEl.renderer ? sceneEl.renderer : null;
      if (renderer) {
        const cached = sharedKtx2Loaders.get(renderer);
        if (cached) return cached;
      }
      const kl = new THREE.KTX2Loader();
      kl.setTranscoderPath(KTX2_TRANSCODER_PATH);
      if (renderer) {
        try {
          kl.detectSupport(renderer);
        } catch (_err) {
        }
        sharedKtx2Loaders.set(renderer, kl);
      }
      return kl;
    }

    function ensureMeshoptDecoder() {
      const g = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
      const existing = THREE.MeshoptDecoder || g.MeshoptDecoder;
      if (existing) {
        return existing.ready ? existing.ready.then(function () { return existing; }) : Promise.resolve(existing);
      }
      if (meshoptLoadPromise) return meshoptLoadPromise;
      if (typeof document === 'undefined' || !document.head) {
        return Promise.reject(new Error('MeshoptDecoder unavailable in non-DOM environment'));
      }
      meshoptLoadPromise = new Promise(function (resolve, reject) {
        const script = document.createElement('script');
        script.src = MESHOPT_DECODER_URL;
        script.integrity = MESHOPT_DECODER_SRI;
        script.crossOrigin = 'anonymous';
        script.async = true;
        script.onload = function () {
          const dec = THREE.MeshoptDecoder || g.MeshoptDecoder;
          if (!dec) {
            meshoptLoadPromise = null;
            reject(new Error('MeshoptDecoder script did not expose MeshoptDecoder'));
            return;
          }
          if (dec.ready && typeof dec.ready.then === 'function') {
            dec.ready.then(function () { resolve(dec); }, function (err) {
              meshoptLoadPromise = null;
              reject(err);
            });
          } else {
            resolve(dec);
          }
        };
        script.onerror = function () {
          meshoptLoadPromise = null;
          reject(new Error('Failed to fetch MeshoptDecoder script'));
        };
        document.head.appendChild(script);
      });
      return meshoptLoadPromise;
    }

    function createVrmAwareLoader() {
      const loader = new THREE.GLTFLoader();
      const vrmExts = ['VRM', 'VRMC_vrm', 'VRMC_materials_mtoon', 'VRMC_springBone', 'VRMC_springBone_extended_collider', 'VRMC_node_constraint'];
      for (let i = 0; i < vrmExts.length; i++) {
        (function (extName) {
          loader.register(function () { return { name: extName }; });
        })(vrmExts[i]);
      }
      return loader;
    }

    function createConfiguredLoader(sceneEl, compFlags) {
      const loader = createVrmAwareLoader();
      if (!compFlags) return Promise.resolve(loader);
      const tasks = [];

      if (compFlags.draco) {
        const dl = getSharedDracoLoader();
        if (dl && typeof loader.setDRACOLoader === 'function') {
          loader.setDRACOLoader(dl);
        } else if (typeof console !== 'undefined' && console.warn) {
          console.warn('[aw-avatar] KHR_draco_mesh_compression requested but DRACOLoader is unavailable.');
        }
      }

      if (compFlags.ktx2) {
        const kl = getSharedKtx2Loader(sceneEl);
        if (kl && typeof loader.setKTX2Loader === 'function') {
          loader.setKTX2Loader(kl);
        } else if (typeof console !== 'undefined' && console.warn) {
          console.warn('[aw-avatar] KHR_texture_basisu requested but KTX2Loader is unavailable.');
        }
      }

      if (compFlags.meshopt) {
        tasks.push(
          ensureMeshoptDecoder().then(function (dec) {
            if (dec && typeof loader.setMeshoptDecoder === 'function') {
              loader.setMeshoptDecoder(dec);
            }
          }).catch(function (err) {
            if (typeof console !== 'undefined' && console.warn) {
              console.warn('[aw-avatar] Failed to load MeshoptDecoder:', err && err.message ? err.message : err);
            }
          })
        );
      }

      if (tasks.length === 0) return Promise.resolve(loader);
      return Promise.all(tasks).then(function () { return loader; });
    }

    function parseSelectorProp(val) {
      if (!val) return '';
      if (typeof val === 'object' && val.nodeType === 1) return val;
      return String(val).trim();
    }

    function stringifySelectorProp(val) {
      if (!val) return '';
      if (typeof val === 'string') return val;
      if (val.id) return '#' + val.id;
      return '';
    }


    const DEFAULT_SPRING_BUDGET = {
      enabled: true,
      maxAvatars: 16,
      maxJointsPerAvatar: 160,
      stepHz: 90,
      maxDistance: 22,
      handColliders: true
    };
    const HAND_COLLIDER_RADIUS_BASE = 0.065;
    const HAND_COLLIDER_RANGE = 1.5;
    const springScenes = new WeakMap();
    const springCamPos = new THREE.Vector3();
    const springAvatarPos = new THREE.Vector3();
    const springHandTmp = new THREE.Vector3();

    function getSpringSceneState(sceneEl) {
      if (!sceneEl) return null;
      let st = springScenes.get(sceneEl);
      if (!st) {
        st = {
          budget: Object.assign({}, DEFAULT_SPRING_BUDGET),
          avatars: new Set(),
          activeSet: new Set(),
          handColliders: new Map(),
          lastScheduleTime: -1,
          activeJoints: 0
        };
        springScenes.set(sceneEl, st);
      }
      return st;
    }

    function updateAvatarHandColliders(sceneEl, avatarComp) {
      const st = getSpringSceneState(sceneEl);
      if (!st || !avatarComp) return;
      if (avatarComp._standProxy || avatarComp._mirrorHidden || !avatarComp._wrapper || !avatarComp.el.object3D || !avatarComp.el.object3D.visible) {
        st.handColliders.delete(avatarComp);
        return;
      }
      let rec = st.handColliders.get(avatarComp);
      if (!rec) {
        rec = {
          left: { active: false, pos: new THREE.Vector3(), radius: HAND_COLLIDER_RADIUS_BASE },
          right: { active: false, pos: new THREE.Vector3(), radius: HAND_COLLIDER_RADIUS_BASE }
        };
        st.handColliders.set(avatarComp, rec);
      }
      const scale = Math.max(0.25, Math.min(2.5, avatarComp._scale || 1));
      const radius = HAND_COLLIDER_RADIUS_BASE * scale;
      const sides = ['left', 'right'];
      for (let i = 0; i < sides.length; i++) {
        const side = sides[i];
        const slot = rec[side];
        slot.radius = radius;
        const handBone = avatarComp._bones && avatarComp._bones[side + 'Hand'];
        const ctrlEl = side === 'left' ? avatarComp._leftEl : avatarComp._rightEl;
        const tracked = side === 'left' ? avatarComp._trackedLeft : avatarComp._trackedRight;
        if (handBone) {
          handBone.updateMatrixWorld(false);
          const fingerInfo = avatarComp._bind && avatarComp._bind.fingers && avatarComp._bind.fingers[side];
          if (fingerInfo && fingerInfo.palmOffsetLocal && fingerInfo.palmOffsetLocal.lengthSq() > 1e-8) {
            slot.pos.copy(fingerInfo.palmOffsetLocal).applyMatrix4(handBone.matrixWorld);
          } else {
            slot.pos.setFromMatrixPosition(handBone.matrixWorld);
          }
          slot.active = true;
        } else if (tracked && ctrlEl && ctrlEl.object3D) {
          ctrlEl.object3D.updateMatrixWorld(false);
          slot.pos.setFromMatrixPosition(ctrlEl.object3D.matrixWorld);
          slot.active = true;
        } else {
          slot.active = false;
        }
      }
    }

    function unregisterAvatarHandColliders(sceneEl, avatarComp) {
      const st = getSpringSceneState(sceneEl);
      if (st && avatarComp) st.handColliders.delete(avatarComp);
    }

    function gatherNearbyHandColliders(st, avatarComp, outList) {
      outList.length = 0;
      if (!st || !st.budget.handColliders || st.handColliders.size === 0) return outList;
      let centerRef = null;
      if (avatarComp._bones && avatarComp._bones.head) {
        avatarComp._bones.head.updateMatrixWorld(false);
        centerRef = springHandTmp.setFromMatrixPosition(avatarComp._bones.head.matrixWorld);
      } else if (avatarComp._wrapper) {
        centerRef = springHandTmp.setFromMatrixPosition(avatarComp._wrapper.matrixWorld);
      }
      const maxRange = HAND_COLLIDER_RANGE + (avatarComp._scale || 1) * 0.6;
      const maxRangeSq = maxRange * maxRange;
      st.handColliders.forEach(function (rec) {
        if (rec.left.active) {
          if (!centerRef || rec.left.pos.distanceToSquared(centerRef) <= maxRangeSq) {
            outList.push(rec.left);
          }
        }
        if (rec.right.active) {
          if (!centerRef || rec.right.pos.distanceToSquared(centerRef) <= maxRangeSq) {
            outList.push(rec.right);
          }
        }
      });
      return outList;
    }

    function registerSpringAvatar(sceneEl, avatarComp) {
      const st = getSpringSceneState(sceneEl);
      if (st && avatarComp) st.avatars.add(avatarComp);
    }

    function unregisterSpringAvatar(sceneEl, avatarComp) {
      const st = getSpringSceneState(sceneEl);
      if (st && avatarComp) {
        st.avatars.delete(avatarComp);
        st.activeSet.delete(avatarComp);
      }
    }

    function scheduleSpringAvatars(sceneEl, nowMs) {
      const st = getSpringSceneState(sceneEl);
      if (!st) return null;
      if (st.lastScheduleTime >= 0 && Math.abs(nowMs - st.lastScheduleTime) < 4) {
        return st;
      }
      st.lastScheduleTime = nowMs;
      st.activeSet.clear();

      const budget = st.budget;
      if (!budget.enabled || budget.maxAvatars <= 0 || budget.maxJointsPerAvatar <= 0) {
        st.activeJoints = 0;
        return st;
      }

      const cam = sceneEl && sceneEl.camera ? sceneEl.camera : null;
      const hasCam = !!cam;
      if (hasCam) {
        cam.updateMatrixWorld(false);
        springCamPos.setFromMatrixPosition(cam.matrixWorld);
      }

      const candidates = [];
      st.avatars.forEach(function (av) {
        if (!av || !av._springBones || !av.data || !av.data.springBone) return;
        const isLocal = !!av.data.firstPersonHide && !av._standProxy;
        let dist = 0;
        if (!isLocal && hasCam && av._wrapper) {
          springAvatarPos.setFromMatrixPosition(av._wrapper.matrixWorld);
          dist = springAvatarPos.distanceTo(springCamPos);
          if (dist > budget.maxDistance) return;
        }
        candidates.push({ av, priority: isLocal ? -1 : dist });
      });

      candidates.sort(function (a, b) { return a.priority - b.priority; });
      const limit = Math.min(candidates.length, budget.maxAvatars);
      let activeJoints = 0;
      for (let i = 0; i < limit; i++) {
        const av = candidates[i].av;
        st.activeSet.add(av);
        activeJoints += Math.min(av._springBones.joints.length, budget.maxJointsPerAvatar);
      }
      st.activeJoints = activeJoints;
      return st;
    }

    springBones.setBudget = function (sceneEl, opts) {
      const st = getSpringSceneState(sceneEl);
      if (!st || !opts || typeof opts !== 'object') return;
      if (typeof opts.enabled === 'boolean') st.budget.enabled = opts.enabled;
      if (typeof opts.maxAvatars === 'number' && Number.isFinite(opts.maxAvatars)) {
        st.budget.maxAvatars = Math.max(0, Math.min(64, Math.round(opts.maxAvatars)));
      }
      if (typeof opts.maxJointsPerAvatar === 'number' && Number.isFinite(opts.maxJointsPerAvatar)) {
        st.budget.maxJointsPerAvatar = Math.max(0, Math.min(512, Math.round(opts.maxJointsPerAvatar)));
      }
      if (typeof opts.stepHz === 'number' && Number.isFinite(opts.stepHz)) {
        st.budget.stepHz = Math.max(30, Math.min(180, Math.round(opts.stepHz)));
      }
      if (typeof opts.maxDistance === 'number' && Number.isFinite(opts.maxDistance)) {
        st.budget.maxDistance = Math.max(2, Math.min(100, opts.maxDistance));
      }
      if (typeof opts.handColliders === 'boolean') {
        st.budget.handColliders = opts.handColliders;
      }
      st.lastScheduleTime = -1;
    };

    springBones.getBudget = function (sceneEl) {
      const st = getSpringSceneState(sceneEl);
      return st ? Object.assign({}, st.budget) : Object.assign({}, DEFAULT_SPRING_BUDGET);
    };

    springBones.getStats = function (sceneEl) {
      const st = getSpringSceneState(sceneEl);
      if (!st) {
        return Object.assign({}, DEFAULT_SPRING_BUDGET, {
          registeredAvatars: 0,
          activeAvatars: 0,
          activeJoints: 0,
          totalJoints: 0,
          activeHandColliders: 0
        });
      }
      let totalJoints = 0;
      let activeJoints = 0;
      let activeAvatars = 0;
      st.avatars.forEach(function (av) {
        if (!av || !av._springBones) return;
        totalJoints += av._springBones.joints.length;
        if (av._springBones.wasActive) {
          activeAvatars++;
          activeJoints += av._springBones.activeJointCount;
        }
      });
      let activeHandColliders = 0;
      if (st.budget.handColliders) {
        st.handColliders.forEach(function (rec) {
          if (rec.left.active) activeHandColliders++;
          if (rec.right.active) activeHandColliders++;
        });
      }
      return {
        enabled: st.budget.enabled,
        maxAvatars: st.budget.maxAvatars,
        maxJointsPerAvatar: st.budget.maxJointsPerAvatar,
        stepHz: st.budget.stepHz,
        maxDistance: st.budget.maxDistance,
        handColliders: st.budget.handColliders,
        registeredAvatars: st.avatars.size,
        activeAvatars,
        activeJoints,
        totalJoints,
        activeHandColliders
      };
    };

    if (!AF.components['aw-avatar']) {
      AF.registerComponent('aw-avatar', {
        schema: {
          src: { type: 'string', default: '' },
          camera: { default: '', parse: parseSelectorProp, stringify: stringifySelectorProp },
          leftHand: { default: '', parse: parseSelectorProp, stringify: stringifySelectorProp },
          rightHand: { default: '', parse: parseSelectorProp, stringify: stringifySelectorProp },
          autoScale: { type: 'boolean', default: true },
          height: { type: 'number', default: 0 },
          firstPersonHide: { type: 'boolean', default: true },
          thirdPersonLayer: { type: 'int', default: THIRD_PERSON_LAYER_DEFAULT },
          firstPersonOnlyLayer: { type: 'int', default: FIRST_PERSON_ONLY_LAYER_DEFAULT },
          trackHands: { type: 'string', default: 'auto', oneOf: ['auto', 'always', 'never'] },
          idleAnimation: { type: 'boolean', default: true },
          walkCycle: { type: 'boolean', default: true },
          headOffset: { type: 'vec3', default: { x: 0, y: 0, z: 0.20 } },
          springBone: { type: 'boolean', default: true }
        },

        init: function () {
          this._standProxy = this.el.hasAttribute('data-aw-stand-proxy');
          this._loadGen = 0;
          this._loader = createVrmAwareLoader();
          this._wrapper = new THREE.Group();
          this._wrapper.name = 'aw-avatar-root';
          this.el.setObject3D('aw-avatar', this._wrapper);

          this._modelRoot = null;
          this._bones = null;
          this._bind = null;
          this._fpState = null;
          this._constraints = [];
          this._springBones = null;
          this._animMixer = null;
          this._animationTrackCount = 0;
          this._toggles = [];
          this._nearbyHandColliders = [];
          this._handState = {
            left: {
              gesture: 'neutral',
              source: 'gesture',
              target: Object.assign({}, HAND_GESTURES.neutral),
              current: Object.assign({}, HAND_GESTURES.neutral)
            },
            right: {
              gesture: 'neutral',
              source: 'gesture',
              target: Object.assign({}, HAND_GESTURES.neutral),
              current: Object.assign({}, HAND_GESTURES.neutral)
            }
          };
          this._format = 'none';
          this._isFallback = false;
          this._scale = 1;
          this._standingEyeHeight = 1.6;
          this._calibratedVR = false;

          this._bodyYaw = 0;
          this._hasBodyYaw = false;
          this._mirrorHidden = false;
          this._visibleBeforeMirror = true;
          this._idleTime = 0;
          this._walkPhase = 0;
          this._walkBlend = 0;
          this._leftTrackBlend = 0;
          this._rightTrackBlend = 0;
          this._trackedLeft = false;
          this._trackedRight = false;
          this._prevRigWorldPos = new THREE.Vector3();
          this._hasPrevRigPos = false;

          this._cameraEl = null;
          this._leftEl = null;
          this._rightEl = null;

          this._onEnterVR = this._onEnterVR.bind(this);
          this._onExitVR = this._onExitVR.bind(this);

          if (this.el.sceneEl) {
            this.el.sceneEl.addEventListener('enter-vr', this._onEnterVR);
            this.el.sceneEl.addEventListener('exit-vr', this._onExitVR);
          }

          this._resolveRigChildren();
        },

        update: function (oldData) {
          this._resolveRigChildren();

          if (!oldData || oldData.src !== this.data.src) {
            this.load(this.data.src);
          } else if (oldData.firstPersonHide !== this.data.firstPersonHide ||
            oldData.thirdPersonLayer !== this.data.thirdPersonLayer) {
            this.setFirstPersonHide(this.data.firstPersonHide);
          }

          if (oldData && (oldData.height !== this.data.height || oldData.autoScale !== this.data.autoScale)) {
            this._applyScale();
          }
        },

        remove: function () {
          this._loadGen++;
          if (this.el.sceneEl) {
            this.el.sceneEl.removeEventListener('enter-vr', this._onEnterVR);
            this.el.sceneEl.removeEventListener('exit-vr', this._onExitVR);
          }
          this._clearCurrentModel();
          this.el.removeObject3D('aw-avatar');
        },

        _resolveSelector: function (val) {
          if (!val) return null;
          if (typeof val === 'object' && val.nodeType === 1) return val;
          if (typeof val !== 'string') return null;
          const sel = val.trim();
          if (!sel) return null;
          try {
            const localMatch = this.el.querySelector(sel);
            if (localMatch) return localMatch;
            if (typeof document !== 'undefined') {
              return document.querySelector(sel);
            }
          } catch (_err) {
          }
          return null;
        },

        _resolveRigChildren: function () {
          const el = this.el;
          this._cameraEl = this._resolveSelector(this.data.camera) ||
            el.querySelector('#camera') ||
            el.querySelector('[camera], a-camera') ||
            (el.sceneEl && el.sceneEl.camera && el.sceneEl.camera.el) ||
            null;

          this._leftEl = this._resolveSelector(this.data.leftHand) ||
            el.querySelector('#left') ||
            el.querySelector('[laser-controls*="left"], [hand-controls*="left"], [tracked-controls*="left"]') ||
            null;

          this._rightEl = this._resolveSelector(this.data.rightHand) ||
            el.querySelector('#right') ||
            el.querySelector('[laser-controls*="right"], [hand-controls*="right"], [tracked-controls*="right"]') ||
            null;
        },

        getAvatarRoot: function () {
          return this._wrapper || null;
        },

        setMirrorHidden: function (hidden) {
          if (!this._wrapper) return;
          if (hidden) {
            if (!this._mirrorHidden) {
              this._visibleBeforeMirror = this._wrapper.visible;
              this._mirrorHidden = true;
            }
            this._wrapper.visible = false;
          } else if (this._mirrorHidden) {
            this._wrapper.visible = this._visibleBeforeMirror !== false;
            this._mirrorHidden = false;
          }
        },

        _onEnterVR: function () {
          this._calibratedVR = false;
        },

        _onExitVR: function () {
          this._calibratedVR = false;
          this._standingEyeHeight = this.data.height > 0 ? this.data.height : 1.6;
          this._applyScale();
        },

        _clearCurrentModel: function () {
          if (this._animMixer) {
            this._animMixer.stopAllAction();
            if (this._modelRoot) this._animMixer.uncacheRoot(this._modelRoot);
            this._animMixer = null;
          }
          this._animationTrackCount = 0;
          this._toggles = [];
          unregisterAvatarHandColliders(this.el.sceneEl, this);
          if (this._modelRoot) {
            if (this._modelRoot.parent) this._modelRoot.parent.remove(this._modelRoot);
            disposeObject3D(this._modelRoot);
            this._modelRoot = null;
          }
          this._bones = null;
          this._bind = null;
          this._fpState = null;
          this._constraints = [];
          if (this._springBones) {
            unregisterSpringAvatar(this.el.sceneEl, this);
            this._springBones = null;
          }
          this._hasBodyYaw = false;
        },

        load: function (src) {
          const self = this;
          const gen = ++this._loadGen;
          const url = (src || '').trim();

          if (!url) {
            this._activateRobot('', false, 'empty-src');
            return;
          }

          function handleLoaded(gltf) {
            if (gen !== self._loadGen) {
              if (gltf && gltf.scene) disposeObject3D(gltf.scene);
              return;
            }
            self._onGltfLoaded(url, gltf);
          }

          function handleError(err) {
            if (gen !== self._loadGen) return;
            const reason = (err && err.message) ? err.message : 'load-error';
            self._activateRobot(url, true, reason);
          }

          if (typeof fetch !== 'function') {
            this._loader.load(url, handleLoaded, undefined, handleError);
            return;
          }

          fetch(url).then(function (resp) {
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            return resp.arrayBuffer();
          }).then(function (buffer) {
            if (gen !== self._loadGen) return;
            const comp = inspectGltfCompressionExtensions(buffer);
            return createConfiguredLoader(self.el.sceneEl, comp).then(function (loader) {
              if (gen !== self._loadGen) return;
              const resourcePath = THREE.LoaderUtils && typeof THREE.LoaderUtils.extractUrlBase === 'function'
                ? THREE.LoaderUtils.extractUrlBase(url)
                : '';
              loader.parse(buffer, resourcePath, handleLoaded, handleError);
            });
          }).catch(handleError);
        },

        _onGltfLoaded: function (src, gltf) {
          const sceneRoot = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
          if (!sceneRoot) {
            this._activateRobot(src, true, 'empty-scene');
            return;
          }

          let hasMesh = false;
          sceneRoot.traverse(function (o) { if (o.isMesh) hasMesh = true; });
          if (!hasMesh) {
            disposeObject3D(sceneRoot);
            this._activateRobot(src, true, 'no-meshes');
            return;
          }

          const json = (gltf.parser && gltf.parser.json) ? gltf.parser.json : null;
          const parsed = parseHumanoidFromGltfJson(json);
          const resolved = resolveHumanoidBones(THREE, gltf, parsed);
          const check = validateHumanoidRig(resolved.bones);

          if (!check.valid) {
            disposeObject3D(sceneRoot);
            this._activateRobot(src, true, 'unsupported-non-humanoid');
            return;
          }

          this._clearCurrentModel();
          this._modelRoot = sceneRoot;
          this._bones = resolved.bones;
          this._format = parsed.format;
          this._isFallback = false;

          const measurement = new THREE.Group();
          measurement.add(this._modelRoot);
          this._bind = captureBindPose(THREE, measurement, this._modelRoot, this._bones, parsed.firstPerson, parsed.format);
          this._wrapper.quaternion.identity();
          this._wrapper.add(this._modelRoot);
          this._constraints = buildRuntimeConstraints(THREE, parseNodeConstraintsFromGltfJson(json), resolved.nodeMap);
          this._springBones = buildRuntimeSpringBones(THREE, parseSpringBonesFromGltfJson(json), resolved.nodeMap, this._wrapper);
          if (this._springBones) {
            registerSpringAvatar(this.el.sceneEl, this);
          }

          this._fpState = setupFirstPersonVisibility(
            THREE,
            this._modelRoot,
            this._bones,
            parsed.firstPerson,
            resolved.nodeMap,
            resolved.meshNodeMap,
            this.data.thirdPersonLayer,
            this.data.firstPersonOnlyLayer,
            this.data.firstPersonHide
          );

          this._setupNonHumanoidAnimations(gltf);
          this._toggles = discoverAvatarToggles(this._modelRoot, this._bones, this._fpState);

          this._applyScale();

          this.el.emit('aw-avatar-loaded', {
            src,
            format: this._format,
            isFallback: false,
            boneCount: Object.keys(this._bones).length,
            fingerBoneCount: this._bind.fingerBoneCount || 0,
            springJointCount: this._springBones ? this._springBones.joints.length : 0,
            animationTrackCount: this._animationTrackCount,
            toggleCount: this._toggles.length,
            eyeHeight: this._bind.eyeHeight,
            scale: this._scale
          }, true);
        },

        _activateRobot: function (src, isFallback, reason) {
          this._clearCurrentModel();
          const robot = buildRobotRig(THREE, this.data.firstPersonHide ? this.data.thirdPersonLayer : 0);
          this._modelRoot = robot.scene;
          this._bones = robot.bones;
          this._format = 'robot';
          this._isFallback = !!isFallback;

          this._wrapper.add(this._modelRoot);
          this._bind = { eyeHeight: 1.6 };
          this._trackedLeft = this._trackedRight = this._hasPrevRigPos = false;

          const headMeshes = [];
          if (this._bones.head) {
            this._bones.head.traverse(function (o) {
              if (o.isMesh) headMeshes.push(o);
            });
          }
          this._fpState = { headMeshes, fpOnlyMeshes: [], spawnedClones: [] };
          this.setFirstPersonHide(this.data.firstPersonHide);
          this._applyScale();

          if (isFallback) {
            this.el.emit('aw-avatar-fallback', { src, reason }, true);
          }
          this.el.emit('aw-avatar-loaded', {
            src,
            format: 'robot',
            isFallback: !!isFallback,
            boneCount: Object.keys(this._bones).length,
            eyeHeight: this._bind.eyeHeight,
            scale: this._scale
          }, true);
        },

        setFirstPersonHide: function (enabled) {
          if (!this._fpState) return;
          const tpLayer = enabled ? this.data.thirdPersonLayer : 0;
          const fpLayer = enabled ? this.data.firstPersonOnlyLayer : 0;
          const hm = this._fpState.headMeshes;
          for (let i = 0; i < hm.length; i++) {
            hm[i].layers.set(tpLayer);
          }
          const fm = this._fpState.fpOnlyMeshes;
          for (let j = 0; j < fm.length; j++) {
            fm[j].layers.set(fpLayer);
          }
        },

        calibrate: function (targetEyeHeight) {
          if (typeof targetEyeHeight === 'number' && targetEyeHeight > 0.4) {
            this._standingEyeHeight = targetEyeHeight;
          } else {
            const camPose = this._getLocalPose(this._cameraEl, _v1, _q1);
            if (camPose && _v1.y > 0.6) {
              this._standingEyeHeight = _v1.y;
            }
          }
          this._applyScale();
          return this._scale;
        },

        _applyScale: function () {
          if (!this._bind) return;
          if (!this.data.autoScale) {
            this._scale = 1;
          } else {
            const target = this.data.height > 0 ? this.data.height : this._standingEyeHeight;
            this._scale = computeAutoScale(this._bind.eyeHeight, target, 0.25, 2.5);
          }
          this._wrapper.scale.setScalar(this._scale);
          if (this._springBones) this._springBones.needsReset = true;
        },

        resetSpringBones: function () {
          if (this._springBones) this._springBones.reset();
        },

        _setupNonHumanoidAnimations: function (gltf) {
          this._animMixer = null;
          this._animationTrackCount = 0;
          if (!gltf || !Array.isArray(gltf.animations) || gltf.animations.length === 0) return;
          if (typeof THREE.AnimationMixer !== 'function' || !THREE.PropertyBinding) return;

          const forbiddenNodes = new Set();
          forbiddenNodes.add(this._modelRoot);
          if (this._bones) {
            const bKeys = Object.keys(this._bones);
            for (let i = 0; i < bKeys.length; i++) {
              const b = this._bones[bKeys[i]];
              if (b) forbiddenNodes.add(b);
            }
            if (this._bones.hips) {
              let anc = this._bones.hips.parent;
              while (anc && anc !== this._modelRoot) {
                forbiddenNodes.add(anc);
                anc = anc.parent;
              }
            }
          }
          if (this._springBones && Array.isArray(this._springBones.joints)) {
            for (let s = 0; s < this._springBones.joints.length; s++) {
              const jt = this._springBones.joints[s];
              if (jt && jt.bone) forbiddenNodes.add(jt.bone);
            }
          }
          if (this._constraints) {
            for (let c = 0; c < this._constraints.length; c++) {
              if (this._constraints[c] && this._constraints[c].dst) {
                forbiddenNodes.add(this._constraints[c].dst);
              }
            }
          }

          let mixer = null;
          let trackTotal = 0;
          for (let a = 0; a < gltf.animations.length; a++) {
            const clip = gltf.animations[a];
            if (!clip || !Array.isArray(clip.tracks) || clip.tracks.length === 0) continue;
            const keptTracks = [];
            for (let t = 0; t < clip.tracks.length; t++) {
              const track = clip.tracks[t];
              if (!track || typeof track.name !== 'string') continue;
              let targetNode;
              try {
                const parsedTrack = THREE.PropertyBinding.parseTrackName(track.name);
                targetNode = parsedTrack && parsedTrack.nodeName
                  ? THREE.PropertyBinding.findNode(this._modelRoot, parsedTrack.nodeName)
                  : this._modelRoot;
              } catch (_err) {
                targetNode = null;
              }
              if (!targetNode || forbiddenNodes.has(targetNode)) continue;
              keptTracks.push(track);
            }
            if (keptTracks.length > 0) {
              if (!mixer) mixer = new THREE.AnimationMixer(this._modelRoot);
              const filteredClip = new THREE.AnimationClip(clip.name || ('anim_' + a), clip.duration, keptTracks);
              mixer.clipAction(filteredClip).play();
              trackTotal += keptTracks.length;
            }
          }
          this._animMixer = mixer;
          this._animationTrackCount = trackTotal;
        },

        setHandGesture: function (side, gesture) {
          if (typeof gesture !== 'string') return false;
          const canonical = HAND_GESTURE_LOOKUP[gesture.trim().toLowerCase()];
          if (!canonical) return false;
          const preset = HAND_GESTURES[canonical];
          const sides = side === 'both' ? ['left', 'right'] : (side === 'left' || side === 'right' ? [side] : []);
          if (sides.length === 0) return false;
          for (let i = 0; i < sides.length; i++) {
            const s = sides[i];
            const st = this._handState[s];
            st.gesture = canonical;
            st.source = 'gesture';
            for (let f = 0; f < FINGER_NAMES.length; f++) {
              const fn = FINGER_NAMES[f];
              st.target[fn] = preset[fn];
            }
            this.el.emit('aw-avatar-gesture', {
              side: s,
              gesture: canonical,
              curls: Object.assign({}, st.target)
            }, true);
          }
          return true;
        },

        setFingerCurls: function (side, curls) {
          if (!curls || typeof curls !== 'object') return false;
          const sides = side === 'both' ? ['left', 'right'] : (side === 'left' || side === 'right' ? [side] : []);
          if (sides.length === 0) return false;
          for (let i = 0; i < sides.length; i++) {
            const s = sides[i];
            const st = this._handState[s];
            let changed = false;
            for (let f = 0; f < FINGER_NAMES.length; f++) {
              const fn = FINGER_NAMES[f];
              if (typeof curls[fn] === 'number' && Number.isFinite(curls[fn])) {
                const clamped = Math.max(0, Math.min(1, curls[fn]));
                if (Math.abs(clamped - st.target[fn]) > 0.005) changed = true;
                st.target[fn] = clamped;
              }
            }
            if (changed || st.gesture !== 'custom') {
              st.gesture = 'custom';
              st.source = 'gesture';
              if (changed) {
                this.el.emit('aw-avatar-gesture', {
                  side: s,
                  gesture: 'custom',
                  curls: Object.assign({}, st.target)
                }, true);
              }
            }
          }
          return true;
        },

        getFingerBoneCount: function () {
          return (this._bind && typeof this._bind.fingerBoneCount === 'number') ? this._bind.fingerBoneCount : 0;
        },

        getHandState: function () {
          return {
            left: {
              gesture: this._handState.left.gesture,
              source: this._handState.left.source,
              curls: Object.assign({}, this._handState.left.current)
            },
            right: {
              gesture: this._handState.right.gesture,
              source: this._handState.right.source,
              curls: Object.assign({}, this._handState.right.current)
            }
          };
        },

        getToggles: function () {
          const out = [];
          for (let i = 0; i < this._toggles.length; i++) {
            const t = this._toggles[i];
            out.push({ id: t.id, label: t.label, visible: t.visible });
          }
          return out;
        },

        getToggleBitmask: function () {
          let mask = 0;
          const count = Math.min(16, this._toggles.length);
          for (let i = 0; i < count; i++) {
            if (this._toggles[i].visible) mask |= (1 << i);
          }
          return mask;
        },

        setToggle: function (id, visible) {
          if (typeof id !== 'string') return false;
          const vis = !!visible;
          for (let i = 0; i < this._toggles.length; i++) {
            const t = this._toggles[i];
            if (t.id === id) {
              const changed = t.visible !== vis;
              t.visible = vis;
              t.node.visible = vis;
              for (let c = 0; c < t.clones.length; c++) {
                t.clones[c].visible = vis;
              }
              if (changed) {
                this.el.emit('aw-avatar-toggle', {
                  id: t.id,
                  visible: vis,
                  bitmask: this.getToggleBitmask()
                }, true);
              }
              return true;
            }
          }
          return false;
        },

        applyToggleBitmask: function (bitmask) {
          if (typeof bitmask !== 'number' || !Number.isInteger(bitmask) || bitmask < 0 || bitmask > 65535) return false;
          const count = Math.min(16, this._toggles.length);
          for (let i = 0; i < count; i++) {
            const vis = Boolean((bitmask >> i) & 1);
            const t = this._toggles[i];
            if (t.visible !== vis) {
              t.visible = vis;
              t.node.visible = vis;
              for (let c = 0; c < t.clones.length; c++) {
                t.clones[c].visible = vis;
              }
            }
          }
          return true;
        },

        getState: function () {
          return {
            format: this._format,
            isFallback: this._isFallback,
            scale: this._scale,
            eyeHeight: this._bind ? this._bind.eyeHeight * this._scale : 0,
            trackedLeft: this._trackedLeft,
            trackedRight: this._trackedRight,
            bones: this._bones ? Object.keys(this._bones) : [],
            fingerBoneCount: this.getFingerBoneCount(),
            animationTrackCount: this._animationTrackCount,
            toggleCount: this._toggles.length,
            springJointCount: this._springBones ? this._springBones.joints.length : 0,
            springActiveJointCount: this._springBones ? this._springBones.activeJointCount : 0
          };
        },

        _getLocalPose: function (targetEl, outPos, outQuat) {
          if (!targetEl || !targetEl.object3D) return false;
          const rigObj = this.el.object3D;
          const obj = targetEl.object3D;
          if (obj.parent === rigObj) {
            outPos.copy(obj.position);
            outQuat.copy(obj.quaternion);
            return true;
          }
          rigObj.updateMatrixWorld(false);
          obj.updateMatrixWorld(false);
          _m1.copy(rigObj.matrixWorld).invert();
          _m2.multiplyMatrices(_m1, obj.matrixWorld);
          _m2.decompose(outPos, outQuat, _v5);
          return true;
        },

        _isControllerTracked: function (ctrlEl, localPos) {
          if (!ctrlEl || !ctrlEl.object3D) return false;
          if (this._standProxy) return Boolean(ctrlEl.object3D.visible);
          if (this.data.trackHands === 'never') return false;
          if (this.data.trackHands === 'always') return true;

          const tc = ctrlEl.components && (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
          if (tc && tc.controller) return true;

          const inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode'));
          if (inVR && localPos && localPos.lengthSq() > 1e-5) return true;

          return false;
        },

        _setBoneWorldDelta: function (key, deltaWorldQuat) {
          const info = this._bind.rest[key];
          if (!info) return;
          const bone = info.bone;
          if (!bone.parent) return;

          _q3.copy(deltaWorldQuat).multiply(info.worldQuat);

          bone.parent.updateMatrixWorld(false);
          _m1.copy(this._wrapper.matrixWorld).invert();
          _m2.multiplyMatrices(_m1, bone.parent.matrixWorld);
          _m2.decompose(_v5, _q4, _v4);

          bone.quaternion.copy(_q4).invert().multiply(_q3);
        },

        _getBoneWrapperPos: function (key, out) {
          const info = this._bind.rest[key];
          if (!info) return null;
          info.bone.updateMatrixWorld(false);
          out.setFromMatrixPosition(info.bone.matrixWorld);
          this._wrapper.worldToLocal(out);
          return out;
        },

        _solveLimbChain: function (upperKey, lowerKey, segUpper, segLower, targetWrapperPos, poleDir, restBendZ) {
          const upperRest = this._bind.rest[upperKey];
          const lowerRest = this._bind.rest[lowerKey];
          if (!upperRest || !lowerRest) return null;

          const rootPos = new THREE.Vector3();
          this._getBoneWrapperPos(upperKey, rootPos);

          const ik = solveTwoBoneIK(rootPos, targetWrapperPos, poleDir, segUpper.len, segLower.len);
          const elbowPos = new THREE.Vector3(ik.elbow.x, ik.elbow.y, ik.elbow.z);
          const endPos = new THREE.Vector3(ik.end.x, ik.end.y, ik.end.z);

          const uTarget = new THREE.Vector3().subVectors(elbowPos, rootPos).normalize();
          const uSwing = new THREE.Quaternion().setFromUnitVectors(segUpper.dir, uTarget);

          const restBendRef = new THREE.Vector3(0, 0, restBendZ === undefined ? 1 : restBendZ);
          if (Math.abs(segUpper.dir.dot(restBendRef)) > 0.9) restBendRef.set(0, 1, 0);
          const curRef = restBendRef.clone().applyQuaternion(uSwing);

          curRef.addScaledVector(uTarget, -curRef.dot(uTarget));
          const wantRef = new THREE.Vector3(poleDir.x, poleDir.y, poleDir.z);
          wantRef.addScaledVector(uTarget, -wantRef.dot(uTarget));

          let uDelta = uSwing;
          if (curRef.lengthSq() > 1e-6 && wantRef.lengthSq() > 1e-6) {
            curRef.normalize();
            wantRef.normalize();
            const twist = new THREE.Quaternion().setFromUnitVectors(curRef, wantRef);
            uDelta = twist.multiply(uSwing);
          }

          this._setBoneWorldDelta(upperKey, uDelta);
          upperRest.bone.updateMatrixWorld(true);

          const curElbow = new THREE.Vector3();
          this._getBoneWrapperPos(lowerKey, curElbow);
          const lTarget = new THREE.Vector3().subVectors(endPos, curElbow);
          if (lTarget.lengthSq() > 1e-8) {
            lTarget.normalize();
            const lFrom = segLower.dir.clone().applyQuaternion(uDelta).normalize();
            const lSwing = new THREE.Quaternion().setFromUnitVectors(lFrom, lTarget);
            const lDelta = lSwing.multiply(uDelta);
            this._setBoneWorldDelta(lowerKey, lDelta);
            lowerRest.bone.updateMatrixWorld(true);
            return lDelta;
          }
          return uDelta;
        },

        tick: function (_time, timeDelta) {
          if (!this._standProxy) this._updatePose(timeDelta);
        },

        _updatePose: function (timeDelta) {
          if (!this._bind || !this._bones || !this._modelRoot) return;
          if (!this._cameraEl) this._resolveRigChildren();

          const dt = Math.min(0.1, Math.max(0.001, (timeDelta || 16.6) / 1000));
          this._idleTime += dt;

          const headPos = new THREE.Vector3(0, 1.6, 0);
          const headQuat = new THREE.Quaternion();
          const hasCam = this._getLocalPose(this._cameraEl, headPos, headQuat);

          const inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode'));
          if (this.data.autoScale && this.data.height <= 0 && hasCam) {
            if (inVR && !this._calibratedVR && headPos.y > 0.9 && headPos.y < 2.4) {
              this._standingEyeHeight = headPos.y;
              this._calibratedVR = true;
              this._applyScale();
            } else if (!inVR && headPos.y > 0.9 && Math.abs(headPos.y - this._standingEyeHeight) > 0.05) {
              this._standingEyeHeight = headPos.y;
              this._applyScale();
            }
          }

          if (this._format === 'robot') {
            this._wrapper.position.copy(headPos);
            this._wrapper.quaternion.copy(headQuat);
            const lp = _v4;
            const lq = _q1;
            const hasL = this._getLocalPose(this._leftEl, lp, lq);
            this._trackedLeft = hasL && this._isControllerTracked(this._leftEl, lp);
            const hasR = this._getLocalPose(this._rightEl, lp, lq);
            this._trackedRight = hasR && this._isControllerTracked(this._rightEl, lp);
            updateAvatarHandColliders(this.el.sceneEl, this);
            return;
          }

          const rigWorldPos = _v1.setFromMatrixPosition(this.el.object3D.matrixWorld);
          let walkSpeed = 0;
          if (this._hasPrevRigPos) {
            const mvx = rigWorldPos.x - this._prevRigWorldPos.x;
            const mvz = rigWorldPos.z - this._prevRigWorldPos.z;
            walkSpeed = Math.hypot(mvx, mvz) / dt;
          }
          this._prevRigWorldPos.copy(rigWorldPos);
          this._hasPrevRigPos = true;

          const isMoving = this.data.walkCycle && walkSpeed > 0.15;
          const targetWalkBlend = isMoving ? Math.min(1, walkSpeed / 1.4) : 0;
          this._walkBlend += (targetWalkBlend - this._walkBlend) * (1 - Math.exp(-8 * dt));
          if (this._walkBlend > 0.01) {
            this._walkPhase += dt * (4.2 + Math.min(3.5, walkSpeed * 1.8));
          }

          _e1.setFromQuaternion(headQuat, 'YXZ');

          let headYaw = _e1.y;
          if (Math.abs(_e1.x) > 1.48) {
            const rightAxis = _rightAxis.clone().applyQuaternion(headQuat);
            headYaw = Math.atan2(-rightAxis.z, rightAxis.x);
          }
          const headPitch = Math.max(-1.25, Math.min(1.25, _e1.x));
          const headRoll = Math.max(-0.7, Math.min(0.7, _e1.z));

          if (!this._hasBodyYaw) {
            this._bodyYaw = headYaw;
            this._hasBodyYaw = true;
          } else {
            this._bodyYaw = computeBodyYaw(headYaw, this._bodyYaw, 0.55, dt, 7.5, isMoving);
          }
          const relYaw = wrapAngle(headYaw - this._bodyYaw);

          const scale = this._scale || 1;
          const invScale = 1 / scale;

          const bodyFwd = new THREE.Vector3(-Math.sin(this._bodyYaw), 0, -Math.cos(this._bodyYaw));
          const bodyRight = new THREE.Vector3(Math.cos(this._bodyYaw), 0, -Math.sin(this._bodyYaw));
          const off = this.data.headOffset;
          const backOffset = this.data.firstPersonHide
            ? (off.z || 0)
            : (this._bind.eyeForwardOffset !== undefined ? this._bind.eyeForwardOffset : 0.05) * scale;
          this._wrapper.position.set(
            headPos.x - bodyFwd.x * backOffset + bodyRight.x * (off.x || 0),
            (off.y || 0),
            headPos.z - bodyFwd.z * backOffset + bodyRight.z * (off.x || 0)
          );
          this._wrapper.rotation.set(0, this._bodyYaw, 0);
          this._wrapper.updateMatrixWorld(true);

          const desiredEyeY = headPos.y * invScale;
          const maxCrouch = Math.max(0.15, this._bind.hipsY * 0.52);
          const crouchDelta = Math.max(0, Math.min(maxCrouch, this._bind.eyeHeight - desiredEyeY));

          const breath = this.data.idleAnimation ? Math.sin(this._idleTime * 1.75) : 0;
          const walkBob = this._walkBlend * Math.abs(Math.sin(this._walkPhase)) * 0.025;

          const hipsInfo = this._bind.rest.hips;
          if (hipsInfo) {
            const hipsWorldY = this._bind.hipsY - crouchDelta + walkBob;

            const targetHipsWrapper = new THREE.Vector3(
              hipsInfo.worldPos.x,
              hipsWorldY,
              hipsInfo.worldPos.z + crouchDelta * 0.12
            );

            hipsInfo.bone.parent.updateMatrixWorld(false);
            const wPos = targetHipsWrapper.clone().applyMatrix4(this._wrapper.matrixWorld);
            hipsInfo.bone.parent.worldToLocal(wPos);
            hipsInfo.bone.position.copy(wPos);

            const hipsPitch = -crouchDelta * 0.35;
            const hipsRoll = this._walkBlend * Math.sin(this._walkPhase) * 0.03;
            const hipsDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(hipsPitch, 0, hipsRoll, 'YXZ'));
            this._setBoneWorldDelta('hips', hipsDelta);
            hipsInfo.bone.updateMatrixWorld(true);
          }

          const spineChain = [];
          if (this._bind.rest.spine) spineChain.push({ key: 'spine', wY: 0.16, wR: 0.10, breath: 0.008 });
          if (this._bind.rest.chest) spineChain.push({ key: 'chest', wY: 0.22, wR: 0.14, breath: 0.012 });
          if (this._bind.rest.upperChest) spineChain.push({ key: 'upperChest', wY: 0.18, wR: 0.12, breath: 0.006 });
          if (this._bind.rest.neck) spineChain.push({ key: 'neck', wY: 0.24, wR: 0.30, breath: 0 });

          let accYaw = 0, accRoll = 0;
          const chestDelta = new THREE.Quaternion();
          for (let sc = 0; sc < spineChain.length; sc++) {
            const seg = spineChain[sc];
            accYaw += relYaw * seg.wY;
            accRoll += headRoll * seg.wR;

            const bPitch = (seg.key === 'neck' ? headPitch * 0.35 : 0) + breath * seg.breath - crouchDelta * 0.12;
            const segDelta = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(bPitch, accYaw, accRoll, 'YXZ')
            );
            this._setBoneWorldDelta(seg.key, segDelta);
            this._bind.rest[seg.key].bone.updateMatrixWorld(true);
            if (seg.key === 'chest' || seg.key === 'upperChest' || seg.key === 'spine') {
              chestDelta.copy(segDelta);
            }
          }

          if (this._bind.rest.head) {
            const headDelta = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(headPitch, relYaw, headRoll, 'YXZ')
            );
            this._setBoneWorldDelta('head', headDelta);
            this._bind.rest.head.bone.updateMatrixWorld(true);
          }

          if (this._bind.rest.leftShoulder) {
            this._setBoneWorldDelta('leftShoulder', chestDelta);
            this._bind.rest.leftShoulder.bone.updateMatrixWorld(true);
          }
          if (this._bind.rest.rightShoulder) {
            this._setBoneWorldDelta('rightShoulder', chestDelta);
            this._bind.rest.rightShoulder.bone.updateMatrixWorld(true);
          }

          const chestFwd = _fwdAxis.clone().applyQuaternion(chestDelta).normalize();
          const chestRight = _rightAxis.clone().applyQuaternion(chestDelta).normalize();
          const chestUp = _upAxis.clone().applyQuaternion(chestDelta).normalize();

          this._updateArm('left', -1, this._leftEl, chestFwd, chestRight, chestUp, breath, dt);
          this._updateArm('right', 1, this._rightEl, chestFwd, chestRight, chestUp, breath, dt);

          this._updateFingers('left', this._leftEl, dt);
          this._updateFingers('right', this._rightEl, dt);

          this._updateLeg('left', -1, _fwdAxis, _rightAxis);
          this._updateLeg('right', 1, _fwdAxis, _rightAxis);

          if (this._animMixer) {
            this._animMixer.update(dt);
          }

          this._wrapper.updateMatrixWorld(true);
          updateAvatarHandColliders(this.el.sceneEl, this);

          if (this._constraints && this._constraints.length > 0) {
            applyRuntimeConstraints(THREE, this._constraints);
          }

          if (this._springBones) {
            if (!this.data.springBone) {
              if (this._springBones.wasActive) this._springBones.reset();
              this._springBones.wasActive = false;
              this._springBones.activeJointCount = 0;
            } else {
              const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const spState = scheduleSpringAvatars(this.el.sceneEl, nowMs);
              const budget = spState ? spState.budget : DEFAULT_SPRING_BUDGET;
              const allowed = !spState || spState.activeSet.has(this);
              if (allowed && budget.enabled && budget.maxJointsPerAvatar > 0) {
                if (timeDelta > 250) this._springBones.needsReset = true;
                const handCols = gatherNearbyHandColliders(spState, this, this._nearbyHandColliders);
                this._springBones.step(dt, budget.maxJointsPerAvatar, budget.stepHz, handCols);
              } else {
                if (this._springBones.wasActive) this._springBones.reset();
                this._springBones.wasActive = false;
                this._springBones.activeJointCount = 0;
                this._springBones.needsReset = true;
              }
            }
          }
        },

        _updateArm: function (sideName, sideSign, ctrlEl, chestFwd, chestRight, chestUp, breath, dt) {
          const upperKey = sideName + 'UpperArm';
          const lowerKey = sideName + 'LowerArm';
          const handKey = sideName + 'Hand';
          if (!this._bind.rest[upperKey] || !this._bind.rest[lowerKey]) return;

          const ctrlPos = new THREE.Vector3();
          const ctrlQuat = new THREE.Quaternion();
          const hasCtrl = this._getLocalPose(ctrlEl, ctrlPos, ctrlQuat);
          const isTracked = hasCtrl && this._isControllerTracked(ctrlEl, ctrlPos);

          if (sideName === 'left') this._trackedLeft = isTracked;
          else this._trackedRight = isTracked;

          const blendProp = sideName === 'left' ? '_leftTrackBlend' : '_rightTrackBlend';
          const targetBlend = isTracked ? 1 : 0;
          this[blendProp] += (targetBlend - this[blendProp]) * (1 - Math.exp(-12 * dt));
          const trackBlend = this[blendProp];

          const shoulderPos = new THREE.Vector3();
          this._getBoneWrapperPos(upperKey, shoulderPos);
          const armLen = this._bind.segments[upperKey].len + this._bind.segments[lowerKey].len;
          const swing = this._walkBlend * Math.sin(this._walkPhase + (sideSign < 0 ? Math.PI : 0)) * 0.16;

          const idleTarget = shoulderPos.clone()
            .addScaledVector(chestRight, sideSign * (0.065 + breath * 0.005))
            .addScaledVector(chestUp, -(armLen * 0.88))
            .addScaledVector(chestFwd, 0.08 + swing);

          const handTarget = idleTarget.clone();
          if (isTracked && hasCtrl) {
            const trackedWrapper = ctrlPos.clone();

            trackedWrapper.applyMatrix4(this.el.object3D.matrixWorld);
            this._wrapper.worldToLocal(trackedWrapper);
            handTarget.lerpVectors(idleTarget, trackedWrapper, Math.max(trackBlend, 0.85));
          }

          const pole = computeNaturalElbowPole(sideSign, shoulderPos, handTarget, chestFwd, chestRight, chestUp);
          const lowerDelta = this._solveLimbChain(
            upperKey,
            lowerKey,
            this._bind.segments[upperKey],
            this._bind.segments[lowerKey],
            handTarget,
            pole
          );

          if (this._bind.rest[handKey]) {
            if (isTracked && hasCtrl) {

              const handBasis = this._bind.handAxes[sideName];

              const invBodyYawQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, -this._bodyYaw);
              const palmRoll = new THREE.Quaternion().setFromAxisAngle(_fwdAxis, sideSign * 0.55);
              const desiredHandDelta = invBodyYawQuat.multiply(ctrlQuat).multiply(palmRoll).multiply(handBasis.invBasisQuat);
              this._setBoneWorldDelta(handKey, desiredHandDelta);
            } else if (lowerDelta) {

              this._setBoneWorldDelta(handKey, lowerDelta);
            }
          }
        },

        _findXrInputSource: function (sideName, ctrlEl) {
          if (ctrlEl && ctrlEl.components) {
            const tc = ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr'];
            if (tc && tc.controller) return tc.controller;
          }
          const xr = this.el.sceneEl && this.el.sceneEl.renderer && this.el.sceneEl.renderer.xr;
          const session = xr && typeof xr.getSession === 'function' ? xr.getSession() : null;
          if (session && session.inputSources) {
            for (let i = 0; i < session.inputSources.length; i++) {
              const src = session.inputSources[i];
              if (src && src.handedness === sideName) return src;
            }
          }
          return null;
        },

        _sampleXrHandCurls: function (inputSource, outCurls) {
          if (!inputSource || !inputSource.hand) return false;
          const xr = this.el.sceneEl && this.el.sceneEl.renderer && this.el.sceneEl.renderer.xr;
          const frame = xr && typeof xr.getFrame === 'function' ? xr.getFrame() : null;
          const refSpace = xr && typeof xr.getReferenceSpace === 'function' ? xr.getReferenceSpace() : null;
          if (!frame || !refSpace || typeof frame.getJointPose !== 'function') return false;

          let anyValid = false;
          const segA = new THREE.Vector3();
          const segB = new THREE.Vector3();
          for (let f = 0; f < FINGER_NAMES.length; f++) {
            const fname = FINGER_NAMES[f];
            const jNames = XR_HAND_FINGER_JOINTS[fname];
            const pts = [];
            for (let j = 0; j < jNames.length; j++) {
              const space = typeof inputSource.hand.get === 'function' ? inputSource.hand.get(jNames[j]) : inputSource.hand[jNames[j]];
              if (!space) continue;
              const pose = frame.getJointPose(space, refSpace);
              if (pose && pose.transform && pose.transform.position) {
                const p = pose.transform.position;
                pts.push(new THREE.Vector3(p.x, p.y, p.z));
              }
            }
            if (pts.length >= 3) {
              let bendSum = 0;
              for (let k = 0; k < pts.length - 2; k++) {
                segA.subVectors(pts[k + 1], pts[k]);
                segB.subVectors(pts[k + 2], pts[k + 1]);
                if (segA.lengthSq() > 1e-10 && segB.lengthSq() > 1e-10) {
                  segA.normalize();
                  segB.normalize();
                  bendSum += Math.acos(Math.max(-1, Math.min(1, segA.dot(segB))));
                }
              }
              const maxBend = fname === 'thumb' ? 1.3 : 2.4;
              outCurls[fname] = Math.max(0, Math.min(1, bendSum / maxBend));
              anyValid = true;
            }
          }
          return anyValid;
        },

        _sampleGamepadCurls: function (inputSource, outCurls) {
          const gp = inputSource && inputSource.gamepad;
          if (!gp || !gp.buttons || gp.buttons.length === 0) return false;
          const btns = gp.buttons;
          const trig = btns[0];
          const grip = btns[1];
          const indexVal = trig ? Math.max(Number(trig.value) || 0, trig.pressed ? 1 : (trig.touched ? 0.25 : 0)) : 0;
          const gripVal = grip ? Math.max(Number(grip.value) || 0, grip.pressed ? 1 : (grip.touched ? 0.25 : 0)) : 0;
          let thumbVal = 0.05;
          for (let b = 3; b <= 5; b++) {
            const bt = btns[b];
            if (!bt) continue;
            if (bt.pressed) {
              thumbVal = Math.max(thumbVal, 0.85);
            } else if (bt.touched) {
              thumbVal = Math.max(thumbVal, 0.45);
            }
          }
          outCurls.thumb = Math.max(0, Math.min(1, thumbVal));
          outCurls.index = Math.max(0, Math.min(1, indexVal));
          outCurls.middle = Math.max(0, Math.min(1, gripVal));
          outCurls.ring = Math.max(0, Math.min(1, gripVal));
          outCurls.little = Math.max(0, Math.min(1, gripVal));
          return true;
        },

        _updateFingers: function (sideName, ctrlEl, dt) {
          const st = this._handState[sideName];
          const desired = {
            thumb: st.target.thumb,
            index: st.target.index,
            middle: st.target.middle,
            ring: st.target.ring,
            little: st.target.little
          };
          let source = 'gesture';
          if (!this._standProxy) {
            const inputSource = this._findXrInputSource(sideName, ctrlEl);
            if (inputSource && this._sampleXrHandCurls(inputSource, desired)) {
              source = 'xr-hand';
            } else if (inputSource && this._sampleGamepadCurls(inputSource, desired)) {
              source = 'gamepad';
            }
          }
          st.source = source;

          const alpha = 1 - Math.exp(-16 * dt);
          for (let f = 0; f < FINGER_NAMES.length; f++) {
            const fn = FINGER_NAMES[f];
            st.current[fn] += (desired[fn] - st.current[fn]) * alpha;
          }

          const fingerRig = this._bind && this._bind.fingers && this._bind.fingers[sideName];
          if (!fingerRig || fingerRig.boneCount === 0) return;

          for (let fi = 0; fi < FINGER_NAMES.length; fi++) {
            const fname = FINGER_NAMES[fi];
            const chain = fingerRig.chains[fname];
            if (!chain || chain.length === 0) continue;
            const curl = st.current[fname];
            for (let c = 0; c < chain.length; c++) {
              const entry = chain[c];
              const angle = curl * entry.maxAngle;
              _q1.setFromAxisAngle(entry.localCurlAxis, angle);
              entry.bone.quaternion.copy(entry.restLocalQuat).multiply(_q1);
            }
          }
        },

        _updateLeg: function (sideName, sideSign, bodyFwd, bodyRight) {
          const upperKey = sideName + 'UpperLeg';
          const lowerKey = sideName + 'LowerLeg';
          const footKey = sideName + 'Foot';
          if (!this._bind.rest[upperKey] || !this._bind.rest[lowerKey]) return;

          const restFoot = this._bind.rest[footKey];
          const footRestY = restFoot ? restFoot.worldPos.y : 0.08;
          const footRestZ = restFoot ? restFoot.worldPos.z : 0;
          const stanceX = this._bind.footStanceX;

          const phase = this._walkPhase + (sideSign < 0 ? 0 : Math.PI);
          const strideFwd = this._walkBlend * Math.sin(phase) * 0.22;
          const strideLift = this._walkBlend * Math.max(0, Math.cos(phase)) * 0.08;

          const footTarget = new THREE.Vector3(
            bodyRight.x * (sideSign * stanceX) + bodyFwd.x * strideFwd,
            footRestY + strideLift,
            footRestZ + bodyRight.z * (sideSign * stanceX) + bodyFwd.z * strideFwd
          );

          const kneePole = {
            x: bodyFwd.x + bodyRight.x * sideSign * 0.15,
            y: 0.15,
            z: bodyFwd.z + bodyRight.z * sideSign * 0.15
          };

          this._solveLimbChain(
            upperKey,
            lowerKey,
            this._bind.segments[upperKey],
            this._bind.segments[lowerKey],
            footTarget,
            kneePole,
            -1
          );

          if (restFoot) {
            const footPitch = this._walkBlend * Math.max(0, Math.cos(phase)) * -0.25;
            const footDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(footPitch, 0, 0, 'YXZ'));
            this._setBoneWorldDelta(footKey, footDelta);
          }
        }
      });
    }

    const mirrorScenes = new WeakMap();
    const mirrorBudgets = new WeakMap();

    function getBudget(sceneEl) {
      if (!mirrorBudgets.has(sceneEl)) {
        mirrorBudgets.set(sceneEl, {
          maxResolution: 1024, maxLiveTotal: 3, maxLiveStands: 2, maxLiveMirrors: 1,
          maxDistance: Infinity, focusOnly: false
        });
      }
      return mirrorBudgets.get(sceneEl);
    }

    function createMirrorScene(sceneEl) {
      const blur = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: {
          sourceMap: { value: null },
          stepUv: { value: new THREE.Vector2() }
        },
        depthTest: false,
        depthWrite: false,
        vertexShader: `
          varying vec2 tex;
          void main(){
            tex = uv;
            gl_Position = vec4(position.xy, 0., 1.);
          }`,
        fragmentShader: `
          varying vec2 tex;
          uniform sampler2D sourceMap;
          uniform vec2 stepUv;
          void main(){
            vec3 sum = vec3(0.);
            for(int i = -7; i <= 7; i++){
              sum += texture2D(sourceMap, tex + stepUv * float(i)).rgb * (8. - abs(float(i)));
            }
            gl_FragColor = vec4(sum / 64., 1.);
          }`
      }));
      blur.frustumCulled = false;
      const rtType = sceneEl.renderer?.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
      return {
        all: new Set(),
        blur,
        scratch: new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, type: rtType }),
        camera: new THREE.PerspectiveCamera(),
        frustum: new THREE.Frustum(),
        matrix: new THREE.Matrix4(),
        box: new THREE.Box3(),
        eye: new THREE.Vector3(),
        direction: new THREE.Vector3(),
        offset: new THREE.Vector3(),
        normal: new THREE.Vector3(),
        ray: new THREE.Ray(),
        hit: new THREE.Vector3(),
        corner: new THREE.Vector4(),
        crop: new THREE.Matrix4(),
        budget: getBudget(sceneEl)
      };
    }

    function createMirrorMaterial(owner) {
      const sceneEl = owner.el.sceneEl;
      let state = mirrorScenes.get(sceneEl);
      if (!state) {
        state = createMirrorScene(sceneEl);
        mirrorScenes.set(sceneEl, state);
      }
      state.all.add(owner);
      owner._mirrorState = state;
      const rtType = state.scratch.texture.type;
      owner._renderTarget = new THREE.WebGLRenderTarget(1, 1, { type: rtType });
      owner._backdropTarget = new THREE.WebGLRenderTarget(256, 256, { type: rtType });
      owner._needsBackdrop = true;
      owner._live = false;
      owner._lastLiveTime = 0;
      owner._textureMatrix = new THREE.Matrix4();
      return new THREE.ShaderMaterial({
        name: 'AWMirrorMaterial',
        uniforms: {
          tDiffuse: { value: null },
          tBackdrop: { value: null },
          uBackdropReady: { value: false },
          uLiveMix: { value: 0 },
          uTint: { value: new THREE.Color(owner.data.tint) },
          uTextureMatrix: { value: owner._textureMatrix }
        },
        vertexShader: `
          uniform mat4 uTextureMatrix;
          varying vec4 vUv;
          varying vec2 vPlaneUv;
          void main(){
            vPlaneUv = vec2(1. - uv.x, uv.y);
            vUv = uTextureMatrix * vec4(position, 1.);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
          }`,
        fragmentShader: `
          uniform sampler2D tDiffuse;
          uniform sampler2D tBackdrop;
          uniform bool uBackdropReady;
          uniform float uLiveMix;
          uniform vec3 uTint;
          varying vec4 vUv;
          varying vec2 vPlaneUv;
          void main(){
            vec3 base = vec3(.12, .16, .21);
            if(uBackdropReady) base = mix(base, texture2D(tBackdrop, vPlaneUv).rgb, .87);
            if(uLiveMix > 0. && vUv.w > .0001) base = mix(base, texture2DProj(tDiffuse, vUv).rgb, uLiveMix);
            gl_FragColor = vec4(base * uTint, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      });
    }

    function disposeMirror(owner) {
      const state = owner._mirrorState;
      if (!state) return;
      state.all.delete(owner);
      if (!state.all.size) {
        state.scratch.dispose();
        state.blur.material.dispose();
        state.blur.geometry.dispose();
        mirrorScenes.delete(owner.el.sceneEl);
      }
      owner._mirrorState = null;
      owner._backdropTarget.dispose();
      owner._backdropTarget = null;
      owner._renderTarget.dispose();
      owner._renderTarget = null;
    }

    function mirrorPass(owner, renderer, scene, camera, backdrop, viewport) {
      const state = owner._mirrorState;
      const hidden = [];
      const surfaces = [];
      const hide = function (obj) {
        if (obj && obj.visible) {
          hidden.push(obj);
          obj.visible = false;
        }
      };
      const target = renderer.getRenderTarget();
      const xr = renderer.xr.enabled;
      const shadows = renderer.shadowMap.autoUpdate;
      const autoUpdate = scene.matrixWorldAutoUpdate;
      if (viewport) owner._savedViewport.copy(viewport);
      else renderer.getCurrentViewport(owner._savedViewport);
      const proxy = owner._proxyEl && owner._proxyEl.object3D;
      setMirrorRendering(true);
      try {
        renderer.xr.enabled = false;
        renderer.shadowMap.autoUpdate = false;
        if (!backdrop) scene.matrixWorldAutoUpdate = false;
        hide(owner._group);
        hide(owner._uiEl && owner._uiEl.object3D);
        for (const other of state.all) {
          if (other === owner) continue;
          const u = other._mirrorMesh.material.uniforms;
          surfaces.push([u, u.uLiveMix.value, u.uBackdropReady.value]);
          u.uLiveMix.value = 0;
          if (backdrop) u.uBackdropReady.value = false;
        }
        if (backdrop) {
          for (const el of owner.el.sceneEl.querySelectorAll('[aw-avatar]')) {
            const avatar = el.components && el.components['aw-avatar'];
            if (avatar) hide(avatar.getAvatarRoot());
          }
        } else if (proxy) {
          const rig = owner._getLocalRig();
          const avatar = rig && rig.components['aw-avatar'];
          if (avatar) hide(avatar.getAvatarRoot());
          proxy.visible = owner._isActiveVisitor;
          if (proxy.visible) proxy.updateMatrixWorld(true);
        }
        renderer.setRenderTarget(backdrop ? owner._backdropTarget : owner._renderTarget);
        renderer.state.buffers.depth.setMask(true);
        if (!renderer.autoClear) renderer.clear();
        renderer.render(scene, camera);
        const uniforms = owner._mirrorMesh.material.uniforms;
        if (backdrop) {
          const { blur, scratch } = state;
          const { sourceMap, stepUv } = blur.material.uniforms;
          sourceMap.value = owner._backdropTarget.texture;
          stepUv.value.set(1.5 / 256, 0);
          renderer.setRenderTarget(scratch);
          renderer.render(blur, camera);
          sourceMap.value = scratch.texture;
          stepUv.value.set(0, 1.5 / 256);
          renderer.setRenderTarget(owner._backdropTarget);
          renderer.render(blur, camera);
          sourceMap.value = null;
          uniforms.tBackdrop.value = owner._backdropTarget.texture;
          uniforms.uBackdropReady.value = true;
          owner._needsBackdrop = false;
        } else {
          uniforms.tDiffuse.value = owner._renderTarget.texture;
        }
      } finally {
        if (proxy) proxy.visible = false;
        for (const obj of hidden) obj.visible = true;
        for (const [u, mix, ready] of surfaces) {
          u.uLiveMix.value = mix;
          u.uBackdropReady.value = ready;
        }
        setMirrorRendering(false);
        renderer.xr.enabled = xr;
        renderer.shadowMap.autoUpdate = shadows;
        scene.matrixWorldAutoUpdate = autoUpdate;
        renderer.setRenderTarget(target);
        renderer.state.viewport(owner._savedViewport);
      }
    }

    function captureBackdrop(owner) {
      const { camera } = owner._mirrorState;
      const scene = owner.el.sceneEl;
      const surface = owner._mirrorMesh;
      const { width, height } = surface.geometry.parameters;
      surface.updateWorldMatrix(true, false);
      camera.position.set(0, 0, -2.4).applyMatrix4(surface.matrixWorld);
      surface.getWorldQuaternion(camera.quaternion);
      camera.rotateY(Math.PI);
      camera.aspect = width / height;
      camera.fov = 60;
      camera.near = 2.405 * surface.getWorldScale(owner._normal).z;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      mirrorPass(owner, scene.renderer, scene.object3D, camera, true);
    }

    function tickMirrors(time, delta) {
      const scene = this.el.sceneEl;
      const state = this._mirrorState;
      const cam = scene.camera;
      if (!state || state.time === time || !scene.renderer || !cam) return;
      const first = state.time === undefined;
      state.time = time;
      const { frustum, matrix, box, eye, direction, normal, offset } = state;
      cam.updateWorldMatrix(true, false);
      cam.getWorldPosition(eye);
      cam.getWorldDirection(direction);
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const { budget, ray, hit } = state;
      const candidates = [];
      let capture;
      for (const owner of state.all) {
        const wasLive = owner._live;
        owner._live = false;
        const surface = owner._mirrorMesh;
        if (owner._proxyEl) owner._isActiveVisitor = false;
        if (!surface || owner.data.enabled === false || !owner.el.isPlaying) continue;
        if (owner._needsBackdrop && !capture) capture = owner;
        let parent = surface;
        while (parent && parent.visible) parent = parent.parent;
        if (parent) continue;
        surface.updateWorldMatrix(true, false);
        normal.set(0, 0, 1).transformDirection(surface.matrixWorld);
        offset.setFromMatrixPosition(surface.matrixWorld).sub(eye);
        if (offset.dot(normal) >= -0.02) continue;
        if (!surface.geometry.boundingBox) surface.geometry.computeBoundingBox();
        box.copy(surface.geometry.boundingBox).applyMatrix4(surface.matrixWorld);
        if (!frustum.intersectsBox(box)) continue;
        const dist = offset.length();
        if (dist > budget.maxDistance) continue;
        if (owner._proxyEl && (dist > owner.data.renderDistance || owner._loadState !== 'ready')) continue;
        ray.set(eye, direction).applyMatrix4(matrix.copy(surface.matrixWorld).invert());
        const focused = !!ray.intersectBox(surface.geometry.boundingBox, hit);
        if (!focused && budget.focusOnly) continue;
        owner._focused = focused;
        owner._priority = focused ? hit.applyMatrix4(surface.matrixWorld).distanceTo(eye)
          : dist + 4 * (1 - offset.normalize().dot(direction)) - (wasLive ? 0.25 : 0);
        owner._distance = dist;
        candidates.push(owner);
      }
      candidates.sort((a, b) => Number(b._focused) - Number(a._focused) || a._priority - b._priority);
      let stands = 0;
      let mirrors = 0;
      for (const owner of candidates) {
        if (stands + mirrors >= budget.maxLiveTotal) break;
        if (owner._proxyEl) {
          if (stands >= budget.maxLiveStands) continue;
          stands++;
          owner._isActiveVisitor = owner._visitorInGlass(owner._distance);
          if (owner._isActiveVisitor) owner._syncProxyPose(time, delta);
        } else {
          if (mirrors >= budget.maxLiveMirrors) continue;
          mirrors++;
        }
        owner._live = true;
        owner._liveRank = mirrors + stands - 1;
      }
      const step = Math.min(1, (delta || 16) / 180);
      for (const owner of state.all) {
        const uniforms = owner._mirrorMesh.material.uniforms;
        const mix = uniforms.uLiveMix;
        if (owner._live) {
          owner._lastLiveTime = time;
        } else if (uniforms.tDiffuse.value && time - owner._lastLiveTime > 3000) {
          uniforms.tDiffuse.value = null;
          owner._renderTarget.setSize(1, 1);
        }
        mix.value = owner._live ? Math.min(1, mix.value + step) : 0;
      }
      if (capture && !first) captureBackdrop(capture);
    }

    function recaptureBackdrop() {
      this._needsBackdrop = true;
    }

    function initMirror() {
      this._virtualCamera = new THREE.PerspectiveCamera();

      this._reflectorPlane = new THREE.Plane();
      this._normal = new THREE.Vector3();
      this._reflectorWorldPos = new THREE.Vector3();
      this._cameraWorldPos = new THREE.Vector3();
      this._rotationMatrix = new THREE.Matrix4();
      this._lookAtPos = new THREE.Vector3(0, 0, -1);
      this._clipPlane = new THREE.Vector4();
      this._view = new THREE.Vector3();
      this._target = new THREE.Vector3();
      this._q = new THREE.Vector4();
      this._savedViewport = new THREE.Vector4();
      this._drawSize = new THREE.Vector2();
    }

    function renderReflection(renderer, scene, camera) {
      if (!this._live || mirrorRenderingActive || !this._mirrorMesh || !this._renderTarget) {
        return;
      }

      const scope = this._mirrorMesh;
      this._reflectorWorldPos.setFromMatrixPosition(scope.matrixWorld);
      this._cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);

      this._rotationMatrix.extractRotation(scope.matrixWorld);
      this._normal.set(0, 0, 1).applyMatrix4(this._rotationMatrix).normalize();

      this._view.subVectors(this._reflectorWorldPos, this._cameraWorldPos);

      if (this._view.dot(this._normal) >= -0.02) return;

      this._view.reflect(this._normal).negate();
      this._view.add(this._reflectorWorldPos);

      this._rotationMatrix.extractRotation(camera.matrixWorld);
      this._lookAtPos.set(0, 0, -1).applyMatrix4(this._rotationMatrix);
      this._lookAtPos.add(this._cameraWorldPos);

      this._target.subVectors(this._reflectorWorldPos, this._lookAtPos);
      this._target.reflect(this._normal).negate();
      this._target.add(this._reflectorWorldPos);

      const vCam = this._virtualCamera;
      vCam.position.copy(this._view);
      vCam.up.set(0, 1, 0).applyMatrix4(this._rotationMatrix);
      vCam.up.reflect(this._normal);
      vCam.lookAt(this._target);

      vCam.far = camera.far;
      vCam.near = camera.near;
      vCam.updateMatrixWorld();
      vCam.projectionMatrix.copy(camera.projectionMatrix);
      vCam.projectionMatrix.elements[8] *= -1;

      const third = this.data.thirdPersonLayer ?? THIRD_PERSON_LAYER_DEFAULT;
      const first = this.data.firstPersonOnlyLayer ?? FIRST_PERSON_ONLY_LAYER_DEFAULT;
      vCam.layers.mask = camera.layers.mask;
      vCam.layers.enable(0);
      if (third >= 0 && third <= 31) {
        vCam.layers.enable(third);
      }
      if (first >= 0 && first <= 31) {
        vCam.layers.disable(first);
      }

      this._textureMatrix.set(
        0.5, 0.0, 0.0, 0.5,
        0.0, 0.5, 0.0, 0.5,
        0.0, 0.0, 0.5, 0.5,
        0.0, 0.0, 0.0, 1.0
      );
      this._textureMatrix.multiply(vCam.projectionMatrix);
      this._textureMatrix.multiply(vCam.matrixWorldInverse);
      this._textureMatrix.multiply(scope.matrixWorld);

      this._reflectorPlane.setFromNormalAndCoplanarPoint(this._normal, this._reflectorWorldPos);
      this._reflectorPlane.applyMatrix4(vCam.matrixWorldInverse);

      this._clipPlane.set(
        this._reflectorPlane.normal.x,
        this._reflectorPlane.normal.y,
        this._reflectorPlane.normal.z,
        this._reflectorPlane.constant
      );

      const proj = vCam.projectionMatrix;
      const q = this._q;
      q.x = (Math.sign(this._clipPlane.x) + proj.elements[8]) / proj.elements[0];
      q.y = (Math.sign(this._clipPlane.y) + proj.elements[9]) / proj.elements[5];
      q.z = -1.0;
      q.w = (1.0 + proj.elements[10]) / proj.elements[14];

      const clipDot = this._clipPlane.dot(q);
      if (!Number.isFinite(clipDot) || Math.abs(clipDot) <= 1e-5) return;
      const clipBias = isFinite(this.data.clipBias) ? this.data.clipBias : 0;
      this._clipPlane.multiplyScalar(2.0 / clipDot);
      proj.elements[2] = this._clipPlane.x;
      proj.elements[6] = this._clipPlane.y;
      proj.elements[10] = this._clipPlane.z + 1.0 - clipBias;
      proj.elements[14] = this._clipPlane.w;
      if (vCam.projectionMatrixInverse && typeof vCam.projectionMatrixInverse.copy === 'function') {
        vCam.projectionMatrixInverse.copy(proj).invert();
      }

      const cap = this._mirrorState.budget.maxResolution;
      const side = Math.max(256, Math.min(cap, this.data.resolution || cap));
      const size = renderer.getDrawingBufferSize(this._drawSize);
      const viewport = camera.viewport;
      const w = viewport ? viewport.z : size.x;
      const h = viewport ? viewport.w : size.y;
      if (w <= 0 || h <= 0) return;
      const ratio = Math.min(1, side / Math.max(w, h));
      const width = Math.max(1, Math.round(w * ratio));
      const height = Math.max(1, Math.round(h * ratio));
      const target = this._renderTarget;
      if (Math.abs(target.width - width) > 2 || Math.abs(target.height - height) > 2) {
        target.setSize(width, height);
      }
      if (!cropToGlass(this, vCam, target)) return;
      mirrorPass(this, renderer, scene, vCam, false, viewport);
    }

    function cropToGlass(owner, camera, target) {
      const { corner, crop } = owner._mirrorState;
      const { width, height } = target;
      const { min, max } = owner._mirrorMesh.geometry.boundingBox;
      let left = width;
      let bottom = height;
      let right = 0;
      let top = 0;
      for (let i = 0; i < 4; i++) {
        corner.set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, 0, 1).applyMatrix4(owner._textureMatrix);
        if (corner.w <= 0.001) {
          target.viewport.set(0, 0, width, height);
          target.scissorTest = false;
          return true;
        }
        const x = width * corner.x / corner.w;
        const y = height * corner.y / corner.w;
        left = Math.min(left, x);
        bottom = Math.min(bottom, y);
        right = Math.max(right, x);
        top = Math.max(top, y);
      }
      left = Math.max(0, Math.floor(left) - 2);
      bottom = Math.max(0, Math.floor(bottom) - 2);
      right = Math.min(width, Math.ceil(right) + 2);
      top = Math.min(height, Math.ceil(top) + 2);
      const w = right - left;
      const h = top - bottom;
      if (w <= 0 || h <= 0) return false;
      target.viewport.set(left, bottom, w, h);
      target.scissor.copy(target.viewport);
      target.scissorTest = true;
      crop.set(
        width / w, 0, 0, (width - right - left) / w,
        0, height / h, 0, (height - top - bottom) / h,
        0, 0, 1, 0,
        0, 0, 0, 1
      );
      camera.projectionMatrix.premultiply(crop);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      return true;
    }

    function setBudget(sceneEl, budget) {
      const result = getBudget(sceneEl);
      if (!budget) return result;
      if (Number.isFinite(budget.maxResolution)) {
        result.maxResolution = Math.max(256, Math.min(2048, Math.round(budget.maxResolution)));
      }
      for (const key of ['maxLiveTotal', 'maxLiveMirrors', 'maxLiveStands']) {
        if (Number.isFinite(budget[key])) result[key] = Math.max(0, Math.min(6, Math.round(budget[key])));
      }
      if (Number.isFinite(budget.maxDistance)) result.maxDistance = Math.max(0, budget.maxDistance);
      if (typeof budget.focusOnly === 'boolean') result.focusOnly = budget.focusOnly;
      return result;
    }

    function getStats(sceneEl) {
      const state = mirrorScenes.get(sceneEl);
      let liveStands = 0;
      let liveMirrors = 0;
      let primary;
      for (const owner of state?.all || []) {
        if (!owner._live) continue;
        if (owner._proxyEl) liveStands++;
        else liveMirrors++;
        if (!owner._liveRank) primary = owner._renderTarget;
      }
      return {
        liveStands, liveMirrors, liveTotal: liveStands + liveMirrors,
        lastTargetWidth: primary?.width || 0, lastTargetHeight: primary?.height || 0,
        budget: { ...getBudget(sceneEl) }
      };
    }

    function recaptureAll(sceneEl) {
      const state = mirrorScenes.get(sceneEl);
      if (!state) return;
      for (const owner of state.all) {
        owner._needsBackdrop = true;
      }
    }

    Object.assign(mirrors, {
      initMirror, createMirrorMaterial, disposeMirror, tickMirrors, renderReflection, recaptureBackdrop, setBudget, getStats, recaptureAll, mergeStaticBoxGeometries
    });

    function mergeStaticBoxGeometries(parts) {
      let totalVerts = 0;
      let totalIndices = 0;
      const built = [];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const geo = p.geometry;
        if (p.rotY) geo.rotateY(p.rotY);
        if (p.pos) geo.translate(p.pos[0], p.pos[1], p.pos[2]);
        const pos = geo.attributes.position;
        const idx = geo.index;
        totalVerts += pos.count;
        totalIndices += idx ? idx.count : pos.count;
        built.push(geo);
      }
      const positions = new Float32Array(totalVerts * 3);
      const normals = new Float32Array(totalVerts * 3);
      const uvs = new Float32Array(totalVerts * 2);
      const indices = new Uint32Array(totalIndices);
      let vOff = 0;
      let iOff = 0;
      for (let i = 0; i < built.length; i++) {
        const geo = built[i];
        const pos = geo.attributes.position;
        const norm = geo.attributes.normal;
        const uv = geo.attributes.uv;
        positions.set(pos.array, vOff * 3);
        if (norm) normals.set(norm.array, vOff * 3);
        if (uv) uvs.set(uv.array, vOff * 2);
        if (geo.index) {
          const arr = geo.index.array;
          for (let j = 0; j < arr.length; j++) indices[iOff + j] = arr[j] + vOff;
          iOff += arr.length;
        } else {
          for (let j = 0; j < pos.count; j++) indices[iOff + j] = vOff + j;
          iOff += pos.count;
        }
        vOff += pos.count;
        geo.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      out.setIndex(new THREE.BufferAttribute(indices, 1));
      out.computeBoundingSphere();
      return out;
    }

    if (!AF.components['aw-mirror']) {
      AF.registerComponent('aw-mirror', {
        schema: {
          width: { type: 'number', default: 1.6 },
          height: { type: 'number', default: 2.2 },
          resolution: { type: 'int', default: 0 },
          tint: { type: 'color', default: '#eef4fa' },
          clipBias: { type: 'number', default: 0 },
          frame: { type: 'boolean', default: true },
          frameColor: { type: 'color', default: '#1f2937' },
          frameWidth: { type: 'number', default: 0.06 },
          thirdPersonLayer: { type: 'int', default: THIRD_PERSON_LAYER_DEFAULT },
          firstPersonOnlyLayer: { type: 'int', default: FIRST_PERSON_ONLY_LAYER_DEFAULT },
          enabled: { type: 'boolean', default: true }
        },

        init: function () {
          this._group = new THREE.Group();
          this._group.name = 'aw-mirror-group';
          this._renderTarget = null;
          this._mirrorMesh = null;
          this._frameGroup = null;
          initMirror.call(this);
          this.el.setObject3D('mesh', this._group);
        },

        update: function () {
          this._rebuild();
        },

        remove: function () {
          this._disposeInternal();
          this.el.removeObject3D('mesh');
        },

        _disposeInternal: function () {
          disposeMirror(this);
          if (this._mirrorMesh) {
            if (this._mirrorMesh.parent) this._mirrorMesh.parent.remove(this._mirrorMesh);
            disposeObject3D(this._mirrorMesh);
            this._mirrorMesh = null;
          }
          if (this._frameGroup) {
            if (this._frameGroup.parent) this._frameGroup.parent.remove(this._frameGroup);
            disposeObject3D(this._frameGroup);
            this._frameGroup = null;
          }
        },

        _rebuild: function () {
          this._disposeInternal();

          const data = this.data;
          const w = Math.max(0.1, data.width);
          const h = Math.max(0.1, data.height);
          const shaderMat = createMirrorMaterial(this);
          const geo = new THREE.PlaneGeometry(w, h);
          const mesh = new THREE.Mesh(geo, shaderMat);
          mesh.name = 'aw-mirror-surface';
          mesh.onBeforeRender = this._renderReflection.bind(this);
          this._mirrorMesh = mesh;
          this._group.add(mesh);

          const fg = new THREE.Group();
          fg.name = 'aw-mirror-frame';
          const backMat = new THREE.MeshStandardMaterial({
            color: data.frameColor,
            roughness: 0.65,
            metalness: 0.25
          });
          const frameParts = [
            { geometry: new THREE.PlaneGeometry(w, h), rotY: Math.PI, pos: [0, 0, -0.006] }
          ];
          if (data.frame) {
            const fw = Math.max(0.01, data.frameWidth);
            const depth = 0.04;
            const barZ = -depth / 2 + 0.008;
            frameParts.push(
              { geometry: new THREE.BoxGeometry(w + fw * 2, fw, depth), pos: [0, h / 2 + fw / 2, barZ] },
              { geometry: new THREE.BoxGeometry(w + fw * 2, fw, depth), pos: [0, -h / 2 - fw / 2, barZ] },
              { geometry: new THREE.BoxGeometry(fw, h, depth), pos: [-w / 2 - fw / 2, 0, barZ] },
              { geometry: new THREE.BoxGeometry(fw, h, depth), pos: [w / 2 + fw / 2, 0, barZ] }
            );
          }
          fg.add(new THREE.Mesh(mergeStaticBoxGeometries(frameParts), backMat));

          this._frameGroup = fg;
          this._group.add(fg);
        },

        tick: tickMirrors,
        recaptureBackdrop,
        _renderReflection: renderReflection
      });
    }
  }

  if (AFRAME && THREE_GLOBAL) {
    registerComponents(AFRAME, THREE_GLOBAL);
  }

  return {
    THIRD_PERSON_LAYER_DEFAULT,
    FIRST_PERSON_ONLY_LAYER_DEFAULT,
    CANONICAL_BONES,
    FINGER_BONES,
    HAND_GESTURES,
    matchBoneAlias,
    parseHumanoidFromGltfJson,
    parseNodeConstraintsFromGltfJson,
    parseSpringBonesFromGltfJson,
    inspectGltfCompressionExtensions,
    discoverAvatarToggles,
    validateHumanoidRig,
    detectFacingYaw,
    computeAutoScale,
    solveTwoBoneIK,
    computeNaturalElbowPole,
    computeBodyYaw,
    wrapAngle,
    classifyHeadTriangles,
    buildRobotRig,
    mirrors,
    springBones,
    isMirrorRendering,
    setMirrorRendering,
    registerComponents
  };
});
