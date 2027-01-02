import { isNodeRendererActive } from './TSLMaterialUtils.js';
import { createAlpineSkyDomeTSL, createValleyMistRingTSL, createValleyMistRibbonTSL, createAlpineCloudsTSL, createAlpinePeaksTSL } from './TSLEnvironmentShaders.js';
/**
 * AlpineBackdropModule.js
 *
 * Upgraded v5 Golden Hour Alpine Mountain Panorama, 3-Layer Aerial Perspective
 * Peaks & Ridges, Sculpted Volumetric Cloud Banks, Seamless Golden Hour Valley
 * Mist Band, and Warm-Cool Split Alpine IBL Environment Scene.
 *
 * v5 Visual Upgrades:
 *   1. Replaced blurry curved billboard cloud decals with sculpted, soft-shaded
 *      3D instanced Golden Hour cloud banks (single draw call) featuring warm
 *      sunlit amber rims, forward Mie-like solar scatter, cool violet undersides,
 *      and seamless atmospheric distance fade.
 *   2. Sharpened granite rock ridges, terraced strata, and angular Dolomites-style
 *      crags to eliminate the "flat grey clay" silhouette look.
 *   3. Implemented clear 3-layer atmospheric aerial perspective:
 *        - Near foothills: deep cool pine-teal shadows + warm sunlit granite flanks
 *        - Mid peaks: cool alpine slate-violet haze + warm golden-peach alpenglow
 *        - Far towering peaks: rose-gold sunlit snowfields + blue-lavender separation
 *   4. Tuned valley mist band with warm Golden Hour horizon scatter (#e8bfa0 / #c8b4bc)
 *      and directional sun-azimuth glow.
 *   5. Upgraded createAlpineIBLScene with a rich Golden Hour warm-cool split
 *      (warm amber solar lobe & horizon bounce vs cool periwinkle-indigo zenith)
 *      for crisp reflections on Kashima stanchions, cockpit, and rider armor.
 *
 * Designed for a ~720m downhill trail running from (x≈0, y=125, z=0) down to
 * (x≈0, y=18, z=720) inside a ~90m-wide terrain corridor (|x| <= 45m).
 *
 * Export contract:
 *   export function createAlpineBackdrop(THREE, options = {})
 *   → { group, update(dt, bikePos), dispose }
 *
 *   export function createAlpineIBLScene(THREE, sunDirection)
 *   → THREE.Scene (for pmrem.fromScene(scene, 0.04))
 *
 * Zero bare 'three' imports; accepts THREE as the first argument.
 * Draw calls: 5 total (well under the 12 draw-call budget).
 */

// ---------------------------------------------------------------------------
// Unified Golden Hour Alpine Horizon / Mist Palette Constants
// ---------------------------------------------------------------------------
const ALPINE_FOG_COLOR_HEX = 0xc8b4bc;      // Warm mauve-lavender atmospheric horizon
const ALPINE_MIST_WARM_HEX = 0xe8bfa0;      // Warm Golden Hour horizon scatter
const ALPINE_MIST_COOL_HEX = 0xc8b4bc;      // Cool rose-lavender valley mist base
const ALPINE_FAR_HAZE_HEX = 0x8f9ec2;       // Atmospheric blue-lavender distance separation
const ALPINE_MID_HAZE_HEX = 0xb8a4ba;       // Mid-peak alpine slate-violet haze
const ALPINE_NEAR_HAZE_HEX = 0x7c8f9e;      // Subtle near-ridge pine-slate scatter
const GOLDEN_HOUR_SUN_DEFAULT = [0.58, 0.28, 0.76];

// ---------------------------------------------------------------------------
// 3 Track Atmosphere Presets (v19 2km Dynamic Alpine Backdrop)
// ---------------------------------------------------------------------------
export const ALPINE_ATMOSPHERE_PRESETS = {
  'golden-alpine': {
    id: 'golden-alpine',
    sunDefault: [0.58, 0.28, 0.76],
    fogColor: ALPINE_FOG_COLOR_HEX,
    mistWarm: ALPINE_MIST_WARM_HEX,
    mistCool: ALPINE_MIST_COOL_HEX,
    mistPeakOpacity: 0.25,
    sky: {
      zenithColor: 0x1f2b4d,   // Deep alpine twilight indigo
      midColor: 0x566998,      // Cool violet-blue mid sky
      horizonColor: 0xffb36b,  // Warm golden-amber horizon haze
      antiSunColor: 0xb8a4bc,  // Anti-solar rose-lavender belt
      groundColor: 0x3a3230,   // Earthy lower hemisphere
      bandTint: [1.0, 0.54, 0.22],
      bandStrength: 1.0,
      mieWideTint: [1.0, 0.70, 0.42],
      mieMidTint: [1.0, 0.82, 0.55],
      mieTightTint: [1.0, 0.91, 0.72],
      sunDiscTint: [1.0, 0.97, 0.88],
    },
    ibl: {
      zenith: 0x1f2b4d,
      midSky: 0x4c62a4,
      upperHaze: 0x8c8db8,
      horizonCool: 0xb8a4bc,
      horizonWarm: 0xffb36b,
      ground: 0x524638,
      sunAmber: 0xffba6b,
      sunCore: 0xfff4d8,
      haloColor: 0xffc680,
      discColor: 0xfff5dc,
      hemiSky: 0x8ea0d4,
      hemiGround: 0x6e5442,
    },
    clouds: {
      topColor: 0xfff1d2,
      rimColor: 0xffbe7c,
      shadowColor: 0x76749e,
      midColor: 0xcab6c4,
      hazeColor: 0xc8b4bc,
      warmHazeColor: 0xe8bfa0,
    },
    layers: {
      near: {
        forestLow: 0x0e2429, forestHigh: 0x18383b,
        rockShadow: 0x1c2b34, rockMid: 0x454446, rockSun: 0x9b7a5e,
        snowShade: 0x6b89b8, snowSun: 0xfff0d6, alpenglow: 0xe89b68,
        hazeColor: 0x6f809c, warmColor: 0xffb36b,
        minHaze: 0.05, maxHaze: 0.18, snowThresh: 0.36, sunBoost: 0.16,
        snowBase: [0.98, 0.92, 0.84],
      },
      mid: {
        forestLow: 0x222c44, forestHigh: 0x2f3b58,
        rockShadow: 0x243048, rockMid: 0x4b536b, rockSun: 0xc89674,
        snowShade: 0x7a98c4, snowSun: 0xfefefe, alpenglow: 0xf4b48c,
        hazeColor: 0x7f8fa8, warmColor: 0xffc690,
        minHaze: 0.14, maxHaze: 0.32, snowThresh: 0.28, sunBoost: 0.24,
        snowBase: [1.0, 0.99, 0.97],
      },
      far: {
        forestLow: 0x3b4868, forestHigh: 0x4a5778,
        rockShadow: 0x314062, rockMid: 0x5c6888, rockSun: 0xd0a894,
        snowShade: 0x829ec8, snowSun: 0xffffff, alpenglow: 0xf6c4a8,
        hazeColor: 0x8c9cb8, warmColor: 0xf8c69e,
        minHaze: 0.22, maxHaze: 0.42, snowThresh: 0.22, sunBoost: 0.28,
        snowBase: [1.0, 0.99, 0.97],
      },
    },
  },
  'crisp-dawn': {
    id: 'crisp-dawn',
    sunDefault: [0.46, 0.36, 0.81],
    fogColor: 0xb7c9dc,      // Synced with TrackCatalog serpent-pass
    mistWarm: 0xffeed6,      // Synced with TrackCatalog sunColor
    mistCool: 0xb7c9dc,
    mistPeakOpacity: 0.22,
    sky: {
      zenithColor: 0x3b6396,   // Synced with TrackCatalog skyTop
      midColor: 0x6f97c4,      // Smooth blend toward skyHorizon
      horizonColor: 0xdbe6f2,  // Synced with TrackCatalog skyHorizon
      antiSunColor: 0xb7c9dc,  // Cool glacial blue-lavender belt
      groundColor: 0x2e3b48,   // Cool shadowed valley floor
      bandTint: [0.98, 0.88, 0.72],
      bandStrength: 0.78,
      mieWideTint: [0.95, 0.91, 0.82],
      mieMidTint: [1.0, 0.95, 0.86],
      mieTightTint: [1.0, 0.98, 0.92],
      sunDiscTint: [1.0, 0.99, 0.95],
    },
    ibl: {
      zenith: 0x3b6396,
      midSky: 0x6f97c4,
      upperHaze: 0xa8c2dc,
      horizonCool: 0xb7c9dc,
      horizonWarm: 0xffeed6,
      ground: 0x404c52,
      sunAmber: 0xffeed6,
      sunCore: 0xfffdf5,
      haloColor: 0xffecc8,
      discColor: 0xfffff8,
      hemiSky: 0x9ec4ef,
      hemiGround: 0x4f5a60,
    },
    clouds: {
      topColor: 0xfffdf6,
      rimColor: 0xffeed6,
      shadowColor: 0x6f89ab,
      midColor: 0xc8d7e8,
      hazeColor: 0xb7c9dc,
      warmHazeColor: 0xdbe6f2,
    },
    layers: {
      near: {
        forestLow: 0x122c36, forestHigh: 0x1d464d,
        rockShadow: 0x283a48, rockMid: 0x566470, rockSun: 0xa3a6a8,
        snowShade: 0xa2b8d0, snowSun: 0xf8fbff, alpenglow: 0xffe8c8,
        hazeColor: 0x8ea6c2, warmColor: 0xffeed6,
        minHaze: 0.08, maxHaze: 0.24, snowThresh: 0.44, sunBoost: 0.14,
        snowBase: [0.94, 0.96, 1.0],
      },
      mid: {
        forestLow: 0x263b52, forestHigh: 0x364f68,
        rockShadow: 0x41536b, rockMid: 0x6d7f96, rockSun: 0xc4c0ba,
        snowShade: 0xa6bcd6, snowSun: 0xfafcff, alpenglow: 0xfbe5c8,
        hazeColor: 0xa4bdd6, warmColor: 0xdbe6f2,
        minHaze: 0.26, maxHaze: 0.46, snowThresh: 0.40, sunBoost: 0.22,
        snowBase: [0.94, 0.96, 1.0],
      },
      far: {
        forestLow: 0x3a4f6d, forestHigh: 0x4d6484,
        rockShadow: 0x526585, rockMid: 0x7a90b0, rockSun: 0xd0d4de,
        snowShade: 0xb0c4de, snowSun: 0xffffff, alpenglow: 0xffedd6,
        hazeColor: 0xb7c9dc, warmColor: 0xdbe6f2,
        minHaze: 0.40, maxHaze: 0.62, snowThresh: 0.36, sunBoost: 0.28,
        snowBase: [0.95, 0.97, 1.0],
      },
    },
  },
  'amber-dusk': {
    id: 'amber-dusk',
    sunDefault: [-0.52, 0.19, 0.83],
    fogColor: 0xc29e96,      // Synced with TrackCatalog black-snake
    mistWarm: 0xeb9e78,      // Synced with TrackCatalog skyHorizon
    mistCool: 0xc29e96,
    mistPeakOpacity: 0.26,
    sky: {
      zenithColor: 0x454e7a,   // Synced with TrackCatalog skyTop
      midColor: 0x7d6b8a,      // Dusky slate-rose mid sky bridge
      horizonColor: 0xeb9e78,  // Synced with TrackCatalog skyHorizon
      antiSunColor: 0xc29e96,  // Anti-solar muted rose-taupe belt
      groundColor: 0x2e2426,   // Warm dark twilight floor
      bandTint: [1.0, 0.52, 0.28],
      bandStrength: 1.08,
      mieWideTint: [1.0, 0.64, 0.40],
      mieMidTint: [1.0, 0.76, 0.50],
      mieTightTint: [1.0, 0.86, 0.64],
      sunDiscTint: [1.0, 0.93, 0.78],
    },
    ibl: {
      zenith: 0x454e7a,
      midSky: 0x7d6b8a,
      upperHaze: 0xb08b90,
      horizonCool: 0xc29e96,
      horizonWarm: 0xeb9e78,
      ground: 0x3b2c28,
      sunAmber: 0xffc688,
      sunCore: 0xffebc2,
      haloColor: 0xffb37a,
      discColor: 0xffeacc,
      hemiSky: 0xa488a8,
      hemiGround: 0x5c3c2e,
    },
    clouds: {
      topColor: 0xffd7b0,
      rimColor: 0xeb9e78,
      shadowColor: 0x5a4c6e,
      midColor: 0xb4848c,
      hazeColor: 0xc29e96,
      warmHazeColor: 0xeb9e78,
    },
    layers: {
      near: {
        forestLow: 0x18222a, forestHigh: 0x26323a,
        rockShadow: 0x342c3c, rockMid: 0x624a4c, rockSun: 0xc27e58,
        snowShade: 0x9c8ea6, snowSun: 0xfad2b4, alpenglow: 0xf09260,
        hazeColor: 0x8a758c, warmColor: 0xeb9e78,
        minHaze: 0.10, maxHaze: 0.28, snowThresh: 0.46, sunBoost: 0.20,
        snowBase: [0.96, 0.81, 0.72],
      },
      mid: {
        forestLow: 0x2f2b42, forestHigh: 0x413850,
        rockShadow: 0x3b2e47, rockMid: 0x805e6a, rockSun: 0xde8e68,
        snowShade: 0xa692ac, snowSun: 0xfcc4a4, alpenglow: 0xf59a6c,
        hazeColor: 0xa8868c, warmColor: 0xeb9e78,
        minHaze: 0.30, maxHaze: 0.40, snowThresh: 0.42, sunBoost: 0.30,
        snowBase: [0.96, 0.81, 0.72],
      },
      far: {
        forestLow: 0x423856, forestHigh: 0x554864,
        rockShadow: 0x5a496b, rockMid: 0x8c6d7d, rockSun: 0xe29c82,
        snowShade: 0xb29eb2, snowSun: 0xffd2b8, alpenglow: 0xf8aa86,
        hazeColor: 0xc29e96, warmColor: 0xeb9e78,
        minHaze: 0.42, maxHaze: 0.64, snowThresh: 0.38, sunBoost: 0.36,
        snowBase: [0.96, 0.81, 0.72],
      },
    },
  },
};

function resolveAtmospherePreset(nameOrOptions) {
  let raw = nameOrOptions;
  if (raw && typeof raw === 'object') {
    raw = raw.atmosphere ?? raw.preset ?? raw.id ?? raw.track?.manifest?.atmosphere ?? raw.track?.manifest?.preset;
    // Handle nested atmosphere objects such as { atmosphere: { preset: 'crisp-dawn', ... } } from main.js
    if (raw && typeof raw === 'object') {
      raw = raw.preset ?? raw.id;
    }
  }
  const key = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/[_\s]+/g, '-') : 'golden-alpine';
  if (ALPINE_ATMOSPHERE_PRESETS[key]) {
    return ALPINE_ATMOSPHERE_PRESETS[key];
  }
  return ALPINE_ATMOSPHERE_PRESETS['golden-alpine'];
}


// ---------------------------------------------------------------------------
// Deterministic Hash & Value / Ridged Multifractal Noise (Zero Dependencies)
// ---------------------------------------------------------------------------
function hash2(x, y, seed = 1337) {
  let n = Math.imul(Math.floor(x), 374761393) + Math.imul(Math.floor(y), 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function valueNoise2(x, y, seed = 1337) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbm2(x, y, octaves = 5, lacunarity = 2.05, gain = 0.5, seed = 1337) {
  let amp = 0.5;
  let freq = 1.0;
  let sum = 0.0;
  let norm = 0.0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + i * 97);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Ridged multifractal noise [0..1] for crisp jagged alpine ridges & peaks.
 */
function ridgedFbm2(x, y, octaves = 5, lacunarity = 2.1, gain = 0.52, seed = 4201) {
  let sum = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  let weight = 1.0;
  let norm = 0.0;

  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(x * freq, y * freq, seed + i * 131);
    let signal = 1.0 - Math.abs(n * 2.0 - 1.0);
    signal *= signal;
    signal *= weight;
    weight = clamp(signal * 1.85, 0.2, 1.0);
    sum += signal * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return function rand() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Normalizes a sun direction vector (THREE.Vector3 or plain {x, y, z}),
 * defaulting to low-angle Alpine Golden Hour (0.58, 0.28, 0.76).normalize().
 */
function resolveSunDirection(THREE, sunDirection) {
  if (
    sunDirection &&
    typeof sunDirection.x === 'number' &&
    typeof sunDirection.y === 'number' &&
    typeof sunDirection.z === 'number' &&
    Number.isFinite(sunDirection.x) &&
    Number.isFinite(sunDirection.y) &&
    Number.isFinite(sunDirection.z)
  ) {
    const v = new THREE.Vector3(sunDirection.x, sunDirection.y, sunDirection.z);
    if (v.lengthSq() > 1e-8) {
      return v.normalize();
    }
  }
  return new THREE.Vector3(
    GOLDEN_HOUR_SUN_DEFAULT[0],
    GOLDEN_HOUR_SUN_DEFAULT[1],
    GOLDEN_HOUR_SUN_DEFAULT[2]
  ).normalize();
}

// ---------------------------------------------------------------------------
// DOM-Guarded Procedural CanvasTexture Generators
// ---------------------------------------------------------------------------
function hasDOMCanvas() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/**
 * 512x512 rock/snow micro-detail CanvasTexture with stronger Dolomites granite
 * strata and ridge crevice contrast so distant peaks read as carved alpine rock.
 */
function createAlpineDetailTexture(THREE) {
  if (!hasDOMCanvas()) return null;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      // Seamless-friendly terraced striated rock grain + sharper ridge crevices
      const warp = fbm2(nx * 5.0, ny * 5.0, 3, 2.0, 0.5, 643) * 0.22;
      const strataRaw = fbm2((nx + warp) * 7.0, ny * 32.0, 4, 2.08, 0.54, 701);
      const strataStep = Math.floor(strataRaw * 6.0) / 6.0;
      const strata = lerp(strataRaw, strataStep, 0.35);
      const ridge = ridgedFbm2((nx + warp * 0.5) * 18.0, ny * 18.0, 4, 2.15, 0.54, 919);
      const fine = valueNoise2(nx * 84.0, ny * 84.0, 1201);

      // High-contrast carved granite grain without blowing out highlights
      const lum = clamp(0.68 + (strata - 0.5) * 0.44 + (ridge - 0.5) * 0.36 + (fine - 0.5) * 0.03, 0.28, 1.0);
      const warmCool = (strata - 0.5) * 0.09;
      const r = Math.round(clamp((lum + warmCool * 0.6) * 255, 0, 255));
      const g = Math.round(clamp(lum * 255, 0, 255));
      const b = Math.round(clamp((lum - warmCool * 0.8) * 255, 0, 255));

      const idx = (y * size + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.anisotropy = 8;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural 512x512 high-contrast granite ridge bumpMap CanvasTexture.
 * Sharp fractured angular crag ridges, terraced geological strata ledges,
 * and crystalline rock grain for dramatic carved Dolomites relief shading.
 */
function createGraniteBumpTexture(THREE) {
  if (!hasDOMCanvas()) return null;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      // Tile-friendly periodic warping for vertical couloirs & fractured granite planes
      const warpX = fbm2(nx * 4.0, ny * 4.0, 3, 2.0, 0.5, 2003) * 0.42;
      const majorRidge = ridgedFbm2((nx + warpX) * 12.0, ny * 11.0, 5, 2.15, 0.56, 3011);
      const rawStrata = Math.sin((ny * 22.0 + fbm2(nx * 8.0, ny * 6.0, 3, 2.0, 0.5, 4129) * 3.8) * Math.PI * 2) * 0.5 + 0.5;
      // Terrace the strata for angular limestone/granite ledges
      const strata = smoothstep(0.25, 0.72, rawStrata);
      const crag = ridgedFbm2(nx * 12.0, ny * 11.0, 4, 2.12, 0.54, 5233);
      const micro = valueNoise2(nx * 72.0, ny * 72.0, 6199);

      const rawH = clamp(majorRidge * 0.48 + strata * 0.22 + crag * 0.24 + micro * 0.0, 0, 1);
      // Push bump contrast so granite ridges and crevices catch low Golden Hour light sharply
      const h = smoothstep(0.14, 0.82, rawH);
      const v = Math.round(h * 255);

      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 2);
  tex.anisotropy = 8;
  if ('colorSpace' in tex && THREE.NoColorSpace) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-res 512x256 layered cumulus cloud CanvasTexture:
 * multi-tiered overlapping cumulus puffs with directional self-shadowing,
 * warm sunlit tops (#fffdf8), and cool blue-gray undersides (#c6d8ec).
 */
function createCloudTextureVariant(THREE, variantIndex = 0) {
  if (!hasDOMCanvas()) return null;

  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, width, height);

  // 4 distinct procedural alpine cumulus silhouettes (varied widths, turrets, asymmetry)
  const variantConfigs = [
    // Variant 0: Classic Dolomites fair-weather towering cumulus
    {
      seedA: 5501,
      seedB: 6619,
      baseStart: 0.68,
      baseEnd: 0.84,
      puffs: [
        { x: 0.19, y: 0.67, rx: 0.14, ry: 0.16, a: 0.62, layer: 0.15 },
        { x: 0.34, y: 0.65, rx: 0.18, ry: 0.19, a: 0.78, layer: 0.22 },
        { x: 0.50, y: 0.66, rx: 0.22, ry: 0.18, a: 0.82, layer: 0.20 },
        { x: 0.67, y: 0.65, rx: 0.18, ry: 0.18, a: 0.76, layer: 0.22 },
        { x: 0.82, y: 0.68, rx: 0.13, ry: 0.15, a: 0.56, layer: 0.14 },
        { x: 0.29, y: 0.52, rx: 0.14, ry: 0.21, a: 0.76, layer: 0.52 },
        { x: 0.44, y: 0.48, rx: 0.16, ry: 0.24, a: 0.88, layer: 0.64 },
        { x: 0.60, y: 0.50, rx: 0.16, ry: 0.22, a: 0.84, layer: 0.60 },
        { x: 0.74, y: 0.56, rx: 0.12, ry: 0.18, a: 0.66, layer: 0.46 },
        { x: 0.39, y: 0.36, rx: 0.11, ry: 0.18, a: 0.78, layer: 0.88 },
        { x: 0.51, y: 0.31, rx: 0.13, ry: 0.21, a: 0.90, layer: 1.00 },
        { x: 0.63, y: 0.38, rx: 0.11, ry: 0.17, a: 0.72, layer: 0.84 },
        { x: 0.14, y: 0.63, rx: 0.10, ry: 0.13, a: 0.42, layer: 0.25 },
        { x: 0.87, y: 0.65, rx: 0.09, ry: 0.12, a: 0.38, layer: 0.22 },
      ],
    },
    // Variant 1: Wide low-profile valley stratocumulus shelf
    {
      seedA: 7213,
      seedB: 8147,
      baseStart: 0.64,
      baseEnd: 0.80,
      puffs: [
        { x: 0.12, y: 0.64, rx: 0.12, ry: 0.14, a: 0.50, layer: 0.18 },
        { x: 0.27, y: 0.62, rx: 0.20, ry: 0.16, a: 0.76, layer: 0.24 },
        { x: 0.48, y: 0.61, rx: 0.26, ry: 0.15, a: 0.84, layer: 0.28 },
        { x: 0.69, y: 0.62, rx: 0.22, ry: 0.15, a: 0.78, layer: 0.24 },
        { x: 0.86, y: 0.65, rx: 0.12, ry: 0.13, a: 0.46, layer: 0.18 },
        { x: 0.22, y: 0.53, rx: 0.14, ry: 0.15, a: 0.66, layer: 0.56 },
        { x: 0.38, y: 0.49, rx: 0.17, ry: 0.17, a: 0.82, layer: 0.70 },
        { x: 0.58, y: 0.48, rx: 0.18, ry: 0.16, a: 0.80, layer: 0.68 },
        { x: 0.77, y: 0.53, rx: 0.14, ry: 0.14, a: 0.60, layer: 0.50 },
        { x: 0.42, y: 0.41, rx: 0.12, ry: 0.13, a: 0.68, layer: 0.90 },
        { x: 0.61, y: 0.40, rx: 0.11, ry: 0.12, a: 0.64, layer: 0.88 },
      ],
    },
    // Variant 2: Asymmetric wind-sheared alpine crest leaning right
    {
      seedA: 9311,
      seedB: 4483,
      baseStart: 0.69,
      baseEnd: 0.85,
      puffs: [
        { x: 0.18, y: 0.68, rx: 0.13, ry: 0.13, a: 0.52, layer: 0.15 },
        { x: 0.33, y: 0.65, rx: 0.18, ry: 0.17, a: 0.76, layer: 0.22 },
        { x: 0.52, y: 0.64, rx: 0.21, ry: 0.18, a: 0.82, layer: 0.25 },
        { x: 0.70, y: 0.64, rx: 0.18, ry: 0.17, a: 0.74, layer: 0.22 },
        { x: 0.85, y: 0.66, rx: 0.11, ry: 0.13, a: 0.48, layer: 0.18 },
        { x: 0.39, y: 0.53, rx: 0.14, ry: 0.19, a: 0.76, layer: 0.52 },
        { x: 0.56, y: 0.46, rx: 0.17, ry: 0.23, a: 0.88, layer: 0.72 },
        { x: 0.72, y: 0.48, rx: 0.15, ry: 0.21, a: 0.82, layer: 0.64 },
        { x: 0.59, y: 0.32, rx: 0.12, ry: 0.19, a: 0.86, layer: 0.96 },
        { x: 0.72, y: 0.34, rx: 0.10, ry: 0.16, a: 0.76, layer: 0.92 },
        { x: 0.26, y: 0.60, rx: 0.10, ry: 0.13, a: 0.50, layer: 0.38 },
      ],
    },
    // Variant 3: Twin-lobe billowing cumulus pair with airy central saddle
    {
      seedA: 3797,
      seedB: 6043,
      baseStart: 0.67,
      baseEnd: 0.83,
      puffs: [
        { x: 0.16, y: 0.66, rx: 0.13, ry: 0.15, a: 0.54, layer: 0.16 },
        { x: 0.31, y: 0.63, rx: 0.18, ry: 0.18, a: 0.80, layer: 0.24 },
        { x: 0.50, y: 0.66, rx: 0.19, ry: 0.14, a: 0.68, layer: 0.20 },
        { x: 0.69, y: 0.63, rx: 0.18, ry: 0.18, a: 0.80, layer: 0.24 },
        { x: 0.84, y: 0.66, rx: 0.12, ry: 0.14, a: 0.50, layer: 0.16 },
        { x: 0.28, y: 0.48, rx: 0.15, ry: 0.22, a: 0.84, layer: 0.62 },
        { x: 0.35, y: 0.35, rx: 0.11, ry: 0.17, a: 0.82, layer: 0.94 },
        { x: 0.49, y: 0.56, rx: 0.13, ry: 0.14, a: 0.58, layer: 0.44 },
        { x: 0.65, y: 0.47, rx: 0.15, ry: 0.22, a: 0.84, layer: 0.66 },
        { x: 0.71, y: 0.34, rx: 0.12, ry: 0.18, a: 0.86, layer: 0.98 },
        { x: 0.79, y: 0.52, rx: 0.10, ry: 0.15, a: 0.56, layer: 0.46 },
      ],
    },
  ];

  const cfg = variantConfigs[variantIndex % variantConfigs.length];
  const puffs = cfg.puffs;

  function sampleCloudField(u, v) {
    let density = 0.0;
    let layerSum = 0.0;
    let weightSum = 0.0;
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      const dx = (u - p.x) / p.rx;
      const dy = (v - p.y) / p.ry;
      const d2 = dx * dx + dy * dy;
      if (d2 < 1.0) {
        const w = 1.0 - d2;
        const contrib = w * w * p.a;
        density += contrib;
        layerSum += contrib * p.layer;
        weightSum += contrib;
      }
    }
    const avgLayer = weightSum > 1e-4 ? layerSum / weightSum : 0.5;
    return { density, avgLayer };
  }

  const img = ctx.createImageData(width, height);
  const data = img.data;

  // Offset pointing slightly up-right toward the alpine sun for self-shadowing
  const sunOffU = 0.028;
  const sunOffV = -0.055;

  for (let py = 0; py < height; py++) {
    const v = py / height;
    for (let px = 0; px < width; px++) {
      const u = px / width;

      const { density, avgLayer } = sampleCloudField(u, v);
      if (density <= 0.002) continue;

      const billowMacro = fbm2(u * 6.5 + 2.4 + variantIndex * 1.3, v * 4.2 + 1.3, 4, 2.08, 0.52, cfg.seedA);
      const billowFine = fbm2(u * 16.0 - 1.7 - variantIndex * 0.9, v * 10.5 + 3.9, 3, 2.12, 0.5, cfg.seedB);
      const edgeNoise = (billowMacro - 0.45) * 0.62 + (billowFine - 0.5) * 0.28;

      const baseMask = 1.0 - smoothstep(cfg.baseStart, cfg.baseEnd, v);
      const outerMask =
        smoothstep(0.03, 0.16, u) *
        (1.0 - smoothstep(0.84, 0.97, u)) *
        smoothstep(0.06, 0.20, v);

      let alpha = clamp((density * 0.66 + edgeNoise) * baseMask * outerMask, 0.0, 1.0);
      alpha = smoothstep(0.09, 0.76, alpha) * 0.86;
      if (alpha <= 0.004) continue;

      const sunSample = sampleCloudField(u + sunOffU, v + sunOffV).density;
      const occlusion = clamp((sunSample - density * 0.55) * 0.85, 0.0, 1.0);

      const crownGrad = clamp(1.0 - (v - 0.18) / 0.62, 0.0, 1.0);
      const light = clamp(
        crownGrad * 0.52 + avgLayer * 0.40 + (billowMacro - 0.45) * 0.28 - occlusion * 0.36,
        0.0,
        1.0
      );
      const shaded = smoothstep(0.06, 0.88, light);

      const r = Math.round(lerp(198, 255, shaded));
      const g = Math.round(lerp(216, 253, shaded));
      const b = Math.round(lerp(236, 248, shaded));

      const idx = (py * width + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function createCloudTextures(THREE, count = 4) {
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(createCloudTextureVariant(THREE, i));
  }
  return list;
}

/**
 * Opaque-cutout procedural conifer treeline silhouette CanvasTexture (512x256).
 * Clean scalloped evergreen spruce skyline with crisp binary alpha (no soft
 * rectangular transparent border) designed for transparent: false, depthWrite: true,
 * alphaTest: 0.48 so cards never render as floating dark rectangles over the sky.
 */
function createPineTreelineTexture(THREE) {
  if (!hasDOMCanvas()) return null;

  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, width, height);

  // Solid scalloped spruce silhouette builder (no feathered alpha edge halos)
  const drawCrispSpruce = (cx, baseY, treeH, baseW, shadeHex, litHex, seed) => {
    const rand = mulberry32(seed);
    const tiers = 6;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1); // 0 = lower wide tier, 1 = top crown
      const tierBottom = baseY - treeH * (0.04 + f * 0.68);
      const tierTop = tierBottom - treeH * (0.34 - f * 0.08);
      const halfW = baseW * 0.5 * (1.0 - f * 0.60) * (0.94 + rand() * 0.14);

      // Draw scalloped bough polygon (slightly curved drooping shoulders)
      ctx.fillStyle = shadeHex;
      ctx.beginPath();
      ctx.moveTo(cx, tierTop);
      // Right drooping bough edge with scalloped lobes
      ctx.quadraticCurveTo(cx + halfW * 0.52, lerp(tierTop, tierBottom, 0.58), cx + halfW, tierBottom);
      // Scalloped lower bough notches from right to left
      const scallops = Math.max(3, Math.round(5 - f * 2));
      for (let s = scallops; s > 0; s--) {
        const u0 = (s / scallops) * 2 - 1;
        const u1 = ((s - 1) / scallops) * 2 - 1;
        const midU = (u0 + u1) * 0.5;
        const notchY = tierBottom - treeH * (0.055 + rand() * 0.028) * (1 - f * 0.3);
        const dropY = tierBottom + treeH * 0.022;
        ctx.quadraticCurveTo(cx + midU * halfW, dropY, cx + u1 * halfW, notchY);
      }
      ctx.quadraticCurveTo(cx - halfW * 0.52, lerp(tierTop, tierBottom, 0.58), cx, tierTop);
      ctx.closePath();
      ctx.fill();

      // Sunlit right-side crown highlight wedge for layered forest depth
      ctx.fillStyle = litHex;
      ctx.beginPath();
      ctx.moveTo(cx, tierTop + 2);
      ctx.quadraticCurveTo(cx + halfW * 0.44, lerp(tierTop, tierBottom, 0.56), cx + halfW * 0.88, tierBottom - 3);
      ctx.quadraticCurveTo(cx + halfW * 0.25, tierBottom - 8, cx - halfW * 0.08, tierBottom - 6);
      ctx.closePath();
      ctx.fill();
    }
  };

  // Continuous undulating low evergreen hill-rim base anchored to the bottom edge.
  // Tapers cleanly down at u=0 and u=1 so card edges never form vertical walls.
  ctx.fillStyle = '#9db3bc';
  ctx.beginPath();
  ctx.moveTo(0, height);
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const edgeTaper = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.86, 1.0, u));
    const wave =
      Math.sin(u * Math.PI * 6 + 0.5) * 14 +
      Math.cos(u * Math.PI * 13 - 0.8) * 7;
    const ridgeY = height - edgeTaper * (68 + wave);
    ctx.lineTo(u * width, ridgeY);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  // Seven overlapping spruce crowns arranged in an organic arched cluster
  // (taller toward center, lower at flanks so zero rectangular corners appear)
  const clumps = [
    { x: 66,  h: 112, w: 96,  s: 101 },
    { x: 126, h: 162, w: 122, s: 202 },
    { x: 194, h: 146, w: 116, s: 303 },
    { x: 256, h: 204, w: 138, s: 404 },
    { x: 320, h: 158, w: 120, s: 505 },
    { x: 384, h: 168, w: 124, s: 606 },
    { x: 444, h: 108, w: 94,  s: 707 },
  ];

  // Neutral cool haze shades so instanceColor (#38535c..#4d6974) tints cleanly
  for (let i = 0; i < clumps.length; i++) {
    const c = clumps[i];
    const shadeHex = i % 2 === 0 ? '#a4bcc6' : '#96afb9';
    const litHex = i % 2 === 0 ? '#cedee4' : '#c2d5dc';
    drawCrispSpruce(c.x, height + 2, c.h, c.w, shadeHex, litHex, c.s);
  }

  // Enforce clean crisp binary alpha cutout (no semi-transparent fringes)
  const img = ctx.getImageData(0, 0, width, height);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = data[i + 3] >= 122 ? 255 : 0;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Alpine Mountain Ring Mesh Builder
// ---------------------------------------------------------------------------
/**
 * Builds an elliptical 360° sculpted mountain ring around `center`.
 *
 * The inner/outer radii are parameterized cleanly so the ring wraps around
 * the 720m-long trail corridor (z = 0..720, x = -45..45) without ever clipping
 * the playable run, while framing an epic Whistler/Swiss Alps vista ahead.
 */
function buildMountainRingMesh(THREE, config) {
  const {
    name,
    center,
    radialSegments,
    angularSegments,
    innerRadiusX,
    innerRadiusZ,
    outerRadiusX,
    outerRadiusZ,
    baseY,
    peakHeight,
    ridgeFreq,
    ridgeOctaves,
    seed,
    snowStartAlt,
    snowFullAlt,
    forestEndAlt,
    alpenglowStrength,
    sunDir,
    detailTexture,
    bumpTexture,
    bumpScale,
    layerType = 'far', // 'near' | 'mid' | 'far'
    atmospherePreset = ALPINE_ATMOSPHERE_PRESETS['golden-alpine'],
    hazeDistScale = 1.0,
  } = config;

  const isNear = layerType === 'near';
  const isMid = layerType === 'mid';
  const isFar = layerType === 'far';
  const layerPal = atmospherePreset.layers[layerType] || atmospherePreset.layers.far;

  const vertsPerRing = angularSegments + 1;
  const ringCount = radialSegments + 1;
  const vertexCount = ringCount * vertsPerRing;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);
  const snowMasks = new Float32Array(vertexCount);
  const indices = [];

  // 3-layer atmospheric aerial perspective palettes driven by atmosphere preset
  const colForestLow = new THREE.Color(layerPal.forestLow);
  const colForestHigh = new THREE.Color(layerPal.forestHigh);
  const colRockShadow = new THREE.Color(layerPal.rockShadow);
  const colRockMid = new THREE.Color(layerPal.rockMid);
  const colRockSun = new THREE.Color(layerPal.rockSun);
  const colSnowShade = new THREE.Color(layerPal.snowShade);
  const colSnowSun = new THREE.Color(layerPal.snowSun);
  const colAlpenglow = new THREE.Color(layerPal.alpenglow);
  const colValleyFog = new THREE.Color(layerPal.hazeColor);
  const colValleyFogWarm = new THREE.Color(atmospherePreset.mistWarm);

  const tempColor = new THREE.Color();
  const tempRock = new THREE.Color();
  const tempSnow = new THREE.Color();

  for (let r = 0; r <= radialSegments; r++) {
    const v = r / radialSegments; // 0 = inner skirt, 1 = outer flank

    // Asymmetric ridge envelope: steep dramatic inner crag face, sharp crest around v=0.52,
    // sweeping outer slope so silhouettes feel genuinely 3D from every angle.
    let profile;
    if (v < 0.52) {
      profile = smoothstep(0.0, 0.52, v);
      profile = Math.pow(profile, isNear ? 0.96 : isMid ? 0.94 : 0.92);
    } else {
      profile = 1.0 - smoothstep(0.52, 1.0, v) * 0.64;
    }

    const rx = lerp(innerRadiusX, outerRadiusX, v);
    const rz = lerp(innerRadiusZ, outerRadiusZ, v);

    for (let a = 0; a <= angularSegments; a++) {
      const u = a / angularSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      // Periodic sampling coordinates so seam at theta=0 / 2pi matches perfectly
      const nx = cosT * ridgeFreq;
      const ny = sinT * ridgeFreq;
      const radOffset = v * 0.95;

      // Domain warping breaks repetitive peak spacing for natural Dolomites massifs
      const warpAngle = (fbm2(nx * 0.78 + 2.1, ny * 0.78 - 1.4, 3, 2.0, 0.5, seed + 211) - 0.5) * 0.92;
      const wnx = cosT * ridgeFreq + Math.cos(theta + warpAngle) * (isNear ? 0.22 : 0.52);
      const wny = sinT * ridgeFreq + Math.sin(theta + warpAngle) * (isNear ? 0.22 : 0.52);

      // Broad massif silhouette envelope with natural alpine cols/saddles between towers
      const massifNoise = fbm2(wnx * 0.56 - 3.4, wny * 0.56 + 2.7, 4, 2.0, 0.52, seed + 307);
      const massifPlateau = smoothstep(0.20, 0.78, massifNoise);
      const colNoise = fbm2(nx * 0.80 + 5.2, ny * 0.80 - 3.1, 3, 2.02, 0.50, seed + 457);
      const saddleMask = lerp(0.50, 1.16, smoothstep(0.18, 0.82, colNoise));

      // v53.2: Sharpen ridged multifractal on mid/far rings to eliminate rounded domes
      const rawRidged = ridgedFbm2(
        wnx * (1 + radOffset * 0.55),
        wny * (1 + radOffset * 0.55),
        ridgeOctaves,
        2.12,
        0.53,
        seed
      );
      const sharpRidge = Math.pow(Math.max(rawRidged, 0.0001), isNear ? 0.84 : isMid ? 1.20 : 1.28);

      let ridgeShape;
      if (isNear) {
        ridgeShape = lerp(sharpRidge, massifPlateau, 0.24);
      } else {
        // Angular jagged alpine massifs with crisp crest spurs breaking up broad humps
        const combined = lerp(sharpRidge, massifPlateau, isMid ? 0.10 : 0.08);
        ridgeShape = combined + Math.max(0, sharpRidge - 0.52) * (isMid ? 0.26 : 0.30);
      }

      // Secondary macro rock mass + high-frequency crags & angular radial peak spurs
      const secondary = fbm2(nx * 1.65 + 4.2, ny * 1.65 - 1.9, 4, 2.02, 0.50, seed + 77);
      const crags = ridgedFbm2(wnx * 3.15 - 2.7, wny * 3.15 + 5.1, 4, 2.14, 0.53, seed + 613);
      const peakSpurs = ridgedFbm2(
        wnx * 5.20 + radOffset * 1.4 + 3.1,
        wny * 5.20 - radOffset * 1.4 - 2.3,
        3,
        2.16,
        0.52,
        seed + 829
      );
      const angularSpur = Math.pow(Math.max(peakSpurs, 0.0001), 1.35);

      // Subtle terraced ledges (reduced on mid/far so slopes don't read as horizontally banded humps)
      const strataWave = ridgeShape * 5.0;
      const terraced = (Math.floor(strataWave) + smoothstep(0.18, 0.82, strataWave - Math.floor(strataWave))) / 5.0;
      ridgeShape = lerp(ridgeShape, terraced, isNear ? 0.10 : 0.07);

      // Glacial cirque carving on mid/far inner amphitheater faces
      let cirqueCarve = 0;
      if (!isNear) {
        const bowlBand = smoothstep(0.16, 0.36, v) * (1.0 - smoothstep(0.42, 0.66, v));
        const cirqueMask = ridgedFbm2(wnx * 1.35 + 1.3, wny * 1.35 - 0.8, 3, 2.08, 0.52, seed + 911);
        const bowl = smoothstep(0.28, 0.78, 1.0 - cirqueMask);
        cirqueCarve = bowl * bowlBand * 0.34;
      }

      // Dramatic macro silhouette framing: towering massif straight ahead (+Z, sinT > 0)
      const vistaBoost = 1.0 + Math.max(0, sinT) * (isNear ? 0.14 : isMid ? 0.24 : 0.32);
      const flankDrama = 1.0 + Math.pow(Math.abs(cosT), 2.0) * (isNear ? 0.12 : 0.18);
      const valleySlope = lerp(24, -18, clamp((sinT + 1) * 0.5, 0, 1));

      const massifBlend = isNear
        ? 0.56 + ridgeShape * 0.90 + (secondary - 0.5) * 0.24 + (crags - 0.42) * 0.16 + (angularSpur - 0.36) * 0.08
        : (0.48 + ridgeShape * 0.88 + (secondary - 0.5) * 0.18 + (crags - 0.42) * 0.30 + (angularSpur - 0.34) * 0.24) * saddleMask - cirqueCarve;
      const radialDetail = clamp(massifBlend, 0.26, 1.72);
      let y = baseY + valleySlope + profile * peakHeight * radialDetail * vistaBoost * flankDrama;

      if (r === 0) {
        y = Math.min(y, baseY + valleySlope - 35);
      }

      // Stronger angular buttress displacement so flanks break into crisp alpine facets
      const jitterR = ((secondary - 0.5) * (isNear ? 22 : 30) + (crags - 0.45) * (isNear ? 14 : 32) + (angularSpur - 0.38) * (isNear ? 6 : 22)) * profile;
      const x = cosT * (rx + jitterR);
      const z = sinT * (rz + jitterR);

      const idx = r * vertsPerRing + a;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = u * 2.0;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let r = 0; r < radialSegments; r++) {
    for (let a = 0; a < angularSegments; a++) {
      const i0 = r * vertsPerRing + a;
      const i1 = i0 + 1;
      const i2 = (r + 1) * vertsPerRing + a;
      const i3 = i2 + 1;

      indices.push(i0, i2, i1);
      indices.push(i1, i2, i3);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const normals = geometry.attributes.normal.array;

  // High-contrast Golden Hour altitude + slope + strata + sun-aspect vertex coloring
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];

    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];

    const slopeUp = clamp(ny, 0, 1);
    const sunDot = nx * sunDir.x + ny * sunDir.y + nz * sunDir.z;
    const sunFacing = clamp(sunDot, 0, 1);
    const noiseVar = fbm2(x * 0.015, z * 0.015, 4, 2.05, 0.52, seed + 333);
    // v53.2: Tilt strata with x/z so rock veins don't form flat horizontal stripes across domes
    const strataRaw = Math.sin(y * 0.14 + (x * 0.022 - z * 0.018) + noiseVar * 7.2) * 0.5 + 0.5;
    const strataBand = smoothstep(0.28, 0.74, strataRaw);
    const fineCrevice = ridgedFbm2(x * 0.038 + y * 0.012, z * 0.038 - y * 0.012, 3, 2.15, 0.54, seed + 719);

    // 1. Forest / valley base layer (cool pine-teal near, slate-violet mid/far)
    const forestMix = smoothstep(baseY - 12, forestEndAlt, y);
    tempColor.copy(colForestLow).lerp(colForestHigh, forestMix * 0.9);

    // 2. Crisp carved alpine granite / limestone cliffs with sharp warm-cool split
    const rockFactorByAlt = smoothstep(forestEndAlt - 24, forestEndAlt + 18, y + (noiseVar - 0.5) * 32);
    const rockFactorBySlope = 1.0 - smoothstep(0.54, 0.74, slopeUp);
    const rockBlend = clamp(
      Math.max(rockFactorByAlt, rockFactorBySlope * smoothstep(baseY + 6, baseY + 52, y)),
      0,
      1
    );
    const rockShade = clamp(
      sunFacing * 0.68 + strataBand * 0.06 + (fineCrevice - 0.36) * 0.52,
      0,
      1
    );
    tempRock.copy(colRockShadow).lerp(colRockMid, smoothstep(0.14, 0.48, rockShade));
    tempRock.lerp(colRockSun, smoothstep(0.52, 0.86, rockShade));
    tempColor.lerp(tempRock, rockBlend);

    // 3. Snowfields broken up by diagonal couloirs & crag crevices instead of horizontal bands
    const snowAlt = y + (slopeUp - 0.55) * (isNear ? 96 : 112) + (noiseVar - 0.5) * 48 + (fineCrevice - 0.5) * 34 + (strataBand - 0.5) * 6;
    const snowByAlt = smoothstep(snowStartAlt, snowFullAlt - 12, snowAlt);
    const snowBySlope = smoothstep(isNear ? 0.38 : 0.40, isNear ? 0.58 : 0.58, slopeUp + (fineCrevice - 0.5) * (isNear ? 0.08 : 0.14));
    const snowBlend = clamp(snowByAlt * snowBySlope, 0, 1);
    snowMasks[i] = snowBlend;
    tempSnow.copy(colSnowShade).lerp(colSnowSun, smoothstep(0.10, 0.62, sunFacing));
    tempColor.lerp(tempSnow, snowBlend);

    const valleyBaseFactor = (1.0 - smoothstep(baseY - 24, baseY + (isFar ? 84 : isMid ? 64 : 42), y));
    const baseMistMix = valleyBaseFactor * (isFar ? 0.52 : isMid ? 0.38 : 0.22);
    const baseMistTint = tempRock.copy(colValleyFog).lerp(colValleyFogWarm, clamp(sunFacing * 0.45, 0, 0.45));

    // 4. Subtle Golden Hour alpenglow without washing sunlit white snow to peach
    const glowAlt = smoothstep(isNear ? forestEndAlt : snowStartAlt - 28, snowFullAlt + 32, y);
    const glowMask = glowAlt * smoothstep(isFar ? 0.14 : 0.18, 0.82, sunFacing) * alpenglowStrength;
    tempColor.lerp(colAlpenglow, clamp(glowMask, 0, isFar ? 0.24 : isMid ? 0.20 : 0.14));

    // 5. Soft height-based valley mist blend at mountain bases so ridges dissolve seamlessly
    tempColor.lerp(baseMistTint, baseMistMix);

    colors[i * 3] = tempColor.r;
    colors[i * 3 + 1] = tempColor.g;
    colors[i * 3 + 2] = tempColor.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSnowMask', new THREE.BufferAttribute(snowMasks, 1));

  const useNodePeaks = isNodeRendererActive();
  let material = useNodePeaks ? null : new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: detailTexture || null,
    bumpMap: bumpTexture || null,
    bumpScale: bumpTexture ? bumpScale : 0,
    roughness: isNear ? 0.95 : isMid ? 0.97 : 0.98,
    metalness: 0.0,
    envMapIntensity: isNear ? 1.0 : 0.0,
    fog: false, // Controlled custom 3-layer aerial perspective below
    side: THREE.BackSide,
  });

  // Per-layer atmospheric aerial perspective parameters driven by preset
  const baseMinDist = isNear ? 210 : isMid ? 290 : 360;
  const baseMaxDist = isNear ? 600 : isMid ? 760 : 960;
  const hazeConfig = {
    key: `alpine-peaks-v20-${layerType}-${atmospherePreset.id}`,
    hazeColor: layerPal.hazeColor,
    warmColor: layerPal.warmColor,
    mistCool: atmospherePreset.mistCool ?? layerPal.hazeColor,
    mistWarm: atmospherePreset.mistWarm ?? layerPal.warmColor,
    minDist: baseMinDist * hazeDistScale,
    maxDist: baseMaxDist * hazeDistScale,
    minHaze: layerPal.minHaze,
    maxHaze: layerPal.maxHaze,
    snowThresh: layerPal.snowThresh,
    sunBoost: layerPal.sunBoost,
    snowBase: layerPal.snowBase || [0.95, 0.85, 0.78],
    rimStrength: isMid ? 0.95 : isFar ? 0.80 : 0.50,
    valleyFogBase: baseY,
    valleyFogHeight: isFar ? 148.0 : isMid ? 122.0 : 86.0,
    valleyFogMax: isFar ? 0.76 : isMid ? 0.58 : 0.34,
  };

  if (useNodePeaks) {
    material = createAlpinePeaksTSL({
      detailTexture,
      bumpTexture,
      bumpScale,
      roughness: isNear ? 0.95 : isMid ? 0.97 : 0.98,
      envMapIntensity: isNear ? 1.0 : 0.0,
      hazeConfig,
      sunDir,
    });
  } else {
    material.customProgramCacheKey = () => hazeConfig.key;
  }
  if (!useNodePeaks) material.onBeforeCompile = (shader) => {
    shader.uniforms.uAlpineHazeColor = { value: new THREE.Color(hazeConfig.hazeColor) };
    shader.uniforms.uAlpineWarmHaze = { value: new THREE.Color(hazeConfig.warmColor) };
    shader.uniforms.uValleyMistCool = { value: new THREE.Color(hazeConfig.mistCool) };
    shader.uniforms.uValleyMistWarm = { value: new THREE.Color(hazeConfig.mistWarm) };
    shader.uniforms.uAlpineSunDir = { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z) };
    shader.uniforms.uHazeParams = {
      value: new THREE.Vector4(hazeConfig.minDist, hazeConfig.maxDist, hazeConfig.minHaze, hazeConfig.maxHaze),
    };
    shader.uniforms.uSnowBoost = {
      value: new THREE.Vector2(hazeConfig.snowThresh, hazeConfig.sunBoost),
    };
    shader.uniforms.uAlpineSnowBase = {
      value: new THREE.Vector3(hazeConfig.snowBase[0], hazeConfig.snowBase[1], hazeConfig.snowBase[2]),
    };
    shader.uniforms.uAltClearRange = {
      value: new THREE.Vector2(baseY + 110.0, baseY + 290.0),
    };
    shader.uniforms.uValleyFogParams = {
      value: new THREE.Vector4(hazeConfig.valleyFogBase, hazeConfig.valleyFogHeight, hazeConfig.valleyFogMax, hazeConfig.rimStrength),
    };
    material.userData._alpineShader = shader;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSnowMask;
        varying float vSnowMask;
        varying float vAlpineLocalY;
        varying float vAlpineViewDist;
        varying vec3 vAlpineWorldDir;
        varying vec3 vAlpineWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 _alpineWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          _alpineWp = instanceMatrix * _alpineWp;
        #endif
        _alpineWp = modelMatrix * _alpineWp;
        vSnowMask = aSnowMask;
        vAlpineLocalY = transformed.y;
        vAlpineViewDist = length(mvPosition.xyz);
        vAlpineWorldDir = normalize(_alpineWp.xyz - cameraPosition);
        vAlpineWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uAlpineHazeColor;
        uniform vec3 uAlpineWarmHaze;
        uniform vec3 uValleyMistCool;
        uniform vec3 uValleyMistWarm;
        uniform vec3 uAlpineSunDir;
        uniform vec4 uHazeParams;
        uniform vec2 uSnowBoost;
        uniform vec3 uAlpineSnowBase;
        uniform vec2 uAltClearRange;
        uniform vec4 uValleyFogParams;
        varying float vSnowMask;
        varying float vAlpineLocalY;
        varying float vAlpineViewDist;
        varying vec3 vAlpineWorldDir;
        varying vec3 vAlpineWorldNormal;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float _alpineSnowMask = clamp(vSnowMask, 0.0, 1.0);
        #if defined( USE_COLOR )
          float _nDotS = clamp(dot(normalize(vAlpineWorldNormal), normalize(uAlpineSunDir)), 0.0, 1.0);
          vec3 _snowShadowCol = mix(vec3(0.42, 0.54, 0.72), uAlpineSnowBase * vec3(0.46, 0.58, 0.78), 0.35);
          vec3 _snowSunCol = mix(vec3(1.0, 0.94, 0.84), uAlpineSnowBase * vec3(1.16, 1.08, 0.96), 0.30);
          vec3 _cleanSnow = mix(_snowShadowCol, _snowSunCol, smoothstep(0.06, 0.58, _nDotS));
          _cleanSnow = mix(_cleanSnow, clamp(vColor.rgb * 1.08, 0.0, 1.0), 0.24);
          diffuseColor.rgb = mix(diffuseColor.rgb, _cleanSnow, _alpineSnowMask * 0.92);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 _alpineBaseNormal = normal;
        #include <normal_fragment_maps>
        #if defined( USE_COLOR )
          // Keep bump crisp on nearby carved granite while fading out on grazing mid/far ridges and snow
          float _bumpFade = 1.0 - smoothstep(280.0, 750.0, vAlpineViewDist);
          normal = normalize(mix(_alpineBaseNormal, normal, _bumpFade * (1.0 - _alpineSnowMask * 0.92)));
        #endif`
      )
      .replace(
        '#include <fog_fragment>',
        `// True vertical height-fog + 3-layer aerial perspective + sunlit golden ridge rims
        vec3 _viewDirN = normalize(vAlpineWorldDir);
        vec3 _sunDirN = normalize(uAlpineSunDir);
        vec3 _wNormN = normalize(vAlpineWorldNormal);
        float _alpineDistT = smoothstep(uHazeParams.x, uHazeParams.y, vAlpineViewDist);
        // Low valley bases dissolve softly into glowing valley mist instead of terminating abruptly
        float _valleyBaseT = 1.0 - smoothstep(uValleyFogParams.x - 18.0, uValleyFogParams.x + uValleyFogParams.y, vAlpineLocalY);
        float _valleyMistMask = _valleyBaseT * _valleyBaseT;
        float _summitClear = smoothstep(uAltClearRange.x, uAltClearRange.y, vAlpineLocalY);
        float _sDot = clamp(dot(_viewDirN, _sunDirN), 0.0, 1.0);
        float _sunScatter = pow(_sDot, 2.0) * 0.58 + pow(_sDot, 5.5) * 0.42;
        // Grazing Mie rim glow on sunlit ridgelines and high crests (golden on mid, sunset alpenglow on far)
        float _grazing = pow(1.0 - clamp(abs(dot(_wNormN, _viewDirN)), 0.0, 1.0), 2.4);
        float _sunFace = smoothstep(0.08, 0.78, dot(_wNormN, _sunDirN));
        float _rimGlow = _grazing * (0.28 + 0.72 * _sunFace) * pow(_sDot, 1.45) * (0.40 + 0.60 * _summitClear) * (0.14 + uSnowBoost.y * 0.24) * uValleyFogParams.w;
        vec3 _layerHaze = mix(uAlpineHazeColor, uAlpineWarmHaze, clamp(_sunScatter * (0.46 + uSnowBoost.y), 0.0, 0.90));
        vec3 _valleyGlow = mix(uValleyMistCool, uValleyMistWarm, clamp(_sunScatter * 0.85, 0.0, 0.92));
        float _distHaze = mix(uHazeParams.z, uHazeParams.w, _alpineDistT);
        // Preserve crisp summits against sky while smoothly submerging valley bases in glowing mist
        float _aerialFactor = clamp(_distHaze * mix(1.0, 0.28, _summitClear), 0.0, 0.68);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, _layerHaze, _aerialFactor);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, _valleyGlow, clamp(_valleyMistMask * uValleyFogParams.z, 0.0, 0.88));
        gl_FragColor.rgb += uAlpineWarmHaze * _rimGlow;`
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(center.x, 0, center.z);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  return { mesh, geometry, material };
}

// ---------------------------------------------------------------------------
// Sculpted 3D Volumetric Golden Hour Cloud Banks (Single InstancedMesh)
// ---------------------------------------------------------------------------
function buildAlpineClouds(THREE, options) {
  const {
    center,
    cloudCount = 24,
    seed = 8842,
    sunDir,
    radiusScale = 1.0,
    atmospherePreset = ALPINE_ATMOSPHERE_PRESETS['golden-alpine'],
    enabled = false,
  } = options;

  // Smooth Golden Hour fBM sky-dome clouds replace 3D puff blobs: skip GPU allocation when disabled
  if (!enabled) {
    const cloudGroup = new THREE.Group();
    cloudGroup.name = 'AlpineVolumetricCloudsGroup';
    cloudGroup.position.set(center.x, 0, center.z);
    return { mesh: cloudGroup, instancedMeshes: [], geometry: null, materials: [], cloudData: [], dummy: null };
  }

  const rand = mulberry32(seed);
  const cloudPal = atmospherePreset.clouds || ALPINE_ATMOSPHERE_PRESETS['golden-alpine'].clouds;

  // Sculpted low-poly cumulus puff geometry: subdivided icosahedron with organic
  // billowing displacement and flattened underside so clouds sit with grounded volume.
  const geometry = new THREE.IcosahedronGeometry(1, 2);
  const posAttr = geometry.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);

    const n = fbm2(x * 1.45 + 3.1, z * 1.45 - 1.7 + y * 0.9, 3, 2.0, 0.5, seed + 91);
    const disp = 0.86 + n * 0.30;
    x *= disp;
    z *= disp;
    // Gently flatten underside for classic fair-weather alpine cumulus shelves
    if (y < 0) {
      y *= 0.48 + (n * 0.14);
    } else {
      y *= 0.92 + (n * 0.24);
    }
    posAttr.setXYZ(i, x, y, z);
  }
  geometry.computeVertexNormals();

  // Group puffs into sculpted multi-lobe cumulus banks around the upper alpine horizon
  const bankCount = clamp(Math.round(cloudCount * 0.65), 14, 22);
  const cloudData = [];
  const dummy = new THREE.Object3D();
  const safeRadiusScale = clamp(radiusScale, 1.0, 3.0);

  for (let b = 0; b < bankCount; b++) {
    const angle = (b / bankCount) * Math.PI * 2 + (rand() - 0.5) * 0.36;
    const dist = (480 + rand() * 380) * safeRadiusScale;
    const bx = Math.cos(angle) * dist * 1.16;
    const bz = Math.sin(angle) * dist * 1.22;
    const by = 290 + rand() * 92; // High above peak silhouettes, receding cleanly

    const bankWidth = (88 + rand() * 68) * lerp(1.0, safeRadiusScale, 0.45);
    const bankHeight = 26 + rand() * 22;
    const speed = 2.6 + rand() * 3.8; // Gentle high-altitude breeze (m/s)
    const phase = rand() * Math.PI * 2;
    const puffCount = 4 + Math.floor(rand() * 3); // 4–6 sculpted overlapping puffs per bank

    for (let p = 0; p < puffCount; p++) {
      // Spread puffs organically in a tiered bank (taller center turrets, softer flanks)
      const spreadT = puffCount > 1 ? p / (puffCount - 1) - 0.5 : 0;
      const ox = spreadT * bankWidth * (0.95 + rand() * 0.28);
      const oy = (1.0 - Math.abs(spreadT) * 1.55) * bankHeight * 0.65 + (rand() - 0.3) * 8;
      const oz = (rand() - 0.5) * bankWidth * 0.34;

      const scaleX = (36 + rand() * 34) * (1.0 - Math.abs(spreadT) * 0.32) * lerp(1.0, safeRadiusScale, 0.35);
      const scaleY = (18 + rand() * 18) * (1.0 - Math.abs(spreadT) * 0.22);
      const scaleZ = (28 + rand() * 26) * (1.0 - Math.abs(spreadT) * 0.25) * lerp(1.0, safeRadiusScale, 0.35);

      cloudData.push({
        baseX: bx + ox,
        x: bx + ox,
        y: by + oy,
        z: bz + oz,
        sx: scaleX,
        sy: scaleY,
        sz: scaleZ,
        rotY: angle + (rand() - 0.5) * 0.8,
        speed,
        wrapX: 960 * safeRadiusScale,
        phase,
      });
    }
  }

  const material = (isNodeRendererActive() && createAlpineCloudsTSL(cloudPal, sunDir)) || new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize() },
      uTopColor: { value: new THREE.Color(cloudPal.topColor) },
      uRimColor: { value: new THREE.Color(cloudPal.rimColor) },
      uShadowColor: { value: new THREE.Color(cloudPal.shadowColor) },
      uMidColor: { value: new THREE.Color(cloudPal.midColor) },
      uHazeColor: { value: new THREE.Color(cloudPal.hazeColor) },
      uWarmHazeColor: { value: new THREE.Color(cloudPal.warmHazeColor) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vLocalY;
      void main() {
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        mat3 instNormalMat = mat3(modelMatrix) * mat3(instanceMatrix);
        vWorldNormal = normalize(instNormalMat * normal);
        vLocalY = position.y;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uTopColor;
      uniform vec3 uRimColor;
      uniform vec3 uShadowColor;
      uniform vec3 uMidColor;
      uniform vec3 uHazeColor;
      uniform vec3 uWarmHazeColor;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying float vLocalY;

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 viewDirOut = -V;

        // Soft wrap diffuse so sculpted puffs read as puffy volumetric billows
        float nDotL = dot(N, L);
        float wrapLit = smoothstep(-0.35, 0.85, nDotL);
        float heightGrad = smoothstep(-0.45, 0.72, vLocalY * 0.65 + N.y * 0.55);

        // Cool violet undersides -> rose-mauve midtones -> warm cream-gold sunlit tops
        vec3 baseCol = mix(uShadowColor, uMidColor, smoothstep(0.05, 0.58, heightGrad * 0.7 + wrapLit * 0.3));
        baseCol = mix(baseCol, uTopColor, smoothstep(0.38, 0.92, wrapLit * 0.68 + heightGrad * 0.32));

        // Golden Hour sunlit rim / forward Mie-like scatter silver lining
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.4);
        float sunForward = pow(max(dot(viewDirOut, L), 0.0), 2.5);
        float rimLit = fresnel * (0.45 + 0.55 * smoothstep(-0.15, 0.75, nDotL));
        baseCol += uRimColor * (rimLit * 0.48 + sunForward * fresnel * 0.42);

        // Atmospheric distance integration so clouds sit organically behind peaks
        float dist = length(cameraPosition - vWorldPos);
        float distFade = smoothstep(420.0, 1080.0, dist) * 0.42;
        vec3 hazeTarget = mix(uHazeColor, uWarmHazeColor, pow(max(dot(viewDirOut, L), 0.0), 2.0) * 0.65);
        vec3 finalCol = mix(baseCol, hazeTarget, distFade);

        gl_FragColor = vec4(finalCol, 1.0);
      }
    `,
    side: THREE.FrontSide,
    depthWrite: true,
    fog: false,
  });

  const inst = new THREE.InstancedMesh(geometry, material, cloudData.length);
  inst.visible = false; // Smooth Golden Hour fBM sky-dome clouds replace 3D puff blobs
  inst.name = 'AlpineVolumetricClouds';
  inst.frustumCulled = false;
  inst.castShadow = false;
  inst.receiveShadow = false;

  for (let i = 0; i < cloudData.length; i++) {
    const c = cloudData[i];
    dummy.position.set(c.x, c.y, c.z);
    dummy.rotation.set(0, c.rotY, 0);
    dummy.scale.set(c.sx, c.sy, c.sz);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;

  const cloudGroup = new THREE.Group();
  cloudGroup.name = 'AlpineVolumetricCloudsGroup';
  cloudGroup.position.set(center.x, 0, center.z);
  cloudGroup.add(inst);

  return { mesh: cloudGroup, instancedMeshes: [inst], geometry, materials: [material], cloudData, dummy };
}

// ---------------------------------------------------------------------------
// Valley-Rim Distant Pine Silhouette Skirt (Disabled stub preserved)
// ---------------------------------------------------------------------------
function defaultTrailHeight(z, courseLength = 720, startY = 125, endY = 18) {
  const safeLen = Math.max(1, courseLength);
  const t = clamp(z / safeLen, 0, 1);
  return lerp(startY, endY, t);
}

function buildPineTreelineSkirt(THREE) {
  const empty = new THREE.Group();
  empty.name = 'AlpinePineTreelineSkirtDisabled';
  return { mesh: empty, geometry: null, material: null, texture: null };
}

// ---------------------------------------------------------------------------
// Seamless Dynamic Valley Mist Band (1 Draw Call, Zero Hard Seam)
// ---------------------------------------------------------------------------
function buildValleyMistRing(
  THREE,
  center,
  sunDir,
  atmospherePreset = ALPINE_ATMOSPHERE_PRESETS['golden-alpine'],
  scaleOpts = {}
) {
  const radiusXScale = clamp(scaleOpts.radiusXScale ?? 1.0, 1.0, 3.0);
  const radiusZScale = clamp(scaleOpts.radiusZScale ?? 1.0, 1.0, 3.0);
  const geometry = new THREE.CylinderGeometry(288, 256, 134, 64, 1, true);
  geometry.scale(1.06 * radiusXScale, 1.0, 1.56 * radiusZScale);

  const material = (isNodeRendererActive() && createValleyMistRingTSL(atmospherePreset, sunDir)) || new THREE.ShaderMaterial({
    uniforms: {
      uMistWarmColor: { value: new THREE.Color(atmospherePreset.mistWarm) },
      uMistCoolColor: { value: new THREE.Color(atmospherePreset.mistCool) },
      uSunDir: { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize() },
      uPeakOpacity: { value: atmospherePreset.mistPeakOpacity ?? 0.25 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldDirXZ;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDirXZ = normalize(vec3(wp.x - cameraPosition.x, 0.0, wp.z - cameraPosition.z));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uMistWarmColor;
      uniform vec3 uMistCoolColor;
      uniform vec3 uSunDir;
      uniform float uPeakOpacity;
      varying vec2 vUv;
      varying vec3 vWorldDirXZ;

      void main() {
        // Smooth vertical feathering to exact 0.0 at BOTH bottom and top edges
        float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.55, vUv.y);

        // Organic layered periodic wisps around the valley perimeter
        float theta = vUv.x * 6.28318530718;
        float wisp = 0.84 + 0.16 * (sin(theta * 3.0 + 0.7) * cos(theta * 2.0 - 0.4) * 0.7 + sin(theta * 7.0 - 1.2) * 0.3);

        // Directional Golden Hour horizon scatter toward sun azimuth
        vec2 sunXZ = normalize(uSunDir.xz + vec2(1e-5, 0.0));
        float sunAlign = pow(clamp(dot(normalize(vWorldDirXZ.xz), sunXZ), 0.0, 1.0), 2.4);

        // Blend cool rose-lavender base (#c8b4bc) into warm Golden Hour peach scatter (#e8bfa0)
        float warmFactor = clamp(sunAlign * 0.78 + smoothstep(0.25, 0.82, vUv.y) * 0.32, 0.0, 1.0);
        vec3 color = mix(uMistCoolColor, uMistWarmColor, warmFactor);
        float alpha = verticalFade * wisp * uPeakOpacity * (0.90 + sunAlign * 0.22);

        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'AlpineValleyMistBand';
  mesh.position.set(center.x, center.y + 44, center.z);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return { mesh, geometry, material };
}

// ---------------------------------------------------------------------------
// Layered Drifting Alpine Valley Mist Ribbons (valleyMistGroup)
// ---------------------------------------------------------------------------
function buildValleyMistRibbons(THREE, config) {
  const {
    center,
    sunDir,
    atmospherePreset = ALPINE_ATMOSPHERE_PRESETS['golden-alpine'],
    layers = [],
  } = config;

  const mistGroup = new THREE.Group();
  mistGroup.name = 'AlpineValleyMistRibbonsGroup';

  const ribbons = [];
  const geometries = [];
  const materials = [];

  // Slightly cooler alpine blue tint for shadowed valley mist base
  const baseCool = new THREE.Color(atmospherePreset.mistCool);
  const alpineBlueBias = new THREE.Color(0x6e85ab);
  const shadowCoolColor = baseCool.clone().lerp(alpineBlueBias, 0.34);

  for (let i = 0; i < layers.length; i++) {
    const spec = layers[i];
    const radialSegments = spec.segments ?? 56;
    const geometry = new THREE.CylinderGeometry(
      spec.topRadius,
      spec.bottomRadius,
      spec.height,
      radialSegments,
      1,
      true
    );
    geometry.scale(spec.scaleX, 1.0, spec.scaleZ);

    const material = (isNodeRendererActive() && createValleyMistRibbonTSL(atmospherePreset, shadowCoolColor, sunDir, spec)) || new THREE.ShaderMaterial({
      uniforms: {
        uMistWarmColor: { value: new THREE.Color(atmospherePreset.mistWarm) },
        uMistCoolColor: { value: shadowCoolColor.clone() },
        uSunDir: { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize() },
        uPeakOpacity: { value: spec.opacity },
        uQualityScale: { value: 1.0 },
        uTime: { value: 0.0 },
        uDriftSpeed: { value: spec.driftSpeed },
        uPhase: { value: spec.phase },
        uFreqA: { value: spec.freqA },
        uFreqB: { value: spec.freqB },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldDirXZ;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vec3 d = wp.xyz - cameraPosition;
          vWorldDirXZ = normalize(vec3(d.x, 0.0, d.z) + vec3(1e-5, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uMistWarmColor;
        uniform vec3 uMistCoolColor;
        uniform vec3 uSunDir;
        uniform float uPeakOpacity;
        uniform float uQualityScale;
        uniform float uTime;
        uniform float uDriftSpeed;
        uniform float uPhase;
        uniform float uFreqA;
        uniform float uFreqB;
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldDirXZ;

        void main() {
          // Smooth vertical height fade: feathered softly at both bottom and top edges
          float hFade = smoothstep(0.0, 0.34, vUv.y) * smoothstep(1.0, 0.40, vUv.y);
          hFade *= hFade * 0.35 + 0.65;

          // Periodic drifting multi-harmonic mist wisps (zero texture lookup, zero seam)
          float theta = vUv.x * 6.28318530718;
          float tA = uTime * uDriftSpeed + uPhase;
          float tB = -uTime * (uDriftSpeed * 0.63) + uPhase * 1.7;
          float wispA = 0.5 + 0.5 * sin(theta * uFreqA + tA + vUv.y * 2.2);
          float wispB = 0.5 + 0.5 * cos(theta * uFreqB + tB - vUv.y * 1.5);
          float wispC = 0.5 + 0.5 * sin(theta * (uFreqA + uFreqB) * 0.5 + tA * 0.45);
          float wisp = mix(0.42, 1.0, wispA * 0.50 + wispB * 0.32 + wispC * 0.18);

          // Soft camera distance fade so bands never slice harshly near the camera
          float camDist = length(vWorldPos - cameraPosition);
          float distFade = smoothstep(90.0, 260.0, camDist);

          // Warm peach scatter toward the sun, cool alpine blue in shadow
          vec2 sunXZ = normalize(uSunDir.xz + vec2(1e-5, 0.0));
          float sunAlign = clamp(dot(normalize(vWorldDirXZ.xz), sunXZ), 0.0, 1.0);
          float sunScatter = pow(sunAlign, 1.9);
          float crestLift = smoothstep(0.22, 0.85, vUv.y);
          vec3 col = mix(uMistCoolColor, uMistWarmColor, clamp(sunScatter * 0.82 + crestLift * 0.24 * sunAlign, 0.0, 0.94));

          float alpha = hFade * wisp * distFade * uPeakOpacity * uQualityScale * (0.86 + sunScatter * 0.30);
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.65));
        }
      `,
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = spec.name;
    mesh.position.set(center.x, spec.baseY, center.z);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = spec.renderOrder ?? 2;

    mistGroup.add(mesh);
    geometries.push(geometry);
    materials.push(material);
    ribbons.push({
      mesh,
      material,
      baseY: spec.baseY,
      baseOpacity: spec.opacity,
      followX: spec.followX,
      followY: spec.followY,
      followZ: spec.followZ,
      driftRotSpeed: spec.driftRotSpeed ?? 0.008,
      minQualityRank: spec.minQualityRank ?? 0, // 0=low, 1=medium, 2=high, 3=ultra
    });
  }

  return { group: mistGroup, ribbons, geometries, materials };
}

// ---------------------------------------------------------------------------
// Public Golden-Hour Alpine Sky Dome Factory (Pure 3D Vector, Zero Seam)
// ---------------------------------------------------------------------------
/**
 * Creates a seamless Golden-Hour Alpine Sky Dome with multi-layered Mie
 * scattering sun corona, warm golden-amber horizon haze (#ffb36b), and deep
 * alpine twilight indigo zenith (#1f2b4d). Uses pure 3D direction vectors
 * (no atan2 / equirectangular wrap) so there are zero horizon or azimuth seams.
 *
 * @param {object} THREE - Three.js namespace object.
 * @param {{x:number,y:number,z:number}} [sunDirection] - Optional sun direction vector.
 * @param {object} [options] - Optional overrides ({ radius }).
 * @returns {object} THREE.Mesh sky dome.
 */
export function createAlpineSkyDome(THREE, sunDirection, options = {}) {
  const preset = resolveAtmospherePreset(options);
  const skyPal = preset.sky;
  const courseLen = options.courseLength ?? options.finishZ ?? options.track?.manifest?.courseLength ?? 720;
  const defaultRadius = Math.max(1400, courseLen * 1.15);
  const radius = options.radius ?? defaultRadius;
  const sunVec = resolveSunDirection(THREE, sunDirection ?? {
    x: preset.sunDefault[0],
    y: preset.sunDefault[1],
    z: preset.sunDefault[2],
  });

  const skyGeo = new THREE.SphereGeometry(radius, 48, 28);
  const skyMat = (isNodeRendererActive() && createAlpineSkyDomeTSL(skyPal, sunVec)) || new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      zenithColor: { value: new THREE.Color(skyPal.zenithColor) },
      midColor: { value: new THREE.Color(skyPal.midColor) },
      horizonColor: { value: new THREE.Color(skyPal.horizonColor) },
      antiSunColor: { value: new THREE.Color(skyPal.antiSunColor) },
      groundColor: { value: new THREE.Color(skyPal.groundColor) },
      uBandTint: { value: new THREE.Vector3(skyPal.bandTint[0], skyPal.bandTint[1], skyPal.bandTint[2]) },
      uBandStrength: { value: skyPal.bandStrength ?? 1.0 },
      uMieWideTint: { value: new THREE.Vector3(skyPal.mieWideTint[0], skyPal.mieWideTint[1], skyPal.mieWideTint[2]) },
      uMieMidTint: { value: new THREE.Vector3(skyPal.mieMidTint[0], skyPal.mieMidTint[1], skyPal.mieMidTint[2]) },
      uMieTightTint: { value: new THREE.Vector3(skyPal.mieTightTint[0], skyPal.mieTightTint[1], skyPal.mieTightTint[2]) },
      uSunDiscTint: { value: new THREE.Vector3(skyPal.sunDiscTint[0], skyPal.sunDiscTint[1], skyPal.sunDiscTint[2]) },
      sunDir: { value: sunVec.clone() },
      uTime: { value: 0.0 },
      uCloudTime: { value: 0.0 },
      uUltraMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 zenithColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 antiSunColor;
      uniform vec3 groundColor;
      uniform vec3 uBandTint;
      uniform float uBandStrength;
      uniform vec3 uMieWideTint;
      uniform vec3 uMieMidTint;
      uniform vec3 uMieTightTint;
      uniform vec3 uSunDiscTint;
      uniform vec3 sunDir;
      uniform float uTime;
      uniform float uCloudTime;
      uniform float uUltraMode;
      varying vec3 vWorldDir;

      float skyCloudHash(vec2 p) {
        vec2 q = mod(floor(p), 289.0);
        return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float skyCloudNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(skyCloudHash(i), skyCloudHash(i + vec2(1.0, 0.0)), u.x),
          mix(skyCloudHash(i + vec2(0.0, 1.0)), skyCloudHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float skyCloudFbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          v += amp * skyCloudNoise(p);
          p = rot * p * 2.03 + vec2(7.3, 4.1);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sDir = normalize(sunDir);
        float h = dir.y;
        float sunAmt = max(dot(dir, sDir), 0.0);

        // Pure 3D-vector sky gradient: zero atan2 / UV seam artifacts
        vec3 warmHorizon = mix(antiSunColor, horizonColor, 0.35 + 0.65 * pow(sunAmt, 1.35));
        vec3 col;
        if (h >= 0.0) {
          float tMid = smoothstep(0.0, 0.25, h);
          float tTop = smoothstep(0.18, 0.80, h);
          col = mix(warmHorizon, midColor, tMid);
          col = mix(col, zenithColor, tTop);
        } else {
          col = mix(warmHorizon, groundColor, smoothstep(0.0, -0.34, h));
        }

        // Rayleigh horizon haze belt (tinted by atmosphere preset)
        float horizonBand = exp(-abs(h) * 6.8);
        float ultraDepth = 1.0 + uUltraMode * 0.04;
        col += uBandTint * (uBandStrength * ultraDepth) * horizonBand * (0.16 + 0.34 * pow(sunAmt, 2.0));

        // Crisp multi-layered Mie scattering sun corona + luminous solar core
        float visMask = smoothstep(-0.08, 0.05, h);
        float mieWide = pow(sunAmt, 4.5) * 0.28 * (1.0 + uUltraMode * 0.05);
        float mieMid = pow(sunAmt, 22.0) * 0.46 * (1.0 + uUltraMode * 0.05);
        float mieTight = pow(sunAmt, 96.0) * 0.78 * (1.0 + uUltraMode * 0.04);
        float sunDisc = smoothstep(0.9983, 0.9995, sunAmt);

        col += uMieWideTint * mieWide * visMask;
        col += uMieMidTint * mieMid * visMask;
        col += uMieTightTint * mieTight * visMask;
        col += uSunDiscTint * sunDisc * 2.2 * smoothstep(-0.01, 0.02, h);

        // Gently enrich warm sunset amber-violet saturation
        float skyLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = max(mix(vec3(skyLum), col, 1.08 + uUltraMode * 0.05), vec3(0.0));

        // Drifting high-altitude alpine cirrus/cumulus wisps synced via uCloudTime
        if (h > 0.03) {
          float cScale = 1.15 / max(h + 0.14, 0.14);
          vec2 cUV = dir.xz * cScale + vec2(uCloudTime * 0.0045, uCloudTime * 0.0018);
          float cBase = skyCloudFbm(cUV * 0.85 + vec2(2.4, -1.7));
          float cWisp = skyCloudFbm(vec2(cUV.x * 2.1, cUV.y * 0.9) + vec2(-1.3, 3.1));
          float cField = cBase * 0.65 + cWisp * 0.35;
          float cDensity = smoothstep(0.45, 0.74, cField);
          cDensity *= smoothstep(0.03, 0.14, h) * (1.0 - smoothstep(0.68, 0.96, h));
          if (cDensity > 0.001) {
            float fwd = pow(sunAmt, 3.0);
            vec3 cLit = mix(horizonColor, uSunDiscTint, 0.32 + 0.44 * fwd);
            vec3 cShade = antiSunColor * 0.68;
            vec3 cCol = mix(cShade, cLit, 0.30 + 0.58 * fwd);
            float cOpacity = cDensity * (0.46 + uUltraMode * 0.12);
            col = mix(col, cCol, clamp(cOpacity, 0.0, 0.88));
          }
        }

        // Soft highlight roll-off to prevent flat white clipping near horizon/peaks
        col = col / (1.0 + max(col - 0.85, 0.0) * 0.45);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.name = `AlpineSkyDome_${preset.id}`;
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = 10;
  return skyMesh;
}

// ---------------------------------------------------------------------------
// Public Outdoor Alpine IBL Environment Scene Factory (Preset-Aware Split)
// ---------------------------------------------------------------------------
/**
 * Creates an outdoor alpine environment THREE.Scene suitable for
 * `pmrem.fromScene(createAlpineIBLScene(THREE, sunDir, { atmosphere }), 0.04)`.
 *
 * @param {object} THREE - Three.js namespace object (zero bare imports).
 * @param {{x:number,y:number,z:number}} [sunDirection] - Optional sun direction vector.
 * @param {object|string} [options] - Optional preset name or `{ atmosphere, preset }`.
 * @returns {object} THREE.Scene ready for PMREMGenerator.fromScene().
 */
export function createAlpineIBLScene(THREE, sunDirection, options = {}) {
  const preset = resolveAtmospherePreset(options);
  const iblPal = preset.ibl;
  const scene = new THREE.Scene();
  scene.name = `AlpineIBLScene_${preset.id}`;

  const sunDir = resolveSunDirection(THREE, sunDirection ?? {
    x: preset.sunDefault[0],
    y: preset.sunDefault[1],
    z: preset.sunDefault[2],
  });

  const colZenith = new THREE.Color(iblPal.zenith);
  const colMidSky = new THREE.Color(iblPal.midSky);
  const colUpperHaze = new THREE.Color(iblPal.upperHaze);
  const colHorizonCool = new THREE.Color(iblPal.horizonCool);
  const colHorizonWarm = new THREE.Color(iblPal.horizonWarm);
  const colGround = new THREE.Color(iblPal.ground);
  const colSunAmber = new THREE.Color(iblPal.sunAmber);
  const colSunCore = new THREE.Color(iblPal.sunCore);
  const tempColor = new THREE.Color();
  const tempHorizon = new THREE.Color();

  const radius = 40;
  const domeGeo = new THREE.SphereGeometry(radius, 36, 24);
  const posAttr = domeGeo.attributes.position;
  const vertexCount = posAttr.count;
  const colors = new Float32Array(vertexCount * 3);

  const vDir = new THREE.Vector3();
  const sunXZLen = Math.hypot(sunDir.x, sunDir.z) || 1;
  const sunHorizX = sunDir.x / sunXZLen;
  const sunHorizZ = sunDir.z / sunXZLen;

  for (let i = 0; i < vertexCount; i++) {
    vDir.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)).normalize();
    const y = vDir.y;

    // Azimuthal horizon split: warm on sun side, cool opposite
    const horizLen = Math.hypot(vDir.x, vDir.z) || 1;
    const azAlign = clamp((vDir.x * sunHorizX + vDir.z * sunHorizZ) / horizLen, -1, 1);
    const warmAz = smoothstep(-0.65, 0.85, azAlign);
    tempHorizon.copy(colHorizonCool).lerp(colHorizonWarm, warmAz);

    if (y >= 0) {
      const tLow = smoothstep(0.0, 0.22, y);
      const tMid = smoothstep(0.18, 0.56, y);
      const tHigh = smoothstep(0.46, 0.96, y);
      tempColor
        .copy(tempHorizon)
        .lerp(colUpperHaze, tLow)
        .lerp(colMidSky, tMid)
        .lerp(colZenith, tHigh);
    } else {
      const tDown = smoothstep(0.0, 0.28, -y);
      tempColor.copy(tempHorizon).lerp(colGround, tDown);
    }

    const sunDot = clamp(vDir.dot(sunDir), 0, 1);
    const broadLobe = Math.pow(sunDot, 5) * 0.52;
    const tightHalo = Math.pow(sunDot, 28) * 0.72;
    tempColor.lerp(colSunAmber, clamp(broadLobe, 0, 0.82));
    tempColor.lerp(colSunCore, clamp(tightHalo, 0, 0.96));

    colors[i * 3] = tempColor.r;
    colors[i * 3 + 1] = tempColor.g;
    colors[i * 3 + 2] = tempColor.b;
  }

  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });

  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.name = 'AlpineIBLSkyDome';
  scene.add(domeMesh);

  // Outer glow disc along sunDirection for rich Kashima/chrome specular wrap
  const haloGeo = new THREE.CircleGeometry(9.0, 24);
  const haloMat = new THREE.MeshBasicMaterial({
    color: iblPal.haloColor,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
  const haloDisc = new THREE.Mesh(haloGeo, haloMat);
  haloDisc.name = 'AlpineIBLSunHalo';
  haloDisc.position.copy(sunDir).multiplyScalar(36);
  haloDisc.lookAt(0, 0, 0);
  scene.add(haloDisc);

  // Bright solar disc core aligned with sunDirection
  const sunDiscGeo = new THREE.CircleGeometry(2.8, 24);
  const sunDiscMat = new THREE.MeshBasicMaterial({
    color: iblPal.discColor,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
  });
  const sunDisc = new THREE.Mesh(sunDiscGeo, sunDiscMat);
  sunDisc.name = 'AlpineIBLSunDisc';
  sunDisc.position.copy(sunDir).multiplyScalar(35);
  sunDisc.lookAt(0, 0, 0);
  scene.add(sunDisc);

  // Cool-sky / warm-earth hemisphere fill light for PMREM paths sampling lights
  const hemiLight = new THREE.HemisphereLight(iblPal.hemiSky, iblPal.hemiGround, 0.42);
  hemiLight.name = 'AlpineIBLHemiLight';
  scene.add(hemiLight);

  return scene;
}

// ---------------------------------------------------------------------------
// Public Factory Function
// ---------------------------------------------------------------------------
/**
 * Creates a complete Golden Hour Alpine Mountain Panorama backdrop.
 *
 * @param {object} THREE - Three.js namespace object (zero bare imports).
 * @param {object} [options]
 * @param {{x?:number,y?:number,z?:number}} [options.center] - Valley center (default {x:0, y:40, z:courseLength/2}).
 * @param {number} [options.courseLength] - Course length in meters (default from track.manifest or 720).
 * @param {number} [options.finishZ] - Alias for courseLength / finish line Z coordinate.
 * @param {number} [options.terrainHalfWidth] - Half-width of playable corridor in meters (default 54, or 118 for >=1200m).
 * @param {object} [options.track] - Optional track object with `.manifest` metadata.
 * @param {string} [options.atmosphere] - Atmosphere preset: 'golden-alpine' | 'crisp-dawn' | 'amber-dusk'.
 * @param {string} [options.preset] - Alias for `options.atmosphere`.
 * @param {boolean} [options.includeSkyDome=false] - Optionally create & recenter a sky dome inside `group`.
 * @param {{x:number,y:number,z:number}} [options.sunDirection] - Normalized sun direction (defaults to preset sun).
 * @param {number} [options.cloudCount=24] - Density control for sculpted 3D cloud banks.
 * @param {number} [options.treesPerSide=128] - Unused (treeline skirt disabled).
 * @param {function(number, number): number} [options.getTerrainHeight] - Unused.
 * @param {number} [options.seed=1337] - Deterministic seed.
 * @returns {{ group: object, update: function(number, object): void, dispose: function(): void, preset: object, skyDome: object|null, setAtmosphere: function(string): void }}
 */
export function createAlpineBackdrop(THREE, options = {}) {
  const group = new THREE.Group();
  group.name = 'AlpineBackdropGroup';

  let activePreset = resolveAtmospherePreset(options);

  const manifest = options.track?.manifest || null;
  const rawCourseLength =
    options.courseLength ??
    options.finishZ ??
    manifest?.courseLength ??
    manifest?.finishZ ??
    manifest?.length ??
    720;
  const courseLength = clamp(
    typeof rawCourseLength === 'number' && Number.isFinite(rawCourseLength) ? rawCourseLength : 720,
    200,
    5000
  );
  const halfCourseLen = courseLength * 0.5;
  const spanScale = courseLength / 720; // 1.0 at 720m, ~2.72 at 1960m

  const rawHalfWidth =
    options.terrainHalfWidth ??
    manifest?.terrainHalfWidth ??
    options.track?.terrainHalfWidth ??
    (courseLength >= 1200 ? 118 : 54);
  const terrainHalfWidth = clamp(
    typeof rawHalfWidth === 'number' && Number.isFinite(rawHalfWidth) ? rawHalfWidth : 54,
    36,
    320
  );
  const extraWidth = Math.max(0, terrainHalfWidth - 54);

  // Compute dynamic reference elevation from track / options so mountain rings
  // never sink below the horizon on high-altitude 2km tracks (e.g. Black Snake y=510m).
  const getH =
    typeof options.getTerrainHeight === 'function'
      ? options.getTerrainHeight
      : typeof options.track?.getTerrainHeight === 'function'
        ? (x, z) => options.track.getTerrainHeight(x, z)
        : null;
  let sampledElevationY = null;
  if (getH) {
    const hStart = getH(0, 0);
    const hMid = getH(0, halfCourseLen);
    const hEnd = getH(0, courseLength);
    const samples = [hStart, hMid, hEnd].filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (samples.length > 0) {
      sampledElevationY = samples.reduce((a, b) => a + b, 0) / samples.length;
    }
  }
  const fallbackStartElev =
    typeof options.startElevation === 'number' && Number.isFinite(options.startElevation)
      ? options.startElevation
      : typeof manifest?.startElevation === 'number' && Number.isFinite(manifest.startElevation)
        ? manifest.startElevation
        : null;
  const baseElevationY =
    sampledElevationY ??
    (fallbackStartElev !== null ? fallbackStartElev * 0.55 : null) ??
    options.center?.y ??
    40;
  const refY = baseElevationY;

  const center = {
    x: options.center?.x ?? 0,
    y: options.center?.y ?? baseElevationY,
    z: options.center?.z ?? halfCourseLen,
  };

  // Shared atmosphere-aware sun direction
  const sunVec = resolveSunDirection(THREE, options.sunDirection ?? {
    x: activePreset.sunDefault[0],
    y: activePreset.sunDefault[1],
    z: activePreset.sunDefault[2],
  });
  const sunDir = { x: sunVec.x, y: sunVec.y, z: sunVec.z };

  const seed = options.seed ?? 1337;
  const cloudCount = clamp(options.cloudCount ?? 24, 16, 36);
  const isExtendedCourse = courseLength > 1000;
  const hazeDistScale = lerp(1.0, Math.max(1.0, spanScale * 0.65), isExtendedCourse ? 0.65 : 0.0);

  // Strictly nested radial rings with synchronized camera parallax so:
  //   - near is always closest, mid is behind near, far snow peaks are behind mid
  //   - rings never clip the ±118m corridor at any Z in [0..2000m]
  //   - far peaks stay inside camera.far = 2400
  const nearFollowX = 0.55;
  const nearFollowZ = 0.72;
  const nearFollowY = 0.35;
  const nearInnerX = Math.max(260, terrainHalfWidth * (1 - nearFollowX) + 190);
  const nearOuterX = Math.max(520, nearInnerX + 260);
  const nearInnerZ = Math.max(560, halfCourseLen * (1 - nearFollowZ) + 260);
  const nearOuterZ = Math.max(880, nearInnerZ + 320);

  const midFollowX = 0.78;
  const midFollowZ = 0.86;
  const midFollowY = 0.62;
  const midInnerX = Math.max(560, nearOuterX + 40);
  const midOuterX = Math.max(960, midInnerX + 400);
  const midInnerZ = Math.max(920, nearOuterZ + 40);
  const midOuterZ = Math.max(1340, midInnerZ + 420);

  const farFollowX = 0.94;
  const farFollowZ = 0.96;
  const farFollowY = 0.85;
  const farInnerX = Math.max(1020, midOuterX + 60);
  const farOuterX = Math.max(1580, farInnerX + 560);
  const farInnerZ = Math.max(1420, midOuterZ + 80);
  const farOuterZ = Math.max(1960, farInnerZ + 540);

  const mistFollowX = 0.84;
  const mistFollowZ = 0.88;
  const mistFollowY = 0.70;
  const mistRadiusXScale = Math.max(1.0, (terrainHalfWidth * (1 - mistFollowX) + 238) / 256);
  const mistRadiusZScale = Math.max(1.0, (halfCourseLen * (1 - mistFollowZ) + 280) / 400);

  const cloudsFollowY = 0.92;

  // Per-ring base altitudes calibrated relative to dynamic track elevation
  const nearBaseY = baseElevationY - 26;
  const midBaseY = baseElevationY - 22;
  const farBaseY = baseElevationY - 18;

  // Track resources for clean disposal
  const geometries = [];
  const materials = [];
  const textures = [];

  // Shared procedural CanvasTextures (all DOM-guarded, anisotropy = 4)
  const detailTexture = createAlpineDetailTexture(THREE);
  const bumpTexture = createGraniteBumpTexture(THREE);
  if (detailTexture) textures.push(detailTexture);
  if (bumpTexture) textures.push(bumpTexture);

  // Optional internal sky dome (only when explicitly requested; main.js creates its own)
  let skyDome = null;
  if (options.includeSkyDome) {
    skyDome = createAlpineSkyDome(THREE, sunDir, {
      atmosphere: activePreset.id,
      courseLength,
      radius: options.skyRadius ?? Math.max(1400, courseLength * 1.15),
    });
    skyDome.position.set(center.x, center.y, center.z);
    group.add(skyDome);
    if (skyDome.geometry) geometries.push(skyDome.geometry);
    if (skyDome.material) materials.push(skyDome.material);
  }

  // 1a. Layer 1 — Near Ridges (Draw Call 1)
  const foothills = buildMountainRingMesh(THREE, {
    name: 'AlpineFoothillsRing',
    center,
    radialSegments: 22,
    angularSegments: 200,
    innerRadiusX: nearInnerX,
    innerRadiusZ: nearInnerZ,
    outerRadiusX: nearOuterX,
    outerRadiusZ: nearOuterZ,
    baseY: nearBaseY,
    peakHeight: isExtendedCourse ? 156 : 136,
    ridgeFreq: 1.85,
    ridgeOctaves: 5,
    seed: seed + 17,
    snowStartAlt: nearBaseY + 96,
    snowFullAlt: nearBaseY + 148,
    forestEndAlt: nearBaseY + 98,
    alpenglowStrength: 0.24,
    sunDir,
    detailTexture,
    bumpTexture,
    bumpScale: 0.55,
    layerType: 'near',
    atmospherePreset: activePreset,
    hazeDistScale,
  });
  group.add(foothills.mesh);
  geometries.push(foothills.geometry);
  materials.push(foothills.material);

  // 1b. Layer 2 — Mid Peaks (Draw Call 2)
  const midPeaks = buildMountainRingMesh(THREE, {
    name: 'AlpineMidPeaksRing',
    center,
    radialSegments: 36,
    angularSegments: 240,
    innerRadiusX: midInnerX,
    innerRadiusZ: midInnerZ,
    outerRadiusX: midOuterX,
    outerRadiusZ: midOuterZ,
    baseY: midBaseY,
    peakHeight: isExtendedCourse ? 202 : 178,
    ridgeFreq: isExtendedCourse ? 3.2 : 2.75,
    ridgeOctaves: 5,
    seed: seed + 223,
    snowStartAlt: midBaseY + 84,
    snowFullAlt: midBaseY + 148,
    forestEndAlt: midBaseY + 104,
    alpenglowStrength: 0.42,
    sunDir,
    detailTexture,
    bumpTexture,
    bumpScale: 0.52,
    layerType: 'mid',
    atmospherePreset: activePreset,
    hazeDistScale,
  });
  group.add(midPeaks.mesh);
  geometries.push(midPeaks.geometry);
  materials.push(midPeaks.material);

  // 1c. Layer 3 — Far Towering Peaks (Draw Call 3)
  const peaks = buildMountainRingMesh(THREE, {
    name: 'AlpineSnowPeaksRing',
    center,
    radialSegments: 44,
    angularSegments: 240,
    innerRadiusX: farInnerX,
    innerRadiusZ: farInnerZ,
    outerRadiusX: farOuterX,
    outerRadiusZ: farOuterZ,
    baseY: farBaseY,
    peakHeight: isExtendedCourse ? 268 : 238,
    ridgeFreq: 2.55,
    ridgeOctaves: 5,
    seed: seed + 409,
    snowStartAlt: farBaseY + 78,
    snowFullAlt: farBaseY + 152,
    forestEndAlt: farBaseY + 108,
    alpenglowStrength: 0.52,
    sunDir,
    detailTexture,
    bumpTexture,
    bumpScale: 0.24,
    layerType: 'far',
    atmospherePreset: activePreset,
    hazeDistScale,
  });
  group.add(peaks.mesh);
  geometries.push(peaks.geometry);
  materials.push(peaks.material);

  // 2. Seamless Valley Mist Band (Draw Call 4)
  const mist = buildValleyMistRing(THREE, center, sunDir, activePreset, {
    radiusXScale: mistRadiusXScale,
    radiusZScale: mistRadiusZScale,
  });
  group.add(mist.mesh);
  geometries.push(mist.geometry);
  materials.push(mist.material);

  // 2b. Layered Drifting Alpine Valley Mist Ribbons nestled between mountain ridges
  const valleyMistRibbons = buildValleyMistRibbons(THREE, {
    center,
    sunDir,
    atmospherePreset: activePreset,
    layers: [
      {
        name: 'AlpineValleyMistRibbonInner',
        topRadius: (nearInnerX + nearOuterX) * 0.44,
        bottomRadius: (nearInnerX + nearOuterX) * 0.40,
        height: 92,
        scaleX: 1.0,
        scaleZ: (nearInnerZ + nearOuterZ) / Math.max(1, nearInnerX + nearOuterX),
        baseY: nearBaseY + 46,
        opacity: 0.16,
        followX: 0.62,
        followY: 0.42,
        followZ: 0.76,
        driftSpeed: 0.16,
        driftRotSpeed: 0.0085,
        phase: 0.4,
        freqA: 3.0,
        freqB: 5.0,
        segments: 48,
        minQualityRank: 2, // high / ultra
        renderOrder: 2,
      },
      {
        name: 'AlpineValleyMistRibbonMid',
        topRadius: (nearOuterX + midInnerX) * 0.52,
        bottomRadius: (nearOuterX + midInnerX) * 0.48,
        height: 128,
        scaleX: 1.0,
        scaleZ: (nearOuterZ + midInnerZ) / Math.max(1, nearOuterX + midInnerX),
        baseY: midBaseY + 58,
        opacity: 0.24,
        followX: 0.72,
        followY: 0.56,
        followZ: 0.82,
        driftSpeed: 0.11,
        driftRotSpeed: -0.006,
        phase: 2.1,
        freqA: 4.0,
        freqB: 6.0,
        segments: 56,
        minQualityRank: 0, // low / medium / high / ultra
        renderOrder: 3,
      },
      {
        name: 'AlpineValleyMistRibbonFar',
        topRadius: (midOuterX + farInnerX) * 0.52,
        bottomRadius: (midOuterX + farInnerX) * 0.48,
        height: 124,
        scaleX: 1.0,
        scaleZ: (midOuterZ + farInnerZ) / Math.max(1, midOuterX + farInnerX),
        baseY: farBaseY + 46,
        opacity: 0.22,
        followX: 0.88,
        followY: 0.78,
        followZ: 0.92,
        driftSpeed: 0.075,
        driftRotSpeed: 0.004,
        phase: 4.3,
        freqA: 3.0,
        freqB: 7.0,
        segments: 56,
        minQualityRank: 1, // medium / high / ultra
        renderOrder: 4,
      },
    ],
  });
  const valleyMistGroup = valleyMistRibbons.group;
  group.add(valleyMistGroup);
  for (let i = 0; i < valleyMistRibbons.geometries.length; i++) {
    geometries.push(valleyMistRibbons.geometries[i]);
  }
  for (let i = 0; i < valleyMistRibbons.materials.length; i++) {
    materials.push(valleyMistRibbons.materials[i]);
  }

  // 3. Sculpted 3D Volumetric Cloud Banks (Disabled stub — sky-dome clouds replace 3D puff blobs)
  const clouds = buildAlpineClouds(THREE, {
    center,
    cloudCount,
    seed: seed + 8842,
    sunDir,
    radiusScale: isExtendedCourse ? Math.max(1.0, farOuterX / 740) : 1.0,
    atmospherePreset: activePreset,
    enabled: false,
  });
  group.add(clouds.mesh);
  if (clouds.geometry) geometries.push(clouds.geometry);
  for (let i = 0; i < clouds.materials.length; i++) {
    materials.push(clouds.materials[i]);
  }

  // Disabled pine treeline skirt stub kept for structural parity
  const pines = buildPineTreelineSkirt(THREE);
  group.add(pines.mesh);
  if (pines.geometry) geometries.push(pines.geometry);
  if (pines.material) materials.push(pines.material);

  const ringLayers = [
    { mesh: foothills.mesh, followX: nearFollowX, followY: nearFollowY, followZ: nearFollowZ, layerType: 'near', mat: foothills.material },
    { mesh: midPeaks.mesh, followX: midFollowX, followY: midFollowY, followZ: midFollowZ, layerType: 'mid', mat: midPeaks.material },
    { mesh: peaks.mesh, followX: farFollowX, followY: farFollowY, followZ: farFollowZ, layerType: 'far', mat: peaks.material },
  ];

  // Reusable scratch colors (zero per-frame / preset-switch allocations)
  const _tmpCoolColor = new THREE.Color();
  const _alpineBlueBias = new THREE.Color(0x6e85ab);

  let elapsedTime = 0;
  let ultraMode = false;
  let currentQualityRank = 2; // default 'high'
  let mistQualityScale = 1.0;

  function applyMistQuality() {
    const ribbons = valleyMistRibbons.ribbons;
    const ultraBoost = ultraMode ? 1.15 : 1.0;
    for (let i = 0; i < ribbons.length; i++) {
      const r = ribbons[i];
      r.mesh.visible = currentQualityRank >= r.minQualityRank;
      const u = r.material.uniforms;
      if (u && u.uQualityScale) {
        u.uQualityScale.value = mistQualityScale * ultraBoost;
      }
    }
    if (mist.material?.uniforms?.uPeakOpacity) {
      const baseOpacity = activePreset.mistPeakOpacity ?? 0.25;
      mist.material.uniforms.uPeakOpacity.value = baseOpacity * (currentQualityRank === 0 ? 0.72 : 1.0) * ultraBoost;
    }
  }

  /**
   * Scales drifting valley mist layers and detail cleanly by quality tier.
   * @param {'low'|'medium'|'high'|'ultra'} quality
   */
  function setQuality(quality) {
    const q = typeof quality === 'string' ? quality.trim().toLowerCase() : 'high';
    if (q === 'low') {
      currentQualityRank = 0;
      mistQualityScale = 0.65;
      setUltraMode(false);
    } else if (q === 'medium' || q === 'med') {
      currentQualityRank = 1;
      mistQualityScale = 0.85;
      setUltraMode(false);
    } else if (q === 'ultra') {
      currentQualityRank = 3;
      mistQualityScale = 1.08;
      setUltraMode(true);
    } else {
      currentQualityRank = 2;
      mistQualityScale = 1.0;
      setUltraMode(false);
    }
    applyMistQuality();
  }

  /**
   * Dynamically updates sky dome, mountain haze, mist, and cloud tint uniforms
   * to a new atmosphere preset without rebuilding geometries.
   * @param {string} presetName - 'golden-alpine' | 'crisp-dawn' | 'amber-dusk'.
   */
  function setAtmosphere(presetName) {
    const next = resolveAtmospherePreset(presetName);
    activePreset = next;

    if (skyDome?.material?.uniforms) {
      const u = skyDome.material.uniforms;
      const s = next.sky;
      u.zenithColor?.value?.setHex?.(s.zenithColor);
      u.midColor?.value?.setHex?.(s.midColor);
      u.horizonColor?.value?.setHex?.(s.horizonColor);
      u.antiSunColor?.value?.setHex?.(s.antiSunColor);
      u.groundColor?.value?.setHex?.(s.groundColor);
      u.uBandTint?.value?.set?.(s.bandTint[0], s.bandTint[1], s.bandTint[2]);
      if (u.uBandStrength) u.uBandStrength.value = s.bandStrength ?? 1.0;
      u.uMieWideTint?.value?.set?.(s.mieWideTint[0], s.mieWideTint[1], s.mieWideTint[2]);
      u.uMieMidTint?.value?.set?.(s.mieMidTint[0], s.mieMidTint[1], s.mieMidTint[2]);
      u.uMieTightTint?.value?.set?.(s.mieTightTint[0], s.mieTightTint[1], s.mieTightTint[2]);
      u.uSunDiscTint?.value?.set?.(s.sunDiscTint[0], s.sunDiscTint[1], s.sunDiscTint[2]);
    }

    if (mist.material?.uniforms) {
      const u = mist.material.uniforms;
      u.uMistWarmColor?.value?.setHex?.(next.mistWarm);
      u.uMistCoolColor?.value?.setHex?.(next.mistCool);
    }

    _tmpCoolColor.setHex(next.mistCool).lerp(_alpineBlueBias, 0.34);
    const ribbons = valleyMistRibbons.ribbons;
    for (let i = 0; i < ribbons.length; i++) {
      const u = ribbons[i].material.uniforms;
      u.uMistWarmColor?.value?.setHex?.(next.mistWarm);
      u.uMistCoolColor?.value?.copy?.(_tmpCoolColor);
    }

    applyMistQuality();

    const cloudMat = clouds.materials[0];
    if (cloudMat?.uniforms) {
      const u = cloudMat.uniforms;
      const c = next.clouds;
      u.uTopColor?.value?.setHex?.(c.topColor);
      u.uRimColor?.value?.setHex?.(c.rimColor);
      u.uShadowColor?.value?.setHex?.(c.shadowColor);
      u.uMidColor?.value?.setHex?.(c.midColor);
      u.uHazeColor?.value?.setHex?.(c.hazeColor);
      u.uWarmHazeColor?.value?.setHex?.(c.warmHazeColor);
    }

    for (let i = 0; i < ringLayers.length; i++) {
      const layer = ringLayers[i];
      const lp = next.layers[layer.layerType];
      if (!lp) continue;
      const sb = lp.snowBase || [0.95, 0.85, 0.78];
      const shader = layer.mat?.userData?._alpineShader;
      if (shader?.uniforms) {
        shader.uniforms.uAlpineHazeColor?.value?.setHex?.(lp.hazeColor);
        shader.uniforms.uAlpineWarmHaze?.value?.setHex?.(lp.warmColor);
        shader.uniforms.uValleyMistCool?.value?.setHex?.(next.mistCool ?? lp.hazeColor);
        shader.uniforms.uValleyMistWarm?.value?.setHex?.(next.mistWarm ?? lp.warmColor);
        shader.uniforms.uSnowBoost?.value?.set?.(lp.snowThresh, lp.sunBoost);
        shader.uniforms.uAlpineSnowBase?.value?.set?.(sb[0], sb[1], sb[2]);
      }
      const tu = layer.mat?.uniforms;
      if (tu) {
        tu.uHazeColor?.value?.setHex?.(lp.hazeColor);
        tu.uWarmHaze?.value?.setHex?.(lp.warmColor);
        tu.uValleyCool?.value?.setHex?.(next.mistCool ?? lp.hazeColor);
        tu.uValleyWarm?.value?.setHex?.(next.mistWarm ?? lp.warmColor);
        tu.uSnowParams?.value?.set?.(lp.snowThresh, lp.sunBoost);
        tu.uSnowBase?.value?.set?.(sb[0], sb[1], sb[2]);
      }
    }
  }

  /**
   * Toggles Ultra alpine backdrop enhancements without affecting low/medium/high defaults.
   * @param {boolean} enabled - True to enable Ultra sunset bounce, mist glow, and sky depth.
   */
  function setUltraMode(enabled) {
    ultraMode = Boolean(enabled);

    if (midPeaks?.material) {
      midPeaks.material.envMapIntensity = ultraMode ? 0.45 : 0.0;
    }
    if (peaks?.material) {
      peaks.material.envMapIntensity = 0.0;
    }

    applyMistQuality();

    if (skyDome?.material?.uniforms?.uUltraMode) {
      skyDome.material.uniforms.uUltraMode.value = ultraMode ? 1.0 : 0.0;
    }
  }

  /**
   * Advances drifting cloud banks and valley mist ribbons, and smoothly recenters
   * distant rings & sky dome around the camera/rider position with zero per-frame allocations.
   * @param {number} dt - Frame delta time in seconds.
   * @param {{x:number,y:number,z:number}} [cameraPos] - Rider or camera world position.
   */
  function update(dt, cameraPos) {
    const safeDt = typeof dt === 'number' && Number.isFinite(dt) ? clamp(dt, 0, 0.2) : 0;
    if (!livingWorldActive) {
      elapsedTime += safeDt;
    }

    const hasCam =
      cameraPos &&
      typeof cameraPos.x === 'number' && Number.isFinite(cameraPos.x) &&
      typeof cameraPos.y === 'number' && Number.isFinite(cameraPos.y) &&
      typeof cameraPos.z === 'number' && Number.isFinite(cameraPos.z);

    if (hasCam) {
      const camDeltaY = cameraPos.y - refY;

      // Smoothly recenter distant mountain rings around camera (XZ + Y parallax)
      // so towering snow peaks stay majestically above the horizon from start to finish
      for (let i = 0; i < ringLayers.length; i++) {
        const layer = ringLayers[i];
        if (layer.followX > 0 || layer.followZ > 0) {
          layer.mesh.position.x = lerp(center.x, cameraPos.x, layer.followX);
          layer.mesh.position.z = lerp(center.z, cameraPos.z, layer.followZ);
        }
        layer.mesh.position.y = camDeltaY * layer.followY;
      }

      if (mistFollowX > 0 || mistFollowZ > 0) {
        mist.mesh.position.x = lerp(center.x, cameraPos.x, mistFollowX);
        mist.mesh.position.z = lerp(center.z, cameraPos.z, mistFollowZ);
      }
      mist.mesh.position.y = (center.y + 44) + camDeltaY * mistFollowY;

      // Recenter cloud ring and optional sky dome with camera
      clouds.mesh.position.x = cameraPos.x;
      clouds.mesh.position.y = baseElevationY + camDeltaY * cloudsFollowY;
      clouds.mesh.position.z = cameraPos.z;

      if (skyDome) {
        skyDome.position.set(cameraPos.x, cameraPos.y, cameraPos.z);
        if (!livingWorldActive && skyDome.material?.uniforms?.uTime) {
          skyDome.material.uniforms.uTime.value = elapsedTime;
        }
        if (!livingWorldActive && skyDome.material?.uniforms?.uCloudTime) {
          skyDome.material.uniforms.uCloudTime.value = elapsedTime;
        }
      }
    }

    // Gently drift layered alpine valley mist ribbons (zero per-frame allocations)
    const ribbons = valleyMistRibbons.ribbons;
    for (let i = 0; i < ribbons.length; i++) {
      const r = ribbons[i];
      if (!r.mesh.visible) continue;
      if (hasCam) {
        const camDeltaY = cameraPos.y - refY;
        r.mesh.position.x = lerp(center.x, cameraPos.x, r.followX);
        r.mesh.position.z = lerp(center.z, cameraPos.z, r.followZ);
        r.mesh.position.y = r.baseY + camDeltaY * r.followY;
      }
      r.mesh.rotation.y += r.driftRotSpeed * safeDt;
      const u = r.material.uniforms;
      if (u && u.uTime) {
        u.uTime.value = elapsedTime;
      }
    }

    const { cloudData, dummy, instancedMeshes } = clouds;
    const inst = instancedMeshes[0];
    if (!inst || !inst.visible) return;

    for (let i = 0; i < cloudData.length; i++) {
      const c = cloudData[i];
      c.x += c.speed * safeDt;

      // Wrap seamlessly across local cloud ring width
      if (c.x > c.wrapX) c.x = -c.wrapX;
      else if (c.x < -c.wrapX) c.x = c.wrapX;

      const bobY = c.y + Math.sin(elapsedTime * 0.12 + c.phase) * 1.4;
      dummy.position.set(c.x, bobY, c.z);
      dummy.rotation.set(0, c.rotY, 0);
      dummy.scale.set(c.sx, c.sy, c.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  let livingWorldActive = false;
  let prevCloudElapsed = null;
  let cloudTimeAccum = 0.0;

  /**
   * Synchronizes high-altitude cloud drift with terrain cloud shadows (zero allocations).
   * @param {number} elapsedSec - Continuous Living World elapsed time in seconds.
   * @param {number} [windStrength=1.0] - Wind speed multiplier.
   */
  function updateLivingWorld(elapsedSec, windStrength = 1.0) {
    const t = Number(elapsedSec);
    if (!Number.isFinite(t)) return;
    const w = Number.isFinite(Number(windStrength)) ? Number(windStrength) : 1.0;
    livingWorldActive = true;
    elapsedTime = t;
    if (prevCloudElapsed === null || t < prevCloudElapsed) {
      cloudTimeAccum = t * w;
    } else {
      cloudTimeAccum += (t - prevCloudElapsed) * w;
    }
    prevCloudElapsed = t;
    if (skyDome && skyDome.material && skyDome.material.uniforms) {
      if (skyDome.material.uniforms.uCloudTime) {
        skyDome.material.uniforms.uCloudTime.value = cloudTimeAccum;
      }
      if (skyDome.material.uniforms.uTime) {
        skyDome.material.uniforms.uTime.value = t;
      }
    }
  }

  /**
   * Releases all GPU geometries, materials, and CanvasTextures when switching tracks.
   */
  function dispose() {
    valleyMistGroup.clear?.();
    for (let i = 0; i < geometries.length; i++) {
      geometries[i]?.dispose?.();
    }
    geometries.length = 0;
    for (let i = 0; i < materials.length; i++) {
      if (materials[i]?.userData) {
        delete materials[i].userData._alpineShader;
      }
      materials[i]?.dispose?.();
    }
    materials.length = 0;
    for (let i = 0; i < textures.length; i++) {
      textures[i]?.dispose?.();
    }
    textures.length = 0;
    group.clear?.();
  }

  return { group, valleyMistGroup, update, updateLivingWorld, dispose, preset: activePreset, skyDome, setAtmosphere, setUltraMode, setQuality };
}
