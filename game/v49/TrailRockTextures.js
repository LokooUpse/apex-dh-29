/**
 * TrailRockTextures.js
 * 100% offline procedural PBR texture generator for alpine trail rocks & dust.
 * Uses pure Canvas2D + tileable Float32Array noise / Voronoi / Sobel normal math.
 * Zero external URLs, zero fetch calls.
 *
 * Export contract:
 *   export function createTrailRockPBRSet(THREE, options = {})
 *   -> {
 *        granite:   { map, normalMap, roughnessMap },
 *        slate:     { map, normalMap, roughnessMap },
 *        quartzite: { map, normalMap, roughnessMap },
 *        dustTex,
 *        dispose()
 *      }
 */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Deterministic 32-bit integer PRNG (mulberry32).
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fast 2D periodic integer hash -> [0, 1).
 */
function hash2(ix, iy, period, seed) {
  let x = ((ix % period) + period) % period;
  let y = ((iy % period) + period) % period;
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Secondary independent 2D periodic integer hash -> [0, 1).
 */
function hash2b(ix, iy, period, seed) {
  let x = ((ix % period) + period) % period;
  let y = ((iy % period) + period) % period;
  let h = Math.imul(x, 2246822519) ^ Math.imul(y, 3266489917) ^ Math.imul((seed + 1013904223) | 0, 668265263);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/**
 * Tileable 2D value noise in [0, 1] with quintic interpolation.
 */
function vnoise2(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

/**
 * Tileable fBm (multi-octave value noise) in [0, 1].
 */
function fbm2(u, v, basePeriod, octaves, seed, lacunarity = 2, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  let s = seed;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise2(u, v, period, s);
    norm += amp;
    period *= lacunarity;
    amp *= gain;
    s = (s + 7919) | 0;
  }
  return sum / norm;
}

/**
 * Tileable ridged multifractal noise in [0, 1] (sharp ridges & crack crests).
 */
function ridged2(u, v, basePeriod, octaves, seed, lacunarity = 2, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  let s = seed;
  for (let i = 0; i < octaves; i++) {
    const n = vnoise2(u, v, period, s);
    const r = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * r * r;
    norm += amp;
    period *= lacunarity;
    amp *= gain;
    s = (s + 6271) | 0;
  }
  return sum / norm;
}

/**
 * Tileable Voronoi cellular distance helper returning packed F1, F2, cellId.
 * Uses output object to avoid per-pixel allocations.
 */
function voronoi2(u, v, cells, seed, out) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  let d1 = 999.0;
  let d2 = 999.0;
  let cid = 0.0;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const px = ox + hash2(cx, cy, cells, seed) * 0.86 + 0.07;
      const py = oy + hash2b(cx, cy, cells, seed) * 0.86 + 0.07;
      const dx = px - fx;
      const dy = py - fy;
      const d = dx * dx + dy * dy;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        cid = hash2(cx, cy, cells, seed + 31337);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }

  out.f1 = Math.sqrt(d1);
  out.f2 = Math.sqrt(d2);
  out.edge = out.f2 - out.f1;
  out.id = cid;
}

/**
 * Helper to create a 2D canvas and context.
 */
function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

/**
 * Configure and wrap a CanvasTexture with Three.js PBR defaults.
 */
function makeTexture(THREE, canvas, isColor, repeat = true) {
  const tex = new THREE.CanvasTexture(canvas);
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (isColor) {
    if (THREE.SRGBColorSpace !== undefined) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
  } else if (THREE.NoColorSpace !== undefined) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generate a seamless 3x3 Sobel normal map canvas from a Float32Array height field.
 */
function buildSobelNormalCanvas(heightField, size, strength) {
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const s = size;

  for (let y = 0; y < s; y++) {
    const ym = (y - 1 + s) % s;
    const yp = (y + 1) % s;
    const rowM = ym * s;
    const row0 = y * s;
    const rowP = yp * s;

    for (let x = 0; x < s; x++) {
      const xm = (x - 1 + s) % s;
      const xp = (x + 1) % s;

      const tl = heightField[rowM + xm];
      const tc = heightField[rowM + x];
      const tr = heightField[rowM + xp];
      const ml = heightField[row0 + xm];
      const mr = heightField[row0 + xp];
      const bl = heightField[rowP + xm];
      const bc = heightField[rowP + x];
      const br = heightField[rowP + xp];

      // 3x3 Sobel gradients (periodic wraparound)
      const dx = (tr + 2.0 * mr + br - (tl + 2.0 * ml + bl)) * strength;
      const dy = (bl + 2.0 * bc + br - (tl + 2.0 * tc + tr)) * strength;

      // Tangent-space normal (+Y up for OpenGL/Three.js)
      let nx = -dx;
      let ny = dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (row0 + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * 1. GRANITE
 * Multi-scale speckled salt-and-pepper alpine granite with sharp white quartz
 * mineral veins, chiseled micro-fractures, pale dry alpine dust settled in
 * crevices, subtle orange/pale-green alpine crustose lichen flecks, and varied
 * roughness (0.55 on fresh chipped quartz crystals to 0.96 in dusty crevices).
 */
function generateGranite(THREE, size, seed) {
  const { canvas: albedoCanvas, ctx: albedoCtx } = makeCanvas(size, size);
  const { canvas: roughCanvas, ctx: roughCtx } = makeCanvas(size, size);
  const albedoImg = albedoCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const aData = albedoImg.data;
  const rData = roughImg.data;
  const height = new Float32Array(size * size);

  const cellLarge = { f1: 0, f2: 0, edge: 0, id: 0 };
  const cellMed = { f1: 0, f2: 0, edge: 0, id: 0 };
  const cellFine = { f1: 0, f2: 0, edge: 0, id: 0 };
  const invSize = 1.0 / size;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;

      // Macro form & domain warp for organic mineral veins / fractures
      const macro = fbm2(u, v, 4, 4, seed + 11);
      const warpX = (fbm2(u + 0.13, v + 0.37, 6, 3, seed + 29) - 0.5) * 0.085;
      const warpY = (fbm2(u + 0.61, v + 0.17, 6, 3, seed + 47) - 0.5) * 0.085;

      // Salt-and-pepper multi-scale crystal speckles
      const grainCoarse = vnoise2(u, v, 64, seed + 101);
      const grainMed = vnoise2(u, v, 128, seed + 131);
      const grainFine = vnoise2(u, v, 256, seed + 163);
      const crystalSpeck = grainCoarse * 0.42 + grainMed * 0.36 + grainFine * 0.22;

      // Biotite (black mica) dark flecks & quartz/feldspar bright grains
      const biotiteMask = smoothstep(0.32, 0.14, crystalSpeck) * smoothstep(0.28, 0.72, grainMed);
      const quartzGrain = smoothstep(0.68, 0.9, crystalSpeck);
      const feldsparWarm = smoothstep(0.54, 0.78, grainCoarse) * (1.0 - biotiteMask * 0.7);

      // Chiseled crystalline fracture facets
      voronoi2(u + warpX * 0.45, v + warpY * 0.45, 7, seed + 211, cellLarge);
      voronoi2(u + warpX * 0.3, v + warpY * 0.3, 18, seed + 257, cellMed);
      voronoi2(u, v, 36, seed + 293, cellFine);

      const bigCrack = smoothstep(0.055, 0.008, cellLarge.edge);
      const medCrack = smoothstep(0.048, 0.006, cellMed.edge) * 0.68;
      const microCrack = smoothstep(0.04, 0.005, cellFine.edge) * 0.35;
      const fracture = clamp01(Math.max(bigCrack, medCrack * 0.95, microCrack));

      // Sharp white quartz mineral veins
      const veinFieldA = ridged2(u + warpX * 1.15, v + warpY * 1.15, 4, 4, seed + 401);
      const veinFieldB = ridged2(u * 1.0 + warpY * 0.9, v * 1.0 - warpX * 0.9, 6, 3, seed + 433);
      const veinMask = clamp01(
        smoothstep(0.84, 0.955, veinFieldA) * 0.95 +
          smoothstep(0.88, 0.97, veinFieldB) * 0.55
      );

      // Alpine crustose lichen flecks (subtle orange + pale green patches)
      const lichenPatch = fbm2(u, v, 10, 3, seed + 607);
      const lichenEdge = fbm2(u + 0.31, v + 0.73, 28, 2, seed + 641);
      const lichenRaw = smoothstep(0.64, 0.77, lichenPatch) * smoothstep(0.46, 0.7, lichenEdge);
      const orangeLichen = lichenRaw * smoothstep(0.54, 0.76, vnoise2(u, v, 12, seed + 677)) * (1.0 - fracture * 0.8);
      const greenLichen = lichenRaw * smoothstep(0.46, 0.22, vnoise2(u, v, 12, seed + 677)) * (1.0 - fracture * 0.8);

      // Pale dry alpine dust settled in crevices and low basins
      const lowPocket = smoothstep(0.52, 0.22, macro);
      const dustMask = clamp01(fracture * 0.78 + lowPocket * 0.28 * smoothstep(0.35, 0.7, grainCoarse)) * (1.0 - veinMask * 0.6);

      // Height field (chiseled granite facets + veins + micro grit - fractures)
      const h =
        macro * 0.28 +
        cellLarge.id * 0.14 +
        cellMed.id * 0.08 +
        quartzGrain * 0.09 +
        veinMask * 0.11 +
        (grainFine - 0.5) * 0.08 -
        bigCrack * 0.34 -
        medCrack * 0.18 -
        microCrack * 0.08;
      height[row + x] = h;

      // Base alpine granite salt-and-pepper albedo
      let r = lerp(112, 168, macro * 0.55 + crystalSpeck * 0.45);
      let g = lerp(114, 166, macro * 0.55 + crystalSpeck * 0.45);
      let b = lerp(118, 164, macro * 0.55 + crystalSpeck * 0.45);

      // Warm feldspar tint
      r = lerp(r, r + 14, feldsparWarm * 0.35);
      g = lerp(g, g + 8, feldsparWarm * 0.3);
      b = lerp(b, b - 2, feldsparWarm * 0.25);

      // Dark biotite mica flecks
      r = lerp(r, 38, biotiteMask * 0.82);
      g = lerp(g, 40, biotiteMask * 0.82);
      b = lerp(b, 44, biotiteMask * 0.82);

      // Bright crystalline quartz grains
      r = lerp(r, 224, quartzGrain * 0.62);
      g = lerp(g, 222, quartzGrain * 0.62);
      b = lerp(b, 218, quartzGrain * 0.62);

      // Sharp white quartz veins
      r = lerp(r, 238, veinMask * 0.88);
      g = lerp(g, 235, veinMask * 0.88);
      b = lerp(b, 228, veinMask * 0.88);

      // Deep fracture shadow before dust fills
      const crackShade = fracture * (1.0 - dustMask * 0.42);
      r = lerp(r, 42, crackShade * 0.65);
      g = lerp(g, 41, crackShade * 0.65);
      b = lerp(b, 40, crackShade * 0.65);

      // Pale dry alpine dust in crevices
      r = lerp(r, 178, dustMask * 0.62);
      g = lerp(g, 166, dustMask * 0.62);
      b = lerp(b, 148, dustMask * 0.62);

      // Subtle orange (Xanthoria-like) & pale-green (Rhizocarpon-like) crustose lichen
      r = lerp(r, 198, orangeLichen * 0.72);
      g = lerp(g, 128, orangeLichen * 0.72);
      b = lerp(b, 44, orangeLichen * 0.72);

      r = lerp(r, 138, greenLichen * 0.64);
      g = lerp(g, 152, greenLichen * 0.64);
      b = lerp(b, 92, greenLichen * 0.64);

      const idx = (row + x) * 4;
      aData[idx] = clamp(Math.round(r), 0, 255);
      aData[idx + 1] = clamp(Math.round(g), 0, 255);
      aData[idx + 2] = clamp(Math.round(b), 0, 255);
      aData[idx + 3] = 255;

      // Roughness: 0.55 on fresh chipped quartz crystals up to 0.96 in dusty crevices
      let rough = 0.74 + (1.0 - crystalSpeck) * 0.08 - quartzGrain * 0.14 - veinMask * 0.19;
      rough = lerp(rough, 0.96, smoothstep(0.18, 0.72, dustMask));
      rough = lerp(rough, 0.89, (orangeLichen + greenLichen) * 0.65);
      rough = lerp(rough, 0.55, smoothstep(0.55, 0.95, veinMask + quartzGrain * 0.45) * 0.82);
      rough = clamp(rough, 0.55, 0.96);

      const rv = Math.round(rough * 255);
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = buildSobelNormalCanvas(height, size, 4.4);

  return {
    map: makeTexture(THREE, albedoCanvas, true, true),
    normalMap: makeTexture(THREE, normalCanvas, false, true),
    roughnessMap: makeTexture(THREE, roughCanvas, false, true),
  };
}

/**
 * 2. SLATE
 * Layered dark charcoal-blue fractured alpine slate with parallel bedding
 * cleavage lines, iron-oxide rust streaks along fissures, damp dark edges,
 * sharp Sobel normalMap and roughnessMap.
 */
function generateSlate(THREE, size, seed) {
  const { canvas: albedoCanvas, ctx: albedoCtx } = makeCanvas(size, size);
  const { canvas: roughCanvas, ctx: roughCtx } = makeCanvas(size, size);
  const albedoImg = albedoCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const aData = albedoImg.data;
  const rData = roughImg.data;
  const height = new Float32Array(size * size);

  const cellPlate = { f1: 0, f2: 0, edge: 0, id: 0 };
  const invSize = 1.0 / size;
  const TWO_PI = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;

      // Subtle warp keeping bedding cleavage predominantly horizontal & parallel
      const warpV = (fbm2(u, v, 4, 3, seed + 1009) - 0.5) * 0.045;
      const warpU = (fbm2(u + 0.41, v + 0.23, 6, 2, seed + 1031) - 0.5) * 0.03;
      const vw = v + warpV;

      // Parallel bedding cleavage strata (strictly periodic integer harmonics)
      const strataA = Math.sin(vw * TWO_PI * 10 + fbm2(u, v, 6, 2, seed + 1061) * 1.4);
      const strataB = Math.sin(vw * TWO_PI * 26 + vnoise2(u, v, 16, seed + 1091) * 1.1);
      const strataC = Math.sin(vw * TWO_PI * 52 + vnoise2(u, v, 32, seed + 1117) * 0.9);
      const cleavage = smoothstep(0.68, 0.98, Math.abs(strataA)) * 0.65 +
        smoothstep(0.76, 0.99, Math.abs(strataB)) * 0.45 +
        smoothstep(0.82, 1.0, Math.abs(strataC)) * 0.22;

      // Terrace step height of overlapping slate sheets
      const layerBand = Math.floor(((vw % 1) + 1) % 1 * 10.0) / 10.0;
      const layerTone = hash2(0, Math.floor(((vw % 1) + 1) % 1 * 10.0), 10, seed + 1151);

      // Transverse fractures snapping across bedding planes
      voronoi2(u + warpU, v * 2.0 + warpV, 9, seed + 1201, cellPlate);
      const crossCrack = smoothstep(0.055, 0.008, cellPlate.edge);
      const fineNoise = fbm2(u, v, 32, 3, seed + 1237);
      const microGrain = vnoise2(u, v, 192, seed + 1277);

      // Fissure mask combining cleavage grooves and cross-fractures
      const fissure = clamp01(Math.max(crossCrack, cleavage * 0.65));

      // Iron-oxide rust streaks bleeding along fissures
      const rustNoise = fbm2(u, v, 8, 4, seed + 1303);
      const rustStreak = clamp01(
        fissure * smoothstep(0.36, 0.72, rustNoise) * 1.15 +
          smoothstep(0.66, 0.85, rustNoise) * smoothstep(0.25, 0.75, Math.abs(strataA)) * 0.35
      );

      // Damp dark edges near deep fractures and overlapping lips
      const dampMask = clamp01(
        smoothstep(0.02, 0.12, cellPlate.edge) * smoothstep(0.2, 0.03, cellPlate.edge) * 0.85 +
          crossCrack * 0.65 +
          smoothstep(0.55, 0.85, fbm2(u + 0.17, v + 0.63, 6, 3, seed + 1361)) * 0.25
      );

      // Height field: stepped layered cleavage + plate jitter - deep fissures
      const h =
        layerTone * 0.22 +
        Math.sin(vw * TWO_PI * 10) * 0.09 +
        Math.sin(vw * TWO_PI * 26) * 0.045 +
        (cellPlate.id - 0.5) * 0.14 +
        (fineNoise - 0.5) * 0.07 +
        (microGrain - 0.5) * 0.03 -
        cleavage * 0.18 -
        crossCrack * 0.36 +
        layerBand * 0.02;
      height[row + x] = h;

      // Dark charcoal-blue alpine slate base
      const toneMix = layerTone * 0.45 + fineNoise * 0.35 + microGrain * 0.2;
      let r = lerp(42, 72, toneMix);
      let g = lerp(48, 82, toneMix);
      let b = lerp(60, 98, toneMix);

      // Pale silvery-blue sheen on flat cleavage faces
      const flatSheen = smoothstep(0.45, 0.85, layerTone) * (1.0 - fissure * 0.85);
      r = lerp(r, r + 14, flatSheen * 0.35);
      g = lerp(g, g + 16, flatSheen * 0.35);
      b = lerp(b, b + 20, flatSheen * 0.38);

      // Iron-oxide rust streaks along fissures
      r = lerp(r, 134, rustStreak * 0.62);
      g = lerp(g, 74, rustStreak * 0.62);
      b = lerp(b, 42, rustStreak * 0.62);

      // Damp dark edges along snapped borders & deep crevices
      r = lerp(r, 24, dampMask * 0.56);
      g = lerp(g, 28, dampMask * 0.56);
      b = lerp(b, 35, dampMask * 0.56);

      const idx = (row + x) * 4;
      aData[idx] = clamp(Math.round(r), 0, 255);
      aData[idx + 1] = clamp(Math.round(g), 0, 255);
      aData[idx + 2] = clamp(Math.round(b), 0, 255);
      aData[idx + 3] = 255;

      // Roughness: smoother satin cleavage planes (0.48-0.66), damp edges slightly glossier, rust matte (0.90)
      let rough = 0.62 + (1.0 - flatSheen) * 0.14 + (microGrain - 0.5) * 0.08;
      rough = lerp(rough, 0.44, dampMask * 0.52);
      rough = lerp(rough, 0.91, rustStreak * 0.78);
      rough = lerp(rough, 0.88, crossCrack * 0.45);
      rough = clamp(rough, 0.42, 0.94);

      const rv = Math.round(rough * 255);
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = buildSobelNormalCanvas(height, size, 5.1);

  return {
    map: makeTexture(THREE, albedoCanvas, true, true),
    normalMap: makeTexture(THREE, normalCanvas, false, true),
    roughnessMap: makeTexture(THREE, roughCanvas, false, true),
  };
}

/**
 * 3. QUARTZITE
 * Warm buff-ochre/grey alpine scree stone with chipped mineral edges,
 * dried mud crust speckles, Sobel normalMap and roughnessMap.
 */
function generateQuartzite(THREE, size, seed) {
  const { canvas: albedoCanvas, ctx: albedoCtx } = makeCanvas(size, size);
  const { canvas: roughCanvas, ctx: roughCtx } = makeCanvas(size, size);
  const albedoImg = albedoCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const aData = albedoImg.data;
  const rData = roughImg.data;
  const height = new Float32Array(size * size);

  const cellChip = { f1: 0, f2: 0, edge: 0, id: 0 };
  const cellFine = { f1: 0, f2: 0, edge: 0, id: 0 };
  const invSize = 1.0 / size;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;

      const macro = fbm2(u, v, 4, 4, seed + 2003);
      const warpX = (fbm2(u + 0.27, v + 0.19, 5, 3, seed + 2029) - 0.5) * 0.06;
      const warpY = (fbm2(u + 0.53, v + 0.71, 5, 3, seed + 2063) - 0.5) * 0.06;

      // Angular interlocking quartzite scree facets
      voronoi2(u + warpX, v + warpY, 8, seed + 2111, cellChip);
      voronoi2(u + warpX * 0.4, v + warpY * 0.4, 22, seed + 2143, cellFine);

      const chipCrack = smoothstep(0.052, 0.007, cellChip.edge);
      const chipBevel = smoothstep(0.025, 0.095, cellChip.edge) * smoothstep(0.16, 0.05, cellChip.edge);
      const subCrack = smoothstep(0.038, 0.006, cellFine.edge) * 0.45;

      // Fine sugary quartzite sand grain
      const sugarGrain = vnoise2(u, v, 160, seed + 2207) * 0.6 + vnoise2(u, v, 256, seed + 2239) * 0.4;

      // Chipped mineral edge highlights (fresh buff/cream fracture lips)
      const chippedEdge = clamp01(chipBevel * (0.7 + 0.3 * sugarGrain));

      // Ochre banding streaks
      const ochreBand = fbm2(u + warpX * 1.2, v * 1.5 + warpY, 6, 3, seed + 2287);

      // Dried mud crust speckles & dusty scree pockets
      const mudNoise = fbm2(u + 0.11, v + 0.89, 14, 3, seed + 2333);
      const mudSpeck = vnoise2(u, v, 96, seed + 2371);
      const mudCrust = clamp01(
        smoothstep(0.56, 0.78, mudNoise) * smoothstep(0.42, 0.75, mudSpeck) * 0.9 +
          chipCrack * 0.55
      );

      // Height field
      const h =
        macro * 0.24 +
        cellChip.id * 0.18 +
        cellFine.id * 0.09 +
        chippedEdge * 0.11 +
        (sugarGrain - 0.5) * 0.07 +
        mudCrust * 0.05 -
        chipCrack * 0.32 -
        subCrack * 0.12;
      height[row + x] = h;

      // Warm buff-ochre / cool scree-grey base
      const warmMix = smoothstep(0.32, 0.72, ochreBand);
      let r = lerp(136, 178, warmMix) + (macro - 0.5) * 26;
      let g = lerp(128, 152, warmMix) + (macro - 0.5) * 22;
      let b = lerp(118, 118, warmMix) + (macro - 0.5) * 18;

      // Fine crystalline sparkle variation
      r += (sugarGrain - 0.5) * 22;
      g += (sugarGrain - 0.5) * 20;
      b += (sugarGrain - 0.5) * 16;

      // Chipped mineral edge highlights
      r = lerp(r, 212, chippedEdge * 0.52);
      g = lerp(g, 198, chippedEdge * 0.52);
      b = lerp(b, 172, chippedEdge * 0.52);

      // Deep fracture shadow
      r = lerp(r, 64, chipCrack * 0.58);
      g = lerp(g, 56, chipCrack * 0.58);
      b = lerp(b, 46, chipCrack * 0.58);

      // Dried mud crust speckles (warm earth-brown)
      r = lerp(r, 120, mudCrust * 0.62);
      g = lerp(g, 98, mudCrust * 0.62);
      b = lerp(b, 74, mudCrust * 0.62);

      const idx = (row + x) * 4;
      aData[idx] = clamp(Math.round(r), 0, 255);
      aData[idx + 1] = clamp(Math.round(g), 0, 255);
      aData[idx + 2] = clamp(Math.round(b), 0, 255);
      aData[idx + 3] = 255;

      // Roughness: fresh chipped mineral edges slightly smoother (0.58), dried mud matte (0.95)
      let rough = 0.72 + (1.0 - sugarGrain) * 0.1;
      rough = lerp(rough, 0.58, chippedEdge * 0.72);
      rough = lerp(rough, 0.95, mudCrust * 0.85);
      rough = clamp(rough, 0.54, 0.96);

      const rv = Math.round(rough * 255);
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  const normalCanvas = buildSobelNormalCanvas(height, size, 4.2);

  return {
    map: makeTexture(THREE, albedoCanvas, true, true),
    normalMap: makeTexture(THREE, normalCanvas, false, true),
    roughnessMap: makeTexture(THREE, roughCanvas, false, true),
  };
}

/**
 * 4. DUST SPRITE TEXTURE (128x128)
 * Soft multi-lobe wispy radial alpine dust cloud sprite with zero hard edges
 * and guaranteed smooth falloff to alpha 0 at the border.
 */
function generateDustTexture(THREE, seed) {
  const size = 128;
  const { canvas, ctx } = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const rng = mulberry32(seed + 9001);

  // Build several soft overlapping wispy lobes strictly inside the border
  const lobeCount = 7;
  const lobes = [];
  for (let i = 0; i < lobeCount; i++) {
    const angle = (i / lobeCount) * Math.PI * 2 + (rng() - 0.5) * 0.55;
    const dist = i === 0 ? 0.04 : 0.1 + rng() * 0.16;
    lobes.push({
      cx: 0.5 + Math.cos(angle) * dist,
      cy: 0.5 + Math.sin(angle) * dist,
      rad: i === 0 ? 0.34 : 0.18 + rng() * 0.14,
      weight: i === 0 ? 0.55 : 0.25 + rng() * 0.22,
    });
  }

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size;
    const dy0 = ny - 0.5;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;
      const dx0 = nx - 0.5;

      // Radial distance from center normalized to [0, 1] at edge
      const distCenter = Math.sqrt(dx0 * dx0 + dy0 * dy0) * 2.0;

      // Sum overlapping soft Gaussian-like lobes
      let lobeSum = 0.0;
      for (let i = 0; i < lobeCount; i++) {
        const l = lobes[i];
        const ldx = nx - l.cx;
        const ldy = ny - l.cy;
        const lr = Math.sqrt(ldx * ldx + ldy * ldy) / l.rad;
        if (lr < 1.0) {
          const w = 1.0 - lr;
          lobeSum += w * w * (3.0 - 2.0 * w) * l.weight;
        }
      }

      // Soft wispy internal turbulence
      const wisp = fbm2(nx, ny, 6, 3, seed + 9103);
      const density = lobeSum * (0.62 + 0.65 * wisp);

      // Guaranteed zero hard edges: smooth cubic envelope hitting 0 before r = 0.96
      const borderFade = smoothstep(0.96, 0.32, distCenter);
      const alpha = clamp01(density * borderFade * 1.15);

      // Warm pale alpine mineral dust color
      const shade = 0.86 + 0.14 * wisp;
      const idx = (y * size + x) * 4;
      d[idx] = clamp(Math.round(218 * shade), 0, 255);
      d[idx + 1] = clamp(Math.round(206 * shade), 0, 255);
      d[idx + 2] = clamp(Math.round(186 * shade), 0, 255);
      d[idx + 3] = distCenter >= 0.96 ? 0 : Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return makeTexture(THREE, canvas, true, false);
}

/**
 * Create the complete alpine trail rock PBR texture set and dust sprite texture.
 *
 * @param {object} THREE - Three.js namespace
 * @param {object} [options]
 * @param {number} [options.textureSize=1024] - Square pixel resolution for rock PBR maps
 * @param {number} [options.seed=29049] - Deterministic PRNG seed
 */
export function createTrailRockPBRSet(THREE, options = {}) {
  const textureSize = Math.max(64, Math.floor(options.textureSize || 1024));
  const seed = options.seed !== undefined ? options.seed | 0 : 29049;

  const granite = generateGranite(THREE, textureSize, seed);
  const slate = generateSlate(THREE, textureSize, seed + 10007);
  const quartzite = generateQuartzite(THREE, textureSize, seed + 20011);
  const dustTex = generateDustTexture(THREE, seed + 30013);

  const allTextures = [
    granite.map,
    granite.normalMap,
    granite.roughnessMap,
    slate.map,
    slate.normalMap,
    slate.roughnessMap,
    quartzite.map,
    quartzite.normalMap,
    quartzite.roughnessMap,
    dustTex,
  ];

  let disposed = false;

  return {
    granite,
    slate,
    quartzite,
    dustTex,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (let i = 0; i < allTextures.length; i++) {
        const t = allTextures[i];
        if (t && typeof t.dispose === 'function') {
          t.dispose();
        }
      }
    },
  };
}
