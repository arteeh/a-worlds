(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root.AFRAME || null, root.THREE || (root.AFRAME && root.AFRAME.THREE) || null);
  } else {
    const api = factory(root.AFRAME || null, (root.AFRAME && root.AFRAME.THREE) || root.THREE || null);
    root.AWorldsGraphics = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (AFRAME, THREE_IN) {
  const THREE = THREE_IN || (AFRAME && AFRAME.THREE);

  const TIERS = ['low', 'medium', 'high', 'ultra'];

  const PRESETS = {
    low: {
      tier: 'low',
      pmrem: false,
      pmremSize: 0,
      shadows: false,
      shadowMapSize: 0,
      shadowType: 'basic',
      physical: false,
      transmission: false,
      parallax: false,
      parallaxSteps: 0,
      parallaxSelfShadow: false,
      contactAo: true,
      volumetrics: false,
      volumetricOpacity: 0,
      particleScale: 0.25,
      anisotropy: 1,
      maxPixelRatio: 1,
      mirrorResolution: 512,
      maxLiveTotal: 1,
      maxLiveStands: 1,
      maxLiveMirrors: 1,
      mirrorMaxDistance: 10,
      springBones: true,
      springBoneMaxAvatars: 1,
      springBoneMaxJoints: 48,
      springBoneStepHz: 60,
      springBoneMaxDistance: 8,
      mtoonOutlines: false,
      mtoonUvAnim: true
    },
    medium: {
      tier: 'medium',
      pmrem: true,
      pmremSize: 128,
      shadows: true,
      shadowMapSize: 1024,
      shadowType: 'pcf',
      physical: false,
      transmission: false,
      parallax: false,
      parallaxSteps: 0,
      parallaxSelfShadow: false,
      contactAo: true,
      volumetrics: true,
      volumetricOpacity: 0.55,
      particleScale: 0.6,
      anisotropy: 4,
      maxPixelRatio: 1.5,
      mirrorResolution: 768,
      maxLiveTotal: 2,
      maxLiveStands: 2,
      maxLiveMirrors: 2,
      mirrorMaxDistance: 12,
      springBones: true,
      springBoneMaxAvatars: 6,
      springBoneMaxJoints: 96,
      springBoneStepHz: 60,
      springBoneMaxDistance: 14,
      mtoonOutlines: true,
      mtoonUvAnim: true
    },
    high: {
      tier: 'high',
      pmrem: true,
      pmremSize: 256,
      shadows: true,
      shadowMapSize: 2048,
      shadowType: 'pcf',
      physical: true,
      transmission: false,
      parallax: true,
      parallaxSteps: 8,
      parallaxSelfShadow: false,
      contactAo: true,
      volumetrics: true,
      volumetricOpacity: 0.85,
      particleScale: 0.85,
      anisotropy: 8,
      maxPixelRatio: 2,
      mirrorResolution: 1024,
      maxLiveTotal: 3,
      maxLiveStands: 3,
      maxLiveMirrors: 3,
      mirrorMaxDistance: 14,
      springBones: true,
      springBoneMaxAvatars: 16,
      springBoneMaxJoints: 160,
      springBoneStepHz: 90,
      springBoneMaxDistance: 22,
      mtoonOutlines: true,
      mtoonUvAnim: true
    },
    ultra: {
      tier: 'ultra',
      pmrem: true,
      pmremSize: 256,
      shadows: true,
      shadowMapSize: 4096,
      shadowType: 'pcf',
      physical: true,
      transmission: true,
      parallax: true,
      parallaxSteps: 14,
      parallaxSelfShadow: true,
      contactAo: true,
      volumetrics: true,
      volumetricOpacity: 1.0,
      particleScale: 1.0,
      anisotropy: 16,
      maxPixelRatio: 2,
      mirrorResolution: 2048,
      maxLiveTotal: 4,
      maxLiveStands: 4,
      maxLiveMirrors: 4,
      mirrorMaxDistance: 16,
      springBones: true,
      springBoneMaxAvatars: 40,
      springBoneMaxJoints: 256,
      springBoneStepHz: 120,
      springBoneMaxDistance: 36,
      mtoonOutlines: true,
      mtoonUvAnim: true
    }
  };

  let cachedDetectedTier = null;

  function normalizeTier(value, fallback) {
    const clean = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (TIERS.includes(clean)) return clean;
    return TIERS.includes(fallback) ? fallback : 'high';
  }

  function readQueryQuality() {
    try {
      if (typeof window !== 'undefined' && window.location && window.location.search) {
        const params = new URLSearchParams(window.location.search);
        const query = params.get('graphics') || params.get('quality');
        if (query) {
          const clean = query.trim().toLowerCase();
          if (TIERS.includes(clean)) return clean;
        }
      }
    } catch (_err) {}
    return null;
  }

  function classifyHardwareTier(userAgent, rendererString) {
    const ua = typeof userAgent === 'string' ? userAgent.toLowerCase() : '';
    const r = typeof rendererString === 'string' ? rendererString.toLowerCase() : '';

    if (/quest\s*3|quest\s*pro|steam\s*frame|steamframe|visionos|apple\s*vision/.test(ua)) {
      return 'medium';
    }
    if (/quest\s*[12]\b|\bquest\b|pacific|pico\s*4|pico\s*neo|\bpico\b|vive\s*focus|magic\s*leap/.test(ua)) {
      return 'low';
    }
    if (/oculusbrowser|mobile\s*vr|vrbrowser/.test(ua)) {
      return 'medium';
    }
    if (/iphone|ipod/.test(ua) || (/android/.test(ua) && /mobile/.test(ua))) {
      return 'low';
    }
    if (/ipad|android/.test(ua)) {
      return 'medium';
    }

    if (r) {
      if (/swiftshader|llvmpipe|softpipe|microsoft\s*basic\s*render|\bwarp\b|mesa\s*offscreen/.test(r)) {
        return 'low';
      }
      const isLaptop = /laptop|max-q|\bmobile\b/.test(r);
      const isUltraFlagship =
        /rtx\s*(30[89]0|40[89]0|50[89]0|a[456]\d{3}|pro\s*[456]\d{3}|[456]000\s*ada)|titan\s*rtx|rx\s*(69\d0|79\d0|90[789]0)|apple\s*m[2-9]\s*(max|ultra)/.test(
          r
        );
      const isUltraDesktop =
        !isLaptop &&
        /rtx\s*(30[67]0|40[67]0|50[67]0)|rx\s*(6[78]\d0|7[78]\d0|9060)|arc\s*b[57]\d{2}|apple\s*m[2-9]\s*pro/.test(r);
      if (isUltraFlagship || isUltraDesktop) {
        return 'ultra';
      }
      if (
        /\brtx\b|\bgtx\b|quadro|radeon\s*rx|radeon\s*pro|radeon\s*[678]80m|radeon\s*890m|arc\s*a\d|iris\s*xe|\bxe\s+graphics\b|apple\s*m[1-9]\b|geforce|nvidia|amd\s*radeon/.test(
          r
        )
      ) {
        return 'high';
      }
      if (/intel.*uhd|iris\s*plus|vega|adreno\s*[67]\d\d|apple\s*gpu/.test(r)) {
        return 'medium';
      }
      if (/intel.*hd\s*graphics|adreno\s*[1-5]\d\d|mali-|powervr/.test(r)) {
        return 'low';
      }
    }

    return 'high';
  }

  function detectRecommendedQuality(sceneEl) {
    try {
      if (
        typeof window !== 'undefined' &&
        window.AWorldsClient &&
        typeof window.AWorldsClient.getRecommendedGraphicsQuality === 'function'
      ) {
        const fromClient = window.AWorldsClient.getRecommendedGraphicsQuality();
        if (TIERS.includes(fromClient)) return fromClient;
      }
    } catch (_err) {}
    if (cachedDetectedTier !== null) return cachedDetectedTier;
    const ua = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
    let rendererStr = '';
    try {
      const sc = sceneEl || (typeof document !== 'undefined' ? document.querySelector('a-scene') : null);
      const gl = sc && sc.renderer && typeof sc.renderer.getContext === 'function' ? sc.renderer.getContext() : null;
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const str = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        if (typeof str === 'string') rendererStr = str;
      }
    } catch (_err2) {}
    if (!rendererStr) {
      try {
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
          const canvas = document.createElement('canvas');
          canvas.width = 1;
          canvas.height = 1;
          const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
          if (gl) {
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            const str = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
            const lose = gl.getExtension('WEBGL_lose_context');
            if (lose && typeof lose.loseContext === 'function') lose.loseContext();
            if (typeof str === 'string') rendererStr = str;
          }
        }
      } catch (_err3) {}
    }
    cachedDetectedTier = classifyHardwareTier(ua, rendererStr);
    return cachedDetectedTier;
  }

  function readClientExplicitPreference() {
    try {
      if (
        typeof window !== 'undefined' &&
        window.AWorldsClient &&
        typeof window.AWorldsClient.getState === 'function'
      ) {
        const st = window.AWorldsClient.getState();
        const selPref = st && st.selection && st.selection.preferences && st.selection.preferences.graphicsQuality;
        if (selPref && TIERS.includes(String(selPref).trim().toLowerCase())) {
          return String(selPref).trim().toLowerCase();
        }
        const directPref = st && st.preferences && st.preferences.graphicsQuality;
        if (directPref && TIERS.includes(String(directPref).trim().toLowerCase())) {
          return String(directPref).trim().toLowerCase();
        }
      }
    } catch (_err) {}
    return null;
  }

  function resolveInitialQuality(defaultTier, sceneEl) {
    const query = readQueryQuality();
    if (query) return query;
    const clientPref = readClientExplicitPreference();
    if (clientPref) return clientPref;
    const cleanDefault = typeof defaultTier === 'string' ? defaultTier.trim().toLowerCase() : '';
    if (TIERS.includes(cleanDefault)) return cleanDefault;
    return detectRecommendedQuality(sceneEl);
  }

  function resolveToneMapping(name) {
    if (!THREE) return 0;
    const key = typeof name === 'string' ? name.trim().toLowerCase() : 'agx';
    if (key === 'none') return THREE.NoToneMapping;
    if (key === 'aces' || key === 'acesfilmic') return THREE.ACESFilmicToneMapping;
    if (key === 'agx' && THREE.AgXToneMapping !== undefined) return THREE.AgXToneMapping;
    return THREE.ACESFilmicToneMapping;
  }

  function resolveShadowType(name) {
    if (!THREE) return 1;
    if (name === 'vsm' && THREE.VSMShadowMap !== undefined) return THREE.VSMShadowMap;
    if (name === 'pcfsoft') return THREE.PCFShadowMap;
    if (name === 'basic' && THREE.BasicShadowMap !== undefined) return THREE.BasicShadowMap;
    return THREE.PCFShadowMap;
  }

  function createNormalMapFromCanvas(heightCanvas, strength, repeat) {
    const w = heightCanvas.width;
    const h = heightCanvas.height;
    const srcCtx = heightCanvas.getContext('2d');
    const src = srcCtx.getImageData(0, 0, w, h).data;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d');
    const outImg = outCtx.createImageData(w, h);
    const dst = outImg.data;
    const gain = Number.isFinite(strength) ? strength : 2.2;

    function sample(x, y) {
      const wx = ((x % w) + w) % w;
      const wy = ((y % h) + h) % h;
      return src[(wy * w + wx) * 4] / 255;
    }

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const tl = sample(x - 1, y - 1);
        const t = sample(x, y - 1);
        const tr = sample(x + 1, y - 1);
        const l = sample(x - 1, y);
        const r = sample(x + 1, y);
        const bl = sample(x - 1, y + 1);
        const b = sample(x, y + 1);
        const br = sample(x + 1, y + 1);

        const dX = (tr + 2 * r + br - tl - 2 * l - bl) * gain;
        const dY = (bl + 2 * b + br - tl - 2 * t - tr) * gain;
        const nx = -dX;
        const ny = dY;
        const nz = 1.0;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        const idx = (y * w + x) * 4;
        dst[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
        dst[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
        dst[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
        dst[idx + 3] = 255;
      }
    }
    outCtx.putImageData(outImg, 0, 0);
    const tex = new THREE.CanvasTexture(outCanvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    if (repeat && typeof repeat.x === 'number' && typeof repeat.y === 'number') {
      tex.repeat.set(repeat.x, repeat.y);
    } else if (Array.isArray(repeat) && repeat.length >= 2) {
      tex.repeat.set(repeat[0], repeat[1]);
    }
    tex.needsUpdate = true;
    return tex;
  }

  const contactTexCache = new Map();

  function createContactShadowTexture(shape) {
    const key = shape === 'rect' ? 'rect' : 'round';
    if (contactTexCache.has(key)) return contactTexCache.get(key);
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    if (key === 'rect') {
      const img = ctx.createImageData(size, size);
      const data = img.data;
      for (let y = 0; y < size; y += 1) {
        const ny = Math.abs(((y + 0.5) / size) * 2 - 1);
        const fy = 1 - Math.min(1, Math.max(0, (ny - 0.35) / 0.65));
        const sy = fy * fy * (3 - 2 * fy);
        for (let x = 0; x < size; x += 1) {
          const nx = Math.abs(((x + 0.5) / size) * 2 - 1);
          const fx = 1 - Math.min(1, Math.max(0, (nx - 0.35) / 0.65));
          const sx = fx * fx * (3 - 2 * fx);
          const a = Math.pow(sx * sy, 1.35);
          const idx = (y * size + x) * 4;
          data[idx] = 6;
          data[idx + 1] = 8;
          data[idx + 2] = 14;
          data[idx + 3] = Math.round(a * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    } else {
      const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
      grad.addColorStop(0, 'rgba(6, 8, 14, 1.0)');
      grad.addColorStop(0.45, 'rgba(6, 8, 14, 0.72)');
      grad.addColorStop(0.78, 'rgba(6, 8, 14, 0.22)');
      grad.addColorStop(1, 'rgba(6, 8, 14, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    contactTexCache.set(key, tex);
    return tex;
  }

  function createContactShadowBatch(options) {
    const opts = options || {};
    const baseOpacity = Number.isFinite(opts.opacity) ? opts.opacity : 0.42;
    const tintHex = opts.color || '#06080e';
    const groups = { round: [], rect: [] };
    const dummy = new THREE.Object3D();

    function add(x, y, z, width, depth, rotY, shape) {
      const kind = shape === 'rect' ? 'rect' : 'round';
      dummy.position.set(x, Number.isFinite(y) ? y : 0.006, z);
      dummy.rotation.set(-Math.PI * 0.5, 0, Number.isFinite(rotY) ? rotY : 0, 'YXZ');
      dummy.scale.set(width, depth, 1);
      dummy.updateMatrix();
      groups[kind].push(dummy.matrix.clone());
    }

    function build(parent) {
      const meshes = [];
      for (const kind of ['round', 'rect']) {
        const list = groups[kind];
        if (!list.length) continue;
        const geo = new THREE.PlaneGeometry(1, 1);
        const mat = new THREE.MeshBasicMaterial({
          color: tintHex,
          map: createContactShadowTexture(kind),
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
          toneMapped: false
        });
        const inst = new THREE.InstancedMesh(geo, mat, list.length);
        for (let i = 0; i < list.length; i += 1) {
          inst.setMatrixAt(i, list[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        inst.castShadow = false;
        inst.receiveShadow = false;
        inst.renderOrder = 1;
        inst.frustumCulled = false;
        if (parent) parent.add(inst);
        meshes.push(inst);
      }
      return meshes;
    }

    return { add, build };
  }

  function createInstanceBatcher() {
    const buckets = new Map();
    const dummy = new THREE.Object3D();

    function getBucket(geometry, material, castShadow, receiveShadow) {
      let matMap = buckets.get(geometry);
      if (!matMap) {
        matMap = new Map();
        buckets.set(geometry, matMap);
      }
      const key = `${castShadow ? 1 : 0}_${receiveShadow ? 1 : 0}`;
      let flagMap = matMap.get(material);
      if (!flagMap) {
        flagMap = new Map();
        matMap.set(material, flagMap);
      }
      let bucket = flagMap.get(key);
      if (!bucket) {
        bucket = {
          geometry,
          material,
          castShadow: Boolean(castShadow),
          receiveShadow: Boolean(receiveShadow),
          matrices: [],
          colors: null
        };
        flagMap.set(key, bucket);
      }
      return bucket;
    }

    function addMatrix(geometry, material, matrix, opts) {
      const o = opts || {};
      const bucket = getBucket(geometry, material, o.castShadow !== false, o.receiveShadow !== false);
      bucket.matrices.push(matrix.clone());
      if (o.color) {
        if (!bucket.colors) {
          bucket.colors = new Array(bucket.matrices.length - 1).fill(new THREE.Color(1, 1, 1));
        }
        bucket.colors.push(o.color instanceof THREE.Color ? o.color.clone() : new THREE.Color(o.color));
      } else if (bucket.colors) {
        bucket.colors.push(new THREE.Color(1, 1, 1));
      }
    }

    function add(geometry, material, x, y, z, rx, ry, rz, sx, sy, sz, opts) {
      dummy.position.set(x || 0, y || 0, z || 0);
      dummy.rotation.set(rx || 0, ry || 0, rz || 0, 'YXZ');
      dummy.scale.set(Number.isFinite(sx) ? sx : 1, Number.isFinite(sy) ? sy : 1, Number.isFinite(sz) ? sz : 1);
      dummy.updateMatrix();
      addMatrix(geometry, material, dummy.matrix, opts);
    }

    function build(parent) {
      const created = [];
      for (const matMap of buckets.values()) {
        for (const flagMap of matMap.values()) {
          for (const b of flagMap.values()) {
            if (!b.matrices.length) continue;
            const inst = new THREE.InstancedMesh(b.geometry, b.material, b.matrices.length);
            for (let i = 0; i < b.matrices.length; i += 1) {
              inst.setMatrixAt(i, b.matrices[i]);
              if (b.colors) inst.setColorAt(i, b.colors[i]);
            }
            inst.instanceMatrix.needsUpdate = true;
            if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
            inst.castShadow = b.castShadow;
            inst.receiveShadow = b.receiveShadow;
            inst.computeBoundingSphere();
            if (parent) parent.add(inst);
            created.push(inst);
          }
        }
      }
      return created;
    }

    return { add, addMatrix, build };
  }

  function createVolumetricBeamMaterial(color, opacity) {
    const col = new THREE.Color(color || '#ffe4b0');
    const op = Number.isFinite(opacity) ? opacity : 0.14;
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: col },
        uOpacity: { value: op },
        uScale: { value: 1.0 }
      },
      vertexShader: [
        'varying vec2 vUv;',
        'varying vec3 vNormalV;',
        'varying vec3 vViewPos;',
        'void main() {',
        '  vUv = uv;',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  vViewPos = -mv.xyz;',
        '  vNormalV = normalize(normalMatrix * normal);',
        '  gl_Position = projectionMatrix * mv;',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uColor;',
        'uniform float uOpacity;',
        'uniform float uScale;',
        'varying vec2 vUv;',
        'varying vec3 vNormalV;',
        'varying vec3 vViewPos;',
        'void main() {',
        '  float camDist = length(vViewPos);',
        '  float nearFade = smoothstep(0.95, 2.85, camDist);',
        '  if (nearFade < 0.005) discard;',
        '  vec3 n = normalize(vNormalV);',
        '  vec3 v = vViewPos / max(camDist, 0.0001);',
        '  float ndotv = max(0.0, dot(n, v));',
        '  float edge = pow(ndotv, 2.2);',
        '  float topFade = smoothstep(1.0, 0.65, vUv.y);',
        '  float botFade = smoothstep(0.0, 0.35, vUv.y);',
        '  float alpha = topFade * botFade * edge * nearFade * uOpacity * uScale;',
        '  if (alpha < 0.002) discard;',
        '  gl_FragColor = vec4(uColor, alpha);',
        '}'
      ].join('\n')
    });
    mat.userData.awBaseOpacity = op;
    return mat;
  }

  function createAnalyticalLightProbe(zenithHex, horizonHex, nadirHex, intensity) {
    if (!THREE.LightProbe || !THREE.SphericalHarmonics3) return null;
    const zCol = new THREE.Color(zenithHex || '#6d88cc').convertSRGBToLinear();
    const hCol = new THREE.Color(horizonHex || '#c9a68a').convertSRGBToLinear();
    const nCol = new THREE.Color(nadirHex || '#2c2520').convertSRGBToLinear();

    const sh = new THREE.SphericalHarmonics3();
    const avg = zCol
      .clone()
      .multiplyScalar(0.32)
      .add(hCol.clone().multiplyScalar(0.46))
      .add(nCol.clone().multiplyScalar(0.22));
    const vertical = zCol.clone().sub(nCol).multiplyScalar(0.42);
    sh.coefficients[0].set(avg.r * 2.5, avg.g * 2.5, avg.b * 2.5);
    sh.coefficients[1].set(vertical.r * 1.4, vertical.g * 1.4, vertical.b * 1.4);
    const probe = new THREE.LightProbe(sh, Number.isFinite(intensity) ? intensity : 0.65);
    return probe;
  }

  function buildProceduralEnvScene(spec) {
    const envScene = new THREE.Scene();
    const zenith = new THREE.Color(spec.zenith || '#1a2548');
    const horizon = new THREE.Color(spec.horizon || '#c87c54');
    const nadir = new THREE.Color(spec.nadir || '#1b1718');
    const sunColor = new THREE.Color(spec.sunColor || '#ffd89e');
    const sunDir = new THREE.Vector3(
      spec.sunDir ? spec.sunDir[0] : -0.5,
      spec.sunDir ? spec.sunDir[1] : 0.4,
      spec.sunDir ? spec.sunDir[2] : 0.4
    ).normalize();
    const sunPower = Number.isFinite(spec.sunPower) ? spec.sunPower : 42.0;
    const sunIntensity = Number.isFinite(spec.sunIntensity) ? spec.sunIntensity : 2.8;

    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: zenith },
        uHorizon: { value: horizon },
        uNadir: { value: nadir },
        uSunColor: { value: sunColor },
        uSunDir: { value: sunDir },
        uSunPower: { value: sunPower },
        uSunIntensity: { value: sunIntensity }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uZenith;',
        'uniform vec3 uHorizon;',
        'uniform vec3 uNadir;',
        'uniform vec3 uSunColor;',
        'uniform vec3 uSunDir;',
        'uniform float uSunPower;',
        'uniform float uSunIntensity;',
        'varying vec3 vDir;',
        'void main() {',
        '  vec3 d = normalize(vDir);',
        '  float y = d.y;',
        '  vec3 col = y >= 0.0',
        '    ? mix(uHorizon, uZenith, pow(clamp(y, 0.0, 1.0), 0.62))',
        '    : mix(uHorizon * 0.65, uNadir, pow(clamp(-y, 0.0, 1.0), 0.55));',
        '  float sunDot = max(0.0, dot(d, normalize(uSunDir)));',
        '  col += uSunColor * (pow(sunDot, uSunPower) * uSunIntensity + pow(sunDot, 7.0) * 0.35);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });

    const skyGeo = new THREE.SphereGeometry(20, 32, 20);
    envScene.add(new THREE.Mesh(skyGeo, skyMat));

    const disposables = [skyGeo, skyMat];
    const lights = Array.isArray(spec.lights) ? spec.lights : [];
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    disposables.push(boxGeo);
    for (let i = 0; i < lights.length; i += 1) {
      const l = lights[i];
      const lCol = new THREE.Color(l.color || '#ffffff');
      const mult = Number.isFinite(l.intensity) ? l.intensity : 3.0;
      lCol.multiplyScalar(mult);
      const lMat = new THREE.MeshBasicMaterial({ color: lCol, toneMapped: false });
      const mesh = new THREE.Mesh(boxGeo, lMat);
      const pos = l.position || [0, 5, 0];
      const sc = l.scale || [2, 1, 2];
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.scale.set(sc[0], sc[1], sc[2]);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
      disposables.push(lMat);
    }

    return {
      scene: envScene,
      dispose() {
        for (let i = 0; i < disposables.length; i += 1) {
          disposables[i].dispose();
        }
      }
    };
  }

  function buildTextureEnvScene(texture, groundHex, boost) {
    const envScene = new THREE.Scene();
    const ground = new THREE.Color(groundHex || '#1e3528');
    const gain = Number.isFinite(boost) ? boost : 1.0;
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTex: { value: texture },
        uGround: { value: ground },
        uGain: { value: gain }
      },
      vertexShader: [
        'varying vec3 vDir;',
        'void main() {',
        '  vDir = normalize(position);',
        '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
        '}'
      ].join('\n'),
      fragmentShader: [
        'uniform sampler2D uTex;',
        'uniform vec3 uGround;',
        'uniform float uGain;',
        'varying vec3 vDir;',
        'void main() {',
        '  vec3 d = normalize(vDir);',
        '  float u = atan(d.z, d.x) / 6.28318530718 + 0.5;',
        '  float v = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265359 + 0.5;',
        '  vec3 sky = texture2D(uTex, vec2(u, v)).rgb * uGain;',
        '  float gMix = smoothstep(0.05, -0.55, d.y);',
        '  vec3 col = mix(sky, max(sky, uGround), gMix * 0.72);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    });
    const geo = new THREE.SphereGeometry(20, 32, 20);
    envScene.add(new THREE.Mesh(geo, mat));
    return {
      scene: envScene,
      dispose() {
        geo.dispose();
        mat.dispose();
      }
    };
  }

  function attachDetailToMaterial(material, opts) {
    if (!material || !opts || (!opts.map && !opts.normalMap)) return material;
    const hasMap = Boolean(opts.map);
    const hasNorm = Boolean(opts.normalMap);
    const uniforms = {
      uAwDetailScale: { value: Number.isFinite(opts.worldScale) ? opts.worldScale : 0.85 },
      uAwDetailColor: { value: Number.isFinite(opts.colorStrength) ? opts.colorStrength : 0.24 },
      uAwDetailRough: { value: Number.isFinite(opts.roughnessStrength) ? opts.roughnessStrength : 0.2 },
      uAwDetailNormal: { value: Number.isFinite(opts.normalStrength) ? opts.normalStrength : 0.45 }
    };
    if (hasMap) uniforms.uAwDetailMap = { value: opts.map };
    if (hasNorm) uniforms.uAwDetailNormalMap = { value: opts.normalMap };

    const prevCompile = material.onBeforeCompile;
    const prevKey =
      typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey.bind(material) : null;

    material.customProgramCacheKey = function () {
      const k = prevKey ? prevKey() : '';
      return `${k}|aw_detail_v1_${hasMap ? 1 : 0}_${hasNorm ? 1 : 0}`;
    };

    material.onBeforeCompile = function (shader, renderer) {
      if (typeof prevCompile === 'function') prevCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'varying vec3 vAwDetailWorldPos;',
            'varying vec3 vAwDetailTanX;',
            'varying vec3 vAwDetailTanZ;'
          ].join('\n')
        )
        .replace(
          '#include <begin_vertex>',
          [
            '#include <begin_vertex>',
            'vAwDetailWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
            'vAwDetailTanX = normalize( ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz );',
            'vAwDetailTanZ = normalize( ( viewMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz );'
          ].join('\n')
        );

      const fragPars = [
        '#include <common>',
        'uniform float uAwDetailScale;',
        'uniform float uAwDetailColor;',
        'uniform float uAwDetailRough;',
        'uniform float uAwDetailNormal;',
        'varying vec3 vAwDetailWorldPos;',
        'varying vec3 vAwDetailTanX;',
        'varying vec3 vAwDetailTanZ;'
      ];
      if (hasMap) fragPars.push('uniform sampler2D uAwDetailMap;');
      if (hasNorm) fragPars.push('uniform sampler2D uAwDetailNormalMap;');

      const mapBlock = ['#include <map_fragment>', 'vec2 awDetailUv = vAwDetailWorldPos.xz * uAwDetailScale;'];
      if (hasMap) {
        mapBlock.push(
          'vec4 awDetailSample = texture2D( uAwDetailMap, awDetailUv );',
          'diffuseColor.rgb *= clamp( 1.0 + ( awDetailSample.r - 0.5 ) * uAwDetailColor, 0.5, 1.5 );'
        );
      }

      let frag = shader.fragmentShader
        .replace('#include <common>', fragPars.join('\n'))
        .replace('#include <map_fragment>', mapBlock.join('\n'));

      if (hasMap) {
        frag = frag.replace(
          '#include <roughnessmap_fragment>',
          [
            '#include <roughnessmap_fragment>',
            'roughnessFactor = clamp( roughnessFactor + ( awDetailSample.g - 0.5 ) * uAwDetailRough, 0.06, 0.98 );'
          ].join('\n')
        );
      }

      if (hasNorm) {
        frag = frag
          .replace(
            '#include <normal_fragment_maps>',
            [
              '#include <normal_fragment_maps>',
              'vec3 awDetailN = texture2D( uAwDetailNormalMap, awDetailUv ).xyz * 2.0 - 1.0;',
              'vec3 awDetailPerturb = ( normalize( vAwDetailTanX ) * awDetailN.x + normalize( vAwDetailTanZ ) * awDetailN.y ) * uAwDetailNormal;',
              'normal = normalize( normal + awDetailPerturb );'
            ].join('\n')
          )
          .replace(
            '#include <clearcoat_normal_fragment_maps>',
            [
              '#include <clearcoat_normal_fragment_maps>',
              '#ifdef USE_CLEARCOAT',
              '  clearcoatNormal = normalize( clearcoatNormal + awDetailPerturb * 0.45 );',
              '#endif'
            ].join('\n')
          );
      }

      shader.fragmentShader = frag;
    };

    material.needsUpdate = true;
    return material;
  }

  function attachParallaxToMaterial(material, opts, controller) {
    if (!material || !opts || !opts.heightMap) return material;
    const baseScale = Number.isFinite(opts.scale) ? opts.scale : 0.032;
    const maxDist = Number.isFinite(opts.maxDist) ? opts.maxDist : 18.0;
    const baseSelfShadow = Number.isFinite(opts.selfShadow) ? opts.selfShadow : 0.32;
    const lightDirVec = new THREE.Vector3(
      opts.lightDir ? opts.lightDir[0] : -0.55,
      opts.lightDir ? opts.lightDir[1] : 0.72,
      opts.lightDir ? opts.lightDir[2] : 0.42
    ).normalize();

    const uniforms = {
      uAwPomMap: { value: opts.heightMap },
      uAwPomScale: { value: baseScale },
      uAwPomSteps: { value: 14.0 },
      uAwPomMaxDist: { value: maxDist },
      uAwPomSelfShadow: { value: baseSelfShadow },
      uAwPomLightDir: { value: lightDirVec }
    };

    const entry = {
      material,
      uniforms,
      baseScale,
      baseSelfShadow
    };

    const prevCompile = material.onBeforeCompile;
    const prevKey =
      typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey.bind(material) : null;

    material.customProgramCacheKey = function () {
      const k = prevKey ? prevKey() : '';
      return `${k}|aw_pom_v2`;
    };

    material.onBeforeCompile = function (shader, renderer) {
      if (typeof prevCompile === 'function') prevCompile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);

      const pomPars = [
        'uniform sampler2D uAwPomMap;',
        'uniform float uAwPomScale;',
        'uniform float uAwPomSteps;',
        'uniform float uAwPomMaxDist;',
        'uniform float uAwPomSelfShadow;',
        'uniform vec3 uAwPomLightDir;',
        'vec4 awTexGrad(sampler2D tex, vec2 uv, vec2 dx, vec2 dy) {',
        '#if __VERSION__ >= 300',
        '  return textureGrad(tex, uv, dx, dy);',
        '#else',
        '  return texture2D(tex, uv);',
        '#endif',
        '}',
        'vec2 awComputePom(vec2 baseUv, vec2 uvDx, vec2 uvDy, vec3 viewPos, out float pomShade) {',
        '  pomShade = 1.0;',
        '  vec3 p = -viewPos;',
        '  vec3 q0 = dFdx(p);',
        '  vec3 q1 = dFdy(p);',
        '  if (uAwPomScale <= 0.0001 || uAwPomSteps < 1.0) return baseUv;',
        '  float dist = length(viewPos);',
        '  float fade = 1.0 - smoothstep(uAwPomMaxDist * 0.55, uAwPomMaxDist, dist);',
        '  if (fade <= 0.001) return baseUv;',
        '  vec3 gN = normalize(cross(q0, q1));',
        '  vec3 V = normalize(viewPos);',
        '  if (dot(gN, V) < 0.0) gN = -gN;',
        '  vec3 q1p = cross(q1, gN);',
        '  vec3 q0p = cross(gN, q0);',
        '  vec3 T = q1p * uvDx.x + q0p * uvDy.x;',
        '  vec3 B = q1p * uvDx.y + q0p * uvDy.y;',
        '  float det = max(dot(T, T), dot(B, B));',
        '  if (det <= 1e-10) return baseUv;',
        '  float invScale = inversesqrt(det);',
        '  T *= invScale;',
        '  B *= invScale;',
        '  vec3 viewTS = vec3(dot(V, T), dot(V, B), max(0.18, dot(V, gN)));',
        '  float minLayers = min(uAwPomSteps, 8.0);',
        '  float layerCount = mix(uAwPomSteps, minLayers, abs(viewTS.z));',
        '  float layerDepth = 1.0 / layerCount;',
        '  float curLayer = 0.0;',
        '  vec2 deltaUv = (viewTS.xy / (viewTS.z + 0.18)) * (uAwPomScale * fade) / layerCount;',
        '  vec2 curUv = baseUv;',
        '  float curH = 1.0 - awTexGrad(uAwPomMap, curUv, uvDx, uvDy).r;',
        '  for (int i = 0; i < 16; i++) {',
        '    if (float(i) >= layerCount || curLayer >= curH) break;',
        '    curUv -= deltaUv;',
        '    curH = 1.0 - awTexGrad(uAwPomMap, curUv, uvDx, uvDy).r;',
        '    curLayer += layerDepth;',
        '  }',
        '  vec2 prevUv = curUv + deltaUv;',
        '  float afterD = curH - curLayer;',
        '  float beforeD = (1.0 - awTexGrad(uAwPomMap, prevUv, uvDx, uvDy).r) - (curLayer - layerDepth);',
        '  float weight = clamp(afterD / max(0.0001, afterD - beforeD), 0.0, 1.0);',
        '  vec2 finalUv = mix(curUv, prevUv, weight);',
        '  if (uAwPomSelfShadow > 0.005) {',
        '    vec3 lightV = normalize((viewMatrix * vec4(uAwPomLightDir, 0.0)).xyz);',
        '    vec3 lightTS = vec3(dot(lightV, T), dot(lightV, B), dot(lightV, gN));',
        '    if (lightTS.z > 0.08) {',
        '      float baseH = awTexGrad(uAwPomMap, finalUv, uvDx, uvDy).r;',
        '      vec2 stepL = (lightTS.xy / max(0.25, lightTS.z)) * (uAwPomScale * fade * 0.9) / 4.0;',
        '      float occ = 0.0;',
        '      for (int s = 1; s <= 4; s++) {',
        '        float fi = float(s) * 0.25;',
        '        float shH = awTexGrad(uAwPomMap, finalUv + stepL * float(s), uvDx, uvDy).r;',
        '        occ = max(occ, (shH - baseH - fi * 0.3) * (1.0 - fi * 0.42));',
        '      }',
        '      pomShade = 1.0 - clamp(occ * 2.3, 0.0, 1.0) * uAwPomSelfShadow * fade;',
        '    }',
        '  }',
        '  return finalUv;',
        '}'
      ].join('\n');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <uv_pars_fragment>', '#include <uv_pars_fragment>\n' + pomPars)
        .replace(
          '#include <map_fragment>',
          [
            'float awPomShadow = 1.0;',
            '#if defined( USE_MAP )',
            '  vec2 awPomBaseUv = vMapUv;',
            '#elif defined( USE_NORMALMAP )',
            '  vec2 awPomBaseUv = vNormalMapUv;',
            '#elif defined( USE_BUMPMAP )',
            '  vec2 awPomBaseUv = vBumpMapUv;',
            '#else',
            '  vec2 awPomBaseUv = vec2( 0.0 );',
            '#endif',
            'vec2 awPomUvDx = dFdx( awPomBaseUv );',
            'vec2 awPomUvDy = dFdy( awPomBaseUv );',
            'vec2 awPomUv = awComputePom( awPomBaseUv, awPomUvDx, awPomUvDy, vViewPosition, awPomShadow );',
            '#ifdef USE_MAP',
            '  vec4 sampledDiffuseColor = awTexGrad( map, awPomUv, awPomUvDx, awPomUvDy );',
            '  #ifdef DECODE_VIDEO_TEXTURE',
            '    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );',
            '  #endif',
            '  diffuseColor *= sampledDiffuseColor;',
            '#endif'
          ].join('\n')
        )
        .replace(
          '#include <roughnessmap_fragment>',
          [
            'float roughnessFactor = roughness;',
            '#ifdef USE_ROUGHNESSMAP',
            '  vec4 texelRoughness = awTexGrad( roughnessMap, awPomUv, awPomUvDx, awPomUvDy );',
            '  roughnessFactor *= texelRoughness.g;',
            '#endif'
          ].join('\n')
        )
        .replace(
          '#include <metalnessmap_fragment>',
          [
            'float metalnessFactor = metalness;',
            '#ifdef USE_METALNESSMAP',
            '  vec4 texelMetalness = awTexGrad( metalnessMap, awPomUv, awPomUvDx, awPomUvDy );',
            '  metalnessFactor *= texelMetalness.b;',
            '#endif'
          ].join('\n')
        )
        .replace(
          '#include <normal_fragment_maps>',
          [
            '#ifdef USE_NORMALMAP_OBJECTSPACE',
            '  normal = awTexGrad( normalMap, awPomUv, awPomUvDx, awPomUvDy ).xyz * 2.0 - 1.0;',
            '  #ifdef FLIP_SIDED',
            '    normal = - normal;',
            '  #endif',
            '  #ifdef DOUBLE_SIDED',
            '    normal = normal * faceDirection;',
            '  #endif',
            '  normal = normalize( normalMatrix * normal );',
            '#elif defined( USE_NORMALMAP_TANGENTSPACE )',
            '  vec3 mapN = awTexGrad( normalMap, awPomUv, awPomUvDx, awPomUvDy ).xyz * 2.0 - 1.0;',
            '  #if defined( USE_PACKED_NORMALMAP )',
            '    mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );',
            '  #endif',
            '  mapN.xy *= normalScale;',
            '  normal = normalize( tbn * mapN );',
            '#elif defined( USE_BUMPMAP )',
            '  normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );',
            '#endif'
          ].join('\n')
        )
        .replace(
          '#include <lights_fragment_end>',
          [
            '#include <lights_fragment_end>',
            'reflectedLight.directDiffuse *= awPomShadow;',
            'reflectedLight.directSpecular *= mix( 1.0, awPomShadow, 0.75 );'
          ].join('\n')
        );
    };

    material.needsUpdate = true;
    if (controller) {
      controller._registerParallaxEntry(entry);
    }
    return material;
  }

  function createWaterMaterial(controller, opts) {
    const o = opts || {};
    const deepColor = new THREE.Color(o.deepColor || '#0c3547');
    const shallowColor = new THREE.Color(o.shallowColor || '#268899');
    const causticColor = new THREE.Color(o.causticColor || '#ffcf88');
    const radius = Number.isFinite(o.radius) ? o.radius : 2.22;

    const mat = controller
      ? controller.createMaterial({
          color: o.color || '#1b5f73',
          roughness: 0.07,
          metalness: 0.08,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          envMapIntensity: Number.isFinite(o.envMapIntensity) ? o.envMapIntensity : 1.45,
          transparent: true,
          opacity: Number.isFinite(o.opacity) ? o.opacity : 0.88
        })
      : new THREE.MeshPhysicalMaterial({
          color: o.color || '#1b5f73',
          roughness: 0.07,
          metalness: 0.08,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
          transparent: true,
          opacity: Number.isFinite(o.opacity) ? o.opacity : 0.88
        });

    const uniforms = {
      uAwWaterTime: { value: 0 },
      uAwDeepCol: { value: deepColor },
      uAwShallowCol: { value: shallowColor },
      uAwCausticCol: { value: causticColor },
      uAwRadius: { value: radius }
    };

    mat.customProgramCacheKey = function () {
      return 'aw_physical_water_v1';
    };

    mat.onBeforeCompile = function (shader) {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vAwWaterLocal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAwWaterLocal = position.xy;');

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform float uAwWaterTime;',
            'uniform vec3 uAwDeepCol;',
            'uniform vec3 uAwShallowCol;',
            'uniform vec3 uAwCausticCol;',
            'uniform float uAwRadius;',
            'varying vec2 vAwWaterLocal;'
          ].join('\n')
        )
        .replace(
          '#include <map_fragment>',
          [
            '#include <map_fragment>',
            'float awWR = length(vAwWaterLocal) / max(0.01, uAwRadius);',
            'float awWA = atan(vAwWaterLocal.y, vAwWaterLocal.x);',
            'float awRip1 = sin(awWR * 24.0 - uAwWaterTime * 3.1) * 0.5 + 0.5;',
            'float awRip2 = sin(awWR * 15.0 + sin(awWA * 6.0 + uAwWaterTime * 0.9) * 1.4 - uAwWaterTime * 2.2) * 0.5 + 0.5;',
            'float awCaus = pow(awRip1 * 0.58 + awRip2 * 0.42, 2.2);',
            'vec3 awWCol = mix(uAwDeepCol, uAwShallowCol, awCaus * 0.72);',
            'awWCol += uAwCausticCol * exp(-awWR * 2.3) * (0.28 + 0.18 * awRip1);',
            'awWCol += vec3(0.45, 0.85, 0.95) * smoothstep(0.84, 0.99, awWR) * 0.22;',
            'diffuseColor.rgb = awWCol;',
            'totalEmissiveRadiance += uAwCausticCol * exp(-awWR * 2.6) * (0.14 + 0.12 * awCaus);'
          ].join('\n')
        )
        .replace(
          '#include <normal_fragment_maps>',
          [
            '#include <normal_fragment_maps>',
            'float awWRn = length(vAwWaterLocal);',
            'float awWAn = atan(vAwWaterLocal.y, vAwWaterLocal.x);',
            'float awWaveX = cos(vAwWaterLocal.x * 9.5 + uAwWaterTime * 2.4) * 0.045 + cos(awWRn * 18.0 - uAwWaterTime * 3.1) * (vAwWaterLocal.x / max(0.05, awWRn)) * 0.055;',
            'float awWaveZ = sin(vAwWaterLocal.y * 9.5 - uAwWaterTime * 2.1 + awWAn) * 0.045 + cos(awWRn * 18.0 - uAwWaterTime * 3.1) * (vAwWaterLocal.y / max(0.05, awWRn)) * 0.055;',
            'normal = normalize(normal + vec3(awWaveX, awWaveZ, 0.0));'
          ].join('\n')
        );
    };

    if (controller) {
      controller._registerAnimatedUniform(uniforms.uAwWaterTime);
    }
    mat.userData.awWaterUniforms = uniforms;
    return mat;
  }

  function applyShadowFlags(root, options) {
    if (!root) return;
    const o = options || {};
    const cast = o.cast !== false;
    const receive = o.receive !== false;
    const skipBasic = o.skipBasic !== false;
    root.traverse(function (obj) {
      if (!obj || (!obj.isMesh && !obj.isInstancedMesh)) return;
      if (obj.userData && obj.userData.awSkipShadow) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat) return;
      if (skipBasic && (mat.isMeshBasicMaterial || mat.isShaderMaterial || mat.blending === THREE.AdditiveBlending)) {
        return;
      }
      if (mat.transparent && mat.opacity < 0.5 && !mat.alphaTest) {
        obj.castShadow = false;
        obj.receiveShadow = receive;
        return;
      }
      if (cast) obj.castShadow = true;
      if (receive) obj.receiveShadow = true;
    });
  }

  function createController(sceneEl, options) {
    const cfg = Object.assign(
      {
        quality: 'auto',
        toneMapping: 'agx',
        exposure: 1.0,
        preserveUnlit: false,
        envIntensity: 1.0
      },
      options || {}
    );

    const initialQueryQuality = readQueryQuality();
    const initialClientPref = readClientExplicitPreference();
    const initialCfgQuality = typeof cfg.quality === 'string' ? cfg.quality.trim().toLowerCase() : 'auto';
    let queryOverrideActive = initialQueryQuality !== null;
    let currentQuality = resolveInitialQuality(cfg.quality, sceneEl);
    if (!initialQueryQuality && !initialClientPref && !TIERS.includes(initialCfgQuality) && currentQuality === 'low') {
      if (typeof console !== 'undefined' && typeof console.info === 'function') {
        console.info(
          '[aw-graphics] Auto-detected quality tier "low" (mirrors stay blurred unless focused). Add ?graphics=high to preview higher tiers locally.'
        );
      }
    }
    let currentPreset = PRESETS[currentQuality];
    let lastShadowMapEnabled = null;
    let envSpec = null;
    let envTexSpec = null;
    let envRT = null;
    let pmremGen = null;
    let lightProbe = null;
    let disposed = false;

    const listeners = new Set();
    const shadowRigs = [];
    const physicalMaterials = [];
    const parallaxEntries = [];
    const trackedTextures = new Set();
    const volumetrics = [];
    const particleEntries = [];
    const animatedTimes = [];
    const dynamicShadowCasters = [];

    const tmpPos = new THREE.Vector3();
    const tmpLightSpace = new THREE.Vector3();
    const tmpInvLight = new THREE.Matrix4();
    const tmpShadowPos = new THREE.Vector3();
    let parallaxSuspended = false;
    let shadowDirty = true;
    let lastShadowRefreshMs = -Infinity;
    let lastAvatarScanMs = -Infinity;
    let trackedAvatars = [];
    const trackedAvatarPositions = new WeakMap();
    let warmScheduled = false;

    function getRenderer() {
      return sceneEl && sceneEl.renderer ? sceneEl.renderer : null;
    }

    function getMaxAniso() {
      const renderer = getRenderer();
      const hw =
        renderer && renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function'
          ? renderer.capabilities.getMaxAnisotropy()
          : 1;
      return Math.max(1, Math.min(hw, currentPreset.anisotropy));
    }

    function applyTextureAnisotropy(tex) {
      if (!tex || !tex.isTexture) return;
      if (tex.isRenderTargetTexture || tex.isDataTexture) return;
      const target = getMaxAniso();
      if (tex.anisotropy !== target) {
        tex.anisotropy = target;
        tex.needsUpdate = true;
      }
    }

    function registerTexture(tex) {
      if (!tex || !tex.isTexture) return tex;
      trackedTextures.add(tex);
      applyTextureAnisotropy(tex);
      return tex;
    }

    function registerAnisotropy(target) {
      if (!target) return;
      if (target.isTexture) {
        registerTexture(target);
        return;
      }
      if (typeof target.traverse === 'function') {
        target.traverse(function (obj) {
          if (!obj || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (let i = 0; i < mats.length; i += 1) {
            const m = mats[i];
            if (!m) continue;
            for (const key of [
              'map',
              'normalMap',
              'roughnessMap',
              'metalnessMap',
              'bumpMap',
              'aoMap',
              'emissiveMap',
              'clearcoatNormalMap',
              'clearcoatRoughnessMap'
            ]) {
              if (m[key] && m[key].isTexture) registerTexture(m[key]);
            }
          }
        });
      }
    }

    function applyRendererSettings() {
      const renderer = getRenderer();
      if (!renderer) return;
      const toneName = cfg.preserveUnlit ? 'none' : cfg.toneMapping;
      renderer.toneMapping = resolveToneMapping(toneName);
      renderer.toneMappingExposure = cfg.preserveUnlit ? 1.0 : cfg.exposure;
      if (!renderer.xr || !renderer.xr.isPresenting) {
        const dpr = typeof window !== 'undefined' && window.devicePixelRatio ? window.devicePixelRatio : 1;
        renderer.setPixelRatio(Math.min(dpr, currentPreset.maxPixelRatio));
      }
      const anyShadows = !cfg.preserveUnlit && currentPreset.shadows && shadowRigs.length > 0;
      const shadowModeChanged = lastShadowMapEnabled !== null && lastShadowMapEnabled !== anyShadows;
      lastShadowMapEnabled = anyShadows;
      renderer.shadowMap.enabled = anyShadows;
      if (anyShadows) {
        renderer.shadowMap.type = resolveShadowType(currentPreset.shadowType);
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = true;
        shadowDirty = true;
      } else {
        renderer.shadowMap.autoUpdate = false;
      }
      if (shadowModeChanged && sceneEl && sceneEl.object3D) {
        sceneEl.object3D.traverse(function (obj) {
          if (!obj || !obj.material) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (let i = 0; i < mats.length; i += 1) {
            const m = mats[i];
            if (
              m &&
              (m.isMeshStandardMaterial ||
                m.isMeshPhysicalMaterial ||
                m.isMeshPhongMaterial ||
                m.isMeshLambertMaterial ||
                m.isMeshToonMaterial)
            ) {
              m.needsUpdate = true;
            }
          }
        });
      }
    }

    function rebuildEnvironment() {
      const renderer = getRenderer();
      if (!renderer || !sceneEl || !sceneEl.object3D) return;
      const sceneObj = sceneEl.object3D;

      if (lightProbe) {
        const baseProbe = Number.isFinite(lightProbe.userData.awBaseIntensity)
          ? lightProbe.userData.awBaseIntensity
          : 0.65;
        lightProbe.intensity = currentPreset.pmrem ? baseProbe : baseProbe * 1.45;
      }

      if (!currentPreset.pmrem) {
        sceneObj.environment = null;
        if (envRT) {
          envRT.dispose();
          envRT = null;
        }
        return;
      }

      if (!envSpec && !envTexSpec) return;
      if (!pmremGen) {
        pmremGen = new THREE.PMREMGenerator(renderer);
        pmremGen.compileEquirectangularShader();
      }
      if (envRT) {
        envRT.dispose();
        envRT = null;
      }

      const prevXrEnabled = renderer.xr ? renderer.xr.enabled : false;
      if (renderer.xr) renderer.xr.enabled = false;
      try {
        if (envTexSpec) {
          const built = buildTextureEnvScene(envTexSpec.texture, envTexSpec.groundColor, envTexSpec.boost);
          envRT = pmremGen.fromScene(built.scene, 0.04);
          built.dispose();
          sceneObj.environment = envRT.texture;
          if ('environmentIntensity' in sceneObj) {
            sceneObj.environmentIntensity = Number.isFinite(envTexSpec.intensity)
              ? envTexSpec.intensity
              : cfg.envIntensity;
          }
        } else if (envSpec) {
          const built = buildProceduralEnvScene(envSpec);
          envRT = pmremGen.fromScene(built.scene, 0.035);
          built.dispose();
          sceneObj.environment = envRT.texture;
          if ('environmentIntensity' in sceneObj) {
            sceneObj.environmentIntensity = Number.isFinite(envSpec.intensity) ? envSpec.intensity : cfg.envIntensity;
          }
        }
      } finally {
        if (renderer.xr) renderer.xr.enabled = prevXrEnabled;
      }
    }

    function applyShadowRigTier(rig) {
      const wantShadows = !cfg.preserveUnlit && currentPreset.shadows && currentPreset.shadowMapSize > 0;
      const size = wantShadows ? Math.min(rig.maxMapSize, currentPreset.shadowMapSize) : 0;
      rig.light.castShadow = wantShadows && size > 0;
      if (wantShadows && size > 0) {
        if (rig.light.shadow.mapSize.x !== size || rig.light.shadow.mapSize.y !== size) {
          if (rig.light.shadow.map) {
            rig.light.shadow.map.dispose();
            rig.light.shadow.map = null;
          }
          rig.light.shadow.mapSize.set(size, size);
        }
        rig.light.shadow.radius = currentPreset.tier === 'ultra' ? rig.radius : Math.max(1.5, rig.radius * 0.75);
        rig.light.shadow.needsUpdate = true;
      } else if (rig.light.shadow && rig.light.shadow.map) {
        rig.light.shadow.map.dispose();
        rig.light.shadow.map = null;
      }
    }

    function applyPhysicalMaterialTier(mat) {
      const full = mat.userData.awPhysical;
      if (!full) return;
      const usePhys = currentPreset.physical;
      const useTrans = currentPreset.transmission;
      if ('clearcoat' in mat) mat.clearcoat = usePhys ? full.clearcoat || 0 : 0;
      if ('sheen' in mat) mat.sheen = usePhys ? full.sheen || 0 : 0;
      if ('iridescence' in mat) mat.iridescence = usePhys ? full.iridescence || 0 : 0;
      if ('anisotropy' in mat) mat.anisotropy = usePhys ? full.anisotropy || 0 : 0;
      if ('transmission' in mat) mat.transmission = usePhys && useTrans ? full.transmission || 0 : 0;
      mat.needsUpdate = true;
    }

    function applyParallaxEntryTier(entry) {
      const enabled = currentPreset.parallax && !parallaxSuspended;
      entry.uniforms.uAwPomScale.value = enabled ? entry.baseScale : 0.0;
      entry.uniforms.uAwPomSteps.value = enabled ? currentPreset.parallaxSteps : 0.0;
      entry.uniforms.uAwPomSelfShadow.value = enabled && currentPreset.parallaxSelfShadow ? entry.baseSelfShadow : 0.0;
    }

    function setParallaxSuspended(suspended) {
      const next = Boolean(suspended);
      if (next === parallaxSuspended) return;
      parallaxSuspended = next;
      for (let i = 0; i < parallaxEntries.length; i += 1) {
        const entry = parallaxEntries[i];
        const enabled = currentPreset.parallax && !parallaxSuspended;
        entry.uniforms.uAwPomScale.value = enabled ? entry.baseScale : 0.0;
      }
    }

    function invalidateShadows() {
      shadowDirty = true;
    }

    function scheduleShaderWarm() {
      if (disposed || warmScheduled) return;
      const renderer = getRenderer();
      if (!renderer || typeof renderer.compileAsync !== 'function') return;
      if (!renderer.extensions || !renderer.extensions.has('KHR_parallel_shader_compile')) return;
      if (!sceneEl || !sceneEl.object3D || !sceneEl.camera) return;
      warmScheduled = true;
      const runWarm = function () {
        warmScheduled = false;
        if (disposed) return;
        const r = getRenderer();
        if (!r || typeof r.compileAsync !== 'function' || !sceneEl || !sceneEl.object3D || !sceneEl.camera) return;
        if (r.xr && r.xr.isPresenting) return;
        try {
          const maybePromise = r.compileAsync(sceneEl.object3D, sceneEl.camera);
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(function () {});
          }
        } catch (_err) {}
        if (
          typeof window !== 'undefined' &&
          window.AWorldsAvatar &&
          window.AWorldsAvatar.mirrors &&
          typeof window.AWorldsAvatar.mirrors.compileForMirror === 'function'
        ) {
          window.AWorldsAvatar.mirrors.compileForMirror(sceneEl, sceneEl.object3D);
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(runWarm);
      } else {
        setTimeout(runWarm, 0);
      }
    }

    function applyVolumetricsTier() {
      for (let i = 0; i < volumetrics.length; i += 1) {
        const item = volumetrics[i];
        const obj = item.object;
        if (!obj) continue;
        if (!currentPreset.volumetrics) {
          obj.visible = false;
          continue;
        }
        obj.visible = true;
        const scale = currentPreset.volumetricOpacity;
        if (obj.material) {
          if (obj.material.uniforms && obj.material.uniforms.uScale) {
            obj.material.uniforms.uScale.value = scale;
          } else if (typeof obj.material.opacity === 'number') {
            obj.material.opacity = item.baseOpacity * scale;
          }
        }
      }
    }

    function applyParticlesTier() {
      for (let i = 0; i < particleEntries.length; i += 1) {
        const entry = particleEntries[i];
        const count = Math.max(0, Math.round(entry.fullCount * currentPreset.particleScale));
        if (entry.object && entry.object.isInstancedMesh) {
          entry.object.count = count;
        } else if (entry.object && entry.object.geometry) {
          entry.object.geometry.setDrawRange(0, count);
        }
      }
    }

    function refreshMirrors() {
      if (typeof window === 'undefined' || !window.AWorldsAvatar || !window.AWorldsAvatar.mirrors) return;
      const m = window.AWorldsAvatar.mirrors;
      if (typeof m.setBudget === 'function') {
        m.setBudget(sceneEl, {
          maxResolution: currentPreset.mirrorResolution,
          maxLiveTotal: currentPreset.maxLiveTotal,
          maxDistance: currentPreset.mirrorMaxDistance,
          focusOnly: currentPreset.tier === 'low',
          maxLiveStands: currentPreset.maxLiveStands,
          maxLiveMirrors: currentPreset.maxLiveMirrors
        });
      }
      if (typeof m.recaptureAll === 'function') {
        m.recaptureAll(sceneEl);
      }
    }

    function refreshSpringBones() {
      if (typeof window === 'undefined' || !window.AWorldsAvatar || !window.AWorldsAvatar.springBones) return;
      const sb = window.AWorldsAvatar.springBones;
      if (typeof sb.setBudget === 'function') {
        sb.setBudget(sceneEl, {
          enabled: currentPreset.springBones !== false,
          maxAvatars: currentPreset.springBoneMaxAvatars,
          maxJointsPerAvatar: currentPreset.springBoneMaxJoints,
          stepHz: currentPreset.springBoneStepHz,
          maxDistance: currentPreset.springBoneMaxDistance
        });
      }
    }

    function refreshMToon() {
      if (typeof window === 'undefined' || !window.AWorldsAvatar || !window.AWorldsAvatar.mtoon) return;
      const mt = window.AWorldsAvatar.mtoon;
      if (typeof mt.setBudget === 'function') {
        mt.setBudget(sceneEl, {
          outlinesEnabled: currentPreset.mtoonOutlines !== false,
          uvAnimEnabled: currentPreset.mtoonUvAnim !== false
        });
      }
    }

    function applyAll() {
      if (disposed) return;
      applyRendererSettings();
      rebuildEnvironment();
      for (let i = 0; i < shadowRigs.length; i += 1) applyShadowRigTier(shadowRigs[i]);
      for (let i = 0; i < physicalMaterials.length; i += 1) applyPhysicalMaterialTier(physicalMaterials[i]);
      for (let i = 0; i < parallaxEntries.length; i += 1) applyParallaxEntryTier(parallaxEntries[i]);
      for (const tex of trackedTextures) applyTextureAnisotropy(tex);
      applyVolumetricsTier();
      applyParticlesTier();
      refreshMirrors();
      refreshSpringBones();
      refreshMToon();
      shadowDirty = true;
      scheduleShaderWarm();
    }

    function setQuality(tier, opts) {
      const o = opts || {};
      if (o.clearQueryOverride) {
        queryOverrideActive = false;
      }
      if (o.fromClient && queryOverrideActive) {
        return currentPreset;
      }
      const next = normalizeTier(tier, currentQuality);
      if (next === currentQuality && !o.force) {
        return currentPreset;
      }
      currentQuality = next;
      currentPreset = PRESETS[next];
      applyAll();
      for (const fn of listeners) {
        try {
          fn(currentPreset, api);
        } catch (_err) {}
      }
      if (sceneEl && typeof sceneEl.emit === 'function') {
        sceneEl.emit('aw-graphics-change', { quality: currentQuality, preset: currentPreset });
      }
      return currentPreset;
    }

    function setEnvironment(spec) {
      envSpec = spec || null;
      envTexSpec = null;
      if (lightProbe && sceneEl && sceneEl.object3D) {
        sceneEl.object3D.remove(lightProbe);
        lightProbe = null;
      }
      if (spec && spec.probe !== false && sceneEl && sceneEl.object3D) {
        const probeIntensity = Number.isFinite(spec.probeIntensity) ? spec.probeIntensity : 0.6;
        lightProbe = createAnalyticalLightProbe(spec.zenith, spec.horizon, spec.nadir, probeIntensity);
        if (lightProbe) {
          lightProbe.userData.awBaseIntensity = probeIntensity;
          sceneEl.object3D.add(lightProbe);
        }
      }
      rebuildEnvironment();
      refreshMirrors();
    }

    function setEnvironmentFromTexture(texture, opts) {
      if (!texture) return;
      const o = opts || {};
      envSpec = null;
      envTexSpec = {
        texture,
        groundColor: o.groundColor || '#1e3528',
        boost: Number.isFinite(o.boost) ? o.boost : 1.0,
        intensity: Number.isFinite(o.intensity) ? o.intensity : cfg.envIntensity
      };
      if (lightProbe && sceneEl && sceneEl.object3D) {
        sceneEl.object3D.remove(lightProbe);
        lightProbe = null;
      }
      if (o.probe !== false && sceneEl && sceneEl.object3D) {
        const probeIntensity = Number.isFinite(o.probeIntensity) ? o.probeIntensity : 0.45;
        lightProbe = createAnalyticalLightProbe(
          o.zenith || '#3d5885',
          o.horizon || '#52708f',
          o.nadir || '#253c2e',
          probeIntensity
        );
        if (lightProbe) {
          lightProbe.userData.awBaseIntensity = probeIntensity;
          sceneEl.object3D.add(lightProbe);
        }
      }
      rebuildEnvironment();
      refreshMirrors();
    }

    function createShadowRig(spec) {
      const s = spec || {};
      const dir = new THREE.Vector3(
        s.direction ? s.direction[0] : -14,
        s.direction ? s.direction[1] : 18,
        s.direction ? s.direction[2] : 10
      );
      const dist = Number.isFinite(s.distance) ? s.distance : Math.max(22, dir.length());
      dir.normalize();

      const light = new THREE.DirectionalLight(s.color || '#ffe2bd', Number.isFinite(s.intensity) ? s.intensity : 1.6);
      const halfSize = Number.isFinite(s.halfSize) ? s.halfSize : 15;
      const halfW = Number.isFinite(s.halfWidth) ? s.halfWidth : halfSize;
      const halfH = Number.isFinite(s.halfHeight) ? s.halfHeight : halfSize;

      light.shadow.camera.left = -halfW;
      light.shadow.camera.right = halfW;
      light.shadow.camera.top = halfH;
      light.shadow.camera.bottom = -halfH;
      light.shadow.camera.near = Number.isFinite(s.near) ? s.near : 1.0;
      light.shadow.camera.far = Number.isFinite(s.far) ? s.far : dist * 2 + 24;
      light.shadow.bias = Number.isFinite(s.bias) ? s.bias : -0.00035;
      light.shadow.normalBias = Number.isFinite(s.normalBias) ? s.normalBias : 0.025;

      const anchor = new THREE.Vector3(
        s.anchor ? s.anchor[0] : 0,
        s.anchor ? s.anchor[1] : 0,
        s.anchor ? s.anchor[2] : 0
      );
      light.target.position.copy(anchor);
      light.position.copy(anchor).addScaledVector(dir, dist);

      if (sceneEl && sceneEl.object3D) {
        sceneEl.object3D.add(light);
        sceneEl.object3D.add(light.target);
      }

      const rig = {
        light,
        dir,
        dist,
        halfW,
        halfH,
        anchorY: anchor.y,
        maxMapSize: Number.isFinite(s.maxMapSize) ? s.maxMapSize : 4096,
        radius: Number.isFinite(s.radius) ? s.radius : 2.6,
        followTarget: s.followTarget || null,
        followSelector: typeof s.followTarget === 'string' ? s.followTarget : null
      };
      shadowRigs.push(rig);
      applyRendererSettings();
      applyShadowRigTier(rig);
      return rig;
    }

    function createMaterial(spec) {
      const s = {};
      if (spec) {
        for (const key of Object.keys(spec)) {
          if (spec[key] !== undefined) s[key] = spec[key];
        }
      }
      const parallax = s.parallax || null;
      delete s.parallax;
      const detail = s.detail || null;
      delete s.detail;

      const fullPhysical = {
        clearcoat: Number.isFinite(s.clearcoat) ? s.clearcoat : 0,
        sheen: Number.isFinite(s.sheen) ? s.sheen : 0,
        iridescence: Number.isFinite(s.iridescence) ? s.iridescence : 0,
        anisotropy: Number.isFinite(s.anisotropy) ? s.anisotropy : 0,
        transmission: Number.isFinite(s.transmission) ? s.transmission : 0
      };

      const mat = new THREE.MeshPhysicalMaterial(s);
      mat.userData.awPhysical = fullPhysical;
      physicalMaterials.push(mat);
      applyPhysicalMaterialTier(mat);

      for (const key of [
        'map',
        'normalMap',
        'roughnessMap',
        'metalnessMap',
        'bumpMap',
        'aoMap',
        'emissiveMap',
        'clearcoatNormalMap',
        'clearcoatRoughnessMap'
      ]) {
        if (mat[key] && mat[key].isTexture) registerTexture(mat[key]);
      }

      if (detail && (detail.map || detail.normalMap)) {
        if (detail.map && detail.map.isTexture) registerTexture(detail.map);
        if (detail.normalMap && detail.normalMap.isTexture) registerTexture(detail.normalMap);
        attachDetailToMaterial(mat, detail);
      }
      if (parallax && parallax.heightMap) {
        registerTexture(parallax.heightMap);
        attachParallaxToMaterial(mat, parallax, api);
      }
      return mat;
    }

    function registerVolumetric(object, baseOpacity) {
      if (!object) return object;
      const op = Number.isFinite(baseOpacity)
        ? baseOpacity
        : object.material && object.material.userData && Number.isFinite(object.material.userData.awBaseOpacity)
          ? object.material.userData.awBaseOpacity
          : object.material && typeof object.material.opacity === 'number'
            ? object.material.opacity
            : 1;
      volumetrics.push({ object, baseOpacity: op });
      applyVolumetricsTier();
      return object;
    }

    function registerDynamicShadowCaster(target) {
      if (!target) return target;
      if (Array.isArray(target)) {
        for (let i = 0; i < target.length; i += 1) registerDynamicShadowCaster(target[i]);
        return target;
      }
      const obj = target.object3D ? target.object3D : target;
      if (!obj || typeof obj.updateWorldMatrix !== 'function') return target;
      for (let i = 0; i < dynamicShadowCasters.length; i += 1) {
        if (dynamicShadowCasters[i].object === obj) return target;
      }
      dynamicShadowCasters.push({
        object: obj,
        elements: new Float32Array(16),
        initialized: false,
        instanceVersion: -1
      });
      shadowDirty = true;
      return target;
    }

    function unregisterDynamicShadowCaster(target) {
      if (!target) return;
      if (Array.isArray(target)) {
        for (let i = 0; i < target.length; i += 1) unregisterDynamicShadowCaster(target[i]);
        return;
      }
      const obj = target.object3D ? target.object3D : target;
      if (!obj) return;
      for (let i = dynamicShadowCasters.length - 1; i >= 0; i -= 1) {
        if (dynamicShadowCasters[i].object === obj) {
          dynamicShadowCasters.splice(i, 1);
          shadowDirty = true;
        }
      }
    }

    function registerParticles(object, fullCount) {
      if (!object) return object;
      const count = Number.isFinite(fullCount)
        ? fullCount
        : object.isInstancedMesh
          ? object.count
          : object.geometry && object.geometry.attributes && object.geometry.attributes.position
            ? object.geometry.attributes.position.count
            : 0;
      particleEntries.push({ object, fullCount: count });
      applyParticlesTier();
      return object;
    }

    function tick(timeMs) {
      const now = Number.isFinite(timeMs) ? timeMs : 0;
      const sec = now * 0.001;
      for (let i = 0; i < animatedTimes.length; i += 1) {
        animatedTimes[i].value = sec;
      }
      let anyCastShadow = false;
      for (let i = 0; i < shadowRigs.length; i += 1) {
        const rig = shadowRigs[i];
        if (!rig.light.castShadow) continue;
        anyCastShadow = true;
        let targetObj = rig.followTarget;
        if (rig.followSelector) {
          if (!rig._cachedFollowEl || !rig._cachedFollowEl.isConnected) {
            rig._cachedFollowEl = sceneEl && sceneEl.querySelector(rig.followSelector);
          }
          targetObj = rig._cachedFollowEl ? rig._cachedFollowEl.object3D : null;
        } else if (targetObj && targetObj.object3D) {
          targetObj = targetObj.object3D;
        }
        if (!targetObj || typeof targetObj.getWorldPosition !== 'function') continue;

        targetObj.getWorldPosition(tmpPos);
        tmpPos.y = rig.anchorY;

        const prevX = rig.light.target.position.x;
        const prevY = rig.light.target.position.y;
        const prevZ = rig.light.target.position.z;

        rig.light.target.position.copy(tmpPos);
        rig.light.position.copy(tmpPos).addScaledVector(rig.dir, rig.dist);
        rig.light.updateMatrixWorld(true);
        rig.light.target.updateMatrixWorld(true);
        rig.light.shadow.camera.updateMatrixWorld(true);

        const mapSize = Math.max(1, rig.light.shadow.mapSize.x);
        const texelX = (rig.halfW * 2) / mapSize;
        const texelY = (rig.halfH * 2) / mapSize;
        tmpLightSpace.copy(tmpPos).applyMatrix4(rig.light.shadow.camera.matrixWorldInverse);
        tmpLightSpace.x = Math.round(tmpLightSpace.x / texelX) * texelX;
        tmpLightSpace.y = Math.round(tmpLightSpace.y / texelY) * texelY;
        tmpInvLight.copy(rig.light.shadow.camera.matrixWorld);
        tmpPos.copy(tmpLightSpace).applyMatrix4(tmpInvLight);

        rig.light.target.position.copy(tmpPos);
        rig.light.position.copy(tmpPos).addScaledVector(rig.dir, rig.dist);
        if (
          Math.abs(tmpPos.x - prevX) > 1e-4 ||
          Math.abs(tmpPos.y - prevY) > 1e-4 ||
          Math.abs(tmpPos.z - prevZ) > 1e-4
        ) {
          shadowDirty = true;
        }
      }
      if (anyCastShadow && !cfg.preserveUnlit && currentPreset.shadows) {
        const renderer = getRenderer();
        if (renderer && renderer.shadowMap && renderer.shadowMap.enabled) {
          if (sceneEl && now - lastAvatarScanMs >= 1000) {
            lastAvatarScanMs = now;
            trackedAvatars = Array.from(sceneEl.querySelectorAll('[aw-avatar]'));
          }
          for (let i = 0; i < trackedAvatars.length; i += 1) {
            const el = trackedAvatars[i];
            if (!el || !el.isConnected || !el.object3D || !el.object3D.visible) continue;
            el.object3D.getWorldPosition(tmpShadowPos);
            let prev = trackedAvatarPositions.get(el);
            if (!prev) {
              prev = tmpShadowPos.clone();
              trackedAvatarPositions.set(el, prev);
              shadowDirty = true;
            } else if (prev.distanceToSquared(tmpShadowPos) > 1e-4) {
              prev.copy(tmpShadowPos);
              shadowDirty = true;
            }
          }
          for (let i = 0; i < dynamicShadowCasters.length; i += 1) {
            const entry = dynamicShadowCasters[i];
            const obj = entry.object;
            if (!obj || !obj.visible) continue;
            if (obj.isInstancedMesh && obj.instanceMatrix) {
              const ver = obj.instanceMatrix.version;
              if (!entry.initialized || entry.instanceVersion !== ver) {
                entry.instanceVersion = ver;
                shadowDirty = true;
              }
            }
            obj.updateWorldMatrix(true, false);
            const cur = obj.matrixWorld.elements;
            if (!entry.initialized) {
              entry.elements.set(cur);
              entry.initialized = true;
              shadowDirty = true;
            } else {
              let changed = false;
              for (let m = 0; m < 16; m += 1) {
                if (Math.abs(cur[m] - entry.elements[m]) > 1e-4) {
                  changed = true;
                  break;
                }
              }
              if (changed) {
                entry.elements.set(cur);
                shadowDirty = true;
              }
            }
          }
          const minInterval = currentPreset.shadowMapSize >= 4096 ? 40 : 25;
          if (shadowDirty && now - lastShadowRefreshMs >= minInterval) {
            renderer.shadowMap.needsUpdate = true;
            shadowDirty = false;
            lastShadowRefreshMs = now;
          }
        }
      }
    }

    function onClientChange(e) {
      if (disposed || !e || !e.detail) return;
      const selPref =
        e.detail.selection && e.detail.selection.preferences && e.detail.selection.preferences.graphicsQuality;
      const legacyPref = e.detail.preferences && e.detail.preferences.graphicsQuality;
      const explicit = selPref || legacyPref;
      if (explicit && TIERS.includes(String(explicit).trim().toLowerCase())) {
        setQuality(String(explicit).trim().toLowerCase(), { fromClient: true });
        return;
      }
      const cleanCfg = typeof cfg.quality === 'string' ? cfg.quality.trim().toLowerCase() : 'auto';
      if (
        !TIERS.includes(cleanCfg) &&
        e.detail.graphicsQuality &&
        TIERS.includes(String(e.detail.graphicsQuality).trim().toLowerCase())
      ) {
        setQuality(String(e.detail.graphicsQuality).trim().toLowerCase(), { fromClient: true });
      }
    }

    function onShadowInvalidatingEvent() {
      if (!disposed) {
        shadowDirty = true;
        lastAvatarScanMs = -Infinity;
      }
    }

    function onPortalModelLoaded(evt) {
      if (disposed || !evt || !evt.detail) return;
      const obj = evt.detail.object3D;
      if (!obj) return;
      if (!obj.userData) obj.userData = {};
      if (!obj.userData.awPortalGraphicsApplied) {
        obj.userData.awPortalGraphicsApplied = true;
        applyShadowFlags(obj, { cast: true, receive: true, skipBasic: true });
        registerAnisotropy(obj);
      }
      invalidateShadows();
    }

    function dispose() {
      disposed = true;
      if (sceneEl && typeof sceneEl.removeEventListener === 'function') {
        sceneEl.removeEventListener('aw-client-change', onClientChange);
        sceneEl.removeEventListener('aw-avatar-loaded', onShadowInvalidatingEvent);
        sceneEl.removeEventListener('aw-portal-placed', onShadowInvalidatingEvent);
        sceneEl.removeEventListener('aw-portal-dismissed', onShadowInvalidatingEvent);
        sceneEl.removeEventListener('aw-portal-model-loaded', onPortalModelLoaded);
      }
      if (envRT) {
        envRT.dispose();
        envRT = null;
      }
      if (pmremGen) {
        pmremGen.dispose();
        pmremGen = null;
      }
      if (lightProbe && sceneEl && sceneEl.object3D) {
        sceneEl.object3D.remove(lightProbe);
        lightProbe = null;
      }
      for (let i = 0; i < shadowRigs.length; i += 1) {
        const rig = shadowRigs[i];
        if (rig.light.shadow && rig.light.shadow.map) rig.light.shadow.map.dispose();
        if (sceneEl && sceneEl.object3D) {
          sceneEl.object3D.remove(rig.light);
          sceneEl.object3D.remove(rig.light.target);
        }
      }
      shadowRigs.length = 0;
      dynamicShadowCasters.length = 0;
      listeners.clear();
    }

    const api = {
      getQuality() {
        return currentQuality;
      },
      getPreset() {
        return currentPreset;
      },
      hasQueryOverride() {
        return queryOverrideActive;
      },
      clearQueryOverride() {
        queryOverrideActive = false;
      },
      setQuality,
      onChange(fn) {
        if (typeof fn !== 'function') return function () {};
        listeners.add(fn);
        fn(currentPreset, api);
        return function () {
          listeners.delete(fn);
        };
      },
      setEnvironment,
      setEnvironmentFromTexture,
      createShadowRig,
      createMaterial,
      applyParallax(material, opts) {
        if (opts && opts.heightMap) registerTexture(opts.heightMap);
        return attachParallaxToMaterial(material, opts, api);
      },
      createWaterMaterial(opts) {
        return createWaterMaterial(api, opts);
      },
      registerAnisotropy,
      registerTexture,
      registerVolumetric,
      registerParticles,
      registerDynamicShadowCaster,
      unregisterDynamicShadowCaster,
      applyShadowFlags,
      refreshMirrors,
      setParallaxSuspended,
      invalidateShadows,
      warmShaders: scheduleShaderWarm,
      applyAll,
      tick,
      dispose,
      _registerParallaxEntry(entry) {
        parallaxEntries.push(entry);
        applyParallaxEntryTier(entry);
      },
      _registerAnimatedUniform(u) {
        animatedTimes.push(u);
      }
    };

    if (sceneEl && typeof sceneEl.addEventListener === 'function') {
      sceneEl.addEventListener('aw-client-change', onClientChange);
      sceneEl.addEventListener('aw-avatar-loaded', onShadowInvalidatingEvent);
      sceneEl.addEventListener('aw-portal-placed', onShadowInvalidatingEvent);
      sceneEl.addEventListener('aw-portal-dismissed', onShadowInvalidatingEvent);
      sceneEl.addEventListener('aw-portal-model-loaded', onPortalModelLoaded);
    }

    return api;
  }

  const sceneControllers = new WeakMap();

  function getController(sceneEl) {
    const sc = sceneEl || (typeof document !== 'undefined' ? document.querySelector('a-scene') : null);
    if (!sc) return null;
    if (sc.components && sc.components['aw-graphics'] && sc.components['aw-graphics'].controller) {
      return sc.components['aw-graphics'].controller;
    }
    return sceneControllers.get(sc) || null;
  }

  function attach(sceneEl, options) {
    const sc = sceneEl || (typeof document !== 'undefined' ? document.querySelector('a-scene') : null);
    if (!sc) return null;
    const existing = getController(sc);
    if (existing) return existing;
    const ctrl = createController(sc, options);
    sceneControllers.set(sc, ctrl);
    if (sc.hasLoaded) ctrl.applyAll();
    else {
      sc.addEventListener(
        'loaded',
        function () {
          ctrl.applyAll();
        },
        { once: true }
      );
    }
    return ctrl;
  }

  if (AFRAME && !AFRAME.components['aw-graphics']) {
    AFRAME.registerComponent('aw-graphics', {
      schema: {
        quality: { type: 'string', default: 'auto' },
        toneMapping: { type: 'string', default: 'agx' },
        exposure: { type: 'number', default: 1.0 },
        preserveUnlit: { type: 'boolean', default: false },
        envIntensity: { type: 'number', default: 1.0 }
      },
      init() {
        this.controller = createController(this.el, {
          quality: this.data.quality,
          toneMapping: this.data.toneMapping,
          exposure: this.data.exposure,
          preserveUnlit: this.data.preserveUnlit,
          envIntensity: this.data.envIntensity
        });
        sceneControllers.set(this.el, this.controller);
        const apply = () => {
          if (this.controller) this.controller.applyAll();
        };
        if (this.el.renderStarted) apply();
        else this.el.addEventListener('renderstart', apply, { once: true });
        if (this.el.hasLoaded) apply();
        else this.el.addEventListener('loaded', apply, { once: true });
      },
      update(oldData) {
        if (!this.controller) return;
        if (oldData && oldData.quality !== undefined && oldData.quality !== this.data.quality) {
          const clean = typeof this.data.quality === 'string' ? this.data.quality.trim().toLowerCase() : 'auto';
          if (TIERS.includes(clean)) {
            this.controller.setQuality(clean);
          } else {
            this.controller.setQuality(resolveInitialQuality('auto', this.el));
          }
        }
      },
      tick(time) {
        if (this.controller) this.controller.tick(time);
      },
      remove() {
        if (this.controller) {
          this.controller.dispose();
          this.controller = null;
        }
      },
      getQuality() {
        return this.controller ? this.controller.getQuality() : resolveInitialQuality('auto', this.el);
      },
      getPreset() {
        return this.controller ? this.controller.getPreset() : PRESETS[resolveInitialQuality('auto', this.el)];
      },
      setQuality(tier, opts) {
        return this.controller ? this.controller.setQuality(tier, opts) : PRESETS[normalizeTier(tier, 'high')];
      }
    });
  }

  return {
    TIERS,
    PRESETS,
    normalizeTier,
    classifyHardwareTier,
    detectRecommendedQuality,
    resolveInitialQuality,
    attach,
    getController,
    getQuality(sceneEl) {
      const c = getController(sceneEl);
      return c ? c.getQuality() : resolveInitialQuality('auto', sceneEl);
    },
    setQuality(sceneEl, tier, opts) {
      const c = getController(sceneEl);
      return c ? c.setQuality(tier, opts) : PRESETS[normalizeTier(tier, 'high')];
    },
    createNormalMapFromCanvas,
    createContactShadowTexture,
    createContactShadowBatch,
    createInstanceBatcher,
    createVolumetricBeamMaterial,
    createAnalyticalLightProbe,
    createWaterMaterial,
    applyShadowFlags
  };
});
