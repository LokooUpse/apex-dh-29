import { isNodeRendererActive } from './TSLMaterialUtils.js';
import { buildInstancedQuadGeometry, createDustSprayTSL, createDebrisAtlasTSL, createClodInstancedTSL } from './TSLVfxShaders.js';
/**
 * BikeImpactVFX.js
 * Landing Impact Dust Shockwave, Earth Clod / Wood Splinter & Pine-Needle Debris VFX
 *
 * Self-contained ES module: zero bare 'three' imports. Pass THREE to constructor.
 * Coordinate system: APEX DH-29 bike faces +Z forward, +Y up.
 */

const DUST_POOL_SIZE = 128;
const DEBRIS_POOL_SIZE = 80;

const AIRTIME_TRIGGER_THRESHOLD = 0.18; // seconds
const HIT_IMPACT_THRESHOLD = 0.15;
const ROCK_CHATTER_SPEED_THRESHOLD = 7.0; // m/s
const DEBRIS_GRAVITY = -18.2; // m/s^2
const CLOD_POOL_SIZE = 80;

// Shared Golden Hour sun direction (0.58, 0.28, 0.76) normalized
const SUN_LEN = Math.hypot(0.58, 0.28, 0.76);
const SUN_DIR_X = 0.58 / SUN_LEN;
const SUN_DIR_Y = 0.28 / SUN_LEN;
const SUN_DIR_Z = 0.76 / SUN_LEN;

// Surface debris weights: [earthClod/gravel, woodSplinter, pineNeedle, flintSpark]
// Sparks are strictly reserved for hard 'rock' hits (0.00 on dirt/offtrack/wood).
const SURFACE_PALETTE = {
  dirt: {
    key: 'dirt',
    dustR: 0.83, dustG: 0.68, dustB: 0.48, // rich golden-brown alpine loam dust
    dustVarR: 0.10, dustVarG: 0.09, dustVarB: 0.07,
    debrisWeights: [0.62, 0.05, 0.33, 0.00], // sunlit loam clods & pine needles (no sparks)
    chipR: 0.29, chipG: 0.20, chipB: 0.13,
  },
  offtrack: {
    key: 'offtrack',
    dustR: 0.56, dustG: 0.49, dustB: 0.35, // earthy forest loam haze
    dustVarR: 0.10, dustVarG: 0.09, dustVarB: 0.07,
    debrisWeights: [0.54, 0.06, 0.40, 0.00], // sunlit forest loam clods & pine needles (no sparks)
    chipR: 0.25, chipG: 0.20, chipB: 0.13,
  },
  wood: {
    key: 'wood',
    dustR: 0.77, dustG: 0.60, dustB: 0.42, // dry cedar dust
    dustVarR: 0.09, dustVarG: 0.08, dustVarB: 0.06,
    debrisWeights: [0.16, 0.70, 0.14, 0.00], // cedar wood splinters/chips & pine needles (no sparks)
    chipR: 0.36, chipG: 0.26, chipB: 0.15,
  },
  rock: {
    key: 'rock',
    dustR: 0.73, dustG: 0.76, dustB: 0.80, // crisp slate-gray mineral dust
    dustVarR: 0.07, dustVarG: 0.07, dustVarB: 0.08,
    debrisWeights: [0.76, 0.00, 0.06, 0.18], // slate shale/gravel chips & subtle flint sparks
    chipR: 0.34, chipG: 0.35, chipB: 0.37,
  },
};

function getSurfaceProfile(surface) {
  if (typeof surface === 'string') {
    const s = surface.toLowerCase();
    if (s === 'wood' || s === 'bridge' || s === 'wallride') return SURFACE_PALETTE.wood;
    if (s === 'rock' || s === 'rock_garden' || s === 'rockgarden') return SURFACE_PALETTE.rock;
    if (s === 'offtrack' || s === 'grass' || s === 'moss') return SURFACE_PALETTE.offtrack;
  }
  return SURFACE_PALETTE.dirt;
}

/**
 * Marks a contiguous element slice [minIdx, maxIdx] (inclusive) dirty for
 * partial GPU upload. Uses Three.js r159+ addUpdateRange/clearUpdateRanges
 * when available, with safe fallback to legacy updateRange.
 */
function markAttrDirtyRange(attr, minIdx, maxIdx, itemSize) {
  if (!attr || maxIdx < minIdx) return;
  const offset = minIdx * itemSize;
  const count = (maxIdx - minIdx + 1) * itemSize;
  if (typeof attr.clearUpdateRanges === 'function' && typeof attr.addUpdateRange === 'function') {
    attr.clearUpdateRanges();
    attr.addUpdateRange(offset, count);
  } else if (attr.updateRange) {
    attr.updateRange.offset = offset;
    attr.updateRange.count = count;
  }
  attr.needsUpdate = true;
}

/**
 * Deterministic lightweight PRNG (xorshift32) to avoid any allocation.
 */
function createRng(seed) {
  let s = seed | 0;
  if (s === 0) s = 0x6d2b79f5;
  return function next() {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * Generates a ragged, non-puffy 256x256 wispy torn-edge smoke/dust CanvasTexture.
 * Uses deterministic domain-warped fBM with directional filament stretch so
 * paused Photo Mode frames never show round cotton-ball discs.
 */
function createDustTexture(THREE) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;

  // Deterministic integer hash -> [0, 1]
  const hash2 = (ix, iy) => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
    n = (n ^ (n >>> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  const smoothNoise = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy);
    const b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1);
    const d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  const fbm = (x, y) => {
    let v = 0;
    let amp = 0.52;
    let fx = x;
    let fy = y;
    for (let o = 0; o < 4; o++) {
      v += amp * smoothNoise(fx, fy);
      // Slight rotation breaks up axis-aligned grid artifacts
      const nx = fx * 1.62 - fy * 1.24 + 13.7;
      const ny = fx * 1.24 + fy * 1.62 + 7.3;
      fx = nx;
      fy = ny;
      amp *= 0.48;
    }
    return v;
  };

  const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const idx = (y * size + x) * 4;

      if (r >= 1.0) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      // Asymmetric directional stretch for swept smoke-tail silhouette
      const sx = nx * 2.1 + 3.1;
      const sy = ny * 2.9 + 5.7;

      // Domain warp for curling, torn-edge wisps
      const wx = fbm(sx, sy) - 0.5;
      const wy = fbm(sx + 5.2, sy + 1.3) - 0.5;
      const nMain = fbm(sx + wx * 2.15, sy + wy * 2.15);
      const nDetail = fbm(sx * 2.35 - wy * 1.45 + 11.4, sy * 2.35 + wx * 1.45 + 4.9);

      // Angular edge irregularity so outer boundary is never a circle
      const ang = Math.atan2(ny, nx);
      const edgeNoise =
        0.16 * (smoothNoise(Math.cos(ang) * 2.4 + 9.2, Math.sin(ang) * 2.4 + 4.1) - 0.5) +
        0.10 * (nDetail - 0.5);
      const warpedR = r + edgeNoise;

      // Break up into airy smoky strands (no solid flat center disc)
      const baseFalloff = 1.0 - smoothstep(0.18, 0.90, warpedR);
      const wispBody = smoothstep(0.28, 0.72, nMain * 0.72 + nDetail * 0.36);
      const fineTear = smoothstep(0.22, 0.80, nDetail);
      const coreHollow = 0.78 + 0.22 * smoothstep(0.0, 0.38, r);

      const alpha = Math.max(0, Math.min(1, baseFalloff * wispBody * (0.58 + 0.42 * fineTear) * coreHollow));
      // Subtle internal density variation baked into RGB for volumetric depth
      const shade = Math.round(215 + 40 * Math.max(0, Math.min(1, nMain * 1.15 - r * 0.28)));

      data[idx] = shade;
      data[idx + 1] = Math.max(0, shade - 4);
      data[idx + 2] = Math.max(0, shade - 10);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a crisp 64x64 2x2 sprite atlas CanvasTexture for debris:
 *   TL (0): Angular earth clod / gravel chip
 *   TR (1): Wood splinter
 *   BL (2): Pine needle
 *   BR (3): Subtle crisp flint spark (rock hits only)
 */
function createDebrisTexture(THREE) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const size = 64;
  const half = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);

  // TL (0): Angular earth clod / gravel chip
  ctx.save();
  ctx.translate(half * 0.5, half * 0.5);
  ctx.fillStyle = '#e8e2d8';
  ctx.beginPath();
  ctx.moveTo(-8, -5);
  ctx.lineTo(1, -10);
  ctx.lineTo(9, -3);
  ctx.lineTo(7, 7);
  ctx.lineTo(-2, 10);
  ctx.lineTo(-10, 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.moveTo(-7, -4);
  ctx.lineTo(1, -9);
  ctx.lineTo(4, 0);
  ctx.lineTo(-5, 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // TR (1): Wood splinter
  ctx.save();
  ctx.translate(half + half * 0.5, half * 0.5);
  ctx.fillStyle = '#f0dec4';
  ctx.beginPath();
  ctx.moveTo(-12, -2);
  ctx.lineTo(11, -3.5);
  ctx.lineTo(13, 0);
  ctx.lineTo(7, 3.2);
  ctx.lineTo(-11, 2.2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(120, 75, 40, 0.45)';
  ctx.fillRect(-9, -0.5, 16, 1.1);
  ctx.restore();

  // BL (2): Pine needle
  ctx.save();
  ctx.translate(half * 0.5, half + half * 0.5);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-12, 5);
  ctx.quadraticCurveTo(0, -3, 12, -5);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-10, 3);
  ctx.quadraticCurveTo(-1, -1, 10, -8);
  ctx.stroke();
  ctx.restore();

  // BR (3): Subtle crisp flint spark (tight elongated glint, rock hits only)
  ctx.save();
  ctx.translate(half + half * 0.5, half + half * 0.5);
  const sparkGrad = ctx.createRadialGradient(0, 0, 0.5, 0, 0, 7.5);
  sparkGrad.addColorStop(0.0, 'rgba(255, 255, 250, 0.98)');
  sparkGrad.addColorStop(0.35, 'rgba(255, 240, 210, 0.72)');
  sparkGrad.addColorStop(1.0, 'rgba(255, 224, 175, 0.0)');
  ctx.fillStyle = sparkGrad;
  ctx.beginPath();
  ctx.moveTo(-8, 0);
  ctx.quadraticCurveTo(0, -2.2, 8, 0);
  ctx.quadraticCurveTo(0, 2.2, -8, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const DUST_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aRotation;
  attribute float aGroundDist;
  attribute float aAgeT;
  attribute vec3 aColor;

  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vRotation;
  varying float vGroundDist;
  varying float vAgeT;
  varying vec3 vColor;
  varying vec3 vWorldPos;
  varying float vDepth;

  void main() {
    vAlpha = aAlpha;
    vRotation = aRotation;
    vGroundDist = aGroundDist;
    vAgeT = aAgeT;
    vColor = aColor;

    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec4 mvPosition = viewMatrix * worldPos;
    float dist = max(-mvPosition.z, 0.25);
    vDepth = -mvPosition.z;
    float dpr = max(uPixelRatio, 1.0);
    gl_PointSize = clamp((aSize * dpr * 260.0) / dist, 1.0, 108.0 * dpr);
    vec4 clipPos = projectionMatrix * mvPosition;
    float zBias = min(aSize * 0.65 + 0.35, max(0.0, dist - 0.30));
    vec4 biasedClip = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + zBias, 1.0);
    gl_Position = vec4(clipPos.xy, (biasedClip.z / max(biasedClip.w, 0.0001)) * clipPos.w, clipPos.w);
  }
`;

const DUST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir3;

  varying float vAlpha;
  varying float vRotation;
  varying float vGroundDist;
  varying float vAgeT;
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
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.06 + vec2(7.3, 13.1);
      a *= 0.46;
    }
    return v;
  }

  void main() {
    if (vAlpha <= 0.002 || vDepth < 0.40) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float radDist = length(centered);
    if (radDist > 0.5) discard;

    float c = cos(vRotation);
    float s = sin(vRotation);
    vec2 rotC = vec2(
      centered.x * c - centered.y * s,
      centered.x * s + centered.y * c
    );

    // Stable per-particle seed derived from base color (zero extra attributes)
    float seed = dot(vColor, vec3(12.9898, 78.233, 37.719));
    vec2 seedOff = vec2(fract(seed * 1.13) * 19.7, fract(seed * 2.71) * 17.3);

    // Domain-warp UV slightly so paused Photo Mode frames never show identical stamps
    vec2 noiseUV = rotC * vec2(5.2, 6.8) + seedOff + vec2(0.0, vAgeT * 0.85);
    float warpA = vnoise(noiseUV * 0.85) - 0.5;
    float warpB = vnoise(noiseUV * 0.85 + vec2(4.7, 9.2)) - 0.5;
    vec2 warpedUV = rotC + vec2(warpA, warpB) * 0.09 + vec2(0.5);

    vec4 tex = texture2D(uMap, clamp(warpedUV, 0.0, 1.0));
    float tearNoise = fbm3(noiseUV + vec2(warpB, warpA) * 1.35);

    // Ragged outer envelope breaks any circular disc silhouette
    float ang = atan(rotC.y, rotC.x);
    float angBreak = (vnoise(vec2(cos(ang) * 2.2, sin(ang) * 2.2) + seedOff) - 0.5) * 0.14;
    float radialFeather = 1.0 - smoothstep(0.24, 0.49, radDist + angBreak);

    // Organic wispy dissipation: higher erosion threshold over particle lifetime
    float erodeLow = mix(0.06, 0.42, smoothstep(0.12, 1.0, vAgeT));
    float erodeHigh = min(0.95, erodeLow + 0.34);
    float rawWisp = tex.a * (0.48 + 0.82 * tearNoise) * radialFeather;
    float mask = smoothstep(erodeLow, erodeHigh, rawWisp);
    // Thin the core as the puff expands so it reads as translucent torn wisps
    float coreThin = mix(0.86, 0.52, smoothstep(0.05, 0.85, vAgeT) * (1.0 - smoothstep(0.0, 0.34, radDist)));
    mask *= coreThin;
    if (mask <= 0.005) discard;

    // Warm Golden Hour volumetric top/rim (#f0cfa0) fading into cool shadow core (#6e503a)
    vec3 warmTopTint = vec3(0.941, 0.812, 0.627);   // #f0cfa0
    vec3 coolShadowTint = vec3(0.431, 0.314, 0.227); // #6e503a
    vec3 surfaceSun = mix(vColor * 1.18, warmTopTint, 0.46);
    vec3 surfaceShadow = mix(vColor * 0.54, coolShadowTint, 0.50);

    float topGrad = clamp(0.55 - centered.y * 1.38, 0.0, 1.0);
    vec3 viewDir = normalize(vWorldPos - cameraPosition);
    float sunAlign = clamp(dot(viewDir, uSunDir3), 0.0, 1.0);
    float forwardScatter = pow(sunAlign, 2.2) + pow(sunAlign, 6.0) * 0.45;
    float rimEdge = (1.0 - smoothstep(0.12, 0.54, mask)) * smoothstep(0.01, 0.22, mask);
    vec3 rimColor = mix(uSunColor, warmTopTint, 0.54);

    vec3 col = mix(surfaceShadow, surfaceSun * tex.rgb, 0.28 + 0.72 * topGrad)
      + rimColor * (rimEdge * 0.62 + forwardScatter * mask * 0.38);

    float groundFade = smoothstep(-0.04, 0.18, vGroundDist);
    float nearFade = smoothstep(1.15, 2.4, vDepth);
    // Lower flat-disc opacity so overlapping wisps remain airy & legible
    float alpha = mask * vAlpha * 0.82 * groundFade * nearFade;
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`;

// Instanced tumbled 3D rocky dirt/shale granules (top-down Golden Hour shading)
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

    // Tighter facet shading for crisp dark earth clods & sunlit alpine gravel chips
    float ndl = clamp((dot(n, l) + 0.22) / 1.22, 0.0, 1.0);
    float hemi = n.y * 0.5 + 0.5;
    float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
    vec3 skyFill = vec3(0.56, 0.58, 0.62) * hemi;
    vec3 groundBounce = vec3(0.38, 0.28, 0.19) * (1.0 - hemi);
    vec3 sunLight = uSunColor * (ndl * (0.92 + 0.26 * smoothstep(0.35, 0.72, lum)));

    // Crisp rim glint on angular gravel edges
    float ndv = max(dot(n, v), 0.0);
    float fresnel = pow(1.0 - ndv, 2.6);
    float backRim = fresnel * max(dot(-l, v) * 0.55 + 0.45, 0.0);
    vec3 rimGlow = mix(uSunColor, vec3(0.92, 0.88, 0.82), 0.45) * backRim * (0.14 + 0.20 * smoothstep(0.30, 0.70, lum));

    // Minimal haze wash so dark clods & pale gravel stay sharp inside dust wisps
    vec3 dustHaze = vec3(0.46, 0.34, 0.22);
    vec3 col = vColor * (sunLight + skyFill * 0.30 + groundBounce * 0.22 + 0.10) + rimGlow;
    col = mix(col, dustHaze, 0.03 + (1.0 - vAlpha) * 0.08);

    float edgeSoft = smoothstep(0.0, 0.20, ndv);
    float nearFade = smoothstep(0.28, 0.90, vDepth);
    gl_FragColor = vec4(col, vAlpha * nearFade * (0.72 + 0.28 * edgeSoft));
  }
`;

function createImpactGranuleGeometry(THREE) {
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
      const h = Math.sin(x * 19.7 + y * 29.3 + z * 53.1) * 43758.5453;
      const frac = h - Math.floor(h);
      const scale = 0.78 + frac * 0.42;
      arr[i] = x * scale * 1.1;
      arr[i + 1] = y * scale * 0.86;
      arr[i + 2] = z * scale * 1.12;
    }
    pos.needsUpdate = true;
    if (typeof geom.computeVertexNormals === 'function') {
      geom.computeVertexNormals();
    }
  }
  return geom;
}

const DEBRIS_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aRotation;
  attribute float aKind;
  attribute vec3 aColor;

  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vRotation;
  varying float vKind;
  varying vec3 vColor;
  varying float vDepth;

  void main() {
    vAlpha = aAlpha;
    vRotation = aRotation;
    vKind = aKind;
    vColor = aColor;

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mvPosition.z, 0.25);
    vDepth = -mvPosition.z;
    float dpr = max(uPixelRatio, 1.0);
    gl_PointSize = clamp((aSize * dpr * 240.0) / dist, 1.0, 36.0 * dpr);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const DEBRIS_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;

  varying float vAlpha;
  varying float vRotation;
  varying float vKind;
  varying vec3 vColor;
  varying float vDepth;

  void main() {
    if (vAlpha <= 0.002 || vDepth < 0.35) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float c = cos(vRotation);
    float s = sin(vRotation);
    vec2 rotated = vec2(
      centered.x * c - centered.y * s,
      centered.x * s + centered.y * c
    ) + vec2(0.5);

    // Clamp inside cell so sprites never bleed across atlas quadrants
    rotated = clamp(rotated, 0.04, 0.96);

    float idx = floor(vKind + 0.5);
    float col = mod(idx, 2.0);
    float row = step(1.5, idx); // 0 -> top row (v: 0.5..1.0), 1 -> bottom row (v: 0.0..0.5)
    vec2 uv = vec2(
      (col + rotated.x) * 0.5,
      ((1.0 - row) + rotated.y) * 0.5
    );

    vec4 tex = texture2D(uMap, uv);
    float nearFade = smoothstep(0.45, 1.25, vDepth);
    float alpha = tex.a * vAlpha * nearFade;
    if (alpha <= 0.002) discard;

    gl_FragColor = vec4(vColor * tex.rgb, alpha);
  }
`;

export class BikeImpactVFX {
  /**
   * @param {object} THREE - Three.js namespace object (zero bare imports).
   * @param {object} scene - THREE.Scene to attach particle systems to.
   * @param {object} [options]
   * @param {number} [options.pixelRatio] - Renderer pixel ratio (defaults to window.devicePixelRatio || 1).
   * @param {number} [options.dustPoolSize=96]
   * @param {number} [options.debrisPoolSize=80]
   */
  constructor(THREE, scene, options = {}) {
    this.THREE = THREE;
    this.scene = scene || null;
    this.options = options;

    this._dustPoolSize = options.dustPoolSize || DUST_POOL_SIZE;
    this._debrisPoolSize = options.debrisPoolSize || DEBRIS_POOL_SIZE;
    this._getGroundHeight = typeof options.getGroundHeight === 'function' ? options.getGroundHeight : null;
    this._rng = createRng(options.seed || 20261231);

    const pixelRatio =
      typeof options.pixelRatio === 'number' && Number.isFinite(options.pixelRatio) && options.pixelRatio > 0
        ? Math.min(options.pixelRatio, 2)
        : typeof window !== 'undefined' && window.devicePixelRatio
          ? Math.min(window.devicePixelRatio || 1, 2)
          : 1.0;
    this._pixelRatio = pixelRatio;

    // Pre-allocated scratch math objects (zero per-frame allocations)
    this._tmpPos = THREE && THREE.Vector3 ? new THREE.Vector3() : { x: 0, y: 0, z: 0 };
    this._sunDir3 = new THREE.Vector3(SUN_DIR_X, SUN_DIR_Y, SUN_DIR_Z);
    if (options.sunDirection && Number.isFinite(options.sunDirection.x) && Number.isFinite(options.sunDirection.y)) {
      const sz = Number.isFinite(options.sunDirection.z) ? options.sunDirection.z : SUN_DIR_Z;
      const len3 = Math.hypot(options.sunDirection.x, options.sunDirection.y, sz);
      if (len3 > 1e-4) {
        this._sunDir3.set(options.sunDirection.x / len3, options.sunDirection.y / len3, sz / len3);
      }
    }
    this._clodMat4 = new THREE.Matrix4();
    this._clodPosVec = new THREE.Vector3();
    this._clodVelVec = new THREE.Vector3();
    this._clodScaleVec = new THREE.Vector3(1, 1, 1);
    this._clodTumbleQuat = new THREE.Quaternion();
    this._clodStretchQuat = new THREE.Quaternion();
    this._clodFinalQuat = new THREE.Quaternion();
    this._clodAxisY = new THREE.Vector3(0, 1, 0);
    this._clodEuler = new THREE.Euler(0, 0, 0, 'YXZ');

    // Tracking state for auto-triggers
    this._wasGrounded = true;
    this._airtime = 0;
    this._hitCooldown = 0;
    this._chatterCooldown = 0;
    this._brakeBurstCooldown = 0;
    this._dustCursor = 0;
    this._debrisCursor = 0;
    this._clodCursor = 0;
    this._frameCounter = 0;
    this._lastCasingEventSeq = 0;
    this._disposed = false;

    const sunColor = options.sunColor
      ? new THREE.Color(options.sunColor)
      : new THREE.Color(0xffdfa8);

    // ------------------------------------------------------------------
    // System 1: Radial Ground Landing Dust Shockwave (pool of 96)
    // ------------------------------------------------------------------
    const nDust = this._dustPoolSize;
    this._dustPos = new Float32Array(nDust * 3);
    this._dustVel = new Float32Array(nDust * 3);
    this._dustColor = new Float32Array(nDust * 3);
    this._dustSize = new Float32Array(nDust);
    this._dustStartSize = new Float32Array(nDust);
    this._dustEndSize = new Float32Array(nDust);
    this._dustAlpha = new Float32Array(nDust);
    this._dustBaseAlpha = new Float32Array(nDust);
    this._dustRot = new Float32Array(nDust);
    this._dustRotSpeed = new Float32Array(nDust);
    this._dustGroundDist = new Float32Array(nDust);
    this._dustGroundY = new Float32Array(nDust);
    this._dustAge = new Float32Array(nDust);
    this._dustAgeT = new Float32Array(nDust);
    this._dustLife = new Float32Array(nDust);
    this._dustDrag = new Float32Array(nDust);
    this._dustActive = new Uint8Array(nDust);
    this._dustActiveCount = 0;

    this._dustGroundDist.fill(1.0);

    this._dustTexture = createDustTexture(THREE);
    if (isNodeRendererActive()) {
      const built = buildInstancedQuadGeometry(THREE, this._dustPoolSize, {
        aPos: { array: this._dustPos, itemSize: 3, dynamic: true },
        aColor: { array: this._dustColor, itemSize: 3, dynamic: true },
        aSize: { array: this._dustSize, itemSize: 1, dynamic: true },
        aAlpha: { array: this._dustAlpha, itemSize: 1, dynamic: true },
        aRotation: { array: this._dustRot, itemSize: 1, dynamic: true },
        aGroundDist: { array: this._dustGroundDist, itemSize: 1, dynamic: true },
        aAgeT: { array: this._dustAgeT, itemSize: 1, dynamic: true },
      });
      this._dustGeometry = built.geometry;
      this._dustPosAttr = built.attributes.aPos;
      this._dustColorAttr = built.attributes.aColor;
      this._dustSizeAttr = built.attributes.aSize;
      this._dustAlphaAttr = built.attributes.aAlpha;
      this._dustRotAttr = built.attributes.aRotation;
      this._dustGroundDistAttr = built.attributes.aGroundDist;
      this._dustAgeTAttr = built.attributes.aAgeT;
      this._dustMaterial = createDustSprayTSL({
        dustTexture: this._dustTexture,
        sunColor,
        sunDir3: this._sunDir3,
        pixelRatio: this._pixelRatio,
        ageAttrName: 'aAgeT',
      });
      this._dustPoints = new THREE.Mesh(this._dustGeometry, this._dustMaterial);
    } else {
      this._dustGeometry = new THREE.BufferGeometry();
      this._dustPosAttr = new THREE.BufferAttribute(this._dustPos, 3);
      this._dustColorAttr = new THREE.BufferAttribute(this._dustColor, 3);
      this._dustSizeAttr = new THREE.BufferAttribute(this._dustSize, 1);
      this._dustAlphaAttr = new THREE.BufferAttribute(this._dustAlpha, 1);
      this._dustRotAttr = new THREE.BufferAttribute(this._dustRot, 1);
      this._dustGroundDistAttr = new THREE.BufferAttribute(this._dustGroundDist, 1);
      this._dustAgeTAttr = new THREE.BufferAttribute(this._dustAgeT, 1);

      this._dustGeometry.setAttribute('position', this._dustPosAttr);
      this._dustGeometry.setAttribute('aColor', this._dustColorAttr);
      this._dustGeometry.setAttribute('aSize', this._dustSizeAttr);
      this._dustGeometry.setAttribute('aAlpha', this._dustAlphaAttr);
      this._dustGeometry.setAttribute('aRotation', this._dustRotAttr);
      this._dustGeometry.setAttribute('aGroundDist', this._dustGroundDistAttr);
      this._dustGeometry.setAttribute('aAgeT', this._dustAgeTAttr);

      this._dustMaterial = new THREE.ShaderMaterial({
        vertexShader: DUST_VERTEX_SHADER,
        fragmentShader: DUST_FRAGMENT_SHADER,
        uniforms: {
          uMap: { value: this._dustTexture },
          uPixelRatio: { value: this._pixelRatio },
          uSunColor: { value: sunColor },
          uSunDir3: { value: this._sunDir3 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });

      this._dustPoints = new THREE.Points(this._dustGeometry, this._dustMaterial);
    }
    this._dustPoints.frustumCulled = false;
    this._dustPoints.renderOrder = 3;
    this._dustPoints.name = 'BikeImpactVFX_DustShockwave';

    // ------------------------------------------------------------------
    // System 2: Wood Splinters, Pine-Needles & Rock Flint Sparks (pool of 80)
    // ------------------------------------------------------------------
    const nDeb = this._debrisPoolSize;
    this._debrisPos = new Float32Array(nDeb * 3);
    this._debrisVel = new Float32Array(nDeb * 3);
    this._debrisColor = new Float32Array(nDeb * 3);
    this._debrisSize = new Float32Array(nDeb);
    this._debrisStartSize = new Float32Array(nDeb);
    this._debrisAlpha = new Float32Array(nDeb);
    this._debrisRot = new Float32Array(nDeb);
    this._debrisRotSpeed = new Float32Array(nDeb);
    this._debrisKind = new Float32Array(nDeb);
    this._debrisAge = new Float32Array(nDeb);
    this._debrisLife = new Float32Array(nDeb);
    this._debrisFloorY = new Float32Array(nDeb);
    this._debrisActive = new Uint8Array(nDeb);
    this._debrisActiveCount = 0;

    this._debrisTexture = createDebrisTexture(THREE);
    if (isNodeRendererActive()) {
      const built = buildInstancedQuadGeometry(THREE, nDeb, {
        aPos: { array: this._debrisPos, itemSize: 3, dynamic: true },
        aColor: { array: this._debrisColor, itemSize: 3, dynamic: true },
        aSize: { array: this._debrisSize, itemSize: 1, dynamic: true },
        aAlpha: { array: this._debrisAlpha, itemSize: 1, dynamic: true },
        aRotation: { array: this._debrisRot, itemSize: 1, dynamic: true },
        aKind: { array: this._debrisKind, itemSize: 1, dynamic: true },
      });
      this._debrisGeometry = built.geometry;
      this._debrisPosAttr = built.attributes.aPos;
      this._debrisColorAttr = built.attributes.aColor;
      this._debrisSizeAttr = built.attributes.aSize;
      this._debrisAlphaAttr = built.attributes.aAlpha;
      this._debrisRotAttr = built.attributes.aRotation;
      this._debrisKindAttr = built.attributes.aKind;
      this._debrisMaterial = createDebrisAtlasTSL({
        debrisTexture: this._debrisTexture,
        pixelRatio: this._pixelRatio,
      });
      this._debrisPoints = new THREE.Mesh(this._debrisGeometry, this._debrisMaterial);
    } else {
      this._debrisGeometry = new THREE.BufferGeometry();
      this._debrisPosAttr = new THREE.BufferAttribute(this._debrisPos, 3);
      this._debrisColorAttr = new THREE.BufferAttribute(this._debrisColor, 3);
      this._debrisSizeAttr = new THREE.BufferAttribute(this._debrisSize, 1);
      this._debrisAlphaAttr = new THREE.BufferAttribute(this._debrisAlpha, 1);
      this._debrisRotAttr = new THREE.BufferAttribute(this._debrisRot, 1);
      this._debrisKindAttr = new THREE.BufferAttribute(this._debrisKind, 1);

      this._debrisGeometry.setAttribute('position', this._debrisPosAttr);
      this._debrisGeometry.setAttribute('aColor', this._debrisColorAttr);
      this._debrisGeometry.setAttribute('aSize', this._debrisSizeAttr);
      this._debrisGeometry.setAttribute('aAlpha', this._debrisAlphaAttr);
      this._debrisGeometry.setAttribute('aRotation', this._debrisRotAttr);
      this._debrisGeometry.setAttribute('aKind', this._debrisKindAttr);

      this._debrisMaterial = new THREE.ShaderMaterial({
        vertexShader: DEBRIS_VERTEX_SHADER,
        fragmentShader: DEBRIS_FRAGMENT_SHADER,
        uniforms: {
          uMap: { value: this._debrisTexture },
          uPixelRatio: { value: this._pixelRatio },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });

      this._debrisPoints = new THREE.Points(this._debrisGeometry, this._debrisMaterial);
    }
    this._debrisPoints.frustumCulled = false;
    this._debrisPoints.renderOrder = 2;
    this._debrisPoints.visible = false;
    this._debrisPoints.name = 'BikeImpactVFX_DebrisBurst';

    // ------------------------------------------------------------------
    // System 3: Instanced Tumbled 3D Rocky Dirt / Shale Granules (pool of 64)
    // ------------------------------------------------------------------
    this._clodPoolSize = options.clodPoolSize || CLOD_POOL_SIZE;
    const nClod = this._clodPoolSize;
    this._clodPos = new Float32Array(nClod * 3);
    this._clodVel = new Float32Array(nClod * 3);
    this._clodColor = new Float32Array(nClod * 3);
    this._clodAlpha = new Float32Array(nClod);
    this._clodSize = new Float32Array(nClod);
    this._clodRotX = new Float32Array(nClod);
    this._clodRotY = new Float32Array(nClod);
    this._clodRotZ = new Float32Array(nClod);
    this._clodSpinX = new Float32Array(nClod);
    this._clodSpinY = new Float32Array(nClod);
    this._clodSpinZ = new Float32Array(nClod);
    this._clodAge = new Float32Array(nClod);
    this._clodLife = new Float32Array(nClod);
    this._clodFloorY = new Float32Array(nClod);
    this._clodAspectX = new Float32Array(nClod);
    this._clodAspectY = new Float32Array(nClod);
    this._clodActive = new Uint8Array(nClod);
    this._clodActiveCount = 0;

    this._clodAspectX.fill(1.0);
    this._clodAspectY.fill(1.0);

    this._clodGeometry = createImpactGranuleGeometry(THREE);
    this._clodColorAttr = new THREE.InstancedBufferAttribute(this._clodColor, 3);
    this._clodAlphaAttr = new THREE.InstancedBufferAttribute(this._clodAlpha, 1);
    this._clodGeometry.setAttribute('aInstanceColor', this._clodColorAttr);
    this._clodGeometry.setAttribute('aInstanceAlpha', this._clodAlphaAttr);

    this._clodMaterial = (isNodeRendererActive() && createClodInstancedTSL({ sunColor, sunDir3: this._sunDir3, crisp: true })) || new THREE.ShaderMaterial({
      vertexShader: CLOD_INSTANCED_VERTEX_SHADER,
      fragmentShader: CLOD_INSTANCED_FRAGMENT_SHADER,
      uniforms: {
        uSunColor: { value: sunColor },
        uSunDir3: { value: this._sunDir3 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this._clodMesh = new THREE.InstancedMesh(this._clodGeometry, this._clodMaterial, nClod);
    this._clodMesh.frustumCulled = false;
    this._clodMesh.renderOrder = 2;
    this._clodMesh.visible = false;
    this._clodMesh.count = 0;
    this._clodMesh.name = 'BikeImpactVFX_ClodGranules';
    this._clodMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    this._clodMat4.makeScale(0, 0, 0);
    this._clodMat4.setPosition(0, -9999, 0);
    for (let i = 0; i < nClod; i++) {
      this._clodMesh.setMatrixAt(i, this._clodMat4);
    }
    this._clodMesh.instanceMatrix.needsUpdate = true;

    if (this.scene && typeof this.scene.add === 'function') {
      this.scene.add(this._dustPoints);
      this.scene.add(this._debrisPoints);
      this.scene.add(this._clodMesh);
    }
  }

  /**
   * Updates HiDPI pixel ratio uniform for both impact dust and debris particles.
   * @param {number} dpr - Renderer device pixel ratio (clamped to <= 2.0, fallback 1.0).
   */
  setPixelRatio(dpr) {
    const ratio =
      typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0
        ? Math.min(dpr, 2.0)
        : 1.0;
    this._pixelRatio = ratio;
    if (this._dustMaterial && this._dustMaterial.uniforms && this._dustMaterial.uniforms.uPixelRatio) {
      this._dustMaterial.uniforms.uPixelRatio.value = ratio;
    }
    if (this._debrisMaterial && this._debrisMaterial.uniforms && this._debrisMaterial.uniforms.uPixelRatio) {
      this._debrisMaterial.uniforms.uPixelRatio.value = ratio;
    }
  }

  /**
   * Synchronizes impact dust and clod lighting with the active atmosphere preset.
   * @param {number|string|THREE.Color} sunColor
   * @param {number|string|THREE.Color} fogColor
   * @param {{x:number,y:number,z:number}|Array<number>} [sunDir]
   */
  setAtmosphere(sunColor, fogColor, sunDir) {
    if (this._disposed) return;
    if (sunDir) {
      const sx = Array.isArray(sunDir) ? Number(sunDir[0]) : Number(sunDir.x);
      const sy = Array.isArray(sunDir) ? Number(sunDir[1]) : Number(sunDir.y);
      const sz = Array.isArray(sunDir) ? Number(sunDir[2]) : Number(sunDir.z);
      const len3 = Math.hypot(sx, sy, sz);
      if (Number.isFinite(len3) && len3 > 1e-4) {
        this._sunDir3.set(sx / len3, sy / len3, sz / len3);
        if (this._dustMaterial?.uniforms?.uSunDir3) {
          this._dustMaterial.uniforms.uSunDir3.value.copy(this._sunDir3);
        }
        if (this._clodMaterial?.uniforms?.uSunDir3) {
          this._clodMaterial.uniforms.uSunDir3.value.copy(this._sunDir3);
        }
      }
    }
    if (sunColor != null) {
      if (this._dustMaterial && this._dustMaterial.uniforms && this._dustMaterial.uniforms.uSunColor) {
        this._dustMaterial.uniforms.uSunColor.value.set(sunColor);
      }
      if (this._clodMaterial && this._clodMaterial.uniforms && this._clodMaterial.uniforms.uSunColor) {
        this._clodMaterial.uniforms.uSunColor.value.set(sunColor);
      }
    }
    if (fogColor != null) {
      if (this._dustMaterial && this._dustMaterial.uniforms && this._dustMaterial.uniforms.uFogColor) {
        this._dustMaterial.uniforms.uFogColor.value.set(fogColor);
      }
      if (this._clodMaterial && this._clodMaterial.uniforms && this._clodMaterial.uniforms.uFogColor) {
        this._clodMaterial.uniforms.uFogColor.value.set(fogColor);
      }
    }
  }

  /**
   * Public trigger for a landing dust shockwave + ballistic debris burst.
   * @param {{x:number,y:number,z:number}} worldPos
   * @param {number} [intensity=0.7] - Normalized impact intensity (0..1.5).
   * @param {'dirt'|'offtrack'|'wood'|'rock'} [surface='dirt']
   */
  triggerLanding(worldPos, intensity = 0.7, surface = 'dirt') {
    if (this._disposed) return;

    const px = worldPos && Number.isFinite(worldPos.x) ? worldPos.x : 0;
    const py = worldPos && Number.isFinite(worldPos.y) ? worldPos.y : 0;
    const pz = worldPos && Number.isFinite(worldPos.z) ? worldPos.z : 0;

    // Support both normalized intensity (0..1.5) and raw impactSpeed (> 1.8 m/s).
    const rawInt = Number.isFinite(intensity) ? intensity : 0.7;
    const normalizedInt = rawInt > 1.8 ? (0.55 + (rawInt - 1.8) * 0.22) : rawInt;
    const isHardLanding = rawInt > 4.5 || normalizedInt >= 1.15;
    const isBottomOut = normalizedInt > 1.2;
    const clampedInt = normalizedInt < 0.15 ? 0.15 : normalizedInt > 1.5 ? 1.5 : normalizedInt;
    const profile = getSurfaceProfile(surface);

    // 1. Two-tier dust shockwave inside existing pool (zero extra draw calls):
    //    Tier A: Fast ground-hugging radial shockwave ring hugging the slope
    //    Tier B: Billowing secondary plumes rising to catch golden-hour light
    const maxRing = Math.max(8, Math.floor(this._dustPoolSize * 0.48));
    const maxPlume = Math.max(4, Math.floor(this._dustPoolSize * 0.28));
    const ringCount = Math.min(maxRing, Math.round(18 + Math.min(clampedInt, 1.25) * 16 + (isBottomOut ? 10 : 0)));
    const plumeCount = Math.min(maxPlume, Math.round(10 + Math.min(clampedInt, 1.25) * 12 + (isBottomOut ? 5 : 0)));
    const totalDust = Math.min(this._dustPoolSize, ringCount + plumeCount);
    const speedScale = 0.92 + clampedInt * 0.42 + (isHardLanding ? 0.24 : 0.0) + (isBottomOut ? 0.28 : 0.0);
    const baseAngleOffset = this._rng() * Math.PI * 2;

    let minDust = this._dustPoolSize;
    let maxDust = -1;
    for (let i = 0; i < totalDust; i++) {
      const idx = this._dustCursor;
      this._dustCursor = (this._dustCursor + 1) % this._dustPoolSize;
      if (idx < minDust) minDust = idx;
      if (idx > maxDust) maxDust = idx;

      const isRing = i < ringCount;
      const angle = isRing
        ? (baseAngleOffset + (i / ringCount) * Math.PI * 2 + (this._rng() - 0.5) * 0.20)
        : (this._rng() * Math.PI * 2);

      // Ground-hugging shockwave shoots wide & low; secondary plumes billow upward
      const vHoriz = isRing
        ? (3.8 + this._rng() * 4.8) * speedScale
        : (1.0 + this._rng() * 2.5) * (0.80 + clampedInt * 0.38);
      const vUp = isRing
        ? (isBottomOut ? (0.14 + this._rng() * 0.28) : (0.18 + this._rng() * 0.40)) * (0.75 + clampedInt * 0.32)
        : (1.1 + this._rng() * 1.65) * (0.85 + clampedInt * 0.48);
      const spawnRad = isRing
        ? (0.26 + this._rng() * 0.36 + (isBottomOut ? 0.22 : 0.0))
        : (0.10 + this._rng() * 0.50);

      const i3 = idx * 3;
      this._dustPos[i3] = px + Math.cos(angle) * spawnRad;
      this._dustPos[i3 + 1] = py + (isRing ? (0.05 + this._rng() * 0.08) : (0.14 + this._rng() * 0.20));
      this._dustPos[i3 + 2] = pz + Math.sin(angle) * spawnRad;

      this._dustVel[i3] = Math.cos(angle) * vHoriz;
      this._dustVel[i3 + 1] = vUp;
      this._dustVel[i3 + 2] = Math.sin(angle) * vHoriz;

      const jitter = (this._rng() - 0.5) * 2.0;
      this._dustColor[i3] = Math.min(1, Math.max(0, profile.dustR + jitter * profile.dustVarR));
      this._dustColor[i3 + 1] = Math.min(1, Math.max(0, profile.dustG + jitter * profile.dustVarG));
      this._dustColor[i3 + 2] = Math.min(1, Math.max(0, profile.dustB + jitter * profile.dustVarB));

      if (isRing) {
        this._dustStartSize[idx] = 0.64 + this._rng() * 0.44 + clampedInt * 0.28 + (isBottomOut ? 0.18 : 0.0);
        this._dustEndSize[idx] = this._dustStartSize[idx] * (2.65 + this._rng() * 1.25 + (isBottomOut ? 0.45 : 0.0));
        this._dustBaseAlpha[idx] = Math.min(0.72, (0.30 + this._rng() * 0.20) * Math.min(1.0, 0.68 + clampedInt * 0.34) + (isBottomOut ? 0.08 : 0.0));
        this._dustLife[idx] = 0.62 + this._rng() * 0.48 + clampedInt * 0.16 + (isBottomOut ? 0.14 : 0.0);
        this._dustDrag[idx] = (isBottomOut ? 2.65 : 3.0) + this._rng() * 1.35;
      } else {
        this._dustStartSize[idx] = 0.72 + this._rng() * 0.54 + clampedInt * 0.32;
        this._dustEndSize[idx] = this._dustStartSize[idx] * (2.85 + this._rng() * 1.35);
        this._dustBaseAlpha[idx] = Math.min(0.76, (0.36 + this._rng() * 0.22) * Math.min(1.0, 0.70 + clampedInt * 0.34));
        this._dustLife[idx] = 0.88 + this._rng() * 0.66 + clampedInt * 0.22;
        this._dustDrag[idx] = 2.0 + this._rng() * 1.05;
      }
      this._dustSize[idx] = this._dustStartSize[idx];

      this._dustAlpha[idx] = 0.01;
      this._dustRot[idx] = this._rng() * Math.PI * 2;
      this._dustRotSpeed[idx] = (this._rng() - 0.5) * 1.95;
      let dFloorY = py - 0.05;
      if (this._getGroundHeight) {
        const h = this._getGroundHeight(this._dustPos[i3], this._dustPos[i3 + 2]);
        if (Number.isFinite(h)) dFloorY = h;
      }
      this._dustGroundY[idx] = dFloorY;
      this._dustGroundDist[idx] = this._dustPos[i3 + 1] - dFloorY;
      this._dustAge[idx] = 0;
      this._dustAgeT[idx] = 0;

      if (this._dustActive[idx] === 0) {
        this._dustActive[idx] = 1;
        this._dustActiveCount++;
      }
    }

    // 2. Directional dark earth-clod & pebble eruption from BOTH wheels (front + rear)
    //    scaled to landing intensity (heavier burst on hard landings > 4.5 m/s)
    const wheelDebris = Math.round((11 + Math.min(clampedInt, 1.35) * 16) * (isHardLanding ? 1.32 : 1.0));
    this._emitDebrisBurst(px, py + 0.08, pz + 0.62, wheelDebris, clampedInt, surface, 0, 0.72, 0.78);
    this._emitDebrisBurst(px, py + 0.08, pz - 0.62, wheelDebris, clampedInt, surface, 0, 0.72, -0.78);

    if (maxDust >= minDust) {
      markAttrDirtyRange(this._dustPosAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustColorAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustSizeAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAlphaAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustRotAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustGroundDistAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAgeTAttr, minDust, maxDust, 1);
    }
  }

  /**
   * Public trigger for a directional sideways spray of dirt clods + dust puffs
   * when landing a mid-air whip into the trail.
   * @param {{x:number,y:number,z:number}} worldPos
   * @param {number} [lateralDirX=1] - Lateral snap direction sign/magnitude in world X.
   * @param {number} [intensity=0.7] - Normalized whip-snap intensity (0..1.5).
   * @param {'dirt'|'offtrack'|'wood'|'rock'|'rock_garden'|'rockgarden'} [surface='dirt']
   */
  triggerWhipSnap(worldPos, lateralDirX = 1, intensity = 0.7, surface = 'dirt') {
    if (this._disposed) return;

    const rawInt = Number.isFinite(intensity) ? intensity : 0.7;
    if (rawInt <= 0.05) return;
    const clampedInt = rawInt < 0.2 ? 0.2 : rawInt > 1.5 ? 1.5 : rawInt;

    const px = worldPos && Number.isFinite(worldPos.x) ? worldPos.x : 0;
    const py = worldPos && Number.isFinite(worldPos.y) ? worldPos.y : 0;
    const pz = worldPos && Number.isFinite(worldPos.z) ? worldPos.z : 0;

    const sideSign = Number.isFinite(lateralDirX) && lateralDirX !== 0 ? (lateralDirX > 0 ? 1 : -1) : 1;
    const dirMag = Number.isFinite(lateralDirX) ? Math.min(1.4, Math.max(0.55, Math.abs(lateralDirX))) : 1.0;
    const profile = getSurfaceProfile(surface);

    // 1. Directional sideways dust puffs (capped safely inside pool, zero allocations)
    const maxPuffs = Math.max(6, Math.floor(this._dustPoolSize * 0.24));
    const puffCount = Math.min(maxPuffs, Math.round(10 + clampedInt * 12));
    let minDust = this._dustPoolSize;
    let maxDust = -1;

    for (let i = 0; i < puffCount; i++) {
      const idx = this._dustCursor;
      this._dustCursor = (this._dustCursor + 1) % this._dustPoolSize;
      if (idx < minDust) minDust = idx;
      if (idx > maxDust) maxDust = idx;

      const i3 = idx * 3;
      const spreadZ = (this._rng() - 0.5) * 0.55;
      this._dustPos[i3] = px + sideSign * (0.08 + this._rng() * 0.28);
      this._dustPos[i3 + 1] = py + 0.06 + this._rng() * 0.14;
      this._dustPos[i3 + 2] = pz - 0.52 + spreadZ;

      const speedSide = (3.4 + this._rng() * 4.8) * (0.75 + clampedInt * 0.52) * dirMag;
      this._dustVel[i3] = sideSign * speedSide;
      this._dustVel[i3 + 1] = (0.32 + this._rng() * 0.95) * (0.75 + clampedInt * 0.35);
      this._dustVel[i3 + 2] = -(0.8 + this._rng() * 2.2) * (0.7 + clampedInt * 0.3) + (this._rng() - 0.5) * 1.4;

      const jitter = (this._rng() - 0.5) * 2.0;
      this._dustColor[i3] = Math.min(1, Math.max(0, profile.dustR + jitter * profile.dustVarR));
      this._dustColor[i3 + 1] = Math.min(1, Math.max(0, profile.dustG + jitter * profile.dustVarG));
      this._dustColor[i3 + 2] = Math.min(1, Math.max(0, profile.dustB + jitter * profile.dustVarB));

      this._dustStartSize[idx] = 0.42 + this._rng() * 0.34 + clampedInt * 0.20;
      this._dustEndSize[idx] = this._dustStartSize[idx] * (2.6 + this._rng() * 1.15);
      this._dustBaseAlpha[idx] = Math.min(0.68, (0.28 + this._rng() * 0.18) * (0.68 + clampedInt * 0.30));
      this._dustLife[idx] = 0.52 + this._rng() * 0.40 + clampedInt * 0.12;
      this._dustDrag[idx] = 2.6 + this._rng() * 1.2;
      this._dustSize[idx] = this._dustStartSize[idx];

      this._dustAlpha[idx] = 0.01;
      this._dustRot[idx] = this._rng() * Math.PI * 2;
      this._dustRotSpeed[idx] = sideSign * (1.2 + this._rng() * 1.8);
      let dFloorY = py - 0.05;
      if (this._getGroundHeight) {
        const h = this._getGroundHeight(this._dustPos[i3], this._dustPos[i3 + 2]);
        if (Number.isFinite(h)) dFloorY = h;
      }
      this._dustGroundY[idx] = dFloorY;
      this._dustGroundDist[idx] = this._dustPos[i3 + 1] - dFloorY;
      this._dustAge[idx] = 0;
      this._dustAgeT[idx] = 0;

      if (this._dustActive[idx] === 0) {
        this._dustActive[idx] = 1;
        this._dustActiveCount++;
      }
    }

    if (maxDust >= minDust) {
      markAttrDirtyRange(this._dustPosAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustColorAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustSizeAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAlphaAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustRotAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustGroundDistAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAgeTAttr, minDust, maxDust, 1);
    }

    // 2. Sideways spray of dirt clods & debris off the snapping rear tire
    const clodBurst = Math.min(28, Math.round(10 + clampedInt * 14));
    this._emitDebrisBurst(
      px,
      py + 0.08,
      pz - 0.56,
      clodBurst,
      clampedInt,
      surface,
      sideSign * (4.0 + clampedInt * 3.8) * dirMag,
      0.95 + clampedInt * 0.55,
      -1.5
    );
  }

  /**
   * Alias for triggerLanding to support callers using triggerLandingBurst.
   * @param {{x:number,y:number,z:number}} worldPos
   * @param {number} [intensity=0.7]
   * @param {'dirt'|'offtrack'|'wood'|'rock'|'rock_garden'|'rockgarden'} [surface='dirt']
   */
  triggerLandingBurst(worldPos, intensity, surface) {
    return this.triggerLanding(worldPos, intensity, surface);
  }

  /**
   * Public trigger for a tactile hard-braking / skid burst:
   * radial golden-backlit dust puff + dark flying earth clods & pebbles
   * kicked rearward from the locked tire(s). Zero allocations.
   * @param {{x:number,y:number,z:number}} worldPos
   * @param {number} [intensity=0.6] - Normalized braking/skid intensity (0..1.4).
   * @param {'dirt'|'offtrack'|'wood'|'rock'|'rock_garden'|'rockgarden'} [surface='dirt']
   * @param {number} [headingYaw=0] - Bike world yaw angle in radians (+Z forward).
   */
  triggerBrakeBurst(worldPos, intensity = 0.6, surface = 'dirt', headingYaw = 0) {
    if (this._disposed) return;

    const rawInt = Number.isFinite(intensity) ? intensity : 0.6;
    if (rawInt <= 0.1) return;
    const clampedInt = rawInt < 0.2 ? 0.2 : rawInt > 1.4 ? 1.4 : rawInt;

    const px = worldPos && Number.isFinite(worldPos.x) ? worldPos.x : 0;
    const py = worldPos && Number.isFinite(worldPos.y) ? worldPos.y : 0;
    const pz = worldPos && Number.isFinite(worldPos.z) ? worldPos.z : 0;
    const yaw = Number.isFinite(headingYaw) ? headingYaw : 0;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const rearX = px - fwdX * 0.62;
    const rearZ = pz - fwdZ * 0.62;
    const profile = getSurfaceProfile(surface);

    // 1. Punchy radial golden-backlit dust puff around the skidding rear tire
    const maxPuffs = Math.max(4, Math.floor(this._dustPoolSize * 0.12));
    const puffCount = Math.min(maxPuffs, Math.round(5 + clampedInt * 7));
    let minDust = this._dustPoolSize;
    let maxDust = -1;

    for (let i = 0; i < puffCount; i++) {
      const idx = this._dustCursor;
      this._dustCursor = (this._dustCursor + 1) % this._dustPoolSize;
      if (idx < minDust) minDust = idx;
      if (idx > maxDust) maxDust = idx;

      const spreadAngle = (this._rng() - 0.5) * Math.PI * 1.15;
      const ca = Math.cos(spreadAngle);
      const sa = Math.sin(spreadAngle);
      const dirX = -fwdX * ca + fwdZ * sa;
      const dirZ = -fwdZ * ca - fwdX * sa;
      const speedH = (2.2 + this._rng() * 3.6) * (0.72 + clampedInt * 0.48);

      const i3 = idx * 3;
      this._dustPos[i3] = rearX + (this._rng() - 0.5) * 0.28;
      this._dustPos[i3 + 1] = py + 0.06 + this._rng() * 0.12;
      this._dustPos[i3 + 2] = rearZ + (this._rng() - 0.5) * 0.28;

      this._dustVel[i3] = dirX * speedH;
      this._dustVel[i3 + 1] = (0.35 + this._rng() * 0.95) * (0.75 + clampedInt * 0.40);
      this._dustVel[i3 + 2] = dirZ * speedH;

      // Slightly warmer golden tint for backlit skid puffs
      const jitter = (this._rng() - 0.5) * 2.0;
      this._dustColor[i3] = Math.min(1, Math.max(0, profile.dustR * 1.04 + jitter * profile.dustVarR));
      this._dustColor[i3 + 1] = Math.min(1, Math.max(0, profile.dustG * 1.02 + jitter * profile.dustVarG));
      this._dustColor[i3 + 2] = Math.min(1, Math.max(0, profile.dustB * 0.96 + jitter * profile.dustVarB));

      this._dustStartSize[idx] = 0.46 + this._rng() * 0.30 + clampedInt * 0.20;
      this._dustEndSize[idx] = this._dustStartSize[idx] * (2.40 + this._rng() * 1.05);
      this._dustBaseAlpha[idx] = Math.min(0.64, (0.26 + this._rng() * 0.16) * (0.66 + clampedInt * 0.34));
      this._dustLife[idx] = 0.44 + this._rng() * 0.34 + clampedInt * 0.10;
      this._dustDrag[idx] = 2.8 + this._rng() * 1.2;
      this._dustSize[idx] = this._dustStartSize[idx];

      this._dustAlpha[idx] = 0.01;
      this._dustRot[idx] = this._rng() * Math.PI * 2;
      this._dustRotSpeed[idx] = (this._rng() - 0.5) * 2.1;
      let dFloorY = py - 0.05;
      if (this._getGroundHeight) {
        const h = this._getGroundHeight(this._dustPos[i3], this._dustPos[i3 + 2]);
        if (Number.isFinite(h)) dFloorY = h;
      }
      this._dustGroundY[idx] = dFloorY;
      this._dustGroundDist[idx] = this._dustPos[i3 + 1] - dFloorY;
      this._dustAge[idx] = 0;
      this._dustAgeT[idx] = 0;

      if (this._dustActive[idx] === 0) {
        this._dustActive[idx] = 1;
        this._dustActiveCount++;
      }
    }

    if (maxDust >= minDust) {
      markAttrDirtyRange(this._dustPosAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustColorAttr, minDust, maxDust, 3);
      markAttrDirtyRange(this._dustSizeAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAlphaAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustRotAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustGroundDistAttr, minDust, maxDust, 1);
      markAttrDirtyRange(this._dustAgeTAttr, minDust, maxDust, 1);
    }

    // 2. Crisp dark flying earth clods & pebbles kicked rearward off the skidding tire
    const clodCount = Math.min(18, Math.round(5 + clampedInt * 8));
    this._emitDebrisBurst(
      rearX,
      py + 0.07,
      rearZ,
      clodCount,
      clampedInt,
      surface,
      -fwdX * (2.6 + clampedInt * 2.8),
      0.85 + clampedInt * 0.55,
      -fwdZ * (2.6 + clampedInt * 2.8)
    );
  }

  /**
   * Internal zero-allocation debris emitter shared by landings, hits, and rock chatter.
   * Routes earth clods/shale chips (kind===0) to the instanced 3D granule mesh.
   */
  _emitDebrisBurst(px, py, pz, count, intensity, surface, biasVx, biasVy, biasVz) {
    const profile = getSurfaceProfile(surface);
    const isRock = surface === 'rock' || surface === 'rock_garden' || surface === 'rockgarden';
    const w0 = profile.debrisWeights[0];
    const w1 = w0 + profile.debrisWeights[1];
    const w2 = w1 + profile.debrisWeights[2];
    let minDebris = this._debrisPoolSize;
    let maxDebris = -1;
    let minClod = this._clodPoolSize;
    let maxClod = -1;

    for (let i = 0; i < count; i++) {
      const angle = this._rng() * Math.PI * 2;
      const speedH = (1.6 + this._rng() * 4.0) * (0.65 + intensity * 0.50);
      const speedV = (1.5 + this._rng() * 2.5) * (0.65 + intensity * 0.42);

      // Pick kind: 0 earth clod/gravel (3D instanced), 1 splinter, 2 pine needle, 3 flint spark (rock only)
      const rKind = this._rng();
      let kind = 0;
      if (rKind < w0) kind = 0;
      else if (rKind < w1) kind = 1;
      else if (rKind < w2) kind = 2;
      else kind = isRock ? 3 : 0;

      if (kind === 0 && this._clodMesh) {
        const cIdx = this._clodCursor;
        this._clodCursor = (this._clodCursor + 1) % this._clodPoolSize;
        if (cIdx < minClod) minClod = cIdx;
        if (cIdx > maxClod) maxClod = cIdx;
        const c3 = cIdx * 3;
        const sx = px + (this._rng() - 0.5) * 0.45;
        const sy = py + this._rng() * 0.14;
        const sz = pz + (this._rng() - 0.5) * 0.45;

        this._clodPos[c3] = sx;
        this._clodPos[c3 + 1] = sy;
        this._clodPos[c3 + 2] = sz;
        this._clodVel[c3] = Math.cos(angle) * speedH + biasVx;
        this._clodVel[c3 + 1] = speedV + biasVy;
        this._clodVel[c3 + 2] = Math.sin(angle) * speedH + biasVz;

        const isChunk = this._rng() < 0.36;
        const isPaleGravel =
          (profile.key === 'dirt' || profile.key === 'offtrack')
            ? this._rng() < 0.32
            : profile.key === 'rock'
              ? this._rng() < 0.44
              : false;

        if (isPaleGravel) {
          // v53.2: Warm earthy gravel chip (no near-white dead-pixel flashes)
          const gravelTone = 0.34 + this._rng() * 0.16;
          this._clodColor[c3] = Math.min(1, gravelTone * 1.06);
          this._clodColor[c3 + 1] = Math.min(1, gravelTone * 0.90);
          this._clodColor[c3 + 2] = Math.min(1, gravelTone * 0.72);
        } else {
          // Rich dark earth clods / slate shale
          const tone = profile.key === 'dirt' || profile.key === 'offtrack'
            ? (0.36 + this._rng() * 0.32)
            : (0.58 + this._rng() * 0.32);
          this._clodColor[c3] = Math.min(1, profile.chipR * tone);
          this._clodColor[c3 + 1] = Math.min(1, profile.chipG * tone);
          this._clodColor[c3 + 2] = Math.min(1, profile.chipB * tone);
        }

        if (profile.key === 'wood') {
          this._clodSize[cIdx] = 0.018 + this._rng() * 0.022;
          this._clodAspectX[cIdx] = 0.55 + this._rng() * 0.28;
          this._clodAspectY[cIdx] = 1.40 + this._rng() * 0.50;
        } else if (isPaleGravel) {
          // Crisp angular flat-ish alpine gravel chips
          this._clodSize[cIdx] = 0.019 + this._rng() * 0.018;
          this._clodAspectX[cIdx] = 0.68 + this._rng() * 0.38;
          this._clodAspectY[cIdx] = 0.62 + this._rng() * 0.36;
        } else if (profile.key === 'rock') {
          this._clodSize[cIdx] = isChunk ? (0.034 + this._rng() * 0.022) : (0.019 + this._rng() * 0.015);
          this._clodAspectX[cIdx] = 0.76 + this._rng() * 0.34;
          this._clodAspectY[cIdx] = 0.84 + this._rng() * 0.34;
        } else {
          this._clodSize[cIdx] = isChunk ? (0.038 + this._rng() * 0.026) : (0.022 + this._rng() * 0.018);
          this._clodAspectX[cIdx] = 0.84 + this._rng() * 0.34;
          this._clodAspectY[cIdx] = 0.82 + this._rng() * 0.34;
        }
        this._clodAlpha[cIdx] = 0.98;
        this._clodRotX[cIdx] = this._rng() * Math.PI * 2;
        this._clodRotY[cIdx] = this._rng() * Math.PI * 2;
        this._clodRotZ[cIdx] = this._rng() * Math.PI * 2;
        this._clodSpinX[cIdx] = (this._rng() - 0.5) * 18.0;
        this._clodSpinY[cIdx] = (this._rng() - 0.5) * 18.0;
        this._clodSpinZ[cIdx] = (this._rng() - 0.5) * 18.0;
        this._clodAge[cIdx] = 0;
        this._clodLife[cIdx] = 0.26 + this._rng() * 0.26;

        let floorY = py - 0.08;
        if (this._getGroundHeight) {
          const h = this._getGroundHeight(sx, sz);
          if (Number.isFinite(h)) floorY = h;
        }
        this._clodFloorY[cIdx] = floorY;

        if (this._clodActive[cIdx] === 0) {
          this._clodActive[cIdx] = 1;
          this._clodActiveCount++;
        }
        continue;
      }

      const idx = this._debrisCursor;
      this._debrisCursor = (this._debrisCursor + 1) % this._debrisPoolSize;
      if (idx < minDebris) minDebris = idx;
      if (idx > maxDebris) maxDebris = idx;
      const i3 = idx * 3;
      this._debrisPos[i3] = px + (this._rng() - 0.5) * 0.45;
      this._debrisPos[i3 + 1] = py + this._rng() * 0.14;
      this._debrisPos[i3 + 2] = pz + (this._rng() - 0.5) * 0.45;

      this._debrisVel[i3] = Math.cos(angle) * speedH + biasVx;
      this._debrisVel[i3 + 1] = speedV + biasVy;
      this._debrisVel[i3 + 2] = Math.sin(angle) * speedH + biasVz;

      this._debrisKind[idx] = kind;

      if (kind === 2) {
        // Pine needle: compact muted forest olive or dry pine-brown needle
        if (this._rng() < 0.65) {
          this._debrisColor[i3] = 0.26 + this._rng() * 0.08;
          this._debrisColor[i3 + 1] = 0.36 + this._rng() * 0.10;
          this._debrisColor[i3 + 2] = 0.18 + this._rng() * 0.05;
        } else {
          this._debrisColor[i3] = 0.44 + this._rng() * 0.10;
          this._debrisColor[i3 + 1] = 0.32 + this._rng() * 0.07;
          this._debrisColor[i3 + 2] = 0.19 + this._rng() * 0.05;
        }
        this._debrisStartSize[idx] = 0.075 + this._rng() * 0.055;
        this._debrisLife[idx] = 0.26 + this._rng() * 0.22;
      } else if (kind === 1) {
        // Wood splinter: compact sunlit cedar chip
        this._debrisColor[i3] = 0.58 + this._rng() * 0.12;
        this._debrisColor[i3 + 1] = 0.42 + this._rng() * 0.10;
        this._debrisColor[i3 + 2] = 0.25 + this._rng() * 0.08;
        this._debrisStartSize[idx] = 0.08 + this._rng() * 0.06;
        this._debrisLife[idx] = 0.24 + this._rng() * 0.22;
      } else {
        // Subtle crisp flint spark (rock hits only)
        this._debrisColor[i3] = 0.94 + this._rng() * 0.06;
        this._debrisColor[i3 + 1] = 0.86 + this._rng() * 0.08;
        this._debrisColor[i3 + 2] = 0.72 + this._rng() * 0.12;
        this._debrisStartSize[idx] = 0.07 + this._rng() * 0.05;
        this._debrisLife[idx] = 0.14 + this._rng() * 0.14;
      }

      this._debrisSize[idx] = this._debrisStartSize[idx];
      this._debrisAlpha[idx] = kind === 3 ? 0.80 : (kind === 2 ? 0.76 : 0.84);
      this._debrisRot[idx] = this._rng() * Math.PI * 2;
      this._debrisRotSpeed[idx] = (this._rng() < 0.5 ? -1 : 1) * (5.0 + this._rng() * 11.0);
      this._debrisAge[idx] = 0;
      let floorY = py - 0.08;
      if (this._getGroundHeight) {
        const h = this._getGroundHeight(this._debrisPos[i3], this._debrisPos[i3 + 2]);
        if (Number.isFinite(h)) floorY = h;
      }
      this._debrisFloorY[idx] = floorY;

      if (this._debrisActive[idx] === 0) {
        this._debrisActive[idx] = 1;
        this._debrisActiveCount++;
      }
    }

    if (maxDebris >= minDebris) {
      markAttrDirtyRange(this._debrisPosAttr, minDebris, maxDebris, 3);
      markAttrDirtyRange(this._debrisColorAttr, minDebris, maxDebris, 3);
      markAttrDirtyRange(this._debrisSizeAttr, minDebris, maxDebris, 1);
      markAttrDirtyRange(this._debrisAlphaAttr, minDebris, maxDebris, 1);
      markAttrDirtyRange(this._debrisRotAttr, minDebris, maxDebris, 1);
      markAttrDirtyRange(this._debrisKindAttr, minDebris, maxDebris, 1);
    }
    if (maxClod >= minClod) {
      markAttrDirtyRange(this._clodColorAttr, minClod, maxClod, 3);
      markAttrDirtyRange(this._clodAlphaAttr, minClod, maxClod, 1);
    }
  }

  /**
   * Resolves current world position from bikeRig or state with zero allocations.
   */
  _resolvePosition(state, bikeRig) {
    const out = this._tmpPos;
    if (bikeRig) {
      if (typeof bikeRig.getWorldPosition === 'function' && this.THREE && this.THREE.Vector3) {
        bikeRig.getWorldPosition(out);
        return out;
      }
      if (bikeRig.position) {
        out.x = bikeRig.position.x || 0;
        out.y = bikeRig.position.y || 0;
        out.z = bikeRig.position.z || 0;
        return out;
      }
    }
    if (state && state.position) {
      out.x = state.position.x || 0;
      out.y = state.position.y || 0;
      out.z = state.position.z || 0;
      return out;
    }
    if (state && (Number.isFinite(state.x) || Number.isFinite(state.y) || Number.isFinite(state.z))) {
      out.x = Number.isFinite(state.x) ? state.x : 0;
      out.y = Number.isFinite(state.y) ? state.y : 0;
      out.z = Number.isFinite(state.z) ? state.z : 0;
      return out;
    }
    out.x = 0;
    out.y = 0;
    out.z = 0;
    return out;
  }

  /**
   * Per-frame update. Strictly null-safe and zero per-frame allocations.
   * @param {number} dt - Delta time in seconds.
   * @param {object} [state] - Telemetry/physics state.
   * @param {object} [bikeRig] - Optional THREE.Object3D for bike world position.
   */
  update(dt, state, bikeRig) {
    if (this._disposed) return;

    const safeDt = Number.isFinite(dt) && dt > 0 ? (dt > 0.05 ? 0.05 : dt) : 0;
    if (safeDt === 0) return;

    if (this._dustMaterial?.uniforms?.uTime) {
      this._dustMaterial.uniforms.uTime.value += safeDt;
    }

    if (this._hitCooldown > 0) this._hitCooldown -= safeDt;
    if (this._chatterCooldown > 0) this._chatterCooldown -= safeDt;
    if (this._brakeBurstCooldown > 0) this._brakeBurstCooldown -= safeDt;

    if (state) {
      const isGrounded = state.isGrounded !== undefined ? Boolean(state.isGrounded) : this._wasGrounded;
      const surface = state.surface || 'dirt';
      const speed = Number.isFinite(state.speed) ? state.speed : 0;
      const hitImpact = Number.isFinite(state.hitImpact) ? state.hitImpact : 0;
      const pos = this._resolvePosition(state, bikeRig);

      if (!isGrounded) {
        this._airtime += safeDt;
      } else if (!this._wasGrounded) {
        // Transition: !isGrounded -> isGrounded
        if (this._airtime > AIRTIME_TRIGGER_THRESHOLD) {
          const vy =
            Number.isFinite(state.verticalSpeed)
              ? Math.abs(state.verticalSpeed)
              : Number.isFinite(state.vy)
                ? Math.abs(state.vy)
                : state.velocity && Number.isFinite(state.velocity.y)
                  ? Math.abs(state.velocity.y)
                  : this._airtime * 5.0;

          const hardBoost = vy > 4.5 ? Math.min(0.45, (vy - 4.5) * 0.09) : 0.0;
          const intensity = Math.min(1.5, Math.max(0.35, this._airtime * 0.95 + vy * 0.08 + hardBoost));
          this.triggerLanding(pos, intensity, surface);

          const whipSnap = Number.isFinite(state.whipSnapIntensity) ? state.whipSnapIntensity : 0;
          if (whipSnap > 0.25) {
            const whipDir = Number.isFinite(state.whipDirX)
              ? state.whipDirX
              : (Number.isFinite(state.whipAngle) && state.whipAngle !== 0 ? (state.whipAngle > 0 ? 1 : -1) : 1);
            this.triggerWhipSnap(pos, whipDir, whipSnap, surface);
          }
        }
        this._airtime = 0;
      }

      // Heavy bottom-out casing impact burst under both wheels
      const casingSeq = Number.isFinite(state.casingEventSeq) ? state.casingEventSeq : this._lastCasingEventSeq;
      if (casingSeq !== this._lastCasingEventSeq) {
        this._lastCasingEventSeq = casingSeq;
        const casingIntensity = Number.isFinite(state.casingIntensity) ? state.casingIntensity : 0;
        if (casingIntensity > 0.35) {
          const clampedCase = Math.min(1.5, Math.max(1.22, 1.05 + casingIntensity * 0.50));
          this.triggerLanding(pos, clampedCase, surface);
          const extraClods = Math.round(14 + Math.min(casingIntensity, 1.0) * 16);
          this._emitDebrisBurst(pos.x, pos.y + 0.08, pos.z + 0.62, extraClods, clampedCase, surface, 0, 0.72, 0.85);
          this._emitDebrisBurst(pos.x, pos.y + 0.08, pos.z - 0.62, extraClods, clampedCase, surface, 0, 0.72, -0.85);
        }
      }

      // Glancing tree / boulder hit impact
      if (hitImpact > HIT_IMPACT_THRESHOLD && this._hitCooldown <= 0) {
        const hitInt = Math.min(1.3, 0.35 + hitImpact * 0.85);
        this.triggerLanding(pos, hitInt, surface);
        this._hitCooldown = 0.14;
      }

      // Rock-garden chatter at high speed
      if (
        isGrounded &&
        surface === 'rock' &&
        speed > ROCK_CHATTER_SPEED_THRESHOLD &&
        this._chatterCooldown <= 0
      ) {
        const chatterInt = Math.min(0.75, (speed - ROCK_CHATTER_SPEED_THRESHOLD) * 0.06 + 0.25);
        // Kick chips slightly backward relative to +Z forward bike
        this._emitDebrisBurst(
          pos.x + (this._rng() - 0.5) * 0.24,
          pos.y + 0.05,
          pos.z - 0.35,
          3,
          chatterInt,
          'rock',
          0,
          0.4,
          -Math.min(4.0, speed * 0.22)
        );
        this._chatterCooldown = 0.08 + this._rng() * 0.05;
      }

      // Hard-braking / skid golden-backlit dust puff + dark earth clods & pebbles
      if (isGrounded && speed > 4.2 && this._brakeBurstCooldown <= 0) {
        const brakeVal = Math.max(
          Number.isFinite(state.brake) ? state.brake : 0,
          Number.isFinite(state.brakeRear) ? state.brakeRear : 0,
          (Number.isFinite(state.brakeFront) ? state.brakeFront : 0) * 0.72
        );
        const slipMag = Number.isFinite(state.rearSlipAngle) ? Math.abs(state.rearSlipAngle) : 0;
        const roostMag = Number.isFinite(state.roostIntensity) ? state.roostIntensity : 0;
        const isHardBrake = brakeVal > 0.45 || Boolean(state.isSkidding) || Boolean(state.isDrifting) || slipMag > 0.24;
        if (isHardBrake) {
          const speedFactor = Math.min(1.0, (speed - 3.5) / 14.0);
          const rawBurst = Math.max(brakeVal, slipMag * 1.65, roostMag * 0.9, state.isSkidding ? 0.75 : 0);
          const burstInt = Math.min(1.35, Math.max(0.28, rawBurst * (0.65 + speedFactor * 0.65)));
          const yaw = Number.isFinite(state.yaw) ? state.yaw : 0;
          this.triggerBrakeBurst(pos, burstInt, surface, yaw);
          this._brakeBurstCooldown = 0.068 + this._rng() * 0.044;
        }
      }

      this._wasGrounded = isGrounded;
    }

    // ------------------------------------------------------------------
    // Simulate Dust Shockwave Pool
    // ------------------------------------------------------------------
    if (this._dustActiveCount > 0) {
      this._frameCounter = (this._frameCounter + 1) | 0;
      const frame = this._frameCounter;
      const nDust = this._dustPoolSize;
      let minDirty = nDust;
      let maxDirty = -1;
      for (let i = 0; i < nDust; i++) {
        if (this._dustActive[i] === 0) continue;
        if (i < minDirty) minDirty = i;
        if (i > maxDirty) maxDirty = i;

        const age = this._dustAge[i] + safeDt;
        const life = this._dustLife[i];

        if (age >= life) {
          this._dustActive[i] = 0;
          this._dustActiveCount--;
          this._dustAlpha[i] = 0;
          this._dustSize[i] = 0;
          this._dustAgeT[i] = 1.0;
          continue;
        }

        this._dustAge[i] = age;
        const t = age / life;
        this._dustAgeT[i] = t;
        const i3 = i * 3;

        // Smooth air drag on horizontal velocity, lighter drag vertically
        const dragFactor = Math.exp(-this._dustDrag[i] * safeDt);
        this._dustVel[i3] *= dragFactor;
        this._dustVel[i3 + 2] *= dragFactor;
        this._dustVel[i3 + 1] *= Math.exp(-1.5 * safeDt);

        const dpx = this._dustPos[i3] + this._dustVel[i3] * safeDt;
        const dpy = this._dustPos[i3 + 1] + this._dustVel[i3 + 1] * safeDt;
        const dpz = this._dustPos[i3 + 2] + this._dustVel[i3 + 2] * safeDt;
        this._dustPos[i3] = dpx;
        this._dustPos[i3 + 1] = dpy;
        this._dustPos[i3 + 2] = dpz;

        let dFloorY = this._dustGroundY[i];
        if (this._getGroundHeight && ((frame + i) & 3) === 0) {
          const h = this._getGroundHeight(dpx, dpz);
          if (Number.isFinite(h)) {
            dFloorY = h;
            this._dustGroundY[i] = h;
          }
        }
        this._dustGroundDist[i] = dpy - dFloorY;

        // Ease-out puff expansion
        const grow = 1.0 - (1.0 - t) * (1.0 - t);
        this._dustSize[i] = this._dustStartSize[i] + (this._dustEndSize[i] - this._dustStartSize[i]) * grow;

        // Fast fade-in (0..0.08), organic wispy dissipation (0.08..1.0)
        let alphaCurve = 1.0;
        if (t < 0.08) {
          alphaCurve = t / 0.08;
        } else {
          const outT = (t - 0.08) / 0.92;
          alphaCurve = (1.0 - outT) * (1.0 - outT * 0.55);
        }
        this._dustAlpha[i] = this._dustBaseAlpha[i] * alphaCurve;
        this._dustRot[i] += this._dustRotSpeed[i] * safeDt;
      }

      if (maxDirty >= minDirty) {
        markAttrDirtyRange(this._dustPosAttr, minDirty, maxDirty, 3);
        markAttrDirtyRange(this._dustSizeAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._dustAlphaAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._dustRotAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._dustGroundDistAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._dustAgeTAttr, minDirty, maxDirty, 1);
      }
    }

    // ------------------------------------------------------------------
    // Simulate Ballistic Debris Pool (splinters, pine needles, flint sparks)
    // ------------------------------------------------------------------
    if (this._debrisActiveCount > 0) {
      const nDeb = this._debrisPoolSize;
      let minDirty = nDeb;
      let maxDirty = -1;
      for (let i = 0; i < nDeb; i++) {
        if (this._debrisActive[i] === 0) continue;
        if (i < minDirty) minDirty = i;
        if (i > maxDirty) maxDirty = i;

        const age = this._debrisAge[i] + safeDt;
        const life = this._debrisLife[i];

        if (age >= life) {
          this._debrisActive[i] = 0;
          this._debrisActiveCount--;
          this._debrisAlpha[i] = 0;
          this._debrisSize[i] = 0;
          continue;
        }

        this._debrisAge[i] = age;
        const t = age / life;
        const i3 = i * 3;

        this._debrisVel[i3 + 1] += DEBRIS_GRAVITY * safeDt;
        this._debrisPos[i3] += this._debrisVel[i3] * safeDt;
        this._debrisPos[i3 + 1] += this._debrisVel[i3 + 1] * safeDt;
        this._debrisPos[i3 + 2] += this._debrisVel[i3 + 2] * safeDt;

        // Ground bounce using live terrain height when near floor so chips track downhill drops
        const px = this._debrisPos[i3];
        const py = this._debrisPos[i3 + 1];
        const pz = this._debrisPos[i3 + 2];
        let floorY = this._debrisFloorY[i];
        if (this._getGroundHeight && py <= floorY + 0.65) {
          const h = this._getGroundHeight(px, pz);
          if (Number.isFinite(h)) {
            floorY = h;
            this._debrisFloorY[i] = h;
          }
        }
        if (this._debrisPos[i3 + 1] < floorY && this._debrisVel[i3 + 1] < 0) {
          this._debrisPos[i3 + 1] = floorY;
          this._debrisVel[i3 + 1] *= -0.26;
          this._debrisVel[i3] *= 0.56;
          this._debrisVel[i3 + 2] *= 0.56;
          this._debrisRotSpeed[i] *= 0.65;
        }

        this._debrisRot[i] += this._debrisRotSpeed[i] * safeDt;

        // Smooth scale & alpha fade over final 38% of lifetime
        const fade = t < 0.62 ? 1.0 : Math.max(0.0, 1.0 - (t - 0.62) / 0.38);
        this._debrisSize[i] = this._debrisStartSize[i] * (0.35 + 0.65 * fade);
        this._debrisAlpha[i] = fade;
      }

      if (maxDirty >= minDirty) {
        markAttrDirtyRange(this._debrisPosAttr, minDirty, maxDirty, 3);
        markAttrDirtyRange(this._debrisSizeAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._debrisAlphaAttr, minDirty, maxDirty, 1);
        markAttrDirtyRange(this._debrisRotAttr, minDirty, maxDirty, 1);
      }
    }

    // ------------------------------------------------------------------
    // Simulate Instanced Tumbled 3D Rocky Dirt / Shale Granules
    // ------------------------------------------------------------------
    if (this._clodActiveCount > 0 && this._clodMesh) {
      const nClod = this._clodPoolSize;
      let minDirty = nClod;
      let maxDirty = -1;
      const drag = Math.exp(-0.85 * safeDt);
      const mat4 = this._clodMat4;
      const posVec = this._clodPosVec;
      const velVec = this._clodVelVec;
      const scaleVec = this._clodScaleVec;
      const tumbleQuat = this._clodTumbleQuat;
      const stretchQuat = this._clodStretchQuat;
      const finalQuat = this._clodFinalQuat;
      const axisY = this._clodAxisY;
      const euler = this._clodEuler;

      for (let i = 0; i < nClod; i++) {
        if (this._clodActive[i] === 0) continue;
        if (i < minDirty) minDirty = i;
        if (i > maxDirty) maxDirty = i;

        const age = this._clodAge[i] + safeDt;
        const life = this._clodLife[i];
        if (age >= life) {
          this._clodActive[i] = 0;
          this._clodActiveCount--;
          this._clodAlpha[i] = 0;
          mat4.makeScale(0, 0, 0);
          mat4.setPosition(0, -9999, 0);
          this._clodMesh.setMatrixAt(i, mat4);
          continue;
        }

        this._clodAge[i] = age;
        const t = age / life;
        const i3 = i * 3;

        let vx = this._clodVel[i3] * drag;
        let vy = this._clodVel[i3 + 1] + DEBRIS_GRAVITY * safeDt;
        let vz = this._clodVel[i3 + 2] * drag;

        let px = this._clodPos[i3] + vx * safeDt;
        let py = this._clodPos[i3 + 1] + vy * safeDt;
        let pz = this._clodPos[i3 + 2] + vz * safeDt;

        let floorY = this._clodFloorY[i];
        if (this._getGroundHeight && py <= floorY + 0.65) {
          const h = this._getGroundHeight(px, pz);
          if (Number.isFinite(h)) {
            floorY = h;
            this._clodFloorY[i] = h;
          }
        }
        if (py < floorY && vy < 0) {
          py = floorY;
          vy = -vy * 0.24;
          vx *= 0.48;
          vz *= 0.48;
          this._clodSpinX[i] *= 0.55;
          this._clodSpinY[i] *= 0.55;
          this._clodSpinZ[i] *= 0.55;
        }

        this._clodVel[i3] = vx;
        this._clodVel[i3 + 1] = vy;
        this._clodVel[i3 + 2] = vz;
        this._clodPos[i3] = px;
        this._clodPos[i3 + 1] = py;
        this._clodPos[i3 + 2] = pz;

        this._clodRotX[i] += this._clodSpinX[i] * safeDt;
        this._clodRotY[i] += this._clodSpinY[i] * safeDt;
        this._clodRotZ[i] += this._clodSpinZ[i] * safeDt;

        const fade = t < 0.58 ? 1.0 : Math.max(0.0, 1.0 - (t - 0.58) / 0.42);
        this._clodAlpha[i] = fade * 0.96;
        const baseScale = this._clodSize[i] * (0.48 + 0.52 * fade);
        const speed = Math.hypot(vx, vy, vz);

        euler.set(this._clodRotX[i], this._clodRotY[i], this._clodRotZ[i]);
        tumbleQuat.setFromEuler(euler);

        const ax = this._clodAspectX[i];
        const ay = this._clodAspectY[i];
        if (speed > 1.2) {
          const invSpd = 1.0 / speed;
          velVec.set(vx * invSpd, vy * invSpd, vz * invSpd);
          stretchQuat.setFromUnitVectors(axisY, velVec);
          finalQuat.copy(stretchQuat).multiply(tumbleQuat);
          const stretch = 1.0 + Math.min(1.50, speed * 0.055);
          scaleVec.set(baseScale * ax * 0.82, baseScale * ay * stretch, baseScale * ax * 0.82);
        } else {
          finalQuat.copy(tumbleQuat);
          scaleVec.set(baseScale * ax, baseScale * ay, baseScale * ax);
        }

        posVec.set(px, py, pz);
        mat4.compose(posVec, finalQuat, scaleVec);
        this._clodMesh.setMatrixAt(i, mat4);
      }

      if (maxDirty >= minDirty) {
        markAttrDirtyRange(this._clodMesh.instanceMatrix, minDirty, maxDirty, 16);
        markAttrDirtyRange(this._clodAlphaAttr, minDirty, maxDirty, 1);
      }
    }

    if (this._dustPoints) this._dustPoints.visible = this._dustActiveCount > 0;
    if (this._debrisPoints) this._debrisPoints.visible = this._debrisActiveCount > 0;
    if (this._clodMesh) {
      this._clodMesh.visible = this._clodActiveCount > 0;
      if (this._clodActiveCount > 0) {
        let maxIdx = 0;
        for (let i = this._clodPoolSize - 1; i >= 0; i--) {
          if (this._clodActive[i]) { maxIdx = i; break; }
        }
        this._clodMesh.count = maxIdx + 1;
      } else {
        this._clodMesh.count = 0;
      }
    }
  }

  /**
   * Resets auto-trigger timers and immediately clears all active dust & debris particles.
   */
  reset() {
    if (this._disposed) return;

    this._airtime = 0;
    this._wasGrounded = true;
    this._hitCooldown = 0;
    this._chatterCooldown = 0;
    this._brakeBurstCooldown = 0;
    this._dustCursor = 0;
    this._debrisCursor = 0;
    this._clodCursor = 0;
    this._frameCounter = 0;
    this._lastCasingEventSeq = 0;
    this._dustActiveCount = 0;
    this._debrisActiveCount = 0;
    this._clodActiveCount = 0;

    if (this._dustActive) {
      this._dustActive.fill(0);
      this._dustPos.fill(0);
      this._dustVel.fill(0);
      this._dustAlpha.fill(0);
      this._dustSize.fill(0);
      this._dustAge.fill(0);
      this._dustAgeT.fill(0);
      this._dustLife.fill(0);
      this._dustRot.fill(0);
      this._dustRotSpeed.fill(0);
      this._dustGroundDist.fill(1.0);
      this._dustGroundY.fill(0);
      for (let i = 0; i < this._dustPoolSize; i++) {
        this._dustPos[i * 3 + 1] = -9999;
      }
      const lastDust = this._dustPoolSize - 1;
      markAttrDirtyRange(this._dustPosAttr, 0, lastDust, 3);
      markAttrDirtyRange(this._dustSizeAttr, 0, lastDust, 1);
      markAttrDirtyRange(this._dustAlphaAttr, 0, lastDust, 1);
      markAttrDirtyRange(this._dustRotAttr, 0, lastDust, 1);
      markAttrDirtyRange(this._dustGroundDistAttr, 0, lastDust, 1);
      markAttrDirtyRange(this._dustAgeTAttr, 0, lastDust, 1);
    }

    if (this._debrisActive) {
      this._debrisActive.fill(0);
      this._debrisPos.fill(0);
      this._debrisVel.fill(0);
      this._debrisAlpha.fill(0);
      this._debrisSize.fill(0);
      this._debrisAge.fill(0);
      this._debrisLife.fill(0);
      this._debrisRot.fill(0);
      this._debrisRotSpeed.fill(0);
      this._debrisFloorY.fill(0);
      for (let i = 0; i < this._debrisPoolSize; i++) {
        this._debrisPos[i * 3 + 1] = -9999;
      }
      const lastDebris = this._debrisPoolSize - 1;
      markAttrDirtyRange(this._debrisPosAttr, 0, lastDebris, 3);
      markAttrDirtyRange(this._debrisSizeAttr, 0, lastDebris, 1);
      markAttrDirtyRange(this._debrisAlphaAttr, 0, lastDebris, 1);
      markAttrDirtyRange(this._debrisRotAttr, 0, lastDebris, 1);
    }

    if (this._clodActive && this._clodMesh) {
      this._clodActive.fill(0);
      this._clodPos.fill(0);
      this._clodVel.fill(0);
      this._clodAlpha.fill(0);
      this._clodSize.fill(0);
      this._clodAge.fill(0);
      this._clodLife.fill(0);
      this._clodFloorY.fill(0);
      this._clodMat4.makeScale(0, 0, 0);
      this._clodMat4.setPosition(0, -9999, 0);
      for (let i = 0; i < this._clodPoolSize; i++) {
        this._clodMesh.setMatrixAt(i, this._clodMat4);
      }
      const lastClod = this._clodPoolSize - 1;
      markAttrDirtyRange(this._clodMesh.instanceMatrix, 0, lastClod, 16);
      markAttrDirtyRange(this._clodAlphaAttr, 0, lastClod, 1);
      this._clodMesh.count = 0;
      this._clodMesh.visible = false;
    }
    if (this._dustPoints) this._dustPoints.visible = false;
    if (this._debrisPoints) this._debrisPoints.visible = false;
  }

  /**
   * Cleans up scene objects, geometries, materials, and textures.
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this.scene && typeof this.scene.remove === 'function') {
      if (this._dustPoints) this.scene.remove(this._dustPoints);
      if (this._debrisPoints) this.scene.remove(this._debrisPoints);
      if (this._clodMesh) this.scene.remove(this._clodMesh);
    }

    if (this._dustGeometry && typeof this._dustGeometry.dispose === 'function') {
      this._dustGeometry.dispose();
    }
    if (this._dustMaterial && typeof this._dustMaterial.dispose === 'function') {
      this._dustMaterial.dispose();
    }
    if (this._dustTexture && typeof this._dustTexture.dispose === 'function') {
      this._dustTexture.dispose();
    }

    if (this._debrisGeometry && typeof this._debrisGeometry.dispose === 'function') {
      this._debrisGeometry.dispose();
    }
    if (this._debrisMaterial && typeof this._debrisMaterial.dispose === 'function') {
      this._debrisMaterial.dispose();
    }
    if (this._debrisTexture && typeof this._debrisTexture.dispose === 'function') {
      this._debrisTexture.dispose();
    }

    if (this._clodGeometry && typeof this._clodGeometry.dispose === 'function') {
      this._clodGeometry.dispose();
    }
    if (this._clodMaterial && typeof this._clodMaterial.dispose === 'function') {
      this._clodMaterial.dispose();
    }
    this._clodMesh?.dispose?.();

    this._dustPoints = null;
    this._debrisPoints = null;
    this._clodMesh = null;
    this._dustGeometry = null;
    this._debrisGeometry = null;
    this._clodGeometry = null;
    this._dustMaterial = null;
    this._debrisMaterial = null;
    this._clodMaterial = null;
    this._dustTexture = null;
    this._debrisTexture = null;
  }
}
