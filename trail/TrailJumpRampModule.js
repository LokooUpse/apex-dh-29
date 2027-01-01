/**
 * TrailJumpRampModule.js
 * Hyper-detailed, near-realistic Pro DH timber-and-dirt kicker jump module for Three.js.
 *
 * Pure ES module with ZERO bare 'three' imports. Pass the THREE namespace as the first argument.
 *
 * Export contract:
 *   export function createTrailJumpRamp(THREE, options = {})
 *     -> { group, variants: { kickerRamp }, bounds, dispose }
 *
 * Rider approach: from -Z toward +Z.
 * Deck transition: concave quadratic parabola
 *   z in [-2.2, +2.2] (length 4.4m), width 2.1m
 *   y(z) = 0.02 + 1.28 * ((z + 2.2) / 4.4)^2
 *   Entry (z = -2.2m): y = 0.02m, slope = 0.00 deg
 *   Lip   (z = +2.2m): y = 1.30m, slope = 30.19 deg (~30 deg takeoff)
 */

const RAMP_LENGTH = 4.4;
const HALF_LENGTH = RAMP_LENGTH * 0.5; // 2.2
const RAMP_WIDTH = 2.1;
const HALF_WIDTH = RAMP_WIDTH * 0.5;   // 1.05
const ENTRY_Y = 0.02;
const LIP_Y = 1.30;
const RISE_Y = LIP_Y - ENTRY_Y;        // 1.28
const POST_ANCHOR_Y = -0.35;
const SLAT_COUNT = 26;

/** Exact parabolic deck height at local Z (clamped or evaluated on [-2.2, 2.2]). */
function deckHeightAtZ(z) {
  const t = Math.max(0, Math.min(1, (z + HALF_LENGTH) / RAMP_LENGTH));
  return ENTRY_Y + RISE_Y * t * t;
}

/** Exact deck derivative dy/dz at local Z. */
function deckSlopeAtZ(z) {
  const t = Math.max(0, Math.min(1, (z + HALF_LENGTH) / RAMP_LENGTH));
  return (2 * RISE_Y * t) / RAMP_LENGTH;
}

/** Exact pitch angle in radians (positive = nose up toward +Z). */
function deckAngleAtZ(z) {
  return Math.atan(deckSlopeAtZ(z));
}

/** Deterministic PRNG (Mulberry32) so every build is reproducible and organic. */
function createRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fast tileable 2D value noise with integer period. */
function createTileableNoise(period = 16, seed = 42) {
  const rng = createRng(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const sample = (x, y) => {
    const xi = ((Math.floor(x) % period) + period) % period;
    const yi = ((Math.floor(y) % period) + period) % period;
    const x1 = (xi + 1) % period;
    const y1 = (yi + 1) % period;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = grid[yi * period + xi];
    const b = grid[yi * period + x1];
    const c = grid[y1 * period + xi];
    const d = grid[y1 * period + x1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };

  return (u, v, octaves = 4, persistence = 0.5) => {
    let total = 0;
    let amp = 1;
    let freq = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      total += sample(u * period * freq, v * period * freq) * amp;
      norm += amp;
      amp *= persistence;
      freq *= 2;
    }
    return total / norm;
  };
}

/** Clamp helper. */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Lerp helper. */
function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Create a 2D HTMLCanvasElement safely (returns null in headless Node environments). */
function createCanvas(width, height) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/**
 * Compute a wrapped 3x3 Sobel normal map canvas from a scalar Float32Array heightfield.
 * @param {Float32Array} height - row-major array of size width * height in [0, 1]
 * @param {number} width
 * @param {number} heightPx
 * @param {number} strength - bump intensity multiplier
 */
function buildSobelNormalCanvas(height, width, heightPx, strength = 2.4) {
  const canvas = createCanvas(width, heightPx);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;

  const hAt = (x, y) => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % heightPx) + heightPx) % heightPx;
    return height[wy * width + wx];
  };

  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      const tl = hAt(x - 1, y - 1);
      const t  = hAt(x,     y - 1);
      const tr = hAt(x + 1, y - 1);
      const l  = hAt(x - 1, y);
      const r  = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b  = hAt(x,     y + 1);
      const br = hAt(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * width + x) * 4;
      data[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Build a roughness CanvasTexture source from a scalar Float32Array in [0, 1]. */
function buildGrayscaleCanvas(values, width, heightPx) {
  const canvas = createCanvas(width, heightPx);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;
  for (let i = 0; i < width * heightPx; i++) {
    const v = Math.round(clamp(values[i], 0, 1) * 255);
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Wrap a canvas into a configured THREE.CanvasTexture and track it for disposal. */
function makeTexture(THREE, canvas, textures, { isSRGB = false, repeatX = 1, repeatY = 1, wrap = true, anisotropy = 8 } = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  if (isSRGB && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (!isSRGB && 'NoColorSpace' in THREE) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  textures.push(tex);
  return tex;
}

/**
 * 1. Compacted damp trail clay/dirt with tire-knobby ruts and gravel flecks (1024x1024).
 */
function createTrailClayTextures(THREE, textures) {
  const size = 1024;
  const albedoCanvas = createCanvas(size, size);
  if (!albedoCanvas) {
    return { map: null, normalMap: null, roughnessMap: null, size };
  }

  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const nMacro = createTileableNoise(8, 101);
  const nMed = createTileableNoise(24, 202);
  const nFine = createTileableNoise(64, 303);
  const rng = createRng(404);

  // Pre-generate angular gravel flecks & small pebbles
  const pebbleCount = 2400;
  const pebbles = new Array(pebbleCount);
  for (let i = 0; i < pebbleCount; i++) {
    pebbles[i] = {
      x: rng() * size,
      y: rng() * size,
      r: 1.0 + Math.pow(rng(), 2.2) * 5.2,
      shade: 0.35 + rng() * 0.45,
      warm: (rng() - 0.5) * 0.14,
    };
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Repeating knobby MTB tread imprint along V
    const knobWave = Math.sin(v * Math.PI * 52);
    const knobAlt = Math.sin(v * Math.PI * 52 + Math.PI * 0.5);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const m = nMacro(u, v, 3, 0.55);
      const d = nMed(u, v, 3, 0.52);
      const f = nFine(u, v, 2, 0.5);

      // Center bike-tire rut tracks (primary center rut + secondary offset line)
      const distCenter = Math.abs(u - 0.5);
      const distSub1 = Math.abs(u - 0.435);
      const distSub2 = Math.abs(u - 0.575);

      const mainRut = Math.exp(-Math.pow(distCenter / 0.062, 2));
      const sideBerm = Math.exp(-Math.pow((distCenter - 0.105) / 0.048, 2));
      const subRut = 0.42 * Math.exp(-Math.pow(distSub1 / 0.036, 2)) + 0.36 * Math.exp(-Math.pow(distSub2 / 0.032, 2));

      // Knobby tire marks inside the ruts
      const centerKnobs = Math.max(0, knobWave) * Math.exp(-Math.pow(distCenter / 0.032, 2));
      const shoulderKnobs = Math.max(0, knobAlt) * Math.exp(-Math.pow((distCenter - 0.038) / 0.018, 2));
      const treadCarve = (centerKnobs * 0.65 + shoulderKnobs * 0.55) * 0.14;

      // Subtle damp clay puddles in deepest rut micro-depressions
      const dampness = clamp(mainRut * 0.55 + subRut * 0.25 + (0.52 - m) * 0.65, 0, 1);

      let h = 0.50 + (m - 0.5) * 0.28 + (d - 0.5) * 0.18 + (f - 0.5) * 0.10;
      h -= mainRut * 0.22 + subRut * 0.08 + treadCarve;
      h += sideBerm * 0.09;
      h = clamp(h, 0, 1);
      height[idx] = h;

      // Base terracotta/loamy damp trail clay palette
      let r = lerp(116, 78, dampness);
      let g = lerp(81, 52, dampness);
      let b = lerp(52, 34, dampness);

      // Variation from soil strata and organic loam
      const soilVar = (m - 0.5) * 34 + (d - 0.5) * 20 + (f - 0.5) * 14;
      r += soilVar;
      g += soilVar * 0.78;
      b += soilVar * 0.56;

      // Darker compacted tire rut grooves
      const rutDarken = 1.0 - (mainRut * 0.32 + subRut * 0.16 + treadCarve * 1.4);
      r *= rutDarken;
      g *= rutDarken * 0.98;
      b *= rutDarken * 0.96;

      // Slightly drier, lighter loosened dirt on pushed-up berms
      if (sideBerm > 0.05) {
        r += sideBerm * 16;
        g += sideBerm * 11;
        b += sideBerm * 7;
      }

      data[pIdx]     = Math.round(clamp(r, 0, 255));
      data[pIdx + 1] = Math.round(clamp(g, 0, 255));
      data[pIdx + 2] = Math.round(clamp(b, 0, 255));
      data[pIdx + 3] = 255;

      // Roughness: damp compacted clay in ruts is glossier (0.48-0.66), dry outer soil is matte (0.86-0.96)
      rough[idx] = clamp(lerp(0.93, 0.52, dampness) + (f - 0.5) * 0.08 - treadCarve * 0.25, 0.38, 0.98);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Stamp gravel flecks into albedo, height, and roughness
  for (let i = 0; i < pebbleCount; i++) {
    const p = pebbles[i];
    const base = Math.round(p.shade * 185);
    const pr = clamp(Math.round(base * (1 + p.warm)), 45, 215);
    const pg = clamp(Math.round(base * (0.95 + p.warm * 0.35)), 42, 205);
    const pb = clamp(Math.round(base * (0.86 - p.warm * 0.35)), 38, 195);

    ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, p.r, p.r * 0.72, (i * 1.13) % Math.PI, 0, Math.PI * 2);
    ctx.fill();

    const ix = Math.floor(p.x) % size;
    const iy = Math.floor(p.y) % size;
    const rad = Math.ceil(p.r);
    for (let dy = -rad; dy <= rad; dy++) {
      const py = ((iy + dy) + size) % size;
      for (let dx = -rad; dx <= rad; dx++) {
        const px = ((ix + dx) + size) % size;
        const distSq = dx * dx + dy * dy;
        if (distSq <= p.r * p.r) {
          const idx = py * size + px;
          const dome = Math.sqrt(1 - distSq / (p.r * p.r + 0.01));
          height[idx] = clamp(height[idx] + dome * 0.20, 0, 1);
          rough[idx] = clamp(rough[idx] - dome * 0.09, 0.42, 0.98);
        }
      }
    }
  }

  const normalCanvas = buildSobelNormalCanvas(height, size, size, 3.2);
  const roughCanvas = buildGrayscaleCanvas(rough, size, size);

  return {
    map: makeTexture(THREE, albedoCanvas, textures, { isSRGB: true, repeatX: 1, repeatY: 1, wrap: false }),
    normalMap: makeTexture(THREE, normalCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: false }),
    roughnessMap: makeTexture(THREE, roughCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: false }),
    size,
  };
}

/**
 * 2. Mud-splattered weathered ramp timber planks (1024x1024) + optional worn warning chevrons at lip.
 */
function createRampTimberTextures(THREE, textures, { withChevron = false } = {}) {
  const size = 1024;
  const albedoCanvas = createCanvas(size, size);
  if (!albedoCanvas) {
    return { map: null, normalMap: null, roughnessMap: null, size };
  }

  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const nGrain = createTileableNoise(32, withChevron ? 777 : 505);
  const nKnot = createTileableNoise(10, withChevron ? 888 : 606);
  const nMud = createTileableNoise(12, withChevron ? 999 : 707);

  // Horizontal grain along U (across plank width), split into 4 weathered board bands along V
  const bandCount = withChevron ? 1 : 4;
  const rng = createRng(withChevron ? 9123 : 3129);
  const bandTints = [];
  for (let b = 0; b < bandCount; b++) {
    bandTints.push({
      r: 0.86 + rng() * 0.24,
      g: 0.84 + rng() * 0.22,
      b: 0.82 + rng() * 0.20,
      phase: rng() * 10,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const bandFloat = v * bandCount;
    const bandIdx = Math.min(bandCount - 1, Math.floor(bandFloat));
    const bandV = bandFloat - bandIdx;
    const tint = bandTints[bandIdx];

    // Dark seam between plank bands
    const edgeDist = Math.min(bandV, 1 - bandV);
    const seamFactor = withChevron ? 1.0 : clamp(edgeDist / 0.018, 0, 1);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const warp = nKnot(u * 1.3 + tint.phase, v * 0.9, 3, 0.5) * 0.14;
      const ring = Math.sin((v * 22 + warp * 9 + tint.phase) * Math.PI) * 0.5 + 0.5;
      const fiber = nGrain(u * 0.25, v * 2.2, 3, 0.55);
      const fine = nGrain(u * 1.0, v * 6.0, 2, 0.5);

      // Center tire wear + mud splatter toward plank edges
      const centerDist = Math.abs(u - 0.5);
      const tireTrackWear = Math.exp(-Math.pow(centerDist / 0.16, 2));
      const mudMaskRaw = nMud(u * 1.4, v * 1.4, 4, 0.58);
      const edgeMud = clamp((centerDist - 0.20) * 2.2, 0, 0.55);
      const mudFactor = clamp((mudMaskRaw - 0.53) * 3.1 + edgeMud * 0.65 + tireTrackWear * 0.18, 0, 0.88);

      // Base aged pressure-treated Douglas fir / cedar tone
      let r = lerp(112, 152, fiber * 0.65 + ring * 0.35) * tint.r;
      let g = lerp(84, 118, fiber * 0.65 + ring * 0.35) * tint.g;
      let b = lerp(57, 82, fiber * 0.65 + ring * 0.35) * tint.b;

      // Dark grain check cracks
      const crack = ring < 0.12 ? (0.12 - ring) * 4.5 : 0;
      r *= 1.0 - crack * 0.35;
      g *= 1.0 - crack * 0.38;
      b *= 1.0 - crack * 0.40;

      // Slight silvered weathering on exposed high ridges
      const silver = clamp((fine - 0.62) * 1.8, 0, 0.22);
      r = lerp(r, 148, silver);
      g = lerp(g, 142, silver);
      b = lerp(b, 134, silver);

      // Darkened center tire-rubber & damp trail-mud track
      r = lerp(r, 64, tireTrackWear * 0.36);
      g = lerp(g, 48, tireTrackWear * 0.36);
      b = lerp(b, 35, tireTrackWear * 0.36);

      // Painted high-visibility worn warning chevron stripes for the takeoff lip plank
      let paintMask = 0;
      if (withChevron) {
        // Bold symmetric chevron arrows pointing toward +Z (top of lip)
        const chevU = Math.abs(u - 0.5) * 2.0;
        const stripePhase = ((u * 8.0 + (1.0 - Math.abs(u - 0.5) * 2.0) * 0.0) % 1.0 + 1.0) % 1.0;
        // Diagonal mirrored chevron bands across the 2.1m lip strip
        const diag = ((chevU * 5.2 + v * 1.35) % 1.0 + 1.0) % 1.0;
        const isOrange = diag < 0.52;
        const isWhiteAccent = v > 0.72 && v < 0.90 && diag >= 0.52 && diag < 0.60;

        // Heavy tire scuffing & peeling wear near center and leading edge
        const chipNoise = nMud(u * 3.8, v * 3.8, 3, 0.55);
        const edgeWear = v < 0.14 ? (0.14 - v) * 3.6 : 0;
        const tireScuff = tireTrackWear * 0.45 * chipNoise;
        paintMask = clamp(1.0 - (chipNoise - 0.56) * 2.4 - edgeWear - tireScuff, 0, 0.95);

        if (paintMask > 0.02) {
          let pr, pg, pb;
          if (isOrange) {
            // High-vis weathered DH safety orange-red
            pr = 232;
            pg = 74;
            pb = 24;
          } else if (isWhiteAccent) {
            // Reflective weathered white tick
            pr = 236;
            pg = 232;
            pb = 222;
          } else {
            // Matte charcoal-black warning stripe
            pr = 28;
            pg = 28;
            pb = 30;
          }
          r = lerp(r, pr, paintMask * 0.92);
          g = lerp(g, pg, paintMask * 0.92);
          b = lerp(b, pb, paintMask * 0.92);
        }
        // Suppress unused variable lint
        void stripePhase;
      }

      // Mud splatters layered on top (including across the chevron lip paint)
      const mudColorR = 82 + (fine - 0.5) * 18;
      const mudColorG = 56 + (fine - 0.5) * 14;
      const mudColorB = 36 + (fine - 0.5) * 10;
      const effectiveMud = withChevron ? mudFactor * 0.52 : mudFactor;
      r = lerp(r, mudColorR, effectiveMud);
      g = lerp(g, mudColorG, effectiveMud);
      b = lerp(b, mudColorB, effectiveMud);

      // Plank band bevel seam
      r *= lerp(0.32, 1.0, seamFactor);
      g *= lerp(0.32, 1.0, seamFactor);
      b *= lerp(0.32, 1.0, seamFactor);

      data[pIdx]     = Math.round(clamp(r, 0, 255));
      data[pIdx + 1] = Math.round(clamp(g, 0, 255));
      data[pIdx + 2] = Math.round(clamp(b, 0, 255));
      data[pIdx + 3] = 255;

      let h = 0.52 + (fiber - 0.5) * 0.24 + (ring - 0.5) * 0.14 - crack * 0.28;
      h += effectiveMud * 0.12;
      h *= lerp(0.18, 1.0, seamFactor);
      height[idx] = clamp(h, 0, 1);

      let rv = 0.84 - tireTrackWear * 0.16 + (fine - 0.5) * 0.09;
      rv = lerp(rv, 0.56, effectiveMud * 0.65);
      if (withChevron && paintMask > 0.2) {
        rv = lerp(rv, 0.44, paintMask * 0.55);
      }
      rough[idx] = clamp(rv, 0.32, 0.98);
    }
  }

  ctx.putImageData(img, 0, 0);

  const normalCanvas = buildSobelNormalCanvas(height, size, size, 2.8);
  const roughCanvas = buildGrayscaleCanvas(rough, size, size);

  return {
    map: makeTexture(THREE, albedoCanvas, textures, { isSRGB: true, repeatX: 1, repeatY: 1, wrap: !withChevron }),
    normalMap: makeTexture(THREE, normalCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: !withChevron }),
    roughnessMap: makeTexture(THREE, roughCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: !withChevron }),
    size,
  };
}

/**
 * 3a. Angular granite/slate retaining stone texture (512x512) + Sobel normalMap + roughnessMap.
 */
function createStoneTextures(THREE, textures) {
  const size = 512;
  const albedoCanvas = createCanvas(size, size);
  if (!albedoCanvas) {
    return { map: null, normalMap: null, roughnessMap: null, size };
  }

  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const nMacro = createTileableNoise(8, 1201);
  const nCracks = createTileableNoise(18, 1202);
  const nGrain = createTileableNoise(48, 1203);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      const m = nMacro(u, v, 3, 0.55);
      const c = nCracks(u, v, 3, 0.5);
      const g = nGrain(u, v, 2, 0.5);

      const ridge = 1.0 - Math.abs(c * 2.0 - 1.0);
      const crackLine = ridge > 0.88 ? (ridge - 0.88) / 0.12 : 0;

      // Subtle forest moss in stone crevices
      const moss = clamp((m - 0.62) * 3.0 * (1.0 - g * 0.45), 0, 0.55);
      const base = 104 + (m - 0.5) * 44 + (g - 0.5) * 32 - crackLine * 46;

      let r = base * 1.02;
      let gr = base * 1.00;
      let b = base * 0.96;

      // Warm iron staining patches
      if (m < 0.36) {
        const stain = (0.36 - m) * 1.4;
        r += stain * 22;
        gr += stain * 10;
        b -= stain * 6;
      }

      // Moss tint
      r = lerp(r, 64, moss);
      gr = lerp(gr, 84, moss);
      b = lerp(b, 46, moss);

      data[pIdx]     = Math.round(clamp(r, 0, 255));
      data[pIdx + 1] = Math.round(clamp(gr, 0, 255));
      data[pIdx + 2] = Math.round(clamp(b, 0, 255));
      data[pIdx + 3] = 255;

      height[idx] = clamp(0.5 + (m - 0.5) * 0.3 + (g - 0.5) * 0.22 - crackLine * 0.36, 0, 1);
      rough[idx] = clamp(0.86 + (g - 0.5) * 0.14 + moss * 0.08 - crackLine * 0.1, 0.68, 0.98);
    }
  }
  ctx.putImageData(img, 0, 0);

  const normalCanvas = buildSobelNormalCanvas(height, size, size, 3.0);
  const roughCanvas = buildGrayscaleCanvas(rough, size, size);

  return {
    map: makeTexture(THREE, albedoCanvas, textures, { isSRGB: true, repeatX: 1, repeatY: 1, wrap: true }),
    normalMap: makeTexture(THREE, normalCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: true }),
    roughnessMap: makeTexture(THREE, roughCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 1, wrap: true }),
    size,
  };
}

/**
 * 3b. Rough conifer log bark texture (512x512) + Sobel normalMap + roughnessMap.
 */
function createBarkTextures(THREE, textures) {
  const size = 512;
  const albedoCanvas = createCanvas(size, size);
  if (!albedoCanvas) {
    return { map: null, normalMap: null, roughnessMap: null, size };
  }

  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  const nFurrow = createTileableNoise(16, 1501);
  const nPlates = createTileableNoise(10, 1502);
  const nMicro = createTileableNoise(48, 1503);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const pIdx = idx * 4;

      // Vertical bark ridges along V
      const warp = nPlates(u, v, 2, 0.5) * 0.08;
      const furrow = Math.abs(Math.sin(((u + warp) * 14 + nFurrow(u * 2, v * 0.6, 2, 0.5) * 1.4) * Math.PI));
      const plate = nPlates(u * 1.5, v * 0.8, 3, 0.55);
      const micro = nMicro(u, v, 2, 0.5);

      const ridge = clamp(Math.pow(furrow, 0.55) * 0.72 + plate * 0.28, 0, 1);
      const moss = clamp((plate - 0.68) * 2.5 * (1 - ridge * 0.5), 0, 0.5);

      let r = lerp(42, 108, ridge) + (micro - 0.5) * 18;
      let g = lerp(31, 78, ridge) + (micro - 0.5) * 14;
      let b = lerp(24, 56, ridge) + (micro - 0.5) * 11;

      r = lerp(r, 56, moss);
      g = lerp(g, 82, moss);
      b = lerp(b, 42, moss);

      data[pIdx]     = Math.round(clamp(r, 0, 255));
      data[pIdx + 1] = Math.round(clamp(g, 0, 255));
      data[pIdx + 2] = Math.round(clamp(b, 0, 255));
      data[pIdx + 3] = 255;

      height[idx] = clamp(ridge * 0.82 + micro * 0.18, 0, 1);
      rough[idx] = clamp(0.88 + (1 - ridge) * 0.08 + (micro - 0.5) * 0.06, 0.76, 0.99);
    }
  }
  ctx.putImageData(img, 0, 0);

  const normalCanvas = buildSobelNormalCanvas(height, size, size, 3.6);
  const roughCanvas = buildGrayscaleCanvas(rough, size, size);

  return {
    map: makeTexture(THREE, albedoCanvas, textures, { isSRGB: true, repeatX: 1, repeatY: 2, wrap: true }),
    normalMap: makeTexture(THREE, normalCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 2, wrap: true }),
    roughnessMap: makeTexture(THREE, roughCanvas, textures, { isSRGB: false, repeatX: 1, repeatY: 2, wrap: true }),
    size,
  };
}

/**
 * High-visibility weathered chevron marker tape texture for trailside kicker stakes (256x256).
 */
function createStakeTapeTexture(THREE, textures) {
  const size = 256;
  const canvas = createCanvas(size, size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f2f0ea';
  ctx.fillRect(0, 0, size, size);

  // Diagonal orange-red & black hazard stripes
  ctx.save();
  for (let i = -size; i < size * 2; i += 64) {
    ctx.fillStyle = '#e8481c';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 32, 0);
    ctx.lineTo(i + 32 + size * 0.75, size);
    ctx.lineTo(i + size * 0.75, size);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#1b1b1d';
    ctx.beginPath();
    ctx.moveTo(i + 32, 0);
    ctx.lineTo(i + 44, 0);
    ctx.lineTo(i + 44 + size * 0.75, size);
    ctx.lineTo(i + 32 + size * 0.75, size);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Subtle grime flecks
  const rng = createRng(8080);
  for (let i = 0; i < 420; i++) {
    const gx = rng() * size;
    const gy = rng() * size;
    const gr = 1 + rng() * 3.5;
    ctx.fillStyle = `rgba(58, 40, 26, ${0.12 + rng() * 0.25})`;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
  }

  return makeTexture(THREE, canvas, textures, { isSRGB: true, repeatX: 1, repeatY: 1, wrap: true });
}

/**
 * Helper to apply shadow flags consistently to every mesh.
 */
function enableShadows(mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Create a curved timber stringer beam following the exact underside of the parabolic deck.
 */
function createCurvedStringerGeometry(THREE, width, depth, segments = 28) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const halfW = width * 0.5;

  // Cross-section offsets relative to top surface at z: (x, normalOffset)
  // Top sits slightly beneath the deck slats (slatThickness = 0.055m).
  const slatThickness = 0.055;
  const profile = [
    { x: -halfW, offset: -slatThickness },
    { x:  halfW, offset: -slatThickness },
    { x:  halfW, offset: -slatThickness - depth },
    { x: -halfW, offset: -slatThickness - depth },
  ];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = lerp(-HALF_LENGTH + 0.06, HALF_LENGTH - 0.03, t);
    const y = deckHeightAtZ(z);
    const angle = deckAngleAtZ(z);
    const ny = Math.cos(angle);
    const nz = -Math.sin(angle);

    for (let k = 0; k < 4; k++) {
      const px = profile[k].x;
      const py = y + ny * profile[k].offset;
      const pz = z + nz * profile[k].offset;
      positions.push(px, Math.max(POST_ANCHOR_Y + 0.08, py), pz);
      uvs.push(t * 2.5, k / 3);
    }
  }

  const pushQuad = (a, b, c, d) => {
    indices.push(a, b, c, a, c, d);
  };

  for (let i = 0; i < segments; i++) {
    const base = i * 4;
    const next = (i + 1) * 4;
    // Top face
    pushQuad(base + 0, base + 1, next + 1, next + 0);
    // Right face
    pushQuad(base + 1, base + 2, next + 2, next + 1);
    // Bottom face
    pushQuad(base + 2, base + 3, next + 3, next + 2);
    // Left face
    pushQuad(base + 3, base + 0, next + 0, next + 3);
  }
  // Start & end caps
  pushQuad(0, 3, 2, 1);
  const end = segments * 4;
  pushQuad(end + 0, end + 1, end + 2, end + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a sculpted compacted clay/dirt transition apron mesh.
 */
function createDirtApronGeometry(THREE, { zStart, zEnd, widthStart, widthEnd, segX = 28, segZ = 18, heightFn }) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ;
    const z = lerp(zStart, zEnd, vz);
    const w = lerp(widthStart, widthEnd, vz);
    for (let ix = 0; ix <= segX; ix++) {
      const ux = ix / segX;
      const x = (ux - 0.5) * w;
      const y = heightFn(x, z, ux, vz);
      positions.push(x, y, z);
      uvs.push(ux, vz);
    }
  }

  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, d, c, a, c, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create an angular retaining stone geometry by faceting & displacing an IcosahedronGeometry.
 */
function createAngularStoneGeometry(THREE, radius, detail, seed) {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  const rng = createRng(seed);

  // Random flattening planes for realistic fractured angular granite faces
  const planes = [];
  for (let p = 0; p < 5; p++) {
    const vx = rng() * 2 - 1;
    const vy = rng() * 2 - 1;
    const vz = rng() * 2 - 1;
    const len = Math.hypot(vx, vy, vz) || 1;
    planes.push({
      nx: vx / len,
      ny: vy / len,
      nz: vz / len,
      d: radius * (0.64 + rng() * 0.24),
    });
  }

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const excess = (dot - pl.d) * 0.72;
        x -= pl.nx * excess;
        y -= pl.ny * excess;
        z -= pl.nz * excess;
      }
    }

    // Subtle per-vertex roughness & natural flatter base
    const jitter = 0.90 + 0.18 * Math.sin(x * 13.7 + y * 9.3 + z * 11.1 + seed);
    x *= jitter * 1.18;
    y *= jitter * 0.68;
    z *= jitter * 1.04;
    if (y < -radius * 0.42) y = -radius * 0.42;

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a single notched timber log mesh (horizontal crib log with subtle end taper & saddle notches).
 */
function createNotchedLogGeometry(THREE, length, radius, radialSegs = 12, notchOffsets = []) {
  const geo = new THREE.CylinderGeometry(radius * 0.97, radius * 1.03, length, radialSegs, 14, false);
  geo.rotateX(Math.PI * 0.5); // align along Z axis
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);

    // Subtle organic bark wobble
    const wobble = 1.0 + 0.05 * Math.sin(z * 5.2 + x * 17.0) * Math.cos(y * 14.0);
    x *= wobble;
    y *= wobble;

    // Carve saddle notch on top/bottom near cross-tie intersections
    if (notchOffsets.length > 0) {
      for (let n = 0; n < notchOffsets.length; n++) {
        const dz = Math.abs(z - notchOffsets[n]);
        if (dz < radius * 1.35 && y > 0) {
          const factor = 1.0 - Math.cos((dz / (radius * 1.35)) * Math.PI * 0.5);
          y *= lerp(0.55, 1.0, factor);
        }
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Build the complete Pro DH timber-and-dirt kicker jump ramp.
 *
 * @param {object} THREE - The Three.js module namespace
 * @param {object} [options] - Optional configuration
 * @param {number} [options.seed=1337] - Deterministic seed for weathering/stones/slat variation
 * @returns {{ group: object, variants: { kickerRamp: object }, bounds: object, dispose: Function }}
 */
export function createTrailJumpRamp(THREE, options = {}) {
  const seed = Number.isFinite(options.seed) ? options.seed : 1337;
  const rng = createRng(seed);

  const geometries = [];
  const materials = [];
  const textures = [];

  const trackGeo = (g) => {
    geometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    materials.push(m);
    return m;
  };

  // --- Procedural PBR Textures ---
  const clayTex = createTrailClayTextures(THREE, textures);
  const timberTex = createRampTimberTextures(THREE, textures, { withChevron: false });
  const chevronTex = createRampTimberTextures(THREE, textures, { withChevron: true });
  const stoneTex = createStoneTextures(THREE, textures);
  const barkTex = createBarkTextures(THREE, textures);
  const stakeTapeTex = createStakeTapeTexture(THREE, textures);

  // --- Materials ---
  const clayMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: clayTex.map,
    normalMap: clayTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: clayTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
  }));

  const timberDeckMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: timberTex.map,
    normalMap: timberTex.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: timberTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.03,
  }));

  const chevronLipMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: chevronTex.map,
    normalMap: chevronTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: chevronTex.roughnessMap,
    roughness: 0.72,
    metalness: 0.04,
  }));

  const framingTimberMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xc2aa8c,
    map: timberTex.map,
    normalMap: timberTex.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: timberTex.roughnessMap,
    roughness: 0.90,
    metalness: 0.02,
  }));

  const logBarkMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: barkTex.roughnessMap,
    roughness: 0.94,
    metalness: 0.01,
  }));

  const stoneMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: stoneTex.map,
    normalMap: stoneTex.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: stoneTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.04,
  }));

  const steelMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x3b3e42,
    roughness: 0.56,
    metalness: 0.78,
  }));

  const stakeWoodMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd0b898,
    map: timberTex.map,
    roughness: 0.90,
    metalness: 0.02,
  }));

  const stakeTapeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: stakeTapeTex,
    roughness: 0.42,
    metalness: 0.08,
  }));

  // --- Root Groups ---
  const group = new THREE.Group();
  group.name = 'TrailJumpRampRoot';

  const kickerRamp = new THREE.Group();
  kickerRamp.name = 'kickerRamp';
  group.add(kickerRamp);

  // Sub-groups for clean scene hierarchy
  const deckGroup = new THREE.Group();
  deckGroup.name = 'RidingDeck';
  const skeletonGroup = new THREE.Group();
  skeletonGroup.name = 'TimberSkeleton';
  const cribGroup = new THREE.Group();
  cribGroup.name = 'NotchedLogCribWalls';
  const dirtGroup = new THREE.Group();
  dirtGroup.name = 'ClayApronsAndBerms';
  const stoneGroup = new THREE.Group();
  stoneGroup.name = 'RetainingStones';
  const markerGroup = new THREE.Group();
  markerGroup.name = 'TakeoffMarkers';
  kickerRamp.add(skeletonGroup, cribGroup, dirtGroup, stoneGroup, deckGroup, markerGroup);

  // =========================================================================
  // 1. CURVED RIDING DECK — 26 tight timber slats along parabolic tangent
  // =========================================================================
  const slatThickness = 0.055;
  const slatStepZ = RAMP_LENGTH / SLAT_COUNT;
  const slatDepth = slatStepZ * 0.935; // tight ~6.5% drainage gap between slats

  const slatBaseGeo = trackGeo(new THREE.BoxGeometry(RAMP_WIDTH, slatThickness, slatDepth));
  const lipChevronGeo = trackGeo(new THREE.BoxGeometry(RAMP_WIDTH + 0.02, 0.062, 0.19));

  // Instanced galvanized/weathered deck lag bolts (4 bolts per slat across the stringers)
  const boltGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.014, 6));
  const boltOffsetsX = [-0.90, -0.30, 0.30, 0.90];
  const boltInst = new THREE.InstancedMesh(boltGeo, steelMat, SLAT_COUNT * boltOffsetsX.length);
  boltInst.name = 'DeckLagBolts';
  enableShadows(boltInst);

  const dummy = new THREE.Object3D();
  let boltIdx = 0;

  for (let i = 0; i < SLAT_COUNT; i++) {
    const isLipSlat = i === SLAT_COUNT - 1;
    const zCenter = -HALF_LENGTH + (i + 0.5) * slatStepZ;
    const ySurface = deckHeightAtZ(zCenter);
    const angle = deckAngleAtZ(zCenter);

    // Subtle organic wood thickness/width jitter (except exact final launch lip)
    const yJitter = isLipSlat ? 0 : (rng() - 0.5) * 0.004;
    const slatMesh = enableShadows(new THREE.Mesh(
      isLipSlat ? lipChevronGeo : slatBaseGeo,
      isLipSlat ? chevronLipMat : timberDeckMat
    ));
    slatMesh.name = isLipSlat ? 'TakeoffLipChevronStrip' : `DeckSlat_${String(i + 1).padStart(2, '0')}`;

    const thickness = isLipSlat ? 0.062 : slatThickness;
    const offsetNormal = -thickness * 0.5;
    slatMesh.position.set(
      0,
      ySurface + Math.cos(angle) * offsetNormal + yJitter,
      zCenter + Math.sin(angle) * offsetNormal
    );
    // Positive dy/dz toward +Z requires negative rotation around X so +Z lifts up (+Y)
    slatMesh.rotation.x = -angle;
    if (!isLipSlat) {
      slatMesh.rotation.z = (rng() - 0.5) * 0.004;
    }
    deckGroup.add(slatMesh);

    // Place lag bolts flush on top face of each slat
    for (let b = 0; b < boltOffsetsX.length; b++) {
      dummy.position.set(
        boltOffsetsX[b],
        ySurface + 0.002 + yJitter,
        zCenter + (rng() - 0.5) * 0.01
      );
      dummy.rotation.set(-angle, rng() * Math.PI, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      boltInst.setMatrixAt(boltIdx++, dummy.matrix);
    }
  }
  boltInst.instanceMatrix.needsUpdate = true;
  deckGroup.add(boltInst);

  // Explicit high-visibility painted takeoff lip fascia edge cap right at z = +2.15m
  const lipAngle = deckAngleAtZ(2.15);
  const lipCapY = deckHeightAtZ(2.15);
  const lipEdgeGeo = trackGeo(new THREE.BoxGeometry(RAMP_WIDTH + 0.03, 0.075, 0.038));
  const lipEdgeMesh = enableShadows(new THREE.Mesh(lipEdgeGeo, chevronLipMat));
  lipEdgeMesh.name = 'TakeoffLipFascia';
  lipEdgeMesh.position.set(0, lipCapY - 0.034, 2.20 - 0.012);
  lipEdgeMesh.rotation.x = -lipAngle;
  markerGroup.add(lipEdgeMesh);

  // =========================================================================
  // 2. CURVED STRUCTURAL STRINGERS (5 longitudinal ribs beneath deck)
  // =========================================================================
  const stringerXs = [-0.92, -0.46, 0.0, 0.46, 0.92];
  const stringerGeo = trackGeo(createCurvedStringerGeometry(THREE, 0.095, 0.21, 28));
  for (let i = 0; i < stringerXs.length; i++) {
    const sMesh = enableShadows(new THREE.Mesh(stringerGeo, framingTimberMat));
    sMesh.name = `Stringer_${i + 1}`;
    sMesh.position.x = stringerXs[i];
    skeletonGroup.add(sMesh);
  }

  // =========================================================================
  // 3. VERTICAL TIMBER SUPPORT POSTS (anchored down to y = -0.35m)
  // =========================================================================
  const postZs = [-1.45, -0.55, 0.35, 1.25, 2.02];
  const postXs = [-0.92, 0.0, 0.92];
  const postCrossSize = 0.135;

  for (let iz = 0; iz < postZs.length; iz++) {
    const pz = postZs[iz];
    const deckY = deckHeightAtZ(pz);
    const topY = Math.max(deckY - 0.14, 0.01);
    const postHeight = topY - POST_ANCHOR_Y;
    if (postHeight <= 0.08) continue;

    const pGeo = trackGeo(new THREE.BoxGeometry(postCrossSize, postHeight, postCrossSize));
    for (let ix = 0; ix < postXs.length; ix++) {
      // Skip shallow center post at very front where clay covers everything
      if (iz === 0 && ix === 1) continue;
      const pMesh = enableShadows(new THREE.Mesh(pGeo, framingTimberMat));
      pMesh.name = `SupportPost_z${iz}_x${ix}`;
      pMesh.position.set(postXs[ix], POST_ANCHOR_Y + postHeight * 0.5, pz);
      skeletonGroup.add(pMesh);
    }

    // Horizontal cross-beam header connecting left-center-right posts near the top
    if (iz >= 1) {
      const headerGeo = trackGeo(new THREE.BoxGeometry(RAMP_WIDTH - 0.04, 0.11, 0.11));
      const hMesh = enableShadows(new THREE.Mesh(headerGeo, framingTimberMat));
      hMesh.name = `CrossHeader_${iz}`;
      hMesh.position.set(0, topY - 0.08, pz);
      skeletonGroup.add(hMesh);
    }
  }

  // Rear vertical brace cross-frame (X-bracing under launch lip for authentic DH stiffness)
  const addBrace = (pA, pB, thickness = 0.085, name = 'DiagonalBrace') => {
    const dir = new THREE.Vector3().subVectors(pB, pA);
    const len = dir.length();
    if (len < 0.12) return;
    const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
    const geo = trackGeo(new THREE.BoxGeometry(thickness, len, thickness));
    const mesh = enableShadows(new THREE.Mesh(geo, framingTimberMat));
    mesh.name = name;
    mesh.position.copy(mid);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    skeletonGroup.add(mesh);
  };

  // Side longitudinal diagonal bracing struts
  for (const side of [-1, 1]) {
    const x = side * 0.92;
    addBrace(
      new THREE.Vector3(x, -0.02, -0.55),
      new THREE.Vector3(x, deckHeightAtZ(0.35) - 0.22, 0.35),
      0.08,
      `SideBrace_${side > 0 ? 'R' : 'L'}_1`
    );
    addBrace(
      new THREE.Vector3(x, 0.02, 0.35),
      new THREE.Vector3(x, deckHeightAtZ(1.25) - 0.22, 1.25),
      0.08,
      `SideBrace_${side > 0 ? 'R' : 'L'}_2`
    );
    addBrace(
      new THREE.Vector3(x, 0.04, 1.25),
      new THREE.Vector3(x, deckHeightAtZ(2.02) - 0.24, 2.02),
      0.085,
      `SideBrace_${side > 0 ? 'R' : 'L'}_3`
    );
  }

  // Rear face X-bracing at z = +2.02
  const rearTopY = deckHeightAtZ(2.02) - 0.24;
  addBrace(new THREE.Vector3(-0.90, 0.02, 2.02), new THREE.Vector3(0.90, rearTopY, 2.02), 0.08, 'RearXBrace_1');
  addBrace(new THREE.Vector3(0.90, 0.02, 2.02), new THREE.Vector3(-0.90, rearTopY, 2.02), 0.08, 'RearXBrace_2');

  // Heavy steel corner brackets at rear lip posts
  const bracketGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.16, 0.032));
  for (const side of [-1, 1]) {
    const br = enableShadows(new THREE.Mesh(bracketGeo, steelMat));
    br.name = `SteelBracket_${side > 0 ? 'R' : 'L'}`;
    br.position.set(side * 0.92, rearTopY, 2.09);
    skeletonGroup.add(br);
  }

  // =========================================================================
  // 4. HEAVY NOTCHED LOG CRIB WALLS (stacked flank logs + notched cross-ties)
  // =========================================================================
  const logRadius = 0.115;
  const cribTiers = [
    { y: 0.05, zStart: -1.55, zEnd: 2.28, notches: [-0.85, 0.35, 1.55] },
    { y: 0.24, zStart: -0.65, zEnd: 2.26, notches: [0.35, 1.55] },
    { y: 0.43, zStart:  0.05, zEnd: 2.24, notches: [0.95, 1.85] },
    { y: 0.62, zStart:  0.62, zEnd: 2.22, notches: [1.55] },
    { y: 0.81, zStart:  1.15, zEnd: 2.20, notches: [] },
    { y: 1.00, zStart:  1.58, zEnd: 2.18, notches: [] },
  ];

  for (const side of [-1, 1]) {
    const baseX = side * (HALF_WIDTH + 0.09);
    for (let t = 0; t < cribTiers.length; t++) {
      const tier = cribTiers[t];
      const len = tier.zEnd - tier.zStart;
      const zMid = (tier.zStart + tier.zEnd) * 0.5;
      const relNotches = tier.notches.map((nz) => nz - zMid);
      const rVar = logRadius * (0.94 + (t % 2) * 0.08 + rng() * 0.06);

      const logGeo = trackGeo(createNotchedLogGeometry(THREE, len, rVar, 12, relNotches));
      const logMesh = enableShadows(new THREE.Mesh(logGeo, logBarkMat));
      logMesh.name = `CribLog_${side > 0 ? 'R' : 'L'}_Tier${t + 1}`;
      // Slight inward batter on upper tiers for realistic crib wall stability
      logMesh.position.set(baseX - side * t * 0.012, tier.y, zMid);
      logMesh.rotation.z = (rng() - 0.5) * 0.025;
      cribGroup.add(logMesh);
    }

    // Perpendicular tie-back deadman logs extending slightly out past the crib wall face
    const tieZs = [0.35, 1.48, 2.02];
    const tieHeights = [0.15, 0.34, 0.53];
    for (let i = 0; i < tieZs.length; i++) {
      const tz = tieZs[i];
      const ty = tieHeights[i];
      if (ty > deckHeightAtZ(tz) - 0.14) continue;
      const tieGeo = trackGeo(createNotchedLogGeometry(THREE, 0.56, 0.085, 10, []));
      const tieMesh = enableShadows(new THREE.Mesh(tieGeo, logBarkMat));
      tieMesh.name = `CribTieLog_${side > 0 ? 'R' : 'L'}_${i + 1}`;
      tieMesh.rotation.y = Math.PI * 0.5;
      tieMesh.position.set(side * (HALF_WIDTH - 0.02), ty, tz);
      cribGroup.add(tieMesh);
    }
  }

  // Rear crib retaining log stacked across back face at ground level
  const rearLogGeo = trackGeo(createNotchedLogGeometry(THREE, RAMP_WIDTH + 0.52, 0.125, 12, [-0.95, 0.95]));
  const rearLogMesh = enableShadows(new THREE.Mesh(rearLogGeo, logBarkMat));
  rearLogMesh.name = 'RearRetainingLog';
  rearLogMesh.rotation.y = Math.PI * 0.5;
  rearLogMesh.position.set(0, 0.07, 2.18);
  cribGroup.add(rearLogMesh);

  // =========================================================================
  // 5. SCULPTED COMPACTED CLAY/DIRT TRANSITION APRONS & TIRE-RUT TRACKS
  // =========================================================================
  // Entry transition apron (z = -3.15 to -2.02) blending smoothly from ground to entry deck
  const entryApronGeo = trackGeo(createDirtApronGeometry(THREE, {
    zStart: -3.15,
    zEnd: -2.02,
    widthStart: RAMP_WIDTH + 1.05,
    widthEnd: RAMP_WIDTH + 0.42,
    segX: 30,
    segZ: 20,
    heightFn: (x, z, ux, vz) => {
      const distCenter = Math.abs(ux - 0.5);
      // Tire-rut depression down the center + subtle pushed-up shoulder berms
      const rut = Math.exp(-Math.pow(distCenter / 0.10, 2)) * 0.022;
      const berm = Math.exp(-Math.pow((distCenter - 0.24) / 0.14, 2)) * 0.028;
      // Blend smoothly onto ground (y=0) at z=-3.15 and meet deckHeightAtZ at z=-2.02
      const baseH = vz < 0.85
        ? lerp(0.0, ENTRY_Y + 0.015, Math.pow(vz / 0.85, 1.8))
        : lerp(ENTRY_Y + 0.015, deckHeightAtZ(z) - 0.008, (vz - 0.85) / 0.15);
      const edgeDrop = clamp((distCenter - 0.34) / 0.16, 0, 1);
      const y = lerp(baseH + berm - rut, -0.02, edgeDrop * edgeDrop);
      return y;
    },
  }));
  const entryApronMesh = enableShadows(new THREE.Mesh(entryApronGeo, clayMat));
  entryApronMesh.name = 'EntryClayApron';
  dirtGroup.add(entryApronMesh);

  // Sculpted launch lip dirt blend strip right at z = +2.02 to +2.22 (subtle clay-to-timber transition)
  const lipDirtGeo = trackGeo(createDirtApronGeometry(THREE, {
    zStart: 2.02,
    zEnd: 2.22,
    widthStart: RAMP_WIDTH - 0.06,
    widthEnd: RAMP_WIDTH - 0.14,
    segX: 20,
    segZ: 6,
    heightFn: (x, z, ux, vz) => {
      const distCenter = Math.abs(ux - 0.5);
      const rut = Math.exp(-Math.pow(distCenter / 0.12, 2)) * 0.007;
      // Feather edges down slightly into the painted chevron lip slat so stripes stay crisp & visible
      const taper = Math.sin(vz * Math.PI) * 0.011;
      const edgeFade = clamp(1.0 - distCenter * 2.1, 0, 1);
      return deckHeightAtZ(z) + (taper - rut) * edgeFade - 0.004;
    },
  }));
  const lipDirtMesh = enableShadows(new THREE.Mesh(lipDirtGeo, clayMat));
  lipDirtMesh.name = 'LipClayTransition';
  dirtGroup.add(lipDirtMesh);

  // Flank earth bank skirts hugging both crib walls down to ground
  for (const side of [-1, 1]) {
    const skirtGeo = trackGeo(createDirtApronGeometry(THREE, {
      zStart: -2.15,
      zEnd: 2.25,
      widthStart: 0.72,
      widthEnd: 0.92,
      segX: 10,
      segZ: 18,
      heightFn: (x, z, ux, vz) => {
        // ux=0 is inner wall edge, ux=1 is outer toe
        const inward = side < 0 ? ux : (1.0 - ux);
        const wallH = Math.min(deckHeightAtZ(z) * 0.42, 0.44) + 0.04;
        const slope = Math.pow(inward, 1.45);
        const lump = Math.sin(z * 3.7 + side * 2.1) * 0.025 * Math.sin(inward * Math.PI);
        return Math.max(-0.03, wallH * slope + lump - 0.01);
      },
    }));
    const skirtMesh = enableShadows(new THREE.Mesh(skirtGeo, clayMat));
    skirtMesh.name = `FlankEarthBerm_${side > 0 ? 'R' : 'L'}`;
    skirtMesh.position.x = side * (HALF_WIDTH + 0.46);
    dirtGroup.add(skirtMesh);
  }

  // =========================================================================
  // 6. STACKED ANGULAR RETAINING STONES (wedged around base & flanks)
  // =========================================================================
  const stoneSpecs = [
    // Left flank base & retaining cluster
    { x: -1.46, y: 0.08, z: -1.35, r: 0.22, d: 1 },
    { x: -1.52, y: 0.11, z: -0.78, r: 0.26, d: 1 },
    { x: -1.44, y: 0.09, z: -0.22, r: 0.23, d: 1 },
    { x: -1.56, y: 0.13, z:  0.42, r: 0.28, d: 1 },
    { x: -1.48, y: 0.10, z:  1.05, r: 0.25, d: 1 },
    { x: -1.58, y: 0.15, z:  1.68, r: 0.30, d: 1 },
    { x: -1.40, y: 0.12, z:  2.26, r: 0.26, d: 1 },
    // Stacked upper stones left
    { x: -1.40, y: 0.29, z:  0.92, r: 0.18, d: 1 },
    { x: -1.43, y: 0.33, z:  1.72, r: 0.20, d: 1 },
    // Right flank base & retaining cluster
    { x:  1.48, y: 0.09, z: -1.25, r: 0.24, d: 1 },
    { x:  1.54, y: 0.12, z: -0.62, r: 0.27, d: 1 },
    { x:  1.46, y: 0.08, z:  0.02, r: 0.22, d: 1 },
    { x:  1.56, y: 0.14, z:  0.65, r: 0.29, d: 1 },
    { x:  1.50, y: 0.11, z:  1.28, r: 0.26, d: 1 },
    { x:  1.58, y: 0.15, z:  1.88, r: 0.31, d: 1 },
    { x:  1.38, y: 0.11, z:  2.30, r: 0.24, d: 1 },
    // Stacked upper stones right
    { x:  1.42, y: 0.31, z:  0.74, r: 0.19, d: 1 },
    { x:  1.44, y: 0.34, z:  1.82, r: 0.21, d: 1 },
    // Rear anchor boulders behind back retaining log
    { x: -0.62, y: 0.10, z:  2.36, r: 0.24, d: 1 },
    { x:  0.05, y: 0.11, z:  2.39, r: 0.25, d: 1 },
    { x:  0.68, y: 0.09, z:  2.34, r: 0.22, d: 1 },
  ];

  for (let i = 0; i < stoneSpecs.length; i++) {
    const sp = stoneSpecs[i];
    const sGeo = trackGeo(createAngularStoneGeometry(THREE, sp.r, sp.d, seed + i * 37 + 19));
    const sMesh = enableShadows(new THREE.Mesh(sGeo, stoneMat));
    sMesh.name = `RetainingStone_${String(i + 1).padStart(2, '0')}`;
    sMesh.position.set(sp.x, sp.y, sp.z);
    sMesh.rotation.set(
      (rng() - 0.5) * 0.45,
      rng() * Math.PI * 2,
      (rng() - 0.5) * 0.45
    );
    stoneGroup.add(sMesh);
  }

  // =========================================================================
  // 7. TRAILSIDE WOODEN KICKER MARKER STAKES (flanking the launch lip)
  // =========================================================================
  const stakePostGeo = trackGeo(new THREE.BoxGeometry(0.058, 1.85, 0.058));
  const stakeBandGeo = trackGeo(new THREE.BoxGeometry(0.064, 0.22, 0.064));
  const stakeCapGeo = trackGeo(new THREE.ConeGeometry(0.044, 0.08, 4));

  for (const side of [-1, 1]) {
    const stakeX = side * (HALF_WIDTH + 0.26);
    const stakeZ = 2.08;
    const stakeGroup = new THREE.Group();
    stakeGroup.name = `KickerMarkerStake_${side > 0 ? 'R' : 'L'}`;
    stakeGroup.position.set(stakeX, 0, stakeZ);
    // Subtle outward lean for fast trail-line readability in FPV
    stakeGroup.rotation.z = -side * 0.06;
    stakeGroup.rotation.x = 0.03;

    const post = enableShadows(new THREE.Mesh(stakePostGeo, stakeWoodMat));
    post.position.y = -0.18 + 1.85 * 0.5; // extends down into dirt, top ~1.67m (above 1.30m lip)
    stakeGroup.add(post);

    // Two high-vis orange/black/white chevron bands near eye-level above the lip
    const band1 = enableShadows(new THREE.Mesh(stakeBandGeo, stakeTapeMat));
    band1.position.y = 1.48;
    stakeGroup.add(band1);

    const band2 = enableShadows(new THREE.Mesh(stakeBandGeo, stakeTapeMat));
    band2.position.y = 1.20;
    stakeGroup.add(band2);

    const cap = enableShadows(new THREE.Mesh(stakeCapGeo, stakeWoodMat));
    cap.position.y = -0.18 + 1.85 + 0.04;
    cap.rotation.y = Math.PI * 0.25;
    stakeGroup.add(cap);

    markerGroup.add(stakeGroup);
  }

  // Compute exact world-space bounding box of the ramp assembly
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  // Clean disposal callback
  const dispose = () => {
    for (let i = 0; i < geometries.length; i++) geometries[i].dispose();
    for (let i = 0; i < materials.length; i++) materials[i].dispose();
    for (let i = 0; i < textures.length; i++) textures[i].dispose();
    geometries.length = 0;
    materials.length = 0;
    textures.length = 0;
  };

  return {
    group,
    variants: { kickerRamp },
    bounds,
    dispose,
  };
}
