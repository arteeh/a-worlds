/* global AFRAME, THREE */
/**
 * A-Worlds Phase 1 · Standalone Avatar & Mirror Library
 *
 * Classic browser script for A-Frame 1.8.0 (zero external or vendor dependencies).
 * Registers:
 *   - `aw-avatar` on `#rig` (local humanoid GLB / VRM 0.x / VRM 1.0 + procedural robot fallback)
 *   - `aw-mirror` on any positioned `<a-entity>` (stereo-safe planar mirror showing full avatar)
 *
 * Makes no presence, networking, or identity requests.
 */
(function (root, factory) {
  'use strict';
  var api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : (typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null)
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (AFRAME, THREE_GLOBAL) {
  'use strict';

  var THIRD_PERSON_LAYER_DEFAULT = 10;
  var FIRST_PERSON_ONLY_LAYER_DEFAULT = 11;

  // Canonical humanoid bone names (VRM 1.0 / 0.x camelCase)
  var CANONICAL_BONES = [
    'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
    'leftEye', 'rightEye',
    'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
    'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes',
    'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
    'leftMiddleProximal', 'rightMiddleProximal',
    'leftIndexProximal', 'rightIndexProximal'
  ];

  // Exact normalized token -> canonical bone name (for center bones and explicit aliases)
  var CENTER_BONE_ALIASES = {
    hips: 'hips',
    hip: 'hips',
    pelvis: 'hips',
    roothips: 'hips',
    spine: 'spine',
    spine0: 'spine',
    spine1: 'spine',
    lowerback: 'spine',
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

  // Normalized limb tokens (after stripping side indicator) -> canonical suffix
  var LIMB_BONE_ALIASES = {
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
    middleproximal: 'MiddleProximal',
    middle1: 'MiddleProximal',
    handmiddle1: 'MiddleProximal',
    indexproximal: 'IndexProximal',
    index1: 'IndexProximal',
    handindex1: 'IndexProximal'
  };

  /**
   * Normalize a raw glTF / Blender / Mixamo / VRoid / Unity bone name
   * into a canonical VRM humanoid bone key, or null if unrecognized.
   */
  function matchBoneAlias(rawName) {
    if (!rawName || typeof rawName !== 'string') return null;

    // Fast path: exact canonical match
    if (CANONICAL_BONES.indexOf(rawName) !== -1) return rawName;

    var s = rawName.trim();
    // Strip common rig prefixes
    s = s.replace(/^(mixamorig\d*[:_]?|j_bip_|bip\d+_|valvebiped_|cc_base_|def[-_.]|org[-_.]|mch[-_.]|armature[:_.]?|skeleton[:_.]?|character\d*[:_.]?|chr_)/i, '');
    // Strip VRoid center marker `C_`
    s = s.replace(/^c_/i, '');

    // Detect side (left / right) from prefixes, suffixes, or camelCase
    var side = null;
    var rest = s;

    // Check explicit prefix tokens: Left / Right / L_ / R_ / l. / r.
    var preMatch = rest.match(/^(left|right)[\s_.\-:]*(.+)$/i);
    if (preMatch) {
      side = preMatch[1].toLowerCase();
      rest = preMatch[2];
    } else {
      var shortPre = rest.match(/^([lr])[\s_.\-:]+(.+)$/i);
      if (shortPre) {
        side = shortPre[1].toLowerCase() === 'l' ? 'left' : 'right';
        rest = shortPre[2];
      } else {
        // Check suffix tokens: _L, .R, -left, _right, .l.001
        var sufMatch = rest.match(/^(.+?)[\s_.\-:]+(left|right|[lr])(?:\.\d+)?$/i);
        if (sufMatch) {
          var tok = sufMatch[2].toLowerCase();
          side = (tok === 'l' || tok === 'left') ? 'left' : 'right';
          rest = sufMatch[1];
        } else {
          // Check trailing Left/Right camelCase like UpperArmLeft
          var camelSuf = rest.match(/^(.+?)(Left|Right)$/);
          if (camelSuf) {
            side = camelSuf[2].toLowerCase();
            rest = camelSuf[1];
          }
        }
      }
    }

    // Remove Blender duplicate suffix (.001) and non-alphanumeric separators
    var cleaned = rest.replace(/\.\d+$/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (!cleaned) return null;

    // Skip end-effector / nub / twist helper bones that would collide
    if (/(end|nub|twist|roll|helper|ik|target|pole|ctrl)$/.test(cleaned)) {
      return null;
    }

    if (side) {
      var limbSuffix = LIMB_BONE_ALIASES[cleaned];
      if (limbSuffix) return side + limbSuffix;
      // Handle e.g. `handmiddleproximal` -> `MiddleProximal`
      if (cleaned.indexOf('hand') === 0) {
        var sub = LIMB_BONE_ALIASES[cleaned.slice(4)];
        if (sub) return side + sub;
      }
      return null;
    }

    // Center bones
    if (CENTER_BONE_ALIASES[cleaned]) {
      return CENTER_BONE_ALIASES[cleaned];
    }

    // Fallback: concatenated side without separator (e.g. "leftupperarm")
    if (cleaned.indexOf('left') === 0) {
      var lSub = LIMB_BONE_ALIASES[cleaned.slice(4)];
      if (lSub) return 'left' + lSub;
    } else if (cleaned.indexOf('right') === 0) {
      var rSub = LIMB_BONE_ALIASES[cleaned.slice(5)];
      if (rSub) return 'right' + rSub;
    }

    return null;
  }

  /**
   * Parse humanoid mapping, VRM version, and first-person metadata directly from glTF parser JSON.
   * Supports VRM 1.0 (`VRMC_vrm`), VRM 0.x (`VRM`), and plain glTF/GLB humanoids.
   */
  function parseHumanoidFromGltfJson(json) {
    if (!json || typeof json !== 'object') {
      return { format: 'unknown', boneNodeIndices: {}, firstPerson: null, meta: null };
    }

    var exts = json.extensions || {};
    var boneNodeIndices = {};
    var firstPerson = null;
    var meta = null;
    var format = 'gltf';

    // 1. VRM 1.0 (VRMC_vrm)
    if (exts.VRMC_vrm && exts.VRMC_vrm.humanoid && exts.VRMC_vrm.humanoid.humanBones) {
      format = 'vrm1';
      var vrm1 = exts.VRMC_vrm;
      meta = vrm1.meta || null;
      var hb1 = vrm1.humanoid.humanBones;
      var keys1 = Object.keys(hb1);
      for (var i = 0; i < keys1.length; i++) {
        var k = keys1[i];
        var entry = hb1[k];
        if (entry && typeof entry.node === 'number') {
          boneNodeIndices[k] = entry.node;
        }
      }
      var fp1 = vrm1.firstPerson || {};
      var lookAt1 = vrm1.lookAt || {};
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
      return { format: format, boneNodeIndices: boneNodeIndices, firstPerson: firstPerson, meta: meta };
    }

    // 2. VRM 0.x (VRM)
    if (exts.VRM && exts.VRM.humanoid && Array.isArray(exts.VRM.humanoid.humanBones)) {
      format = 'vrm0';
      var vrm0 = exts.VRM;
      meta = vrm0.meta || null;
      var hb0 = vrm0.humanoid.humanBones;
      for (var j = 0; j < hb0.length; j++) {
        var b0 = hb0[j];
        if (b0 && b0.bone && typeof b0.node === 'number') {
          boneNodeIndices[b0.bone] = b0.node;
        }
      }
      var fp0 = vrm0.firstPerson || {};
      var off0 = fp0.firstPersonBoneOffset || null;
      firstPerson = {
        boneNode: typeof fp0.firstPersonBone === 'number' ? fp0.firstPersonBone : null,
        eyeOffset: off0 ? { x: Number(off0.x) || 0, y: Number(off0.y) || 0, z: Number(off0.z) || 0 } : null,
        meshAnnotations: Array.isArray(fp0.meshAnnotations)
          ? fp0.meshAnnotations.map(function (a) {
            return { mesh: a.mesh, type: String(a.firstPersonFlag || 'auto').toLowerCase() };
          })
          : []
      };
      return { format: format, boneNodeIndices: boneNodeIndices, firstPerson: firstPerson, meta: meta };
    }

    // 3. Plain glTF / GLB: prioritize skin joint nodes first, then all nodes
    var nodes = Array.isArray(json.nodes) ? json.nodes : [];
    var skinJointSet = {};
    var skinJointOrder = [];
    if (Array.isArray(json.skins)) {
      for (var s = 0; s < json.skins.length; s++) {
        var joints = json.skins[s] && json.skins[s].joints;
        if (Array.isArray(joints)) {
          for (var sj = 0; sj < joints.length; sj++) {
            var idx = joints[sj];
            if (!skinJointSet[idx]) {
              skinJointSet[idx] = true;
              skinJointOrder.push(idx);
            }
          }
        }
      }
    }

    // Pass A: skin joints
    for (var p = 0; p < skinJointOrder.length; p++) {
      var jIdx = skinJointOrder[p];
      var jNode = nodes[jIdx];
      if (!jNode || !jNode.name) continue;
      var matched = matchBoneAlias(jNode.name);
      if (matched && boneNodeIndices[matched] === undefined) {
        boneNodeIndices[matched] = jIdx;
      }
    }

    // Pass B: remaining nodes (for unskinned hierarchical rigs)
    for (var n = 0; n < nodes.length; n++) {
      if (skinJointSet[n]) continue;
      var node = nodes[n];
      if (!node || !node.name) continue;
      var m = matchBoneAlias(node.name);
      if (m && boneNodeIndices[m] === undefined) {
        boneNodeIndices[m] = n;
      }
    }

    return { format: format, boneNodeIndices: boneNodeIndices, firstPerson: null, meta: null };
  }


  /**
   * Parse VRM 1.0 VRMC_node_constraint definitions (aim, roll, rotation) from glTF JSON.
   */
  function parseNodeConstraintsFromGltfJson(json) {
    var list = [];
    if (!json || !Array.isArray(json.nodes)) return list;
    for (var i = 0; i < json.nodes.length; i++) {
      var n = json.nodes[i];
      var ext = n && n.extensions && n.extensions.VRMC_node_constraint;
      if (!ext || !ext.constraint) continue;
      var c = ext.constraint;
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
    var runtime = [];
    if (!Array.isArray(rawList) || !nodeMap) return runtime;
    for (var i = 0; i < rawList.length; i++) {
      var def = rawList[i];
      var dst = nodeMap[def.dstNode];
      var src = nodeMap[def.srcNode];
      if (!dst || !src) continue;
      runtime.push({
        dst: dst,
        src: src,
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
    var tmpSrcPos = new THREE.Vector3();
    var tmpDstPos = new THREE.Vector3();
    var tmpFrom = new THREE.Vector3();
    var tmpTo = new THREE.Vector3();
    var tmpDelta = new THREE.Quaternion();
    var tmpTwist = new THREE.Quaternion();
    var tmpTarget = new THREE.Quaternion();
    var ident = new THREE.Quaternion();

    for (var i = 0; i < constraints.length; i++) {
      var c = constraints[i];
      var dst = c.dst;
      var src = c.src;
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
        // Delta source rotation in source rest space, projected onto rollAxis (twist extraction)
        tmpDelta.copy(c.invSrcRestQuat).multiply(src.quaternion);
        var proj = tmpDelta.x * c.axis.x + tmpDelta.y * c.axis.y + tmpDelta.z * c.axis.z;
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

  /**
   * Check whether a resolved bone map represents a usable humanoid avatar.
   */
  function validateHumanoidRig(boneMap) {
    if (!boneMap || typeof boneMap !== 'object') {
      return { valid: false, missing: ['hips', 'head'], score: 0 };
    }
    var required = ['hips', 'head'];
    var missing = [];
    for (var i = 0; i < required.length; i++) {
      if (boneMap[required[i]] === undefined || boneMap[required[i]] === null) missing.push(required[i]);
    }
    var core = [
      'hips', 'spine', 'head',
      'leftUpperArm', 'leftLowerArm', 'leftHand',
      'rightUpperArm', 'rightLowerArm', 'rightHand',
      'leftUpperLeg', 'leftLowerLeg', 'rightUpperLeg', 'rightLowerLeg'
    ];
    var score = 0;
    var has = function (k) { return boneMap[k] !== undefined && boneMap[k] !== null; };
    for (var j = 0; j < core.length; j++) {
      if (has(core[j])) score++;
    }
    // Must have hips + head and at least one pair of limbs or spine to avoid false positives on props
    var hasArms = has('leftUpperArm') && has('rightUpperArm');
    var hasLegs = has('leftUpperLeg') && has('rightUpperLeg');
    var valid = missing.length === 0 && (hasArms || hasLegs || has('spine'));
    return { valid: valid, missing: missing, score: score };
  }

  /**
   * Detect the Y-axis rotation (radians) required to make a model face `-Z` (A-Frame forward).
   * Uses `(left - right) x up` in bind pose so plain GLB, VRM 1.0 (+Z), and VRM 0.x (-Z) all work automatically.
   */
  function detectFacingYaw(leftPos, rightPos, headPos, hipsPos, formatHint) {
    if (leftPos && rightPos) {
      var lx = leftPos.x - rightPos.x;
      var ly = leftPos.y - rightPos.y;
      var lz = leftPos.z - rightPos.z;
      var upx = 0, upy = 1, upz = 0;
      if (headPos && hipsPos) {
        var ux = headPos.x - hipsPos.x;
        var uy = headPos.y - hipsPos.y;
        var uz = headPos.z - hipsPos.z;
        var ulen = Math.hypot(ux, uy, uz);
        if (ulen > 1e-4) {
          upx = ux / ulen;
          upy = uy / ulen;
          upz = uz / ulen;
        }
      }
      // forward = (left - right) x up
      var fx = ly * upz - lz * upy;
      var fz = lx * upy - ly * upx;
      var flen = Math.hypot(fx, fz);
      if (flen > 1e-4) {
        fx /= flen;
        fz /= flen;
        // Current facing angle relative to -Z:
        // If facing (0, 0, -1), yawOffset = 0. If facing (0, 0, +1), yawOffset = PI.
        // Rotating (fx, fz) around Y by theta gives (fx*cos + fz*sin, -fx*sin + fz*cos) = (0, -1)
        // => atan2(fx, -fz) gives current yaw from -Z, so rotate by -atan2(fx, -fz) (Wait: check sign!)
        // Let's verify: (fx=0, fz=+1) -> atan2(0, -1) = PI -> rotate by PI => (0, -1).
        // (fx=+1, fz=0) -> needs +PI/2 around Y: (1*0 + 0*1, -1*1 + 0*0) = (0, -1)!
        // atan2(fx, -fz) for (1, 0) is +PI/2!
        var angle = Math.atan2(fx, -fz);
        // Snap nearly axis-aligned models to exact multiples of PI/2 for crisp rest math
        var snapped = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(angle - snapped) < 0.15) return snapped;
        return angle;
      }
    }
    if (formatHint === 'vrm0') return 0;
    return Math.PI;
  }

  /**
   * Compute safe uniform scale factor matching avatar eye height to target eye height.
   */
  function computeAutoScale(avatarEyeHeight, targetEyeHeight, minScale, maxScale) {
    var lo = typeof minScale === 'number' ? minScale : 0.5;
    var hi = typeof maxScale === 'number' ? maxScale : 2.2;
    if (!(avatarEyeHeight > 0.2) || !(targetEyeHeight > 0.2)) return 1;
    var s = targetEyeHeight / avatarEyeHeight;
    if (s < lo) return lo;
    if (s > hi) return hi;
    return s;
  }

  /**
   * Analytical 2-bone IK solver (pure math, works on plain {x,y,z} objects or THREE.Vector3).
   * Solves exact elbow/knee joint position given root, target, pole direction hint, and limb segment lengths.
   */
  function solveTwoBoneIK(rootPos, targetPos, poleHint, len1, len2, outElbow) {
    var dx = targetPos.x - rootPos.x;
    var dy = targetPos.y - rootPos.y;
    var dz = targetPos.z - rootPos.z;
    var rawDist = Math.hypot(dx, dy, dz);

    var l1 = Math.max(1e-4, len1);
    var l2 = Math.max(1e-4, len2);
    var minDist = Math.max(0.01, Math.abs(l1 - l2) + 0.002);
    var maxDist = (l1 + l2) * 0.999;

    var dirX, dirY, dirZ;
    if (rawDist < 1e-6) {
      dirX = 0;
      dirY = -1;
      dirZ = 0;
    } else {
      dirX = dx / rawDist;
      dirY = dy / rawDist;
      dirZ = dz / rawDist;
    }

    var d = Math.min(Math.max(rawDist, minDist), maxDist);
    // Law of cosines: distance along root->target to elbow projection
    var cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
    cosA = Math.min(1, Math.max(-1, cosA));
    var along = l1 * cosA;
    var perp = Math.sqrt(Math.max(0, l1 * l1 - along * along));

    // Orthogonalize poleHint against dir
    var px = poleHint ? poleHint.x : 0;
    var py = poleHint ? poleHint.y : 0;
    var pz = poleHint ? poleHint.z : 1;
    var dot = px * dirX + py * dirY + pz * dirZ;
    var bx = px - dot * dirX;
    var by = py - dot * dirY;
    var bz = pz - dot * dirZ;
    var bLen = Math.hypot(bx, by, bz);

    if (bLen < 1e-5) {
      // Fallback perpendicular axis
      var ax = Math.abs(dirY) < 0.9 ? 0 : 1;
      var ay = Math.abs(dirY) < 0.9 ? 1 : 0;
      var az = 0;
      bx = ay * dirZ - az * dirY;
      by = az * dirX - ax * dirZ;
      bz = ax * dirY - ay * dirX;
      bLen = Math.hypot(bx, by, bz) || 1;
    }
    bx /= bLen;
    by /= bLen;
    bz /= bLen;

    var ex = rootPos.x + dirX * along + bx * perp;
    var ey = rootPos.y + dirY * along + by * perp;
    var ez = rootPos.z + dirZ * along + bz * perp;

    var elbow = outElbow || { x: 0, y: 0, z: 0 };
    elbow.x = ex;
    elbow.y = ey;
    elbow.z = ez;

    var end = {
      x: rootPos.x + dirX * d,
      y: rootPos.y + dirY * d,
      z: rootPos.z + dirZ * d
    };

    var cosKnee = (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2);
    cosKnee = Math.min(1, Math.max(-1, cosKnee));

    return {
      elbow: elbow,
      end: end,
      reachRatio: rawDist / (l1 + l2),
      bendAngle: Math.PI - Math.acos(cosKnee)
    };
  }

  /**
   * Compute an anatomically grounded elbow pole direction for left or right arm.
   * `side`: -1 for left arm (towards -X when facing -Z), +1 for right arm (+X when facing -Z).
   */
  function computeNaturalElbowPole(side, shoulderPos, handPos, forward, right, up) {
    var relX = handPos.x - shoulderPos.x;
    var relY = handPos.y - shoulderPos.y;
    var relZ = handPos.z - shoulderPos.z;

    // Height & forward projection relative to shoulder
    var heightNorm = Math.max(-1, Math.min(1, relY / 0.45));
    var fwdProj = relX * forward.x + relY * forward.y + relZ * forward.z;
    var crossProj = (relX * right.x + relY * right.y + relZ * right.z) * side;

    // Outward, slightly backward, and downward (shifting slightly forward when reaching behind)
    var outWeight = 0.65 + (heightNorm > 0 ? heightNorm * 0.25 : 0) + (crossProj < 0 ? Math.min(0.4, -crossProj) : 0);
    var backWeight = 0.55 + Math.max(0, fwdProj * 0.4);
    var downWeight = 0.65 - Math.max(0, heightNorm * 0.35);

    var px = side * right.x * outWeight - forward.x * backWeight - up.x * downWeight;
    var py = side * right.y * outWeight - forward.y * backWeight - up.y * downWeight;
    var pz = side * right.z * outWeight - forward.z * backWeight - up.z * downWeight;
    var len = Math.hypot(px, py, pz) || 1;
    return { x: px / len, y: py / len, z: pz / len };
  }

  /**
   * Wrap angle difference into [-PI, PI].
   */
  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /**
   * Update body yaw smoothly from head yaw with an ergonomic neck deadzone.
   */
  function computeBodyYaw(headYaw, currentBodyYaw, maxNeckYaw, dt, followSpeed, isMoving) {
    var diff = wrapAngle(headYaw - currentBodyYaw);
    var deadzone = isMoving ? Math.min(maxNeckYaw * 0.25, 0.15) : maxNeckYaw;
    var excess = 0;
    if (diff > deadzone) excess = diff - deadzone;
    else if (diff < -deadzone) excess = diff + deadzone;
    else if (isMoving) excess = diff * 0.6;

    var rate = Math.max(0.1, followSpeed || 7);
    var alpha = 1 - Math.exp(-rate * Math.max(0, dt || 0.016));
    return wrapAngle(currentBodyYaw + excess * alpha);
  }

  /**
   * Split a skinned mesh triangle list into head triangles (hidden in first-person, shown in mirror)
   * and body triangles (shown in both first-person and mirror).
   */
  function classifyHeadTriangles(indices, skinIndexArray, skinWeightArray, headJointSet, weightThreshold) {
    var thresh = typeof weightThreshold === 'number' ? weightThreshold : 0.05;
    var headIndices = [];
    var bodyIndices = [];
    var triCount = Math.floor(indices.length / 3);

    for (var t = 0; t < triCount; t++) {
      var i0 = indices[t * 3];
      var i1 = indices[t * 3 + 1];
      var i2 = indices[t * 3 + 2];
      var isHead = false;
      var verts = [i0, i1, i2];
      for (var c = 0; c < 3 && !isHead; c++) {
        var base = verts[c] * 4;
        for (var k = 0; k < 4; k++) {
          var jIdx = skinIndexArray[base + k];
          var w = skinWeightArray[base + k];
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

    return { headIndices: headIndices, bodyIndices: bodyIndices };
  }

  // ============================================================================
  // Three.js Helpers (used when AFRAME / THREE are present)
  // ============================================================================

  function disposeObject3D(root) {
    if (!root) return;
    var geometries = new Set();
    var materials = new Set();
    var textures = new Set();

    root.traverse(function (obj) {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        var mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (var i = 0; i < mats.length; i++) {
          var m = mats[i];
          if (!m) continue;
          materials.add(m);
          var keys = Object.keys(m);
          for (var k = 0; k < keys.length; k++) {
            var val = m[keys[k]];
            if (val && val.isTexture) textures.add(val);
          }
        }
      }
    });

    textures.forEach(function (tex) { if (tex.dispose) tex.dispose(); });
    materials.forEach(function (mat) { if (mat.dispose) mat.dispose(); });
    geometries.forEach(function (geo) { if (geo.dispose) geo.dispose(); });
  }

  /**
   * Build a clean, stylized, articulated fallback robot humanoid matching the exact same bone API.
   * Facing -Z, feet on y = 0, eye height ~1.55m.
   */
  function buildRobotRig(THREE, thirdPersonLayer) {
    var root = new THREE.Group();
    root.name = 'AWRobotAvatar';

    var chassisMat = new THREE.MeshStandardMaterial({
      color: 0x263448,
      roughness: 0.42,
      metalness: 0.38
    });
    var trimMat = new THREE.MeshStandardMaterial({
      color: 0x162030,
      roughness: 0.55,
      metalness: 0.5
    });
    var accentMat = new THREE.MeshStandardMaterial({
      color: 0x7cffd5,
      emissive: 0x4de6b8,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.1
    });

    function mkBone(name, parent, x, y, z) {
      var b = new THREE.Bone();
      b.name = name;
      b.position.set(x, y, z);
      parent.add(b);
      return b;
    }

    function mkMesh(geo, mat, parent, x, y, z, layer) {
      var m = new THREE.Mesh(geo, mat);
      m.position.set(x || 0, y || 0, z || 0);
      m.castShadow = true;
      m.receiveShadow = true;
      if (typeof layer === 'number') m.layers.set(layer);
      parent.add(m);
      return m;
    }

    var bones = {};
    bones.hips = mkBone('hips', root, 0, 0.92, 0);
    bones.spine = mkBone('spine', bones.hips, 0, 0.11, 0);
    bones.chest = mkBone('chest', bones.spine, 0, 0.16, 0);
    bones.neck = mkBone('neck', bones.chest, 0, 0.18, 0);
    bones.head = mkBone('head', bones.neck, 0, 0.09, 0);

    // Pelvis & torso meshes
    mkMesh(new THREE.BoxGeometry(0.24, 0.12, 0.16), trimMat, bones.hips, 0, 0, 0);
    mkMesh(new THREE.BoxGeometry(0.22, 0.16, 0.14), trimMat, bones.spine, 0, 0.07, 0);
    mkMesh(new THREE.BoxGeometry(0.32, 0.22, 0.18), chassisMat, bones.chest, 0, 0.08, 0);
    // Glowing chest core facing -Z
    mkMesh(new THREE.BoxGeometry(0.10, 0.04, 0.02), accentMat, bones.chest, 0, 0.11, -0.092);
    // Neck cylinder
    mkMesh(new THREE.CylinderGeometry(0.045, 0.055, 0.09, 12), trimMat, bones.neck, 0, 0.045, 0);

    // Head (placed on thirdPersonLayer so first-person never clips, mirror shows full head!)
    var headLayer = typeof thirdPersonLayer === 'number' ? thirdPersonLayer : THIRD_PERSON_LAYER_DEFAULT;
    mkMesh(new THREE.BoxGeometry(0.19, 0.21, 0.20), chassisMat, bones.head, 0, 0.095, 0, headLayer);
    // Visor facing -Z (eye height at y = 0.92+0.11+0.16+0.18+0.09+0.09 = 1.55m)
    mkMesh(new THREE.BoxGeometry(0.16, 0.055, 0.025), accentMat, bones.head, 0, 0.095, -0.098, headLayer);
    // Side ear pods
    mkMesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12), trimMat, bones.head, -0.105, 0.095, 0, headLayer).rotation.z = Math.PI / 2;
    mkMesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12), trimMat, bones.head, 0.105, 0.095, 0, headLayer).rotation.z = Math.PI / 2;

    // Arms (left is -X when facing -Z, right is +X when facing -Z)
    function buildArm(sideName, sign) {
      var sh = mkBone(sideName + 'Shoulder', bones.chest, sign * 0.12, 0.14, 0);
      var ua = mkBone(sideName + 'UpperArm', sh, sign * 0.09, -0.01, 0);
      var la = mkBone(sideName + 'LowerArm', ua, sign * 0.27, 0, 0);
      var hd = mkBone(sideName + 'Hand', la, sign * 0.25, 0, 0);
      var mid = mkBone(sideName + 'MiddleProximal', hd, sign * 0.09, 0, 0);
      bones[sideName + 'Shoulder'] = sh;
      bones[sideName + 'UpperArm'] = ua;
      bones[sideName + 'LowerArm'] = la;
      bones[sideName + 'Hand'] = hd;
      bones[sideName + 'MiddleProximal'] = mid;

      mkMesh(new THREE.SphereGeometry(0.052, 12, 10), trimMat, ua, 0, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.24, 0.075, 0.075), chassisMat, ua, sign * 0.135, 0, 0);
      mkMesh(new THREE.SphereGeometry(0.044, 12, 10), trimMat, la, 0, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.22, 0.065, 0.065), chassisMat, la, sign * 0.125, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.025, 0.072, 0.072), accentMat, la, sign * 0.21, 0, 0);
      // Hand palm + thumb indicator
      mkMesh(new THREE.BoxGeometry(0.10, 0.032, 0.078), chassisMat, hd, sign * 0.055, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.05, 0.024, 0.026), trimMat, hd, sign * 0.03, 0, -0.048);
    }
    buildArm('left', -1);
    buildArm('right', 1);

    // Legs
    function buildLeg(sideName, sign) {
      var ul = mkBone(sideName + 'UpperLeg', bones.hips, sign * 0.095, -0.02, 0);
      var ll = mkBone(sideName + 'LowerLeg', ul, 0, -0.42, 0);
      var ft = mkBone(sideName + 'Foot', ll, 0, -0.41, 0);
      var to = mkBone(sideName + 'Toes', ft, 0, -0.04, -0.10);
      bones[sideName + 'UpperLeg'] = ul;
      bones[sideName + 'LowerLeg'] = ll;
      bones[sideName + 'Foot'] = ft;
      bones[sideName + 'Toes'] = to;

      mkMesh(new THREE.SphereGeometry(0.055, 12, 10), trimMat, ul, 0, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.105, 0.39, 0.11), chassisMat, ul, 0, -0.21, 0);
      mkMesh(new THREE.SphereGeometry(0.048, 12, 10), trimMat, ll, 0, 0, 0);
      mkMesh(new THREE.BoxGeometry(0.092, 0.38, 0.098), chassisMat, ll, 0, -0.205, 0);
      // Foot resting cleanly on y = 0 (hips 0.92 - 0.02 - 0.42 - 0.41 = 0.07 -> box height 0.07 centered at -0.035)
      mkMesh(new THREE.BoxGeometry(0.10, 0.07, 0.21), trimMat, ft, 0, -0.035, -0.04);
    }
    buildLeg('left', -1);
    buildLeg('right', 1);

    return {
      scene: root,
      bones: bones,
      format: 'robot',
      firstPerson: {
        eyeOffset: { x: 0, y: 0.095, z: 0 },
        meshAnnotations: []
      }
    };
  }

  /**
   * Resolve glTF node indices from `parseHumanoidFromGltfJson` into live Three.js Object3D references.
   */
  function resolveHumanoidBones(THREE, gltf, parsed) {
    var bones = {};
    var nodeMap = {};
    var meshNodeMap = {};

    // Use GLTFLoader parser associations when available (exact node index match!)
    var associations = gltf && gltf.parser && gltf.parser.associations;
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

    var keys = Object.keys(parsed.boneNodeIndices || {});
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var idx = parsed.boneNodeIndices[k];
      if (nodeMap[idx]) {
        bones[k] = nodeMap[idx];
      }
    }

    // Fallback name matching directly on Three.js scene graph (covers edge cases & skeletons)
    var sceneRoot = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (sceneRoot) {
      var skeletonBones = [];
      sceneRoot.traverse(function (obj) {
        if (obj.isSkinnedMesh && obj.skeleton && obj.skeleton.bones) {
          for (var b = 0; b < obj.skeleton.bones.length; b++) {
            skeletonBones.push(obj.skeleton.bones[b]);
          }
        }
      });
      for (var sb = 0; sb < skeletonBones.length; sb++) {
        var bone = skeletonBones[sb];
        var m = matchBoneAlias(bone.name);
        if (m && !bones[m]) bones[m] = bone;
      }
      sceneRoot.traverse(function (obj) {
        if (!obj.name) return;
        var m2 = matchBoneAlias(obj.name);
        if (m2 && !bones[m2]) bones[m2] = obj;
      });
    }

    return { bones: bones, nodeMap: nodeMap, meshNodeMap: meshNodeMap };
  }

  /**
   * Configure first-person head hiding via Three.js layers (without breaking mirror reflections).
   * Splits mixed SkinnedMeshes (such as Eris `Body` or VRM `auto`) by head-bone skin weights so
   * torso/hands stay visible in first-person while head/hair/blindfold render only in the mirror.
   */
  function setupFirstPersonVisibility(THREE, modelRoot, bones, firstPersonMeta, nodeMap, meshNodeMap, thirdPersonLayer, firstPersonOnlyLayer, hideHead) {
    var tpLayer = hideHead ? thirdPersonLayer : 0;
    var fpLayer = hideHead ? firstPersonOnlyLayer : 0;

    // Collect head bone and all descendants
    var headObjSet = new Set();
    if (bones.head) {
      bones.head.traverse(function (o) { headObjSet.add(o); });
    }

    // Build explicit VRM annotation map: Object3D -> 'auto' | 'both' | 'thirdpersononly' | 'firstpersononly'
    var meshRules = new Map();
    if (firstPersonMeta && Array.isArray(firstPersonMeta.meshAnnotations)) {
      for (var i = 0; i < firstPersonMeta.meshAnnotations.length; i++) {
        var ann = firstPersonMeta.meshAnnotations[i];
        var rule = ann.type || 'auto';
        if (typeof ann.node === 'number' && nodeMap && nodeMap[ann.node]) {
          nodeMap[ann.node].traverse(function (o) {
            if (o.isMesh) meshRules.set(o, rule);
          });
        } else if (typeof ann.mesh === 'number' && meshNodeMap && meshNodeMap[ann.mesh]) {
          var arr = meshNodeMap[ann.mesh];
          for (var j = 0; j < arr.length; j++) {
            arr[j].traverse(function (o) {
              if (o.isMesh) meshRules.set(o, rule);
            });
          }
        }
      }
    }

    var meshes = [];
    modelRoot.traverse(function (obj) {
      if (obj.isMesh) meshes.push(obj);
    });

    var headMeshes = [];
    var fpOnlyMeshes = [];
    var spawnedClones = [];

    for (var m = 0; m < meshes.length; m++) {
      var mesh = meshes[m];
      mesh.frustumCulled = false;

      var explicitRule = meshRules.get(mesh);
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

      // Auto or plain GLB:
      // 1. Mesh parented directly under head bone hierarchy
      if (headObjSet.has(mesh)) {
        mesh.layers.set(tpLayer);
        headMeshes.push(mesh);
        continue;
      }

      // 2. SkinnedMesh: classify triangles by head bone weights
      if (mesh.isSkinnedMesh && mesh.skeleton && mesh.geometry && headObjSet.size > 0) {
        var skinIdxAttr = mesh.geometry.getAttribute('skinIndex');
        var skinWgtAttr = mesh.geometry.getAttribute('skinWeight');
        if (skinIdxAttr && skinWgtAttr) {
          var headJointIndices = new Set();
          var skBones = mesh.skeleton.bones;
          for (var b = 0; b < skBones.length; b++) {
            if (headObjSet.has(skBones[b])) headJointIndices.add(b);
          }

          if (headJointIndices.size > 0) {
            var indexAttr = mesh.geometry.getIndex();
            var indices;
            if (indexAttr) {
              indices = indexAttr.array;
            } else {
              var count = mesh.geometry.getAttribute('position').count;
              indices = new Uint32Array(count);
              for (var v = 0; v < count; v++) indices[v] = v;
            }

            var split = classifyHeadTriangles(indices, skinIdxAttr.array, skinWgtAttr.array, headJointIndices, 0.05);

            if (split.headIndices.length > 0 && split.bodyIndices.length === 0) {
              // 100% head mesh (e.g. Hair, Blindfold, Hood)
              mesh.layers.set(tpLayer);
              headMeshes.push(mesh);
            } else if (split.headIndices.length > 0 && split.bodyIndices.length > 0) {
              // Mixed mesh (e.g. Eris Body, VRM auto): split index buffer, share vertex attributes & skeleton
              var bodyGeo = mesh.geometry.clone();
              bodyGeo.setIndex(split.bodyIndices);
              bodyGeo.clearGroups();

              var headGeo = mesh.geometry.clone();
              headGeo.setIndex(split.headIndices);
              headGeo.clearGroups();

              mesh.geometry.dispose();
              mesh.geometry = bodyGeo;
              mesh.layers.set(0);

              var headMesh = new THREE.SkinnedMesh(headGeo, mesh.material);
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
            }
          }
        }
      }
    }

    return {
      headMeshes: headMeshes,
      fpOnlyMeshes: fpOnlyMeshes,
      spawnedClones: spawnedClones
    };
  }

  /**
   * Capture rest-pose bone transforms in normalized avatar-wrapper space (facing -Z, feet at y = 0).
   */
  function captureBindPose(THREE, wrapper, modelRoot, bones, firstPersonMeta, format) {
    wrapper.position.set(0, 0, 0);
    wrapper.quaternion.identity();
    wrapper.scale.set(1, 1, 1);
    modelRoot.position.set(0, 0, 0);
    modelRoot.quaternion.identity();
    modelRoot.scale.set(1, 1, 1);
    wrapper.updateMatrixWorld(true);

    // 1. Detect facing direction in bind pose and orient model to face -Z
    var leftArmPos = bones.leftUpperArm ? new THREE.Vector3().setFromMatrixPosition(bones.leftUpperArm.matrixWorld) : null;
    var rightArmPos = bones.rightUpperArm ? new THREE.Vector3().setFromMatrixPosition(bones.rightUpperArm.matrixWorld) : null;
    var headPos0 = bones.head ? new THREE.Vector3().setFromMatrixPosition(bones.head.matrixWorld) : null;
    var hipsPos0 = bones.hips ? new THREE.Vector3().setFromMatrixPosition(bones.hips.matrixWorld) : null;

    var facingYaw = detectFacingYaw(leftArmPos, rightArmPos, headPos0, hipsPos0, format);
    modelRoot.rotation.set(0, facingYaw, 0);
    wrapper.updateMatrixWorld(true);

    // 2. Measure floor Y and ground avatar so feet stand cleanly on y = 0
    var box = new THREE.Box3().setFromObject(modelRoot);
    var floorY = isFinite(box.min.y) ? box.min.y : 0;
    if (bones.leftFoot || bones.rightFoot) {
      var footY = Infinity;
      if (bones.leftFoot) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftFoot.matrixWorld).y);
      if (bones.rightFoot) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightFoot.matrixWorld).y);
      if (bones.leftToes) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.leftToes.matrixWorld).y);
      if (bones.rightToes) footY = Math.min(footY, new THREE.Vector3().setFromMatrixPosition(bones.rightToes.matrixWorld).y);
      // Prefer mesh box floor when reasonable (e.g. boot soles sit below ankle bone!)
      if (!isFinite(floorY) || Math.abs(floorY) > 2.0) floorY = isFinite(footY) ? footY : 0;
    }
    modelRoot.position.y = -floorY;
    wrapper.updateMatrixWorld(true);

    // 3. Record rest transforms in wrapper-local space (wrapper is at identity right now)
    var invWrapper = new THREE.Matrix4().copy(wrapper.matrixWorld).invert();
    var rest = {};
    var boneKeys = Object.keys(bones);
    for (var i = 0; i < boneKeys.length; i++) {
      var k = boneKeys[i];
      var b = bones[k];
      if (!b) continue;
      var localMat = new THREE.Matrix4().multiplyMatrices(invWrapper, b.matrixWorld);
      var pos = new THREE.Vector3();
      var quat = new THREE.Quaternion();
      var scl = new THREE.Vector3();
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

    // Helper for limb segment rest directions & lengths
    function measureSegment(fromKey, toKey, fallbackDir) {
      if (rest[fromKey] && rest[toKey]) {
        var v = new THREE.Vector3().subVectors(rest[toKey].worldPos, rest[fromKey].worldPos);
        var len = v.length();
        if (len > 1e-4) {
          return { dir: v.clone().divideScalar(len), len: len };
        }
      }
      return { dir: fallbackDir.clone().normalize(), len: 0.25 };
    }

    var segments = {
      leftUpperArm: measureSegment('leftUpperArm', 'leftLowerArm', new THREE.Vector3(-1, 0, 0)),
      leftLowerArm: measureSegment('leftLowerArm', 'leftHand', new THREE.Vector3(-1, 0, 0)),
      rightUpperArm: measureSegment('rightUpperArm', 'rightLowerArm', new THREE.Vector3(1, 0, 0)),
      rightLowerArm: measureSegment('rightLowerArm', 'rightHand', new THREE.Vector3(1, 0, 0)),
      leftUpperLeg: measureSegment('leftUpperLeg', 'leftLowerLeg', new THREE.Vector3(0, -1, 0)),
      leftLowerLeg: measureSegment('leftLowerLeg', 'leftFoot', new THREE.Vector3(0, -1, 0)),
      rightUpperLeg: measureSegment('rightUpperLeg', 'rightLowerLeg', new THREE.Vector3(0, -1, 0)),
      rightLowerLeg: measureSegment('rightLowerLeg', 'rightFoot', new THREE.Vector3(0, -1, 0))
    };

    // Measure hand forward direction (wrist -> middle finger or forearm continuation)
    function measureHandAxes(side) {
      var handKey = side + 'Hand';
      var lowerKey = side + 'LowerArm';
      var midKey = side + 'MiddleProximal';
      var idxKey = side + 'IndexProximal';
      var fwd;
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

      // Default back-of-hand normal points +Y in standard T-pose (palms down)
      var up = new THREE.Vector3(0, 1, 0);
      if (Math.abs(fwd.dot(up)) > 0.92) up.set(0, 0, -1);
      var right = new THREE.Vector3().crossVectors(fwd, up).normalize();
      up = new THREE.Vector3().crossVectors(right, fwd).normalize();

      // Build basis matrix where -Z is forward (controller pointing ray) and +Y is up (back of hand)
      var basisMat = new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate());
      var basisQuat = new THREE.Quaternion().setFromRotationMatrix(basisMat);
      return { forward: fwd, up: up, basisQuat: basisQuat, invBasisQuat: basisQuat.clone().invert() };
    }

    var handAxes = {
      left: measureHandAxes('left'),
      right: measureHandAxes('right')
    };

    // Estimate eye height in normalized wrapper space
    var headY = rest.head ? rest.head.worldPos.y : 1.46;
    var eyeHeight = headY + 0.09;
    var eyeOffsetLocal = new THREE.Vector3(0, 0.09, 0);

    if (rest.leftEye && rest.rightEye) {
      eyeHeight = 0.5 * (rest.leftEye.worldPos.y + rest.rightEye.worldPos.y);
      eyeOffsetLocal.set(
        0.5 * (rest.leftEye.worldPos.x + rest.rightEye.worldPos.x) - rest.head.worldPos.x,
        eyeHeight - headY,
        0.5 * (rest.leftEye.worldPos.z + rest.rightEye.worldPos.z) - rest.head.worldPos.z
      );
    } else if (firstPersonMeta && firstPersonMeta.eyeOffset && rest.head) {
      // Eye offset in VRM is relative to head bone; rotate by facingYaw into wrapper space
      var off = new THREE.Vector3(
        firstPersonMeta.eyeOffset.x || 0,
        firstPersonMeta.eyeOffset.y || 0,
        firstPersonMeta.eyeOffset.z || 0
      );
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), facingYaw);
      eyeOffsetLocal.copy(off);
      eyeHeight = headY + Math.max(0.03, off.y);
    }

    var hipsY = rest.hips ? rest.hips.worldPos.y : 0.92;
    var shoulderWidth = (rest.leftUpperArm && rest.rightUpperArm)
      ? Math.abs(rest.leftUpperArm.worldPos.x - rest.rightUpperArm.worldPos.x)
      : 0.32;
    var footStanceX = (rest.leftFoot && rest.rightFoot)
      ? 0.5 * Math.abs(rest.leftFoot.worldPos.x - rest.rightFoot.worldPos.x)
      : 0.10;

    return {
      facingYaw: facingYaw,
      floorY: floorY,
      eyeHeight: eyeHeight,
      eyeOffsetLocal: eyeOffsetLocal,
      hipsY: hipsY,
      headToHipsY: headY - hipsY,
      shoulderWidth: shoulderWidth,
      footStanceX: Math.max(0.08, footStanceX),
      rest: rest,
      segments: segments,
      handAxes: handAxes
    };
  }

  // ============================================================================
  // A-Frame Components Registration
  // ============================================================================

  function registerComponents(AF, THREE) {
    if (!AF || !THREE) return;

    // Shared scratch math objects to avoid per-frame allocations
    var _v1 = new THREE.Vector3();
    var _v2 = new THREE.Vector3();
    var _v3 = new THREE.Vector3();
    var _v4 = new THREE.Vector3();
    var _v5 = new THREE.Vector3();
    var _q1 = new THREE.Quaternion();
    var _q2 = new THREE.Quaternion();
    var _q3 = new THREE.Quaternion();
    var _q4 = new THREE.Quaternion();
    var _m1 = new THREE.Matrix4();
    var _m2 = new THREE.Matrix4();
    var _e1 = new THREE.Euler(0, 0, 0, 'YXZ');
    var _upAxis = new THREE.Vector3(0, 1, 0);
    var _fwdAxis = new THREE.Vector3(0, 0, -1);
    var _rightAxis = new THREE.Vector3(1, 0, 0);

    // Register quiet stub GLTFLoader plugins for VRM extensions to avoid noisy console warnings
    function createVrmAwareLoader() {
      var loader = new THREE.GLTFLoader();
      var vrmExts = ['VRM', 'VRMC_vrm', 'VRMC_materials_mtoon', 'VRMC_springBone', 'VRMC_node_constraint'];
      for (var i = 0; i < vrmExts.length; i++) {
        (function (extName) {
          loader.register(function () { return { name: extName }; });
        })(vrmExts[i]);
      }
      return loader;
    }

    /**
     * `aw-avatar` component — attach to `#rig` (player).
     */
    if (!AF.components['aw-avatar']) {
      AF.registerComponent('aw-avatar', {
        schema: {
          src: { type: 'string', default: '' },
          camera: { type: 'selector', default: null },
          leftHand: { type: 'selector', default: null },
          rightHand: { type: 'selector', default: null },
          autoScale: { type: 'boolean', default: true },
          height: { type: 'number', default: 0 },
          firstPersonHide: { type: 'boolean', default: true },
          thirdPersonLayer: { type: 'int', default: THIRD_PERSON_LAYER_DEFAULT },
          firstPersonOnlyLayer: { type: 'int', default: FIRST_PERSON_ONLY_LAYER_DEFAULT },
          trackHands: { type: 'string', default: 'auto', oneOf: ['auto', 'always', 'never'] },
          idleAnimation: { type: 'boolean', default: true },
          walkCycle: { type: 'boolean', default: true },
          headOffset: { type: 'vec3', default: { x: 0, y: 0, z: 0.04 } }
        },

        init: function () {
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
          this._format = 'none';
          this._isFallback = false;
          this._scale = 1;
          this._standingEyeHeight = 1.6;
          this._calibratedVR = false;

          this._bodyYaw = 0;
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

        _resolveRigChildren: function () {
          var el = this.el;
          this._cameraEl = this.data.camera ||
            el.querySelector('#camera') ||
            el.querySelector('[camera], a-camera') ||
            (el.sceneEl && el.sceneEl.camera && el.sceneEl.camera.el) ||
            null;

          this._leftEl = this.data.leftHand ||
            el.querySelector('#left') ||
            el.querySelector('[laser-controls*="left"], [hand-controls*="left"], [tracked-controls*="left"]') ||
            null;

          this._rightEl = this.data.rightHand ||
            el.querySelector('#right') ||
            el.querySelector('[laser-controls*="right"], [hand-controls*="right"], [tracked-controls*="right"]') ||
            null;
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
          if (this._modelRoot) {
            if (this._modelRoot.parent) this._modelRoot.parent.remove(this._modelRoot);
            disposeObject3D(this._modelRoot);
            this._modelRoot = null;
          }
          this._bones = null;
          this._bind = null;
          this._fpState = null;
          this._constraints = [];
        },

        /**
         * Public API: Load a GLB/VRM avatar URL (or empty string for built-in robot).
         */
        load: function (src) {
          var self = this;
          var gen = ++this._loadGen;
          var url = (src || '').trim();

          if (!url) {
            this._activateRobot('', false, 'empty-src');
            return;
          }

          this._loader.load(
            url,
            function onLoad(gltf) {
              if (gen !== self._loadGen) {
                if (gltf && gltf.scene) disposeObject3D(gltf.scene);
                return;
              }
              self._onGltfLoaded(url, gltf);
            },
            undefined,
            function onError(err) {
              if (gen !== self._loadGen) return;
              var reason = (err && err.message) ? err.message : 'load-error';
              self._activateRobot(url, true, reason);
            }
          );
        },

        _onGltfLoaded: function (src, gltf) {
          var sceneRoot = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
          if (!sceneRoot) {
            this._activateRobot(src, true, 'empty-scene');
            return;
          }

          var hasMesh = false;
          sceneRoot.traverse(function (o) { if (o.isMesh) hasMesh = true; });
          if (!hasMesh) {
            disposeObject3D(sceneRoot);
            this._activateRobot(src, true, 'no-meshes');
            return;
          }

          var json = (gltf.parser && gltf.parser.json) ? gltf.parser.json : null;
          var parsed = parseHumanoidFromGltfJson(json);
          var resolved = resolveHumanoidBones(THREE, gltf, parsed);
          var check = validateHumanoidRig(resolved.bones);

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

          this._wrapper.add(this._modelRoot);
          this._bind = captureBindPose(THREE, this._wrapper, this._modelRoot, this._bones, parsed.firstPerson, parsed.format);
          this._constraints = buildRuntimeConstraints(THREE, parseNodeConstraintsFromGltfJson(json), resolved.nodeMap);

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

          this._applyScale();

          this.el.emit('aw-avatar-loaded', {
            src: src,
            format: this._format,
            isFallback: false,
            boneCount: Object.keys(this._bones).length,
            eyeHeight: this._bind.eyeHeight,
            scale: this._scale
          }, true);
        },

        _activateRobot: function (src, isFallback, reason) {
          this._clearCurrentModel();
          var robot = buildRobotRig(THREE, this.data.firstPersonHide ? this.data.thirdPersonLayer : 0);
          this._modelRoot = robot.scene;
          this._bones = robot.bones;
          this._format = 'robot';
          this._isFallback = !!isFallback;

          this._wrapper.add(this._modelRoot);
          this._bind = captureBindPose(THREE, this._wrapper, this._modelRoot, this._bones, robot.firstPerson, 'robot');

          // Collect robot head meshes for toggling firstPersonHide dynamically
          var headMeshes = [];
          if (this._bones.head) {
            this._bones.head.traverse(function (o) {
              if (o.isMesh) headMeshes.push(o);
            });
          }
          this._fpState = { headMeshes: headMeshes, fpOnlyMeshes: [], spawnedClones: [] };
          this.setFirstPersonHide(this.data.firstPersonHide);
          this._applyScale();

          if (isFallback) {
            this.el.emit('aw-avatar-fallback', { src: src, reason: reason }, true);
          }
          this.el.emit('aw-avatar-loaded', {
            src: src,
            format: 'robot',
            isFallback: !!isFallback,
            boneCount: Object.keys(this._bones).length,
            eyeHeight: this._bind.eyeHeight,
            scale: this._scale
          }, true);
        },

        /**
         * Public API: Toggle first-person head hiding without affecting mirrors.
         */
        setFirstPersonHide: function (enabled) {
          if (!this._fpState) return;
          var tpLayer = enabled ? this.data.thirdPersonLayer : 0;
          var fpLayer = enabled ? this.data.firstPersonOnlyLayer : 0;
          var hm = this._fpState.headMeshes;
          for (var i = 0; i < hm.length; i++) {
            hm[i].layers.set(tpLayer);
          }
          var fm = this._fpState.fpOnlyMeshes;
          for (var j = 0; j < fm.length; j++) {
            fm[j].layers.set(fpLayer);
          }
        },

        /**
         * Public API: Calibrate avatar scale to the current (or provided) standing eye height.
         */
        calibrate: function (targetEyeHeight) {
          if (typeof targetEyeHeight === 'number' && targetEyeHeight > 0.4) {
            this._standingEyeHeight = targetEyeHeight;
          } else {
            var camPose = this._getLocalPose(this._cameraEl, _v1, _q1);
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
            var target = this.data.height > 0 ? this.data.height : this._standingEyeHeight;
            this._scale = computeAutoScale(this._bind.eyeHeight, target, 0.5, 2.2);
          }
          this._wrapper.scale.setScalar(this._scale);
        },

        /**
         * Public API: Inspect runtime avatar state.
         */
        getState: function () {
          return {
            format: this._format,
            isFallback: this._isFallback,
            scale: this._scale,
            eyeHeight: this._bind ? this._bind.eyeHeight * this._scale : 0,
            trackedLeft: this._trackedLeft,
            trackedRight: this._trackedRight,
            bones: this._bones ? Object.keys(this._bones) : []
          };
        },

        /**
         * Get entity's position & quaternion in `#rig` local space.
         */
        _getLocalPose: function (targetEl, outPos, outQuat) {
          if (!targetEl || !targetEl.object3D) return false;
          var rigObj = this.el.object3D;
          var obj = targetEl.object3D;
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

        /**
         * Check whether a hand/controller entity is currently providing live WebXR tracking.
         */
        _isControllerTracked: function (ctrlEl, localPos) {
          if (!ctrlEl || !ctrlEl.object3D) return false;
          if (this.data.trackHands === 'never') return false;
          if (this.data.trackHands === 'always') return true;

          // Check A-Frame tracked-controls / tracked-controls-webxr active controller
          var tc = ctrlEl.components && (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
          if (tc && tc.controller) return true;

          // In immersive XR mode, accept non-origin controller poses (e.g. emulated WebXR / IWER)
          var inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode'));
          if (inVR && localPos && localPos.lengthSq() > 1e-5) return true;

          return false;
        },

        /**
         * Apply a desired delta rotation (in wrapper space) to a bone relative to its rest pose.
         */
        _setBoneWorldDelta: function (key, deltaWorldQuat) {
          var info = this._bind.rest[key];
          if (!info) return;
          var bone = info.bone;
          if (!bone.parent) return;

          // targetWrapperQuat = deltaWorldQuat * rest.worldQuat
          _q3.copy(deltaWorldQuat).multiply(info.worldQuat);

          // parentQuat in wrapper space
          bone.parent.updateMatrixWorld(false);
          _m1.copy(this._wrapper.matrixWorld).invert();
          _m2.multiplyMatrices(_m1, bone.parent.matrixWorld);
          _m2.decompose(_v5, _q4, _v4);

          bone.quaternion.copy(_q4).invert().multiply(_q3);
        },

        /**
         * Get a bone's current position in wrapper-local space.
         */
        _getBoneWrapperPos: function (key, out) {
          var info = this._bind.rest[key];
          if (!info) return null;
          info.bone.updateMatrixWorld(false);
          out.setFromMatrixPosition(info.bone.matrixWorld);
          this._wrapper.worldToLocal(out);
          return out;
        },

        /**
         * Solve and apply a 2-bone limb chain (upper -> lower -> end) in wrapper-local space.
         */
        _solveLimbChain: function (upperKey, lowerKey, segUpper, segLower, targetWrapperPos, poleDir) {
          var upperRest = this._bind.rest[upperKey];
          var lowerRest = this._bind.rest[lowerKey];
          if (!upperRest || !lowerRest) return null;

          var rootPos = new THREE.Vector3();
          this._getBoneWrapperPos(upperKey, rootPos);

          var ik = solveTwoBoneIK(rootPos, targetWrapperPos, poleDir, segUpper.len, segLower.len);
          var elbowPos = new THREE.Vector3(ik.elbow.x, ik.elbow.y, ik.elbow.z);
          var endPos = new THREE.Vector3(ik.end.x, ik.end.y, ik.end.z);

          // Upper bone: swing rest dir to (elbow - root), then twist so bend plane aligns with pole
          var uTarget = new THREE.Vector3().subVectors(elbowPos, rootPos).normalize();
          var uSwing = new THREE.Quaternion().setFromUnitVectors(segUpper.dir, uTarget);

          // Stabilize upper-limb twist using pole direction
          var restBendRef = new THREE.Vector3(0, 0, 1);
          if (Math.abs(segUpper.dir.dot(restBendRef)) > 0.9) restBendRef.set(0, 1, 0);
          var curRef = restBendRef.clone().applyQuaternion(uSwing);
          // Project both curRef and poleDir perpendicular to uTarget
          curRef.addScaledVector(uTarget, -curRef.dot(uTarget));
          var wantRef = new THREE.Vector3(poleDir.x, poleDir.y, poleDir.z);
          wantRef.addScaledVector(uTarget, -wantRef.dot(uTarget));

          var uDelta = uSwing;
          if (curRef.lengthSq() > 1e-6 && wantRef.lengthSq() > 1e-6) {
            curRef.normalize();
            wantRef.normalize();
            var twist = new THREE.Quaternion().setFromUnitVectors(curRef, wantRef);
            uDelta = twist.multiply(uSwing);
          }

          this._setBoneWorldDelta(upperKey, uDelta);
          upperRest.bone.updateMatrixWorld(true);

          // Lower bone: swing rotated lower rest dir to (end - elbow)
          var curElbow = new THREE.Vector3();
          this._getBoneWrapperPos(lowerKey, curElbow);
          var lTarget = new THREE.Vector3().subVectors(endPos, curElbow);
          if (lTarget.lengthSq() > 1e-8) {
            lTarget.normalize();
            var lFrom = segLower.dir.clone().applyQuaternion(uDelta).normalize();
            var lSwing = new THREE.Quaternion().setFromUnitVectors(lFrom, lTarget);
            var lDelta = lSwing.multiply(uDelta);
            this._setBoneWorldDelta(lowerKey, lDelta);
            lowerRest.bone.updateMatrixWorld(true);
            return lDelta;
          }
          return uDelta;
        },

        tick: function (time, timeDelta) {
          if (!this._bind || !this._bones || !this._modelRoot) return;
          if (!this._cameraEl) this._resolveRigChildren();

          var dt = Math.min(0.1, Math.max(0.001, (timeDelta || 16.6) / 1000));
          this._idleTime += dt;

          var headPos = new THREE.Vector3(0, 1.6, 0);
          var headQuat = new THREE.Quaternion();
          var hasCam = this._getLocalPose(this._cameraEl, headPos, headQuat);

          // Auto-calibrate standing eye height when entering VR or on desktop if height not fixed
          var inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode'));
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

          // Track rig horizontal motion for subtle procedural walking stride
          var rigWorldPos = _v1.setFromMatrixPosition(this.el.object3D.matrixWorld);
          var walkSpeed = 0;
          if (this._hasPrevRigPos) {
            var mvx = rigWorldPos.x - this._prevRigWorldPos.x;
            var mvz = rigWorldPos.z - this._prevRigWorldPos.z;
            walkSpeed = Math.hypot(mvx, mvz) / dt;
          }
          this._prevRigWorldPos.copy(rigWorldPos);
          this._hasPrevRigPos = true;

          var isMoving = this.data.walkCycle && walkSpeed > 0.15;
          var targetWalkBlend = isMoving ? Math.min(1, walkSpeed / 1.4) : 0;
          this._walkBlend += (targetWalkBlend - this._walkBlend) * (1 - Math.exp(-8 * dt));
          if (this._walkBlend > 0.01) {
            this._walkPhase += dt * (4.2 + Math.min(3.5, walkSpeed * 1.8));
          }

          // Extract head Euler (YXZ) in rig space
          _e1.setFromQuaternion(headQuat, 'YXZ');
          var headYaw = _e1.y;
          var headPitch = Math.max(-1.25, Math.min(1.25, _e1.x));
          var headRoll = Math.max(-0.7, Math.min(0.7, _e1.z));

          // Update body yaw with natural neck deadzone
          this._bodyYaw = computeBodyYaw(headYaw, this._bodyYaw, 0.55, dt, 7.5, isMoving);
          var relYaw = wrapAngle(headYaw - this._bodyYaw);

          var scale = this._scale || 1;
          var invScale = 1 / scale;

          // Position wrapper so avatar stands directly under head on rig floor (y = 0)
          var bodyFwd = new THREE.Vector3(-Math.sin(this._bodyYaw), 0, -Math.cos(this._bodyYaw));
          var bodyRight = new THREE.Vector3(Math.cos(this._bodyYaw), 0, -Math.sin(this._bodyYaw));
          var off = this.data.headOffset;
          this._wrapper.position.set(
            headPos.x - bodyFwd.x * (off.z || 0) + bodyRight.x * (off.x || 0),
            (off.y || 0),
            headPos.z - bodyFwd.z * (off.z || 0) + bodyRight.z * (off.x || 0)
          );
          this._wrapper.rotation.set(0, 0, 0);
          this._wrapper.updateMatrixWorld(true);

          // Crouch height calculation (in wrapper unscaled meters)
          var desiredEyeY = headPos.y * invScale;
          var maxCrouch = Math.max(0.15, this._bind.hipsY * 0.52);
          var crouchDelta = Math.max(0, Math.min(maxCrouch, this._bind.eyeHeight - desiredEyeY));

          // Subtle breathing & walk bob
          var breath = this.data.idleAnimation ? Math.sin(this._idleTime * 1.75) : 0;
          var walkBob = this._walkBlend * Math.abs(Math.sin(this._walkPhase)) * 0.025;

          // 1. Hips position & yaw
          var hipsInfo = this._bind.rest.hips;
          if (hipsInfo) {
            var hipsWorldY = this._bind.hipsY - crouchDelta + walkBob;
            // Convert target wrapper-space hips offset back to hips local position
            var targetHipsWrapper = new THREE.Vector3(
              hipsInfo.worldPos.x,
              hipsWorldY,
              hipsInfo.worldPos.z + crouchDelta * 0.12
            );
            // Convert wrapper-space point to hips.parent local space
            hipsInfo.bone.parent.updateMatrixWorld(false);
            var wPos = targetHipsWrapper.clone().applyMatrix4(this._wrapper.matrixWorld);
            hipsInfo.bone.parent.worldToLocal(wPos);
            hipsInfo.bone.position.copy(wPos);

            var hipsPitch = -crouchDelta * 0.35;
            var hipsRoll = this._walkBlend * Math.sin(this._walkPhase) * 0.03;
            var hipsDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(hipsPitch, this._bodyYaw, hipsRoll, 'YXZ'));
            this._setBoneWorldDelta('hips', hipsDelta);
            hipsInfo.bone.updateMatrixWorld(true);
          }

          // 2. Spine -> Chest -> UpperChest -> Neck -> Head rotation distribution
          var spineChain = [];
          if (this._bind.rest.spine) spineChain.push({ key: 'spine', wY: 0.16, wP: 0.14, wR: 0.10, breath: 0.008 });
          if (this._bind.rest.chest) spineChain.push({ key: 'chest', wY: 0.22, wP: 0.20, wR: 0.14, breath: 0.012 });
          if (this._bind.rest.upperChest) spineChain.push({ key: 'upperChest', wY: 0.18, wP: 0.16, wR: 0.12, breath: 0.006 });
          if (this._bind.rest.neck) spineChain.push({ key: 'neck', wY: 0.24, wP: 0.26, wR: 0.30, breath: 0 });

          var accYaw = 0, accPitch = 0, accRoll = 0;
          var chestDelta = new THREE.Quaternion().setFromAxisAngle(_upAxis, this._bodyYaw);
          for (var sc = 0; sc < spineChain.length; sc++) {
            var seg = spineChain[sc];
            accYaw += relYaw * seg.wY;
            accPitch += headPitch * seg.wP;
            accRoll += headRoll * seg.wR;
            var bPitch = accPitch + breath * seg.breath - crouchDelta * 0.12;
            var segDelta = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(bPitch, this._bodyYaw + accYaw, accRoll, 'YXZ')
            );
            this._setBoneWorldDelta(seg.key, segDelta);
            this._bind.rest[seg.key].bone.updateMatrixWorld(true);
            if (seg.key === 'chest' || seg.key === 'upperChest' || seg.key === 'spine') {
              chestDelta.copy(segDelta);
            }
          }

          // Final head matches exact camera orientation
          if (this._bind.rest.head) {
            var headDelta = new THREE.Quaternion().setFromEuler(
              new THREE.Euler(headPitch, headYaw, headRoll, 'YXZ')
            );
            this._setBoneWorldDelta('head', headDelta);
            this._bind.rest.head.bone.updateMatrixWorld(true);
          }

          // Keep shoulders in rest relative to chest (with gentle breathing / arm lift)
          if (this._bind.rest.leftShoulder) {
            this._setBoneWorldDelta('leftShoulder', chestDelta);
            this._bind.rest.leftShoulder.bone.updateMatrixWorld(true);
          }
          if (this._bind.rest.rightShoulder) {
            this._setBoneWorldDelta('rightShoulder', chestDelta);
            this._bind.rest.rightShoulder.bone.updateMatrixWorld(true);
          }

          // 3. Arms & Hands (WebXR tracked OR procedural desktop idle)
          var chestFwd = _fwdAxis.clone().applyQuaternion(chestDelta).normalize();
          var chestRight = _rightAxis.clone().applyQuaternion(chestDelta).normalize();
          var chestUp = _upAxis.clone().applyQuaternion(chestDelta).normalize();

          this._updateArm('left', -1, this._leftEl, chestFwd, chestRight, chestUp, breath, dt);
          this._updateArm('right', 1, this._rightEl, chestFwd, chestRight, chestUp, breath, dt);

          // 4. Legs (crouch IK + walk stride, feet planted on y = 0)
          this._updateLeg('left', -1, bodyFwd, bodyRight);
          this._updateLeg('right', 1, bodyFwd, bodyRight);

          // 5. Evaluate VRM 1.0 VRMC_node_constraint (aim / roll / rotation) helper bones
          if (this._constraints && this._constraints.length > 0) {
            this._wrapper.updateMatrixWorld(true);
            applyRuntimeConstraints(THREE, this._constraints);
          }
        },

        _updateArm: function (sideName, sideSign, ctrlEl, chestFwd, chestRight, chestUp, breath, dt) {
          var upperKey = sideName + 'UpperArm';
          var lowerKey = sideName + 'LowerArm';
          var handKey = sideName + 'Hand';
          if (!this._bind.rest[upperKey] || !this._bind.rest[lowerKey]) return;

          var ctrlPos = new THREE.Vector3();
          var ctrlQuat = new THREE.Quaternion();
          var hasCtrl = this._getLocalPose(ctrlEl, ctrlPos, ctrlQuat);
          var isTracked = hasCtrl && this._isControllerTracked(ctrlEl, ctrlPos);

          if (sideName === 'left') this._trackedLeft = isTracked;
          else this._trackedRight = isTracked;

          var blendProp = sideName === 'left' ? '_leftTrackBlend' : '_rightTrackBlend';
          var targetBlend = isTracked ? 1 : 0;
          this[blendProp] += (targetBlend - this[blendProp]) * (1 - Math.exp(-12 * dt));
          var trackBlend = this[blendProp];

          // Compute relaxed desktop idle hand target in wrapper space
          var shoulderPos = new THREE.Vector3();
          this._getBoneWrapperPos(upperKey, shoulderPos);
          var armLen = this._bind.segments[upperKey].len + this._bind.segments[lowerKey].len;
          var swing = this._walkBlend * Math.sin(this._walkPhase + (sideSign < 0 ? Math.PI : 0)) * 0.16;

          // Hands rest naturally slightly outward, down beside thighs, slight forward bend
          var idleTarget = shoulderPos.clone()
            .addScaledVector(chestRight, sideSign * (0.065 + breath * 0.005))
            .addScaledVector(chestUp, -(armLen * 0.88))
            .addScaledVector(chestFwd, 0.08 + swing);

          // Tracked hand target converted from rig-local to wrapper-local space
          var handTarget = idleTarget.clone();
          if (isTracked && hasCtrl) {
            var trackedWrapper = ctrlPos.clone();
            // Rig-local -> world -> wrapper-local
            trackedWrapper.applyMatrix4(this.el.object3D.matrixWorld);
            this._wrapper.worldToLocal(trackedWrapper);
            handTarget.lerpVectors(idleTarget, trackedWrapper, Math.max(trackBlend, 0.85));
          }

          var pole = computeNaturalElbowPole(sideSign, shoulderPos, handTarget, chestFwd, chestRight, chestUp);
          var lowerDelta = this._solveLimbChain(
            upperKey,
            lowerKey,
            this._bind.segments[upperKey],
            this._bind.segments[lowerKey],
            handTarget,
            pole
          );

          // Hand orientation
          if (this._bind.rest[handKey]) {
            if (isTracked && hasCtrl) {
              // Map controller orientation (pointing -Z, up +Y) onto hand's rest basis
              var handBasis = this._bind.handAxes[sideName];
              // Ergonomic roll: palms face slightly inward when holding VR controllers
              var palmRoll = new THREE.Quaternion().setFromAxisAngle(_fwdAxis, sideSign * 0.55);
              var desiredHandDelta = ctrlQuat.clone().multiply(palmRoll).multiply(handBasis.invBasisQuat);
              this._setBoneWorldDelta(handKey, desiredHandDelta);
            } else if (lowerDelta) {
              // Relaxed hand aligned naturally with forearm, palm facing inward
              this._setBoneWorldDelta(handKey, lowerDelta);
            }
          }
        },

        _updateLeg: function (sideName, sideSign, bodyFwd, bodyRight) {
          var upperKey = sideName + 'UpperLeg';
          var lowerKey = sideName + 'LowerLeg';
          var footKey = sideName + 'Foot';
          if (!this._bind.rest[upperKey] || !this._bind.rest[lowerKey]) return;

          var restFoot = this._bind.rest[footKey];
          var footRestY = restFoot ? restFoot.worldPos.y : 0.08;
          var stanceX = this._bind.footStanceX;

          // Procedural walking stride (lift foot cleanly on forward swing)
          var phase = this._walkPhase + (sideSign < 0 ? 0 : Math.PI);
          var strideFwd = this._walkBlend * Math.sin(phase) * 0.22;
          var strideLift = this._walkBlend * Math.max(0, Math.cos(phase)) * 0.08;

          var footTarget = new THREE.Vector3(
            bodyRight.x * (sideSign * stanceX) + bodyFwd.x * strideFwd,
            footRestY + strideLift,
            bodyRight.z * (sideSign * stanceX) + bodyFwd.z * strideFwd
          );

          // Knees point forward + slightly outward
          var kneePole = {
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
            kneePole
          );

          // Keep foot flat with body yaw on the floor
          if (restFoot) {
            var footPitch = this._walkBlend * Math.max(0, Math.cos(phase)) * -0.25;
            var footDelta = new THREE.Quaternion().setFromEuler(new THREE.Euler(footPitch, this._bodyYaw, 0, 'YXZ'));
            this._setBoneWorldDelta(footKey, footDelta);
          }
        }
      });
    }

    // ==========================================================================
    // `aw-mirror` component — standalone WebXR-safe planar mirror
    // ==========================================================================

    // Shared guard to prevent infinite mirror-in-mirror recursion
    var mirrorRenderingActive = false;

    if (!AF.components['aw-mirror']) {
      AF.registerComponent('aw-mirror', {
        schema: {
          width: { type: 'number', default: 1.6 },
          height: { type: 'number', default: 2.2 },
          resolution: { type: 'int', default: 1024 },
          tint: { type: 'color', default: '#eef4fa' },
          clipBias: { type: 'number', default: 0.003 },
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
          this._virtualCamera = new THREE.PerspectiveCamera();

          // Reusable math buffers for reflection & oblique clip plane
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
          this._textureMatrix = new THREE.Matrix4();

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
          if (this._renderTarget) {
            this._renderTarget.dispose();
            this._renderTarget = null;
          }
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

          var data = this.data;
          var w = Math.max(0.1, data.width);
          var h = Math.max(0.1, data.height);
          var resW = Math.max(128, Math.min(2048, data.resolution));
          var resH = Math.max(128, Math.min(2048, Math.round(resW * (h / w))));

          var rtOpts = {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            format: THREE.RGBAFormat,
            type: THREE.HalfFloatType
          };
          // Fallback if HalfFloatType unavailable
          if (typeof THREE.HalfFloatType === 'undefined') {
            rtOpts.type = THREE.UnsignedByteType;
          }
          this._renderTarget = new THREE.WebGLRenderTarget(resW, resH, rtOpts);

          var tintColor = new THREE.Color(data.tint);
          var shaderMat = new THREE.ShaderMaterial({
            name: 'AWMirrorMaterial',
            uniforms: {
              tDiffuse: { value: this._renderTarget.texture },
              uTint: { value: tintColor },
              uTextureMatrix: { value: this._textureMatrix }
            },
            vertexShader: [
              'uniform mat4 uTextureMatrix;',
              'varying vec4 vUv;',
              'void main() {',
              '  vUv = uTextureMatrix * vec4(position, 1.0);',
              '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
              '}'
            ].join('\n'),
            fragmentShader: [
              'uniform sampler2D tDiffuse;',
              'uniform vec3 uTint;',
              'varying vec4 vUv;',
              'void main() {',
              '  vec4 base = texture2DProj(tDiffuse, vUv);',
              '  gl_FragColor = vec4(base.rgb * uTint, 1.0);',
              '  #include <tonemapping_fragment>',
              '  #include <colorspace_fragment>',
              '}'
            ].join('\n')
          });

          var geo = new THREE.PlaneGeometry(w, h);
          var mesh = new THREE.Mesh(geo, shaderMat);
          mesh.name = 'aw-mirror-surface';
          mesh.onBeforeRender = this._renderReflection.bind(this);
          this._mirrorMesh = mesh;
          this._group.add(mesh);

          // Backing panel + optional architectural frame
          var fg = new THREE.Group();
          fg.name = 'aw-mirror-frame';
          var backMat = new THREE.MeshStandardMaterial({
            color: data.frameColor,
            roughness: 0.65,
            metalness: 0.25
          });
          var backGeo = new THREE.PlaneGeometry(w, h);
          var backMesh = new THREE.Mesh(backGeo, backMat);
          backMesh.rotation.y = Math.PI;
          backMesh.position.z = -0.006;
          fg.add(backMesh);

          if (data.frame) {
            var fw = Math.max(0.01, data.frameWidth);
            var depth = 0.04;
            var topBar = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, fw, depth), backMat);
            topBar.position.set(0, h / 2 + fw / 2, -depth / 2 + 0.008);
            fg.add(topBar);

            var botBar = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, fw, depth), backMat);
            botBar.position.set(0, -h / 2 - fw / 2, -depth / 2 + 0.008);
            fg.add(botBar);

            var leftBar = new THREE.Mesh(new THREE.BoxGeometry(fw, h, depth), backMat);
            leftBar.position.set(-w / 2 - fw / 2, 0, -depth / 2 + 0.008);
            fg.add(leftBar);

            var rightBar = new THREE.Mesh(new THREE.BoxGeometry(fw, h, depth), backMat);
            rightBar.position.set(w / 2 + fw / 2, 0, -depth / 2 + 0.008);
            fg.add(rightBar);
          }

          this._frameGroup = fg;
          this._group.add(fg);
        },

        _renderReflection: function (renderer, scene, camera) {
          if (!this.data.enabled || mirrorRenderingActive || !this._mirrorMesh || !this._renderTarget) {
            return;
          }

          var scope = this._mirrorMesh;
          this._reflectorWorldPos.setFromMatrixPosition(scope.matrixWorld);
          this._cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);

          this._rotationMatrix.extractRotation(scope.matrixWorld);
          this._normal.set(0, 0, 1).applyMatrix4(this._rotationMatrix);

          this._view.subVectors(this._reflectorWorldPos, this._cameraWorldPos);
          // Skip reflection if viewer is behind mirror plane
          if (this._view.dot(this._normal) > 0) return;

          this._view.reflect(this._normal).negate();
          this._view.add(this._reflectorWorldPos);

          this._rotationMatrix.extractRotation(camera.matrixWorld);
          this._lookAtPos.set(0, 0, -1).applyMatrix4(this._rotationMatrix);
          this._lookAtPos.add(this._cameraWorldPos);

          this._target.subVectors(this._reflectorWorldPos, this._lookAtPos);
          this._target.reflect(this._normal).negate();
          this._target.add(this._reflectorWorldPos);

          var vCam = this._virtualCamera;
          vCam.position.copy(this._view);
          vCam.up.set(0, 1, 0).applyMatrix4(this._rotationMatrix);
          vCam.up.reflect(this._normal);
          vCam.lookAt(this._target);

          vCam.far = camera.far;
          vCam.near = camera.near;
          vCam.updateMatrixWorld();
          vCam.projectionMatrix.copy(camera.projectionMatrix);

          // Enable layer 0 + thirdPersonLayer (avatar head), disable firstPersonOnlyLayer
          vCam.layers.mask = camera.layers.mask;
          vCam.layers.enable(0);
          if (this.data.thirdPersonLayer >= 0 && this.data.thirdPersonLayer <= 31) {
            vCam.layers.enable(this.data.thirdPersonLayer);
          }
          if (this.data.firstPersonOnlyLayer >= 0 && this.data.firstPersonOnlyLayer <= 31) {
            vCam.layers.disable(this.data.firstPersonOnlyLayer);
          }

          // Update projective texture matrix
          this._textureMatrix.set(
            0.5, 0.0, 0.0, 0.5,
            0.0, 0.5, 0.0, 0.5,
            0.0, 0.0, 0.5, 0.5,
            0.0, 0.0, 0.0, 1.0
          );
          this._textureMatrix.multiply(vCam.projectionMatrix);
          this._textureMatrix.multiply(vCam.matrixWorldInverse);
          this._textureMatrix.multiply(scope.matrixWorld);

          // Oblique near-plane clipping (Lengyel) to clip geometry behind mirror
          this._reflectorPlane.setFromNormalAndCoplanarPoint(this._normal, this._reflectorWorldPos);
          this._reflectorPlane.applyMatrix4(vCam.matrixWorldInverse);

          this._clipPlane.set(
            this._reflectorPlane.normal.x,
            this._reflectorPlane.normal.y,
            this._reflectorPlane.normal.z,
            this._reflectorPlane.constant
          );

          var proj = vCam.projectionMatrix;
          var q = this._q;
          q.x = (Math.sign(this._clipPlane.x) + proj.elements[8]) / proj.elements[0];
          q.y = (Math.sign(this._clipPlane.y) + proj.elements[9]) / proj.elements[5];
          q.z = -1.0;
          q.w = (1.0 + proj.elements[10]) / proj.elements[14];

          this._clipPlane.multiplyScalar(2.0 / this._clipPlane.dot(q));
          proj.elements[2] = this._clipPlane.x;
          proj.elements[6] = this._clipPlane.y;
          proj.elements[10] = this._clipPlane.z + 1.0 - this.data.clipBias;
          proj.elements[14] = this._clipPlane.w;

          // Render reflection cleanly with WebXR temporarily suspended
          var prevXrEnabled = renderer.xr.enabled;
          var prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
          var prevRenderTarget = renderer.getRenderTarget();

          mirrorRenderingActive = true;
          scope.visible = false;
          renderer.xr.enabled = false;
          renderer.shadowMap.autoUpdate = false;

          try {
            renderer.setRenderTarget(this._renderTarget);
            renderer.state.buffers.depth.setMask(true);
            if (renderer.autoClear === false) renderer.clear();
            renderer.render(scene, vCam);
          } finally {
            scope.visible = true;
            renderer.xr.enabled = prevXrEnabled;
            renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
            renderer.setRenderTarget(prevRenderTarget);
            mirrorRenderingActive = false;
          }
        }
      });
    }
  }

  if (AFRAME && THREE_GLOBAL) {
    registerComponents(AFRAME, THREE_GLOBAL);
  }

  return {
    THIRD_PERSON_LAYER_DEFAULT: THIRD_PERSON_LAYER_DEFAULT,
    FIRST_PERSON_ONLY_LAYER_DEFAULT: FIRST_PERSON_ONLY_LAYER_DEFAULT,
    CANONICAL_BONES: CANONICAL_BONES,
    matchBoneAlias: matchBoneAlias,
    parseHumanoidFromGltfJson: parseHumanoidFromGltfJson,
    parseNodeConstraintsFromGltfJson: parseNodeConstraintsFromGltfJson,
    validateHumanoidRig: validateHumanoidRig,
    detectFacingYaw: detectFacingYaw,
    computeAutoScale: computeAutoScale,
    solveTwoBoneIK: solveTwoBoneIK,
    computeNaturalElbowPole: computeNaturalElbowPole,
    computeBodyYaw: computeBodyYaw,
    wrapAngle: wrapAngle,
    classifyHeadTriangles: classifyHeadTriangles,
    buildRobotRig: buildRobotRig,
    registerComponents: registerComponents
  };
});
