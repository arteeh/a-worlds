import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  buildGlb,
  parseGlb,
  inspectVrmBuffer,
  wrapGlbAsVrm1,
  matchHumanoidBoneName,
  readImageDimensions,
  REQUIRED_HUMANOID_BONES
} from './vrm-tool.mjs';

const require = createRequire(import.meta.url);
const avatar = require('../../libraries/avatar/avatar.js');

/**
 * Builds a minimal valid binary GLB with all 15 required VRM 1.0 humanoid bones
 * in a clean +Z-facing T-pose, grounded at Y = 0.0, height = 1.65 m.
 */
function makeSyntheticHumanoidGlb(mutateJson = null) {
  // 3 vertices forming a triangle spanning y = 0..1.65
  const pos = new Float32Array([
    -0.2, 0.0, 0.0,
     0.2, 0.0, 0.0,
     0.0, 1.65, 0.0
  ]);
  const bin = new Uint8Array(pos.buffer.slice(0));

  const nodes = [
    { name: 'hips', translation: [0, 0.9, 0], children: [1, 4, 7] },                   // 0
    { name: 'spine', translation: [0, 0.15, 0], children: [2, 10, 13] },               // 1
    { name: 'neck', translation: [0, 0.35, 0], scale: [1, 0.99999994, 1], children: [3] }, // 2
    { name: 'head', translation: [0, 0.1, 0] },                                         // 3
    { name: 'leftUpperLeg', translation: [0.1, -0.02, 0], children: [5] },             // 4
    { name: 'leftLowerLeg', translation: [0, -0.42, 0], children: [6] },               // 5
    { name: 'leftFoot', translation: [0, -0.4, 0] },                                    // 6
    { name: 'rightUpperLeg', translation: [-0.1, -0.02, 0], children: [8] },           // 7
    { name: 'rightLowerLeg', translation: [0, -0.42, 0], children: [9] },              // 8
    { name: 'rightFoot', translation: [0, -0.4, 0] },                                   // 9
    { name: 'leftUpperArm', translation: [0.18, 0.3, 0], children: [11] },             // 10
    { name: 'leftLowerArm', translation: [0.26, 0, 0], children: [12] },               // 11
    { name: 'leftHand', translation: [0.24, 0, 0] },                                    // 12
    { name: 'rightUpperArm', translation: [-0.18, 0.3, 0], children: [14] },           // 13
    { name: 'rightLowerArm', translation: [-0.26, 0, 0], children: [15] },             // 14
    { name: 'rightHand', translation: [-0.24, 0, 0] },                                  // 15
    { name: 'Body', mesh: 0, skin: 0 }                                                  // 16
  ];

  const json = {
    asset: { version: '2.0', generator: 'synthetic-test' },
    scene: 0,
    scenes: [{ nodes: [0, 16] }],
    nodes,
    skins: [{ joints: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] }],
    meshes: [{
      name: 'Body',
      primitives: [{ attributes: { POSITION: 0 } }]
    }],
    accessors: [{
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: 'VEC3',
      min: [-0.2, 0.0, 0.0],
      max: [0.2, 1.65, 0.0]
    }],
    bufferViews: [{
      buffer: 0,
      byteOffset: 0,
      byteLength: bin.byteLength
    }],
    buffers: [{ byteLength: bin.byteLength }]
  };

  if (mutateJson) mutateJson(json);
  return buildGlb(json, bin);
}

describe('matchHumanoidBoneName', () => {
  it('matches canonical VRM 1.0, VRoid, Mixamo, and Blender bone names', () => {
    assert.equal(matchHumanoidBoneName('hips'), 'hips');
    assert.equal(matchHumanoidBoneName('leftThumbMetacarpal'), 'leftThumbMetacarpal');
    assert.equal(matchHumanoidBoneName('J_Bip_L_UpperArm'), 'leftUpperArm');
    assert.equal(matchHumanoidBoneName('mixamorig:RightForeArm'), 'rightLowerArm');
    assert.equal(matchHumanoidBoneName('thigh.L'), 'leftUpperLeg');
    assert.equal(matchHumanoidBoneName('J_Sec_Hair1_01'), null);
    assert.equal(matchHumanoidBoneName('LeftArm_Twist'), null);
  });
});

describe('GLB parsing and wrapping to VRM 1.0', () => {
  it('wraps a valid humanoid GLB into a spec-compliant VRM 1.0 recognized by aw-avatar', () => {
    const glb = makeSyntheticHumanoidGlb((json) => {
      json.extensionsUsed = ['KHR_lights_punctual'];
      json.extensionsRequired = ['KHR_lights_punctual'];
      json.extensions = {
        KHR_lights_punctual: { lights: [{ type: 'point', color: [1, 1, 1], intensity: 1 }] }
      };
      json.nodes[3].extensions = { KHR_lights_punctual: { light: 0 } };
    });

    const wrapped = wrapGlbAsVrm1(glb, {
      name: 'Test Avatar',
      author: 'Test Author',
      version: '1.0'
    });

    assert.equal(wrapped.normalizedScaleNodes, 1);
    assert.equal(wrapped.report.ok, true);
    assert.equal(wrapped.report.format, 'vrm1');
    assert.equal(wrapped.report.vrm1Valid, true);
    assert.equal(wrapped.report.sharingPublicReady, true);
    assert.equal(wrapped.report.sharingNearbyReady, true);
    assert.equal(wrapped.report.stats.requiredBoneCount, REQUIRED_HUMANOID_BONES.length);
    assert.equal(wrapped.report.stats.facing, '+Z');
    assert.equal(wrapped.report.meta.allowRedistribution, false);
    assert.equal(wrapped.report.meta.avatarPermission, 'onlyAuthor');

    const { json } = parseGlb(wrapped.bytes);
    assert.ok(json.extensionsUsed.includes('VRMC_vrm'));
    assert.equal(json.extensionsRequired, undefined);
    assert.equal(json.extensions.VRMC_vrm.firstPerson.meshAnnotations.length, 1);
    assert.deepEqual(json.extensions.VRMC_vrm.firstPerson.meshAnnotations[0], { node: 16, type: 'auto' });

    // Cross-check with A-Worlds runtime avatar parser
    const parsedAvatar = avatar.parseHumanoidFromGltfJson(json);
    assert.equal(parsedAvatar.format, 'vrm1');
    assert.equal(avatar.validateHumanoidRig(parsedAvatar.boneNodeIndices).valid, true);
  });

  it('strips cameras and optional lights/animations when requested', () => {
    const glb = makeSyntheticHumanoidGlb((json) => {
      json.cameras = [{ type: 'perspective', perspective: { yfov: 0.7, znear: 0.1 } }];
      json.nodes[3].camera = 0;
      json.animations = [{ name: 'Idle', channels: [], samplers: [] }];
      json.extensionsUsed = ['KHR_lights_punctual'];
      json.extensions = { KHR_lights_punctual: { lights: [{ type: 'point' }] } };
      json.nodes[3].extensions = { KHR_lights_punctual: { light: 0 } };
    });

    const wrapped = wrapGlbAsVrm1(glb, {
      name: 'Clean Avatar',
      author: 'Tester',
      stripLights: true,
      stripAnimations: true
    });

    assert.equal(wrapped.report.ok, true);
    assert.equal(wrapped.report.stats.cameras, 0);
    assert.equal(wrapped.report.stats.animations, 0);
    assert.equal(wrapped.report.stats.lights, 0);
    assert.equal(wrapped.report.sharingPublicReady, true);
  });

  it('rejects wrapping when required humanoid bones or hierarchy are invalid', () => {
    const missingBone = makeSyntheticHumanoidGlb((json) => {
      json.nodes[15].name = 'NotAHand';
    });
    assert.throws(() => wrapGlbAsVrm1(missingBone), /Missing required VRM 1\.0 humanoid bone: rightHand/);

    const brokenChain = makeSyntheticHumanoidGlb((json) => {
      // Attach leftFoot directly to hips, bypassing leftUpperLeg/leftLowerLeg
      json.nodes[5].children = [];
      json.nodes[0].children.push(6);
    });
    assert.throws(() => wrapGlbAsVrm1(brokenChain), /not a descendant of "leftLowerLeg"/);

    const nonUniformScale = makeSyntheticHumanoidGlb((json) => {
      json.nodes[1].scale = [1, 1.5, 1];
    });
    assert.throws(() => wrapGlbAsVrm1(nonUniformScale), /non-uniform scale/);
  });
});

describe('inspectVrmBuffer spec & A-Worlds sharing checks', () => {
  it('flags invalid VRMC_vrm meta and firstPerson annotations', () => {
    const wrapped = wrapGlbAsVrm1(makeSyntheticHumanoidGlb(), { name: 'Valid', author: 'A' });
    const { json, bin } = parseGlb(wrapped.bytes);
    json.extensions.VRMC_vrm.meta.authors = [];
    json.extensions.VRMC_vrm.meta.avatarPermission = 'public';
    json.extensions.VRMC_vrm.firstPerson.meshAnnotations = [{ node: 0, type: 'bogus' }];
    const report = inspectVrmBuffer(buildGlb(json, bin));

    assert.equal(report.ok, false);
    assert.equal(report.vrm1Valid, false);
    assert.ok(report.errors.some((e) => e.includes('meta.authors')));
    assert.ok(report.errors.some((e) => e.includes('avatarPermission')));
    assert.ok(report.errors.some((e) => e.includes('no mesh')));
    assert.ok(report.errors.some((e) => e.includes('invalid')));
  });

  it('flags MToon, SpringBone, Draco, external URIs, and over-budget geometry for aw-sharing', () => {
    const wrapped = wrapGlbAsVrm1(makeSyntheticHumanoidGlb(), { name: 'Toon', author: 'A' });
    const { json, bin } = parseGlb(wrapped.bytes);
    json.extensionsUsed.push('VRMC_materials_mtoon', 'VRMC_springBone', 'KHR_draco_mesh_compression');
    json.images = [{ uri: 'https://example.com/tex.png' }];
    json.accessors[0].count = 160000; // > 65536 verts and > 50000 tris
    const report = inspectVrmBuffer(buildGlb(json, bin));

    assert.equal(report.vrm1Valid, true);
    assert.equal(report.sharingPublicReady, false);
    assert.equal(report.sharingNearbyReady, false);
    assert.ok(report.extensions.unsupportedForSharing.includes('VRMC_materials_mtoon'));
    assert.ok(report.extensions.unsupportedForSharing.includes('VRMC_springBone'));
    assert.ok(report.sharingIssues.some((s) => s.includes('URI')));
    assert.ok(report.sharingIssues.some((s) => s.includes('Triangle count')));
  });

  it('reads PNG dimensions from header bytes', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(png.buffer);
    dv.setUint32(16, 1024, false);
    dv.setUint32(20, 512, false);
    assert.deepEqual(readImageDimensions(png, 'image/png'), { width: 1024, height: 512, format: 'image/png' });
  });
});
