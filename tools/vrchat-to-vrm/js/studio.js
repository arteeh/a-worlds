(function (root) {
  'use strict';

  const TURNTABLE_BASE_Y = 0.12;
  const TURNTABLE_BASE_Z = -1.65;

  const BONE_GROUPS = [
    {
      label: 'Torso & Head',
      bones: ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftEye', 'rightEye', 'jaw']
    },
    {
      label: 'Left Arm',
      bones: ['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand']
    },
    {
      label: 'Right Arm',
      bones: ['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand']
    },
    {
      label: 'Legs',
      bones: [
        'leftUpperLeg',
        'leftLowerLeg',
        'leftFoot',
        'leftToes',
        'rightUpperLeg',
        'rightLowerLeg',
        'rightFoot',
        'rightToes'
      ]
    },
    {
      label: 'Left Fingers',
      bones: [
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
        'leftLittleDistal'
      ]
    },
    {
      label: 'Right Fingers',
      bones: [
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
      ]
    }
  ];

  const studioState = {
    archive: null,
    activeSourceIdx: 0,
    activeBundle: null,
    activeFbxIdx: 0,
    boneOverrides: {},
    lastResult: null,
    currentBlobUrl: null,
    wearingBlobUrl: null,
    motionMode: 'idle',
    spinning: false,
    spinAngle: Math.PI,
    activeExpression: 'neutral',
    busy: false,
    viewingMirror: false,
    wearReady: false
  };

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  function registerStudioSceneComponents() {
    if (typeof AFRAME === 'undefined') return;
    const THREE = AFRAME.THREE;

    if (!AFRAME.components['aw-forge-studio']) {
      AFRAME.registerComponent('aw-forge-studio', {
        init: function () {
          this._setupDone = false;
          this._onLoaded = this._setupStudio.bind(this);
          if (this.el.hasLoaded) {
            this._setupStudio();
          } else {
            this.el.addEventListener('loaded', this._onLoaded);
          }
        },
        remove: function () {
          this.el.removeEventListener('loaded', this._onLoaded);
        },
        _setupStudio: function () {
          if (this._setupDone) return;
          this._setupDone = true;

          const sceneEl = this.el;
          const gfx =
            root.AWorldsGraphics && typeof root.AWorldsGraphics.getController === 'function'
              ? root.AWorldsGraphics.getController(sceneEl)
              : null;

          if (gfx) {
            gfx.setEnvironment({
              zenith: '#2a3d66',
              horizon: '#7a8fb8',
              nadir: '#192030',
              probeIntensity: 0.72
            });
            gfx.createShadowRig({
              direction: [2.8, 5.2, 3.6],
              color: '#fff2df',
              intensity: 1.55,
              halfSize: 6.5,
              anchor: [0, 0, -1.2]
            });
          }

          const rootGroup = new THREE.Group();
          rootGroup.name = 'aw-forge-architecture';

          const floorCanvas = document.createElement('canvas');
          floorCanvas.width = 512;
          floorCanvas.height = 512;
          const fctx = floorCanvas.getContext('2d');
          const grad = fctx.createRadialGradient(256, 256, 18, 256, 256, 256);
          grad.addColorStop(0, '#222c42');
          grad.addColorStop(0.55, '#171f31');
          grad.addColorStop(1, '#0e1422');
          fctx.fillStyle = grad;
          fctx.fillRect(0, 0, 512, 512);
          fctx.strokeStyle = 'rgba(120, 175, 255, 0.14)';
          fctx.lineWidth = 2;
          for (let r = 64; r <= 240; r += 58) {
            fctx.beginPath();
            fctx.arc(256, 256, r, 0, Math.PI * 2);
            fctx.stroke();
          }
          for (let a = 0; a < 12; a++) {
            const ang = (a / 12) * Math.PI * 2;
            fctx.beginPath();
            fctx.moveTo(256 + Math.cos(ang) * 44, 256 + Math.sin(ang) * 44);
            fctx.lineTo(256 + Math.cos(ang) * 250, 256 + Math.sin(ang) * 250);
            fctx.stroke();
          }
          const floorTex = new THREE.CanvasTexture(floorCanvas);
          if ('colorSpace' in floorTex && THREE.SRGBColorSpace) {
            floorTex.colorSpace = THREE.SRGBColorSpace;
          }

          const floorMat = new THREE.MeshStandardMaterial({
            map: floorTex,
            roughness: 0.52,
            metalness: 0.24
          });
          const floorMesh = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.4, 0.2, 64), floorMat);
          floorMesh.position.set(0, -0.1, 0);
          floorMesh.receiveShadow = true;
          rootGroup.add(floorMesh);

          const rimMat = new THREE.MeshStandardMaterial({
            color: '#2e3c59',
            roughness: 0.42,
            metalness: 0.55
          });
          const outerRim = new THREE.Mesh(new THREE.TorusGeometry(7.15, 0.08, 12, 72), rimMat);
          outerRim.rotation.x = Math.PI / 2;
          outerRim.position.y = 0.04;
          rootGroup.add(outerRim);

          const pillarMat = new THREE.MeshStandardMaterial({
            color: '#1f2a40',
            roughness: 0.55,
            metalness: 0.35
          });
          const stripMat = new THREE.MeshBasicMaterial({ color: '#4cc9f0' });
          for (let i = 0; i < 8; i++) {
            const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
            const px = Math.cos(angle) * 6.55;
            const pz = Math.sin(angle) * 6.55;
            const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.4, 0.28), pillarMat);
            pillar.position.set(px, 2.2, pz);
            pillar.rotation.y = -angle;
            pillar.castShadow = true;
            pillar.receiveShadow = true;
            rootGroup.add(pillar);

            const accent = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3.6, 0.04), stripMat);
            accent.position.set(px * 0.975, 2.1, pz * 0.975);
            accent.rotation.y = -angle;
            rootGroup.add(accent);
          }

          const crown = new THREE.Mesh(new THREE.TorusGeometry(6.55, 0.12, 12, 72), rimMat);
          crown.rotation.x = Math.PI / 2;
          crown.position.y = 4.4;
          rootGroup.add(crown);

          const daisGroup = new THREE.Group();
          daisGroup.position.set(0, 0, TURNTABLE_BASE_Z);
          const daisBaseMat = new THREE.MeshStandardMaterial({
            color: '#1a2335',
            roughness: 0.38,
            metalness: 0.48
          });
          const daisTop = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.04, TURNTABLE_BASE_Y, 48), daisBaseMat);
          daisTop.position.y = TURNTABLE_BASE_Y * 0.5;
          daisTop.receiveShadow = true;
          daisTop.castShadow = true;
          daisGroup.add(daisTop);

          const daisRingMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });
          const daisRing = new THREE.Mesh(new THREE.TorusGeometry(0.93, 0.015, 10, 64), daisRingMat);
          daisRing.rotation.x = Math.PI / 2;
          daisRing.position.y = TURNTABLE_BASE_Y - 0.005;
          daisGroup.add(daisRing);

          const backdropMat = new THREE.MeshStandardMaterial({
            color: '#141d2f',
            roughness: 0.72,
            metalness: 0.15,
            side: THREE.DoubleSide
          });
          const backdrop = new THREE.Mesh(
            new THREE.CylinderGeometry(2.35, 2.35, 3.2, 40, 1, true, Math.PI * 0.72, Math.PI * 0.56),
            backdropMat
          );
          backdrop.position.set(0, 1.6, 0.25);
          backdrop.receiveShadow = true;
          daisGroup.add(backdrop);
          rootGroup.add(daisGroup);

          const studioHolder = document.getElementById('studio-architecture');
          if (studioHolder) {
            studioHolder.setObject3D('mesh', rootGroup);
          }
        }
      });
    }

    if (!AFRAME.components['aw-turntable-driver']) {
      AFRAME.registerComponent('aw-turntable-driver', {
        init: function () {
          this._time = 0;
          this._avatarEl = null;
          this._headEl = null;
          this._forwardVec = new THREE.Vector3();
          this._quat = new THREE.Quaternion();
          this._tposeApplied = false;
        },

        _syncHeadHeight: function (avatarComp) {
          if (!this._headEl || !avatarComp || !avatarComp._bind) return;
          const eyeH = avatarComp._bind.eyeHeight;
          if (Number.isFinite(eyeH) && eyeH > 0.25 && eyeH < 3.0) {
            this._headEl.object3D.position.y = eyeH;
          }
        },

        _applyRestTPose: function (avatarComp) {
          if (!avatarComp || !avatarComp._bind || !avatarComp._bind.rest) return;
          const rest = avatarComp._bind.rest;
          const keys = Object.keys(rest);
          for (let i = 0; i < keys.length; i++) {
            const entry = rest[keys[i]];
            if (!entry || !entry.bone) continue;
            if (entry.localPos) entry.bone.position.copy(entry.localPos);
            if (entry.localQuat) entry.bone.quaternion.copy(entry.localQuat);
          }
          if (avatarComp._wrapper) {
            avatarComp._wrapper.position.set(0, 0, 0);
            avatarComp._wrapper.quaternion.identity();
          }
          if (typeof avatarComp.resetSpringBones === 'function') {
            avatarComp.resetSpringBones();
          }
        },

        tick: function (_time, timeDelta) {
          const dt = Math.min(0.05, Math.max(0.001, (timeDelta || 16.6) / 1000));
          this._time += dt;

          if (!this._avatarEl) this._avatarEl = document.getElementById('preview-avatar');
          if (!this._headEl) this._headEl = document.getElementById('preview-head');
          const avatarComp = this._avatarEl && this._avatarEl.components && this._avatarEl.components['aw-avatar'];

          if (studioState.spinning) {
            studioState.spinAngle = (studioState.spinAngle + dt * 0.62) % (Math.PI * 2);
          }
          this.el.object3D.rotation.y = studioState.spinAngle;

          if (studioState.motionMode === 'jiggle') {
            this.el.object3D.position.x = Math.sin(this._time * 7.2) * 0.16;
            this.el.object3D.position.y = TURNTABLE_BASE_Y + Math.abs(Math.sin(this._time * 7.2)) * 0.045;
          } else {
            this.el.object3D.position.x = 0;
            this.el.object3D.position.y = TURNTABLE_BASE_Y;
          }

          if (!avatarComp || !avatarComp._bind) return;
          this._syncHeadHeight(avatarComp);

          if (studioState.motionMode === 'tpose') {
            avatarComp._standProxy = true;
            this._applyRestTPose(avatarComp);
            this._tposeApplied = true;
            return;
          }

          if (this._tposeApplied || avatarComp._standProxy) {
            avatarComp._standProxy = false;
            this._tposeApplied = false;
          }

          if (this._headEl) {
            if (studioState.motionMode === 'idle') {
              this._headEl.object3D.rotation.set(
                Math.sin(this._time * 0.9) * 0.04,
                Math.sin(this._time * 0.55) * 0.14,
                0
              );
            } else {
              this._headEl.object3D.rotation.set(0, 0, 0);
            }
          }

          if (avatarComp._loco && avatarComp._loco.hasPrev) {
            let speed = 0;
            if (studioState.motionMode === 'walk') speed = 1.35;
            else if (studioState.motionMode === 'jog') speed = 3.15;

            if (speed > 0) {
              this._avatarEl.object3D.updateMatrixWorld(false);
              this._avatarEl.object3D.getWorldQuaternion(this._quat);
              this._forwardVec.set(0, 0, -1).applyQuaternion(this._quat);
              this._forwardVec.y = 0;
              if (this._forwardVec.lengthSq() > 1e-6) this._forwardVec.normalize();
              avatarComp._loco.prevWorldPos.addScaledVector(this._forwardVec, -speed * dt);
            }
          }
        }
      });
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  function setStatus(text, isError) {
    const el = $('status-banner');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.toggle('is-busy', studioState.busy && !isError);
  }

  function getConversionOptions() {
    const titleEl = $('opt-title');
    const authorEl = $('opt-author');
    const maxTexEl = $('opt-max-tex');
    const fmtEl = $('opt-tex-format');
    const shaderEl = $('opt-shader');
    const tposeEl = $('opt-tpose');
    const physEl = $('opt-physics');
    const exprEl = $('opt-expressions');
    const stripEl = $('opt-strip-morphs');

    return {
      title: titleEl ? titleEl.value.trim() : '',
      author: authorEl ? authorEl.value.trim() : '',
      maxTextureSize: maxTexEl ? Number(maxTexEl.value) || 1024 : 1024,
      textureFormat: fmtEl ? fmtEl.value : 'auto',
      shaderMode: shaderEl ? shaderEl.value : 'auto',
      enforceTPose: tposeEl ? tposeEl.checked : true,
      convertPhysics: physEl ? physEl.checked : true,
      convertExpressions: exprEl ? exprEl.checked : true,
      removeUnusedMorphTargets: stripEl ? stripEl.checked : true,
      fbxIndex: studioState.activeFbxIdx,
      boneOverrides: Object.assign({}, studioState.boneOverrides)
    };
  }

  function populateSourceSelectors() {
    const srcWrap = $('source-select-wrap');
    const srcSel = $('source-select');
    const fbxWrap = $('fbx-select-wrap');
    const fbxSel = $('fbx-select');

    if (srcWrap && srcSel && studioState.archive) {
      srcSel.innerHTML = '';
      const sources = studioState.archive.sources || [];
      for (let i = 0; i < sources.length; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = sources[i].label;
        if (i === studioState.activeSourceIdx) opt.selected = true;
        srcSel.appendChild(opt);
      }
      srcWrap.hidden = sources.length <= 1;
    }

    if (fbxWrap && fbxSel && studioState.activeBundle) {
      fbxSel.innerHTML = '';
      const fbxList = studioState.activeBundle.fbxFiles || [];
      for (let i = 0; i < fbxList.length; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        const shortName = fbxList[i].pathname.split('/').pop() || fbxList[i].pathname;
        opt.textContent = shortName + ' (' + formatBytes(fbxList[i].size) + ')';
        if (i === studioState.activeFbxIdx) opt.selected = true;
        fbxSel.appendChild(opt);
      }
      fbxWrap.hidden = fbxList.length <= 1;
    }

    const blendNote = $('blend-tip-badge');
    if (blendNote) {
      blendNote.hidden = !(studioState.archive && studioState.archive.hasBlendFiles);
    }
  }

  function renderCompatibilityReport(result) {
    const card = $('report-card');
    if (!card || !result) return;
    const r = result.report;
    card.hidden = false;

    const badge = $('report-verdict');
    if (badge) {
      badge.textContent = r.vrm1Valid
        ? r.sharingReady
          ? 'VRM 1.0 Valid · A-Worlds Ready'
          : 'VRM 1.0 Valid'
        : 'Needs Bone Fixes';
      badge.className = 'verdict-pill ' + (r.vrm1Valid ? 'ok' : 'warn');
    }

    const grid = $('report-metrics');
    if (grid) {
      const rows = [
        ['File Size', formatBytes(r.byteLength)],
        ['Triangles', r.triangles.toLocaleString()],
        ['Materials', String(r.materials)],
        ['Textures', r.textures + (r.maxTextureDimension ? ' (max ' + r.maxTextureDimension + 'px)' : '')],
        ['Humanoid Bones', r.requiredBoneCount + '/' + r.requiredTotal + ' req · ' + r.mappedBoneCount + ' total'],
        ['Height / Facing', r.heightMeters + ' m · ' + r.facing],
        ['Expressions', String(r.expressionCount)],
        ['SpringBones', r.springCount + ' chains · ' + r.springJointCount + ' joints']
      ];
      grid.innerHTML = '';
      for (let i = 0; i < rows.length; i++) {
        const cell = document.createElement('div');
        cell.className = 'metric-cell';
        const k = document.createElement('span');
        k.className = 'metric-label';
        k.textContent = rows[i][0];
        const v = document.createElement('strong');
        v.className = 'metric-val';
        v.textContent = rows[i][1];
        cell.appendChild(k);
        cell.appendChild(v);
        grid.appendChild(cell);
      }
    }

    const notesEl = $('report-notes');
    if (notesEl) {
      notesEl.innerHTML = '';
      const allNotes = r.errors
        .map(function (e) {
          return { kind: 'error', text: e };
        })
        .concat(
          r.warnings.map(function (w) {
            return { kind: 'warn', text: w };
          })
        );
      notesEl.hidden = allNotes.length === 0;
      for (let i = 0; i < allNotes.length; i++) {
        const li = document.createElement('li');
        li.className = 'note-' + allNotes[i].kind;
        li.textContent = allNotes[i].text;
        notesEl.appendChild(li);
      }
    }
  }

  function renderExpressionBar(result) {
    const bar = $('expression-buttons');
    const wrap = $('expression-bar-wrap');
    if (!bar || !wrap) return;
    bar.innerHTML = '';
    const presets = (result && result.report && result.report.expressionPresets) || [];
    wrap.hidden = presets.length === 0;
    if (presets.length === 0) return;

    const list = ['neutral'].concat(
      presets.filter(function (p) {
        return p !== 'neutral';
      })
    );
    for (let i = 0; i < list.length; i++) {
      const name = list[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn expr-pill' + (studioState.activeExpression === name ? ' active' : '');
      btn.textContent = name;
      btn.dataset.expr = name;
      btn.addEventListener('click', function () {
        setPreviewExpression(name);
      });
      bar.appendChild(btn);
    }
  }

  function renderBoneInspector(result) {
    const body = $('bone-inspector-body');
    if (!body || !result) return;
    body.innerHTML = '';

    const requiredSet = new Set(root.AWVrmRig.REQUIRED_HUMANOID_BONES);
    const mapped = result.mappedBoneNames || {};
    const boneNames = Array.from(new Set(result.allBoneNames || []));

    for (let g = 0; g < BONE_GROUPS.length; g++) {
      const grp = BONE_GROUPS[g];
      const sec = document.createElement('div');
      sec.className = 'bone-group';

      const heading = document.createElement('div');
      heading.className = 'bone-group-title';
      heading.textContent = grp.label;
      sec.appendChild(heading);

      for (let i = 0; i < grp.bones.length; i++) {
        const vrmBone = grp.bones[i];
        const isReq = requiredSet.has(vrmBone);
        const curName =
          studioState.boneOverrides[vrmBone] !== undefined ? studioState.boneOverrides[vrmBone] : mapped[vrmBone] || '';

        const row = document.createElement('div');
        row.className = 'bone-row' + (isReq && !curName ? ' is-missing' : '');

        const lbl = document.createElement('span');
        lbl.className = 'bone-key';
        lbl.textContent = vrmBone + (isReq ? ' *' : '');
        row.appendChild(lbl);

        const sel = document.createElement('select');
        sel.className = 'bone-select';
        sel.dataset.vrmBone = vrmBone;

        const noneOpt = document.createElement('option');
        noneOpt.value = '';
        noneOpt.textContent = '(unmapped)';
        sel.appendChild(noneOpt);

        for (let b = 0; b < boneNames.length; b++) {
          const opt = document.createElement('option');
          opt.value = boneNames[b];
          opt.textContent = boneNames[b];
          if (boneNames[b] === curName) opt.selected = true;
          sel.appendChild(opt);
        }

        sel.addEventListener('change', function () {
          studioState.boneOverrides[vrmBone] = sel.value;
        });

        row.appendChild(sel);
        sec.appendChild(row);
      }

      body.appendChild(sec);
    }
  }

  function loadAvatarIntoPreview(vrmBytes) {
    return new Promise(function (resolve) {
      const previewEl = $('preview-avatar');
      if (!previewEl) {
        resolve(false);
        return;
      }

      if (studioState.currentBlobUrl && studioState.currentBlobUrl !== studioState.wearingBlobUrl) {
        URL.revokeObjectURL(studioState.currentBlobUrl);
      }

      const blob = new Blob([vrmBytes], { type: 'model/gltf-binary' });
      const blobUrl = URL.createObjectURL(blob);
      studioState.currentBlobUrl = blobUrl;

      if (root.AWorldsAvatar && typeof root.AWorldsAvatar.setCachedBuffer === 'function') {
        root.AWorldsAvatar.setCachedBuffer(
          blobUrl,
          vrmBytes.buffer.slice(vrmBytes.byteOffset, vrmBytes.byteOffset + vrmBytes.byteLength)
        );
      }

      let settled = false;
      const timer = setTimeout(function () {
        if (!settled) {
          settled = true;
          previewEl.removeEventListener('aw-avatar-loaded', onLoaded);
          resolve(true);
        }
      }, 10000);

      function onLoaded() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        previewEl.removeEventListener('aw-avatar-loaded', onLoaded);
        const comp = previewEl.components && previewEl.components['aw-avatar'];
        if (comp && comp._bind && $('preview-head')) {
          $('preview-head').object3D.position.y = comp._bind.eyeHeight || 1.5;
        }
        resolve(true);
      }

      previewEl.addEventListener('aw-avatar-loaded', onLoaded);
      previewEl.setAttribute('aw-avatar', 'src', blobUrl);
    });
  }

  function setPreviewExpression(name) {
    studioState.activeExpression = name || 'neutral';
    const previewEl = $('preview-avatar');
    const comp = previewEl && previewEl.components && previewEl.components['aw-avatar'];
    if (comp) {
      if (typeof comp.clearExpressions === 'function') comp.clearExpressions();
      if (studioState.activeExpression !== 'neutral' && typeof comp.setExpression === 'function') {
        comp.setExpression(studioState.activeExpression, 1);
      }
    }
    const pills = document.querySelectorAll('.expr-pill');
    for (let i = 0; i < pills.length; i++) {
      pills[i].classList.toggle('active', pills[i].dataset.expr === studioState.activeExpression);
    }
  }

  function setMotionMode(mode) {
    studioState.motionMode = mode || 'idle';
    const btns = document.querySelectorAll('[data-motion]');
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].dataset.motion === studioState.motionMode);
    }
  }

  function toggleSpin(forceVal) {
    studioState.spinning = forceVal !== undefined ? Boolean(forceVal) : !studioState.spinning;
    const btn = $('btn-spin');
    if (btn) btn.classList.toggle('active', studioState.spinning);
  }

  function wearInStudio() {
    if (!studioState.lastResult || !studioState.currentBlobUrl) return false;
    const rigEl = $('rig');
    if (!rigEl) return false;

    if (studioState.wearingBlobUrl && studioState.wearingBlobUrl !== studioState.currentBlobUrl) {
      URL.revokeObjectURL(studioState.wearingBlobUrl);
    }
    const blob = new Blob([studioState.lastResult.bytes], { type: 'model/gltf-binary' });
    const wearUrl = URL.createObjectURL(blob);
    studioState.wearingBlobUrl = wearUrl;
    const wearBytes = studioState.lastResult.bytes;
    if (root.AWorldsAvatar && typeof root.AWorldsAvatar.setCachedBuffer === 'function') {
      root.AWorldsAvatar.setCachedBuffer(
        wearUrl,
        wearBytes.buffer.slice(wearBytes.byteOffset, wearBytes.byteOffset + wearBytes.byteLength)
      );
    }

    studioState.wearReady = false;
    const onWearLoaded = function () {
      if (studioState.wearingBlobUrl !== wearUrl) {
        rigEl.removeEventListener('aw-avatar-loaded', onWearLoaded);
        return;
      }
      rigEl.removeEventListener('aw-avatar-loaded', onWearLoaded);
      studioState.wearReady = true;
      setStatus('Wearing "' + studioState.lastResult.title + '" in Studio! Check yourself in the mirror.');
    };
    rigEl.addEventListener('aw-avatar-loaded', onWearLoaded);
    rigEl.setAttribute('aw-avatar', 'src', wearUrl);
    const resetBtn = $('btn-reset-wear');
    if (resetBtn) resetBtn.hidden = false;
    focusMirrorView(true);
    setStatus('Equipping "' + studioState.lastResult.title + '" onto your studio rig...');
    return true;
  }

  function resetWearInStudio() {
    const rigEl = $('rig');
    if (!rigEl) return;
    rigEl.setAttribute('aw-avatar', 'src', '');
    if (studioState.wearingBlobUrl && studioState.wearingBlobUrl !== studioState.currentBlobUrl) {
      URL.revokeObjectURL(studioState.wearingBlobUrl);
    }
    studioState.wearingBlobUrl = null;
    studioState.wearReady = false;
    const resetBtn = $('btn-reset-wear');
    if (resetBtn) resetBtn.hidden = true;
    focusMirrorView(false);
    setStatus('Reset player avatar to default.');
  }

  function focusMirrorView(toMirror) {
    studioState.viewingMirror = Boolean(toMirror);
    const rigEl = $('rig');
    const camEl = $('camera');
    if (!rigEl || !camEl) return;
    const lc = camEl.components && camEl.components['look-controls'];
    if (toMirror) {
      rigEl.object3D.position.set(1.45, 0, 0.35);
      if (lc && lc.yawObject && lc.pitchObject) {
        lc.yawObject.rotation.y = -0.45;
        lc.pitchObject.rotation.x = -0.04;
      }
    } else {
      rigEl.object3D.position.set(0, 0, 1.35);
      if (lc && lc.yawObject && lc.pitchObject) {
        lc.yawObject.rotation.y = 0;
        lc.pitchObject.rotation.x = -0.05;
      }
    }
    const mirrorBtn = $('btn-view-mirror');
    if (mirrorBtn) {
      mirrorBtn.textContent = studioState.viewingMirror ? 'View Turntable' : 'View Mirror';
    }
  }

  function downloadCurrentVrm() {
    if (!studioState.lastResult) return false;
    const blob = new Blob([studioState.lastResult.bytes], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = studioState.lastResult.filename || 'avatar.vrm';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 2000);
    return true;
  }

  async function runConversion(resetTitle) {
    if (!studioState.activeBundle || studioState.busy) return null;
    studioState.busy = true;
    setStatus('Converting avatar...');

    try {
      const bundle = studioState.activeBundle;
      const fbxList = bundle.fbxFiles || [];
      const glbList = bundle.glbFiles || [];
      const selected = fbxList[studioState.activeFbxIdx] || glbList[0];

      if (resetTitle && selected && $('opt-title')) {
        const autoName = root.AWVrmUnpack.getBaseNameNoExt(selected.pathname).replace(/[_-]+/g, ' ').trim();
        $('opt-title').value = autoName;
      }

      const opts = getConversionOptions();
      const result = await root.AWVrmRig.convertBundleToVrm(bundle, opts, function (msg) {
        setStatus(msg);
      });

      studioState.lastResult = result;
      studioState.activeExpression = 'neutral';
      studioState.spinAngle = Math.PI;
      setMotionMode('idle');

      renderCompatibilityReport(result);
      renderExpressionBar(result);
      renderBoneInspector(result);

      const testDock = $('studio-test-dock');
      if (testDock) testDock.hidden = false;
      const dlBtn = $('btn-download');
      if (dlBtn) dlBtn.disabled = false;
      const wearBtn = $('btn-wear');
      if (wearBtn) wearBtn.disabled = false;
      const rebuildBtn = $('btn-rebuild');
      if (rebuildBtn) rebuildBtn.disabled = false;
      const boneBtn = $('btn-open-bones');
      if (boneBtn) boneBtn.disabled = false;

      setStatus('Loading "' + result.title + '" onto studio turntable...');
      await loadAvatarIntoPreview(result.bytes);
      focusMirrorView(false);

      studioState.busy = false;
      setStatus(
        'Ready: ' +
          result.title +
          ' (' +
          formatBytes(result.bytes.byteLength) +
          ', ' +
          result.report.mappedBoneCount +
          ' bones, ' +
          result.report.expressionCount +
          ' exprs, ' +
          result.report.springCount +
          ' springs)'
      );
      return result;
    } catch (err) {
      studioState.busy = false;
      setStatus('Conversion error: ' + (err && err.message ? err.message : String(err)), true);
      throw err;
    }
  }

  async function selectSourceIndex(index) {
    if (!studioState.archive || !studioState.archive.sources[index]) return null;
    studioState.activeSourceIdx = index;
    studioState.activeFbxIdx = 0;
    studioState.boneOverrides = {};
    studioState.busy = true;
    setStatus('Loading package source...');
    try {
      studioState.activeBundle = await studioState.archive.sources[index].load();
      populateSourceSelectors();
      studioState.busy = false;
      return await runConversion(true);
    } catch (err) {
      studioState.busy = false;
      setStatus('Package error: ' + (err && err.message ? err.message : String(err)), true);
      throw err;
    }
  }

  async function handleFileInput(fileList) {
    if (!fileList || fileList.length === 0) return null;
    if (studioState.busy) return null;
    studioState.busy = true;
    setStatus('Inspecting dropped files...');
    try {
      const archive = await root.AWVrmUnpack.ingestFiles(fileList, function (msg) {
        setStatus(msg);
      });
      studioState.archive = archive;
      studioState.activeSourceIdx = 0;
      studioState.activeFbxIdx = 0;
      studioState.boneOverrides = {};
      studioState.activeBundle = await archive.sources[0].load();
      populateSourceSelectors();
      studioState.busy = false;
      return await runConversion(true);
    } catch (err) {
      studioState.busy = false;
      setStatus('Load error: ' + (err && err.message ? err.message : String(err)), true);
      throw err;
    }
  }

  function wireHud() {
    const fileInput = $('file-input');
    const dropZone = $('drop-zone');
    const overlay = $('drag-overlay');

    if (dropZone && fileInput) {
      dropZone.addEventListener('click', function () {
        fileInput.click();
      });
      dropZone.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      fileInput.addEventListener('change', function () {
        if (fileInput.files && fileInput.files.length > 0) {
          handleFileInput(fileInput.files).catch(function () {});
          fileInput.value = '';
        }
      });
    }

    let dragDepth = 0;
    window.addEventListener('dragenter', function (e) {
      e.preventDefault();
      dragDepth++;
      if (overlay) overlay.classList.add('visible');
    });
    window.addEventListener('dragover', function (e) {
      e.preventDefault();
    });
    window.addEventListener('dragleave', function (e) {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 && overlay) overlay.classList.remove('visible');
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      if (overlay) overlay.classList.remove('visible');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFileInput(e.dataTransfer.files).catch(function () {});
      }
    });

    const srcSel = $('source-select');
    if (srcSel) {
      srcSel.addEventListener('change', function () {
        selectSourceIndex(Number(srcSel.value) || 0).catch(function () {});
      });
    }

    const fbxSel = $('fbx-select');
    if (fbxSel) {
      fbxSel.addEventListener('change', function () {
        studioState.activeFbxIdx = Number(fbxSel.value) || 0;
        studioState.boneOverrides = {};
        runConversion(true).catch(function () {});
      });
    }

    const rebuildBtn = $('btn-rebuild');
    if (rebuildBtn) {
      rebuildBtn.addEventListener('click', function () {
        runConversion(false).catch(function () {});
      });
    }

    const rebuildFromBones = $('btn-bones-rebuild');
    if (rebuildFromBones) {
      rebuildFromBones.addEventListener('click', function () {
        const modal = $('bone-modal');
        if (modal) modal.hidden = true;
        runConversion(false).catch(function () {});
      });
    }

    const dlBtn = $('btn-download');
    if (dlBtn) dlBtn.addEventListener('click', downloadCurrentVrm);
    const dockDlBtn = $('btn-dock-download');
    if (dockDlBtn) dockDlBtn.addEventListener('click', downloadCurrentVrm);

    const wearBtn = $('btn-wear');
    if (wearBtn) wearBtn.addEventListener('click', wearInStudio);
    const dockWearBtn = $('btn-dock-wear');
    if (dockWearBtn) dockWearBtn.addEventListener('click', wearInStudio);

    const resetBtn = $('btn-reset-wear');
    if (resetBtn) resetBtn.addEventListener('click', resetWearInStudio);

    const mirrorBtn = $('btn-view-mirror');
    if (mirrorBtn) {
      mirrorBtn.addEventListener('click', function () {
        focusMirrorView(!studioState.viewingMirror);
      });
    }

    const spinBtn = $('btn-spin');
    if (spinBtn) {
      spinBtn.addEventListener('click', function () {
        toggleSpin();
      });
    }

    const motionBtns = document.querySelectorAll('[data-motion]');
    for (let i = 0; i < motionBtns.length; i++) {
      motionBtns[i].addEventListener('click', function () {
        setMotionMode(this.dataset.motion);
      });
    }

    const drawer = $('studio-drawer');
    const toggleBtn = $('btn-toggle-drawer');
    const expandBtn = $('btn-expand-drawer');
    if (drawer && toggleBtn && expandBtn) {
      toggleBtn.addEventListener('click', function () {
        drawer.classList.add('collapsed');
        expandBtn.hidden = false;
      });
      expandBtn.addEventListener('click', function () {
        drawer.classList.remove('collapsed');
        expandBtn.hidden = true;
      });
    }

    const openBones = $('btn-open-bones');
    const closeBones = $('btn-close-bones');
    const boneModal = $('bone-modal');
    if (openBones && boneModal) {
      openBones.addEventListener('click', function () {
        boneModal.hidden = false;
      });
    }
    if (closeBones && boneModal) {
      closeBones.addEventListener('click', function () {
        boneModal.hidden = true;
      });
    }
  }

  registerStudioSceneComponents();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireHud);
  } else {
    wireHud();
  }

  root.AWVrmStudio = {
    state: studioState,
    loadFiles: handleFileInput,
    selectSource: selectSourceIndex,
    rebuild: function () {
      return runConversion(false);
    },
    setMotion: setMotionMode,
    setExpression: setPreviewExpression,
    setSpin: toggleSpin,
    wearInStudio,
    resetWearInStudio,
    focusMirrorView,
    downloadVrm: downloadCurrentVrm,
    getLastResult: function () {
      return studioState.lastResult;
    }
  };
})(window);
