import { getTSLModules, createTSLNoiseHelpers } from './TSLMaterialUtils.js';
/**
 * AlpineTerrainMaterial.js (v11)
 *
 * Hyper-detailed, near-realistic Multi-Layer Anti-Tiling Alpine Terrain PBR Material
 * ES module with zero bare 'three' imports (accepts THREE as argument).
 *
 * v11 Upgrades:
 *   - Bumped TEX_SIZE to 1024 for crisp close-up dirt, gravel, rock & alpine grass.
 *   - Dual-scale rotated alpine meadow + pine-duff grass sampling (~1.1m + ~8m)
 *     and blade/duff-driven grass roughness (0.84-0.95) replacing flat 0.94.
 *   - Stronger Sobel normals (dirt 3.0, grass 2.8) and world-normal relief blend (0.84).
 *   - Higher gravel pebble & center-rut vs loose ochre shoulder contrast.
 *   - Gentle damp-loam grazing sheen (0.58-0.72) on flat compacted center wheel ruts
 *     while keeping steep berms and loose shoulders strictly matte (0.84-0.94).
 *   - Earlier granite cutbank slope trigger (0.56..0.76) and ~55% lower unshadowed
 *     alpineForestFill bounce for deeper cast tree shadows & hillside contrast.
 *   - Updated customProgramCacheKey to 'alpine-terrain-v11'.
 *
 * Export contract:
 *   createAlpineTerrainMaterial(THREE, options = {})
 *     -> { material, textures, dispose }
 *
 * Vertex color conventions (from DownhillTerrainTrack.js):
 *   - Dark brown (r > b, low brightness) : packed dirt trail & berms
 *   - Greenish                           : alpine meadow grass & mossy pine-needle floor
 *   - Greyish / steep slope (n.y < 0.76) : exposed alpine granite rock on cutbanks & cliffs
 */

const TEX_SIZE = 1024;

// ---------------------------------------------------------------------------
// Deterministic seeded PRNG & seamless periodic value/fBm noise helpers
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2Periodic(ix, iy, period, seed) {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function periodicNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const n00 = hash2Periodic(ix, iy, period, seed);
  const n10 = hash2Periodic(ix + 1, iy, period, seed);
  const n01 = hash2Periodic(ix, iy + 1, period, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, period, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

function periodicFbm(u, v, basePeriod, octaves, seed, persistence = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicNoise(u, v, period, seed + i * 1013);
    norm += amp;
    amp *= persistence;
    period *= 2;
  }
  return sum / norm;
}

function periodicRidged(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    const n = periodicNoise(u, v, period, seed + i * 1997);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.52;
    period *= 2;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Sobel normal map generator from seamless height Float32Array
// ---------------------------------------------------------------------------

function buildSobelNormalData(heightField, size, strength = 2.6) {
  const data = new Uint8ClampedArray(size * size * 4);
  const at = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightField[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t  = at(x,     y - 1);
      const tr = at(x + 1, y - 1);
      const l  = at(x - 1, y);
      const r  = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b  = at(x,     y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
      const dy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);

      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const hByte = clamp(Math.round(heightField[y * size + x] * 255), 0, 255);
      const idx = (y * size + x) * 4;
      data[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = hByte; // v57: linear heightfield packed in alpha for zero-sampler TSL POM
    }
  }
  return data;
}

// Wrap a drawing callback across 3x3 toroidal offsets for seamless canvas stamps
function drawWrapped(ctx, size, x, y, pad, drawFn) {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const dx = x + ox * size;
      const dy = y + oy * size;
      if (dx + pad < 0 || dx - pad > size || dy + pad < 0 || dy - pad > size) {
        continue;
      }
      drawFn(dx, dy);
    }
  }
}

// ---------------------------------------------------------------------------
// Canvas / headless-Node texture helpers
// ---------------------------------------------------------------------------

function createTextureFromRGBA(THREE, rgba, size, isColor, anisotropy) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    if (typeof anisotropy === 'number') {
      tex.anisotropy = anisotropy;
    }
    if (isColor && 'SRGBColorSpace' in THREE) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if (!isColor && 'NoColorSpace' in THREE) {
      tex.colorSpace = THREE.NoColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  // Headless Node fallback: valid DataTexture with identical pixel data
  const bytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  if (typeof THREE.DataTexture === 'function') {
    const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    if (isColor && 'SRGBColorSpace' in THREE) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if (!isColor && 'NoColorSpace' in THREE) {
      tex.colorSpace = THREE.NoColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  // Absolute minimal fallback for stripped mock THREE objects
  return new THREE.Texture();
}

function makeCanvasOverlay(size) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

// ---------------------------------------------------------------------------
// 1. Matte Organic Alpine Trail Dirt: Multi-Freq Grit, Subtle Ruts,
//    Muted Angular Gravel Chips & Scattered Pine Needles
// ---------------------------------------------------------------------------

function buildDirtSet(THREE, size, anisotropy) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  // Base packed loam + fine multi-frequency soil grit + subtle dark longitudinal wheel ruts
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      const macro = periodicFbm(u, v, 4, 5, 11, 0.52);
      const mid = periodicFbm(u, v, 12, 4, 37, 0.54);
      const fineGrit = periodicNoise(u, v, 48, 61) * 0.36 + periodicNoise(u, v, 96, 73) * 0.34 + periodicNoise(u, v, 192, 97) * 0.30;
      const microSand = periodicNoise(u, v, 256, 131);

      // Subtle wavy wheel-rut striations running along V (broken up organically)
      const rutWarp = (macro - 0.5) * 0.095 + (mid - 0.5) * 0.035;
      const rutWave = Math.sin((u + rutWarp) * Math.PI * 2.0 * 3.0);
      const rutMask = Math.pow(0.5 + 0.5 * rutWave, 2.2) * (0.38 + 0.62 * mid);

      // Faint transverse braking-bump chatter ripples nested inside compressed tracks
      const chatterWarp = (mid - 0.5) * 0.14 + (macro - 0.5) * 0.08;
      const chatter = Math.sin((v + chatterWarp) * Math.PI * 2.0 * 9.0) * 0.5 + 0.5;
      const brakingBump = (chatter - 0.5) * 0.09 * (0.30 + 0.70 * rutMask);

      // Darker compaction inside compressed tire tracks vs dusty ochre shoulders
      const trackCompaction = rutMask * 0.30;
      const h = clamp(
        macro * 0.45 + mid * 0.34 + fineGrit * 0.06 + microSand * 0.02 - rutMask * 0.25 + brakingBump,
        0,
        1
      );

      // Matte alpine brown trail loam palette (widened rut vs dusty golden-ochre shoulder contrast)
      const moisture = clamp((macro - 0.44) * 1.40, -0.22, 0.36);
      const dustRim = clamp((1.0 - rutMask) * (mid - 0.40) * 1.12, 0.0, 0.42);
      let r = 104 + (macro - 0.5) * 34 + (mid - 0.5) * 28 + (fineGrit - 0.5) * 16 + (microSand - 0.5) * 7 - trackCompaction * 36 - moisture * 16 + dustRim * 22;
      let g = 78  + (macro - 0.5) * 26 + (mid - 0.5) * 22 + (fineGrit - 0.5) * 12 + (microSand - 0.5) * 5 - trackCompaction * 29 - moisture * 14 + dustRim * 15;
      let b = 55  + (macro - 0.5) * 19 + (mid - 0.5) * 16 + (fineGrit - 0.5) * 9  + (microSand - 0.5) * 4 - trackCompaction * 21 - moisture * 11 + dustRim * 6;

      const idx = (y * size + x) * 4;
      rgba[idx]     = clamp(Math.round(r), 0, 255);
      rgba[idx + 1] = clamp(Math.round(g), 0, 255);
      rgba[idx + 2] = clamp(Math.round(b), 0, 255);
      rgba[idx + 3] = 255;
      height[y * size + x] = h;
    }
  }

  // Stamp multi-scale, crisp angular gravel chips & fine mineral pebbles (never white confetti)
  const rng = mulberry32(42071);
  const resScale = size / 512;
  const chipCount = Math.round(860 * resScale * resScale * 0.72);
  const fineThreshold = Math.round(chipCount * 0.44);
  const radiusScale = 0.78 + 0.22 * resScale;
  for (let i = 0; i < chipCount; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const isFine = i >= fineThreshold;
    const rx = (isFine ? (0.75 + Math.pow(rng(), 1.85) * 1.65) : (1.35 + Math.pow(rng(), 2.1) * 3.65)) * radiusScale;
    const ry = rx * (0.46 + rng() * 0.48);
    const angle = rng() * Math.PI;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const phaseA = rng() * Math.PI * 2;
    const phaseB = rng() * Math.PI * 2;

    // Higher-contrast earth-integrated mineral chips so gravel stays crisp at speed
    const tonePick = rng();
    let pr, pg, pb, ph;
    if (tonePick < 0.48) {
      // Crisp dusty brown-ochre chip
      const base = 108 + rng() * 26;
      pr = base + 12;
      pg = base - 8;
      pb = base - 28;
      ph = 0.68 + rng() * 0.18;
    } else if (tonePick < 0.78) {
      // Weathered pale warm grey-taupe granite chip (controlled, never pure white)
      const base = 106 + rng() * 26;
      pr = base + 6;
      pg = base - 1;
      pb = base - 8;
      ph = 0.74 + rng() * 0.18;
    } else {
      // Darker damp loam / alpine slate crumb
      const base = 46 + rng() * 18;
      pr = base + 5;
      pg = base + 1;
      pb = base - 4;
      ph = 0.56 + rng() * 0.16;
    }

    const pad = Math.ceil(Math.max(rx, ry) * 1.35) + 2;
    const minY = Math.floor(cy - pad);
    const maxY = Math.ceil(cy + pad);
    const minX = Math.floor(cx - pad);
    const maxX = Math.ceil(cx + pad);

    for (let y = minY; y <= maxY; y++) {
      const wy = ((y % size) + size) % size;
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const lx = (dx * cosA + dy * sinA) / rx;
        const ly = (-dx * sinA + dy * cosA) / ry;
        const rad = Math.sqrt(lx * lx + ly * ly);
        if (rad > 1.32) continue;

        // Angular faceted contour perturbation so chips are irregular, never round dots
        const theta = Math.atan2(ly, lx);
        const facet = 1.0 + 0.19 * Math.cos(theta * 3.0 + phaseA) + 0.13 * Math.sin(theta * 5.0 + phaseB);
        const normD = rad / facet;
        if (normD > 1.24) continue;

        const wx = ((x % size) + size) % size;
        const pIdx = wy * size + wx;
        const cIdx = pIdx * 4;

        if (normD <= 1.0) {
          const edgeBevel = clamp(1.0 - normD, 0, 1);
          const blend = clamp(edgeBevel * 1.85, 0, 0.88);
          const shade = 0.88 + edgeBevel * 0.16 - (lx * 0.06 + ly * 0.10);
          rgba[cIdx]     = clamp(Math.round(lerp(rgba[cIdx],     pr * shade, blend)), 0, 255);
          rgba[cIdx + 1] = clamp(Math.round(lerp(rgba[cIdx + 1], pg * shade, blend)), 0, 255);
          rgba[cIdx + 2] = clamp(Math.round(lerp(rgba[cIdx + 2], pb * shade, blend)), 0, 255);
          height[pIdx] = Math.max(height[pIdx], lerp(height[pIdx], ph * (0.76 + 0.24 * edgeBevel), blend));
        } else {
          // Subtle embedding AO halo so angular gravel reads clearly under raking light
          const ao = 1.0 - (1.0 - (normD - 1.0) / 0.24) * 0.17;
          rgba[cIdx]     = clamp(Math.round(rgba[cIdx] * ao), 0, 255);
          rgba[cIdx + 1] = clamp(Math.round(rgba[cIdx + 1] * ao), 0, 255);
          rgba[cIdx + 2] = clamp(Math.round(rgba[cIdx + 2] * ao), 0, 255);
          height[pIdx] *= 0.94;
        }
      }
    }
  }

  // Scattered organic pine needles & tiny dark twig flecks (Canvas2D in browser, pixel fallback in Node)
  const overlay = makeCanvasOverlay(size);
  if (overlay) {
    const { ctx } = overlay;
    const img = ctx.createImageData(size, size);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);

    ctx.lineCap = 'round';
    const needleCount = Math.round(380 * resScale);
    for (let i = 0; i < needleCount; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = (3.5 + rng() * 9.5) * radiusScale;
      const ang = rng() * Math.PI * 2;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;
      const warm = rng();
      // Muted amber-russet & dark humus pine needle tones
      const nr = warm < 0.65 ? Math.round(92 + warm * 34) : Math.round(62 + warm * 24);
      const ng = warm < 0.65 ? Math.round(62 + warm * 22) : Math.round(46 + warm * 16);
      const nb = warm < 0.65 ? Math.round(38 + warm * 14) : Math.round(32 + warm * 12);
      ctx.strokeStyle = `rgba(${nr}, ${ng}, ${nb}, ${0.22 + rng() * 0.24})`;
      ctx.lineWidth = (0.6 + rng() * 0.6) * radiusScale;
      drawWrapped(ctx, size, x, y, len + 2, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.lineTo(dx + ex, dy + ey);
        ctx.stroke();
      });
    }
    const finalData = ctx.getImageData(0, 0, size, size).data;
    rgba.set(finalData);
  } else {
    // Headless Node fallback: scatter short dark-russet pine needle pixel segments
    const needleCount = Math.round(260 * resScale);
    for (let i = 0; i < needleCount; i++) {
      const x0 = rng() * size;
      const y0 = rng() * size;
      const len = (4 + rng() * 6) * radiusScale;
      const ang = rng() * Math.PI * 2;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const warm = rng();
      const nr = Math.round(84 + warm * 26);
      const ng = Math.round(58 + warm * 18);
      const nb = Math.round(36 + warm * 12);
      for (let s = 0; s <= len; s++) {
        const wx = ((Math.round(x0 + dx * s) % size) + size) % size;
        const wy = ((Math.round(y0 + dy * s) % size) + size) % size;
        const cIdx = (wy * size + wx) * 4;
        rgba[cIdx]     = clamp(Math.round(lerp(rgba[cIdx], nr, 0.35)), 0, 255);
        rgba[cIdx + 1] = clamp(Math.round(lerp(rgba[cIdx + 1], ng, 0.35)), 0, 255);
        rgba[cIdx + 2] = clamp(Math.round(lerp(rgba[cIdx + 2], nb, 0.35)), 0, 255);
      }
    }
  }

  const dirtTex = createTextureFromRGBA(THREE, rgba, size, true, anisotropy);
  const dirtNormRGBA = buildSobelNormalData(height, size, 2.85);
  const dirtNorm = createTextureFromRGBA(THREE, dirtNormRGBA, size, false, anisotropy);

  return { dirtTex, dirtNorm };
}

// ---------------------------------------------------------------------------
// 2. Alpine Grass Blades, Clover, Dry Pine Needles & Wildflower Specks
// ---------------------------------------------------------------------------

function buildGrassSet(THREE, size, anisotropy) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  // Rich mossy soil/turf base with warm-olive alpine meadow variation & dry-straw / pine-duff micro-breakup
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = periodicFbm(u, v, 4, 5, 107, 0.54);
      const clump = periodicFbm(u, v, 12, 4, 151, 0.58);
      const tuft = periodicNoise(u, v, 32, 179);
      const fine = periodicNoise(u, v, 64, 193) * 0.55 + periodicNoise(u, v, 128, 223) * 0.45;

      // Blend mossy olive green with warm sun-cured dry-straw & russet pine-duff pockets
      const warmOlivePatch = clamp((periodicFbm(u, v, 3, 4, 167, 0.54) - 0.36) * 2.0, 0, 1);
      const clumpContrast = clamp((clump - 0.5) * 1.6 + 0.5, 0, 1);
      const dryPatch = clamp((macro - 0.52) * 2.85, 0, 1);
      const duffHollow = clamp((0.44 - clumpContrast) * 2.6, 0, 1);

      let r = 50 + clumpContrast * 38 + (tuft - 0.5) * 22 + (fine - 0.5) * 26 + warmOlivePatch * 16;
      let g = 80 + clumpContrast * 50 + (tuft - 0.5) * 26 + (fine - 0.5) * 28 + warmOlivePatch * 7;
      let b = 30 + clumpContrast * 20 + (tuft - 0.5) * 12 + (fine - 0.5) * 14 - warmOlivePatch * 5;

      r = lerp(r, 112 + fine * 28, dryPatch * 0.58);
      g = lerp(g, 96 + fine * 22, dryPatch * 0.48);
      b = lerp(b, 46 + fine * 14, dryPatch * 0.42);

      // Deep russet-humus pine-duff crevices between grass clumps (darkening toward 0.28x multiplier)
      const duffDark = lerp(1.0, 0.28, duffHollow * 0.85);
      r = lerp(r * duffDark, 38 + fine * 12, duffHollow * 0.45);
      g = lerp(g * duffDark, 32 + fine * 10, duffHollow * 0.45);
      b = lerp(b * duffDark, 20 + fine * 8, duffHollow * 0.42);

      const idx = (y * size + x) * 4;
      rgba[idx]     = clamp(Math.round(r), 0, 255);
      rgba[idx + 1] = clamp(Math.round(g), 0, 255);
      rgba[idx + 2] = clamp(Math.round(b), 0, 255);
      rgba[idx + 3] = 255;
      height[y * size + x] = clamp(macro * 0.24 + clumpContrast * 0.40 + tuft * 0.18 + fine * 0.18, 0, 1);
    }
  }

  const rng = mulberry32(88317);
  const resScale = size / 512;
  const bladeScale = 0.78 + 0.22 * resScale;
  const bladeCountScale = resScale * 1.45;

  // Stamp 3-5px turf/tussock clusters so mipmaps retain crisp dappled organic meadow texture at 20-70m
  const tussockCount = Math.round(1350 * resScale * resScale);
  for (let i = 0; i < tussockCount; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const radius = 1.5 + rng() * 1.0; // 3-5px diameter
    const pad = Math.ceil(radius + 1.4);
    const tonePick = rng();
    let tr, tg, tb, th;
    if (tonePick < 0.50) {
      // Raised mossy meadow tussock crown
      tr = 62 + rng() * 28;
      tg = 96 + rng() * 42;
      tb = 30 + rng() * 16;
      th = 0.76 + rng() * 0.18;
    } else if (tonePick < 0.80) {
      // Warm olive-straw alpine turf tuft
      tr = 94 + rng() * 34;
      tg = 104 + rng() * 30;
      tb = 38 + rng() * 16;
      th = 0.72 + rng() * 0.18;
    } else {
      // Shaded dark-humus tussock base pocket
      tr = 28 + rng() * 16;
      tg = 34 + rng() * 18;
      tb = 16 + rng() * 10;
      th = 0.22 + rng() * 0.14;
    }
    const isDarkPocket = tonePick >= 0.80;
    const minY = Math.floor(cy - pad);
    const maxY = Math.ceil(cy + pad);
    const minX = Math.floor(cx - pad);
    const maxX = Math.ceil(cx + pad);
    for (let y = minY; y <= maxY; y++) {
      const wy = ((y % size) + size) % size;
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > radius + 1.1) continue;
        const wx = ((x % size) + size) % size;
        const pIdx = wy * size + wx;
        const cIdx = pIdx * 4;
        if (dist <= radius) {
          const w = clamp((1.0 - dist / radius) * 1.15, 0, 0.78);
          rgba[cIdx]     = clamp(Math.round(lerp(rgba[cIdx],     tr, w)), 0, 255);
          rgba[cIdx + 1] = clamp(Math.round(lerp(rgba[cIdx + 1], tg, w)), 0, 255);
          rgba[cIdx + 2] = clamp(Math.round(lerp(rgba[cIdx + 2], tb, w)), 0, 255);
          height[pIdx] = isDarkPocket
            ? Math.min(height[pIdx], lerp(height[pIdx], th, w))
            : Math.max(height[pIdx], lerp(height[pIdx], th, w));
        } else if (!isDarkPocket) {
          // Crisp AO skirt around raised tussock so mipmaps keep dappled relief
          const ao = 1.0 - (1.0 - (dist - radius) / 1.1) * 0.22;
          rgba[cIdx]     = clamp(Math.round(rgba[cIdx] * ao), 0, 255);
          rgba[cIdx + 1] = clamp(Math.round(rgba[cIdx + 1] * ao), 0, 255);
          rgba[cIdx + 2] = clamp(Math.round(rgba[cIdx + 2] * ao), 0, 255);
          height[pIdx] *= 0.88;
        }
      }
    }
  }

  // Crisp grass blades & dry pine needles (Canvas2D in browser, pixel fallback in Node)
  const overlay = makeCanvasOverlay(size);
  if (overlay) {
    const { ctx } = overlay;
    const img = ctx.createImageData(size, size);
    img.data.set(rgba);
    ctx.putImageData(img, 0, 0);

    // Layer 1: dark undergrowth blades for depth
    ctx.lineCap = 'round';
    const darkBlades = Math.round(2400 * bladeCountScale);
    for (let i = 0; i < darkBlades; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = (5 + rng() * 11) * bladeScale;
      const ang = -Math.PI * 0.5 + (rng() - 0.5) * Math.PI * 1.45;
      const cxOff = Math.cos(ang + 0.35) * len * 0.5;
      const cyOff = Math.sin(ang + 0.35) * len * 0.5;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;
      const gShade = Math.round(48 + rng() * 40);
      ctx.strokeStyle = `rgba(${Math.round(gShade * 0.56)}, ${gShade}, ${Math.round(gShade * 0.30)}, ${0.46 + rng() * 0.36})`;
      ctx.lineWidth = (0.8 + rng() * 0.9) * bladeScale;
      drawWrapped(ctx, size, x, y, len + 2, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.quadraticCurveTo(dx + cxOff, dy + cyOff, dx + ex, dy + ey);
        ctx.stroke();
      });
    }

    // Layer 2: mid/bright multi-tone alpine grass blades & dry straw
    const litBlades = Math.round(3200 * bladeCountScale);
    for (let i = 0; i < litBlades; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const len = (4 + rng() * 12) * bladeScale;
      const ang = rng() * Math.PI * 2;
      const cxOff = Math.cos(ang + (rng() - 0.5) * 0.8) * len * 0.55;
      const cyOff = Math.sin(ang + (rng() - 0.5) * 0.8) * len * 0.55;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;
      const huePick = rng();
      let r, g, b;
      if (huePick < 0.56) {
        // Fresh alpine meadow green
        r = 64 + rng() * 46;
        g = 102 + rng() * 60;
        b = 32 + rng() * 24;
      } else if (huePick < 0.82) {
        // Warm olive / sunlit blade tip
        r = 114 + rng() * 44;
        g = 130 + rng() * 42;
        b = 40 + rng() * 20;
      } else {
        // Dry amber pine needle / straw
        r = 132 + rng() * 34;
        g = 88 + rng() * 28;
        b = 40 + rng() * 18;
      }
      ctx.strokeStyle = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${0.48 + rng() * 0.42})`;
      ctx.lineWidth = (0.65 + rng() * 0.85) * bladeScale;
      drawWrapped(ctx, size, x, y, len + 2, (dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(dx, dy);
        ctx.quadraticCurveTo(dx + cxOff, dy + cyOff, dx + ex, dy + ey);
        ctx.stroke();
      });
    }

    // Layer 3: clover clusters
    const cloverCount = Math.round(120 * resScale);
    for (let i = 0; i < cloverCount; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const leafR = (1.6 + rng() * 1.4) * bladeScale;
      const baseAng = rng() * Math.PI * 2;
      ctx.fillStyle = `rgba(${Math.round(58 + rng() * 24)}, ${Math.round(112 + rng() * 34)}, ${Math.round(44 + rng() * 18)}, 0.72)`;
      drawWrapped(ctx, size, x, y, leafR * 3 + 2, (dx, dy) => {
        for (let k = 0; k < 3; k++) {
          const a = baseAng + (k * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(dx + Math.cos(a) * leafR * 0.9, dy + Math.sin(a) * leafR * 0.9, leafR * 0.75, 0, Math.PI * 2);
          ctx.fill();
        }
      });
    }

    // Layer 4: subtle alpine wildflower specks (white daisy, buttercup yellow, pale violet)
    const flowerColors = [
      'rgba(235, 232, 214, 0.82)',
      'rgba(230, 200, 92, 0.78)',
      'rgba(182, 168, 214, 0.72)',
    ];
    const flowerCount = Math.round(55 * resScale);
    for (let i = 0; i < flowerCount; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = (1.1 + rng() * 1.4) * bladeScale;
      ctx.fillStyle = flowerColors[i % flowerColors.length];
      drawWrapped(ctx, size, x, y, r + 2, (dx, dy) => {
        ctx.beginPath();
        ctx.arc(dx, dy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    const finalData = ctx.getImageData(0, 0, size, size).data;
    rgba.set(finalData);

    // Derive micro-height relief from blade luminance blended with base clump height
    for (let i = 0; i < size * size; i++) {
      const cIdx = i * 4;
      const lum = (0.299 * rgba[cIdx] + 0.587 * rgba[cIdx + 1] + 0.114 * rgba[cIdx + 2]) / 255.0;
      height[i] = clamp(height[i] * 0.40 + lum * 0.60, 0, 1);
    }
  }

  const grassTex = createTextureFromRGBA(THREE, rgba, size, true, anisotropy);
  const grassNormRGBA = buildSobelNormalData(height, size, 2.8);
  const grassNorm = createTextureFromRGBA(THREE, grassNormRGBA, size, false, anisotropy);

  return { grassTex, grassNorm };
}

// ---------------------------------------------------------------------------
// 3. Stratified Alpine Grey-Brown Granite + Micro-Fissures + Lichen Patches
// ---------------------------------------------------------------------------

function buildRockSet(THREE, size, anisotropy) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Warp coordinates for natural granite strata & fracture networks
      const warpX = periodicFbm(u, v, 4, 3, 211) * 0.12;
      const warpY = periodicFbm(u, v, 4, 3, 239) * 0.12;
      const wu = u + warpX;
      const wv = v + warpY;

      // Horizontal/tilted stratification bands
      const strata = 0.5 + 0.5 * Math.sin((wv * 5.0 + wu * 1.0) * Math.PI * 2.0 + warpX * 16.0);
      const ridge1 = periodicRidged(wu, wv, 4, 5, 277);
      const ridge2 = periodicRidged(u, v, 12, 4, 313);
      const speckle = periodicNoise(u, v, 64, 359) * 0.55 + periodicNoise(u, v, 128, 383) * 0.45;
      const lichenNoise = periodicFbm(u, v, 6, 4, 409);

      // Sharp dark micro-fissures / crevices
      const crevice = Math.pow(clamp(1.0 - ridge1, 0, 1), 3.6);
      const microCrack = Math.pow(clamp(1.0 - ridge2, 0, 1), 4.2);
      const crackMask = clamp(crevice * 0.85 + microCrack * 0.45, 0, 1);

      const h = clamp(
        ridge1 * 0.48 + ridge2 * 0.24 + strata * 0.16 + speckle * 0.12 - crackMask * 0.38,
        0,
        1
      );

      // Grey-brown alpine granite palette with crisp strata & warm iron-oxide streaks
      const warmTint = periodicFbm(u, v, 3, 3, 443);
      let r = 116 + (strata - 0.5) * 44 + (speckle - 0.5) * 42 + (warmTint - 0.45) * 24;
      let g = 114 + (strata - 0.5) * 40 + (speckle - 0.5) * 40 + (warmTint - 0.45) * 14;
      let b = 110 + (strata - 0.5) * 36 + (speckle - 0.5) * 38 - (warmTint - 0.45) * 8;

      // Deep crevice AO
      const ao = 1.0 - crackMask * 0.76;
      r *= ao;
      g *= ao;
      b *= ao;

      // Subtle alpine lichen patches (pale sage-yellow/olive) on flatter rock faces
      const lichenMask = clamp((lichenNoise - 0.63) * 4.5, 0, 1) * (1.0 - crackMask * 0.8);
      if (lichenMask > 0) {
        r = lerp(r, 128, lichenMask * 0.48);
        g = lerp(g, 134, lichenMask * 0.52);
        b = lerp(b, 88,  lichenMask * 0.45);
      }

      const idx = (y * size + x) * 4;
      rgba[idx]     = clamp(Math.round(r), 0, 255);
      rgba[idx + 1] = clamp(Math.round(g), 0, 255);
      rgba[idx + 2] = clamp(Math.round(b), 0, 255);
      rgba[idx + 3] = 255;
      height[y * size + x] = h;
    }
  }

  const rockTex = createTextureFromRGBA(THREE, rgba, size, true, anisotropy);
  const rockNormRGBA = buildSobelNormalData(height, size, 3.25);
  const rockNorm = createTextureFromRGBA(THREE, rockNormRGBA, size, false, anisotropy);

  return { rockTex, rockNorm };
}

// ---------------------------------------------------------------------------
// 4. Seamless Low-Frequency Macro Variation Noise (breaks ALL tiling repetition)
// ---------------------------------------------------------------------------

function buildDetailNoiseTex(THREE, size, anisotropy) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // R: broad macro brightness/moisture wave
      const nR = periodicFbm(u, v, 2, 4, 521, 0.52);
      // G: medium organic blend jitter
      const nG = periodicFbm(u, v, 4, 4, 613, 0.55);
      // B: finer micro-contrast breakup
      const nB = periodicFbm(u, v, 8, 3, 709, 0.55);

      const idx = (y * size + x) * 4;
      rgba[idx]     = clamp(Math.round(nR * 255), 0, 255);
      rgba[idx + 1] = clamp(Math.round(nG * 255), 0, 255);
      rgba[idx + 2] = clamp(Math.round(nB * 255), 0, 255);
      rgba[idx + 3] = 255;
    }
  }
  return createTextureFromRGBA(THREE, rgba, size, false, anisotropy);
}

// ---------------------------------------------------------------------------
// Main exported factory
// ---------------------------------------------------------------------------

export function createAlpineTerrainMaterial(THREE, options = {}) {
  const rawSize = Number.isFinite(options.textureSize) ? Math.round(options.textureSize) : TEX_SIZE;
  const size = clamp(rawSize, 256, 1024);
  const anisotropy = options.anisotropy !== undefined ? options.anisotropy : 8;
  const nearScale = options.nearScale !== undefined ? options.nearScale : 0.38;
  const macroScale = options.macroScale !== undefined ? options.macroScale : 0.065;
  const normalStrength = options.normalStrength !== undefined ? options.normalStrength : 1.48;
  const detailStrength = options.detailStrength !== undefined ? options.detailStrength : 0.24;

  const { dirtTex, dirtNorm } = buildDirtSet(THREE, size, anisotropy);
  const { grassTex, grassNorm } = buildGrassSet(THREE, size, anisotropy);
  const { rockTex, rockNorm } = buildRockSet(THREE, size, anisotropy);
  const isMobile = typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const detailAnisotropy = Math.min(anisotropy, isMobile ? 1 : 2);
  const detailNoiseTex = buildDetailNoiseTex(THREE, size, detailAnisotropy);

  const textures = {
    dirtTex,
    dirtNorm,
    grassTex,
    grassNorm,
    rockTex,
    rockNorm,
    detailNoiseTex,
  };

  const tslMods = getTSLModules();
  const useNodeTerrain = Boolean(tslMods?.webgpuMod?.MeshStandardNodeMaterial && tslMods?.tslMod);

  let material;
  let shaderUniforms;
  let livingUniforms;

  if (useNodeTerrain) {
    const { MeshStandardNodeMaterial } = tslMods.webgpuMod;
    const { tslMod } = tslMods;
    const {
      uniform, texture, positionWorld, normalWorldGeometry, cameraPosition,
      vertexColor, uv, normalMap, Fn, Loop, If, Break,
      vec2, vec3, float, int,
      mix, clamp, smoothstep, pow, abs, max, min, dot, normalize, length, cross,
      sin, cos, dFdx, dFdy, select
    } = tslMod;
    const { vnoise, fbm3 } = createTSLNoiseHelpers(tslMod);

    const uNearScale = uniform(nearScale);
    const uMacroScale = uniform(macroScale);
    const uNormalStrength = uniform(normalStrength);
    const uDetailStrength = uniform(detailStrength);
    const uAlpineSunDir = uniform(new THREE.Vector3(0.58, 0.28, 0.76).normalize());
    const uUltraMode = uniform(0.0);
    const uPomSteps = uniform(6, 'int');       // v57: 0 on Low/Med, 6 on High, 10 on Ultra
    const uPomShadowSteps = uniform(2, 'int'); // v57: 0 on Low/Med, 2 on High, 3 on Ultra
    const uPomDepthScale = uniform(0.078);
    const uPomShadowStrength = uniform(0.42);

    const uCloudTime = uniform(0.0);
    const uCloudShadowStrength = uniform(0.28);
    const uCloudWindDir = uniform(new THREE.Vector2(0.0095, 0.0058));
    const uPuddleStrength = uniform(0.85);
    const uTriSlateStrength = uniform(0.95);

    shaderUniforms = {
      uDirtTex: { value: dirtTex },
      uDirtNorm: { value: dirtNorm },
      uGrassTex: { value: grassTex },
      uGrassNorm: { value: grassNorm },
      uRockTex: { value: rockTex },
      uRockNorm: { value: rockNorm },
      uDetailNoiseTex: { value: detailNoiseTex },
      uNearScale,
      uMacroScale,
      uNormalStrength,
      uDetailStrength,
      uAlpineSunDir,
      uUltraMode,
      uPomSteps,
      uPomShadowSteps,
      uPomDepthScale,
      uPomShadowStrength,
      uTriSlateStrength,
    };

    livingUniforms = {
      uCloudTime,
      uCloudShadowStrength,
      uCloudWindDir,
      uPuddleStrength,
    };

    // Unperturbed geometric world pos/normal (avoids normalNode circular dependency)
    const wp = positionWorld;
    const wn = normalWorldGeometry;
    const absWn = abs(wn);

    // Base world-space dual-scale UVs & anti-tiling macro detail noise
    const baseNearUv = wp.xz.mul(uNearScale);
    const macroUv = wp.xz.mul(uMacroScale);
    const rockScale = uNearScale.mul(0.72);

    const detailSample = texture(detailNoiseTex, wp.xz.mul(0.018));
    const macroWave = detailSample.r;
    const blendJitter = detailSample.g.sub(0.5).mul(0.18);
    const microBreakup = detailSample.b.sub(0.5).mul(uDetailStrength);

    // Vertex color biome masks & slope rock mask (aligned with DownhillTerrainTrack cutbanks)
    const vCol = vertexColor().rgb;
    const grassBias = smoothstep(0.02, 0.16, vCol.g.sub(vCol.r).add(blendJitter.mul(0.45)));
    const slopeFlat = clamp(absWn.y, 0.0, 1.0);
    const vRockHint = smoothstep(0.08, 0.015, abs(vCol.r.sub(vCol.b))).mul(float(1.0).sub(grassBias));
    const slopeRock = smoothstep(0.93, 0.70, slopeFlat.add(blendJitter.mul(0.16)));
    const rockMask = clamp(max(slopeRock, vRockHint.mul(0.85)), 0.0, 1.0);
    const triSlateSlope = smoothstep(0.92, 0.68, slopeFlat);
    const slateBlend = clamp(triSlateSlope.mul(uTriSlateStrength), 0.0, 1.0);
    const effectiveRockMask = clamp(max(rockMask, slateBlend), 0.0, 1.0);
    const dirtMask = float(1.0).sub(grassBias).mul(float(1.0).sub(rockMask));

    // Precompute screen-space UV derivatives in UNIFORM control flow for WGSL-safe POM sampling
    const nearUvDx = dFdx(baseNearUv);
    const nearUvDy = dFdy(baseNearUv);
    const rockPomDx = dFdx(baseNearUv.mul(0.72));
    const rockPomDy = dFdy(baseNearUv.mul(0.72));

    const camVec = cameraPosition.sub(wp);
    const camDist = length(camVec);
    // v57 Distance fade: full relief 0..12m in front of wheel, smoothly fades to 0 by 20m
    const pomFade = float(1.0).sub(smoothstep(12.0, 20.0, camDist));
    const viewDirW = normalize(camVec);
    const sunDirW = normalize(uAlpineSunDir);

    // Orthonormal tangent basis (aligned to world XZ trail plane on ground, cross-safe on cliffs)
    const refUp = select(absWn.y.lessThan(0.92), vec3(0.0, 1.0, 0.0), vec3(0.0, 0.0, 1.0));
    const pomT = normalize(cross(refUp, wn));
    const pomB = normalize(cross(wn, pomT));

    const viewDirTS = vec3(
      dot(viewDirW, pomT),
      dot(viewDirW, pomB),
      max(abs(dot(viewDirW, wn)), float(0.28)) // v57 grazing angle clamp
    );
    const sunDirTS = vec3(
      dot(sunDirW, pomT),
      dot(sunDirW, pomB),
      max(dot(sunDirW, wn), float(0.0))
    );

    const _pomEnabled = typeof location === 'undefined' || !String(location.search || '').includes('pom=0');
    const rockPomWeight = clamp(effectiveRockMask.mul(float(0.65)), 0.0, 1.0);
    const samplePomHeight = Fn(([sampleUv]) => {
      const hDirt = texture(dirtNorm, sampleUv).grad(nearUvDx, nearUvDy).a;
      const hRock = texture(rockNorm, sampleUv.mul(0.72)).grad(rockPomDx, rockPomDy).a;
      return clamp(mix(hDirt, hRock, rockPomWeight), 0.0, 1.0);
    });

    const computePom = Fn(() => {
      const outOffset = vec2(0.0, 0.0).toVar();
      const outShadow = float(1.0).toVar();
      const pomActiveWeight = clamp(max(dirtMask, effectiveRockMask.mul(0.78)), 0.0, 1.0).mul(pomFade);
      const pomGate = pomActiveWeight.greaterThan(0.02).and(uPomSteps.greaterThan(int(0)));

      If(pomGate, () => {
        const stepCountF = max(float(uPomSteps), float(1.0));
        const layerStep = float(1.0).div(stepCountF);
        const maxOffset = clamp(
          viewDirTS.xy.div(viewDirTS.z).mul(uPomDepthScale).mul(pomFade),
          vec2(-0.085, -0.085),
          vec2(0.085, 0.085)
        );
        const deltaUv = maxOffset.div(stepCountF);

        const curUv = baseNearUv.toVar();
        const curLayerDepth = float(0.0).toVar();
        const curMapDepth = float(1.0).sub(samplePomHeight(curUv)).toVar();
        const prevUv = curUv.toVar();
        const prevMapDepth = curMapDepth.toVar();

        // Uniform control flow bound int(10); High breaks at 6, Ultra runs up to 10
        Loop({ start: int(0), end: int(10), type: 'int', condition: '<' }, ({ i }) => {
          If(i.greaterThanEqual(uPomSteps), () => { Break(); });
          If(curLayerDepth.greaterThanEqual(curMapDepth), () => { Break(); });
          prevUv.assign(curUv);
          prevMapDepth.assign(curMapDepth);
          curUv.subAssign(deltaUv);
          curLayerDepth.addAssign(layerStep);
          curMapDepth.assign(float(1.0).sub(samplePomHeight(curUv)));
        });

        // Linear interpolation refinement between the last two depth layers
        const afterDepth = curMapDepth.sub(curLayerDepth);
        const beforeDepth = prevMapDepth.sub(curLayerDepth.sub(layerStep));
        const denom = afterDepth.sub(beforeDepth);
        const interpW = select(
          abs(denom).greaterThan(0.0001),
          clamp(afterDepth.div(denom), 0.0, 1.0),
          float(0.0)
        );
        const finalPomUv = mix(curUv, prevUv, interpW);
        outOffset.assign(finalPomUv.sub(baseNearUv).mul(pomActiveWeight));

        // v57 Micro Self-Shadowing: 2-3 step soft horizon occlusion test along uAlpineSunDir
        If(sunDirTS.z.greaterThan(0.04).and(uPomShadowSteps.greaterThan(int(0))), () => {
          const hitH = samplePomHeight(finalPomUv);
          const shStepCountF = max(float(uPomShadowSteps), float(1.0));
          const shDir = clamp(
            sunDirTS.xy.div(max(sunDirTS.z, float(0.28))).mul(uPomDepthScale).mul(1.15),
            vec2(-0.075, -0.075),
            vec2(0.075, 0.075)
          );
          const shDeltaUv = shDir.div(shStepCountF);
          const occMax = float(0.0).toVar();
          const shUv = finalPomUv.toVar();

          Loop({ start: int(1), end: int(4), type: 'int', condition: '<=' }, ({ i }) => {
            If(i.greaterThan(uPomShadowSteps), () => { Break(); });
            shUv.addAssign(shDeltaUv);
            const tRay = float(i).div(shStepCountF);
            const sampleH = samplePomHeight(shUv);
            const diff = sampleH.sub(hitH.add(tRay.mul(0.04)));
            const occ = max(diff, float(0.0)).mul(float(1.0).sub(tRay.mul(0.35))).mul(2.4);
            occMax.assign(max(occMax, occ));
          });

          const rawSh = float(1.0).sub(clamp(occMax, 0.0, 1.0).mul(uPomShadowStrength).mul(pomActiveWeight));
          outShadow.assign(clamp(rawSh, 0.56, 1.0));
        });
      });

      return vec3(outOffset.x, outOffset.y, outShadow);
    });

    const pomRes = _pomEnabled ? computePom() : vec3(0.0, 0.0, 1.0);
    const pomUvOffset = pomRes.xy;
    const pomMicroShadow = pomRes.z;

    const nearUv = baseNearUv.add(pomUvOffset);

    // True 3-Axis Triplanar Rock Projection (YZ, XZ, XY) — sharp blend, zero vertical shear
    const triPow = pow(max(absWn, vec3(0.0001)), vec3(2.5));
    const triSum = max(triPow.x.add(triPow.y).add(triPow.z), 0.0001);
    const triW = triPow.div(triSum);

    const rockUvX = wp.zy.mul(rockScale).add(pomUvOffset.mul(0.45));
    const rockUvY = wp.xz.mul(rockScale).add(pomUvOffset.mul(0.55));
    const rockUvZ = wp.xy.mul(rockScale).add(pomUvOffset.mul(0.45));

    const rockRaw = texture(rockTex, rockUvX).rgb.mul(triW.x)
      .add(texture(rockTex, rockUvY).rgb.mul(triW.y))
      .add(texture(rockTex, rockUvZ).rgb.mul(triW.z));
    const rockLuma = dot(rockRaw, vec3(0.299, 0.587, 0.114));
    const rockCrevice = smoothstep(0.42, 0.16, rockLuma);
    const rockColBase = rockRaw.mul(mix(vec3(1.05, 1.04, 1.02), vec3(0.56, 0.58, 0.62), rockCrevice));

    // Stage 2A: Stratified Alpine Slate/Granite YZ + XY Triplanar Layer (pow 4.0, WGSL-safe, 3 vnoise)
    const sidePow = pow(max(absWn.xz, vec2(0.0001)), vec2(4.0));
    const sideSum = max(sidePow.x.add(sidePow.y), 0.0001);
    const sideW = sidePow.div(sideSum);

    const sNoiseYZ = vnoise(wp.zy.mul(vec2(0.55, 1.45)).add(vec2(3.1, 7.4)));
    const sNoiseXY = vnoise(wp.xy.mul(vec2(0.55, 1.45)).add(vec2(-5.3, 2.9)));
    const strataWarp = sNoiseYZ.mul(sideW.x).add(sNoiseXY.mul(sideW.y));

    const tiltYZ = wp.y.mul(1.85).add(wp.z.mul(0.38));
    const tiltXY = wp.y.mul(1.85).add(wp.x.mul(0.34));
    const tiltedPhase = tiltYZ.mul(sideW.x).add(tiltXY.mul(sideW.y));

    const strataAngle = tiltedPhase.mul(6.28318).add(strataWarp.mul(5.2));
    const strataPrimary = sin(strataAngle).mul(0.5).add(0.5);
    const strataFine = sin(tiltedPhase.mul(15.7).sub(strataWarp.mul(3.4))).mul(0.5).add(0.5);
    const strataLayer = strataPrimary.mul(0.66).add(strataFine.mul(0.34));

    const beddingCrack = smoothstep(0.24, 0.04, strataPrimary).mul(0.75);
    const crossCrack = smoothstep(0.18, 0.03, abs(strataWarp.sub(0.5))).mul(0.55);
    const slateCrevice = clamp(max(beddingCrack, crossCrack), 0.0, 1.0);

    const gritCoord = wp.zy.mul(sideW.x).add(wp.xy.mul(sideW.y));
    const slateGrit = vnoise(gritCoord.mul(9.5).add(vec2(11.3, -4.7)));
    const ledgeMask = smoothstep(0.42, 0.78, slopeFlat).mul(smoothstep(0.38, 0.72, strataLayer));

    const slateTone = mix(vec3(0.26, 0.28, 0.31), vec3(0.52, 0.50, 0.47), strataLayer);
    const slateGrained = slateTone.mul(mix(float(0.84), float(1.16), slateGrit));
    const slateCracked = mix(slateGrained, vec3(0.09, 0.10, 0.12), slateCrevice.mul(0.78));
    const slateLedged = mix(slateCracked, vec3(0.34, 0.39, 0.25), ledgeMask.mul(0.36));

    const rockCol = mix(
      rockColBase,
      mix(rockColBase, slateLedged, float(0.68)).mul(mix(float(1.0), float(0.52), slateCrevice.mul(0.65))),
      slateBlend
    );

    const rockNRaw = texture(rockNorm, rockUvX).rgb.mul(triW.x)
      .add(texture(rockNorm, rockUvY).rgb.mul(triW.y))
      .add(texture(rockNorm, rockUvZ).rgb.mul(triW.z));
    const strataDeriv = cos(strataAngle).mul(0.16).mul(slateBlend);
    const slateNormG = clamp(rockNRaw.g.add(strataDeriv).add(slateGrit.sub(0.5).mul(0.12).mul(slateBlend)), 0.0, 1.0);
    const rockN = vec3(rockNRaw.r, slateNormG, rockNRaw.b);

    // Dual-scale dirt & grass albedo + dusty ochre vs cool mineral grit breakup
    const dirtNear = texture(dirtTex, nearUv).rgb;
    const dirtMacro = texture(dirtTex, macroUv.add(vec2(0.37, 0.71))).rgb;
    const dirtBase = mix(dirtNear, dirtMacro, float(0.26).add(macroWave.mul(0.18)));
    const gritTint = mix(vec3(0.92, 0.90, 0.88), vec3(1.12, 1.03, 0.90), smoothstep(0.28, 0.78, detailSample.b));
    const dirtCol = dirtBase.mul(gritTint);

    const grassNear = texture(grassTex, nearUv.mul(1.12)).rgb;
    const grassMacro = texture(grassTex, macroUv.mul(1.25).add(vec2(0.19, 0.63))).rgb;
    const grassCol = mix(grassNear, grassMacro, float(0.36).add(macroWave.mul(0.16)));

    // Vertex-color biome blend (attenuate brown tint on rock so granite stays crisp alpine grey)
    let surfaceCol = mix(dirtCol, grassCol, grassBias);
    surfaceCol = mix(surfaceCol, rockCol, effectiveRockMask);
    const vColWeight = mix(float(0.58), float(0.16), effectiveRockMask);
    surfaceCol = surfaceCol.mul(mix(vec3(1.0, 1.0, 1.0), vCol.mul(1.85), vColWeight));
    surfaceCol = surfaceCol.mul(float(1.0).add(microBreakup).add(macroWave.sub(0.5).mul(0.18)));

    // Drifting alpine cloud shadows
    const cloudUv = wp.xz.mul(0.011).add(uCloudWindDir.mul(uCloudTime.mul(1.35)));
    const cloudN = fbm3(cloudUv);
    const cloudShadow = smoothstep(0.44, 0.76, cloudN).mul(uCloudShadowStrength);
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(0.58, 0.66, 0.80)), cloudShadow);
    surfaceCol = surfaceCol.mul(pomMicroShadow); // v57 crisp pebble/rut/fissure micro self-shadowing

    // Stage 3A: Trail-Corridor Racing-Line Rut & Shoulder Masks (uv.x=0.5 centerline + linear vCol luma)
    const trackUv = uv();
    const latUv = abs(trackUv.x.sub(0.5));
    const vColLuma = dot(vCol, vec3(0.299, 0.587, 0.114));
    // DownhillTerrainTrack linear luma: colPackedDirt=0.0685, colBermLip=0.1284, colDustyShoulder=0.1677
    const vColRutHint = smoothstep(0.155, 0.072, vColLuma);
    const rutMeander = vnoise(vec2(wp.z.mul(0.085), float(3.7))).sub(0.5).mul(0.0045);
    const rutLat = abs(trackUv.x.sub(0.5).add(rutMeander));
    const rutCore = dirtMask
      .mul(float(1.0).sub(slateBlend))
      .mul(vColRutHint)
      .mul(smoothstep(0.022, 0.0055, rutLat));
    const rutShoulder = dirtMask
      .mul(float(1.0).sub(slateBlend))
      .mul(smoothstep(0.011, 0.026, latUv))
      .mul(smoothstep(0.044, 0.026, latUv));

    // Stage 3A (v53.1): Close-Range Fine Gravel/Loam Micro-Grain (0-22m full, fades by 30m, 0 tex fetches)
    const microDetailFade = smoothstep(30.0, 22.0, camDist);
    // Widen fine micro-detail onto moderate dirt embankments below triSlateSlope
    const embankmentMask = smoothstep(0.95, 0.80, slopeFlat);
    const embankmentFade = embankmentMask.mul(smoothstep(42.0, 24.0, camDist));
    const microDirtActive = clamp(
      dirtMask.mul(float(1.0).sub(slateBlend)).add(embankmentMask.mul(float(1.0).sub(grassBias)).mul(0.55)),
      0.0,
      1.0
    ).mul(microDetailFade);
    const pebbleUv = wp.xz.mul(34.0).add(vec2(2.3, -8.1));
    const pebbleA = vnoise(pebbleUv);
    const pebbleAx = vnoise(pebbleUv.add(vec2(0.45, 0.0)));
    const pebbleAz = vnoise(pebbleUv.add(vec2(0.0, 0.45)));
    const pebbleB = vnoise(wp.xz.mul(64.0).add(vec2(-11.4, 5.7)));
    const mineralFlecks = vnoise(wp.xz.mul(78.0).add(vec2(7.9, 13.2)));
    const gritHeight = pebbleA.mul(0.55).add(pebbleB.mul(0.45));
    const pebbleCrevice = smoothstep(0.32, 0.14, gritHeight).mul(microDirtActive);
    const quartzFleck = smoothstep(0.86, 0.97, mineralFlecks).mul(microDirtActive);

    // Subtle transverse washboard / braking-bump ripples inside the rutted dirt corridor
    const washWarp = vnoise(vec2(trackUv.x.mul(14.0), wp.z.mul(0.22))).mul(2.4);
    const washPhase = wp.z.mul(12.2).add(washWarp);
    const washSlope = cos(washPhase).mul(rutCore).mul(microDetailFade).mul(0.025);

    // Side-projected scree/soil micro-detail for moderate embankments (reuses slate gritCoord)
    const bankGrainA = vnoise(gritCoord.mul(18.0).add(vec2(4.1, -9.3)));
    const bankGrainB = vnoise(gritCoord.mul(36.0).add(vec2(-7.2, 5.8)));
    const bankGrainH = bankGrainA.mul(0.58).add(bankGrainB.mul(0.42));
    const bankGrainAx = vnoise(gritCoord.mul(18.0).add(vec2(4.55, -9.3)));
    const bankGrainAz = vnoise(gritCoord.mul(18.0).add(vec2(4.1, -8.85)));
    const bankMicroActive = embankmentFade.mul(float(1.0).sub(grassBias).mul(0.85).add(0.15));

    // High-contrast roughness: matte dusty shoulders vs smoother compacted dark-loam racing-line rut
    const dirtLum = dot(dirtNear, vec3(0.299, 0.587, 0.114));
    const ultraBoost = mix(float(1.0), float(1.32), uUltraMode);
    const rutCompaction = clamp(
      dirtMask.mul(smoothstep(0.46, 0.22, dirtLum)).mul(smoothstep(0.72, 0.94, slopeFlat)).add(rutCore.mul(0.52)),
      0.0,
      1.0
    );
    const dampPocket = smoothstep(0.52, 0.86, macroWave).mul(ultraBoost);
    const dampLoamWet = clamp(rutCompaction.mul(float(0.06).add(dampPocket.mul(0.07))), 0.0, 0.14);
    const wetRockGlint = clamp(rockMask.mul(smoothstep(0.52, 0.22, rockLuma)).mul(dampPocket).mul(0.06), 0.0, 0.08);

    // Accentuate racing-line dark-loam AO vs lighter loose dusty shoulders
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(0.76, 0.71, 0.66)), rutCore.mul(0.58));
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(1.12, 1.07, 0.98)), rutShoulder.mul(0.32));
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(0.78, 0.74, 0.70)), max(dampLoamWet, wetRockGlint).mul(0.85));
    // Apply fine close-range gravel crevices & subtle dusty quartz/mineral flecks
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(0.80, 0.78, 0.74)), pebbleCrevice.mul(0.18));
    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(1.16, 1.12, 1.05)), quartzFleck.mul(0.22));
    // Apply crisp side-projected scree/soil micro-grain on moderate embankments
    surfaceCol = surfaceCol.mul(mix(float(1.0), mix(float(0.86), float(1.12), bankGrainH), bankMicroActive));

    const dirtBaseRough = mix(0.96, 0.84, rutCompaction).add(rutShoulder.mul(0.02));
    const slateRough = mix(float(0.80), float(0.94), clamp(slateCrevice.mul(0.65).add(ledgeMask.mul(0.45)), 0.0, 1.0));
    const baseRough = mix(mix(dirtBaseRough, 0.95, grassBias), mix(float(0.84), slateRough, slateBlend), effectiveRockMask);
    let finalRough = clamp(
      baseRough.sub(dampLoamWet).sub(wetRockGlint).add(microBreakup.mul(0.16)).sub(quartzFleck.mul(0.03)),
      0.78,
      0.97
    );
    // Keep moderate dirt/scree embankments strictly matte (no plastic slope sheen)
    finalRough = mix(finalRough, max(finalRough, float(0.88)), bankMicroActive);

    // Stage 3A (v53.2) Matte Damp-Loam Variation (zero standing mirror-gloss puddles on sloped trails)
    const dampNoise = fbm3(wp.xz.mul(0.28).add(vec2(13.7, -7.4))).mul(0.62)
      .add(vnoise(wp.xz.mul(1.05).add(vec2(-4.1, 9.8))).mul(0.38));
    const dampRutGate = dirtMask
      .mul(smoothstep(0.86, 0.95, slopeFlat))
      .mul(float(1.0).sub(triSlateSlope))
      .mul(rutCore.mul(0.65).add(0.35));
    // Wide, soft organic darkening inside compacted ruts; strictly warm loam, never cool-grey water
    const dampLoamPatch = clamp(
      dampRutGate.mul(smoothstep(0.46, 0.84, dampNoise)).mul(uPuddleStrength),
      0.0,
      1.0
    );

    surfaceCol = mix(surfaceCol, surfaceCol.mul(vec3(0.68, 0.62, 0.56)), dampLoamPatch.mul(0.48));
    // Keep strictly matte (finalRough >= 0.72) so grazing skybox Fresnel never creates grey cutouts in shadow
    const dampTargetRough = mix(float(0.86), float(0.76), dampLoamPatch);
    finalRough = clamp(mix(finalRough, min(finalRough, dampTargetRough), dampLoamPatch.mul(0.70)), 0.72, 0.97);

    const dirtNRaw = texture(dirtNorm, nearUv).rgb;
    // Tamed fine gravel micro-normal + gentle braking-bump ripples
    const pebbleNormX = pebbleA.sub(pebbleAx).mul(0.16).mul(microDirtActive);
    const pebbleNormZ = pebbleA.sub(pebbleAz).mul(0.16).mul(microDirtActive).add(washSlope);
    const dirtN = clamp(
      vec3(dirtNRaw.r.add(pebbleNormX), dirtNRaw.g.add(pebbleNormZ), dirtNRaw.b),
      0.0,
      1.0
    );
    const grassN = texture(grassNorm, nearUv.mul(1.12)).rgb;
    let blendedNormRGB = mix(mix(dirtN, grassN, grassBias), rockN, effectiveRockMask);
    // Side-projected micro-normal relief on moderate embankments (zero extra texture fetches)
    const bankNormX = bankGrainA.sub(bankGrainAx).mul(0.24).mul(bankMicroActive);
    const bankNormY = bankGrainA.sub(bankGrainAz).mul(0.24).mul(bankMicroActive);
    blendedNormRGB = clamp(
      vec3(blendedNormRGB.r.add(bankNormX), blendedNormRGB.g.add(bankNormY), blendedNormRGB.b),
      0.0,
      1.0
    );
    // v53.2: Preserve full dirt/gravel micro-normal (no flat puddle normal override)
    const normScale = uNormalStrength.mul(mix(float(1.0), float(1.26), effectiveRockMask));

    // Unshadowed emissive puddle glare removed so CSM shadows never glow;
    // localized pools rely strictly on PBR low roughness + low envMapIntensity.
    material = new MeshStandardNodeMaterial({
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.12,
      ...(options.materialProps || {}),
    });
    material.colorNode = surfaceCol;
    material.roughnessNode = finalRough;
    material.emissiveNode = vec3(0.0, 0.0, 0.0);
    if (typeof normalMap === 'function') {
      material.normalNode = normalMap(blendedNormRGB, vec2(normScale, normScale));
    }
  } else {
    material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.12,
      ...(options.materialProps || {}),
    });

    // Clean program cache key for v37 shader (Ultra tier POM + wet glint gated behind uUltraMode)
    material.customProgramCacheKey = () => 'alpine-terrain-v37';

    shaderUniforms = {
      uDirtTex: { value: dirtTex },
      uDirtNorm: { value: dirtNorm },
      uGrassTex: { value: grassTex },
      uGrassNorm: { value: grassNorm },
      uRockTex: { value: rockTex },
      uRockNorm: { value: rockNorm },
      uDetailNoiseTex: { value: detailNoiseTex },
      uNearScale: { value: nearScale },
      uMacroScale: { value: macroScale },
      uNormalStrength: { value: normalStrength },
      uDetailStrength: { value: detailStrength },
      uAlpineSunDir: { value: new THREE.Vector3(0.58, 0.28, 0.76).normalize() },
      uUltraMode: { value: 0.0 },
    };
  }

  const setUltraMode = (enabled, maxAniso = 16) => {
    const on = Boolean(enabled);
    shaderUniforms.uUltraMode.value = on ? 1.0 : 0.0;
    if (shaderUniforms.uPomSteps) {
      shaderUniforms.uPomSteps.value = on ? 10 : 6;
    }
    if (shaderUniforms.uPomShadowSteps) {
      shaderUniforms.uPomShadowSteps.value = on ? 3 : 2;
    }
    if (shaderUniforms.uPomDepthScale) {
      shaderUniforms.uPomDepthScale.value = on ? 0.090 : 0.072;
    }
    const cap = Number.isFinite(Number(maxAniso)) && Number(maxAniso) > 0 ? Number(maxAniso) : 16;
    const targetAniso = on ? Math.min(cap, 16) : Math.min(cap, 8);
    const heroTextures = [dirtTex, dirtNorm, grassTex, grassNorm, rockTex, rockNorm];
    for (const tex of heroTextures) {
      if (tex && tex.anisotropy !== targetAniso) {
        tex.anisotropy = targetAniso;
        tex.needsUpdate = true;
      }
    }
  };
  material.setUltraMode = setUltraMode;

  const setQuality = (quality = 'high') => {
    const q = String(quality || 'high').toLowerCase();
    const puddleVal =
      q === 'low' ? 0.0 :
      q === 'medium' ? 0.48 :
      q === 'ultra' ? 1.0 :
      0.85;
    const slateVal =
      q === 'low' ? 0.65 :
      q === 'medium' ? 0.85 :
      q === 'ultra' ? 1.0 :
      0.95;
    if (livingUniforms?.uPuddleStrength) {
      livingUniforms.uPuddleStrength.value = puddleVal;
    }
    if (shaderUniforms?.uTriSlateStrength) {
      shaderUniforms.uTriSlateStrength.value = slateVal;
    }
    const pomStepsVal = q === 'ultra' ? 10 : (q === 'high' ? 6 : 0);
    const pomShadowStepsVal = q === 'ultra' ? 3 : (q === 'high' ? 2 : 0);
    const pomDepthVal = q === 'ultra' ? 0.090 : (q === 'high' ? 0.072 : 0.0);
    if (shaderUniforms?.uPomSteps) {
      shaderUniforms.uPomSteps.value = pomStepsVal;
    }
    if (shaderUniforms?.uPomShadowSteps) {
      shaderUniforms.uPomShadowSteps.value = pomShadowStepsVal;
    }
    if (shaderUniforms?.uPomDepthScale) {
      shaderUniforms.uPomDepthScale.value = pomDepthVal;
    }
  };
  material.setQuality = setQuality;

  if (!livingUniforms) {
    livingUniforms = {
      uCloudTime: { value: 0.0 },
      uCloudShadowStrength: { value: 0.28 },
      uCloudWindDir: { value: new THREE.Vector2(0.0095, 0.0058) },
    };
  }
  material.userData.livingUniforms = livingUniforms;

  material.userData.setSunDirection = (dir) => {
    if (!dir) return;
    const x = Number(dir.x);
    const y = Number(dir.y);
    const z = Number(dir.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const len = Math.hypot(x, y, z);
    if (len > 1e-6) {
      shaderUniforms.uAlpineSunDir.value.set(x / len, y / len, z / len);
    }
  };

  let prevCloudElapsed = null;
  material.userData.updateLivingWorld = (elapsedSec, windStrength = 1.0) => {
    const t = Number(elapsedSec);
    if (!Number.isFinite(t)) return;
    const w = Number.isFinite(Number(windStrength)) ? Number(windStrength) : 1.0;
    if (prevCloudElapsed === null || t < prevCloudElapsed) {
      livingUniforms.uCloudTime.value = t * w;
    } else {
      livingUniforms.uCloudTime.value += (t - prevCloudElapsed) * w;
    }
    prevCloudElapsed = t;
  };

  material.userData.setCloudShadowStrength = (v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return;
    livingUniforms.uCloudShadowStrength.value = clamp(n, 0, 0.55);
  };

  material.userData.getLivingWorldInfo = () => ({
    cloudTime: livingUniforms.uCloudTime.value,
    cloudShadowStrength: livingUniforms.uCloudShadowStrength.value,
  });

  if (!useNodeTerrain) material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shaderUniforms, livingUniforms);

    // ---- Vertex Shader: pass world position & world normal ----
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAlpineWorldPos;
varying vec3 vAlpineWorldNorm;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 alpineWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  alpineWp = instanceMatrix * alpineWp;
#endif
alpineWp = modelMatrix * alpineWp;
vAlpineWorldPos = alpineWp.xyz;
vec3 alpineWn = objectNormal;
#ifdef USE_INSTANCING
  alpineWn = mat3( instanceMatrix ) * alpineWn;
#endif
vAlpineWorldNorm = normalize( mat3( modelMatrix ) * alpineWn );`
      );

    // ---- Fragment Shader: declarations, branchless low-tap helpers (12 dynamic fetches / pixel) ----
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vAlpineWorldPos;
varying vec3 vAlpineWorldNorm;

uniform sampler2D uDirtTex;
uniform sampler2D uDirtNorm;
uniform sampler2D uGrassTex;
uniform sampler2D uGrassNorm;
uniform sampler2D uRockTex;
uniform sampler2D uRockNorm;
uniform sampler2D uDetailNoiseTex;
uniform float uNearScale;
uniform float uMacroScale;
uniform float uNormalStrength;
uniform float uDetailStrength;
uniform vec3 uAlpineSunDir;
uniform float uUltraMode;
uniform float uCloudTime;
uniform float uCloudShadowStrength;
uniform vec2 uCloudWindDir;

vec2 alpineRotate37( vec2 p ) {
  const float c = 0.79863551; // cos(37 deg)
  const float s = 0.60181502; // sin(37 deg)
  return vec2( p.x * c - p.y * s, p.x * s + p.y * c );
}

vec2 alpineRotateNeg53( vec2 p ) {
  const float c = 0.60181502;  // cos(-53 deg)
  const float s = -0.79863551; // sin(-53 deg)
  return vec2( p.x * c - p.y * s, p.x * s + p.y * c );
}

// WebGL2 explicit-derivative texture fetch (safe inside dynamic biome branches) with WebGL1 fallback
vec4 alpineTexGrad( sampler2D tex, vec2 uv, vec2 duvdx, vec2 duvdy ) {
#if __VERSION__ >= 300
  return textureGrad( tex, uv, duvdx, duvdy );
#else
  return texture2D( tex, uv );
#endif
}

// 2-tap dual-scale anti-tiling sampler (kept for hero trail dirt albedo & normal)
vec4 alpineSampleDualGrad( sampler2D tex, vec2 uvNear, vec2 nearDx, vec2 nearDy, vec2 uvMacro, vec2 macroDx, vec2 macroDy, float blendW ) {
  vec4 cNear = alpineTexGrad( tex, uvNear, nearDx, nearDy );
  vec4 cMacro = alpineTexGrad( tex, uvMacro, macroDx, macroDy );
  return mix( cNear, cMacro, blendW );
}

// 2-axis branchless biplanar rock sampling: XZ ground + dominant vertical wall (zy vs xy)
vec4 alpineSampleBiplanarRockGrad( sampler2D tex, vec2 sideUV, vec2 sideDx, vec2 sideDy, vec2 yUV, vec2 yDx, vec2 yDy, float pSide, float pY, float invSum ) {
  vec4 cSide = alpineTexGrad( tex, sideUV, sideDx, sideDy );
  vec4 cY = alpineTexGrad( tex, yUV, yDx, yDy );
  return ( cSide * pSide + cY * pY ) * invSum;
}

// 2-axis branchless biplanar Whiteout rock normal blending
vec3 alpineSampleBiplanarRockNormalGrad( sampler2D tex, vec2 sideUV, vec2 sideDx, vec2 sideDy, vec2 yUV, vec2 yDx, vec2 yDy, vec3 wn, float xDom, float pSide, float pY, float invSum, float strength ) {
  vec3 tSide = alpineTexGrad( tex, sideUV, sideDx, sideDy ).xyz * 2.0 - 1.0;
  tSide.xy *= strength;
  vec3 nX = vec3( tSide.xy + wn.zy, max( 0.20, abs( tSide.z ) ) * wn.x );
  vec3 nZ = vec3( tSide.xy + wn.xy, max( 0.20, abs( tSide.z ) ) * wn.z );
  vec3 nSide = mix( nZ.xyz, nX.zyx, xDom );

  vec3 tY = alpineTexGrad( tex, yUV, yDx, yDy ).xyz * 2.0 - 1.0;
  tY.xy *= strength;
  vec3 nY = vec3( tY.xy + wn.xz, max( 0.20, abs( tY.z ) ) * wn.y );

  return normalize( ( nSide * pSide + nY.xzy * pY ) * invSum );
}

// World-space Whiteout normal perturbation for XZ ground planes (dual-scale dirt / single-tap grass)
vec3 alpineSamplePlanarNormalXZ( vec3 sampledNorm, vec3 wn, float strength ) {
  vec3 ty = sampledNorm * 2.0 - 1.0;
  ty.xy *= strength;
  vec3 nY = vec3( ty.xy + wn.xz, max( 0.22, abs( ty.z ) ) * wn.y );
  return normalize( nY.xzy );
}

float alpineLum( vec3 c ) {
  return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

// Branchless zero-fetch procedural hash & smooth value noise for cm-scale gravel micro-relief
float alpineHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float alpineValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = alpineHash21( i );
  float b = alpineHash21( i + vec2( 1.0, 0.0 ) );
  float c = alpineHash21( i + vec2( 0.0, 1.0 ) );
  float d = alpineHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

// Analytic world-space height for crisp multi-scale pebbles, riding ruts & braking bumps
float alpineTrailMicroHeight( vec2 wp, vec3 macroNoise ) {
  vec2 w = wp + ( macroNoise.rg - 0.5 ) * 0.65;
  // Subtle longitudinal riding ruts & transverse braking-bump chatter along trail direction (Z)
  float rutGroove = sin( w.x * 2.9 + macroNoise.r * 2.2 ) * 0.5 + 0.5;
  float chatter = sin( w.y * 5.2 + sin( w.x * 1.4 ) * 1.8 + macroNoise.g * 3.1 ) * 0.5 + 0.5;
  // Multi-scale pebble/grit relief (two non-commensurate scales to prevent tiling)
  float pebbles = alpineValueNoise( wp * 7.4 + macroNoise.rg * 1.3 ) * 0.62
                + alpineValueNoise( alpineRotate37( wp * 19.3 ) ) * 0.10;
  return ( pebbles - 0.5 ) * 0.72 + ( chatter - 0.5 ) * 0.16 * ( 0.4 + 0.6 * rutGroove ) - rutGroove * 0.12;
}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec3 alpineWN = normalize( vAlpineWorldNorm );
// 2 taps: macro variation noise (reused for FPV micro-detail perturbation below)
vec3 alpineNoiseA = texture2D( uDetailNoiseTex, vAlpineWorldPos.xz * 0.017 ).rgb;
vec3 alpineNoiseB = texture2D( uDetailNoiseTex, alpineRotate37( vAlpineWorldPos.xz * 0.053 ) ).rgb;
vec3 alpineMacro = mix( alpineNoiseA, alpineNoiseB, 0.42 );

// Biome color source from vertex colors (WebGL2-safe: ALWAYS vColor.rgb, never bare vColor)
#if defined( USE_COLOR_ALPHA )
  vec3 alpineVCol = vColor.rgb;
#elif defined( USE_COLOR )
  vec3 alpineVCol = vColor.rgb;
#else
  vec3 alpineVCol = vec3( 0.34, 0.42, 0.22 );
#endif

vec3 vcSRGB = pow( max( alpineVCol, vec3( 0.0 ) ), vec3( 1.0 / 2.2 ) );
float vLum = alpineLum( vcSRGB );
float vSat = max( vcSRGB.r, max( vcSRGB.g, vcSRGB.b ) ) - min( vcSRGB.r, min( vcSRGB.g, vcSRGB.b ) );

// Dirt trail & berm detection: dark brown (r > b, low brightness)
float dirtScore = smoothstep( -0.01, 0.14, vcSRGB.r - vcSRGB.b )
                * ( 1.0 - smoothstep( 0.02, 0.13, vcSRGB.g - vcSRGB.r ) )
                * ( 1.0 - smoothstep( 0.30, 0.58, vLum ) );

// Meadow grass & mossy pine-needle forest floor detection: greenish dominance
float grassScore = smoothstep( -0.02, 0.11, vcSRGB.g - max( vcSRGB.r, vcSRGB.b ) * 0.90 )
                 * ( 1.0 - dirtScore * 0.72 );

// Point 2: Organic, non-bald trail-edge breakup — perturb the dirt/grass transition with
// crisp multi-octave rocky/rooty noise so grass tufts, mossy clumps & pebbles bite into the shoulder
float edgeRawBand = smoothstep( 0.02, 0.28, dirtScore ) * ( 1.0 - smoothstep( 0.48, 0.90, dirtScore ) );
float edgeBreakup = 0.0;
if ( edgeRawBand > 0.001 ) {
  vec2 ePos = vAlpineWorldPos.xz;
  float eMacro  = alpineValueNoise( ePos * 1.15 + alpineMacro.rg * 1.9 );
  float eMid    = alpineValueNoise( alpineRotate37( ePos * 3.45 ) + vec2( 4.1, -2.7 ) );
  float eFine   = alpineValueNoise( alpineRotateNeg53( ePos * 9.8 ) + vec2( -6.3, 3.2 ) );
  float ePebble = alpineValueNoise( alpineRotate37( ePos * 18.5 ) + vec2( 2.8, 5.4 ) );
  edgeBreakup = ( eMacro * 0.40 + eMid * 0.30 + eFine * 0.19 + ePebble * 0.11 - 0.5 ) * 2.0;
  float edgePerturb = edgeBreakup * 0.34 * edgeRawBand;
  dirtScore = clamp( dirtScore + edgePerturb, 0.0, 1.0 );
  grassScore = clamp( grassScore - edgePerturb * 1.12, 0.0, 1.0 );
}

// Steep cutbanks & cliffs reveal layered alpine slate/granite striations (27 deg..44 deg)
float slopeRock = 1.0 - smoothstep( 0.72, 0.89, abs( alpineWN.y ) );
slopeRock = clamp( slopeRock + ( alpineMacro.b - 0.5 ) * 0.35 * smoothstep( 0.68, 0.92, 1.0 - abs( alpineWN.y ) ), 0.0, 1.0 );
// Suppress rock override inside the trail dirt channel (vcSRGB.r > 0.35)
slopeRock *= ( 1.0 - smoothstep( 0.35, 0.85, vcSRGB.r ) * 0.75 );
// Greyish / low-saturation rocky vertex colors
float colorRock = ( 1.0 - smoothstep( 0.05, 0.16, vSat ) ) * smoothstep( 0.32, 0.55, vLum );
float rockScore = clamp( max( slopeRock * 1.18, colorRock * 0.95 ) + ( alpineMacro.b - 0.5 ) * 0.22 * slopeRock, 0.0, 1.0 );

// Normalized base weights
float wDirt  = max( 0.0, dirtScore  * ( 1.0 - smoothstep( 0.45, 0.90, slopeRock ) * 0.92 ) );
float wGrass = max( 0.0, grassScore * ( 1.0 - smoothstep( 0.35, 0.82, slopeRock ) * 0.95 ) );
float wRock  = max( 0.0, rockScore );
float baseSum = wDirt + wGrass + wRock;
if ( baseSum < 0.0001 ) {
  wGrass = 1.0;
  baseSum = 1.0;
}
wDirt  /= baseSum;
wGrass /= baseSum;
wRock  /= baseSum;

// Distance & near-field micro-detail fade computed once in uniform control flow (reused in normal_fragment_maps)
float alpineViewDist = length( vViewPosition );
float nearFade = 1.0 - smoothstep( 10.0, 52.0, alpineViewDist );

// Precompute all biome UVs & blend factors in uniform control flow (reused in normal_fragment_maps)
vec2 dirtWarp = ( alpineMacro.rg - 0.5 ) * 0.18;
vec2 dirtUvNear = vAlpineWorldPos.xz * uNearScale + dirtWarp * 0.35;
vec2 dirtUvMacro = alpineRotate37( vAlpineWorldPos.xz * uMacroScale ) + dirtWarp;
float dirtBlendW = 0.28 + 0.26 * smoothstep( 0.22, 0.78, alpineMacro.g );

vec2 grassWarp = ( alpineMacro.rg - 0.5 ) * 0.16;
vec2 grassUvNear = alpineRotate37( vAlpineWorldPos.xz * 0.91 ) + grassWarp * 0.32;
vec2 grassUvMacro = alpineRotateNeg53( vAlpineWorldPos.xz * 0.125 ) + grassWarp * 0.85;
float grassBlendW = 0.26 + 0.30 * smoothstep( 0.22, 0.78, alpineMacro.g );

vec2 rockWarp = ( alpineMacro.rg - 0.5 ) * 0.14;
float rockXDom = step( abs( alpineWN.z ), abs( alpineWN.x ) );
vec2 rockSideUV = mix( vAlpineWorldPos.xy, vAlpineWorldPos.zy, rockXDom ) * ( uNearScale * 0.85 ) + rockWarp * 0.35;
vec2 rockYUV = vAlpineWorldPos.xz * ( uNearScale * 0.85 ) + rockWarp * 0.35;
float rockSideW = max( abs( alpineWN.x ), abs( alpineWN.z ) );
float rockYW = abs( alpineWN.y );
float rockPSide = rockSideW * rockSideW * rockSideW * rockSideW;
float rockPY = rockYW * rockYW * rockYW * rockYW;
float rockInvSum = 1.0 / max( rockPSide + rockPY, 0.0001 );

// Precompute explicit screen-space UV derivatives outside branches for WebGL2 textureGrad
#if __VERSION__ >= 300
  vec2 dirtNearDx = dFdx( dirtUvNear );
  vec2 dirtNearDy = dFdy( dirtUvNear );
  vec2 dirtMacroDx = dFdx( dirtUvMacro );
  vec2 dirtMacroDy = dFdy( dirtUvMacro );
  vec2 grassNearDx = dFdx( grassUvNear );
  vec2 grassNearDy = dFdy( grassUvNear );
  vec2 grassMacroDx = dFdx( grassUvMacro );
  vec2 grassMacroDy = dFdy( grassUvMacro );
  vec2 rockSideDx = dFdx( rockSideUV );
  vec2 rockSideDy = dFdy( rockSideUV );
  vec2 rockYDx = dFdx( rockYUV );
  vec2 rockYDy = dFdy( rockYUV );
#else
  vec2 dirtNearDx = vec2( 0.0 );
  vec2 dirtNearDy = vec2( 0.0 );
  vec2 dirtMacroDx = vec2( 0.0 );
  vec2 dirtMacroDy = vec2( 0.0 );
  vec2 grassNearDx = vec2( 0.0 );
  vec2 grassNearDy = vec2( 0.0 );
  vec2 grassMacroDx = vec2( 0.0 );
  vec2 grassMacroDy = vec2( 0.0 );
  vec2 rockSideDx = vec2( 0.0 );
  vec2 rockSideDy = vec2( 0.0 );
  vec2 rockYDx = vec2( 0.0 );
  vec2 rockYDy = vec2( 0.0 );
#endif

// Ultra-tier 4-step Parallax Occlusion Mapping (POM) strictly gated behind uUltraMode & ~22m range
if ( uUltraMode > 0.5 && nearFade > 0.01 ) {
  float pomDistFade = 1.0 - smoothstep( 14.0, 22.0, alpineViewDist );
  if ( pomDistFade > 0.001 && ( wDirt > 0.002 || wRock > 0.002 ) ) {
    // Derive world-space view ray from vViewPosition (orthonormal viewMatrix inverse) & surface normal
    vec3 pomViewDirVS = normalize( vViewPosition );
    vec3 pomViewW = normalize( vec3(
      dot( viewMatrix[0].xyz, pomViewDirVS ),
      dot( viewMatrix[1].xyz, pomViewDirVS ),
      dot( viewMatrix[2].xyz, pomViewDirVS )
    ) );
    vec3 pomT = normalize( cross( vec3( 0.0, 0.0, 1.0 ), alpineWN ) + vec3( 1e-4, 0.0, 0.0 ) );
    vec3 pomB = normalize( cross( alpineWN, pomT ) );
    vec3 pomViewTS = vec3(
      dot( pomViewW, pomT ),
      dot( pomViewW, pomB ),
      max( 0.25, abs( dot( pomViewW, alpineWN ) ) )
    );
    float pomScale = 0.022 * pomDistFade;
    vec2 pomDir = clamp( ( pomViewTS.xy / pomViewTS.z ) * pomScale, vec2( -0.025 ), vec2( 0.025 ) );
    const float pomStep = 0.25;
    float pomLayerDepth = 0.0;
    float pomCurDepth = 0.5 - clamp( alpineTrailMicroHeight( vAlpineWorldPos.xz, alpineMacro ), -0.5, 0.5 );
    vec2 pomDeltaUV = pomDir * pomStep;
    vec2 pomCurUV = vec2( 0.0 );
    float pomInvNearScale = 1.0 / max( uNearScale, 0.05 );
    for ( int i = 0; i < 4; i++ ) {
      if ( pomLayerDepth < pomCurDepth ) {
        pomCurUV -= pomDeltaUV;
        pomCurDepth = 0.5 - clamp( alpineTrailMicroHeight( vAlpineWorldPos.xz + pomCurUV * pomInvNearScale, alpineMacro ), -0.5, 0.5 );
        pomLayerDepth += pomStep;
      }
    }
    vec2 pomOffset = clamp( pomCurUV, vec2( -0.025 ), vec2( 0.025 ) );
    dirtUvNear += pomOffset;
    rockYUV += pomOffset * 0.85;
    rockSideUV += pomOffset * 0.60;
  }
}

float edgeBandPre = smoothstep( 0.05, 0.30, dirtScore ) * ( 1.0 - smoothstep( 0.40, 0.78, dirtScore ) );
float wetSlopeMask = smoothstep( 0.48, 0.82, abs( alpineWN.y ) );

// Low-frequency zero-fetch macro meadow breakup (gated to grass & potentially-wet trail pixels)
float hillMacro = 0.5;
float meadowSunPatch = 0.0;
float coolHollow = 0.0;
float forestFactor = 0.0;
if ( wGrass > 0.002 || ( ( wDirt > 0.002 || edgeBandPre > 0.001 ) && wetSlopeMask > 0.001 ) ) {
  float macroFieldA = alpineValueNoise( vAlpineWorldPos.xz * 0.018 + vec2( 3.7, -5.2 ) );
  float macroFieldB = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 0.041 ) + vec2( -2.1, 4.9 ) );
  hillMacro = clamp( macroFieldA * 0.64 + macroFieldB * 0.36 + ( alpineMacro.r - 0.5 ) * 0.28, 0.0, 1.0 );
  meadowSunPatch = smoothstep( 0.42, 0.78, hillMacro ) * smoothstep( 0.52, 0.88, alpineWN.y );
  coolHollow = ( 1.0 - smoothstep( 0.22, 0.58, hillMacro ) );
  forestFactor = clamp( ( 1.0 - smoothstep( 0.18, 0.42, vLum ) ) * grassScore + coolHollow * 0.26 * ( 1.0 - smoothstep( 0.70, 0.95, alpineWN.y ) ), 0.0, 1.0 );
}

// Biome albedo fetches: branch-gated with textureGrad in WebGL2, unconditional texture2D in WebGL1
vec3 dirtSample = vec3( 0.0 );
float hDirt = 0.0;
#if __VERSION__ >= 300
if ( wDirt > 0.002 || ( wGrass > 0.002 && forestFactor > 0.001 ) ) {
  dirtSample = alpineSampleDualGrad( uDirtTex, dirtUvNear, dirtNearDx, dirtNearDy, dirtUvMacro, dirtMacroDx, dirtMacroDy, dirtBlendW ).rgb;
  hDirt = alpineLum( dirtSample );
}
#else
dirtSample = alpineSampleDualGrad( uDirtTex, dirtUvNear, dirtNearDx, dirtNearDy, dirtUvMacro, dirtMacroDx, dirtMacroDy, dirtBlendW ).rgb;
hDirt = alpineLum( dirtSample );
#endif

vec3 grassSample = vec3( 0.0 );
float hGrass = 0.0;
#if __VERSION__ >= 300
if ( wGrass > 0.002 ) {
  grassSample = alpineSampleDualGrad( uGrassTex, grassUvNear, grassNearDx, grassNearDy, grassUvMacro, grassMacroDx, grassMacroDy, grassBlendW ).rgb;
  vec3 warmMeadow      = grassSample * vec3( 1.24, 1.08, 0.72 ) + vec3( 0.018, 0.014, 0.004 );
  vec3 coolPineHollow  = grassSample * vec3( 0.72, 0.86, 0.82 ) + vec3( 0.004, 0.008, 0.012 );
  vec3 warmOlive       = grassSample * vec3( 1.08, 1.02, 0.82 );
  vec3 coolMoss        = grassSample * vec3( 0.86, 0.99, 0.92 );
  grassSample          = mix( coolMoss, warmOlive, smoothstep( 0.28, 0.76, alpineMacro.g ) );
  grassSample          = mix( grassSample, warmMeadow, meadowSunPatch * 0.70 );
  grassSample          = mix( grassSample, coolPineHollow, coolHollow * 0.64 );
  float strawNoise     = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 2.8 ) + alpineMacro.rg * 1.6 );
  float cloverNoise    = alpineValueNoise( alpineRotateNeg53( vAlpineWorldPos.xz * 4.4 ) + vec2( -3.9, 5.1 ) );
  float strawPatch     = smoothstep( 0.54, 0.82, strawNoise + ( alpineMacro.r - 0.5 ) * 0.28 );
  float cloverPatch    = smoothstep( 0.62, 0.86, cloverNoise - ( alpineMacro.g - 0.5 ) * 0.20 );
  vec3 dryStrawTint    = grassSample * vec3( 1.28, 1.08, 0.62 ) + vec3( 0.022, 0.014, 0.004 );
  vec3 cloverTint      = grassSample * vec3( 0.82, 1.06, 0.86 ) + vec3( 0.004, 0.012, 0.008 );
  grassSample          = mix( grassSample, dryStrawTint, strawPatch * 0.36 );
  grassSample          = mix( grassSample, cloverTint, cloverPatch * 0.28 );
  grassSample          = mix( grassSample, grassSample * vec3( 0.74, 0.70, 0.58 ) + dirtSample * 0.28, forestFactor * 0.62 );
  hGrass               = alpineLum( grassSample );
}
#else
grassSample = alpineSampleDualGrad( uGrassTex, grassUvNear, grassNearDx, grassNearDy, grassUvMacro, grassMacroDx, grassMacroDy, grassBlendW ).rgb;
vec3 warmMeadow      = grassSample * vec3( 1.24, 1.08, 0.72 ) + vec3( 0.018, 0.014, 0.004 );
vec3 coolPineHollow  = grassSample * vec3( 0.72, 0.86, 0.82 ) + vec3( 0.004, 0.008, 0.012 );
vec3 warmOlive       = grassSample * vec3( 1.08, 1.02, 0.82 );
vec3 coolMoss        = grassSample * vec3( 0.86, 0.99, 0.92 );
grassSample          = mix( coolMoss, warmOlive, smoothstep( 0.28, 0.76, alpineMacro.g ) );
grassSample          = mix( grassSample, warmMeadow, meadowSunPatch * 0.70 );
grassSample          = mix( grassSample, coolPineHollow, coolHollow * 0.64 );
float strawNoise     = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 2.8 ) + alpineMacro.rg * 1.6 );
float cloverNoise    = alpineValueNoise( alpineRotateNeg53( vAlpineWorldPos.xz * 4.4 ) + vec2( -3.9, 5.1 ) );
float strawPatch     = smoothstep( 0.54, 0.82, strawNoise + ( alpineMacro.r - 0.5 ) * 0.28 );
float cloverPatch    = smoothstep( 0.62, 0.86, cloverNoise - ( alpineMacro.g - 0.5 ) * 0.20 );
vec3 dryStrawTint    = grassSample * vec3( 1.28, 1.08, 0.62 ) + vec3( 0.022, 0.014, 0.004 );
vec3 cloverTint      = grassSample * vec3( 0.82, 1.06, 0.86 ) + vec3( 0.004, 0.012, 0.008 );
grassSample          = mix( grassSample, dryStrawTint, strawPatch * 0.36 );
grassSample          = mix( grassSample, cloverTint, cloverPatch * 0.28 );
grassSample          = mix( grassSample, grassSample * vec3( 0.74, 0.70, 0.58 ) + dirtSample * 0.28, forestFactor * 0.62 );
hGrass               = alpineLum( grassSample );
#endif

vec3 rockSample = vec3( 0.0 );
float hRock = 0.0;
bool hasRockSample = false;
#if __VERSION__ >= 300
if ( wRock > 0.002 ) {
  rockSample = alpineSampleBiplanarRockGrad( uRockTex, rockSideUV, rockSideDx, rockSideDy, rockYUV, rockYDx, rockYDy, rockPSide, rockPY, rockInvSum ).rgb;
  hRock = alpineLum( rockSample );
  hasRockSample = true;
}
#else
rockSample = alpineSampleBiplanarRockGrad( uRockTex, rockSideUV, rockSideDx, rockSideDy, rockYUV, rockYDx, rockYDy, rockPSide, rockPY, rockInvSum ).rgb;
hRock = alpineLum( rockSample );
hasRockSample = true;
#endif

// Re-weight biome layers with height bias & crisp rocky/tuft edge bite so grit/grass blend organically
float wDirtFinal  = wDirt  * ( 0.80 + 0.40 * hDirt );
float wGrassFinal = wGrass * ( 0.78 + 0.44 * hGrass );
float wRockFinal  = wRock  * ( 0.82 + 0.36 * hRock );
float edgeSharp = edgeRawBand * ( 1.0 - wRock * 0.85 );
if ( edgeSharp > 0.001 ) {
  float grassBite = smoothstep( 0.40, 0.66, ( hGrass - hDirt ) * 0.55 + edgeBreakup * 0.42 + 0.50 );
  wGrassFinal *= mix( 1.0, 0.42 + 1.18 * grassBite, edgeSharp * 0.78 );
  wDirtFinal  *= mix( 1.0, 1.24 - 0.78 * grassBite, edgeSharp * 0.78 );
}
float wSum = max( wDirtFinal + wGrassFinal + wRockFinal, 0.0001 );
wDirt  = wDirtFinal  / wSum;
wGrass = wGrassFinal / wSum;
wRock  = wRockFinal  / wSum;

// Trail corridor zones: compacted darker moist center rut vs dusty golden-ochre loose gravel shoulders
float alpineCenterRut = ( 1.0 - smoothstep( 0.34, 0.48, vLum ) ) * smoothstep( 0.45, 0.80, dirtScore ) * wDirt;
float alpineShoulder  = smoothstep( 0.42, 0.58, vLum ) * smoothstep( 0.45, 0.80, dirtScore ) * wDirt;
float alpineEdgeBand  = edgeBandPre * ( 1.0 - wRock * 0.8 );

// Side-slope embankment mask (where alpineWN.y < 0.92) for crisp rocky/scree micro-detail
float alpineSideBank = 1.0 - smoothstep( 0.62, 0.92, abs( alpineWN.y ) );

// Analytic micro-relief height (gated to near-field trail dirt, edge & sloped bank pixels)
float alpineMicroH = 0.0;
if ( nearFade > 0.001 && ( wDirt > 0.002 || alpineEdgeBand > 0.001 || alpineSideBank > 0.001 ) ) {
  alpineMicroH = alpineTrailMicroHeight( vAlpineWorldPos.xz, alpineMacro );
}

float alpineBankGrit = 0.5;
if ( alpineSideBank > 0.001 && nearFade > 0.001 ) {
  float bgA = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 6.8 + vec2( vAlpineWorldPos.y * 5.2, 0.0 ) ) + alpineMacro.rg * 1.4 );
  float bgB = alpineValueNoise( alpineRotateNeg53( vAlpineWorldPos.xy * 13.5 + vec2( 0.0, vAlpineWorldPos.z * 4.3 ) ) );
  alpineBankGrit = smoothstep( 0.24, 0.78, bgA * 0.58 + bgB * 0.42 );
}

// v36 Off-camber readability: lateral normal gradient (abs(alpineWN.x)) emphasizes loose gravel/scree on side-slopes
float alpineOffCamber = smoothstep( 0.14, 0.48, abs( alpineWN.x ) ) * wDirt;
float offCamberGrit = 0.5;
if ( nearFade > 0.001 && alpineOffCamber > 0.001 ) {
  offCamberGrit = smoothstep( 0.34, 0.72, alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 11.5 ) + alpineMacro.rg * 1.6 ) );
}

vec3 dirtEnhanced = dirtSample;
if ( wDirt > 0.002 ) {
  // Compacted moist center rut: richer darker damp-umber
  dirtEnhanced = mix( dirtEnhanced, dirtEnhanced * vec3( 0.68, 0.64, 0.59 ), alpineCenterRut * 0.66 );
  // Loose dusty golden-ochre gravel shoulders catching low-angle Alpine Golden Hour sun
  dirtEnhanced = mix( dirtEnhanced, dirtEnhanced * vec3( 1.24, 1.09, 0.82 ) + vec3( 0.032, 0.019, 0.005 ), alpineShoulder * 0.68 );
  // Sharper loose scree / mineral pebble contrast on off-camber trail faces
  if ( alpineOffCamber > 0.001 ) {
    vec3 offCamberScree = mix(
      dirtEnhanced * vec3( 0.79, 0.74, 0.67 ),
      dirtEnhanced * vec3( 1.19, 1.10, 0.93 ) + vec3( 0.020, 0.014, 0.006 ),
      offCamberGrit
    );
    dirtEnhanced = mix( dirtEnhanced, offCamberScree, alpineOffCamber * 0.62 );
  }
  // Crisp braking-bump / pebble micro-contrast inside sunlit dirt so it doesn't blur at speed
  dirtEnhanced *= clamp( 1.0 + alpineMicroH * ( 0.15 + 0.14 * alpineOffCamber ), 0.82, 1.18 );
}

// Exposed root & stone-vein transition hints along the carved dirt-to-bank edge
float rootVeinMask = 0.0;
vec3 rootVeinCol = vec3( 0.20, 0.14, 0.09 );
if ( alpineEdgeBand > 0.001 ) {
  float rootVeinNoise = alpineValueNoise( vAlpineWorldPos.xz * vec2( 1.8, 3.6 ) + alpineMacro.rg * 2.1 );
  rootVeinMask = smoothstep( 0.72, 0.88, rootVeinNoise ) * alpineEdgeBand;
  if ( rootVeinMask > 0.001 ) {
    if ( !hasRockSample ) {
      rockSample = alpineSampleBiplanarRockGrad( uRockTex, rockSideUV, rockSideDx, rockSideDy, rockYUV, rockYDx, rockYDy, rockPSide, rockPY, rockInvSum ).rgb;
    }
    rootVeinCol = mix( vec3( 0.20, 0.14, 0.09 ), rockSample * 0.92, smoothstep( 0.42, 0.68, alpineMacro.b ) );
  }
}

// Darkened damp-loam & pine-needle litter transition strip tucked right under the grass lip
float shoulderLitterMask = 0.0;
if ( alpineEdgeBand > 0.001 ) {
  float litterBand = smoothstep( 0.10, 0.36, dirtScore ) * ( 1.0 - smoothstep( 0.46, 0.78, dirtScore ) );
  float litterClump = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 4.6 ) + alpineMacro.rg * 2.2 );
  float litterNeedle = alpineValueNoise( alpineRotateNeg53( vAlpineWorldPos.xz * 15.2 ) + vec2( 3.3, -4.7 ) );
  float litterPattern = smoothstep( 0.24, 0.78, litterClump * 0.58 + litterNeedle * 0.42 + edgeBreakup * 0.24 );
  shoulderLitterMask = clamp( litterBand * ( 0.42 + 0.58 * litterPattern ) * ( 1.0 - wRock * 0.85 ), 0.0, 1.0 );
}

// v36 Soft procedural soil wetness in shaded, low-lying & rooty trail sections (gated to wet-eligible trail pixels)
float wetTrailZone = clamp( wDirt + alpineEdgeBand * 0.70, 0.0, 1.0 );
float alpineWetMask = 0.0;
if ( wetTrailZone > 0.001 && wetSlopeMask > 0.001 ) {
  vec3 wetSunDir = normalize( uAlpineSunDir );
  float wetSunShade = 1.0 - smoothstep( 0.06, 0.56, dot( alpineWN, wetSunDir ) );
  float wetNoiseA = alpineValueNoise( vAlpineWorldPos.xz * 0.075 + vec2( 7.3, -4.1 ) );
  float wetNoiseB = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 0.21 ) + vec2( -3.8, 9.2 ) );
  float wetPatch = smoothstep( 0.56, 0.84, wetNoiseA * 0.58 + wetNoiseB * 0.42 );
  float wetLowBias = clamp( 0.10 + coolHollow * 0.52 + wetSunShade * 0.42 + alpineEdgeBand * 0.28 + alpineCenterRut * 0.24, 0.0, 1.0 );
  alpineWetMask = clamp( wetPatch * wetLowBias * wetTrailZone * wetSlopeMask, 0.0, 1.0 );
}

// Crisp streaked/rutted noise mask breaks Ultra wet specular into natural damp pockets rather than a solid sheet
float ultraPuddleNoise = 0.0;
if ( uUltraMode > 0.5 && alpineWetMask > 0.36 ) {
  float pStreak = alpineValueNoise( vec2( vAlpineWorldPos.x * 0.95, vAlpineWorldPos.z * 0.32 ) + alpineMacro.rg * 2.4 );
  float pPocket = alpineValueNoise( alpineRotate37( vAlpineWorldPos.xz * 2.15 ) + vec2( -5.1, 3.7 ) );
  ultraPuddleNoise = smoothstep( 0.42, 0.76, pStreak * 0.56 + pPocket * 0.44 );
}

vec3 alpineAlbedo = dirtEnhanced * wDirt + grassSample * wGrass + rockSample * wRock;
alpineAlbedo = mix( alpineAlbedo, rootVeinCol, rootVeinMask * 0.48 );

// Macro color/value breakup so ZERO tiling grid is ever visible at 100m vista distance
float macroTone = mix( 0.86, 1.12, alpineMacro.r );
vec3 macroHue = mix( vec3( 0.96, 0.98, 1.01 ), vec3( 1.03, 1.00, 0.95 ), alpineMacro.g );
alpineAlbedo *= macroTone * macroHue;

// Gentle harmony tint from authored vertex color without crushing texture detail
float vTintLum = max( vLum, 0.08 );
vec3 normVCol = clamp( vcSRGB / vTintLum, vec3( 0.74 ), vec3( 1.24 ) );
alpineAlbedo *= mix( vec3( 1.0 ), normVCol, 0.24 );

// Micro-contrast + restrained crevice AO so matte dirt stays natural without plastic highlights
float alpineMicroLum = hDirt * wDirt + hGrass * wGrass + hRock * wRock;
float creviceAO = smoothstep( 0.06, 0.56, alpineMicroLum );
float aoLow = mix( 0.86, 0.84, wDirt );
float aoHigh = mix( 1.02, 1.03, wDirt );
alpineAlbedo *= mix( aoLow, aoHigh, creviceAO );

// Tighter carved contact AO darkening right along the trail-to-grass/pine-needle boundary
float trailEdgeAO = 1.0 - alpineEdgeBand * ( 0.24 + 0.10 * ( 1.0 - hDirt ) );
alpineAlbedo *= trailEdgeAO;

// Darkened damp-loam & pine-needle litter strip right under the carved grass lip
if ( shoulderLitterMask > 0.001 ) {
  float needleVar = alpineValueNoise( vAlpineWorldPos.xz * 19.5 + alpineMacro.rg * 1.7 );
  vec3 dampLoamCol = vec3( 0.115, 0.078, 0.048 );
  vec3 pineNeedleCol = vec3( 0.215, 0.128, 0.064 );
  vec3 litterCol = mix( dampLoamCol, pineNeedleCol, smoothstep( 0.32, 0.76, needleVar ) );
  litterCol *= mix( 0.78, 1.22, clamp( needleVar * 0.55 + alpineMicroLum * 0.45, 0.0, 1.0 ) );
  alpineAlbedo = mix( alpineAlbedo, litterCol, shoulderLitterMask * 0.56 );
}

// Subtle damp-soil albedo darkening on shaded/low-lying wet patches
vec3 wetAlbedoTint = mix( vec3( 1.0 ), vec3( 0.70, 0.67, 0.64 ), alpineWetMask * 0.58 );
alpineAlbedo *= wetAlbedoTint;

// High-frequency detail luminance perturbation reused from alpineNoiseB (0 extra texture fetches)
float detailPerturb = 1.0 + ( ( alpineMicroLum - 0.5 ) * 0.58 + ( alpineNoiseB.b - 0.5 ) * 0.34 ) * uDetailStrength;
alpineAlbedo *= clamp( detailPerturb, 0.78, 1.20 );

// Boost high-frequency rock/scree micro-grit contrast on sloped embankments (alpineWN.y < 0.92)
if ( alpineSideBank > 0.001 && nearFade > 0.001 ) {
  float bankMicroContrast = mix( 0.84, 1.16, alpineBankGrit );
  alpineAlbedo *= clamp( mix( 1.0, bankMicroContrast, alpineSideBank * ( 0.55 + 0.45 * wRock ) * nearFade ), 0.80, 1.18 );
}

diffuseColor.rgb = clamp( alpineAlbedo, vec3( 0.0 ), vec3( 1.0 ) );`
      )
      .replace(
        '#include <color_fragment>',
        `// Vertex color biome blending already applied in #include <map_fragment> to avoid double-darkening.`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Micro-roughness variation:
// - Damp shaded/low-lying/rooty patches drop smoothly to 0.38..0.48 so wet roots & shadows catch sun
// - Compacted flat center wheel ruts drop gently to 0.58..0.72 (subtle damp-loam grazing sheen)
// - Steep dirt berms and loose ochre shoulders stay strictly matte (0.84..0.94, zero berm glare)
// - Granite rock stays in 0.78..0.90
// - Alpine grass stays strictly matte (0.91..0.98) across sunlit tips and shaded hollows
float dirtFlatMask = smoothstep( 0.68, 0.90, abs( alpineWN.y ) );
float dampRutMask = alpineCenterRut * dirtFlatMask;
float rutSmooth = 1.0 - smoothstep( 0.24, 0.44, hDirt );
float dirtRough = mix( 0.88, 0.96, rutSmooth );
float rutTargetRough = mix( 0.78, 0.88, clamp( ( 0.52 - hDirt ) * 2.2 + rutSmooth * 0.45, 0.0, 1.0 ) );
dirtRough = mix( dirtRough, rutTargetRough, dampRutMask * 0.65 );
dirtRough = mix( dirtRough, 0.95, alpineShoulder * 0.65 );
// Dry off-camber loose scree reads as crisp matte grit
dirtRough = mix( dirtRough, max( dirtRough, 0.92 ), alpineOffCamber * 0.45 * ( 1.0 - alpineWetMask * 0.55 ) );
// Carved damp-loam & pine-needle litter strip stays crisp/gritty matte (0.86..0.97) with high micro-contrast
float litterRough = mix( 0.97, 0.86, smoothstep( 0.25, 0.80, hDirt * 0.55 + hGrass * 0.45 ) );
dirtRough = mix( dirtRough, litterRough, shoulderLitterMask * 0.48 * ( 1.0 - alpineWetMask * 0.50 ) );
// Localized damp soil pockets stay softly damp (0.62..0.76) without turning the whole track glossy
float wetTargetRough = mix( 0.62, 0.76, clamp( alpineMacro.b * 0.55 + ( 0.5 - hDirt ) * 0.65, 0.0, 1.0 ) );
dirtRough = mix( dirtRough, min( dirtRough, wetTargetRough ), alpineWetMask * 0.72 );
float rockRough = clamp( 0.86 + ( alpineMacro.b - 0.5 ) * 0.08 + ( 0.5 - alpineMicroLum ) * 0.06, 0.80, 0.92 );
float grassTipMask = smoothstep( 0.34, 0.78, hGrass );
float grassRough = clamp( mix( 0.98, 0.92, grassTipMask * 0.78 ) + forestFactor * 0.02, 0.92, 0.98 );
// v53.2: Keep damp trail pockets strictly matte (floor >= 0.72) to eliminate grazing skybox glare
float dirtMinFloor = mix( mix( 0.88, 0.78, dampRutMask ), 0.72, alpineWetMask );
float ultraWetBlend = 0.0;
if ( uUltraMode > 0.5 && alpineWetMask > 0.48 ) {
  ultraWetBlend = smoothstep( 0.48, 0.84, alpineWetMask ) * ultraPuddleNoise;
  float ultraPuddleRough = mix( 0.72, 0.80, clamp( alpineMacro.b * 0.50 + ( 0.5 - hDirt ) * 0.60, 0.0, 1.0 ) );
  dirtRough = mix( dirtRough, min( dirtRough, ultraPuddleRough ), ultraWetBlend * 0.50 );
  dirtMinFloor = mix( dirtMinFloor, 0.72, ultraWetBlend );
}
float alpineRoughBase = wDirt * dirtRough + wGrass * grassRough + wRock * rockRough;
float alpineRoughVar = ( alpineMacro.b - 0.5 ) * 0.04 + ( 0.5 - alpineMicroLum ) * 0.05 - alpineMicroH * 0.03 * wDirt;
float minRoughFloor = wDirt * dirtMinFloor + wGrass * 0.91 + wRock * 0.78;
roughnessFactor = clamp( alpineRoughBase + alpineRoughVar, minRoughFloor, 0.98 );`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
// Reuse alpineViewDist, nearFade, UVs, and explicit UV derivatives computed in #include <map_fragment>
float nStr = uNormalStrength * ( 0.68 + 0.32 * ( 1.0 - smoothstep( 18.0, 95.0, alpineViewDist ) ) );
float nStrGrass = uNormalStrength * mix( 1.0, 0.88, smoothstep( 18.0, 65.0, alpineViewDist ) );
float nStrRock = nStr * ( 1.0 + alpineSideBank * 0.38 );

vec3 nDirt = alpineWN;
float slopeAtten = smoothstep( 0.35, 0.75, abs( alpineWN.y ) );
float microStrength = ( 0.028 * wDirt + 0.065 * alpineEdgeBand + 0.032 * shoulderLitterMask + 0.032 * alpineOffCamber + 0.026 * alpineSideBank ) * nearFade * slopeAtten;
#if __VERSION__ >= 300
if ( wDirt > 0.002 ) {
  nDirt = alpineSamplePlanarNormalXZ( alpineSampleDualGrad( uDirtNorm, dirtUvNear, dirtNearDx, dirtNearDy, dirtUvMacro, dirtMacroDx, dirtMacroDy, dirtBlendW ).xyz, alpineWN, nStr );
  if ( microStrength > 0.0001 ) {
    float hEps = 0.055;
    float hC = alpineMicroH;
    float hX = alpineTrailMicroHeight( vAlpineWorldPos.xz + vec2( hEps, 0.0 ), alpineMacro );
    float hZ = alpineTrailMicroHeight( vAlpineWorldPos.xz + vec2( 0.0, hEps ), alpineMacro );
    vec3 microBump = clamp( vec3( ( hC - hX ) * microStrength / hEps, 0.0, ( hC - hZ ) * microStrength / hEps ), vec3( -0.30 ), vec3( 0.30 ) );
    nDirt = normalize( nDirt + microBump );
  }
}
#else
nDirt = alpineSamplePlanarNormalXZ( alpineSampleDualGrad( uDirtNorm, dirtUvNear, dirtNearDx, dirtNearDy, dirtUvMacro, dirtMacroDx, dirtMacroDy, dirtBlendW ).xyz, alpineWN, nStr );
if ( microStrength > 0.0001 ) {
  float hEps = 0.055;
  float hC = alpineMicroH;
  float hX = alpineTrailMicroHeight( vAlpineWorldPos.xz + vec2( hEps, 0.0 ), alpineMacro );
  float hZ = alpineTrailMicroHeight( vAlpineWorldPos.xz + vec2( 0.0, hEps ), alpineMacro );
  vec3 microBump = clamp( vec3( ( hC - hX ) * microStrength / hEps, 0.0, ( hC - hZ ) * microStrength / hEps ), vec3( -0.30 ), vec3( 0.30 ) );
  nDirt = normalize( nDirt + microBump );
}
#endif

vec3 nGrass = alpineWN;
#if __VERSION__ >= 300
if ( wGrass > 0.002 ) {
  nGrass = alpineSamplePlanarNormalXZ( alpineSampleDualGrad( uGrassNorm, grassUvNear, grassNearDx, grassNearDy, grassUvMacro, grassMacroDx, grassMacroDy, grassBlendW ).xyz, alpineWN, nStrGrass );
  if ( nearFade > 0.001 ) {
    float gEps = 0.22;
    float gC = alpineValueNoise( vAlpineWorldPos.xz * 0.45 );
    float gX = alpineValueNoise( ( vAlpineWorldPos.xz + vec2( gEps, 0.0 ) ) * 0.45 );
    float gZ = alpineValueNoise( ( vAlpineWorldPos.xz + vec2( 0.0, gEps ) ) * 0.45 );
    vec3 grassMacroBump = clamp( vec3( ( gC - gX ) * 0.14 / gEps, 0.0, ( gC - gZ ) * 0.14 / gEps ), vec3( -0.22 ), vec3( 0.22 ) );
    nGrass = normalize( nGrass + grassMacroBump );
  }
}
#else
nGrass = alpineSamplePlanarNormalXZ( alpineSampleDualGrad( uGrassNorm, grassUvNear, grassNearDx, grassNearDy, grassUvMacro, grassMacroDx, grassMacroDy, grassBlendW ).xyz, alpineWN, nStrGrass );
if ( wGrass > 0.002 && nearFade > 0.001 ) {
  float gEps = 0.22;
  float gC = alpineValueNoise( vAlpineWorldPos.xz * 0.45 );
  float gX = alpineValueNoise( ( vAlpineWorldPos.xz + vec2( gEps, 0.0 ) ) * 0.45 );
  float gZ = alpineValueNoise( ( vAlpineWorldPos.xz + vec2( 0.0, gEps ) ) * 0.45 );
  vec3 grassMacroBump = clamp( vec3( ( gC - gX ) * 0.14 / gEps, 0.0, ( gC - gZ ) * 0.14 / gEps ), vec3( -0.22 ), vec3( 0.22 ) );
  nGrass = normalize( nGrass + grassMacroBump );
}
#endif

vec3 nRock = alpineWN;
#if __VERSION__ >= 300
if ( wRock > 0.002 ) {
  nRock = alpineSampleBiplanarRockNormalGrad( uRockNorm, rockSideUV, rockSideDx, rockSideDy, rockYUV, rockYDx, rockYDy, alpineWN, rockXDom, rockPSide, rockPY, rockInvSum, nStrRock );
}
#else
nRock = alpineSampleBiplanarRockNormalGrad( uRockNorm, rockSideUV, rockSideDx, rockSideDy, rockYUV, rockYDx, rockYDy, alpineWN, rockXDom, rockPSide, rockPY, rockInvSum, nStrRock );
#endif

vec3 alpineWorldNBlend = nDirt * wDirt + nGrass * wGrass + nRock * wRock;
if ( alpineSideBank > 0.001 && nearFade > 0.001 ) {
  float bEps = 0.08;
  float bC = alpineValueNoise( rockSideUV * 12.0 + alpineMacro.rg * 1.3 );
  float bU = alpineValueNoise( ( rockSideUV + vec2( bEps, 0.0 ) ) * 12.0 + alpineMacro.rg * 1.3 );
  float bV = alpineValueNoise( ( rockSideUV + vec2( 0.0, bEps ) ) * 12.0 + alpineMacro.rg * 1.3 );
  float bankBumpStr = 0.12 * alpineSideBank * nearFade;
  vec3 bankBump = clamp( vec3( ( bC - bU ) * bankBumpStr / bEps, ( bC - bV ) * bankBumpStr * 0.65 / bEps, ( bC - bU ) * bankBumpStr * 0.45 / bEps ), vec3( -0.24 ), vec3( 0.24 ) );
  alpineWorldNBlend += bankBump;
}
float nLenSq = dot( alpineWorldNBlend, alpineWorldNBlend );
if ( nLenSq > 1e-6 ) {
  float alpineNormBlendW = mix( 0.82, 0.58, smoothstep( 20.0, 90.0, alpineViewDist ) );
  vec3 worldN = normalize( mix( alpineWN, normalize( alpineWorldNBlend ), alpineNormBlendW ) );
  normal = normalize( ( viewMatrix * vec4( worldN, 0.0 ) ).xyz ) * faceDirection;
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `// v30 Drifting Alpine Cloud Shadows (2-octave smooth value-noise FBM in world XZ, gated when disabled)
if ( uCloudShadowStrength > 0.001 ) {
  vec2 cloudUvA = vAlpineWorldPos.xz * 0.0115 - uCloudWindDir * uCloudTime;
  vec2 cloudUvB = vAlpineWorldPos.xz * 0.023 - uCloudWindDir * uCloudTime * 1.35;
  float cloudNoise = alpineValueNoise( cloudUvA ) * 0.65 + alpineValueNoise( cloudUvB ) * 0.35;
  float cloudMask = smoothstep( 0.42, 0.78, cloudNoise );
  float cloudAtten = mix( 1.0, 1.0 - uCloudShadowStrength, cloudMask );
  vec3 cloudUmbraTint = mix( vec3( 1.0 ), vec3( 0.86, 0.91, 1.0 ), clamp( cloudMask * uCloudShadowStrength * 1.25, 0.0, 1.0 ) );
  outgoingLight *= cloudAtten * cloudUmbraTint;
}
// v22 Subtle warm-neutral alpine forest shade bounce fill (cut ~55% for deeper shadows & contrast)
// Uses live uAlpineSunDir so dusk/dawn presets sync terrain bounce lighting seamlessly.
vec3 alpineSunDir = normalize( uAlpineSunDir );
float alpineSunFacing = dot( alpineWN, alpineSunDir );
float alpineShadeMask = 1.0 - smoothstep( -0.18, 0.40, alpineSunFacing );
float alpineSkyExpose = 0.38 + 0.62 * clamp( alpineWN.y, 0.0, 1.0 );
float alpineBermWeight = 0.36 + 0.64 * wDirt;
float alpineShadowDetail = mix( 0.58, 1.18, creviceAO ) * clamp( 1.0 + alpineMicroH * 0.26 * wDirt, 0.80, 1.20 );
vec3 alpineDirtShade = vec3( 0.145, 0.105, 0.072 );
vec3 alpineGrassShade = vec3( 0.082, 0.104, 0.074 );
vec3 alpineRockShade = vec3( 0.100, 0.104, 0.108 );
vec3 alpineShadeTint = alpineDirtShade * wDirt + alpineGrassShade * wGrass + alpineRockShade * wRock;
vec3 alpineForestFill = diffuseColor.rgb * alpineShadeTint * alpineShadowDetail;
// Albedo- and AO-scaled fill attenuated by 0.45 (~55% cut) so cast tree shadows keep dramatic depth
outgoingLight += alpineForestFill * alpineShadeMask * alpineSkyExpose * alpineBermWeight * 0.45;
// Ultra-tier crisp Fresnel sky/sun glint on genuine damp pockets/ruts (strictly gated behind uUltraMode & direct shadow illumination)
if ( uUltraMode > 0.5 && ultraWetBlend > 0.001 ) {
  vec3 ultraViewVS = normalize( vViewPosition );
  vec3 ultraViewW = normalize( vec3(
    dot( viewMatrix[0].xyz, ultraViewVS ),
    dot( viewMatrix[1].xyz, ultraViewVS ),
    dot( viewMatrix[2].xyz, ultraViewVS )
  ) );
  vec3 ultraWetN = normalize( mix( alpineWN, normalize( alpineWorldNBlend ), 0.65 ) );
  // v53.2: Zero grazing sky Fresnel addition; WGSL-safe pow bases
  float ultraNDotV = max( dot( ultraWetN, ultraViewW ), 0.0 );
  float ultraFresnel = pow( max( 1.0 - ultraNDotV, 0.0001 ), 5.0 );
  vec3 ultraHalf = normalize( alpineSunDir + ultraViewW );
  float ultraNDotH = max( dot( ultraWetN, ultraHalf ), 0.0 );
  float ultraDirectLit = smoothstep( 0.04, 0.28, dot( reflectedLight.directDiffuse, vec3( 0.3333 ) ) );
  float ultraSunGlint = pow( max( ultraNDotH, 0.0001 ), 96.0 ) * smoothstep( -0.05, 0.25, alpineSunFacing ) * ultraDirectLit;
  float ultraWetStrength = ultraWetBlend * alpineSkyExpose;
  outgoingLight += ( vec3( 1.0, 0.87, 0.72 ) * ultraSunGlint * 0.06 ) * ultraWetStrength;
}
#include <opaque_fragment>`
      );
  };

  function dispose() {
    Object.values(textures).forEach((tex) => {
      if (tex && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    });
    if (material && typeof material.dispose === 'function') {
      material.dispose();
    }
  }

  return { material, textures, dispose, setUltraMode, setQuality };
}
