(function () {
  const DECK_RADIUS = 12.0;
  const WALK_RADIUS = 11.2;
  const PORTAL_RADIUS = 10.6;
  const POOL_CENTER_Z = 0.8;
  const POOL_RADIUS = 2.05;
  const POOL_RIM_OUTER = 2.38;
  const SPAWN_POS = { x: 0, y: 0, z: 6.8 };

  function isInsidePool(x, z, margin) {
    const dz = z - POOL_CENTER_Z;
    return Math.hypot(x, dz) < POOL_RIM_OUTER + margin;
  }

  function constrainWalkPoint(from, to) {
    const out = to.clone();
    const r = Math.hypot(out.x, out.z);
    if (r > WALK_RADIUS && r > 1e-6) {
      const s = WALK_RADIUS / r;
      out.x *= s;
      out.z *= s;
    }
    const dz = out.z - POOL_CENTER_Z;
    const pr = Math.hypot(out.x, dz);
    const minPool = POOL_RIM_OUTER + 0.35;
    if (pr < minPool) {
      if (pr > 1e-5) {
        const s = minPool / pr;
        out.x *= s;
        out.z = POOL_CENTER_Z + dz * s;
      } else {
        out.x = from.x;
        out.z = from.z;
      }
    }
    out.y = 0;
    return out;
  }

  function validatePortalPoint(point) {
    const r = Math.hypot(point.x, point.z);
    if (r > PORTAL_RADIUS) return false;
    if (isInsidePool(point.x, point.z, 0.9)) return false;
    return true;
  }

  function buildWorldGeometry(gfx, worldRoot) {
    const stoneMat = gfx.createMaterial({
      color: '#202b3f',
      roughness: 0.72,
      metalness: 0.14,
      clearcoat: 0.18,
      clearcoatRoughness: 0.46
    });

    const inlayMat = gfx.createMaterial({
      color: '#2b3a54',
      roughness: 0.56,
      metalness: 0.22,
      clearcoat: 0.28,
      clearcoatRoughness: 0.32
    });

    const bronzeMat = gfx.createMaterial({
      color: '#c99b66',
      roughness: 0.34,
      metalness: 0.78,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25
    });

    const lanternGlowMat = new THREE.MeshBasicMaterial({
      color: '#9afce2',
      toneMapped: false
    });

    const waterMat = gfx.createWaterMaterial({
      color: '#195a6e',
      deepColor: '#0b2f42',
      shallowColor: '#25879a',
      causticColor: '#ffd499',
      radius: POOL_RADIUS,
      opacity: 0.9
    });

    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(DECK_RADIUS, DECK_RADIUS + 0.45, 0.52, 64),
      stoneMat
    );
    deck.position.y = -0.26;
    worldRoot.add(deck);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(4.6, 5.15, 64),
      inlayMat
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.006;
    innerRing.userData.awSkipShadow = true;
    worldRoot.add(innerRing);

    const outerCurb = new THREE.Mesh(
      new THREE.TorusGeometry(DECK_RADIUS - 0.12, 0.12, 12, 72),
      bronzeMat
    );
    outerCurb.rotation.x = Math.PI / 2;
    outerCurb.position.y = 0.06;
    worldRoot.add(outerCurb);

    const poolFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(POOL_RADIUS, POOL_RADIUS, 0.08, 48),
      inlayMat
    );
    poolFloor.position.set(0, -0.02, POOL_CENTER_Z);
    worldRoot.add(poolFloor);

    const poolRim = new THREE.Mesh(
      new THREE.TorusGeometry(POOL_RADIUS + 0.18, 0.18, 16, 64),
      stoneMat
    );
    poolRim.rotation.x = Math.PI / 2;
    poolRim.position.set(0, 0.14, POOL_CENTER_Z);
    worldRoot.add(poolRim);

    const poolAccent = new THREE.Mesh(
      new THREE.TorusGeometry(POOL_RADIUS + 0.18, 0.035, 10, 64),
      bronzeMat
    );
    poolAccent.rotation.x = Math.PI / 2;
    poolAccent.position.set(0, 0.31, POOL_CENTER_Z);
    worldRoot.add(poolAccent);

    const water = new THREE.Mesh(
      new THREE.CircleGeometry(POOL_RADIUS, 56),
      waterMat
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, 0.12, POOL_CENTER_Z);
    water.userData.awSkipShadow = true;
    worldRoot.add(water);

    const batcher = window.AWorldsGraphics.createInstanceBatcher();
    const postGeo = new THREE.CylinderGeometry(0.14, 0.18, 1.35, 16);
    const capGeo = new THREE.CylinderGeometry(0.2, 0.16, 0.12, 16);
    const bandGeo = new THREE.CylinderGeometry(0.155, 0.155, 0.16, 16);
    const contacts = window.AWorldsGraphics.createContactShadowBatch({ opacity: 0.36 });

    const pillarCount = 8;
    const pillarRadius = DECK_RADIUS - 0.65;
    for (let i = 0; i < pillarCount; i += 1) {
      const angle = (i / pillarCount) * Math.PI * 2 + Math.PI / pillarCount;
      const px = Math.cos(angle) * pillarRadius;
      const pz = Math.sin(angle) * pillarRadius;
      batcher.add(postGeo, stoneMat, px, 0.675, pz, 0, 0, 0, 1, 1, 1);
      batcher.add(capGeo, bronzeMat, px, 1.4, pz, 0, 0, 0, 1, 1, 1);
      batcher.add(bandGeo, lanternGlowMat, px, 1.18, pz, 0, 0, 0, 1, 1, 1, {
        castShadow: false,
        receiveShadow: false
      });
      contacts.add(px, 0.008, pz, 0.9, 0.9, 0, 'round');
    }

    batcher.build(worldRoot);
    contacts.build(worldRoot);

    gfx.applyShadowFlags(worldRoot);
    gfx.registerAnisotropy(worldRoot);
    gfx.invalidateShadows();
  }

  function setupMenu(scene, rig) {
    const menu = scene.components['aw-menu'];
    if (!menu) return;

    menu.addSite('https://square.a-worlds.org/', 'Town Square');
    menu.addSite('https://lounge.a-worlds.org/', 'Welcome Lounge');
    menu.addSite('https://greenhouse.a-worlds.org/', 'Greenhouse');

    menu.registerPanel({
      id: 'starter-info',
      title: 'This world',
      order: 20,
      getItems: function () {
        const gfx = window.AWorldsGraphics && window.AWorldsGraphics.getController(scene);
        const tier = gfx ? gfx.getQuality() : 'auto';
        return [
          { type: 'heading', text: 'Orbital Courtyard' },
          {
            type: 'text',
            text: 'Full A-Worlds starter running all 14 libraries locally. Walk with WASD or VR sticks, press M or left Y for the menu, and step into the Town Square portal.'
          },
          { type: 'text', text: 'Active graphics tier: ' + tier, tone: 'info' },
          {
            type: 'button',
            id: 'return-spawn',
            label: 'Return to spawn',
            variant: 'primary',
            onClick: function () {
              rig.object3D.position.set(SPAWN_POS.x, SPAWN_POS.y, SPAWN_POS.z);
              rig.object3D.rotation.set(0, 0, 0);
              const controls = rig.components['aw-controls'];
              if (controls && typeof controls.resetInputs === 'function') {
                controls.resetInputs();
              }
              menu.close();
            }
          }
        ];
      }
    });
  }

  function initWorld() {
    const scene = document.querySelector('#scene');
    const rig = document.querySelector('#rig');
    const worldEl = document.querySelector('#world-root');
    if (!scene || !rig || !worldEl) return;

    const onReady = function () {
      const gfx = window.AWorldsGraphics && window.AWorldsGraphics.getController(scene);
      if (gfx) {
        gfx.setEnvironment({
          zenith: '#0f1b38',
          horizon: '#8a6864',
          nadir: '#131620',
          sunColor: '#ffd79e',
          sunDir: [-0.45, 0.34, -0.82],
          sunPower: 38,
          sunIntensity: 2.4,
          probeIntensity: 0.65,
          lights: [
            { color: '#ffe0b5', intensity: 2.6, position: [-8, 9, -6], scale: [3, 1.5, 3] },
            { color: '#8ad8ff', intensity: 1.6, position: [8, 7, 8], scale: [3, 2, 3] }
          ]
        });

        gfx.createShadowRig({
          direction: [-12, 16, -9],
          halfSize: 15,
          color: '#ffe1bc',
          intensity: 1.55,
          followTarget: '#rig'
        });

        buildWorldGeometry(gfx, worldEl.object3D);
      }

      const controls = rig.components['aw-controls'];
      if (controls) {
        controls.constrain = constrainWalkPoint;
      }

      const portals = scene.components['aw-portals'];
      if (portals) {
        portals.validate = validatePortalPoint;
      }

      setupMenu(scene, rig);

      const mirrorEl = document.querySelector('#mirror');
      if (mirrorEl && mirrorEl.components && mirrorEl.components['aw-mirror']) {
        mirrorEl.components['aw-mirror'].recaptureBackdrop();
      }
    };

    if (scene.hasLoaded) {
      onReady();
    } else {
      scene.addEventListener('loaded', onReady, { once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initWorld, { once: true });
  } else {
    initWorld();
  }
})();
