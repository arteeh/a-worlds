(function (root, factory) {
  'use strict';
  const api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null,
    root
  );
  if (root && typeof root === 'object') {
    root.AWorldsAvatarStand = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(
  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this,
  function (AFRAME, THREE_GLOBAL, globalRoot) {
    'use strict';

    const MAX_CONCURRENT_LOADS = 4;
    const MAX_PRELOAD_LOADS = 6;
    const DEFAULT_PROXY_Z = 1.55;
    const PLINTH_HEIGHT = 0.14;
    const sceneCoordinators = new WeakMap();

    function getPreloadStatus(sceneEl) {
      const coordinator = sceneCoordinators.get(sceneEl);
      let loaded = 0;
      let failed = 0;
      let total = 0;
      if (coordinator) {
        let hasExplicitPreload = false;
        for (const stand of coordinator.stands) {
          if (stand.data.preload) {
            hasExplicitPreload = true;
            break;
          }
        }
        for (const stand of coordinator.stands) {
          if (hasExplicitPreload && !stand.data.preload) continue;
          if (!(stand.data.src || '').trim()) continue;
          total++;
          if (stand._loadState === 'ready') loaded++;
          if (stand._loadState === 'error') failed++;
        }
      }
      const done = loaded + failed;
      return { loaded, failed, total, done, ready: total > 0 && done === total };
    }

    function clamp(val, min, max) {
      return val < min ? min : val > max ? max : val;
    }

    function normalizeUrl(url) {
      const raw = (url || '').trim();
      if (!raw) return '';
      try {
        if (typeof window !== 'undefined' && window.location && window.location.href) {
          return new URL(raw, window.location.href).href;
        }
      } catch (_err) {}
      return raw;
    }

    function resolveStandUrl(url) {
      const trimmed = (url || '').trim();
      if (!trimmed) return '';
      return normalizeUrl(trimmed) || trimmed;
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

      textures.forEach(function (tex) {
        if (tex.dispose) tex.dispose();
      });
      materials.forEach(function (mat) {
        if (mat.dispose) mat.dispose();
      });
      geometries.forEach(function (geo) {
        if (geo.dispose) geo.dispose();
      });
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
      const errorText = typeof opts.errorText === 'string' ? opts.errorText.trim() : '';
      const metaParts = [];
      if (opts.author) metaParts.push(opts.author);
      if (opts.license) metaParts.push(opts.license);
      const subtitle = metaParts.join(' · ');

      ctx.clearRect(0, 0, w, h);

      drawRoundedRect(ctx, 6, 6, w - 12, h - 12, 22);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = errorText ? 'rgba(248, 113, 113, 0.55)' : 'rgba(148, 163, 184, 0.28)';
      ctx.stroke();

      drawRoundedRect(ctx, 20, 26, 8, h - 52, 4);
      ctx.fillStyle = errorText ? '#f87171' : accent;
      ctx.fill();

      let statusText = '';
      let statusBg = '';
      let statusFg = '';
      if (opts.locked) {
        statusText = 'Install extension to save';
        statusBg = 'rgba(94, 234, 212, 0.16)';
        statusFg = accent;
      } else if (opts.loadState === 'loading') {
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
      const hasBottomLine = Boolean(errorText || subtitle);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 48px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(fitText(ctx, title, maxTitleW), textX, hasBottomLine ? 62 : h / 2);

      if (errorText) {
        const boxW = w - textX - 28;
        drawRoundedRect(ctx, textX - 8, 102, boxW + 8, 44, 12);
        ctx.fillStyle = 'rgba(248, 113, 113, 0.18)';
        ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.font = '600 26px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.fillText(fitText(ctx, errorText, boxW - 12), textX + 4, 125);
      } else if (subtitle) {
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
      ctx.globalAlpha = opts.disabled ? 0.48 : 1;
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
      let downLocked = false;
      let downX = 0;
      let downY = 0;
      let reticleHovered = false;
      let lastQueueCheck = -Infinity;
      let lastHoverCheck = -Infinity;

      function getActiveCamera() {
        return sceneEl && sceneEl.camera ? sceneEl.camera : null;
      }

      function updateQueue(now) {
        if (now - lastQueueCheck < 120) return;
        lastQueueCheck = now;

        const cam = getActiveCamera();
        const hasCam = !!cam;
        const tmpCamDir = new THREE.Vector3();
        const tmpToStand = new THREE.Vector3();
        if (hasCam) {
          cam.updateMatrixWorld(false);
          tmpCamPos.setFromMatrixPosition(cam.matrixWorld);
          cam.getWorldDirection(tmpCamDir);
        }

        const pending = [];
        stands.forEach(function (stand) {
          if (!stand._shouldQueueLoad()) return;
          stand.el.object3D.updateMatrixWorld(false);
          tmpStandPos.setFromMatrixPosition(stand.el.object3D.matrixWorld);
          const dist = hasCam ? tmpCamPos.distanceTo(tmpStandPos) : 0;
          if (stand.data.preload || dist <= stand.data.loadDistance) {
            let score = dist;
            if (hasCam && dist > 0.01) {
              tmpToStand.subVectors(tmpStandPos, tmpCamPos).divideScalar(dist);
              const dot = tmpToStand.dot(tmpCamDir);
              if (dot > 0.25) score -= 5.0 * dot;
            }
            pending.push({ stand, dist, score });
          }
        });

        if (pending.length === 0) return;
        pending.sort((a, b) => Number(b.stand.data.preload) - Number(a.stand.data.preload) || a.score - b.score);

        for (let i = 0; i < pending.length; i++) {
          const st = pending[i].stand;
          if (activeLoads.size >= (st.data.preload ? MAX_PRELOAD_LOADS : MAX_CONCURRENT_LOADS)) break;
          activeLoads.add(st);
          st._beginAvatarLoad();
        }
      }

      function finishLoad(stand) {
        if (activeLoads.delete(stand)) {
          lastQueueCheck = -Infinity;
          updateQueue(performance.now());
        }
      }

      function reportProgress() {
        const status = getPreloadStatus(sceneEl);
        sceneEl.emit('aw-avatar-stands-progress', status, false);
        if (status.ready) {
          const { loaded, failed, total } = status;
          sceneEl.emit('aw-avatar-stands-ready', { loaded, failed, total }, false);
        }
      }

      function isPointerLockedToCanvas() {
        return Boolean(
          attachedCanvas && typeof document !== 'undefined' && document.pointerLockElement === attachedCanvas
        );
      }

      function syncReticleHover(active) {
        const next = Boolean(active);
        if (next === reticleHovered) return;
        reticleHovered = next;
        if (
          globalRoot &&
          globalRoot.AWorldsControls &&
          typeof globalRoot.AWorldsControls.setReticleHover === 'function'
        ) {
          globalRoot.AWorldsControls.setReticleHover(sceneEl, 'avatar-stand', next);
          return;
        }
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
        const reticle = document.querySelector('.aw-reticle');
        if (!reticle) return;
        if (next) {
          reticle.dataset.hover = '1';
          reticle.setAttribute('data-aw-reticle-hover', 'true');
        } else {
          delete reticle.dataset.hover;
          reticle.removeAttribute('data-aw-reticle-hover');
        }
      }

      function pickButton(clientX, clientY, useCenter) {
        if (!attachedCanvas || buttonEntries.length === 0) return null;
        const cam = getActiveCamera();
        if (!cam) return null;
        const centerAim = useCenter === undefined ? isPointerLockedToCanvas() : Boolean(useCenter);
        if (centerAim) {
          pointerNdc.x = 0;
          pointerNdc.y = 0;
        } else {
          const rect = attachedCanvas.getBoundingClientRect();
          if (!(rect.width > 0 && rect.height > 0)) return null;
          pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
          pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        }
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
        if (hoveredEntry !== nextEntry) {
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
        syncReticleHover(Boolean(hoveredEntry && isPointerLockedToCanvas()));
      }

      function onPointerMove(evt) {
        if (isPointerLockedToCanvas()) {
          setHovered(pickButton(0, 0, true));
          return;
        }
        if (attachedCanvas && evt.target !== attachedCanvas) {
          setHovered(null);
          return;
        }
        setHovered(pickButton(evt.clientX, evt.clientY, false));
      }

      function onPointerDown(evt) {
        if (evt.button !== 0) return;
        if (isPointerLockedToCanvas()) {
          downLocked = true;
          downX = 0;
          downY = 0;
          downEntry = pickButton(0, 0, true);
          return;
        }
        if (attachedCanvas && evt.target !== attachedCanvas) {
          downEntry = null;
          downLocked = false;
          return;
        }
        downLocked = false;
        downX = evt.clientX;
        downY = evt.clientY;
        downEntry = pickButton(evt.clientX, evt.clientY, false);
      }

      function onPointerUp(evt) {
        if (evt.button !== 0 || !downEntry) {
          downEntry = null;
          downLocked = false;
          return;
        }
        const prev = downEntry;
        const wasLocked = downLocked;
        downEntry = null;
        downLocked = false;
        let hit;
        if (wasLocked) {
          hit = pickButton(0, 0, true);
        } else {
          const dist = Math.hypot(evt.clientX - downX, evt.clientY - downY);
          if (dist > 8) return;
          hit = isPointerLockedToCanvas()
            ? pickButton(downX, downY, false)
            : pickButton(evt.clientX, evt.clientY, false);
        }
        if (hit && hit === prev) {
          hit.stand._triggerButtonAction(hit.action);
        }
      }

      function onPointerLeave() {
        if (isPointerLockedToCanvas()) return;
        downEntry = null;
        downLocked = false;
        setHovered(null);
      }

      function onPointerLockChange() {
        if (isPointerLockedToCanvas()) {
          setHovered(pickButton(0, 0, true));
        } else {
          downEntry = null;
          downLocked = false;
          setHovered(null);
        }
      }

      function updatePointerLockHover(now) {
        if (!isPointerLockedToCanvas()) {
          if (reticleHovered) syncReticleHover(false);
          return;
        }
        if (now - lastHoverCheck < 50) return;
        lastHoverCheck = now;
        setHovered(pickButton(0, 0, true));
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
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('pointerlockchange', onPointerLockChange);
        }
        if (sceneEl && typeof sceneEl.addEventListener === 'function') {
          sceneEl.addEventListener('aw-pointer-lock-request', onPointerLockRequest);
        }
      }

      function onPointerLockRequest(evt) {
        if (!evt || evt.defaultPrevented || isPointerLockedToCanvas()) return;
        const detail = evt.detail || {};
        if (
          Number.isFinite(detail.clientX) &&
          Number.isFinite(detail.clientY) &&
          pickButton(detail.clientX, detail.clientY, false)
        ) {
          evt.preventDefault();
        }
      }

      function detachCanvasListeners() {
        if (!attachedCanvas) return;
        attachedCanvas.removeEventListener('pointermove', onPointerMove);
        attachedCanvas.removeEventListener('pointerdown', onPointerDown);
        attachedCanvas.removeEventListener('pointerup', onPointerUp);
        attachedCanvas.removeEventListener('pointerleave', onPointerLeave);
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('pointerlockchange', onPointerLockChange);
        }
        if (sceneEl && typeof sceneEl.removeEventListener === 'function') {
          sceneEl.removeEventListener('aw-pointer-lock-request', onPointerLockRequest);
        }
        if (hoveredEntry) {
          attachedCanvas.style.cursor = '';
        }
        syncReticleHover(false);
        attachedCanvas = null;
        hoveredEntry = null;
        downEntry = null;
        downLocked = false;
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
        lastQueueCheck = -Infinity;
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
        updatePointerLockHover,
        finishLoad,
        stands,
        reportProgress,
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
          resolution: { type: 'int', default: 0 },
          renderDistance: { type: 'number', default: 10 },
          preload: { type: 'boolean', default: false },
          loadDistance: { type: 'number', default: 28 },
          activeDistance: { type: 'number', default: 7.5 },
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
          this._loadState = 'idle';
          this._compileToken = 0;
          this._avatarFormat = 'none';
          this._avatarBoneCount = 0;
          this._wearing = false;
          this._saved = false;
          this._busyWear = false;
          this._busySave = false;
          this._isActiveVisitor = false;
          this._lastActionAt = 0;
          this._lockedTimer = null;
          this._errorText = '';
          this._errorTimer = null;

          this._mirrors = globalRoot.AWorldsAvatar.mirrors;
          this._mirrors.initMirror.call(this);

          this._invStandMat = new THREE.Matrix4();
          this._tmpMat = new THREE.Matrix4();
          this._tmpPos = new THREE.Vector3();
          this._tmpQuat = new THREE.Quaternion();
          this._tmpScale = new THREE.Vector3();
          this._coordinator = getCoordinator(this.el.sceneEl, THREE);
          if (this._coordinator) {
            this._coordinator.registerStand(this);
          }

          this._onProxyLoaded = this._onProxyLoaded.bind(this);
          this._onProxyFallback = this._onProxyFallback.bind(this);
          this._onClientChange = this._redrawButton.bind(this, 'save');
          this._onSceneLocalChange = this._onSceneLocalChange.bind(this);
          this._onSceneAvatarLoaded = this._onSceneAvatarLoaded.bind(this);
          this._onSceneStandWear = this._onSceneStandWear.bind(this);

          const sceneEl = this.el.sceneEl;
          if (sceneEl) {
            sceneEl.addEventListener('aw-client-change', this._onClientChange);
            sceneEl.addEventListener('aw-avatar-local-change', this._onSceneLocalChange);
            sceneEl.addEventListener('aw-avatar-loaded', this._onSceneAvatarLoaded);
            sceneEl.addEventListener('aw-avatar-stand-wear', this._onSceneStandWear);
          }

          this._createProxyRig();
        },

        update: function (oldData) {
          const d = this.data;
          const needGeometryRebuild =
            !oldData ||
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

          const srcChanged = !oldData || oldData.src !== d.src || (!d.src.trim() && oldData.preload !== d.preload);
          const scaleChanged = !oldData || oldData.autoScale !== d.autoScale || oldData.heightTarget !== d.heightTarget;

          if (srcChanged) {
            this._resetLoadState();
          } else if (scaleChanged && this._proxyEl && this._proxyEl.hasAttribute('aw-avatar')) {
            this._applyProxyAvatarAttributes(resolveStandUrl(d.src));
          }

          if (d.preload && this._shouldQueueLoad()) {
            queueMicrotask(() => {
              if (this._coordinator) this._coordinator.updateQueue(performance.now());
            });
          }
          this._syncStateFromRigAndSharing();
        },

        remove: function () {
          clearTimeout(this._lockedTimer);
          this._lockedTimer = null;
          clearTimeout(this._errorTimer);
          this._errorTimer = null;
          this._errorText = '';
          if (this._coordinator) {
            this._coordinator.finishLoad(this);
            this._coordinator.unregisterStand(this);
            this._coordinator = null;
          }

          const sceneEl = this.el.sceneEl;
          if (sceneEl) {
            sceneEl.removeEventListener('aw-client-change', this._onClientChange);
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
          this._compileToken = (this._compileToken || 0) + 1;
          if (this._coordinator) {
            this._coordinator.finishLoad(this);
          }
          this._loadState = this.data.preload && !this.data.src.trim() ? 'error' : 'idle';
          if (this._loadState === 'error') {
            queueMicrotask(() => {
              if (this._coordinator && this._loadState === 'error') this._coordinator.reportProgress();
            });
          }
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
            trackHands: 'auto',
            idleAnimation: true,
            walkCycle: true
          });
        },

        _syncMirrorLoadingUniform: function () {
          const u = this._mirrorMesh && this._mirrorMesh.material && this._mirrorMesh.material.uniforms;
          if (!u || !u.uLoading) return;
          const active =
            (this._loadState === 'idle' || this._loadState === 'loading') && Boolean((this.data.src || '').trim());
          u.uLoading.value = active ? 1 : 0;
        },

        _beginAvatarLoad: function () {
          const url = resolveStandUrl(this.data.src);
          if (!url || !this._proxyEl) {
            if (this._coordinator) this._coordinator.finishLoad(this);
            return;
          }
          this._loadState = 'loading';
          this._syncMirrorLoadingUniform();
          this._redrawPlaque();
          this._applyProxyAvatarAttributes(url);
        },

        _onProxyFallback: function (evt) {
          if (evt && evt.target !== this._proxyEl) return;
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          if (this._loadState !== 'loading') return;
          this._loadState = 'error';
          this._syncMirrorLoadingUniform();
          this._avatarFormat = 'robot';
          this._avatarBoneCount = 0;
          this._redrawPlaque();
          if (this._coordinator) {
            this._coordinator.finishLoad(this);
            this._coordinator.reportProgress();
          }
        },

        _onProxyLoaded: function (evt) {
          if (evt && evt.target !== this._proxyEl) return;
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          if (this._loadState !== 'loading') return;
          const detail = (evt && evt.detail) || {};
          this._avatarFormat = detail.format || 'none';
          this._avatarBoneCount = detail.boneCount || 0;
          const finish = () => {
            this._syncMirrorLoadingUniform();
            this._redrawPlaque();
            if (this._coordinator) {
              this._coordinator.finishLoad(this);
              this._coordinator.reportProgress();
            }
          };
          if (detail.isFallback || (this.data.src && detail.format === 'robot')) {
            this._loadState = 'error';
            finish();
            return;
          }
          if (detail.gpuWarmed) {
            this._loadState = 'ready';
            finish();
            return;
          }
          const token = ++this._compileToken;
          const compileFn = this._mirrors && this._mirrors.compileForMirror;
          const proxyObj = this._proxyEl && this._proxyEl.object3D;
          if (typeof compileFn === 'function' && proxyObj) {
            compileFn(this.el.sceneEl, proxyObj).then(() => {
              if (this._compileToken !== token || this._loadState !== 'loading' || !this.el.isConnected) return;
              this._loadState = 'ready';
              finish();
            });
          } else {
            this._loadState = 'ready';
            finish();
          }
        },

        _disposeVisuals: function () {
          if (this._coordinator) {
            this._coordinator.unregisterButtonsForStand(this);
          }
          this._mirrors.disposeMirror(this);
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
          const shaderMat = this._mirrors.createMirrorMaterial(this);
          const mirrorMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), shaderMat);
          mirrorMesh.name = 'aw-stand-mirror-surface';
          mirrorMesh.position.set(0, mirrorCenterY, 0);
          mirrorMesh.onBeforeRender = this._mirrors.renderReflection.bind(this);
          this._mirrorMesh = mirrorMesh;
          this._group.add(mirrorMesh);
          this._syncMirrorLoadingUniform();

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

          const plinthW = w + fw * 2 + 0.14;
          const plinthD = 0.28;
          const plinth = new THREE.Mesh(new THREE.BoxGeometry(plinthW, PLINTH_HEIGHT, plinthD), plinthMat);
          plinth.position.set(0, d.floorOffset + PLINTH_HEIGHT / 2, 0.02);
          plinth.receiveShadow = true;
          plinth.castShadow = true;
          fg.add(plinth);

          const frameParts = [
            {
              geometry: new THREE.PlaneGeometry(w + fw * 0.4, h + fw * 0.4),
              rotY: Math.PI,
              pos: [0, mirrorCenterY, -0.012]
            }
          ];
          const accentParts = [
            {
              geometry: new THREE.BoxGeometry(plinthW - 0.04, 0.008, 0.014),
              pos: [0, d.floorOffset + PLINTH_HEIGHT + 0.002, plinthD / 2 + 0.015]
            }
          ];

          if (d.frame) {
            const depth = 0.055;
            const barZ = -depth / 2 + 0.01;
            frameParts.push(
              {
                geometry: new THREE.BoxGeometry(w + fw * 2, fw, depth),
                pos: [0, mirrorCenterY + h / 2 + fw / 2, barZ]
              },
              {
                geometry: new THREE.BoxGeometry(w + fw * 2, fw * 0.75, depth),
                pos: [0, mirrorCenterY - h / 2 - (fw * 0.75) / 2, barZ]
              },
              { geometry: new THREE.BoxGeometry(fw, h, depth), pos: [-w / 2 - fw / 2, mirrorCenterY, barZ] },
              { geometry: new THREE.BoxGeometry(fw, h, depth), pos: [w / 2 + fw / 2, mirrorCenterY, barZ] }
            );
            accentParts.push({
              geometry: new THREE.BoxGeometry(w * 0.46, 0.009, 0.012),
              pos: [0, mirrorCenterY + h / 2 + fw + 0.004, 0.006]
            });
          }

          fg.add(new THREE.Mesh(this._mirrors.mergeStaticBoxGeometries(frameParts), frameMat));
          fg.add(new THREE.Mesh(this._mirrors.mergeStaticBoxGeometries(accentParts), accentMat));

          this._frameGroup = fg;
          this._group.add(fg);

          if (d.showPlaque || d.showButtons) {
            this._buildConsoleUi(w, fw, frameMat, accentMat);
          }
        },

        _buildConsoleUi: function (w, fw, frameMat, accentMat) {
          const d = this.data;
          const showPlaque = !!d.showPlaque;
          const showButtons = !!d.showButtons;

          const barW =
            showPlaque && showButtons ? clamp(w + fw * 2, 1.28, 1.62) : showPlaque ? clamp(w, 0.9, 1.35) : 0.72;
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
            const plaqueX = showButtons ? -barW / 2 + plaqueW / 2 + 0.015 : 0;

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
            const wearX = showPlaque ? barW * 0.165 : -0.175;
            const saveX = showPlaque ? barW * 0.385 : 0.175;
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

        _clearError: function () {
          if (this._errorTimer) {
            clearTimeout(this._errorTimer);
            this._errorTimer = null;
          }
          if (this._errorText) {
            this._errorText = '';
            this._redrawPlaque();
          }
        },

        _showError: function (msg) {
          const text = typeof msg === 'string' ? msg.trim() : '';
          if (!text) return;
          if (this._errorTimer) {
            clearTimeout(this._errorTimer);
            this._errorTimer = null;
          }
          this._errorText = text;
          this._errorTimer = setTimeout(() => {
            this._errorTimer = null;
            this._errorText = '';
            this._redrawPlaque();
          }, 3500);
          this._redrawPlaque();
        },

        _redrawPlaque: function () {
          if (!this._plaqueCanvas || !this._plaqueTex) return;
          paintPlaqueCanvas(this._plaqueCanvas, {
            name: this.data.name,
            author: this.data.author,
            license: this.data.license,
            accentColor: this.data.accentColor,
            locked: Boolean(this._lockedTimer),
            loadState: this._loadState,
            errorText: this._errorText
          });
          this._plaqueTex.needsUpdate = true;
        },

        _canSave: function () {
          const sharing = this.el.sceneEl.components['aw-sharing'];
          const state = sharing && typeof sharing.getState === 'function' && sharing.getState();
          if (state && typeof state.canSave === 'boolean') return state.canSave;
          const client = globalRoot.AWorldsClient;
          return Boolean(client && typeof client.getState === 'function' && client.getState().trusted);
        },

        _redrawButton: function (action) {
          const btn = this._buttons[action];
          if (!btn) return;
          paintButtonCanvas(btn.canvas, {
            kind: action,
            disabled: action === 'save' && !this._canSave(),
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
            } catch (_err) {}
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
            return found && found.object3D ? found : null;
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
          const tc =
            ctrlEl.components && (ctrlEl.components['tracked-controls'] || ctrlEl.components['tracked-controls-webxr']);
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
          const myUrl = resolveStandUrl(this.data.src);
          let nextWearing = false;
          let nextSaved = this._saved;

          if (sharing && typeof sharing.getState === 'function') {
            const st = sharing.getState();
            const primary = st && st.localAvatar;
            const list = st && Array.isArray(st.localAvatars) ? st.localAvatars : [];
            if (typeof sharing.isWearingUrl === 'function' && myUrl && sharing.isWearingUrl(myUrl)) {
              nextWearing = true;
            } else if (primary) {
              const primaryRaw = primary.url || primary.src || '';
              const primaryUrl =
                primaryRaw && primaryRaw.indexOf('blob:') !== 0 ? resolveStandUrl(primaryRaw) : primaryRaw;
              nextWearing = this._matchesCurrentAvatar(primaryUrl, primary.name || '');
            }
            let foundSaved = Boolean(
              typeof sharing.hasSavedAvatarUrl === 'function' && myUrl && sharing.hasSavedAvatarUrl(myUrl)
            );
            if (!foundSaved) {
              for (let i = 0; i < list.length; i++) {
                const item = list[i];
                const itemRaw = item ? item.url || item.src || '' : '';
                const itemUrl = itemRaw && itemRaw.indexOf('blob:') !== 0 ? resolveStandUrl(itemRaw) : itemRaw;
                if (item && this._matchesCurrentAvatar(itemUrl, item.name || '')) {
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
            const rigSrc =
              (rigEl && rigEl.dataset && rigEl.dataset.awAvatarSourceUrl) ||
              (rigAvatar && rigAvatar.data && rigAvatar.data.src) ||
              '';
            if (rigSrc) {
              const rigUrl = rigSrc.indexOf('blob:') !== 0 ? resolveStandUrl(rigSrc) : rigSrc;
              nextWearing = this._matchesCurrentAvatar(rigUrl, '');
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
          const sceneEl = this.el.sceneEl;
          const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];
          const myUrl = resolveStandUrl(this.data.src);

          let nextWearing = Boolean(
            sharing && typeof sharing.isWearingUrl === 'function' && myUrl && sharing.isWearingUrl(myUrl)
          );
          if (!nextWearing && primary) {
            const primaryRaw = primary.url || primary.src || '';
            const primaryUrl =
              primaryRaw && primaryRaw.indexOf('blob:') !== 0 ? resolveStandUrl(primaryRaw) : primaryRaw;
            nextWearing = this._matchesCurrentAvatar(primaryUrl, primary.name || '');
          }
          if (nextWearing !== this._wearing) {
            this._wearing = nextWearing;
            this._redrawButton('wear');
          }

          if (avatars) {
            let foundSaved = Boolean(
              sharing && typeof sharing.hasSavedAvatarUrl === 'function' && myUrl && sharing.hasSavedAvatarUrl(myUrl)
            );
            if (!foundSaved) {
              for (let i = 0; i < avatars.length; i++) {
                const item = avatars[i];
                const itemRaw = item ? item.url || item.src || '' : '';
                const itemUrl = itemRaw && itemRaw.indexOf('blob:') !== 0 ? resolveStandUrl(itemRaw) : itemRaw;
                if (item && this._matchesCurrentAvatar(itemUrl, item.name || '')) {
                  foundSaved = true;
                  break;
                }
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
          const src = resolveStandUrl(d.src);
          this._clearError();
          if (!src) {
            const emptyErr = 'Could not wear avatar';
            this._showError(emptyErr);
            if (typeof console !== 'undefined' && typeof console.warn === 'function') {
              console.warn('[aw-avatar-stand] wear failed: missing avatar src');
            }
            const emptyDetail = {
              src: '',
              name: d.name,
              author: d.author,
              license: d.license,
              ok: false,
              error: emptyErr
            };
            this.el.emit('aw-avatar-stand-wear', emptyDetail, true);
            return Promise.resolve(emptyDetail);
          }

          const sceneEl = this.el.sceneEl;
          const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];

          const finish = function (ok, error) {
            self._busyWear = false;
            let errMsg = '';
            if (ok) {
              self._clearError();
              self._wearing = true;
              if (self._coordinator) {
                self._coordinator.syncAllStandsWearing(src, d.name);
              }
            } else {
              errMsg = typeof error === 'string' && error.trim() ? error.trim() : 'Could not wear avatar';
              self._showError(errMsg);
              if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn('[aw-avatar-stand] wear failed for ' + src + ':', errMsg);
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
            if (!ok) detail.error = errMsg;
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
                const ok =
                  res === undefined ? true : typeof res === 'object' && res !== null ? res.ok !== false : !!res;
                const errMsg = !ok && typeof res === 'object' && res !== null ? res.error || res.reason || '' : '';
                return finish(ok, errMsg);
              })
              .catch(function (err) {
                return finish(false, err && err.message ? err.message : 'Could not wear avatar');
              });
          }

          const rigEl = this._getLocalRig();
          if (!rigEl) {
            return Promise.resolve(finish(false, 'Local avatar rig not found'));
          }
          rigEl.dataset.awAvatarSourceUrl = src;
          rigEl.setAttribute('aw-avatar', 'src', src);
          return Promise.resolve(finish(true));
        },

        save: function () {
          const self = this;
          const d = this.data;
          const src = resolveStandUrl(d.src);
          this._clearError();
          if (!src) {
            const emptyErr = 'Could not save avatar';
            this._showError(emptyErr);
            if (typeof console !== 'undefined' && typeof console.warn === 'function') {
              console.warn('[aw-avatar-stand] save failed: missing avatar src');
            }
            const emptyDetail = {
              src: '',
              name: d.name,
              author: d.author,
              license: d.license,
              ok: false,
              error: emptyErr
            };
            this.el.emit('aw-avatar-stand-save', emptyDetail, true);
            return Promise.resolve(emptyDetail);
          }

          const sceneEl = this.el.sceneEl;
          const sharing = sceneEl && sceneEl.components && sceneEl.components['aw-sharing'];

          const finish = function (ok, error, skipPlaqueError) {
            self._busySave = false;
            let errMsg = '';
            if (ok) {
              self._clearError();
              self._saved = true;
            } else {
              errMsg = typeof error === 'string' && error.trim() ? error.trim() : 'Could not save avatar';
              if (!skipPlaqueError) {
                self._showError(errMsg);
              }
              if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                console.warn('[aw-avatar-stand] save failed for ' + src + ':', errMsg);
              }
            }
            self._redrawButton('save');
            const detail = {
              src,
              name: d.name,
              author: d.author,
              license: d.license,
              ok: !!ok
            };
            if (!ok) detail.error = errMsg;
            self.el.emit('aw-avatar-stand-save', detail, true);
            return detail;
          };

          if (!this._canSave()) {
            clearTimeout(this._lockedTimer);
            this._lockedTimer = setTimeout(() => {
              this._lockedTimer = null;
              this._redrawPlaque();
            }, 2500);
            this._redrawPlaque();
            return Promise.resolve(finish(false, 'Install extension to save', true));
          }

          if (sharing && typeof sharing.saveAvatarFromUrl === 'function') {
            this._busySave = true;
            this._redrawButton('save');
            return Promise.resolve()
              .then(function () {
                return sharing.saveAvatarFromUrl(src, { name: d.name });
              })
              .then(function (res) {
                const ok =
                  res === undefined ? true : typeof res === 'object' && res !== null ? res.ok !== false : !!res;
                const errMsg = !ok && typeof res === 'object' && res !== null ? res.error || res.reason || '' : '';
                return finish(ok, errMsg);
              })
              .catch(function (err) {
                return finish(false, err && err.message ? err.message : 'Could not save avatar');
              });
          }

          return Promise.resolve(finish(false, 'Could not save avatar'));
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
            live: !!this._live,
            format: this._avatarFormat,
            boneCount: this._avatarBoneCount,
            errorText: this._errorText || ''
          };
        },

        tick: function (time, timeDelta) {
          if (this._coordinator) {
            const now = performance.now();
            this._coordinator.updateQueue(now);
            this._coordinator.updatePointerLockHover(now);
          }
          this._mirrors.tickMirrors.call(this, time, timeDelta);
        },

        recaptureBackdrop: function () {
          this._mirrors.recaptureBackdrop.call(this);
        },

        _visitorInGlass: function (dist) {
          if (dist > this.data.renderDistance || this._loadState !== 'ready') return false;
          const camera = this._getVisitorCameraEl();
          const rig = this._getLocalRig();
          if (!camera || !rig || !rig.object3D) return false;
          this._invStandMat.copy(this.el.object3D.matrixWorld).invert();
          rig.object3D.updateWorldMatrix(true, false);
          camera.object3D.updateWorldMatrix(true, false);
          const pos = this._proxyPos.setFromMatrixPosition(rig.object3D.matrixWorld).applyMatrix4(this._invStandMat);
          this._tmpMat.multiplyMatrices(this._invStandMat, camera.object3D.matrixWorld);
          this._tmpMat.decompose(this._tmpPos, this._tmpQuat, this._tmpScale);
          const eye = this._tmpPos;
          if (eye.z <= 0.04 || pos.z <= 0.04 || pos.z > this.data.activeDistance) return false;
          const hit = (eye.x * pos.z + pos.x * eye.z) / (eye.z + pos.z);
          return Math.abs(hit) <= this._mirrorMesh.geometry.parameters.width / 2 + 0.55;
        },

        _syncProxyHand: function (hand, selector, side) {
          const source = this._getVisitorHandEl(selector);
          const obj = hand.object3D;
          obj.visible = this._isHandTracked(source, side);
          if (!obj.visible) return;
          source.object3D.updateWorldMatrix(true, false);
          this._tmpMat.multiplyMatrices(this._invStandMat, source.object3D.matrixWorld);
          this._tmpMat.decompose(obj.position, obj.quaternion, this._tmpScale);
          obj.position.sub(this._proxyPos);
        },

        _syncProxyPose: function (time, delta) {
          const proxy = this._proxyEl.object3D;
          proxy.position.copy(this._proxyPos);
          this._proxyCamEl.object3D.position.subVectors(this._tmpPos, this._proxyPos);
          this._proxyCamEl.object3D.quaternion.copy(this._tmpQuat);
          this._syncProxyHand(this._proxyLeftEl, this.data.leftHandSelector, 'left');
          this._syncProxyHand(this._proxyRightEl, this.data.rightHandSelector, 'right');
          proxy.updateMatrixWorld(true);
          const avatar = this._proxyEl.components['aw-avatar'];
          if (!avatar) return;
          if (!this._lastPoseTime || time - this._lastPoseTime > delta + 1) avatar._hasPrevRigPos = false;
          this._lastPoseTime = time;
          avatar._updatePose(delta);
        }
      });
    }

    if (AFRAME && THREE_GLOBAL) {
      registerComponent(AFRAME, THREE_GLOBAL);
    }

    return {
      getPreloadStatus,
      MAX_CONCURRENT_LOADS,
      MAX_PRELOAD_LOADS,
      DEFAULT_PROXY_Z,
      PLINTH_HEIGHT,
      normalizeUrl,
      registerComponent
    };
  }
);
