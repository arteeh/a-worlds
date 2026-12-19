(function (root) {
  'use strict';

  if (!root || !root.AFRAME) return;
  const AFRAME = root.AFRAME;
  const THREE = AFRAME.THREE || root.THREE;
  if (!THREE) return;

  const CONTROLLER_COMPONENTS = [
    'laser-controls',
    'hand-controls',
    'meta-touch-controls',
    'oculus-touch-controls',
    'pico-controls',
    'valve-index-controls',
    'windows-motion-controls',
    'hp-mixed-reality-controls',
    'vive-controls',
    'tracked-controls',
    'tracked-controls-webxr'
  ];

  const MAX_DT_MS = 100;
  const EPSILON = 1e-6;
  const DEFAULT_JUMP_SPEED = 4.5;
  const DEFAULT_GRAVITY = 12;
  const DOUBLE_TAP_MAX_DURATION_MS = 240;
  const DOUBLE_TAP_MAX_MOVE_PX = 18;
  const DOUBLE_TAP_MAX_INTERVAL_MS = 320;
  const DOUBLE_TAP_MAX_DISTANCE_PX = 48;
  const DOUBLE_TAP_IGNORE_SELECTOR =
    '#joy, button, a, input, textarea, select, label, [role="button"], .aw-menu-toggle-btn, .a-enter-vr-button, .a-enter-ar-button';
  const RETICLE_STYLE_ID = 'aw-controls-reticle-style';

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function isFiniteVec3(v) {
    return Boolean(v) && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
  }

  function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function isSpaceKey(e) {
    return Boolean(e) && (e.code === 'Space' || (!e.code && (e.key === ' ' || e.key === 'Spacebar')));
  }

  function nowMs() {
    if (root.performance && typeof root.performance.now === 'function') {
      return root.performance.now();
    }
    return Date.now();
  }

  function isIgnoredDoubleTapTarget(target, joyPad) {
    if (!target || typeof target !== 'object') return true;
    if (joyPad && typeof joyPad.contains === 'function' && joyPad.contains(target)) return true;
    if (isEditableTarget(target)) return true;
    if (typeof target.closest === 'function' && target.closest(DOUBLE_TAP_IGNORE_SELECTOR)) return true;
    return false;
  }

  function findTouchById(touchList, id) {
    if (!touchList || typeof touchList.length !== 'number') return null;
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i] && touchList[i].identifier === id) return touchList[i];
    }
    return null;
  }

  function countTouchesOnTarget(touchList, target) {
    if (!touchList || typeof touchList.length !== 'number') return 0;
    let count = 0;
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i] && touchList[i].target === target) count += 1;
    }
    return count;
  }

  function getHandFromEntity(el) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    for (let i = 0; i < CONTROLLER_COMPONENTS.length; i++) {
      const name = CONTROLLER_COMPONENTS[i];
      const comp = el.components && el.components[name];
      if (comp && comp.data && (comp.data.hand === 'left' || comp.data.hand === 'right')) {
        return comp.data.hand;
      }
      const attr = el.getAttribute(name);
      if (!attr) continue;
      if (typeof attr === 'object' && (attr.hand === 'left' || attr.hand === 'right')) {
        return attr.hand;
      }
      if (typeof attr === 'string') {
        const match = attr.match(/(?:^|;)\s*hand\s*:\s*(left|right)\b/i);
        if (match) return match[1].toLowerCase();
      }
    }
    return null;
  }

  function findController(rigEl, sceneEl, selector, hand) {
    const query = (rootEl, sel) => {
      if (!rootEl || typeof rootEl.querySelector !== 'function') return null;
      try {
        return rootEl.querySelector(sel);
      } catch (_err) {
        return null;
      }
    };

    if (selector) {
      return (
        query(rigEl, selector) || query(sceneEl, selector) || (root.document ? query(root.document, selector) : null)
      );
    }

    const idSelectors = hand === 'left' ? ['#left', '#left-hand'] : ['#right', '#right-hand'];
    for (let i = 0; i < idSelectors.length; i++) {
      const found = query(rigEl, idSelectors[i]) || query(sceneEl, idSelectors[i]);
      if (found) return found;
    }

    const containers = [rigEl, sceneEl];
    const attrSelector = CONTROLLER_COMPONENTS.map((c) => '[' + c + ']').join(', ');
    for (let c = 0; c < containers.length; c++) {
      const container = containers[c];
      if (!container || typeof container.querySelectorAll !== 'function') continue;
      const nodes = container.querySelectorAll(attrSelector);
      for (let i = 0; i < nodes.length; i++) {
        if (getHandFromEntity(nodes[i]) === hand) return nodes[i];
      }
    }
    return null;
  }

  function extractThumbstickAxes(detail) {
    const axis = detail && detail.axis;
    if (!Array.isArray(axis)) return null;
    if (axis.length >= 4) return { x: axis[2] || 0, y: axis[3] || 0 };
    if (axis.length >= 2) return { x: axis[0] || 0, y: axis[1] || 0 };
    return null;
  }

  function createBubblingEvent(name, detail) {
    const EventCtor = root.CustomEvent;
    if (typeof EventCtor === 'function') {
      return new EventCtor(name, { bubbles: true, composed: true, detail });
    }
    return { type: name, bubbles: true, composed: true, detail };
  }

  AFRAME.registerComponent('aw-controls', {
    schema: {
      enabled: { type: 'boolean', default: true },
      speed: { type: 'number', default: 3.2 },
      runMultiplier: { type: 'number', default: 1.8 },
      deadzone: { type: 'number', default: 0.15 },
      snapTurn: { type: 'boolean', default: true },
      snapAngle: { type: 'number', default: 30 },
      snapThreshold: { type: 'number', default: 0.75 },
      snapRelease: { type: 'number', default: 0.3 },
      jump: { type: 'boolean', default: true },
      doubleTapJump: { type: 'boolean', default: true },
      jumpSpeed: { type: 'number', default: DEFAULT_JUMP_SPEED },
      gravity: { type: 'number', default: DEFAULT_GRAVITY },
      leftHand: { type: 'string', default: '' },
      rightHand: { type: 'string', default: '' },
      camera: { type: 'string', default: '' },
      joystick: { type: 'string', default: '#joy' },
      bounds: { type: 'string', default: 'none' },
      boundsRadius: { type: 'number', default: 0 },
      boundsCenter: { type: 'vec3', default: { x: 0, y: 0, z: 0 } },
      boundsMin: { type: 'vec3', default: { x: -10, y: 0, z: -10 } },
      boundsMax: { type: 'vec3', default: { x: 10, y: 0, z: 10 } }
    },

    init() {
      this.keys = new Set();
      this.stick = { x: 0, y: 0 };
      this.joy = { x: 0, y: 0 };
      this.suspended = false;

      this._paused = false;
      this._snapLatched = false;
      this._grounded = true;
      this._jumpVelocity = 0;
      this._jumpQueued = false;
      this._groundY = null;
      this._spaceDown = false;
      this._aButtonDown = false;
      this._activeTap = null;
      this._lastTap = null;
      this._leftEl = null;
      this._rightEl = null;
      this._leftUsesThumbstick = false;
      this._rightUsesThumbstick = false;
      this._joyPad = null;
      this._joyKnob = null;
      this._joyPointerId = null;
      this._waitingForDom = false;
      this._waitingForSceneLoad = false;
      this._hasLastPos = false;
      this._boundsDirty = true;

      this._forward = new THREE.Vector3();
      this._right = new THREE.Vector3();
      this._head = new THREE.Vector3();
      this._currFoot = new THREE.Vector3();
      this._from = new THREE.Vector3();
      this._to = new THREE.Vector3();
      this._boundsOut = new THREE.Vector3();
      this._lastFoot = new THREE.Vector3();
      this._lastRigPos = new THREE.Vector3();

      this._onKeyDown = this._onKeyDown.bind(this);
      this._onKeyUp = this._onKeyUp.bind(this);
      this._onBlur = this._onBlur.bind(this);
      this._onVisibilityChange = this._onVisibilityChange.bind(this);
      this._inXr = Boolean(
        this.el.sceneEl && typeof this.el.sceneEl.is === 'function' && this.el.sceneEl.is('vr-mode')
      );
      this._reticleEl = null;
      this._reticleHoverSources = new Set();
      this._lookEl = null;
      this._lookComp = null;
      this._lockCanvas = null;
      this._pendingLockFromDown = false;
      this._pointerLockErrorAt = 0;

      this._onMenuChange = this._onMenuChange.bind(this);
      this._onPointerLockChange = this._onPointerLockChange.bind(this);
      this._onPointerLockError = this._onPointerLockError.bind(this);
      this._onCanvasPointerDown = this._onCanvasPointerDown.bind(this);
      this._onCanvasClick = this._onCanvasClick.bind(this);
      this._onRenderTargetLoaded = this._onRenderTargetLoaded.bind(this);
      this._onEnterVr = this._onEnterVr.bind(this);
      this._onExitVr = this._onExitVr.bind(this);
      this._onChildAttached = this._onChildAttached.bind(this);
      this._onSceneLoaded = this._onSceneLoaded.bind(this);
      this._onDomReady = this._onDomReady.bind(this);

      this._onLeftThumbstick = this._onLeftThumbstick.bind(this);
      this._onLeftAxisMove = this._onLeftAxisMove.bind(this);
      this._onLeftYButtonDown = this._onLeftYButtonDown.bind(this);
      this._onLeftDisconnect = this._onLeftDisconnect.bind(this);

      this._onRightThumbstick = this._onRightThumbstick.bind(this);
      this._onRightAxisMove = this._onRightAxisMove.bind(this);
      this._onRightAButtonDown = this._onRightAButtonDown.bind(this);
      this._onRightAButtonUp = this._onRightAButtonUp.bind(this);
      this._onRightDisconnect = this._onRightDisconnect.bind(this);

      this._onJoyPointerDown = this._onJoyPointerDown.bind(this);
      this._onJoyPointerMove = this._onJoyPointerMove.bind(this);
      this._onJoyPointerEnd = this._onJoyPointerEnd.bind(this);

      this._onTouchStart = this._onTouchStart.bind(this);
      this._onTouchMove = this._onTouchMove.bind(this);
      this._onTouchEnd = this._onTouchEnd.bind(this);
      this._onTouchCancel = this._onTouchCancel.bind(this);

      if (typeof root.addEventListener === 'function') {
        root.addEventListener('keydown', this._onKeyDown);
        root.addEventListener('keyup', this._onKeyUp);
        root.addEventListener('blur', this._onBlur);
      }
      if (root.document && typeof root.document.addEventListener === 'function') {
        root.document.addEventListener('visibilitychange', this._onVisibilityChange);
        root.document.addEventListener('pointerlockchange', this._onPointerLockChange);
        root.document.addEventListener('pointerlockerror', this._onPointerLockError);
        root.document.addEventListener('touchstart', this._onTouchStart, { passive: true });
        root.document.addEventListener('touchmove', this._onTouchMove, { passive: true });
        root.document.addEventListener('touchend', this._onTouchEnd, { passive: true });
        root.document.addEventListener('touchcancel', this._onTouchCancel, { passive: true });
      }

      const sceneEl = this.el.sceneEl;
      this._menuTarget = sceneEl || this.el;
      if (this._menuTarget && typeof this._menuTarget.addEventListener === 'function') {
        this._menuTarget.addEventListener('aw-menu-change', this._onMenuChange);
        this._menuTarget.addEventListener('aw-portal-confirm-change', this._onMenuChange);
      }
      if (typeof this.el.addEventListener === 'function') {
        this.el.addEventListener('child-attached', this._onChildAttached);
      }
      if (sceneEl && typeof sceneEl.addEventListener === 'function') {
        sceneEl.addEventListener('enter-vr', this._onEnterVr);
        sceneEl.addEventListener('exit-vr', this._onExitVr);
        sceneEl.addEventListener('render-target-loaded', this._onRenderTargetLoaded);
        if (!sceneEl.hasLoaded) {
          this._waitingForSceneLoad = true;
          sceneEl.addEventListener('loaded', this._onSceneLoaded);
        }
      }

      this.rebind();
      this._syncReticle();

      if (!this._joyPad && this.data.joystick && root.document && root.document.readyState === 'loading') {
        this._waitingForDom = true;
        root.document.addEventListener('DOMContentLoaded', this._onDomReady);
      }
    },

    update(oldData) {
      if (!oldData) return;

      if (oldData.enabled !== undefined && oldData.enabled !== this.data.enabled) {
        if (!this.data.enabled) this.resetInputs();
        this._syncReticle();
      }
      if (oldData.snapTurn !== undefined && oldData.snapTurn !== this.data.snapTurn && !this.data.snapTurn) {
        this._snapLatched = false;
      }
      if (oldData.jump !== undefined && oldData.jump !== this.data.jump && !this.data.jump) {
        this._jumpQueued = false;
        this._resetDoubleTap();
      }
      if (
        oldData.doubleTapJump !== undefined &&
        oldData.doubleTapJump !== this.data.doubleTapJump &&
        !this.data.doubleTapJump
      ) {
        this._resetDoubleTap();
      }
      if (oldData.leftHand !== this.data.leftHand || oldData.rightHand !== this.data.rightHand) {
        this._bindControllers();
      }
      if (oldData.joystick !== this.data.joystick) {
        this._bindJoystick();
      }
      if (
        oldData.bounds !== this.data.bounds ||
        oldData.boundsRadius !== this.data.boundsRadius ||
        oldData.boundsCenter !== this.data.boundsCenter ||
        oldData.boundsMin !== this.data.boundsMin ||
        oldData.boundsMax !== this.data.boundsMax
      ) {
        this._boundsDirty = true;
      }
    },

    pause() {
      this._paused = true;
      this.resetInputs();
      this._syncReticle();
    },

    play() {
      this._paused = false;
      this._syncReticle();
    },

    remove() {
      this.resetInputs();
      this._grounded = true;
      this._jumpVelocity = 0;
      this._jumpQueued = false;
      this._groundY = null;
      this._hasLastPos = false;
      this._unbindControllers();
      this._unbindJoystick();
      this._unbindLookControls();
      this._unbindLockCanvas();

      if (typeof root.removeEventListener === 'function') {
        root.removeEventListener('keydown', this._onKeyDown);
        root.removeEventListener('keyup', this._onKeyUp);
        root.removeEventListener('blur', this._onBlur);
      }
      if (root.document && typeof root.document.removeEventListener === 'function') {
        root.document.removeEventListener('visibilitychange', this._onVisibilityChange);
        root.document.removeEventListener('pointerlockchange', this._onPointerLockChange);
        root.document.removeEventListener('pointerlockerror', this._onPointerLockError);
        root.document.removeEventListener('touchstart', this._onTouchStart);
        root.document.removeEventListener('touchmove', this._onTouchMove);
        root.document.removeEventListener('touchend', this._onTouchEnd);
        root.document.removeEventListener('touchcancel', this._onTouchCancel);
        if (this._waitingForDom) {
          root.document.removeEventListener('DOMContentLoaded', this._onDomReady);
          this._waitingForDom = false;
        }
      }
      if (this._menuTarget && typeof this._menuTarget.removeEventListener === 'function') {
        this._menuTarget.removeEventListener('aw-menu-change', this._onMenuChange);
        this._menuTarget.removeEventListener('aw-portal-confirm-change', this._onMenuChange);
      }
      if (typeof this.el.removeEventListener === 'function') {
        this.el.removeEventListener('child-attached', this._onChildAttached);
      }
      if (this.el.sceneEl && typeof this.el.sceneEl.removeEventListener === 'function') {
        this.el.sceneEl.removeEventListener('enter-vr', this._onEnterVr);
        this.el.sceneEl.removeEventListener('exit-vr', this._onExitVr);
        this.el.sceneEl.removeEventListener('render-target-loaded', this._onRenderTargetLoaded);
        if (this._waitingForSceneLoad) {
          this.el.sceneEl.removeEventListener('loaded', this._onSceneLoaded);
          this._waitingForSceneLoad = false;
        }
      }
      this._destroyReticle();
    },

    constrain(_from, to) {
      return this.applyBounds(to, this._boundsOut);
    },

    groundHeight: null,

    applyBounds(point, out) {
      const target = out || new THREE.Vector3();
      target.copy(point);

      const mode = (this.data.bounds || 'none').toLowerCase();
      const center = this.data.boundsCenter || { x: 0, y: 0, z: 0 };

      if (mode === 'circle' || mode === 'disc' || (mode === 'none' && this.data.boundsRadius > 0)) {
        const radius = this.data.boundsRadius > 0 ? this.data.boundsRadius : 10;
        const dx = target.x - center.x;
        const dz = target.z - center.z;
        const dist = Math.hypot(dx, dz);
        if (dist > radius && dist > 0) {
          const scale = radius / dist;
          target.x = center.x + dx * scale;
          target.z = center.z + dz * scale;
        }
        return target;
      }

      if (mode === 'box' || mode === 'rect') {
        const bMin = this.data.boundsMin || { x: -10, y: 0, z: -10 };
        const bMax = this.data.boundsMax || { x: 10, y: 0, z: 10 };
        const minX = Math.min(bMin.x, bMax.x) + center.x;
        const maxX = Math.max(bMin.x, bMax.x) + center.x;
        const minZ = Math.min(bMin.z, bMax.z) + center.z;
        const maxZ = Math.max(bMin.z, bMax.z) + center.z;
        target.x = clamp(target.x, minX, maxX);
        target.z = clamp(target.z, minZ, maxZ);
      }

      return target;
    },

    setSuspended(suspended) {
      const next = Boolean(suspended);
      if (this.suspended === next) return;
      this.suspended = next;
      if (next) this.resetInputs();
    },

    isSuspended() {
      return Boolean(this.suspended || this._menuOpen || this._confirmOpen || !this.data.enabled || this._paused);
    },

    resetInputs() {
      this.keys.clear();
      this.stick.x = 0;
      this.stick.y = 0;
      this._snapLatched = false;
      this._spaceDown = false;
      this._aButtonDown = false;
      this._jumpQueued = false;
      this._resetDoubleTap();
      this._resetJoystick();
    },

    jump() {
      if (this.isSuspended() || !this.data.jump) return false;
      if (!this._grounded || this._jumpQueued) return false;
      const jumpSpeed = Number.isFinite(this.data.jumpSpeed) ? this.data.jumpSpeed : 0;
      const gravity = Number.isFinite(this.data.gravity) ? this.data.gravity : 0;
      if (!(jumpSpeed > 0) || !(gravity > 0)) return false;
      this._jumpQueued = true;
      return true;
    },

    isGrounded() {
      return Boolean(this._grounded && !this._jumpQueued);
    },

    rebind() {
      this._bindControllers();
      this._bindJoystick();
      this._bindLookControls();
      this._bindLockCanvas();
    },

    setReticleHover(source, active) {
      const key = String(source || 'default');
      if (active) {
        this._reticleHoverSources.add(key);
      } else {
        this._reticleHoverSources.delete(key);
      }
      this._applyReticleHover();
    },

    snapTurnBy(degrees) {
      if (!Number.isFinite(degrees) || degrees === 0) return;
      const rig = this.el.object3D;
      const camera = this._getCamera();
      if (!rig || !camera) return;

      const radians = THREE.MathUtils.degToRad(degrees);
      rig.updateMatrixWorld(true);
      camera.getWorldPosition(this._head);

      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const ox = rig.position.x - this._head.x;
      const oz = rig.position.z - this._head.z;

      rig.position.x = this._head.x + ox * cos + oz * sin;
      rig.position.z = this._head.z - ox * sin + oz * cos;
      rig.rotation.y += radians;
      rig.updateMatrixWorld(true);

      if (this._hasLastPos) {
        this._lastRigPos.copy(rig.position);
      }
    },

    tick(_time, dt) {
      const inactive = this.isSuspended();
      if (inactive && (this._grounded || this._paused || !this.data.enabled)) return;
      if (!(dt > 0)) return;

      const rig = this.el.object3D;
      const camera = this._getCamera();
      if (!rig || !camera) return;

      const stepSec = Math.min(dt, MAX_DT_MS) / 1000;
      const input = inactive ? { mag: 0 } : this._readMoveInput();

      rig.updateMatrixWorld(true);
      camera.getWorldPosition(this._head);

      const rigTeleported =
        this._hasLastPos &&
        (Math.abs(rig.position.x - this._lastRigPos.x) > EPSILON ||
          Math.abs(rig.position.y - this._lastRigPos.y) > EPSILON ||
          Math.abs(rig.position.z - this._lastRigPos.z) > EPSILON);

      if (!this._hasLastPos || !Number.isFinite(this._groundY)) {
        this._groundY = rig.position.y;
      } else if (rigTeleported) {
        this._grounded = true;
        this._jumpVelocity = 0;
        this._jumpQueued = false;
        this._groundY = rig.position.y;
      }

      const rigMovedExternally = !this._hasLastPos || rigTeleported;
      this._currFoot.set(this._head.x, this._groundY, this._head.z);

      let dx = 0;
      let dz = 0;
      if (input.mag > 0.001) {
        this._getHorizontalForward(camera, this._forward);
        const run = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? this.data.runMultiplier : 1;
        const dist = this.data.speed * run * stepSec;

        dx = (this._forward.x * input.z - this._forward.z * input.x) * dist;
        dz = (this._forward.z * input.z + this._forward.x * input.x) * dist;
      }

      if (rigMovedExternally) {
        this._from.copy(this._currFoot);
      } else {
        this._from.copy(this._lastFoot);
      }
      this._to.set(this._currFoot.x + dx, this._groundY, this._currFoot.z + dz);

      const footChanged =
        Math.abs(this._to.x - this._from.x) > EPSILON ||
        Math.abs(this._to.y - this._from.y) > EPSILON ||
        Math.abs(this._to.z - this._from.z) > EPSILON;

      const jumping = !this._grounded || this._jumpQueued;
      if (!footChanged && !rigMovedExternally && !this._boundsDirty && !jumping) return;
      this._boundsDirty = false;

      const constrained = this.constrain(this._from, this._to);
      const target = isFiniteVec3(constrained) ? constrained : this._from;
      const tx = target.x;
      let groundY = target.y;
      const tz = target.z;

      if (typeof this.groundHeight === 'function') {
        let sampledY;
        try {
          sampledY = this.groundHeight(target);
        } catch (_err) {
          sampledY = NaN;
        }
        if (Number.isFinite(sampledY)) {
          groundY = sampledY;
        }
      }

      let nextRigY = groundY;
      let tookOff = false;
      if (this._jumpQueued) {
        this._jumpQueued = false;
        const jumpSpeed = Number.isFinite(this.data.jumpSpeed) ? this.data.jumpSpeed : 0;
        const gravity = Number.isFinite(this.data.gravity) ? this.data.gravity : 0;
        if (this.data.jump && jumpSpeed > 0 && gravity > 0 && this._grounded) {
          this._grounded = false;
          this._jumpVelocity = jumpSpeed;
          tookOff = true;
        }
      }

      if (!this._grounded) {
        const gravity =
          Number.isFinite(this.data.gravity) && this.data.gravity > 0 ? this.data.gravity : DEFAULT_GRAVITY;
        const startY = tookOff ? Math.max(rig.position.y, groundY) : rig.position.y;
        const nextY = startY + this._jumpVelocity * stepSec - 0.5 * gravity * stepSec * stepSec;
        const nextV = this._jumpVelocity - gravity * stepSec;
        if (nextY <= groundY || (nextV <= 0 && nextY <= groundY + EPSILON)) {
          nextRigY = groundY;
          this._jumpVelocity = 0;
          this._grounded = true;
        } else {
          nextRigY = nextY;
          this._jumpVelocity = nextV;
        }
      }

      rig.position.x += tx - this._currFoot.x;
      rig.position.y = nextRigY;
      rig.position.z += tz - this._currFoot.z;
      rig.updateMatrixWorld(true);

      this._groundY = groundY;
      this._lastFoot.set(tx, groundY, tz);
      this._lastRigPos.copy(rig.position);
      this._hasLastPos = true;
    },

    _readMoveInput() {
      const k = this.keys;
      let x = 0;
      let z = 0;

      if (k.has('KeyW') || k.has('ArrowUp')) z += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) z -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;

      const deadzone = clamp(this.data.deadzone, 0, 0.99);
      const stickMag = Math.hypot(this.stick.x, this.stick.y);
      if (stickMag > deadzone) {
        const rescaled = Math.min(1, (stickMag - deadzone) / (1 - deadzone)) / stickMag;
        x += this.stick.x * rescaled;
        z -= this.stick.y * rescaled;
      }

      x += this.joy.x;
      z += this.joy.y;

      const mag = Math.hypot(x, z);
      if (mag > 1) {
        x /= mag;
        z /= mag;
        return { x, z, mag: 1 };
      }
      return { x, z, mag };
    },

    _getCamera() {
      if (this.data.camera) {
        const rootEl = this.el.sceneEl || root.document;
        const camEl =
          (typeof this.el.querySelector === 'function' && this.el.querySelector(this.data.camera)) ||
          (rootEl && typeof rootEl.querySelector === 'function' && rootEl.querySelector(this.data.camera));
        if (camEl) {
          return (typeof camEl.getObject3D === 'function' && camEl.getObject3D('camera')) || camEl.object3D || null;
        }
      }
      if (this.el.sceneEl && this.el.sceneEl.camera) return this.el.sceneEl.camera;
      if (typeof this.el.querySelector === 'function') {
        const fallback = this.el.querySelector('#camera, #head, [camera]');
        if (fallback) {
          return (
            (typeof fallback.getObject3D === 'function' && fallback.getObject3D('camera')) || fallback.object3D || null
          );
        }
      }
      return null;
    },

    _getHorizontalForward(camera, out) {
      camera.getWorldDirection(out);
      out.y = 0;
      if (out.lengthSq() > EPSILON) {
        return out.normalize();
      }

      if (camera.matrixWorld && typeof this._right.setFromMatrixColumn === 'function') {
        this._right.setFromMatrixColumn(camera.matrixWorld, 0);
        this._right.y = 0;
        if (this._right.lengthSq() > EPSILON) {
          this._right.normalize();
          return out.set(this._right.z, 0, -this._right.x);
        }
      }
      return out.set(0, 0, -1);
    },

    _handleSnapAxis(x) {
      if (this.isSuspended() || !this.data.snapTurn) return;
      const release = Math.max(0, this.data.snapRelease);
      const threshold = Math.max(release, this.data.snapThreshold);
      if (Math.abs(x) < release) {
        this._snapLatched = false;
        return;
      }
      if (this._snapLatched || Math.abs(x) < threshold) return;
      this._snapLatched = true;
      const deg = Math.abs(this.data.snapAngle);
      this.snapTurnBy(x > 0 ? -deg : deg);
    },

    _onKeyDown(e) {
      if (this.isSuspended()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableTarget(e.target) || (root.document && isEditableTarget(root.document.activeElement))) return;
      if (isSpaceKey(e)) {
        if (!this.data.jump || e.defaultPrevented) return;
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (e.repeat || this._spaceDown) return;
        this._spaceDown = true;
        this.jump();
        return;
      }
      this.keys.add(e.code);
    },

    _onKeyUp(e) {
      if (isSpaceKey(e)) {
        this._spaceDown = false;
      }
      this.keys.delete(e.code);
    },

    _onBlur() {
      this.resetInputs();
    },

    _onVisibilityChange() {
      if (root.document && root.document.hidden) {
        this.resetInputs();
      }
    },

    _onMenuChange(e) {
      if (!e || !e.detail || typeof e.detail.open !== 'boolean') return;
      if (e.type === 'aw-portal-confirm-change') this._confirmOpen = e.detail.open;
      else this._menuOpen = e.detail.open;
      if (e.detail.open) this.resetInputs();
      this._syncReticle();
    },

    _isInXr() {
      if (this._inXr) return true;
      return Boolean(this.el.sceneEl && typeof this.el.sceneEl.is === 'function' && this.el.sceneEl.is('vr-mode'));
    },

    _onEnterVr() {
      this._inXr = true;
      this._syncReticle();
    },

    _onExitVr() {
      this._inXr = false;
      this._syncReticle();
    },

    _onPointerLockChange() {
      this._pendingLockFromDown = false;
      const doc = root.document;
      const canvas = this.el.sceneEl && this.el.sceneEl.canvas;
      const locked = Boolean(
        doc && canvas && (doc.pointerLockElement === canvas || doc.mozPointerLockElement === canvas)
      );
      if (this._lookComp) {
        this._lookComp.pointerLocked = locked;
        this._lookComp.mouseDown = false;
      }
      if (!locked && this._reticleHoverSources) {
        this._reticleHoverSources.clear();
      }
      this._syncReticle();
    },

    _onPointerLockError() {
      this._pointerLockErrorAt = Date.now();
      this._pendingLockFromDown = false;
      if (this._lookComp) {
        this._lookComp.pointerLocked = false;
        this._lookComp.mouseDown = false;
      }
      this._syncReticle();
    },

    _onRenderTargetLoaded() {
      this._bindLookControls();
      this._bindLockCanvas();
      this._syncReticle();
    },

    _findLookControlsEntity() {
      if (this.data.camera) {
        const rootEl = this.el.sceneEl || root.document;
        const camEl =
          (typeof this.el.querySelector === 'function' && this.el.querySelector(this.data.camera)) ||
          (rootEl && typeof rootEl.querySelector === 'function' && rootEl.querySelector(this.data.camera));
        if (
          camEl &&
          ((camEl.components && camEl.components['look-controls']) ||
            (typeof camEl.hasAttribute === 'function' && camEl.hasAttribute('look-controls')))
        ) {
          return camEl;
        }
      }
      if (this.el.sceneEl && this.el.sceneEl.camera && this.el.sceneEl.camera.el) {
        const el = this.el.sceneEl.camera.el;
        if (el.components && el.components['look-controls']) return el;
      }
      const fallback =
        (typeof this.el.querySelector === 'function' && this.el.querySelector('[look-controls]')) ||
        (this.el.sceneEl &&
          typeof this.el.sceneEl.querySelector === 'function' &&
          this.el.sceneEl.querySelector('[look-controls]'));
      return fallback || null;
    },

    _bindLookControls() {
      const lookEl = this._findLookControlsEntity();
      const lc =
        lookEl && lookEl.components && lookEl.components['look-controls'] ? lookEl.components['look-controls'] : null;
      if (lc === this._lookComp && lookEl === this._lookEl) return;
      this._unbindLookControls();
      if (!lookEl || !lc) return;
      this._lookEl = lookEl;
      this._lookComp = lc;
      if (!lc._awOrigLook) {
        if (typeof lc.removeEventListeners === 'function') {
          lc.removeEventListeners();
        }
        const origMouseDown = lc.onMouseDown;
        const origMouseMove = lc.onMouseMove;
        const origMouseUp = lc.onMouseUp;
        const origShowGrab = lc.showGrabbingCursor;
        const origUpdateGrab = lc.updateGrabCursor;
        lc._awOrigLook = {
          onMouseDown: origMouseDown,
          onMouseMove: origMouseMove,
          onMouseUp: origMouseUp,
          showGrabbingCursor: origShowGrab,
          updateGrabCursor: origUpdateGrab
        };
        lc.onMouseDown = function (evt) {
          if (this.data && this.data.pointerLockEnabled) {
            this.mouseDown = false;
            return;
          }
          return origMouseDown.call(this, evt);
        }.bind(lc);
        lc.onMouseMove = function (evt) {
          if (this.data && this.data.pointerLockEnabled) {
            const doc = root.document;
            const canvas = this.el && this.el.sceneEl && this.el.sceneEl.canvas;
            const locked = Boolean(
              doc && canvas && (doc.pointerLockElement === canvas || doc.mozPointerLockElement === canvas)
            );
            this.pointerLocked = locked;
            this.mouseDown = false;
            if (!this.data.enabled || !locked) return;
            const movementX = evt.movementX || evt.mozMovementX || 0;
            const movementY = evt.movementY || evt.mozMovementY || 0;
            const direction = this.data.reverseMouseDrag ? 1 : -1;
            if (this.yawObject) this.yawObject.rotation.y += movementX * 0.002 * direction;
            if (this.pitchObject) {
              this.pitchObject.rotation.x += movementY * 0.002 * direction;
              this.pitchObject.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitchObject.rotation.x));
            }
            return;
          }
          return origMouseMove.call(this, evt);
        }.bind(lc);
        lc.onMouseUp = function (evt) {
          if (this.data && this.data.pointerLockEnabled) {
            this.mouseDown = false;
            return;
          }
          return origMouseUp.call(this, evt);
        }.bind(lc);
        lc.showGrabbingCursor = function () {
          if (this.data && this.data.pointerLockEnabled) return;
          return origShowGrab.call(this);
        }.bind(lc);
        lc.updateGrabCursor = function (enabled) {
          if (this.data && this.data.pointerLockEnabled) {
            const c = this.el && this.el.sceneEl && this.el.sceneEl.canvas;
            if (c && c.classList) c.classList.remove('a-grab-cursor');
            return;
          }
          return origUpdateGrab.call(this, enabled);
        }.bind(lc);
        if (typeof lc.addEventListeners === 'function') {
          lc.addEventListeners();
        }
        const canvas = this.el.sceneEl && this.el.sceneEl.canvas;
        if (canvas && canvas.classList && lc.data && lc.data.pointerLockEnabled) {
          canvas.classList.remove('a-grab-cursor');
        }
      }
    },

    _unbindLookControls() {
      const lc = this._lookComp;
      if (lc && lc._awOrigLook) {
        if (typeof lc.removeEventListeners === 'function') lc.removeEventListeners();
        lc.onMouseDown = lc._awOrigLook.onMouseDown;
        lc.onMouseMove = lc._awOrigLook.onMouseMove;
        lc.onMouseUp = lc._awOrigLook.onMouseUp;
        lc.showGrabbingCursor = lc._awOrigLook.showGrabbingCursor;
        lc.updateGrabCursor = lc._awOrigLook.updateGrabCursor;
        delete lc._awOrigLook;
        if (typeof lc.addEventListeners === 'function') lc.addEventListeners();
      }
      this._lookEl = null;
      this._lookComp = null;
    },

    _bindLockCanvas() {
      const canvas = this.el.sceneEl && this.el.sceneEl.canvas ? this.el.sceneEl.canvas : null;
      if (canvas === this._lockCanvas) return;
      this._unbindLockCanvas();
      if (!canvas || typeof canvas.addEventListener !== 'function') return;
      this._lockCanvas = canvas;
      canvas.addEventListener('pointerdown', this._onCanvasPointerDown);
      canvas.addEventListener('click', this._onCanvasClick);
      if (this._lookComp && this._lookComp.data && this._lookComp.data.pointerLockEnabled && canvas.classList) {
        canvas.classList.remove('a-grab-cursor');
      }
    },

    _unbindLockCanvas() {
      if (this._lockCanvas && typeof this._lockCanvas.removeEventListener === 'function') {
        this._lockCanvas.removeEventListener('pointerdown', this._onCanvasPointerDown);
        this._lockCanvas.removeEventListener('click', this._onCanvasClick);
      }
      this._lockCanvas = null;
      this._pendingLockFromDown = false;
    },

    _canRequestDesktopPointerLock() {
      if (this._isInXr() || this.isSuspended()) return false;
      const canvas = this._lockCanvas || (this.el.sceneEl && this.el.sceneEl.canvas);
      const doc = root.document;
      if (!canvas || !doc) return false;
      if (doc.pointerLockElement === canvas || doc.mozPointerLockElement === canvas) return false;
      if (!this._lookComp) this._bindLookControls();
      const lc = this._lookComp;
      if (!lc || !lc.data || !lc.data.enabled || !lc.data.pointerLockEnabled || lc.data.mouseEnabled === false) {
        return false;
      }
      return true;
    },

    _isUnlockedClickClaimed(evt, phase) {
      const sceneEl = this.el.sceneEl;
      if (!sceneEl || typeof sceneEl.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') {
        return false;
      }
      const reqEvt = new CustomEvent('aw-pointer-lock-request', {
        bubbles: false,
        cancelable: true,
        detail: {
          clientX: evt.clientX,
          clientY: evt.clientY,
          target: evt.target,
          phase
        }
      });
      sceneEl.dispatchEvent(reqEvt);
      return reqEvt.defaultPrevented;
    },

    _tryRequestPointerLock(canvas) {
      if (!canvas) return;
      const fn = canvas.requestPointerLock || canvas.mozRequestPointerLock;
      if (typeof fn !== 'function') return;
      try {
        const res = fn.call(canvas);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            this._pointerLockErrorAt = Date.now();
          });
        }
      } catch (_err) {
        this._pointerLockErrorAt = Date.now();
      }
    },

    _onCanvasPointerDown(evt) {
      this._pendingLockFromDown = false;
      if (!evt || evt.button !== 0) return;
      if (evt.pointerType && evt.pointerType !== 'mouse' && evt.pointerType !== 'pen') return;
      if (evt.target !== this._lockCanvas) return;
      if (!this._canRequestDesktopPointerLock()) return;
      if (this._isUnlockedClickClaimed(evt, 'down')) return;
      this._pendingLockFromDown = true;
      this._tryRequestPointerLock(this._lockCanvas);
    },

    _onCanvasClick(evt) {
      const pending = this._pendingLockFromDown;
      this._pendingLockFromDown = false;
      if (!pending || !evt || evt.button !== 0) return;
      if (evt.target !== this._lockCanvas) return;
      if (!this._canRequestDesktopPointerLock()) return;
      if (this._isUnlockedClickClaimed(evt, 'click')) return;
      this._tryRequestPointerLock(this._lockCanvas);
    },

    _ensureReticle() {
      const doc = root.document;
      if (!doc || !doc.body) return null;
      if (!doc.getElementById(RETICLE_STYLE_ID)) {
        const style = doc.createElement('style');
        style.id = RETICLE_STYLE_ID;
        style.textContent = [
          '.aw-reticle {',
          '  position: fixed;',
          '  left: 50%;',
          '  top: 50%;',
          '  width: 6px;',
          '  height: 6px;',
          '  margin-left: -3px;',
          '  margin-top: -3px;',
          '  border-radius: 50%;',
          '  pointer-events: none;',
          '  z-index: 9980;',
          '  background: rgba(255, 255, 255, 0.88);',
          '  box-shadow: 0 0 0 1.5px rgba(15, 23, 42, 0.55), 0 0 6px rgba(0, 0, 0, 0.35);',
          '  transform: scale(1);',
          '  transition: transform 110ms ease, background-color 110ms ease, box-shadow 110ms ease;',
          '  display: none;',
          '}',
          '.aw-reticle[data-hover="1"], .aw-reticle[data-aw-reticle-hover="true"] {',
          '  transform: scale(1.65);',
          '  background: #5ef5cf;',
          '  box-shadow: 0 0 0 2px rgba(15, 23, 42, 0.72), 0 0 10px rgba(94, 245, 207, 0.75);',
          '}'
        ].join('\n');
        (doc.head || doc.documentElement || doc.body).appendChild(style);
      }
      if (!this._reticleEl) {
        const el = doc.createElement('div');
        el.className = 'aw-reticle';
        el.setAttribute('aria-hidden', 'true');
        doc.body.appendChild(el);
        this._reticleEl = el;
      }
      return this._reticleEl;
    },

    _syncReticle() {
      const doc = root.document;
      if (!doc) return;
      const canvas = this.el.sceneEl && this.el.sceneEl.canvas;
      const locked = Boolean(doc.pointerLockElement && (!canvas || doc.pointerLockElement === canvas));
      const show =
        locked && !this._isInXr() && !this._menuOpen && !this._confirmOpen && !this._paused && this.data.enabled;
      if (show) {
        const el = this._ensureReticle();
        if (el) {
          el.style.display = 'block';
          el.setAttribute('data-visible', 'true');
          this._applyReticleHover();
        }
      } else if (this._reticleEl) {
        this._reticleEl.style.display = 'none';
        this._reticleEl.removeAttribute('data-visible');
        delete this._reticleEl.dataset.hover;
        this._reticleEl.removeAttribute('data-aw-reticle-hover');
      }
    },

    _applyReticleHover() {
      const el = this._reticleEl;
      if (!el) return;
      const active = this._reticleHoverSources && this._reticleHoverSources.size > 0;
      if (active) {
        el.dataset.hover = '1';
        el.setAttribute('data-aw-reticle-hover', 'true');
      } else {
        delete el.dataset.hover;
        el.removeAttribute('data-aw-reticle-hover');
      }
    },

    _destroyReticle() {
      if (this._reticleEl && this._reticleEl.parentNode) {
        this._reticleEl.parentNode.removeChild(this._reticleEl);
      }
      this._reticleEl = null;
      const doc = root.document;
      if (doc && typeof doc.querySelector === 'function' && !doc.querySelector('.aw-reticle')) {
        const style = doc.getElementById(RETICLE_STYLE_ID);
        if (style && style.parentNode) {
          style.parentNode.removeChild(style);
        }
      }
    },

    _onChildAttached() {
      if (!this._leftEl || !this._rightEl) {
        this._bindControllers();
      }
      if (!this._lookComp) {
        this._bindLookControls();
      }
    },

    _onSceneLoaded() {
      this._waitingForSceneLoad = false;
      if (this.el.sceneEl && typeof this.el.sceneEl.removeEventListener === 'function') {
        this.el.sceneEl.removeEventListener('loaded', this._onSceneLoaded);
      }
      this.rebind();
      this._syncReticle();
    },

    _onDomReady() {
      this._waitingForDom = false;
      if (root.document && typeof root.document.removeEventListener === 'function') {
        root.document.removeEventListener('DOMContentLoaded', this._onDomReady);
      }
      this._bindJoystick();
    },

    _onLeftThumbstick(e) {
      this._leftUsesThumbstick = true;
      if (this.isSuspended()) return;
      const d = e && e.detail;
      if (!d) return;
      this.stick.x = Number.isFinite(d.x) ? d.x : 0;
      this.stick.y = Number.isFinite(d.y) ? d.y : 0;
    },

    _onLeftAxisMove(e) {
      if (this._leftUsesThumbstick || this.isSuspended()) return;
      const axes = extractThumbstickAxes(e && e.detail);
      if (!axes) return;
      this.stick.x = axes.x;
      this.stick.y = axes.y;
    },

    _onLeftYButtonDown() {
      if (!this.data.enabled || this._paused) return;
      if (typeof this.el.dispatchEvent === 'function') {
        this.el.dispatchEvent(
          createBubblingEvent('aw-menu-toggle', {
            source: 'controller',
            button: 'y'
          })
        );
      }
    },

    _onLeftDisconnect() {
      this.stick.x = 0;
      this.stick.y = 0;
      this._leftUsesThumbstick = false;
    },

    _onRightThumbstick(e) {
      this._rightUsesThumbstick = true;
      const d = e && e.detail;
      if (!d || !Number.isFinite(d.x)) return;
      this._handleSnapAxis(d.x);
    },

    _onRightAxisMove(e) {
      if (this._rightUsesThumbstick) return;
      const axes = extractThumbstickAxes(e && e.detail);
      if (!axes) return;
      this._handleSnapAxis(axes.x);
    },

    _onRightAButtonDown() {
      if (this.isSuspended() || !this.data.jump) return;
      if (this._aButtonDown) return;
      this._aButtonDown = true;
      this.jump();
    },

    _onRightAButtonUp() {
      this._aButtonDown = false;
    },

    _onRightDisconnect() {
      this._snapLatched = false;
      this._aButtonDown = false;
      this._rightUsesThumbstick = false;
    },

    _bindControllers() {
      const nextLeft = findController(this.el, this.el.sceneEl, this.data.leftHand, 'left');
      const nextRight = findController(this.el, this.el.sceneEl, this.data.rightHand, 'right');

      if (nextLeft !== this._leftEl) {
        this._unbindLeft();
        this._leftEl = nextLeft;
        if (this._leftEl && typeof this._leftEl.addEventListener === 'function') {
          this._leftEl.addEventListener('thumbstickmoved', this._onLeftThumbstick);
          this._leftEl.addEventListener('axismove', this._onLeftAxisMove);
          this._leftEl.addEventListener('ybuttondown', this._onLeftYButtonDown);
          this._leftEl.addEventListener('controllerdisconnected', this._onLeftDisconnect);
        }
      }

      if (nextRight !== this._rightEl) {
        this._unbindRight();
        this._rightEl = nextRight;
        if (this._rightEl && typeof this._rightEl.addEventListener === 'function') {
          this._rightEl.addEventListener('thumbstickmoved', this._onRightThumbstick);
          this._rightEl.addEventListener('axismove', this._onRightAxisMove);
          this._rightEl.addEventListener('abuttondown', this._onRightAButtonDown);
          this._rightEl.addEventListener('abuttonup', this._onRightAButtonUp);
          this._rightEl.addEventListener('controllerdisconnected', this._onRightDisconnect);
        }
      }
    },

    _unbindLeft() {
      if (this._leftEl && typeof this._leftEl.removeEventListener === 'function') {
        this._leftEl.removeEventListener('thumbstickmoved', this._onLeftThumbstick);
        this._leftEl.removeEventListener('axismove', this._onLeftAxisMove);
        this._leftEl.removeEventListener('ybuttondown', this._onLeftYButtonDown);
        this._leftEl.removeEventListener('controllerdisconnected', this._onLeftDisconnect);
      }
      this._leftEl = null;
      this._leftUsesThumbstick = false;
      this.stick.x = 0;
      this.stick.y = 0;
    },

    _unbindRight() {
      if (this._rightEl && typeof this._rightEl.removeEventListener === 'function') {
        this._rightEl.removeEventListener('thumbstickmoved', this._onRightThumbstick);
        this._rightEl.removeEventListener('axismove', this._onRightAxisMove);
        this._rightEl.removeEventListener('abuttondown', this._onRightAButtonDown);
        this._rightEl.removeEventListener('abuttonup', this._onRightAButtonUp);
        this._rightEl.removeEventListener('controllerdisconnected', this._onRightDisconnect);
      }
      this._rightEl = null;
      this._rightUsesThumbstick = false;
      this._snapLatched = false;
      this._aButtonDown = false;
    },

    _unbindControllers() {
      this._unbindLeft();
      this._unbindRight();
    },

    _bindJoystick() {
      const selector = this.data.joystick;
      let nextPad = null;
      if (selector && root.document && typeof root.document.querySelector === 'function') {
        try {
          nextPad = root.document.querySelector(selector);
        } catch (_err) {
          nextPad = null;
        }
      }

      if (nextPad === this._joyPad) return;
      this._unbindJoystick();
      this._joyPad = nextPad;

      if (!this._joyPad) return;
      this._joyKnob =
        (typeof this._joyPad.querySelector === 'function' && this._joyPad.querySelector('#knob')) ||
        this._joyPad.firstElementChild ||
        null;

      if (typeof this._joyPad.addEventListener === 'function') {
        this._joyPad.addEventListener('pointerdown', this._onJoyPointerDown);
        this._joyPad.addEventListener('pointermove', this._onJoyPointerMove);
        this._joyPad.addEventListener('pointerup', this._onJoyPointerEnd);
        this._joyPad.addEventListener('pointercancel', this._onJoyPointerEnd);
        this._joyPad.addEventListener('lostpointercapture', this._onJoyPointerEnd);
      }
    },

    _unbindJoystick() {
      this._resetJoystick();
      if (this._joyPad && typeof this._joyPad.removeEventListener === 'function') {
        this._joyPad.removeEventListener('pointerdown', this._onJoyPointerDown);
        this._joyPad.removeEventListener('pointermove', this._onJoyPointerMove);
        this._joyPad.removeEventListener('pointerup', this._onJoyPointerEnd);
        this._joyPad.removeEventListener('pointercancel', this._onJoyPointerEnd);
        this._joyPad.removeEventListener('lostpointercapture', this._onJoyPointerEnd);
      }
      this._joyPad = null;
      this._joyKnob = null;
    },

    _resetJoystick() {
      if (this._joyPad && this._joyPointerId !== null && typeof this._joyPad.releasePointerCapture === 'function') {
        try {
          if (!this._joyPad.hasPointerCapture || this._joyPad.hasPointerCapture(this._joyPointerId)) {
            this._joyPad.releasePointerCapture(this._joyPointerId);
          }
        } catch (_err) {}
      }
      this._joyPointerId = null;
      this.joy.x = 0;
      this.joy.y = 0;
      if (this._joyKnob && this._joyKnob.style) {
        this._joyKnob.style.transform = '';
      }
    },

    _updateJoystickFromPointer(e) {
      if (!this._joyPad || typeof this._joyPad.getBoundingClientRect !== 'function') return;
      const b = this._joyPad.getBoundingClientRect();
      const max = b.width / 2;
      if (!(max > 0)) return;
      let dx = e.clientX - (b.left + max);
      let dy = e.clientY - (b.top + b.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > max) {
        dx *= max / len;
        dy *= max / len;
      }
      if (this._joyKnob && this._joyKnob.style) {
        this._joyKnob.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
      }
      this.joy.x = dx / max;
      this.joy.y = -dy / max;
    },

    _onJoyPointerDown(e) {
      if (this.isSuspended() || this._joyPointerId !== null) return;
      this._joyPointerId = e.pointerId;
      if (this._joyPad && typeof this._joyPad.setPointerCapture === 'function') {
        try {
          this._joyPad.setPointerCapture(this._joyPointerId);
        } catch (_err) {}
      }
      this._updateJoystickFromPointer(e);
      if (typeof e.preventDefault === 'function') e.preventDefault();
    },

    _onJoyPointerMove(e) {
      if (e.pointerId !== this._joyPointerId) return;
      if (this.isSuspended()) {
        this._resetJoystick();
        return;
      }
      this._updateJoystickFromPointer(e);
    },

    _onJoyPointerEnd(e) {
      if (e.pointerId !== this._joyPointerId) return;
      this._resetJoystick();
    },

    _resetDoubleTap() {
      this._activeTap = null;
      this._lastTap = null;
    },

    _canDoubleTapJump() {
      if (this.isSuspended() || !this.data.jump || !this.data.doubleTapJump) return false;
      if (this.el.sceneEl && typeof this.el.sceneEl.is === 'function' && this.el.sceneEl.is('vr-mode')) {
        return false;
      }
      return true;
    },

    _isCanvasTouchTarget(target) {
      if (isIgnoredDoubleTapTarget(target, this._joyPad)) return false;
      const sceneEl = this.el.sceneEl;
      if (sceneEl && sceneEl.canvas) {
        return target === sceneEl.canvas;
      }
      return target === sceneEl;
    },

    _onTouchStart(e) {
      if (!this._canDoubleTapJump()) {
        this._resetDoubleTap();
        return;
      }
      const target = e && e.target;
      if (!this._isCanvasTouchTarget(target)) return;

      const changed = e.changedTouches;
      if (!changed || changed.length !== 1 || countTouchesOnTarget(e.touches, target) > 1) {
        this._activeTap = null;
        return;
      }

      const touch = changed[0];
      if (!touch) return;
      this._activeTap = {
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: nowMs(),
        moved: false
      };
    },

    _onTouchMove(e) {
      const active = this._activeTap;
      if (!active) return;
      const touch = findTouchById(e && e.changedTouches, active.id);
      if (!touch) return;
      const dist = Math.hypot(touch.clientX - active.startX, touch.clientY - active.startY);
      if (dist >= DOUBLE_TAP_MAX_MOVE_PX) {
        active.moved = true;
        this._activeTap = null;
      }
    },

    _onTouchEnd(e) {
      const active = this._activeTap;
      if (!active) return;
      const touch = findTouchById(e && e.changedTouches, active.id);
      if (!touch) return;
      this._activeTap = null;

      if (!this._canDoubleTapJump() || active.moved) {
        this._lastTap = null;
        return;
      }

      const endTime = nowMs();
      const duration = endTime - active.startTime;
      const moveDist = Math.hypot(touch.clientX - active.startX, touch.clientY - active.startY);
      if (duration >= DOUBLE_TAP_MAX_DURATION_MS || moveDist >= DOUBLE_TAP_MAX_MOVE_PX) {
        this._lastTap = null;
        return;
      }

      const prev = this._lastTap;
      if (
        prev &&
        active.startTime - prev.time <= DOUBLE_TAP_MAX_INTERVAL_MS &&
        Math.hypot(active.startX - prev.x, active.startY - prev.y) < DOUBLE_TAP_MAX_DISTANCE_PX &&
        Math.hypot(touch.clientX - prev.x, touch.clientY - prev.y) < DOUBLE_TAP_MAX_DISTANCE_PX
      ) {
        this._lastTap = null;
        this.jump();
        return;
      }

      this._lastTap = {
        time: endTime,
        x: touch.clientX,
        y: touch.clientY
      };
    },

    _onTouchCancel(e) {
      const active = this._activeTap;
      if (!active) return;
      if (!e || !e.changedTouches || findTouchById(e.changedTouches, active.id)) {
        this._resetDoubleTap();
      }
    }
  });

  if (root && typeof root === 'object') {
    root.AWorldsControls = {
      setReticleHover(sceneEl, source, active) {
        const sc =
          sceneEl ||
          (root.document && typeof root.document.querySelector === 'function'
            ? root.document.querySelector('a-scene')
            : null);
        const rig = sc && typeof sc.querySelector === 'function' ? sc.querySelector('[aw-controls]') : null;
        const comp = rig && rig.components && rig.components['aw-controls'];
        if (comp && typeof comp.setReticleHover === 'function') {
          comp.setReticleHover(source, active);
          return true;
        }
        const reticle =
          root.document && typeof root.document.querySelector === 'function'
            ? root.document.querySelector('.aw-reticle')
            : null;
        if (!reticle) return false;
        if (active) {
          reticle.dataset.hover = '1';
          reticle.setAttribute('data-aw-reticle-hover', 'true');
        } else {
          delete reticle.dataset.hover;
          reticle.removeAttribute('data-aw-reticle-hover');
        }
        return true;
      }
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
