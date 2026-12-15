(function (root, factory) {
  'use strict';
  const api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : (typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null),
    root
  );
  if (root && typeof root === 'object') {
    root.AWorldsAvatarStand = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (AFRAME, THREE_GLOBAL, globalRoot) {
  'use strict';

  const MAX_CONCURRENT_LOADS = 3;
  const MAX_DISTANT_RENDERS_PER_FRAME = 2;
  const DEFAULT_PROXY_Z = 1.55;
  const PLINTH_HEIGHT = 0.14;
  const THIRD_PERSON_LAYER = 10;
  const FIRST_PERSON_ONLY_LAYER = 11;

  let localMirrorGuard = false;
  const sceneCoordinators = new WeakMap();

  function isMirrorRendering() {
    const avatarApi = globalRoot && globalRoot.AWorldsAvatar;
    if (avatarApi && typeof avatarApi.isMirrorRendering === 'function') {
      return avatarApi.isMirrorRendering();
    }
    return localMirrorGuard;
  }

  function setMirrorRendering(active) {
    const avatarApi = globalRoot && globalRoot.AWorldsAvatar;
    if (avatarApi && typeof avatarApi.setMirrorRendering === 'function') {
      avatarApi.setMirrorRendering(active);
      return;
    }
    localMirrorGuard = !!active;
  }

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function normalizeUrl(url) {
    const raw = (url || '').trim();
    if (!raw) return '';
    try {
      if (typeof window !== 'undefined' && window.location && window.location.href) {
        return new URL(raw, window.location.href).href;
      }
    } catch (_err) {
    }
    return raw;
  }

  function disposeObject3D(rootObj) {
    if (!rootObj) return;
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    rootObj.traverse(function (obj) {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < mats.length; i++) {
          const mat = mats[i];
          if (!mat) continue;
          materials.add(mat);
          const keys = Object.keys(mat);
          for (let k = 0; k < keys.length; k++) {
            const val = mat[keys[k]];
            if (val && val.isTexture) textures.add(val);
          }
        }
      }
    });

    textures.forEach(function (tex) { if (tex.dispose) tex.dispose(); });
    materials.forEach(function (mat) { if (mat.dispose) mat.dispose(); });
    geometries.forEach(function (geo) { if (geo.dispose) geo.dispose(); });
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function fitText(ctx, text, maxWidth) {
    const str = String(text || '');
    if (!str) return '';
    if (ctx.measureText(str).width <= maxWidth) return str;
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(str.slice(0, mid) + '...').width <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo > 0 ? str.slice(0, lo) + '...' : '...';
  }

  function createPlaqueCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 176;
    return canvas;
  }

  function paintPlaqueCanvas(canvas, opts) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const accent = opts.accentColor || '#5eead4';
    const title = opts.name || 'Avatar';
    const metaParts = [];
    if (opts.author) metaParts.push(opts.author);
    if (opts.license) metaParts.push(opts.license);
    const subtitle = metaParts.join(' · ');

    ctx.clearRect(0, 0, w, h);

    drawRoundedRect(ctx, 6, 6, w - 12, h - 12, 22);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.stroke();

    drawRoundedRect(ctx, 20, 26, 8, h - 52, 4);
    ctx.fillStyle = accent;
    ctx.fill();

    let statusText = '';
    let statusBg = '';
    let statusFg = '';
    if (opts.loadState === 'loading') {
      statusText = 'Loading...';
      statusBg = 'rgba(94, 234, 212, 0.16)';
      statusFg = accent;
    } else if (opts.loadState === 'error') {
      statusText = 'Load failed';
      statusBg = 'rgba(248, 113, 113, 0.22)';
      statusFg = '#fca5a5';
    }

    let badgeSpace = 0;
    if (statusText) {
      ctx.font = '600 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      const tw = ctx.measureText(statusText).width;
      const bw = tw + 36;
      const bh = 46;
      const bx = w - bw - 28;
      const by = 28;
      badgeSpace = bw + 20;
      drawRoundedRect(ctx, bx, by, bw, bh, 23);
      ctx.fillStyle = statusBg;
      ctx.fill();
      ctx.fillStyle = statusFg;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(statusText, bx + bw / 2, by + bh / 2 + 1);
    }

    const textX = 48;
    const maxTitleW = w - textX - 28 - badgeSpace;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 48px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText(fitText(ctx, title, maxTitleW), textX, subtitle ? 64 : h / 2);

    if (subtitle) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '500 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(fitText(ctx, subtitle, w - textX - 28), textX, 124);
    }
  }

  function createButtonCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 144;
    return canvas;
  }

  function paintButtonCanvas(canvas, opts) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    const accent = opts.accentColor || '#5eead4';
    const active = !!opts.active;
    const hovered = !!opts.hovered;
    const busy = !!opts.busy;
    const primary = opts.kind === 'wear';

    ctx.clearRect(0, 0, w, h);

    drawRoundedRect(ctx, 8, 8, w - 16, h - 16, 62);
    if (active) {
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    } else if (primary) {
      ctx.fillStyle = hovered ? '#134e4a' : '#162838';
      ctx.fill();
      ctx.lineWidth = hovered ? 5 : 4;
      ctx.strokeStyle = accent;
      ctx.stroke();
    } else {
      ctx.fillStyle = hovered ? '#27354c' : '#162033';
      ctx.fill();
      ctx.lineWidth = hovered ? 5 : 3;
      ctx.strokeStyle = hovered ? accent : 'rgba(148, 163, 184, 0.55)';
      ctx.stroke();
    }

    let label = primary ? 'Wear' : 'Save';
    if (busy) {
      label = primary ? 'Loading...' : 'Saving...';
    } else if (active) {
      label = primary ? 'Wearing \u2713' : 'Saved \u2713';
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 44px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = active ? '#0b1220' : '#f8fafc';
    ctx.fillText(label, w / 2, h / 2 + 2);
  }

  function createCoordinator(sceneEl, THREE) {
    const stands = new Set();
    const activeLoads = new Set();
    const buttonEntries = [];
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const tmpCamPos = new THREE.Vector3();
    const tmpStandPos = new THREE.Vector3();

    let attachedCanvas = null;
    let hoveredEntry = null;
    let downEntry = null;
    let downX = 0;
    let downY = 0;
    let lastFrameNum = -1;
    let distantRenderedThisFrame = 0;
    let rrCursor = 0;
    let lastQueueCheck = 0;

    function getActiveCamera() {
      return sceneEl && sceneEl.camera ? sceneEl.camera : null;
    }

    function updateQueue(now) {
      if (now - lastQueueCheck < 120) return;
      lastQueueCheck = now;

      const cam = getActiveCamera();
      const hasCam = !!cam;
      if (hasCam) {
        cam.updateMatrixWorld(false);
        tmpCamPos.setFromMatrixPosition(cam.matrixWorld);
      }

      const pending = [];
      stands.forEach(function (stand) {
        if (!stand._shouldQueueLoad()) return;
        stand.el.object3D.updateMatrixWorld(false);
        tmpStandPos.setFromMatrixPosition(stand.el.object3D.matrixWorld);
        const dist = hasCam ? tmpCamPos.distanceTo(tmpStandPos) : 0;
        if (dist <= stand.data.loadDistance) {
          pending.push({ stand, dist });
        }
      });

      if (pending.length === 0) return;
      pending.sort(function (a, b) { return a.dist - b.dist; });

      for (let i = 0; i < pending.length && activeLoads.size < MAX_CONCURRENT_LOADS; i++) {
        const st = pending[i].stand;
        activeLoads.add(st);
        st._beginAvatarLoad();
      }
    }

    function finishLoad(stand) {
      if (activeLoads.delete(stand)) {
        lastQueueCheck = 0;
        updateQueue(performance.now());
      }
    }

    function allowReflectionRender(stand, renderer, isHero) {
      const frameNum = renderer && renderer.info && renderer.info.render
        ? renderer.info.render.frame
        : -1;
      if (frameNum !== lastFrameNum) {
        lastFrameNum = frameNum;
        distantRenderedThisFrame = 0;
        rrCursor = (rrCursor + 1) % Math.max(1, stands.size);
      }
      if (stand._needsImmediateRender || isHero) {
        return true;
      }
      if (distantRenderedThisFrame >= MAX_DISTANT_RENDERS_PER_FRAME) {
        return false;
      }
      const list = Array.from(stands);
      const idx = list.indexOf(stand);
      if (idx === -1) return false;
      const offset = (idx - rrCursor + list.length) % list.length;
      if (offset < MAX_DISTANT_RENDERS_PER_FRAME) {
        distantRenderedThisFrame++;
        return true;
      }
      return false;
    }

    function pickButton(clientX, clientY) {
      if (!attachedCanvas || buttonEntries.length === 0) return null;
      const cam = getActiveCamera();
      if (!cam) return null;
      const rect = attachedCanvas.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, cam);

      const meshes = [];
      const map = new Map();
      for (let i = 0; i < buttonEntries.length; i++) {
        const entry = buttonEntries[i];
        if (!entry.mesh || !entry.stand._isUiInteractive()) continue;
        meshes.push(entry.mesh);
        map.set(entry.mesh, entry);
      }
      if (meshes.length === 0) return null;

      const hits = raycaster.intersectObjects(meshes, false);
      if (!hits || hits.length === 0) return null;
      return map.get(hits[0].object) || null;
    }

    function setHovered(nextEntry) {
      if (hoveredEntry === nextEntry) return;
      if (hoveredEntry) {
        hoveredEntry.stand._setButtonHovered(hoveredEntry.action, false);
      }
      hoveredEntry = nextEntry;
      if (hoveredEntry) {
        hoveredEntry.stand._setButtonHovered(hoveredEntry.action, true);
      }
      if (attachedCanvas) {
        attachedCanvas.style.cursor = hoveredEntry ? 'pointer' : '';
      }
    }

    function onPointerMove(evt) {
      if (attachedCanvas && evt.target !== attachedCanvas) {
        setHovered(null);
        return;
      }
      setHovered(pickButton(evt.clientX, evt.clientY));
    }

    function onPointerDown(evt) {
      if (evt.button !== 0) return;
      if (attachedCanvas && evt.target !== attachedCanvas) {
        downEntry = null;
        return;
      }
      downX = evt.clientX;
      downY = evt.clientY;
      downEntry = pickButton(evt.clientX, evt.clientY);
    }

    function onPointerUp(evt) {
      if (evt.button !== 0 || !downEntry) {
        downEntry = null;
        return;
      }
      const prev = downEntry;
      downEntry = null;
      const dist = Math.hypot(evt.clientX - downX, evt.clientY - downY);
      if (dist > 8) return;
      const hit = pickButton(evt.clientX, evt.clientY);
      if (hit && hit === prev) {
        hit.stand._triggerButtonAction(hit.action);
      }
    }

    function onPointerLeave() {
      downEntry = null;
      setHovered(null);
    }

    function attachCanvasListeners() {
      const canvas = sceneEl && sceneEl.canvas;
      if (!canvas || canvas === attachedCanvas) return;
      detachCanvasListeners();
      attachedCanvas = canvas;
      attachedCanvas.addEventListener('pointermove', onPointerMove);
      attachedCanvas.addEventListener('pointerdown', onPointerDown);
      attachedCanvas.addEventListener('pointerup', onPointerUp);
      attachedCanvas.addEventListener('pointerleave', onPointerLeave);
    }

    function detachCanvasListeners() {
      if (!attachedCanvas) return;
      attachedCanvas.removeEventListener('pointermove', onPointerMove);
      attachedCanvas.removeEventListener('pointerdown', onPointerDown);
      attachedCanvas.removeEventListener('pointerup', onPointerUp);
      attachedCanvas.removeEventListener('pointerleave', onPointerLeave);
      if (hoveredEntry) {
        attachedCanvas.style.cursor = '';
      }
      attachedCanvas = null;
      hoveredEntry = null;
      downEntry = null;
    }

    function onRenderStart() {
      attachCanvasListeners();
    }

    if (sceneEl) {
      sceneEl.addEventListener('renderstart', onRenderStart);
      attachCanvasListeners();
    }

    function registerStand(stand) {
      stands.add(stand);
      attachCanvasListeners();
      lastQueueCheck = 0;
    }

    function unregisterStand(stand) {
      stands.delete(stand);
      activeLoads.delete(stand);
      unregisterButtonsForStand(stand);
      if (stands.size === 0) {
        detachCanvasListeners();
        if (sceneEl) sceneEl.removeEventListener('renderstart', onRenderStart);
        sceneCoordinators.delete(sceneEl);
      }
    }

    function registerButton(stand, action, mesh) {
      buttonEntries.push({ stand, action, mesh });
    }

    function unregisterButtonsForStand(stand) {
      for (let i = buttonEntries.length - 1; i >= 0; i--) {
        if (buttonEntries[i].stand === stand) {
          if (hoveredEntry === buttonEntries[i]) setHovered(null);
          if (downEntry === buttonEntries[i]) downEntry = null;
          buttonEntries.splice(i, 1);
        }
      }
    }

    function syncAllStandsWearing(activeSrc, activeName) {
      stands.forEach(function (st) {
        st._syncWearStateFromValues(activeSrc, activeName);
      });
    }

    return {
      registerStand,
      unregisterStand,
      registerButton,
      unregisterButtonsForStand,
      updateQueue,
      finishLoad,
      allowReflectionRender,
      syncAllStandsWearing
    };
  }

  function getCoordinator(sceneEl, THREE) {
    if (!sceneEl) return null;
    let coord = sceneCoordinators.get(sceneEl);
    if (!coord) {
      coord = createCoordinator(sceneEl, THREE);
      sceneCoordinators.set(sceneEl, coord);
    }
    return coord;
  }

  function registerComponent(AF, THREE) {
    if (!AF || !THREE) return;
    if (AF.components['aw-avatar-stand']) return;

    AF.registerComponent('aw-avatar-stand', {
      schema: {
        src: { type: 'string', default: '' },
        name: { type: 'string', default: '' },
        author: { type: 'string', default: '' },
        license: { type: 'string', default: '' },
        width: { type: 'number', default: 1.45 },
        height: { type: 'number', default: 2.15 },
        floorOffset: { type: 'number', default: 0 },
        frame: { type: 'boolean', default: true },
        frameColor: { type: 'color', default: '#1e2536' },
        frameWidth: { type: 'number', default: 0.06 },
        accentColor: { type: 'color', default: '#5eead4' },
        tint: { type: 'color', default: '#f0f6fc' },
        resolution: { type: 'int', default: 512 },
        renderDistance: { type: 'number', default: 14 },
        loadDistance: { type: 'number', default: 18 },
        activeDistance: { type: 'number', default: 5.5 },
        rigSelector: { type: 'string', default: '#rig' },
        cameraSelector: { type: 'string', default: '#camera' },
        leftHandSelector: { type: 'string', default: '#left' },
        rightHandSelector: { type: 'string', default: '#right' },
        showButtons: { type: 'boolean', default: true },
        showPlaque: { type: 'boolean', default: true },
        autoScale: { type: 'boolean', default: true },
        heightTarget: { type: 'number', default: 0 }
      },

      init: function () {
        this._group = new THREE.Group();
        this._group.name = 'aw-avatar-stand-group';
        this.el.setObject3D('aw-avatar-stand', this._group);

        this._renderTarget = null;
        this._mirrorMesh = null;
        this._frameGroup = null;
        this._uiEl = null;
        this._uiGroup = null;
        this._plaqueCanvas = null;
        this._plaqueTex = null;
        this._buttons = {};

        this._proxyEl = null;
        this._proxyCamEl = null;
        this._proxyLeftEl = null;
        this._proxyRightEl = null;
        this._proxyPos = new THREE.Vector3(0, 0, DEFAULT_PROXY_Z);
        this._proxyQuat = new THREE.Quaternion();
        this._proxyEyeY = 1.6;
        this._proxyTrackHands = false;
        this._hasProxyPose = false;

        this._loadState = 'idle';
        this._avatarFormat = 'none';
        this._avatarBoneCount = 0;
        this._wearing = false;
        this._saved = false;
        this._busyWear = false;
        this._busySave = false;
        this._isActiveVisitor = false;
        this._needsImmediateRender = true;
        this._lastActionAt = 0;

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
        this._textureMatrix = new THREE.Matrix4();
        this._savedViewport = new THREE.Vector4();
        this._savedScissor = new THREE.Vector4();

        this._invStandMat = new THREE.Matrix4();
        this._tmpMat = new THREE.Matrix4();
        this._tmpPos = new THREE.Vector3();
        this._tmpQuat = new THREE.Quaternion();
        this._tmpScale = new THREE.Vector3();
        this._tmpTargetPos = new THREE.Vector3();
        this._tmpTargetQuat = new THREE.Quaternion();
        this._tmpCamWorldPos = new THREE.Vector3();
        this._tmpRigWorldPos = new THREE.Vector3();
        this._tmpHandPos = new THREE.Vector3();
        this._tmpHandQuat = new THREE.Quaternion();
        this._identQuat = new THREE.Quaternion();

        this._coordinator = getCoordinator(this.el.sceneEl, THREE);
        if (this._coordinator) {
          this._coordinator.registerStand(this);
        }

        this._onProxyLoaded = this._onProxyLoaded.bind(this);
        this._onProxyFallback = this._onProxyFallback.bind(this);
        this._onSceneLocalChange = this._onSceneLocalChange.bind(this);
        this._onSceneAvatarLoaded = this._onSceneAvatarLoaded.bind(this);
        this._onSceneStandWear = this._onSceneStandWear.bind(this);

        const sceneEl = this.el.sceneEl;
        if (sceneEl) {
          sceneEl.addEventListener('aw-avatar-local-change', this._onSceneLocalChange);
          sceneEl.addEventListener('aw-avatar-loaded', this._onSceneAvatarLoaded);
          sceneEl.addEventListener('aw-avatar-stand-wear', this._onSceneStandWear);
        }

        this._createProxyRig();
      },

      update: function (oldData) {
        const d = this.data;
        const needGeometryRebuild = !oldData ||
          oldData.width !== d.width ||
          oldData.height !== d.height ||
          oldData.floorOffset !== d.floorOffset ||
          oldData.frame !== d.frame ||
          oldData.frameColor !== d.frameColor ||
          oldData.frameWidth !== d.frameWidth ||
          oldData.accentColor !== d.accentColor ||
          oldData.tint !== d.tint ||
          oldData.resolution !== d.resolution ||
          oldData.showButtons !== d.showButtons ||
          oldData.showPlaque !== d.showPlaque;

        if (needGeometryRebuild) {
          this._rebuildVisuals();
        } else if (oldData.name !== d.name || oldData.author !== d.author || oldData.license !== d.license) {
          this._redrawPlaque();
        }

        const srcChanged = !oldData || oldData.src !== d.src;
        const scaleChanged = !oldData || oldData.autoScale !== d.autoScale || oldData.heightTarget !== d.heightTarget;

        if (srcChanged) {
          this._resetLoadState();
        } else if (scaleChanged && this._proxyEl && this._proxyEl.hasAttribute('aw-avatar')) {
          this._applyProxyAvatarAttributes(d.src);
        }

        this._proxyPos.y = d.floorOffset;
        if (this._proxyEl && this._proxyEl.object3D) {
          this._proxyEl.object3D.position.y = d.floorOffset;
        }

        this._syncStateFromRigAndSharing();
        this._needsImmediateRender = true;
      },

      remove: function () {
        if (this._coordinator) {
          this._coordinator.finishLoad(this);
          this._coordinator.unregisterStand(this);
          this._coordinator = null;
        }

        const sceneEl = this.el.sceneEl;
        if (sceneEl) {
          sceneEl.removeEventListener('aw-avatar-local-change', this._onSceneLocalChange);
          sceneEl.removeEventListener('aw-avatar-loaded', this._onSceneAvatarLoaded);
          sceneEl.removeEventListener('aw-avatar-stand-wear', this._onSceneStandWear);
        }

        this._disposeVisuals();
        this._destroyProxyRig();
        this.el.removeObject3D('aw-avatar-stand');
      },

      _createProxyRig: function () {
        this._destroyProxyRig();

        const proxy = document.createElement('a-entity');
        proxy.setAttribute('data-aw-remote', 'stand');
        proxy.setAttribute('data-aw-stand-proxy', 'true');
        proxy.setAttribute('visible', 'false');
        proxy.setAttribute('position', '0 ' + this.data.floorOffset + ' ' + DEFAULT_PROXY_Z);

        const camEl = document.createElement('a-entity');
        camEl.className = 'aw-stand-cam';
        camEl.setAttribute('position', '0 ' + this._getDefaultEyeHeight() + ' 0');

        const leftEl = document.createElement('a-entity');
        leftEl.className = 'aw-stand-left';
        leftEl.setAttribute('position', '-0.25 1.15 -0.25');

        const rightEl = document.createElement('a-entity');
        rightEl.className = 'aw-stand-right';
        rightEl.setAttribute('position', '0.25 1.15 -0.25');

        proxy.appendChild(camEl);
        proxy.appendChild(leftEl);
        proxy.appendChild(rightEl);

        proxy.addEventListener('aw-avatar-loaded', this._onProxyLoaded);
        proxy.addEventListener('aw-avatar-fallback', this._onProxyFallback);

        this.el.appendChild(proxy);

        if (proxy.object3D) {
          proxy.object3D.visible = false;
        }

        this._proxyEl = proxy;
        this._proxyCamEl = camEl;
        this._proxyLeftEl = leftEl;
        this._proxyRightEl = rightEl;
        this._proxyPos.set(0, this.data.floorOffset, DEFAULT_PROXY_Z);
        this._proxyQuat.identity();
        this._proxyEyeY = this._getDefaultEyeHeight();
        this._hasProxyPose = false;
      },

      _destroyProxyRig: function () {
        if (!this._proxyEl) return;
        this._proxyEl.removeEventListener('aw-avatar-loaded', this._onProxyLoaded);
        this._proxyEl.removeEventListener('aw-avatar-fallback', this._onProxyFallback);
        if (this._proxyEl.parentNode) {
          this._proxyEl.parentNode.removeChild(this._proxyEl);
        }
        this._proxyEl = null;
        this._proxyCamEl = null;
        this._proxyLeftEl = null;
        this._proxyRightEl = null;
      },

      _getDefaultEyeHeight: function () {
        return this.data.heightTarget > 0 ? this.data.heightTarget : 1.6;
      },

      _resetLoadState: function () {
        if (this._coordinator) {
          this._coordinator.finishLoad(this);
        }
        this._loadState = 'idle';
        this._avatarFormat = 'none';
        this._avatarBoneCount = 0;
        if (this._proxyEl && this._proxyEl.hasAttribute('aw-avatar')) {
          this._proxyEl.removeAttribute('aw-avatar');
        }
        this._redrawPlaque();
      },

      _shouldQueueLoad: function () {
        return this._loadState === 'idle' && Boolean((this.data.src || '').trim());
      },

      _applyProxyAvatarAttributes: function (srcUrl) {
        if (!this._proxyEl) return;
        this._proxyEl.setAttribute('aw-avatar', {
          src: srcUrl,
          firstPersonHide: false,
          autoScale: this.data.autoScale,
          height: this._getDefaultEyeHeight(),
          camera: '.aw-stand-cam',
          leftHand: '.aw-stand-left',
          rightHand: '.aw-stand-right',
          trackHands: this._proxyTrackHands ? 'always' : 'never',
          idleAnimation: true,
          walkCycle: true
        });
      },

      _beginAvatarLoad: function () {
        const url = (this.data.src || '').trim();
        if (!url || !this._proxyEl) {
          if (this._coordinator) this._coordinator.finishLoad(this);
          return;
        }
        this._loadState = 'loading';
        this._redrawPlaque();
        this._applyProxyAvatarAttributes(url);
      },

      _onProxyFallback: function (evt) {
        if (evt && evt.target !== this._proxyEl) return;
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        this._loadState = 'error';
        this._avatarFormat = 'robot';
        this._avatarBoneCount = 0;
        if (this._coordinator) this._coordinator.finishLoad(this);
        this._redrawPlaque();
        this._needsImmediateRender = true;
      },

      _onProxyLoaded: function (evt) {
        if (evt && evt.target !== this._proxyEl) return;
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        const detail = (evt && evt.detail) || {};
        if (detail.isFallback || (this.data.src && detail.format === 'robot')) {
          this._loadState = 'error';
        } else {
          this._loadState = 'ready';
        }
        this._avatarFormat = detail.format || 'none';
        this._avatarBoneCount = detail.boneCount || 0;
        if (this._coordinator) this._coordinator.finishLoad(this);
        this._redrawPlaque();
        this._needsImmediateRender = true;
      },

      _disposeVisuals: function () {
        if (this._coordinator) {
          this._coordinator.unregisterButtonsForStand(this);
        }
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
        const actions = Object.keys(this._buttons);
        for (let i = 0; i < actions.length; i++) {
          const btn = this._buttons[actions[i]];
          if (btn && btn.el) {
            btn.el.removeEventListener('click', btn.onClick);
            btn.el.removeEventListener('raycaster-intersected', btn.onHoverIn);
            btn.el.removeEventListener('raycaster-intersected-cleared', btn.onHoverOut);
          }
        }
        this._buttons = {};
        if (this._uiGroup) {
          disposeObject3D(this._uiGroup);
          this._uiGroup = null;
        }
        if (this._uiEl && this._uiEl.parentNode) {
          this._uiEl.parentNode.removeChild(this._uiEl);
        }
        this._uiEl = null;
        this._plaqueCanvas = null;
        this._plaqueTex = null;
      },

      _rebuildVisuals: function () {
        this._disposeVisuals();

        const d = this.data;
        const w = Math.max(0.4, d.width);
        const h = Math.max(0.6, d.height);
        const fw = Math.max(0.015, d.frameWidth);
        const mirrorCenterY = d.floorOffset + PLINTH_HEIGHT + h / 2;
        const resW = clamp(Math.round(d.resolution || 512), 128, 2048);
        const resH = clamp(Math.round(resW * (h / w)), 128, 2048);

        const rtOpts = {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          format: THREE.RGBAFormat,
          type: typeof THREE.HalfFloatType !== 'undefined' ? THREE.HalfFloatType : THREE.UnsignedByteType
        };
        this._renderTarget = new THREE.WebGLRenderTarget(resW, resH, rtOpts);

        const tintColor = new THREE.Color(d.tint);
        const shaderMat = new THREE.ShaderMaterial({
          name: 'AWAvatarStandMirrorMaterial',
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

        const mirrorMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), shaderMat);
        mirrorMesh.name = 'aw-stand-mirror-surface';
        mirrorMesh.position.set(0, mirrorCenterY, 0);
        mirrorMesh.onBeforeRender = this._renderReflection.bind(this);
        this._mirrorMesh = mirrorMesh;
        this._group.add(mirrorMesh);

        const fg = new THREE.Group();
        fg.name = 'aw-stand-frame-group';

        const frameMat = new THREE.MeshStandardMaterial({
          color: d.frameColor,
          roughness: 0.52,
          metalness: 0.35
        });
        const plinthMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(d.frameColor).multiplyScalar(0.75),
          roughness: 0.62,
          metalness: 0.28
        });
        const accentMat = new THREE.MeshStandardMaterial({
          color: d.accentColor,
          emissive: d.accentColor,
          emissiveIntensity: 0.55,
          roughness: 0.3,
          metalness: 0.1
        });

        const backMesh = new THREE.Mesh(new THREE.PlaneGeometry(w + fw * 0.4, h + fw * 0.4), frameMat);
        backMesh.rotation.y = Math.PI;
        backMesh.position.set(0, mirrorCenterY, -0.012);
        fg.add(backMesh);

        const plinthW = w + fw * 2 + 0.14;
        const plinthD = 0.28;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(plinthW, PLINTH_HEIGHT, plinthD), plinthMat);
        plinth.position.set(0, d.floorOffset + PLINTH_HEIGHT / 2, 0.02);
        plinth.receiveShadow = true;
        plinth.castShadow = true;
        fg.add(plinth);

        const plinthTrim = new THREE.Mesh(new THREE.BoxGeometry(plinthW - 0.04, 0.008, 0.014), accentMat);
        plinthTrim.position.set(0, d.floorOffset + PLINTH_HEIGHT + 0.002, plinthD / 2 + 0.015);
        fg.add(plinthTrim);

        if (d.frame) {
          const depth = 0.055;
          const barZ = -depth / 2 + 0.01;

          const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, fw, depth), frameMat);
          topBar.position.set(0, mirrorCenterY + h / 2 + fw / 2, barZ);
          fg.add(topBar);

          const topAccent = new THREE.Mesh(new THREE.BoxGeometry(w * 0.46, 0.009, 0.012), accentMat);
          topAccent.position.set(0, mirrorCenterY + h / 2 + fw + 0.004, 0.006);
          fg.add(topAccent);

          const botBar = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, fw * 0.75, depth), frameMat);
          botBar.position.set(0, mirrorCenterY - h / 2 - (fw * 0.75) / 2, barZ);
          fg.add(botBar);

          const leftBar = new THREE.Mesh(new THREE.BoxGeometry(fw, h, depth), frameMat);
          leftBar.position.set(-w / 2 - fw / 2, mirrorCenterY, barZ);
          fg.add(leftBar);

          const rightBar = new THREE.Mesh(new THREE.BoxGeometry(fw, h, depth), frameMat);
          rightBar.position.set(w / 2 + fw / 2, mirrorCenterY, barZ);
          fg.add(rightBar);
        }

        this._frameGroup = fg;
        this._group.add(fg);

        if (d.showPlaque || d.showButtons) {
          this._buildConsoleUi(w, fw, frameMat, accentMat);
        }

        this._needsImmediateRender = true;
      },

      _buildConsoleUi: function (w, fw, frameMat, accentMat) {
        const d = this.data;
        const showPlaque = !!d.showPlaque;
        const showButtons = !!d.showButtons;

        const barW = showPlaque && showButtons
          ? clamp(w + fw * 2, 1.28, 1.62)
          : (showPlaque ? clamp(w, 0.9, 1.35) : 0.72);
        const barH = 0.24;

        const uiEl = document.createElement('a-entity');
        uiEl.setAttribute('data-aw-stand-ui', 'true');
        uiEl.setAttribute('position', '0 ' + (d.floorOffset + 0.145) + ' 0.175');
        uiEl.setAttribute('rotation', '-24 0 0');
        this.el.appendChild(uiEl);
        this._uiEl = uiEl;

        const uiGroup = new THREE.Group();
        uiGroup.name = 'aw-stand-console';
        uiEl.setObject3D('aw-stand-console', uiGroup);
        this._uiGroup = uiGroup;

        const tray = new THREE.Mesh(new THREE.BoxGeometry(barW + 0.04, barH + 0.025, 0.028), frameMat);
        tray.position.set(0, 0, -0.015);
        uiGroup.add(tray);

        const topHairline = new THREE.Mesh(new THREE.BoxGeometry(barW + 0.02, 0.006, 0.008), accentMat);
        topHairline.position.set(0, barH / 2 + 0.012, 0.002);
        uiGroup.add(topHairline);

        if (showPlaque) {
          const plaqueW = showButtons ? barW * 0.54 : barW - 0.04;
          const plaqueH = barH - 0.03;
          const plaqueX = showButtons ? (-barW / 2 + plaqueW / 2 + 0.015) : 0;

          const pCanvas = createPlaqueCanvas();
          const pTex = new THREE.CanvasTexture(pCanvas);
          if ('colorSpace' in pTex && THREE.SRGBColorSpace) {
            pTex.colorSpace = THREE.SRGBColorSpace;
          }
          pTex.minFilter = THREE.LinearFilter;
          pTex.magFilter = THREE.LinearFilter;
          this._plaqueCanvas = pCanvas;
          this._plaqueTex = pTex;

          const pMat = new THREE.MeshBasicMaterial({ map: pTex, transparent: true });
          const pMesh = new THREE.Mesh(new THREE.PlaneGeometry(plaqueW, plaqueH), pMat);
          pMesh.position.set(plaqueX, 0, 0.004);
          uiGroup.add(pMesh);
          this._redrawPlaque();
        }

        if (showButtons) {
          const btnW = showPlaque ? barW * 0.205 : 0.31;
          const btnH = 0.155;
          const wearX = showPlaque ? (barW * 0.165) : -0.175;
          const saveX = showPlaque ? (barW * 0.385) : 0.175;
          this._createButtonEntity(uiEl, 'wear', wearX, 0, btnW, btnH);
          this._createButtonEntity(uiEl, 'save', saveX, 0, btnW, btnH);
        }
      },

      _createButtonEntity: function (parentEl, action, x, y, width, height) {
        const self = this;
        const btnEl = document.createElement('a-entity');
        btnEl.className = 'aw-hit';
        btnEl.setAttribute('data-aw-stand-btn', action);
        btnEl.setAttribute('position', x + ' ' + y + ' 0.008');

        const canvas = createButtonCanvas();
        const tex = new THREE.CanvasTexture(canvas);
        if ('colorSpace' in tex && THREE.SRGBColorSpace) {
          tex.colorSpace = THREE.SRGBColorSpace;
        }
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;

        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
        mesh.name = 'aw-stand-btn-' + action;
        btnEl.setObject3D('mesh', mesh);
        parentEl.appendChild(btnEl);

        const onClick = function () {
          self._triggerButtonAction(action);
        };
        const onHoverIn = function () {
          self._setButtonHovered(action, true);
        };
        const onHoverOut = function () {
          self._setButtonHovered(action, false);
        };

        btnEl.addEventListener('click', onClick);
        btnEl.addEventListener('raycaster-intersected', onHoverIn);
        btnEl.addEventListener('raycaster-intersected-cleared', onHoverOut);

        this._buttons[action] = {
          el: btnEl,
          mesh,
          canvas,
          tex,
          hovered: false,
          onClick,
          onHoverIn,
          onHoverOut
        };

        if (this._coordinator) {
          this._coordinator.registerButton(this, action, mesh);
        }
        this._redrawButton(action);
      },

      _isUiInteractive: function () {
        return !!(this._uiEl && this._uiEl.object3D && this._uiEl.object3D.visible && this.el.object3D.visible);
      },

      _setButtonHovered: function (action, hovered) {
        const btn = this._buttons[action];
        if (!btn || btn.hovered === hovered) return;
        btn.hovered = hovered;
        if (btn.el && btn.el.object3D) {
          btn.el.object3D.position.z = hovered ? 0.018 : 0.008;
        }
        this._redrawButton(action);
      },

      _redrawPlaque: function () {
        if (!this._plaqueCanvas || !this._plaqueTex) return;
        paintPlaqueCanvas(this._plaqueCanvas, {
          name: this.data.name,
          author: this.data.author,
          license: this.data.license,
          accentColor: this.data.accentColor,
          loadState: this._loadState
        });
        this._plaqueTex.needsUpdate = true;
      },

      _redrawButton: function (action) {
        const btn = this._buttons[action];
        if (!btn) return;
        paintButtonCanvas(btn.canvas, {
          kind: action,
          accentColor: this.data.accentColor,
          active: action === 'wear' ? this._wearing : this._saved,
          hovered: btn.hovered,
          busy: action === 'wear' ? this._busyWear : this._busySave
        });
        btn.tex.needsUpdate = true;
      },

      _triggerButtonAction: function (action) {
        const now = performance.now();
        if (now - this._lastActionAt < 120) return;
        this._lastActionAt = now;
        if (action === 'wear') {
          this.wear();
        } else if (action === 'save') {
          this.save();
        }
      },

      _getLocalRig: function () {
        if (!this.data.rigSelector || typeof document === 'undefined') return null;
        try {
          return document.querySelector(this.data.rigSelector);
        } catch (_err) {
          return null;
        }
      },

      _getVisitorCameraEl: function () {
        const sel = this.data.cameraSelector;
        if (sel && typeof document !== 'undefined') {
          try {
            const found = document.querySelector(sel);
            if (found && found.object3D) return found;
          } catch (_err) {
          }
        }
        if (this.el.sceneEl && this.el.sceneEl.camera && this.el.sceneEl.camera.el) {
          return this.el.sceneEl.camera.el;
        }
        return null;
      },

      _getVisitorHandEl: function (selector) {
        if (!selector || typeof document === 'undefined') return null;
        try {
          const found = document.querySelector(selector);
          return (found && found.object3D) ? found : null;
        } catch (_err) {
          return null;
        }
      },

      _isHandTracked: function (ctrlEl, side) {
        if (!ctrlEl || !ctrlEl.object3D) return false;
        const rigEl = this._getLocalRig();
        const rigAvatar = rigEl && rigEl.components && rigEl.components['aw-avatar'];
        if (rigAvatar && typeof rigAvatar.getState === 'function') {
          const st = rigAvatar.getState();
          if (side === 'left' && st.trackedLeft) return true;
          if (side === 'right' && st.trackedRight) return true;
        }
        const tc = ctrlEl.components && (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
        if (tc && tc.controller) return true;
        const inVR = !!(this.el.sceneEl && this.el.sceneEl.is('vr-mode'));
        if (inVR && ctrlEl.object3D.position.lengthSq() > 1e-5) return true;
        return false;
      },

      _matchesCurrentAvatar: function (candidateUrl, candidateName) {
        const myRaw = (this.data.src || '').trim();
        const myNorm = normalizeUrl(myRaw);
        const candRaw = candidateUrl ? String(candidateUrl).trim() : '';
        if (candRaw && candRaw.indexOf('blob:') !== 0) {
          const candNorm = normalizeUrl(candRaw);
          return candRaw === myRaw || Boolean(myNorm && candNorm === myNorm);
        }
        if (candidateName && this.data.name) {
          return String(candidateName).trim().toLowerCase() === String(this.data.name).trim().toLowerCase();
        }
        return false;
      },

      _syncWearStateFromValues: function (activeSrc, activeName) {
        const nextWearing = this._matchesCurrentAvatar(activeSrc, activeName);
        if (nextWearing !== this._wearing) {
          this._wearing = nextWearing;
          this._redrawButton('wear');
        }
      },

      _syncStateFromRigAndSharing: function () {
        const sceneEl = this.el.sceneEl;
        const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];
        const myRaw = (this.data.src || '').trim();
        let nextWearing = false;
        let nextSaved = this._saved;

        if (sharing && typeof sharing.getState === 'function') {
          const st = sharing.getState();
          const primary = st && st.localAvatar;
          const list = st && Array.isArray(st.localAvatars) ? st.localAvatars : [];
          if (typeof sharing.isWearingUrl === 'function' && myRaw && sharing.isWearingUrl(myRaw)) {
            nextWearing = true;
          } else if (primary) {
            nextWearing = this._matchesCurrentAvatar(primary.url || primary.src || '', primary.name || '');
          }
          let foundSaved = Boolean(typeof sharing.hasSavedAvatarUrl === 'function' && myRaw && sharing.hasSavedAvatarUrl(myRaw));
          if (!foundSaved) {
            for (let i = 0; i < list.length; i++) {
              const item = list[i];
              if (item && this._matchesCurrentAvatar(item.url || item.src || '', item.name || '')) {
                foundSaved = true;
                break;
              }
            }
          }
          nextSaved = foundSaved;
        }

        if (!nextWearing) {
          const rigEl = this._getLocalRig();
          const rigAvatar = rigEl && rigEl.components && rigEl.components['aw-avatar'];
          const rigSrc = (rigEl && rigEl.dataset && rigEl.dataset.awAvatarSourceUrl) ||
            (rigAvatar && rigAvatar.data && rigAvatar.data.src) || '';
          if (rigSrc) {
            nextWearing = this._matchesCurrentAvatar(rigSrc, '');
          }
        }

        if (nextWearing !== this._wearing) {
          this._wearing = nextWearing;
          this._redrawButton('wear');
        }
        if (nextSaved !== this._saved) {
          this._saved = nextSaved;
          this._redrawButton('save');
        }
      },

      _onSceneLocalChange: function (evt) {
        const detail = (evt && evt.detail) || {};
        const primary = detail.avatar || null;
        const avatars = Array.isArray(detail.avatars) ? detail.avatars : null;

        let nextWearing = false;
        if (primary) {
          nextWearing = this._matchesCurrentAvatar(primary.url || primary.src || '', primary.name || '');
        }
        if (nextWearing !== this._wearing) {
          this._wearing = nextWearing;
          this._redrawButton('wear');
        }

        if (avatars) {
          let foundSaved = false;
          for (let i = 0; i < avatars.length; i++) {
            const item = avatars[i];
            if (item && this._matchesCurrentAvatar(item.url || item.src || '', item.name || '')) {
              foundSaved = true;
              break;
            }
          }
          if (foundSaved !== this._saved) {
            this._saved = foundSaved;
            this._redrawButton('save');
          }
        }
      },

      _onSceneAvatarLoaded: function (evt) {
        const rigEl = this._getLocalRig();
        if (!rigEl || !evt || evt.target !== rigEl) return;
        const sceneEl = this.el.sceneEl;
        const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];
        if (sharing && typeof sharing.getState === 'function') {
          this._syncStateFromRigAndSharing();
          return;
        }
        const detail = evt.detail || {};
        const src = (rigEl.dataset && rigEl.dataset.awAvatarSourceUrl) || detail.src || '';
        this._syncWearStateFromValues(src, '');
      },

      _onSceneStandWear: function (evt) {
        const detail = (evt && evt.detail) || {};
        if (detail.ok === false) return;
        this._syncWearStateFromValues(detail.src || '', detail.name || '');
      },

      wear: function () {
        const self = this;
        const d = this.data;
        const src = (d.src || '').trim();
        if (!src) {
          const emptyDetail = { src: '', name: d.name, author: d.author, license: d.license, ok: false };
          this.el.emit('aw-avatar-stand-wear', emptyDetail, true);
          return Promise.resolve(emptyDetail);
        }

        const sceneEl = this.el.sceneEl;
        const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];

        const finish = function (ok) {
          self._busyWear = false;
          if (ok) {
            self._wearing = true;
            if (self._coordinator) {
              self._coordinator.syncAllStandsWearing(src, d.name);
            }
          }
          self._redrawButton('wear');
          const detail = {
            src,
            name: d.name,
            author: d.author,
            license: d.license,
            ok: !!ok
          };
          self.el.emit('aw-avatar-stand-wear', detail, true);
          return detail;
        };

        if (sharing && typeof sharing.wearAvatarFromUrl === 'function') {
          this._busyWear = true;
          this._redrawButton('wear');
          return Promise.resolve()
            .then(function () {
              return sharing.wearAvatarFromUrl(src, { name: d.name });
            })
            .then(function (res) {
              const ok = res === undefined ? true : (typeof res === 'object' && res !== null ? res.ok !== false : !!res);
              return finish(ok);
            })
            .catch(function () {
              return finish(false);
            });
        }

        const rigEl = this._getLocalRig();
        if (!rigEl) {
          return Promise.resolve(finish(false));
        }
        rigEl.dataset.awAvatarSourceUrl = src;
        rigEl.setAttribute('aw-avatar', 'src', src);
        return Promise.resolve(finish(true));
      },

      save: function () {
        const self = this;
        const d = this.data;
        const src = (d.src || '').trim();
        if (!src) {
          const emptyDetail = { src: '', name: d.name, author: d.author, license: d.license, ok: false };
          this.el.emit('aw-avatar-stand-save', emptyDetail, true);
          return Promise.resolve(emptyDetail);
        }

        const sceneEl = this.el.sceneEl;
        const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];

        const finish = function (ok) {
          self._busySave = false;
          if (ok) {
            self._saved = true;
          }
          self._redrawButton('save');
          const detail = {
            src,
            name: d.name,
            author: d.author,
            license: d.license,
            ok: !!ok
          };
          self.el.emit('aw-avatar-stand-save', detail, true);
          return detail;
        };

        if (sharing && typeof sharing.saveAvatarFromUrl === 'function') {
          this._busySave = true;
          this._redrawButton('save');
          return Promise.resolve()
            .then(function () {
              return sharing.saveAvatarFromUrl(src, { name: d.name });
            })
            .then(function (res) {
              const ok = res === undefined ? true : (typeof res === 'object' && res !== null ? res.ok !== false : !!res);
              return finish(ok);
            })
            .catch(function () {
              return finish(false);
            });
        }

        return this.wear().then(function (wearRes) {
          return finish(wearRes && wearRes.ok);
        });
      },

      getState: function () {
        return {
          src: this.data.src,
          name: this.data.name,
          author: this.data.author,
          license: this.data.license,
          loadState: this._loadState,
          wearing: this._wearing,
          saved: this._saved,
          active: this._isActiveVisitor,
          format: this._avatarFormat,
          boneCount: this._avatarBoneCount
        };
      },

      tick: function (time, timeDelta) {
        if (this._coordinator) {
          this._coordinator.updateQueue(time || performance.now());
        }
        if (!this._proxyEl || !this._proxyCamEl) return;

        const dt = clamp((timeDelta || 16.6) / 1000, 0.001, 0.1);
        const d = this.data;
        const camEl = this._getVisitorCameraEl();
        const rigEl = this._getLocalRig();
        const defaultEyeY = this._getDefaultEyeHeight();

        let active = false;
        let trackHandsNow = false;
        let hasLocalCam = false;
        let localX = 0;
        let localZ = DEFAULT_PROXY_Z;

        if (camEl && camEl.object3D) {
          const standObj = this.el.object3D;
          const camObj = camEl.object3D;
          standObj.updateMatrixWorld(false);
          camObj.updateMatrixWorld(false);

          this._invStandMat.copy(standObj.matrixWorld).invert();
          this._tmpMat.multiplyMatrices(this._invStandMat, camObj.matrixWorld);
          this._tmpMat.decompose(this._tmpPos, this._tmpQuat, this._tmpScale);

          localX = this._tmpPos.x;
          localZ = this._tmpPos.z;
          hasLocalCam = true;
          const horizDist = Math.hypot(localX, localZ);
          const activeHalfW = Math.max(0.85, d.width * 0.72);

          if (localZ > 0.25 && horizDist < d.activeDistance && Math.abs(localX) < activeHalfW) {
            active = true;
            this._tmpTargetPos.set(
              clamp(localX, -0.42, 0.42),
              d.floorOffset,
              clamp(localZ, 1.15, 2.25)
            );
            this._tmpTargetQuat.copy(this._tmpQuat);

            this._tmpCamWorldPos.setFromMatrixPosition(camObj.matrixWorld);
            let rigWorldY = d.floorOffset;
            if (rigEl && rigEl.object3D) {
              rigEl.object3D.updateMatrixWorld(false);
              this._tmpRigWorldPos.setFromMatrixPosition(rigEl.object3D.matrixWorld);
              rigWorldY = this._tmpRigWorldPos.y;
            }
            const desiredEyeY = clamp(this._tmpCamWorldPos.y - rigWorldY, 0.65, 2.2);
            const posAlpha = this._hasProxyPose ? (1 - Math.exp(-10 * dt)) : 1;
            const rotAlpha = this._hasProxyPose ? (1 - Math.exp(-18 * dt)) : 1;
            this._proxyPos.lerp(this._tmpTargetPos, posAlpha);
            this._proxyQuat.slerp(this._tmpTargetQuat, rotAlpha);
            this._proxyEyeY += (desiredEyeY - this._proxyEyeY) * posAlpha;

            const leftEl = this._getVisitorHandEl(d.leftHandSelector);
            const rightEl = this._getVisitorHandEl(d.rightHandSelector);
            const leftTracked = this._isHandTracked(leftEl, 'left');
            const rightTracked = this._isHandTracked(rightEl, 'right');
            trackHandsNow = leftTracked || rightTracked;

            if (leftTracked && leftEl && this._proxyLeftEl) {
              leftEl.object3D.updateMatrixWorld(false);
              this._tmpMat.multiplyMatrices(this._invStandMat, leftEl.object3D.matrixWorld);
              this._tmpMat.decompose(this._tmpHandPos, this._tmpHandQuat, this._tmpScale);
              this._proxyLeftEl.object3D.position.set(
                this._tmpHandPos.x - this._tmpPos.x,
                this._proxyEyeY + (this._tmpHandPos.y - this._tmpPos.y),
                this._tmpHandPos.z - this._tmpPos.z
              );
              this._proxyLeftEl.object3D.quaternion.copy(this._tmpHandQuat);
            }
            if (rightTracked && rightEl && this._proxyRightEl) {
              rightEl.object3D.updateMatrixWorld(false);
              this._tmpMat.multiplyMatrices(this._invStandMat, rightEl.object3D.matrixWorld);
              this._tmpMat.decompose(this._tmpHandPos, this._tmpHandQuat, this._tmpScale);
              this._proxyRightEl.object3D.position.set(
                this._tmpHandPos.x - this._tmpPos.x,
                this._proxyEyeY + (this._tmpHandPos.y - this._tmpPos.y),
                this._tmpHandPos.z - this._tmpPos.z
              );
              this._proxyRightEl.object3D.quaternion.copy(this._tmpHandQuat);
            }
          }
        }

        if (!active) {
          const idleZ = 1.25;
          let idleX = 0;
          if (hasLocalCam && localZ > 0.6) {
            idleX = clamp(-localX * (idleZ / Math.max(1.6, localZ)) * 0.62, -0.38, 0.38);
          }
          this._tmpTargetPos.set(idleX, d.floorOffset, idleZ);
          const idleAlpha = this._hasProxyPose ? (1 - Math.exp(-6 * dt)) : 1;
          this._proxyPos.lerp(this._tmpTargetPos, idleAlpha);
          this._proxyQuat.slerp(this._identQuat, idleAlpha);
          this._proxyEyeY += (defaultEyeY - this._proxyEyeY) * idleAlpha;
        }

        this._isActiveVisitor = active;
        this._hasProxyPose = true;

        this._proxyEl.object3D.position.copy(this._proxyPos);
        this._proxyCamEl.object3D.position.set(0, this._proxyEyeY, 0);
        this._proxyCamEl.object3D.quaternion.copy(this._proxyQuat);

        if (trackHandsNow !== this._proxyTrackHands) {
          this._proxyTrackHands = trackHandsNow;
          if (this._proxyEl.hasAttribute('aw-avatar')) {
            this._proxyEl.setAttribute('aw-avatar', 'trackHands', trackHandsNow ? 'always' : 'never');
          }
        }
      },

      _renderReflection: function (renderer, scene, camera) {
        if (isMirrorRendering() || !this._mirrorMesh || !this._renderTarget) {
          return;
        }

        const scope = this._mirrorMesh;
        this._reflectorWorldPos.setFromMatrixPosition(scope.matrixWorld);
        this._cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);

        const dist = this._reflectorWorldPos.distanceTo(this._cameraWorldPos);
        if (dist > this.data.renderDistance) {
          return;
        }

        this._rotationMatrix.extractRotation(scope.matrixWorld);
        this._normal.set(0, 0, 1).applyMatrix4(this._rotationMatrix).normalize();

        this._view.subVectors(this._reflectorWorldPos, this._cameraWorldPos);
        if (this._view.dot(this._normal) >= -1e-4) {
          return;
        }

        const isHero = this._isActiveVisitor || dist <= this.data.activeDistance;
        if (this._coordinator && !this._coordinator.allowReflectionRender(this, renderer, isHero)) {
          return;
        }
        this._needsImmediateRender = false;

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

        vCam.layers.mask = camera.layers.mask;
        vCam.layers.enable(0);
        vCam.layers.enable(THIRD_PERSON_LAYER);
        vCam.layers.disable(FIRST_PERSON_ONLY_LAYER);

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
        if (Math.abs(clipDot) > 1e-6) {
          this._clipPlane.multiplyScalar(2.0 / clipDot);
          proj.elements[2] = this._clipPlane.x;
          proj.elements[6] = this._clipPlane.y;
          proj.elements[10] = this._clipPlane.z + 1.0;
          proj.elements[14] = this._clipPlane.w;
        }
        if (vCam.projectionMatrixInverse && typeof vCam.projectionMatrixInverse.copy === 'function') {
          vCam.projectionMatrixInverse.copy(proj).invert();
        }

        const rigEl = this._getLocalRig();
        const rigAvatar = rigEl && rigEl.components && rigEl.components['aw-avatar'];
        const hasMirrorHideHelper = !!(rigAvatar && typeof rigAvatar.setMirrorHidden === 'function');
        const rigRoot = (!hasMirrorHideHelper && rigAvatar && typeof rigAvatar.getAvatarRoot === 'function')
          ? rigAvatar.getAvatarRoot()
          : null;
        const prevRigRootVisible = rigRoot ? rigRoot.visible : true;

        const prevXrEnabled = renderer.xr.enabled;
        const prevShadowAutoUpdate = renderer.shadowMap.autoUpdate;
        const prevRenderTarget = renderer.getRenderTarget();
        const prevFrameVisible = this._frameGroup ? this._frameGroup.visible : true;
        const prevUiVisible = this._uiEl && this._uiEl.object3D ? this._uiEl.object3D.visible : true;
        const hasViewportApi = typeof renderer.getCurrentViewport === 'function' &&
          renderer.state && typeof renderer.state.viewport === 'function';
        const hasScissorApi = typeof renderer.getScissor === 'function' &&
          typeof renderer.getScissorTest === 'function' &&
          renderer.state && typeof renderer.state.scissor === 'function';
        let prevScissorTest = false;

        if (hasViewportApi) {
          renderer.getCurrentViewport(this._savedViewport);
        }
        if (hasScissorApi) {
          prevScissorTest = renderer.getScissorTest();
          if (prevScissorTest) renderer.getScissor(this._savedScissor);
        }

        setMirrorRendering(true);
        scope.visible = false;
        if (this._frameGroup) this._frameGroup.visible = false;
        if (this._uiEl && this._uiEl.object3D) this._uiEl.object3D.visible = false;

        if (hasMirrorHideHelper) {
          rigAvatar.setMirrorHidden(true);
        } else if (rigRoot) {
          rigRoot.visible = false;
        }

        const showProxy = !!(this._proxyEl && this._proxyEl.object3D && this._loadState === 'ready');
        if (showProxy) {
          this._proxyEl.object3D.visible = true;
          this._proxyEl.object3D.updateMatrixWorld(true);
        }

        renderer.xr.enabled = false;
        renderer.shadowMap.autoUpdate = false;

        try {
          renderer.setRenderTarget(this._renderTarget);
          renderer.state.buffers.depth.setMask(true);
          if (renderer.autoClear === false) renderer.clear();
          renderer.render(scene, vCam);
        } finally {
          if (this._proxyEl && this._proxyEl.object3D) {
            this._proxyEl.object3D.visible = false;
          }
          if (hasMirrorHideHelper) {
            rigAvatar.setMirrorHidden(false);
          } else if (rigRoot) {
            rigRoot.visible = prevRigRootVisible;
          }
          scope.visible = true;
          if (this._frameGroup) this._frameGroup.visible = prevFrameVisible;
          if (this._uiEl && this._uiEl.object3D) this._uiEl.object3D.visible = prevUiVisible;
          renderer.xr.enabled = prevXrEnabled;
          renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
          renderer.setRenderTarget(prevRenderTarget);
          if (hasViewportApi) {
            renderer.state.viewport(this._savedViewport);
          }
          if (hasScissorApi && prevScissorTest) {
            renderer.state.scissor(this._savedScissor);
          }
          setMirrorRendering(false);
        }
      }
    });
  }

  if (AFRAME && THREE_GLOBAL) {
    registerComponent(AFRAME, THREE_GLOBAL);
  }

  return {
    MAX_CONCURRENT_LOADS,
    MAX_DISTANT_RENDERS_PER_FRAME,
    DEFAULT_PROXY_Z,
    PLINTH_HEIGHT,
    normalizeUrl,
    registerComponent
  };
});
