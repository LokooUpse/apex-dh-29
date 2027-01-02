import { isNodeRendererActive } from './TSLMaterialUtils.js';
import { buildInstancedQuadGeometry, createDustSprayTSL, createClodInstancedTSL } from './TSLVfxShaders.js';
/**
 * TrailDustSprayVFX.js
 *
 * High-detail volumetric soft-billboard rear-tire dust plume and ballistic
 * dirt/gravel clod roost VFX for the APEX DH-29 mountain bike.
 *
 * Zero bare 'three' imports; pass the THREE namespace to the constructor.
 * Zero per-frame object allocations inside update(dt, state, bikeRig, camera).
 * Strictly null-safe on state, bikeRig, and camera.
 *
 * Coordinate System (bikeRig.group / bikeRig.bikeRoot local space):
 *   +Z forward, +Y up, +X right (or left depending on handedness)
 *   Rear tire contact patch: (0, 0.06, -0.64)
 */

const DUST_POOL_SIZE = 220;
const CLOD_POOL_SIZE = 120;
const QUALITY_BUDGETS = Object.freeze({
  low: Object.freeze({ dust: 64, clod: 36, rateScale: 0.45 }),
  medium: Object.freeze({ dust: 128, clod: 72, rateScale: 0.72 }),
  high: Object.freeze({ dust: 184, clod: 100, rateScale: 1.0 }),
  ultra: Object.freeze({ dust: 220, clod: 120, rateScale: 1.24 }),
});
const GRAVITY = -17.5;

// Shared Golden Hour sun direction (0.58, 0.28, 0.76) normalized
const SUN_LEN = Math.hypot(0.58, 0.28, 0.76);
const SUN_DIR_X = 0.58 / SUN_LEN;
const SUN_DIR_Y = 0.28 / SUN_LEN;
const SUN_DIR_Z = 0.76 / SUN_LEN;

const CONTACT_LOCAL_X = 0.0;
const CONTACT_LOCAL_Y = 0.06;
const CONTACT_LOCAL_Z = -0.64;

const DUST_MIN_SPEED_KMH = 11.0;
const CARVE_ROLL_THRESHOLD = 0.15;
const LATERAL_SLIP_THRESHOLD = 0.16;
const HARD_BRAKE_THRESHOLD = 0.32;

// Surface tint tables stored as flat RGB triples [r, g, b] in 0..1 sRGB-ish space.
const DUST_SURFACE_COLORS = Object.freeze({
  dirt: [0.82, 0.68, 0.48],        // warm golden alpine dust
  berm: [0.84, 0.69, 0.47],        // sunlit packed berm loam dust
  rock: [0.73, 0.76, 0.80],        // crisp slate-gray mineral rock dust
  rock_garden: [0.71, 0.75, 0.79], // slate rock-garden dust
  wood: [0.74, 0.58, 0.42],        // lighter cedar wood-dust puffs
  bridge: [0.74, 0.58, 0.42],      // bridge plank cedar dust
  wallride: [0.72, 0.56, 0.40],    // banked wallride cedar dust
  offtrack: [0.49, 0.45, 0.31],    // lush earth / mossy loam haze
});

const CLOD_SURFACE_COLORS = Object.freeze({
  dirt: [0.13, 0.08, 0.045],       // rich dark wet-loam clods for crisp contrast over golden dust
  berm: [0.17, 0.095, 0.055],      // packed dark terracotta berm loam
  rock: [0.34, 0.31, 0.28],        // v53.2: earthy weathered alpine slate pebbles (no white sparks)
  rock_garden: [0.32, 0.29, 0.26], // weathered alpine rock-garden shale
  wood: [0.38, 0.25, 0.13],        // rich cedar wood chips
  bridge: [0.38, 0.25, 0.13],      // bridge cedar chips
  wallride: [0.36, 0.24, 0.12],    // wallride wood chips
  offtrack: [0.18, 0.13, 0.08],    // deep dark forest humus clods
});

const PEBBLE_COLOR = Object.freeze([0.36, 0.30, 0.24]);       // v53.2: warm earthy gravel (eliminates white dead-pixel dots)
const PINE_NEEDLE_COLOR = Object.freeze([0.46, 0.25, 0.09]);  // crisp russet-amber pine needles

function resolveSurfaceKey(raw) {
  if (typeof raw !== 'string') return 'dirt';
  const s = raw.toLowerCase();
  if (s === 'berm') return 'berm';
  if (s === 'rock' || s === 'rock_garden' || s === 'rockgarden') return 'rock_garden';
  if (s === 'wood' || s === 'bridge' || s === 'wallride') return 'wood';
  if (s === 'offtrack' || s === 'grass' || s === 'moss') return 'offtrack';
  return 'dirt';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resolvePixelRatio(options) {
  if (options && typeof options.pixelRatio === 'number' && Number.isFinite(options.pixelRatio) && options.pixelRatio > 0) {
    return Math.min(options.pixelRatio, 2.0);
  }
  if (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0) {
    return Math.min(window.devicePixelRatio || 1, 2.0);
  }
  return 1.0;
}

// ---------------------------------------------------------------------------
// Procedural Texture Generators (run once in constructor)
// ---------------------------------------------------------------------------

function hash2(ix, iy) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295.0;
}

function valueNoise2D(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, octaves) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq) * amp;
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return norm > 0.0 ? sum / norm : 0.0;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Generates a 256×256 RGBA multi-octave turbulent wispy dust cloud CanvasTexture
 * with seamless soft radial falloff (exact 0 alpha at edges).
 */
function createDustCloudTexture(THREE) {
  const size = 256;

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    if (typeof THREE.DataTexture === 'function') {
      const data = new Uint8Array(size * size * 4);
      fillDustPixels(data, size);
      const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      tex.needsUpdate = true;
      return tex;
    }
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  fillDustPixels(img.data, size);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function fillDustPixels(data, size) {
  // Asymmetric, wind-sheared staggered lobes (no dominant round center puffball).
  const lobes = [
    { x: -0.22, y: -0.05, r: 0.21, w: 0.56 },
    { x: 0.04, y: 0.06, r: 0.20, w: 0.50 },
    { x: 0.27, y: 0.13, r: 0.18, w: 0.44 },
    { x: -0.34, y: 0.11, r: 0.15, w: 0.34 },
    { x: 0.16, y: -0.14, r: 0.16, w: 0.38 },
    { x: -0.07, y: -0.17, r: 0.15, w: 0.34 },
    { x: -0.14, y: 0.21, r: 0.13, w: 0.28 },
    { x: 0.33, y: -0.03, r: 0.12, w: 0.24 },
  ];

  const invSize = 1.0 / (size - 1);

  for (let py = 0; py < size; py++) {
    const v = py * invSize;
    const ny = v - 0.5;
    for (let px = 0; px < size; px++) {
      const u = px * invSize;
      const nx = u - 0.5;
      const dist = Math.hypot(nx, ny);

      // Guaranteed zero-alpha safety margin well before sprite edge.
      if (dist >= 0.485) {
        const idx = (py * size + px) * 4;
        data[idx] = 242;
        data[idx + 1] = 179;
        data[idx + 2] = 124;
        data[idx + 3] = 0;
        continue;
      }

      // Stage 1: coarse curl/shear warp for asymmetric wind-torn silhouettes.
      const shearX = fbm2D(u * 3.8 + 7.3, v * 3.8 + 14.1, 3) - 0.5;
      const shearY = fbm2D(u * 3.8 + 23.7, v * 3.8 + 5.9, 3) - 0.5;

      // Stage 2: finer turbulent warp along sheared coordinates for wispy tendrils.
      const warpX = fbm2D(u * 6.2 + shearX * 1.45 + 11.7, v * 6.2 + shearY * 1.45 + 3.1, 3) - 0.5;
      const warpY = fbm2D(u * 6.2 + shearY * 1.45 + 27.3, v * 6.2 - shearX * 1.45 + 19.4, 3) - 0.5;

      // Elliptical, diagonal, noise-warped outer envelope so edges are ragged, never circular.
      const rx = (nx * 0.90 + ny * 0.34) * 1.02 + shearX * 0.14;
      const ry = (-nx * 0.34 + ny * 0.90) * 1.24 + shearY * 0.14;
      const ellipDist = Math.hypot(rx, ry);
      const hardEdge = 1.0 - smoothstep(0.32, 0.485, dist);
      const edgeMask = (1.0 - smoothstep(0.20, 0.47, ellipDist)) * hardEdge;
      if (edgeMask <= 0.001) {
        const idx = (py * size + px) * 4;
        data[idx] = 242;
        data[idx + 1] = 179;
        data[idx + 2] = 124;
        data[idx + 3] = 0;
        continue;
      }

      // Multi-octave fBM for ragged tendrils & internal hollow/filigree carving.
      const nMain = fbm2D(u * 7.0 + warpX * 2.15 + 5.2, v * 7.0 + warpY * 2.15 + 8.9, 5);
      const nFine = fbm2D(u * 16.0 - warpY * 1.40 + 41.0, v * 16.0 + warpX * 1.40 + 12.0, 4);
      const nHole = fbm2D(u * 9.5 + shearY * 1.80 + 63.1, v * 9.5 - shearX * 1.80 + 29.4, 3);

      // Smooth-max overlapping wind-torn lobes.
      let lobeField = 0.0;
      for (let i = 0; i < lobes.length; i++) {
        const l = lobes[i];
        const dx = nx - l.x - warpX * 0.145 - shearX * 0.08;
        const dy = ny - l.y - warpY * 0.145 - shearY * 0.08;
        const ld = Math.hypot(dx, dy);
        const fall = 1.0 - smoothstep(0.0, l.r, ld);
        const contrib = fall * fall * l.w;
        lobeField = lobeField + contrib - lobeField * contrib * 0.58;
      }

      // Carve strongly from edges inward so fringes shred into wispy tendrils instead of a soft circle.
      const radialT = smoothstep(0.08, 0.45, ellipDist);
      const edgeCarveLow = 0.24 + radialT * 0.34;
      const wispNoise = nMain * 0.62 + nFine * 0.38;
      const wisp = smoothstep(edgeCarveLow, 0.88, wispNoise);

      // Internal filigree / hollow pockets so overlapping sprites merge into smoky haze.
      const filigree = 0.22 + 0.78 * smoothstep(0.28, 0.74, nHole * 0.65 + nFine * 0.35);

      // Near-zero floor in carved gaps (eliminates cotton-ball solidity).
      let alpha = lobeField * (0.04 + 0.96 * wisp) * filigree * edgeMask;

      // Soften core peak alpha so overlapping particles blend into continuous smoky haze.
      alpha = Math.max(0.0, Math.min(1.0, alpha * 1.15));
      alpha = Math.pow(alpha, 1.48) * 0.72;

      // Volumetric top/rim luminance + subtle internal self-shadow encoded in RGB.
      const sunGrad = Math.max(0.0, Math.min(1.0, 0.60 - ny * 1.05 - nx * 0.35));
      const thickness = Math.max(0.0, Math.min(1.0, lobeField * 0.65 + nMain * 0.35));
      const rimLift = Math.max(0.0, 1.0 - smoothstep(0.10, 0.55, alpha)) * 0.24;
      const shade = Math.min(1.0, 0.64 + 0.36 * (sunGrad * 0.64 + (1.0 - thickness * 0.45) * 0.36) + rimLift);

      const idx = (py * size + px) * 4;
      data[idx] = Math.min(255, Math.round(shade * 255));
      data[idx + 1] = Math.min(255, Math.round(shade * 240));
      data[idx + 2] = Math.min(255, Math.round(shade * 218));
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
}

/**
 * Generates a 64×64 RGBA irregular jagged pebble / dirt-clod CanvasTexture.
 */
function createDirtClodTexture(THREE) {
  const size = 64;

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    if (typeof THREE.DataTexture === 'function') {
      const data = new Uint8Array(size * size * 4);
      fillClodPixels(data, size);
      const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
      tex.needsUpdate = true;
      return tex;
    }
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  fillClodPixels(img.data, size);
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function fillClodPixels(data, size) {
  const invSize = 1.0 / (size - 1);

  for (let py = 0; py < size; py++) {
    const v = py * invSize;
    const ny = v - 0.5;
    for (let px = 0; px < size; px++) {
      const u = px * invSize;
      const nx = u - 0.5;
      const dist = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);

      // Soft rounded/lightly-faceted soil granule silhouette (no spiky stars).
      const radMod =
        0.31 +
        0.026 * Math.cos(angle * 2.0 + 0.5) +
        0.018 * Math.sin(angle * 3.0 - 0.9) +
        0.010 * Math.cos(angle * 4.0 + 1.8);

      const grain = fbm2D(u * 10.0 + 3.7, v * 10.0 + 9.2, 3);
      const edge = radMod + (grain - 0.5) * 0.032;
      const alpha = 1.0 - smoothstep(edge - 0.055, edge + 0.045, dist);

      // Subtle rounded soil shading: softly lit top-left, deep loam underside.
      const light = Math.max(0.38, Math.min(0.95, 0.68 - nx * 0.85 - ny * 0.95 + (grain - 0.5) * 0.24));

      const idx = (py * size + px) * 4;
      data[idx] = Math.round(light * 255);
      data[idx + 1] = Math.round(light * 246);
      data[idx + 2] = Math.round(light * 234);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
}

// ---------------------------------------------------------------------------
// Custom GLSL Shaders
// ---------------------------------------------------------------------------

const DUST_VERTEX_SHADER = /* glsl */ `
  uniform float uPixelRatio;
  uniform float uProjScale;

  attribute float aSize;
  attribute float aAlpha;
  attribute float aRotation;
  attribute float aGroundDist;
  attribute float aAgeNorm;
  attribute vec3 aColor;

  varying float vAlpha;
  varying float vRotation;
  varying float vGroundDist;
  varying float vAgeNorm;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vDepth;

  void main() {
    vAlpha = aAlpha;
    vRotation = aRotation;
    vGroundDist = aGroundDist;
    vAgeNorm = aAgeNorm;
    vColor = aColor;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec4 mvPosition = viewMatrix * worldPos;
    float dist = max(-mvPosition.z, 0.25);
    vDepth = -mvPosition.z;

    // Cap physical point size relative to DPR so Retina screens never produce giant 256px+ puffs.
    float dpr = max(uPixelRatio, 1.0);
    gl_PointSize = clamp(aSize * (uProjScale / dist) * dpr, 1.0, 128.0 * dpr);
    vec4 clipPos = projectionMatrix * mvPosition;
    float zBias = min(aSize * 0.65 + 0.35, max(0.0, dist - 0.30));
    vec4 biasedClip = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + zBias, 1.0);
    gl_Position = vec4(clipPos.xy, (biasedClip.z / max(biasedClip.w, 0.0001)) * clipPos.w, clipPos.w);
  }
`;

const DUST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uSunColor;
  uniform vec2 uSunDir;
  uniform vec3 uSunDir3;
  uniform float uSunbeamIntensity;

  varying float vAlpha;
  varying float vRotation;
  varying float vGroundDist;
  varying float vAgeNorm;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vDepth;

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

  void main() {
    if (vAlpha <= 0.004 || vDepth < 0.45) discard;

    vec2 centered = gl_PointCoord - 0.5;
    float radDistSq = dot(centered, centered);
    if (radDistSq > 0.25) discard;
    float radDist = sqrt(radDistSq);

    float c = cos(vRotation);
    float s = sin(vRotation);
    vec2 rotated = vec2(
      centered.x * c - centered.y * s,
      centered.x * s + centered.y * c
    ) + 0.5;

    vec4 tex = texture2D(uMap, rotated);
    // Soft radial feathered falloff broken up by UV wisps so silhouettes never read as round circles.
    float wispN1 = vnoise(rotated * 5.5 + vec2(vRotation * 0.73, -vRotation * 0.41));
    float wispN2 = vnoise(rotated * 11.5 + vec2(-vRotation * 0.52 + 3.1, vAgeNorm * 0.85));
    float wispField = wispN1 * 0.62 + wispN2 * 0.38;

    float radialFeather = 1.0 - smoothstep(0.10, 0.49, radDist + (0.5 - wispField) * 0.14);
    float baseMask = tex.a * radialFeather;
    if (baseMask <= 0.005) discard;

    // Age-driven wispy alpha erosion: trailing dust shreds organically into thin smoke tendrils.
    float ageErode = smoothstep(0.18, 1.0, vAgeNorm);
    float alphaErode = (1.0 - clamp(vAlpha / 0.36, 0.0, 1.0)) * 0.22;
    float erodeThresh = ageErode * 0.54 + alphaErode * 0.28 + radDist * ageErode * 0.26;
    float erodeField = tex.a * 0.58 + wispField * 0.56 - 0.08;
    float erosion = smoothstep(erodeThresh - 0.16, erodeThresh + 0.20, erodeField);
    float mask = baseMask * mix(1.0, erosion, smoothstep(0.10, 0.85, vAgeNorm));
    if (mask <= 0.005) discard;

    // Volumetric alpine golden-hour sunset scatter palette:
    // warm golden-amber backlit highlight (#f2b37c) & amber mid-scatter (#d99b6a)
    // wrapping over an earthy shadow core (#7a5c44).
    vec3 goldenHighlight = vec3(0.949, 0.702, 0.486); // #f2b37c
    vec3 amberMidScatter = vec3(0.851, 0.608, 0.416); // #d99b6a
    vec3 earthyCore      = vec3(0.478, 0.361, 0.267); // #7a5c44

    vec3 sunLitTone = mix(amberMidScatter, goldenHighlight, 0.48);
    vec3 surfaceSun = mix(vColor * 0.88, sunLitTone, 0.56);
    vec3 surfaceShadow = mix(vColor * 0.56, earthyCore, 0.62);

    // Top-down puff dome gradient + sun direction facing + dense core occlusion
    float topGrad = clamp(0.56 - centered.y * 1.40, 0.0, 1.0);
    vec2 sunDir2 = normalize(uSunDir + vec2(0.0001));
    float sunFacing = clamp(dot(normalize(-centered + vec2(0.0001)), sunDir2) * 0.5 + 0.5, 0.0, 1.0);
    float coreDensity = smoothstep(0.26, 0.88, mask);
    float litFactor = clamp(topGrad * 0.48 + sunFacing * 0.40 + (1.0 - coreDensity) * 0.16 + vAgeNorm * 0.18, 0.0, 1.0);

    // v55 Dual-lobe Mie sunbeam forward scatter + directional rim-glow
    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    vec3 sunDirN = normalize(uSunDir3);
    float cosTheta = clamp(dot(viewDir, sunDirN), 0.0, 1.0);
    float scatterGate = smoothstep(0.30, 0.90, cosTheta);
    float mieWide = pow(max(cosTheta, 0.0001), 2.4);
    float mieTight = pow(max(cosTheta, 0.0001), 6.0);
    float forwardScatter = (mieWide * 0.54 + mieTight * 0.46) * scatterGate;
    float edgeTranslucency = (1.0 - smoothstep(0.14, 0.72, mask)) * smoothstep(0.02, 0.22, mask);

    vec3 scatterColor = mix(amberMidScatter, goldenHighlight, 0.55 + 0.45 * edgeTranslucency);
    vec3 rimColor = mix(uSunColor, vec3(1.0, 0.84, 0.56), 0.62);
    float beamBoost = clamp(uSunbeamIntensity, 0.0, 1.8);

    vec3 baseCol = mix(surfaceShadow, surfaceSun * tex.rgb, litFactor);
    vec3 col = baseCol
      + scatterColor * (forwardScatter * mask * (0.34 + 0.32 * edgeTranslucency) * beamBoost)
      + rimColor * (edgeTranslucency * (0.12 + 0.20 * sunFacing + 0.30 * mieTight) * beamBoost);

    // Subtle warm golden lift as plumes age and thin out in sunlight
    col = mix(col, amberMidScatter, vAgeNorm * 0.14);

    // Soft ground-contact fade + smooth near-camera fade so plumes never hard-slice terrain or clip lens.
    float groundFade = smoothstep(-0.04, 0.24, vGroundDist);
    float nearFade = smoothstep(1.2, 2.8, vDepth);
    float finalAlpha = mask * vAlpha * groundFade * nearFade;
    if (finalAlpha <= 0.004) discard;

    gl_FragColor = vec4(col, finalAlpha);
  }
`;

// Instanced tumbled 3D rocky dirt granule shaders (top-down Golden Hour shading)
const CLOD_INSTANCED_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aInstanceColor;
  attribute float aInstanceAlpha;

  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vDepth;

  void main() {
    vColor = aInstanceColor;
    vAlpha = aInstanceAlpha;

    vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);

    vec4 mvPosition = viewMatrix * worldPos;
    vDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const CLOD_INSTANCED_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uSunDir3;

  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vDepth;

  void main() {
    if (vAlpha <= 0.01 || vDepth < 0.15) discard;

    vec3 n = normalize(vNormalW);
    vec3 l = normalize(uSunDir3);
    vec3 v = normalize(cameraPosition - vWorldPos);

    // v53.2: Grounded earthy diffuse + warm bounce (clods never glow bright white in shadow)
    float ndl = clamp((dot(n, l) + 0.30) / 1.30, 0.0, 1.0);
    float hemi = n.y * 0.5 + 0.5;
    vec3 skyFill = vec3(0.38, 0.36, 0.34) * hemi;
    vec3 groundBounce = vec3(0.34, 0.24, 0.15) * (1.0 - hemi);
    vec3 sunLight = uSunColor * (ndl * 0.76);

    float ndv = max(dot(n, v), 0.0);
    float fresnel = pow(max(1.0 - ndv, 0.0001), 2.6);
    float backMask = smoothstep(0.25, 0.92, dot(-l, v));
    float backRim = fresnel * backMask;
    vec3 goldenRim = vec3(0.88, 0.62, 0.38);
    vec3 rimGlow = mix(uSunColor, goldenRim, 0.55) * backRim * 0.18;

    vec3 dustHaze = vec3(0.24, 0.17, 0.12);
    vec3 col = vColor * (sunLight * 0.82 + skyFill * 0.20 + groundBounce * 0.14 + 0.03) + rimGlow;
    col = mix(col, dustHaze, 0.02 + (1.0 - vAlpha) * 0.05);

    float edgeSoft = smoothstep(0.0, 0.18, ndv);
    float nearFade = smoothstep(0.28, 0.92, vDepth);
    gl_FragColor = vec4(col, vAlpha * nearFade * (0.82 + 0.18 * edgeSoft));
  }
`;

/**
 * Builds an organic rounded soil/rock granule BufferGeometry for InstancedMesh.
 */
function createGranuleGeometry(THREE) {
  let geom;
  if (typeof THREE.IcosahedronGeometry === 'function') {
    geom = new THREE.IcosahedronGeometry(0.5, 1);
  } else {
    geom = new THREE.BoxGeometry(0.75, 0.65, 0.85);
  }
  const pos = geom.attributes && geom.attributes.position;
  if (pos && pos.array) {
    const arr = pos.array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i];
      const y = arr[i + 1];
      const z = arr[i + 2];
      // Deterministic faceted distortion so each granule looks chunky and organic.
      const h = Math.sin(x * 17.3 + y * 31.7 + z * 47.1) * 43758.5453;
      const frac = h - Math.floor(h);
      const scale = 0.78 + frac * 0.42;
      arr[i] = x * scale * 1.08;
      arr[i + 1] = y * scale * 0.88;
      arr[i + 2] = z * scale * 1.12;
    }
    pos.needsUpdate = true;
    if (typeof geom.computeVertexNormals === 'function') {
      geom.computeVertexNormals();
    }
  }
  return geom;
}

// ---------------------------------------------------------------------------
// Main Class
// ---------------------------------------------------------------------------

export class TrailDustSprayVFX {
  /**
   * @param {object} THREE - The Three.js module namespace (no bare imports).
   * @param {object} scene - The THREE.Scene to attach particle layers to.
   * @param {object} [options] - Optional configuration overrides.
   */
  constructor(THREE, scene, options = {}) {
    this.THREE = THREE;
    this.scene = scene || null;
    this._disposed = false;

    this.dustCount = options.dustCount ?? DUST_POOL_SIZE;
    this.clodCount = options.clodCount ?? CLOD_POOL_SIZE;
    const initTier = QUALITY_BUDGETS[options.quality] ? options.quality : 'high';
    const initBudget = QUALITY_BUDGETS[initTier];
    this._quality = initTier;
    this._activeDustBudget = Math.min(this.dustCount, initBudget.dust);
    this._activeClodBudget = Math.min(this.clodCount, initBudget.clod);
    this._rateScale = initBudget.rateScale;
    this.gravity = options.gravity ?? GRAVITY;
    this._pixelRatio = resolvePixelRatio(options);
    this._projScale = 340.0;
    this._getGroundHeight = typeof options.getGroundHeight === 'function' ? options.getGroundHeight : null;
    this._sunDir2 = new THREE.Vector2(SUN_DIR_X, SUN_DIR_Y);
    this._sunDir3 = new THREE.Vector3(SUN_DIR_X, SUN_DIR_Y, SUN_DIR_Z);
    if (options.sunDirection && Number.isFinite(options.sunDirection.x) && Number.isFinite(options.sunDirection.y)) {
      const sz = Number.isFinite(options.sunDirection.z) ? options.sunDirection.z : SUN_DIR_Z;
      const len3 = Math.hypot(options.sunDirection.x, options.sunDirection.y, sz);
      if (len3 > 1e-4) {
        this._sunDir3.set(options.sunDirection.x / len3, options.sunDirection.y / len3, sz / len3);
      }
      const sLen = Math.hypot(this._sunDir3.x, this._sunDir3.y);
      if (sLen > 1e-4) {
        this._sunDir2.set(this._sunDir3.x / sLen, this._sunDir3.y / sLen);
      }
    }

    // Pre-allocated scratch math objects (zero per-frame allocations).
    this._contactPos = new THREE.Vector3();
    this._forward = new THREE.Vector3(0, 0, 1);
    this._right = new THREE.Vector3(1, 0, 0);
    this._up = new THREE.Vector3(0, 1, 0);
    this._quat = new THREE.Quaternion();
    this._tempPos = new THREE.Vector3();
    this._clodMat4 = new THREE.Matrix4();
    this._clodPosVec = new THREE.Vector3();
    this._clodVelVec = new THREE.Vector3();
    this._clodScaleVec = new THREE.Vector3(1, 1, 1);
    this._clodTumbleQuat = new THREE.Quaternion();
    this._clodStretchQuat = new THREE.Quaternion();
    this._clodFinalQuat = new THREE.Quaternion();
    this._clodAxisY = new THREE.Vector3(0, 1, 0);
    this._clodEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._wetDustRgb = [0, 0, 0];
    this._wetClodRgb = [0, 0, 0];

    // Emission state accumulators.
    this._dustEmitAccum = 0.0;
    this._clodEmitAccum = 0.0;
    this._dustCursor = 0;
    this._clodCursor = 0;
    this._wasGrounded = true;
    this._lastContactY = 0.0;

    // Build textures & layers.
    this.dustTexture = createDustCloudTexture(THREE);
    this.clodTexture = null;

    this._initDustSystem(THREE, options);
    this._initClodSystem(THREE, options);

    if (this.scene && typeof this.scene.add === 'function') {
      if (this.dustPoints) this.scene.add(this.dustPoints);
      if (this.clodMesh) this.scene.add(this.clodMesh);
    }
  }

  /**
   * Updates HiDPI pixel ratio uniform for volumetric dust.
   * @param {number} dpr - Renderer device pixel ratio (clamped to <= 2.0).
   */
  setPixelRatio(dpr) {
    const ratio =
      typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0
        ? Math.min(dpr, 2.0)
        : 1.0;
    this._pixelRatio = ratio;
    if (this.dustMaterial && this.dustMaterial.uniforms && this.dustMaterial.uniforms.uPixelRatio) {
      this.dustMaterial.uniforms.uPixelRatio.value = ratio;
    }
  }

  /**
   * Synchronizes the sun direction used for backlit sunset dust scatter and clod rim light.
   * Gracefully ignores null/invalid inputs and keeps the default sunset direction.
   * @param {{x:number,y:number,z:number}|Array<number>|null} dir
   */
  setSunDirection(dir) {
    if (this._disposed || !dir) return;
    const sx = Array.isArray(dir) ? Number(dir[0]) : Number(dir.x);
    const sy = Array.isArray(dir) ? Number(dir[1]) : Number(dir.y);
    const sz = Array.isArray(dir) ? Number(dir[2]) : Number(dir.z);
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return;
    const len3 = Math.hypot(sx, sy, sz);
    if (len3 <= 1e-4) return;
    this._sunDir3.set(sx / len3, sy / len3, sz / len3);
    const len2 = Math.hypot(this._sunDir3.x, this._sunDir3.y);
    if (len2 > 1e-4) {
      this._sunDir2.set(this._sunDir3.x / len2, this._sunDir3.y / len2);
    }
    if (this.dustMaterial?.uniforms?.uSunDir3) {
      this.dustMaterial.uniforms.uSunDir3.value.copy(this._sunDir3);
    }
    if (this.dustMaterial?.uniforms?.uSunDir) {
      this.dustMaterial.uniforms.uSunDir.value.copy(this._sunDir2);
    }
    if (this.dustMaterial?.uniforms?.uSunDirWorld) {
      this.dustMaterial.uniforms.uSunDirWorld.value.copy(this._sunDir3);
    }
    if (this.clodMaterial?.uniforms?.uSunDir3) {
      this.clodMaterial.uniforms.uSunDir3.value.copy(this._sunDir3);
    }
  }

  setQuality(tier) {
    if (this._disposed) return;
    const key = QUALITY_BUDGETS[tier] ? tier : 'high';
    const b = QUALITY_BUDGETS[key];
    this._quality = key;
    this._activeDustBudget = Math.max(1, Math.min(this.dustCount, b.dust));
    this._activeClodBudget = Math.max(1, Math.min(this.clodCount, b.clod));
    this._rateScale = b.rateScale;
    this._dustCursor = this._dustCursor % this._activeDustBudget;
    this._clodCursor = this._clodCursor % this._activeClodBudget;
  }

  setSunbeamIntensity(v) {
    const val = Math.max(0.0, Math.min(1.8, Number(v) || 0.0));
    if (this.dustMaterial?.uniforms?.uSunbeamIntensity) {
      this.dustMaterial.uniforms.uSunbeamIntensity.value = val;
    }
  }

  /**
   * Synchronizes dust and clod lighting with the active atmosphere preset.
   * @param {number|string|THREE.Color} sunColor
   * @param {number|string|THREE.Color} fogColor
   * @param {{x:number,y:number,z:number}|Array<number>} [sunDir]
   */
  setAtmosphere(sunColor, fogColor, sunDir) {
    if (this._disposed) return;
    if (sunDir) {
      this.setSunDirection(sunDir);
    }
    if (sunColor != null) {
      if (this.dustMaterial && this.dustMaterial.uniforms && this.dustMaterial.uniforms.uSunColor) {
        this.dustMaterial.uniforms.uSunColor.value.set(sunColor);
      }
      if (this.clodMaterial && this.clodMaterial.uniforms && this.clodMaterial.uniforms.uSunColor) {
        this.clodMaterial.uniforms.uSunColor.value.set(sunColor);
      }
    }
    if (fogColor != null && this.dustMaterial?.uniforms?.uHorizonColor) {
      this.dustMaterial.uniforms.uHorizonColor.value.set(fogColor);
    }
  }

  _initDustSystem(THREE, options) {
    const n = this.dustCount;

    // GPU BufferAttributes
    this._dustPositions = new Float32Array(n * 3);
    this._dustSizes = new Float32Array(n);
    this._dustAlphas = new Float32Array(n);
    this._dustRotations = new Float32Array(n);
    this._dustGroundDist = new Float32Array(n);
    this._dustAgeNorm = new Float32Array(n);
    this._dustColors = new Float32Array(n * 3);

    // CPU simulation arrays
    this._dustVx = new Float32Array(n);
    this._dustVy = new Float32Array(n);
    this._dustVz = new Float32Array(n);
    this._dustAge = new Float32Array(n);
    this._dustLife = new Float32Array(n);
    this._dustStartSize = new Float32Array(n);
    this._dustEndSize = new Float32Array(n);
    this._dustBaseAlpha = new Float32Array(n);
    this._dustSpin = new Float32Array(n);
    this._dustGroundY = new Float32Array(n);

    // Park inactive particles off-view with zero alpha.
    for (let i = 0; i < n; i++) {
      this._dustPositions[i * 3 + 1] = -9999.0;
      this._dustAge[i] = 1.0;
      this._dustLife[i] = 0.0;
      this._dustAlphas[i] = 0.0;
      this._dustGroundDist[i] = 1.0;
      this._dustAgeNorm[i] = 0.0;
    }

    const sunColor = options.sunColor
      ? new THREE.Color(options.sunColor)
      : new THREE.Color(0xffdfa8);

    const useNodeDust = isNodeRendererActive();
    if (useNodeDust) {
      const built = buildInstancedQuadGeometry(THREE, n, {
        aPos: { array: this._dustPositions, itemSize: 3, dynamic: true },
        aSize: { array: this._dustSizes, itemSize: 1, dynamic: true },
        aAlpha: { array: this._dustAlphas, itemSize: 1, dynamic: true },
        aRotation: { array: this._dustRotations, itemSize: 1, dynamic: true },
        aGroundDist: { array: this._dustGroundDist, itemSize: 1, dynamic: true },
        aAgeNorm: { array: this._dustAgeNorm, itemSize: 1, dynamic: true },
        aColor: { array: this._dustColors, itemSize: 3, dynamic: true },
      });
      this.dustGeometry = built.geometry;
      const horizonColor = options.fogColor
        ? new THREE.Color(options.fogColor)
        : new THREE.Color(0xc4aea8);
      this.dustMaterial = createDustSprayTSL({
        dustTexture: this.dustTexture,
        sunColor,
        horizonColor,
        sunDir2: this._sunDir2,
        sunDir3: this._sunDir3,
        pixelRatio: this._pixelRatio,
        projScale: this._projScale,
        ageAttrName: 'aAgeNorm',
      });
      this._dustStepFrame = 0;
      this._dustActiveCount = 0;
      this._clodActiveCount = 0;
      this.dustPoints = new THREE.Mesh(this.dustGeometry, this.dustMaterial);
    } else {
      this.dustGeometry = new THREE.BufferGeometry();
      this.dustGeometry.setAttribute('position', new THREE.BufferAttribute(this._dustPositions, 3));
      this.dustGeometry.setAttribute('aSize', new THREE.BufferAttribute(this._dustSizes, 1));
      this.dustGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(this._dustAlphas, 1));
      this.dustGeometry.setAttribute('aRotation', new THREE.BufferAttribute(this._dustRotations, 1));
      this.dustGeometry.setAttribute('aGroundDist', new THREE.BufferAttribute(this._dustGroundDist, 1));
      this.dustGeometry.setAttribute('aAgeNorm', new THREE.BufferAttribute(this._dustAgeNorm, 1));
      this.dustGeometry.setAttribute('aColor', new THREE.BufferAttribute(this._dustColors, 3));

      this.dustMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: this.dustTexture },
          uSunColor: { value: sunColor },
          uSunDir: { value: this._sunDir2 },
          uSunDir3: { value: this._sunDir3 },
          uPixelRatio: { value: this._pixelRatio },
          uProjScale: { value: this._projScale },
          uSunbeamIntensity: { value: 1.0 },
        },
        vertexShader: DUST_VERTEX_SHADER,
        fragmentShader: DUST_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });

      const dynUsage = THREE.DynamicDrawUsage;
      if (dynUsage !== undefined && this.dustGeometry && this.dustGeometry.attributes) {
        const attrs = this.dustGeometry.attributes;
        for (const k in attrs) {
          if (attrs[k] && typeof attrs[k].setUsage === 'function') attrs[k].setUsage(dynUsage);
        }
      }
      this._dustStepFrame = 0;
      this._dustActiveCount = 0;
      this._clodActiveCount = 0;
      this.dustPoints = new THREE.Points(this.dustGeometry, this.dustMaterial);
    }
    this.dustPoints.frustumCulled = false;
    this.dustPoints.renderOrder = 4;
    this.dustPoints.visible = false;
    this.dustPoints.name = 'TrailDustPlumeVFX';
  }

  _initClodSystem(THREE, options) {
    const n = this.clodCount;

    // CPU simulation arrays
    this._clodPositions = new Float32Array(n * 3);
    this._clodSizes = new Float32Array(n);
    this._clodAlphas = new Float32Array(n);
    this._clodRotX = new Float32Array(n);
    this._clodRotY = new Float32Array(n);
    this._clodRotZ = new Float32Array(n);
    this._clodSpinX = new Float32Array(n);
    this._clodSpinY = new Float32Array(n);
    this._clodSpinZ = new Float32Array(n);
    this._clodColors = new Float32Array(n * 3);

    this._clodVx = new Float32Array(n);
    this._clodVy = new Float32Array(n);
    this._clodVz = new Float32Array(n);
    this._clodAge = new Float32Array(n);
    this._clodLife = new Float32Array(n);
    this._clodGroundY = new Float32Array(n);
    this._clodAspectX = new Float32Array(n);
    this._clodAspectY = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      this._clodPositions[i * 3 + 1] = -9999.0;
      this._clodAge[i] = 1.0;
      this._clodLife[i] = 0.0;
      this._clodAlphas[i] = 0.0;
      this._clodAspectX[i] = 1.0;
      this._clodAspectY[i] = 1.0;
    }

    this.clodGeometry = createGranuleGeometry(THREE);
    this._clodColorAttr = new THREE.InstancedBufferAttribute(this._clodColors, 3);
    this._clodAlphaAttr = new THREE.InstancedBufferAttribute(this._clodAlphas, 1);
    this.clodGeometry.setAttribute('aInstanceColor', this._clodColorAttr);
    this.clodGeometry.setAttribute('aInstanceAlpha', this._clodAlphaAttr);

    const sunColor = options.sunColor
      ? new THREE.Color(options.sunColor)
      : new THREE.Color(0xffdfa8);

    this.clodMaterial = (isNodeRendererActive() && createClodInstancedTSL({ sunColor, sunDir3: this._sunDir3, crisp: false })) || new THREE.ShaderMaterial({
      uniforms: {
        uSunColor: { value: sunColor },
        uSunDir3: { value: this._sunDir3 },
      },
      vertexShader: CLOD_INSTANCED_VERTEX_SHADER,
      fragmentShader: CLOD_INSTANCED_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.clodMesh = new THREE.InstancedMesh(this.clodGeometry, this.clodMaterial, n);
    this.clodMesh.frustumCulled = false;
    this.clodMesh.renderOrder = 5;
    this.clodMesh.name = 'TrailDirtClodRoostVFX';
    this.clodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // Park all instances hidden off-view
    this._clodMat4.makeScale(0, 0, 0);
    this._clodMat4.setPosition(0, -9999.0, 0);
    for (let i = 0; i < n; i++) {
      this.clodMesh.setMatrixAt(i, this._clodMat4);
    }
    this.clodMesh.instanceMatrix.needsUpdate = true;

    // Keep alias for any external consumer expecting .clodPoints
    this.clodPoints = this.clodMesh;
  }

  _spawnDust(cx, cy, cz, fx, fy, fz, rx, ry, rz, surfaceRgb, intensity, speedMs, roll, isBurst, wetFactor = 0.0) {
    const i = this._dustCursor;
    this._dustCursor = (i + 1) % this._activeDustBudget;
    const i3 = i * 3;

    // Slight lateral & longitudinal spread biased outward along the lateral carve direction.
    const carveSign = roll === 0 ? 0 : (roll > 0 ? 1 : -1);
    const lateralJitter =
      (Math.random() - 0.5) * (0.16 + intensity * 0.20) +
      carveSign * Math.min(Math.abs(roll), 0.8) * 0.18;
    const backJitter = -Math.random() * 0.24;
    const upJitter = Math.random() * 0.08;

    const sx = cx + rx * lateralJitter + fx * backJitter;
    const sy = cy + upJitter;
    const sz = cz + rz * lateralJitter + fz * backJitter;

    this._dustPositions[i3] = sx;
    this._dustPositions[i3 + 1] = sy;
    this._dustPositions[i3 + 2] = sz;

    let groundY = cy - 0.08;
    if (this._getGroundHeight) {
      const h = this._getGroundHeight(sx, sz);
      if (Number.isFinite(h)) groundY = h;
    }
    this._dustGroundY[i] = groundY;
    this._dustGroundDist[i] = sy - groundY;

    // Curl backward off tire, drift outward when carving, stay low to the ground.
    const ejectSpeed = (0.35 + Math.random() * 0.85) * (0.65 + intensity * 0.65) + speedMs * 0.04;
    const sideThrow =
      (Math.random() - 0.5) * (0.45 + intensity * 0.78) +
      roll * (isBurst ? 1.65 : 1.25) * (0.72 + Math.random() * 0.58);
    const wetHeightScale = wetFactor > 0.0 ? (1.0 - 0.55 * wetFactor) : 1.0;

    this._dustVx[i] = -fx * ejectSpeed + rx * sideThrow;
    this._dustVy[i] = ((0.22 + Math.random() * 0.48) * (0.65 + intensity * 0.45) + (isBurst ? 0.34 : 0.0)) * wetHeightScale;
    this._dustVz[i] = -fz * ejectSpeed + rz * sideThrow;

    const life = (0.76 + Math.random() * 0.86) * (isBurst ? 1.15 : 1.0) * (wetFactor > 0.0 ? (1.0 - 0.22 * wetFactor) : 1.0);
    this._dustAge[i] = 0.0;
    this._dustLife[i] = life;
    this._dustAgeNorm[i] = 0.0;

    // Smooth expansion from ~0.19m -> ~1.42m (with subtle organic variation).
    this._dustStartSize[i] = 0.20 * (0.84 + Math.random() * 0.34);
    this._dustEndSize[i] = 1.42 * (0.80 + Math.random() * 0.44) * (0.86 + Math.min(intensity, 1.0) * 0.26);
    this._dustSizes[i] = this._dustStartSize[i];

    // Soft backlit golden-amber dust alpha (cap 0.36) so wispy tendrils blend into smoky haze without round balls.
    this._dustBaseAlpha[i] = Math.min(0.36, (0.19 + Math.random() * 0.14) * (0.68 + intensity * 0.46));
    this._dustAlphas[i] = 0.0;

    this._dustRotations[i] = Math.random() * 6.2831853;
    this._dustSpin[i] = (Math.random() - 0.5) * 1.60;

    // Slight per-particle warm/cool value variation.
    const tint = 0.86 + Math.random() * 0.28;
    this._dustColors[i3] = Math.min(1.0, surfaceRgb[0] * tint);
    this._dustColors[i3 + 1] = Math.min(1.0, surfaceRgb[1] * tint);
    this._dustColors[i3 + 2] = Math.min(1.0, surfaceRgb[2] * tint);
  }

  _spawnClod(cx, cy, cz, fx, fy, fz, rx, ry, rz, surfaceRgb, intensity, speedMs, roll, isBurst, surfaceKey, wetFactor = 0.0) {
    const i = this._clodCursor;
    this._clodCursor = (i + 1) % this._activeClodBudget;
    const i3 = i * 3;

    const lateralJitter = (Math.random() - 0.5) * 0.20;
    const backJitter = -Math.random() * 0.18;

    const sx = cx + rx * lateralJitter + fx * backJitter;
    const sz = cz + rz * lateralJitter + fz * backJitter;
    this._clodPositions[i3] = sx;
    this._clodPositions[i3 + 1] = cy + 0.025 + Math.random() * 0.07;
    this._clodPositions[i3 + 2] = sz;

    // Ballistic kick backward & upward off the spinning rear knobby tire (punchier arc on carving/braking).
    const wetHeightScale = wetFactor > 0.0 ? (1.0 - 0.48 * wetFactor) : 1.0;
    const roostBoost = 1.0 + Math.min(0.45, Math.max(0.0, intensity - 0.6) * 0.22);
    const kickBack = (3.2 + Math.random() * 5.0) * (0.76 + intensity * 0.68) + speedMs * 0.20;
    const kickUp = ((2.25 + Math.random() * 3.15) * (0.78 + intensity * 0.52) * roostBoost + (isBurst ? 1.35 : 0.0)) * wetHeightScale;
    const kickSide = (Math.random() - 0.5) * (1.65 + intensity * 2.25) + roll * 2.35;

    this._clodVx[i] = -fx * kickBack + rx * kickSide;
    this._clodVy[i] = kickUp;
    this._clodVz[i] = -fz * kickBack + rz * kickSide;

    this._clodAge[i] = 0.0;
    this._clodLife[i] = 0.36 + Math.random() * 0.42;
    let groundY = cy - 0.08;
    if (this._getGroundHeight) {
      const h = this._getGroundHeight(sx, sz);
      if (Number.isFinite(h)) groundY = h;
    }
    this._clodGroundY[i] = groundY;

    // Classify debris type (zero-GC, single InstancedMesh): dark wet-loam clods, sharp light-grey gravel flecks, pine needles.
    const isChunk = Math.random() < 0.40;
    const typeRoll = Math.random();
    let baseRgb = surfaceRgb;
    let spinRange = 24.0;
    if (surfaceKey === 'wood') {
      // Flatter, compact cedar wood chips
      this._clodSizes[i] = 0.026 + Math.random() * 0.024;
      this._clodAspectX[i] = 0.55 + Math.random() * 0.28;
      this._clodAspectY[i] = 1.48 + Math.random() * 0.58;
      spinRange = 26.0;
    } else if (surfaceKey === 'rock_garden' || surfaceKey === 'rock') {
      // Crisp sunlit light-grey slate pebbles
      this._clodSizes[i] = isChunk ? (0.034 + Math.random() * 0.022) : (0.021 + Math.random() * 0.016);
      this._clodAspectX[i] = 0.78 + Math.random() * 0.30;
      this._clodAspectY[i] = 0.90 + Math.random() * 0.36;
    } else if (typeRoll < 0.22 && wetFactor < 0.5) {
      // Elongated dry russet-amber pine needles fluttering cleanly through the backlit plume
      this._clodSizes[i] = 0.028 + Math.random() * 0.016;
      this._clodAspectX[i] = 0.16 + Math.random() * 0.08;
      this._clodAspectY[i] = 4.00 + Math.random() * 2.00;
      baseRgb = PINE_NEEDLE_COLOR;
      spinRange = 36.0;
    } else if (typeRoll < 0.44) {
      // v53.2: Earthy alpine gravel chips sized above sub-pixel range so they never read as dead pixels
      this._clodSizes[i] = isChunk ? (0.032 + Math.random() * 0.018) : (0.025 + Math.random() * 0.012);
      this._clodAspectX[i] = 0.72 + Math.random() * 0.32;
      this._clodAspectY[i] = 0.92 + Math.random() * 0.36;
      baseRgb = PEBBLE_COLOR;
      spinRange = 30.0;
    } else {
      // Dark wet-loam earth clods for crisp high-contrast silhouette against glowing golden dust
      this._clodSizes[i] = isChunk ? (0.036 + Math.random() * 0.024) : (0.020 + Math.random() * 0.015);
      this._clodAspectX[i] = 0.82 + Math.random() * 0.34;
      this._clodAspectY[i] = 0.84 + Math.random() * 0.36;
    }
    this._clodAlphas[i] = 0.98;

    this._clodRotX[i] = Math.random() * 6.2831853;
    this._clodRotY[i] = Math.random() * 6.2831853;
    this._clodRotZ[i] = Math.random() * 6.2831853;
    this._clodSpinX[i] = (Math.random() - 0.5) * spinRange;
    this._clodSpinY[i] = (Math.random() - 0.5) * spinRange;
    this._clodSpinZ[i] = (Math.random() - 0.5) * spinRange;

    // Rich surface-specific color variation with stronger sunlit contrast.
    const tint = 0.78 + Math.random() * 0.34;
    this._clodColors[i3] = Math.min(1.0, baseRgb[0] * tint);
    this._clodColors[i3 + 1] = Math.min(1.0, baseRgb[1] * tint);
    this._clodColors[i3 + 2] = Math.min(1.0, baseRgb[2] * tint);
  }

  /**
   * Advances both GPU particle systems.
   * Zero object allocations; strictly null-safe on state, bikeRig, and camera.
   * Uploads GPU buffers ONLY when particles are active or just transitioned to inactive.
   *
   * @param {number} dt - Delta time in seconds.
   * @param {object|null} state - Riding telemetry state.
   * @param {object|null} bikeRig - Rig object exposing .group or .bikeRoot.
   * @param {object|null} camera - Active camera (optional).
   */
  update(dt, state, bikeRig, camera) {
    if (this._disposed) return;

    const clampedDt = typeof dt === 'number' && Number.isFinite(dt) && dt > 0
      ? (dt > 0.05 ? 0.05 : dt)
      : 0.0;

    if (clampedDt > 0 && this.dustMaterial?.uniforms?.uTime) {
      this.dustMaterial.uniforms.uTime.value += clampedDt;
    }

    // 1. Update existing particles even if state/bikeRig/camera are null.
    let dustDirty = this._stepDust(clampedDt);
    let clodDirty = this._stepClods(clampedDt);

    // 2. Emit new particles only when bikeRig and state are available.
    const root = bikeRig && (bikeRig.group || bikeRig.bikeRoot) ? (bikeRig.group || bikeRig.bikeRoot) : null;
    if (root && state && clampedDt > 0) {
      // Compute world-space rear contact patch (0, 0.06, -0.64) and basis vectors.
      const contact = this._contactPos;
      const forward = this._forward;
      const right = this._right;
      const up = this._up;

      if (typeof root.getWorldQuaternion === 'function') {
        root.getWorldQuaternion(this._quat);
      } else if (root.quaternion) {
        this._quat.copy(root.quaternion);
      } else {
        this._quat.set(0, 0, 0, 1);
      }

      forward.set(0, 0, 1).applyQuaternion(this._quat).normalize();
      right.set(1, 0, 0).applyQuaternion(this._quat).normalize();
      up.set(0, 1, 0).applyQuaternion(this._quat).normalize();

      if (typeof root.localToWorld === 'function') {
        contact.set(CONTACT_LOCAL_X, CONTACT_LOCAL_Y, CONTACT_LOCAL_Z);
        root.localToWorld(contact);
      } else if (root.position) {
        contact.set(
          root.position.x + right.x * CONTACT_LOCAL_X + up.x * CONTACT_LOCAL_Y + forward.x * CONTACT_LOCAL_Z,
          root.position.y + right.y * CONTACT_LOCAL_X + up.y * CONTACT_LOCAL_Y + forward.y * CONTACT_LOCAL_Z,
          root.position.z + right.z * CONTACT_LOCAL_X + up.z * CONTACT_LOCAL_Y + forward.z * CONTACT_LOCAL_Z
        );
      } else {
        contact.set(0, 0, 0);
      }

      this._lastContactY = contact.y;

      const speedKmh = typeof state.speedKmh === 'number'
        ? state.speedKmh
        : (typeof state.speed === 'number' ? state.speed * 3.6 : 0.0);
      const speedMs = speedKmh / 3.6;

      const grounded = state.isGrounded !== undefined
        ? Boolean(state.isGrounded)
        : (state.grounded !== undefined
          ? Boolean(state.grounded)
          : (state.onGround !== undefined ? Boolean(state.onGround) : true));

      const roll = typeof state.bankAngle === 'number'
        ? state.bankAngle
        : (typeof state.roll === 'number'
          ? state.roll
          : (typeof state.lean === 'number' ? state.lean : 0.0));

      const lateralSlip = typeof state.lateralSlip === 'number'
        ? Math.abs(state.lateralSlip)
        : (typeof state.slipAngle === 'number'
          ? Math.abs(state.slipAngle)
          : (typeof state.drift === 'number' ? Math.abs(state.drift) : 0.0));

      const rearSlipAngle = typeof state.rearSlipAngle === 'number' && Number.isFinite(state.rearSlipAngle)
        ? state.rearSlipAngle
        : 0.0;
      const absRearSlip = Math.abs(rearSlipAngle);

      const tireLoadRear = typeof state.tireLoadRear === 'number' && Number.isFinite(state.tireLoadRear)
        ? Math.max(0.0, state.tireLoadRear)
        : 0.0;
      const loadNorm = tireLoadRear > 0.0 ? Math.min(2.0, tireLoadRear) : 0.0;
      const slipLoadBoost = (absRearSlip > 0.04 && tireLoadRear > 0.0)
        ? Math.min(1.6, absRearSlip * 2.4 * (0.45 + Math.min(1.5, tireLoadRear) * 0.55))
        : (absRearSlip > 0.06 ? Math.min(1.1, absRearSlip * 1.8) : 0.0);

      const brakeRear = typeof state.brakeRear === 'number'
        ? state.brakeRear
        : (typeof state.rearBrake === 'number'
          ? state.rearBrake
          : (typeof state.brakeR === 'number' ? state.brakeR : (typeof state.brake === 'number' ? state.brake : 0.0)));

      const rearLock01 = typeof state.rearLock01 === 'number' && Number.isFinite(state.rearLock01)
        ? Math.max(0.0, Math.min(1.0, state.rearLock01))
        : 0.0;
      const isRearLock = rearLock01 > 0.35;
      const lockExcess = isRearLock ? (rearLock01 - 0.35) / 0.65 : 0.0;

      const onWetRoot = Boolean(state.onWetRoot);
      const wetRootSlip = typeof state.wetRootSlip === 'number' && Number.isFinite(state.wetRootSlip)
        ? Math.max(0.0, Math.min(1.0, state.wetRootSlip))
        : 0.0;
      const isWetRootSpray = onWetRoot && wetRootSlip > 0.2;
      const wetFactor = isWetRootSpray ? Math.min(1.0, (wetRootSlip - 0.2) / 0.6) : 0.0;

      const throttle = typeof state.throttle === 'number'
        ? state.throttle
        : (typeof state.accel === 'number' ? state.accel : 0.0);

      const bottomOut = typeof state.bottomOutIntensity === 'number' && Number.isFinite(state.bottomOutIntensity)
        ? Math.max(0.0, state.bottomOutIntensity)
        : 0.0;
      const landingImpactRaw = typeof state.landingImpact === 'number'
        ? state.landingImpact
        : (typeof state.landingImpulse === 'number' ? state.landingImpulse : 0.0);
      const landingImpact = Math.max(landingImpactRaw, bottomOut * 1.15);

      const rawSurface = typeof state.surface === 'string'
        ? state.surface
        : (typeof state.surfaceType === 'string' ? state.surfaceType : 'dirt');
      const surfaceKey = resolveSurfaceKey(rawSurface);

      let dustRgb = DUST_SURFACE_COLORS[surfaceKey] || DUST_SURFACE_COLORS.dirt;
      let clodRgb = CLOD_SURFACE_COLORS[surfaceKey] || CLOD_SURFACE_COLORS.dirt;

      if (isWetRootSpray) {
        const dustMix = 0.55 + 0.35 * wetFactor;
        const invDustMix = 1.0 - dustMix;
        this._wetDustRgb[0] = dustRgb[0] * invDustMix + 0.18 * dustMix;
        this._wetDustRgb[1] = dustRgb[1] * invDustMix + 0.13 * dustMix;
        this._wetDustRgb[2] = dustRgb[2] * invDustMix + 0.09 * dustMix;
        dustRgb = this._wetDustRgb;

        const clodMix = 0.50 + 0.35 * wetFactor;
        const invClodMix = 1.0 - clodMix;
        this._wetClodRgb[0] = clodRgb[0] * invClodMix + 0.10 * clodMix;
        this._wetClodRgb[1] = clodRgb[1] * invClodMix + 0.065 * clodMix;
        this._wetClodRgb[2] = clodRgb[2] * invClodMix + 0.038 * clodMix;
        clodRgb = this._wetClodRgb;
      }

      const absRoll = Math.abs(roll);
      const combinedSlip = Math.max(lateralSlip, absRearSlip);
      const isCarving = absRoll > CARVE_ROLL_THRESHOLD || combinedSlip > LATERAL_SLIP_THRESHOLD;
      const isHardBraking = brakeRear > HARD_BRAKE_THRESHOLD || isRearLock;
      const justLanded = !this._wasGrounded && grounded;

      // Dynamic roost intensity multiplier with richer carving/slip/tire-load/braking/rear-lock response.
      let intensity = 0.0;
      if (grounded && speedKmh > DUST_MIN_SPEED_KMH) {
        const speedNorm = Math.min(1.0, (speedKmh - DUST_MIN_SPEED_KMH) / 48.0);
        intensity = 0.28 + speedNorm * 0.62;
        if (absRoll > CARVE_ROLL_THRESHOLD) intensity += Math.min(1.12, (absRoll - CARVE_ROLL_THRESHOLD) * 2.05);
        if (combinedSlip > LATERAL_SLIP_THRESHOLD) intensity += Math.min(0.85, (combinedSlip - LATERAL_SLIP_THRESHOLD) * 1.45);
        if (slipLoadBoost > 0.0) intensity += slipLoadBoost * 0.85;
        if (brakeRear > HARD_BRAKE_THRESHOLD) intensity += Math.min(1.32, (brakeRear - HARD_BRAKE_THRESHOLD) * 1.88);
        if (isRearLock) intensity += 0.55 + lockExcess * 1.15;
        if (isWetRootSpray) intensity += 0.28 + wetFactor * 0.45;
        if (throttle > 0.35) intensity += (throttle - 0.35) * 0.52;
      }

      // Combined lateral bias for directional berm carve & locked-rear gravel plumes.
      const lateralBiasRaw = roll + rearSlipAngle * (0.85 + Math.min(1.2, loadNorm) * 0.55 + (isRearLock ? 0.35 : 0.0));
      const lateralBias = lateralBiasRaw > 2.2 ? 2.2 : (lateralBiasRaw < -2.2 ? -2.2 : lateralBiasRaw);

      // Continuous volumetric dust emission (suppressed while airborne).
      if (grounded && intensity > 0.0) {
        const carveBrakeBoost = (isCarving ? 1.22 : 1.0) * (isHardBraking ? 1.24 : 1.0);
        const lockDustBoost = isRearLock ? (1.28 + lockExcess * 0.55) : 1.0;
        const loadRateScale = 1.0 + Math.min(0.75, slipLoadBoost * 0.45 + (isHardBraking ? loadNorm * 0.18 : 0.0));
        const surfaceDustScale = surfaceKey === 'wood' ? 0.62 : (surfaceKey === 'rock_garden' ? 0.85 : 1.0);
        const cruiseFactor = Math.min(1.0, Math.max(0.0, (speedKmh - DUST_MIN_SPEED_KMH) / 14.0));
        const actionBoost = (isCarving || isHardBraking) ? 1.0 : (0.42 + cruiseFactor * 0.24);
        const dustRate = (38.0 + intensity * 145.0) * actionBoost * carveBrakeBoost * lockDustBoost * loadRateScale * surfaceDustScale * this._rateScale;
        this._dustEmitAccum += dustRate * clampedDt;
        const dustToSpawn = this._dustEmitAccum | 0;
        if (dustToSpawn > 0) {
          this._dustEmitAccum -= dustToSpawn;
          const dustCapMax = isRearLock ? 56 : (slipLoadBoost > 0.3 ? 48 : 36);
          const cap = dustToSpawn > dustCapMax ? dustCapMax : dustToSpawn;
          for (let k = 0; k < cap; k++) {
            this._spawnDust(
              contact.x, contact.y, contact.z,
              forward.x, forward.y, forward.z,
              right.x, right.y, right.z,
              dustRgb, intensity, speedMs, lateralBias, false, wetFactor
            );
          }
          dustDirty = true;
        }

        // v53.2: Gate continuous clod roost so slow straight rolling (~17 km/h) doesn't spit isolated specks
        const allowClodRoost = speedKmh > 22.0 || isCarving || isHardBraking || isRearLock || isWetRootSpray;
        if (!allowClodRoost) {
          this._clodEmitAccum = 0.0;
        } else {
        const lowSpeedFade = (isCarving || isHardBraking || isRearLock || isWetRootSpray)
          ? 1.0
          : Math.min(1.0, Math.max(0.0, (speedKmh - 18.0) / 10.0));
        const roostFactor =
          (isCarving ? 1.32 : 0.0) +
          (isHardBraking ? 1.45 : 0.0) +
          (isRearLock ? (0.90 + lockExcess * 0.85) : 0.0) +
          (isWetRootSpray ? (0.45 + wetFactor * 0.55) : 0.0) +
          (throttle > 0.45 ? 0.85 : 0.24) +
          slipLoadBoost * 0.55;
        const lockClodBoost = isRearLock ? (1.48 + lockExcess * 0.78) : 1.0;
        const surfaceClodScale = surfaceKey === 'wood' ? 0.45 : (surfaceKey === 'rock_garden' ? 1.22 : 1.18);
        const clodRate = (18.0 + intensity * 52.0 * roostFactor) * lockClodBoost * loadRateScale * surfaceClodScale * lowSpeedFade * this._rateScale;
        this._clodEmitAccum += clodRate * clampedDt;
        const clodToSpawn = this._clodEmitAccum | 0;
        if (clodToSpawn > 0) {
          this._clodEmitAccum -= clodToSpawn;
          const clodCapMax = isRearLock ? 20 : (slipLoadBoost > 0.3 ? 16 : 12);
          const cap = clodToSpawn > clodCapMax ? clodCapMax : clodToSpawn;
          for (let k = 0; k < cap; k++) {
            this._spawnClod(
              contact.x, contact.y, contact.z,
              forward.x, forward.y, forward.z,
              right.x, right.y, right.z,
              clodRgb, intensity, speedMs, lateralBias, false, surfaceKey, wetFactor
            );
          }
          clodDirty = true;
        }
        }
      } else if (!grounded) {
        this._dustEmitAccum = 0.0;
        this._clodEmitAccum = 0.0;
      }

      // Dramatic landing stomp burst (only while grounded so airborne frames never trail puffs).
      if (grounded && ((justLanded && speedKmh > 6.0) || landingImpact > 0.25)) {
        const burstPower = Math.max(0.75, Math.min(1.6, landingImpact > 0.25 ? landingImpact : 1.0));
        const dustBurst = Math.round(16 * burstPower);
        const clodBurst = Math.round(15 * burstPower);
        for (let k = 0; k < dustBurst; k++) {
          this._spawnDust(
            contact.x, contact.y, contact.z,
            forward.x, forward.y, forward.z,
            right.x, right.y, right.z,
            dustRgb, burstPower, speedMs, (Math.random() - 0.5) * 0.9, true, wetFactor
          );
        }
        if (dustBurst > 0) dustDirty = true;

        for (let k = 0; k < clodBurst; k++) {
          this._spawnClod(
            contact.x, contact.y, contact.z,
            forward.x, forward.y, forward.z,
            right.x, right.y, right.z,
            clodRgb, burstPower, speedMs, (Math.random() - 0.5) * 0.9, true, surfaceKey, wetFactor
          );
        }
        if (clodBurst > 0) clodDirty = true;
      }

      this._wasGrounded = grounded;
    }

    // Dynamic FOV & viewport-height projection scale so dust/clods stay consistent across FOV kicks & resizes.
    let projScale = 340.0;
    if (camera && typeof camera.fov === 'number' && Number.isFinite(camera.fov) && camera.fov > 1.0 && camera.fov < 179.0) {
      const viewportHeight =
        typeof window !== 'undefined' && typeof window.innerHeight === 'number' && Number.isFinite(window.innerHeight) && window.innerHeight > 0
          ? window.innerHeight
          : 720.0;
      const fovRad =
        this.THREE && this.THREE.MathUtils && typeof this.THREE.MathUtils.degToRad === 'function'
          ? this.THREE.MathUtils.degToRad(camera.fov)
          : (camera.fov * Math.PI) / 180.0;
      const halfTan = Math.tan(fovRad * 0.5);
      if (halfTan > 1e-4 && Number.isFinite(halfTan)) {
        const computed = (0.5 * viewportHeight) / halfTan;
        if (Number.isFinite(computed) && computed > 0.0) projScale = computed;
      }
    }
    this._projScale = projScale;
    if (this.dustMaterial && this.dustMaterial.uniforms && this.dustMaterial.uniforms.uProjScale) {
      this.dustMaterial.uniforms.uProjScale.value = projScale;
    }

    // 3. Zero-waste GPU uploads: only flag buffers when active or transitioning to inactive.
    if (dustDirty && this.dustGeometry) {
      (this.dustGeometry.attributes.aPos || this.dustGeometry.attributes.position).needsUpdate = true;
      this.dustGeometry.attributes.aSize.needsUpdate = true;
      this.dustGeometry.attributes.aAlpha.needsUpdate = true;
      this.dustGeometry.attributes.aRotation.needsUpdate = true;
      this.dustGeometry.attributes.aGroundDist.needsUpdate = true;
      this.dustGeometry.attributes.aAgeNorm.needsUpdate = true;
      this.dustGeometry.attributes.aColor.needsUpdate = true;
    }
    if (clodDirty && this.clodMesh) {
      this.clodMesh.instanceMatrix.needsUpdate = true;
      if (this._clodColorAttr) this._clodColorAttr.needsUpdate = true;
      if (this._clodAlphaAttr) this._clodAlphaAttr.needsUpdate = true;
    }
  }

  _stepDust(dt) {
    if (dt <= 0) return false;
    const drag = Math.exp(-2.05 * dt);
    const n = this.dustCount;
    this._dustStepFrame = ((this._dustStepFrame || 0) + 1) & 3;
    const frameMod = this._dustStepFrame;
    let dirty = false;
    let liveCount = 0;

    for (let i = 0; i < n; i++) {
      const life = this._dustLife[i];
      if (life <= 0.0) continue;
      dirty = true;

      const age = this._dustAge[i] + dt;
      if (age >= life) {
        this._dustLife[i] = 0.0;
        this._dustAlphas[i] = 0.0;
        this._dustAgeNorm[i] = 1.0;
        this._dustPositions[i * 3 + 1] = -9999.0;
        continue;
      }

      this._dustAge[i] = age;
      const t = age / life;
      this._dustAgeNorm[i] = t;
      const i3 = i * 3;

      // Air drag & gentle low-hugging billowing curl.
      let vx = this._dustVx[i] * drag;
      let vy = this._dustVy[i] * drag + 0.14 * dt;
      let vz = this._dustVz[i] * drag;

      this._dustVx[i] = vx;
      this._dustVy[i] = vy;
      this._dustVz[i] = vz;

      const px = this._dustPositions[i3] + vx * dt;
      const py = this._dustPositions[i3 + 1] + vy * dt;
      const pz = this._dustPositions[i3 + 2] + vz * dt;
      this._dustPositions[i3] = px;
      this._dustPositions[i3 + 1] = py;
      this._dustPositions[i3 + 2] = pz;

      liveCount++;
      // Update live ground-contact distance for soft terrain intersection fade (interleaved every 4 frames).
      let groundY = this._dustGroundY[i];
      if (this._getGroundHeight && ((i & 3) === frameMod)) {
        const h = this._getGroundHeight(px, pz);
        if (Number.isFinite(h)) {
          groundY = h;
          this._dustGroundY[i] = h;
        }
      }
      this._dustGroundDist[i] = py - groundY;

      // Smooth expansion curve (fast initial puff, steady billow).
      const expand = 1.0 - (1.0 - t) * (1.0 - t);
      this._dustSizes[i] = this._dustStartSize[i] + (this._dustEndSize[i] - this._dustStartSize[i]) * expand;

      // Smooth bell-curve alpha fade (quick soft rise, longer sunlit lingering decay from t=0.46).
      const fadeIn = smoothstep(0.0, 0.16, t);
      const fadeOut = 1.0 - smoothstep(0.46, 1.0, t);
      this._dustAlphas[i] = this._dustBaseAlpha[i] * fadeIn * fadeOut;

      this._dustRotations[i] += this._dustSpin[i] * dt;
    }

    this._dustActiveCount = liveCount;
    if (this.dustPoints) this.dustPoints.visible = liveCount > 0;
    return dirty;
  }

  _stepClods(dt) {
    if (dt <= 0 || !this.clodMesh) return false;
    const drag = Math.exp(-0.85 * dt);
    const n = this.clodCount;
    const g = this.gravity;
    const mat4 = this._clodMat4;
    const posVec = this._clodPosVec;
    const velVec = this._clodVelVec;
    const scaleVec = this._clodScaleVec;
    const tumbleQuat = this._clodTumbleQuat;
    const stretchQuat = this._clodStretchQuat;
    const finalQuat = this._clodFinalQuat;
    const axisY = this._clodAxisY;
    const euler = this._clodEuler;
    let dirty = false;
    let liveCount = 0;
    let maxLiveIdx = -1;

    for (let i = 0; i < n; i++) {
      const life = this._clodLife[i];
      if (life <= 0.0) continue;
      dirty = true;

      const age = this._clodAge[i] + dt;
      if (age >= life) {
        this._clodLife[i] = 0.0;
        this._clodAlphas[i] = 0.0;
        this._clodPositions[i * 3 + 1] = -9999.0;
        mat4.makeScale(0, 0, 0);
        mat4.setPosition(0, -9999.0, 0);
        this.clodMesh.setMatrixAt(i, mat4);
        continue;
      }

      liveCount++;
      maxLiveIdx = i;
      this._clodAge[i] = age;
      const t = age / life;
      const i3 = i * 3;

      let vx = this._clodVx[i] * drag;
      let vy = this._clodVy[i] + g * dt;
      let vz = this._clodVz[i] * drag;

      let px = this._clodPositions[i3] + vx * dt;
      let py = this._clodPositions[i3 + 1] + vy * dt;
      let pz = this._clodPositions[i3 + 2] + vz * dt;

      // Bounce accurately off live terrain height when getGroundHeight is provided.
      let floorY = this._clodGroundY[i];
      if (this._getGroundHeight) {
        const h = this._getGroundHeight(px, pz);
        if (Number.isFinite(h)) {
          floorY = h;
          this._clodGroundY[i] = h;
        }
      }
      if (py < floorY) {
        py = floorY;
        vy = Math.abs(vy) * 0.22;
        vx *= 0.42;
        vz *= 0.42;
        this._clodSpinX[i] *= 0.55;
        this._clodSpinY[i] *= 0.55;
        this._clodSpinZ[i] *= 0.55;
      }

      this._clodVx[i] = vx;
      this._clodVy[i] = vy;
      this._clodVz[i] = vz;

      this._clodPositions[i3] = px;
      this._clodPositions[i3 + 1] = py;
      this._clodPositions[i3 + 2] = pz;

      this._clodRotX[i] += this._clodSpinX[i] * dt;
      this._clodRotY[i] += this._clodSpinY[i] * dt;
      this._clodRotZ[i] += this._clodSpinZ[i] * dt;

      // Clean ground-contact & end-of-life fade so granules never linger as floating confetti.
      const lifeFade = 1.0 - smoothstep(0.56, 1.0, t);
      const groundFade = smoothstep(-0.02, 0.03, py - floorY + 0.02);
      const alpha = lifeFade * (0.38 + 0.62 * groundFade) * 0.94;
      this._clodAlphas[i] = alpha;

      const baseScale = this._clodSizes[i] * (0.48 + 0.52 * lifeFade);
      const speed = Math.hypot(vx, vy, vz);

      // Build tumbled orientation + directional velocity stretch matrix (zero allocations).
      // Dry pine needles (ay >= 2.5) tumble freely without forced velocity alignment.
      euler.set(this._clodRotX[i], this._clodRotY[i], this._clodRotZ[i]);
      tumbleQuat.setFromEuler(euler);

      const ax = this._clodAspectX[i];
      const ay = this._clodAspectY[i];
      if (ay < 2.5 && speed > 1.2) {
        const invSpd = 1.0 / speed;
        velVec.set(vx * invSpd, vy * invSpd, vz * invSpd);
        stretchQuat.setFromUnitVectors(axisY, velVec);
        finalQuat.copy(stretchQuat).multiply(tumbleQuat);
        const stretch = 1.0 + Math.min(0.65, speed * 0.03);
        scaleVec.set(baseScale * ax * 0.84, baseScale * ay * stretch, baseScale * ax * 0.84);
      } else {
        finalQuat.copy(tumbleQuat);
        scaleVec.set(baseScale * ax, baseScale * ay, baseScale * ax);
      }

      posVec.set(px, py, pz);
      mat4.compose(posVec, finalQuat, scaleVec);
      this.clodMesh.setMatrixAt(i, mat4);
    }

    this._clodActiveCount = liveCount;
    if (this.clodMesh) {
      this.clodMesh.count = maxLiveIdx + 1;
      this.clodMesh.visible = liveCount > 0;
    }
    return dirty;
  }

  /**
   * Immediately clears all active dust plumes and ballistic dirt clods (e.g. on run restart).
   */
  reset() {
    if (this._disposed) return;

    this._dustEmitAccum = 0.0;
    this._clodEmitAccum = 0.0;
    this._dustCursor = 0;
    this._clodCursor = 0;
    this._wasGrounded = true;
    this._lastContactY = 0.0;

    if (this._dustPositions) {
      for (let i = 0; i < this.dustCount; i++) {
        const i3 = i * 3;
        this._dustPositions[i3] = 0.0;
        this._dustPositions[i3 + 1] = -9999.0;
        this._dustPositions[i3 + 2] = 0.0;
        this._dustVx[i] = 0.0;
        this._dustVy[i] = 0.0;
        this._dustVz[i] = 0.0;
        this._dustAge[i] = 1.0;
        this._dustLife[i] = 0.0;
        this._dustAlphas[i] = 0.0;
        this._dustSizes[i] = 0.0;
        this._dustRotations[i] = 0.0;
        this._dustSpin[i] = 0.0;
        this._dustGroundDist[i] = 1.0;
        this._dustAgeNorm[i] = 0.0;
        this._dustGroundY[i] = 0.0;
      }
      if (this.dustGeometry) {
        (this.dustGeometry.attributes.aPos || this.dustGeometry.attributes.position).needsUpdate = true;
        this.dustGeometry.attributes.aSize.needsUpdate = true;
        this.dustGeometry.attributes.aAlpha.needsUpdate = true;
        this.dustGeometry.attributes.aRotation.needsUpdate = true;
        this.dustGeometry.attributes.aGroundDist.needsUpdate = true;
        this.dustGeometry.attributes.aAgeNorm.needsUpdate = true;
      }
    }

    if (this._clodPositions) {
      this._clodMat4.makeScale(0, 0, 0);
      this._clodMat4.setPosition(0, -9999.0, 0);
      for (let i = 0; i < this.clodCount; i++) {
        const i3 = i * 3;
        this._clodPositions[i3] = 0.0;
        this._clodPositions[i3 + 1] = -9999.0;
        this._clodPositions[i3 + 2] = 0.0;
        this._clodVx[i] = 0.0;
        this._clodVy[i] = 0.0;
        this._clodVz[i] = 0.0;
        this._clodAge[i] = 1.0;
        this._clodLife[i] = 0.0;
        this._clodAlphas[i] = 0.0;
        this._clodSizes[i] = 0.0;
        this._clodRotX[i] = 0.0;
        this._clodRotY[i] = 0.0;
        this._clodRotZ[i] = 0.0;
        this._clodSpinX[i] = 0.0;
        this._clodSpinY[i] = 0.0;
        this._clodSpinZ[i] = 0.0;
        if (this.clodMesh) {
          this.clodMesh.setMatrixAt(i, this._clodMat4);
        }
      }
      if (this.clodMesh) {
        this.clodMesh.instanceMatrix.needsUpdate = true;
        if (this._clodColorAttr) this._clodColorAttr.needsUpdate = true;
        if (this._clodAlphaAttr) this._clodAlphaAttr.needsUpdate = true;
      }
    }
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this.scene && typeof this.scene.remove === 'function') {
      if (this.dustPoints) this.scene.remove(this.dustPoints);
      if (this.clodMesh) this.scene.remove(this.clodMesh);
    }

    if (this.dustGeometry && typeof this.dustGeometry.dispose === 'function') {
      this.dustGeometry.dispose();
    }
    if (this.clodGeometry && typeof this.clodGeometry.dispose === 'function') {
      this.clodGeometry.dispose();
    }
    if (this.dustMaterial && typeof this.dustMaterial.dispose === 'function') {
      this.dustMaterial.dispose();
    }
    if (this.clodMaterial && typeof this.clodMaterial.dispose === 'function') {
      this.clodMaterial.dispose();
    }
    if (this.dustTexture && typeof this.dustTexture.dispose === 'function') {
      this.dustTexture.dispose();
    }
    if (this.clodTexture && typeof this.clodTexture.dispose === 'function') {
      this.clodTexture.dispose();
    }
    this.clodMesh?.dispose?.();

    this.dustPoints = null;
    this.clodMesh = null;
    this.clodPoints = null;
    this.dustGeometry = null;
    this.clodGeometry = null;
    this.dustMaterial = null;
    this.clodMaterial = null;
    this.dustTexture = null;
    this.clodTexture = null;
  }
}

export default TrailDustSprayVFX;
