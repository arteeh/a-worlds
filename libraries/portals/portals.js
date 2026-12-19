(function () {
  'use strict';

  if (typeof AFRAME === 'undefined') {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[aw-portals] AFRAME global not found; skipping registration.');
    }
    return;
  }

  if (AFRAME.components && AFRAME.components['aw-portals']) {
    return;
  }

  const THREE = AFRAME.THREE;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const MAX_URL_LENGTH = 2048;
  const MAX_TITLE_LENGTH = 48;
  const MAX_SUBTITLE_LENGTH = 64;
  const MAX_NAME_LENGTH = 48;
  const VR_PROBE_TIMEOUT_MS = 6000;
  const VR_PROBE_UNKNOWN_TTL_MS = 300000;
  const VR_PROBE_CACHE_LIMIT = 48;
  const NON_VR_WARNING_TEXT =
    "This is a regular website, not a VR site. Entering will leave VR and you won't have access to the menu until you visit a VR site again.";
  const UNKNOWN_VR_WARNING_TEXT =
    "This site may not support VR. Entering may leave VR and you won't have access to the menu until you visit a VR site again.";
  let EMPTY_PREVIEW_TEXTURE = null;
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const WHITESPACE_RE = /\s/;
  const LOOPBACK_HOSTS = {
    localhost: true,
    '127.0.0.1': true,
    '[::1]': true,
    '::1': true
  };
  const RETURN_STORAGE_KEY = 'aw-portals:last-nav';
  const STYLE_ID = 'aw-portals-styles';

  const PORTAL_WIDTH = 1.85;
  const PORTAL_HEIGHT = 2.5;
  const PORTAL_RX = PORTAL_WIDTH * 0.5;
  const PORTAL_RY = PORTAL_HEIGHT * 0.5;
  const PORTAL_GROUND_CLEARANCE = 0.08;
  const PORTAL_CENTER_Y = PORTAL_RY + PORTAL_GROUND_CLEARANCE;
  const PORTAL_NAMEPLATE_Y = 2.84;
  const PORTAL_NAMEPLATE_SELECTED_Y = 3.06;
  const PORTAL_ACTION_BAR_Y = 2.8;
  const PORTAL_GLB_PATH = '/portal.glb';
  const PORTAL_GLB_TIMEOUT_MS = 8000;
  const PORTAL_GLB_MISSING_TTL_MS = 300000;
  const PORTAL_GLB_CACHE_LIMIT = 24;
  const PORTAL_PARTICLE_COUNT = 96;

  const COLOR_VALID = '#5ef5cf';
  const COLOR_SHARED = '#63b3ff';
  const COLOR_INVALID = '#ff485e';
  const MAX_OWNER_LABEL_LENGTH = 32;
  const MAX_REMOTE_COORD = 10000;
  const MAX_TERRAIN_DELTA = 2.5;

  const PORTAL_PALETTES = [
    { name: 'cyan-indigo', primary: '#00f0ff', secondary: '#5548ff', core: '#e4ffff' },
    { name: 'emerald-aqua', primary: '#12f7a8', secondary: '#00b4f0', core: '#e2fff4' },
    { name: 'magenta-violet', primary: '#ff3fd5', secondary: '#7b30ff', core: '#ffe0f8' },
    { name: 'solar-coral', primary: '#ff9d2e', secondary: '#ff2e68', core: '#fff3d6' },
    { name: 'starlight-ice', primary: '#9f63ff', secondary: '#3be0ff', core: '#f0e6ff' },
    { name: 'rose-gold', primary: '#ff5288', secondary: '#ffc04d', core: '#ffe6ef' },
    { name: 'cobalt-teal', primary: '#2e90ff', secondary: '#14f5cc', core: '#dff5ff' },
    { name: 'aurora-jade', primary: '#7dff40', secondary: '#00cfa3', core: '#eeffdf' },
    { name: 'orchid-prism', primary: '#e34aff', secondary: '#00dcff', core: '#fae4ff' },
    { name: 'amber-amethyst', primary: '#ffc63e', secondary: '#b342ff', core: '#fff6db' }
  ];

  const REASON_MESSAGES = {
    ok: '',
    'invalid-point': 'Aim at clear ground.',
    'invalid-terrain': 'Not on valid terrain.',
    'aim-ground': 'Aim toward the ground.',
    'too-close': 'Too close \u2014 step back.',
    'too-far': 'Too far \u2014 aim closer.',
    'out-of-bounds': 'Outside site bounds.',
    'spawn-point': 'Too close to spawn.',
    person: 'Too close to a person.',
    'portal-overlap': 'Too close to another portal.',
    'max-remote-portals': 'Maximum remote portals reached.'
  };

  const PORTAL_COMMON_VERT = [
    'varying vec2 vUv;',
    'varying vec3 vViewLocal;',
    'void main() {',
    '  vUv = uv;',
    '  vec4 worldPos = modelMatrix * vec4(position, 1.0);',
    '  vec3 toCam = cameraPosition - worldPos.xyz;',
    '  vec3 axisX = normalize(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));',
    '  vec3 axisY = normalize(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));',
    '  vec3 axisZ = normalize(vec3(modelMatrix[2][0], modelMatrix[2][1], modelMatrix[2][2]));',
    '  vViewLocal = vec3(dot(toCam, axisX), dot(toCam, axisY), dot(toCam, axisZ));',
    '  gl_Position = projectionMatrix * viewMatrix * worldPos;',
    '}'
  ].join('\n');

  const PORTAL_INTERIOR_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform vec3 uColorCore;',
    'uniform float uHover;',
    'uniform float uSelected;',
    'uniform float uOpacity;',
    'uniform float uSeed;',
    'uniform sampler2D uPreviewMap;',
    'uniform float uHasPreview;',
    'uniform float uPreviewAspect;',
    'uniform float uPortalAspect;',
    'varying vec2 vUv;',
    'varying vec3 vViewLocal;',
    'float hash21(vec2 p) {',
    '  p = fract(p * vec2(123.34, 456.21));',
    '  p += dot(p, p + 45.32);',
    '  return fract(p.x * p.y);',
    '}',
    'float vnoise(vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  float a = hash21(i);',
    '  float b = hash21(i + vec2(1.0, 0.0));',
    '  float c = hash21(i + vec2(0.0, 1.0));',
    '  float d = hash21(i + vec2(1.0, 1.0));',
    '  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
    '}',
    'float fbm(vec2 p) {',
    '  float v = 0.0;',
    '  float amp = 0.5;',
    '  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);',
    '  for (int i = 0; i < 4; i++) {',
    '    v += amp * vnoise(p);',
    '    p = rot * p * 2.04 + vec2(1.7, 9.2);',
    '    amp *= 0.5;',
    '  }',
    '  return v;',
    '}',
    'vec2 rotate2(vec2 v, float a) {',
    '  float c = cos(a);',
    '  float s = sin(a);',
    '  return vec2(v.x * c - v.y * s, v.x * s + v.y * c);',
    '}',
    'void main() {',
    '  vec2 p = vUv * 2.0 - 1.0;',
    '  float r = length(p);',
    '  if (r > 1.0) discard;',
    '  float edgeMask = 1.0 - smoothstep(0.945, 1.0, r);',
    '  vec3 vd = normalize(vViewLocal + vec3(0.0, 0.0, 0.0001));',
    '  vec2 parallax = clamp(vd.xy / max(abs(vd.z), 0.35), -1.0, 1.0) * 0.14;',
    '  vec2 q = p + parallax * (1.0 - r * r);',
    '  float qr = length(q);',
    '  float t = uTime * (0.58 + uHover * 0.22 + uSelected * 0.12) + uSeed * 19.37;',
    '  float twist1 = (1.0 - smoothstep(0.0, 1.15, qr)) * 2.8 - t * 0.62;',
    '  vec2 sw1 = rotate2(q, twist1) * 2.35 + vec2(t * 0.14, -t * 0.11);',
    '  float n1 = fbm(sw1);',
    '  vec2 warp = vec2(n1 - 0.5, fbm(sw1 + vec2(3.1, 1.9)) - 0.5);',
    '  float twist2 = (1.0 - smoothstep(0.0, 1.1, qr)) * 4.2 + t * 0.36;',
    '  vec2 sw2 = rotate2(q + parallax * 0.35, twist2) * 3.1 + warp * 2.15;',
    '  float n2 = fbm(sw2);',
    '  float ang = atan(q.y, q.x);',
    '  float centerSmooth = smoothstep(0.04, 0.34, qr);',
    '  float spiralWave = sin(ang * 3.0 + (1.0 - qr) * 6.8 - t * 2.1 + n1 * 4.2);',
    '  float caustic = pow(0.5 + 0.5 * spiralWave, 3.0) * centerSmooth;',
    '  float ripple = 0.5 + 0.5 * sin(qr * 13.0 - t * 2.4 + n2 * 3.2);',
    '  vec3 deepBase = mix(uColorB, uColorA, 0.3) * 0.11 + vec3(0.018, 0.022, 0.052);',
    '  vec3 nebula = mix(uColorB, uColorA, smoothstep(0.20, 0.80, n1 * 0.60 + n2 * 0.40));',
    '  vec3 col = mix(deepBase, nebula * 0.80, smoothstep(0.16, 0.84, n2 * 0.72 + 0.28 * ripple));',
    '  col += mix(uColorA, uColorCore, 0.48) * caustic * (0.44 + 0.24 * smoothstep(0.2, 0.9, qr));',
    '  float coreWell = exp(-qr * qr * 4.6) * (0.36 + 0.12 * sin(t * 2.0 + n1 * 3.0));',
    '  col += mix(uColorB, uColorCore, 0.58) * coreWell;',
    '  vec2 starGrid = rotate2(p + parallax * 1.6, -t * 0.08) * 13.5 + vec2(uSeed * 7.0, 3.0);',
    '  vec2 starCell = floor(starGrid);',
    '  vec2 starF = fract(starGrid) - 0.5;',
    '  float starRand = hash21(starCell + vec2(uSeed * 19.0, 7.0));',
    '  float star = step(0.86, starRand) * exp(-dot(starF, starF) * 44.0) * (0.55 + 0.45 * sin(t * 4.2 + starRand * 30.0));',
    '  col += uColorCore * star * 0.85 * (1.0 - smoothstep(0.66, 0.98, r));',
    '  float innerRim = smoothstep(0.62, 0.98, r);',
    '  float innerPulse = 0.86 + 0.14 * sin(ang * 4.0 - t * 2.5);',
    '  col += mix(uColorA, uColorCore, 0.35) * innerRim * innerRim * 0.76 * innerPulse;',
    '  col *= 1.0 + uHover * 0.18 + uSelected * 0.14;',
    '  float alpha = edgeMask * mix(0.88, 0.98, innerRim) * uOpacity;',
    '  if (uHasPreview > 0.001) {',
    '    float pAng = atan(p.y, p.x);',
    '    float pEdge = smoothstep(0.76, 1.0, r);',
    '    float pEdge2 = pEdge * pEdge;',
    '    float pSwirl = pAng + pEdge2 * (0.28 + 0.10 * sin(uTime * 0.85 + pAng * 2.0));',
    '    vec2 pq = vec2(cos(pSwirl), sin(pSwirl)) * r * 0.5 + 0.5;',
    '    if (!gl_FrontFacing) {',
    '      pq.x = 1.0 - pq.x;',
    '    }',
    '    float k = uPortalAspect / max(uPreviewAspect, 0.01);',
    '    if (k < 1.0) {',
    '      pq.x = (pq.x - 0.5) * k + 0.5;',
    '    } else {',
    '      pq.y = (pq.y - 0.5) / k + 0.5;',
    '    }',
    '    vec2 pShift = clamp(vd.xy / max(abs(vd.z), 0.35), -1.0, 1.0) * 0.025 * (1.0 - pEdge * 0.6);',
    '    if (!gl_FrontFacing) {',
    '      pShift.x = -pShift.x;',
    '    }',
    '    pq = clamp(pq - pShift, vec2(0.002), vec2(0.998));',
    '    vec3 img = texture2D(uPreviewMap, pq).rgb;',
    '    float streak = pow(0.5 + 0.5 * sin(pAng * 7.0 - uTime * 2.2 + r * 14.0), 5.0) * pEdge2;',
    '    vec3 rimGlowCol = mix(uColorA, uColorB, 0.35);',
    '    vec3 pCol = mix(img, mix(img, rimGlowCol, 0.45), pEdge2 * 0.48);',
    '    pCol += mix(uColorA, uColorCore, 0.42) * streak * 0.45;',
    '    pCol += mix(uColorA, uColorCore, 0.45) * smoothstep(0.88, 1.0, r) * (0.78 + uSelected * 0.25);',
    '    pCol += uColorA * (uSelected * 0.08);',
    '    col = mix(col, pCol, uHasPreview);',
    '    alpha = mix(alpha, edgeMask * mix(0.99, 1.0, pEdge) * uOpacity, uHasPreview);',
    '  }',
    '  gl_FragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  const PORTAL_RIM_VERT = [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}'
  ].join('\n');

  const PORTAL_RIM_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform vec3 uColorCore;',
    'uniform float uHover;',
    'uniform float uSelected;',
    'uniform float uOpacity;',
    'uniform float uSeed;',
    'uniform vec2 uPlaneSize;',
    'uniform vec2 uRadii;',
    'uniform float uGroundClearance;',
    'varying vec2 vUv;',
    'void main() {',
    '  vec2 pos = (vUv - 0.5) * uPlaneSize;',
    '  vec2 norm = pos / uRadii;',
    '  float r = length(norm);',
    '  vec2 grad = pos / (uRadii * uRadii);',
    '  float safeGrad = max(length(grad), 0.55);',
    '  float signedDist = (r - 1.0) / safeGrad;',
    '  float dist = abs(signedDist);',
    '  float ang = atan(norm.y, norm.x);',
    '  float t = uTime + uSeed * 6.2831;',
    '  float wave1 = 0.5 + 0.5 * sin(ang * 3.0 - t * 2.3);',
    '  float wave2 = 0.5 + 0.5 * sin(ang * 5.0 + t * 3.2 + 1.3);',
    '  float shimmer = 0.90 + 0.10 * sin(ang * 11.0 - t * 5.8);',
    '  float boost = 1.0 + uHover * 0.24 + uSelected * 0.16;',
    '  float coreWidth = (0.015 + 0.006 * wave1 + 0.004 * uHover + 0.003 * uSelected);',
    '  float core = exp(-pow(dist / coreWidth, 2.0)) * (0.94 + 0.28 * wave2);',
    '  float off1 = 0.023 * sin(ang * 4.0 - t * 2.5) + 0.011 * cos(ang * 7.0 + t * 1.9);',
    '  float strand1 = exp(-pow(abs(signedDist - off1) / 0.012, 2.0)) * (0.72 + 0.28 * wave1);',
    '  float off2 = -0.020 * sin(ang * 3.0 + t * 2.1 + 0.8);',
    '  float strand2 = exp(-pow(abs(signedDist - off2) / 0.010, 2.0)) * 0.52;',
    '  float outerBias = mix(0.55, 1.0, smoothstep(-0.04, 0.04, signedDist));',
    '  float halo = (exp(-dist / 0.068) * 0.50 + exp(-dist / 0.175) * 0.19) * outerBias * (0.9 + 0.1 * sin(t * 2.0));',
    '  float edgeFadeX = smoothstep(0.0, 0.12, vUv.x) * smoothstep(0.0, 0.12, 1.0 - vUv.x);',
    '  float edgeFadeY = smoothstep(0.0, 0.10, vUv.y) * smoothstep(0.0, 0.10, 1.0 - vUv.y);',
    '  float groundFade = smoothstep(-uRadii.y - uGroundClearance, -uRadii.y - 0.01, pos.y);',
    '  float env = edgeFadeX * edgeFadeY * groundFade * shimmer * boost * uOpacity;',
    '  vec3 rimCol = mix(uColorA, uColorB, 0.5 + 0.5 * sin(ang * 2.0 - t * 0.95));',
    '  vec3 col = rimCol * (halo + strand2 * 0.95)',
    '    + mix(uColorB, uColorCore, 0.42) * strand1',
    '    + mix(rimCol, uColorCore, 0.56) * core;',
    '  col *= env;',
    '  if (max(col.r, max(col.g, col.b)) < 0.002) discard;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  const PORTAL_TUBE_VERT = [
    'varying vec2 vUv;',
    'varying vec3 vNormalW;',
    'varying vec3 vViewW;',
    'void main() {',
    '  vUv = uv;',
    '  vec4 worldPos = modelMatrix * vec4(position, 1.0);',
    '  vNormalW = normalize(mat3(modelMatrix) * normal);',
    '  vViewW = normalize(cameraPosition - worldPos.xyz);',
    '  gl_Position = projectionMatrix * viewMatrix * worldPos;',
    '}'
  ].join('\n');

  const PORTAL_TUBE_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform vec3 uColorCore;',
    'uniform float uHover;',
    'uniform float uSelected;',
    'uniform float uOpacity;',
    'uniform float uSeed;',
    'varying vec2 vUv;',
    'varying vec3 vNormalW;',
    'varying vec3 vViewW;',
    'void main() {',
    '  float ndotv = abs(dot(normalize(vNormalW), normalize(vViewW)));',
    '  float core = pow(ndotv, 1.35);',
    '  float t = uTime + uSeed * 6.2831;',
    '  float pulse = 0.72 + 0.28 * sin(vUv.x * 25.1327 - t * 3.4);',
    '  vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vUv.x * 12.5664 - t * 1.1));',
    '  col = mix(col, uColorCore, core * 0.65) * core * pulse * (0.95 + uHover * 0.35 + uSelected * 0.45) * uOpacity;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  const PORTAL_GROUND_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform float uHover;',
    'uniform float uSelected;',
    'uniform float uOpacity;',
    'uniform float uSeed;',
    'varying vec2 vUv;',
    'void main() {',
    '  vec2 p = vUv * 2.0 - 1.0;',
    '  float r = length(vec2(p.x / 0.88, p.y / 0.62));',
    '  if (r > 1.0) discard;',
    '  float t = uTime + uSeed * 6.2831;',
    '  float ang = atan(p.y, p.x);',
    '  float pool = exp(-r * r * 3.8) * (0.62 + 0.14 * sin(t * 2.0));',
    '  float ring = exp(-pow((r - 0.56) / 0.14, 2.0)) * (0.30 + 0.12 * sin(ang * 4.0 - t * 2.2));',
    '  float edge = 1.0 - smoothstep(0.72, 1.0, r);',
    '  vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(ang * 2.0 + t * 0.7));',
    '  col *= (pool + ring) * edge * (0.72 + uHover * 0.25 + uSelected * 0.35) * uOpacity;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  const PORTAL_SPARKS_VERT = [
    'attribute float aPhase;',
    'attribute float aSpeed;',
    'attribute float aOffset;',
    'attribute float aSize;',
    'attribute float aMix;',
    'attribute float aMode;',
    'uniform float uTime;',
    'uniform float uHover;',
    'uniform float uSelected;',
    'uniform float uOpacity;',
    'uniform vec2 uRadii;',
    'uniform float uCenterY;',
    'varying float vAlpha;',
    'varying float vMix;',
    'void main() {',
    '  float t = uTime * (1.0 + uHover * 0.25 + uSelected * 0.2);',
    '  vec3 pos;',
    '  float alpha = 1.0;',
    '  if (aMode < 0.5) {',
    '    float ang = aPhase + t * aSpeed;',
    '    float radialWobble = aOffset + 0.045 * sin(ang * 3.0 + t * 1.9 + aPhase * 5.0);',
    '    pos.x = (uRadii.x + radialWobble) * cos(ang);',
    '    pos.y = uCenterY + (uRadii.y + radialWobble) * sin(ang);',
    '    pos.z = 0.11 * sin(ang * 2.0 - t * 1.7 + aPhase * 7.0);',
    '    pos.y = max(0.05, pos.y);',
    '    alpha = 0.55 + 0.45 * sin(t * 3.6 + aPhase * 17.0);',
    '  } else {',
    '    float life = fract(t * abs(aSpeed) * 0.22 + aPhase);',
    '    float baseAng = aPhase * 6.2831853;',
    '    vec2 dir = vec2(cos(baseAng), sin(baseAng));',
    '    pos.x = (uRadii.x + aOffset * 0.45) * dir.x + dir.x * life * 0.22 + 0.06 * sin(life * 9.0 + aPhase * 11.0);',
    '    pos.y = uCenterY + (uRadii.y + aOffset * 0.45) * dir.y + life * 0.52;',
    '    pos.z = (aMix - 0.5) * 0.26 + 0.08 * cos(life * 7.0 + aPhase * 13.0);',
    '    pos.y = max(0.05, pos.y);',
    '    alpha = sin(life * 3.14159265) * (0.65 + 0.35 * sin(t * 5.0 + aPhase * 23.0));',
    '  }',
    '  vAlpha = alpha * uOpacity * (0.88 + uHover * 0.25 + uSelected * 0.35);',
    '  vMix = aMix;',
    '  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);',
    '  gl_Position = projectionMatrix * mvPosition;',
    '  float dist = max(-mvPosition.z, 0.75);',
    '  gl_PointSize = clamp(aSize * (230.0 / dist) * (1.0 + uHover * 0.15), 2.0, 26.0);',
    '}'
  ].join('\n');

  const PORTAL_SPARKS_FRAG = [
    'uniform vec3 uColorA;',
    'uniform vec3 uColorB;',
    'uniform vec3 uColorCore;',
    'varying float vAlpha;',
    'varying float vMix;',
    'void main() {',
    '  vec2 uv = gl_PointCoord - 0.5;',
    '  float r2 = dot(uv, uv) * 4.0;',
    '  if (r2 > 1.0) discard;',
    '  float core = exp(-r2 * 7.5);',
    '  float glow = exp(-r2 * 2.2) * 0.65;',
    '  vec3 baseCol = mix(uColorA, uColorB, vMix);',
    '  vec3 col = mix(baseCol, uColorCore, core * 0.85) * (core + glow) * vAlpha;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  const PORTAL_SELECT_HALO_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColor;',
    'uniform float uIntensity;',
    'uniform vec2 uPlaneSize;',
    'uniform vec2 uRadii;',
    'uniform float uCenterY;',
    'varying vec2 vUv;',
    'void main() {',
    '  if (uIntensity < 0.01) discard;',
    '  vec2 pos = (vUv - 0.5) * uPlaneSize;',
    '  vec2 norm = pos / uRadii;',
    '  float r = length(norm);',
    '  vec2 grad = pos / (uRadii * uRadii);',
    '  float safeGrad = max(length(grad), 0.55);',
    '  float dist = abs(r - 1.0) / safeGrad;',
    '  float ang = atan(norm.y, norm.x);',
    '  float pulse = 0.86 + 0.14 * sin(uTime * 3.4 + ang * 2.0);',
    '  float line = exp(-pow(dist / 0.011, 2.0)) * 0.88;',
    '  float halo = exp(-dist / 0.042) * 0.30;',
    '  float edgeFadeX = smoothstep(0.0, 0.08, vUv.x) * smoothstep(0.0, 0.08, 1.0 - vUv.x);',
    '  float edgeFadeY = smoothstep(0.0, 0.08, vUv.y) * smoothstep(0.0, 0.08, 1.0 - vUv.y);',
    '  float groundFade = smoothstep(-uCenterY, -uCenterY + 0.08, pos.y);',
    '  float intensity = (line + halo) * pulse * uIntensity * edgeFadeX * edgeFadeY * groundFade;',
    '  if (intensity < 0.004) discard;',
    '  vec3 col = mix(uColor, vec3(1.0), line * 0.45) * intensity;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  const PREVIEW_GHOST_FRAG = [
    'uniform float uTime;',
    'uniform vec3 uColor;',
    'uniform float uInvalid;',
    'uniform vec2 uPlaneSize;',
    'uniform vec2 uRadii;',
    'varying vec2 vUv;',
    'void main() {',
    '  vec2 pos = (vUv - 0.5) * uPlaneSize;',
    '  vec2 norm = pos / uRadii;',
    '  float r = length(norm);',
    '  vec2 grad = pos / (uRadii * uRadii);',
    '  float safeGrad = max(length(grad), 0.55);',
    '  float dist = abs(r - 1.0) / safeGrad;',
    '  float ang = atan(norm.y, norm.x);',
    '  float inside = 1.0 - smoothstep(0.96, 1.0, r);',
    '  float scan = 0.5 + 0.5 * sin(pos.y * 12.0 - uTime * 3.5);',
    '  float veil = inside * (0.11 + 0.06 * scan + 0.08 * uInvalid);',
    '  float ring = exp(-pow(dist / 0.018, 2.0)) * (0.95 + 0.15 * sin(ang * 4.0 - uTime * 3.0));',
    '  float halo = exp(-dist / 0.075) * 0.36;',
    '  float edgeFadeX = smoothstep(0.0, 0.08, vUv.x) * smoothstep(0.0, 0.08, 1.0 - vUv.x);',
    '  float edgeFadeY = smoothstep(0.0, 0.08, vUv.y) * smoothstep(0.0, 0.08, 1.0 - vUv.y);',
    '  float alpha = clamp((veil + ring + halo) * edgeFadeX * edgeFadeY, 0.0, 0.96);',
    '  if (alpha < 0.008) discard;',
    '  vec3 col = mix(uColor, vec3(1.0), ring * 0.45);',
    '  gl_FragColor = vec4(col, alpha);',
    '}'
  ].join('\n');

  function hexToVec3(hex) {
    const clean = typeof hex === 'string' ? hex.replace('#', '').trim() : '';
    let n = parseInt(clean, 16);
    if (clean.length === 3) {
      const r3 = (n >> 8) & 15;
      const g3 = (n >> 4) & 15;
      const b3 = n & 15;
      return new THREE.Vector3((r3 * 17) / 255, (g3 * 17) / 255, (b3 * 17) / 255);
    }
    if (!Number.isFinite(n) || clean.length !== 6) {
      n = 0x5ef5cf;
    }
    return new THREE.Vector3(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }

  function hslToHex(h, s, l) {
    const hue = ((h % 1) + 1) % 1;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = function (t) {
      let tt = t;
      if (tt < 0) tt += 1;
      if (tt > 1) tt -= 1;
      if (tt < 1 / 6) return p + (q - p) * 6 * tt;
      if (tt < 1 / 2) return q;
      if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
      return p;
    };
    const r = Math.round(hue2rgb(hue + 1 / 3) * 255);
    const g = Math.round(hue2rgb(hue) * 255);
    const b = Math.round(hue2rgb(hue - 1 / 3) * 255);
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h, s, l };
  }

  function createPaletteFromHex(hex) {
    if (typeof hex !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex.trim())) {
      return null;
    }
    const v = hexToVec3(hex);
    const hsl = rgbToHsl(v.x, v.y, v.z);
    const secondary = hslToHex(hsl.h + 0.14, Math.min(1, Math.max(0.7, hsl.s)), Math.min(0.62, Math.max(0.45, hsl.l)));
    const core = hslToHex(hsl.h, Math.min(0.6, hsl.s), 0.92);
    return { name: 'custom', primary: hex.trim(), secondary, core };
  }

  function validatePortalUrl(rawUrl, options) {
    const allowLocalhost = options && options.allowLocalhost === true;
    if (typeof rawUrl !== 'string') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must be a string.' };
    }
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      return { ok: false, code: 'empty-url', message: 'Destination URL cannot be empty.' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, code: 'url-too-long', message: 'Destination URL is too long.' };
    }
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
      return { ok: false, code: 'invalid-url', message: 'Destination URL contains invalid characters.' };
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, code: 'invalid-url', message: 'Destination URL is not a valid absolute URL.' };
    }

    if (parsed.username || parsed.password) {
      return {
        ok: false,
        code: 'credentials-not-allowed',
        message: 'Destination URL must not include embedded credentials.'
      };
    }

    const proto = parsed.protocol.toLowerCase();
    const host = (parsed.hostname || '').toLowerCase();

    if (proto === 'http:') {
      if (!allowLocalhost || LOOPBACK_HOSTS[host] !== true) {
        return {
          ok: false,
          code: 'insecure-protocol',
          message: 'Only HTTPS destinations are allowed.'
        };
      }
    } else if (proto !== 'https:') {
      return {
        ok: false,
        code: 'unsafe-protocol',
        message: 'Unsafe URL protocol (' + proto + ') rejected.'
      };
    }

    if (!host || parsed.origin === 'null') {
      return { ok: false, code: 'invalid-url', message: 'Destination URL must have a valid host.' };
    }

    let displayPath = (parsed.pathname || '/') + (parsed.search || '');
    if (displayPath.length > 44) {
      displayPath = displayPath.slice(0, 41) + '...';
    }

    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      hostname: parsed.hostname,
      displayPath
    };
  }

  function getEmptyPreviewTexture() {
    if (!EMPTY_PREVIEW_TEXTURE && THREE && THREE.DataTexture) {
      EMPTY_PREVIEW_TEXTURE = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
      EMPTY_PREVIEW_TEXTURE.needsUpdate = true;
    }
    return EMPTY_PREVIEW_TEXTURE;
  }

  function resolveAssetUrl(rawUrl, allowLocalhost) {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
    if (CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) return null;
    let parsed;
    try {
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined;
      parsed = base ? new URL(trimmed, base) : new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    const proto = parsed.protocol.toLowerCase();
    const host = (parsed.hostname || '').toLowerCase();
    if (proto === 'https:') return parsed.href;
    if (proto === 'http:') {
      const sameOrigin = typeof window !== 'undefined' && window.location && parsed.origin === window.location.origin;
      if (sameOrigin || (allowLocalhost && LOOPBACK_HOSTS[host] === true)) {
        return parsed.href;
      }
    }
    return null;
  }

  function sanitizeTitle(rawTitle, fallback) {
    if (typeof rawTitle !== 'string') {
      return fallback || 'Portal';
    }
    let cleaned = rawTitle
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!cleaned) {
      return fallback || 'Portal';
    }
    if (cleaned.length > MAX_TITLE_LENGTH) {
      cleaned = cleaned.slice(0, MAX_TITLE_LENGTH - 1).trim() + '\u2026';
    }
    return cleaned;
  }

  function sanitizeSubtitle(rawSubtitle) {
    if (typeof rawSubtitle !== 'string') return '';
    let cleaned = rawSubtitle
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!cleaned) return '';
    if (cleaned.length > MAX_SUBTITLE_LENGTH) {
      cleaned = cleaned.slice(0, MAX_SUBTITLE_LENGTH - 1).trim() + '\u2026';
    }
    return cleaned;
  }

  function sanitizeName(rawName) {
    if (typeof rawName !== 'string') return '';
    let cleaned = rawName
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!cleaned) return '';
    if (cleaned.length > MAX_NAME_LENGTH) {
      cleaned = cleaned.slice(0, MAX_NAME_LENGTH).trim();
    }
    return cleaned;
  }

  function normalizeVrOption(raw) {
    if (raw === true) return 'true';
    if (raw === false) return 'false';
    if (typeof raw === 'string') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true') return 'true';
      if (lower === 'false') return 'false';
    }
    return 'auto';
  }

  function normalizeModelOption(raw) {
    if (typeof raw !== 'string') return 'auto';
    const trimmed = raw.trim();
    if (!trimmed) return 'auto';
    const lower = trimmed.toLowerCase();
    if (lower === 'auto' || lower === 'procedural') return lower;
    return trimmed;
  }

  function normalizeWalkEntryOption(raw) {
    if (typeof raw !== 'string') return '';
    const lower = raw.trim().toLowerCase();
    if (lower === 'auto' || lower === 'confirm' || lower === 'direct' || lower === 'off') return lower;
    return '';
  }

  function normalizeSizeOption(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return 1;
    return Math.max(0.25, Math.min(6, num));
  }

  function getVrWarningText(vrStatus) {
    if (vrStatus === 'non-vr') return NON_VR_WARNING_TEXT;
    if (vrStatus === 'unknown') return UNKNOWN_VR_WARNING_TEXT;
    return '';
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    if (!text) return [];
    const words = String(text).split(/\s+/);
    const lines = [];
    let current = '';
    for (let i = 0; i < words.length; i++) {
      const next = current ? current + ' ' + words[i] : words[i];
      if (ctx.measureText(next).width <= maxWidth || !current) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function sanitizeOwnerLabel(rawOwner, fallback) {
    const fb = fallback === undefined ? 'Visitor' : fallback;
    if (typeof rawOwner !== 'string') {
      return fb;
    }
    let cleaned = rawOwner
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!cleaned) {
      return fb;
    }
    if (cleaned.length > MAX_OWNER_LABEL_LENGTH) {
      cleaned = cleaned.slice(0, MAX_OWNER_LABEL_LENGTH - 1).trim() + '\u2026';
    }
    return cleaned;
  }

  function isPeerIdOwnerLabel(rawOwner, ownerId) {
    if (typeof rawOwner !== 'string' || !rawOwner.trim()) return true;
    const clean = rawOwner.trim();
    if (!ownerId) return false;
    return clean === ownerId || clean === ownerId.slice(0, 12);
  }

  function formatPortalDisplayUrl(portal) {
    if (!portal) return '';
    let raw = '';
    if (typeof portal.url === 'string' && portal.url) {
      try {
        const parsed = new URL(portal.url);
        const host = parsed.host || parsed.hostname || '';
        const path = parsed.pathname || '/';
        const suffix = (parsed.search || '') + (parsed.hash || '');
        if (path === '/' && !suffix) {
          raw = host;
        } else {
          const cleanPath = path.length > 1 && !suffix ? path.replace(/\/+$/, '') : path;
          raw = host + cleanPath + suffix;
        }
      } catch {
        raw = '';
      }
    }
    if (!raw) {
      const origin = (portal.origin || '').replace(/^https?:\/\//i, '');
      const dp = portal.displayPath || '/';
      raw = !dp || dp === '/' ? origin : origin + dp;
    }
    if (raw.length > 56) {
      return raw.slice(0, 53) + '...';
    }
    return raw;
  }

  function isDefaultPortalTitle(rawTitle, urlCheck) {
    if (typeof rawTitle !== 'string') return true;
    const clean = rawTitle
      .replace(/[\p{Cc}]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!clean) return true;
    const lower = clean.toLowerCase();
    if (lower === 'portal') return true;
    if (!urlCheck) return false;
    const host = (urlCheck.hostname || '').toLowerCase();
    const origin = (urlCheck.origin || '').toLowerCase();
    const full = (urlCheck.url || '').toLowerCase();
    const fullNoSlash = full.replace(/\/+$/, '');
    const hostPath =
      host + (urlCheck.displayPath && urlCheck.displayPath !== '/' ? urlCheck.displayPath.toLowerCase() : '');
    const displayUrl = formatPortalDisplayUrl(urlCheck).toLowerCase();
    return (
      lower === host ||
      lower === origin ||
      lower === full ||
      lower === fullNoSlash ||
      lower === hostPath ||
      (displayUrl && lower === displayUrl)
    );
  }

  function decodeHtmlEntities(str) {
    if (typeof str !== 'string' || !str) return '';
    const named = {
      amp: '&',
      lt: '<',
      gt: '>',
      quot: '"',
      apos: "'",
      nbsp: ' ',
      ndash: '\u2013',
      mdash: '\u2014',
      middot: '\u00b7'
    };
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, function (match, body) {
      if (body[0] === '#') {
        const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
        return match;
      }
      const key = body.toLowerCase();
      return Object.prototype.hasOwnProperty.call(named, key) ? named[key] : match;
    });
  }

  function extractHtmlTitle(html) {
    if (typeof html !== 'string' || !html) return '';
    const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (!match || !match[1]) return '';
    const decoded = decodeHtmlEntities(match[1]);
    return sanitizeTitle(decoded, '');
  }

  function validateAudience(rawAudience, allowAnyoneHere, allowFriends) {
    if (rawAudience === undefined || rawAudience === null || rawAudience === '') {
      return { ok: true, audience: 'only-me', label: 'Only me' };
    }
    const normalized = String(rawAudience).trim().toLowerCase();
    if (normalized === 'friends' && allowFriends === true) {
      return { ok: true, audience: 'friends', label: 'Friends' };
    }
    if (normalized === 'only-me' || normalized === 'only_me' || normalized === 'only me' || normalized === 'private') {
      return { ok: true, audience: 'only-me', label: 'Only me' };
    }
    if (
      allowAnyoneHere === true &&
      (normalized === 'anyone-here' ||
        normalized === 'anyone_here' ||
        normalized === 'anyone here' ||
        normalized === 'anyone' ||
        normalized === 'room')
    ) {
      return { ok: true, audience: 'anyone-here', label: 'Anyone here' };
    }
    return {
      ok: false,
      code: 'unsupported-audience',
      message:
        allowAnyoneHere === true
          ? 'Only "Only me" and "Anyone here" audiences are supported; Friends requires verified delivery.'
          : 'Only "Only me" personal portals are supported without a room or identity adapter.'
    };
  }

  function intersectGroundPlane(origin, direction, groundY) {
    if (!origin || !direction) return null;
    if (Math.abs(direction.y) < 1e-5) return null;
    const t = (groundY - origin.y) / direction.y;
    if (!Number.isFinite(t) || t <= 0) return null;
    return {
      x: origin.x + direction.x * t,
      y: groundY,
      z: origin.z + direction.z * t,
      distance: t
    };
  }

  function distXZ(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function formatCountdown(msRemaining) {
    const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function parsePositionAttr(attr) {
    if (!attr) return null;
    if (typeof attr === 'object' && Number.isFinite(attr.x) && Number.isFinite(attr.y) && Number.isFinite(attr.z)) {
      return { x: attr.x, y: attr.y, z: attr.z };
    }
    if (typeof attr === 'string') {
      const parts = attr.trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        return { x: parts[0], y: parts[1], z: parts[2] };
      }
    }
    return null;
  }

  function getEntityWorldPosition(el, tmpVec) {
    if (!el) return null;
    if (el.object3D && typeof el.object3D.getWorldPosition === 'function') {
      if (typeof el.object3D.updateWorldMatrix === 'function') {
        el.object3D.updateWorldMatrix(true, false);
      }
      const v = el.object3D.getWorldPosition(tmpVec || new THREE.Vector3());
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
        return { x: v.x, y: v.y, z: v.z };
      }
    }
    if (typeof el.getAttribute === 'function') {
      return parsePositionAttr(el.getAttribute('position'));
    }
    return null;
  }

  function getEntityClearance(el, defaultRadius, attrName) {
    let radius = defaultRadius;
    if (!el) return radius;
    if (typeof el.getAttribute === 'function') {
      const raw = el.getAttribute('data-aw-radius');
      if (raw !== null && raw !== undefined && raw !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          radius = Math.max(radius, parsed);
        }
      }
    }
    if (el.components && attrName && el.components[attrName] && el.components[attrName].data) {
      const compR = Number(el.components[attrName].data.radius);
      if (Number.isFinite(compR) && compR > 0) {
        radius = Math.max(radius, compR);
      }
    }
    return radius;
  }

  function createCanvasTexture(width, height, drawFn) {
    if (typeof document === 'undefined' || !THREE || !THREE.CanvasTexture) {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return null;
    drawFn(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return { texture: tex, canvas, ctx };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let str = text;
    while (str.length > 3 && ctx.measureText(str + '\u2026').width > maxWidth) {
      str = str.slice(0, -1);
    }
    return str + '\u2026';
  }

  function drawPortalNameplate(ctx, w, h, data) {
    ctx.clearRect(0, 0, w, h);

    const padX = 18;
    const padY = 14;
    const boxW = w - padX * 2;
    const boxH = h - padY * 2;
    const radius = Math.min(34, boxH * 0.42);

    drawRoundedRect(ctx, padX, padY, boxW, boxH, radius);
    ctx.fillStyle = data.isSelected ? 'rgba(10, 16, 28, 0.86)' : 'rgba(8, 13, 24, 0.72)';
    ctx.fill();

    ctx.lineWidth = data.isSelected ? 3.5 : 2;
    ctx.strokeStyle = data.accent || COLOR_VALID;
    ctx.globalAlpha = data.isSelected ? 0.92 : 0.52;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '600 36px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    const headline = data.title || 'Portal';
    ctx.fillStyle = '#f5f9ff';
    ctx.fillText(truncateText(ctx, headline, boxW - 56), w * 0.5, padY + boxH * 0.35);

    ctx.font = '500 24px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    let subline = data.displayUrl || (data.origin ? data.origin.replace(/^https?:\/\//i, '') : '');
    if (!data.isStatic && data.expiringSoon && data.countdown) {
      subline = subline + ' \u00b7 ' + data.countdown;
    }
    ctx.fillStyle = !data.isStatic && data.expiringSoon ? '#ffc175' : data.accent || '#a4ffe8';
    ctx.fillText(truncateText(ctx, subline, boxW - 56), w * 0.5, padY + boxH * 0.71);
  }

  function drawPreviewReasonPill(ctx, w, h, message) {
    ctx.clearRect(0, 0, w, h);
    if (!message) return;

    const padX = 16;
    const padY = 12;
    const boxW = w - padX * 2;
    const boxH = h - padY * 2;

    drawRoundedRect(ctx, padX, padY, boxW, boxH, boxH * 0.45);
    ctx.fillStyle = 'rgba(46, 10, 18, 0.88)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = COLOR_INVALID;
    ctx.stroke();

    ctx.font = '600 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#ffc0c8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(truncateText(ctx, message, boxW - 48), w * 0.5, h * 0.5 + 1);
  }

  function drawPortalCard(ctx, w, h, data) {
    ctx.clearRect(0, 0, w, h);

    drawRoundedRect(ctx, 10, 10, w - 20, h - 20, 26);
    ctx.fillStyle = 'rgba(13, 21, 34, 0.94)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = data.accent || COLOR_VALID;
    ctx.stroke();

    const showBadge = !data.isStatic && Boolean(data.audienceLabel);
    ctx.font = '700 38px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = '#f2f7ff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const titleText = truncateText(ctx, data.title || 'Portal', showBadge ? w - 250 : w - 76);
    ctx.fillText(titleText, 38, 60);

    if (showBadge) {
      const badgeLabel = data.audienceLabel;
      const isSharedBadge = Boolean(data.isShared);
      ctx.font = '600 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      const badgeW = Math.max(122, ctx.measureText(badgeLabel).width + 36);
      drawRoundedRect(ctx, w - badgeW - 34, 36, badgeW, 44, 22);
      ctx.fillStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.20)' : 'rgba(94, 245, 207, 0.16)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isSharedBadge ? 'rgba(99, 179, 255, 0.65)' : 'rgba(94, 245, 207, 0.55)';
      ctx.stroke();
      ctx.fillStyle = isSharedBadge ? '#bfe0ff' : '#9fffe4';
      ctx.textAlign = 'center';
      ctx.fillText(badgeLabel, w - badgeW / 2 - 34, 59);
    }

    ctx.textAlign = 'left';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = COLOR_VALID;
    ctx.fillText(data.origin || '', 38, 120, w - 76);

    let nextY = 152;
    if (data.warningText) {
      ctx.font = '600 23px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      const lines = wrapCanvasText(ctx, data.warningText, w - 128);
      const lineH = 30;
      const boxH = Math.max(66, lines.length * lineH + 24);
      drawRoundedRect(ctx, 36, nextY, w - 72, boxH, 16);
      ctx.fillStyle = 'rgba(255, 176, 59, 0.20)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(255, 184, 77, 0.82)';
      ctx.stroke();
      ctx.fillStyle = '#ffb84d';
      ctx.font = '700 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText('\u26a0', 52, nextY + 30);
      ctx.fillStyle = '#ffe4b5';
      ctx.font = '600 23px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], 88, nextY + 28 + i * lineH);
      }
      nextY += boxH + 12;
    }

    if (data.statusText) {
      drawRoundedRect(ctx, 36, nextY, w - 72, 46, 14);
      ctx.fillStyle = data.isInvalid ? 'rgba(255, 72, 94, 0.22)' : 'rgba(94, 245, 207, 0.16)';
      ctx.fill();
      ctx.font = '600 25px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = data.isInvalid ? '#ff9aa4' : '#b7ffea';
      ctx.fillText(truncateText(ctx, data.statusText, w - 104), 52, nextY + 24);
    }

    if (data.hintText) {
      ctx.textAlign = 'left';
      ctx.font = '500 21px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillStyle = '#8fa4bd';
      ctx.fillText(truncateText(ctx, data.hintText, w - 76), 38, h - 34);
    }
  }

  function drawGlassPillTexture(ctx, w, h, label, bg, border, fg) {
    ctx.clearRect(0, 0, w, h);
    const pad = 8;
    const rad = (h - pad * 2) * 0.48;
    drawRoundedRect(ctx, pad, pad, w - pad * 2, h - pad * 2, rad);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.font = '600 32px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w * 0.5, h * 0.5 + 1);
  }

  function createDoubleSidedTexturedGroup(width, height, texObj, opacity) {
    const group = new THREE.Group();
    const geom = new THREE.PlaneGeometry(width, height);
    const mat = new THREE.MeshBasicMaterial({
      map: texObj ? texObj.texture : null,
      transparent: true,
      opacity: opacity === undefined ? 1 : opacity,
      depthWrite: false
    });
    const front = new THREE.Mesh(geom, mat);
    front.position.z = 0.004;
    const back = new THREE.Mesh(geom, mat);
    back.position.z = -0.004;
    back.rotation.y = Math.PI;
    group.add(front, back);
    return { group, geometry: geom, material: mat, front, back };
  }

  function applyPlaneCanvasTexture(el, texObj, opacity) {
    if (!el || !texObj) return;
    const apply = function () {
      const mesh = el.getObject3D && el.getObject3D('mesh');
      if (!mesh || !mesh.material) return;
      mesh.material.map = texObj.texture;
      mesh.material.transparent = true;
      mesh.material.opacity = opacity === undefined ? 1 : opacity;
      mesh.material.needsUpdate = true;
    };

    if (el.hasLoaded) apply();
    else el.addEventListener('loaded', apply, { once: true });
  }

  function disposeResources(texList) {
    if (!texList) return;
    for (let i = 0; i < texList.length; i++) {
      const item = texList[i];
      if (item && item.texture && typeof item.texture.dispose === 'function') {
        item.texture.dispose();
      }
    }
  }

  function disposeMaterialTextures(mat) {
    if (!mat) return;
    const keys = [
      'map',
      'emissiveMap',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'aoMap',
      'alphaMap',
      'bumpMap',
      'lightMap',
      'envMap'
    ];
    for (let i = 0; i < keys.length; i++) {
      const tex = mat[keys[i]];
      if (tex && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    }
  }

  function disposeObject3D(root, disposeTextures) {
    if (!root) return;
    const geometries = new Set();
    const materials = new Set();
    root.traverse(function (obj) {
      if (obj.geometry && typeof obj.geometry.dispose === 'function') {
        geometries.add(obj.geometry);
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          for (let i = 0; i < obj.material.length; i++) {
            materials.add(obj.material[i]);
          }
        } else {
          materials.add(obj.material);
        }
      }
    });
    geometries.forEach(function (g) {
      g.dispose();
    });
    materials.forEach(function (m) {
      if (disposeTextures) disposeMaterialTextures(m);
      if (typeof m.dispose === 'function') m.dispose();
    });
  }

  function cloneGltfScene(scene) {
    if (!scene) return null;
    let hasSkinned = false;
    scene.traverse(function (obj) {
      if (obj.isSkinnedMesh) hasSkinned = true;
    });
    if (hasSkinned && THREE.SkeletonUtils && typeof THREE.SkeletonUtils.clone === 'function') {
      return THREE.SkeletonUtils.clone(scene);
    }
    return scene.clone(true);
  }

  function buildProceduralPortalVisuals(palette, seed) {
    const group = new THREE.Group();
    const colorA = hexToVec3(palette.primary);
    const colorB = hexToVec3(palette.secondary);
    const colorCore = hexToVec3(palette.core);

    const interiorMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uColorCore: { value: colorCore.clone() },
        uHover: { value: 0 },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        uSeed: { value: seed },
        uPreviewMap: { value: getEmptyPreviewTexture() },
        uHasPreview: { value: 0 },
        uPreviewAspect: { value: PORTAL_WIDTH / PORTAL_HEIGHT },
        uPortalAspect: { value: PORTAL_WIDTH / PORTAL_HEIGHT }
      },
      vertexShader: PORTAL_COMMON_VERT,
      fragmentShader: PORTAL_INTERIOR_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const interiorMesh = new THREE.Mesh(new THREE.PlaneGeometry(PORTAL_WIDTH, PORTAL_HEIGHT), interiorMat);
    interiorMesh.position.set(0, PORTAL_CENTER_Y, 0);
    interiorMesh.renderOrder = 1;
    group.add(interiorMesh);

    const rimPlaneW = PORTAL_WIDTH + 0.84;
    const rimPlaneH = PORTAL_HEIGHT + 0.84;
    const rimMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uColorCore: { value: colorCore.clone() },
        uHover: { value: 0 },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        uSeed: { value: seed },
        uPlaneSize: { value: new THREE.Vector2(rimPlaneW, rimPlaneH) },
        uRadii: { value: new THREE.Vector2(PORTAL_RX, PORTAL_RY) },
        uGroundClearance: { value: PORTAL_GROUND_CLEARANCE }
      },
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PORTAL_RIM_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    const rimMesh = new THREE.Mesh(new THREE.PlaneGeometry(rimPlaneW, rimPlaneH), rimMat);
    rimMesh.position.set(0, PORTAL_CENTER_Y, 0.006);
    rimMesh.renderOrder = 2;
    group.add(rimMesh);

    const ellipsePoints = [];
    const segs = 72;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ellipsePoints.push(new THREE.Vector3(Math.cos(a) * PORTAL_RX, PORTAL_CENTER_Y + Math.sin(a) * PORTAL_RY, 0));
    }
    const ovalCurve = new THREE.CatmullRomCurve3(ellipsePoints, true);
    const tubeGeo = new THREE.TubeGeometry(ovalCurve, 84, 0.024, 10, true);
    const tubeMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uColorCore: { value: colorCore.clone() },
        uHover: { value: 0 },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        uSeed: { value: seed }
      },
      vertexShader: PORTAL_TUBE_VERT,
      fragmentShader: PORTAL_TUBE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide
    });
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    tubeMesh.renderOrder = 3;
    group.add(tubeMesh);

    const groundMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uHover: { value: 0 },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        uSeed: { value: seed }
      },
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PORTAL_GROUND_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.85, 1.92), groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.set(0, 0.015, 0);
    groundMesh.renderOrder = 1;
    group.add(groundMesh);

    const pCount = PORTAL_PARTICLE_COUNT;
    const positions = new Float32Array(pCount * 3);
    const phases = new Float32Array(pCount);
    const speeds = new Float32Array(pCount);
    const offsets = new Float32Array(pCount);
    const sizes = new Float32Array(pCount);
    const mixes = new Float32Array(pCount);
    const modes = new Float32Array(pCount);

    let rngState = Math.floor((seed + 0.137) * 2147483647) || 1337;
    const nextRand = function () {
      rngState = (rngState * 16807) % 2147483647;
      return (rngState - 1) / 2147483646;
    };

    for (let i = 0; i < pCount; i++) {
      const isRising = i >= 60;
      phases[i] = isRising ? nextRand() : nextRand() * Math.PI * 2;
      const dir = nextRand() < 0.5 ? 1 : -1;
      speeds[i] = isRising ? 0.55 + nextRand() * 0.85 : dir * (0.28 + nextRand() * 0.58);
      offsets[i] = (nextRand() - 0.35) * 0.14;
      sizes[i] = isRising ? 0.04 + nextRand() * 0.065 : 0.045 + nextRand() * 0.085;
      mixes[i] = nextRand();
      modes[i] = isRising ? 1 : 0;
    }

    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    sparkGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    sparkGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    sparkGeo.setAttribute('aOffset', new THREE.BufferAttribute(offsets, 1));
    sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    sparkGeo.setAttribute('aMix', new THREE.BufferAttribute(mixes, 1));
    sparkGeo.setAttribute('aMode', new THREE.BufferAttribute(modes, 1));
    sparkGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, PORTAL_CENTER_Y, 0), 2.8);

    const sparkMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: colorA.clone() },
        uColorB: { value: colorB.clone() },
        uColorCore: { value: colorCore.clone() },
        uHover: { value: 0 },
        uSelected: { value: 0 },
        uOpacity: { value: 1 },
        uRadii: { value: new THREE.Vector2(PORTAL_RX, PORTAL_RY) },
        uCenterY: { value: PORTAL_CENTER_Y }
      },
      vertexShader: PORTAL_SPARKS_VERT,
      fragmentShader: PORTAL_SPARKS_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    sparkPoints.renderOrder = 4;
    group.add(sparkPoints);

    return {
      group,
      interiorMat,
      materials: [interiorMat, rimMat, tubeMat, groundMat, sparkMat]
    };
  }

  function buildSelectionHaloVisuals(accentHex) {
    const haloW = PORTAL_WIDTH + 0.64;
    const haloH = PORTAL_HEIGHT + 0.64;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: hexToVec3(accentHex || COLOR_VALID) },
        uIntensity: { value: 0 },
        uPlaneSize: { value: new THREE.Vector2(haloW, haloH) },
        uRadii: { value: new THREE.Vector2(PORTAL_RX + 0.095, PORTAL_RY + 0.095) },
        uCenterY: { value: PORTAL_CENTER_Y }
      },
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PORTAL_SELECT_HALO_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(haloW, haloH), mat);
    mesh.position.set(0, PORTAL_CENTER_Y, 0.025);
    mesh.visible = false;
    mesh.renderOrder = 5;
    return { mesh, material: mat };
  }

  function buildPreviewGhostVisuals() {
    const group = new THREE.Group();
    const planeW = PORTAL_WIDTH + 0.52;
    const planeH = PORTAL_HEIGHT + 0.52;
    const ghostMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: hexToVec3(COLOR_VALID) },
        uInvalid: { value: 0 },
        uPlaneSize: { value: new THREE.Vector2(planeW, planeH) },
        uRadii: { value: new THREE.Vector2(PORTAL_RX, PORTAL_RY) }
      },
      vertexShader: PORTAL_RIM_VERT,
      fragmentShader: PREVIEW_GHOST_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const ghostMesh = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeH), ghostMat);
    ghostMesh.position.set(0, PORTAL_CENTER_Y, 0);
    ghostMesh.renderOrder = 2;
    group.add(ghostMesh);

    const footPoints = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      footPoints.push(new THREE.Vector3(Math.cos(a) * PORTAL_RX, 0.02, Math.sin(a) * 0.34));
    }
    const footGeo = new THREE.BufferGeometry().setFromPoints(footPoints);
    const footMat = new THREE.LineBasicMaterial({ color: COLOR_VALID, transparent: true, opacity: 0.85 });
    const footLine = new THREE.Line(footGeo, footMat);
    group.add(footLine);

    const arrowShape = new THREE.Shape();
    arrowShape.moveTo(0, 0.62);
    arrowShape.lineTo(-0.16, 0.4);
    arrowShape.lineTo(0.16, 0.4);
    arrowShape.closePath();
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    const arrowMat = new THREE.MeshBasicMaterial({
      color: COLOR_VALID,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    arrowMesh.rotation.x = Math.PI / 2;
    arrowMesh.position.set(0, 0.022, 0);
    group.add(arrowMesh);

    return { group, ghostMat, footMat, arrowMat };
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || !document.head) return null;
    const existing = document.getElementById(STYLE_ID);
    if (existing) return existing;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.aw-portals-root{position:fixed;inset:0;pointer-events:none;z-index:9990;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#eef6ff;}',
      '.aw-portals-hud{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);pointer-events:auto;background:rgba(10,16,28,0.86);border:1px solid rgba(94,245,207,0.4);border-radius:999px;padding:8px 14px;box-shadow:0 12px 32px rgba(0,0,0,0.42);backdrop-filter:blur(12px);max-width:min(94vw,760px);width:max-content;display:flex;align-items:center;gap:12px;flex-wrap:wrap;}',
      '.aw-portals-hud.is-invalid{border-color:rgba(255,72,94,0.72);background:rgba(30,10,18,0.9);}',
      '.aw-portals-hud-dest{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;}',
      '.aw-portals-hud-title{font-weight:700;color:#fff;}',
      '.aw-portals-origin{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#6ef7cf;font-weight:600;font-size:12px;word-break:break-all;}',
      '.aw-portals-badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(94,245,207,0.14);border:1px solid rgba(94,245,207,0.4);color:#9fffe4;}',
      '.aw-portals-badge.is-shared{background:rgba(99,179,255,0.2);border-color:rgba(99,179,255,0.65);color:#bfe0ff;}',
      '.aw-portals-status{font-size:12px;font-weight:600;color:#ff9aa4;}',
      '.aw-portals-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.aw-portals-btn{appearance:none;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.08);color:#eef6ff;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s;}',
      '.aw-portals-btn:hover:not(:disabled){background:rgba(255,255,255,0.16);border-color:rgba(255,255,255,0.36);}',
      '.aw-portals-btn:disabled{opacity:0.4;cursor:not-allowed;}',
      '.aw-portals-btn-primary{background:#29d9a8;border-color:#6ef7cf;color:#07151a;}',
      '.aw-portals-btn-primary:hover:not(:disabled){background:#6ef7cf;}',
      '.aw-portals-btn-danger{background:rgba(255,72,94,0.18);border-color:rgba(255,72,94,0.55);color:#ffb3bc;}',
      '.aw-portals-hint{font-size:12px;color:#96adc7;}',
      '.aw-portals-backdrop{position:fixed;inset:0;background:rgba(6,10,18,0.62);pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:16px;}',
      '.aw-portals-dialog{background:#0f1928;border:1px solid rgba(94,245,207,0.48);border-radius:18px;padding:20px 22px;max-width:460px;width:100%;box-shadow:0 20px 48px rgba(0,0,0,0.55);display:flex;flex-direction:column;gap:12px;}',
      '.aw-portals-dialog h2{margin:0;font-size:19px;color:#fff;}',
      '.aw-portals-url-box{background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;}',
      '.aw-portals-full-url{font-size:12px;color:#9bb0c9;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
      '.aw-portals-link{color:#7cffd5;text-decoration:underline;font-size:13px;font-weight:600;word-break:break-all;}',
      '.aw-portals-link:hover{color:#c2ffec;}',
      '.aw-portals-toast{position:fixed;top:18px;left:50%;transform:translateX(-50%);pointer-events:auto;background:rgba(13,21,34,0.95);border:1px solid rgba(94,245,207,0.45);border-radius:12px;padding:10px 14px;display:flex;align-items:center;gap:10px;font-size:13px;box-shadow:0 10px 28px rgba(0,0,0,0.4);max-width:min(92vw,540px);}',
      '.aw-portals-warning{background:rgba(255,176,59,0.14);border:1px solid rgba(255,184,77,0.68);border-radius:12px;padding:10px 12px;font-size:13px;line-height:1.45;color:#ffe2b0;display:flex;align-items:flex-start;gap:9px;}',
      '.aw-portals-warning-icon{flex:0 0 auto;font-size:16px;line-height:1.25;color:#ffb84d;}',
      '.aw-portals-toast.is-error{border-color:rgba(255,72,94,0.65);color:#ffb3bc;}'
    ].join('\n');
    document.head.appendChild(style);
    return style;
  }

  AFRAME.registerComponent('aw-portals', {
    schema: {
      groundY: { type: 'number', default: 0 },
      defaultTtl: { type: 'number', default: 300 },
      maxPortals: { type: 'int', default: 5 },
      maxRemotePortals: { type: 'int', default: 12 },
      minDistance: { type: 'number', default: 1.4 },
      maxDistance: { type: 'number', default: 14 },
      spawnClearance: { type: 'number', default: 1.5 },
      personClearance: { type: 'number', default: 1.3 },
      portalClearance: { type: 'number', default: 1.5 },
      armDelay: { type: 'number', default: 1.2 },
      walkEntry: { type: 'string', default: 'auto' },
      allowLocalhost: { type: 'boolean', default: false },
      cameraSelector: { type: 'string', default: '#camera' },
      rigSelector: { type: 'string', default: '#rig' },
      leftHandSelector: { type: 'string', default: '#left' },
      rightHandSelector: { type: 'string', default: '#right' }
    },

    init: function () {
      const self = this;

      this.validate = function () {
        return true;
      };

      this.navigate = function (url) {
        if (typeof window !== 'undefined' && window.location && typeof window.location.assign === 'function') {
          window.location.assign(url);
          return true;
        }
        return false;
      };

      this._portals = new Map();
      this._remoteKeyToId = new Map();
      this._glbCache = new Map();
      this._vrProbeCache = new Map();
      this._htmlTitleCache = new Map();
      this._pendingTitleProbes = new Set();
      this._titleProbesReady = false;
      this._titleProbeTicks = 0;
      this._activeFetches = new Set();
      this._gltfLoader = THREE && typeof THREE.GLTFLoader === 'function' ? new THREE.GLTFLoader() : null;
      this._textureLoader = THREE && typeof THREE.TextureLoader === 'function' ? new THREE.TextureLoader() : null;
      if (this._textureLoader && typeof this._textureLoader.setCrossOrigin === 'function') {
        this._textureLoader.setCrossOrigin('anonymous');
      }
      this._paletteBag = [];
      this._lastPaletteIndex = -1;
      this._audienceAdapter = null;
      this._remotePortalsHidden = false;
      this._portalSeq = 0;
      this._placing = null;
      this._preview = null;
      this._selectedPortalId = null;
      this._menuOpen = false;
      this._activeHand = 'right';
      this._connectedHands = { left: false, right: false };
      this._confirmPortalId = null;
      this._confirmVRPanel = null;
      this._navigating = false;
      this._navTimer = null;
      this._toastTimer = null;
      this._lastCountdownTick = 0;
      this._destroyed = false;

      this._hasPointerAim = false;
      this._pointerNdc = THREE && THREE.Vector2 ? new THREE.Vector2(0, 0) : { x: 0, y: 0 };
      this._pointerDownInfo = null;
      this._raycaster = THREE && THREE.Raycaster ? new THREE.Raycaster() : null;
      this._tmpVecA = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpVecB = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
      this._tmpQuat = THREE && THREE.Quaternion ? new THREE.Quaternion() : null;

      this._containerEl = document.createElement('a-entity');
      this._containerEl.setAttribute('data-aw-portals-container', '');
      this.el.appendChild(this._containerEl);

      this._styleEl = ensureStyles();
      this._overlayRoot = this._createOverlayRoot();

      this._onPortalPlace = function (evt) {
        const detail = (evt && evt.detail) || {};
        self.startPlacement({
          url: detail.url,
          title: detail.title,
          audience: detail.audience,
          ttl: detail.ttl,
          color: detail.color,
          vr: detail.vr
        });
      };

      this._onMenuChange = function (evt) {
        const open = Boolean(evt && evt.detail && evt.detail.open);
        self._menuOpen = open;
        if (open) {
          if (self._placing) {
            self.cancelPlacement('menu-open');
          }
          if (self._confirmPortalId) {
            self.closeConfirm();
          }
          if (self._selectedPortalId) {
            self.deselectPortal();
          }
        }
      };

      this._onEnterVR = function () {
        if (self._controllerListeners.length === 0) {
          self._bindControllers();
        }
        self._updateHudVisibility();
        if (self._placing && self._preview) {
          self._updatePreviewVisuals();
        }
      };

      this._onExitVR = function () {
        self._updateHudVisibility();
        if (self._placing && self._preview) {
          self._updatePreviewVisuals();
        }
      };

      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onPointerMove = this._handlePointerMove.bind(this);
      this._onPointerDown = this._handlePointerDown.bind(this);
      this._onPointerUp = this._handlePointerUp.bind(this);
      this._onWheel = this._handleWheel.bind(this);
      this._onContextMenu = this._handleContextMenu.bind(this);
      this._onPageShow = this._handlePageShow.bind(this);
      this._onPageHide = this._handlePageHide.bind(this);
      this._onPointerLockRequest = this._handlePointerLockRequest.bind(this);

      this._controllerListeners = [];

      this.el.addEventListener('aw-portal-place', this._onPortalPlace);
      this.el.addEventListener('aw-menu-change', this._onMenuChange);
      this.el.addEventListener('enter-vr', this._onEnterVR);
      this.el.addEventListener('exit-vr', this._onExitVR);
      this.el.addEventListener('aw-pointer-lock-request', this._onPointerLockRequest);

      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('pointermove', this._onPointerMove);
        window.addEventListener('pointerdown', this._onPointerDown);
        window.addEventListener('pointerup', this._onPointerUp);
        window.addEventListener('wheel', this._onWheel, { passive: false });
        window.addEventListener('contextmenu', this._onContextMenu);
        window.addEventListener('pageshow', this._onPageShow);
        window.addEventListener('pagehide', this._onPageHide);
      }

      this._bindControllers();
      this._checkReturnBanner();
    },

    remove: function () {
      this._destroyed = true;
      this._activeFetches.forEach(function (ctrl) {
        try {
          ctrl.abort();
        } catch {}
      });
      this._activeFetches.clear();

      if (this._placing) {
        this.cancelPlacement('removed');
      }
      this.closeConfirm();
      this.deselectPortal();
      this.dismissAll('removed', { includeStatic: true });
      this._audienceAdapter = null;
      this._remoteKeyToId.clear();
      this._vrProbeCache.clear();
      this._htmlTitleCache.clear();
      this._textureLoader = null;

      this._glbCache.forEach(function (entry) {
        if (entry && entry.scene) {
          disposeObject3D(entry.scene, true);
        }
      });
      this._glbCache.clear();
      this._gltfLoader = null;

      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }

      this.el.removeEventListener('aw-portal-place', this._onPortalPlace);
      this.el.removeEventListener('aw-menu-change', this._onMenuChange);
      this.el.removeEventListener('enter-vr', this._onEnterVR);
      this.el.removeEventListener('exit-vr', this._onExitVR);
      this.el.removeEventListener('aw-pointer-lock-request', this._onPointerLockRequest);
      if (this._pendingTitleProbes) this._pendingTitleProbes.clear();

      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('pointermove', this._onPointerMove);
        window.removeEventListener('pointerdown', this._onPointerDown);
        window.removeEventListener('pointerup', this._onPointerUp);
        window.removeEventListener('wheel', this._onWheel);
        window.removeEventListener('contextmenu', this._onContextMenu);
        window.removeEventListener('pageshow', this._onPageShow);
        window.removeEventListener('pagehide', this._onPageHide);
      }

      this._unbindControllers();

      if (this._containerEl && this._containerEl.parentNode) {
        this._containerEl.parentNode.removeChild(this._containerEl);
      }
      this._containerEl = null;

      if (this._overlayRoot && this._overlayRoot.parentNode) {
        this._overlayRoot.parentNode.removeChild(this._overlayRoot);
      }
      this._overlayRoot = null;
      if (
        this._styleEl &&
        this._styleEl.parentNode &&
        typeof document !== 'undefined' &&
        !document.querySelector('[data-aw-portals-ui]')
      ) {
        this._styleEl.parentNode.removeChild(this._styleEl);
      }
      this._styleEl = null;
    },

    _pickPortalPalette: function (requestedColor) {
      if (requestedColor) {
        const custom = createPaletteFromHex(requestedColor);
        if (custom) return custom;
      }
      if (this._paletteBag.length === 0) {
        for (let i = 0; i < PORTAL_PALETTES.length; i++) {
          this._paletteBag.push(i);
        }
        for (let i = this._paletteBag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = this._paletteBag[i];
          this._paletteBag[i] = this._paletteBag[j];
          this._paletteBag[j] = tmp;
        }
        if (this._paletteBag.length > 1 && this._paletteBag[this._paletteBag.length - 1] === this._lastPaletteIndex) {
          const swap = this._paletteBag[0];
          this._paletteBag[0] = this._paletteBag[this._paletteBag.length - 1];
          this._paletteBag[this._paletteBag.length - 1] = swap;
        }
      }
      const idx = this._paletteBag.pop();
      this._lastPaletteIndex = idx;
      return PORTAL_PALETTES[idx];
    },

    validateUrl: function (url) {
      return validatePortalUrl(url, { allowLocalhost: this.data.allowLocalhost });
    },

    validatePoint: function (point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      const viewerPos = this._getViewerPosition();
      const viewerDist = distXZ(point, viewerPos);
      if (viewerDist < this.data.minDistance) {
        return { valid: false, reason: 'too-close', message: REASON_MESSAGES['too-close'] };
      }
      if (viewerDist > this.data.maxDistance) {
        return { valid: false, reason: 'too-far', message: REASON_MESSAGES['too-far'] };
      }

      if (typeof this.validate === 'function') {
        let hookOk;
        try {
          hookOk = Boolean(this.validate({ x: point.x, y: point.y, z: point.z }));
        } catch {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      const spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (let i = 0; i < spawns.length; i++) {
        const spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          const spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(point, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      const people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (let j = 0; j < people.length; j++) {
        const personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          const personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(point, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      const portalsIter = this._portals.values();
      let next = portalsIter.next();
      while (!next.done) {
        const existing = next.value;
        const clearance = this.data.portalClearance * Math.max(1, existing.size || 1);
        if (!existing.hidden && distXZ(point, existing.position) < clearance) {
          return { valid: false, reason: 'portal-overlap', message: REASON_MESSAGES['portal-overlap'] };
        }
        next = portalsIter.next();
      }

      return { valid: true, reason: 'ok', message: REASON_MESSAGES.ok };
    },

    validateRemotePoint: function (point, options) {
      const opts = options || {};
      if (
        !point ||
        !Number.isFinite(point.x) ||
        !Number.isFinite(point.y) ||
        !Number.isFinite(point.z) ||
        Math.abs(point.x) > MAX_REMOTE_COORD ||
        Math.abs(point.y) > MAX_REMOTE_COORD ||
        Math.abs(point.z) > MAX_REMOTE_COORD
      ) {
        return { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] };
      }

      let groundY = this.data.groundY;
      if (typeof this.groundHeight === 'function') {
        let sampledY;
        try {
          sampledY =
            this.groundHeight.length <= 1
              ? this.groundHeight({ x: point.x, y: point.y, z: point.z })
              : this.groundHeight(point.x, point.z);
        } catch {
          sampledY = NaN;
        }
        if (!Number.isFinite(sampledY)) {
          try {
            sampledY = this.groundHeight(point.x, point.z);
          } catch {
            sampledY = NaN;
          }
        }
        if (!Number.isFinite(sampledY)) {
          return { valid: false, reason: 'invalid-terrain', message: REASON_MESSAGES['invalid-terrain'] };
        }
        groundY = sampledY;
      }

      if (Math.abs(point.y - groundY) > MAX_TERRAIN_DELTA) {
        return { valid: false, reason: 'invalid-terrain', message: REASON_MESSAGES['invalid-terrain'] };
      }

      const snapped = { x: point.x, y: groundY, z: point.z };

      if (typeof this.validate === 'function') {
        let hookOk;
        try {
          hookOk = Boolean(this.validate({ x: snapped.x, y: snapped.y, z: snapped.z }));
        } catch {
          hookOk = false;
        }
        if (!hookOk) {
          return { valid: false, reason: 'out-of-bounds', message: REASON_MESSAGES['out-of-bounds'] };
        }
      }

      const spawns = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-spawn]') : [];
      for (let i = 0; i < spawns.length; i++) {
        const spawnPos = getEntityWorldPosition(spawns[i], this._tmpVecA);
        if (spawnPos) {
          const spawnClear = getEntityClearance(spawns[i], this.data.spawnClearance, 'aw-spawn');
          if (distXZ(snapped, spawnPos) < spawnClear) {
            return { valid: false, reason: 'spawn-point', message: REASON_MESSAGES['spawn-point'] };
          }
        }
      }

      const people = this.el.querySelectorAll ? this.el.querySelectorAll('[aw-person]') : [];
      for (let j = 0; j < people.length; j++) {
        const personPos = getEntityWorldPosition(people[j], this._tmpVecA);
        if (personPos) {
          const personClear = getEntityClearance(people[j], this.data.personClearance, 'aw-person');
          if (distXZ(snapped, personPos) < personClear) {
            return { valid: false, reason: 'person', message: REASON_MESSAGES.person };
          }
        }
      }

      const ignoreKey = opts.ignoreRemoteKey || null;
      const portalsIter = this._portals.values();
      let next = portalsIter.next();
      while (!next.done) {
        const existing = next.value;
        const clearance = this.data.portalClearance * Math.max(1, existing.size || 1);
        if (!(ignoreKey && existing.remoteKey === ignoreKey) && distXZ(snapped, existing.position) < clearance) {
          return { valid: false, reason: 'portal-overlap', message: REASON_MESSAGES['portal-overlap'] };
        }
        next = portalsIter.next();
      }

      return { valid: true, reason: 'ok', message: REASON_MESSAGES.ok, point: snapped };
    },

    setAudienceAdapter: function (adapter) {
      if (!adapter || typeof adapter !== 'object') {
        this._audienceAdapter = null;
        return;
      }
      this._audienceAdapter = {
        allowAnyoneHere: Boolean(adapter.allowAnyoneHere),
        canConfirm: typeof adapter.canConfirm === 'function' ? adapter.canConfirm : null,
        allowFriends: adapter.allowFriends === true,
        resolveDefaultAudience:
          typeof adapter.resolveDefaultAudience === 'function' ? adapter.resolveDefaultAudience : null
      };
    },

    _resolveAudience: function (rawAudience, useDefaultAdapter) {
      const allowFriends = this._audienceAdapter && this._audienceAdapter.allowFriends;
      const allowAnyoneHere = Boolean(this._audienceAdapter && this._audienceAdapter.allowAnyoneHere);
      const hasExplicit = rawAudience !== undefined && rawAudience !== null && rawAudience !== '';
      if (hasExplicit) {
        return validateAudience(rawAudience, allowAnyoneHere, allowFriends);
      }
      if (useDefaultAdapter && this._audienceAdapter && this._audienceAdapter.resolveDefaultAudience) {
        let resolved;
        try {
          resolved = this._audienceAdapter.resolveDefaultAudience();
        } catch {
          resolved = 'only-me';
        }
        return validateAudience(resolved, allowAnyoneHere, allowFriends);
      }
      return validateAudience('only-me', allowAnyoneHere, allowFriends);
    },

    _countLocalPortals: function () {
      let count = 0;
      this._portals.forEach(function (p) {
        if (!p.isRemote && !p.isStatic) count++;
      });
      return count;
    },

    _countRemotePortals: function () {
      let count = 0;
      this._portals.forEach(function (p) {
        if (p.isRemote) count++;
      });
      return count;
    },

    isPlacing: function () {
      return Boolean(this._placing);
    },

    getPlacementState: function () {
      if (!this._placing) return null;
      return {
        url: this._placing.url,
        origin: this._placing.origin,
        title: this._placing.title,
        audience: this._placing.audience,
        audienceLabel: this._placing.audienceLabel,
        valid: Boolean(this._placing.validation && this._placing.validation.valid)
      };
    },

    getPortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        list.push(snapshotPortal(p));
      });
      return list;
    },

    getLocalPortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        if (!p.isRemote && !p.isStatic) list.push(snapshotPortal(p));
      });
      return list;
    },

    getStaticPortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        if (p.isStatic) list.push(snapshotPortal(p));
      });
      return list;
    },

    getRemotePortals: function () {
      const list = [];
      this._portals.forEach(function (p) {
        if (p.isRemote) list.push(snapshotPortal(p));
      });
      return list;
    },

    getSelectedPortalId: function () {
      return this._selectedPortalId;
    },

    selectPortal: function (id) {
      const portal = this._portals.get(id);
      if (!portal || portal.hidden || portal.isStatic) return false;
      if (this._selectedPortalId === id) return true;

      if (this._selectedPortalId) {
        const prev = this._portals.get(this._selectedPortalId);
        if (prev) {
          this._applyPortalSelectionState(prev, false);
        }
      }

      this._selectedPortalId = id;
      this._applyPortalSelectionState(portal, true);
      this._refreshRaycasters();

      this._emit('aw-portal-selected', {
        id: portal.id,
        url: portal.url,
        origin: portal.origin,
        title: portal.title,
        isRemote: Boolean(portal.isRemote),
        isStatic: Boolean(portal.isStatic)
      });
      return true;
    },

    deselectPortal: function () {
      if (!this._selectedPortalId) return false;
      const prevId = this._selectedPortalId;
      const prev = this._portals.get(prevId);
      this._selectedPortalId = null;
      if (prev) {
        this._applyPortalSelectionState(prev, false);
      }
      this._refreshRaycasters();
      this._emit('aw-portal-deselected', { id: prevId });
      return true;
    },

    _applyPortalSelectionState: function (portal, selected) {
      if (!portal) return;
      if (portal.actionBarEl) {
        portal.actionBarEl.setAttribute('visible', selected && !portal.hidden ? 'true' : 'false');
      }
      if (portal.deleteBtnEl) {
        portal.deleteBtnEl.setAttribute('class', selected && !portal.hidden ? 'aw-hit' : '');
      }
      this._refreshPortalCard(portal, Date.now());
    },

    areRemotePortalsHidden: function () {
      return Boolean(this._remotePortalsHidden);
    },

    setRemotePortalsHidden: function (hidden) {
      const nextHidden = Boolean(hidden);
      if (this._remotePortalsHidden === nextHidden) {
        return nextHidden;
      }
      this._remotePortalsHidden = nextHidden;
      const self = this;
      this._portals.forEach(function (portal) {
        if (portal.isRemote) {
          self._applyRemoteHiddenState(portal, nextHidden);
        }
      });
      if (nextHidden && this._confirmPortalId) {
        const confirming = this._portals.get(this._confirmPortalId);
        if (confirming && confirming.isRemote) {
          this.closeConfirm();
        }
      }
      if (nextHidden && this._selectedPortalId) {
        const selected = this._portals.get(this._selectedPortalId);
        if (selected && selected.isRemote) {
          this.deselectPortal();
        }
      }
      this._refreshRaycasters();
      return nextHidden;
    },

    upsertRemotePortal: function (cfg) {
      const opts = cfg || {};
      if (typeof opts.ownerId !== 'string' || !opts.ownerId.trim()) {
        return { ok: false, code: 'invalid-owner', message: 'Remote portal ownerId is required.' };
      }
      const ownerId = opts.ownerId.trim();
      const remoteKey =
        typeof opts.remoteKey === 'string' && opts.remoteKey.trim()
          ? opts.remoteKey.trim()
          : ownerId + ':' + String(opts.remoteId || '');
      if (!remoteKey || remoteKey === ownerId + ':') {
        return { ok: false, code: 'invalid-key', message: 'Remote portal identifier is required.' };
      }

      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const rotY = Number(opts.rotationY);
      if (!Number.isFinite(rotY)) {
        return { ok: false, code: 'invalid-rotation', message: 'Remote portal rotation must be finite.' };
      }

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        return { ok: false, code: 'expired', message: 'Remote portal TTL must be positive.' };
      }
      ttlSec = Math.max(1, ttlSec);

      const pointCheck = this.validateRemotePoint(opts.position, { ignoreRemoteKey: remoteKey });
      if (!pointCheck.valid) {
        return { ok: false, code: pointCheck.reason, message: pointCheck.message };
      }

      const title = sanitizeTitle(opts.title, urlCheck.hostname);
      const autoTitle = isDefaultPortalTitle(opts.title, urlCheck);
      const ownerLabel = isPeerIdOwnerLabel(opts.ownerLabel, ownerId) ? '' : sanitizeOwnerLabel(opts.ownerLabel, '');
      const now = Date.now();
      const existingId = this._remoteKeyToId.get(remoteKey);
      const existing = existingId ? this._portals.get(existingId) : null;

      if (existing && existing.isRemote) {
        const changedDest = existing.url !== urlCheck.url;
        const changedOrigin = existing.origin !== urlCheck.origin;
        const movedFar = distXZ(existing.position, pointCheck.point) > 0.25;
        if (changedDest && this._confirmPortalId === existing.id) this.closeConfirm();
        existing.url = urlCheck.url;
        existing.origin = urlCheck.origin;
        existing.hostname = urlCheck.hostname;
        existing.displayPath = urlCheck.displayPath;
        if (!autoTitle || changedDest || existing.autoTitle) {
          existing.title = title;
          existing.autoTitle = autoTitle;
        }
        existing.ownerLabel = ownerLabel;
        existing.position = { x: pointCheck.point.x, y: pointCheck.point.y, z: pointCheck.point.z };
        existing.rotationY = rotY;
        existing.expiresAt = now + ttlSec * 1000;
        if (changedDest || movedFar) {
          existing.createdAt = now;
          existing.wasOutside = false;
          existing.lastLocalZ = null;
          existing.lastViewerPos = null;
          existing.approachAccum = 0;
          existing.approachSide = 0;
          existing.zHistory.length = 0;
        }
        if (existing.el) {
          existing.el.setAttribute(
            'position',
            existing.position.x + ' ' + existing.position.y + ' ' + existing.position.z
          );
          existing.el.setAttribute('rotation', '0 ' + existing.rotationY * RAD2DEG + ' 0');
        }
        if (opts.vr !== undefined) {
          existing.vr = normalizeVrOption(opts.vr);
        }
        if (changedOrigin || opts.vr !== undefined) {
          this._initPortalVrStatus(existing);
        }
        if (changedOrigin) {
          this._clearPortalCustomModel(existing);
          this._resolveCustomPortalModel(existing);
        }
        if ((changedOrigin || changedDest) && existing.autoTitle) {
          this._resolvePortalTitle(existing);
        }
        this._refreshPortalCard(existing, now);
        return { ok: true, portal: snapshotPortal(existing), updated: true };
      }

      if (this._countRemotePortals() >= this.data.maxRemotePortals) {
        return { ok: false, code: 'max-remote-portals', message: REASON_MESSAGES['max-remote-portals'] };
      }

      const snap = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title,
        autoTitle,
        audience: opts.audience === 'friends' ? 'friends' : 'anyone-here',
        audienceLabel: opts.audience === 'friends' ? 'Friends' : 'Anyone here',
        ttl: ttlSec,
        position: pointCheck.point,
        rotationY: rotY,
        color: opts.color,
        vr: normalizeVrOption(opts.vr),
        isRemote: true,
        ownerId,
        ownerLabel,
        remoteKey,
        hidden: this._remotePortalsHidden
      });

      this._remoteKeyToId.set(remoteKey, snap.id);
      return { ok: true, portal: snap, updated: false };
    },

    removeRemotePortal: function (idOrKey, reason) {
      const id = this._remoteKeyToId.get(idOrKey) || idOrKey;
      const portal = this._portals.get(id);
      if (!portal || !portal.isRemote) return false;
      return this.dismissPortal(id, reason || 'remote-removed');
    },

    addStaticPortal: function (options) {
      const opts = options || {};
      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const rawPos = opts.position || {};
      const position = {
        x: Number.isFinite(rawPos.x) ? rawPos.x : 0,
        y: Number.isFinite(rawPos.y) ? rawPos.y : this.data.groundY,
        z: Number.isFinite(rawPos.z) ? rawPos.z : 0
      };
      const rotationY = Number.isFinite(opts.rotationY) ? opts.rotationY : 0;

      const snap = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: sanitizeTitle(opts.title, urlCheck.hostname),
        autoTitle: isDefaultPortalTitle(opts.title, urlCheck),
        subtitle: sanitizeSubtitle(opts.subtitle),
        color: opts.color || null,
        preview: typeof opts.preview === 'string' ? opts.preview.trim() : '',
        size: normalizeSizeOption(opts.size),
        vr: normalizeVrOption(opts.vr),
        model: normalizeModelOption(opts.model),
        walkEntry: normalizeWalkEntryOption(opts.walkEntry),
        name: sanitizeName(opts.name),
        audience: 'static',
        audienceLabel: '',
        ttl: Infinity,
        isStatic: true,
        position,
        rotationY
      });

      return { ok: true, portal: snap };
    },

    updateStaticPortal: function (id, options) {
      const portal = this._portals.get(id);
      if (!portal || !portal.isStatic) {
        return { ok: false, code: 'not-found', message: 'Static portal not found.' };
      }
      const opts = options || {};
      let urlChanged = false;
      let originChanged = false;
      let modelChanged = false;
      let previewChanged = false;
      let vrChanged = false;
      let nextUrlCheck = null;

      if (opts.url !== undefined) {
        const urlCheck = this.validateUrl(opts.url);
        if (!urlCheck.ok) {
          this._emitError(urlCheck.code, urlCheck.message, opts.url);
          return { ok: false, code: urlCheck.code, message: urlCheck.message };
        }
        urlChanged = portal.url !== urlCheck.url;
        originChanged = portal.origin !== urlCheck.origin;
        nextUrlCheck = urlCheck;
        portal.url = urlCheck.url;
        portal.origin = urlCheck.origin;
        portal.hostname = urlCheck.hostname;
        portal.displayPath = urlCheck.displayPath;
        if (urlChanged && this._confirmPortalId === portal.id) {
          this.closeConfirm();
        }
      }

      if (opts.title !== undefined) {
        const titleIsDefault = isDefaultPortalTitle(opts.title, nextUrlCheck || portal);
        if (!titleIsDefault) {
          portal.title = sanitizeTitle(opts.title, portal.hostname);
          portal.autoTitle = false;
          portal.resolvedTitleUrl = null;
        } else if (urlChanged || portal.resolvedTitleUrl !== portal.url) {
          portal.title = sanitizeTitle(opts.title, portal.hostname);
          portal.autoTitle = true;
          portal.resolvedTitleUrl = null;
        }
      } else if (urlChanged && (portal.autoTitle || portal.resolvedTitleUrl)) {
        portal.title = sanitizeTitle('', portal.hostname);
        portal.autoTitle = true;
        portal.resolvedTitleUrl = null;
      }
      if (opts.subtitle !== undefined) {
        portal.subtitle = sanitizeSubtitle(opts.subtitle);
      }
      if (opts.name !== undefined) {
        portal.name = sanitizeName(opts.name);
      }
      if (opts.walkEntry !== undefined) {
        portal.walkEntry = normalizeWalkEntryOption(opts.walkEntry);
      }
      if (opts.size !== undefined) {
        const nextSize = normalizeSizeOption(opts.size);
        if (nextSize !== portal.size) {
          portal.size = nextSize;
          if (portal.el) {
            portal.el.setAttribute('scale', nextSize + ' ' + nextSize + ' ' + nextSize);
          }
        }
      }
      if (
        opts.position &&
        Number.isFinite(opts.position.x) &&
        Number.isFinite(opts.position.y) &&
        Number.isFinite(opts.position.z)
      ) {
        const moved = distXZ(portal.position, opts.position) > 0.25;
        portal.position = { x: opts.position.x, y: opts.position.y, z: opts.position.z };
        if (portal.el) {
          portal.el.setAttribute('position', portal.position.x + ' ' + portal.position.y + ' ' + portal.position.z);
        }
        if (moved) {
          portal.wasOutside = false;
          portal.lastLocalZ = null;
          portal.lastViewerPos = null;
          portal.approachAccum = 0;
          portal.approachSide = 0;
          portal.zHistory.length = 0;
        }
      }
      if (Number.isFinite(opts.rotationY)) {
        portal.rotationY = opts.rotationY;
        if (portal.el) {
          portal.el.setAttribute('rotation', '0 ' + portal.rotationY * RAD2DEG + ' 0');
        }
      }
      if (opts.color !== undefined) {
        const nextPalette = this._pickPortalPalette(opts.color || null);
        if (nextPalette.primary !== portal.color) {
          portal.palette = nextPalette;
          portal.color = nextPalette.primary;
          this._applyPortalPaletteColors(portal, nextPalette);
        }
      }
      if (opts.preview !== undefined) {
        const nextPreview = typeof opts.preview === 'string' ? opts.preview.trim() : '';
        if (nextPreview !== portal.preview) {
          portal.preview = nextPreview;
          previewChanged = true;
        }
      }
      if (opts.model !== undefined) {
        const nextModel = normalizeModelOption(opts.model);
        if (nextModel !== portal.model) {
          portal.model = nextModel;
          modelChanged = true;
        }
      }
      if (opts.vr !== undefined) {
        const nextVr = normalizeVrOption(opts.vr);
        if (nextVr !== portal.vr) {
          portal.vr = nextVr;
          vrChanged = true;
        }
      }

      if (previewChanged) {
        this._loadPortalPreview(portal);
      }
      if (originChanged || vrChanged) {
        this._initPortalVrStatus(portal);
      }
      if (originChanged || modelChanged || (previewChanged && portal.model === 'auto')) {
        this._clearPortalCustomModel(portal);
        this._resolveCustomPortalModel(portal);
      }
      if (portal.autoTitle && (urlChanged || opts.title !== undefined)) {
        this._resolvePortalTitle(portal);
      }

      this._refreshPortalCard(portal, Date.now());
      return { ok: true, portal: snapshotPortal(portal), updated: true };
    },

    removeStaticPortal: function (id) {
      const portal = this._portals.get(id);
      if (!portal || !portal.isStatic) return false;
      return this.dismissPortal(id, 'static-removed', { force: true });
    },

    startPlacement: function (options) {
      const opts = options || {};
      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        this._showToast(urlCheck.message, true);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const hasExplicitAudience = opts.audience !== undefined && opts.audience !== null && opts.audience !== '';
      if (hasExplicitAudience) {
        const explicitCheck = this._resolveAudience(opts.audience, false);
        if (!explicitCheck.ok) {
          this._emitError(explicitCheck.code, explicitCheck.message, urlCheck.url);
          this._showToast(explicitCheck.message, true);
          return { ok: false, code: explicitCheck.code, message: explicitCheck.message };
        }
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        const limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached \u2014 remove one first.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        this._showToast(limitMsg, true);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      if (this._confirmPortalId) {
        this.closeConfirm();
      }
      if (this._selectedPortalId) {
        this.deselectPortal();
      }
      if (this._placing) {
        this.cancelPlacement('replaced');
      }

      const audienceCheck = this._resolveAudience(opts.audience, true);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        this._showToast(audienceCheck.message, true);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
        ttlSec = this.data.defaultTtl;
      }
      ttlSec = Math.max(10, ttlSec);

      this._exitPointerLock();
      const title = sanitizeTitle(opts.title, urlCheck.hostname);
      const autoTitle = isDefaultPortalTitle(opts.title, urlCheck);
      if (autoTitle) {
        this._probeHtmlTitleCached(urlCheck.url);
      }
      const initialPoint = this._getDefaultPreviewPoint();
      const viewerPos = this._getViewerPosition();
      const baseYaw = Math.atan2(viewerPos.x - initialPoint.x, viewerPos.z - initialPoint.z);

      this._placing = {
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title,
        autoTitle,
        color: opts.color || null,
        vr: normalizeVrOption(opts.vr),
        audience: audienceCheck.audience,
        audienceLabel: audienceCheck.label,
        ttl: ttlSec,
        point: initialPoint,
        yawOffset: 0,
        rotationY: baseYaw,
        validation: { valid: false, reason: 'invalid-point', message: REASON_MESSAGES['invalid-point'] },
        aimValid: true,
        manualPoint: false
      };

      this._buildPreviewEntity();
      this._applyPreviewState(initialPoint, true);
      this._renderPlacementHud();

      this._emit('aw-portal-placement-start', {
        url: this._placing.url,
        origin: this._placing.origin,
        title: this._placing.title,
        audience: this._placing.audience
      });

      return { ok: true };
    },

    cancelPlacement: function (reason) {
      if (!this._placing) return false;
      const cancelled = this._placing;
      this._placing = null;
      this._destroyPreviewEntity();
      this._clearPlacementHud();
      this._emit('aw-portal-placement-cancel', {
        reason: reason || 'user',
        url: cancelled.url,
        origin: cancelled.origin
      });
      return true;
    },

    rotatePreview: function (degrees) {
      if (!this._placing) return 0;
      let deg = Number(degrees);
      if (!Number.isFinite(deg)) deg = 15;
      this._placing.yawOffset += deg * DEG2RAD;
      this._syncPreviewTransform();
      return this._placing.rotationY;
    },

    setPreviewPoint: function (point) {
      if (!this._placing) {
        return { valid: false, reason: 'not-placing', message: 'No active portal placement.' };
      }
      this._placing.manualPoint = true;
      return this._applyPreviewState(point, true);
    },

    confirmPlacement: function () {
      if (!this._placing) return null;
      const state = this._placing;
      if (!state.aimValid) {
        this._emitError('aim-ground', REASON_MESSAGES['aim-ground'], state.url);
        this._showToast(REASON_MESSAGES['aim-ground'], true);
        return null;
      }

      const check = this.validatePoint(state.point);
      state.validation = check;
      this._updatePreviewVisuals();
      this._renderPlacementHud();

      if (!check.valid) {
        this._emitError('invalid-placement', check.message, state.url);
        this._showToast(check.message, true);
        return null;
      }

      if (
        state.audience !== 'only-me' &&
        (!this._audienceAdapter ||
          (this._audienceAdapter.canConfirm && !this._audienceAdapter.canConfirm(state.audience)))
      ) {
        state.audience = 'only-me';
        state.audienceLabel = 'Only me';
      }

      const placedResult = this._createPortalRecord({
        url: state.url,
        origin: state.origin,
        hostname: state.hostname,
        displayPath: state.displayPath,
        title: state.title,
        autoTitle: Boolean(state.autoTitle),
        color: state.color,
        vr: state.vr,
        audience: state.audience,
        audienceLabel: state.audienceLabel,
        ttl: state.ttl,
        position: { x: state.point.x, y: state.point.y, z: state.point.z },
        rotationY: state.rotationY
      });

      this._placing = null;
      this._destroyPreviewEntity();
      this._clearPlacementHud();
      return placedResult;
    },

    placePortal: function (options) {
      const opts = options || {};
      const urlCheck = this.validateUrl(opts.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, opts.url);
        return { ok: false, code: urlCheck.code, message: urlCheck.message };
      }

      const audienceCheck = this._resolveAudience(opts.audience, false);
      if (!audienceCheck.ok) {
        this._emitError(audienceCheck.code, audienceCheck.message, urlCheck.url);
        return { ok: false, code: audienceCheck.code, message: audienceCheck.message };
      }

      if (this._countLocalPortals() >= this.data.maxPortals) {
        const limitMsg = 'Maximum ' + this.data.maxPortals + ' active portals reached.';
        this._emitError('max-portals', limitMsg, urlCheck.url);
        return { ok: false, code: 'max-portals', message: limitMsg };
      }

      const point = opts.position || { x: 0, y: this.data.groundY, z: -3 };
      const check = this.validatePoint(point);
      if (!check.valid) {
        this._emitError('invalid-placement', check.message, urlCheck.url);
        return { ok: false, code: check.reason, message: check.message };
      }

      const viewerPos = this._getViewerPosition();
      const rotationY = Number.isFinite(opts.rotationY)
        ? opts.rotationY
        : Math.atan2(viewerPos.x - point.x, viewerPos.z - point.z);

      let ttlSec = Number(opts.ttl);
      if (!Number.isFinite(ttlSec) || ttlSec <= 0) ttlSec = this.data.defaultTtl;
      ttlSec = Math.max(10, ttlSec);

      const portal = this._createPortalRecord({
        url: urlCheck.url,
        origin: urlCheck.origin,
        hostname: urlCheck.hostname,
        displayPath: urlCheck.displayPath,
        title: sanitizeTitle(opts.title, urlCheck.hostname),
        autoTitle: isDefaultPortalTitle(opts.title, urlCheck),
        color: opts.color || null,
        vr: normalizeVrOption(opts.vr),
        audience: audienceCheck.audience,
        audienceLabel: audienceCheck.label,
        ttl: ttlSec,
        position: { x: point.x, y: point.y, z: point.z },
        rotationY
      });

      return { ok: true, portal };
    },

    openConfirm: function (id, method) {
      const portal = this._portals.get(id);
      if (!portal || portal.hidden || this._menuOpen) return false;
      if (this._selectedPortalId) {
        this.deselectPortal();
      }
      this._exitPointerLock();
      this.closeConfirm();
      this._confirmPortalId = id;
      this._confirmMethod = method || 'portal';
      this._emit('aw-portal-confirm-change', { open: true });
      this._renderConfirmDialog(portal, this._confirmMethod, false, null);
      if (this._isInVR()) {
        this._showVRConfirmPanel(portal);
      }
      return true;
    },

    closeConfirm: function () {
      if (this._confirmPortalId) this._emit('aw-portal-confirm-change', { open: false });
      this._confirmPortalId = null;
      this._confirmMethod = null;
      this._clearConfirmDialog();
      this._destroyVRConfirmPanel();
    },

    enterPortal: function (id, options) {
      const self = this;
      const opts = options || {};
      const portal = this._portals.get(id);
      if (!portal || portal.hidden) {
        return Promise.resolve({ ok: false, reason: 'not-found' });
      }

      const urlCheck = this.validateUrl(portal.url);
      if (!urlCheck.ok) {
        this._emitError(urlCheck.code, urlCheck.message, portal.url);
        return Promise.resolve({ ok: false, blocked: true, reason: urlCheck.code });
      }

      if (opts.confirm) {
        this.openConfirm(id, opts.method || 'api');
        return Promise.resolve({ ok: true, pendingConfirm: true });
      }

      if (this._selectedPortalId === id) {
        this.deselectPortal();
      }

      const method = opts.method || 'button';
      const snap = snapshotPortal(portal);
      const enterEvt = new CustomEvent('aw-portal-enter', {
        bubbles: true,
        cancelable: true,
        detail: {
          id: portal.id,
          url: portal.url,
          origin: portal.origin,
          title: portal.title,
          audience: portal.audience,
          method,
          isStatic: Boolean(portal.isStatic),
          vr: portal.vr,
          vrStatus: portal.vrStatus,
          name: portal.name || '',
          color: portal.color
        }
      });

      const allowed = this.el.dispatchEvent(enterEvt);
      if (!allowed) {
        this._handleNavigationBlocked(
          portal,
          'prevented',
          'Navigation was cancelled by the site. Use the direct link below if you still want to visit.'
        );
        return Promise.resolve({ ok: false, blocked: true, reason: 'prevented' });
      }

      this._navigating = true;
      const wasInVR = this._isInVR();
      this._saveReturnHint(portal, wasInVR);
      if (this._confirmPortalId === portal.id) {
        this._renderConfirmDialog(portal, method, true, 'Opening ' + portal.origin + '\u2026');
      }
      this._destroyVRConfirmPanel();

      const performNav = function () {
        let result;
        try {
          result = self.navigate(portal.url, snap);
        } catch {
          self._handleNavigationBlocked(
            portal,
            'error',
            'Browser blocked automatic navigation. Use the link below to open the destination directly.'
          );
          return { ok: false, blocked: true, reason: 'error' };
        }

        if (result === false) {
          self._handleNavigationBlocked(
            portal,
            'blocked',
            'Navigation was blocked. Use the link below to open the destination directly.'
          );
          return { ok: false, blocked: true, reason: 'blocked' };
        }

        if (self._navTimer) clearTimeout(self._navTimer);
        self._navTimer = setTimeout(function () {
          self._navTimer = null;
          if (!self._navigating) return;
          self._handleNavigationBlocked(
            portal,
            'timeout',
            'Automatic navigation did not complete. Use the direct link below to continue, or close to stay here.'
          );
        }, 1200);

        return { ok: true, url: portal.url, origin: portal.origin };
      };

      const xrSession = this._getActiveXRSession();
      if (xrSession && typeof xrSession.end === 'function') {
        return this._endXRSessionSafely(xrSession, 600).then(performNav);
      }
      return Promise.resolve(performNav());
    },

    dismissPortal: function (id, reason, options) {
      const portal = this._portals.get(id);
      if (!portal) return false;
      const force = Boolean(options && options.force === true);
      if (portal.isStatic && !force) return false;

      portal.modelToken++;
      portal.previewToken++;
      portal.vrProbeToken++;
      if (this._confirmPortalId === id) {
        this.closeConfirm();
      }
      if (this._selectedPortalId === id) {
        this._selectedPortalId = null;
      }

      this._portals.delete(id);
      if (portal.remoteKey && this._remoteKeyToId.get(portal.remoteKey) === id) {
        this._remoteKeyToId.delete(portal.remoteKey);
      }

      this._clearPortalCustomModel(portal);
      this._clearPortalPreview(portal);
      if (portal.proceduralVisuals && portal.proceduralVisuals.group) {
        disposeObject3D(portal.proceduralVisuals.group, false);
      }
      if (portal.selectionHalo && portal.selectionHalo.mesh) {
        disposeObject3D(portal.selectionHalo.mesh, false);
      }
      if (portal.hitMesh) {
        disposeObject3D(portal.hitMesh, false);
      }
      if (portal.nameplateObj && portal.nameplateObj.group) {
        disposeObject3D(portal.nameplateObj.group, false);
      }
      if (portal.deletePillObj && portal.deletePillObj.group) {
        disposeObject3D(portal.deletePillObj.group, false);
      }
      disposeResources(portal.textures);

      if (portal.el && portal.el.parentNode) {
        portal.el.parentNode.removeChild(portal.el);
      }
      this._refreshRaycasters();

      const dismissDetail = {
        id: portal.id,
        url: portal.url,
        origin: portal.origin,
        title: portal.title,
        audience: portal.audience,
        reason: reason || 'user'
      };
      if (portal.isRemote) {
        dismissDetail.isRemote = true;
        dismissDetail.ownerId = portal.ownerId;
        dismissDetail.remoteKey = portal.remoteKey;
      }
      if (portal.isStatic) {
        dismissDetail.isStatic = true;
      }
      this._emit('aw-portal-dismissed', dismissDetail);

      return true;
    },

    dismissAll: function (reason, options) {
      let dismissReason = reason;
      let opts = options;
      if (reason && typeof reason === 'object') {
        opts = reason;
        dismissReason = opts.reason || 'api';
      }
      const includeStatic = Boolean(opts && opts.includeStatic === true);
      const ids = Array.from(this._portals.keys());
      let dismissed = 0;
      for (let i = 0; i < ids.length; i++) {
        const portal = this._portals.get(ids[i]);
        if (!portal) continue;
        if (portal.isStatic && !includeStatic) continue;
        if (this.dismissPortal(ids[i], dismissReason || 'api', includeStatic ? { force: true } : null)) {
          dismissed++;
        }
      }
      return dismissed;
    },

    tick: function (time, delta) {
      if (!this._titleProbesReady) {
        this._titleProbeTicks += 1;
        if (this._titleProbeTicks >= 2) {
          this._titleProbesReady = true;
          this._flushPendingTitleProbes();
        }
      }
      const now = Date.now();
      const dt = Math.min(0.1, (delta || 16) / 1000);
      const tSec = (time || 0) * 0.001;

      if (this._placing) {
        this._tickPlacement(tSec, dt);
      }

      if (this._portals.size > 0) {
        this._tickPortals(now, tSec, dt);
      }
    },

    _tickPlacement: function (tSec) {
      if (!this._placing) return;

      if (!this._placing.manualPoint) {
        const aim = this._computeAimPoint();
        if (aim) {
          this._applyPreviewState(aim.point, aim.aimValid);
        }
      } else {
        const recheck = this.validatePoint(this._placing.point);
        if (recheck.valid !== this._placing.validation.valid || recheck.reason !== this._placing.validation.reason) {
          this._placing.validation = recheck;
          this._updatePreviewVisuals();
          this._renderPlacementHud();
        }
      }

      if (this._preview && this._preview.ghost && this._preview.ghost.ghostMat) {
        this._preview.ghost.ghostMat.uniforms.uTime.value = tSec;
      }
    },

    _computeAimPoint: function () {
      const groundY = this.data.groundY;

      if (this._isInVR()) {
        const otherHand = this._activeHand === 'right' ? 'left' : 'right';
        let ctrlRay;
        if (this._connectedHands[this._activeHand]) {
          ctrlRay = this._getControllerRay(this._activeHand);
        } else if (this._connectedHands[otherHand]) {
          ctrlRay = this._getControllerRay(otherHand);
        } else {
          ctrlRay = this._getControllerRay(this._activeHand) || this._getControllerRay(otherHand);
        }
        if (ctrlRay) {
          return this._rayToGroundAim(ctrlRay.origin, ctrlRay.direction, groundY);
        }

        const vrCamRay = this._getCameraForwardRay();
        if (vrCamRay) {
          return this._rayToGroundAim(vrCamRay.origin, vrCamRay.direction, groundY);
        }
      }

      if (this._hasPointerAim && this._raycaster && this.el.camera) {
        this._raycaster.setFromCamera(this._pointerNdc, this.el.camera);
        return this._rayToGroundAim(this._raycaster.ray.origin, this._raycaster.ray.direction, groundY);
      }

      return { point: this._getDefaultPreviewPoint(), aimValid: true };
    },

    _rayToGroundAim: function (origin, direction, groundY) {
      const hit = intersectGroundPlane(origin, direction, groundY);
      if (hit) {
        return { point: { x: hit.x, y: groundY, z: hit.z }, aimValid: true };
      }

      const horizLen = Math.hypot(direction.x, direction.z);
      const dx = horizLen > 1e-4 ? direction.x / horizLen : 0;
      const dz = horizLen > 1e-4 ? direction.z / horizLen : -1;
      const fallbackDist = Math.min(this.data.maxDistance, 6);
      return {
        point: {
          x: origin.x + dx * fallbackDist,
          y: groundY,
          z: origin.z + dz * fallbackDist
        },
        aimValid: false
      };
    },

    _applyPreviewState: function (point, aimValid) {
      if (!this._placing) return { valid: false, reason: 'not-placing', message: 'Not placing.' };

      const prevValid = this._placing.validation.valid;
      const prevReason = this._placing.validation.reason;
      const prevAimValid = this._placing.aimValid;

      this._placing.point = { x: point.x, y: point.y, z: point.z };
      this._placing.aimValid = aimValid !== false;
      if (this._placing.aimValid && typeof this.groundHeight === 'function') {
        let height;
        try {
          height = this.groundHeight(this._placing.point);
        } catch {
          height = null;
        }
        if (Number.isFinite(height)) this._placing.point.y = height;
        else this._placing.aimValid = false;
      }

      let validation;
      if (!this._placing.aimValid) {
        validation = { valid: false, reason: 'aim-ground', message: REASON_MESSAGES['aim-ground'] };
      } else {
        validation = this.validatePoint(this._placing.point);
      }
      this._placing.validation = validation;

      this._syncPreviewTransform();

      if (
        prevValid !== validation.valid ||
        prevReason !== validation.reason ||
        prevAimValid !== this._placing.aimValid
      ) {
        this._updatePreviewVisuals();
        this._renderPlacementHud();
      }
      return validation;
    },

    _syncPreviewTransform: function () {
      if (!this._placing || !this._preview) return;
      const viewerPos = this._getViewerPosition();
      const p = this._placing.point;
      const faceYaw = Math.atan2(viewerPos.x - p.x, viewerPos.z - p.z);
      this._placing.rotationY = faceYaw + this._placing.yawOffset;

      this._preview.rootEl.setAttribute('position', p.x + ' ' + p.y + ' ' + p.z);
      this._preview.rootEl.setAttribute('rotation', '0 ' + this._placing.rotationY * RAD2DEG + ' 0');
    },

    _buildPreviewEntity: function () {
      this._destroyPreviewEntity();
      const self = this;
      const root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-preview', '');

      const ghost = buildPreviewGhostVisuals();
      root.setObject3D('aw-preview-ghost', ghost.group);

      const textures = [];
      const reasonTex = createCanvasTexture(640, 112, function () {});
      if (reasonTex) textures.push(reasonTex);
      const reasonObj = createDoubleSidedTexturedGroup(1.36, 0.24, reasonTex, 1);
      const reasonEl = document.createElement('a-entity');
      reasonEl.setAttribute('position', '0 ' + PORTAL_NAMEPLATE_Y + ' 0');
      reasonEl.setAttribute('visible', 'false');
      reasonEl.setObject3D('mesh', reasonObj.group);
      root.appendChild(reasonEl);

      const vrBar = document.createElement('a-entity');
      vrBar.setAttribute('position', '0 ' + (PORTAL_ACTION_BAR_Y - 0.02) + ' 0.04');
      vrBar.setAttribute('visible', this._isInVR() ? 'true' : 'false');

      const makeVRBtn = function (label, x, bg, border, fg, onClick) {
        const bTex = createCanvasTexture(220, 84, function (ctx, w, h) {
          drawGlassPillTexture(ctx, w, h, label, bg, border, fg);
        });
        if (bTex) textures.push(bTex);
        const btn = document.createElement('a-plane');
        btn.setAttribute('class', 'aw-hit');
        btn.setAttribute('data-aw-portal-preview-btn', 'true');
        btn.setAttribute('width', '0.36');
        btn.setAttribute('height', '0.135');
        btn.setAttribute('position', x + ' 0 0');
        btn.setAttribute('material', 'shader: flat; transparent: true; side: double');
        applyPlaneCanvasTexture(btn, bTex, 1);
        btn.addEventListener('click', function (evt) {
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          onClick();
        });
        vrBar.appendChild(btn);
        return btn;
      };

      makeVRBtn('-15\u00b0', -0.42, 'rgba(14,22,36,0.92)', '#5ef5cf', '#eef6ff', function () {
        self.rotatePreview(-15);
      });
      makeVRBtn('+15\u00b0', 0, 'rgba(14,22,36,0.92)', '#5ef5cf', '#eef6ff', function () {
        self.rotatePreview(15);
      });
      makeVRBtn('Cancel', 0.42, 'rgba(56,14,24,0.92)', COLOR_INVALID, '#ffd6dc', function () {
        self.cancelPlacement('user');
      });

      root.appendChild(vrBar);
      this._containerEl.appendChild(root);

      this._preview = {
        rootEl: root,
        ghost,
        reasonEl,
        reasonObj,
        reasonTex,
        vrBarEl: vrBar,
        textures
      };

      this._updatePreviewVisuals();
    },

    _updatePreviewVisuals: function () {
      if (!this._preview || !this._placing) return;
      const valid = Boolean(this._placing.validation && this._placing.validation.valid);
      const isShared = this._placing.audience !== 'only-me';
      const hex = !valid ? COLOR_INVALID : isShared ? COLOR_SHARED : COLOR_VALID;
      const rgb = hexToVec3(hex);

      const ghost = this._preview.ghost;
      if (ghost) {
        ghost.ghostMat.uniforms.uColor.value.copy(rgb);
        ghost.ghostMat.uniforms.uInvalid.value = valid ? 0 : 1;
        ghost.footMat.color.set(hex);
        ghost.arrowMat.color.set(hex);
      }

      if (this._preview.reasonEl && this._preview.reasonTex) {
        if (!valid && this._placing.validation && this._placing.validation.message) {
          drawPreviewReasonPill(this._preview.reasonTex.ctx, 640, 112, this._placing.validation.message);
          this._preview.reasonTex.texture.needsUpdate = true;
          this._preview.reasonEl.setAttribute('visible', 'true');
          this._preview.reasonEl.setAttribute(
            'position',
            this._isInVR() ? '0 ' + (PORTAL_NAMEPLATE_SELECTED_Y - 0.02) + ' 0' : '0 ' + PORTAL_NAMEPLATE_Y + ' 0'
          );
        } else {
          this._preview.reasonEl.setAttribute('visible', 'false');
        }
      }

      if (this._preview.vrBarEl) {
        this._preview.vrBarEl.setAttribute('visible', this._isInVR() ? 'true' : 'false');
      }
    },

    _destroyPreviewEntity: function () {
      if (!this._preview) return;
      if (this._preview.ghost && this._preview.ghost.group) {
        disposeObject3D(this._preview.ghost.group, false);
      }
      if (this._preview.reasonObj && this._preview.reasonObj.group) {
        disposeObject3D(this._preview.reasonObj.group, false);
      }
      if (this._preview.rootEl && this._preview.rootEl.parentNode) {
        this._preview.rootEl.parentNode.removeChild(this._preview.rootEl);
      }
      disposeResources(this._preview.textures);
      this._preview = null;
    },

    _evictGlbCacheIfNeeded: function () {
      if (this._glbCache.size < PORTAL_GLB_CACHE_LIMIT) return;
      let oldestKey = null;
      let oldestAt = Infinity;
      this._glbCache.forEach(function (entry, key) {
        if (entry && entry.status !== 'loading' && (entry.at || 0) < oldestAt) {
          oldestAt = entry.at || 0;
          oldestKey = key;
        }
      });
      if (oldestKey !== null) {
        const victim = this._glbCache.get(oldestKey);
        if (victim && victim.scene) {
          disposeObject3D(victim.scene, true);
        }
        this._glbCache.delete(oldestKey);
      }
    },

    _fetchGlbCached: function (glbUrl) {
      const self = this;
      if (!glbUrl || !this._gltfLoader || typeof fetch !== 'function') {
        return Promise.resolve(null);
      }

      const now = Date.now();
      const cached = this._glbCache.get(glbUrl);
      if (cached) {
        if (cached.status === 'loaded') {
          cached.at = now;
          return Promise.resolve(cached);
        }
        if (cached.status === 'loading') {
          return cached.promise;
        }
        if (cached.status === 'missing' && now - cached.at < PORTAL_GLB_MISSING_TTL_MS) {
          return Promise.resolve(null);
        }
      }

      this._evictGlbCacheIfNeeded();

      const promise = new Promise(function (resolve) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) self._activeFetches.add(controller);

        let settled = false;
        const finish = function (entry) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (controller) self._activeFetches.delete(controller);
          if (self._destroyed) {
            if (entry && entry.scene) disposeObject3D(entry.scene, true);
            resolve(null);
            return;
          }
          if (entry && entry.scene) {
            const stored = { status: 'loaded', scene: entry.scene, animations: entry.animations || [], at: Date.now() };
            self._glbCache.set(glbUrl, stored);
            resolve(stored);
          } else {
            self._glbCache.set(glbUrl, { status: 'missing', at: Date.now() });
            resolve(null);
          }
        };

        const timer = setTimeout(function () {
          if (controller) {
            try {
              controller.abort();
            } catch {}
          }
          finish(null);
        }, PORTAL_GLB_TIMEOUT_MS);

        const fetchOpts = { mode: 'cors', credentials: 'omit' };
        if (controller) fetchOpts.signal = controller.signal;

        fetch(glbUrl, fetchOpts)
          .then(function (res) {
            if (!res || !res.ok) {
              finish(null);
              return null;
            }
            return res.arrayBuffer();
          })
          .then(function (buffer) {
            if (!buffer || buffer.byteLength < 12 || self._destroyed || !self._gltfLoader) {
              finish(null);
              return;
            }
            const view = new DataView(buffer);
            const magic = view.getUint32(0, true);
            const firstByte = view.getUint8(0);
            if (magic !== 0x46546c67 && firstByte !== 0x7b) {
              finish(null);
              return;
            }
            let basePath;
            try {
              basePath = new URL('./', glbUrl).href;
            } catch {
              basePath = '';
            }
            self._gltfLoader.parse(
              buffer,
              basePath,
              function (gltf) {
                const sceneRoot = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
                if (!sceneRoot) {
                  finish(null);
                  return;
                }
                let hasRenderable = false;
                sceneRoot.traverse(function (obj) {
                  if (obj.isMesh || obj.isPoints || obj.isLine) hasRenderable = true;
                });
                if (!hasRenderable) {
                  disposeObject3D(sceneRoot, true);
                  finish(null);
                  return;
                }
                finish({ scene: sceneRoot, animations: gltf.animations || [] });
              },
              function () {
                finish(null);
              }
            );
          })
          .catch(function () {
            finish(null);
          });
      });

      this._glbCache.set(glbUrl, { status: 'loading', promise, at: now });
      return promise;
    },

    _clearPortalCustomModel: function (portal) {
      if (!portal) return;
      if (portal.mixer) {
        portal.mixer.stopAllAction();
        if (portal.customScene) {
          portal.mixer.uncacheRoot(portal.customScene);
        }
        portal.mixer = null;
      }
      if (portal.customScene && portal.customHolder) {
        portal.customHolder.remove(portal.customScene);
      }
      portal.customScene = null;
      portal.customBlend = 0;
      portal.hasCustomModel = false;
      portal.modelSource = 'procedural';
      portal.modelUrl = null;
      if (portal.proceduralVisuals && portal.proceduralVisuals.group) {
        portal.proceduralVisuals.group.visible = true;
      }
    },

    _mountPortalCustomModel: function (portal, entry, source, url) {
      if (!portal || !entry || !entry.scene || !portal.customHolder) return;
      const cloned = cloneGltfScene(entry.scene);
      if (!cloned) return;
      cloned.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(cloned);
      if (Number.isFinite(box.min.y) && box.min.y < -0.12) {
        cloned.position.y += -box.min.y;
        cloned.updateMatrixWorld(true);
      }
      portal.customScene = cloned;
      portal.customHolder.add(cloned);
      portal.customHolder.scale.setScalar(0.92);
      portal.hasCustomModel = true;
      portal.customBlend = 0.01;
      portal.modelSource = source;
      portal.modelUrl = url;
      if (portal.selectionHalo && portal.selectionHalo.material) {
        const haloColor = portal.isStatic && portal.palette ? portal.palette.primary : COLOR_VALID;
        portal.selectionHalo.material.uniforms.uColor.value.copy(hexToVec3(haloColor));
      }
      this._refreshPortalCard(portal, Date.now());

      if (entry.animations && entry.animations.length > 0 && THREE.AnimationMixer) {
        const mixer = new THREE.AnimationMixer(cloned);
        for (let i = 0; i < entry.animations.length; i++) {
          mixer.clipAction(entry.animations[i]).play();
        }
        portal.mixer = mixer;
      }

      this._emit('aw-portal-model-loaded', {
        id: portal.id,
        url: portal.url,
        modelUrl: portal.modelUrl,
        object3D: cloned,
        el: portal.el || null
      });
    },

    _applyPortalPaletteColors: function (portal, palette) {
      if (!portal || !palette) return;
      const colorA = hexToVec3(palette.primary);
      const colorB = hexToVec3(palette.secondary);
      const colorCore = hexToVec3(palette.core);
      if (portal.proceduralVisuals && portal.proceduralVisuals.materials) {
        const mats = portal.proceduralVisuals.materials;
        for (let i = 0; i < mats.length; i++) {
          const u = mats[i].uniforms;
          if (u.uColorA) u.uColorA.value.copy(colorA);
          if (u.uColorB) u.uColorB.value.copy(colorB);
          if (u.uColorCore) u.uColorCore.value.copy(colorCore);
        }
      }
      if (portal.selectionHalo && portal.selectionHalo.material) {
        portal.selectionHalo.material.uniforms.uColor.value.copy(colorA);
      }
    },

    _clearPortalPreview: function (portal) {
      if (!portal) return;
      portal.previewToken++;
      portal.previewLoaded = false;
      portal.previewBlend = 0;
      if (portal.proceduralVisuals && portal.proceduralVisuals.interiorMat) {
        const u = portal.proceduralVisuals.interiorMat.uniforms;
        u.uPreviewMap.value = getEmptyPreviewTexture();
        u.uHasPreview.value = 0;
        u.uPreviewAspect.value = PORTAL_WIDTH / PORTAL_HEIGHT;
      }
      if (portal.previewTexture && portal.previewTexture !== EMPTY_PREVIEW_TEXTURE) {
        if (typeof portal.previewTexture.dispose === 'function') {
          portal.previewTexture.dispose();
        }
      }
      portal.previewTexture = null;
    },

    _loadPortalPreview: function (portal) {
      const self = this;
      this._clearPortalPreview(portal);
      if (!portal || !portal.preview || !this._textureLoader) return;
      const resolvedUrl = resolveAssetUrl(portal.preview, this.data.allowLocalhost);
      if (!resolvedUrl) return;
      const token = ++portal.previewToken;
      this._textureLoader.load(
        resolvedUrl,
        function (tex) {
          if (self._destroyed || !self._portals.has(portal.id) || portal.previewToken !== token) {
            if (tex && typeof tex.dispose === 'function') tex.dispose();
            return;
          }
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = 4;
          tex.needsUpdate = true;
          const img = tex.image;
          const aspect = img && img.width && img.height ? img.width / img.height : PORTAL_WIDTH / PORTAL_HEIGHT;
          portal.previewTexture = tex;
          portal.previewLoaded = true;
          portal.previewBlend = 0.02;
          if (portal.proceduralVisuals && portal.proceduralVisuals.interiorMat) {
            const u = portal.proceduralVisuals.interiorMat.uniforms;
            u.uPreviewMap.value = tex;
            u.uPreviewAspect.value = aspect;
            u.uHasPreview.value = portal.previewBlend;
          }
        },
        undefined,
        function () {}
      );
    },

    _evictVrProbeCacheIfNeeded: function () {
      if (this._vrProbeCache.size < VR_PROBE_CACHE_LIMIT) return;
      let oldestKey = null;
      let oldestAt = Infinity;
      this._vrProbeCache.forEach(function (entry, key) {
        if (entry && entry.status !== 'loading' && (entry.at || 0) < oldestAt) {
          oldestAt = entry.at || 0;
          oldestKey = key;
        }
      });
      if (oldestKey !== null) {
        this._vrProbeCache.delete(oldestKey);
      }
    },

    _evictHtmlTitleCacheIfNeeded: function () {
      if (this._htmlTitleCache.size < VR_PROBE_CACHE_LIMIT) return;
      let oldestKey = null;
      let oldestAt = Infinity;
      this._htmlTitleCache.forEach(function (entry, key) {
        if (entry && entry.status !== 'loading' && (entry.at || 0) < oldestAt) {
          oldestAt = entry.at || 0;
          oldestKey = key;
        }
      });
      if (oldestKey !== null) {
        this._htmlTitleCache.delete(oldestKey);
      }
    },

    _probeOriginVrCached: function (origin) {
      const self = this;
      if (!origin || typeof fetch !== 'function') {
        return Promise.resolve({ status: 'unknown', title: null });
      }

      const now = Date.now();
      const cached = this._vrProbeCache.get(origin);
      if (cached) {
        if (cached.status === 'loading') {
          return cached.promise;
        }
        if (cached.probed) {
          if (cached.status === 'vr') {
            cached.at = now;
            return Promise.resolve({ status: 'vr', title: cached.title || null });
          }
          if (cached.status === 'unknown' && now - cached.at < VR_PROBE_UNKNOWN_TTL_MS) {
            return Promise.resolve({ status: 'unknown', title: cached.title || null });
          }
        }
      }

      let probeUrl;
      try {
        probeUrl = new URL('/world.json', origin).href;
      } catch {
        return Promise.resolve({ status: 'unknown', title: null });
      }
      const check = this.validateUrl(probeUrl);
      if (!check.ok) {
        return Promise.resolve({ status: 'unknown', title: null });
      }

      this._evictVrProbeCacheIfNeeded();

      const promise = new Promise(function (resolve) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) self._activeFetches.add(controller);

        let settled = false;
        const finish = function (status, title) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (controller) self._activeFetches.delete(controller);
          const cleanTitle = typeof title === 'string' && title ? title : null;
          if (!self._destroyed) {
            const current = self._vrProbeCache.get(origin);
            const finalStatus = current && current.status === 'vr' ? 'vr' : status;
            const finalTitle = cleanTitle || (current && current.title ? current.title : null);
            self._vrProbeCache.set(origin, { status: finalStatus, title: finalTitle, probed: true, at: Date.now() });
            resolve({ status: finalStatus, title: finalTitle });
          } else {
            resolve({ status, title: cleanTitle });
          }
        };

        const timer = setTimeout(function () {
          if (controller) {
            try {
              controller.abort();
            } catch {}
          }
          finish('unknown', null);
        }, VR_PROBE_TIMEOUT_MS);

        const fetchOpts = { mode: 'cors', credentials: 'omit' };
        if (controller) fetchOpts.signal = controller.signal;

        fetch(check.url, fetchOpts)
          .then(function (res) {
            if (!res || res.status !== 200) {
              finish('unknown', null);
              return null;
            }
            return res.json();
          })
          .then(function (data) {
            if (data && typeof data === 'object') {
              const rawName =
                typeof data.name === 'string' && data.name.trim()
                  ? data.name
                  : typeof data.title === 'string'
                    ? data.title
                    : '';
              const worldTitle = rawName ? sanitizeTitle(rawName, '') : null;
              finish('vr', worldTitle);
            } else {
              finish('unknown', null);
            }
          })
          .catch(function () {
            finish('unknown', null);
          });
      });

      this._vrProbeCache.set(origin, {
        status: 'loading',
        title: cached && cached.title ? cached.title : null,
        probed: false,
        promise,
        at: now
      });
      return promise;
    },

    _probeHtmlTitleCached: function (targetUrl) {
      const self = this;
      if (!targetUrl || typeof fetch !== 'function') {
        return Promise.resolve(null);
      }

      const check = this.validateUrl(targetUrl);
      if (!check.ok) {
        return Promise.resolve(null);
      }
      const hashIdx = check.url.indexOf('#');
      const key = hashIdx >= 0 ? check.url.slice(0, hashIdx) : check.url;
      const now = Date.now();
      const cached = this._htmlTitleCache.get(key);
      if (cached) {
        if (cached.status === 'loading') {
          return cached.promise;
        }
        if (cached.title) {
          cached.at = now;
          return Promise.resolve(cached.title);
        }
        if (now - cached.at < VR_PROBE_UNKNOWN_TTL_MS) {
          return Promise.resolve(null);
        }
      }

      this._evictHtmlTitleCacheIfNeeded();

      const promise = new Promise(function (resolve) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        if (controller) self._activeFetches.add(controller);

        let settled = false;
        const finish = function (title) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (controller) self._activeFetches.delete(controller);
          const clean = typeof title === 'string' && title ? title : null;
          if (!self._destroyed) {
            self._htmlTitleCache.set(key, { status: 'done', title: clean, at: Date.now() });
          }
          resolve(clean);
        };

        const timer = setTimeout(function () {
          if (controller) {
            try {
              controller.abort();
            } catch {}
          }
          finish(null);
        }, VR_PROBE_TIMEOUT_MS);

        const fetchOpts = { mode: 'cors', credentials: 'omit' };
        if (controller) fetchOpts.signal = controller.signal;

        fetch(key, fetchOpts)
          .then(function (res) {
            if (!res || !res.ok) {
              finish(null);
              return null;
            }
            const ctype =
              (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || '';
            if (ctype && !/html/i.test(ctype)) {
              finish(null);
              return null;
            }
            if (res.body && typeof res.body.getReader === 'function' && typeof TextDecoder === 'function') {
              const reader = res.body.getReader();
              const decoder = new TextDecoder('utf-8');
              let text = '';
              const pump = function () {
                return reader.read().then(function (chunk) {
                  if (settled) {
                    try {
                      reader.cancel();
                    } catch {}
                    return null;
                  }
                  if (chunk && chunk.value) {
                    text += decoder.decode(chunk.value, { stream: !chunk.done });
                  }
                  if (chunk.done || text.length >= 65536 || /<\/title>/i.test(text)) {
                    try {
                      reader.cancel();
                    } catch {}
                    return text;
                  }
                  return pump();
                });
              };
              return pump();
            }
            return res.text();
          })
          .then(function (html) {
            if (!html) {
              finish(null);
              return;
            }
            finish(extractHtmlTitle(html));
          })
          .catch(function () {
            finish(null);
          });
      });

      this._htmlTitleCache.set(key, { status: 'loading', title: null, promise, at: now });
      return promise;
    },

    _applyResolvedTitle: function (portal, title) {
      if (!portal || !portal.autoTitle || !title) return;
      const clean = sanitizeTitle(title, '');
      if (!clean || isDefaultPortalTitle(clean, portal)) return;
      portal.title = clean;
      portal.autoTitle = false;
      portal.resolvedTitleUrl = portal.url;
      this._refreshPortalCard(portal, Date.now());
      this._refreshOpenConfirmIfPortal(portal);
      this._emit('aw-portal-updated', snapshotPortal(portal));
    },

    _flushPendingTitleProbes: function () {
      if (this._destroyed || !this._pendingTitleProbes || this._pendingTitleProbes.size === 0) return;
      const ids = Array.from(this._pendingTitleProbes);
      this._pendingTitleProbes.clear();
      for (let i = 0; i < ids.length; i++) {
        const portal = this._portals.get(ids[i]);
        if (portal && portal.autoTitle) {
          this._resolvePortalTitle(portal);
        }
      }
    },

    _resolvePortalTitle: function (portal) {
      const self = this;
      if (!portal || !portal.autoTitle) return;
      if (!this._titleProbesReady) {
        this._pendingTitleProbes.add(portal.id);
        return;
      }
      const token = ++portal.titleProbeToken;
      const targetOrigin = portal.origin;
      const targetUrl = portal.url;

      const tryWorldJsonFallback = function () {
        if (self._destroyed || !self._portals.has(portal.id) || portal.titleProbeToken !== token) return;
        if (!portal.autoTitle || portal.origin !== targetOrigin) return;
        self._probeOriginVrCached(targetOrigin).then(function (meta) {
          if (self._destroyed || !self._portals.has(portal.id) || portal.titleProbeToken !== token) return;
          if (!portal.autoTitle || portal.origin !== targetOrigin) return;
          if (meta && meta.title) {
            self._applyResolvedTitle(portal, meta.title);
          }
        });
      };

      this._probeHtmlTitleCached(targetUrl).then(function (htmlTitle) {
        if (self._destroyed || !self._portals.has(portal.id) || portal.titleProbeToken !== token) return;
        if (!portal.autoTitle || portal.url !== targetUrl) return;
        const clean = htmlTitle ? sanitizeTitle(htmlTitle, '') : '';
        if (clean && !isDefaultPortalTitle(clean, portal)) {
          self._applyResolvedTitle(portal, clean);
        } else {
          tryWorldJsonFallback();
        }
      });
    },

    _refreshOpenConfirmIfPortal: function (portal) {
      if (!portal || this._confirmPortalId !== portal.id || this._navigating) return;
      this._renderConfirmDialog(portal, this._confirmMethod || 'portal', false, null);
      if (this._isInVR()) {
        this._showVRConfirmPanel(portal);
      }
    },

    _markPortalVrConfirmed: function (portal) {
      if (!portal) return;
      if (portal.origin) {
        const existing = this._vrProbeCache.get(portal.origin);
        this._vrProbeCache.set(portal.origin, {
          status: 'vr',
          title: existing && existing.title ? existing.title : null,
          probed: Boolean(existing && existing.probed),
          at: Date.now()
        });
      }
      if (portal.vr === 'auto' && portal.vrStatus !== 'vr') {
        portal.vrStatus = 'vr';
        this._refreshOpenConfirmIfPortal(portal);
      }
    },

    _initPortalVrStatus: function (portal) {
      const self = this;
      if (!portal) return;
      const token = ++portal.vrProbeToken;

      if (portal.vr === 'true') {
        portal.vrStatus = 'vr';
        this._refreshOpenConfirmIfPortal(portal);
        return;
      }
      if (portal.vr === 'false') {
        portal.vrStatus = 'non-vr';
        this._refreshOpenConfirmIfPortal(portal);
        return;
      }

      const sameOrigin = typeof window !== 'undefined' && window.location && window.location.origin === portal.origin;
      if (sameOrigin || portal.modelSource === 'destination') {
        portal.vrStatus = 'vr';
        this._refreshOpenConfirmIfPortal(portal);
        return;
      }

      const cached = this._vrProbeCache.get(portal.origin);
      if (cached && cached.status === 'vr') {
        portal.vrStatus = 'vr';
        this._refreshOpenConfirmIfPortal(portal);
        return;
      }

      portal.vrStatus = 'unknown';
      this._refreshOpenConfirmIfPortal(portal);

      const probedOrigin = portal.origin;
      this._probeOriginVrCached(probedOrigin).then(function (meta) {
        const status = meta && meta.status ? meta.status : 'unknown';
        if (self._destroyed || !self._portals.has(portal.id) || portal.vrProbeToken !== token) return;
        if (portal.vr !== 'auto' || portal.origin !== probedOrigin) return;
        if (portal.vrStatus === 'vr' || portal.modelSource === 'destination') return;
        if (status !== portal.vrStatus) {
          portal.vrStatus = status;
          self._refreshOpenConfirmIfPortal(portal);
        }
      });
    },

    _resolveCustomPortalModel: function (portal) {
      const self = this;
      const token = ++portal.modelToken;

      const emitReady = function (source, url) {
        if (self._destroyed || !self._portals.has(portal.id) || portal.modelToken !== token) return;
        self._emit('aw-portal-model-ready', {
          id: portal.id,
          source,
          url: url || null
        });
      };

      const modelMode = portal.model || 'auto';
      if (modelMode === 'procedural') {
        emitReady('procedural', null);
        return;
      }

      if (modelMode !== 'auto') {
        const customUrl = resolveAssetUrl(modelMode, this.data.allowLocalhost);
        if (!customUrl) {
          emitReady('procedural', null);
          return;
        }
        this._fetchGlbCached(customUrl).then(function (customEntry) {
          if (self._destroyed || !self._portals.has(portal.id) || portal.modelToken !== token) return;
          if (customEntry && customEntry.scene) {
            self._mountPortalCustomModel(portal, customEntry, 'custom', customUrl);
            emitReady('custom', customUrl);
          } else {
            emitReady('procedural', null);
          }
        });
        return;
      }

      let destUrl = null;
      try {
        const rawDest = new URL(PORTAL_GLB_PATH, portal.origin).href;
        const destCheck = this.validateUrl(rawDest);
        if (destCheck.ok) destUrl = destCheck.url;
      } catch {
        destUrl = null;
      }

      if (!destUrl || portal.vr === 'false') {
        emitReady('procedural', null);
        return;
      }

      this._fetchGlbCached(destUrl).then(function (destEntry) {
        if (self._destroyed || !self._portals.has(portal.id) || portal.modelToken !== token) return;
        if (destEntry && destEntry.scene) {
          self._mountPortalCustomModel(portal, destEntry, 'destination', destUrl);
          self._markPortalVrConfirmed(portal);
          emitReady('destination', destUrl);
        } else {
          emitReady('procedural', null);
        }
      });
    },

    _createPortalRecord: function (cfg) {
      const self = this;
      const id = 'aw-portal-' + ++this._portalSeq;
      const now = Date.now();
      const isStatic = Boolean(cfg.isStatic);
      const expiresAt = isStatic ? Infinity : now + cfg.ttl * 1000;
      const size = normalizeSizeOption(cfg.size);
      const palette = this._pickPortalPalette(cfg.color);
      const seed = Math.random();

      const root = document.createElement('a-entity');
      root.setAttribute('data-aw-portal-id', id);
      root.setAttribute('position', cfg.position.x + ' ' + cfg.position.y + ' ' + cfg.position.z);
      root.setAttribute('rotation', '0 ' + cfg.rotationY * RAD2DEG + ' 0');
      if (size !== 1) {
        root.setAttribute('scale', size + ' ' + size + ' ' + size);
      }

      const textures = [];

      const proceduralVisuals = buildProceduralPortalVisuals(palette, seed);
      const proceduralEl = document.createElement('a-entity');
      proceduralEl.setObject3D('mesh', proceduralVisuals.group);
      root.appendChild(proceduralEl);

      const customHolder = new THREE.Group();
      const customEl = document.createElement('a-entity');
      customEl.setObject3D('mesh', customHolder);
      root.appendChild(customEl);

      let selectionHalo = null;
      let hitMesh = null;
      let hitEl = null;
      let actionBarEl = null;
      let deleteBtn = null;
      let deletePillObj = null;
      const hitTargets = [];

      const cardTex = createCanvasTexture(768, 176, function () {});
      if (cardTex) textures.push(cardTex);
      const nameplateObj = createDoubleSidedTexturedGroup(1.28, 0.29, cardTex, 1);
      const nameplateEl = document.createElement('a-entity');
      nameplateEl.setAttribute('position', '0 ' + PORTAL_NAMEPLATE_Y + ' 0');
      nameplateEl.setObject3D('mesh', nameplateObj.group);
      root.appendChild(nameplateEl);

      if (!isStatic) {
        selectionHalo = buildSelectionHaloVisuals(palette.primary);
        const haloEl = document.createElement('a-entity');
        haloEl.setObject3D('mesh', selectionHalo.mesh);
        root.appendChild(haloEl);

        const hitGeo = new THREE.CircleGeometry(1, 32);
        hitGeo.scale(PORTAL_RX, PORTAL_RY, 1);
        const hitMat = new THREE.MeshBasicMaterial({
          colorWrite: false,
          depthWrite: false,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide
        });
        hitMesh = new THREE.Mesh(hitGeo, hitMat);
        hitEl = document.createElement('a-entity');
        hitEl.setAttribute('class', 'aw-hit');
        hitEl.setAttribute('data-aw-portal-id', id);
        hitEl.setAttribute('data-aw-portal-action', 'aperture');
        hitEl.setAttribute('position', '0 ' + PORTAL_CENTER_Y + ' 0');
        hitEl.setObject3D('mesh', hitMesh);
        root.appendChild(hitEl);

        actionBarEl = document.createElement('a-entity');
        actionBarEl.setAttribute('data-aw-portal-actions', id);
        actionBarEl.setAttribute('position', '0 ' + PORTAL_ACTION_BAR_Y + ' 0.02');
        actionBarEl.setAttribute('visible', 'false');

        const deleteLabel = cfg.isRemote ? 'Hide \u00d7' : 'Delete \u00d7';
        const deleteTex = createCanvasTexture(280, 96, function (ctx, w, h) {
          drawGlassPillTexture(ctx, w, h, deleteLabel, 'rgba(46, 14, 24, 0.90)', COLOR_INVALID, '#ffd2d9');
        });
        if (deleteTex) textures.push(deleteTex);

        deletePillObj = createDoubleSidedTexturedGroup(0.46, 0.155, deleteTex, 1);
        deleteBtn = document.createElement('a-entity');
        deleteBtn.setAttribute('class', '');
        deleteBtn.setAttribute('data-aw-portal-id', id);
        deleteBtn.setAttribute('data-aw-portal-action', 'dismiss');
        deleteBtn.setAttribute('position', '0 0 0');
        deleteBtn.setObject3D('mesh', deletePillObj.group);
        actionBarEl.appendChild(deleteBtn);
        root.appendChild(actionBarEl);

        const bindXRHit = function (el, action) {
          el.addEventListener('click', function (evt) {
            if (self._menuOpen || self._placing) return;
            if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
            self._handlePortalAction(id, action);
          });
        };

        bindXRHit(hitEl, 'aperture');
        bindXRHit(deleteBtn, 'dismiss');

        hitTargets.push({ el: deleteBtn, action: 'dismiss', portalId: id, requiresSelected: true });
        hitTargets.push({ el: hitEl, action: 'aperture', portalId: id, requiresSelected: false });
      }

      this._containerEl.appendChild(root);

      const portal = {
        id,
        url: cfg.url,
        origin: cfg.origin,
        hostname: cfg.hostname,
        displayPath: cfg.displayPath,
        title: cfg.title,
        autoTitle: Boolean(cfg.autoTitle),
        resolvedTitleUrl: null,
        titleProbeToken: 0,
        subtitle: cfg.subtitle || '',
        color: palette.primary,
        palette,
        seed,
        preview: cfg.preview || '',
        previewTexture: null,
        previewLoaded: false,
        previewBlend: 0,
        previewToken: 0,
        size,
        vr: normalizeVrOption(cfg.vr),
        vrStatus: 'unknown',
        vrProbeToken: 0,
        model: normalizeModelOption(cfg.model),
        walkEntry: normalizeWalkEntryOption(cfg.walkEntry),
        name: cfg.name || '',
        audience: cfg.audience,
        audienceLabel: cfg.audienceLabel,
        isStatic,
        isRemote: Boolean(cfg.isRemote),
        ownerId: cfg.ownerId || null,
        ownerLabel: cfg.ownerLabel || null,
        remoteKey: cfg.remoteKey || null,
        hidden: false,
        position: { x: cfg.position.x, y: cfg.position.y, z: cfg.position.z },
        rotationY: cfg.rotationY,
        createdAt: now,
        expiresAt,
        el: root,
        proceduralVisuals,
        customHolder,
        customScene: null,
        mixer: null,
        hasCustomModel: false,
        customBlend: 0,
        modelToken: 0,
        modelSource: 'procedural',
        modelUrl: null,
        selectionHalo,
        hitEl,
        hitMesh,
        nameplateEl,
        nameplateObj,
        actionBarEl,
        deleteBtnEl: deleteBtn,
        deletePillObj,
        cardTex,
        textures,
        hoverAmt: 0,
        selectedAmt: 0,
        hitTargets,
        wasOutside: false,
        lastLocalZ: null,
        lastViewerPos: null,
        approachAccum: 0,
        approachSide: 0,
        zHistory: [],
        lastWalkPromptAt: 0
      };

      if (cfg.hidden) {
        this._applyRemoteHiddenState(portal, true);
      }

      this._portals.set(id, portal);
      this._initPortalVrStatus(portal);
      if (portal.autoTitle) {
        this._resolvePortalTitle(portal);
      }
      if (portal.preview) {
        this._loadPortalPreview(portal);
      }
      this._refreshPortalCard(portal, now);
      this._refreshRaycasters();
      this._resolveCustomPortalModel(portal);

      const snap = snapshotPortal(portal);
      this._emit(portal.isRemote ? 'aw-portal-remote-placed' : 'aw-portal-placed', snap);
      return snap;
    },

    _applyRemoteHiddenState: function (portal, hidden) {
      portal.hidden = Boolean(hidden);
      if (portal.el) {
        portal.el.setAttribute('visible', portal.hidden ? 'false' : 'true');
      }
      if (portal.hitEl) {
        portal.hitEl.setAttribute('class', portal.hidden ? '' : 'aw-hit');
      }
      const isSelected = this._selectedPortalId === portal.id && !portal.hidden;
      if (portal.actionBarEl) {
        portal.actionBarEl.setAttribute('visible', isSelected ? 'true' : 'false');
      }
      if (portal.deleteBtnEl) {
        portal.deleteBtnEl.setAttribute('class', isSelected ? 'aw-hit' : '');
      }
    },

    _refreshRaycasters: function () {
      if (!this.el || typeof this.el.querySelectorAll !== 'function') return;
      const rays = this.el.querySelectorAll('[raycaster]');
      for (let i = 0; i < rays.length; i++) {
        const comp = rays[i].components && rays[i].components.raycaster;
        if (comp && typeof comp.refreshObjects === 'function') {
          comp.refreshObjects();
        }
      }
    },

    _refreshPortalCard: function (portal, now) {
      if (!portal.cardTex) return;
      const rem = portal.expiresAt - now;
      const isShared = !portal.isStatic && portal.audience !== 'only-me';
      const isSelected = this._selectedPortalId === portal.id;
      const expiringSoon = !portal.isStatic && rem <= 30000;
      const accent = expiringSoon
        ? '#ffb86c'
        : portal.hasCustomModel && !portal.isStatic
          ? isSelected
            ? COLOR_VALID
            : '#c4dcf8'
          : portal.palette
            ? portal.palette.primary
            : isShared
              ? COLOR_SHARED
              : COLOR_VALID;

      drawPortalNameplate(portal.cardTex.ctx, 768, 176, {
        title: portal.title,
        subtitle: portal.subtitle || '',
        displayUrl: formatPortalDisplayUrl(portal),
        origin: portal.origin,
        isStatic: Boolean(portal.isStatic),
        isSelected,
        accent,
        countdown: portal.isStatic ? '' : formatCountdown(rem),
        expiringSoon
      });
      portal.cardTex.texture.needsUpdate = true;
    },

    _tickPortals: function (now, tSec, dt) {
      const expiredIds = [];
      const shouldUpdateCountdown = now - this._lastCountdownTick >= 1000;
      if (shouldUpdateCountdown) {
        this._lastCountdownTick = now;
      }

      const checkWalk = !this._menuOpen && !this._placing && !this._confirmPortalId && !this._navigating;
      const viewerPos = this._getViewerPosition();
      const viewerFwd = checkWalk ? this._getCameraForwardXZ() : null;
      const self = this;
      const smooth = 1 - Math.exp(-dt * 9);

      this._portals.forEach(function (portal) {
        if (now >= portal.expiresAt) {
          expiredIds.push(portal.id);
          return;
        }

        if (shouldUpdateCountdown && !portal.isStatic) {
          self._refreshPortalCard(portal, now);
        }

        const isSelected = !portal.isStatic && self._selectedPortalId === portal.id;
        const targetSelected = isSelected ? 1 : 0;
        portal.hoverAmt = 0;
        portal.selectedAmt += (targetSelected - portal.selectedAmt) * smooth;

        if (portal.hasCustomModel && portal.customBlend < 1) {
          portal.customBlend = Math.min(1, portal.customBlend + dt * 2.8);
          const ease = portal.customBlend * portal.customBlend * (3 - 2 * portal.customBlend);
          if (portal.customHolder) {
            portal.customHolder.scale.setScalar(0.92 + 0.08 * ease);
          }
          if (portal.customBlend >= 1 && portal.proceduralVisuals && portal.proceduralVisuals.group) {
            portal.proceduralVisuals.group.visible = false;
          }
        }

        if (portal.previewLoaded && portal.previewBlend < 1) {
          portal.previewBlend = Math.min(1, portal.previewBlend + dt * 3.5);
          if (portal.proceduralVisuals && portal.proceduralVisuals.interiorMat) {
            portal.proceduralVisuals.interiorMat.uniforms.uHasPreview.value = portal.previewBlend;
          }
        }

        const procOpacity = portal.hasCustomModel ? Math.max(0, 1 - portal.customBlend) : 1;
        if (portal.proceduralVisuals && portal.proceduralVisuals.group && portal.proceduralVisuals.group.visible) {
          const mats = portal.proceduralVisuals.materials;
          for (let i = 0; i < mats.length; i++) {
            const u = mats[i].uniforms;
            u.uTime.value = tSec;
            u.uHover.value = 0;
            u.uSelected.value = portal.selectedAmt;
            u.uOpacity.value = procOpacity;
          }
        }

        if (portal.mixer) {
          portal.mixer.update(dt);
        }

        if (portal.selectionHalo && portal.selectionHalo.mesh) {
          const haloIntensity = portal.selectedAmt;
          portal.selectionHalo.mesh.visible = haloIntensity > 0.015;
          if (portal.selectionHalo.mesh.visible) {
            portal.selectionHalo.material.uniforms.uTime.value = tSec;
            portal.selectionHalo.material.uniforms.uIntensity.value = haloIntensity;
          }
        }

        if (portal.nameplateEl && portal.nameplateEl.object3D) {
          const targetY = isSelected ? PORTAL_NAMEPLATE_SELECTED_Y : PORTAL_NAMEPLATE_Y;
          const curY = portal.nameplateEl.object3D.position.y;
          portal.nameplateEl.object3D.position.y = curY + (targetY - curY) * smooth;
        }

        if (!portal.hidden && viewerPos) {
          if (checkWalk) {
            self._checkPortalWalkThrough(portal, viewerPos, viewerFwd, now);
          } else {
            portal.lastLocalZ = null;
            portal.lastViewerPos = null;
            portal.approachAccum = 0;
            portal.zHistory.length = 0;
          }
        }
      });

      for (let i = 0; i < expiredIds.length; i++) {
        this.dismissPortal(expiredIds[i], 'expired');
      }
    },

    _checkPortalWalkThrough: function (portal, viewerPos, viewerFwd, now) {
      const dx = viewerPos.x - portal.position.x;
      const dz = viewerPos.z - portal.position.z;
      const dist = Math.hypot(dx, dz);

      const scale = portal.size || 1;
      const outsideThreshold = Math.max(1.45 * scale, this.data.minDistance * 0.9);
      if (dist >= outsideThreshold) {
        portal.wasOutside = true;
      }

      const cos = Math.cos(portal.rotationY);
      const sin = Math.sin(portal.rotationY);
      const localX = dx * cos - dz * sin;
      const localZ = dx * sin + dz * cos;

      const prevZ = portal.lastLocalZ;
      portal.lastLocalZ = localZ;
      portal.lastViewerPos = { x: viewerPos.x, y: viewerPos.y, z: viewerPos.z };

      const history = portal.zHistory;
      const windowMs = 160;
      let oldestInWindow = null;
      while (history.length > 0 && now - history[0].t > windowMs) {
        history.shift();
      }
      if (history.length > 0) {
        oldestInWindow = history[0];
      }
      history.push({ t: now, z: localZ });

      const approachCorridor = 1.6 * scale;
      const curAbsZ = Math.abs(localZ);
      const curSide = localZ >= 0 ? 1 : -1;

      if (prevZ === null) {
        portal.approachAccum = 0;
        portal.approachSide = curSide;
        return;
      }

      const prevAbsZ = Math.abs(prevZ);
      const crossed = (prevZ > 0 && localZ <= 0) || (prevZ < 0 && localZ >= 0);
      const inwardStep = crossed ? prevAbsZ : prevAbsZ - curAbsZ;

      if (!portal.wasOutside || dist > approachCorridor || Math.abs(localX) > PORTAL_RX * 1.45 * scale) {
        portal.approachAccum = 0;
        portal.approachSide = curSide;
      } else if (inwardStep > 0) {
        if (!crossed && portal.approachSide !== 0 && portal.approachSide !== curSide) {
          portal.approachAccum = 0;
        }
        portal.approachAccum += inwardStep;
        if (!crossed) {
          portal.approachSide = curSide;
        }
      } else if (inwardStep < -0.02) {
        portal.approachAccum = 0;
        portal.approachSide = curSide;
      }

      const walkMode =
        normalizeWalkEntryOption(portal.walkEntry) || normalizeWalkEntryOption(this.data.walkEntry) || 'auto';
      if (walkMode === 'off') return;
      if (!portal.wasOutside) return;

      const configuredArm = Number.isFinite(this.data.armDelay) ? Math.max(0, this.data.armDelay) : 1.2;
      const requiredArmDelay = portal.isStatic ? Math.min(0.4, configuredArm) : configuredArm;
      if ((now - portal.createdAt) / 1000 < requiredArmDelay) return;
      if (now - portal.lastWalkPromptAt < 3000) return;

      const inSlab = curAbsZ <= 0.44 * scale;
      if (!inSlab && !crossed) return;
      if (Math.abs(localX) > PORTAL_RX * 1.12 * scale) return;
      if (
        viewerPos.y < portal.position.y - 0.2 ||
        viewerPos.y > portal.position.y + (PORTAL_HEIGHT + PORTAL_GROUND_CLEARANCE) * scale + 0.35
      ) {
        return;
      }

      const movingInwardNow = crossed || prevAbsZ - curAbsZ > 0.0005;
      let recentInward = inwardStep;
      if (oldestInWindow) {
        const oldZ = oldestInWindow.z;
        const oldCrossed = (oldZ > 0 && localZ <= 0) || (oldZ < 0 && localZ >= 0);
        const oldInward = oldCrossed ? Math.abs(oldZ) : Math.abs(oldZ) - curAbsZ;
        if (oldInward > recentInward) {
          recentInward = oldInward;
        }
      }
      if (!movingInwardNow || recentInward <= 0.015) return;
      if (portal.approachAccum < 0.18 * scale) return;

      if (viewerFwd) {
        const normalX = Math.sin(portal.rotationY);
        const normalZ = Math.cos(portal.rotationY);
        const approachSign = prevZ !== 0 ? (prevZ > 0 ? 1 : -1) : portal.approachSide || 1;
        const travelSign = -approachSign;
        const dot = viewerFwd.x * (normalX * travelSign) + viewerFwd.z * (normalZ * travelSign);
        if (dot < 0.15) return;
      }

      portal.lastWalkPromptAt = now;
      portal.approachAccum = 0;
      portal.zHistory.length = 0;
      if (walkMode === 'direct' || (walkMode === 'auto' && portal.vrStatus === 'vr')) {
        this.enterPortal(portal.id, { method: 'walk' });
      } else {
        this.openConfirm(portal.id, 'walk');
      }
    },

    _handlePortalAction: function (id, action) {
      const portal = this._portals.get(id);
      if (!portal || portal.hidden || portal.isStatic) return;
      if (action === 'dismiss') {
        this.dismissPortal(id, 'user');
      } else if (action === 'aperture') {
        if (this._selectedPortalId === id) {
          this.deselectPortal();
        } else {
          this.selectPortal(id);
        }
      }
    },

    _bindControllers: function () {
      const self = this;
      const bindOne = function (selector, hand) {
        const el = self.el.querySelector ? self.el.querySelector(selector) : null;
        if (!el) return;

        const onConnected = function () {
          self._connectedHands[hand] = true;
          self._activeHand = hand;
        };
        const onDisconnected = function () {
          self._connectedHands[hand] = false;
        };
        const onTrigger = function () {
          if (!self._placing || self._menuOpen) return;
          self._activeHand = hand;

          if (self._isControllerHittingPreviewButton(el)) {
            return;
          }
          self.confirmPlacement();
        };
        const onBButton = function () {
          if (self._placing) {
            self.cancelPlacement('user');
          } else if (self._confirmPortalId) {
            self.closeConfirm();
          } else if (self._selectedPortalId) {
            self.deselectPortal();
          }
        };
        const onGrip = function () {
          if (self._placing) {
            self.rotatePreview(hand === 'right' ? 15 : -15);
          } else if (self._selectedPortalId) {
            self.deselectPortal();
          }
        };

        const pairs = [
          ['controllerconnected', onConnected],
          ['controllerdisconnected', onDisconnected],
          ['triggerdown', onTrigger],
          ['bbuttondown', onBButton],
          ['gripdown', onGrip]
        ];
        for (let i = 0; i < pairs.length; i++) {
          el.addEventListener(pairs[i][0], pairs[i][1]);
          self._controllerListeners.push({ el, event: pairs[i][0], fn: pairs[i][1] });
        }
      };

      bindOne(this.data.leftHandSelector, 'left');
      bindOne(this.data.rightHandSelector, 'right');
    },

    _unbindControllers: function () {
      for (let i = 0; i < this._controllerListeners.length; i++) {
        const item = this._controllerListeners[i];
        item.el.removeEventListener(item.event, item.fn);
      }
      this._controllerListeners = [];
    },

    _isControllerHittingPreviewButton: function (ctrlEl) {
      const rc = ctrlEl && ctrlEl.components && ctrlEl.components.raycaster;
      if (!rc || !rc.intersectedEls) return false;
      for (let i = 0; i < rc.intersectedEls.length; i++) {
        const hitEl = rc.intersectedEls[i];
        if (hitEl && hitEl.getAttribute && hitEl.getAttribute('data-aw-portal-preview-btn') === 'true') {
          return true;
        }
      }
      return false;
    },

    _handleKeyDown: function (evt) {
      if (this._confirmPortalId && evt.key === 'Escape') {
        evt.preventDefault();
        this.closeConfirm();
        return;
      }

      if (isEditableTarget(evt.target)) return;

      if (!this._placing && !this._menuOpen && !this._confirmPortalId && this._selectedPortalId) {
        if (evt.key === 'Delete' || evt.key === 'Backspace') {
          const selPortal = this._portals.get(this._selectedPortalId);
          if (selPortal && selPortal.isStatic) return;
          evt.preventDefault();
          this.dismissPortal(this._selectedPortalId, 'user');
          return;
        }
        if (evt.key === 'Escape') {
          evt.preventDefault();
          this.deselectPortal();
          return;
        }
      }

      if (!this._placing || this._menuOpen) return;

      if (evt.key === 'Escape') {
        evt.preventDefault();
        this.cancelPlacement('user');
      } else if (evt.key === 'Enter') {
        evt.preventDefault();
        this.confirmPlacement();
      } else if (evt.key === '[' || evt.key === ',') {
        evt.preventDefault();
        this.rotatePreview(-15);
      } else if (evt.key === ']' || evt.key === '.') {
        evt.preventDefault();
        this.rotatePreview(15);
      } else if (evt.key === 'r' || evt.key === 'R') {
        evt.preventDefault();
        this.rotatePreview(evt.shiftKey ? -15 : 15);
      }
    },

    _isPointerLockedToCanvas: function () {
      const canvas = this._getCanvas();
      return Boolean(canvas && typeof document !== 'undefined' && document.pointerLockElement === canvas);
    },

    _exitPointerLock: function () {
      if (
        typeof document !== 'undefined' &&
        document.pointerLockElement &&
        typeof document.exitPointerLock === 'function'
      ) {
        try {
          document.exitPointerLock();
        } catch {}
      }
    },

    _handlePointerLockRequest: function (evt) {
      if (!evt || evt.defaultPrevented || this._isInVR() || this._menuOpen) return;
      if (this._placing || this._confirmPortalId) {
        evt.preventDefault();
        return;
      }
      if (this._portals.size === 0) return;
      const canvas = this._getCanvas();
      const detail = evt.detail || {};
      if (!canvas || !Number.isFinite(detail.clientX) || !Number.isFinite(detail.clientY)) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const ndc = {
        x: ((detail.clientX - rect.left) / rect.width) * 2 - 1,
        y: -((detail.clientY - rect.top) / rect.height) * 2 + 1
      };
      if (this._raycastPortalsDesktop(ndc)) {
        evt.preventDefault();
      }
    },

    _handlePointerMove: function (evt) {
      if (this._isInVR() || !this._placing) return;
      const canvas = this._getCanvas();
      if (!canvas) return;
      if (this._isPointerLockedToCanvas()) {
        this._pointerNdc.x = 0;
        this._pointerNdc.y = 0;
        this._hasPointerAim = true;
        this._placing.manualPoint = false;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      this._pointerNdc.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
      this._pointerNdc.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
      this._hasPointerAim = true;
      this._placing.manualPoint = false;
    },

    _handlePointerDown: function (evt) {
      if (this._isInVR() || this._menuOpen) return;
      const canvas = this._getCanvas();
      const locked = this._isPointerLockedToCanvas();
      if (!canvas || (!locked && evt.target !== canvas)) return;
      if (evt.button !== 0 && evt.button !== 2) return;

      this._pointerDownInfo = {
        x: evt.clientX,
        y: evt.clientY,
        button: evt.button,
        pointerType: evt.pointerType || 'mouse',
        pointerId: evt.pointerId,
        locked
      };
    },

    _handlePointerUp: function (evt) {
      if (this._isInVR()) return;
      const down = this._pointerDownInfo;
      this._pointerDownInfo = null;
      if (!down) return;

      const canvas = this._getCanvas();
      const lockedNow = this._isPointerLockedToCanvas();
      if (!canvas || (!down.locked && !lockedNow && evt.target !== canvas)) return;

      if (down.locked) {
        this._pointerNdc.x = 0;
        this._pointerNdc.y = 0;
      } else {
        const moveDist = Math.hypot(evt.clientX - down.x, evt.clientY - down.y);
        if (moveDist > 8) return;
        const rect = canvas.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
          const px = lockedNow ? down.x : evt.clientX;
          const py = lockedNow ? down.y : evt.clientY;
          this._pointerNdc.x = ((px - rect.left) / rect.width) * 2 - 1;
          this._pointerNdc.y = -((py - rect.top) / rect.height) * 2 + 1;
        }
      }

      if (this._placing && !this._menuOpen) {
        if (down.button === 2) {
          this.cancelPlacement('user');
          return;
        }
        if (down.button === 0) {
          this._hasPointerAim = true;
          this._placing.manualPoint = false;
          const prevPoint = this._placing.point;
          const aim = this._computeAimPoint();
          if (aim) {
            this._applyPreviewState(aim.point, aim.aimValid);
          }
          if (down.pointerType === 'touch') {
            if (prevPoint && aim && distXZ(prevPoint, aim.point) < 0.65) {
              this.confirmPlacement();
            }
          } else {
            this.confirmPlacement();
          }
        }
        return;
      }

      if (!this._menuOpen && !this._confirmPortalId && down.button === 0 && this._portals.size > 0) {
        const hit = this._raycastPortalsDesktop(this._pointerNdc);
        if (hit) {
          this._handlePortalAction(hit.portalId, hit.action);
        } else if (this._selectedPortalId) {
          this.deselectPortal();
        }
      }
    },

    _handleWheel: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      const canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      const step = evt.deltaY > 0 ? 15 : -15;
      this.rotatePreview(step);
    },

    _handleContextMenu: function (evt) {
      if (!this._placing || this._menuOpen || this._isInVR()) return;
      const canvas = this._getCanvas();
      if (!canvas || evt.target !== canvas) return;
      evt.preventDefault();
      this.cancelPlacement('user');
    },

    _raycastPortalsDesktop: function (ndc) {
      if (!this._raycaster || !this.el.camera) return null;
      const meshes = [];
      const meshToTarget = new Map();
      const selectedId = this._selectedPortalId;

      this._portals.forEach(function (portal) {
        if (portal.hidden) return;
        for (let i = 0; i < portal.hitTargets.length; i++) {
          const target = portal.hitTargets[i];
          if (target.requiresSelected && portal.id !== selectedId) continue;
          const obj = target.el && target.el.getObject3D && target.el.getObject3D('mesh');
          if (!obj) continue;
          if (obj.isMesh) {
            meshes.push(obj);
            meshToTarget.set(obj, target);
          } else if (typeof obj.traverse === 'function') {
            obj.traverse(function (child) {
              if (child.isMesh) {
                meshes.push(child);
                meshToTarget.set(child, target);
              }
            });
          }
        }
      });

      if (meshes.length === 0) return null;
      this._raycaster.setFromCamera(ndc, this.el.camera);
      const hits = this._raycaster.intersectObjects(meshes, false);
      if (!hits || hits.length === 0) return null;

      return meshToTarget.get(hits[0].object) || null;
    },

    _handleNavigationBlocked: function (portal, reason, message) {
      this._navigating = false;
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      this._confirmPortalId = portal.id;
      this._emit('aw-portal-confirm-change', { open: true });
      this._renderConfirmDialog(portal, 'blocked', false, message);
      this._emit('aw-portal-navigation-blocked', {
        id: portal.id,
        url: portal.url,
        origin: portal.origin,
        reason
      });
    },

    _handlePageShow: function (evt) {
      this._navigating = false;
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
      if (this._confirmPortalId) {
        this.closeConfirm();
      }

      const now = Date.now();
      const expired = [];
      this._portals.forEach(function (p) {
        if (now >= p.expiresAt) {
          expired.push(p.id);
        } else {
          p.wasOutside = false;
          p.lastLocalZ = null;
          p.lastViewerPos = null;
          p.approachAccum = 0;
          p.approachSide = 0;
          p.zHistory.length = 0;
        }
      });
      for (let i = 0; i < expired.length; i++) {
        this.dismissPortal(expired[i], 'expired');
      }
      if (evt && evt.persisted) {
        this._checkReturnBanner();
      }
    },

    _handlePageHide: function () {
      if (this._navTimer) {
        clearTimeout(this._navTimer);
        this._navTimer = null;
      }
    },

    _saveReturnHint: function (portal, wasInVR) {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(
            RETURN_STORAGE_KEY,
            JSON.stringify({
              toOrigin: portal.origin,
              toTitle: portal.title,
              wasInVR: Boolean(wasInVR),
              at: Date.now()
            })
          );
        }
      } catch {}
    },

    _checkReturnBanner: function () {
      let raw = null;
      try {
        if (typeof sessionStorage !== 'undefined') {
          raw = sessionStorage.getItem(RETURN_STORAGE_KEY);
          if (raw) sessionStorage.removeItem(RETURN_STORAGE_KEY);
        }
      } catch {
        return;
      }
      if (!raw) return;

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!parsed || !parsed.wasInVR || Date.now() - (parsed.at || 0) > 10 * 60 * 1000) {
        return;
      }

      const self = this;
      this._showToast('Returned from ' + (parsed.toOrigin || 'destination') + '.', false, {
        label: 'Enter VR',
        onClick: function () {
          if (typeof self.el.enterVR === 'function') {
            self.el.enterVR();
          }
        }
      });
    },

    _getActiveXRSession: function () {
      if (this.el && this.el.xrSession) return this.el.xrSession;
      if (this.el && this.el.renderer && this.el.renderer.xr && typeof this.el.renderer.xr.getSession === 'function') {
        return this.el.renderer.xr.getSession();
      }
      return null;
    },

    _endXRSessionSafely: function (session, timeoutMs) {
      return new Promise(function (resolve) {
        let settled = false;
        const done = function () {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = setTimeout(done, timeoutMs || 600);
        try {
          Promise.resolve(session.end()).then(
            function () {
              clearTimeout(timer);
              done();
            },
            function () {
              clearTimeout(timer);
              done();
            }
          );
        } catch {
          clearTimeout(timer);
          done();
        }
      });
    },

    _showVRConfirmPanel: function (portal) {
      this._destroyVRConfirmPanel();
      const self = this;
      const panel = document.createElement('a-entity');
      panel.setAttribute('data-aw-portal-vr-confirm', portal.id);

      const eye = this._getViewerPosition();
      const fwd = this._getCameraForwardXZ();
      const yaw = Math.atan2(-fwd.x, -fwd.z);
      panel.setAttribute('position', [eye.x + 1.6 * fwd.x, eye.y, eye.z + 1.6 * fwd.z].join(' '));
      panel.setAttribute('rotation', '0 ' + yaw * RAD2DEG + ' 0');

      const warningText = getVrWarningText(portal.vrStatus);
      const hasWarning = Boolean(warningText);
      const canvasH = hasWarning ? 372 : 240;
      const planeH = hasWarning ? 0.715 : 0.46;
      const cardY = hasWarning ? 0.24 : 0.14;
      const btnY = hasWarning ? -0.26 : -0.22;

      const textures = [];
      const cardTex = createCanvasTexture(768, canvasH, function (ctx, w, h) {
        const isShared = !portal.isStatic && portal.audience !== 'only-me';
        drawPortalCard(ctx, w, h, {
          title: 'Enter ' + portal.title + '?',
          origin: portal.origin,
          isStatic: Boolean(portal.isStatic),
          audienceLabel: portal.isStatic ? '' : portal.audienceLabel,
          isShared,
          accent: hasWarning ? '#ffb84d' : isShared ? COLOR_SHARED : COLOR_VALID,
          warningText,
          statusText:
            portal.isRemote && portal.ownerLabel
              ? 'Shared by ' + portal.ownerLabel + ' \u00b7 Select Confirm to leave'
              : 'Select Confirm to leave this site',
          hintText: portal.url
        });
      });
      if (cardTex) textures.push(cardTex);

      const card = document.createElement('a-plane');
      card.setAttribute('width', '1.48');
      card.setAttribute('height', String(planeH));
      card.setAttribute('position', '0 ' + cardY + ' 0');
      card.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(card, cardTex, 1);
      panel.appendChild(card);

      const confirmTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawGlassPillTexture(ctx, w, h, 'Confirm Enter', '#26cfa0', '#8cffdf', '#07181d');
      });
      const stayTex = createCanvasTexture(300, 96, function (ctx, w, h) {
        drawGlassPillTexture(ctx, w, h, 'Stay here', 'rgba(22,34,52,0.95)', '#8fa4bd', '#eef6ff');
      });
      if (confirmTex) textures.push(confirmTex);
      if (stayTex) textures.push(stayTex);

      const confirmBtn = document.createElement('a-plane');
      confirmBtn.setAttribute('class', 'aw-hit');
      confirmBtn.setAttribute('width', '0.56');
      confirmBtn.setAttribute('height', '0.17');
      confirmBtn.setAttribute('position', '-0.32 ' + btnY + ' 0.02');
      confirmBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(confirmBtn, confirmTex, 1);
      confirmBtn.addEventListener('click', function (evt) {
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        self.enterPortal(portal.id, { method: 'vr-confirm' });
      });
      panel.appendChild(confirmBtn);

      const stayBtn = document.createElement('a-plane');
      stayBtn.setAttribute('class', 'aw-hit');
      stayBtn.setAttribute('width', '0.56');
      stayBtn.setAttribute('height', '0.17');
      stayBtn.setAttribute('position', '0.32 ' + btnY + ' 0.02');
      stayBtn.setAttribute('material', 'shader: flat; transparent: true; side: double');
      applyPlaneCanvasTexture(stayBtn, stayTex, 1);
      stayBtn.addEventListener('click', function (evt) {
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        self.closeConfirm();
      });
      panel.appendChild(stayBtn);

      this._containerEl.appendChild(panel);
      this._confirmVRPanel = { el: panel, textures };
      this._refreshRaycasters();
    },

    _destroyVRConfirmPanel: function () {
      if (!this._confirmVRPanel) return;
      if (this._confirmVRPanel.el && this._confirmVRPanel.el.parentNode) {
        this._confirmVRPanel.el.parentNode.removeChild(this._confirmVRPanel.el);
      }
      disposeResources(this._confirmVRPanel.textures);
      this._confirmVRPanel = null;
    },

    _createOverlayRoot: function () {
      if (typeof document === 'undefined' || !document.body) return null;
      const root = document.createElement('div');
      root.className = 'aw-portals-root';
      root.setAttribute('data-aw-portals-ui', '');
      document.body.appendChild(root);
      return root;
    },

    _updateHudVisibility: function () {
      if (!this._overlayRoot) return;
      const hud = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (hud) {
        hud.style.display = this._isInVR() ? 'none' : '';
      }
    },

    _renderPlacementHud: function () {
      if (!this._overlayRoot || !this._placing) return;
      this._clearPlacementHud();

      const self = this;
      const p = this._placing;
      const valid = Boolean(p.validation && p.validation.valid);

      const hud = document.createElement('div');
      hud.className = 'aw-portals-hud' + (valid ? '' : ' is-invalid');
      hud.setAttribute('data-aw-portals-hud', '');
      hud.setAttribute('role', 'region');
      hud.setAttribute('aria-label', 'Portal placement controls');
      if (this._isInVR()) {
        hud.style.display = 'none';
      }

      const dest = document.createElement('div');
      dest.className = 'aw-portals-hud-dest';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'aw-portals-hud-title';
      titleSpan.textContent = p.title;
      dest.appendChild(titleSpan);

      const originSpan = document.createElement('span');
      originSpan.className = 'aw-portals-origin';
      originSpan.textContent = p.origin;
      dest.appendChild(originSpan);

      const badge = document.createElement('span');
      badge.className = 'aw-portals-badge' + (p.audience !== 'only-me' ? ' is-shared' : '');
      badge.setAttribute('data-aw-portals-audience', p.audience);
      badge.textContent = p.audienceLabel;
      dest.appendChild(badge);

      hud.appendChild(dest);

      if (!valid && p.validation && p.validation.message) {
        const status = document.createElement('div');
        status.className = 'aw-portals-status';
        status.textContent = p.validation.message;
        hud.appendChild(status);
      }

      const actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      const rotLeft = document.createElement('button');
      rotLeft.type = 'button';
      rotLeft.className = 'aw-portals-btn';
      rotLeft.title = 'Rotate left';
      rotLeft.textContent = '\u27f2';
      rotLeft.addEventListener('click', function () {
        self.rotatePreview(-15);
      });
      actions.appendChild(rotLeft);

      const rotRight = document.createElement('button');
      rotRight.type = 'button';
      rotRight.className = 'aw-portals-btn';
      rotRight.title = 'Rotate right';
      rotRight.textContent = '\u27f3';
      rotRight.addEventListener('click', function () {
        self.rotatePreview(15);
      });
      actions.appendChild(rotRight);

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'aw-portals-btn aw-portals-btn-primary';
      confirmBtn.textContent = 'Place';
      confirmBtn.disabled = !valid;
      confirmBtn.addEventListener('click', function () {
        self.confirmPlacement();
      });
      actions.appendChild(confirmBtn);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'aw-portals-btn aw-portals-btn-danger';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () {
        self.cancelPlacement('user');
      });
      actions.appendChild(cancelBtn);

      hud.appendChild(actions);
      this._overlayRoot.appendChild(hud);
    },

    _clearPlacementHud: function () {
      if (!this._overlayRoot) return;
      const existing = this._overlayRoot.querySelector('[data-aw-portals-hud]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _renderConfirmDialog: function (portal, method, isNavigating, noticeMessage) {
      this._exitPointerLock();
      if (!this._overlayRoot) return;
      this._clearConfirmDialog();

      const self = this;
      const backdrop = document.createElement('div');
      backdrop.className = 'aw-portals-backdrop';
      backdrop.setAttribute('data-aw-portals-confirm', portal.id);

      const dialog = document.createElement('div');
      dialog.className = 'aw-portals-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Enter portal destination');

      const heading = document.createElement('h2');
      heading.textContent = isNavigating ? 'Travelling to ' + portal.title : 'Enter portal to ' + portal.title + '?';
      dialog.appendChild(heading);

      const urlBox = document.createElement('div');
      urlBox.className = 'aw-portals-url-box';

      const originRow = document.createElement('div');
      originRow.style.display = 'flex';
      originRow.style.alignItems = 'center';
      originRow.style.justifyContent = 'space-between';
      originRow.style.gap = '8px';

      const originEl = document.createElement('span');
      originEl.className = 'aw-portals-origin';
      originEl.setAttribute('data-aw-portals-origin', '');
      originEl.textContent = portal.origin;
      originRow.appendChild(originEl);

      if (!portal.isStatic && portal.audienceLabel) {
        const badge = document.createElement('span');
        badge.className = 'aw-portals-badge' + (portal.audience !== 'only-me' ? ' is-shared' : '');
        badge.textContent = portal.audienceLabel;
        originRow.appendChild(badge);
      }
      urlBox.appendChild(originRow);

      if (portal.isRemote && portal.ownerLabel) {
        const ownerLine = document.createElement('div');
        ownerLine.className = 'aw-portals-hint';
        ownerLine.setAttribute('data-aw-portals-owner', portal.ownerId || '');
        ownerLine.textContent = 'Shared by ' + portal.ownerLabel;
        urlBox.appendChild(ownerLine);
      }

      const fullUrl = document.createElement('div');
      fullUrl.className = 'aw-portals-full-url';
      fullUrl.textContent = portal.url;
      urlBox.appendChild(fullUrl);
      dialog.appendChild(urlBox);

      const warningText = !isNavigating ? getVrWarningText(portal.vrStatus) : '';
      if (warningText) {
        const warningBox = document.createElement('div');
        warningBox.className = 'aw-portals-warning';
        warningBox.setAttribute('role', 'alert');
        warningBox.setAttribute('data-aw-portals-vr-warning', portal.vrStatus);

        const icon = document.createElement('span');
        icon.className = 'aw-portals-warning-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = '\u26a0';
        warningBox.appendChild(icon);

        const body = document.createElement('span');
        body.textContent = warningText;
        warningBox.appendChild(body);
        dialog.appendChild(warningBox);
      }

      if (noticeMessage) {
        const notice = document.createElement('div');
        notice.className = 'aw-portals-hint';
        notice.style.color = isNavigating ? '#9fffe4' : '#ffb3bc';
        notice.textContent = noticeMessage;
        dialog.appendChild(notice);
      }

      if (!isNavigating && noticeMessage) {
        const directLink = document.createElement('a');
        directLink.className = 'aw-portals-link';
        directLink.setAttribute('data-aw-portals-direct-link', '');
        directLink.href = portal.url;
        directLink.rel = 'noopener noreferrer';
        directLink.textContent = 'Open link directly: ' + portal.origin;
        dialog.appendChild(directLink);
      }

      const actions = document.createElement('div');
      actions.className = 'aw-portals-actions';

      if (!isNavigating) {
        const enterBtn = document.createElement('button');
        enterBtn.type = 'button';
        enterBtn.className = 'aw-portals-btn aw-portals-btn-primary';
        enterBtn.setAttribute('data-aw-portals-enter-btn', '');
        enterBtn.textContent = 'Enter destination';
        enterBtn.addEventListener('click', function () {
          self.enterPortal(portal.id, { method: method === 'walk' ? 'walk-confirm' : 'dialog-confirm' });
        });
        actions.appendChild(enterBtn);
      }

      const stayBtn = document.createElement('button');
      stayBtn.type = 'button';
      stayBtn.className = 'aw-portals-btn';
      stayBtn.textContent = isNavigating ? 'Cancel' : 'Stay here';
      stayBtn.addEventListener('click', function () {
        self._navigating = false;
        if (self._navTimer) {
          clearTimeout(self._navTimer);
          self._navTimer = null;
        }
        self.closeConfirm();
      });
      actions.appendChild(stayBtn);

      if (!portal.isStatic) {
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'aw-portals-btn aw-portals-btn-danger';
        dismissBtn.textContent = portal.isRemote ? 'Hide portal' : 'Delete portal';
        dismissBtn.addEventListener('click', function () {
          self.dismissPortal(portal.id, 'user');
        });
        actions.appendChild(dismissBtn);
      }

      dialog.appendChild(actions);
      backdrop.appendChild(dialog);
      backdrop.addEventListener('click', function (evt) {
        if (evt.target === backdrop) {
          self.closeConfirm();
        }
      });

      this._overlayRoot.appendChild(backdrop);
    },

    _clearConfirmDialog: function () {
      if (!this._overlayRoot) return;
      const existing = this._overlayRoot.querySelector('[data-aw-portals-confirm]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    },

    _showToast: function (message, isError, actionBtn) {
      if (!this._overlayRoot) return;
      const existing = this._overlayRoot.querySelector('[data-aw-portals-toast]');
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
      if (this._toastTimer) {
        clearTimeout(this._toastTimer);
        this._toastTimer = null;
      }

      const toast = document.createElement('div');
      toast.className = 'aw-portals-toast' + (isError ? ' is-error' : '');
      toast.setAttribute('data-aw-portals-toast', '');
      toast.setAttribute('role', 'status');

      const text = document.createElement('span');
      text.textContent = message;
      toast.appendChild(text);

      if (actionBtn && actionBtn.label && typeof actionBtn.onClick === 'function') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'aw-portals-btn aw-portals-btn-primary';
        btn.textContent = actionBtn.label;
        btn.addEventListener('click', function () {
          actionBtn.onClick();
          if (toast.parentNode) toast.parentNode.removeChild(toast);
        });
        toast.appendChild(btn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'aw-portals-btn';
      closeBtn.textContent = '\u00d7';
      closeBtn.setAttribute('aria-label', 'Close notification');
      closeBtn.addEventListener('click', function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      });
      toast.appendChild(closeBtn);

      this._overlayRoot.appendChild(toast);

      const duration = actionBtn ? 10000 : 4000;
      this._toastTimer = setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, duration);
    },

    _isInVR: function () {
      return Boolean(
        (this.el && typeof this.el.is === 'function' && this.el.is('vr-mode')) || this._getActiveXRSession()
      );
    },

    _getCanvas: function () {
      return (this.el && this.el.canvas) || null;
    },

    _getViewerPosition: function () {
      const camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
      let pos = getEntityWorldPosition(camEl, this._tmpVecA);
      if (pos) return pos;

      if (this.el.camera && typeof this.el.camera.getWorldPosition === 'function') {
        const v = this.el.camera.getWorldPosition(this._tmpVecA);
        if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
          return { x: v.x, y: v.y, z: v.z };
        }
      }

      const rigEl = this.el.querySelector ? this.el.querySelector(this.data.rigSelector) : null;
      pos = getEntityWorldPosition(rigEl, this._tmpVecA);
      if (pos) return pos;

      return { x: 0, y: 1.6, z: 0 };
    },

    _getCameraForwardXZ: function () {
      const ray = this._getCameraForwardRay();
      if (!ray) return { x: 0, z: -1 };
      const len = Math.hypot(ray.direction.x, ray.direction.z);
      if (len < 1e-4) return { x: 0, z: -1 };
      return { x: ray.direction.x / len, z: ray.direction.z / len };
    },

    _getCameraForwardRay: function () {
      let obj = null;
      const camEl = this.el.querySelector ? this.el.querySelector(this.data.cameraSelector) : null;
      if (camEl && camEl.object3D) {
        obj = camEl.object3D;
      } else if (this.el.camera) {
        obj = this.el.camera;
      }
      if (!obj || typeof obj.getWorldPosition !== 'function' || typeof obj.getWorldQuaternion !== 'function') {
        return null;
      }
      if (typeof obj.updateWorldMatrix === 'function') {
        obj.updateWorldMatrix(true, false);
      }
      const origin = obj.getWorldPosition(this._tmpVecA);
      const quat = obj.getWorldQuaternion(this._tmpQuat);
      const dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
      return {
        origin: { x: origin.x, y: origin.y, z: origin.z },
        direction: { x: dir.x, y: dir.y, z: dir.z }
      };
    },

    _getControllerRay: function (hand) {
      const selector = hand === 'left' ? this.data.leftHandSelector : this.data.rightHandSelector;
      const ctrl = this.el.querySelector ? this.el.querySelector(selector) : null;
      if (!ctrl) return null;

      const rc = ctrl.components && ctrl.components.raycaster && ctrl.components.raycaster.raycaster;
      if (rc && rc.ray && rc.ray.origin && rc.ray.direction) {
        const dLen = Math.hypot(rc.ray.direction.x, rc.ray.direction.y, rc.ray.direction.z);
        if (dLen > 0.1) {
          return {
            origin: { x: rc.ray.origin.x, y: rc.ray.origin.y, z: rc.ray.origin.z },
            direction: { x: rc.ray.direction.x / dLen, y: rc.ray.direction.y / dLen, z: rc.ray.direction.z / dLen }
          };
        }
      }

      if (
        ctrl.object3D &&
        typeof ctrl.object3D.getWorldPosition === 'function' &&
        typeof ctrl.object3D.getWorldQuaternion === 'function'
      ) {
        if (typeof ctrl.object3D.updateWorldMatrix === 'function') {
          ctrl.object3D.updateWorldMatrix(true, false);
        }
        const origin = ctrl.object3D.getWorldPosition(this._tmpVecA);
        const quat = ctrl.object3D.getWorldQuaternion(this._tmpQuat);
        const dir = this._tmpVecB.set(0, 0, -1).applyQuaternion(quat).normalize();
        return {
          origin: { x: origin.x, y: origin.y, z: origin.z },
          direction: { x: dir.x, y: dir.y, z: dir.z }
        };
      }
      return null;
    },

    _getDefaultPreviewPoint: function () {
      const viewer = this._getViewerPosition();
      const fwd = this._getCameraForwardXZ();
      const dist = Math.max(this.data.minDistance + 1.4, 3.0);
      return {
        x: viewer.x + fwd.x * dist,
        y: this.data.groundY,
        z: viewer.z + fwd.z * dist
      };
    },

    _emit: function (name, detail) {
      if (!this.el || typeof this.el.dispatchEvent !== 'function') return;
      this.el.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
    },

    _emitError: function (code, message, url) {
      this._emit('aw-portal-error', { code, message, url: url || '' });
    }
  });

  AFRAME.registerComponent('aw-portal', {
    schema: {
      url: { type: 'string', default: '' },
      title: { type: 'string', default: '' },
      subtitle: { type: 'string', default: '' },
      color: { type: 'string', default: '' },
      preview: { type: 'string', default: '' },
      size: { type: 'number', default: 1 },
      vr: { type: 'string', default: 'auto' },
      model: { type: 'string', default: 'auto' },
      walkEntry: { type: 'string', default: '' },
      name: { type: 'string', default: '' }
    },

    init: function () {
      const self = this;
      this._portalId = null;
      this._waitingScene = null;
      this._tmpPos = THREE && THREE.Vector3 ? new THREE.Vector3() : null;
      this._tmpQuat = THREE && THREE.Quaternion ? new THREE.Quaternion() : null;
      this._tmpEuler = THREE && THREE.Euler ? new THREE.Euler(0, 0, 0, 'YXZ') : null;

      this._onSceneManagerReady = function (evt) {
        if (evt && evt.type === 'componentinitialized' && (!evt.detail || evt.detail.name !== 'aw-portals')) {
          return;
        }
        self._clearPendingSceneListeners();
        self._syncPortal();
      };

      this._onTransformChanged = function (evt) {
        const name = evt && evt.detail && evt.detail.name;
        if (name === 'position' || name === 'rotation') {
          self._syncTransform();
        }
      };

      this.el.addEventListener('componentchanged', this._onTransformChanged);
    },

    update: function () {
      this._syncPortal();
    },

    remove: function () {
      this.el.removeEventListener('componentchanged', this._onTransformChanged);
      this._clearPendingSceneListeners();
      if (this._portalId) {
        const sceneEl = this.el && this.el.sceneEl;
        const manager = sceneEl && sceneEl.components && sceneEl.components['aw-portals'];
        if (manager && typeof manager.removeStaticPortal === 'function') {
          manager.removeStaticPortal(this._portalId);
        }
        this._portalId = null;
      }
    },

    _clearPendingSceneListeners: function () {
      if (!this._waitingScene) return;
      this._waitingScene.removeEventListener('componentinitialized', this._onSceneManagerReady);
      this._waitingScene.removeEventListener('loaded', this._onSceneManagerReady);
      this._waitingScene = null;
    },

    _ensureManager: function () {
      const sceneEl = this.el && this.el.sceneEl;
      if (!sceneEl) return null;
      let comp = sceneEl.components && sceneEl.components['aw-portals'];
      if (comp && comp.initialized && comp._portals && comp._containerEl) {
        return comp;
      }
      if (!sceneEl.hasAttribute('aw-portals')) {
        sceneEl.setAttribute('aw-portals', '');
      }
      comp = sceneEl.components && sceneEl.components['aw-portals'];
      if (comp && comp.initialized && comp._portals && comp._containerEl) {
        return comp;
      }
      if (this._waitingScene !== sceneEl) {
        this._clearPendingSceneListeners();
        this._waitingScene = sceneEl;
        sceneEl.addEventListener('componentinitialized', this._onSceneManagerReady);
        sceneEl.addEventListener('loaded', this._onSceneManagerReady);
      }
      return null;
    },

    _readTransform: function () {
      const obj = this.el && this.el.object3D;
      let position = { x: 0, y: 0, z: 0 };
      let rotationY = 0;

      if (obj && typeof obj.updateWorldMatrix === 'function' && this._tmpPos && this._tmpQuat && this._tmpEuler) {
        obj.updateWorldMatrix(true, false);
        obj.getWorldPosition(this._tmpPos);
        obj.getWorldQuaternion(this._tmpQuat);
        this._tmpEuler.setFromQuaternion(this._tmpQuat, 'YXZ');
        if (Number.isFinite(this._tmpPos.x) && Number.isFinite(this._tmpPos.y) && Number.isFinite(this._tmpPos.z)) {
          position = { x: this._tmpPos.x, y: this._tmpPos.y, z: this._tmpPos.z };
        }
        if (Number.isFinite(this._tmpEuler.y)) {
          rotationY = this._tmpEuler.y;
        }
      } else {
        const parsedPos = parsePositionAttr(this.el.getAttribute('position'));
        if (parsedPos) position = parsedPos;
        const parsedRot = parsePositionAttr(this.el.getAttribute('rotation'));
        if (parsedRot) rotationY = parsedRot.y * DEG2RAD;
      }

      return { position, rotationY };
    },

    _syncTransform: function () {
      if (!this._portalId) return;
      const manager = this._ensureManager();
      if (!manager) return;
      const transform = this._readTransform();
      manager.updateStaticPortal(this._portalId, {
        position: transform.position,
        rotationY: transform.rotationY
      });
    },

    _syncPortal: function () {
      const manager = this._ensureManager();
      if (!manager) return;

      const d = this.data;
      if (!d.url || !d.url.trim()) {
        if (this._portalId) {
          manager.removeStaticPortal(this._portalId);
          this._portalId = null;
        }
        return;
      }

      const transform = this._readTransform();
      const cfg = {
        url: d.url,
        title: d.title,
        subtitle: d.subtitle,
        color: d.color,
        preview: d.preview,
        size: d.size,
        vr: d.vr,
        model: d.model,
        walkEntry: d.walkEntry,
        name: d.name,
        position: transform.position,
        rotationY: transform.rotationY
      };

      if (this._portalId) {
        const updated = manager.updateStaticPortal(this._portalId, cfg);
        if (updated && updated.ok) return;
        this._portalId = null;
      }

      const created = manager.addStaticPortal(cfg);
      if (created && created.ok && created.portal) {
        this._portalId = created.portal.id;
      }
    }
  });

  function snapshotPortal(p) {
    const snap = {
      id: p.id,
      url: p.url,
      origin: p.origin,
      title: p.title,
      subtitle: p.subtitle || '',
      color: p.color,
      modelSource: p.modelSource,
      model: p.model || 'auto',
      preview: p.preview || '',
      size: p.size || 1,
      vr: p.vr || 'auto',
      vrStatus: p.vrStatus || 'unknown',
      walkEntry: p.walkEntry || '',
      name: p.name || '',
      audience: p.audience,
      position: { x: p.position.x, y: p.position.y, z: p.position.z },
      rotationY: p.rotationY,
      createdAt: p.createdAt,
      expiresAt: p.expiresAt
    };
    if (p.isStatic) {
      snap.isStatic = true;
    }
    if (p.isRemote) {
      snap.isRemote = true;
      snap.ownerId = p.ownerId;
      snap.ownerLabel = p.ownerLabel;
      snap.remoteKey = p.remoteKey;
      snap.hidden = Boolean(p.hidden);
    }
    return snap;
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target.isContentEditable);
  }
})();
