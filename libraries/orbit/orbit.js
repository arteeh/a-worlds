(function (root, factory) {
  'use strict';
  const api = factory(
    typeof AFRAME !== 'undefined' ? AFRAME : null,
    typeof THREE !== 'undefined' ? THREE : typeof AFRAME !== 'undefined' && AFRAME ? AFRAME.THREE : null
  );
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.AWorldsOrbit = api;
  }
})(
  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this,
  function (AFRAME, THREE_GLOBAL) {
    'use strict';

    const DEFAULT_SKY_CONFIG = Object.freeze({
      radius: 420,
      starCount: 1600,
      starSeed: 1337,
      starSize: 1.55,
      driftSpeed: 0.0000045,
      sunDir: Object.freeze({ x: -0.34, y: 0.16, z: -0.92 })
    });

    const DEFAULT_PLANET_CONFIG = Object.freeze({
      center: Object.freeze({ x: -54, y: -6, z: -132 }),
      radius: 42,
      ring: true,
      corona: true,
      ringInnerRatio: 53 / 42,
      ringOuterRatio: 75 / 42,
      ringRotation: Object.freeze({
        x: Math.PI * 0.42,
        y: 0.24,
        z: -0.32
      }),
      sunDir: Object.freeze({ x: 0.68, y: 0.64, z: 0.35 })
    });

    const STAR_PALETTE_RGB = Object.freeze([
      Object.freeze([0xdb / 255, 0xe8 / 255, 0xff / 255]),
      Object.freeze([0xf6 / 255, 0xf8 / 255, 0xff / 255]),
      Object.freeze([0xb4 / 255, 0xd0 / 255, 0xff / 255]),
      Object.freeze([0xff / 255, 0xe3 / 255, 0xbd / 255])
    ]);

    function noopRaycast() {}

    function finiteNumber(v, fallback) {
      return typeof v === 'number' && isFinite(v) ? v : fallback;
    }

    function normalizeVec3(v, fallback) {
      const x = finiteNumber(v && v.x, fallback.x);
      const y = finiteNumber(v && v.y, fallback.y);
      const z = finiteNumber(v && v.z, fallback.z);
      let len = Math.hypot(x, y, z);
      if (len < 1e-6) {
        len = Math.hypot(fallback.x, fallback.y, fallback.z) || 1;
        return { x: fallback.x / len, y: fallback.y / len, z: fallback.z / len };
      }
      return { x: x / len, y: y / len, z: z / len };
    }

    function createPrng(seed) {
      let s = Math.floor(finiteNumber(seed, DEFAULT_SKY_CONFIG.starSeed)) % 2147483647;
      if (s <= 0) s += 2147483646;
      return function nextRandom() {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
    }

    function generateStarfieldData(count, seed, minRadius, maxRadius) {
      const n = Math.max(0, Math.min(8000, Math.floor(finiteNumber(count, DEFAULT_SKY_CONFIG.starCount))));
      const rMin = Math.max(10, finiteNumber(minRadius, 270));
      const rMax = Math.max(rMin, finiteNumber(maxRadius, 360));
      const rand = createPrng(seed);
      const positions = new Float32Array(n * 3);
      const colors = new Float32Array(n * 3);

      for (let i = 0; i < n; i++) {
        const u = rand();
        const v = rand();
        const theta = u * Math.PI * 2;
        const y = -0.22 + 1.22 * v;
        const sinPhi = Math.sqrt(Math.max(0, 1 - y * y));
        const r = rMin + rand() * (rMax - rMin);
        positions[i * 3] = Math.cos(theta) * sinPhi * r;
        positions[i * 3 + 1] = y * r;
        positions[i * 3 + 2] = Math.sin(theta) * sinPhi * r;

        const c = STAR_PALETTE_RGB[Math.floor(rand() * STAR_PALETTE_RGB.length)];
        const brightness = 0.42 + Math.pow(rand(), 2.2) * 0.58;
        colors[i * 3] = c[0] * brightness;
        colors[i * 3 + 1] = c[1] * brightness;
        colors[i * 3 + 2] = c[2] * brightness;
      }

      return { count: n, positions, colors };
    }

    function computePlanetLayout(config) {
      const cfg = config || {};
      const cx = finiteNumber(cfg.center && cfg.center.x, DEFAULT_PLANET_CONFIG.center.x);
      const cy = finiteNumber(cfg.center && cfg.center.y, DEFAULT_PLANET_CONFIG.center.y);
      const cz = finiteNumber(cfg.center && cfg.center.z, DEFAULT_PLANET_CONFIG.center.z);
      const radius = Math.max(1, finiteNumber(cfg.radius, DEFAULT_PLANET_CONFIG.radius));
      const innerRatio = Math.max(1.05, finiteNumber(cfg.ringInnerRatio, DEFAULT_PLANET_CONFIG.ringInnerRatio));
      const outerRatio = Math.max(
        innerRatio + 0.05,
        finiteNumber(cfg.ringOuterRatio, DEFAULT_PLANET_CONFIG.ringOuterRatio)
      );
      const ringInner = radius * innerRatio;
      const ringOuter = radius * outerRatio;

      const dist = Math.hypot(cx, cy, cz);
      const dir = dist > 1e-6 ? { x: cx / dist, y: cy / dist, z: cz / dist } : { x: 0, y: 0, z: -1 };
      const coronaOffset = radius * (9.5 / 42);
      const coronaPos = {
        x: cx + dir.x * coronaOffset,
        y: cy + dir.y * coronaOffset,
        z: cz + dir.z * coronaOffset
      };

      return {
        center: { x: cx, y: cy, z: cz },
        radius,
        coronaSize: radius * 4.4,
        coronaPos,
        ringInner,
        ringOuter,
        ringWidth: ringOuter - ringInner,
        sunDir: normalizeVec3(cfg.sunDir, DEFAULT_PLANET_CONFIG.sunDir)
      };
    }

    function createStarSpriteTexture(THREE) {
      if (typeof document === 'undefined' || !document.createElement) return null;
      const sprite = document.createElement('canvas');
      sprite.width = 64;
      sprite.height = 64;
      const ctx = sprite.getContext && sprite.getContext('2d');
      if (!ctx) return null;
      const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.24, 'rgba(235,244,255,0.68)');
      grad.addColorStop(0.55, 'rgba(180,210,255,0.14)');
      grad.addColorStop(1, 'rgba(180,210,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);

      const tex = new THREE.CanvasTexture(sprite);
      if (typeof THREE.SRGBColorSpace !== 'undefined') {
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      return tex;
    }

    function disposeResources(group) {
      if (!group) return;
      group.traverse(function (obj) {
        if (obj.geometry && typeof obj.geometry.dispose === 'function') {
          obj.geometry.dispose();
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (let i = 0; i < mats.length; i++) {
            const m = mats[i];
            if (m && m.map && typeof m.map.dispose === 'function') {
              m.map.dispose();
            }
            if (m && typeof m.dispose === 'function') {
              m.dispose();
            }
          }
        }
      });
    }

    function registerComponents(AF, THREE) {
      if (!AF || !THREE || !AF.registerComponent) return;
      if (!AF.components) AF.components = {};

      if (!AF.components['aw-orbit-sky']) {
        AF.registerComponent('aw-orbit-sky', {
          schema: {
            radius: { type: 'number', default: DEFAULT_SKY_CONFIG.radius },
            starCount: { type: 'int', default: DEFAULT_SKY_CONFIG.starCount },
            starSeed: { type: 'int', default: DEFAULT_SKY_CONFIG.starSeed },
            starSize: { type: 'number', default: DEFAULT_SKY_CONFIG.starSize },
            driftSpeed: { type: 'number', default: DEFAULT_SKY_CONFIG.driftSpeed },
            sunDir: { type: 'vec3', default: { x: -0.34, y: 0.16, z: -0.92 } },
            enabled: { type: 'boolean', default: true }
          },

          init: function () {
            this._group = new THREE.Group();
            this._group.name = 'aw-orbit-sky-group';
            this._stars = null;
            this.el.setObject3D('aw-orbit-sky', this._group);
          },

          update: function () {
            this._rebuild();
          },

          remove: function () {
            this._clear();
            this.el.removeObject3D('aw-orbit-sky');
          },

          _clear: function () {
            if (!this._group) return;
            disposeResources(this._group);
            while (this._group.children.length > 0) {
              this._group.remove(this._group.children[this._group.children.length - 1]);
            }
            this._stars = null;
          },

          _rebuild: function () {
            this._clear();
            if (!this.data.enabled) return;

            const radius = Math.max(50, finiteNumber(this.data.radius, DEFAULT_SKY_CONFIG.radius));
            const sun = normalizeVec3(this.data.sunDir, DEFAULT_SKY_CONFIG.sunDir);

            const skyMat = new THREE.ShaderMaterial({
              side: THREE.BackSide,
              depthWrite: false,
              uniforms: {
                sunDir: { value: new THREE.Vector3(sun.x, sun.y, sun.z) }
              },
              vertexShader: [
                'varying vec3 vDir;',
                'void main() {',
                '  vDir = normalize(position);',
                '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
                '}'
              ].join('\n'),
              fragmentShader: [
                'uniform vec3 sunDir;',
                'varying vec3 vDir;',
                'void main() {',
                '  vec3 d = normalize(vDir);',
                '  vec3 nadir = vec3(0.014, 0.022, 0.048);',
                '  vec3 horizon = vec3(0.068, 0.115, 0.215);',
                '  vec3 midSky = vec3(0.028, 0.052, 0.112);',
                '  vec3 zenith = vec3(0.012, 0.020, 0.048);',
                '  float band = exp(-pow(d.y * 5.2, 2.0));',
                '  vec3 col = mix(midSky, zenith, smoothstep(0.08, 0.72, d.y));',
                '  col = mix(nadir, col, smoothstep(-0.35, 0.02, d.y));',
                '  col = mix(col, horizon, band * 0.72);',
                '  float sunAlign = max(dot(d, sunDir), 0.0);',
                '  col += vec3(0.95, 0.64, 0.34) * pow(sunAlign, 10.0) * 0.16;',
                '  col += vec3(0.32, 0.52, 0.88) * pow(sunAlign, 3.0) * 0.08 * smoothstep(-0.18, 0.18, d.y);',
                '  gl_FragColor = vec4(col, 1.0);',
                '}'
              ].join('\n')
            });

            const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), skyMat);
            dome.name = 'aw-orbit-sky-dome';
            dome.raycast = noopRaycast;
            this._group.add(dome);

            const starMinR = radius * (270 / 420);
            const starMaxR = radius * (360 / 420);
            const starData = generateStarfieldData(this.data.starCount, this.data.starSeed, starMinR, starMaxR);
            if (starData.count > 0) {
              const starGeo = new THREE.BufferGeometry();
              starGeo.setAttribute('position', new THREE.BufferAttribute(starData.positions, 3));
              starGeo.setAttribute('color', new THREE.BufferAttribute(starData.colors, 3));

              const starTex = createStarSpriteTexture(THREE);
              const starMatOpts = {
                size: Math.max(0.1, finiteNumber(this.data.starSize, DEFAULT_SKY_CONFIG.starSize)),
                sizeAttenuation: true,
                vertexColors: true,
                transparent: true,
                opacity: 0.92,
                depthWrite: false,
                blending: THREE.AdditiveBlending
              };
              if (starTex) starMatOpts.map = starTex;

              const stars = new THREE.Points(starGeo, new THREE.PointsMaterial(starMatOpts));
              stars.name = 'aw-orbit-stars';
              stars.raycast = noopRaycast;
              this._group.add(stars);
              this._stars = stars;
            }
          },

          tick: function (t) {
            if (this._stars && this.data.driftSpeed) {
              this._stars.rotation.y = t * this.data.driftSpeed;
            }
          }
        });
      }

      if (!AF.components['aw-orbit-planet']) {
        AF.registerComponent('aw-orbit-planet', {
          schema: {
            center: { type: 'vec3', default: { x: -54, y: -6, z: -132 } },
            radius: { type: 'number', default: DEFAULT_PLANET_CONFIG.radius },
            ring: { type: 'boolean', default: true },
            corona: { type: 'boolean', default: true },
            ringInnerRatio: { type: 'number', default: DEFAULT_PLANET_CONFIG.ringInnerRatio },
            ringOuterRatio: { type: 'number', default: DEFAULT_PLANET_CONFIG.ringOuterRatio },
            ringRotation: {
              type: 'vec3',
              default: {
                x: DEFAULT_PLANET_CONFIG.ringRotation.x * (180 / Math.PI),
                y: DEFAULT_PLANET_CONFIG.ringRotation.y * (180 / Math.PI),
                z: DEFAULT_PLANET_CONFIG.ringRotation.z * (180 / Math.PI)
              }
            },
            sunDir: { type: 'vec3', default: { x: 0.68, y: 0.64, z: 0.35 } },
            enabled: { type: 'boolean', default: true }
          },

          init: function () {
            this._group = new THREE.Group();
            this._group.name = 'aw-orbit-planet-group';
            this._coronaMat = null;
            this.el.setObject3D('aw-orbit-planet', this._group);
          },

          update: function () {
            this._rebuild();
          },

          remove: function () {
            this._clear();
            this.el.removeObject3D('aw-orbit-planet');
          },

          _clear: function () {
            if (!this._group) return;
            disposeResources(this._group);
            while (this._group.children.length > 0) {
              this._group.remove(this._group.children[this._group.children.length - 1]);
            }
            this._coronaMat = null;
          },

          _rebuild: function () {
            this._clear();
            if (!this.data.enabled) return;

            const layout = computePlanetLayout(this.data);
            const center = new THREE.Vector3(layout.center.x, layout.center.y, layout.center.z);
            const sunVec = new THREE.Vector3(layout.sunDir.x, layout.sunDir.y, layout.sunDir.z);

            if (this.data.corona) {
              const coronaMat = new THREE.ShaderMaterial({
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending,
                uniforms: {
                  time: { value: 0 }
                },
                vertexShader: [
                  'varying vec2 vUv;',
                  'void main() {',
                  '  vUv = uv * 2.0 - 1.0;',
                  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
                  '}'
                ].join('\n'),
                fragmentShader: [
                  'uniform float time;',
                  'varying vec2 vUv;',
                  'void main() {',
                  '  float r = length(vUv);',
                  '  float edge = 0.455;',
                  '  float dist = max(r - edge, 0.0);',
                  '  float corona = exp(-dist * 7.5) * 0.54 + exp(-dist * 2.5) * 0.22;',
                  '  vec2 flarePos = vec2(0.32, 0.34);',
                  '  float flareDist = length(vUv - flarePos);',
                  '  float flare = exp(-flareDist * 6.2) * 0.95 + exp(-flareDist * 2.2) * 0.28;',
                  '  float angle = atan(vUv.y, vUv.x);',
                  '  float rays = 0.94 + 0.06 * sin(angle * 7.0 + time * 0.15) * cos(angle * 3.0 - time * 0.08);',
                  '  float outerMask = 1.0 - smoothstep(0.75, 1.0, r);',
                  '  vec3 amber = vec3(1.0, 0.72, 0.38);',
                  '  vec3 goldWhite = vec3(1.0, 0.91, 0.76);',
                  '  vec3 twilight = vec3(0.32, 0.56, 0.95);',
                  '  vec3 col = mix(twilight, amber, smoothstep(0.42, 0.0, dist)) * corona * rays;',
                  '  col += mix(amber, goldWhite, exp(-flareDist * 10.0)) * flare;',
                  '  col *= outerMask;',
                  '  gl_FragColor = vec4(col, 1.0);',
                  '}'
                ].join('\n')
              });
              const corona = new THREE.Mesh(new THREE.PlaneGeometry(layout.coronaSize, layout.coronaSize), coronaMat);
              corona.name = 'aw-orbit-corona';
              corona.position.set(layout.coronaPos.x, layout.coronaPos.y, layout.coronaPos.z);
              corona.lookAt(0, 1.6, 0);
              corona.raycast = noopRaycast;
              this._group.add(corona);
              this._coronaMat = coronaMat;
            }

            const planetMat = new THREE.ShaderMaterial({
              uniforms: {
                sunDir: { value: sunVec }
              },
              vertexShader: [
                'varying vec3 vNormalW;',
                'varying vec3 vWorldPos;',
                'void main() {',
                '  vec4 wp = modelMatrix * vec4(position, 1.0);',
                '  vWorldPos = wp.xyz;',
                '  vNormalW = normalize(mat3(modelMatrix) * normal);',
                '  gl_Position = projectionMatrix * viewMatrix * wp;',
                '}'
              ].join('\n'),
              fragmentShader: [
                'uniform vec3 sunDir;',
                'varying vec3 vNormalW;',
                'varying vec3 vWorldPos;',
                'void main() {',
                '  vec3 n = normalize(vNormalW);',
                '  vec3 v = normalize(cameraPosition - vWorldPos);',
                '  float ndotv = clamp(dot(n, v), 0.0, 1.0);',
                '  float fresnel = pow(1.0 - ndotv, 4.2);',
                '  float tightRim = pow(1.0 - ndotv, 11.0);',
                '  float sunSide = smoothstep(-0.25, 0.75, dot(n, sunDir));',
                '  vec3 body = mix(vec3(0.015, 0.025, 0.056), vec3(0.032, 0.056, 0.115), pow(1.0 - ndotv, 2.0));',
                '  vec3 coolAtmo = vec3(0.24, 0.48, 0.88) * fresnel * 0.58;',
                '  vec3 warmEclipse = vec3(1.0, 0.73, 0.40) * (fresnel * 0.54 + tightRim * 1.48) * sunSide;',
                '  gl_FragColor = vec4(body + coolAtmo + warmEclipse, 1.0);',
                '}'
              ].join('\n')
            });
            const planet = new THREE.Mesh(new THREE.SphereGeometry(layout.radius, 96, 64), planetMat);
            planet.name = 'aw-orbit-planet';
            planet.position.copy(center);
            planet.raycast = noopRaycast;
            this._group.add(planet);

            if (this.data.ring) {
              const ringMat = new THREE.ShaderMaterial({
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
                uniforms: {
                  planetCenter: { value: center.clone() },
                  ringInner: { value: layout.ringInner },
                  ringWidth: { value: layout.ringWidth }
                },
                vertexShader: [
                  'varying vec3 vWorldPos;',
                  'varying vec2 vLocal;',
                  'void main() {',
                  '  vLocal = position.xy;',
                  '  vec4 wp = modelMatrix * vec4(position, 1.0);',
                  '  vWorldPos = wp.xyz;',
                  '  gl_Position = projectionMatrix * viewMatrix * wp;',
                  '}'
                ].join('\n'),
                fragmentShader: [
                  'uniform vec3 planetCenter;',
                  'uniform float ringInner;',
                  'uniform float ringWidth;',
                  'varying vec3 vWorldPos;',
                  'varying vec2 vLocal;',
                  'void main() {',
                  '  float r = length(vLocal);',
                  '  float t = (r - ringInner) / max(ringWidth, 0.001);',
                  '  float envelope = smoothstep(0.0, 0.16, t) * (1.0 - smoothstep(0.82, 1.0, t));',
                  '  float bands = 0.65 + 0.35 * sin(t * 28.0) * cos(t * 11.0);',
                  '  vec3 rel = vWorldPos - planetCenter;',
                  '  float lit = smoothstep(-0.35, 0.45, dot(normalize(rel), normalize(vec3(0.68, 0.55, 0.48))));',
                  '  vec3 col = mix(vec3(0.22, 0.36, 0.64), vec3(0.95, 0.74, 0.48), lit);',
                  '  float alpha = envelope * bands * (0.045 + 0.16 * lit);',
                  '  gl_FragColor = vec4(col, alpha);',
                  '}'
                ].join('\n')
              });
              const ring = new THREE.Mesh(new THREE.RingGeometry(layout.ringInner, layout.ringOuter, 128), ringMat);
              ring.name = 'aw-orbit-ring';
              ring.position.copy(center);
              const degToRad = Math.PI / 180;
              const rr = this.data.ringRotation || {};
              ring.rotation.set(
                finiteNumber(rr.x, DEFAULT_PLANET_CONFIG.ringRotation.x / degToRad) * degToRad,
                finiteNumber(rr.y, DEFAULT_PLANET_CONFIG.ringRotation.y / degToRad) * degToRad,
                finiteNumber(rr.z, DEFAULT_PLANET_CONFIG.ringRotation.z / degToRad) * degToRad
              );
              ring.raycast = noopRaycast;
              this._group.add(ring);
            }
          },

          tick: function (t) {
            if (this._coronaMat) {
              this._coronaMat.uniforms.time.value = t * 0.001;
            }
          }
        });
      }
    }

    if (AFRAME && THREE_GLOBAL) {
      registerComponents(AFRAME, THREE_GLOBAL);
    }

    return {
      DEFAULT_SKY_CONFIG,
      DEFAULT_PLANET_CONFIG,
      createPrng,
      generateStarfieldData,
      computePlanetLayout,
      registerComponents
    };
  }
);
