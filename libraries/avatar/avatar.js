(function (root, factory) {
  'use strict';
  const api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null
  );
  if (root && typeof root === 'object') {
    root.AWorldsAvatar = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(
  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this,
  function (AFRAME, THREE_GLOBAL) {
    'use strict';

    const THIRD_PERSON_LAYER_DEFAULT = 10;
    const FIRST_PERSON_ONLY_LAYER_DEFAULT = 11;
    const mirrors = {};
    const springBones = {};
    const mtoon = {};
    let mirrorRenderingActive = false;

    function isMirrorRendering() {
      return mirrorRenderingActive;
    }

    function setMirrorRendering(active) {
      mirrorRenderingActive = !!active;
    }

    const FINGER_BONES = [
      'leftThumbMetacarpal',
      'leftThumbProximal',
      'leftThumbDistal',
      'leftIndexProximal',
      'leftIndexIntermediate',
      'leftIndexDistal',
      'leftMiddleProximal',
      'leftMiddleIntermediate',
      'leftMiddleDistal',
      'leftRingProximal',
      'leftRingIntermediate',
      'leftRingDistal',
      'leftLittleProximal',
      'leftLittleIntermediate',
      'leftLittleDistal',
      'rightThumbMetacarpal',
      'rightThumbProximal',
      'rightThumbDistal',
      'rightIndexProximal',
      'rightIndexIntermediate',
      'rightIndexDistal',
      'rightMiddleProximal',
      'rightMiddleIntermediate',
      'rightMiddleDistal',
      'rightRingProximal',
      'rightRingIntermediate',
      'rightRingDistal',
      'rightLittleProximal',
      'rightLittleIntermediate',
      'rightLittleDistal'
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
      index: [
        'index-finger-metacarpal',
        'index-finger-phalanx-proximal',
        'index-finger-phalanx-intermediate',
        'index-finger-phalanx-distal',
        'index-finger-tip'
      ],
      middle: [
        'middle-finger-metacarpal',
        'middle-finger-phalanx-proximal',
        'middle-finger-phalanx-intermediate',
        'middle-finger-phalanx-distal',
        'middle-finger-tip'
      ],
      ring: [
        'ring-finger-metacarpal',
        'ring-finger-phalanx-proximal',
        'ring-finger-phalanx-intermediate',
        'ring-finger-phalanx-distal',
        'ring-finger-tip'
      ],
      little: [
        'pinky-finger-metacarpal',
        'pinky-finger-phalanx-proximal',
        'pinky-finger-phalanx-intermediate',
        'pinky-finger-phalanx-distal',
        'pinky-finger-tip'
      ]
    };

    const CANONICAL_BONES = [
      'hips',
      'spine',
      'chest',
      'upperChest',
      'neck',
      'head',
      'leftEye',
      'rightEye',
      'leftShoulder',
      'leftUpperArm',
      'leftLowerArm',
      'leftHand',
      'rightShoulder',
      'rightUpperArm',
      'rightLowerArm',
      'rightHand',
      'leftUpperLeg',
      'leftLowerLeg',
      'leftFoot',
      'leftToes',
      'rightUpperLeg',
      'rightLowerLeg',
      'rightFoot',
      'rightToes'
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

      s = s.replace(
        /^(mixamorig\d*[:_]?|j_bip_|bip\d+_|valvebiped_|cc_base_|def[-_.]|org[-_.]|mch[-_.]|armature[:_.]?|skeleton[:_.]?|character\d*[:_.]?|chr_)/i,
        ''
      );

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
            side = tok === 'l' || tok === 'left' ? 'left' : 'right';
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

      const cleaned = rest
        .replace(/\.\d{3,}$/, '')
        .replace(/[^a-z0-9]/gi, '')
        .toLowerCase();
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
        if (c.aim && typeof c.aim.source === 'number') {
          list.push({
            dstNode: i,
            srcNode: c.aim.source,
            type: 'aim',
            aimAxis: c.aim.aimAxis || 'PositiveZ',
            weight: typeof c.aim.weight === 'number' ? c.aim.weight : 1
          });
        } else if (c.roll && typeof c.roll.source === 'number') {
          list.push({
            dstNode: i,
            srcNode: c.roll.source,
            type: 'roll',
            rollAxis: c.roll.rollAxis || 'X',
            weight: typeof c.roll.weight === 'number' ? c.roll.weight : 1
          });
        } else if (c.rotation && typeof c.rotation.source === 'number') {
          list.push({
            dstNode: i,
            srcNode: c.rotation.source,
            type: 'rotation',
            weight: typeof c.rotation.weight === 'number' ? c.rotation.weight : 1
          });
        }
      }
      return list;
    }

    function axisStringToVec(THREE, name) {
      switch (name) {
        case 'PositiveX':
        case 'X':
          return new THREE.Vector3(1, 0, 0);
        case 'NegativeX':
          return new THREE.Vector3(-1, 0, 0);
        case 'PositiveY':
        case 'Y':
          return new THREE.Vector3(0, 1, 0);
        case 'NegativeY':
          return new THREE.Vector3(0, -1, 0);
        case 'NegativeZ':
          return new THREE.Vector3(0, 0, -1);
        case 'PositiveZ':
        case 'Z':
        default:
          return new THREE.Vector3(0, 0, 1);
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
          axis: axisStringToVec(THREE, def.type === 'aim' ? def.aimAxis : def.rollAxis),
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
        if (c.type === 'aim') {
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
        } else if (c.type === 'roll') {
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
        } else if (c.type === 'rotation') {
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
        return [Number.isFinite(x) ? x : fx, Number.isFinite(y) ? y : fy, Number.isFinite(z) ? z : fz];
      }
      if (arr && typeof arr === 'object') {
        const x = Number(arr.x);
        const y = Number(arr.y);
        const z = Number(arr.z);
        return [Number.isFinite(x) ? x : fx, Number.isFinite(y) ? y : fy, Number.isFinite(z) ? z : fz];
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
          const extShape =
            c.extensions && c.extensions.VRMC_springBone_extended_collider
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
          const ids =
            grp && Array.isArray(grp.colliders)
              ? grp.colliders.filter(function (idx) {
                  return typeof idx === 'number';
                })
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
              stiffness:
                typeof jt.stiffness === 'number' && Number.isFinite(jt.stiffness) ? Math.max(0, jt.stiffness) : 1,
              gravityPower:
                typeof jt.gravityPower === 'number' && Number.isFinite(jt.gravityPower)
                  ? Math.max(0, jt.gravityPower)
                  : 0,
              gravityDir: gdir,
              dragForce:
                typeof jt.dragForce === 'number' && Number.isFinite(jt.dragForce)
                  ? Math.max(0, Math.min(1, jt.dragForce))
                  : 0.5
            });
          }
          if (joints.length < 2) continue;
          springs.push({
            center: typeof sp.center === 'number' ? sp.center : null,
            colliderGroups: Array.isArray(sp.colliderGroups)
              ? sp.colliderGroups.filter(function (idx) {
                  return typeof idx === 'number';
                })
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
          const roots = bg.bones.filter(function (idx) {
            return typeof idx === 'number';
          });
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
              ? bg.colliderGroups.filter(function (idx) {
                  return typeof idx === 'number';
                })
              : [],
            hitRadius: Math.max(0, Number(bg.hitRadius) || 0),
            stiffness: typeof rawStiff === 'number' && Number.isFinite(rawStiff) ? Math.max(0, rawStiff) : 1,
            gravityPower:
              typeof bg.gravityPower === 'number' && Number.isFinite(bg.gravityPower)
                ? Math.max(0, bg.gravityPower)
                : 0,
            gravityDir: gdir,
            dragForce:
              typeof bg.dragForce === 'number' && Number.isFinite(bg.dragForce)
                ? Math.max(0, Math.min(1, bg.dragForce))
                : 0.4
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
          const centerNode = sp.center != null ? nodeMap[sp.center] || null : null;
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
          const centerNode = bg.center != null ? nodeMap[bg.center] || null : null;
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

      joints.sort(function (a, b) {
        return a.depth - b.depth;
      });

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
          const substeps = clampedDt <= 1.15 / hz ? 1 : Math.min(4, Math.ceil(clampedDt * hz));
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
                  dist = col.inside ? rWorld - worldHitRadius - len : len - worldHitRadius - rWorld;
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
                  dist = col.inside ? rWorld - worldHitRadius - len : len - worldHitRadius - rWorld;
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

    function mtoonClamp(v, lo, hi) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return lo;
      return v < lo ? lo : v > hi ? hi : v;
    }

    function mtoonNum(v, fallback) {
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    }

    function mtoonLerp(a, b, t) {
      return a + (b - a) * t;
    }

    function mtoonSrgbToLinear(c) {
      const x = mtoonClamp(c, 0, 1);
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    }

    function mtoonParseRgb(arr, fallback, fromSrgb) {
      if (!Array.isArray(arr) || arr.length < 3) return fallback.slice();
      const out = [mtoonNum(arr[0], fallback[0]), mtoonNum(arr[1], fallback[1]), mtoonNum(arr[2], fallback[2])];
      if (fromSrgb) {
        out[0] = mtoonSrgbToLinear(out[0]);
        out[1] = mtoonSrgbToLinear(out[1]);
        out[2] = mtoonSrgbToLinear(out[2]);
      }
      return out;
    }

    function mtoonParseRgba(arr, fallback, fromSrgb) {
      if (!Array.isArray(arr) || arr.length < 3) return fallback.slice();
      const out = [
        mtoonNum(arr[0], fallback[0]),
        mtoonNum(arr[1], fallback[1]),
        mtoonNum(arr[2], fallback[2]),
        mtoonClamp(mtoonNum(arr[3], fallback[3]), 0, 1)
      ];
      if (fromSrgb) {
        out[0] = mtoonSrgbToLinear(out[0]);
        out[1] = mtoonSrgbToLinear(out[1]);
        out[2] = mtoonSrgbToLinear(out[2]);
      }
      return out;
    }

    function mtoonParseTexInfo(obj) {
      if (!obj || typeof obj !== 'object') return null;
      if (typeof obj.index !== 'number' || !Number.isInteger(obj.index) || obj.index < 0) return null;
      const info = {
        index: obj.index,
        texCoord: typeof obj.texCoord === 'number' && Number.isInteger(obj.texCoord) ? obj.texCoord : 0
      };
      if (typeof obj.scale === 'number' && Number.isFinite(obj.scale)) {
        info.scale = obj.scale;
      }
      const xt = obj.extensions && obj.extensions.KHR_texture_transform;
      if (xt && typeof xt === 'object') {
        info.transform = {
          offset:
            Array.isArray(xt.offset) && xt.offset.length >= 2
              ? [mtoonNum(xt.offset[0], 0), mtoonNum(xt.offset[1], 0)]
              : [0, 0],
          scale:
            Array.isArray(xt.scale) && xt.scale.length >= 2
              ? [mtoonNum(xt.scale[0], 1), mtoonNum(xt.scale[1], 1)]
              : [1, 1],
          rotation: mtoonNum(xt.rotation, 0)
        };
      }
      return info;
    }

    function mtoonTexInfoFromIndex(idx) {
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0) return null;
      return { index: idx, texCoord: 0 };
    }

    function parseMToonFromGltfJson(json) {
      const empty = { format: 'none', count: 0, materials: {} };
      if (!json || typeof json !== 'object' || !Array.isArray(json.materials)) return empty;

      const gltfMaterials = json.materials;
      const v0Props =
        json.extensions && json.extensions.VRM && Array.isArray(json.extensions.VRM.materialProperties)
          ? json.extensions.VRM.materialProperties
          : null;

      const result = {};
      let count = 0;
      let detectedFormat = 'none';

      for (let i = 0; i < gltfMaterials.length; i++) {
        const mat = gltfMaterials[i];
        if (!mat || typeof mat !== 'object') continue;
        const pbr =
          mat.pbrMetallicRoughness && typeof mat.pbrMetallicRoughness === 'object' ? mat.pbrMetallicRoughness : {};
        const m1 =
          mat.extensions &&
          mat.extensions.VRMC_materials_mtoon &&
          typeof mat.extensions.VRMC_materials_mtoon === 'object'
            ? mat.extensions.VRMC_materials_mtoon
            : null;

        if (m1) {
          const alphaModeRaw = typeof mat.alphaMode === 'string' ? mat.alphaMode.toUpperCase() : 'OPAQUE';
          const alphaMode = alphaModeRaw === 'MASK' || alphaModeRaw === 'BLEND' ? alphaModeRaw : 'OPAQUE';
          const emissiveStrength =
            mat.extensions && mat.extensions.KHR_materials_emissive_strength
              ? Math.max(0, mtoonNum(mat.extensions.KHR_materials_emissive_strength.emissiveStrength, 1))
              : 1;
          const emissiveBase = mtoonParseRgb(mat.emissiveFactor, [0, 0, 0], false);
          const emissiveFactor = [
            emissiveBase[0] * emissiveStrength,
            emissiveBase[1] * emissiveStrength,
            emissiveBase[2] * emissiveStrength
          ];
          const baseTex = mtoonParseTexInfo(pbr.baseColorTexture);
          const shadeTex = mtoonParseTexInfo(m1.shadeMultiplyTexture);
          const shiftTex = mtoonParseTexInfo(m1.shadingShiftTexture);
          const normalTex = mtoonParseTexInfo(mat.normalTexture);
          const emissiveTex = mtoonParseTexInfo(mat.emissiveTexture);
          const matcapTex = mtoonParseTexInfo(m1.matcapTexture);
          const rimTex = mtoonParseTexInfo(m1.rimMultiplyTexture);
          const outlineWidthTex = mtoonParseTexInfo(m1.outlineWidthMultiplyTexture);
          const uvAnimMaskTex = mtoonParseTexInfo(m1.uvAnimationMaskTexture);
          const owModeRaw = typeof m1.outlineWidthMode === 'string' ? m1.outlineWidthMode : 'none';
          const outlineWidthMode =
            owModeRaw === 'worldCoordinates' || owModeRaw === 'screenCoordinates' ? owModeRaw : 'none';

          result[i] = {
            version: 'vrm1',
            materialIndex: i,
            alphaMode,
            alphaCutoff: mtoonClamp(mtoonNum(mat.alphaCutoff, 0.5), 0, 1),
            doubleSided: Boolean(mat.doubleSided),
            cullMode: mat.doubleSided ? 'none' : 'back',
            transparentWithZWrite: Boolean(m1.transparentWithZWrite),
            renderQueueOffsetNumber: Math.round(mtoonClamp(mtoonNum(m1.renderQueueOffsetNumber, 0), -9, 9)),
            baseColorFactor: mtoonParseRgba(pbr.baseColorFactor, [1, 1, 1, 1], false),
            baseColorTexture: baseTex,
            shadeColorFactor: mtoonParseRgb(m1.shadeColorFactor, [1, 1, 1], false),
            shadeMultiplyTexture: shadeTex,
            shadingShiftFactor: mtoonClamp(mtoonNum(m1.shadingShiftFactor, 0), -1, 1),
            shadingShiftTexture: shiftTex,
            shadingShiftTextureScale: shiftTex ? mtoonNum(shiftTex.scale, 1) : 1,
            shadingToonyFactor: mtoonClamp(mtoonNum(m1.shadingToonyFactor, 0.9), 0, 1),
            giEqualizationFactor: mtoonClamp(mtoonNum(m1.giEqualizationFactor, 0.9), 0, 1),
            lightColorAttenuation: 0,
            normalTexture: normalTex,
            normalScale: normalTex ? mtoonNum(normalTex.scale, 1) : 1,
            emissiveFactor,
            emissiveTexture: emissiveTex,
            matcapFactor: matcapTex ? mtoonParseRgb(m1.matcapFactor, [1, 1, 1], false) : [0, 0, 0],
            matcapTexture: matcapTex,
            parametricRimColorFactor: mtoonParseRgb(m1.parametricRimColorFactor, [0, 0, 0], false),
            parametricRimFresnelPowerFactor: Math.max(0, mtoonNum(m1.parametricRimFresnelPowerFactor, 5)),
            parametricRimLiftFactor: mtoonNum(m1.parametricRimLiftFactor, 0),
            rimMultiplyTexture: rimTex,
            rimLightingMixFactor: mtoonClamp(mtoonNum(m1.rimLightingMixFactor, 1), 0, 1),
            outlineWidthMode,
            outlineWidthFactor: Math.max(0, mtoonNum(m1.outlineWidthFactor, 0)),
            outlineWidthMultiplyTexture: outlineWidthTex,
            outlineColorFactor: mtoonParseRgb(m1.outlineColorFactor, [0, 0, 0], false),
            outlineLightingMixFactor: mtoonClamp(mtoonNum(m1.outlineLightingMixFactor, 1), 0, 1),
            uvAnimationMaskTexture: uvAnimMaskTex,
            uvAnimationScrollXSpeedFactor: mtoonNum(m1.uvAnimationScrollXSpeedFactor, 0),
            uvAnimationScrollYSpeedFactor: mtoonNum(m1.uvAnimationScrollYSpeedFactor, 0),
            uvAnimationRotationSpeedFactor: mtoonNum(m1.uvAnimationRotationSpeedFactor, 0),
            uvTransform: baseTex && baseTex.transform ? baseTex.transform : null
          };
          count++;
          detectedFormat = 'vrm1';
          continue;
        }

        if (v0Props && i < v0Props.length) {
          const mp = v0Props[i];
          if (!mp || typeof mp !== 'object' || typeof mp.shader !== 'string' || mp.shader.indexOf('MToon') === -1) {
            continue;
          }
          const fp = mp.floatProperties && typeof mp.floatProperties === 'object' ? mp.floatProperties : {};
          const vp = mp.vectorProperties && typeof mp.vectorProperties === 'object' ? mp.vectorProperties : {};
          const tp = mp.textureProperties && typeof mp.textureProperties === 'object' ? mp.textureProperties : {};
          const tm = mp.tagMap && typeof mp.tagMap === 'object' ? mp.tagMap : {};

          let blendMode = Math.round(mtoonNum(fp._BlendMode, -1));
          if (blendMode < 0 || blendMode > 3) {
            if (tm.RenderType === 'TransparentCutout') blendMode = 1;
            else if (tm.RenderType === 'Transparent') blendMode = fp._ZWrite === 1 ? 3 : 2;
            else if (mat.alphaMode === 'MASK') blendMode = 1;
            else if (mat.alphaMode === 'BLEND') blendMode = 2;
            else blendMode = 0;
          }
          const alphaMode = blendMode === 1 ? 'MASK' : blendMode === 2 || blendMode === 3 ? 'BLEND' : 'OPAQUE';
          const transparentWithZWrite = blendMode === 3;
          const alphaCutoff = mtoonClamp(mtoonNum(fp._Cutoff, mtoonNum(mat.alphaCutoff, 0.5)), 0, 1);

          const cullRaw = Math.round(mtoonNum(fp._CullMode, mat.doubleSided ? 0 : 2));
          const cullMode = cullRaw === 0 ? 'none' : cullRaw === 1 ? 'front' : 'back';
          const doubleSided = cullMode === 'none';

          let baseQueue = 2000;
          if (blendMode === 1) baseQueue = 2450;
          else if (blendMode === 3) baseQueue = 2501;
          else if (blendMode === 2) baseQueue = 3000;
          const rq = mtoonNum(mp.renderQueue, baseQueue);
          const renderQueueOffsetNumber = Math.round(mtoonClamp(rq - baseQueue, -9, 9));

          const v0Shift = mtoonClamp(mtoonNum(fp._ShadeShift, 0), -1, 1);
          const v0Toony = mtoonClamp(mtoonNum(fp._ShadeToony, 0.9), 0, 1);
          const shadingToonyFactor = mtoonClamp(mtoonLerp(v0Toony, 1, 0.5 + 0.5 * v0Shift), 0, 1);
          const shadingShiftFactor = mtoonClamp(-v0Shift - (1 - shadingToonyFactor), -1, 1);

          const baseColorFactor = Array.isArray(vp._Color)
            ? mtoonParseRgba(vp._Color, [1, 1, 1, 1], true)
            : mtoonParseRgba(pbr.baseColorFactor, [1, 1, 1, 1], false);
          const shadeColorFactor = Array.isArray(vp._ShadeColor)
            ? mtoonParseRgb(vp._ShadeColor, [1, 1, 1], true)
            : [1, 1, 1];
          const emissiveFactor = Array.isArray(vp._EmissionColor)
            ? [
                Math.max(0, mtoonNum(vp._EmissionColor[0], 0)),
                Math.max(0, mtoonNum(vp._EmissionColor[1], 0)),
                Math.max(0, mtoonNum(vp._EmissionColor[2], 0))
              ]
            : mtoonParseRgb(mat.emissiveFactor, [0, 0, 0], false);

          const baseTex = mtoonTexInfoFromIndex(tp._MainTex) || mtoonParseTexInfo(pbr.baseColorTexture);
          const shadeTex = mtoonTexInfoFromIndex(tp._ShadeTexture) || baseTex;
          const normalTex = mtoonTexInfoFromIndex(tp._BumpMap) || mtoonParseTexInfo(mat.normalTexture);
          const emissiveTex = mtoonTexInfoFromIndex(tp._EmissionMap) || mtoonParseTexInfo(mat.emissiveTexture);
          const matcapTex = mtoonTexInfoFromIndex(tp._SphereAdd);
          const rimTex = mtoonTexInfoFromIndex(tp._RimTexture);
          const outlineWidthTex = mtoonTexInfoFromIndex(tp._OutlineWidthTexture);
          const uvAnimMaskTex = mtoonTexInfoFromIndex(tp._UvAnimMaskTexture);

          const owModeInt = Math.round(mtoonNum(fp._OutlineWidthMode, 0));
          const outlineWidthMode =
            owModeInt === 1 ? 'worldCoordinates' : owModeInt === 2 ? 'screenCoordinates' : 'none';
          const outlineWidthFactor = Math.max(0, mtoonNum(fp._OutlineWidth, 0) * 0.01);
          const outlineColorModeInt = Math.round(mtoonNum(fp._OutlineColorMode, 0));
          const outlineLightingMixFactor =
            outlineColorModeInt === 1 ? mtoonClamp(mtoonNum(fp._OutlineLightingMix, 1), 0, 1) : 0;

          let uvTransform = baseTex && baseTex.transform ? baseTex.transform : null;
          if (Array.isArray(vp._MainTex) && vp._MainTex.length >= 4) {
            uvTransform = {
              offset: [mtoonNum(vp._MainTex[0], 0), mtoonNum(vp._MainTex[1], 0)],
              scale: [mtoonNum(vp._MainTex[2], 1), mtoonNum(vp._MainTex[3], 1)],
              rotation: 0
            };
          }

          result[i] = {
            version: 'vrm0',
            materialIndex: i,
            alphaMode,
            alphaCutoff,
            doubleSided,
            cullMode,
            transparentWithZWrite,
            renderQueueOffsetNumber,
            baseColorFactor,
            baseColorTexture: baseTex,
            shadeColorFactor,
            shadeMultiplyTexture: shadeTex,
            shadingShiftFactor,
            shadingShiftTexture: null,
            shadingShiftTextureScale: 1,
            shadingToonyFactor,
            giEqualizationFactor: mtoonClamp(1 - mtoonNum(fp._IndirectLightIntensity, 0.1), 0, 1),
            lightColorAttenuation: mtoonClamp(mtoonNum(fp._LightColorAttenuation, 0), 0, 1),
            normalTexture: normalTex,
            normalScale: mtoonNum(fp._BumpScale, normalTex ? mtoonNum(normalTex.scale, 1) : 1),
            emissiveFactor,
            emissiveTexture: emissiveTex,
            matcapFactor: matcapTex ? [1, 1, 1] : [0, 0, 0],
            matcapTexture: matcapTex,
            parametricRimColorFactor: mtoonParseRgb(vp._RimColor, [0, 0, 0], true),
            parametricRimFresnelPowerFactor: Math.max(0, mtoonNum(fp._RimFresnelPower, 1)),
            parametricRimLiftFactor: mtoonNum(fp._RimLift, 0),
            rimMultiplyTexture: rimTex,
            rimLightingMixFactor: mtoonClamp(mtoonNum(fp._RimLightingMix, 0), 0, 1),
            outlineWidthMode,
            outlineWidthFactor,
            outlineWidthMultiplyTexture: outlineWidthTex,
            outlineColorFactor: mtoonParseRgb(vp._OutlineColor, [0, 0, 0], true),
            outlineLightingMixFactor,
            uvAnimationMaskTexture: uvAnimMaskTex,
            uvAnimationScrollXSpeedFactor: mtoonNum(fp._UvAnimScrollX, 0),
            uvAnimationScrollYSpeedFactor: -mtoonNum(fp._UvAnimScrollY, 0),
            uvAnimationRotationSpeedFactor: mtoonNum(fp._UvAnimRotation, 0) * Math.PI * 2,
            uvTransform
          };
          count++;
          if (detectedFormat === 'none') detectedFormat = 'vrm0';
        }
      }

      return { format: detectedFormat, count, materials: result };
    }

    function collectMToonTextureRequests(parsedMToon) {
      const requests = {};
      if (!parsedMToon || !parsedMToon.materials) return requests;
      const keys = Object.keys(parsedMToon.materials);
      const srgbFields = [
        'baseColorTexture',
        'shadeMultiplyTexture',
        'emissiveTexture',
        'matcapTexture',
        'rimMultiplyTexture'
      ];
      const linearFields = [
        'normalTexture',
        'shadingShiftTexture',
        'outlineWidthMultiplyTexture',
        'uvAnimationMaskTexture'
      ];
      for (let i = 0; i < keys.length; i++) {
        const def = parsedMToon.materials[keys[i]];
        for (let s = 0; s < srgbFields.length; s++) {
          const t = def[srgbFields[s]];
          if (t && typeof t.index === 'number') {
            if (!requests[t.index]) requests[t.index] = { srgb: false, linear: false };
            requests[t.index].srgb = true;
          }
        }
        for (let l = 0; l < linearFields.length; l++) {
          const t = def[linearFields[l]];
          if (t && typeof t.index === 'number') {
            if (!requests[t.index]) requests[t.index] = { srgb: false, linear: false };
            requests[t.index].linear = true;
          }
        }
      }
      return requests;
    }

    function loadMToonTextures(THREE, gltf, parsedMToon) {
      const requests = collectMToonTextureRequests(parsedMToon);
      const indices = Object.keys(requests);
      if (indices.length === 0 || !gltf || !gltf.parser || typeof gltf.parser.getDependency !== 'function') {
        return Promise.resolve({ srgb: {}, linear: {} });
      }
      const srgbMap = {};
      const linearMap = {};
      const srgbSpace = THREE.SRGBColorSpace || 'srgb';
      const linearSpace = THREE.NoColorSpace || '';
      const tasks = indices.map(function (k) {
        const idx = Number(k);
        const req = requests[k];
        return Promise.resolve(gltf.parser.getDependency('texture', idx))
          .then(function (tex) {
            if (!tex) return;
            if (req.srgb && req.linear) {
              const sTex = tex.clone();
              sTex.colorSpace = srgbSpace;
              sTex.needsUpdate = true;
              const lTex = tex.clone();
              lTex.colorSpace = linearSpace;
              lTex.needsUpdate = true;
              srgbMap[idx] = sTex;
              linearMap[idx] = lTex;
            } else if (req.srgb) {
              tex.colorSpace = srgbSpace;
              tex.needsUpdate = true;
              srgbMap[idx] = tex;
            } else if (req.linear) {
              tex.colorSpace = linearSpace;
              tex.needsUpdate = true;
              linearMap[idx] = tex;
            }
          })
          .catch(function () {});
      });
      return Promise.all(tasks).then(function () {
        return { srgb: srgbMap, linear: linearMap };
      });
    }

    function buildMToonUvMatrix(THREE, transform) {
      const m = new THREE.Matrix3();
      if (!transform) return m;
      const ox = transform.offset ? transform.offset[0] : 0;
      const oy = transform.offset ? transform.offset[1] : 0;
      const sx = transform.scale ? transform.scale[0] : 1;
      const sy = transform.scale ? transform.scale[1] : 1;
      const rot = transform.rotation || 0;
      m.setUvTransform(ox, oy, sx, sy, rot, 0, 0);
      return m;
    }

    const MTOON_SURFACE_VERTEX_SHADER = [
      'varying vec3 vViewPosition;',
      'varying vec2 vMtoonUv;',
      '#include <common>',
      '#include <uv_pars_vertex>',
      '#include <color_pars_vertex>',
      '#include <fog_pars_vertex>',
      '#include <normal_pars_vertex>',
      '#include <morphtarget_pars_vertex>',
      '#include <skinning_pars_vertex>',
      '#include <shadowmap_pars_vertex>',
      '#include <logdepthbuf_pars_vertex>',
      '#include <clipping_planes_pars_vertex>',
      'void main() {',
      '  #include <uv_vertex>',
      '  vMtoonUv = uv;',
      '  #include <color_vertex>',
      '  #include <morphcolor_vertex>',
      '  #include <beginnormal_vertex>',
      '  #include <morphnormal_vertex>',
      '  #include <skinbase_vertex>',
      '  #include <skinnormal_vertex>',
      '  #include <defaultnormal_vertex>',
      '  #include <normal_vertex>',
      '  #include <begin_vertex>',
      '  #include <morphtarget_vertex>',
      '  #include <skinning_vertex>',
      '  #include <project_vertex>',
      '  #include <logdepthbuf_vertex>',
      '  #include <clipping_planes_vertex>',
      '  vViewPosition = - mvPosition.xyz;',
      '  #include <worldpos_vertex>',
      '  #include <shadowmap_vertex>',
      '  #include <fog_vertex>',
      '}'
    ].join('\n');

    const MTOON_SURFACE_FRAGMENT_SHADER = [
      'varying vec3 vViewPosition;',
      'varying vec2 vMtoonUv;',
      'uniform vec4 uBaseColorFactor;',
      'uniform vec3 uShadeColorFactor;',
      'uniform vec3 uEmissiveFactor;',
      'uniform vec3 uMatcapFactor;',
      'uniform vec3 uParametricRimColorFactor;',
      'uniform float uParametricRimFresnelPowerFactor;',
      'uniform float uParametricRimLiftFactor;',
      'uniform float uRimLightingMixFactor;',
      'uniform float uShadingShiftFactor;',
      'uniform float uShadingShiftTextureScale;',
      'uniform float uShadingToonyFactor;',
      'uniform float uGiEqualizationFactor;',
      'uniform float uLightColorAttenuation;',
      'uniform float uAlphaCutoff;',
      'uniform float uAlphaMode;',
      'uniform float uUseUvAnim;',
      'uniform float uHasNormalMap;',
      'uniform float uHasMatcapMap;',
      'uniform vec2 uNormalScale;',
      'uniform mat3 uUvTransform;',
      'uniform float uUvAnimPhase;',
      'uniform vec2 uUvAnimScroll;',
      'uniform float uUvAnimRotation;',
      'uniform sampler2D uBaseMap;',
      'uniform sampler2D uShadeMap;',
      'uniform sampler2D uNormalMap;',
      'uniform sampler2D uEmissiveMap;',
      'uniform sampler2D uShadingShiftMap;',
      'uniform sampler2D uMatcapMap;',
      'uniform sampler2D uRimMap;',
      'uniform sampler2D uUvAnimMaskMap;',
      '#include <common>',
      '#include <dithering_pars_fragment>',
      '#include <color_pars_fragment>',
      '#include <fog_pars_fragment>',
      '#include <bsdfs>',
      '#include <lights_pars_begin>',
      '#include <normal_pars_fragment>',
      '#include <shadowmap_pars_fragment>',
      '#include <logdepthbuf_pars_fragment>',
      '#include <clipping_planes_pars_fragment>',
      'mat3 mtoonGetTangentFrame( vec3 eyePos, vec3 surfNorm, vec2 texUv ) {',
      '  vec3 q0 = dFdx( eyePos );',
      '  vec3 q1 = dFdy( eyePos );',
      '  vec2 st0 = dFdx( texUv );',
      '  vec2 st1 = dFdy( texUv );',
      '  vec3 N = surfNorm;',
      '  vec3 q1perp = cross( q1, N );',
      '  vec3 q0perp = cross( N, q0 );',
      '  vec3 T = q1perp * st0.x + q0perp * st1.x;',
      '  vec3 B = q1perp * st0.y + q0perp * st1.y;',
      '  float det = max( dot( T, T ), dot( B, B ) );',
      '  float sc = ( det == 0.0 ) ? 0.0 : inversesqrt( det );',
      '  return mat3( T * sc, B * sc, N );',
      '}',
      'float mtoonCalcShading( float dotNL, float shadowAtten, float shift ) {',
      '  float halfWidth = 1.0 - uShadingToonyFactor;',
      '  float s = clamp( ( dotNL + shift + halfWidth ) / max( 2.0 * halfWidth, 1e-5 ), 0.0, 1.0 );',
      '  return s * shadowAtten;',
      '}',
      'void mtoonAccumulateDirect( IncidentLight dLight, float shadowAtten, vec3 n, vec3 litCol, vec3 shadeCol, float shift, inout vec3 directAcc, inout vec3 totalIrr ) {',
      '  if ( !dLight.visible ) return;',
      '  float luma = dot( dLight.color, vec3( 0.2126, 0.7152, 0.0722 ) );',
      '  vec3 lCol = mix( dLight.color, vec3( luma ), uLightColorAttenuation );',
      '  float dotNL = dot( n, dLight.direction );',
      '  float shading = mtoonCalcShading( dotNL, shadowAtten, shift );',
      '  vec3 irr = lCol * RECIPROCAL_PI;',
      '  directAcc += mix( shadeCol, litCol, shading ) * irr;',
      '  totalIrr += irr;',
      '}',
      'void main() {',
      '  vec2 mtoonUv = ( uUvTransform * vec3( vMtoonUv, 1.0 ) ).xy;',
      '  if ( uUseUvAnim > 0.5 ) {',
      '    float uvAnimMask = texture2D( uUvAnimMaskMap, mtoonUv ).b;',
      '    float uvPhase = uUvAnimPhase * uvAnimMask;',
      '    float rotAng = uUvAnimRotation * uvPhase;',
      '    float cRot = cos( rotAng );',
      '    float sRot = sin( rotAng );',
      '    vec2 cUv = mtoonUv - vec2( 0.5 );',
      '    mtoonUv = vec2( cRot * cUv.x - sRot * cUv.y, sRot * cUv.x + cRot * cUv.y ) + vec2( 0.5 );',
      '    mtoonUv += uUvAnimScroll * uvPhase;',
      '  }',
      '  vec4 diffuseColor = uBaseColorFactor * texture2D( uBaseMap, mtoonUv );',
      '  #include <color_fragment>',
      '  #include <clipping_planes_fragment>',
      '  if ( uAlphaMode > 0.5 && uAlphaMode < 1.5 ) {',
      '    if ( diffuseColor.a < uAlphaCutoff ) discard;',
      '    diffuseColor.a = 1.0;',
      '  } else if ( uAlphaMode < 0.5 ) {',
      '    diffuseColor.a = 1.0;',
      '  }',
      '  #include <logdepthbuf_fragment>',
      '  vec3 litColor = diffuseColor.rgb;',
      '  vec3 shadeColor = uShadeColorFactor * texture2D( uShadeMap, mtoonUv ).rgb;',
      '  #ifdef USE_COLOR',
      '    shadeColor *= vColor.rgb;',
      '  #endif',
      '  #include <normal_fragment_begin>',
      '  if ( uHasNormalMap > 0.5 ) {',
      '    vec3 mapN = texture2D( uNormalMap, mtoonUv ).xyz * 2.0 - 1.0;',
      '    mapN.xy *= uNormalScale;',
      '    #ifdef USE_TANGENT',
      '      mat3 mtoonTbn = mat3( normalize( vTangent ), normalize( vBitangent ), normal );',
      '    #else',
      '      mat3 mtoonTbn = mtoonGetTangentFrame( - vViewPosition, normal, mtoonUv );',
      '    #endif',
      '    #if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )',
      '      mtoonTbn[0] *= faceDirection;',
      '      mtoonTbn[1] *= faceDirection;',
      '    #endif',
      '    normal = normalize( mtoonTbn * mapN );',
      '  }',
      '  float shadingShift = uShadingShiftFactor + texture2D( uShadingShiftMap, mtoonUv ).r * uShadingShiftTextureScale;',
      '  vec3 geometryPosition = - vViewPosition;',
      '  vec3 viewDir = ( isOrthographic ) ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition );',
      '  vec3 directLighting = vec3( 0.0 );',
      '  vec3 totalLightIrradiance = vec3( 0.0 );',
      '  IncidentLight directLight;',
      '  #if NUM_DIR_LIGHTS > 0',
      '    DirectionalLight directionalLight;',
      '    float dirShadow;',
      '    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0',
      '      DirectionalLightShadow directionalLightShadow;',
      '    #endif',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {',
      '      directionalLight = directionalLights[ i ];',
      '      getDirectionalLightInfo( directionalLight, directLight );',
      '      dirShadow = 1.0;',
      '      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )',
      '        directionalLightShadow = directionalLightShadows[ i ];',
      '        dirShadow = ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;',
      '      #endif',
      '      mtoonAccumulateDirect( directLight, dirShadow, normal, litColor, shadeColor, shadingShift, directLighting, totalLightIrradiance );',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  #if NUM_POINT_LIGHTS > 0',
      '    PointLight pointLight;',
      '    float ptShadow;',
      '    #if defined( USE_SHADOWMAP ) && NUM_POINT_LIGHT_SHADOWS > 0',
      '      PointLightShadow pointLightShadow;',
      '    #endif',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {',
      '      pointLight = pointLights[ i ];',
      '      getPointLightInfo( pointLight, geometryPosition, directLight );',
      '      ptShadow = 1.0;',
      '      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_POINT_LIGHT_SHADOWS ) && ( defined( SHADOWMAP_TYPE_PCF ) || defined( SHADOWMAP_TYPE_BASIC ) )',
      '        pointLightShadow = pointLightShadows[ i ];',
      '        ptShadow = ( directLight.visible && receiveShadow ) ? getPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowIntensity, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, vPointShadowCoord[ i ], pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : 1.0;',
      '      #endif',
      '      mtoonAccumulateDirect( directLight, ptShadow, normal, litColor, shadeColor, shadingShift, directLighting, totalLightIrradiance );',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  #if NUM_SPOT_LIGHTS > 0',
      '    SpotLight spotLight;',
      '    float spShadow;',
      '    #if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0',
      '      SpotLightShadow spotLightShadow;',
      '    #endif',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {',
      '      spotLight = spotLights[ i ];',
      '      getSpotLightInfo( spotLight, geometryPosition, directLight );',
      '      spShadow = 1.0;',
      '      #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )',
      '        spotLightShadow = spotLightShadows[ i ];',
      '        spShadow = ( directLight.visible && receiveShadow ) ? getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowIntensity, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, vSpotLightCoord[ i ] ) : 1.0;',
      '      #endif',
      '      mtoonAccumulateDirect( directLight, spShadow, normal, litColor, shadeColor, shadingShift, directLighting, totalLightIrradiance );',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  vec3 giPos = getAmbientLightIrradiance( ambientLightColor );',
      '  vec3 giNeg = giPos;',
      '  #if defined( USE_LIGHT_PROBES )',
      '    giPos += getLightProbeIrradiance( lightProbe, normal );',
      '    giNeg += getLightProbeIrradiance( lightProbe, - normal );',
      '  #endif',
      '  #if NUM_HEMI_LIGHTS > 0',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {',
      '      giPos += getHemisphereLightIrradiance( hemisphereLights[ i ], normal );',
      '      giNeg += getHemisphereLightIrradiance( hemisphereLights[ i ], - normal );',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  vec3 uniformGi = 0.5 * ( giPos + giNeg );',
      '  vec3 equalizedGi = mix( giPos, uniformGi, uGiEqualizationFactor );',
      '  vec3 giIrr = equalizedGi * RECIPROCAL_PI;',
      '  totalLightIrradiance += giIrr;',
      '  vec3 outgoingLight = directLighting + litColor * giIrr;',
      '  float rimNdotV = clamp( 1.0 - dot( normal, viewDir ) + uParametricRimLiftFactor, 0.0, 1.0 );',
      '  vec3 rim = pow( rimNdotV, max( uParametricRimFresnelPowerFactor, 1e-4 ) ) * uParametricRimColorFactor;',
      '  if ( uHasMatcapMap > 0.5 ) {',
      '    vec3 mcX = cross( vec3( 0.0, 1.0, 0.0 ), viewDir );',
      '    float mcXLen = length( mcX );',
      '    mcX = mcXLen > 1e-4 ? mcX / mcXLen : vec3( 1.0, 0.0, 0.0 );',
      '    vec3 mcY = cross( viewDir, mcX );',
      '    vec2 mcUv = vec2( dot( mcX, normal ), - dot( mcY, normal ) ) * 0.495 + 0.5;',
      '    rim += texture2D( uMatcapMap, mcUv ).rgb * uMatcapFactor;',
      '  }',
      '  rim *= texture2D( uRimMap, mtoonUv ).rgb;',
      '  vec3 rimLighting = mix( vec3( 1.0 ), totalLightIrradiance, uRimLightingMixFactor );',
      '  outgoingLight += rim * rimLighting;',
      '  vec3 emissive = uEmissiveFactor * texture2D( uEmissiveMap, mtoonUv ).rgb;',
      '  outgoingLight += emissive;',
      '  gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '  #include <fog_fragment>',
      '  #include <premultiplied_alpha_fragment>',
      '  #include <dithering_fragment>',
      '}'
    ].join('\n');

    const MTOON_OUTLINE_VERTEX_SHADER = [
      'varying vec3 vViewPosition;',
      'varying vec3 vOutlineNormal;',
      'varying vec2 vMtoonUv;',
      'uniform float uOutlineWidthFactor;',
      'uniform float uOutlineMode;',
      'uniform mat3 uUvTransform;',
      'uniform sampler2D uOutlineWidthMap;',
      '#include <common>',
      '#include <uv_pars_vertex>',
      '#include <color_pars_vertex>',
      '#include <fog_pars_vertex>',
      '#include <normal_pars_vertex>',
      '#include <morphtarget_pars_vertex>',
      '#include <skinning_pars_vertex>',
      '#include <logdepthbuf_pars_vertex>',
      '#include <clipping_planes_pars_vertex>',
      'void main() {',
      '  #include <uv_vertex>',
      '  vMtoonUv = uv;',
      '  #include <color_vertex>',
      '  #include <morphcolor_vertex>',
      '  #include <beginnormal_vertex>',
      '  #include <morphnormal_vertex>',
      '  #include <skinbase_vertex>',
      '  #include <skinnormal_vertex>',
      '  vec3 rawOutlineViewNormal = normalMatrix * objectNormal;',
      '  float ovLen = length( rawOutlineViewNormal );',
      '  vec3 outlineViewNormal = ovLen > 1e-5 ? rawOutlineViewNormal / ovLen : vec3( 0.0, 0.0, 1.0 );',
      '  vOutlineNormal = outlineViewNormal;',
      '  #include <defaultnormal_vertex>',
      '  #include <normal_vertex>',
      '  #include <begin_vertex>',
      '  #include <morphtarget_vertex>',
      '  #include <skinning_vertex>',
      '  vec2 owUv = ( uUvTransform * vec3( uv, 1.0 ) ).xy;',
      '  float widthMask = texture2D( uOutlineWidthMap, owUv ).g;',
      '  float outlineWidth = uOutlineWidthFactor * widthMask;',
      '  if ( uOutlineMode < 0.5 ) {',
      '    float onLen = length( objectNormal );',
      '    vec3 safeObjNormal = onLen > 1e-5 ? objectNormal / onLen : vec3( 0.0, 1.0, 0.0 );',
      '    transformed += safeObjNormal * outlineWidth;',
      '  }',
      '  #include <project_vertex>',
      '  if ( uOutlineMode > 0.5 ) {',
      '    vec3 clipNorm = mat3( projectionMatrix ) * outlineViewNormal;',
      '    float cnLen = length( clipNorm.xy );',
      '    vec2 screenDir = cnLen > 1e-5 ? clipNorm.xy / cnLen : vec2( 0.0 );',
      '    float aspect = projectionMatrix[ 1 ][ 1 ] / max( abs( projectionMatrix[ 0 ][ 0 ] ), 1e-5 );',
      '    screenDir.x /= max( aspect, 1e-5 );',
      '    gl_Position.xy += screenDir * ( outlineWidth * 2.0 * gl_Position.w );',
      '  }',
      '  #include <logdepthbuf_vertex>',
      '  #include <clipping_planes_vertex>',
      '  vViewPosition = - mvPosition.xyz;',
      '  #include <fog_vertex>',
      '}'
    ].join('\n');

    const MTOON_OUTLINE_FRAGMENT_SHADER = [
      'varying vec3 vViewPosition;',
      'varying vec3 vOutlineNormal;',
      'varying vec2 vMtoonUv;',
      'uniform vec4 uBaseColorFactor;',
      'uniform vec3 uOutlineColorFactor;',
      'uniform float uOutlineLightingMixFactor;',
      'uniform float uGiEqualizationFactor;',
      'uniform float uLightColorAttenuation;',
      'uniform float uAlphaCutoff;',
      'uniform float uAlphaMode;',
      'uniform float uUseUvAnim;',
      'uniform mat3 uUvTransform;',
      'uniform float uUvAnimPhase;',
      'uniform vec2 uUvAnimScroll;',
      'uniform float uUvAnimRotation;',
      'uniform sampler2D uBaseMap;',
      'uniform sampler2D uUvAnimMaskMap;',
      '#include <common>',
      '#include <dithering_pars_fragment>',
      '#include <color_pars_fragment>',
      '#include <fog_pars_fragment>',
      '#include <bsdfs>',
      '#include <lights_pars_begin>',
      '#include <logdepthbuf_pars_fragment>',
      '#include <clipping_planes_pars_fragment>',
      'void main() {',
      '  vec2 mtoonUv = ( uUvTransform * vec3( vMtoonUv, 1.0 ) ).xy;',
      '  if ( uUseUvAnim > 0.5 ) {',
      '    float uvAnimMask = texture2D( uUvAnimMaskMap, mtoonUv ).b;',
      '    float uvPhase = uUvAnimPhase * uvAnimMask;',
      '    float rotAng = uUvAnimRotation * uvPhase;',
      '    float cRot = cos( rotAng );',
      '    float sRot = sin( rotAng );',
      '    vec2 cUv = mtoonUv - vec2( 0.5 );',
      '    mtoonUv = vec2( cRot * cUv.x - sRot * cUv.y, sRot * cUv.x + cRot * cUv.y ) + vec2( 0.5 );',
      '    mtoonUv += uUvAnimScroll * uvPhase;',
      '  }',
      '  vec4 diffuseColor = uBaseColorFactor * texture2D( uBaseMap, mtoonUv );',
      '  #include <color_fragment>',
      '  #include <clipping_planes_fragment>',
      '  if ( uAlphaMode > 0.5 && uAlphaMode < 1.5 ) {',
      '    if ( diffuseColor.a < uAlphaCutoff ) discard;',
      '    diffuseColor.a = 1.0;',
      '  } else if ( uAlphaMode < 0.5 ) {',
      '    diffuseColor.a = 1.0;',
      '  }',
      '  #include <logdepthbuf_fragment>',
      '  vec3 outN = normalize( vOutlineNormal );',
      '  vec3 geometryPosition = - vViewPosition;',
      '  vec3 totalLightIrradiance = vec3( 0.0 );',
      '  IncidentLight directLight;',
      '  #if NUM_DIR_LIGHTS > 0',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {',
      '      getDirectionalLightInfo( directionalLights[ i ], directLight );',
      '      if ( directLight.visible ) {',
      '        float luma = dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) );',
      '        totalLightIrradiance += mix( directLight.color, vec3( luma ), uLightColorAttenuation ) * RECIPROCAL_PI;',
      '      }',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  #if NUM_POINT_LIGHTS > 0',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_POINT_LIGHTS; i ++ ) {',
      '      getPointLightInfo( pointLights[ i ], geometryPosition, directLight );',
      '      if ( directLight.visible ) {',
      '        float luma = dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) );',
      '        totalLightIrradiance += mix( directLight.color, vec3( luma ), uLightColorAttenuation ) * RECIPROCAL_PI;',
      '      }',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  #if NUM_SPOT_LIGHTS > 0',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {',
      '      getSpotLightInfo( spotLights[ i ], geometryPosition, directLight );',
      '      if ( directLight.visible ) {',
      '        float luma = dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) );',
      '        totalLightIrradiance += mix( directLight.color, vec3( luma ), uLightColorAttenuation ) * RECIPROCAL_PI;',
      '      }',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  vec3 giPos = getAmbientLightIrradiance( ambientLightColor );',
      '  vec3 giNeg = giPos;',
      '  #if defined( USE_LIGHT_PROBES )',
      '    giPos += getLightProbeIrradiance( lightProbe, outN );',
      '    giNeg += getLightProbeIrradiance( lightProbe, - outN );',
      '  #endif',
      '  #if NUM_HEMI_LIGHTS > 0',
      '    #pragma unroll_loop_start',
      '    for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {',
      '      giPos += getHemisphereLightIrradiance( hemisphereLights[ i ], outN );',
      '      giNeg += getHemisphereLightIrradiance( hemisphereLights[ i ], - outN );',
      '    }',
      '    #pragma unroll_loop_end',
      '  #endif',
      '  vec3 equalizedGi = mix( giPos, 0.5 * ( giPos + giNeg ), uGiEqualizationFactor );',
      '  totalLightIrradiance += equalizedGi * RECIPROCAL_PI;',
      '  vec3 litFactor = mix( vec3( 1.0 ), totalLightIrradiance, uOutlineLightingMixFactor );',
      '  vec3 outgoingLight = uOutlineColorFactor * litFactor;',
      '  gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
      '  #include <tonemapping_fragment>',
      '  #include <colorspace_fragment>',
      '  #include <fog_fragment>',
      '  #include <premultiplied_alpha_fragment>',
      '  #include <dithering_fragment>',
      '}'
    ].join('\n');

    const mtoonFallbackCache = new WeakMap();

    function getMToonFallbackTextures(THREE) {
      let entry = mtoonFallbackCache.get(THREE);
      if (entry) return entry;
      const makeTex = function (r, g, b, a) {
        const data = new Uint8Array([r, g, b, a]);
        const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
        tex.generateMipmaps = false;
        tex.minFilter = THREE.NearestFilter;
        tex.magFilter = THREE.NearestFilter;
        tex.needsUpdate = true;
        tex.userData = { awSharedFallback: true };
        return tex;
      };
      entry = {
        white: makeTex(255, 255, 255, 255),
        black: makeTex(0, 0, 0, 0),
        flatNormal: makeTex(128, 128, 255, 255)
      };
      mtoonFallbackCache.set(THREE, entry);
      return entry;
    }

    function computeMToonRenderOrder(def) {
      if (def.alphaMode === 'BLEND') {
        return (def.transparentWithZWrite ? 10 : 20) + def.renderQueueOffsetNumber;
      }
      return def.renderQueueOffsetNumber;
    }

    function hasMToonUvAnim(def) {
      return (
        Math.abs(def.uvAnimationScrollXSpeedFactor) > 1e-6 ||
        Math.abs(def.uvAnimationScrollYSpeedFactor) > 1e-6 ||
        Math.abs(def.uvAnimationRotationSpeedFactor) > 1e-6
      );
    }

    function buildMToonSurfaceMaterial(THREE, def, resolvedTextures, origMat) {
      const srgb = resolvedTextures.srgb || {};
      const linear = resolvedTextures.linear || {};
      const fallbacks = getMToonFallbackTextures(THREE);
      const baseMap = def.baseColorTexture ? srgb[def.baseColorTexture.index] || null : null;
      const shadeMap = def.shadeMultiplyTexture ? srgb[def.shadeMultiplyTexture.index] || null : null;
      const normalMap = def.normalTexture ? linear[def.normalTexture.index] || null : null;
      const emissiveMap = def.emissiveTexture ? srgb[def.emissiveTexture.index] || null : null;
      const shiftMap = def.shadingShiftTexture ? linear[def.shadingShiftTexture.index] || null : null;
      const matcapMap = def.matcapTexture ? srgb[def.matcapTexture.index] || null : null;
      const rimMap = def.rimMultiplyTexture ? srgb[def.rimMultiplyTexture.index] || null : null;
      const uvMaskMap = def.uvAnimationMaskTexture ? linear[def.uvAnimationMaskTexture.index] || null : null;
      const uvAnim = hasMToonUvAnim(def);
      const alphaModeCode = def.alphaMode === 'MASK' ? 1 : def.alphaMode === 'BLEND' ? 2 : 0;

      const uniforms = THREE.UniformsUtils.merge([
        THREE.UniformsLib.lights,
        THREE.UniformsLib.fog,
        {
          uBaseColorFactor: {
            value: new THREE.Vector4(
              def.baseColorFactor[0],
              def.baseColorFactor[1],
              def.baseColorFactor[2],
              def.baseColorFactor[3]
            )
          },
          uShadeColorFactor: {
            value: new THREE.Vector3(def.shadeColorFactor[0], def.shadeColorFactor[1], def.shadeColorFactor[2])
          },
          uEmissiveFactor: {
            value: new THREE.Vector3(def.emissiveFactor[0], def.emissiveFactor[1], def.emissiveFactor[2])
          },
          uMatcapFactor: { value: new THREE.Vector3(def.matcapFactor[0], def.matcapFactor[1], def.matcapFactor[2]) },
          uParametricRimColorFactor: {
            value: new THREE.Vector3(
              def.parametricRimColorFactor[0],
              def.parametricRimColorFactor[1],
              def.parametricRimColorFactor[2]
            )
          },
          uParametricRimFresnelPowerFactor: { value: def.parametricRimFresnelPowerFactor },
          uParametricRimLiftFactor: { value: def.parametricRimLiftFactor },
          uRimLightingMixFactor: { value: def.rimLightingMixFactor },
          uShadingShiftFactor: { value: def.shadingShiftFactor },
          uShadingShiftTextureScale: { value: def.shadingShiftTextureScale },
          uShadingToonyFactor: { value: def.shadingToonyFactor },
          uGiEqualizationFactor: { value: def.giEqualizationFactor },
          uLightColorAttenuation: { value: def.lightColorAttenuation },
          uAlphaCutoff: { value: def.alphaCutoff },
          uAlphaMode: { value: alphaModeCode },
          uUseUvAnim: { value: uvAnim ? 1 : 0 },
          uHasNormalMap: { value: normalMap ? 1 : 0 },
          uHasMatcapMap: { value: matcapMap ? 1 : 0 },
          uNormalScale: { value: new THREE.Vector2(def.normalScale, def.normalScale) },
          uUvTransform: { value: buildMToonUvMatrix(THREE, def.uvTransform) },
          uUvAnimPhase: { value: 0 },
          uUvAnimScroll: {
            value: new THREE.Vector2(def.uvAnimationScrollXSpeedFactor, def.uvAnimationScrollYSpeedFactor)
          },
          uUvAnimRotation: { value: def.uvAnimationRotationSpeedFactor },
          uBaseMap: { value: baseMap || fallbacks.white },
          uShadeMap: { value: shadeMap || fallbacks.white },
          uNormalMap: { value: normalMap || fallbacks.flatNormal },
          uEmissiveMap: { value: emissiveMap || fallbacks.white },
          uShadingShiftMap: { value: shiftMap || fallbacks.black },
          uMatcapMap: { value: matcapMap || fallbacks.black },
          uRimMap: { value: rimMap || fallbacks.white },
          uUvAnimMaskMap: { value: uvMaskMap || fallbacks.white }
        }
      ]);

      const side =
        def.cullMode === 'none' ? THREE.DoubleSide : def.cullMode === 'front' ? THREE.BackSide : THREE.FrontSide;
      const transparent = def.alphaMode === 'BLEND';
      const depthWrite = !transparent || Boolean(def.transparentWithZWrite);

      const mat = new THREE.ShaderMaterial({
        name: origMat && origMat.name ? origMat.name : 'MToonMaterial',
        uniforms,
        vertexShader: MTOON_SURFACE_VERTEX_SHADER,
        fragmentShader: MTOON_SURFACE_FRAGMENT_SHADER,
        lights: true,
        fog: true,
        clipping: true,
        toneMapped: true,
        side,
        transparent,
        depthWrite,
        vertexColors: Boolean(origMat && origMat.vertexColors)
      });

      mat.userData.awMToon = {
        def,
        isOutline: false,
        hasUvAnim: uvAnim,
        renderOrder: computeMToonRenderOrder(def)
      };
      return mat;
    }

    function buildMToonOutlineMaterial(THREE, def, resolvedTextures, origMat) {
      if (def.outlineWidthMode === 'none' || def.outlineWidthFactor <= 0) return null;
      const srgb = resolvedTextures.srgb || {};
      const linear = resolvedTextures.linear || {};
      const fallbacks = getMToonFallbackTextures(THREE);
      const baseMap = def.baseColorTexture ? srgb[def.baseColorTexture.index] || null : null;
      const widthMap = def.outlineWidthMultiplyTexture ? linear[def.outlineWidthMultiplyTexture.index] || null : null;
      const uvMaskMap = def.uvAnimationMaskTexture ? linear[def.uvAnimationMaskTexture.index] || null : null;
      const uvAnim = hasMToonUvAnim(def);
      const alphaModeCode = def.alphaMode === 'MASK' ? 1 : def.alphaMode === 'BLEND' ? 2 : 0;
      const outlineModeCode = def.outlineWidthMode === 'screenCoordinates' ? 1 : 0;

      const uniforms = THREE.UniformsUtils.merge([
        THREE.UniformsLib.lights,
        THREE.UniformsLib.fog,
        {
          uBaseColorFactor: {
            value: new THREE.Vector4(
              def.baseColorFactor[0],
              def.baseColorFactor[1],
              def.baseColorFactor[2],
              def.baseColorFactor[3]
            )
          },
          uOutlineColorFactor: {
            value: new THREE.Vector3(def.outlineColorFactor[0], def.outlineColorFactor[1], def.outlineColorFactor[2])
          },
          uOutlineWidthFactor: { value: def.outlineWidthFactor },
          uOutlineMode: { value: outlineModeCode },
          uOutlineLightingMixFactor: { value: def.outlineLightingMixFactor },
          uGiEqualizationFactor: { value: def.giEqualizationFactor },
          uLightColorAttenuation: { value: def.lightColorAttenuation },
          uAlphaCutoff: { value: def.alphaCutoff },
          uAlphaMode: { value: alphaModeCode },
          uUseUvAnim: { value: uvAnim && def.alphaMode !== 'OPAQUE' ? 1 : 0 },
          uUvTransform: { value: buildMToonUvMatrix(THREE, def.uvTransform) },
          uUvAnimPhase: { value: 0 },
          uUvAnimScroll: {
            value: new THREE.Vector2(def.uvAnimationScrollXSpeedFactor, def.uvAnimationScrollYSpeedFactor)
          },
          uUvAnimRotation: { value: def.uvAnimationRotationSpeedFactor },
          uBaseMap: { value: baseMap && def.alphaMode !== 'OPAQUE' ? baseMap : fallbacks.white },
          uOutlineWidthMap: { value: widthMap || fallbacks.white },
          uUvAnimMaskMap: { value: uvMaskMap || fallbacks.white }
        }
      ]);

      const transparent = def.alphaMode === 'BLEND';
      const depthWrite = !transparent || Boolean(def.transparentWithZWrite);

      const mat = new THREE.ShaderMaterial({
        name: (origMat && origMat.name ? origMat.name : 'MToonMaterial') + '_outline',
        uniforms,
        vertexShader: MTOON_OUTLINE_VERTEX_SHADER,
        fragmentShader: MTOON_OUTLINE_FRAGMENT_SHADER,
        lights: true,
        fog: true,
        clipping: true,
        toneMapped: true,
        side: THREE.BackSide,
        transparent,
        depthWrite,
        vertexColors: Boolean(origMat && origMat.vertexColors)
      });

      mat.userData.awMToon = {
        def,
        isOutline: true,
        hasUvAnim: uvAnim && def.alphaMode !== 'OPAQUE',
        renderOrder: computeMToonRenderOrder(def)
      };
      return mat;
    }

    function applyMToonMaterialsToModel(THREE, modelRoot, gltf, parsedMToon, resolvedTextures) {
      if (!modelRoot || !parsedMToon || parsedMToon.count === 0) return null;
      const associations = gltf && gltf.parser && gltf.parser.associations ? gltf.parser.associations : null;
      const surfaceByOrig = new Map();
      const outlineBySurface = new Map();
      const surfaceMaterials = [];
      const uvAnimMaterials = [];
      const replacedOriginals = new Set();

      function upgradeMaterial(origMat) {
        if (!origMat) return origMat;
        if (surfaceByOrig.has(origMat)) return surfaceByOrig.get(origMat);
        let matIdx = -1;
        if (associations && typeof associations.get === 'function') {
          const assoc = associations.get(origMat);
          if (assoc && typeof assoc.materials === 'number') {
            matIdx = assoc.materials;
          }
        }
        const def = matIdx >= 0 ? parsedMToon.materials[matIdx] : null;
        if (!def) {
          surfaceByOrig.set(origMat, origMat);
          return origMat;
        }
        const surfMat = buildMToonSurfaceMaterial(THREE, def, resolvedTextures, origMat);
        const outMat = buildMToonOutlineMaterial(THREE, def, resolvedTextures, origMat);
        surfaceByOrig.set(origMat, surfMat);
        surfaceMaterials.push(surfMat);
        if (surfMat.userData.awMToon.hasUvAnim) uvAnimMaterials.push(surfMat);
        if (outMat) {
          outlineBySurface.set(surfMat, outMat);
          if (outMat.userData.awMToon.hasUvAnim) uvAnimMaterials.push(outMat);
        }
        replacedOriginals.add(origMat);
        return surfMat;
      }

      modelRoot.traverse(function (obj) {
        if (!obj.isMesh || !obj.material) return;
        if (Array.isArray(obj.material)) {
          let minOrder = 0;
          let hasOrder = false;
          const nextArr = obj.material.map(function (m) {
            const upgraded = upgradeMaterial(m);
            if (upgraded && upgraded.userData && upgraded.userData.awMToon) {
              const ord = upgraded.userData.awMToon.renderOrder;
              if (!hasOrder || ord < minOrder) {
                minOrder = ord;
                hasOrder = true;
              }
            }
            return upgraded;
          });
          obj.material = nextArr;
          if (hasOrder) obj.renderOrder = minOrder;
        } else {
          const upgraded = upgradeMaterial(obj.material);
          obj.material = upgraded;
          if (upgraded && upgraded.userData && upgraded.userData.awMToon) {
            obj.renderOrder = upgraded.userData.awMToon.renderOrder;
          }
        }
      });

      replacedOriginals.forEach(function (oldMat) {
        if (oldMat && typeof oldMat.dispose === 'function') oldMat.dispose();
      });

      if (surfaceMaterials.length === 0) return null;
      return {
        materials: surfaceMaterials,
        surfaceByOrig,
        outlineBySurface,
        outlineByMesh: new Map(),
        outlineMeshes: [],
        uvAnimMaterials,
        uvTime: 0
      };
    }

    function remapMaterialMapsForMToon(materialMap, materialNameMap, mtoonRuntime) {
      if (!mtoonRuntime || !mtoonRuntime.surfaceByOrig) return;
      const map = mtoonRuntime.surfaceByOrig;
      if (materialMap && typeof materialMap === 'object') {
        const idxKeys = Object.keys(materialMap);
        for (let i = 0; i < idxKeys.length; i++) {
          const k = idxKeys[i];
          const entry = materialMap[k];
          if (Array.isArray(entry)) {
            materialMap[k] = entry.map(function (m) {
              return map.get(m) || m;
            });
          } else if (entry && map.has(entry)) {
            materialMap[k] = map.get(entry);
          }
        }
      }
      if (materialNameMap && typeof materialNameMap === 'object') {
        const nameKeys = Object.keys(materialNameMap);
        for (let j = 0; j < nameKeys.length; j++) {
          const nk = nameKeys[j];
          const arr = materialNameMap[nk];
          if (Array.isArray(arr)) {
            const next = [];
            for (let a = 0; a < arr.length; a++) {
              const mapped = map.get(arr[a]) || arr[a];
              if (mapped && next.indexOf(mapped) === -1) next.push(mapped);
            }
            materialNameMap[nk] = next;
          }
        }
      }
    }

    function attachMToonOutlinesToModel(THREE, modelRoot, mtoonRuntime, fpState) {
      if (!modelRoot || !mtoonRuntime || !mtoonRuntime.outlineBySurface || mtoonRuntime.outlineBySurface.size === 0) {
        return;
      }
      const headSet = fpState && Array.isArray(fpState.headMeshes) ? new Set(fpState.headMeshes) : null;
      const fpSet = fpState && Array.isArray(fpState.fpOnlyMeshes) ? new Set(fpState.fpOnlyMeshes) : null;
      const sourceMeshes = [];
      modelRoot.traverse(function (obj) {
        if (obj.isMesh && !obj.userData.awMToonOutline) sourceMeshes.push(obj);
      });

      for (let i = 0; i < sourceMeshes.length; i++) {
        const mesh = sourceMeshes[i];
        if (!mesh.parent || !mesh.geometry || !mesh.material) continue;
        let outlineMat = null;
        if (Array.isArray(mesh.material)) {
          let anyOutline = false;
          const arr = mesh.material.map(function (m) {
            const om = mtoonRuntime.outlineBySurface.get(m) || null;
            if (om) anyOutline = true;
            return om;
          });
          if (anyOutline) {
            const fallbackMat = arr.find(function (x) {
              return Boolean(x);
            });
            outlineMat = arr.map(function (x) {
              return x || fallbackMat;
            });
          }
        } else {
          outlineMat = mtoonRuntime.outlineBySurface.get(mesh.material) || null;
        }
        if (!outlineMat) continue;

        let outlineMesh;
        if (mesh.isSkinnedMesh && mesh.skeleton) {
          outlineMesh = new THREE.SkinnedMesh(mesh.geometry, outlineMat);
          outlineMesh.bind(mesh.skeleton, mesh.bindMatrix);
        } else {
          outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
        }
        outlineMesh.name = (mesh.name || 'mesh') + '_mtoonOutline';
        outlineMesh.position.copy(mesh.position);
        outlineMesh.quaternion.copy(mesh.quaternion);
        outlineMesh.scale.copy(mesh.scale);
        outlineMesh.frustumCulled = false;
        outlineMesh.castShadow = false;
        outlineMesh.receiveShadow = false;
        outlineMesh.renderOrder = mesh.renderOrder;
        outlineMesh.layers.mask = mesh.layers.mask;
        if (mesh.morphTargetInfluences) {
          outlineMesh.morphTargetInfluences = mesh.morphTargetInfluences;
          outlineMesh.morphTargetDictionary = mesh.morphTargetDictionary;
        }
        outlineMesh.userData.awMToonOutline = true;
        mesh.parent.add(outlineMesh);
        outlineMesh.userData.awMToonSourceMesh = mesh;
        if (mtoonRuntime.outlineByMesh) mtoonRuntime.outlineByMesh.set(mesh, outlineMesh);
        mtoonRuntime.outlineMeshes.push(outlineMesh);

        if (headSet && headSet.has(mesh)) fpState.headMeshes.push(outlineMesh);
        if (fpSet && fpSet.has(mesh)) fpState.fpOnlyMeshes.push(outlineMesh);
      }
    }

    const EXPRESSION_PRESETS = [
      'happy',
      'angry',
      'sad',
      'relaxed',
      'surprised',
      'neutral',
      'aa',
      'ih',
      'ou',
      'ee',
      'oh',
      'blink',
      'blinkLeft',
      'blinkRight',
      'lookUp',
      'lookDown',
      'lookLeft',
      'lookRight'
    ];

    const EXPRESSION_PRESET_SET = {};
    for (let epi = 0; epi < EXPRESSION_PRESETS.length; epi++) {
      EXPRESSION_PRESET_SET[EXPRESSION_PRESETS[epi]] = true;
    }

    const BLINK_EXPRESSION_SET = { blink: true, blinkLeft: true, blinkRight: true };
    const MOUTH_EXPRESSION_SET = { aa: true, ih: true, ou: true, ee: true, oh: true };
    const LOOKAT_EXPRESSION_SET = { lookUp: true, lookDown: true, lookLeft: true, lookRight: true };

    const VRM0_PRESET_MAP = {
      a: 'aa',
      i: 'ih',
      u: 'ou',
      e: 'ee',
      o: 'oh',
      joy: 'happy',
      sorrow: 'sad',
      fun: 'relaxed',
      blink_l: 'blinkLeft',
      blink_r: 'blinkRight',
      lookup: 'lookUp',
      lookdown: 'lookDown',
      lookleft: 'lookLeft',
      lookright: 'lookRight',
      blink: 'blink',
      angry: 'angry',
      neutral: 'neutral',
      surprised: 'surprised'
    };

    const MATERIAL_COLOR_TYPES = {
      color: true,
      emissionColor: true,
      shadeColor: true,
      matcapColor: true,
      rimColor: true,
      outlineColor: true
    };

    const VRM0_MATERIAL_PROP_MAP = {
      _Color: { kind: 'color', type: 'color' },
      _LitColor: { kind: 'color', type: 'color' },
      _EmissionColor: { kind: 'color', type: 'emissionColor' },
      _ShadeColor: { kind: 'color', type: 'shadeColor' },
      _RimColor: { kind: 'color', type: 'rimColor' },
      _OutlineColor: { kind: 'color', type: 'outlineColor' },
      _MainTex_ST: { kind: 'tex' },
      _ShadeTexture_ST: { kind: 'tex' },
      _EmissionMap_ST: { kind: 'tex' }
    };

    function normalizeOverrideType(v) {
      if (v === 'block' || v === 'blend') return v;
      return 'none';
    }

    function clamp01(v) {
      return v < 0 ? 0 : v > 1 ? 1 : v;
    }

    function parseColor4(arr) {
      if (!Array.isArray(arr) || arr.length < 3) return null;
      const r = Number(arr[0]);
      const g = Number(arr[1]);
      const b = Number(arr[2]);
      const a = arr.length >= 4 ? Number(arr[3]) : 1;
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) return null;
      return [r, g, b, a];
    }

    function parseVec2Array(arr, fx, fy) {
      if (!Array.isArray(arr) || arr.length < 2) return [fx, fy];
      const x = Number(arr[0]);
      const y = Number(arr[1]);
      return [Number.isFinite(x) ? x : fx, Number.isFinite(y) ? y : fy];
    }

    function parseVrm1ExpressionEntry(name, isPreset, raw) {
      if (!raw || typeof raw !== 'object') return null;
      const morphTargetBinds = [];
      if (Array.isArray(raw.morphTargetBinds)) {
        for (let i = 0; i < raw.morphTargetBinds.length; i++) {
          const b = raw.morphTargetBinds[i];
          if (!b || typeof b !== 'object') continue;
          if (typeof b.node !== 'number' || !Number.isInteger(b.node) || b.node < 0) continue;
          if (typeof b.index !== 'number' || !Number.isInteger(b.index) || b.index < 0) continue;
          const w = typeof b.weight === 'number' && Number.isFinite(b.weight) ? clamp01(b.weight) : 1;
          morphTargetBinds.push({ node: b.node, index: b.index, weight: w });
        }
      }

      const materialColorBinds = [];
      if (Array.isArray(raw.materialColorBinds)) {
        for (let j = 0; j < raw.materialColorBinds.length; j++) {
          const mc = raw.materialColorBinds[j];
          if (!mc || typeof mc !== 'object') continue;
          if (typeof mc.material !== 'number' || !Number.isInteger(mc.material) || mc.material < 0) continue;
          if (typeof mc.type !== 'string' || !MATERIAL_COLOR_TYPES[mc.type]) continue;
          const tv = parseColor4(mc.targetValue);
          if (!tv) continue;
          materialColorBinds.push({ material: mc.material, type: mc.type, targetValue: tv });
        }
      }

      const textureTransformBinds = [];
      if (Array.isArray(raw.textureTransformBinds)) {
        for (let k = 0; k < raw.textureTransformBinds.length; k++) {
          const tt = raw.textureTransformBinds[k];
          if (!tt || typeof tt !== 'object') continue;
          if (typeof tt.material !== 'number' || !Number.isInteger(tt.material) || tt.material < 0) continue;
          textureTransformBinds.push({
            material: tt.material,
            scale: parseVec2Array(tt.scale, 1, 1),
            offset: parseVec2Array(tt.offset, 0, 0)
          });
        }
      }

      return {
        name,
        isPreset: Boolean(isPreset),
        isBinary: Boolean(raw.isBinary),
        overrideBlink: normalizeOverrideType(raw.overrideBlink),
        overrideMouth: normalizeOverrideType(raw.overrideMouth),
        overrideLookAt: normalizeOverrideType(raw.overrideLookAt),
        morphTargetBinds,
        materialColorBinds,
        textureTransformBinds
      };
    }

    function parseExpressionsFromGltfJson(json) {
      if (!json || typeof json !== 'object') return null;
      const exts = json.extensions || {};

      if (exts.VRMC_vrm && exts.VRMC_vrm.expressions && typeof exts.VRMC_vrm.expressions === 'object') {
        const exprs = exts.VRMC_vrm.expressions;
        const entries = {};
        const preset = [];
        const custom = [];

        if (exprs.preset && typeof exprs.preset === 'object') {
          const pKeys = Object.keys(exprs.preset);
          for (let i = 0; i < pKeys.length; i++) {
            const pk = pKeys[i];
            if (!EXPRESSION_PRESET_SET[pk]) continue;
            const entry = parseVrm1ExpressionEntry(pk, true, exprs.preset[pk]);
            if (entry) {
              entries[pk] = entry;
              preset.push(pk);
            }
          }
        }

        if (exprs.custom && typeof exprs.custom === 'object') {
          const cKeys = Object.keys(exprs.custom);
          for (let j = 0; j < cKeys.length; j++) {
            const ck = cKeys[j];
            if (!ck || ck === '__proto__' || ck === 'constructor' || ck === 'prototype') continue;
            if (entries[ck]) continue;
            const entry = parseVrm1ExpressionEntry(ck, false, exprs.custom[ck]);
            if (entry) {
              entries[ck] = entry;
              custom.push(ck);
            }
          }
        }

        if (preset.length > 0 || custom.length > 0) {
          return { format: 'vrm1', entries, preset, custom };
        }
      }

      if (exts.VRM && exts.VRM.blendShapeMaster && Array.isArray(exts.VRM.blendShapeMaster.blendShapeGroups)) {
        const groups = exts.VRM.blendShapeMaster.blendShapeGroups;
        const entries = {};
        const preset = [];
        const custom = [];

        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          if (!g || typeof g !== 'object') continue;
          const rawPreset = typeof g.presetName === 'string' ? g.presetName.trim().toLowerCase() : '';
          const mappedPreset = VRM0_PRESET_MAP[rawPreset] || null;
          let name = mappedPreset;
          let isPreset = Boolean(mappedPreset);

          if (!name) {
            const rawName = typeof g.name === 'string' ? g.name.trim() : '';
            if (!rawName || rawName === '__proto__' || rawName === 'constructor' || rawName === 'prototype') continue;
            const lowerName = rawName.toLowerCase();
            if (VRM0_PRESET_MAP[lowerName] && !entries[VRM0_PRESET_MAP[lowerName]]) {
              name = VRM0_PRESET_MAP[lowerName];
              isPreset = true;
            } else {
              name = rawName;
              isPreset = false;
            }
          }

          const morphTargetBinds = [];
          if (Array.isArray(g.binds)) {
            for (let bi = 0; bi < g.binds.length; bi++) {
              const b = g.binds[bi];
              if (!b || typeof b !== 'object') continue;
              if (typeof b.mesh !== 'number' || !Number.isInteger(b.mesh) || b.mesh < 0) continue;
              if (typeof b.index !== 'number' || !Number.isInteger(b.index) || b.index < 0) continue;
              const rawWeight = typeof b.weight === 'number' && Number.isFinite(b.weight) ? b.weight : 100;
              const normWeight = clamp01(rawWeight / 100);
              morphTargetBinds.push({ mesh: b.mesh, index: b.index, weight: normWeight });
            }
          }

          const materialColorBinds = [];
          const textureTransformBinds = [];
          if (Array.isArray(g.materialValues)) {
            for (let mi = 0; mi < g.materialValues.length; mi++) {
              const mv = g.materialValues[mi];
              if (!mv || typeof mv !== 'object') continue;
              const prop = typeof mv.propertyName === 'string' ? mv.propertyName : '';
              const mapped = VRM0_MATERIAL_PROP_MAP[prop];
              if (!mapped) continue;
              const tv = parseColor4(mv.targetValue);
              if (!tv) continue;
              const matIdx =
                typeof mv.material === 'number' && Number.isInteger(mv.material) && mv.material >= 0
                  ? mv.material
                  : null;
              const matName =
                typeof mv.materialName === 'string' && mv.materialName.length > 0 ? mv.materialName : null;
              if (matIdx === null && !matName) continue;

              if (mapped.kind === 'color') {
                materialColorBinds.push({
                  material: matIdx,
                  materialName: matName,
                  type: mapped.type,
                  targetValue: tv
                });
              } else if (mapped.kind === 'tex') {
                textureTransformBinds.push({
                  material: matIdx,
                  materialName: matName,
                  scale: [tv[0], tv[1]],
                  offset: [tv[2], tv[3]]
                });
              }
            }
          }

          if (!entries[name]) {
            entries[name] = {
              name,
              isPreset,
              isBinary: Boolean(g.isBinary),
              overrideBlink: 'none',
              overrideMouth: 'none',
              overrideLookAt: 'none',
              morphTargetBinds,
              materialColorBinds,
              textureTransformBinds
            };
            if (isPreset) preset.push(name);
            else custom.push(name);
          }
        }

        if (preset.length > 0 || custom.length > 0) {
          return { format: 'vrm0', entries, preset, custom };
        }
      }

      return null;
    }

    function parseVrm1RangeMap(raw, defaultOutScale) {
      if (!raw || typeof raw !== 'object') {
        return { inputMaxValue: 90, outputScale: defaultOutScale };
      }
      const inMax =
        typeof raw.inputMaxValue === 'number' && Number.isFinite(raw.inputMaxValue) && raw.inputMaxValue > 0
          ? raw.inputMaxValue
          : 90;
      const outScale =
        typeof raw.outputScale === 'number' && Number.isFinite(raw.outputScale) ? raw.outputScale : defaultOutScale;
      return { inputMaxValue: inMax, outputScale: outScale };
    }

    function parseVrm0RangeMap(raw, defaultOutScale) {
      if (!raw || typeof raw !== 'object') {
        return { inputMaxValue: 90, outputScale: defaultOutScale };
      }
      const inMax = typeof raw.xRange === 'number' && Number.isFinite(raw.xRange) && raw.xRange > 0 ? raw.xRange : 90;
      const outScale = typeof raw.yRange === 'number' && Number.isFinite(raw.yRange) ? raw.yRange : defaultOutScale;
      return { inputMaxValue: inMax, outputScale: outScale };
    }

    function parseLookAtFromGltfJson(json) {
      if (!json || typeof json !== 'object') return null;
      const exts = json.extensions || {};

      if (exts.VRMC_vrm && exts.VRMC_vrm.lookAt && typeof exts.VRMC_vrm.lookAt === 'object') {
        const la = exts.VRMC_vrm.lookAt;
        const type = la.type === 'expression' ? 'expression' : 'bone';
        const defaultOut = type === 'expression' ? 1 : 10;
        const off = parseVec3Array(la.offsetFromHeadBone, 0, 0.06, 0.06);
        return {
          format: 'vrm1',
          type,
          offsetFromHeadBone: [off.x, off.y, off.z],
          rangeMapHorizontalInner: parseVrm1RangeMap(la.rangeMapHorizontalInner, defaultOut),
          rangeMapHorizontalOuter: parseVrm1RangeMap(la.rangeMapHorizontalOuter, defaultOut),
          rangeMapVerticalDown: parseVrm1RangeMap(la.rangeMapVerticalDown, defaultOut),
          rangeMapVerticalUp: parseVrm1RangeMap(la.rangeMapVerticalUp, defaultOut)
        };
      }

      if (exts.VRM && exts.VRM.firstPerson && typeof exts.VRM.firstPerson === 'object') {
        const fp = exts.VRM.firstPerson;
        const rawType = typeof fp.lookAtTypeName === 'string' ? fp.lookAtTypeName.trim().toLowerCase() : 'bone';
        const type = rawType === 'blendshape' ? 'expression' : 'bone';
        const defaultOut = type === 'expression' ? 1 : 10;
        const off0 =
          fp.firstPersonBoneOffset && typeof fp.firstPersonBoneOffset === 'object' ? fp.firstPersonBoneOffset : null;
        const ox = off0 && Number.isFinite(Number(off0.x)) ? Number(off0.x) : 0;
        const oy = off0 && Number.isFinite(Number(off0.y)) ? Number(off0.y) : 0.06;
        const oz = off0 && Number.isFinite(Number(off0.z)) ? Number(off0.z) : 0;
        return {
          format: 'vrm0',
          type,
          offsetFromHeadBone: [ox, oy, oz],
          rangeMapHorizontalInner: parseVrm0RangeMap(fp.lookAtHorizontalInner, defaultOut),
          rangeMapHorizontalOuter: parseVrm0RangeMap(fp.lookAtHorizontalOuter, defaultOut),
          rangeMapVerticalDown: parseVrm0RangeMap(fp.lookAtVerticalDown, defaultOut),
          rangeMapVerticalUp: parseVrm0RangeMap(fp.lookAtVerticalUp, defaultOut)
        };
      }

      return null;
    }

    function mapLookAtRange(angleDeg, rangeMap) {
      const inMax = rangeMap && rangeMap.inputMaxValue > 1e-3 ? rangeMap.inputMaxValue : 90;
      const outScale = rangeMap && Number.isFinite(rangeMap.outputScale) ? rangeMap.outputScale : 1;
      const t = clamp01(Math.abs(angleDeg) / inMax);
      return t * outScale;
    }

    function buildRuntimeExpressions(
      THREE,
      parsedExprs,
      parsedLookAt,
      bones,
      bind,
      nodeMap,
      meshNodeMap,
      materialMap,
      materialNameMap,
      splitClones,
      mtoonOutlineBySurface
    ) {
      const expressions = {};
      const presetNames = [];
      const customNames = [];
      const morphSlots = [];
      const morphSlotIndex = new Map();
      const materialStates = new Map();
      const textureStates = new Map();

      function collectMorphMeshesFromObj(obj, outList) {
        if (!obj) return;
        obj.traverse(function (ch) {
          if (ch.isMesh && Array.isArray(ch.morphTargetInfluences)) {
            if (outList.indexOf(ch) === -1) outList.push(ch);
            const clone = splitClones ? splitClones.get(ch) : null;
            if (clone && Array.isArray(clone.morphTargetInfluences) && outList.indexOf(clone) === -1) {
              outList.push(clone);
            }
          }
        });
      }

      function registerMorphSlot(mesh, idx) {
        let byMesh = morphSlotIndex.get(mesh);
        if (!byMesh) {
          byMesh = new Map();
          morphSlotIndex.set(mesh, byMesh);
        }
        if (byMesh.has(idx)) return byMesh.get(idx);
        const slot = {
          mesh,
          index: idx,
          base: Number.isFinite(mesh.morphTargetInfluences[idx]) ? mesh.morphTargetInfluences[idx] : 0,
          accum: 0
        };
        const slotIdx = morphSlots.length;
        morphSlots.push(slot);
        byMesh.set(idx, slotIdx);
        return slotIdx;
      }

      function resolveBindMaterials(bind) {
        const mats = [];
        if (typeof bind.material === 'number' && materialMap && materialMap[bind.material]) {
          const entry = materialMap[bind.material];
          if (Array.isArray(entry)) {
            for (let i = 0; i < entry.length; i++) {
              if (entry[i] && mats.indexOf(entry[i]) === -1) mats.push(entry[i]);
            }
          } else if (mats.indexOf(entry) === -1) {
            mats.push(entry);
          }
        }
        if (mats.length === 0 && bind.materialName && materialNameMap && materialNameMap[bind.materialName]) {
          const byName = materialNameMap[bind.materialName];
          for (let j = 0; j < byName.length; j++) {
            if (byName[j] && mats.indexOf(byName[j]) === -1) mats.push(byName[j]);
          }
        }
        return mats;
      }

      function ensureMaterialState(mat) {
        let st = materialStates.get(mat);
        if (st) return st;
        const u = mat.uniforms || null;
        st = {
          mat,
          baseColor: mat.color ? [mat.color.r, mat.color.g, mat.color.b] : null,
          baseOpacity: typeof mat.opacity === 'number' ? mat.opacity : 1,
          baseEmissive: mat.emissive ? [mat.emissive.r, mat.emissive.g, mat.emissive.b] : null,
          baseUniforms: {},
          baseMtoonVec: {},
          curColor: null,
          curOpacity: null,
          curEmissive: null,
          curUniforms: {},
          curMtoonVec: {},
          dirty: false
        };
        const uniformKeys = [
          'litFactor',
          'emissiveFactor',
          'shadeColorFactor',
          'matcapFactor',
          'parametricRimColorFactor',
          'outlineColorFactor'
        ];
        const mtoonVecKeys = [
          'uBaseColorFactor',
          'uEmissiveFactor',
          'uShadeColorFactor',
          'uMatcapFactor',
          'uParametricRimColorFactor',
          'uOutlineColorFactor'
        ];
        if (u) {
          for (let ui = 0; ui < uniformKeys.length; ui++) {
            const uk = uniformKeys[ui];
            if (u[uk] && u[uk].value && typeof u[uk].value.r === 'number') {
              st.baseUniforms[uk] = [u[uk].value.r, u[uk].value.g, u[uk].value.b];
            }
          }
          for (let mi = 0; mi < mtoonVecKeys.length; mi++) {
            const mk = mtoonVecKeys[mi];
            const val = u[mk] && u[mk].value;
            if (val && typeof val.x === 'number' && typeof val.y === 'number' && typeof val.z === 'number') {
              st.baseMtoonVec[mk] = typeof val.w === 'number' ? [val.x, val.y, val.z, val.w] : [val.x, val.y, val.z];
            }
          }
        }
        materialStates.set(mat, st);
        return st;
      }

      function ensureTextureState(tex) {
        let st = textureStates.get(tex);
        if (st) return st;
        st = {
          tex,
          isMToonUv: false,
          baseOffsetX: tex.offset ? tex.offset.x : 0,
          baseOffsetY: tex.offset ? tex.offset.y : 0,
          baseRepeatX: tex.repeat ? tex.repeat.x : 1,
          baseRepeatY: tex.repeat ? tex.repeat.y : 1,
          baseRotation: 0,
          curOffsetX: 0,
          curOffsetY: 0,
          curRepeatX: 1,
          curRepeatY: 1,
          dirty: false
        };
        textureStates.set(tex, st);
        return st;
      }

      function ensureMToonUvState(mat, outlineMat) {
        let st = textureStates.get(mat);
        if (st) return st;
        const tr =
          mat.userData && mat.userData.awMToon && mat.userData.awMToon.def
            ? mat.userData.awMToon.def.uvTransform
            : null;
        const ox = tr && tr.offset ? tr.offset[0] : 0;
        const oy = tr && tr.offset ? tr.offset[1] : 0;
        const sx = tr && tr.scale ? tr.scale[0] : 1;
        const sy = tr && tr.scale ? tr.scale[1] : 1;
        const rot = tr && typeof tr.rotation === 'number' ? tr.rotation : 0;
        st = {
          tex: null,
          mat,
          outlineMat: outlineMat || null,
          isMToonUv: true,
          baseOffsetX: ox,
          baseOffsetY: oy,
          baseRepeatX: sx,
          baseRepeatY: sy,
          baseRotation: rot,
          curOffsetX: ox,
          curOffsetY: oy,
          curRepeatX: sx,
          curRepeatY: sy,
          dirty: false
        };
        textureStates.set(mat, st);
        return st;
      }

      if (parsedExprs && parsedExprs.entries) {
        const orderedNames = (parsedExprs.preset || []).concat(parsedExprs.custom || []);
        for (let i = 0; i < orderedNames.length; i++) {
          const name = orderedNames[i];
          const raw = parsedExprs.entries[name];
          if (!raw) continue;

          const resolvedMorphs = [];
          for (let mi = 0; mi < raw.morphTargetBinds.length; mi++) {
            const mb = raw.morphTargetBinds[mi];
            const meshes = [];
            if (typeof mb.node === 'number' && nodeMap && nodeMap[mb.node]) {
              collectMorphMeshesFromObj(nodeMap[mb.node], meshes);
            } else if (typeof mb.mesh === 'number' && meshNodeMap && meshNodeMap[mb.mesh]) {
              const arr = meshNodeMap[mb.mesh];
              for (let ai = 0; ai < arr.length; ai++) {
                collectMorphMeshesFromObj(arr[ai], meshes);
              }
            }
            for (let k = 0; k < meshes.length; k++) {
              const mesh = meshes[k];
              if (mb.index >= 0 && mb.index < mesh.morphTargetInfluences.length) {
                const slotIdx = registerMorphSlot(mesh, mb.index);
                resolvedMorphs.push({ slotIdx, weight: mb.weight });
              }
            }
          }

          const resolvedColors = [];
          for (let ci = 0; ci < raw.materialColorBinds.length; ci++) {
            const cb = raw.materialColorBinds[ci];
            const mats = resolveBindMaterials(cb);
            for (let cm = 0; cm < mats.length; cm++) {
              const st = ensureMaterialState(mats[cm]);
              resolvedColors.push({ state: st, type: cb.type, targetValue: cb.targetValue });
              if (mtoonOutlineBySurface && (cb.type === 'outlineColor' || cb.type === 'color')) {
                const outMat = mtoonOutlineBySurface.get(mats[cm]);
                if (outMat) {
                  resolvedColors.push({
                    state: ensureMaterialState(outMat),
                    type: cb.type,
                    targetValue: cb.targetValue
                  });
                }
              }
            }
          }

          const resolvedTextures = [];
          for (let ti = 0; ti < raw.textureTransformBinds.length; ti++) {
            const tb = raw.textureTransformBinds[ti];
            const mats = resolveBindMaterials(tb);
            for (let tm = 0; tm < mats.length; tm++) {
              const mat = mats[tm];
              if (
                mat.uniforms &&
                mat.uniforms.uUvTransform &&
                mat.uniforms.uUvTransform.value &&
                typeof mat.uniforms.uUvTransform.value.setUvTransform === 'function'
              ) {
                const outMat = mtoonOutlineBySurface ? mtoonOutlineBySurface.get(mat) : null;
                const mst = ensureMToonUvState(mat, outMat);
                resolvedTextures.push({ state: mst, scale: tb.scale, offset: tb.offset });
                continue;
              }
              const texList = [];
              if (mat.map) texList.push(mat.map);
              if (mat.emissiveMap && mat.emissiveMap !== mat.map) texList.push(mat.emissiveMap);
              for (let tx = 0; tx < texList.length; tx++) {
                const tst = ensureTextureState(texList[tx]);
                resolvedTextures.push({ state: tst, scale: tb.scale, offset: tb.offset });
              }
            }
          }

          expressions[name] = {
            name,
            isPreset: raw.isPreset,
            isBinary: raw.isBinary,
            overrideBlink: raw.overrideBlink,
            overrideMouth: raw.overrideMouth,
            overrideLookAt: raw.overrideLookAt,
            morphs: resolvedMorphs,
            colors: resolvedColors,
            textures: resolvedTextures
          };

          if (raw.isPreset) presetNames.push(name);
          else customNames.push(name);
        }
      }

      const hasEyeBones = Boolean(bones && (bones.leftEye || bones.rightEye));
      const hasLookAtExprs = Boolean(
        expressions.lookUp || expressions.lookDown || expressions.lookLeft || expressions.lookRight
      );
      let lookAtConfig = parsedLookAt;
      if (!lookAtConfig) {
        if (hasEyeBones) {
          lookAtConfig = {
            format: 'auto',
            type: 'bone',
            offsetFromHeadBone: [0, 0.06, 0.06],
            rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 10 },
            rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 10 },
            rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 10 },
            rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 10 }
          };
        } else if (hasLookAtExprs) {
          lookAtConfig = {
            format: 'auto',
            type: 'expression',
            offsetFromHeadBone: [0, 0.06, 0.06],
            rangeMapHorizontalInner: { inputMaxValue: 90, outputScale: 1 },
            rangeMapHorizontalOuter: { inputMaxValue: 90, outputScale: 1 },
            rangeMapVerticalDown: { inputMaxValue: 90, outputScale: 1 },
            rangeMapVerticalUp: { inputMaxValue: 90, outputScale: 1 }
          };
        }
      }

      let lookAtType = 'none';
      if (lookAtConfig) {
        if (lookAtConfig.type === 'bone' && hasEyeBones) {
          lookAtType = 'bone';
        } else if (lookAtConfig.type === 'expression' && hasLookAtExprs) {
          lookAtType = 'expression';
        } else if (hasEyeBones) {
          lookAtType = 'bone';
        } else if (hasLookAtExprs) {
          lookAtType = 'expression';
        }
      }

      const allNames = presetNames.concat(customNames);
      const manualTargets = {};
      const manualCurrent = {};
      const effectiveWeights = {};
      const visemes = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

      const blinkState = {
        phase: 'wait',
        timer: 0,
        waitDuration: 2.5 + Math.random() * 4.0,
        doubleQueued: false,
        weight: 0
      };

      const lookState = {
        type: lookAtType,
        config: lookAtConfig,
        explicitTarget: null,
        currentYawDeg: 0,
        currentPitchDeg: 0,
        saccadeTimer: 1.5,
        saccadeYawDeg: 0,
        saccadePitchDeg: 0,
        autoTargetScanTimer: 0,
        cachedMirrors: null,
        cachedVisitors: null,
        lookUp: 0,
        lookDown: 0,
        lookLeft: 0,
        lookRight: 0
      };

      const tmpEyeOffset = new THREE.Vector3(
        lookAtConfig ? lookAtConfig.offsetFromHeadBone[0] : 0,
        lookAtConfig ? lookAtConfig.offsetFromHeadBone[1] : 0.06,
        lookAtConfig ? lookAtConfig.offsetFromHeadBone[2] : 0.06
      );
      const tmpEyeOrigin = new THREE.Vector3();
      const tmpTargetWorld = new THREE.Vector3();
      const tmpToTarget = new THREE.Vector3();
      const tmpHeadWorldQuat = new THREE.Quaternion();
      const tmpHeadBasisQuat = new THREE.Quaternion();
      const tmpInvHeadBasisQuat = new THREE.Quaternion();
      const tmpHeadWrapperQuat = new THREE.Quaternion();
      const tmpHeadDelta = new THREE.Quaternion();
      const tmpInvWrapper = new THREE.Matrix4();
      const tmpMat = new THREE.Matrix4();
      const tmpPos = new THREE.Vector3();
      const tmpScl = new THREE.Vector3();
      const tmpEyeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
      const tmpEyeQuat = new THREE.Quaternion();
      const tmpDeltaQuat = new THREE.Quaternion();
      const tmpMirrorPos = new THREE.Vector3();
      const tmpMirrorNormal = new THREE.Vector3();
      const tmpMirrorQuat = new THREE.Quaternion();
      const tmpCamPos = new THREE.Vector3();
      const tmpForwardWorld = new THREE.Vector3();

      let activeExpressionName = null;

      function resolveActiveExpressionName() {
        if (activeExpressionName && manualTargets[activeExpressionName] > 0) {
          return activeExpressionName;
        }
        let bestName = null;
        let bestWeight = 0;
        const keys = Object.keys(manualTargets);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const w = manualTargets[k];
          if (w > bestWeight) {
            bestWeight = w;
            bestName = k;
          }
        }
        activeExpressionName = bestName;
        return bestName;
      }

      function stepBlink(dt) {
        blinkState.timer += dt;
        if (blinkState.phase === 'wait') {
          blinkState.weight = 0;
          if (blinkState.timer >= blinkState.waitDuration) {
            blinkState.phase = 'blink';
            blinkState.timer = 0;
            blinkState.doubleQueued = Math.random() < 0.18;
          }
          return;
        }
        if (blinkState.phase === 'gap') {
          blinkState.weight = 0;
          if (blinkState.timer >= 0.11) {
            blinkState.phase = 'blink';
            blinkState.timer = 0;
          }
          return;
        }
        const t = blinkState.timer;
        if (t < 0.045) {
          const u = t / 0.045;
          blinkState.weight = u * u;
        } else if (t < 0.07) {
          blinkState.weight = 1;
        } else if (t < 0.14) {
          const u = 1 - (t - 0.07) / 0.07;
          blinkState.weight = u * (2 - u);
        } else {
          blinkState.weight = 0;
          blinkState.timer = 0;
          if (blinkState.doubleQueued) {
            blinkState.doubleQueued = false;
            blinkState.phase = 'gap';
          } else {
            blinkState.phase = 'wait';
            blinkState.waitDuration = 2.5 + Math.random() * 4.0;
          }
        }
      }

      function pickAutoLookTarget(avatarComp, eyeOrigin, headForwardWorld) {
        const sceneEl = avatarComp && avatarComp.el ? avatarComp.el.sceneEl : null;
        if (!sceneEl) return false;

        const isLocalRig = Boolean(
          avatarComp.el &&
          (avatarComp.el.id === 'rig' ||
            (avatarComp.data && avatarComp.data.firstPersonHide && !avatarComp._standProxy))
        );

        if (!isLocalRig) {
          const cam = sceneEl.camera;
          if (cam && typeof cam.getWorldPosition === 'function') {
            cam.getWorldPosition(tmpCamPos);
            const dx = tmpCamPos.x - eyeOrigin.x;
            const dy = tmpCamPos.y - eyeOrigin.y;
            const dz = tmpCamPos.z - eyeOrigin.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq > 0.04 && distSq < 64) {
              const invLen = 1 / Math.sqrt(distSq);
              const dot = (dx * headForwardWorld.x + dy * headForwardWorld.y + dz * headForwardWorld.z) * invLen;
              if (dot > 0.25) {
                tmpTargetWorld.copy(tmpCamPos);
                return true;
              }
            }
          }
          return false;
        }

        if (lookState.autoTargetScanTimer <= 0) {
          lookState.autoTargetScanTimer = 0.5;
          lookState.cachedMirrors =
            typeof sceneEl.querySelectorAll === 'function' ? sceneEl.querySelectorAll('[aw-mirror]') : null;
          lookState.cachedVisitors =
            typeof sceneEl.querySelectorAll === 'function' ? sceneEl.querySelectorAll('[aw-person]') : null;
        }

        if (lookState.cachedMirrors && lookState.cachedMirrors.length > 0) {
          let bestMirrorDist = 36;
          let foundMirror = false;
          for (let i = 0; i < lookState.cachedMirrors.length; i++) {
            const mEl = lookState.cachedMirrors[i];
            if (!mEl || !mEl.object3D || !mEl.object3D.visible) continue;
            mEl.object3D.getWorldPosition(tmpMirrorPos);
            const dx = tmpMirrorPos.x - eyeOrigin.x;
            const dy = tmpMirrorPos.y - eyeOrigin.y;
            const dz = tmpMirrorPos.z - eyeOrigin.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq > 0.09 && distSq < bestMirrorDist) {
              const invLen = 1 / Math.sqrt(distSq);
              const dot = (dx * headForwardWorld.x + dy * headForwardWorld.y + dz * headForwardWorld.z) * invLen;
              if (dot > 0.45) {
                mEl.object3D.getWorldQuaternion(tmpMirrorQuat);
                tmpMirrorNormal.set(0, 0, 1).applyQuaternion(tmpMirrorQuat).normalize();
                const signedDist =
                  (eyeOrigin.x - tmpMirrorPos.x) * tmpMirrorNormal.x +
                  (eyeOrigin.y - tmpMirrorPos.y) * tmpMirrorNormal.y +
                  (eyeOrigin.z - tmpMirrorPos.z) * tmpMirrorNormal.z;
                if (signedDist > 0.1) {
                  tmpTargetWorld.set(
                    eyeOrigin.x - 2 * signedDist * tmpMirrorNormal.x,
                    eyeOrigin.y - 2 * signedDist * tmpMirrorNormal.y,
                    eyeOrigin.z - 2 * signedDist * tmpMirrorNormal.z
                  );
                  bestMirrorDist = distSq;
                  foundMirror = true;
                }
              }
            }
          }
          if (foundMirror) return true;
        }

        if (lookState.cachedVisitors && lookState.cachedVisitors.length > 0) {
          let bestVisitorDist = 36;
          let foundVisitor = false;
          for (let vi = 0; vi < lookState.cachedVisitors.length; vi++) {
            const vEl = lookState.cachedVisitors[vi];
            if (!vEl || vEl === avatarComp.el || !vEl.object3D || !vEl.object3D.visible) continue;
            const vAvatar = vEl.components && vEl.components['aw-avatar'];
            if (vAvatar && vAvatar._bones && vAvatar._bones.head) {
              vAvatar._bones.head.getWorldPosition(tmpCamPos);
            } else {
              vEl.object3D.getWorldPosition(tmpCamPos);
              tmpCamPos.y += 1.5;
            }
            const dx = tmpCamPos.x - eyeOrigin.x;
            const dy = tmpCamPos.y - eyeOrigin.y;
            const dz = tmpCamPos.z - eyeOrigin.z;
            const distSq = dx * dx + dy * dy + dz * dz;
            if (distSq > 0.09 && distSq < bestVisitorDist) {
              const invLen = 1 / Math.sqrt(distSq);
              const dot = (dx * headForwardWorld.x + dy * headForwardWorld.y + dz * headForwardWorld.z) * invLen;
              if (dot > 0.35) {
                tmpTargetWorld.copy(tmpCamPos);
                bestVisitorDist = distSq;
                foundVisitor = true;
              }
            }
          }
          if (foundVisitor) return true;
        }

        return false;
      }

      function updateLookAt(dt, avatarComp, lookAtFactor) {
        lookState.lookUp = 0;
        lookState.lookDown = 0;
        lookState.lookLeft = 0;
        lookState.lookRight = 0;

        if (lookState.type === 'none' || !bones || !bones.head || !bind || !bind.rest || !bind.rest.head) {
          return;
        }

        lookState.autoTargetScanTimer -= dt;
        const headBone = bones.head;
        headBone.updateMatrixWorld(false);
        tmpEyeOrigin.copy(tmpEyeOffset).applyMatrix4(headBone.matrixWorld);
        headBone.getWorldQuaternion(tmpHeadWorldQuat);
        tmpHeadBasisQuat.copy(tmpHeadWorldQuat).multiply(bind.rest.head.invWorldQuat);
        tmpInvHeadBasisQuat.copy(tmpHeadBasisQuat).invert();
        tmpForwardWorld.set(0, 0, -1).applyQuaternion(tmpHeadBasisQuat).normalize();

        let hasTarget;
        let useSaccade = false;
        if (lookState.explicitTarget) {
          tmpTargetWorld.copy(lookState.explicitTarget);
          hasTarget = true;
        } else {
          useSaccade = true;
          hasTarget = pickAutoLookTarget(avatarComp, tmpEyeOrigin, tmpForwardWorld);
        }

        let desiredYawDeg = 0;
        let desiredPitchDeg = 0;
        if (hasTarget) {
          tmpToTarget.subVectors(tmpTargetWorld, tmpEyeOrigin);
          if (tmpToTarget.lengthSq() > 1e-6) {
            tmpToTarget.applyQuaternion(tmpInvHeadBasisQuat);
            const fz = -tmpToTarget.z;
            const rx = tmpToTarget.x;
            const uy = tmpToTarget.y;
            if (fz > 0.05) {
              desiredYawDeg = Math.atan2(rx, fz) * (180 / Math.PI);
              desiredPitchDeg = Math.atan2(uy, Math.hypot(rx, fz)) * (180 / Math.PI);
            }
          }
        }

        if (useSaccade) {
          lookState.saccadeTimer -= dt;
          if (lookState.saccadeTimer <= 0) {
            lookState.saccadeTimer = 1.2 + Math.random() * 2.3;
            lookState.saccadeYawDeg = (Math.random() - 0.5) * 5.0;
            lookState.saccadePitchDeg = (Math.random() - 0.5) * 3.0;
          }
          desiredYawDeg += lookState.saccadeYawDeg;
          desiredPitchDeg += lookState.saccadePitchDeg;
        }

        desiredYawDeg = Math.max(-75, Math.min(75, desiredYawDeg));
        desiredPitchDeg = Math.max(-55, Math.min(55, desiredPitchDeg));

        const damp = 1 - Math.exp(-(lookState.explicitTarget ? 18 : 10) * dt);
        lookState.currentYawDeg += (desiredYawDeg - lookState.currentYawDeg) * damp;
        lookState.currentPitchDeg += (desiredPitchDeg - lookState.currentPitchDeg) * damp;

        const yawDeg = lookState.currentYawDeg;
        const pitchDeg = lookState.currentPitchDeg;
        const cfg = lookState.config;

        if (lookState.type === 'expression') {
          if (yawDeg > 0) {
            lookState.lookRight = clamp01(mapLookAtRange(yawDeg, cfg.rangeMapHorizontalOuter)) * lookAtFactor;
          } else if (yawDeg < 0) {
            lookState.lookLeft = clamp01(mapLookAtRange(-yawDeg, cfg.rangeMapHorizontalOuter)) * lookAtFactor;
          }
          if (pitchDeg > 0) {
            lookState.lookUp = clamp01(mapLookAtRange(pitchDeg, cfg.rangeMapVerticalUp)) * lookAtFactor;
          } else if (pitchDeg < 0) {
            lookState.lookDown = clamp01(mapLookAtRange(-pitchDeg, cfg.rangeMapVerticalDown)) * lookAtFactor;
          }
          return;
        }

        if (lookState.type === 'bone' && avatarComp && avatarComp._wrapper) {
          tmpInvWrapper.copy(avatarComp._wrapper.matrixWorld).invert();
          tmpMat.multiplyMatrices(tmpInvWrapper, headBone.matrixWorld);
          tmpMat.decompose(tmpPos, tmpHeadWrapperQuat, tmpScl);
          tmpHeadDelta.copy(tmpHeadWrapperQuat).multiply(bind.rest.head.invWorldQuat);

          const degToRad = Math.PI / 180;
          const pitchSign = pitchDeg >= 0 ? 1 : -1;
          const pitchRm = pitchDeg >= 0 ? cfg.rangeMapVerticalUp : cfg.rangeMapVerticalDown;
          const pitchOutRad = pitchSign * mapLookAtRange(pitchDeg, pitchRm) * lookAtFactor * degToRad;

          if (bind.rest.leftEye) {
            const leftRm = yawDeg >= 0 ? cfg.rangeMapHorizontalInner : cfg.rangeMapHorizontalOuter;
            const leftYawOutRad = (yawDeg >= 0 ? 1 : -1) * mapLookAtRange(yawDeg, leftRm) * lookAtFactor * degToRad;
            tmpEyeEuler.set(pitchOutRad, -leftYawOutRad, 0, 'YXZ');
            tmpEyeQuat.setFromEuler(tmpEyeEuler);
            tmpDeltaQuat.copy(tmpHeadDelta).multiply(tmpEyeQuat);
            avatarComp._setBoneWorldDelta('leftEye', tmpDeltaQuat);
          }

          if (bind.rest.rightEye) {
            const rightRm = yawDeg >= 0 ? cfg.rangeMapHorizontalOuter : cfg.rangeMapHorizontalInner;
            const rightYawOutRad = (yawDeg >= 0 ? 1 : -1) * mapLookAtRange(yawDeg, rightRm) * lookAtFactor * degToRad;
            tmpEyeEuler.set(pitchOutRad, -rightYawOutRad, 0, 'YXZ');
            tmpEyeQuat.setFromEuler(tmpEyeEuler);
            tmpDeltaQuat.copy(tmpHeadDelta).multiply(tmpEyeQuat);
            avatarComp._setBoneWorldDelta('rightEye', tmpDeltaQuat);
          }
        }
      }

      function accumulateMtoonVec(st, u, key, tv, w, hasAlpha) {
        if (!st.baseMtoonVec[key] || !u || !u[key]) return;
        const base = st.baseMtoonVec[key];
        if (!st.curMtoonVec[key]) st.curMtoonVec[key] = base.slice();
        st.curMtoonVec[key][0] += (tv[0] - base[0]) * w;
        st.curMtoonVec[key][1] += (tv[1] - base[1]) * w;
        st.curMtoonVec[key][2] += (tv[2] - base[2]) * w;
        if (hasAlpha && base.length >= 4) {
          st.curMtoonVec[key][3] += (tv[3] - base[3]) * w;
        }
        st.dirty = true;
      }

      function applyMaterialColorBind(st, type, tv, w) {
        const mat = st.mat;
        const u = mat.uniforms || null;
        if (type === 'color') {
          if (st.baseColor && mat.color) {
            if (!st.curColor) st.curColor = [st.baseColor[0], st.baseColor[1], st.baseColor[2]];
            st.curColor[0] += (tv[0] - st.baseColor[0]) * w;
            st.curColor[1] += (tv[1] - st.baseColor[1]) * w;
            st.curColor[2] += (tv[2] - st.baseColor[2]) * w;
            if (st.curOpacity === null) st.curOpacity = st.baseOpacity;
            st.curOpacity += (tv[3] - st.baseOpacity) * w;
            st.dirty = true;
          }
          if (st.baseUniforms.litFactor && u && u.litFactor) {
            const base = st.baseUniforms.litFactor;
            if (!st.curUniforms.litFactor) st.curUniforms.litFactor = [base[0], base[1], base[2]];
            st.curUniforms.litFactor[0] += (tv[0] - base[0]) * w;
            st.curUniforms.litFactor[1] += (tv[1] - base[1]) * w;
            st.curUniforms.litFactor[2] += (tv[2] - base[2]) * w;
            st.dirty = true;
          }
          accumulateMtoonVec(st, u, 'uBaseColorFactor', tv, w, true);
        } else if (type === 'emissionColor') {
          if (st.baseEmissive && mat.emissive) {
            if (!st.curEmissive) st.curEmissive = [st.baseEmissive[0], st.baseEmissive[1], st.baseEmissive[2]];
            st.curEmissive[0] += (tv[0] - st.baseEmissive[0]) * w;
            st.curEmissive[1] += (tv[1] - st.baseEmissive[1]) * w;
            st.curEmissive[2] += (tv[2] - st.baseEmissive[2]) * w;
            st.dirty = true;
          }
          if (st.baseUniforms.emissiveFactor && u && u.emissiveFactor) {
            const base = st.baseUniforms.emissiveFactor;
            if (!st.curUniforms.emissiveFactor) st.curUniforms.emissiveFactor = [base[0], base[1], base[2]];
            st.curUniforms.emissiveFactor[0] += (tv[0] - base[0]) * w;
            st.curUniforms.emissiveFactor[1] += (tv[1] - base[1]) * w;
            st.curUniforms.emissiveFactor[2] += (tv[2] - base[2]) * w;
            st.dirty = true;
          }
          accumulateMtoonVec(st, u, 'uEmissiveFactor', tv, w, false);
        } else {
          const uniformName =
            type === 'shadeColor'
              ? 'shadeColorFactor'
              : type === 'matcapColor'
                ? 'matcapFactor'
                : type === 'rimColor'
                  ? 'parametricRimColorFactor'
                  : 'outlineColorFactor';
          const mtoonVecName =
            type === 'shadeColor'
              ? 'uShadeColorFactor'
              : type === 'matcapColor'
                ? 'uMatcapFactor'
                : type === 'rimColor'
                  ? 'uParametricRimColorFactor'
                  : 'uOutlineColorFactor';
          if (st.baseUniforms[uniformName] && u && u[uniformName]) {
            const base = st.baseUniforms[uniformName];
            if (!st.curUniforms[uniformName]) st.curUniforms[uniformName] = [base[0], base[1], base[2]];
            st.curUniforms[uniformName][0] += (tv[0] - base[0]) * w;
            st.curUniforms[uniformName][1] += (tv[1] - base[1]) * w;
            st.curUniforms[uniformName][2] += (tv[2] - base[2]) * w;
            st.dirty = true;
          }
          accumulateMtoonVec(st, u, mtoonVecName, tv, w, false);
        }
      }

      function commitMaterialAndTextureStates() {
        materialStates.forEach(function (st) {
          if (!st.dirty) return;
          const mat = st.mat;
          if (st.curColor && mat.color) {
            mat.color.setRGB(clamp01(st.curColor[0]), clamp01(st.curColor[1]), clamp01(st.curColor[2]));
          } else if (st.baseColor && mat.color) {
            mat.color.setRGB(st.baseColor[0], st.baseColor[1], st.baseColor[2]);
          }
          if (typeof mat.opacity === 'number') {
            mat.opacity = st.curOpacity !== null ? clamp01(st.curOpacity) : st.baseOpacity;
          }
          if (st.curEmissive && mat.emissive) {
            mat.emissive.setRGB(
              Math.max(0, st.curEmissive[0]),
              Math.max(0, st.curEmissive[1]),
              Math.max(0, st.curEmissive[2])
            );
          } else if (st.baseEmissive && mat.emissive) {
            mat.emissive.setRGB(st.baseEmissive[0], st.baseEmissive[1], st.baseEmissive[2]);
          }
          const u = mat.uniforms || null;
          if (u) {
            const uKeys = Object.keys(st.baseUniforms);
            for (let i = 0; i < uKeys.length; i++) {
              const uk = uKeys[i];
              if (!u[uk] || !u[uk].value) continue;
              const val = st.curUniforms[uk] || st.baseUniforms[uk];
              u[uk].value.setRGB(Math.max(0, val[0]), Math.max(0, val[1]), Math.max(0, val[2]));
            }
            const mKeys = Object.keys(st.baseMtoonVec);
            for (let m = 0; m < mKeys.length; m++) {
              const mk = mKeys[m];
              if (!u[mk] || !u[mk].value) continue;
              const mv = st.curMtoonVec[mk] || st.baseMtoonVec[mk];
              if (mv.length >= 4 && typeof u[mk].value.set === 'function') {
                u[mk].value.set(clamp01(mv[0]), clamp01(mv[1]), clamp01(mv[2]), clamp01(mv[3]));
              } else if (typeof u[mk].value.set === 'function') {
                u[mk].value.set(Math.max(0, mv[0]), Math.max(0, mv[1]), Math.max(0, mv[2]));
              }
            }
          }
          const hasOverride = Boolean(
            st.curColor ||
            st.curEmissive ||
            st.curOpacity !== null ||
            Object.keys(st.curUniforms).length > 0 ||
            Object.keys(st.curMtoonVec).length > 0
          );
          st.curColor = null;
          st.curOpacity = null;
          st.curEmissive = null;
          st.curUniforms = {};
          st.curMtoonVec = {};
          st.dirty = hasOverride;
        });

        textureStates.forEach(function (st) {
          if (!st.dirty) return;
          if (st.isMToonUv) {
            if (st.mat && st.mat.uniforms && st.mat.uniforms.uUvTransform && st.mat.uniforms.uUvTransform.value) {
              st.mat.uniforms.uUvTransform.value.setUvTransform(
                st.curOffsetX,
                st.curOffsetY,
                st.curRepeatX,
                st.curRepeatY,
                st.baseRotation,
                0,
                0
              );
            }
            if (
              st.outlineMat &&
              st.outlineMat.uniforms &&
              st.outlineMat.uniforms.uUvTransform &&
              st.outlineMat.uniforms.uUvTransform.value
            ) {
              st.outlineMat.uniforms.uUvTransform.value.setUvTransform(
                st.curOffsetX,
                st.curOffsetY,
                st.curRepeatX,
                st.curRepeatY,
                st.baseRotation,
                0,
                0
              );
            }
          } else if (st.tex) {
            if (st.tex.offset) st.tex.offset.set(st.curOffsetX, st.curOffsetY);
            if (st.tex.repeat) st.tex.repeat.set(st.curRepeatX, st.curRepeatY);
          }
          const stillModified =
            Math.abs(st.curOffsetX - st.baseOffsetX) > 1e-5 ||
            Math.abs(st.curOffsetY - st.baseOffsetY) > 1e-5 ||
            Math.abs(st.curRepeatX - st.baseRepeatX) > 1e-5 ||
            Math.abs(st.curRepeatY - st.baseRepeatY) > 1e-5;
          st.dirty = stillModified;
        });
      }

      const runtime = {
        count: allNames.length,
        presetNames,
        customNames,
        allNames,
        lookAtType,

        setExpression: function (name, weight) {
          if (!name || typeof name !== 'string' || name === 'neutral') {
            this.clearExpressions();
            return true;
          }
          const w = weight === undefined ? 1 : clamp01(Number(weight) || 0);
          if (w <= 0) {
            delete manualTargets[name];
            if (activeExpressionName === name) activeExpressionName = null;
            resolveActiveExpressionName();
            return true;
          }
          manualTargets[name] = w;
          if (manualCurrent[name] === undefined) manualCurrent[name] = 0;
          activeExpressionName = name;
          return Boolean(expressions[name]);
        },

        clearExpressions: function () {
          const keys = Object.keys(manualTargets);
          for (let i = 0; i < keys.length; i++) {
            delete manualTargets[keys[i]];
          }
          activeExpressionName = null;
        },

        setVisemes: function (map) {
          if (!map || typeof map !== 'object') {
            visemes.aa = 0;
            visemes.ih = 0;
            visemes.ou = 0;
            visemes.ee = 0;
            visemes.oh = 0;
            return;
          }
          visemes.aa = clamp01(Number(map.aa) || 0);
          visemes.ih = clamp01(Number(map.ih) || 0);
          visemes.ou = clamp01(Number(map.ou) || 0);
          visemes.ee = clamp01(Number(map.ee) || 0);
          visemes.oh = clamp01(Number(map.oh) || 0);
        },

        setLookTarget: function (target) {
          if (!target) {
            lookState.explicitTarget = null;
            return;
          }
          if (Array.isArray(target) && target.length >= 3) {
            const x = Number(target[0]);
            const y = Number(target[1]);
            const z = Number(target[2]);
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
              if (!lookState.explicitTarget) lookState.explicitTarget = new THREE.Vector3();
              lookState.explicitTarget.set(x, y, z);
            }
            return;
          }
          if (typeof target === 'object') {
            const x = Number(target.x);
            const y = Number(target.y);
            const z = Number(target.z);
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
              if (!lookState.explicitTarget) lookState.explicitTarget = new THREE.Vector3();
              lookState.explicitTarget.set(x, y, z);
            }
          }
        },

        getActiveExpression: function () {
          return resolveActiveExpressionName();
        },

        getActiveWeight: function () {
          const name = resolveActiveExpressionName();
          return name ? manualTargets[name] || 0 : 0;
        },

        getState: function () {
          const manualCopy = {};
          const mKeys = Object.keys(manualTargets);
          for (let i = 0; i < mKeys.length; i++) {
            manualCopy[mKeys[i]] = manualTargets[mKeys[i]];
          }
          const weightsCopy = {};
          const wKeys = Object.keys(effectiveWeights);
          for (let j = 0; j < wKeys.length; j++) {
            if (effectiveWeights[wKeys[j]] > 0) {
              weightsCopy[wKeys[j]] = effectiveWeights[wKeys[j]];
            }
          }
          return {
            activeExpression: resolveActiveExpressionName(),
            activeWeight: this.getActiveWeight(),
            manual: manualCopy,
            visemes: { aa: visemes.aa, ih: visemes.ih, ou: visemes.ou, ee: visemes.ee, oh: visemes.oh },
            blink: blinkState.weight,
            lookAt: {
              type: lookState.type,
              yaw: lookState.currentYawDeg,
              pitch: lookState.currentPitchDeg,
              target: lookState.explicitTarget
                ? { x: lookState.explicitTarget.x, y: lookState.explicitTarget.y, z: lookState.explicitTarget.z }
                : null
            },
            weights: weightsCopy
          };
        },

        update: function (dt, avatarComp) {
          stepBlink(dt);

          const smooth = 1 - Math.exp(-16 * dt);
          const curKeys = Object.keys(manualCurrent);
          for (let i = 0; i < curKeys.length; i++) {
            const k = curKeys[i];
            const target = manualTargets[k] || 0;
            const next = manualCurrent[k] + (target - manualCurrent[k]) * smooth;
            if (Math.abs(target - next) < 0.001) {
              if (target === 0) delete manualCurrent[k];
              else manualCurrent[k] = target;
            } else {
              manualCurrent[k] = next;
            }
          }
          const tKeys = Object.keys(manualTargets);
          for (let j = 0; j < tKeys.length; j++) {
            const tk = tKeys[j];
            if (manualCurrent[tk] === undefined) {
              const firstStep = manualTargets[tk] * smooth;
              manualCurrent[tk] = Math.abs(manualTargets[tk] - firstStep) < 0.001 ? manualTargets[tk] : firstStep;
            }
          }

          let blinkFactor = 1;
          let mouthFactor = 1;
          let lookAtFactor = 1;

          for (let a = 0; a < allNames.length; a++) {
            const nm = allNames[a];
            effectiveWeights[nm] = 0;
            if (BLINK_EXPRESSION_SET[nm] || MOUTH_EXPRESSION_SET[nm] || LOOKAT_EXPRESSION_SET[nm]) continue;
            const def = expressions[nm];
            const rawW = manualCurrent[nm] || 0;
            if (rawW <= 0) continue;
            const eff = def.isBinary ? (rawW >= 0.5 ? 1 : 0) : clamp01(rawW);
            effectiveWeights[nm] = eff;
            if (eff > 0) {
              if (def.overrideBlink === 'block') blinkFactor = 0;
              else if (def.overrideBlink === 'blend') blinkFactor *= clamp01(1 - eff);
              if (def.overrideMouth === 'block') mouthFactor = 0;
              else if (def.overrideMouth === 'blend') mouthFactor *= clamp01(1 - eff);
              if (def.overrideLookAt === 'block') lookAtFactor = 0;
              else if (def.overrideLookAt === 'blend') lookAtFactor *= clamp01(1 - eff);
            }
          }

          updateLookAt(dt, avatarComp, lookAtFactor);

          const autoBlinkEff = blinkState.weight * blinkFactor;
          if (expressions.blink) {
            const rawB = Math.max(autoBlinkEff, (manualCurrent.blink || 0) * blinkFactor);
            effectiveWeights.blink = expressions.blink.isBinary ? (rawB >= 0.5 ? 1 : 0) : clamp01(rawB);
          } else {
            if (expressions.blinkLeft) {
              const rawBL = Math.max(autoBlinkEff, (manualCurrent.blinkLeft || 0) * blinkFactor);
              effectiveWeights.blinkLeft = expressions.blinkLeft.isBinary ? (rawBL >= 0.5 ? 1 : 0) : clamp01(rawBL);
            }
            if (expressions.blinkRight) {
              const rawBR = Math.max(autoBlinkEff, (manualCurrent.blinkRight || 0) * blinkFactor);
              effectiveWeights.blinkRight = expressions.blinkRight.isBinary ? (rawBR >= 0.5 ? 1 : 0) : clamp01(rawBR);
            }
          }
          if (expressions.blink && expressions.blinkLeft && manualCurrent.blinkLeft) {
            const rawBL2 = manualCurrent.blinkLeft * blinkFactor;
            effectiveWeights.blinkLeft = expressions.blinkLeft.isBinary ? (rawBL2 >= 0.5 ? 1 : 0) : clamp01(rawBL2);
          }
          if (expressions.blink && expressions.blinkRight && manualCurrent.blinkRight) {
            const rawBR2 = manualCurrent.blinkRight * blinkFactor;
            effectiveWeights.blinkRight = expressions.blinkRight.isBinary ? (rawBR2 >= 0.5 ? 1 : 0) : clamp01(rawBR2);
          }

          const visemeKeys = ['aa', 'ih', 'ou', 'ee', 'oh'];
          for (let vi = 0; vi < visemeKeys.length; vi++) {
            const vk = visemeKeys[vi];
            const vDef = expressions[vk];
            if (!vDef) continue;
            const rawV = Math.max(visemes[vk], manualCurrent[vk] || 0) * mouthFactor;
            effectiveWeights[vk] = vDef.isBinary ? (rawV >= 0.5 ? 1 : 0) : clamp01(rawV);
          }

          const lookKeys = ['lookUp', 'lookDown', 'lookLeft', 'lookRight'];
          for (let li = 0; li < lookKeys.length; li++) {
            const lk = lookKeys[li];
            const lDef = expressions[lk];
            if (!lDef) continue;
            const rawL = Math.max(lookState[lk], (manualCurrent[lk] || 0) * lookAtFactor);
            effectiveWeights[lk] = lDef.isBinary ? (rawL >= 0.5 ? 1 : 0) : clamp01(rawL);
          }

          for (let si = 0; si < morphSlots.length; si++) {
            morphSlots[si].accum = morphSlots[si].base;
          }
          textureStates.forEach(function (tst) {
            tst.curOffsetX = tst.baseOffsetX;
            tst.curOffsetY = tst.baseOffsetY;
            tst.curRepeatX = tst.baseRepeatX;
            tst.curRepeatY = tst.baseRepeatY;
          });

          for (let ei = 0; ei < allNames.length; ei++) {
            const eName = allNames[ei];
            const w = effectiveWeights[eName];
            if (!w || w <= 0) continue;
            const def = expressions[eName];
            for (let mi = 0; mi < def.morphs.length; mi++) {
              const mb = def.morphs[mi];
              morphSlots[mb.slotIdx].accum += w * mb.weight;
            }
            for (let ci = 0; ci < def.colors.length; ci++) {
              const cb = def.colors[ci];
              applyMaterialColorBind(cb.state, cb.type, cb.targetValue, w);
            }
            for (let ti = 0; ti < def.textures.length; ti++) {
              const tb = def.textures[ti];
              const tst = tb.state;
              tst.curOffsetX += tb.offset[0] * w;
              tst.curOffsetY += tb.offset[1] * w;
              tst.curRepeatX *= 1 + (tb.scale[0] - 1) * w;
              tst.curRepeatY *= 1 + (tb.scale[1] - 1) * w;
              tst.dirty = true;
            }
          }

          for (let ms = 0; ms < morphSlots.length; ms++) {
            const slot = morphSlots[ms];
            slot.mesh.morphTargetInfluences[slot.index] = clamp01(slot.accum);
          }

          commitMaterialAndTextureStates();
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
        'hips',
        'spine',
        'head',
        'leftUpperArm',
        'leftLowerArm',
        'leftHand',
        'rightUpperArm',
        'rightLowerArm',
        'rightHand',
        'leftUpperLeg',
        'leftLowerLeg',
        'rightUpperLeg',
        'rightLowerLeg'
      ];
      let score = 0;
      const has = function (k) {
        return boneMap[k] !== undefined && boneMap[k] !== null;
      };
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
        let upx = 0,
          upy = 1,
          upz = 0;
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

      const outWeight =
        0.65 + (heightNorm > 0 ? heightNorm * 0.25 : 0) + (crossProj < 0 ? Math.min(0.4, -crossProj) : 0);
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

    const FBT_ROLES = ['hips', 'leftFoot', 'rightFoot', 'chest', 'leftKnee', 'rightKnee', 'leftElbow', 'rightElbow'];

    const FBT_WIRE_MAP = {
      hips: 'hp',
      leftFoot: 'lf',
      rightFoot: 'rf',
      chest: 'ch',
      leftKnee: 'lk',
      rightKnee: 'rk',
      leftElbow: 'le',
      rightElbow: 're'
    };

    const FBT_WIRE_TO_ROLE = {
      hp: 'hips',
      lf: 'leftFoot',
      rf: 'rightFoot',
      ch: 'chest',
      lk: 'leftKnee',
      rk: 'rightKnee',
      le: 'leftElbow',
      re: 'rightElbow'
    };

    const FBT_ORIENTED_ROLES = {
      hips: true,
      leftFoot: true,
      rightFoot: true,
      chest: true
    };

    const XR_BODY_JOINT_MAP = [
      ['hips', 'hips'],
      ['chest', 'chest'],
      ['spine-upper', 'chest'],
      ['left-foot-ankle', 'leftFoot'],
      ['right-foot-ankle', 'rightFoot'],
      ['left-leg-lower', 'leftKnee'],
      ['right-leg-lower', 'rightKnee'],
      ['left-arm-lower', 'leftElbow'],
      ['right-arm-lower', 'rightElbow']
    ];

    const TRACKER_PROFILE_RE =
      /(?:tracker|waist|pelvis|hip|foot|feet|ankle|knee|chest|elbow|slimevr|tundra|vive-tracker)/i;

    function roundFbtPos(n) {
      return Math.round(n * 1000) / 1000;
    }

    function roundFbtQuat(n) {
      return Math.round(n * 10000) / 10000;
    }

    function smoothstep01(edge0, edge1, x) {
      if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
      const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
      return t * t * (3 - 2 * t);
    }

    function evaluateGaitPhase(phaseRad, runBlend) {
      const twoPi = Math.PI * 2;
      const t = (((phaseRad % twoPi) + twoPi) % twoPi) / twoPi;
      const rb = Math.max(0, Math.min(1, Number.isFinite(runBlend) ? runBlend : 0));
      const stanceFrac = 0.58 - rb * 0.24;
      let stridePos;
      let lift;
      let anklePitch;
      let toePitch;
      let stanceWeight;
      let rearKick = 0;

      if (t < stanceFrac) {
        const u = t / stanceFrac;
        stridePos = 1 - 2 * u;
        lift = 0;
        stanceWeight = 1;
        const strikePitch = 0.17 * (1 - rb * 0.72);
        const pushPitch = -(0.26 + rb * 0.18);
        if (u < 0.18) {
          const k = u / 0.18;
          const s = k * k * (3 - 2 * k);
          anklePitch = strikePitch * (1 - s);
          toePitch = 0;
        } else if (u < 0.7) {
          anklePitch = 0;
          toePitch = 0;
        } else {
          const v = (u - 0.7) / 0.3;
          const sv = Math.sin(v * Math.PI * 0.5);
          anklePitch = pushPitch * sv;
          toePitch = (0.28 + rb * 0.12) * sv;
        }
      } else {
        const u = (t - stanceFrac) / (1 - stanceFrac);
        const smoothU = u * u * (3 - 2 * u);
        const runU = Math.pow(u, 0.88);
        const swingU = smoothU * (1 - rb) + runU * runU * (3 - 2 * runU) * rb;
        stridePos = -1 + 2 * swingU;
        const walkLift = Math.pow(Math.sin(u * Math.PI), 1.18);
        const earlyPeak = Math.sin(Math.pow(u, 0.76) * Math.PI);
        const runLift = Math.pow(Math.max(0, earlyPeak), 1.05);
        lift = walkLift * (1 - rb) + runLift * rb;
        rearKick = rb * Math.sin(Math.min(1, u / 0.62) * Math.PI) * (1 - u * 0.55);
        stanceWeight = 0;
        const pushPitch = -(0.26 + rb * 0.18);
        const strikePitch = 0.17 * (1 - rb * 0.72);
        if (u < 0.36) {
          const k = u / 0.36;
          const s = k * k * (3 - 2 * k);
          anklePitch = pushPitch + (0.04 - pushPitch) * s;
          toePitch = (0.28 + rb * 0.12) * (1 - s);
        } else {
          const k = (u - 0.36) / 0.64;
          const s = k * k * (3 - 2 * k);
          anklePitch = 0.04 + (strikePitch - 0.04) * s;
          toePitch = 0;
        }
      }

      return { t, stridePos, lift, anklePitch, toePitch, stanceWeight, rearKick };
    }

    function computeNaturalKneePole(sideSign, hipPos, footTarget, hipFwd, hipRight, footFwd, upAxis, footRestY) {
      const liftBias = Math.max(0, (footTarget.y - footRestY) * 0.65);
      const upWeight = 0.14 + Math.min(0.85, liftBias);
      let px = hipFwd.x * 0.58 + footFwd.x * 0.42 + hipRight.x * (sideSign * 0.15) + upAxis.x * upWeight;
      let py = hipFwd.y * 0.58 + footFwd.y * 0.42 + hipRight.y * (sideSign * 0.15) + upAxis.y * upWeight;
      let pz = hipFwd.z * 0.58 + footFwd.z * 0.42 + hipRight.z * (sideSign * 0.15) + upAxis.z * upWeight;

      const dx = footTarget.x - hipPos.x;
      const dy = footTarget.y - hipPos.y;
      const dz = footTarget.z - hipPos.z;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 1e-4) {
        const nx = dx / dLen;
        const ny = dy / dLen;
        const nz = dz / dLen;
        const perpDot = px * nx + py * ny + pz * nz;
        const bx = px - perpDot * nx;
        const by = py - perpDot * ny;
        const bz = pz - perpDot * nz;
        if (Math.hypot(bx, by, bz) < 0.08) {
          px += upAxis.x * 0.5 + hipRight.x * (sideSign * 0.25);
          py += upAxis.y * 0.5 + hipRight.y * (sideSign * 0.25);
          pz += upAxis.z * 0.5 + hipRight.z * (sideSign * 0.25);
        }
      }
      const len = Math.hypot(px, py, pz) || 1;
      return { x: px / len, y: py / len, z: pz / len };
    }

    const MOCAP_BONES = [
      'hips',
      'spine',
      'chest',
      'upperChest',
      'neck',
      'head',
      'leftShoulder',
      'leftUpperArm',
      'leftLowerArm',
      'leftHand',
      'rightShoulder',
      'rightUpperArm',
      'rightLowerArm',
      'rightHand',
      'leftUpperLeg',
      'leftLowerLeg',
      'leftFoot',
      'leftToes',
      'rightUpperLeg',
      'rightLowerLeg',
      'rightFoot',
      'rightToes'
    ];

    const MOCAP_PARENTS = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12, 0, 14, 15, 16, 0, 18, 19, 20];

    const MOCAP_CLIPS = {
      idle: { offset: 0, frames: 20 },
      walk: { offset: 20, frames: 28 },
      jog: { offset: 48, frames: 24 },
      sprint: { offset: 72, frames: 20 },
      jump: { offset: 92, frames: 16 },
      crouchIdle: { offset: 108, frames: 16 },
      crouchWalk: { offset: 124, frames: 24 }
    };

    const MOCAP_FRAME_STRIDE = 91;

    const MOCAP_LOCO_B64 = [
      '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',
      '5uF76DAAAAAASXY='
    ].join('');

    let _mocapDecoded = null;

    function getMocapLocomotionTable() {
      if (_mocapDecoded) return _mocapDecoded;
      let bytes;
      if (typeof atob === 'function') {
        const bin = atob(MOCAP_LOCO_B64);
        bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
      } else {
        return null;
      }
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const totalShorts = bytes.byteLength >> 1;
      const totalFrames = Math.floor(totalShorts / MOCAP_FRAME_STRIDE);
      const out = new Float32Array(totalFrames * MOCAP_FRAME_STRIDE);
      for (let f = 0; f < totalFrames; f++) {
        const base = f * MOCAP_FRAME_STRIDE;
        out[base + 0] = view.getInt16((base + 0) * 2, true) / 10000;
        out[base + 1] = view.getInt16((base + 1) * 2, true) / 10000;
        out[base + 2] = view.getInt16((base + 2) * 2, true) / 10000;
        for (let b = 0; b < 22; b++) {
          const qb = base + 3 + b * 4;
          const qx = view.getInt16((qb + 0) * 2, true) / 32767;
          const qy = view.getInt16((qb + 1) * 2, true) / 32767;
          const qz = view.getInt16((qb + 2) * 2, true) / 32767;
          const qw = view.getInt16((qb + 3) * 2, true) / 32767;
          const invLen = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
          out[qb + 0] = qx * invLen;
          out[qb + 1] = qy * invLen;
          out[qb + 2] = qz * invLen;
          out[qb + 3] = qw * invLen;
        }
      }
      _mocapDecoded = out;
      return out;
    }

    const _mpHipsA = new Float32Array(3);
    const _mpQuatsA = new Float32Array(88);
    const _mpHipsB = new Float32Array(3);
    const _mpQuatsB = new Float32Array(88);
    const _mpHipsTmp = new Float32Array(3);
    const _mpQuatsTmp = new Float32Array(88);
    const _mpHipsStand = new Float32Array(3);
    const _mpQuatsStand = new Float32Array(88);
    const _mpHipsCrouch = new Float32Array(3);
    const _mpQuatsCrouch = new Float32Array(88);
    const _mpHipsGrounded = new Float32Array(3);
    const _mpQuatsGrounded = new Float32Array(88);
    const _mpHipsJump = new Float32Array(3);
    const _mpQuatsJump = new Float32Array(88);
    const _mpHipsFinal = new Float32Array(3);
    const _mpQuatsFinal = new Float32Array(88);
    const _mpWorldQ = new Float32Array(88);

    function quatSlerpInto(ax, ay, az, aw, bx, by, bz, bw, t, out, off) {
      let dot = ax * bx + ay * by + az * bz + aw * bw;
      if (dot < 0) {
        dot = -dot;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
      }
      let rx;
      let ry;
      let rz;
      let rw;
      if (dot > 0.9995) {
        rx = ax + (bx - ax) * t;
        ry = ay + (by - ay) * t;
        rz = az + (bz - az) * t;
        rw = aw + (bw - aw) * t;
      } else {
        const theta0 = Math.acos(Math.min(1, dot));
        const sin0 = Math.sin(theta0);
        const s0 = Math.sin((1 - t) * theta0) / sin0;
        const s1 = Math.sin(t * theta0) / sin0;
        rx = ax * s0 + bx * s1;
        ry = ay * s0 + by * s1;
        rz = az * s0 + bz * s1;
        rw = aw * s0 + bw * s1;
      }
      const invLen = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
      out[off + 0] = rx * invLen;
      out[off + 1] = ry * invLen;
      out[off + 2] = rz * invLen;
      out[off + 3] = rw * invLen;
    }

    function sampleMocapClip(table, clipDef, phase01, outHips, outQuats) {
      const u = ((phase01 % 1) + 1) % 1;
      const fExact = u * clipDef.frames;
      const f0 = Math.floor(fExact) % clipDef.frames;
      const f1 = (f0 + 1) % clipDef.frames;
      const alpha = fExact - Math.floor(fExact);
      const b0 = (clipDef.offset + f0) * MOCAP_FRAME_STRIDE;
      const b1 = (clipDef.offset + f1) * MOCAP_FRAME_STRIDE;
      outHips[0] = table[b0 + 0] + (table[b1 + 0] - table[b0 + 0]) * alpha;
      outHips[1] = table[b0 + 1] + (table[b1 + 1] - table[b0 + 1]) * alpha;
      outHips[2] = table[b0 + 2] + (table[b1 + 2] - table[b0 + 2]) * alpha;
      for (let i = 0; i < 22; i++) {
        const off = i * 4;
        const q0 = b0 + 3 + off;
        const q1 = b1 + 3 + off;
        quatSlerpInto(
          table[q0 + 0],
          table[q0 + 1],
          table[q0 + 2],
          table[q0 + 3],
          table[q1 + 0],
          table[q1 + 1],
          table[q1 + 2],
          table[q1 + 3],
          alpha,
          outQuats,
          off
        );
      }
    }

    function copyMocapPose(srcHips, srcQuats, dstHips, dstQuats) {
      dstHips[0] = srcHips[0];
      dstHips[1] = srcHips[1];
      dstHips[2] = srcHips[2];
      dstQuats.set(srcQuats);
    }

    function blendMocapPoses(hipsA, quatsA, hipsB, quatsB, t, outHips, outQuats) {
      if (t <= 0.0001) {
        copyMocapPose(hipsA, quatsA, outHips, outQuats);
        return;
      }
      if (t >= 0.9999) {
        copyMocapPose(hipsB, quatsB, outHips, outQuats);
        return;
      }
      outHips[0] = hipsA[0] + (hipsB[0] - hipsA[0]) * t;
      outHips[1] = hipsA[1] + (hipsB[1] - hipsA[1]) * t;
      outHips[2] = hipsA[2] + (hipsB[2] - hipsA[2]) * t;
      for (let i = 0; i < 22; i++) {
        const off = i * 4;
        quatSlerpInto(
          quatsA[off + 0],
          quatsA[off + 1],
          quatsA[off + 2],
          quatsA[off + 3],
          quatsB[off + 0],
          quatsB[off + 1],
          quatsB[off + 2],
          quatsB[off + 3],
          t,
          outQuats,
          off
        );
      }
    }

    function accumulateMocapWorldQuats(localQuats, outWorld) {
      for (let i = 0; i < 22; i++) {
        const off = i * 4;
        const p = MOCAP_PARENTS[i];
        if (p < 0) {
          outWorld[off + 0] = localQuats[off + 0];
          outWorld[off + 1] = localQuats[off + 1];
          outWorld[off + 2] = localQuats[off + 2];
          outWorld[off + 3] = localQuats[off + 3];
        } else {
          const po = p * 4;
          const ax = outWorld[po + 0];
          const ay = outWorld[po + 1];
          const az = outWorld[po + 2];
          const aw = outWorld[po + 3];
          const bx = localQuats[off + 0];
          const by = localQuats[off + 1];
          const bz = localQuats[off + 2];
          const bw = localQuats[off + 3];
          const rx = aw * bx + ax * bw + ay * bz - az * by;
          const ry = aw * by - ax * bz + ay * bw + az * bx;
          const rz = aw * bz + ax * by - ay * bx + az * bw;
          const rw = aw * bw - ax * bx - ay * by - az * bz;
          const invLen = 1 / (Math.hypot(rx, ry, rz, rw) || 1);
          outWorld[off + 0] = rx * invLen;
          outWorld[off + 1] = ry * invLen;
          outWorld[off + 2] = rz * invLen;
          outWorld[off + 3] = rw * invLen;
        }
      }
    }

    function premultiplyYawWorldQ(worldQ, boneIdx, yawAngle) {
      if (Math.abs(yawAngle) < 1e-5) return;
      const half = yawAngle * 0.5;
      const sy = Math.sin(half);
      const cy = Math.cos(half);
      const off = boneIdx * 4;
      const bx = worldQ[off + 0];
      const by = worldQ[off + 1];
      const bz = worldQ[off + 2];
      const bw = worldQ[off + 3];
      worldQ[off + 0] = cy * bx + sy * bz;
      worldQ[off + 1] = cy * by + sy * bw;
      worldQ[off + 2] = cy * bz - sy * bx;
      worldQ[off + 3] = cy * bw - sy * by;
    }

    function readWorldQ(worldQ, boneIdx, targetQuat) {
      const off = boneIdx * 4;
      return targetQuat.set(worldQ[off + 0], worldQ[off + 1], worldQ[off + 2], worldQ[off + 3]);
    }

    function classifyTrackerRoleFromProfiles(profiles) {
      if (!Array.isArray(profiles) || profiles.length === 0) return null;
      const joined = profiles.join(' ').toLowerCase();
      if (/(?:waist|pelvis|hip)/.test(joined)) return 'hips';
      if (/(?:left[\s_-]*(?:foot|ankle)|(?:foot|ankle)[\s_-]*left)/.test(joined)) return 'leftFoot';
      if (/(?:right[\s_-]*(?:foot|ankle)|(?:foot|ankle)[\s_-]*right)/.test(joined)) return 'rightFoot';
      if (/(?:chest|torso|spine)/.test(joined)) return 'chest';
      if (/(?:left[\s_-]*knee|knee[\s_-]*left)/.test(joined)) return 'leftKnee';
      if (/(?:right[\s_-]*knee|knee[\s_-]*right)/.test(joined)) return 'rightKnee';
      if (/(?:left[\s_-]*elbow|elbow[\s_-]*left)/.test(joined)) return 'leftElbow';
      if (/(?:right[\s_-]*elbow|elbow[\s_-]*right)/.test(joined)) return 'rightElbow';
      return null;
    }

    function isTrackerInputSource(src, leftCtrlSrc, rightCtrlSrc) {
      if (!src || src === leftCtrlSrc || src === rightCtrlSrc) return false;
      if (src.hand) return false;
      if (!src.gripSpace && !src.targetRaySpace) return false;
      if (src.handedness === 'none') return true;
      const profiles = Array.isArray(src.profiles) ? src.profiles : [];
      for (let i = 0; i < profiles.length; i++) {
        if (typeof profiles[i] === 'string' && TRACKER_PROFILE_RE.test(profiles[i])) {
          return true;
        }
      }
      return false;
    }

    function clampQuaternionAngle(q, maxAngle, scratchAxis) {
      const w = Math.max(-1, Math.min(1, q.w));
      const angle = Math.acos(Math.abs(w)) * 2;
      if (angle <= maxAngle || angle < 1e-6) return q;
      const sinHalf = Math.sqrt(Math.max(0, 1 - w * w));
      if (sinHalf < 1e-6) return q.identity();
      const sign = w < 0 ? -1 : 1;
      scratchAxis.set((q.x * sign) / sinHalf, (q.y * sign) / sinHalf, (q.z * sign) / sinHalf).normalize();
      return q.setFromAxisAngle(scratchAxis, maxAngle);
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
            if (m.uniforms && typeof m.uniforms === 'object') {
              const uKeys = Object.keys(m.uniforms);
              for (let u = 0; u < uKeys.length; u++) {
                const uEntry = m.uniforms[uKeys[u]];
                if (uEntry && uEntry.value && uEntry.value.isTexture) textures.add(uEntry.value);
              }
            }
          }
        }
      });

      const bitmaps = new Set();
      textures.forEach(function (tex) {
        if (!tex || (tex.userData && tex.userData.awSharedFallback)) return;
        if (tex.image && typeof tex.image.close === 'function') {
          bitmaps.add(tex.image);
        }
        if (tex.dispose) tex.dispose();
      });
      bitmaps.forEach(function (bmp) {
        try {
          bmp.close();
        } catch (_err) {}
      });
      materials.forEach(function (mat) {
        if (mat.dispose) mat.dispose();
      });
      geometries.forEach(function (geo) {
        if (geo.dispose) geo.dispose();
      });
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
      mkMesh(new THREE.BoxGeometry(0.19, 0.21, 0.2), chassisMat, bones.head, 0, 0.095, 0, headLayer);

      mkMesh(new THREE.BoxGeometry(0.16, 0.055, 0.025), accentMat, bones.head, 0, 0.095, -0.098, headLayer);

      mkMesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12),
        trimMat,
        bones.head,
        -0.105,
        0.095,
        0,
        headLayer
      ).rotation.z = Math.PI / 2;
      mkMesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12),
        trimMat,
        bones.head,
        0.105,
        0.095,
        0,
        headLayer
      ).rotation.z = Math.PI / 2;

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
      const materialMap = {};
      const materialNameMap = {};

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
          if (typeof assoc.materials === 'number') {
            if (!materialMap[assoc.materials]) materialMap[assoc.materials] = [];
            if (materialMap[assoc.materials].indexOf(obj) === -1) materialMap[assoc.materials].push(obj);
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
            if (
              obj.children &&
              obj.children.some(function (ch) {
                return ch.isSkinnedMesh;
              })
            ) {
              return;
            }
          }
          assignResolvedBone(obj);
        });
      }

      if (sceneRoot) {
        sceneRoot.traverse(function (obj) {
          if (!obj.isMesh || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (let m = 0; m < mats.length; m++) {
            const mat = mats[m];
            if (mat && mat.name) {
              if (!materialNameMap[mat.name]) materialNameMap[mat.name] = [];
              if (materialNameMap[mat.name].indexOf(mat) === -1) materialNameMap[mat.name].push(mat);
            }
          }
        });
      }

      return { bones, nodeMap, meshNodeMap, materialMap, materialNameMap };
    }

    function setupFirstPersonVisibility(
      THREE,
      modelRoot,
      bones,
      firstPersonMeta,
      nodeMap,
      meshNodeMap,
      thirdPersonLayer,
      firstPersonOnlyLayer,
      hideHead
    ) {
      const tpLayer = hideHead ? thirdPersonLayer : 0;
      const fpLayer = hideHead ? firstPersonOnlyLayer : 0;

      const headObjSet = new Set();
      if (bones.head) {
        bones.head.traverse(function (o) {
          headObjSet.add(o);
        });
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
      const splitClones = new Map();
      const cloneSourceMap = splitClones;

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

              const split = classifyHeadTriangles(
                indices,
                skinIdxAttr.array,
                skinWgtAttr.array,
                headJointIndices,
                0.05
              );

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
                if (mesh.morphTargetInfluences) {
                  headMesh.morphTargetInfluences = mesh.morphTargetInfluences;
                  headMesh.morphTargetDictionary = mesh.morphTargetDictionary;
                }
                headMesh.layers.set(tpLayer);
                if (mesh.parent) mesh.parent.add(headMesh);
                if (typeof headMesh.updateMorphTargets === 'function') {
                  headMesh.updateMorphTargets();
                }
                headMeshes.push(headMesh);
                spawnedClones.push(headMesh);
                splitClones.set(mesh, headMesh);
              }
            }
          }
        }
      }

      return {
        headMeshes,
        fpOnlyMeshes,
        spawnedClones,
        splitClones,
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

      const leftArmPos = bones.leftUpperArm
        ? new THREE.Vector3().setFromMatrixPosition(bones.leftUpperArm.matrixWorld)
        : null;
      const rightArmPos = bones.rightUpperArm
        ? new THREE.Vector3().setFromMatrixPosition(bones.rightUpperArm.matrixWorld)
        : null;
      const headPos0 = bones.head ? new THREE.Vector3().setFromMatrixPosition(bones.head.matrixWorld) : null;
      const hipsPos0 = bones.hips ? new THREE.Vector3().setFromMatrixPosition(bones.hips.matrixWorld) : null;

      const facingYaw = detectFacingYaw(leftArmPos, rightArmPos, headPos0, hipsPos0, format);
      modelRoot.rotation.set(0, facingYaw, 0);
      wrapper.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(modelRoot);
      let floorY = isFinite(box.min.y) ? box.min.y : 0;
      if (bones.leftFoot || bones.rightFoot) {
        let footY = Infinity;
        if (bones.leftFoot) {
          footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftFoot.matrixWorld).y);
        }
        if (bones.rightFoot) {
          footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightFoot.matrixWorld).y);
        }
        if (bones.leftToes) {
          footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftToes.matrixWorld).y);
        }
        if (bones.rightToes) {
          footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightToes.matrixWorld).y);
        }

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

      function measureArmDroopComp(seg, sideSign) {
        if (!seg || !seg.dir || seg.dir.y >= -0.15) return null;
        const angle = Math.min(1.1, Math.atan2(-seg.dir.y, Math.max(0.05, Math.abs(seg.dir.x))));
        return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sideSign * angle);
      }

      const armDroopComp = {
        left: measureArmDroopComp(segments.leftUpperArm, -1),
        right: measureArmDroopComp(segments.rightUpperArm, 1)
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
      const topY = isFinite(box.max.y) ? box.max.y - floorY : headY + 0.18;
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
      const shoulderWidth =
        rest.leftUpperArm && rest.rightUpperArm
          ? Math.abs(rest.leftUpperArm.worldPos.x - rest.rightUpperArm.worldPos.x)
          : 0.32;
      const footStanceX =
        rest.leftFoot && rest.rightFoot ? 0.5 * Math.abs(rest.leftFoot.worldPos.x - rest.rightFoot.worldPos.x) : 0.1;

      let eyeForwardOffset = 0.05;
      if (
        rest.head &&
        ((rest.leftEye && rest.rightEye) ||
          (firstPersonMeta && firstPersonMeta.eyeOffset && Math.abs(eyeOffsetLocal.z) > 1e-4))
      ) {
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
        footStanceX: Math.max(0.072, Math.min(0.112, Math.min(footStanceX, shoulderWidth * 0.34))),
        rest,
        segments,
        armDroopComp,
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
        if (
          bytes.byteLength >= 20 &&
          bytes[0] === 0x67 &&
          bytes[1] === 0x6c &&
          bytes[2] === 0x54 &&
          bytes[3] === 0x46
        ) {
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
    const PRIMARY_MESH_RE =
      /(?:^|[_\-\s.])(body|skin|torso|base|face|head|eye|eyes|eyelash|eyelashes|eyebrow|eyebrows|brow|brows|mouth|teeth|tongue|hair|bangs|scalp|cornea|iris|sclera|avatar|wear|cloth|clothes|outfit|dress|shirt|pants|skirt|shoes|socks|glove|gloves)(?:$|[_\-\s.\d])/i;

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

    function discoverAvatarToggles(modelRoot, bones, fpState, mtoonRuntime) {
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
      const outlineByMesh = mtoonRuntime && mtoonRuntime.outlineByMesh ? mtoonRuntime.outlineByMesh : null;

      function isMToonOutlineObj(o) {
        return Boolean(o && o.userData && o.userData.awMToonOutline);
      }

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

      function collectLinkedOutlines(node, clones) {
        const outlines = [];
        if (!outlineByMesh) return outlines;
        function addFor(o) {
          const om = outlineByMesh.get(o);
          if (om && outlines.indexOf(om) === -1) outlines.push(om);
        }
        node.traverse(addFor);
        for (let ci = 0; ci < clones.length; ci++) {
          addFor(clones[ci]);
        }
        return outlines;
      }

      const allMeshes = [];
      modelRoot.traverse(function (o) {
        if (o.isMesh && !spawnedSet.has(o) && !isMToonOutlineObj(o)) allMeshes.push(o);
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
        node.traverse(function (o) {
          coveredNodes.add(o);
        });
      }

      modelRoot.traverse(function (obj) {
        if (obj === modelRoot || spawnedSet.has(obj) || isMToonOutlineObj(obj) || coveredNodes.has(obj)) return;
        if (!obj.name || !EXPLICIT_TOGGLE_RE.test(obj.name)) return;
        if (containsHumanoidBone(obj)) return;
        let hasRenderable = false;
        obj.traverse(function (ch) {
          if (ch.isMesh && !spawnedSet.has(ch) && !isMToonOutlineObj(ch)) hasRenderable = true;
        });
        if (!hasRenderable) return;
        if (entries.length >= 16) return;
        const linkedClones = collectLinkedClones(obj);
        entries.push({
          id: makeUniqueId(obj.name.trim()),
          label: formatToggleLabel(obj.name),
          node: obj,
          clones: linkedClones,
          outlines: collectLinkedOutlines(obj, linkedClones),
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
          const meshClones = collectLinkedClones(mesh);
          entries.push({
            id: makeUniqueId(rawName),
            label: formatToggleLabel(rawName),
            node: mesh,
            clones: meshClones,
            outlines: collectLinkedOutlines(mesh, meshClones),
            visible: mesh.visible !== false
          });
          markCovered(mesh);
        }
      }

      return entries;
    }

    const AVATAR_MEM_CACHE_MAX_ENTRIES = 16;
    const AVATAR_MEM_CACHE_MAX_BYTES = 80 * 1024 * 1024;
    const AVATAR_MEM_CACHE_ITEM_MAX = 16 * 1024 * 1024;
    const avatarBufferCache = new Map();
    let avatarBufferCacheBytes = 0;

    function normalizeAvatarCacheKey(url) {
      if (typeof url !== 'string') return '';
      const trimmed = url.trim();
      if (!trimmed) return '';
      if (trimmed.indexOf('blob:') === 0 || trimmed.indexOf('data:') === 0) return trimmed;
      try {
        if (typeof URL === 'function') {
          const base =
            typeof window !== 'undefined' && window.location && window.location.href ? window.location.href : undefined;
          return new URL(trimmed, base).href;
        }
      } catch (_err) {}
      return trimmed;
    }

    function getCachedAvatarBuffer(url) {
      const key = normalizeAvatarCacheKey(url);
      if (!key || !avatarBufferCache.has(key)) return null;
      const buf = avatarBufferCache.get(key);
      avatarBufferCache.delete(key);
      avatarBufferCache.set(key, buf);
      return buf.slice(0);
    }

    function setCachedAvatarBuffer(url, buffer) {
      const key = normalizeAvatarCacheKey(url);
      if (!key || !buffer || !(buffer instanceof ArrayBuffer)) return;
      if (key.indexOf('blob:') === 0 || key.indexOf('data:') === 0) return;
      if (buffer.byteLength <= 0 || buffer.byteLength > AVATAR_MEM_CACHE_ITEM_MAX) return;
      const copy = buffer.slice(0);
      if (avatarBufferCache.has(key)) {
        avatarBufferCacheBytes -= avatarBufferCache.get(key).byteLength;
        avatarBufferCache.delete(key);
      }
      avatarBufferCache.set(key, copy);
      avatarBufferCacheBytes += copy.byteLength;
      while (
        avatarBufferCache.size > AVATAR_MEM_CACHE_MAX_ENTRIES ||
        avatarBufferCacheBytes > AVATAR_MEM_CACHE_MAX_BYTES
      ) {
        const oldestKey = avatarBufferCache.keys().next().value;
        if (oldestKey === undefined) break;
        const oldBuf = avatarBufferCache.get(oldestKey);
        avatarBufferCache.delete(oldestKey);
        avatarBufferCacheBytes -= oldBuf ? oldBuf.byteLength : 0;
      }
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
          } catch (_err) {}
          sharedKtx2Loaders.set(renderer, kl);
        }
        return kl;
      }

      function ensureMeshoptDecoder() {
        const g = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
        const existing = THREE.MeshoptDecoder || g.MeshoptDecoder;
        if (existing) {
          return existing.ready
            ? existing.ready.then(function () {
                return existing;
              })
            : Promise.resolve(existing);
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
              dec.ready.then(
                function () {
                  resolve(dec);
                },
                function (err) {
                  meshoptLoadPromise = null;
                  reject(err);
                }
              );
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

      function getAvatarMaxTextureDim(sceneEl) {
        try {
          if (
            typeof window !== 'undefined' &&
            window.AWorldsGraphics &&
            typeof window.AWorldsGraphics.getController === 'function'
          ) {
            const ctrl = window.AWorldsGraphics.getController(sceneEl);
            const q = ctrl && typeof ctrl.getQuality === 'function' ? ctrl.getQuality() : '';
            if (q === 'low') return 512;
            if (q === 'medium') return 1024;
            if (q === 'high') return 2048;
            if (q === 'ultra') return 2048;
          }
        } catch (_err) {}
        return 2048;
      }

      function nextAnimationFrame() {
        return new Promise(function (resolve) {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(function () {
              resolve();
            });
          } else {
            setTimeout(resolve, 0);
          }
        });
      }

      function closeBitmapMap(bitmapMap) {
        if (!bitmapMap || typeof bitmapMap.forEach !== 'function') return;
        bitmapMap.forEach(function (bmp) {
          if (bmp && typeof bmp.close === 'function') {
            try {
              bmp.close();
            } catch (_err) {}
          }
        });
        bitmapMap.clear();
      }

      let avatarWorkerPool = null;
      let avatarWorkerPoolDisabled = false;

      function buildAvatarWorkerSource() {
        return [
          '"use strict";',
          'const CACHE_NAME = "aw-avatar-v1";',
          'const MAX_CACHE_BYTES = 42 * 1024 * 1024;',
          'function decodeBase64ToBytes(b64) {',
          '  const bin = atob(b64);',
          '  const out = new Uint8Array(bin.length);',
          '  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);',
          '  return out;',
          '}',
          'function parseGlbContainer(buffer) {',
          '  const bytes = new Uint8Array(buffer);',
          '  if (bytes.byteLength < 20) return null;',
          '  const view = new DataView(buffer);',
          '  if (view.getUint32(0, true) === 0x46546c67) {',
          '    const jsonLen = view.getUint32(12, true);',
          '    const jsonType = view.getUint32(16, true);',
          '    if (jsonType !== 0x4e4f534a || 20 + jsonLen > bytes.byteLength) return null;',
          '    const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLen)));',
          '    let binOffset = 0;',
          '    let binLength = 0;',
          '    const c1 = 20 + jsonLen;',
          '    if (c1 + 8 <= bytes.byteLength) {',
          '      const len1 = view.getUint32(c1, true);',
          '      const type1 = view.getUint32(c1 + 4, true);',
          '      if (type1 === 0x004e4942 && c1 + 8 + len1 <= bytes.byteLength) {',
          '        binOffset = c1 + 8;',
          '        binLength = len1;',
          '      }',
          '    }',
          '    return { json, binOffset, binLength };',
          '  }',
          '  if (bytes[0] === 0x7b) {',
          '    return { json: JSON.parse(new TextDecoder().decode(bytes)), binOffset: 0, binLength: 0 };',
          '  }',
          '  return null;',
          '}',
          'function inspectCompression(json) {',
          '  const out = { draco: false, meshopt: false, ktx2: false, extensions: [] };',
          '  if (!json) return out;',
          '  const seen = new Set();',
          '  const lists = [json.extensionsUsed, json.extensionsRequired];',
          '  for (let l = 0; l < lists.length; l++) {',
          '    const arr = lists[l];',
          '    if (!Array.isArray(arr)) continue;',
          '    for (let i = 0; i < arr.length; i++) {',
          '      if (typeof arr[i] === "string") seen.add(arr[i]);',
          '    }',
          '  }',
          '  out.extensions = Array.from(seen);',
          '  out.draco = seen.has("KHR_draco_mesh_compression");',
          '  out.meshopt = seen.has("EXT_meshopt_compression");',
          '  out.ktx2 = seen.has("KHR_texture_basisu");',
          '  return out;',
          '}',
          'async function fetchWithCache(url, useCache) {',
          '  const canCache = Boolean(useCache && typeof caches !== "undefined" && typeof url === "string" && url.indexOf("https://") === 0);',
          '  if (canCache) {',
          '    try {',
          '      const cache = await caches.open(CACHE_NAME);',
          '      const hit = await cache.match(url);',
          '      if (hit && hit.ok) return await hit.arrayBuffer();',
          '    } catch (_e) {}',
          '  }',
          '  const resp = await fetch(url);',
          '  if (!resp.ok) throw new Error("HTTP " + resp.status);',
          '  const buf = await resp.arrayBuffer();',
          '  if (canCache && buf.byteLength > 0 && buf.byteLength <= MAX_CACHE_BYTES) {',
          '    caches.open(CACHE_NAME).then(function (cache) {',
          '      const ct = resp.headers.get("content-type") || "model/gltf-binary";',
          '      return cache.put(url, new Response(buf.slice(0), { status: 200, headers: { "content-type": ct } }));',
          '    }).catch(function () {});',
          '  }',
          '  return buf;',
          '}',
          'async function decodeImageFromSpec(imgDef, json, buffer, binOffset, binLength, maxTexSize) {',
          '  if (!imgDef || typeof createImageBitmap !== "function") return null;',
          '  const mime = typeof imgDef.mimeType === "string" ? imgDef.mimeType.toLowerCase() : "";',
          '  if (mime === "image/ktx2" || mime === "image/basis") return null;',
          '  let blob = null;',
          '  if (typeof imgDef.bufferView === "number" && binLength > 0 && Array.isArray(json.bufferViews)) {',
          '    const bv = json.bufferViews[imgDef.bufferView];',
          '    if (!bv || !Number.isFinite(bv.byteLength) || bv.byteLength <= 0) return null;',
          '    const off = binOffset + (Number.isFinite(bv.byteOffset) ? bv.byteOffset : 0);',
          '    if (off < binOffset || off + bv.byteLength > buffer.byteLength) return null;',
          '    blob = new Blob([new Uint8Array(buffer, off, bv.byteLength)], { type: mime || "application/octet-stream" });',
          '  } else if (typeof imgDef.uri === "string" && imgDef.uri.indexOf("data:image/") === 0) {',
          '    const comma = imgDef.uri.indexOf(",");',
          '    if (comma < 0) return null;',
          '    const meta = imgDef.uri.slice(5, comma);',
          '    const dataMime = meta.split(";")[0] || mime || "image/png";',
          '    if (dataMime.indexOf("ktx2") >= 0 || dataMime.indexOf("basis") >= 0) return null;',
          '    if (meta.indexOf(";base64") < 0) return null;',
          '    blob = new Blob([decodeBase64ToBytes(imgDef.uri.slice(comma + 1))], { type: dataMime });',
          '  }',
          '  if (!blob) return null;',
          '  const opts = { premultiplyAlpha: "none", colorSpaceConversion: "none" };',
          '  let bmp;',
          '  try {',
          '    bmp = await createImageBitmap(blob, opts);',
          '  } catch (_err) {',
          '    bmp = await createImageBitmap(blob);',
          '  }',
          '  if (maxTexSize > 0 && bmp && (bmp.width > maxTexSize || bmp.height > maxTexSize)) {',
          '    const scale = maxTexSize / Math.max(bmp.width, bmp.height);',
          '    const rw = Math.max(4, Math.round(bmp.width * scale));',
          '    const rh = Math.max(4, Math.round(bmp.height * scale));',
          '    try {',
          '      const resized = await createImageBitmap(bmp, { resizeWidth: rw, resizeHeight: rh, resizeQuality: "medium", premultiplyAlpha: "none", colorSpaceConversion: "none" });',
          '      bmp.close();',
          '      bmp = resized;',
          '    } catch (_resizeErr) {}',
          '  }',
          '  return bmp;',
          '}',
          'self.onmessage = async function (evt) {',
          '  const msg = evt.data || {};',
          '  const id = msg.id;',
          '  let buffer = msg.buffer || null;',
          '  try {',
          '    if (!buffer) {',
          '      buffer = await fetchWithCache(msg.url, msg.useCache !== false);',
          '    }',
          '  } catch (err) {',
          '    self.postMessage({ id, ok: false, fetchFailed: true, error: err && err.message ? err.message : "fetch-failed" });',
          '    return;',
          '  }',
          '  try {',
          '    const parsed = parseGlbContainer(buffer);',
          '    const comp = inspectCompression(parsed ? parsed.json : null);',
          '    const bitmaps = [];',
          '    const transfer = [buffer];',
          '    if (parsed && parsed.json && Array.isArray(parsed.json.images) && typeof createImageBitmap === "function") {',
          '      const imgs = parsed.json.images;',
          '      for (let i = 0; i < imgs.length; i++) {',
          '        try {',
          '          const bmp = await decodeImageFromSpec(imgs[i], parsed.json, buffer, parsed.binOffset, parsed.binLength, msg.maxTexSize || 0);',
          '          if (bmp) {',
          '            bitmaps.push({ index: i, bitmap: bmp });',
          '            transfer.push(bmp);',
          '          }',
          '        } catch (_imgErr) {}',
          '      }',
          '    }',
          '    self.postMessage({ id, ok: true, buffer, comp, bitmaps }, transfer);',
          '  } catch (err) {',
          '    try {',
          '      self.postMessage({ id, ok: true, buffer, comp: { draco: false, meshopt: false, ktx2: false, extensions: [] }, bitmaps: [] }, [buffer]);',
          '    } catch (_postErr) {',
          '      self.postMessage({ id, ok: false, error: err && err.message ? err.message : "decode-failed" });',
          '    }',
          '  }',
          '};'
        ].join('\n');
      }

      function getAvatarWorkerPool() {
        if (avatarWorkerPool) return avatarWorkerPool;
        if (avatarWorkerPoolDisabled) return null;
        if (
          typeof Worker !== 'function' ||
          typeof Blob !== 'function' ||
          typeof URL !== 'function' ||
          typeof URL.createObjectURL !== 'function'
        ) {
          avatarWorkerPoolDisabled = true;
          return null;
        }
        try {
          const blob = new Blob([buildAvatarWorkerSource()], { type: 'application/javascript' });
          const scriptUrl = URL.createObjectURL(blob);
          const hc =
            typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
              ? navigator.hardwareConcurrency
              : 4;
          const size = Math.max(2, Math.min(4, Math.floor(hc / 2) || 2));
          const workers = [];
          const pending = new Map();
          const queue = [];
          let nextJobId = 1;

          function dispatchNext() {
            while (queue.length > 0) {
              let free = null;
              for (let i = 0; i < workers.length; i++) {
                if (!workers[i].busy) {
                  free = workers[i];
                  break;
                }
              }
              if (!free) return;
              queue.sort(function (a, b) {
                return a.getPriority() - b.getPriority();
              });
              const job = queue.shift();
              if (job.isCancelled && job.isCancelled()) {
                job.resolve(null);
                continue;
              }
              free.busy = true;
              free.jobId = job.id;
              pending.set(job.id, { job, slot: free });
              const payload = {
                id: job.id,
                url: job.url,
                buffer: job.buffer || null,
                maxTexSize: job.maxTexSize || 0,
                useCache: job.useCache !== false
              };
              const transfer = job.buffer ? [job.buffer] : [];
              try {
                free.worker.postMessage(payload, transfer);
              } catch (err) {
                free.busy = false;
                free.jobId = 0;
                pending.delete(job.id);
                job.reject(err);
              }
            }
          }

          for (let i = 0; i < size; i++) {
            const worker = new Worker(scriptUrl);
            const slot = { worker, busy: false, jobId: 0 };
            worker.onmessage = function (evt) {
              const data = evt.data || {};
              const entry = pending.get(data.id);
              slot.busy = false;
              slot.jobId = 0;
              if (entry) {
                pending.delete(data.id);
                if (data.ok) {
                  entry.job.resolve(data);
                } else {
                  const err = new Error(data.error || 'worker-error');
                  err.fetchFailed = Boolean(data.fetchFailed);
                  entry.job.reject(err);
                }
              }
              dispatchNext();
            };
            worker.onerror = function (errEvt) {
              const entry = slot.jobId ? pending.get(slot.jobId) : null;
              slot.busy = false;
              slot.jobId = 0;
              if (entry) {
                pending.delete(entry.job.id);
                entry.job.reject(new Error(errEvt && errEvt.message ? errEvt.message : 'worker-crashed'));
              }
              dispatchNext();
            };
            workers.push(slot);
          }

          avatarWorkerPool = {
            submit(opts) {
              return new Promise(function (resolve, reject) {
                const id = nextJobId++;
                queue.push({
                  id,
                  url: opts.url || '',
                  buffer: opts.buffer || null,
                  maxTexSize: opts.maxTexSize || 0,
                  useCache: opts.useCache !== false,
                  getPriority:
                    typeof opts.getPriority === 'function'
                      ? opts.getPriority
                      : function () {
                          return 100;
                        },
                  isCancelled: typeof opts.isCancelled === 'function' ? opts.isCancelled : null,
                  resolve,
                  reject
                });
                dispatchNext();
              });
            }
          };
          return avatarWorkerPool;
        } catch (_err) {
          avatarWorkerPoolDisabled = true;
          return null;
        }
      }

      const sceneAssemblyQueues = new WeakMap();

      function enqueueAvatarAssembly(sceneEl, getPriority, isCancelled, taskFn) {
        if (!sceneEl) {
          return isCancelled && isCancelled() ? Promise.resolve() : Promise.resolve().then(taskFn);
        }
        let q = sceneAssemblyQueues.get(sceneEl);
        if (!q) {
          q = { running: false, items: [] };
          sceneAssemblyQueues.set(sceneEl, q);
        }
        return new Promise(function (resolve, reject) {
          q.items.push({
            getPriority:
              typeof getPriority === 'function'
                ? getPriority
                : function () {
                    return 100;
                  },
            isCancelled: typeof isCancelled === 'function' ? isCancelled : null,
            taskFn,
            resolve,
            reject
          });
          if (!q.running) {
            q.running = true;
            const drain = function () {
              if (q.items.length === 0) {
                q.running = false;
                return;
              }
              q.items.sort(function (a, b) {
                return a.getPriority() - b.getPriority();
              });
              const item = q.items.shift();
              if (item.isCancelled && item.isCancelled()) {
                item.resolve(null);
                drain();
                return;
              }
              nextAnimationFrame()
                .then(function () {
                  if (item.isCancelled && item.isCancelled()) return null;
                  return item.taskFn();
                })
                .then(
                  function (res) {
                    item.resolve(res);
                    drain();
                  },
                  function (err) {
                    item.reject(err);
                    drain();
                  }
                );
            };
            drain();
          }
        });
      }

      const GLTF_FILTER_MAP = {
        9728: THREE.NearestFilter,
        9729: THREE.LinearFilter,
        9984: THREE.NearestMipmapNearestFilter,
        9985: THREE.LinearMipmapNearestFilter,
        9986: THREE.NearestMipmapLinearFilter,
        9987: THREE.LinearMipmapLinearFilter
      };

      const GLTF_WRAP_MAP = {
        33071: THREE.ClampToEdgeWrapping,
        33648: THREE.MirroredRepeatWrapping,
        10497: THREE.RepeatWrapping
      };

      function createVrmAwareLoader(predecodedBitmaps) {
        const loader = new THREE.GLTFLoader();
        if (predecodedBitmaps && predecodedBitmaps.size > 0) {
          loader.register(function (parser) {
            const texCache = new Map();
            return {
              name: 'aw_predecoded_textures',
              loadTexture: function (textureIndex) {
                const json = parser.json;
                const textureDef = json && json.textures ? json.textures[textureIndex] : null;
                if (!textureDef) return null;
                if (textureDef.extensions && textureDef.extensions.KHR_texture_basisu) return null;
                let sourceIndex;
                if (textureDef.extensions) {
                  if (
                    textureDef.extensions.EXT_texture_webp &&
                    textureDef.extensions.EXT_texture_webp.source !== undefined &&
                    predecodedBitmaps.has(textureDef.extensions.EXT_texture_webp.source)
                  ) {
                    sourceIndex = textureDef.extensions.EXT_texture_webp.source;
                  } else if (
                    textureDef.extensions.EXT_texture_avif &&
                    textureDef.extensions.EXT_texture_avif.source !== undefined &&
                    predecodedBitmaps.has(textureDef.extensions.EXT_texture_avif.source)
                  ) {
                    sourceIndex = textureDef.extensions.EXT_texture_avif.source;
                  }
                }
                if (
                  sourceIndex === undefined &&
                  textureDef.source !== undefined &&
                  predecodedBitmaps.has(textureDef.source)
                ) {
                  sourceIndex = textureDef.source;
                }
                if (sourceIndex === undefined) return null;
                const samplerKey = textureDef.sampler !== undefined ? textureDef.sampler : -1;
                const cacheKey = sourceIndex + ':' + samplerKey;
                if (texCache.has(cacheKey)) return texCache.get(cacheKey);
                const bmp = predecodedBitmaps.get(sourceIndex);
                const tex = new THREE.Texture(bmp);
                tex.flipY = false;
                const sourceDef = json.images ? json.images[sourceIndex] : null;
                tex.name = textureDef.name || (sourceDef && sourceDef.name) || '';
                const sampler =
                  json.samplers && textureDef.sampler !== undefined ? json.samplers[textureDef.sampler] || {} : {};
                tex.magFilter = GLTF_FILTER_MAP[sampler.magFilter] || THREE.LinearFilter;
                tex.minFilter = GLTF_FILTER_MAP[sampler.minFilter] || THREE.LinearMipmapLinearFilter;
                tex.wrapS = GLTF_WRAP_MAP[sampler.wrapS] || THREE.RepeatWrapping;
                tex.wrapT = GLTF_WRAP_MAP[sampler.wrapT] || THREE.RepeatWrapping;
                tex.generateMipmaps = tex.minFilter !== THREE.NearestFilter && tex.minFilter !== THREE.LinearFilter;
                tex.needsUpdate = true;
                if (parser.associations && typeof parser.associations.set === 'function') {
                  parser.associations.set(tex, { textures: textureIndex });
                }
                const promise = Promise.resolve(tex);
                texCache.set(cacheKey, promise);
                return promise;
              }
            };
          });
        }
        const vrmExts = [
          'VRM',
          'VRMC_vrm',
          'VRMC_materials_mtoon',
          'VRMC_springBone',
          'VRMC_springBone_extended_collider',
          'VRMC_node_constraint'
        ];
        for (let i = 0; i < vrmExts.length; i++) {
          (function (extName) {
            loader.register(function () {
              return { name: extName };
            });
          })(vrmExts[i]);
        }
        return loader;
      }

      function createConfiguredLoader(sceneEl, compFlags, predecodedBitmaps) {
        const loader = createVrmAwareLoader(predecodedBitmaps);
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
            ensureMeshoptDecoder()
              .then(function (dec) {
                if (dec && typeof loader.setMeshoptDecoder === 'function') {
                  loader.setMeshoptDecoder(dec);
                }
              })
              .catch(function (err) {
                if (typeof console !== 'undefined' && console.warn) {
                  console.warn('[aw-avatar] Failed to load MeshoptDecoder:', err && err.message ? err.message : err);
                }
              })
          );
        }

        if (tasks.length === 0) return Promise.resolve(loader);
        return Promise.all(tasks).then(function () {
          return loader;
        });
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
        if (
          avatarComp._standProxy ||
          avatarComp._mirrorHidden ||
          !avatarComp._wrapper ||
          !avatarComp.el.object3D ||
          !avatarComp.el.object3D.visible
        ) {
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

        candidates.sort(function (a, b) {
          return a.priority - b.priority;
        });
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

      const DEFAULT_MTOON_BUDGET = {
        outlinesEnabled: true,
        uvAnimEnabled: true
      };
      const mtoonScenes = new WeakMap();

      function getMToonSceneState(sceneEl) {
        if (!sceneEl) return null;
        let st = mtoonScenes.get(sceneEl);
        if (!st) {
          st = {
            budget: Object.assign({}, DEFAULT_MTOON_BUDGET),
            avatars: new Set()
          };
          mtoonScenes.set(sceneEl, st);
        }
        return st;
      }

      function applyMToonBudgetToAvatar(av, budget) {
        if (!av || !av._mtoon) return;
        const showOutlines = budget ? budget.outlinesEnabled !== false : true;
        const list = av._mtoon.outlineMeshes;
        for (let i = 0; i < list.length; i++) {
          list[i].visible = showOutlines && !(list[i].userData && list[i].userData.awToggleHidden);
        }
      }

      function registerMToonAvatar(sceneEl, avatarComp) {
        const st = getMToonSceneState(sceneEl);
        if (st && avatarComp) {
          st.avatars.add(avatarComp);
          applyMToonBudgetToAvatar(avatarComp, st.budget);
        }
      }

      function unregisterMToonAvatar(sceneEl, avatarComp) {
        const st = getMToonSceneState(sceneEl);
        if (st && avatarComp) {
          st.avatars.delete(avatarComp);
        }
      }

      mtoon.setBudget = function (sceneEl, opts) {
        const st = getMToonSceneState(sceneEl);
        if (!st || !opts || typeof opts !== 'object') return;
        if (typeof opts.outlinesEnabled === 'boolean') st.budget.outlinesEnabled = opts.outlinesEnabled;
        if (typeof opts.uvAnimEnabled === 'boolean') st.budget.uvAnimEnabled = opts.uvAnimEnabled;
        st.avatars.forEach(function (av) {
          applyMToonBudgetToAvatar(av, st.budget);
        });
      };

      mtoon.getBudget = function (sceneEl) {
        const st = getMToonSceneState(sceneEl);
        return st ? Object.assign({}, st.budget) : Object.assign({}, DEFAULT_MTOON_BUDGET);
      };

      mtoon.getStats = function (sceneEl) {
        const st = getMToonSceneState(sceneEl);
        if (!st) {
          return Object.assign({}, DEFAULT_MTOON_BUDGET, {
            registeredAvatars: 0,
            materials: 0,
            outlines: 0,
            visibleOutlines: 0,
            uvAnimMaterials: 0
          });
        }
        let materials = 0;
        let outlines = 0;
        let visibleOutlines = 0;
        let uvAnimMaterials = 0;
        st.avatars.forEach(function (av) {
          if (!av || !av._mtoon) return;
          materials += av._mtoon.materials.length;
          outlines += av._mtoon.outlineMeshes.length;
          for (let i = 0; i < av._mtoon.outlineMeshes.length; i++) {
            if (av._mtoon.outlineMeshes[i].visible) visibleOutlines++;
          }
          uvAnimMaterials += av._mtoon.uvAnimMaterials.length;
        });
        return {
          outlinesEnabled: st.budget.outlinesEnabled,
          uvAnimEnabled: st.budget.uvAnimEnabled,
          registeredAvatars: st.avatars.size,
          materials,
          outlines,
          visibleOutlines,
          uvAnimMaterials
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
            headOffset: { type: 'vec3', default: { x: 0, y: 0, z: 0.2 } },
            springBone: { type: 'boolean', default: true },
            fbt: { type: 'boolean', default: true }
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
            this._mtoon = null;
            this._expressions = null;
            this._pendingExpression = null;
            this._pendingLookTarget = null;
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
            this._loco = {
              hasPrev: false,
              prevWorldPos: new THREE.Vector3(),
              prevRigY: 0,
              groundY: 0,
              velWorldX: 0,
              velWorldZ: 0,
              velY: 0,
              vFwd: 0,
              vRight: 0,
              horizSpeed: 0,
              dirFwd: 1,
              dirRight: 0,
              walkPhase: 0,
              walkBlend: 0,
              prevBodyYaw: 0,
              hasPrevBodyYaw: false,
              bodyYawVel: 0,
              airborneBlend: 0,
              wasAirborne: false,
              stableAirTime: 0,
              landingBounce: 0,
              landingBounceRate: 0,
              stepSide: 0,
              stepTimer: 0,
              stepDuration: 0.28,
              stepStrength: 0,
              turnAccum: 0,
              lastStepSide: -1,
              halfStrideBind: 0.22,
              liftHeightBind: 0.08,
              runBlend: 0,
              sprintBlend: 0,
              cadenceHz: 0,
              idlePhase01: 0,
              jumpPhase01: 0,
              crouchIdlePhase01: 0,
              legYawOffset: 0,
              crouchWeight: 0,
              turnMoveBlend: 0
            };
            this._fbt = {
              active: false,
              source: 'none',
              calibrated: false,
              roles: [],
              trackerCount: 0,
              bindings: new Map(),
              offsets: {},
              externalTrackers: null,
              remoteTrackers: null,
              activePose: {},
              lastRawSamples: [],
              lastHeadPos: new THREE.Vector3(0, 1.6, 0),
              lastHeadYaw: 0,
              pendingCalibrate: false,
              lastStatusKey: ''
            };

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
            } else if (
              oldData.firstPersonHide !== this.data.firstPersonHide ||
              oldData.thirdPersonLayer !== this.data.thirdPersonLayer
            ) {
              this.setFirstPersonHide(this.data.firstPersonHide);
            }

            if (oldData && (oldData.height !== this.data.height || oldData.autoScale !== this.data.autoScale)) {
              this._applyScale();
            }

            if (oldData && oldData.fbt !== this.data.fbt) {
              if (!this.data.fbt) {
                this._fbt.active = false;
                this._fbt.source = 'none';
                this._fbt.roles = [];
                this._fbt.trackerCount = 0;
                this._fbt.activePose = {};
              }
              this._emitFbtChangeIfNeeded(true);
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
            } catch (_err) {}
            return null;
          },

          _resolveRigChildren: function () {
            const el = this.el;
            this._cameraEl =
              this._resolveSelector(this.data.camera) ||
              el.querySelector('#camera') ||
              el.querySelector('[camera], a-camera') ||
              (el.sceneEl && el.sceneEl.camera && el.sceneEl.camera.el) ||
              null;

            this._leftEl =
              this._resolveSelector(this.data.leftHand) ||
              el.querySelector('#left') ||
              el.querySelector('[laser-controls*="left"], [hand-controls*="left"], [tracked-controls*="left"]') ||
              null;

            this._rightEl =
              this._resolveSelector(this.data.rightHand) ||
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
            this._fbt.bindings.clear();
            this._fbt.lastRawSamples = [];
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
            if (this._mtoon) {
              unregisterMToonAvatar(this.el.sceneEl, this);
              this._mtoon = null;
            }
            this._expressions = null;
            this._hasBodyYaw = false;
          },

          _getStreamPriority: function () {
            if (!this._standProxy && (!this.el || !this.el.hasAttribute || !this.el.hasAttribute('data-aw-remote'))) {
              return 0;
            }
            const sceneEl = this.el && this.el.sceneEl;
            const cam = sceneEl && sceneEl.camera;
            if (!cam || !this.el || !this.el.object3D) return 20;
            const camPos = new THREE.Vector3();
            const objPos = new THREE.Vector3();
            const camDir = new THREE.Vector3();
            cam.getWorldPosition(camPos);
            this.el.object3D.getWorldPosition(objPos);
            const dist = camPos.distanceTo(objPos);
            cam.getWorldDirection(camDir);
            const toObj = objPos.sub(camPos);
            const inFront = toObj.lengthSq() > 1e-6 ? toObj.normalize().dot(camDir) : 1;
            return Math.max(1, dist - (inFront > 0.25 ? 6 : 0));
          },

          load: function (src) {
            const self = this;
            const gen = ++this._loadGen;
            const url = (src || '').trim();

            if (!url) {
              this._activateRobot('', false, 'empty-src');
              return;
            }

            const isStale = function () {
              return gen !== self._loadGen || !self.el || !self.el.isConnected;
            };
            const getPriority = function () {
              return self._getStreamPriority();
            };

            function handleError(err) {
              if (isStale()) return;
              const reason = err && err.message ? err.message : 'load-error';
              self._activateRobot(url, true, reason);
            }

            if (typeof fetch !== 'function') {
              this._loader.load(
                url,
                function (gltf) {
                  if (isStale()) {
                    if (gltf && gltf.scene) disposeObject3D(gltf.scene);
                    return;
                  }
                  const json = gltf && gltf.parser && gltf.parser.json ? gltf.parser.json : null;
                  const parsedMToon = parseMToonFromGltfJson(json);
                  if (parsedMToon.count === 0) {
                    self._onGltfLoaded(url, gltf, parsedMToon, null, gen);
                    return;
                  }
                  loadMToonTextures(THREE, gltf, parsedMToon).then(function (resolvedTextures) {
                    if (isStale()) {
                      if (gltf && gltf.scene) disposeObject3D(gltf.scene);
                      return;
                    }
                    self._onGltfLoaded(url, gltf, parsedMToon, resolvedTextures, gen);
                  });
                },
                undefined,
                handleError
              );
              return;
            }

            const tierMaxTex = getAvatarMaxTextureDim(self.el.sceneEl);
            const maxTexSize = self._standProxy ? Math.min(tierMaxTex, 1024) : tierMaxTex;
            const cachedBuf = getCachedAvatarBuffer(url);
            const pool = getAvatarWorkerPool();

            function acquireDecoded() {
              if (pool) {
                return pool
                  .submit({
                    url,
                    buffer: cachedBuf,
                    maxTexSize,
                    useCache: true,
                    getPriority,
                    isCancelled: isStale
                  })
                  .catch(function (err) {
                    if (isStale()) return null;
                    if (err && err.fetchFailed && !cachedBuf) {
                      return fetch(url)
                        .then(function (resp) {
                          if (!resp.ok) throw new Error('HTTP ' + resp.status);
                          return resp.arrayBuffer();
                        })
                        .then(function (buf) {
                          if (isStale()) return null;
                          setCachedAvatarBuffer(url, buf);
                          return pool
                            .submit({
                              url,
                              buffer: buf,
                              maxTexSize,
                              useCache: false,
                              getPriority,
                              isCancelled: isStale
                            })
                            .catch(function () {
                              return { buffer: getCachedAvatarBuffer(url) || buf, comp: null, bitmaps: [] };
                            });
                        });
                    }
                    if (cachedBuf) {
                      return { buffer: getCachedAvatarBuffer(url), comp: null, bitmaps: [] };
                    }
                    return fetch(url)
                      .then(function (resp) {
                        if (!resp.ok) throw new Error('HTTP ' + resp.status);
                        return resp.arrayBuffer();
                      })
                      .then(function (buf) {
                        setCachedAvatarBuffer(url, buf);
                        return { buffer: buf, comp: null, bitmaps: [] };
                      });
                  });
              }
              if (cachedBuf) {
                return Promise.resolve({ buffer: cachedBuf, comp: null, bitmaps: [] });
              }
              return fetch(url)
                .then(function (resp) {
                  if (!resp.ok) throw new Error('HTTP ' + resp.status);
                  return resp.arrayBuffer();
                })
                .then(function (buf) {
                  setCachedAvatarBuffer(url, buf);
                  return { buffer: buf, comp: null, bitmaps: [] };
                });
            }

            acquireDecoded()
              .then(function (decoded) {
                if (!decoded || !decoded.buffer || isStale()) {
                  if (decoded && Array.isArray(decoded.bitmaps)) {
                    for (let i = 0; i < decoded.bitmaps.length; i++) {
                      const b = decoded.bitmaps[i] && decoded.bitmaps[i].bitmap;
                      if (b && typeof b.close === 'function') {
                        try {
                          b.close();
                        } catch (_err) {}
                      }
                    }
                  }
                  return;
                }
                if (!cachedBuf) {
                  setCachedAvatarBuffer(url, decoded.buffer);
                }
                const bitmapMap = new Map();
                if (Array.isArray(decoded.bitmaps)) {
                  for (let i = 0; i < decoded.bitmaps.length; i++) {
                    const item = decoded.bitmaps[i];
                    if (item && item.bitmap) bitmapMap.set(item.index, item.bitmap);
                  }
                }
                const comp = decoded.comp || inspectGltfCompressionExtensions(decoded.buffer);
                return enqueueAvatarAssembly(self.el.sceneEl, getPriority, isStale, function () {
                  if (isStale()) {
                    closeBitmapMap(bitmapMap);
                    return null;
                  }
                  return createConfiguredLoader(self.el.sceneEl, comp, bitmapMap)
                    .then(function (loader) {
                      if (isStale()) {
                        closeBitmapMap(bitmapMap);
                        return null;
                      }
                      const resourcePath =
                        THREE.LoaderUtils && typeof THREE.LoaderUtils.extractUrlBase === 'function'
                          ? THREE.LoaderUtils.extractUrlBase(url)
                          : '';
                      return new Promise(function (resolve, reject) {
                        loader.parse(decoded.buffer, resourcePath, resolve, reject);
                      });
                    })
                    .then(function (gltf) {
                      if (!gltf || isStale()) {
                        if (gltf && gltf.scene) disposeObject3D(gltf.scene);
                        else closeBitmapMap(bitmapMap);
                        return null;
                      }
                      const json = gltf && gltf.parser && gltf.parser.json ? gltf.parser.json : null;
                      const parsedMToon = parseMToonFromGltfJson(json);
                      const mtoonPromise =
                        parsedMToon.count === 0 ? Promise.resolve(null) : loadMToonTextures(THREE, gltf, parsedMToon);
                      return mtoonPromise.then(function (resolvedTextures) {
                        if (isStale()) {
                          if (gltf && gltf.scene) disposeObject3D(gltf.scene);
                          return null;
                        }
                        return self._onGltfLoaded(url, gltf, parsedMToon, resolvedTextures, gen);
                      });
                    });
                });
              })
              .catch(handleError);
          },

          _onGltfLoaded: function (src, gltf, preParsedMToon, resolvedMToonTextures, expectedGen) {
            const self = this;
            const isStale = function () {
              return (expectedGen !== undefined && expectedGen !== self._loadGen) || !self.el || !self.el.isConnected;
            };
            const sceneRoot = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
            if (!sceneRoot) {
              this._activateRobot(src, true, 'empty-scene');
              return Promise.resolve();
            }

            let hasMesh = false;
            sceneRoot.traverse(function (o) {
              if (o.isMesh) hasMesh = true;
            });
            if (!hasMesh) {
              disposeObject3D(sceneRoot);
              this._activateRobot(src, true, 'no-meshes');
              return Promise.resolve();
            }

            const json = gltf.parser && gltf.parser.json ? gltf.parser.json : null;
            const parsed = parseHumanoidFromGltfJson(json);
            const resolved = resolveHumanoidBones(THREE, gltf, parsed);
            const check = validateHumanoidRig(resolved.bones);

            if (!check.valid) {
              disposeObject3D(sceneRoot);
              this._activateRobot(src, true, 'unsupported-non-humanoid');
              return Promise.resolve();
            }

            return nextAnimationFrame().then(function () {
              if (isStale()) {
                disposeObject3D(sceneRoot);
                return null;
              }
              const measurement = new THREE.Group();
              measurement.add(sceneRoot);
              const bind = captureBindPose(
                THREE,
                measurement,
                sceneRoot,
                resolved.bones,
                parsed.firstPerson,
                parsed.format
              );
              const constraints = buildRuntimeConstraints(
                THREE,
                parseNodeConstraintsFromGltfJson(json),
                resolved.nodeMap
              );
              const parsedMToon = preParsedMToon || parseMToonFromGltfJson(json);
              const mtoonState = applyMToonMaterialsToModel(
                THREE,
                sceneRoot,
                gltf,
                parsedMToon,
                resolvedMToonTextures || { srgb: {}, linear: {} }
              );
              return nextAnimationFrame().then(function () {
                if (isStale()) {
                  disposeObject3D(sceneRoot);
                  return null;
                }
                const fpState = setupFirstPersonVisibility(
                  THREE,
                  sceneRoot,
                  resolved.bones,
                  parsed.firstPerson,
                  resolved.nodeMap,
                  resolved.meshNodeMap,
                  self.data.thirdPersonLayer,
                  self.data.firstPersonOnlyLayer,
                  self.data.firstPersonHide
                );
                if (mtoonState) {
                  attachMToonOutlinesToModel(THREE, sceneRoot, mtoonState, fpState);
                  remapMaterialMapsForMToon(resolved.materialMap, resolved.materialNameMap, mtoonState);
                }
                const expressions = buildRuntimeExpressions(
                  THREE,
                  parseExpressionsFromGltfJson(json),
                  parseLookAtFromGltfJson(json),
                  resolved.bones,
                  bind,
                  resolved.nodeMap,
                  resolved.meshNodeMap,
                  resolved.materialMap,
                  resolved.materialNameMap,
                  fpState ? fpState.splitClones : null,
                  mtoonState ? mtoonState.outlineBySurface : null
                );

                self._clearCurrentModel();
                self._modelRoot = sceneRoot;
                self._bones = resolved.bones;
                self._format = parsed.format;
                self._isFallback = false;
                self._bind = bind;
                self._wrapper.quaternion.identity();
                self._wrapper.add(self._modelRoot);
                self._constraints = constraints;
                self._springBones = buildRuntimeSpringBones(
                  THREE,
                  parseSpringBonesFromGltfJson(json),
                  resolved.nodeMap,
                  self._wrapper
                );
                if (self._springBones) {
                  registerSpringAvatar(self.el.sceneEl, self);
                }
                self._mtoon = mtoonState;
                if (self._mtoon) {
                  registerMToonAvatar(self.el.sceneEl, self);
                }
                self._fpState = fpState;
                self._expressions = expressions;
                if (self._pendingExpression) {
                  self._expressions.setExpression(self._pendingExpression.name, self._pendingExpression.weight);
                }
                if (self._pendingLookTarget) {
                  self._expressions.setLookTarget(self._pendingLookTarget);
                }

                self._setupNonHumanoidAnimations(gltf);
                self._toggles = discoverAvatarToggles(self._modelRoot, self._bones, self._fpState, self._mtoon);
                self._applyScale();

                const sceneEl = self.el.sceneEl;
                const hideUntilWarm = !self._standProxy && Boolean(sceneEl && sceneEl.renderer);
                if (hideUntilWarm) {
                  self._modelRoot.visible = false;
                }

                let warmPromise = Promise.resolve();
                if (sceneEl && sceneEl.renderer && sceneEl.camera && self._modelRoot) {
                  const renderer = sceneEl.renderer;
                  const texWarm = warmObjectTextures(renderer, self._modelRoot, 4.0);
                  warmPromise = texWarm.then(function () {
                    if (isStale()) return;
                    const tasks = [];
                    const hasParallel = Boolean(
                      typeof renderer.compileAsync === 'function' &&
                      renderer.extensions &&
                      renderer.extensions.has('KHR_parallel_shader_compile')
                    );
                    if (hasParallel && !self._standProxy) {
                      const prevVis = self._modelRoot.visible;
                      self._modelRoot.visible = true;
                      try {
                        const mainWarm = renderer.compileAsync(self._modelRoot, sceneEl.camera, sceneEl.object3D);
                        if (mainWarm && typeof mainWarm.then === 'function') {
                          tasks.push(withSoftTimeout(mainWarm, 450));
                        }
                      } catch (_err) {
                      } finally {
                        self._modelRoot.visible = prevVis;
                      }
                    }
                    if (mirrors && typeof mirrors.compileForMirror === 'function') {
                      tasks.push(mirrors.compileForMirror(sceneEl, self._modelRoot, { skipTextures: true }));
                    }
                    return Promise.all(tasks);
                  });
                }

                return warmPromise.then(function () {
                  if (isStale()) return;
                  if (hideUntilWarm && self._modelRoot) {
                    self._modelRoot.visible = true;
                  }
                  self.el.emit(
                    'aw-avatar-loaded',
                    {
                      src,
                      format: self._format,
                      isFallback: false,
                      boneCount: Object.keys(self._bones).length,
                      fingerBoneCount: self._bind.fingerBoneCount || 0,
                      springJointCount: self._springBones ? self._springBones.joints.length : 0,
                      mtoonMaterialCount: self._mtoon ? self._mtoon.materials.length : 0,
                      mtoonOutlineCount: self._mtoon ? self._mtoon.outlineMeshes.length : 0,
                      expressionCount: self._expressions ? self._expressions.count : 0,
                      lookAtType: self._expressions ? self._expressions.lookAtType : 'none',
                      animationTrackCount: self._animationTrackCount,
                      toggleCount: self._toggles.length,
                      eyeHeight: self._bind.eyeHeight,
                      scale: self._scale,
                      gpuWarmed: true
                    },
                    true
                  );
                });
              });
            });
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
            this.el.emit(
              'aw-avatar-loaded',
              {
                src,
                format: 'robot',
                isFallback: !!isFallback,
                boneCount: Object.keys(this._bones).length,
                eyeHeight: this._bind.eyeHeight,
                scale: this._scale
              },
              true
            );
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

          setExpression: function (name, weight) {
            if (!name || typeof name !== 'string' || name === 'neutral') {
              return this.clearExpressions();
            }
            const w = weight === undefined ? 1 : clamp01(Number(weight) || 0);
            if (w <= 0) {
              if (this._pendingExpression && this._pendingExpression.name === name) {
                this._pendingExpression = null;
              }
            } else {
              this._pendingExpression = { name, weight: w };
            }
            const ok = this._expressions ? this._expressions.setExpression(name, w) : false;
            this.el.emit(
              'aw-avatar-expression-change',
              {
                activeExpression: this._expressions
                  ? this._expressions.getActiveExpression()
                  : this._pendingExpression
                    ? this._pendingExpression.name
                    : null,
                activeWeight: this._expressions
                  ? this._expressions.getActiveWeight()
                  : this._pendingExpression
                    ? this._pendingExpression.weight
                    : 0
              },
              true
            );
            return ok;
          },

          clearExpressions: function () {
            this._pendingExpression = null;
            if (this._expressions) this._expressions.clearExpressions();
            this.el.emit(
              'aw-avatar-expression-change',
              {
                activeExpression: null,
                activeWeight: 0
              },
              true
            );
            return true;
          },

          getExpressions: function () {
            if (!this._expressions) {
              return { preset: [], custom: [], all: [] };
            }
            return {
              preset: this._expressions.presetNames.slice(),
              custom: this._expressions.customNames.slice(),
              all: this._expressions.allNames.slice()
            };
          },

          setVisemes: function (visemeMap) {
            if (this._expressions) this._expressions.setVisemes(visemeMap);
          },

          setLookTarget: function (vec3OrNull) {
            this._pendingLookTarget = vec3OrNull || null;
            if (this._expressions) this._expressions.setLookTarget(vec3OrNull);
          },

          getExpressionState: function () {
            if (!this._expressions) {
              return {
                activeExpression: this._pendingExpression ? this._pendingExpression.name : null,
                activeWeight: this._pendingExpression ? this._pendingExpression.weight : 0,
                manual: {},
                visemes: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 },
                blink: 0,
                lookAt: { type: 'none', yaw: 0, pitch: 0, target: null },
                weights: {}
              };
            }
            return this._expressions.getState();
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
                  targetNode =
                    parsedTrack && parsedTrack.nodeName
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
                const filteredClip = new THREE.AnimationClip(clip.name || 'anim_' + a, clip.duration, keptTracks);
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
            const sides = side === 'both' ? ['left', 'right'] : side === 'left' || side === 'right' ? [side] : [];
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
              this.el.emit(
                'aw-avatar-gesture',
                {
                  side: s,
                  gesture: canonical,
                  curls: Object.assign({}, st.target)
                },
                true
              );
            }
            return true;
          },

          setFingerCurls: function (side, curls) {
            if (!curls || typeof curls !== 'object') return false;
            const sides = side === 'both' ? ['left', 'right'] : side === 'left' || side === 'right' ? [side] : [];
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
                  this.el.emit(
                    'aw-avatar-gesture',
                    {
                      side: s,
                      gesture: 'custom',
                      curls: Object.assign({}, st.target)
                    },
                    true
                  );
                }
              }
            }
            return true;
          },

          getFingerBoneCount: function () {
            return this._bind && typeof this._bind.fingerBoneCount === 'number' ? this._bind.fingerBoneCount : 0;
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
              if (this._toggles[i].visible) mask |= 1 << i;
            }
            return mask;
          },

          _syncToggleVisibility: function (t, vis) {
            t.visible = vis;
            t.node.visible = vis;
            for (let c = 0; c < t.clones.length; c++) {
              t.clones[c].visible = vis;
            }
            if (Array.isArray(t.outlines) && t.outlines.length > 0) {
              const mtState = getMToonSceneState(this.el.sceneEl);
              const showOutlines = !mtState || mtState.budget.outlinesEnabled !== false;
              for (let oi = 0; oi < t.outlines.length; oi++) {
                t.outlines[oi].userData.awToggleHidden = !vis;
                t.outlines[oi].visible = vis && showOutlines;
              }
            }
          },

          setToggle: function (id, visible) {
            if (typeof id !== 'string') return false;
            const vis = !!visible;
            for (let i = 0; i < this._toggles.length; i++) {
              const t = this._toggles[i];
              if (t.id === id) {
                const changed = t.visible !== vis;
                this._syncToggleVisibility(t, vis);
                if (changed) {
                  this.el.emit(
                    'aw-avatar-toggle',
                    {
                      id: t.id,
                      visible: vis,
                      bitmask: this.getToggleBitmask()
                    },
                    true
                  );
                }
                return true;
              }
            }
            return false;
          },

          applyToggleBitmask: function (bitmask) {
            if (typeof bitmask !== 'number' || !Number.isInteger(bitmask) || bitmask < 0 || bitmask > 65535) {
              return false;
            }
            const count = Math.min(16, this._toggles.length);
            for (let i = 0; i < count; i++) {
              const vis = Boolean((bitmask >> i) & 1);
              const t = this._toggles[i];
              if (t.visible !== vis) {
                this._syncToggleVisibility(t, vis);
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
              springActiveJointCount: this._springBones ? this._springBones.activeJointCount : 0,
              mtoonMaterialCount: this._mtoon ? this._mtoon.materials.length : 0,
              mtoonOutlineCount: this._mtoon ? this._mtoon.outlineMeshes.length : 0,
              expressionCount: this._expressions ? this._expressions.count : 0,
              lookAtType: this._expressions ? this._expressions.lookAtType : 'none',
              activeExpression: this._expressions ? this._expressions.getActiveExpression() : null,
              fbtActive: this._fbt ? this._fbt.active : false,
              fbtSource: this._fbt ? this._fbt.source : 'none',
              fbtRoles: this._fbt ? this._fbt.roles.slice() : []
            };
          },

          setFbtEnabled: function (enabled) {
            const val = Boolean(enabled);
            this.data.fbt = val;
            if (!val) {
              this._fbt.active = false;
              this._fbt.source = 'none';
              this._fbt.roles = [];
              this._fbt.trackerCount = 0;
              this._fbt.activePose = {};
            }
            this._emitFbtChangeIfNeeded(true);
            return this.getFbtStatus();
          },

          getFbtStatus: function () {
            return {
              enabled: Boolean(this.data.fbt),
              active: this._fbt.active,
              source: this._fbt.source,
              calibrated: this._fbt.calibrated,
              roles: this._fbt.roles.slice(),
              trackerCount: this._fbt.trackerCount
            };
          },

          clearFbtCalibration: function () {
            this._fbt.bindings.clear();
            this._fbt.offsets = {};
            this._fbt.calibrated = false;
            this._fbt.pendingCalibrate = false;
            this._emitFbtChangeIfNeeded(true);
            return this.getFbtStatus();
          },

          setExternalTrackers: function (map) {
            if (!map || typeof map !== 'object') {
              this._fbt.externalTrackers = null;
              return;
            }
            const cleaned = {};
            let count = 0;
            for (let i = 0; i < FBT_ROLES.length; i++) {
              const role = FBT_ROLES[i];
              if (!map[role]) continue;
              const norm = this._normalizeExternalEntry(map[role], Boolean(FBT_ORIENTED_ROLES[role]));
              if (norm) {
                cleaned[role] = norm;
                count++;
              }
            }
            this._fbt.externalTrackers = count > 0 ? cleaned : null;
          },

          setRemoteFbt: function (fbData) {
            if (!fbData || typeof fbData !== 'object') {
              this._fbt.remoteTrackers = null;
              return;
            }
            const cleaned = {};
            let count = 0;
            const wireKeys = Object.keys(FBT_WIRE_TO_ROLE);
            for (let i = 0; i < wireKeys.length; i++) {
              const wk = wireKeys[i];
              const role = FBT_WIRE_TO_ROLE[wk];
              const raw = fbData[wk];
              if (!Array.isArray(raw)) continue;
              if (FBT_ORIENTED_ROLES[role]) {
                if (raw.length !== 7) continue;
                const qLenSq = raw[3] * raw[3] + raw[4] * raw[4] + raw[5] * raw[5] + raw[6] * raw[6];
                if (!isFinite(raw[0]) || !isFinite(raw[1]) || !isFinite(raw[2]) || !isFinite(qLenSq) || qLenSq < 1e-6) {
                  continue;
                }
                const inv = 1 / Math.sqrt(qLenSq);
                cleaned[role] = {
                  pos: new THREE.Vector3(raw[0], raw[1], raw[2]),
                  quat: new THREE.Quaternion(raw[3] * inv, raw[4] * inv, raw[5] * inv, raw[6] * inv)
                };
                count++;
              } else {
                if (raw.length < 3 || !isFinite(raw[0]) || !isFinite(raw[1]) || !isFinite(raw[2])) continue;
                cleaned[role] = {
                  pos: new THREE.Vector3(raw[0], raw[1], raw[2]),
                  quat: new THREE.Quaternion()
                };
                count++;
              }
            }
            this._fbt.remoteTrackers = count > 0 ? cleaned : null;
          },

          getFbtPose: function () {
            if (!this.data.fbt || !this._fbt.active) return null;
            const pose = this._fbt.activePose;
            const out = {};
            let count = 0;
            for (let i = 0; i < FBT_ROLES.length; i++) {
              const role = FBT_ROLES[i];
              const entry = pose[role];
              if (!entry || !entry.pos) continue;
              const wk = FBT_WIRE_MAP[role];
              if (FBT_ORIENTED_ROLES[role] && entry.quat) {
                out[wk] = [
                  roundFbtPos(entry.pos.x),
                  roundFbtPos(entry.pos.y),
                  roundFbtPos(entry.pos.z),
                  roundFbtQuat(entry.quat.x),
                  roundFbtQuat(entry.quat.y),
                  roundFbtQuat(entry.quat.z),
                  roundFbtQuat(entry.quat.w)
                ];
              } else {
                out[wk] = [roundFbtPos(entry.pos.x), roundFbtPos(entry.pos.y), roundFbtPos(entry.pos.z)];
              }
              count++;
            }
            return count > 0 ? out : null;
          },

          calibrateFbt: function () {
            const headPos = this._fbt.lastHeadPos.clone();
            if (this._cameraEl) {
              const hp = new THREE.Vector3();
              const hq = new THREE.Quaternion();
              if (this._getLocalPose(this._cameraEl, hp, hq)) {
                headPos.copy(hp);
                _e1.setFromQuaternion(hq, 'YXZ');
                this._fbt.lastHeadPos.copy(hp);
                this._fbt.lastHeadYaw = _e1.y;
              }
            }
            const uprightYaw = this._fbt.lastHeadYaw;
            const uprightQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, uprightYaw);

            this._fbt.bindings.clear();
            this._fbt.offsets = {};

            if (this._fbt.externalTrackers) {
              const ext = this._fbt.externalTrackers;
              const roles = Object.keys(ext);
              for (let i = 0; i < roles.length; i++) {
                const role = roles[i];
                const entry = ext[role];
                if (!entry) continue;
                const rotOffset = entry.quat.clone().invert().multiply(uprightQuat);
                const posYOffset = this._computeFootCalibYOffset(role, entry.pos.y, headPos.y);
                this._fbt.offsets[role] = { rotOffset, posYOffset };
              }
              this._fbt.calibrated = true;
              this._fbt.pendingCalibrate = false;
              this._updateFbtState(headPos, uprightYaw);
              this._emitFbtChangeIfNeeded(true);
              return this.getFbtStatus();
            }

            const liveSamples = this._collectXrInputTrackerSamples();
            const samples = liveSamples.length > 0 ? liveSamples : this._fbt.lastRawSamples;
            if (samples.length > 0) {
              this._classifyAndBindSamples(samples, headPos, uprightYaw, true);
              this._fbt.calibrated = true;
              this._fbt.pendingCalibrate = false;
              this._updateFbtState(headPos, uprightYaw);
              this._emitFbtChangeIfNeeded(true);
              return this.getFbtStatus();
            }

            this._fbt.pendingCalibrate = true;
            this._fbt.calibrated = false;
            this._emitFbtChangeIfNeeded(true);
            return this.getFbtStatus();
          },

          _computeFootCalibYOffset: function (role, rawY, eyeH) {
            if (role !== 'leftFoot' && role !== 'rightFoot') return 0;
            const safeEye = Math.max(0.8, eyeH || 1.6);
            if (rawY > safeEye * 0.35) return 0;
            const restFoot = this._bind && this._bind.rest[role];
            const footRestY = (restFoot ? restFoot.worldPos.y : 0.08) * (this._scale || 1);
            return Math.max(-0.12, Math.min(0.12, footRestY - rawY));
          },

          _emitFbtChangeIfNeeded: function (force) {
            const st = this.getFbtStatus();
            const key = [
              st.enabled ? 1 : 0,
              st.active ? 1 : 0,
              st.source,
              st.calibrated ? 1 : 0,
              st.roles.join(',')
            ].join('|');
            if (!force && key === this._fbt.lastStatusKey) return;
            this._fbt.lastStatusKey = key;
            this.el.emit('aw-avatar-fbt-change', st, false);
          },

          _normalizeExternalEntry: function (entry, needQuat) {
            if (!entry || typeof entry !== 'object') return null;
            const p = entry.position || entry.pos;
            let px, py, pz;
            if (Array.isArray(p) && p.length >= 3) {
              px = Number(p[0]);
              py = Number(p[1]);
              pz = Number(p[2]);
            } else if (p && typeof p === 'object') {
              px = Number(p.x);
              py = Number(p.y);
              pz = Number(p.z);
            } else {
              return null;
            }
            if (!isFinite(px) || !isFinite(py) || !isFinite(pz)) return null;
            const pos = new THREE.Vector3(px, py, pz);
            const quat = new THREE.Quaternion();
            const q = entry.quaternion || entry.quat || entry.orientation;
            if (q) {
              let qx, qy, qz, qw;
              if (Array.isArray(q) && q.length >= 4) {
                qx = Number(q[0]);
                qy = Number(q[1]);
                qz = Number(q[2]);
                qw = Number(q[3]);
              } else if (typeof q === 'object') {
                qx = Number(q.x);
                qy = Number(q.y);
                qz = Number(q.z);
                qw = Number(q.w);
              }
              const lenSq = qx * qx + qy * qy + qz * qz + qw * qw;
              if (isFinite(lenSq) && lenSq > 1e-6) {
                const inv = 1 / Math.sqrt(lenSq);
                quat.set(qx * inv, qy * inv, qz * inv, qw * inv);
              }
            } else if (needQuat) {
              quat.identity();
            }
            return { pos, quat, raw: Boolean(entry.raw) };
          },

          _collectXrInputTrackerSamples: function () {
            const out = [];
            const xr = this.el.sceneEl && this.el.sceneEl.renderer && this.el.sceneEl.renderer.xr;
            if (!xr || !xr.isPresenting) return out;
            const session = typeof xr.getSession === 'function' ? xr.getSession() : null;
            const frame = typeof xr.getFrame === 'function' ? xr.getFrame() : null;
            const refSpace = typeof xr.getReferenceSpace === 'function' ? xr.getReferenceSpace() : null;
            if (!session || !frame || !refSpace || !session.inputSources) return out;

            const leftCtrl = this._findXrInputSource('left', this._leftEl);
            const rightCtrl = this._findXrInputSource('right', this._rightEl);

            for (let i = 0; i < session.inputSources.length; i++) {
              const src = session.inputSources[i];
              if (!isTrackerInputSource(src, leftCtrl, rightCtrl)) continue;
              const space = src.gripSpace || src.targetRaySpace;
              if (!space || typeof frame.getPose !== 'function') continue;
              let pose;
              try {
                pose = frame.getPose(space, refSpace);
              } catch (_err) {
                pose = null;
              }
              if (!pose || !pose.transform || !pose.transform.position || !pose.transform.orientation) continue;
              const tp = pose.transform.position;
              const tq = pose.transform.orientation;
              if (!isFinite(tp.x) || !isFinite(tp.y) || !isFinite(tp.z)) continue;
              const qLenSq = tq.x * tq.x + tq.y * tq.y + tq.z * tq.z + tq.w * tq.w;
              if (!isFinite(qLenSq) || qLenSq < 1e-6) continue;
              const inv = 1 / Math.sqrt(qLenSq);
              out.push({
                inputSource: src,
                profiles: Array.isArray(src.profiles) ? src.profiles : [],
                pos: new THREE.Vector3(tp.x, tp.y, tp.z),
                quat: new THREE.Quaternion(tq.x * inv, tq.y * inv, tq.z * inv, tq.w * inv)
              });
            }
            return out;
          },

          _sampleXrBodyJoints: function () {
            const out = {};
            const xr = this.el.sceneEl && this.el.sceneEl.renderer && this.el.sceneEl.renderer.xr;
            if (!xr || !xr.isPresenting) return out;
            const frame = typeof xr.getFrame === 'function' ? xr.getFrame() : null;
            const refSpace = typeof xr.getReferenceSpace === 'function' ? xr.getReferenceSpace() : null;
            if (!frame || !refSpace || !frame.body) return out;

            const body = frame.body;
            const getSpace =
              typeof body.get === 'function'
                ? function (k) {
                    return body.get(k);
                  }
                : function (k) {
                    return body[k];
                  };
            const readPose =
              typeof frame.getJointPose === 'function'
                ? function (sp) {
                    return frame.getJointPose(sp, refSpace);
                  }
                : typeof frame.getPose === 'function'
                  ? function (sp) {
                      return frame.getPose(sp, refSpace);
                    }
                  : null;
            if (!readPose) return out;

            for (let i = 0; i < XR_BODY_JOINT_MAP.length; i++) {
              const jName = XR_BODY_JOINT_MAP[i][0];
              const role = XR_BODY_JOINT_MAP[i][1];
              if (out[role]) continue;
              const sp = getSpace(jName);
              if (!sp) continue;
              let pose;
              try {
                pose = readPose(sp);
              } catch (_err) {
                pose = null;
              }
              if (!pose || !pose.transform || !pose.transform.position || !pose.transform.orientation) continue;
              const tp = pose.transform.position;
              const tq = pose.transform.orientation;
              if (!isFinite(tp.x) || !isFinite(tp.y) || !isFinite(tp.z)) continue;
              const qLenSq = tq.x * tq.x + tq.y * tq.y + tq.z * tq.z + tq.w * tq.w;
              if (!isFinite(qLenSq) || qLenSq < 1e-6) continue;
              const inv = 1 / Math.sqrt(qLenSq);
              out[role] = {
                pos: new THREE.Vector3(tp.x, tp.y, tp.z),
                quat: new THREE.Quaternion(tq.x * inv, tq.y * inv, tq.z * inv, tq.w * inv)
              };
            }
            return out;
          },

          _classifyAndBindSamples: function (samples, headPos, headYaw, forceRebind) {
            const activeSources = new Set();
            for (let i = 0; i < samples.length; i++) {
              activeSources.add(samples[i].inputSource);
            }

            if (forceRebind) {
              this._fbt.bindings.clear();
            } else {
              this._fbt.bindings.forEach(function (_role, src) {
                if (!activeSources.has(src)) {
                  this._fbt.bindings.delete(src);
                }
              }, this);
            }

            const usedRoles = new Set();
            this._fbt.bindings.forEach(function (role) {
              usedRoles.add(role);
            });

            const unbound = [];
            const uprightQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, headYaw);

            const bindSample = (sample, role) => {
              this._fbt.bindings.set(sample.inputSource, role);
              usedRoles.add(role);
              if (forceRebind || !this._fbt.offsets[role]) {
                const rotOffset = sample.quat.clone().invert().multiply(uprightQuat);
                const posYOffset = this._computeFootCalibYOffset(role, sample.pos.y, headPos.y);
                this._fbt.offsets[role] = { rotOffset, posYOffset };
              }
            };

            for (let i = 0; i < samples.length; i++) {
              const s = samples[i];
              if (this._fbt.bindings.has(s.inputSource)) continue;
              const explicitRole = classifyTrackerRoleFromProfiles(s.profiles);
              if (explicitRole && !usedRoles.has(explicitRole)) {
                bindSample(s, explicitRole);
              } else {
                unbound.push(s);
              }
            }

            if (unbound.length === 0) return;

            const eyeH = Math.max(0.8, headPos.y || 1.6);
            const headRightX = Math.cos(headYaw);
            const headRightZ = -Math.sin(headYaw);
            const annotated = [];
            for (let i = 0; i < unbound.length; i++) {
              const s = unbound[i];
              const dx = s.pos.x - headPos.x;
              const dz = s.pos.z - headPos.z;
              annotated.push({
                sample: s,
                localX: dx * headRightX + dz * headRightZ,
                relY: s.pos.y / eyeH,
                assigned: false
              });
            }

            if (!usedRoles.has('leftFoot') || !usedRoles.has('rightFoot')) {
              const footCands = annotated.filter(function (a) {
                return !a.assigned && a.relY < 0.35;
              });
              footCands.sort(function (a, b) {
                return a.relY - b.relY;
              });
              const chosen = footCands.slice(0, 2);
              if (chosen.length === 2 && !usedRoles.has('leftFoot') && !usedRoles.has('rightFoot')) {
                chosen.sort(function (a, b) {
                  return a.localX - b.localX;
                });
                bindSample(chosen[0].sample, 'leftFoot');
                chosen[0].assigned = true;
                bindSample(chosen[1].sample, 'rightFoot');
                chosen[1].assigned = true;
              } else {
                for (let i = 0; i < chosen.length; i++) {
                  const c = chosen[i];
                  const want = c.localX < 0 ? 'leftFoot' : 'rightFoot';
                  const alt = want === 'leftFoot' ? 'rightFoot' : 'leftFoot';
                  const pick = !usedRoles.has(want) ? want : !usedRoles.has(alt) ? alt : null;
                  if (pick) {
                    bindSample(c.sample, pick);
                    c.assigned = true;
                  }
                }
              }
            }

            if (!usedRoles.has('hips')) {
              const hipCands = annotated.filter(function (a) {
                return !a.assigned && a.relY >= 0.35 && a.relY <= 0.72;
              });
              if (hipCands.length > 0) {
                hipCands.sort(function (a, b) {
                  const sa = Math.abs(a.localX) * 1.6 + Math.abs(a.relY - 0.56);
                  const sb = Math.abs(b.localX) * 1.6 + Math.abs(b.relY - 0.56);
                  return sa - sb;
                });
                bindSample(hipCands[0].sample, 'hips');
                hipCands[0].assigned = true;
              }
            }

            if (!usedRoles.has('chest')) {
              const chestCands = annotated.filter(function (a) {
                return !a.assigned && a.relY > 0.72 && Math.abs(a.localX) < 0.25;
              });
              if (chestCands.length > 0) {
                chestCands.sort(function (a, b) {
                  return Math.abs(a.localX) - Math.abs(b.localX);
                });
                bindSample(chestCands[0].sample, 'chest');
                chestCands[0].assigned = true;
              }
            }

            if (!usedRoles.has('leftKnee') || !usedRoles.has('rightKnee')) {
              const kneeCands = annotated.filter(function (a) {
                return !a.assigned && a.relY >= 0.18 && a.relY <= 0.52;
              });
              kneeCands.sort(function (a, b) {
                return a.localX - b.localX;
              });
              for (let i = 0; i < kneeCands.length; i++) {
                const c = kneeCands[i];
                const want = c.localX < 0 ? 'leftKnee' : 'rightKnee';
                const alt = want === 'leftKnee' ? 'rightKnee' : 'leftKnee';
                const pick = !usedRoles.has(want) ? want : !usedRoles.has(alt) ? alt : null;
                if (pick) {
                  bindSample(c.sample, pick);
                  c.assigned = true;
                }
              }
            }

            if (!usedRoles.has('leftElbow') || !usedRoles.has('rightElbow')) {
              const elbowCands = annotated.filter(function (a) {
                return !a.assigned && a.relY > 0.52;
              });
              elbowCands.sort(function (a, b) {
                return a.localX - b.localX;
              });
              for (let i = 0; i < elbowCands.length; i++) {
                const c = elbowCands[i];
                const want = c.localX < 0 ? 'leftElbow' : 'rightElbow';
                const alt = want === 'leftElbow' ? 'rightElbow' : 'leftElbow';
                const pick = !usedRoles.has(want) ? want : !usedRoles.has(alt) ? alt : null;
                if (pick) {
                  bindSample(c.sample, pick);
                  c.assigned = true;
                }
              }
            }
          },

          _updateFbtState: function (headPos, headYaw) {
            this._fbt.lastHeadPos.copy(headPos);
            this._fbt.lastHeadYaw = headYaw;

            if (!this.data.fbt || this._standProxy) {
              this._fbt.active = false;
              this._fbt.source = 'none';
              this._fbt.roles = [];
              this._fbt.trackerCount = 0;
              this._fbt.activePose = {};
              this._emitFbtChangeIfNeeded(false);
              return;
            }

            const pose = {};
            let source = 'none';
            let trackerCount = 0;

            if (this._fbt.remoteTrackers) {
              source = 'remote';
              const rKeys = Object.keys(this._fbt.remoteTrackers);
              for (let i = 0; i < rKeys.length; i++) {
                const role = rKeys[i];
                const e = this._fbt.remoteTrackers[role];
                pose[role] = { pos: e.pos.clone(), quat: e.quat.clone() };
                trackerCount++;
              }
            } else if (this._fbt.externalTrackers) {
              source = 'external';
              const ext = this._fbt.externalTrackers;
              const eKeys = Object.keys(ext);
              const uprightQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, headYaw);
              for (let i = 0; i < eKeys.length; i++) {
                const role = eKeys[i];
                const e = ext[role];
                if (e.raw && !this._fbt.offsets[role]) {
                  const rotOffset = e.quat.clone().invert().multiply(uprightQuat);
                  const posYOffset = this._computeFootCalibYOffset(role, e.pos.y, headPos.y);
                  this._fbt.offsets[role] = { rotOffset, posYOffset };
                }
                const off = this._fbt.offsets[role];
                const p = e.pos.clone();
                const q = e.quat.clone();
                if (off) {
                  q.multiply(off.rotOffset).normalize();
                  p.y += off.posYOffset || 0;
                }
                pose[role] = { pos: p, quat: q };
                trackerCount++;
              }
            } else {
              const xrSamples = this._collectXrInputTrackerSamples();
              if (xrSamples.length > 0) {
                this._fbt.lastRawSamples = xrSamples;
                const doCalib = this._fbt.pendingCalibrate;
                this._classifyAndBindSamples(xrSamples, headPos, headYaw, doCalib);
                if (doCalib) {
                  this._fbt.calibrated = true;
                  this._fbt.pendingCalibrate = false;
                }
                source = 'xr-trackers';
                for (let i = 0; i < xrSamples.length; i++) {
                  const s = xrSamples[i];
                  const role = this._fbt.bindings.get(s.inputSource);
                  if (!role) continue;
                  const off = this._fbt.offsets[role];
                  const p = s.pos.clone();
                  const q = s.quat.clone();
                  if (off) {
                    q.multiply(off.rotOffset).normalize();
                    p.y += off.posYOffset || 0;
                  }
                  pose[role] = { pos: p, quat: q };
                  trackerCount++;
                }
              }

              const bodyJoints = this._sampleXrBodyJoints();
              const bKeys = Object.keys(bodyJoints);
              if (bKeys.length > 0) {
                const uprightQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, headYaw);
                for (let i = 0; i < bKeys.length; i++) {
                  const role = bKeys[i];
                  if (pose[role]) continue;
                  const j = bodyJoints[role];
                  if (this._fbt.pendingCalibrate || !this._fbt.offsets['body:' + role]) {
                    this._fbt.offsets['body:' + role] = {
                      rotOffset: j.quat.clone().invert().multiply(uprightQuat),
                      posYOffset: 0
                    };
                  }
                  const off = this._fbt.offsets['body:' + role];
                  pose[role] = {
                    pos: j.pos.clone(),
                    quat: j.quat.clone().multiply(off.rotOffset).normalize()
                  };
                  trackerCount++;
                }
                if (this._fbt.pendingCalibrate) {
                  this._fbt.calibrated = true;
                  this._fbt.pendingCalibrate = false;
                }
                if (source === 'none') source = 'xr-body';
              }
            }

            const roles = [];
            for (let i = 0; i < FBT_ROLES.length; i++) {
              if (pose[FBT_ROLES[i]]) roles.push(FBT_ROLES[i]);
            }

            this._fbt.activePose = pose;
            this._fbt.roles = roles;
            this._fbt.trackerCount = trackerCount;
            this._fbt.active = roles.length > 0;
            this._fbt.source = this._fbt.active ? source : 'none';
            this._emitFbtChangeIfNeeded(false);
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

            const tc =
              ctrlEl.components &&
              (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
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

            const xrPresenting = !!(
              this.el.sceneEl &&
              this.el.sceneEl.renderer &&
              this.el.sceneEl.renderer.xr &&
              this.el.sceneEl.renderer.xr.isPresenting
            );
            const inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode')) || xrPresenting;
            const fbtLocksScale = Boolean(
              this._fbt && (this._fbt.active || this._fbt.remoteTrackers || this._fbt.externalTrackers)
            );
            if (this.data.autoScale && this.data.height <= 0 && hasCam) {
              if (inVR || fbtLocksScale) {
                if (!this._calibratedVR && headPos.y > 1.25 && headPos.y < 2.4) {
                  this._standingEyeHeight = headPos.y;
                  this._calibratedVR = true;
                  this._applyScale();
                }
              } else if (headPos.y > 0.9 && Math.abs(headPos.y - this._standingEyeHeight) > 0.05) {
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

            _e1.setFromQuaternion(headQuat, 'YXZ');

            let headYaw = _e1.y;
            if (Math.abs(_e1.x) > 1.48) {
              const rightAxis = _rightAxis.clone().applyQuaternion(headQuat);
              headYaw = Math.atan2(-rightAxis.z, rightAxis.x);
            }
            const headPitch = Math.max(-1.25, Math.min(1.25, _e1.x));
            const headRoll = Math.max(-0.7, Math.min(0.7, _e1.z));

            this._updateFbtState(headPos, headYaw);
            const fb = this._fbt.active ? this._fbt.activePose : null;
            const hasFbtHips = Boolean(fb && fb.hips);
            const hasFbtChest = Boolean(fb && fb.chest);
            const hasFbtLeftFoot = Boolean(fb && fb.leftFoot);
            const hasFbtRightFoot = Boolean(fb && fb.rightFoot);
            const hasFbtFeet = hasFbtLeftFoot || hasFbtRightFoot;

            const scale = this._scale || 1;
            const invScale = 1 / scale;

            const loco = this._loco;
            this.el.object3D.updateMatrixWorld(false);
            const avatarWorldPos = _v1.set(headPos.x, 0, headPos.z).applyMatrix4(this.el.object3D.matrixWorld);
            const rigWorldY = this.el.object3D.matrixWorld.elements[13];
            const hadPrevRigPos = this._hasPrevRigPos;
            this._prevRigWorldPos.setFromMatrixPosition(this.el.object3D.matrixWorld);
            this._hasPrevRigPos = true;

            if (!loco.hasPrev || !hadPrevRigPos) {
              loco.prevWorldPos.copy(avatarWorldPos);
              loco.prevRigY = rigWorldY;
              loco.groundY = rigWorldY;
              loco.velWorldX = 0;
              loco.velWorldZ = 0;
              loco.velY = 0;
              loco.walkBlend = 0;
              loco.runBlend = 0;
              loco.sprintBlend = 0;
              loco.airborneBlend = 0;
              loco.wasAirborne = false;
              loco.stableAirTime = 0;
              loco.hasPrev = true;
            } else {
              const stepDx = avatarWorldPos.x - loco.prevWorldPos.x;
              const stepDz = avatarWorldPos.z - loco.prevWorldPos.z;
              const stepDy = rigWorldY - loco.prevRigY;
              const horizStep = Math.hypot(stepDx, stepDz);
              if (horizStep > 1.5 || Math.abs(stepDy) > 1.5) {
                loco.velWorldX = 0;
                loco.velWorldZ = 0;
                loco.velY = 0;
                loco.groundY = rigWorldY;
                loco.airborneBlend = 0;
                loco.wasAirborne = false;
                loco.stableAirTime = 0;
              } else {
                let rawVx = stepDx / dt;
                let rawVz = stepDz / dt;
                const rawSpeed = Math.hypot(rawVx, rawVz);
                if (rawSpeed > 9.5) {
                  const cap = 9.5 / rawSpeed;
                  rawVx *= cap;
                  rawVz *= cap;
                }
                const rawVy = Math.max(-12, Math.min(12, stepDy / dt));
                const velAlpha = 1 - Math.exp(-14 * dt);
                loco.velWorldX += (rawVx - loco.velWorldX) * velAlpha;
                loco.velWorldZ += (rawVz - loco.velWorldZ) * velAlpha;
                loco.velY += (rawVy - loco.velY) * velAlpha;

                const heightAboveGround = Math.max(0, rigWorldY - loco.groundY);
                if (rigWorldY <= loco.groundY + 0.03) {
                  if (loco.wasAirborne && heightAboveGround < 0.05) {
                    loco.landingBounceRate = Math.max(
                      loco.landingBounceRate,
                      Math.min(0.65, Math.abs(loco.velY) * 0.14 + 0.25)
                    );
                    loco.wasAirborne = false;
                  }
                  loco.groundY = rigWorldY;
                  loco.stableAirTime = 0;
                } else if (heightAboveGround < 0.12 && Math.abs(rawVy) < 0.55) {
                  loco.groundY += (rigWorldY - loco.groundY) * (1 - Math.exp(-8 * dt));
                  loco.stableAirTime = 0;
                } else if (Math.abs(rawVy) < 0.08 && heightAboveGround > 0.05) {
                  loco.stableAirTime += dt;
                  if (loco.stableAirTime > 0.95) {
                    loco.groundY = rigWorldY;
                    loco.wasAirborne = false;
                    loco.stableAirTime = 0;
                  }
                } else {
                  loco.stableAirTime = 0;
                }

                const curHeight = Math.max(0, rigWorldY - loco.groundY);
                const isAirborne = !hasFbtFeet && curHeight > 0.12;
                if (isAirborne) loco.wasAirborne = true;
                const targetAir = isAirborne ? Math.min(1, (curHeight - 0.1) / 0.24) : 0;
                loco.airborneBlend += (targetAir - loco.airborneBlend) * (1 - Math.exp(-12 * dt));
              }
              loco.prevWorldPos.copy(avatarWorldPos);
              loco.prevRigY = rigWorldY;
            }

            if (loco.landingBounce > 1e-4 || Math.abs(loco.landingBounceRate) > 1e-4) {
              const springF = -140 * loco.landingBounce - 20 * loco.landingBounceRate;
              loco.landingBounceRate += springF * dt;
              loco.landingBounce += loco.landingBounceRate * dt;
              if (loco.landingBounce < 0) {
                loco.landingBounce = 0;
                loco.landingBounceRate = 0;
              } else if (loco.landingBounce > 0.065) {
                loco.landingBounce = 0.065;
              }
            }

            const prevBodyYawForVel = this._hasBodyYaw ? this._bodyYaw : headYaw;

            if (hasFbtHips) {
              const hipFwdRig = _fwdAxis.clone().applyQuaternion(fb.hips.quat);
              let hipYaw;
              if (Math.hypot(hipFwdRig.x, hipFwdRig.z) > 0.25) {
                hipYaw = Math.atan2(-hipFwdRig.x, -hipFwdRig.z);
              } else {
                const hipRightRig = _rightAxis.clone().applyQuaternion(fb.hips.quat);
                hipYaw = Math.atan2(-hipRightRig.z, hipRightRig.x);
              }
              if (!this._hasBodyYaw) {
                this._bodyYaw = hipYaw;
                this._hasBodyYaw = true;
              } else {
                const yawErr = wrapAngle(hipYaw - this._bodyYaw);
                this._bodyYaw = wrapAngle(this._bodyYaw + yawErr * (1 - Math.exp(-18 * dt)));
              }
            } else if (hasFbtFeet) {
              let fx = 0;
              let fz = 0;
              if (hasFbtLeftFoot) {
                const lf = _fwdAxis.clone().applyQuaternion(fb.leftFoot.quat);
                fx += lf.x;
                fz += lf.z;
              }
              if (hasFbtRightFoot) {
                const rf = _fwdAxis.clone().applyQuaternion(fb.rightFoot.quat);
                fx += rf.x;
                fz += rf.z;
              }
              const footYaw = Math.hypot(fx, fz) > 0.1 ? Math.atan2(-fx, -fz) : headYaw;
              const targetYaw = wrapAngle(footYaw + wrapAngle(headYaw - footYaw) * 0.35);
              if (!this._hasBodyYaw) {
                this._bodyYaw = targetYaw;
                this._hasBodyYaw = true;
              } else {
                const yawErr = wrapAngle(targetYaw - this._bodyYaw);
                this._bodyYaw = wrapAngle(this._bodyYaw + yawErr * (1 - Math.exp(-12 * dt)));
              }
            } else {
              const roughSpeed = Math.hypot(loco.velWorldX, loco.velWorldZ);
              const movingForYaw = this.data.walkCycle && roughSpeed > 0.12 && loco.airborneBlend < 0.5;
              if (!this._hasBodyYaw) {
                this._bodyYaw = headYaw;
                this._hasBodyYaw = true;
              } else {
                this._bodyYaw = computeBodyYaw(headYaw, this._bodyYaw, 0.52, dt, 7.5, movingForYaw);
              }
            }

            const relYaw = wrapAngle(headYaw - this._bodyYaw);
            const yawDelta = wrapAngle(this._bodyYaw - prevBodyYawForVel);
            loco.bodyYawVel += (yawDelta / dt - loco.bodyYawVel) * (1 - Math.exp(-10 * dt));
            loco.prevBodyYaw = this._bodyYaw;
            loco.hasPrevBodyYaw = true;

            this.el.object3D.getWorldQuaternion(_q1);
            const worldBodyFwd = new THREE.Vector3(
              -Math.sin(this._bodyYaw),
              0,
              -Math.cos(this._bodyYaw)
            ).applyQuaternion(_q1);
            worldBodyFwd.y = 0;
            if (worldBodyFwd.lengthSq() > 1e-6) worldBodyFwd.normalize();
            else worldBodyFwd.set(0, 0, -1);
            const worldBodyRight = new THREE.Vector3(
              Math.cos(this._bodyYaw),
              0,
              -Math.sin(this._bodyYaw)
            ).applyQuaternion(_q1);
            worldBodyRight.y = 0;
            if (worldBodyRight.lengthSq() > 1e-6) worldBodyRight.normalize();
            else worldBodyRight.set(1, 0, 0);

            loco.vFwd = loco.velWorldX * worldBodyFwd.x + loco.velWorldZ * worldBodyFwd.z;
            loco.vRight = loco.velWorldX * worldBodyRight.x + loco.velWorldZ * worldBodyRight.z;
            loco.horizSpeed = Math.hypot(loco.vFwd, loco.vRight);

            if (loco.horizSpeed > 0.08) {
              loco.dirFwd = loco.vFwd / loco.horizSpeed;
              loco.dirRight = loco.vRight / loco.horizSpeed;
            }

            const rawLegLen =
              (this._bind.segments.leftUpperLeg.len +
                this._bind.segments.leftLowerLeg.len +
                this._bind.segments.rightUpperLeg.len +
                this._bind.segments.rightLowerLeg.len) *
              0.5;
            const legLenBind = Math.max(0.55, Math.min(1.2, rawLegLen));
            const legLenWorld = legLenBind * scale;
            const vNorm = loco.horizSpeed / Math.max(0.45, scale);
            const isMoving =
              this.data.walkCycle &&
              loco.horizSpeed > 0.04 &&
              loco.airborneBlend < 0.5 &&
              !(hasFbtLeftFoot && hasFbtRightFoot);
            const backBlend = loco.dirFwd < 0 ? smoothstep01(0, -0.35, loco.dirFwd) : 0;

            let targetJog = isMoving ? smoothstep01(1.45, 3.15, vNorm) : 0;
            let targetSprint = isMoving ? smoothstep01(3.15, 5.15, vNorm) : 0;
            if (backBlend > 0) {
              targetJog = Math.min(targetJog, 1 - 0.65 * backBlend);
              targetSprint *= 1 - backBlend;
            }

            const gaitRate = 1 - Math.exp(-8 * dt);
            loco.runBlend += (targetJog - loco.runBlend) * gaitRate;
            loco.sprintBlend += (targetSprint - loco.sprintBlend) * gaitRate;
            const rb = loco.runBlend;
            const sb = loco.sprintBlend;

            const desiredEyeY = headPos.y * invScale;
            const maxCrouch = Math.max(0.15, this._bind.hipsY * 0.58);
            const crouchDelta = Math.max(0, Math.min(maxCrouch, this._bind.eyeHeight - desiredEyeY));
            const targetCrouch = smoothstep01(0.08, 0.32, crouchDelta);
            loco.crouchWeight += (targetCrouch - loco.crouchWeight) * (1 - Math.exp(-10 * dt));

            let cycleHz;
            if (vNorm <= 1.55) {
              cycleHz = Math.max(0.3, vNorm / 1.48);
            } else if (vNorm <= 3.3) {
              const u = (vNorm - 1.55) / (3.3 - 1.55);
              cycleHz = 1.55 / 1.48 + u * (1.2 - 1.55 / 1.48);
            } else if (vNorm <= 5.8) {
              const u = (vNorm - 3.3) / (5.8 - 3.3);
              cycleHz = 1.2 + u * (1.56 - 1.2);
            } else {
              cycleHz = Math.min(1.85, 1.56 + (vNorm - 5.8) * 0.14);
            }
            const effectiveCycleHz = cycleHz * (1 - loco.crouchWeight * 0.18);

            const targetTurnMove =
              !isMoving && this.data.walkCycle && loco.horizSpeed < 0.12 && loco.airborneBlend < 0.2 && !hasFbtFeet
                ? smoothstep01(0.35, 1.8, Math.abs(loco.bodyYawVel)) * 0.42
                : 0;
            loco.turnMoveBlend += (targetTurnMove - loco.turnMoveBlend) * (1 - Math.exp(-10 * dt));

            loco.cadenceHz = isMoving ? effectiveCycleHz : loco.turnMoveBlend > 0.02 ? 0.72 : 0;

            const walkStepWorld = legLenWorld * Math.max(0.28, Math.min(1.05, 0.32 + vNorm * 0.34));
            const halfStrideWalk = Math.max(
              legLenBind * 0.14,
              Math.min(legLenBind * 0.42, walkStepWorld * 0.52 * invScale)
            );
            const halfStrideRun = legLenBind * (0.46 + 0.15 * sb);
            loco.halfStrideBind = halfStrideWalk * (1 - rb) + halfStrideRun * rb;

            const liftWalk = legLenBind * (0.042 + Math.min(1, vNorm / 2.2) * 0.062);
            const liftRun = legLenBind * (0.22 + 0.12 * sb);
            loco.liftHeightBind = liftWalk * (1 - rb) + liftRun * rb;

            const targetMoveBlend = isMoving
              ? Math.max(smoothstep01(0.05, 1.1, vNorm), smoothstep01(0.05, 0.65, vNorm) * 0.65)
              : 0;
            const targetWalkBlend = Math.max(targetMoveBlend, loco.turnMoveBlend);
            const blendRate = targetWalkBlend > loco.walkBlend ? 9 : 7;
            loco.walkBlend += (targetWalkBlend - loco.walkBlend) * (1 - Math.exp(-blendRate * dt));

            const idleClock = this.data.idleAnimation ? 1 : 0;
            loco.idlePhase01 = (loco.idlePhase01 + (dt / 2.5) * idleClock) % 1;
            loco.crouchIdlePhase01 = (loco.crouchIdlePhase01 + (dt / 2.933) * idleClock) % 1;
            loco.jumpPhase01 = (loco.jumpPhase01 + dt / 2.5) % 1;

            const twoPi = Math.PI * 2;
            if (isMoving) {
              const phaseDir = loco.dirFwd < -0.3 ? -1 : 1;
              const phaseAdvance = phaseDir * effectiveCycleHz * dt * twoPi;
              loco.walkPhase = (((loco.walkPhase + phaseAdvance) % twoPi) + twoPi) % twoPi;
            } else if (loco.turnMoveBlend > 0.02) {
              const turnDir = loco.bodyYawVel >= 0 ? 1 : -1;
              const turnAdvance = turnDir * 0.72 * dt * twoPi;
              loco.walkPhase = (((loco.walkPhase + turnAdvance) % twoPi) + twoPi) % twoPi;
            }

            let targetLegYaw = 0;
            if (isMoving && Math.abs(loco.dirRight) > 0.1) {
              if (loco.dirFwd < -0.3) {
                targetLegYaw = Math.max(-0.55, Math.min(0.55, Math.atan2(loco.vRight, Math.max(0.01, -loco.vFwd))));
              } else {
                targetLegYaw = Math.max(-0.78, Math.min(0.78, -Math.atan2(loco.vRight, Math.max(0.01, loco.vFwd))));
              }
            }
            loco.legYawOffset += (targetLegYaw - loco.legYawOffset) * (1 - Math.exp(-9 * dt));

            if (loco.stepTimer > 0) {
              loco.stepTimer = Math.max(0, loco.stepTimer - dt);
              if (loco.stepTimer <= 0) {
                loco.stepSide = 0;
                loco.stepStrength = 0;
              }
            }
            if (!isMoving && loco.horizSpeed < 0.12 && loco.airborneBlend < 0.2 && this.data.walkCycle && !hasFbtFeet) {
              loco.turnAccum = loco.turnAccum * Math.exp(-1.5 * dt) + yawDelta;
              if (
                loco.stepTimer <= 0 &&
                (Math.abs(loco.turnAccum) > 0.28 || Math.abs(loco.bodyYawVel) > 0.65 || Math.abs(relYaw) > 0.44)
              ) {
                const turnSign =
                  Math.abs(loco.bodyYawVel) > 0.1 ? (loco.bodyYawVel > 0 ? 1 : -1) : relYaw >= 0 ? 1 : -1;
                let nextSide = -loco.lastStepSide;
                if (loco.stepSide === 0 && Math.abs(loco.turnAccum) > 0.25) {
                  nextSide = turnSign > 0 ? 1 : -1;
                }
                loco.lastStepSide = nextSide;
                loco.stepSide = nextSide;
                loco.stepTimer = loco.stepDuration;
                loco.stepStrength = Math.min(
                  1,
                  Math.max(0.45, Math.abs(loco.bodyYawVel) * 0.55 + Math.abs(loco.turnAccum) * 0.8)
                );
                loco.turnAccum *= 0.25;
              }
            } else {
              loco.turnAccum *= Math.exp(-5 * dt);
            }

            this._walkPhase = loco.walkPhase;
            this._walkBlend = loco.walkBlend;

            const bodyFwd = new THREE.Vector3(-Math.sin(this._bodyYaw), 0, -Math.cos(this._bodyYaw));
            const bodyRight = new THREE.Vector3(Math.cos(this._bodyYaw), 0, -Math.sin(this._bodyYaw));
            const off = this.data.headOffset;
            const backOffset = this.data.firstPersonHide
              ? off.z || 0
              : (this._bind.eyeForwardOffset !== undefined ? this._bind.eyeForwardOffset : 0.05) * scale;

            if (hasFbtHips) {
              this._wrapper.position.set(fb.hips.pos.x, off.y || 0, fb.hips.pos.z);
            } else if (hasFbtLeftFoot && hasFbtRightFoot) {
              const feetMidX = 0.5 * (fb.leftFoot.pos.x + fb.rightFoot.pos.x);
              const feetMidZ = 0.5 * (fb.leftFoot.pos.z + fb.rightFoot.pos.z);
              this._wrapper.position.set(
                headPos.x * 0.55 + feetMidX * 0.45 - bodyFwd.x * (backOffset * 0.4),
                off.y || 0,
                headPos.z * 0.55 + feetMidZ * 0.45 - bodyFwd.z * (backOffset * 0.4)
              );
            } else {
              this._wrapper.position.set(
                headPos.x - bodyFwd.x * backOffset + bodyRight.x * (off.x || 0),
                off.y || 0,
                headPos.z - bodyFwd.z * backOffset + bodyRight.z * (off.x || 0)
              );
            }
            this._wrapper.rotation.set(0, this._bodyYaw, 0);
            this._wrapper.updateMatrixWorld(true);

            const invBodyYawQuat = new THREE.Quaternion().setFromAxisAngle(_upAxis, -this._bodyYaw);
            const rigToWrapperPos = (rigPos, out) => {
              return out
                .copy(rigPos)
                .sub(this._wrapper.position)
                .applyQuaternion(invBodyYawQuat)
                .multiplyScalar(invScale);
            };

            const breath = this.data.idleAnimation ? Math.sin(this._idleTime * 1.75) : 0;

            const mocapTable = getMocapLocomotionTable();
            const moveBlend = loco.walkBlend;
            const locoPhase01 = (((loco.walkPhase / twoPi) % 1) + 1) % 1;
            const airBlend = !this.data.walkCycle || hasFbtFeet ? 0 : loco.airborneBlend;

            if (mocapTable) {
              if (moveBlend < 0.9999) {
                sampleMocapClip(mocapTable, MOCAP_CLIPS.idle, loco.idlePhase01, _mpHipsA, _mpQuatsA);
              }
              if (moveBlend > 0.0001) {
                if (rb >= 0.9999) {
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.jog, locoPhase01, _mpHipsB, _mpQuatsB);
                } else if (rb > 0.0001) {
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.walk, locoPhase01, _mpHipsB, _mpQuatsB);
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.jog, locoPhase01, _mpHipsTmp, _mpQuatsTmp);
                  blendMocapPoses(_mpHipsB, _mpQuatsB, _mpHipsTmp, _mpQuatsTmp, rb, _mpHipsB, _mpQuatsB);
                } else {
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.walk, locoPhase01, _mpHipsB, _mpQuatsB);
                }
                if (sb > 0.0001) {
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.sprint, locoPhase01, _mpHipsTmp, _mpQuatsTmp);
                  blendMocapPoses(_mpHipsB, _mpQuatsB, _mpHipsTmp, _mpQuatsTmp, sb, _mpHipsB, _mpQuatsB);
                }
              }
              blendMocapPoses(_mpHipsA, _mpQuatsA, _mpHipsB, _mpQuatsB, moveBlend, _mpHipsStand, _mpQuatsStand);

              if (loco.crouchWeight > 0.0001) {
                sampleMocapClip(mocapTable, MOCAP_CLIPS.crouchIdle, loco.crouchIdlePhase01, _mpHipsA, _mpQuatsA);
                if (moveBlend > 0.0001) {
                  sampleMocapClip(mocapTable, MOCAP_CLIPS.crouchWalk, locoPhase01, _mpHipsB, _mpQuatsB);
                  blendMocapPoses(_mpHipsA, _mpQuatsA, _mpHipsB, _mpQuatsB, moveBlend, _mpHipsCrouch, _mpQuatsCrouch);
                } else {
                  copyMocapPose(_mpHipsA, _mpQuatsA, _mpHipsCrouch, _mpQuatsCrouch);
                }
                blendMocapPoses(
                  _mpHipsStand,
                  _mpQuatsStand,
                  _mpHipsCrouch,
                  _mpQuatsCrouch,
                  loco.crouchWeight,
                  _mpHipsGrounded,
                  _mpQuatsGrounded
                );
              } else {
                copyMocapPose(_mpHipsStand, _mpQuatsStand, _mpHipsGrounded, _mpQuatsGrounded);
              }

              if (airBlend > 0.0001) {
                sampleMocapClip(mocapTable, MOCAP_CLIPS.jump, loco.jumpPhase01, _mpHipsJump, _mpQuatsJump);
                blendMocapPoses(
                  _mpHipsGrounded,
                  _mpQuatsGrounded,
                  _mpHipsJump,
                  _mpQuatsJump,
                  airBlend,
                  _mpHipsFinal,
                  _mpQuatsFinal
                );
              } else {
                copyMocapPose(_mpHipsGrounded, _mpQuatsGrounded, _mpHipsFinal, _mpQuatsFinal);
              }

              accumulateMocapWorldQuats(_mpQuatsFinal, _mpWorldQ);

              const legYaw = loco.legYawOffset;
              if (Math.abs(legYaw) > 1e-4) {
                premultiplyYawWorldQ(_mpWorldQ, 0, legYaw);
                premultiplyYawWorldQ(_mpWorldQ, 1, legYaw * 0.45);
                premultiplyYawWorldQ(_mpWorldQ, 2, legYaw * 0.15);
                for (let li = 14; li < 22; li++) {
                  premultiplyYawWorldQ(_mpWorldQ, li, legYaw);
                }
              }
            }

            const hipsInfo = this._bind.rest.hips;
            const hipsWrapDelta = new THREE.Quaternion();
            const headWrapDelta = invBodyYawQuat.clone().multiply(headQuat).normalize();
            const chestDelta = new THREE.Quaternion();
            const targetHipsWrapper = new THREE.Vector3();

            if (hipsInfo) {
              if (hasFbtHips) {
                const hipsWrapPos = rigToWrapperPos(fb.hips.pos, new THREE.Vector3());
                hipsWrapPos.y = Math.max(0.08, Math.min(this._bind.eyeHeight * 1.15, hipsWrapPos.y));
                hipsInfo.bone.parent.updateMatrixWorld(false);
                const wPos = hipsWrapPos.clone().applyMatrix4(this._wrapper.matrixWorld);
                hipsInfo.bone.parent.worldToLocal(wPos);
                hipsInfo.bone.position.copy(wPos);

                hipsWrapDelta.copy(invBodyYawQuat).multiply(fb.hips.quat).normalize();
                this._setBoneWorldDelta('hips', hipsWrapDelta);
                hipsInfo.bone.updateMatrixWorld(true);
              } else if (mocapTable) {
                const legYaw = loco.legYawOffset;
                const cosY = Math.cos(legYaw);
                const sinY = Math.sin(legYaw);
                const hdx = _mpHipsFinal[0] * this._bind.hipsY;
                const hdy = _mpHipsFinal[1] * this._bind.hipsY;
                const hdz = _mpHipsFinal[2] * this._bind.hipsY;
                const rotHdx = hdx * cosY + hdz * sinY;
                const rotHdz = -hdx * sinY + hdz * cosY;
                const extraCrouch = Math.max(
                  0,
                  crouchDelta * (1 - loco.crouchWeight),
                  crouchDelta - 0.44 * this._bind.hipsY
                );
                const hipsWorldY = Math.max(0.08, this._bind.hipsY + hdy - extraCrouch - loco.landingBounce);
                targetHipsWrapper.set(hipsInfo.worldPos.x + rotHdx, hipsWorldY, hipsInfo.worldPos.z + rotHdz);
                hipsInfo.bone.parent.updateMatrixWorld(false);
                const wPos = targetHipsWrapper.clone().applyMatrix4(this._wrapper.matrixWorld);
                hipsInfo.bone.parent.worldToLocal(wPos);
                hipsInfo.bone.position.copy(wPos);

                readWorldQ(_mpWorldQ, 0, hipsWrapDelta);
                this._setBoneWorldDelta('hips', hipsWrapDelta);
                hipsInfo.bone.updateMatrixWorld(true);
              }
            }

            const tmpMocapQ = new THREE.Quaternion();
            if (mocapTable && !hasFbtHips) {
              if (!hasFbtLeftFoot) {
                for (let bi = 14; bi <= 17; bi++) {
                  const bKey = MOCAP_BONES[bi];
                  if (this._bind.rest[bKey]) {
                    readWorldQ(_mpWorldQ, bi, tmpMocapQ);
                    this._setBoneWorldDelta(bKey, tmpMocapQ);
                    this._bind.rest[bKey].bone.updateMatrixWorld(true);
                  }
                }
              }
              if (!hasFbtRightFoot) {
                for (let bi = 18; bi <= 21; bi++) {
                  const bKey = MOCAP_BONES[bi];
                  if (this._bind.rest[bKey]) {
                    readWorldQ(_mpWorldQ, bi, tmpMocapQ);
                    this._setBoneWorldDelta(bKey, tmpMocapQ);
                    this._bind.rest[bKey].bone.updateMatrixWorld(true);
                  }
                }
              }
              if (!hasFbtFeet && hipsInfo && airBlend < 0.5) {
                const footProbe = new THREE.Vector3();
                const footKeys = ['leftFoot', 'rightFoot', 'leftToes', 'rightToes'];
                let minFootErr = Infinity;
                for (let fk = 0; fk < footKeys.length; fk++) {
                  const key = footKeys[fk];
                  const rInfo = this._bind.rest[key];
                  if (!rInfo) continue;
                  this._getBoneWrapperPos(key, footProbe);
                  const err = footProbe.y - rInfo.worldPos.y;
                  if (err < minFootErr) minFootErr = err;
                }
                if (Number.isFinite(minFootErr)) {
                  const flightAllow = Math.min(0.72, (rb * 0.55 + sb * 0.17) * moveBlend);
                  const yAdj = minFootErr < 0 ? -minFootErr : -minFootErr * (1 - flightAllow);
                  targetHipsWrapper.y = Math.max(0.08, targetHipsWrapper.y + yAdj);
                  hipsInfo.bone.parent.updateMatrixWorld(false);
                  const wPos = targetHipsWrapper.clone().applyMatrix4(this._wrapper.matrixWorld);
                  hipsInfo.bone.parent.worldToLocal(wPos);
                  hipsInfo.bone.position.copy(wPos);
                  hipsInfo.bone.updateMatrixWorld(true);
                }
              }
            }

            if (hasFbtHips || hasFbtChest) {
              const torsoGoal = new THREE.Quaternion();
              if (hasFbtChest) {
                torsoGoal.copy(invBodyYawQuat).multiply(fb.chest.quat).normalize();
              } else {
                torsoGoal.copy(hipsWrapDelta).slerp(headWrapDelta, 0.48);
                const spineAnchor = new THREE.Vector3();
                if (!this._getBoneWrapperPos('spine', spineAnchor)) {
                  this._getBoneWrapperPos('hips', spineAnchor);
                }
                const headJointTarget = rigToWrapperPos(headPos, new THREE.Vector3());
                const eyeOffRot = this._bind.eyeOffsetLocal.clone().applyQuaternion(headWrapDelta);
                headJointTarget.sub(eyeOffRot);
                const toHead = headJointTarget.sub(spineAnchor);
                if (toHead.lengthSq() > 0.01) {
                  const desiredDir = toHead.normalize();
                  const curDir = _upAxis.clone().applyQuaternion(torsoGoal).normalize();
                  const leanCorr = new THREE.Quaternion().setFromUnitVectors(curDir, desiredDir);
                  clampQuaternionAngle(leanCorr, 0.75, _v4);
                  torsoGoal.premultiply(leanCorr).normalize();
                }
              }

              const spineQ = new THREE.Quaternion();
              if (this._bind.rest.spine) {
                spineQ.copy(hipsWrapDelta).slerp(torsoGoal, hasFbtChest ? 0.5 : 0.38);
                this._setBoneWorldDelta('spine', spineQ);
                this._bind.rest.spine.bone.updateMatrixWorld(true);
                chestDelta.copy(spineQ);
              }
              if (this._bind.rest.chest) {
                spineQ.copy(hipsWrapDelta).slerp(torsoGoal, hasFbtChest ? 1.0 : 0.78);
                this._setBoneWorldDelta('chest', spineQ);
                this._bind.rest.chest.bone.updateMatrixWorld(true);
                chestDelta.copy(spineQ);
              }
              if (this._bind.rest.upperChest) {
                this._setBoneWorldDelta('upperChest', torsoGoal);
                this._bind.rest.upperChest.bone.updateMatrixWorld(true);
                chestDelta.copy(torsoGoal);
              }
              if (this._bind.rest.neck) {
                spineQ.copy(torsoGoal).slerp(headWrapDelta, 0.55);
                this._setBoneWorldDelta('neck', spineQ);
                this._bind.rest.neck.bone.updateMatrixWorld(true);
              }
              if (this._bind.rest.head) {
                this._setBoneWorldDelta('head', headWrapDelta);
                this._bind.rest.head.bone.updateMatrixWorld(true);
              }
            } else if (mocapTable) {
              const hasUpperChest = Boolean(this._bind.rest.upperChest);
              const hasChest = Boolean(this._bind.rest.chest);
              const lookQ = new THREE.Quaternion();
              const segQ = new THREE.Quaternion();
              chestDelta.copy(hipsWrapDelta);

              if (this._bind.rest.spine) {
                const srcIdx = !hasChest && !hasUpperChest ? 3 : 1;
                const yawShare = !hasChest && !hasUpperChest ? 0.44 : 0.14;
                const rollShare = !hasChest && !hasUpperChest ? 0.2 : 0.06;
                lookQ.setFromEuler(new THREE.Euler(0, relYaw * yawShare, headRoll * rollShare, 'YXZ'));
                readWorldQ(_mpWorldQ, srcIdx, segQ).premultiply(lookQ).normalize();
                this._setBoneWorldDelta('spine', segQ);
                this._bind.rest.spine.bone.updateMatrixWorld(true);
                chestDelta.copy(segQ);
              }
              if (hasChest) {
                const srcIdx = hasUpperChest ? 2 : 3;
                const yawShare = hasUpperChest ? 0.3 : 0.44;
                const rollShare = hasUpperChest ? 0.14 : 0.2;
                lookQ.setFromEuler(new THREE.Euler(0, relYaw * yawShare, headRoll * rollShare, 'YXZ'));
                readWorldQ(_mpWorldQ, srcIdx, segQ).premultiply(lookQ).normalize();
                this._setBoneWorldDelta('chest', segQ);
                this._bind.rest.chest.bone.updateMatrixWorld(true);
                chestDelta.copy(segQ);
              }
              if (hasUpperChest) {
                lookQ.setFromEuler(new THREE.Euler(0, relYaw * 0.44, headRoll * 0.2, 'YXZ'));
                readWorldQ(_mpWorldQ, 3, segQ).premultiply(lookQ).normalize();
                this._setBoneWorldDelta('upperChest', segQ);
                this._bind.rest.upperChest.bone.updateMatrixWorld(true);
                chestDelta.copy(segQ);
              }
              const mocapHeadGoal = inVR
                ? headWrapDelta
                : new THREE.Quaternion().setFromEuler(new THREE.Euler(headPitch, relYaw, headRoll, 'YXZ'));
              if (this._bind.rest.neck) {
                segQ.copy(chestDelta).slerp(mocapHeadGoal, 0.55);
                this._setBoneWorldDelta('neck', segQ);
                this._bind.rest.neck.bone.updateMatrixWorld(true);
              }
              if (this._bind.rest.head) {
                this._setBoneWorldDelta('head', mocapHeadGoal);
                this._bind.rest.head.bone.updateMatrixWorld(true);
              }
            }

            const chestFwd = _fwdAxis.clone().applyQuaternion(chestDelta).normalize();
            const chestRight = _rightAxis.clone().applyQuaternion(chestDelta).normalize();
            const chestUp = _upAxis.clone().applyQuaternion(chestDelta).normalize();

            const mocapUpperChestInv = new THREE.Quaternion();
            const torsoCarryQ = new THREE.Quaternion();
            if (mocapTable) {
              readWorldQ(_mpWorldQ, 3, mocapUpperChestInv).invert();
              torsoCarryQ.copy(chestDelta).multiply(mocapUpperChestInv).normalize();
            }

            const armCtrlPos = new THREE.Vector3();
            const armCtrlQuat = new THREE.Quaternion();
            const armSides = [
              {
                name: 'left',
                sign: -1,
                el: this._leftEl,
                startIdx: 6,
                blendProp: '_leftTrackBlend',
                trackProp: '_trackedLeft'
              },
              {
                name: 'right',
                sign: 1,
                el: this._rightEl,
                startIdx: 10,
                blendProp: '_rightTrackBlend',
                trackProp: '_trackedRight'
              }
            ];
            for (let as = 0; as < armSides.length; as++) {
              const side = armSides[as];
              const hasCtrl = this._getLocalPose(side.el, armCtrlPos, armCtrlQuat);
              const isTracked = hasCtrl && this._isControllerTracked(side.el, armCtrlPos);
              const hasFbtElbow = Boolean(fb && fb[side.name + 'Elbow']);
              const useIk = !mocapTable || isTracked || hasFbtElbow || this[side.blendProp] > 0.01;
              const shoulderKey = side.name + 'Shoulder';
              if (useIk) {
                if (this._bind.rest[shoulderKey]) {
                  this._setBoneWorldDelta(shoulderKey, chestDelta);
                  this._bind.rest[shoulderKey].bone.updateMatrixWorld(true);
                }
                this._updateArm(
                  side.name,
                  side.sign,
                  side.el,
                  chestFwd,
                  chestRight,
                  chestUp,
                  breath,
                  dt,
                  fb,
                  rigToWrapperPos
                );
              } else {
                this[side.trackProp] = false;
                this[side.blendProp] = 0;
                const droopComp = this._bind.armDroopComp && this._bind.armDroopComp[side.name];
                for (let ab = 0; ab < 4; ab++) {
                  const idx = side.startIdx + ab;
                  const bKey = MOCAP_BONES[idx];
                  if (!this._bind.rest[bKey]) continue;
                  readWorldQ(_mpWorldQ, idx, tmpMocapQ).premultiply(torsoCarryQ);
                  if (ab > 0 && droopComp) {
                    tmpMocapQ.multiply(droopComp);
                  }
                  tmpMocapQ.normalize();
                  this._setBoneWorldDelta(bKey, tmpMocapQ);
                  this._bind.rest[bKey].bone.updateMatrixWorld(true);
                }
              }
            }

            this._updateFingers('left', this._leftEl, dt);
            this._updateFingers('right', this._rightEl, dt);

            if (!mocapTable || hasFbtHips || hasFbtLeftFoot) {
              this._updateLeg('left', -1, hipsWrapDelta, fb, rigToWrapperPos, invBodyYawQuat);
            }
            if (!mocapTable || hasFbtHips || hasFbtRightFoot) {
              this._updateLeg('right', 1, hipsWrapDelta, fb, rigToWrapperPos, invBodyYawQuat);
            }

            if (this._animMixer) {
              this._animMixer.update(dt);
            }

            this._wrapper.updateMatrixWorld(true);
            updateAvatarHandColliders(this.el.sceneEl, this);

            if (this._constraints && this._constraints.length > 0) {
              applyRuntimeConstraints(THREE, this._constraints);
            }

            if (this._expressions) {
              this._wrapper.updateMatrixWorld(true);
              this._expressions.update(dt, this);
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

            if (this._mtoon && this._mtoon.uvAnimMaterials.length > 0) {
              const mtState = getMToonSceneState(this.el.sceneEl);
              const uvEnabled = !mtState || mtState.budget.uvAnimEnabled !== false;
              if (uvEnabled) {
                this._mtoon.uvTime += dt;
                const uMats = this._mtoon.uvAnimMaterials;
                for (let mi = 0; mi < uMats.length; mi++) {
                  uMats[mi].uniforms.uUvAnimPhase.value = this._mtoon.uvTime;
                }
              }
            }
          },

          _updateArm: function (
            sideName,
            sideSign,
            ctrlEl,
            chestFwd,
            chestRight,
            chestUp,
            breath,
            dt,
            fb,
            rigToWrapperPos
          ) {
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

            const loco = this._loco;
            const upperLen = this._bind.segments[upperKey].len;
            const lowerLen = this._bind.segments[lowerKey].len;
            const wb = loco.walkBlend;
            const rb = loco.runBlend || 0;
            const sb = loco.sprintBlend || 0;
            const scaleSafe = Math.max(0.45, this._scale || 1);
            const vNormArm = loco.horizSpeed / scaleSafe;
            const dirScale = loco.dirFwd >= 0 ? Math.min(1, loco.dirFwd * 1.15) : loco.dirFwd * 0.5;
            const swingWave = Math.cos(loco.walkPhase) * sideSign * dirScale * wb;
            const fwdSwing = Math.max(0, swingWave);
            const backSwing = Math.max(0, -swingWave);
            const idleSway = this.data.idleAnimation
              ? Math.sin(this._idleTime * 1.1 + (sideSign < 0 ? 0 : 1.2)) * 0.01 * (1 - wb)
              : 0;

            const walkFwdAmp = 0.14 + Math.min(0.18, vNormArm * 0.09);
            const walkBackAmp = 0.18 + Math.min(0.24, vNormArm * 0.11);
            const runFwdAmp = 0.3 + sb * 0.14;
            const runBackAmp = 0.54 + sb * 0.22;
            const fwdAmp = walkFwdAmp * (1 - rb) + runFwdAmp * rb;
            const backAmp = walkBackAmp * (1 - rb) + runBackAmp * rb;
            const shoulderPitch = fwdSwing * fwdAmp - backSwing * backAmp - rb * (0.16 + sb * 0.08) * wb;

            const idleBend = 0.18;
            const walkBend = 0.2 + fwdSwing * (0.24 + Math.min(0.12, vNormArm * 0.05)) + backSwing * 0.06;
            const runBend = 1.18 + sb * 0.26 + fwdSwing * 0.2 - backSwing * 0.18;
            const activeBend = walkBend * (1 - rb) + runBend * rb;
            const elbowBend = idleBend * (1 - wb) + activeBend * wb;

            const forePitch = shoulderPitch + elbowBend;
            const upperFwd = Math.sin(shoulderPitch) * upperLen;
            const upperDown = Math.cos(shoulderPitch) * upperLen;
            const foreFwd = Math.sin(forePitch) * lowerLen;
            const foreDown = Math.cos(forePitch) * lowerLen;

            const airLift = loco.airborneBlend * 0.11;
            const airOut = loco.airborneBlend * 0.07;
            const armScale = armLen / 0.56;
            const baseClearance = (0.068 - rb * 0.01) * armScale;
            const inwardCross = fwdSwing * (0.018 + rb * 0.034 + sb * 0.012) * armScale;
            const backClear = backSwing * (0.012 + rb * 0.014) * armScale;
            const minLat = (0.028 + (1 - rb) * 0.018) * armScale;
            const lateralMag = Math.max(minLat, baseClearance + breath * 0.004 + airOut + backClear - inwardCross);
            const lateralOffset = sideSign * lateralMag;
            const verticalReach = -(upperDown + foreDown) + airLift;
            const forwardReach = upperFwd + foreFwd + 0.018 * (1 - wb) + idleSway;

            const idleTarget = shoulderPos
              .clone()
              .addScaledVector(chestRight, lateralOffset)
              .addScaledVector(chestUp, verticalReach)
              .addScaledVector(chestFwd, forwardReach);

            const handTarget = idleTarget.clone();
            if (isTracked && hasCtrl) {
              const trackedWrapper = ctrlPos.clone();
              trackedWrapper.applyMatrix4(this.el.object3D.matrixWorld);
              this._wrapper.worldToLocal(trackedWrapper);
              handTarget.lerpVectors(idleTarget, trackedWrapper, Math.max(trackBlend, 0.85));
            }

            let pole;
            if (!isTracked || trackBlend < 0.05) {
              const backW = 0.82 + rb * 0.58;
              const outW = 0.44 - rb * 0.16 + loco.airborneBlend * 0.22;
              const downW = 0.38 - rb * 0.18;
              const px = -chestFwd.x * backW + chestRight.x * (sideSign * outW) - chestUp.x * downW;
              const py = -chestFwd.y * backW + chestRight.y * (sideSign * outW) - chestUp.y * downW;
              const pz = -chestFwd.z * backW + chestRight.z * (sideSign * outW) - chestUp.z * downW;
              const pLen = Math.hypot(px, py, pz) || 1;
              pole = { x: px / pLen, y: py / pLen, z: pz / pLen };
            } else {
              pole = computeNaturalElbowPole(sideSign, shoulderPos, handTarget, chestFwd, chestRight, chestUp);
            }
            const elbowTracker = fb && fb[sideName + 'Elbow'];
            if (elbowTracker && rigToWrapperPos) {
              const elbowWrap = rigToWrapperPos(elbowTracker.pos, new THREE.Vector3());
              const midX = 0.5 * (shoulderPos.x + handTarget.x);
              const midY = 0.5 * (shoulderPos.y + handTarget.y);
              const midZ = 0.5 * (shoulderPos.z + handTarget.z);
              const px = elbowWrap.x - midX;
              const py = elbowWrap.y - midY;
              const pz = elbowWrap.z - midZ;
              const pLen = Math.hypot(px, py, pz);
              if (pLen > 1e-4) {
                pole = { x: px / pLen, y: py / pLen, z: pz / pLen };
              }
            }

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
                const desiredHandDelta = invBodyYawQuat
                  .multiply(ctrlQuat)
                  .multiply(palmRoll)
                  .multiply(handBasis.invBasisQuat);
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
                const space =
                  typeof inputSource.hand.get === 'function'
                    ? inputSource.hand.get(jNames[j])
                    : inputSource.hand[jNames[j]];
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
            const indexVal = trig ? Math.max(Number(trig.value) || 0, trig.pressed ? 1 : trig.touched ? 0.25 : 0) : 0;
            const gripVal = grip ? Math.max(Number(grip.value) || 0, grip.pressed ? 1 : grip.touched ? 0.25 : 0) : 0;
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
            if (source === 'gesture' && st.gesture === 'neutral' && this._loco && this._loco.runBlend > 0.02) {
              const rc = this._loco.runBlend * (0.42 + (this._loco.sprintBlend || 0) * 0.22) * this._loco.walkBlend;
              desired.thumb = Math.max(desired.thumb, rc * 0.65);
              desired.index = Math.max(desired.index, rc * 0.88);
              desired.middle = Math.max(desired.middle, rc);
              desired.ring = Math.max(desired.ring, rc);
              desired.little = Math.max(desired.little, rc);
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

          _updateLeg: function (sideName, sideSign, hipsWrapDelta, fb, rigToWrapperPos, invBodyYawQuat) {
            const upperKey = sideName + 'UpperLeg';
            const lowerKey = sideName + 'LowerLeg';
            const footKey = sideName + 'Foot';
            const toeKey = sideName + 'Toes';
            if (!this._bind.rest[upperKey] || !this._bind.rest[lowerKey]) return;

            const restFoot = this._bind.rest[footKey];
            const restToes = this._bind.rest[toeKey];
            const footRestY = restFoot ? restFoot.worldPos.y : 0.08;
            const footRestZ = restFoot ? restFoot.worldPos.z : 0;
            const stanceX = this._bind.footStanceX;

            const footTracker = fb && fb[sideName + 'Foot'];
            if (footTracker && rigToWrapperPos && invBodyYawQuat) {
              const footTarget = rigToWrapperPos(footTracker.pos, new THREE.Vector3());
              footTarget.y = Math.max(footRestY * 0.35, footTarget.y);

              const hipPos = new THREE.Vector3();
              this._getBoneWrapperPos(upperKey, hipPos);
              const footWrapDelta = invBodyYawQuat.clone().multiply(footTracker.quat).normalize();

              let kneePole;
              const kneeTracker = fb[sideName + 'Knee'];
              if (kneeTracker) {
                const kneeWrap = rigToWrapperPos(kneeTracker.pos, new THREE.Vector3());
                const midX = 0.5 * (hipPos.x + footTarget.x);
                const midY = 0.5 * (hipPos.y + footTarget.y);
                const midZ = 0.5 * (hipPos.z + footTarget.z);
                const kx = kneeWrap.x - midX;
                const ky = kneeWrap.y - midY;
                const kz = kneeWrap.z - midZ;
                const kLen = Math.hypot(kx, ky, kz);
                if (kLen > 1e-4) {
                  kneePole = { x: kx / kLen, y: ky / kLen, z: kz / kLen };
                }
              }
              if (!kneePole) {
                const hipFwdWrap = _fwdAxis.clone().applyQuaternion(hipsWrapDelta);
                const hipRightWrap = _rightAxis.clone().applyQuaternion(hipsWrapDelta);
                const footFwdWrap = _fwdAxis.clone().applyQuaternion(footWrapDelta);
                kneePole = computeNaturalKneePole(
                  sideSign,
                  hipPos,
                  footTarget,
                  hipFwdWrap,
                  hipRightWrap,
                  footFwdWrap,
                  _upAxis,
                  footRestY
                );
              }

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
                this._setBoneWorldDelta(footKey, footWrapDelta);
                restFoot.bone.updateMatrixWorld(true);
              }
              if (restToes) {
                this._setBoneWorldDelta(toeKey, footWrapDelta);
                restToes.bone.updateMatrixWorld(true);
              }
              return;
            }

            const loco = this._loco;
            const rb = loco.runBlend || 0;
            const phase = loco.walkPhase + (sideSign < 0 ? 0 : Math.PI);
            const gait = evaluateGaitPhase(phase, rb);

            const trackNarrow = 1 - loco.walkBlend * (0.36 + rb * 0.24) * Math.abs(loco.dirFwd);
            const activeStanceX = stanceX * Math.max(0.36, trackNarrow);
            const lateralDamp = 0.72;
            const strideDist = gait.stridePos * loco.halfStrideBind * loco.walkBlend;
            const rearKickPull = gait.rearKick * loco.halfStrideBind * 0.22 * loco.walkBlend;
            let targetX = sideSign * activeStanceX + loco.dirRight * strideDist * lateralDamp;
            let targetZ = footRestZ - loco.dirFwd * (strideDist - rearKickPull);
            let targetY = footRestY + gait.lift * loco.liftHeightBind * loco.walkBlend;

            if (sideSign < 0) {
              targetX = Math.min(-0.028, targetX);
            } else {
              targetX = Math.max(0.028, targetX);
            }

            let stepAnkleOffset = 0;
            if (loco.stepSide === sideSign && loco.stepTimer > 0 && loco.walkBlend < 0.25) {
              const u = 1 - loco.stepTimer / loco.stepDuration;
              const arc = Math.sin(u * Math.PI) * loco.stepStrength;
              const sway = Math.sin(u * Math.PI * 2) * loco.stepStrength;
              targetY += arc * 0.048;
              targetZ += sway * 0.028;
              targetX += sideSign * arc * 0.016;
              stepAnkleOffset = -0.09 * arc;
            }

            const air = loco.airborneBlend;
            if (air > 0.005) {
              const stagger = sideSign < 0 ? -0.035 : 0.035;
              targetY += air * (0.14 + (sideSign < 0 ? 0.025 : 0));
              targetZ += air * (0.09 + stagger);
              targetX += sideSign * air * 0.018;
            }

            const footTarget = new THREE.Vector3(targetX, targetY, targetZ);
            const hipPos = new THREE.Vector3();
            this._getBoneWrapperPos(upperKey, hipPos);
            const kneePole = computeNaturalKneePole(
              sideSign,
              hipPos,
              footTarget,
              _fwdAxis,
              _rightAxis,
              _fwdAxis,
              _upAxis,
              footRestY
            );

            this._solveLimbChain(
              upperKey,
              lowerKey,
              this._bind.segments[upperKey],
              this._bind.segments[lowerKey],
              footTarget,
              kneePole,
              -1
            );

            const fwdAlign = loco.dirFwd >= 0 ? loco.dirFwd : loco.dirFwd * 0.55;
            const footPitch = gait.anklePitch * fwdAlign * loco.walkBlend + stepAnkleOffset - air * 0.34;
            const footRoll = -loco.dirRight * gait.stridePos * 0.075 * loco.walkBlend;
            const footDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(footPitch, 0, footRoll, 'YXZ'));

            if (restFoot) {
              this._setBoneWorldDelta(footKey, footDelta);
              restFoot.bone.updateMatrixWorld(true);
            }

            if (restToes) {
              const toeCounter = gait.toePitch * Math.max(0, loco.dirFwd) * loco.walkBlend;
              const toeDelta = new THREE.Quaternion().setFromEuler(
                new THREE.Euler(footPitch + toeCounter, 0, footRoll, 'YXZ')
              );
              this._setBoneWorldDelta(toeKey, toeDelta);
              restToes.bone.updateMatrixWorld(true);
            }
          }
        });
      }

      const mirrorScenes = new WeakMap();
      const mirrorBudgets = new WeakMap();

      function getBudget(sceneEl) {
        if (!mirrorBudgets.has(sceneEl)) {
          mirrorBudgets.set(sceneEl, {
            maxResolution: 1024,
            maxLiveTotal: 3,
            maxLiveStands: 2,
            maxLiveMirrors: 1,
            maxDistance: Infinity,
            focusOnly: false
          });
        }
        return mirrorBudgets.get(sceneEl);
      }

      function createMirrorScene(sceneEl) {
        const blur = new THREE.Mesh(
          new THREE.PlaneGeometry(2, 2),
          new THREE.ShaderMaterial({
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
          })
        );
        blur.frustumCulled = false;
        const rtType = sceneEl.renderer?.extensions.has('EXT_color_buffer_float')
          ? THREE.HalfFloatType
          : THREE.UnsignedByteType;
        return {
          all: new Set(),
          blur,
          scratch: new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, type: rtType }),
          warmTarget: new THREE.WebGLRenderTarget(16, 16, { depthBuffer: true, type: rtType }),
          warmCam: new THREE.PerspectiveCamera(45, 1, 0.1, 20),
          liveTargets: [],
          frameCounter: 0,
          lastBackdropFrame: -10,
          lastGpuWarmFrame: -10,
          rtType,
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
        const rtType = state.rtType;
        owner._renderTarget = null;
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
            uLoading: { value: 0 },
            uTime: { value: 0 },
            uAccent: { value: new THREE.Color(owner.data.accentColor || '#5eead4') },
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
          uniform float uLoading;
          uniform float uTime;
          uniform vec3 uAccent;
          uniform vec3 uTint;
          varying vec4 vUv;
          varying vec2 vPlaneUv;
          void main(){
            vec3 base = vec3(.12, .16, .21);
            if(uBackdropReady) base = mix(base, texture2D(tBackdrop, vPlaneUv).rgb, .87);
            if(uLiveMix > 0. && vUv.w > .0001) base = mix(base, texture2DProj(tDiffuse, vUv).rgb, uLiveMix);
            vec3 col = base * uTint;
            if (uLoading > 0.005) {
              vec2 p = (vPlaneUv - vec2(0.5, 0.52)) * vec2(1.0, 1.48);
              float d = length(p);
              float track = smoothstep(0.015, 0.004, abs(d - 0.11));
              float ang = atan(p.y, p.x);
              float spin = fract((ang - uTime * 3.1) / 6.2831853);
              float arc = smoothstep(0.28, 0.96, spin) * smoothstep(0.017, 0.004, abs(d - 0.11));
              float halo = exp(-abs(d - 0.11) * 26.0) * 0.22;
              col += uAccent * (track * 0.16 + arc * 0.88 + halo) * uLoading * (1.0 - uLiveMix * 0.85);
            }
            gl_FragColor = vec4(col, 1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
        });
      }

      function acquireLiveTarget(state, rank, width, height) {
        const idx = Math.max(0, rank | 0);
        let rt = state.liveTargets[idx];
        if (!rt) {
          rt = new THREE.WebGLRenderTarget(width, height, { type: state.rtType });
          state.liveTargets[idx] = rt;
        } else if (Math.abs(rt.width - width) > 4 || Math.abs(rt.height - height) > 4) {
          rt.setSize(width, height);
        }
        return rt;
      }

      function disposeMirror(owner) {
        const state = owner._mirrorState;
        if (!state) return;
        state.all.delete(owner);
        if (!state.all.size) {
          for (let i = 0; i < state.liveTargets.length; i++) {
            if (state.liveTargets[i]) state.liveTargets[i].dispose();
          }
          state.liveTargets.length = 0;
          state.scratch.dispose();
          if (state.warmTarget) state.warmTarget.dispose();
          state.blur.material.dispose();
          state.blur.geometry.dispose();
          mirrorScenes.delete(owner.el.sceneEl);
        }
        owner._mirrorState = null;
        owner._backdropTarget.dispose();
        owner._backdropTarget = null;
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
        const gfxCtrl =
          typeof window !== 'undefined' &&
          window.AWorldsGraphics &&
          typeof window.AWorldsGraphics.getController === 'function'
            ? window.AWorldsGraphics.getController(owner.el.sceneEl)
            : null;
        setMirrorRendering(true);
        if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
          gfxCtrl.setParallaxSuspended(true);
        }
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
          if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
            gfxCtrl.setParallaxSuspended(false);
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
          owner._priority = focused
            ? hit.applyMatrix4(surface.matrixWorld).distanceTo(eye)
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
        state.frameCounter = (state.frameCounter || 0) + 1;
        const step = Math.min(1, (delta || 16) / 180);
        const sec = (time || 0) * 0.001;
        for (const owner of state.all) {
          const uniforms = owner._mirrorMesh.material.uniforms;
          if (uniforms.uTime) uniforms.uTime.value = sec;
          const mix = uniforms.uLiveMix;
          if (owner._live) {
            owner._lastLiveTime = time;
            mix.value = Math.min(1, mix.value + step);
          } else {
            owner._renderTarget = null;
            uniforms.tDiffuse.value = null;
            mix.value = 0;
          }
        }
        const warmedRecently = state.frameCounter - (state.lastGpuWarmFrame || -10) <= 1;
        if (capture && !first && !warmedRecently && state.frameCounter - (state.lastBackdropFrame || -10) >= 2) {
          state.lastBackdropFrame = state.frameCounter;
          captureBackdrop(capture);
        } else if (!first && !warmedRecently && state.liveTargets.length < Math.min(4, budget.maxLiveTotal || 1)) {
          const drawSz = scene.renderer.getDrawingBufferSize(new THREE.Vector2());
          const side = Math.max(256, Math.min(budget.maxResolution || 1024, 1024));
          if (drawSz.x > 0 && drawSz.y > 0) {
            const ratio = Math.min(1, side / Math.max(drawSz.x, drawSz.y));
            const pw = Math.max(1, Math.round(drawSz.x * ratio));
            const ph = Math.max(1, Math.round(drawSz.y * ratio));
            acquireLiveTarget(state, state.liveTargets.length, pw, ph);
          }
        }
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
        if (!this._live || mirrorRenderingActive || !this._mirrorMesh || !this._mirrorState) {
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

        this._textureMatrix.set(0.5, 0.0, 0.0, 0.5, 0.0, 0.5, 0.0, 0.5, 0.0, 0.0, 0.5, 0.5, 0.0, 0.0, 0.0, 1.0);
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
        const target = acquireLiveTarget(this._mirrorState, this._liveRank || 0, width, height);
        this._renderTarget = target;
        if (!cropToGlass(this, vCam, target)) {
          this._mirrorMesh.material.uniforms.tDiffuse.value = null;
          this._mirrorMesh.material.uniforms.uLiveMix.value = 0;
          return;
        }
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
          const x = (width * corner.x) / corner.w;
          const y = (height * corner.y) / corner.w;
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
          width / w,
          0,
          0,
          (width - right - left) / w,
          0,
          height / h,
          0,
          (height - top - bottom) / h,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1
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
          liveStands,
          liveMirrors,
          liveTotal: liveStands + liveMirrors,
          lastTargetWidth: primary?.width || 0,
          lastTargetHeight: primary?.height || 0,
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

      function collectObjectTextures(object3D) {
        const found = [];
        const seen = new Set();
        const addTex = function (t) {
          if (t && t.isTexture && !seen.has(t)) {
            seen.add(t);
            found.push(t);
          }
        };
        object3D.traverse(function (obj) {
          if (!obj || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (let i = 0; i < mats.length; i++) {
            const m = mats[i];
            if (!m) continue;
            addTex(m.map);
            addTex(m.normalMap);
            addTex(m.roughnessMap);
            addTex(m.metalnessMap);
            addTex(m.emissiveMap);
            addTex(m.aoMap);
            addTex(m.alphaMap);
            addTex(m.bumpMap);
            if (m.uniforms) {
              const keys = Object.keys(m.uniforms);
              for (let k = 0; k < keys.length; k++) {
                const u = m.uniforms[keys[k]];
                if (u && u.value) addTex(u.value);
              }
            }
          }
        });
        return found;
      }

      function warmObjectTextures(renderer, object3D, budgetMs) {
        if (!renderer || typeof renderer.initTexture !== 'function' || !object3D) {
          return Promise.resolve();
        }
        const list = collectObjectTextures(object3D);
        if (list.length === 0) return Promise.resolve();
        const limitMs = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : 4.0;
        return new Promise(function (resolve) {
          let idx = 0;
          const step = function () {
            const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
            let uploaded = 0;
            while (idx < list.length) {
              try {
                renderer.initTexture(list[idx]);
              } catch (_err) {}
              idx++;
              uploaded++;
              const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
              if (elapsed >= limitMs || uploaded >= 6) break;
            }
            if (idx >= list.length) {
              resolve();
              return;
            }
            if (typeof requestAnimationFrame === 'function') {
              requestAnimationFrame(step);
            } else {
              setTimeout(step, 0);
            }
          };
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(step);
          } else {
            step();
          }
        });
      }

      function withSoftTimeout(promise, ms) {
        if (!promise || typeof promise.then !== 'function') return Promise.resolve();
        return new Promise(function (resolve) {
          let settled = false;
          const done = function () {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(done, ms);
          promise.then(done, done);
        });
      }

      function enqueueMirrorGpuWarm(state, taskFn) {
        const prev = state.gpuWarmTail || Promise.resolve();
        const next = prev.then(taskFn, taskFn);
        state.gpuWarmTail = next.catch(function () {});
        return next;
      }

      function warmObjectGpuDrawIncremental(sceneEl, object3D, state) {
        const renderer = sceneEl && sceneEl.renderer;
        const rootScene = sceneEl && sceneEl.object3D;
        if (!renderer || !rootScene || !object3D || !state || !state.warmTarget || !state.warmCam) {
          return Promise.resolve();
        }
        const meshes = [];
        object3D.traverse(function (o) {
          if (o.isMesh && o.visible) meshes.push(o);
        });
        if (meshes.length === 0) return Promise.resolve();

        let idx = 0;
        const stepFrame = function () {
          if (!sceneEl.isConnected || idx >= meshes.length) return Promise.resolve();
          const ancestors = new Set();
          const restoredVis = [];
          let cur = object3D;
          while (cur) {
            ancestors.add(cur);
            if (!cur.visible) {
              restoredVis.push([cur, false]);
              cur.visible = true;
            }
            cur = cur.parent;
          }
          const hiddenSiblings = [];
          for (let i = 0; i < rootScene.children.length; i++) {
            const ch = rootScene.children[i];
            if (!ch || !ch.visible || ancestors.has(ch) || ch.isLight) continue;
            let hasLight = false;
            ch.traverse(function (n) {
              if (n.isLight) hasLight = true;
            });
            if (hasLight) continue;
            hiddenSiblings.push(ch);
            ch.visible = false;
          }
          const savedMeshVis = new Array(meshes.length);
          for (let m = 0; m < meshes.length; m++) {
            savedMeshVis[m] = meshes[m].visible;
            meshes[m].visible = false;
          }
          const prevTarget = renderer.getRenderTarget();
          const prevXr = renderer.xr ? renderer.xr.enabled : false;
          const prevShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : false;
          const prevAutoClear = renderer.autoClear;
          const savedVp = new THREE.Vector4();
          renderer.getCurrentViewport(savedVp);
          const gfxCtrl =
            typeof window !== 'undefined' &&
            window.AWorldsGraphics &&
            typeof window.AWorldsGraphics.getController === 'function'
              ? window.AWorldsGraphics.getController(sceneEl)
              : null;
          setMirrorRendering(true);
          if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
            gfxCtrl.setParallaxSuspended(true);
          }
          const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
          let elapsed = 0;
          try {
            object3D.updateMatrixWorld(true);
            const pos = new THREE.Vector3();
            object3D.getWorldPosition(pos);
            const wCam = state.warmCam;
            wCam.position.set(pos.x, pos.y + 1.0, pos.z + 2.5);
            wCam.lookAt(pos.x, pos.y + 1.0, pos.z);
            wCam.layers.enable(0);
            wCam.layers.enable(THIRD_PERSON_LAYER_DEFAULT);
            wCam.updateMatrixWorld(true);
            if (renderer.xr) renderer.xr.enabled = false;
            if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
            renderer.autoClear = true;
            renderer.setRenderTarget(state.warmTarget);
            while (idx < meshes.length) {
              const mesh = meshes[idx++];
              const prevFc = mesh.frustumCulled;
              mesh.visible = true;
              mesh.frustumCulled = false;
              renderer.render(rootScene, wCam);
              mesh.visible = false;
              mesh.frustumCulled = prevFc;
              elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tStart;
              if (elapsed >= 3.5) break;
            }
            state.lastGpuWarmFrame = state.frameCounter || 0;
          } catch (_err) {
            idx = meshes.length;
          } finally {
            if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
              gfxCtrl.setParallaxSuspended(false);
            }
            setMirrorRendering(false);
            for (let m = 0; m < meshes.length; m++) meshes[m].visible = savedMeshVis[m];
            for (let i = 0; i < hiddenSiblings.length; i++) hiddenSiblings[i].visible = true;
            for (let i = restoredVis.length - 1; i >= 0; i--) restoredVis[i][0].visible = restoredVis[i][1];
            renderer.autoClear = prevAutoClear;
            if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAuto;
            if (renderer.xr) renderer.xr.enabled = prevXr;
            renderer.setRenderTarget(prevTarget);
            renderer.state.viewport(savedVp);
          }
          if (idx >= meshes.length) return Promise.resolve();
          if (elapsed > 14) {
            return nextAnimationFrame().then(nextAnimationFrame).then(stepFrame);
          }
          return nextAnimationFrame().then(stepFrame);
        };

        return nextAnimationFrame().then(stepFrame);
      }

      function compileForMirror(sceneEl, object3D, opts) {
        const renderer = sceneEl && sceneEl.renderer;
        const camera = sceneEl && sceneEl.camera;
        if (!sceneEl || !renderer || !camera || !object3D) {
          return Promise.resolve();
        }
        let state = mirrorScenes.get(sceneEl);
        if (!state) {
          state = createMirrorScene(sceneEl);
          mirrorScenes.set(sceneEl, state);
        }
        const skipTextures = Boolean(opts && opts.skipTextures);
        const texPromise = skipTextures ? Promise.resolve() : warmObjectTextures(renderer, object3D, 4.0);

        return texPromise.then(function () {
          if (!sceneEl.isConnected) return;
          return enqueueMirrorGpuWarm(state, function () {
            if (!sceneEl.isConnected) return;
            const hasParallel = Boolean(
              typeof renderer.compileAsync === 'function' &&
              renderer.extensions &&
              renderer.extensions.has('KHR_parallel_shader_compile')
            );
            let compilePromise = Promise.resolve();
            if (hasParallel) {
              const restoredVis = [];
              let cur = object3D;
              while (cur) {
                if (!cur.visible) {
                  restoredVis.push([cur, false]);
                  cur.visible = true;
                }
                cur = cur.parent;
              }
              const prevTarget = renderer.getRenderTarget();
              const prevXr = renderer.xr ? renderer.xr.enabled : false;
              const prevShadowAuto = renderer.shadowMap ? renderer.shadowMap.autoUpdate : false;
              const prevLayers = state.warmCam.layers.mask;
              const gfxCtrl =
                typeof window !== 'undefined' &&
                window.AWorldsGraphics &&
                typeof window.AWorldsGraphics.getController === 'function'
                  ? window.AWorldsGraphics.getController(sceneEl)
                  : null;
              setMirrorRendering(true);
              try {
                if (renderer.xr) renderer.xr.enabled = false;
                if (renderer.shadowMap) renderer.shadowMap.autoUpdate = false;
                state.warmCam.layers.enable(0);
                state.warmCam.layers.enable(THIRD_PERSON_LAYER_DEFAULT);
                if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
                  gfxCtrl.setParallaxSuspended(true);
                }
                renderer.setRenderTarget(state.warmTarget);
                compilePromise = renderer.compileAsync(object3D, state.warmCam, sceneEl.object3D);
              } catch (_err) {
                compilePromise = Promise.resolve();
              } finally {
                if (gfxCtrl && typeof gfxCtrl.setParallaxSuspended === 'function') {
                  gfxCtrl.setParallaxSuspended(false);
                }
                setMirrorRendering(false);
                state.warmCam.layers.mask = prevLayers;
                if (renderer.shadowMap) renderer.shadowMap.autoUpdate = prevShadowAuto;
                if (renderer.xr) renderer.xr.enabled = prevXr;
                renderer.setRenderTarget(prevTarget);
                for (let i = restoredVis.length - 1; i >= 0; i--) restoredVis[i][0].visible = restoredVis[i][1];
              }
            }
            const safeCompile = hasParallel ? withSoftTimeout(compilePromise, 10000) : compilePromise;
            return safeCompile.then(function () {
              if (!sceneEl.isConnected) return;
              return warmObjectGpuDrawIncremental(sceneEl, object3D, state);
            });
          });
        });
      }

      Object.assign(mirrors, {
        initMirror,
        createMirrorMaterial,
        disposeMirror,
        tickMirrors,
        renderReflection,
        recaptureBackdrop,
        setBudget,
        getStats,
        recaptureAll,
        compileForMirror,
        mergeStaticBoxGeometries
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
            const frameParts = [{ geometry: new THREE.PlaneGeometry(w, h), rotY: Math.PI, pos: [0, 0, -0.006] }];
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
      EXPRESSION_PRESETS,
      parseHumanoidFromGltfJson,
      parseNodeConstraintsFromGltfJson,
      parseSpringBonesFromGltfJson,
      parseMToonFromGltfJson,
      parseExpressionsFromGltfJson,
      parseLookAtFromGltfJson,
      inspectGltfCompressionExtensions,
      discoverAvatarToggles,
      validateHumanoidRig,
      detectFacingYaw,
      computeAutoScale,
      FBT_ROLES,
      evaluateGaitPhase,
      solveTwoBoneIK,
      computeNaturalElbowPole,
      computeNaturalKneePole,
      computeBodyYaw,
      wrapAngle,
      classifyHeadTriangles,
      buildRobotRig,
      mirrors,
      springBones,
      mtoon,
      getCachedBuffer: getCachedAvatarBuffer,
      setCachedBuffer: setCachedAvatarBuffer,
      isMirrorRendering,
      setMirrorRendering,
      registerComponents
    };
  }
);
