import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const avatar = require('./avatar.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('matchBoneAlias', () => {
  it('matches canonical VRM/Eris bone names directly', () => {
    for (const bone of ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot']) {
      assert.equal(avatar.matchBoneAlias(bone), bone);
    }
  });

  it('matches VRoid/Unity J_Bip_ naming convention', () => {
    assert.equal(avatar.matchBoneAlias('J_Bip_C_Hips'), 'hips');
    assert.equal(avatar.matchBoneAlias('J_Bip_C_Spine'), 'spine');
    assert.equal(avatar.matchBoneAlias('J_Bip_C_Chest'), 'chest');
    assert.equal(avatar.matchBoneAlias('J_Bip_C_UpperChest'), 'upperChest');
    assert.equal(avatar.matchBoneAlias('J_Bip_C_Neck'), 'neck');
    assert.equal(avatar.matchBoneAlias('J_Bip_C_Head'), 'head');
    assert.equal(avatar.matchBoneAlias('J_Bip_L_UpperArm'), 'leftUpperArm');
    assert.equal(avatar.matchBoneAlias('J_Bip_R_LowerArm'), 'rightLowerArm');
    assert.equal(avatar.matchBoneAlias('J_Bip_L_Hand'), 'leftHand');
    assert.equal(avatar.matchBoneAlias('J_Bip_R_Foot'), 'rightFoot');
  });

  it('matches Mixamo and Blender naming conventions', () => {
    assert.equal(avatar.matchBoneAlias('mixamorig:Hips'), 'hips');
    assert.equal(avatar.matchBoneAlias('mixamorig:LeftArm'), 'leftUpperArm');
    assert.equal(avatar.matchBoneAlias('mixamorig:RightForeArm'), 'rightLowerArm');
    assert.equal(avatar.matchBoneAlias('mixamorig:LeftUpLeg'), 'leftUpperLeg');
    assert.equal(avatar.matchBoneAlias('mixamorig:RightLeg'), 'rightLowerLeg');
    assert.equal(avatar.matchBoneAlias('thigh.L'), 'leftUpperLeg');
    assert.equal(avatar.matchBoneAlias('shin.R'), 'rightLowerLeg');
    assert.equal(avatar.matchBoneAlias('clavicle_l'), 'leftShoulder');
    assert.equal(avatar.matchBoneAlias('forearm_r'), 'rightLowerArm');
  });

  it('ignores non-bone helper/twist/end nodes', () => {
    assert.equal(avatar.matchBoneAlias('LeftArm_Twist'), null);
    assert.equal(avatar.matchBoneAlias('HeadTop_End'), null);
    assert.equal(avatar.matchBoneAlias('Cube'), null);
    assert.equal(avatar.matchBoneAlias('Camera'), null);
    assert.equal(avatar.matchBoneAlias(''), null);
  });
});

describe('parseHumanoidFromGltfJson & validateHumanoidRig', () => {
  it('parses VRM 1.0 (VRMC_vrm) humanoid and firstPerson metadata', () => {
    const vrm1Json = {
      nodes: [{ name: 'Mesh0' }, { name: 'RootHips' }, { name: 'HeadBone' }, { name: 'LArm' }, { name: 'RArm' }],
      extensions: {
        VRMC_vrm: {
          specVersion: '1.0',
          meta: { name: 'SampleVRM1' },
          humanoid: {
            humanBones: {
              hips: { node: 1 },
              head: { node: 2 },
              leftUpperArm: { node: 3 },
              rightUpperArm: { node: 4 }
            }
          },
          firstPerson: {
            meshAnnotations: [{ node: 0, type: 'thirdPersonOnly' }]
          },
          lookAt: {
            offsetFromHeadBone: [0, 0.08, 0.02]
          }
        }
      }
    };
    const parsed = avatar.parseHumanoidFromGltfJson(vrm1Json);
    assert.equal(parsed.format, 'vrm1');
    assert.equal(parsed.boneNodeIndices.hips, 1);
    assert.equal(parsed.boneNodeIndices.head, 2);
    assert.equal(parsed.firstPerson.meshAnnotations[0].type, 'thirdpersononly');
    assert.equal(parsed.firstPerson.eyeOffset.y, 0.08);
    assert.equal(avatar.validateHumanoidRig(parsed.boneNodeIndices).valid, true);
  });

  it('parses VRM 0.x (VRM) humanoid and firstPerson metadata', () => {
    const vrm0Json = {
      nodes: [{ name: 'h' }, { name: 'hd' }, { name: 'sp' }],
      extensions: {
        VRM: {
          specVersion: '0.0',
          meta: { title: 'SampleVRM0' },
          humanoid: {
            humanBones: [
              { bone: 'hips', node: 0 },
              { bone: 'head', node: 1 },
              { bone: 'spine', node: 2 }
            ]
          },
          firstPerson: {
            firstPersonBone: 1,
            firstPersonBoneOffset: { x: 0, y: 0.06, z: 0 },
            meshAnnotations: [{ mesh: 0, firstPersonFlag: 'Auto' }]
          }
        }
      }
    };
    const parsed = avatar.parseHumanoidFromGltfJson(vrm0Json);
    assert.equal(parsed.format, 'vrm0');
    assert.equal(parsed.boneNodeIndices.hips, 0);
    assert.equal(parsed.boneNodeIndices.head, 1);
    assert.equal(parsed.firstPerson.eyeOffset.y, 0.06);
    assert.equal(parsed.firstPerson.meshAnnotations[0].type, 'auto');
    assert.equal(avatar.validateHumanoidRig(parsed.boneNodeIndices).valid, true);
  });

  it('parses plain glTF humanoid from skin joints and rejects non-humanoid assets', () => {
    const plainGltf = {
      nodes: [
        { name: 'hips' },
        { name: 'spine' },
        { name: 'head' },
        { name: 'leftUpperArm' },
        { name: 'rightUpperArm' }
      ],
      skins: [{ joints: [0, 1, 2, 3, 4] }]
    };
    const parsed = avatar.parseHumanoidFromGltfJson(plainGltf);
    assert.equal(parsed.format, 'gltf');
    assert.equal(avatar.validateHumanoidRig(parsed.boneNodeIndices).valid, true);

    const crateGltf = { nodes: [{ name: 'CrateMesh' }, { name: 'Lid' }] };
    const crateParsed = avatar.parseHumanoidFromGltfJson(crateGltf);
    assert.equal(avatar.validateHumanoidRig(crateParsed.boneNodeIndices).valid, false);
  });
});

describe('detectFacingYaw', () => {
  it('rotates +Z-facing avatars (Eris GLB, VRM 1.0) by PI to face -Z', () => {
    // Facing +Z: left shoulder at +X, right shoulder at -X
    const yaw = avatar.detectFacingYaw(
      { x: 0.16, y: 1.3, z: 0 },
      { x: -0.16, y: 1.3, z: 0 },
      { x: 0, y: 1.46, z: 0 },
      { x: 0, y: 0.92, z: 0 },
      'gltf'
    );
    assert.ok(Math.abs(Math.abs(yaw) - Math.PI) < 1e-4, `expected +-PI, got ${yaw}`);
  });

  it('keeps -Z-facing avatars (VRM 0.x, Robot) at 0 yaw', () => {
    // Facing -Z: left shoulder at -X, right shoulder at +X
    const yaw = avatar.detectFacingYaw(
      { x: -0.16, y: 1.3, z: 0 },
      { x: 0.16, y: 1.3, z: 0 },
      { x: 0, y: 1.46, z: 0 },
      { x: 0, y: 0.92, z: 0 },
      'vrm0'
    );
    assert.ok(Math.abs(yaw) < 1e-4, `expected 0, got ${yaw}`);
  });
});

describe('solveTwoBoneIK', () => {
  it('solves exact bone segment lengths and bends toward pole hint', () => {
    const root = { x: 0, y: 1.3, z: 0 };
    const target = { x: 0, y: 1.3, z: -0.4 };
    const pole = { x: 0, y: -1, z: 0 };
    const l1 = 0.28;
    const l2 = 0.25;
    const res = avatar.solveTwoBoneIK(root, target, pole, l1, l2);

    const d1 = Math.hypot(res.elbow.x - root.x, res.elbow.y - root.y, res.elbow.z - root.z);
    const d2 = Math.hypot(res.end.x - res.elbow.x, res.end.y - res.elbow.y, res.end.z - res.elbow.z);
    assert.ok(Math.abs(d1 - l1) < 1e-4, `upper length mismatch: ${d1} vs ${l1}`);
    assert.ok(Math.abs(d2 - l2) < 1e-4, `lower length mismatch: ${d2} vs ${l2}`);
    assert.ok(res.elbow.y < root.y, 'elbow should bend downward toward pole');
    assert.ok(Math.hypot(res.end.x - target.x, res.end.y - target.y, res.end.z - target.z) < 1e-4);
  });

  it('clamps gracefully without NaN when target is beyond reach or at root', () => {
    const root = { x: 0, y: 1, z: 0 };
    const far = avatar.solveTwoBoneIK(root, { x: 0, y: 1, z: -5 }, { x: 1, y: 0, z: 0 }, 0.3, 0.25);
    assert.ok(Number.isFinite(far.elbow.x) && Number.isFinite(far.elbow.y) && Number.isFinite(far.elbow.z));
    assert.ok(far.reachRatio > 1);

    const zero = avatar.solveTwoBoneIK(root, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }, 0.3, 0.25);
    assert.ok(Number.isFinite(zero.elbow.x) && Number.isFinite(zero.elbow.y) && Number.isFinite(zero.elbow.z));
  });
});

describe('computeAutoScale & computeBodyYaw', () => {
  it('scales eye height to target within safe clamp bounds', () => {
    assert.ok(Math.abs(avatar.computeAutoScale(1.55, 1.60) - (1.60 / 1.55)) < 1e-5);
    assert.equal(avatar.computeAutoScale(0.3, 1.6, 0.5, 2.2), 2.2);
    assert.equal(avatar.computeAutoScale(5.0, 1.6, 0.5, 2.2), 0.5);
  });

  it('holds body yaw inside neck deadzone and follows smoothly outside', () => {
    const held = avatar.computeBodyYaw(0.2, 0, 0.55, 0.016, 8, false);
    assert.equal(held, 0);
    const turned = avatar.computeBodyYaw(1.1, 0, 0.55, 0.1, 8, false);
    assert.ok(turned > 0 && turned < 1.1, `expected partial turn, got ${turned}`);
  });
});

describe('classifyHeadTriangles', () => {
  it('splits head-weighted and body-weighted triangles cleanly', () => {
    // 2 triangles: tri 0 uses vertices 0,1,2 (vertex 2 weighted to head joint 5);
    // tri 1 uses vertices 3,4,5 (all weighted to spine joint 1)
    const indices = [0, 1, 2, 3, 4, 5];
    const skinIndex = [
      1, 0, 0, 0,  1, 0, 0, 0,  5, 0, 0, 0,
      1, 0, 0, 0,  1, 0, 0, 0,  1, 0, 0, 0
    ];
    const skinWeight = [
      1, 0, 0, 0,  1, 0, 0, 0,  0.8, 0.2, 0, 0,
      1, 0, 0, 0,  1, 0, 0, 0,  1, 0, 0, 0
    ];
    const split = avatar.classifyHeadTriangles(indices, skinIndex, skinWeight, new Set([5]), 0.05);
    assert.deepEqual(split.headIndices, [0, 1, 2]);
    assert.deepEqual(split.bodyIndices, [3, 4, 5]);
  });
});

describe('A-Frame component registration & zero networking audit', () => {
  it('registers aw-avatar and aw-mirror without external dependencies or network code', () => {
    const registered = {};
    const mockAFrame = {
      components: registered,
      registerComponent(name, def) { registered[name] = def; }
    };
    const mockThree = {
      Vector3: class { constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z;} },
      Quaternion: class {},
      Matrix4: class {},
      Euler: class {},
      GLTFLoader: class { register() {} }
    };
    avatar.registerComponents(mockAFrame, mockThree);
    assert.ok(registered['aw-avatar'], 'aw-avatar should register');
    assert.ok(registered['aw-mirror'], 'aw-mirror should register');
    assert.equal(registered['aw-avatar'].schema.src.type, 'string');
    assert.equal(registered['aw-mirror'].schema.width.type, 'number');

    // Audit source code: no WebSocket, RTC, fetch, or presence/identity endpoints
    const src = fs.readFileSync(path.join(__dirname, 'avatar.js'), 'utf8');
    assert.equal(/\b(WebSocket|RTCPeerConnection|EventSource|fetch\s*\(|XMLHttpRequest)\b/.test(src), false,
      'avatar.js must not make direct networking/presence requests');
  });
});

describe('parseNodeConstraintsFromGltfJson', () => {
  it('extracts VRMC_node_constraint aim, roll, and rotation definitions', () => {
    const json = {
      nodes: [
        { name: 'UpperArm' },
        { name: 'SleeveAim', extensions: { VRMC_node_constraint: { constraint: { aim: { aimAxis: 'PositiveX', source: 0, weight: 1 } } } } },
        { name: 'ForearmRoll', extensions: { VRMC_node_constraint: { constraint: { roll: { rollAxis: 'X', source: 0, weight: 0.5 } } } } },
        { name: 'CopyRot', extensions: { VRMC_node_constraint: { constraint: { rotation: { source: 0, weight: 0.75 } } } } }
      ]
    };
    const constraints = avatar.parseNodeConstraintsFromGltfJson(json);
    assert.equal(constraints.length, 3);
    assert.deepEqual(constraints[0], { dstNode: 1, srcNode: 0, type: 'aim', aimAxis: 'PositiveX', weight: 1 });
    assert.deepEqual(constraints[1], { dstNode: 2, srcNode: 0, type: 'roll', rollAxis: 'X', weight: 0.5 });
    assert.deepEqual(constraints[2], { dstNode: 3, srcNode: 0, type: 'rotation', weight: 0.75 });
  });
});

describe('computeNaturalElbowPole', () => {
  it('points elbows outward, backward, and slightly downward for left and right arms', () => {
    const fwd = { x: 0, y: 0, z: -1 };
    const right = { x: 1, y: 0, z: 0 };
    const up = { x: 0, y: 1, z: 0 };

    const leftPole = avatar.computeNaturalElbowPole(-1, { x: -0.16, y: 1.3, z: 0 }, { x: -0.25, y: 1.1, z: -0.3 }, fwd, right, up);
    const rightPole = avatar.computeNaturalElbowPole(1, { x: 0.16, y: 1.3, z: 0 }, { x: 0.25, y: 1.1, z: -0.3 }, fwd, right, up);

    assert.ok(leftPole.x < 0, 'left elbow pole should point outward (-X)');
    assert.ok(rightPole.x > 0, 'right elbow pole should point outward (+X)');
    assert.ok(leftPole.z > 0 && rightPole.z > 0, 'elbow poles should point backward (+Z)');
    assert.ok(leftPole.y < 0 && rightPole.y < 0, 'elbow poles should point downward (-Y)');
  });
});

it('guest has only a floating head, with every mesh on the requested camera layer', () => {
  class Object3D {
    children = [];
    position = {set() {}};
    rotation = {};
    layers = {set: value => { this.layer = value; }};
    add(child) { this.children.push(child); }
  }
  class Stub {}
  const three = { Group: Object3D, Mesh: Object3D, Bone: Object3D,
    MeshStandardMaterial: Stub, BoxGeometry: Stub, CylinderGeometry: Stub };
  for (const layer of [0, avatar.THIRD_PERSON_LAYER_DEFAULT]) {
    const {bones, scene} = avatar.buildRobotRig(three, layer);
    assert.deepEqual(Object.keys(bones), ['head']);
    assert.deepEqual(scene.children, [bones.head]);
    assert.ok(bones.head.children.length >= 2);
    assert.ok(bones.head.children.every(m => m.layer === layer));
  }
});
