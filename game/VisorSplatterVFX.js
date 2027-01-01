/**
 * VisorSplatterVFX.js (v2)
 * Standalone ES module for photorealistic FPV goggle visor mud, refractive
 * water droplets, micro-bead spray, and alpine dust buildup.
 *
 * Imports:
 *   buildVisorSpriteLibrary from './VisorSplatterSprites.js'
 *     -> { mudPairs, waterDrops, microBeads, dustClusters }
 *
 * Exports:
 *   createVisorSplatterVFX(options = {})
 *     -> { canvas, emitMudSplatter, emitWaterSpray, emitDustVeil,
 *          setFpvActive, update, clear, resize, setQuality, dispose }
 */

import { buildVisorSpriteLibrary } from './VisorSplatterSprites.js';

const TYPE_MUD = 0;
const TYPE_WATER = 1;
const TYPE_MICROBEAD = 2;
const TYPE_DUST = 3;

const QUALITY_CONFIG = {
  ultra: { maxParticles: 72, maxDpr: 2.0 },
  high: { maxParticles: 72, maxDpr: 2.0 },
  medium: { maxParticles: 42, maxDpr: 1.5 },
  low: { maxParticles: 24, maxDpr: 1.0 },
};

const MAX_POOL_CAPACITY = 72;
const MUD_DRY_SECONDS = 2.8;
const TRAIL_EVAP_SECONDS = 1.8;
const MAX_TRAIL_POINTS = 28;
const TRAIL_SAMPLE_DIST_SQ = 0.000032; // ~0.56% of viewport per sample

// Minimum normalized distance from center ([-1..1] radial space)
// Keeps the central 54% sightline 100% clear.
const CENTER_CLEAR_RADIUS_BASE = 0.58;
const CENTER_CLEAR_RADIUS_MUD = 0.63;

// Deterministic PRNG (Mulberry32)
function createRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Pre-allocates a flat particle pool of fixed size (zero per-frame GC).
 */
function createParticlePool(capacity) {
  const pool = new Array(capacity);
  for (let i = 0; i < capacity; i++) {
    pool[i] = {
      slot: i,
      active: false,
      type: TYPE_MUD,
      spriteIdx: 0,
      nx: 0,
      ny: 0,
      startX: 0,
      startY: 0,
      vx: 0,
      vy: 0,
      baseSize: 64,
      scale: 1,
      rotation: 0,
      age: 0,
      lifetime: 6,
      wetness: 1,
      baseAlpha: 1,
      alpha: 0,
      // Surface-tension stick-slip state (water droplets)
      stickSlipTimer: 0,
      isSlipping: false,
      slipSpeed: 0,
      gravity: 0,
      windFactor: 0,
      wobblePhase: 0,
      wobbleFreq: 1.5,
      wobbleAmp: 0,
      lastTrailX: 0,
      lastTrailY: 0,
      trailHead: 0,
      trailCount: 0,
      // Organic mud flaking drift
      crumbleDrift: 0,
      scaleFade: 0,
    };
  }
  return pool;
}

/**
 * Samples a normalized viewport coordinate ([0..1], [0..1]) strictly outside
 * the central 54% sightline. Writes directly into `out` (zero allocation).
 *
 * @param {function} rng
 * @param {{nx:number, ny:number}} out
 * @param {'corner'|'periphery'|'lowerCorner'} mode
 * @param {number} biasX -1..+1 horizontal berm-carving bias
 * @param {number} minClearR minimum radius in [-1..1] space
 */
function samplePerimeterCoord(rng, out, mode, biasX, minClearR) {
  let angle;

  if (mode === 'lowerCorner') {
    // Lower left / lower right goggle corners & bottom edge
    const side = rng() < 0.5 + biasX * 0.35 ? 1 : -1;
    // Lower quadrants: right ~[0.10..0.42]*PI, left ~[0.58..0.90]*PI
    if (side > 0) {
      angle = Math.PI * (0.08 + rng() * 0.36);
    } else {
      angle = Math.PI * (0.56 + rng() * 0.36);
    }
  } else if (mode === 'corner') {
    // Strongly favor outer corners and edges, respecting biasX
    const useBiasedSide = Math.abs(biasX) > 0.05 && rng() < 0.35 + Math.abs(biasX) * 0.45;
    if (useBiasedSide) {
      const rightSide = biasX > 0;
      const topHalf = rng() < 0.48;
      if (rightSide) {
        angle = topHalf ? -Math.PI * (0.08 + rng() * 0.30) : Math.PI * (0.08 + rng() * 0.34);
      } else {
        angle = topHalf ? Math.PI * (1.08 + rng() * 0.30) : Math.PI * (0.58 + rng() * 0.34);
      }
    } else if (rng() < 0.72) {
      const corner = Math.floor(rng() * 4);
      angle = corner * (Math.PI * 0.5) + Math.PI * 0.25 + (rng() - 0.5) * 0.68;
    } else {
      angle = rng() * Math.PI * 2;
    }
  } else {
    // Full periphery ring, slight horizontal bias if requested
    angle = rng() * Math.PI * 2;
    if (Math.abs(biasX) > 0.05 && rng() < Math.abs(biasX) * 0.55) {
      const cosA = Math.cos(angle);
      if ((biasX > 0 && cosA < 0) || (biasX < 0 && cosA > 0)) {
        angle = Math.PI - angle;
      }
    }
  }

  // Push radius firmly into the outer perimeter band, never inside clear center
  const baseMin = Math.max(CENTER_CLEAR_RADIUS_BASE, minClearR);
  let radius;
  if (mode === 'corner' || mode === 'lowerCorner') {
    radius = baseMin + 0.14 + Math.pow(rng(), 0.72) * (1.08 - (baseMin + 0.14));
  } else {
    radius = baseMin + 0.06 + Math.pow(rng(), 0.80) * (1.06 - (baseMin + 0.06));
  }

  let dx = Math.cos(angle) * radius;
  let dy = Math.sin(angle) * radius;

  // Enforce strict radial exclusion so the central 54% sightline stays 100% clear
  const dist = Math.hypot(dx, dy);
  if (dist < baseMin) {
    const push = baseMin / (dist > 0.0001 ? dist : 1);
    dx *= push;
    dy *= push;
  }

  out.nx = clamp(0.5 + dx * 0.5, 0.02, 0.98);
  out.ny = clamp(0.5 + dy * 0.5, 0.02, 0.98);
}

/**
 * Creates the standalone FPV visor splatter VFX controller.
 * @param {object} [options]
 * @returns {object}
 */
export function createVisorSplatterVFX(options = {}) {
  const container = options.container || document.body;
  const canvasId = options.id || 'apex-visor-splatter';
  const zIndex = options.zIndex !== undefined ? String(options.zIndex) : '18';
  const seed = options.seed !== undefined ? options.seed >>> 0 : 0x51a7f3e;

  let qualityKey = QUALITY_CONFIG[options.quality] ? options.quality : 'high';
  let maxActive = QUALITY_CONFIG[qualityKey].maxParticles;
  let maxDpr = QUALITY_CONFIG[qualityKey].maxDpr;

  let fpvActive = Boolean(options.fpvActive);
  let disposed = false;

  // Create & style overlay canvas
  const canvas = document.createElement('canvas');
  canvas.id = canvasId;
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = zIndex;
  canvas.style.display = fpvActive ? 'block' : 'none';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d', { alpha: true });

  // Shared photorealistic sprite library
  const sprites = buildVisorSpriteLibrary(seed) || {};
  const mudPairs = sprites.mudPairs || [];
  const waterDrops = sprites.waterDrops || [];
  const microBeads = sprites.microBeads || [];
  const dustClusters = sprites.dustClusters || [];

  // Fixed pre-allocated zero-GC particle pool & flat trail typed arrays
  const pool = createParticlePool(MAX_POOL_CAPACITY);
  const trailCountTotal = MAX_POOL_CAPACITY * MAX_TRAIL_POINTS;
  const trailX = new Float32Array(trailCountTotal);
  const trailY = new Float32Array(trailCountTotal);
  const trailAge = new Float32Array(trailCountTotal);

  const emitRng = createRng((seed ^ 0x9e3779b9) >>> 0);
  const scratchCoord = { nx: 0.1, ny: 0.1 };

  let viewW = 1280;
  let viewH = 720;
  let dpr = 1;
  let minDim = 720;
  let vignetteGrad = null;
  let activeCount = 0;
  let dirtyIntensity = 0;
  let smoothedDirt = 0;
  let canvasIsClear = true;
  let cursor = 0;

  function rebuildVignetteGradient() {
    if (!ctx) return;
    const cx = viewW * 0.5;
    const cy = viewH * 0.5;
    const innerR = Math.min(viewW, viewH) * 0.36;
    const outerR = Math.hypot(cx, cy) * 1.04;
    const g = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    g.addColorStop(0, 'rgba(36, 26, 18, 0)');
    g.addColorStop(0.62, 'rgba(42, 31, 22, 0.04)');
    g.addColorStop(0.86, 'rgba(58, 44, 32, 0.19)');
    g.addColorStop(1, 'rgba(22, 16, 11, 0.38)');
    vignetteGrad = g;
  }

  function resize(width, height) {
    if (disposed) return;
    const w = Math.max(1, Math.round(width !== undefined ? width : window.innerWidth || 1));
    const h = Math.max(1, Math.round(height !== undefined ? height : window.innerHeight || 1));
    const rawDpr = window.devicePixelRatio || 1;
    dpr = Math.min(rawDpr, maxDpr);

    viewW = w;
    viewH = h;
    minDim = Math.min(viewW, viewH);

    const pxW = Math.max(1, Math.round(viewW * dpr));
    const pxH = Math.max(1, Math.round(viewH * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    rebuildVignetteGradient();
    canvasIsClear = false;
  }

  function resetTrail(p) {
    p.trailHead = 0;
    p.trailCount = 0;
    p.lastTrailX = p.nx;
    p.lastTrailY = p.ny;
  }

  function pushTrailPoint(p, nx, ny) {
    const base = p.slot * MAX_TRAIL_POINTS;
    const idx = base + p.trailHead;
    trailX[idx] = nx;
    trailY[idx] = ny;
    trailAge[idx] = 0;
    p.trailHead = (p.trailHead + 1) % MAX_TRAIL_POINTS;
    if (p.trailCount < MAX_TRAIL_POINTS) {
      p.trailCount++;
    }
    p.lastTrailX = nx;
    p.lastTrailY = ny;
  }

  function acquireSlot() {
    for (let i = 0; i < maxActive; i++) {
      const idx = (cursor + i) % maxActive;
      if (!pool[idx].active) {
        cursor = (idx + 1) % maxActive;
        return pool[idx];
      }
    }
    // Pool full within budget: recycle oldest active slot
    let oldest = pool[0];
    for (let i = 1; i < maxActive; i++) {
      if (pool[i].age > oldest.age) {
        oldest = pool[i];
      }
    }
    return oldest;
  }

  function recountActive() {
    let count = 0;
    for (let i = 0; i < maxActive; i++) {
      if (pool[i].active) count++;
    }
    activeCount = count;
  }

  function spawnMicroBead(nx, ny, sizeScale, alphaBase) {
    if (microBeads.length === 0) return;
    const p = acquireSlot();
    p.active = true;
    p.type = TYPE_MICROBEAD;
    p.spriteIdx = Math.floor(emitRng() * microBeads.length);
    p.nx = nx;
    p.ny = ny;
    p.startX = nx;
    p.startY = ny;
    p.vx = 0;
    p.vy = 0;
    p.baseSize = minDim * (0.048 + emitRng() * 0.052) * sizeScale;
    p.scale = 1.0;
    p.rotation = emitRng() * Math.PI * 2;
    p.age = 0;
    p.lifetime = 3.2 + emitRng() * 2.3;
    p.wetness = 1.0;
    p.baseAlpha = alphaBase * (0.72 + emitRng() * 0.28);
    p.alpha = p.baseAlpha;
    p.stickSlipTimer = 0;
    p.isSlipping = false;
    p.slipSpeed = 0;
    p.gravity = 0;
    p.windFactor = 0;
    p.wobblePhase = 0;
    p.wobbleFreq = 0;
    p.wobbleAmp = 0;
    p.crumbleDrift = 0;
    p.scaleFade = 0;
    resetTrail(p);
  }

  /**
   * Emits directional perimeter-weighted alpine mud splatters:
   *  - 1–2 medium directional mud clusters near outer corners/edges
   *  - 2–4 small scattered grit spatters
   *  - 1–2 tiny micro-bead spray clusters
   *
   * @param {number} [intensity=0.85]
   * @param {number} [biasX=0] -1 (left) .. +1 (right) directional bias
   */
  function emitMudSplatter(intensity = 0.85, biasX = 0) {
    if (disposed || !fpvActive || mudPairs.length === 0) return;

    const strength = clamp(intensity, 0.15, 2.0);
    const dirBias = clamp(biasX, -1, 1);

    // 1–2 medium directional mud clusters
    const medCount = qualityKey === 'low' ? 1 : (emitRng() < clamp(strength - 0.35, 0.25, 0.92) ? 2 : 1);
    for (let i = 0; i < medCount; i++) {
      samplePerimeterCoord(emitRng, scratchCoord, 'corner', dirBias, CENTER_CLEAR_RADIUS_MUD);
      const p = acquireSlot();
      p.active = true;
      p.type = TYPE_MUD;
      p.spriteIdx = Math.floor(emitRng() * mudPairs.length);
      p.nx = scratchCoord.nx;
      p.ny = scratchCoord.ny;
      p.startX = scratchCoord.nx;
      p.startY = scratchCoord.ny;
      p.vx = 0;
      p.vy = 0;
      p.baseSize = minDim * (0.105 + emitRng() * 0.065) * clamp(0.82 + strength * 0.22, 0.8, 1.24);
      p.scale = 1.0;
      p.rotation = emitRng() * Math.PI * 2;
      p.age = 0;
      p.lifetime = 5.5 + emitRng() * 3.0; // 5.5..8.5s
      p.wetness = 1.0;
      p.baseAlpha = 0.80 + emitRng() * 0.18;
      p.alpha = p.baseAlpha;
      p.crumbleDrift = 0.008 + emitRng() * 0.015;
      p.scaleFade = 0.08 + emitRng() * 0.06;
      resetTrail(p);
    }

    // 2–4 small scattered grit spatters
    const gritBase = 2 + Math.floor(emitRng() * 3); // 2..4
    const gritCount = qualityKey === 'low' ? 2 : Math.min(5, Math.max(2, Math.round(gritBase * clamp(strength, 0.7, 1.3))));
    for (let i = 0; i < gritCount; i++) {
      samplePerimeterCoord(emitRng, scratchCoord, 'periphery', dirBias, CENTER_CLEAR_RADIUS_BASE + 0.02);
      const p = acquireSlot();
      p.active = true;
      p.type = TYPE_MUD;
      p.spriteIdx = Math.floor(emitRng() * mudPairs.length);
      p.nx = scratchCoord.nx;
      p.ny = scratchCoord.ny;
      p.startX = scratchCoord.nx;
      p.startY = scratchCoord.ny;
      p.vx = 0;
      p.vy = 0;
      p.baseSize = minDim * (0.036 + emitRng() * 0.040) * clamp(0.8 + strength * 0.2, 0.8, 1.2);
      p.scale = 1.0;
      p.rotation = emitRng() * Math.PI * 2;
      p.age = 0;
      p.lifetime = 5.5 + emitRng() * 2.8;
      p.wetness = 1.0;
      p.baseAlpha = 0.68 + emitRng() * 0.24;
      p.alpha = p.baseAlpha;
      p.crumbleDrift = 0.005 + emitRng() * 0.010;
      p.scaleFade = 0.06 + emitRng() * 0.05;
      resetTrail(p);
    }

    // 1–2 tiny micro-bead spray clusters accompanying the mud
    const beadCount = qualityKey === 'low' ? 1 : (emitRng() < 0.55 ? 2 : 1);
    for (let i = 0; i < beadCount; i++) {
      samplePerimeterCoord(emitRng, scratchCoord, 'periphery', dirBias, CENTER_CLEAR_RADIUS_BASE);
      spawnMicroBead(scratchCoord.nx, scratchCoord.ny, 0.85, 0.52);
    }

    recountActive();
    canvasIsClear = false;
  }

  /**
   * Emits a realistic mix of small refractive water droplets + fine micro-bead
   * mist clusters around the lens periphery.
   *
   * @param {number} [intensity=0.85]
   */
  function emitWaterSpray(intensity = 0.85) {
    if (disposed || !fpvActive) return;

    const strength = clamp(intensity, 0.15, 2.0);

    // 2–4 small refractive water drops (never huge!)
    if (waterDrops.length > 0) {
      const dropBase = 2 + Math.floor(emitRng() * 3); // 2..4
      const dropCount = qualityKey === 'low' ? 2 : Math.min(5, Math.max(2, Math.round(dropBase * clamp(strength, 0.75, 1.3))));
      for (let i = 0; i < dropCount; i++) {
        samplePerimeterCoord(emitRng, scratchCoord, 'periphery', 0, CENTER_CLEAR_RADIUS_BASE + 0.02);
        const p = acquireSlot();
        p.active = true;
        p.type = TYPE_WATER;
        p.spriteIdx = Math.floor(emitRng() * waterDrops.length);
        p.nx = scratchCoord.nx;
        p.ny = scratchCoord.ny;
        p.startX = scratchCoord.nx;
        p.startY = scratchCoord.ny;
        p.vx = 0;
        p.vy = 0;
        // Small realistic droplet size (2.0%..4.0% of viewport minDim)
        p.baseSize = minDim * (0.020 + emitRng() * 0.020) * clamp(0.85 + strength * 0.18, 0.85, 1.18);
        p.scale = 1.0;
        p.rotation = (emitRng() - 0.5) * 0.14;
        p.age = 0;
        p.lifetime = 3.8 + emitRng() * 2.4; // 3.8..6.2s
        p.wetness = 1.0;
        p.baseAlpha = 0.72 + emitRng() * 0.22;
        p.alpha = p.baseAlpha;
        // Surface-tension stick-slip initialization: cling briefly before first slip
        p.isSlipping = false;
        p.stickSlipTimer = 0.18 + emitRng() * 0.65;
        p.slipSpeed = 0;
        p.gravity = 0.032 + emitRng() * 0.036;
        p.windFactor = 0.018 + emitRng() * 0.026;
        p.wobblePhase = emitRng() * Math.PI * 2;
        p.wobbleFreq = 2.6 + emitRng() * 3.0;
        p.wobbleAmp = 0.002 + emitRng() * 0.005;
        resetTrail(p);
        pushTrailPoint(p, p.nx, p.ny);
      }
    }

    // 3–5 fine micro-bead mist clusters
    if (microBeads.length > 0) {
      const mistBase = 3 + Math.floor(emitRng() * 3); // 3..5
      const mistCount = qualityKey === 'low' ? 2 : Math.min(6, Math.max(3, Math.round(mistBase * clamp(strength, 0.75, 1.25))));
      for (let i = 0; i < mistCount; i++) {
        samplePerimeterCoord(emitRng, scratchCoord, 'periphery', 0, CENTER_CLEAR_RADIUS_BASE);
        spawnMicroBead(scratchCoord.nx, scratchCoord.ny, 1.0 + emitRng() * 0.25, 0.58 * clamp(strength, 0.65, 1.15));
      }
    }

    recountActive();
    canvasIsClear = false;
  }

  /**
   * Emits subtle powdery alpine silt along the lower/side corners of the goggles.
   *
   * @param {number} [intensity=0.65]
   */
  function emitDustVeil(intensity = 0.65) {
    if (disposed || !fpvActive || dustClusters.length === 0) return;

    const strength = clamp(intensity, 0.15, 2.0);
    const count = Math.max(1, Math.round(strength * (qualityKey === 'low' ? 2 : 3.4)));

    for (let i = 0; i < count; i++) {
      samplePerimeterCoord(emitRng, scratchCoord, 'lowerCorner', 0, CENTER_CLEAR_RADIUS_BASE + 0.04);
      const p = acquireSlot();
      p.active = true;
      p.type = TYPE_DUST;
      p.spriteIdx = Math.floor(emitRng() * dustClusters.length);
      p.nx = scratchCoord.nx;
      p.ny = scratchCoord.ny;
      p.startX = scratchCoord.nx;
      p.startY = scratchCoord.ny;
      p.vx = (scratchCoord.nx - 0.5) * 0.010 + (emitRng() - 0.5) * 0.005;
      p.vy = 0.003 + emitRng() * 0.009;
      p.baseSize = minDim * (0.14 + emitRng() * 0.13);
      p.scale = 0.94 + emitRng() * 0.22;
      p.rotation = emitRng() * Math.PI * 2;
      p.age = 0;
      p.lifetime = 3.0 + emitRng() * 2.2;
      p.wetness = 0;
      p.baseAlpha = 0.22 + emitRng() * 0.20 * clamp(strength, 0.45, 1.25);
      p.alpha = p.baseAlpha;
      p.wobblePhase = emitRng() * Math.PI * 2;
      p.wobbleFreq = 0.9 + emitRng() * 0.9;
      p.wobbleAmp = 0.002;
      resetTrail(p);
    }

    recountActive();
    canvasIsClear = false;
  }

  function clear() {
    if (disposed) return;
    for (let i = 0; i < MAX_POOL_CAPACITY; i++) {
      pool[i].active = false;
      pool[i].alpha = 0;
      pool[i].trailCount = 0;
    }
    activeCount = 0;
    dirtyIntensity = 0;
    smoothedDirt = 0;
    if (ctx && !canvasIsClear) {
      ctx.clearRect(0, 0, viewW, viewH);
      canvasIsClear = true;
    }
  }

  function setFpvActive(active) {
    if (disposed) return;
    const next = Boolean(active);
    if (next === fpvActive) return;
    fpvActive = next;
    canvas.style.display = fpvActive ? 'block' : 'none';
    if (!fpvActive) {
      clear();
    } else {
      resize(viewW, viewH);
    }
  }

  function setQuality(quality) {
    if (disposed) return;
    const key = QUALITY_CONFIG[quality] ? quality : 'high';
    qualityKey = key;
    maxActive = QUALITY_CONFIG[key].maxParticles;
    maxDpr = QUALITY_CONFIG[key].maxDpr;

    for (let i = maxActive; i < MAX_POOL_CAPACITY; i++) {
      pool[i].active = false;
      pool[i].trailCount = 0;
    }
    recountActive();
    resize(viewW, viewH);
  }

  /**
   * Advances droplet stick-slip physics, mud drying/flaking, trail evaporation,
   * and renders the FPV visor overlay.
   *
   * @param {number} dt Delta time in seconds.
   * @param {number} [speedKmh=40] Current rider speed for airflow shear drift.
   */
  function update(dt, speedKmh = 40) {
    if (disposed || !fpvActive || !ctx) return;

    // Zero CPU cost when idle and canvas is already clean
    if (activeCount === 0 && smoothedDirt <= 0.002) {
      if (!canvasIsClear) {
        ctx.clearRect(0, 0, viewW, viewH);
        canvasIsClear = true;
      }
      return;
    }

    const step = dt > 0 ? (dt > 0.1 ? 0.1 : dt) : 0;
    const windRatio = clamp((speedKmh || 0) / 65, 0, 1.8);

    let liveCount = 0;
    let dirtScore = 0;

    for (let i = 0; i < maxActive; i++) {
      const p = pool[i];
      if (!p.active) continue;

      p.age += step;
      if (p.age >= p.lifetime) {
        p.active = false;
        p.alpha = 0;
        p.trailCount = 0;
        continue;
      }

      const lifeT = p.age / p.lifetime;

      if (p.type === TYPE_MUD) {
        // Smooth wet-to-dry crossfade over 2.8s
        p.wetness = clamp(1.0 - p.age / MUD_DRY_SECONDS, 0, 1);
        // Gentle flaking / fade out in final 32% of lifetime
        if (lifeT > 0.68) {
          const fadeT = (lifeT - 0.68) / 0.32;
          const ease = 1.0 - fadeT * fadeT;
          p.alpha = p.baseAlpha * ease;
          p.scale = 1.0 - fadeT * p.scaleFade;
          p.ny = p.startY + fadeT * p.crumbleDrift;
        } else {
          p.alpha = p.baseAlpha;
          p.scale = 1.0;
        }
        dirtScore += p.alpha * (p.baseSize > minDim * 0.07 ? 0.24 : 0.09);
      } else if (p.type === TYPE_WATER) {
        // Age existing glistening wet trail points (evaporate over 1.8s)
        const base = p.slot * MAX_TRAIL_POINTS;
        for (let t = 0; t < p.trailCount; t++) {
          trailAge[base + t] += step;
        }

        // Surface-tension stick-slip cycle
        p.stickSlipTimer -= step;
        if (p.stickSlipTimer <= 0) {
          p.isSlipping = !p.isSlipping;
          if (p.isSlipping) {
            p.stickSlipTimer = 0.22 + (Math.sin(p.age * 11.7 + p.wobblePhase) * 0.5 + 0.5) * 0.48;
            p.slipSpeed = p.gravity * (0.65 + windRatio * 0.35);
          } else {
            p.stickSlipTimer = 0.14 + (Math.cos(p.age * 7.3 + p.wobblePhase) * 0.5 + 0.5) * 0.42;
            p.slipSpeed *= 0.18;
          }
        }

        if (p.isSlipping) {
          // Gravity accelerates downward; airflow shears gently outward from center
          p.vy += p.gravity * step;
          if (p.vy > 0.095) p.vy = 0.095;
          const outwardDir = p.nx >= 0.5 ? 1 : -1;
          p.vx = outwardDir * p.windFactor * windRatio;
          const wobble = Math.sin(p.age * p.wobbleFreq + p.wobblePhase) * p.wobbleAmp;
          p.nx += (p.vx + wobble) * step;
          p.ny += (p.vy + p.slipSpeed) * step;

          // Deposit wet trail point when droplet moves enough
          const dxT = p.nx - p.lastTrailX;
          const dyT = p.ny - p.lastTrailY;
          if (dxT * dxT + dyT * dyT >= TRAIL_SAMPLE_DIST_SQ) {
            pushTrailPoint(p, p.nx, p.ny);
          }
        } else {
          // Clinging: rapid deceleration with subtle wind micro-jitter
          p.vy *= 0.84;
          p.nx += Math.sin(p.age * p.wobbleFreq * 1.4 + p.wobblePhase) * p.wobbleAmp * 0.25 * step;
        }

        if (p.ny > 1.08 || p.nx < -0.05 || p.nx > 1.05) {
          p.active = false;
          p.trailCount = 0;
          continue;
        }

        const fadeIn = p.age < 0.06 ? p.age / 0.06 : 1.0;
        const fadeOut = lifeT > 0.52 ? 1.0 - (lifeT - 0.52) / 0.48 : 1.0;
        p.alpha = p.baseAlpha * fadeIn * fadeOut;
        dirtScore += p.alpha * 0.05;
      } else if (p.type === TYPE_MICROBEAD) {
        const fadeIn = p.age < 0.08 ? p.age / 0.08 : 1.0;
        const fadeOut = lifeT > 0.46 ? 1.0 - (lifeT - 0.46) / 0.54 : 1.0;
        p.alpha = p.baseAlpha * fadeIn * fadeOut;
        dirtScore += p.alpha * 0.03;
      } else {
        // Alpine silt dust veil
        p.nx += p.vx * step + Math.sin(p.age * p.wobbleFreq + p.wobblePhase) * p.wobbleAmp * step;
        p.ny += p.vy * step;
        p.scale += step * 0.045;
        const fadeIn = p.age < 0.16 ? p.age / 0.16 : 1.0;
        const fadeOut = lifeT > 0.36 ? 1.0 - (lifeT - 0.36) / 0.64 : 1.0;
        p.alpha = p.baseAlpha * fadeIn * fadeOut;
        dirtScore += p.alpha * 0.08;
      }

      liveCount++;
    }

    activeCount = liveCount;
    dirtyIntensity = clamp(dirtScore, 0, 1);
    const smoothRate = 1.0 - Math.exp(-step * 3.5);
    smoothedDirt += (dirtyIntensity - smoothedDirt) * smoothRate;

    // Clear frame
    ctx.clearRect(0, 0, viewW, viewH);

    if (activeCount === 0 && smoothedDirt <= 0.002) {
      canvasIsClear = true;
      return;
    }

    // Subtle curved goggle-rim smudge vignette — only softly visible when lens dirtiness is high
    if (vignetteGrad && smoothedDirt > 0.30) {
      const vigFactor = smoothstep(0.30, 0.92, smoothedDirt);
      ctx.save();
      ctx.globalAlpha = vigFactor * 0.62;
      ctx.fillStyle = vignetteGrad;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.restore();
    }

    // Pass 1: Powdery alpine dust silt (furthest back)
    for (let i = 0; i < maxActive; i++) {
      const p = pool[i];
      if (!p.active || p.type !== TYPE_DUST || p.alpha <= 0.004) continue;
      const drawSize = p.baseSize * p.scale;
      const half = drawSize * 0.5;
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.nx * viewW, p.ny * viewH);
      ctx.rotate(p.rotation);
      ctx.drawImage(dustClusters[p.spriteIdx], -half, -half, drawSize, drawSize);
      ctx.restore();
    }

    // Pass 2: Micro-bead mist spray clusters
    for (let i = 0; i < maxActive; i++) {
      const p = pool[i];
      if (!p.active || p.type !== TYPE_MICROBEAD || p.alpha <= 0.004) continue;
      const drawSize = p.baseSize * p.scale;
      const half = drawSize * 0.5;
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.nx * viewW, p.ny * viewH);
      ctx.rotate(p.rotation);
      ctx.drawImage(microBeads[p.spriteIdx], -half, -half, drawSize, drawSize);
      ctx.restore();
    }

    // Pass 3: Mud splatters (matte dry variant + wet glossy crossfade over 2.8s)
    for (let i = 0; i < maxActive; i++) {
      const p = pool[i];
      if (!p.active || p.type !== TYPE_MUD || p.alpha <= 0.004) continue;
      const drawSize = p.baseSize * p.scale;
      const half = drawSize * 0.5;
      const pair = mudPairs[p.spriteIdx];
      ctx.save();
      ctx.translate(p.nx * viewW, p.ny * viewH);
      ctx.rotate(p.rotation);

      if (p.wetness < 0.995) {
        ctx.globalAlpha = p.alpha * (1.0 - p.wetness * 0.52);
        ctx.drawImage(pair.dry, -half, -half, drawSize, drawSize);
      }
      if (p.wetness > 0.005) {
        ctx.globalAlpha = p.alpha * p.wetness;
        ctx.drawImage(pair.wet, -half, -half, drawSize, drawSize);
      }
      ctx.restore();
    }

    // Pass 4: Evaporating glistening wet streaks + refractive water droplets
    for (let i = 0; i < maxActive; i++) {
      const p = pool[i];
      if (!p.active || p.type !== TYPE_WATER || p.alpha <= 0.004) continue;

      const x = p.nx * viewW;
      const y = p.ny * viewH;

      // Delicate tapered evaporating wet trail behind trickling drop
      if (p.trailCount >= 2) {
        const base = p.slot * MAX_TRAIL_POINTS;
        const startSlot = (p.trailHead - p.trailCount + MAX_TRAIL_POINTS) % MAX_TRAIL_POINTS;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (let k = 0; k < p.trailCount - 1; k++) {
          const idx0 = base + ((startSlot + k) % MAX_TRAIL_POINTS);
          const idx1 = base + ((startSlot + k + 1) % MAX_TRAIL_POINTS);
          const age1 = trailAge[idx1];
          if (age1 >= TRAIL_EVAP_SECONDS) continue;

          const evap = 1.0 - age1 / TRAIL_EVAP_SECONDS;
          const evapEase = evap * evap;
          const width = Math.max(0.8, p.baseSize * 0.14 * (0.35 + evap * 0.65));

          const x0 = trailX[idx0] * viewW;
          const y0 = trailY[idx0] * viewH;
          const x1 = trailX[idx1] * viewW;
          const y1 = trailY[idx1] * viewH;

          // Subtle translucent cool wet body streak
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineWidth = width;
          ctx.globalAlpha = p.alpha * evapEase * 0.28;
          ctx.strokeStyle = 'rgba(205, 232, 248, 0.85)';
          ctx.stroke();

          // Tiny crisp specular highlight ridge on fresher portion of streak
          if (evap > 0.35) {
            ctx.beginPath();
            ctx.moveTo(x0 - width * 0.22, y0);
            ctx.lineTo(x1 - width * 0.22, y1);
            ctx.lineWidth = Math.max(0.5, width * 0.30);
            ctx.globalAlpha = p.alpha * (evap - 0.35) * 0.42;
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      const drawSize = p.baseSize * p.scale;
      const half = drawSize * 0.5;
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(x, y);
      ctx.rotate(p.rotation);
      ctx.drawImage(waterDrops[p.spriteIdx], -half, -half, drawSize, drawSize);
      ctx.restore();
    }

    canvasIsClear = false;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clear();
    if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    vignetteGrad = null;
  }

  // Initial viewport sizing
  resize();

  return {
    canvas,
    emitMudSplatter,
    emitWaterSpray,
    emitDustVeil,
    setFpvActive,
    update,
    clear,
    resize,
    setQuality,
    dispose,
  };
}
