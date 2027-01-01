/**
 * TrailBranchTextures.js
 * 100% offline, deterministic procedural PBR texture generator for weathered
 * alpine spruce/pine deadwood branches, snapped fibrous heartwood ends,
 * dry pine needle twig sprays, and bark-dust cloud sprites.
 *
 * Pure Canvas2D — zero external URLs or network fetches.
 *
 * Export contract:
 *   export function createTrailBranchPBRSet(THREE, options = {})
 * Returns:
 *   {
 *     bark: { map, normalMap, roughnessMap },
 *     heartwood: { map, normalMap, roughnessMap },
 *     needleTex,
 *     dustTex,
 *     dispose()
 *   }
 */

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Fast Tileable 2D Noise Helpers
// ---------------------------------------------------------------------------
function hash2(ix, iy, px, py, seed) {
  let x = ((ix % px) + px) % px;
  let y = ((iy % py) + py) % py;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoiseTileable(u, v, px, py, seed) {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const a = hash2(ix, iy, px, py, seed);
  const b = hash2(ix + 1, iy, px, py, seed);
  const c = hash2(ix, iy + 1, px, py, seed);
  const d = hash2(ix + 1, iy + 1, px, py, seed);

  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}

function fbmTileable(u, v, basePx, basePy, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoiseTileable(u, v, px, py, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function ridgedFbmTileable(u, v, basePx, basePy, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoiseTileable(u, v, px, py, seed + i * 131);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

// Tileable cellular Voronoi edge metric for flaky bark plate cracks
function voronoiBarkPlate(u, v, cellsX, cellsY, jitter, seed) {
  const gx = u * cellsX;
  const gy = v * cellsY;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);

  let d1 = 1e9;
  let d2 = 1e9;
  let bestCellHash = 0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const jx = (hash2(cx, cy, cellsX, cellsY, seed) - 0.5) * jitter;
      const jy = (hash2(cx, cy, cellsX, cellsY, seed + 53) - 0.5) * jitter;
      const px = cx + 0.5 + jx;
      const py = cy + 0.5 + jy;
      const dx = (px - gx) * 1.18; // slightly narrower plates horizontally
      const dy = (py - gy) * 0.52; // elongated vertically along branch
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestCellHash = hash2(cx, cy, cellsX, cellsY, seed + 211);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { edge: d2 - d1, cellId: bestCellHash, d1 };
}

// ---------------------------------------------------------------------------
// Canvas & Texture Creation Helpers
// ---------------------------------------------------------------------------
function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function configureTexture(THREE, canvas, { isColor = false, anisotropy = 4 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isColor) {
    if ('SRGBColorSpace' in THREE) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if ('sRGBEncoding' in THREE) {
      tex.encoding = THREE.sRGBEncoding;
    }
  } else if ('NoColorSpace' in THREE) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a seamlessly tileable OpenGL tangent-space normal map from a
 * normalized Float32Array heightfield using a 3x3 Sobel kernel.
 */
function buildSobelNormalCanvas(heightField, width, height, strength) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const out = img.data;

  const wm1 = width - 1;
  const hm1 = height - 1;

  for (let y = 0; y < height; y++) {
    const y0 = y === 0 ? hm1 : y - 1;
    const y2 = y === hm1 ? 0 : y + 1;
    const row0 = y0 * width;
    const row1 = y * width;
    const row2 = y2 * width;

    for (let x = 0; x < width; x++) {
      const x0 = x === 0 ? wm1 : x - 1;
      const x2 = x === wm1 ? 0 : x + 1;

      const tl = heightField[row0 + x0];
      const tc = heightField[row0 + x];
      const tr = heightField[row0 + x2];
      const ml = heightField[row1 + x0];
      const mr = heightField[row1 + x2];
      const bl = heightField[row2 + x0];
      const bc = heightField[row2 + x];
      const br = heightField[row2 + x2];

      const dx = (tr + 2.0 * mr + br - (tl + 2.0 * ml + bl)) * strength;
      const dy = (bl + 2.0 * bc + br - (tl + 2.0 * tc + tr)) * strength;

      let nx = -dx;
      let ny = dy; // OpenGL tangent space (+Y up)
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const i = (row1 + x) * 4;
      out[i] = clampByte((nx * 0.5 + 0.5) * 255.0);
      out[i + 1] = clampByte((ny * 0.5 + 0.5) * 255.0);
      out[i + 2] = clampByte((nz * 0.5 + 0.5) * 255.0);
      out[i + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function buildRoughnessCanvas(roughField, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const out = img.data;
  const total = width * height;

  for (let p = 0; p < total; p++) {
    const val = clampByte(roughField[p] * 255.0);
    const i = p * 4;
    out[i] = val;
    out[i + 1] = val;
    out[i + 2] = val;
    out[i + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// 1. Weathered Alpine Spruce/Pine Deadwood Bark PBR Generator
// ---------------------------------------------------------------------------
function generateBarkPBR(size, seed) {
  const albedoCanvas = makeCanvas(size, size);
  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  const invSize = 1.0 / size;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      // Domain warp so furrows meander organically down the branch length
      const warpU = (fbmTileable(u, v, 4, 3, 4, seed + 11) - 0.5) * 0.085;
      const warpV = (fbmTileable(u, v, 4, 4, 3, seed + 29) - 0.5) * 0.045;
      const wu = (u + warpU + 1.0) % 1.0;
      const wv = (v + warpV + 1.0) % 1.0;

      // Deep longitudinal furrows (high frequency across circumference, low along length)
      const furrowMacro = ridgedFbmTileable(wu, wv, 14, 4, 4, seed + 71);
      const furrowMid = ridgedFbmTileable(wu, wv, 28, 7, 3, seed + 109);
      const furrowFine = fbmTileable(wu, wv, 64, 16, 3, seed + 149);

      // Flaky peeling spruce/pine bark plates (Voronoi cellular cracks)
      const plateA = voronoiBarkPlate(wu, wv, 10, 6, 0.78, seed + 223);
      const plateB = voronoiBarkPlate(wu, wv, 22, 12, 0.72, seed + 307);

      const crackA = smoothstep(0.0, 0.095, plateA.edge);
      const crackB = smoothstep(0.0, 0.065, plateB.edge);
      const flakeMask = crackA * (0.65 + 0.35 * crackB);

      // Subtle peeling lift toward one side of each plate
      const peelTilt = (fbmTileable(u, v, 18, 10, 2, seed + 389) - 0.35) * 0.14;
      const flakeHeight = flakeMask * (0.58 + 0.28 * plateA.cellId + peelTilt);

      // Fine vertical bark fiber grain & horizontal lenticel flecks
      const fiberMicro = valueNoiseTileable(wu, wv, 128, 24, seed + 443);
      const lenticelNoise = valueNoiseTileable(u, v, 16, 72, seed + 503);
      const lenticel = smoothstep(0.86, 0.96, lenticelNoise) * smoothstep(0.35, 0.7, flakeMask);

      // Combine into rich multi-scale heightfield
      const furrowHeight = 1.0 - (furrowMacro * 0.62 + furrowMid * 0.28 + (1.0 - furrowFine) * 0.10);
      let h = furrowHeight * 0.44 + flakeHeight * 0.44 + fiberMicro * 0.10 + lenticel * 0.05;

      // Dark damp deep cracks where both furrows and plate seams meet
      const deepCrack = smoothstep(0.36, 0.06, crackA * 0.72 + furrowHeight * 0.38);
      h -= deepCrack * 0.26;

      // Alpine silver-green lichen spots (clinging to raised weathered plates)
      const lichenPatch = fbmTileable(u, v, 8, 8, 4, seed + 613);
      const lichenDetail = fbmTileable(u, v, 36, 36, 3, seed + 677);
      const lichenMaskRaw = smoothstep(0.61, 0.75, lichenPatch * 0.72 + lichenDetail * 0.36);
      const lichenMask = lichenMaskRaw * smoothstep(0.28, 0.62, flakeMask) * (1.0 - deepCrack * 0.9);
      const lichenRim = smoothstep(0.15, 0.55, lichenMask) * (1.0 - smoothstep(0.65, 0.98, lichenMask));

      h += lichenMask * 0.055 + lichenRim * 0.015;
      heightField[idx] = clamp(h, 0, 1);

      // --- Albedo Synthesis ---
      // Base weathered grey-brown deadwood bark
      const hueVar = fbmTileable(u, v, 6, 5, 3, seed + 733);
      const weatherGrey = smoothstep(0.42, 0.78, fbmTileable(u, v, 10, 6, 3, seed + 787) + flakeMask * 0.25);

      // Warm deadwood umber-brown
      let r = lerp(58, 98, hueVar);
      let g = lerp(44, 72, hueVar);
      let b = lerp(33, 52, hueVar);

      // Mix peeling flaky silver-grey-brown outer scales
      const scaleTint = 0.8 + plateA.cellId * 0.42;
      const gr = 108 * scaleTint;
      const gg = 99 * scaleTint;
      const gb = 89 * scaleTint;
      r = lerp(r, gr, weatherGrey * 0.56 * flakeMask);
      g = lerp(g, gg, weatherGrey * 0.56 * flakeMask);
      b = lerp(b, gb, weatherGrey * 0.56 * flakeMask);

      // Subtle reddish-cinnamon inner bark peeking along flake edges
      const innerBarkEdge = smoothstep(0.06, 0.16, plateA.edge) * (1.0 - smoothstep(0.16, 0.28, plateA.edge));
      r = lerp(r, 118, innerBarkEdge * 0.42);
      g = lerp(g, 74, innerBarkEdge * 0.34);
      b = lerp(b, 46, innerBarkEdge * 0.28);

      // Bright dusty highlight along raised scale ridges
      const ridgeBoost = smoothstep(0.55, 0.92, flakeHeight) * (0.5 + 0.5 * fiberMicro);
      r += ridgeBoost * 24;
      g += ridgeBoost * 21;
      b += ridgeBoost * 17;

      // Fiber micro-contrast
      const fMod = (fiberMicro - 0.5) * 20;
      r += fMod;
      g += fMod * 0.92;
      b += fMod * 0.84;

      // Lenticel specks
      if (lenticel > 0.01) {
        r = lerp(r, 128, lenticel * 0.45);
        g = lerp(g, 114, lenticel * 0.42);
        b = lerp(b, 95, lenticel * 0.38);
      }

      // Dark damp cracks / deep furrow occlusion
      const ao = clamp(0.32 + flakeMask * 0.36 + furrowHeight * 0.38 - deepCrack * 0.34, 0.14, 1.08);
      r *= ao;
      g *= ao;
      b *= ao;

      // Extra dark damp cool-umber in deepest fissures
      r = lerp(r, 20, deepCrack * 0.72);
      g = lerp(g, 17, deepCrack * 0.72);
      b = lerp(b, 15, deepCrack * 0.70);

      // Silver-green alpine lichen coloration
      if (lichenMask > 0.01) {
        const lBright = 0.85 + lichenDetail * 0.32;
        const lr = 132 * lBright;
        const lg = 148 * lBright;
        const lb = 122 * lBright;
        r = lerp(r, lr, lichenMask * 0.82);
        g = lerp(g, lg, lichenMask * 0.82);
        b = lerp(b, lb, lichenMask * 0.82);
        // Darker sage rim for crispy lichen edges
        r = lerp(r, 76, lichenRim * 0.35);
        g = lerp(g, 90, lichenRim * 0.35);
        b = lerp(b, 70, lichenRim * 0.35);
      }

      const o = idx * 4;
      data[o] = clampByte(r);
      data[o + 1] = clampByte(g);
      data[o + 2] = clampByte(b);
      data[o + 3] = 255;

      // --- Roughness strictly in [0.78, 0.97] ---
      let rough = 0.88;
      rough += flakeMask * 0.05; // flaky dry bark is very matte
      rough -= deepCrack * 0.08; // slightly damp deep cracks
      rough += lichenMask * 0.07; // powdery alpine lichen
      rough += (fiberMicro - 0.5) * 0.05;
      roughField[idx] = clamp(rough, 0.78, 0.97);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Add subtle peeling flake highlight strokes & crisp splintery bark slivers
  const rng = createRng(seed + 997);
  const sliverCount = Math.floor(size * 0.28);
  ctx.lineCap = 'round';
  for (let i = 0; i < sliverCount; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const len = 10 + rng() * 38 * (size / 1024);
    const tilt = (rng() - 0.5) * 3.5 * (size / 1024);
    const dark = rng() < 0.58;
    ctx.strokeStyle = dark
      ? `rgba(22, 16, 12, ${(0.22 + rng() * 0.28).toFixed(3)})`
      : `rgba(154, 142, 124, ${(0.12 + rng() * 0.16).toFixed(3)})`;
    ctx.lineWidth = (0.8 + rng() * 1.4) * (size / 1024);

    // Tile-wrap vertically so seam stays invisible
    for (const dy of [-size, 0, size]) {
      if (sy + dy < -len || sy + dy > size + len) continue;
      ctx.beginPath();
      ctx.moveTo(sx, sy + dy);
      ctx.lineTo(sx + tilt, sy + dy + len);
      ctx.stroke();
    }
  }

  const normalCanvas = buildSobelNormalCanvas(heightField, size, size, 4.6);
  const roughCanvas = buildRoughnessCanvas(roughField, size, size);

  return { albedoCanvas, normalCanvas, roughCanvas };
}

// ---------------------------------------------------------------------------
// 2. Freshly Snapped Pale Cream-Amber Fibrous Heartwood PBR Generator
// ---------------------------------------------------------------------------
function generateHeartwoodPBR(size, seed) {
  const albedoCanvas = makeCanvas(size, size);
  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  const invSize = 1.0 / size;
  const twoPi = Math.PI * 2.0;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const idx = y * size + x;

      // Gentle wood-grain warp along split surface
      const grainWarp = (fbmTileable(u, v, 4, 3, 4, seed + 17) - 0.5) * 0.14;
      const fineWarp = (fbmTileable(u, v, 14, 5, 3, seed + 41) - 0.5) * 0.025;

      // Growth ring streaks (tileable periodic wave with organic distortion)
      const ringCoord = (u + grainWarp + fineWarp) * twoPi * 7.0;
      const ringWave = Math.sin(ringCoord) * 0.5 + 0.5;
      const ringBand = smoothstep(0.28, 0.82, ringWave);
      const latewoodThin = Math.pow(ringBand, 3.2); // crisp amber latewood streaks

      // Secondary radial ring variation (subtle split-angle illusion)
      const macroVar = fbmTileable(u, v, 5, 4, 3, seed + 83);

      // Torn longitudinal pine wood fibers (sharp ridges + splinter pull-outs)
      const fiberLong = ridgedFbmTileable(u + fineWarp * 0.5, v, 72, 6, 3, seed + 127);
      const fiberUltra = valueNoiseTileable(u, v, 160, 12, seed + 173);
      const splinterTear = ridgedFbmTileable(u, v, 24, 5, 4, seed + 229);

      // Occasional torn fiber gouge cavities
      const gouge = smoothstep(0.72, 0.92, fbmTileable(u, v, 22, 7, 3, seed + 281));

      // Cross-fiber ray flecks typical of snapped pine
      const rayNoise = valueNoiseTileable(u, v, 28, 96, seed + 347);
      const rayFleck = smoothstep(0.84, 0.96, rayNoise);

      // Composite crisp heightfield for Sobel normal map
      let h =
        fiberLong * 0.42 +
        splinterTear * 0.28 +
        fiberUltra * 0.18 +
        (1.0 - latewoodThin) * 0.12 -
        gouge * 0.26 +
        rayFleck * 0.04;
      heightField[idx] = clamp(h, 0, 1);

      // --- Albedo Synthesis: pale cream-amber fibrous pine heartwood ---
      // Earlywood: bright pale cream-straw so fracture pops against dark bark
      let r = lerp(234, 214, macroVar);
      let g = lerp(206, 178, macroVar);
      let b = lerp(156, 126, macroVar);

      // Latewood growth ring streaks: warm golden-amber honey brown
      r = lerp(r, 174, latewoodThin * 0.68);
      g = lerp(g, 118, latewoodThin * 0.72);
      b = lerp(b, 64, latewoodThin * 0.76);

      // Torn bright fibrous ridges catch light
      const brightFiber = smoothstep(0.55, 0.95, fiberLong) * (0.45 + 0.55 * fiberUltra);
      r += brightFiber * 24;
      g += brightFiber * 21;
      b += brightFiber * 16;

      // Dark crevices between pulled-apart splinter fibers
      const tearDark = (1.0 - splinterTear) * 0.26 + gouge * 0.34;
      r *= 1.0 - tearDark;
      g *= 1.0 - tearDark * 1.06;
      b *= 1.0 - tearDark * 1.12;

      // Subtle ray flecks
      if (rayFleck > 0.01) {
        r = lerp(r, 240, rayFleck * 0.28);
        g = lerp(g, 218, rayFleck * 0.26);
        b = lerp(b, 174, rayFleck * 0.22);
      }

      const o = idx * 4;
      data[o] = clampByte(r);
      data[o + 1] = clampByte(g);
      data[o + 2] = clampByte(b);
      data[o + 3] = 255;

      // --- Roughness: smooth-ish resinous latewood vs. fuzzy torn fibers ---
      let rough = 0.79;
      rough -= latewoodThin * 0.08;
      rough += gouge * 0.12;
      rough += (fiberLong - 0.5) * 0.09;
      roughField[idx] = clamp(rough, 0.66, 0.94);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Overlay crisp torn wood fiber streaks for close-up snap-end realism
  const rng = createRng(seed + 1301);
  const streakCount = Math.floor(size * 0.36);
  ctx.lineCap = 'round';
  for (let i = 0; i < streakCount; i++) {
    const sx = rng() * size;
    const sy = rng() * size;
    const len = 18 + rng() * 90 * (size / 1024);
    const drift = (rng() - 0.5) * 4.0 * (size / 1024);
    const isLight = rng() < 0.52;
    ctx.strokeStyle = isLight
      ? `rgba(250, 232, 194, ${(0.14 + rng() * 0.20).toFixed(3)})`
      : `rgba(124, 74, 34, ${(0.14 + rng() * 0.22).toFixed(3)})`;
    ctx.lineWidth = (0.7 + rng() * 1.5) * (size / 1024);

    for (const dy of [-size, 0, size]) {
      if (sy + dy < -len || sy + dy > size + len) continue;
      ctx.beginPath();
      ctx.moveTo(sx, sy + dy);
      ctx.lineTo(sx + drift, sy + dy + len);
      ctx.stroke();
    }
  }

  const normalCanvas = buildSobelNormalCanvas(heightField, size, size, 4.2);
  const roughCanvas = buildRoughnessCanvas(roughField, size, size);

  return { albedoCanvas, normalCanvas, roughCanvas };
}

// ---------------------------------------------------------------------------
// 3. Crisp 512x512 Alpha-Cutout Alpine Pine Needle Twig Spray
// ---------------------------------------------------------------------------
function generateNeedleSprayCanvas(seed) {
  const size = 512;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const rng = createRng(seed + 2411);

  // Palette of dry rust-amber, warm tan, straw-ochre, and faded olive alpine needles
  const needlePalette = [
    [146, 74, 34],  // dry rust-amber
    [164, 92, 42],  // sunlit rust-copper
    [176, 130, 74], // warm dry tan
    [152, 114, 62], // weathered ochre-tan
    [104, 106, 66], // faded alpine olive
    [88, 92, 58],   // muted sage-olive
    [126, 86, 44],  // deadwood sienna
  ];

  // Helper to draw a single crisp tapered pine needle with subtle central rib
  function drawNeedle(x0, y0, angle, length, thickness, colorRgb) {
    const bend = (rng() - 0.5) * 0.22 * length;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const nx = -sin;
    const ny = cos;

    const x1 = x0 + cos * length * 0.5 + nx * bend;
    const y1 = y0 + sin * length * 0.5 + ny * bend;
    const x2 = x0 + cos * length + nx * bend * 0.45;
    const y2 = y0 + sin * length + ny * bend * 0.45;

    // Darker base shadow near twig attachment, slightly warmer/brighter tip
    const r = colorRgb[0];
    const g = colorRgb[1];
    const b = colorRgb[2];
    const grad = ctx.createLinearGradient(x0, y0, x2, y2);
    grad.addColorStop(0.0, `rgb(${clampByte(r * 0.62)}, ${clampByte(g * 0.60)}, ${clampByte(b * 0.58)})`);
    grad.addColorStop(0.45, `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`);
    grad.addColorStop(1.0, `rgb(${clampByte(r * 1.12)}, ${clampByte(g * 1.06)}, ${clampByte(b * 0.96)})`);

    // Filled tapered polygon for razor-sharp alphaTest cutoff (no soft blurred halo)
    const halfBase = thickness * 0.58;
    const halfMid = thickness * 0.42;

    ctx.beginPath();
    ctx.moveTo(x0 + nx * halfBase, y0 + ny * halfBase);
    ctx.quadraticCurveTo(x1 + nx * halfMid, y1 + ny * halfMid, x2, y2);
    ctx.quadraticCurveTo(x1 - nx * halfMid, y1 - ny * halfMid, x0 - nx * halfBase, y0 - ny * halfBase);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Fine centerline highlight for crisp needle structure
    ctx.beginPath();
    ctx.moveTo(x0 + cos * length * 0.08, y0 + sin * length * 0.08);
    ctx.quadraticCurveTo(x1, y1, x2 - cos * length * 0.06, y2 - sin * length * 0.06);
    ctx.strokeStyle = `rgba(${clampByte(r + 48)}, ${clampByte(g + 42)}, ${clampByte(b + 30)}, 0.42)`;
    ctx.lineWidth = Math.max(0.8, thickness * 0.18);
    ctx.stroke();
  }

  // Build points along the fine central stem (from bottom-center upward)
  function sampleTwigPoints(startX, startY, endX, endY, segments, wobble) {
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const sway = Math.sin(t * Math.PI) * wobble * (rng() < 0.5 ? 1 : -1) * 0.25 +
        Math.sin(t * Math.PI * 2.0 + 0.6) * wobble * 0.4;
      pts.push({
        x: lerp(startX, endX, t) + sway,
        y: lerp(startY, endY, t),
        t,
      });
    }
    return pts;
  }

  function strokeTwigStem(pts, baseWidth, tipWidth) {
    ctx.lineCap = 'round';
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const w = lerp(baseWidth, tipWidth, (p0.t + p1.t) * 0.5);
      // Dark woody stem edge
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.strokeStyle = '#3b281c';
      ctx.lineWidth = w + 1.6;
      ctx.stroke();
      // Weathered bark core
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.strokeStyle = '#6c4d35';
      ctx.lineWidth = w;
      ctx.stroke();
      // Subtle highlight edge
      ctx.beginPath();
      ctx.moveTo(p0.x - w * 0.18, p0.y);
      ctx.lineTo(p1.x - w * 0.18, p1.y);
      ctx.strokeStyle = 'rgba(156, 126, 94, 0.48)';
      ctx.lineWidth = Math.max(0.9, w * 0.28);
      ctx.stroke();
    }
  }

  const mainStem = sampleTwigPoints(256, 476, 256, 66, 14, 14);
  const leftFork = sampleTwigPoints(254, 318, 126, 178, 8, 9);
  const rightFork = sampleTwigPoints(258, 286, 390, 152, 8, 9);
  const upperLeftFork = sampleTwigPoints(254, 206, 174, 108, 6, 6);
  const upperRightFork = sampleTwigPoints(258, 190, 344, 102, 6, 6);

  function populateNeedlesOnStem(pts, count, minLen, maxLen, minThick, maxThick, tStart = 0.08) {
    for (let i = 0; i < count; i++) {
      const u = tStart + (1.0 - tStart) * (i / Math.max(1, count - 1));
      const fIdx = u * (pts.length - 1);
      const idx0 = Math.min(pts.length - 2, Math.floor(fIdx));
      const localT = fIdx - idx0;
      const p0 = pts[idx0];
      const p1 = pts[idx0 + 1];
      const bx = lerp(p0.x, p1.x, localT);
      const by = lerp(p0.y, p1.y, localT);

      const dirX = p1.x - p0.x;
      const dirY = p1.y - p0.y;
      const stemAngle = Math.atan2(dirY, dirX);

      // Pair of radiating needles on alternating sides
      const side = i % 2 === 0 ? -1 : 1;
      const splay = (0.48 + rng() * 0.68) * side;
      const taper = lerp(1.0, 0.58, Math.pow(u, 1.4));
      const length = lerp(minLen, maxLen, rng()) * taper;
      const thickness = lerp(minThick, maxThick, rng());
      const palette = needlePalette[Math.floor(rng() * needlePalette.length)];
      const jitter = (rng() - 0.5) * 18;
      const rgb = [
        clampByte(palette[0] + jitter),
        clampByte(palette[1] + jitter * 0.85),
        clampByte(palette[2] + jitter * 0.65),
      ];
      drawNeedle(bx, by, stemAngle + splay, length, thickness, rgb);

      // Extra tufted inner needle for dense realistic pine fascicle look
      if (rng() < 0.42) {
        const splay2 = splay + side * (rng() - 0.5) * 0.28;
        const p2 = needlePalette[Math.floor(rng() * needlePalette.length)];
        drawNeedle(bx, by, stemAngle + splay2, length * (0.72 + rng() * 0.22), thickness * 0.9, p2);
      }
    }
  }

  // First pass: back needles behind the twig stem
  populateNeedlesOnStem(leftFork, 22, 46, 86, 3.0, 4.8, 0.14);
  populateNeedlesOnStem(rightFork, 22, 46, 86, 3.0, 4.8, 0.14);
  populateNeedlesOnStem(upperLeftFork, 16, 38, 72, 2.8, 4.4, 0.14);
  populateNeedlesOnStem(upperRightFork, 16, 38, 72, 2.8, 4.4, 0.14);
  populateNeedlesOnStem(mainStem, 42, 54, 108, 3.2, 5.2, 0.08);

  // Woody central twig stem and side forks
  strokeTwigStem(leftFork, 5.2, 1.8);
  strokeTwigStem(rightFork, 5.2, 1.8);
  strokeTwigStem(upperLeftFork, 3.8, 1.4);
  strokeTwigStem(upperRightFork, 3.8, 1.4);
  strokeTwigStem(mainStem, 8.6, 2.0);

  // Second pass: crisp foreground needles emerging over the stem
  populateNeedlesOnStem(mainStem, 26, 44, 88, 3.0, 4.6, 0.12);
  populateNeedlesOnStem(leftFork, 10, 36, 68, 2.8, 4.2, 0.20);
  populateNeedlesOnStem(rightFork, 10, 36, 68, 2.8, 4.2, 0.20);

  // Tip needle crown fan at the apex of the main stem
  const apex = mainStem[mainStem.length - 1];
  for (let i = -3; i <= 3; i++) {
    const pal = needlePalette[Math.floor(rng() * needlePalette.length)];
    drawNeedle(apex.x, apex.y + 4, -Math.PI * 0.5 + i * 0.28 + (rng() - 0.5) * 0.1, 42 + rng() * 24, 3.2, pal);
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// 4. Soft Wispy 128x128 Warm-Brown Bark-Dust Cloud Sprite
// ---------------------------------------------------------------------------
function generateDustSpriteCanvas(seed) {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const half = size * 0.5;
  const invSize = 1.0 / size;

  for (let y = 0; y < size; y++) {
    const dy = (y + 0.5 - half) / half;
    const v = y * invSize;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const u = x * invSize;

      const dist = Math.sqrt(dx * dx + dy * dy);
      // Smooth radial falloff guaranteed to reach exact alpha 0 before edge
      const radial = Math.pow(clamp(1.0 - dist, 0.0, 1.0), 1.85);
      if (radial <= 0.001) {
        continue;
      }

      // Wispy organic bark-dust puff turbulence
      const puffA = fbmTileable(u, v, 3, 3, 4, seed + 3109);
      const puffB = fbmTileable(u, v, 6, 6, 3, seed + 3167);
      const wisp = smoothstep(0.24, 0.86, puffA * 0.68 + puffB * 0.32);

      // Secondary soft cloud core so center feels dense yet airy
      const core = Math.pow(clamp(1.0 - dist * 1.18, 0.0, 1.0), 2.4);
      const alpha = clamp((radial * wisp * 0.92 + core * 0.36) * 0.88, 0.0, 1.0);

      // Warm-brown pulverized alpine bark dust palette
      const shade = puffB * 0.45 + core * 0.35;
      const r = lerp(116, 174, shade);
      const g = lerp(88, 138, shade);
      const b = lerp(64, 102, shade);

      const i = (y * size + x) * 4;
      data[i] = clampByte(r);
      data[i + 1] = clampByte(g);
      data[i + 2] = clampByte(b);
      data[i + 3] = clampByte(alpha * 255.0);
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
export function createTrailBranchPBRSet(THREE, options = {}) {
  const textureSize = Math.max(64, options.textureSize || 1024);
  const seed = options.seed ?? 29117;
  const anisotropy = options.anisotropy ?? 4;

  const barkCanvases = generateBarkPBR(textureSize, seed);
  const bark = {
    map: configureTexture(THREE, barkCanvases.albedoCanvas, { isColor: true, anisotropy }),
    normalMap: configureTexture(THREE, barkCanvases.normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: configureTexture(THREE, barkCanvases.roughCanvas, { isColor: false, anisotropy }),
  };

  const heartwoodCanvases = generateHeartwoodPBR(textureSize, seed + 4099);
  const heartwood = {
    map: configureTexture(THREE, heartwoodCanvases.albedoCanvas, { isColor: true, anisotropy }),
    normalMap: configureTexture(THREE, heartwoodCanvases.normalCanvas, { isColor: false, anisotropy }),
    roughnessMap: configureTexture(THREE, heartwoodCanvases.roughCanvas, { isColor: false, anisotropy }),
  };

  const needleCanvas = generateNeedleSprayCanvas(seed + 8191);
  const needleTex = configureTexture(THREE, needleCanvas, { isColor: true, anisotropy });

  const dustCanvas = generateDustSpriteCanvas(seed + 12289);
  const dustTex = configureTexture(THREE, dustCanvas, { isColor: true, anisotropy: 1 });

  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    bark.map.dispose();
    bark.normalMap.dispose();
    bark.roughnessMap.dispose();
    heartwood.map.dispose();
    heartwood.normalMap.dispose();
    heartwood.roughnessMap.dispose();
    needleTex.dispose();
    dustTex.dispose();
  }

  return {
    bark,
    heartwood,
    needleTex,
    dustTex,
    dispose,
  };
}
