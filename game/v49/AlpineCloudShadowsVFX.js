import { isNodeRendererActive } from '../TSLMaterialUtils.js';
import { createCloudShadowOverlayTSL, createSunbeamShaftTSL } from '../TSLEnvironmentShaders.js';
/**
 * AlpineCloudShadowsVFX.js
 * 100% offline, standalone Three.js ES module for APEX DH-29.
 *
 * Atmospheric lighting features:
 *  1. Drifting alpine cumulus cloud-shadow projection:
 *     - Deterministic world-space CPU sampler `sampleCloudShadow(x, z)`
 *       (2-octave smooth value noise drifting with wind).
 *     - `createCloudShadowTerrainUniforms()` + `CLOUD_SHADOW_GLSL` helper for
 *       direct integration into `AlpineTerrainMaterial`.
 *     - `createCloudShadowOverlayMesh(THREE, getHeight, size)` helper that
 *       drapes a soft multiplicative/cool-tinted shadow mesh over any terrain
 *       in standalone previews.
 *  2. Soft volumetric golden-hour sunbeams (god-ray shafts):
 *     - 6–10 angled, open-ended tapered light shafts slanting along `sunDir`
 *       over the creek gully through the spruce treeline.
 *     - Custom GLSL `ShaderMaterial` with `AdditiveBlending`, `depthWrite: false`,
 *       longitudinal top/bottom feathering, Fresnel edge attenuation
 *       `pow(abs(dot(vNormal, viewDir)), 1.8)`, slow animated dust-band shimmer,
 *       and real-time modulation by the drifting cloud shadow.
 *
 * Zero external dependencies, zero network/asset loads, zero per-frame heap
 * allocations inside `update(dt)`.
 */

// ---------------------------------------------------------------------------
// Quality presets
// ---------------------------------------------------------------------------
const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    beamCount: 6,
    radialSegments: 10,
    heightSegments: 1,
    overlaySegments: 24,
    beamIntensity: 0.78,
  }),
  medium: Object.freeze({
    beamCount: 7,
    radialSegments: 12,
    heightSegments: 1,
    overlaySegments: 36,
    beamIntensity: 0.9,
  }),
  high: Object.freeze({
    beamCount: 8,
    radialSegments: 16,
    heightSegments: 2,
    overlaySegments: 48,
    beamIntensity: 1.0,
  }),
  ultra: Object.freeze({
    beamCount: 10,
    radialSegments: 20,
    heightSegments: 2,
    overlaySegments: 64,
    beamIntensity: 1.12,
  }),
});

const MAX_BEAMS = 10;

// ---------------------------------------------------------------------------
// Deterministic math helpers (matched 1:1 with GLSL below)
// ---------------------------------------------------------------------------
function fract(x) {
  return x - Math.floor(x);
}

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2D(ix, iz) {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return fract(n);
}

function valueNoise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

/**
 * 2-octave smooth drifting value noise for alpine cumulus cloud shadows.
 * Returns a shadow factor in [0, 1] (0 = full sunlight, 1 = full cloud shadow).
 */
function evalCloudShadowNoise(x, z, time, windX, windZ, cloudSpeed, cloudScale, coverage) {
  const driftX = windX * cloudSpeed * time;
  const driftZ = windZ * cloudSpeed * time;

  const sx = (x - driftX) * cloudScale;
  const sz = (z - driftZ) * cloudScale;

  // 2-octave smooth value noise with slight cross-drift on second octave
  const n1 = valueNoise2D(sx, sz);
  const n2 = valueNoise2D(sx * 2.07 + 13.7, sz * 2.07 - 7.3 + time * 0.035);
  const fbm = n1 * 0.68 + n2 * 0.32;

  const edgeLow = clamp01(1.0 - coverage - 0.14);
  const edgeHigh = clamp01(1.0 - coverage + 0.16);
  return smoothstep(edgeLow, edgeHigh, fbm);
}

function parseDirection(dir, outX, fallbackX, fallbackY, fallbackZ) {
  let x = fallbackX;
  let y = fallbackY;
  let z = fallbackZ;
  if (dir) {
    if (Array.isArray(dir) && dir.length >= 3) {
      x = Number(dir[0]);
      y = Number(dir[1]);
      z = Number(dir[2]);
    } else if (typeof dir === 'object' && dir.x !== undefined) {
      x = Number(dir.x);
      y = Number(dir.y);
      z = Number(dir.z);
    }
  }
  const len = Math.hypot(x, y, z) || 1;
  outX[0] = x / len;
  outX[1] = y / len;
  outX[2] = z / len;
  return outX;
}

// ---------------------------------------------------------------------------
// Shared GLSL chunk for terrain materials (AlpineTerrainMaterial)
// ---------------------------------------------------------------------------
export const CLOUD_SHADOW_GLSL = /* glsl */ `
uniform float uCloudTime;
uniform float uCloudSpeed;
uniform float uCloudScale;
uniform float uCloudCoverage;
uniform float uCloudStrength;
uniform float uCloudWindX;
uniform float uCloudWindZ;

float _alpineCloudHash2D(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float _alpineCloudValueNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = _alpineCloudHash2D(i);
  float b = _alpineCloudHash2D(i + vec2(1.0, 0.0));
  float c = _alpineCloudHash2D(i + vec2(0.0, 1.0));
  float d = _alpineCloudHash2D(i + vec2(1.0, 1.0));

  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

// Returns shadow factor in [0, 1]: 0 = full sun, 1 = deep cloud shadow.
float sampleAlpineCloudShadow(vec2 worldXZ) {
  vec2 drift = vec2(uCloudWindX, uCloudWindZ) * (uCloudSpeed * uCloudTime);
  vec2 s = (worldXZ - drift) * uCloudScale;

  float n1 = _alpineCloudValueNoise2D(s);
  float n2 = _alpineCloudValueNoise2D(s * 2.07 + vec2(13.7, -7.3 + uCloudTime * 0.035));
  float fbm = n1 * 0.68 + n2 * 0.32;

  float edgeLow = clamp(1.0 - uCloudCoverage - 0.14, 0.0, 1.0);
  float edgeHigh = clamp(1.0 - uCloudCoverage + 0.16, 0.0, 1.0);
  return smoothstep(edgeLow, edgeHigh, fbm);
}

// Returns sunlit brightness multiplier in [1.0 - uCloudStrength, 1.0].
float sampleAlpineCloudLight(vec2 worldXZ) {
  return 1.0 - sampleAlpineCloudShadow(worldXZ) * uCloudStrength;
}
`;

// ---------------------------------------------------------------------------
// Exported helper: createCloudShadowTerrainUniforms()
// ---------------------------------------------------------------------------
/**
 * Returns a plain Three.js-compatible uniforms dictionary matching
 * `CLOUD_SHADOW_GLSL`, safe to merge into `AlpineTerrainMaterial`.
 */
export function createCloudShadowTerrainUniforms(options = {}) {
  const cloudSpeed = options.cloudSpeed !== undefined ? options.cloudSpeed : 5.5;
  const cloudScale = options.cloudScale !== undefined ? options.cloudScale : 0.024;
  const shadowCoverage = options.shadowCoverage !== undefined ? options.shadowCoverage : 0.48;
  const shadowStrength = options.shadowStrength !== undefined ? options.shadowStrength : 0.44;

  const wxRaw = options.windDir ? (Array.isArray(options.windDir) ? options.windDir[0] : options.windDir.x) : 0.86;
  const wzRaw = options.windDir ? (Array.isArray(options.windDir) ? options.windDir[1] ?? options.windDir[2] : options.windDir.z ?? options.windDir.y) : 0.51;
  const wLen = Math.hypot(wxRaw, wzRaw) || 1;

  return {
    uCloudTime: { value: 0.0 },
    uCloudSpeed: { value: cloudSpeed },
    uCloudScale: { value: cloudScale },
    uCloudCoverage: { value: shadowCoverage },
    uCloudStrength: { value: shadowStrength },
    uCloudWindX: { value: wxRaw / wLen },
    uCloudWindZ: { value: wzRaw / wLen },
  };
}

// ---------------------------------------------------------------------------
// Overlay Mesh Shaders
// ---------------------------------------------------------------------------
const OVERLAY_VERT = /* glsl */ `
varying vec2 vWorldXZ;
varying vec2 vUv;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldXZ = worldPos.xz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const OVERLAY_FRAG = /* glsl */ `
precision highp float;

varying vec2 vWorldXZ;
varying vec2 vUv;

uniform vec3 uShadowColor;
uniform float uOverlayOpacity;
uniform float uEdgeFeather;

${CLOUD_SHADOW_GLSL}

void main() {
  float shadow = sampleAlpineCloudShadow(vWorldXZ);

  // Soft radial edge fade so the draped mesh has zero hard borders
  vec2 centered = vUv * 2.0 - 1.0;
  float dist = length(centered);
  float edgeFade = 1.0 - smoothstep(1.0 - uEdgeFeather, 1.0, dist);

  float alpha = shadow * uCloudStrength * uOverlayOpacity * edgeFade;
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(uShadowColor, alpha);
}
`;

// ---------------------------------------------------------------------------
// Exported helper: createCloudShadowOverlayMesh(THREE, getHeight, size)
// ---------------------------------------------------------------------------
/**
 * Builds a terrain-draped soft cloud-shadow overlay mesh for standalone previews
 * so sweeping sunlit and cloud-shadowed patches across the valley are clearly visible.
 */
export function createCloudShadowOverlayMesh(THREE, getHeight, size = 90, options = {}) {
  const qualityKey = QUALITY_PRESETS[options.quality] ? options.quality : 'high';
  const preset = QUALITY_PRESETS[qualityKey];
  const segments = options.segments !== undefined ? options.segments : preset.overlaySegments;
  const yOffset = options.yOffset !== undefined ? options.yOffset : 0.12;
  const centerX = options.center ? options.center.x || 0 : 0;
  const centerZ = options.center ? options.center.z || 0 : 0;

  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);

  if (typeof getHeight === 'function') {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i) + centerX;
      const vz = pos.getZ(i) + centerZ;
      const h = getHeight(vx, vz);
      pos.setY(i, (Number.isFinite(h) ? h : 0) + yOffset);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
  } else {
    geometry.translate(0, yOffset, 0);
  }

  const sharedUniforms = options.uniforms || createCloudShadowTerrainUniforms(options);

  const uniforms = {
    uCloudTime: sharedUniforms.uCloudTime,
    uCloudSpeed: sharedUniforms.uCloudSpeed,
    uCloudScale: sharedUniforms.uCloudScale,
    uCloudCoverage: sharedUniforms.uCloudCoverage,
    uCloudStrength: sharedUniforms.uCloudStrength,
    uCloudWindX: sharedUniforms.uCloudWindX,
    uCloudWindZ: sharedUniforms.uCloudWindZ,
    uShadowColor: { value: new THREE.Color(options.shadowColor !== undefined ? options.shadowColor : 0x16243d) },
    uOverlayOpacity: { value: options.overlayOpacity !== undefined ? options.overlayOpacity : 0.88 },
    uEdgeFeather: { value: options.edgeFeather !== undefined ? options.edgeFeather : 0.28 },
  };

  const material = (isNodeRendererActive() && createCloudShadowOverlayTSL(sharedUniforms, options)) || new THREE.ShaderMaterial({
    uniforms,
    vertexShader: OVERLAY_VERT,
    fragmentShader: OVERLAY_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'AlpineCloudShadowOverlay';
  mesh.position.set(centerX, 0, centerZ);
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;

  return mesh;
}

// ---------------------------------------------------------------------------
// Volumetric Golden-Hour Sunbeam (God-Ray) Shaders
// ---------------------------------------------------------------------------
const SUNBEAM_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const SUNBEAM_FRAG = /* glsl */ `
precision highp float;

varying vec2 vUv;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;

uniform float uTime;
uniform float uPhase;
uniform float uOpacity;
uniform float uCloudFactor;
uniform vec3 uColorTop;
uniform vec3 uColorBottom;

float _beamHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float _beamNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = _beamHash(i);
  float b = _beamHash(i + vec2(1.0, 0.0));
  float c = _beamHash(i + vec2(0.0, 1.0));
  float d = _beamHash(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

void main() {
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 normal = normalize(vNormalWorld);

  // Soft edge Fresnel attenuation so shafts never look like hard geometric cones
  float fresnel = pow(abs(dot(normal, viewDir)), 1.8);

  // Smooth longitudinal fade at top (canopy entry) and bottom (creek gully mist)
  float bottomFade = smoothstep(0.0, 0.28, vUv.y);
  float topFade = smoothstep(1.0, 0.68, vUv.y);
  float longitudinal = bottomFade * topFade;

  // Slow animated shimmering dust-band noise drifting down along the shaft
  float bandA = sin(vUv.y * 16.0 - uTime * 0.42 + uPhase) * 0.5 + 0.5;
  float bandB = _beamNoise(vec2(vUv.x * 4.5 + uPhase, vUv.y * 5.0 - uTime * 0.16));
  float dustShimmer = mix(0.76, 1.18, bandA * 0.52 + bandB * 0.48);

  // Subtle vertical angular streaking like light filtered through spruce needles
  float streak = 0.80 + 0.20 * sin(vUv.x * 6.2831853 * 3.0 + uPhase * 1.7 + uTime * 0.08);

  // Modulate beam intensity by the drifting cloud shadow overhead
  float sunTransmission = mix(1.0, 0.22, uCloudFactor);

  float alpha = fresnel * longitudinal * dustShimmer * streak * sunTransmission * uOpacity;
  if (alpha < 0.002) discard;

  vec3 beamColor = mix(uColorBottom, uColorTop, smoothstep(0.05, 0.9, vUv.y));
  gl_FragColor = vec4(beamColor * alpha, alpha);
}
`;

// Deterministic layout table for 10 sunbeam shafts slanting across the creek gully
const SHAFT_LAYOUTS = Object.freeze([
  { x: -16, z: -12, topR: 1.8, botR: 5.2, len: 34, opacity: 0.115, phase: 0.3 },
  { x: -8, z: -6, topR: 2.2, botR: 6.2, len: 38, opacity: 0.135, phase: 1.7 },
  { x: 0, z: -2, topR: 2.5, botR: 7.0, len: 40, opacity: 0.145, phase: 2.9 },
  { x: 7, z: 3, topR: 2.0, botR: 5.6, len: 36, opacity: 0.125, phase: 4.1 },
  { x: 14, z: 8, topR: 1.9, botR: 5.4, len: 35, opacity: 0.11, phase: 5.3 },
  { x: -4, z: 10, topR: 1.6, botR: 4.8, len: 32, opacity: 0.10, phase: 0.9 },
  { x: 10, z: -11, topR: 1.7, botR: 5.0, len: 34, opacity: 0.105, phase: 2.2 },
  { x: -13, z: 3, topR: 2.1, botR: 5.9, len: 37, opacity: 0.12, phase: 3.6 },
  { x: 4, z: -16, topR: 1.8, botR: 5.2, len: 35, opacity: 0.095, phase: 4.8 },
  { x: -19, z: -3, topR: 1.5, botR: 4.5, len: 31, opacity: 0.09, phase: 5.9 },
]);

// ---------------------------------------------------------------------------
// Main exported factory: createAlpineCloudShadowsVFX(THREE, options = {})
// ---------------------------------------------------------------------------
/**
 * Creates sweeping alpine cloud shadows and soft golden-hour volumetric sunbeams.
 *
 * @param {object} THREE Three.js namespace object.
 * @param {object} [options]
 * @param {{x:number,y:number,z:number}|number[]} [options.sunDir] Default `(0.58, 0.28, 0.76)`.
 * @param {number} [options.cloudSpeed=5.5] Wind drift speed in m/s.
 * @param {number} [options.areaSize=90] Coverage diameter in meters.
 * @param {'low'|'medium'|'high'|'ultra'} [options.quality='high'] Quality preset.
 * @param {Function} [options.getHeight] Optional terrain height callback `(x, z) => y`.
 * @param {{x:number,z:number}} [options.center] Optional world XZ center.
 * @param {number} [options.shadowStrength=0.44] Max cloud darkening factor.
 * @param {number} [options.shadowCoverage=0.48] Cloud coverage fraction.
 * @param {number} [options.cloudScale=0.024] World-space noise frequency.
 * @param {boolean} [options.includeOverlay=true] Include draped shadow overlay mesh.
 */
export function createAlpineCloudShadowsVFX(THREE, options = {}) {
  if (!THREE) {
    throw new Error('createAlpineCloudShadowsVFX requires a Three.js namespace object as its first argument.');
  }

  let currentQuality = QUALITY_PRESETS[options.quality] ? options.quality : 'high';
  let currentPreset = QUALITY_PRESETS[currentQuality];

  const areaSize = options.areaSize !== undefined ? options.areaSize : 90;
  const cloudSpeed = options.cloudSpeed !== undefined ? options.cloudSpeed : 5.5;
  const cloudScale = options.cloudScale !== undefined ? options.cloudScale : 0.024;
  const shadowCoverage = options.shadowCoverage !== undefined ? options.shadowCoverage : 0.48;
  const shadowStrength = options.shadowStrength !== undefined ? options.shadowStrength : 0.44;
  const getHeight = typeof options.getHeight === 'function' ? options.getHeight : null;
  const centerX = options.center ? options.center.x || 0 : 0;
  const centerZ = options.center ? options.center.z || 0 : 0;
  const includeOverlay = options.includeOverlay !== false;

  const uniforms = createCloudShadowTerrainUniforms({
    cloudSpeed,
    cloudScale,
    shadowCoverage,
    shadowStrength,
    windDir: options.windDir,
  });

  const group = new THREE.Group();
  group.name = 'AlpineCloudShadowsVFX';

  // Pre-allocated scratch state for zero-allocation update() and setSunDirection()
  const _sunDirArr = [0.58, 0.28, 0.76];
  parseDirection(options.sunDir, _sunDirArr, 0.58, 0.28, 0.76);

  const _up = new THREE.Vector3(0, 1, 0);
  const _sunVec = new THREE.Vector3(_sunDirArr[0], _sunDirArr[1], _sunDirArr[2]);
  const _shaftQuat = new THREE.Quaternion().setFromUnitVectors(_up, _sunVec);

  let elapsedTime = 0;

  // 1. Optional draped cloud-shadow overlay mesh
  let overlayMesh = null;
  if (includeOverlay) {
    overlayMesh = createCloudShadowOverlayMesh(THREE, getHeight, areaSize, {
      quality: currentQuality,
      uniforms,
      center: { x: centerX, z: centerZ },
      shadowColor: options.shadowColor,
      overlayOpacity: options.overlayOpacity,
      edgeFeather: options.edgeFeather,
    });
    group.add(overlayMesh);
  }

  // 2. Soft volumetric golden-hour sunbeams (pre-allocate all MAX_BEAMS shafts)
  const beamsGroup = new THREE.Group();
  beamsGroup.name = 'AlpineGoldenHourSunbeams';
  group.add(beamsGroup);

  const colorTop = new THREE.Color(options.beamColorTop !== undefined ? options.beamColorTop : 0xffe2a8);
  const colorBottom = new THREE.Color(options.beamColorBottom !== undefined ? options.beamColorBottom : 0xf4b86b);

  const scaleSpread = areaSize / 90;
  const radialSegs = currentPreset.radialSegments;
  const heightSegs = currentPreset.heightSegments;

  const shafts = new Array(MAX_BEAMS);

  for (let i = 0; i < MAX_BEAMS; i++) {
    const spec = SHAFT_LAYOUTS[i];
    const topR = spec.topR * Math.min(1.4, Math.max(0.75, scaleSpread));
    const botR = spec.botR * Math.min(1.4, Math.max(0.75, scaleSpread));
    const len = spec.len;

    const geo = new THREE.CylinderGeometry(topR, botR, len, radialSegs, heightSegs, true);
    const mat = (isNodeRendererActive() && createSunbeamShaftTSL(spec, currentPreset, colorTop, colorBottom)) || new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: spec.phase },
        uOpacity: { value: spec.opacity * currentPreset.beamIntensity },
        uCloudFactor: { value: 0 },
        uColorTop: { value: colorTop },
        uColorBottom: { value: colorBottom },
      },
      vertexShader: SUNBEAM_VERT,
      fragmentShader: SUNBEAM_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `AlpineSunbeam_${i}`;
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;

    const anchorX = centerX + spec.x * scaleSpread;
    const anchorZ = centerZ + spec.z * scaleSpread;
    const groundY = getHeight ? (Number.isFinite(getHeight(anchorX, anchorZ)) ? getHeight(anchorX, anchorZ) : 0) : 0;

    shafts[i] = {
      mesh,
      geometry: geo,
      material: mat,
      anchorX,
      anchorZ,
      groundY,
      baseOpacity: spec.opacity,
      length: len,
    };

    beamsGroup.add(mesh);
  }

  function applySunOrientation() {
    _sunVec.set(_sunDirArr[0], _sunDirArr[1], _sunDirArr[2]);
    _shaftQuat.setFromUnitVectors(_up, _sunVec);

    // Elevation-based golden-hour strength: strongest when sun is low, fades softly at zenith/below horizon
    const elevFactor = clamp01(1.0 - Math.max(0, _sunDirArr[1] - 0.18) / 0.78);
    const horizonFade = smoothstep(-0.02, 0.10, _sunDirArr[1]);
    const sunBeamScale = horizonFade * (0.45 + 0.55 * elevFactor) * currentPreset.beamIntensity;

    for (let i = 0; i < MAX_BEAMS; i++) {
      const s = shafts[i];
      const halfLen = s.length * 0.5;
      // Anchor shaft bottom near the creek gully / ground and slant upward along sunDir
      s.mesh.position.set(
        s.anchorX + _sunDirArr[0] * (halfLen - 2.0),
        s.groundY + _sunDirArr[1] * (halfLen - 2.0) + 1.5,
        s.anchorZ + _sunDirArr[2] * (halfLen - 2.0)
      );
      s.mesh.quaternion.copy(_shaftQuat);
      s.material.uniforms.uOpacity.value = s.baseOpacity * sunBeamScale;
    }
  }

  function applyQuality() {
    const activeCount = currentPreset.beamCount;
    for (let i = 0; i < MAX_BEAMS; i++) {
      shafts[i].mesh.visible = i < activeCount;
    }
    applySunOrientation();
  }

  /**
   * Deterministic world-space cloud-shadow sampler matching the terrain/overlay shader.
   * Returns a float in [0, 1] where 0 = full sunlight and 1 = full cloud shadow.
   */
  function sampleCloudShadow(x, z) {
    return evalCloudShadowNoise(
      x,
      z,
      elapsedTime,
      uniforms.uCloudWindX.value,
      uniforms.uCloudWindZ.value,
      uniforms.uCloudSpeed.value,
      uniforms.uCloudScale.value,
      uniforms.uCloudCoverage.value
    );
  }

  /**
   * Advances drifting cloud shadows and shimmering dust bands with zero heap allocations.
   */
  function update(dt) {
    if (dt > 0) {
      elapsedTime += dt;
    }
    uniforms.uCloudTime.value = elapsedTime;
    if (overlayMesh && overlayMesh.material && overlayMesh.material.uniforms && overlayMesh.material.uniforms.uCloudTime && overlayMesh.material.uniforms.uCloudTime !== uniforms.uCloudTime) {
      overlayMesh.material.uniforms.uCloudTime.value = elapsedTime;
      overlayMesh.material.uniforms.uCloudStrength.value = uniforms.uCloudStrength.value;
    }

    const windX = uniforms.uCloudWindX.value;
    const windZ = uniforms.uCloudWindZ.value;
    const speed = uniforms.uCloudSpeed.value;
    const scale = uniforms.uCloudScale.value;
    const coverage = uniforms.uCloudCoverage.value;
    const activeCount = currentPreset.beamCount;

    for (let i = 0; i < activeCount; i++) {
      const s = shafts[i];
      const beamUniforms = s.material.uniforms;
      beamUniforms.uTime.value = elapsedTime;
      beamUniforms.uCloudFactor.value = evalCloudShadowNoise(
        s.anchorX,
        s.anchorZ,
        elapsedTime,
        windX,
        windZ,
        speed,
        scale,
        coverage
      );
    }
  }

  function setSunDirection(dir) {
    parseDirection(dir, _sunDirArr, 0.58, 0.28, 0.76);
    applySunOrientation();
  }

  function setQuality(q) {
    if (!QUALITY_PRESETS[q]) return;
    currentQuality = q;
    currentPreset = QUALITY_PRESETS[q];
    applyQuality();
  }

  function dispose() {
    if (overlayMesh) {
      if (overlayMesh.geometry) overlayMesh.geometry.dispose();
      if (overlayMesh.material) overlayMesh.material.dispose();
      overlayMesh = null;
    }
    for (let i = 0; i < MAX_BEAMS; i++) {
      shafts[i].geometry.dispose();
      shafts[i].material.dispose();
    }
    beamsGroup.clear();
    group.clear();
  }

  applyQuality();
  // Seed initial cloud factor on beams so frame 0 matches cloud positions
  update(0);

  return {
    group,
    uniforms,
    sampleCloudShadow,
    update,
    setSunDirection,
    setQuality,
    dispose,
  };
}
