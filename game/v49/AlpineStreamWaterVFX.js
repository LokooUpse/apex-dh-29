import { isNodeRendererActive } from '../TSLMaterialUtils.js';
import { createAlpineStreamTSL, createAlpineCascadeTSL } from '../TSLEnvironmentShaders.js';
/**
 * AlpineStreamWaterVFX.js
 * 100% offline, standalone Three.js ES module for a photorealistic living
 * alpine mountain stream and stepped waterfall cascade shader.
 *
 * Designed for APEX DH-29 downhill MTB game.
 * - Zero external textures (100% procedural GLSL ES 1.0)
 * - Zero per-frame heap allocations in update(dt)
 * - Exports createAlpineStreamWater(THREE, options = {})
 */

const QUALITY_PRESETS = {
  low: {
    segX: 14,
    segZ: 56,
    cascadeSegX: 14,
    cascadeSegZ: 18,
    octaves: 2,
    level: 0.0,
  },
  medium: {
    segX: 20,
    segZ: 76,
    cascadeSegX: 18,
    cascadeSegZ: 24,
    octaves: 3,
    level: 1.0,
  },
  high: {
    segX: 24,
    segZ: 96,
    cascadeSegX: 24,
    cascadeSegZ: 28,
    octaves: 4,
    level: 2.0,
  },
  ultra: {
    segX: 32,
    segZ: 128,
    cascadeSegX: 28,
    cascadeSegZ: 34,
    octaves: 5,
    level: 3.0,
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Natural S-curve meander centerline offset X as a function of normalized
 * downstream parameter t in [0, 1].
 */
function streamCenterX(t, length) {
  const s1 = Math.sin(t * Math.PI * 2.15 + 0.35);
  const s2 = Math.sin(t * Math.PI * 4.1 - 0.6);
  const amp = length * 0.055;
  return (s1 * 0.78 + s2 * 0.22) * amp;
}

/**
 * Stream width multiplier along t: slightly narrower at cascade lip,
 * noticeably wider at the plunge pool basin, gentle organic variation elsewhere.
 */
function streamWidthScale(t) {
  const pool = Math.exp(-Math.pow((t - 0.365) / 0.085, 2.0)) * 0.34;
  const lipPinch = Math.exp(-Math.pow((t - 0.245) / 0.055, 2.0)) * -0.14;
  const riffle = Math.sin(t * Math.PI * 5.2 + 1.1) * 0.06;
  return clamp(1.0 + pool + lipPinch + riffle, 0.78, 1.42);
}

/**
 * Stepped rocky alpine elevation profile along t in [0, 1].
 * Upper shelf drops gently -> two-step cascade drop -> plunge pool -> lower run.
 */
function streamElevationY(t, length, cascadeHeight) {
  const slopeTotal = length * 0.022; // gentle ~2.2% alpine grade anchored around y=0 at t=0.55
  const baseSlope = (0.55 - t) * slopeTotal;

  // Main upper-to-lower cascade drop near the upstream end (t in 0.22..0.32)
  const step1 = 1.0 - smoothstep(0.215, 0.268, t);
  const step2 = 1.0 - smoothstep(0.268, 0.312, t);
  const cascadeDrop = (step1 * 0.62 + step2 * 0.38) * cascadeHeight;

  // Subtle pool depression right below the cascade
  const poolDip = Math.exp(-Math.pow((t - 0.345) / 0.055, 2.0)) * (cascadeHeight * 0.05);

  return baseSlope + cascadeDrop - poolDip;
}

/**
 * Builds the meandering alpine stream ribbon BufferGeometry.
 */
function buildStreamGeometry(THREE, length, width, cascadeHeight, segX, segZ) {
  const cols = segX + 1;
  const rows = segZ + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const aDepth = new Float32Array(vertexCount);
  const aFlowSpeed = new Float32Array(vertexCount);
  const aBankEdge = new Float32Array(vertexCount);
  const aCascade = new Float32Array(vertexCount);

  const indices = new Uint32Array(segX * segZ * 6);

  const halfLen = length * 0.5;
  let vi = 0;

  for (let iz = 0; iz <= segZ; iz++) {
    const t = iz / segZ; // 0 = upstream, 1 = downstream
    const z = -halfLen + t * length;
    const cx = streamCenterX(t, length);
    const cy = streamElevationY(t, length, cascadeHeight);
    const wScale = streamWidthScale(t);
    const localHalfWidth = width * 0.5 * wScale;

    // Tangent in XZ for perpendicular cross-section so ribbon stays uniform
    const eps = 1.0 / Math.max(segZ, 1);
    const tNext = Math.min(1.0, t + eps);
    const tPrev = Math.max(0.0, t - eps);
    const dx = streamCenterX(tNext, length) - streamCenterX(tPrev, length);
    const dz = (tNext - tPrev) * length;
    const invLen = 1.0 / Math.max(1e-6, Math.hypot(dx, dz));
    const nx = dz * invLen; // perpendicular X
    const nz = -dx * invLen; // perpendicular Z

    // Cascade and plunge zone masks
    const onCascade = smoothstep(0.20, 0.23, t) * (1.0 - smoothstep(0.305, 0.34, t));
    const inPlunge = Math.exp(-Math.pow((t - 0.335) / 0.068, 2.0));
    const inPool = Math.exp(-Math.pow((t - 0.385) / 0.085, 2.0));

    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX; // 0 = left bank, 1 = right bank
      const s = u * 2.0 - 1.0; // -1 .. +1
      const offset = s * localHalfWidth;

      const x = cx + nx * offset;
      const pz = z + nz * offset;

      // Cross-sectional depth profile: shallow translucent banks -> deep emerald center
      const centerProfile = 1.0 - s * s;
      const depthRaw = Math.pow(Math.max(0.0, centerProfile), 0.72);
      const depth = clamp(depthRaw * (0.85 + inPool * 0.35), 0.0, 1.0);

      // Gentle crown lift in rapid center and shallow taper at bank edges
      const waterCrown = depth * 0.045 + inPlunge * depth * 0.06;
      const y = cy + waterCrown;

      const p3 = vi * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = pz;

      const u2 = vi * 2;
      uvs[u2] = u;
      uvs[u2 + 1] = t;

      aDepth[vi] = depth;
      aBankEdge[vi] = clamp(1.0 - Math.min(u, 1.0 - u) * 5.2, 0.0, 1.0);
      aCascade[vi] = clamp(Math.max(onCascade, inPlunge * 0.85), 0.0, 1.0);

      // Faster flow in channel center & cascade drop, slower along banks and pool edges
      const baseSpeed = 0.65 + depth * 0.75 + onCascade * 1.45 - inPool * 0.25;
      aFlowSpeed[vi] = clamp(baseSpeed, 0.35, 2.8);

      vi++;
    }
  }

  let ii = 0;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;

      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;

      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(aDepth, 1));
  geometry.setAttribute('aFlowSpeed', new THREE.BufferAttribute(aFlowSpeed, 1));
  geometry.setAttribute('aBankEdge', new THREE.BufferAttribute(aBankEdge, 1));
  geometry.setAttribute('aCascade', new THREE.BufferAttribute(aCascade, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  return geometry;
}

/**
 * Builds the curved falling water sheet (cascadeMesh) draped cleanly over
 * the stepped cascade lip and flaring slightly into the plunge pool.
 */
function buildCascadeSheetGeometry(THREE, length, width, cascadeHeight, segX, segZ) {
  const cols = segX + 1;
  const rows = segZ + 1;
  const vertexCount = cols * rows;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const aEdge = new Float32Array(vertexCount);
  const indices = new Uint32Array(segX * segZ * 6);

  const halfLen = length * 0.5;
  const tStart = 0.218;
  const tEnd = 0.326;
  let vi = 0;

  for (let iz = 0; iz <= segZ; iz++) {
    const v = iz / segZ; // 0 = upper lip, 1 = plunge pool splashdown
    const t = tStart + v * (tEnd - tStart);
    const z = -halfLen + t * length;
    const cx = streamCenterX(t, length);
    const baseY = streamElevationY(t, length, cascadeHeight);

    // Slight ballistic arc so the falling sheet has volumetric thickness
    const arcLift = Math.sin(v * Math.PI) * (0.14 + cascadeHeight * 0.055);
    const lipFlare = smoothstep(0.6, 1.0, v) * 0.16;
    const localHalfWidth = width * 0.44 * streamWidthScale(t) * (1.0 + lipFlare);

    const eps = 0.005;
    const dx = streamCenterX(t + eps, length) - streamCenterX(t - eps, length);
    const dz = eps * 2.0 * length;
    const invLen = 1.0 / Math.max(1e-6, Math.hypot(dx, dz));
    const nx = dz * invLen;
    const nz = -dx * invLen;

    // Micro organic curtain waviness across the cascade lip
    for (let ix = 0; ix <= segX; ix++) {
      const u = ix / segX;
      const s = u * 2.0 - 1.0;
      const curtainRib = Math.sin(u * Math.PI * 5.0 + 0.4) * 0.045 * Math.sin(v * Math.PI);
      const offset = s * localHalfWidth;

      const x = cx + nx * offset;
      const pz = z + nz * offset + curtainRib * 0.5;
      const y = baseY + arcLift + 0.03 + curtainRib;

      const p3 = vi * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = pz;

      const u2 = vi * 2;
      uvs[u2] = u;
      uvs[u2 + 1] = v;

      aEdge[vi] = clamp(1.0 - Math.min(u, 1.0 - u) * 3.8, 0.0, 1.0);
      vi++;
    }
  }

  let ii = 0;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;

      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;

      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(aEdge, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  return geometry;
}

const STREAM_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uFlowSpeed;
uniform float uLength;

attribute float aDepth;
attribute float aFlowSpeed;
attribute float aBankEdge;
attribute float aCascade;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying float vDepth;
varying float vFlowSpeed;
varying float vBankEdge;
varying float vCascade;
varying float vWaveCrest;

void main() {
  vUv = uv;
  vDepth = aDepth;
  vFlowSpeed = aFlowSpeed;
  vBankEdge = aBankEdge;
  vCascade = aCascade;

  vec3 pos = position;
  float bankDamp = 1.0 - aBankEdge * aBankEdge;
  float flowPhase = uv.y * uLength * 1.15 - uTime * (2.6 * uFlowSpeed * aFlowSpeed);
  float crossPhase = uv.x * 11.0;

  // Dual-harmonic Gerstner-style wave displacement along flow direction
  float w1 = sin(flowPhase + sin(crossPhase * 0.5) * 0.8);
  float w2 = cos(flowPhase * 1.85 - crossPhase * 0.72 + uTime * 1.3);
  float rippleAmp = (0.022 + aCascade * 0.045) * bankDamp;

  float dispY = (w1 * 0.65 + w2 * 0.35) * rippleAmp;
  float dispZ = cos(flowPhase) * rippleAmp * 0.45;

  pos.y += dispY;
  pos.z += dispZ;

  vWaveCrest = clamp((w1 * 0.5 + 0.5) * 0.65 + (w2 * 0.5 + 0.5) * 0.35, 0.0, 1.0);
  vLocalPos = pos;

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormal = normalize(normalMatrix * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const STREAM_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uFlowSpeed;
uniform float uLength;
uniform float uWidth;
uniform float uQuality;
uniform vec3 uSunDir;
uniform vec3 uBoulders[6];

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNormal;
varying float vDepth;
varying float vFlowSpeed;
varying float vBankEdge;
varying float vCascade;
varying float vWaveCrest;

// Hash & 2D value noise (GLSL ES 1.0 compatible, zero texture lookups)
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float val = 0.0;
  float amp = 0.5;
  float freq = 1.0;
  for (int i = 0; i < 5; i++) {
    if (float(i) > uQuality + 1.0) break;
    val += amp * vnoise(p * freq);
    p = mat2(0.80, -0.60, 0.60, 0.80) * p;
    freq *= 2.04;
    amp *= 0.5;
  }
  return val;
}

// Dual-layer scrolling multi-octave height field for lively alpine current ripples
float waveHeight(vec2 flowUv, float t) {
  float s = uFlowSpeed * 0.85;
  vec2 uv1 = vec2(flowUv.x * 1.45, flowUv.y * 0.92 - t * s * 0.52);
  vec2 uv2 = vec2(flowUv.x * 2.25 + 3.7, flowUv.y * 1.38 - t * s * 0.88);
  vec2 uv3 = vec2(flowUv.x * 0.72 - 1.9, flowUv.y * 2.1 - t * s * 0.36);

  float l1 = fbm(uv1);
  float l2 = fbm(uv2 + vec2(l1 * 0.35, -l1 * 0.25));
  float g1 = sin(flowUv.y * 4.8 - t * s * 3.4 + sin(flowUv.x * 2.9) * 1.1) * 0.5 + 0.5;
  float g2 = cos(flowUv.y * 7.6 - t * s * 4.9 - flowUv.x * 3.4) * 0.5 + 0.5;

  float base = l1 * 0.44 + l2 * 0.34 + (g1 * 0.13 + g2 * 0.09);
  if (uQuality >= 1.5) {
    base += (vnoise(uv3 * 2.1) - 0.5) * 0.16;
  }
  return base;
}

// Procedural warm golden-hour sunset & alpine sky reflection gradient
vec3 evalAlpineSunsetSky(vec3 reflDir, vec3 sunDir) {
  float up = clamp(reflDir.y, 0.0, 1.0);
  vec3 zenithCol = vec3(0.20, 0.38, 0.62);    // crisp alpine dusk blue
  vec3 midSkyCol = vec3(0.68, 0.52, 0.54);    // soft rose-lavender transition
  vec3 horizonCol = vec3(0.98, 0.66, 0.38);   // warm golden-amber horizon

  vec3 sky = mix(horizonCol, midSkyCol, smoothstep(0.0, 0.28, up));
  sky = mix(sky, zenithCol, smoothstep(0.22, 0.88, up));

  float sunAlign = max(dot(reflDir, sunDir), 0.0);
  sky += vec3(1.0, 0.78, 0.45) * pow(sunAlign, 10.0) * 0.55;
  sky += vec3(1.0, 0.92, 0.72) * pow(sunAlign, 96.0) * 0.95;

  return sky;
}

void main() {
  vec2 flowUv = vec2(vUv.x * uWidth, vUv.y * uLength * 0.65);

  // Finite-difference normal perturbation from dual-layer scrolling fBM + Gerstner ripples
  float eps = 0.065;
  float hC = waveHeight(flowUv, uTime);
  float hX = waveHeight(flowUv + vec2(eps, 0.0), uTime);
  float hY = waveHeight(flowUv + vec2(0.0, eps), uTime);

  float bumpScale = 1.65 + vCascade * 1.15 + vFlowSpeed * 0.35;
  vec3 rippleN = vec3((hC - hX) * bumpScale, 1.0, (hC - hY) * bumpScale);

  vec3 geomN = normalize(vNormal);
  vec3 N = normalize(vec3(
    geomN.x + rippleN.x * 0.78,
    geomN.y * 1.05,
    geomN.z + rippleN.z * 0.78
  ));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  // 1. Depth-based glacial alpine water coloration
  // Shallow banks: crystal-clear amber/pebble-tinted (alpha ~0.35)
  // Deep center: translucent emerald-turquoise #0e5c63 -> #1d8a88 (alpha ~0.88)
  vec3 pebbleTint = vec3(0.46, 0.36, 0.24);
  vec3 shallowAmber = vec3(0.54, 0.44, 0.28);
  vec3 midTurquoise = vec3(0.114, 0.541, 0.533); // #1d8a88
  vec3 deepEmerald = vec3(0.055, 0.361, 0.388);  // #0e5c63

  // Subtle submerged river pebble & caustic sparkle pattern in shallow water
  float pebblePat = vnoise(flowUv * 4.5 + vec2(0.4, 1.2)) * 0.65 + vnoise(flowUv * 9.0) * 0.35;
  vec3 shallowCol = mix(pebbleTint, shallowAmber, pebblePat);
  float caustic = pow(clamp(hC * 1.25, 0.0, 1.0), 3.0) * (1.0 - vDepth) * 0.22;
  shallowCol += vec3(0.95, 0.85, 0.62) * caustic;

  vec3 centerCol = mix(midTurquoise, deepEmerald, smoothstep(0.32, 0.96, vDepth));
  vec3 waterCol = mix(shallowCol, centerCol, smoothstep(0.06, 0.72, vDepth));

  // Slight emerald brightening under rushing crests (subsurface glacial scatter)
  float sss = pow(clamp(dot(V, -L) * 0.5 + 0.5, 0.0, 1.0), 3.0) * vWaveCrest * 0.16;
  waterCol += vec3(0.14, 0.52, 0.50) * sss;

  // 2. Warm sunset & alpine sky Fresnel reflection
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.2);
  fresnel = clamp(fresnel * (0.68 + vDepth * 0.32), 0.05, 0.82);

  vec3 reflDir = reflect(-V, N);
  vec3 skyReflect = evalAlpineSunsetSky(reflDir, L);
  vec3 finalCol = mix(waterCol, skyReflect, fresnel);

  // 3. Crisp golden-hour sunset sun specular glints
  float ndoth = max(dot(N, H), 0.0);
  float sunGlint = pow(ndoth, 110.0);
  float sunSheen = pow(ndoth, 18.0) * 0.18;
  vec3 sunCol = vec3(1.0, 0.84, 0.58);
  finalCol += sunCol * (sunGlint * 1.85 + sunSheen);

  // 4. Animated aerated white-water foam
  float foamNoiseA = fbm(vec2(flowUv.x * 2.1, flowUv.y * 1.25 - uTime * uFlowSpeed * 0.95));
  float foamNoiseB = fbm(vec2(flowUv.x * 3.8 + 4.3, flowUv.y * 2.2 - uTime * uFlowSpeed * 1.45));
  float foamTex = clamp(foamNoiseA * 0.6 + foamNoiseB * 0.4, 0.0, 1.0);

  // 4a. Foamy bank edges
  float bankFoam = smoothstep(0.18, 0.88, vBankEdge) * smoothstep(0.32, 0.72, foamTex);
  bankFoam *= 0.88;

  // 4b. Scrolling current foam ribbons along streamlines
  float ribbonMask = smoothstep(0.62, 0.88, sin(vUv.x * 16.0 + foamNoiseA * 4.2) * 0.5 + 0.5);
  float currentRibbons = ribbonMask * smoothstep(0.45, 0.82, foamTex) * (0.18 + vDepth * 0.24 + vCascade * 0.45);

  // 4c. Organic lacy white-water foam collars & V-wakes around boulder obstacles uBoulders[6]
  float boulderFoam = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 b = uBoulders[i];
    if (b.z > 0.01) {
      vec2 rel = vLocalPos.xz - b.xy;
      float dist = length(rel) + (foamNoiseA - 0.5) * 0.34;
      float ringWidth = b.z * 0.36 + 0.16;

      // Tight lacy aerated collar right at the rock waterline (not a flat disc)
      float collar = smoothstep(b.z * 0.45, b.z * 0.82, dist) *
                     (1.0 - smoothstep(b.z * 0.82, b.z + ringWidth, dist));
      float innerSplash = (1.0 - smoothstep(b.z * 0.65, b.z * 1.05, dist)) * smoothstep(0.42, 0.82, foamNoiseB);

      // Downstream frothy V-wake tail (positive Z is downstream)
      float downstream = smoothstep(0.0, b.z * 0.9, rel.y) *
                         (1.0 - smoothstep(b.z * 0.9, b.z * 2.8 + 0.6, rel.y));
      float vSpread = abs(abs(rel.x) - rel.y * 0.28);
      float lateral = exp(-pow(vSpread / max(0.18, b.z * 0.55), 2.0));
      float wake = downstream * lateral * 0.85;

      float lacyBreakup = smoothstep(0.32, 0.78, foamNoiseB * 0.62 + foamNoiseA * 0.38);
      boulderFoam = max(boulderFoam, max(max(collar * 1.05, innerSplash), wake) * lacyBreakup);
    }
  }

  // 4d. Waterfall lip & plunge pool churning foam
  float plungeFoam = vCascade * smoothstep(0.18, 0.82, foamTex + vWaveCrest * 0.28 + 0.22);
  float lipBoost = smoothstep(0.21, 0.24, vUv.y) * (1.0 - smoothstep(0.28, 0.33, vUv.y));
  plungeFoam = clamp(plungeFoam * 0.95 + lipBoost * 0.45, 0.0, 1.0);

  float totalFoam = clamp(max(max(bankFoam, currentRibbons), max(boulderFoam, plungeFoam)), 0.0, 1.0);

  // Warm golden-tinted white-water foam so it integrates with sunset light
  vec3 foamLit = mix(vec3(0.84, 0.92, 0.94), vec3(1.0, 0.93, 0.82), clamp(L.y * 0.8 + 0.25, 0.0, 1.0));
  float foamDiffuse = 0.72 + 0.28 * max(dot(N, L), 0.0);
  finalCol = mix(finalCol, foamLit * foamDiffuse, totalFoam * 0.92);

  // Alpha: feather smoothly to 0.0 at bank edges & ribbon ends so water kisses wet cobbles naturally
  float edgeFadeX = smoothstep(0.0, 0.11, vUv.x) * smoothstep(1.0, 0.89, vUv.x);
  float edgeFadeZ = smoothstep(0.0, 0.06, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
  float alpha = mix(0.28, 0.86, smoothstep(0.0, 0.78, vDepth));
  alpha = clamp(max(alpha, totalFoam * 0.94), 0.0, 0.96) * edgeFadeX * edgeFadeZ;

  gl_FragColor = vec4(finalCol, alpha);
}
`;

const CASCADE_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uFlowSpeed;

attribute float aEdge;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vEdge;

void main() {
  vUv = uv;
  vEdge = aEdge;

  vec3 pos = position;
  float curtain = sin(uv.x * 18.0 + uTime * 3.1) * cos(uv.y * 12.0 - uTime * 11.0 * uFlowSpeed);
  pos += normal * (curtain * 0.032 * (1.0 - aEdge * 0.7));

  vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldPosition.xyz;
  vNormal = normalize(normalMatrix * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const CASCADE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform float uFlowSpeed;
uniform float uQuality;
uniform vec3 uSunDir;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vEdge;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.12);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    if (float(i) > uQuality + 1.0) break;
    v += a * vnoise(p);
    p *= 2.05;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  // Fast downward aerated water streaks
  float speed = uFlowSpeed * 2.15;
  float s1 = fbm(vec2(vUv.x * 11.0, vUv.y * 2.4 - uTime * speed));
  float s2 = fbm(vec2(vUv.x * 23.0 + 3.1, vUv.y * 3.8 - uTime * speed * 1.45));
  float streaks = clamp(s1 * 0.62 + s2 * 0.38, 0.0, 1.0);

  vec3 coreTurquoise = vec3(0.114, 0.541, 0.533); // #1d8a88
  vec3 deepTeal = vec3(0.055, 0.361, 0.388);      // #0e5c63
  vec3 foamWhite = vec3(0.95, 0.96, 0.93);
  vec3 sunsetRim = vec3(1.0, 0.85, 0.60);

  float foamMask = smoothstep(0.28, 0.72, streaks + smoothstep(0.7, 1.0, vUv.y) * 0.38 + (1.0 - smoothstep(0.0, 0.16, vUv.y)) * 0.32);
  vec3 waterCol = mix(deepTeal, coreTurquoise, s1);
  vec3 col = mix(waterCol, foamWhite, foamMask);

  // Golden-hour sunset specular sparkle across falling aerated sheets
  float spec = pow(max(dot(N, H), 0.0), 72.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += sunsetRim * (spec * 1.2 + rim * 0.25);

  // Soft lateral and lip/splash feathering
  float sideFade = 1.0 - smoothstep(0.55, 1.0, vEdge);
  float topFade = smoothstep(0.0, 0.08, vUv.y);
  float bottomFade = 1.0 - smoothstep(0.84, 1.0, vUv.y);
  float alpha = sideFade * topFade * bottomFade * mix(0.48, 0.94, foamMask);

  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * Helper to normalize a sun direction vector from Vector3, Array, or {x,y,z}.
 */
function writeSunDirection(target, input) {
  if (!input) {
    target.set(0.58, 0.28, 0.76).normalize();
    return;
  }
  if (Array.isArray(input)) {
    target.set(input[0] ?? 0.58, input[1] ?? 0.28, input[2] ?? 0.76);
  } else if (typeof input.x === 'number') {
    target.set(input.x, input.y, input.z);
  } else {
    target.set(0.58, 0.28, 0.76);
  }
  if (target.lengthSq() < 1e-8) {
    target.set(0.58, 0.28, 0.76);
  }
  target.normalize();
}

/**
 * Build default natural river boulder obstacle coordinates (x, z, radius)
 * positioned along the meandering stream ribbon so white-water wake foam is
 * immediately visible even if the caller doesn't pass custom boulders.
 */
function createDefaultBoulders(THREE, length, width) {
  const specs = [
    { t: 0.12, uOffset: 0.26, r: 0.42 },
    { t: 0.37, uOffset: -0.22, r: 0.55 },
    { t: 0.49, uOffset: 0.20, r: 0.48 },
    { t: 0.63, uOffset: -0.18, r: 0.44 },
    { t: 0.77, uOffset: 0.28, r: 0.38 },
    { t: 0.89, uOffset: -0.12, r: 0.36 },
  ];
  const halfLen = length * 0.5;
  return specs.map((s) => {
    const cx = streamCenterX(s.t, length);
    const x = cx + s.uOffset * width * streamWidthScale(s.t);
    const z = -halfLen + s.t * length;
    return new THREE.Vector3(x, z, s.r);
  });
}

function normalizeBoulders(THREE, input, length, width) {
  if (!Array.isArray(input) || input.length === 0) {
    return createDefaultBoulders(THREE, length, width);
  }
  const out = [];
  for (let i = 0; i < 6; i++) {
    const b = input[i];
    if (!b) {
      out.push(new THREE.Vector3(0, 0, 0));
    } else if (Array.isArray(b)) {
      out.push(new THREE.Vector3(b[0] || 0, b[1] || 0, b[2] || 0));
    } else if (b.isVector3) {
      out.push(b.clone());
    } else {
      out.push(new THREE.Vector3(b.x || 0, b.z ?? b.y ?? 0, b.radius ?? b.r ?? 0));
    }
  }
  return out;
}

/**
 * Create a standalone, 100% procedural alpine mountain stream & waterfall cascade VFX.
 *
 * @param {object} THREE - Three.js namespace
 * @param {object} [options={}]
 * @param {number} [options.length=28]
 * @param {number} [options.width=4.6]
 * @param {number} [options.cascadeHeight=2.2]
 * @param {THREE.Vector3|number[]|{x:number,y:number,z:number}} [options.sunDir]
 * @param {'low'|'medium'|'high'|'ultra'} [options.quality='high']
 * @param {Array} [options.boulders] - Up to 6 boulder obstacle coords (x, z, radius)
 * @param {number} [options.flowSpeed=1.0]
 * @returns {{ group, mesh, cascadeMesh, update(dt), setSunDirection(dir), setQuality(q), dispose() }}
 */
export function createAlpineStreamWater(THREE, options = {}) {
  const length = typeof options.length === 'number' ? options.length : 28.0;
  const width = typeof options.width === 'number' ? options.width : 4.6;
  const cascadeHeight = typeof options.cascadeHeight === 'number' ? options.cascadeHeight : 2.2;
  const flowSpeed = typeof options.flowSpeed === 'number' ? options.flowSpeed : 1.0;

  let currentQualityKey =
    options.quality && QUALITY_PRESETS[options.quality] ? options.quality : 'high';
  const preset = QUALITY_PRESETS[currentQualityKey];

  const sunDir = new THREE.Vector3();
  writeSunDirection(sunDir, options.sunDir);

  const boulders = normalizeBoulders(THREE, options.boulders, length, width);

  const group = new THREE.Group();
  group.name = 'AlpineStreamWaterVFX';

  const streamGeo = buildStreamGeometry(
    THREE,
    length,
    width,
    cascadeHeight,
    preset.segX,
    preset.segZ
  );

  const streamUniforms = {
    uTime: { value: 0.0 },
    uFlowSpeed: { value: flowSpeed },
    uLength: { value: length },
    uWidth: { value: width },
    uQuality: { value: preset.level },
    uSunDir: { value: sunDir.clone() },
    uBoulders: { value: boulders },
  };

  const tslStreamMat = isNodeRendererActive()
    ? createAlpineStreamTSL({ flowSpeed, length, width, qualityLevel: preset.level, sunDir })
    : null;
  const streamMat = tslStreamMat || new THREE.ShaderMaterial({
    uniforms: streamUniforms,
    vertexShader: STREAM_VERTEX_SHADER,
    fragmentShader: STREAM_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const activeStreamUniforms = tslStreamMat ? tslStreamMat.uniforms : streamUniforms;

  const mesh = new THREE.Mesh(streamGeo, streamMat);
  mesh.name = 'AlpineStreamRibbon';
  mesh.renderOrder = 2;
  group.add(mesh);

  const cascadeGeo = buildCascadeSheetGeometry(
    THREE,
    length,
    width,
    cascadeHeight,
    preset.cascadeSegX,
    preset.cascadeSegZ
  );

  const cascadeUniforms = {
    uTime: { value: 0.0 },
    uFlowSpeed: { value: flowSpeed },
    uQuality: { value: preset.level },
    uSunDir: { value: sunDir.clone() },
  };

  const tslCascadeMat = isNodeRendererActive()
    ? createAlpineCascadeTSL({ flowSpeed, qualityLevel: preset.level, sunDir })
    : null;
  const cascadeMat = tslCascadeMat || new THREE.ShaderMaterial({
    uniforms: cascadeUniforms,
    vertexShader: CASCADE_VERTEX_SHADER,
    fragmentShader: CASCADE_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const activeCascadeUniforms = tslCascadeMat ? tslCascadeMat.uniforms : cascadeUniforms;

  const cascadeMesh = new THREE.Mesh(cascadeGeo, cascadeMat);
  cascadeMesh.name = 'AlpineStreamCascade';
  cascadeMesh.renderOrder = 3;
  group.add(cascadeMesh);

  let elapsed = 0.0;
  let disposed = false;

  // Reusable scratch vector for setSunDirection (zero allocation on updates)
  const _tmpSun = new THREE.Vector3();

  function update(dt) {
    if (disposed) return;
    const step = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0.0;
    elapsed += step;
    activeStreamUniforms.uTime.value = elapsed;
    activeCascadeUniforms.uTime.value = elapsed;
  }

  function setSunDirection(dir) {
    writeSunDirection(_tmpSun, dir);
    activeStreamUniforms.uSunDir.value.copy(_tmpSun);
    activeCascadeUniforms.uSunDir.value.copy(_tmpSun);
  }

  function setQuality(q) {
    const next = QUALITY_PRESETS[q];
    if (!next || q === currentQualityKey) return;
    currentQualityKey = q;
    activeStreamUniforms.uQuality.value = next.level;
    activeCascadeUniforms.uQuality.value = next.level;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    streamGeo.dispose();
    streamMat.dispose();
    cascadeGeo.dispose();
    cascadeMat.dispose();
  }

  return {
    group,
    mesh,
    cascadeMesh,
    update,
    setSunDirection,
    setQuality,
    dispose,
  };
}
