/**
 * TrailSkidTextures.js
 * 100% offline, standalone Three.js procedural PBR texture generator for
 * hyper-detailed downhill MTB tire skid marks & brake ruts carved into wet
 * alpine forest loam (Maxxis Minion DHR II / Assegai knobby tread profile).
 *
 * Shared export contract:
 *   export function createTrailSkidTextures(THREE, options = {})
 *   Returns: { colorMap, normalMap, roughnessMap, dispose }
 */

const DEFAULT_SIZE = 1024;
const DEFAULT_SEED = 0x517cc1b7;
const DEFAULT_ANISOTROPY = 8;
const DEFAULT_NORMAL_STRENGTH = 4.2;
const LUG_PERIODS_V = 12; // Exact integer periods along V for seamless tiling

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic PRNG (Mulberry32). */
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

/** 2D integer hash wrapped strictly along Y by periodY for seamless V tiling. */
function hash2WrapY(ix, iy, periodY, seedSalt) {
  let y = iy % periodY;
  if (y < 0) y += periodY;
  let h =
    Math.imul(ix + seedSalt, 374761393) +
    Math.imul(y, 668265263) +
    Math.imul(seedSalt, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) * 2.3283064365386963e-10; // / 2^32
}

/** Smooth 2D value noise, periodic along V (v in [0, 1) wraps with periodY). */
function valueNoiseWrapY(u, v, periodX, periodY, seedSalt) {
  const fx = u * periodX;
  const fy = v * periodY;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = hash2WrapY(ix, iy, periodY, seedSalt);
  const n10 = hash2WrapY(ix + 1, iy, periodY, seedSalt);
  const n01 = hash2WrapY(ix, iy + 1, periodY, seedSalt);
  const n11 = hash2WrapY(ix + 1, iy + 1, periodY, seedSalt);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Multi-octave FBM noise guaranteed seamless along V. */
function fbmWrapY(u, v, basePx, basePy, octaves, seedSalt) {
  let sum = 0;
  let norm = 0;
  let amp = 0.5;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoiseWrapY(u, v, px, py, seedSalt + i * 97);
    norm += amp;
    px <<= 1;
    py <<= 1;
    amp *= 0.5;
  }
  return sum / norm;
}

/** Signed rounded-box mask (returns 0..1 soft edge inside box centered at 0,0). */
function roundedBoxMask(dx, dy, hx, hy, radius, feather) {
  const qx = Math.abs(dx) - (hx - radius);
  const qy = Math.abs(dy) - (hy - radius);
  const mx = qx > 0 ? qx : 0;
  const my = qy > 0 ? qy : 0;
  const outside = Math.sqrt(mx * mx + my * my);
  const inside = Math.min(Math.max(qx, qy), 0);
  const d = outside + inside - radius;
  return 1 - smoothstep(-feather, feather, d);
}

/**
 * Evaluates a Maxxis Minion DHR II / Assegai-inspired DH knobby tread imprint
 * at normalized UV (u in [0,1], v in [0,1)) over LUG_PERIODS_V exact periods.
 *
 * Returns { lugDepth, lugEdge, shearLip } in [0..1].
 */
function evaluateTireTread(u, v) {
  const symU = Math.abs(u - 0.5); // 0 at center, 0.5 at edge

  // Quick reject outside tire carcass footprint
  if (symU > 0.275) {
    return { lugDepth: 0, lugEdge: 0, shearLip: 0 };
  }

  const p = v * LUG_PERIODS_V;
  const localP = p - Math.floor(p); // [0, 1) within one tread pitch
  const side = u < 0.5 ? -1 : 1;

  let lugDepth = 0;
  let lugEdge = 0;
  let shearLip = 0;

  // --- 1. Center braking paddles (Minion DHR II wide ramped paddles) ---
  // Primary wide center paddle at localP ~ 0.24, slight swept angle + center sipe
  if (symU < 0.14) {
    const sweep1 = symU * 0.65;
    const dy1 = localP - (0.24 + sweep1);
    const paddleMain = roundedBoxMask(u - 0.5, dy1, 0.088, 0.085, 0.014, 0.012);

    // Central horizontal/vertical siping notch that splits rubber block face
    const sipe1 = 1 - roundedBoxMask(u - 0.5, dy1 + 0.008, 0.009, 0.055, 0.003, 0.004);
    const mainDepth = paddleMain * (0.38 + 0.62 * sipe1);

    // Leading sharp braking edge & trailing smeared mud lip behind paddle
    const edge1 = roundedBoxMask(u - 0.5, dy1 - 0.082, 0.09, 0.016, 0.006, 0.01);
    const lip1 = roundedBoxMask(u - 0.5, dy1 + 0.105, 0.094, 0.032, 0.01, 0.02);

    if (mainDepth > lugDepth) lugDepth = mainDepth;
    if (edge1 > lugEdge) lugEdge = edge1;
    if (lip1 > shearLip) shearLip = lip1;

    // Secondary paired narrower center blocks at localP ~ 0.72 (alternating grip)
    const pairCenterU = 0.052;
    const du2 = symU - pairCenterU;
    const dy2 = localP - (0.72 - (symU - 0.02) * 0.5);
    const block2 = roundedBoxMask(du2, dy2, 0.036, 0.092, 0.01, 0.011);

    // Diagonal sipe groove across paired blocks
    const sipe2 = 1 - roundedBoxMask(du2 + dy2 * 0.18, dy2 * 0.9, 0.006, 0.048, 0.002, 0.004);
    const depth2 = block2 * (0.45 + 0.55 * sipe2);

    const edge2 = roundedBoxMask(du2, dy2 - 0.088, 0.038, 0.015, 0.005, 0.01);
    const lip2 = roundedBoxMask(du2, dy2 + 0.11, 0.042, 0.03, 0.008, 0.018);

    if (depth2 > lugDepth) lugDepth = depth2;
    if (edge2 > lugEdge) lugEdge = edge2;
    if (lip2 > shearLip) shearLip = lip2;
  }

  // --- 2. Intermediate transition knobs (Assegai-style offset biting lugs) ---
  if (symU > 0.085 && symU < 0.215) {
    const interPhase = (p + (side < 0 ? 0.42 : 0.92)) % 1;
    const duI = symU - 0.145;
    const dyI = interPhase - 0.5;
    // Slight inward/backward angle for braking traction
    const rx = duI * 0.94 - dyI * 0.04 * side;
    const ry = dyI * 0.96 + duI * 0.95;
    const interLug = roundedBoxMask(rx, ry, 0.028, 0.082, 0.008, 0.011);
    const interLip = roundedBoxMask(rx, ry + 0.098, 0.032, 0.028, 0.008, 0.018);

    if (interLug * 0.92 > lugDepth) lugDepth = interLug * 0.92;
    if (interLip * 0.85 > shearLip) shearLip = interLip * 0.85;
  }

  // --- 3. Outer alternating L-shaped cornering shoulder lugs ---
  if (symU > 0.15 && symU < 0.275) {
    // Stagger left vs right shoulders by half a period
    const shPhase = (p + (side < 0 ? 0.0 : 0.5)) % 1;
    const duS = symU - 0.212;
    const dyS = shPhase - 0.5;

    // L-shape composed of a long outer spine + shorter inward-pointing cornering hook
    const outerSpine = roundedBoxMask(duS - 0.018, dyS, 0.022, 0.145, 0.008, 0.011);
    const innerHook = roundedBoxMask(duS + 0.014, dyS + 0.095, 0.028, 0.048, 0.008, 0.011);
    const lLug = outerSpine > innerHook ? outerSpine : innerHook;

    // Sharp outer rim compression edge on the shoulder knob
    const shEdge = roundedBoxMask(duS - 0.038, dyS, 0.012, 0.148, 0.005, 0.01);
    const shLip = roundedBoxMask(duS - 0.046, dyS + 0.02, 0.018, 0.16, 0.008, 0.022);

    if (lLug * 0.97 > lugDepth) lugDepth = lLug * 0.97;
    if (shEdge * 0.95 > lugEdge) lugEdge = shEdge * 0.95;
    if (shLip * 0.9 > shearLip) shearLip = shLip * 0.9;
  }

  return { lugDepth, lugEdge, shearLip };
}

/**
 * Generates deterministic, vertically seamless alpine gravel pebbles &
 * dark pine-needle flecks scattered along the displaced flanking berms.
 */
function scatterBermDetails(size, seed, colorData, heightField, roughField) {
  const rng = mulberry32(seed ^ 0x9e3779b9);

  // --- Alpine gravel pebbles (#a89c8e range) on displaced berms ---
  const pebbleCount = Math.round(size * 0.52);
  for (let i = 0; i < pebbleCount; i++) {
    const side = rng() < 0.5 ? -1 : 1;
    // Concentrate on flanking berms u in [0.08..0.24] and [0.76..0.92]
    const band = rng() < 0.85 ? 0.085 + rng() * 0.145 : 0.23 + rng() * 0.05;
    const u = side < 0 ? band : 1 - band;
    const v = rng();
    const cx = u * size;
    const cy = v * size;

    const r = (1.6 + rng() * 4.4) * (size / 1024);
    const aspect = 0.65 + rng() * 0.65;
    const angle = rng() * Math.PI * 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    // Light-grey alpine granite/limestone pebble tones (#9a9084 .. #bdb3a6)
    const shade = 0.84 + rng() * 0.3;
    const pR = clamp(Math.round(168 * shade), 0, 255);
    const pG = clamp(Math.round(156 * shade), 0, 255);
    const pB = clamp(Math.round(142 * shade), 0, 255);
    const pHeight = 0.06 + rng() * 0.09;
    const pRough = 0.76 + rng() * 0.14;

    const pad = Math.ceil(r * 1.6);
    for (let dy = -pad; dy <= pad; dy++) {
      let py = Math.floor(cy + dy) % size;
      if (py < 0) py += size;
      for (let dx = -pad; dx <= pad; dx++) {
        const px = Math.floor(cx + dx);
        if (px < 0 || px >= size) continue;

        const rx = (dx * cosA + dy * sinA) / r;
        const ry = (-dx * sinA + dy * cosA) / (r * aspect);
        const d2 = rx * rx + ry * ry;
        if (d2 >= 1) continue;

        const idx = py * size + px;
        const ci = idx * 4;
        if (colorData[ci + 3] < 40) continue; // Respect torn outer alpha mask

        const blend = smoothstep(1.0, 0.25, Math.sqrt(d2));
        // Slight directional highlight on pebble dome
        const dome = Math.sqrt(Math.max(0, 1 - d2));
        const lit = 0.82 + 0.28 * dome;

        colorData[ci] = Math.round(lerp(colorData[ci], pR * lit, blend * 0.92));
        colorData[ci + 1] = Math.round(lerp(colorData[ci + 1], pG * lit, blend * 0.92));
        colorData[ci + 2] = Math.round(lerp(colorData[ci + 2], pB * lit, blend * 0.92));

        heightField[idx] = clamp(heightField[idx] + pHeight * dome * blend, 0, 1);
        roughField[idx] = lerp(roughField[idx], pRough, blend * 0.85);
      }
    }
  }

  // --- Dark pine-needle flecks pushed outward into the berms ---
  const needleCount = Math.round(size * 0.22);
  for (let i = 0; i < needleCount; i++) {
    const side = rng() < 0.5 ? -1 : 1;
    const u = side < 0 ? 0.065 + rng() * 0.165 : 0.77 + rng() * 0.165;
    const v = rng();
    const cx = u * size;
    const cy = v * size;

    const len = (7 + rng() * 14) * (size / 1024);
    const halfThick = (0.7 + rng() * 0.55) * (size / 1024);
    // Bias orientation slightly angled outward along shear direction
    const angle = (side < 0 ? -0.55 : 0.55) + (rng() - 0.5) * 1.4;
    const dxStep = Math.sin(angle);
    const dyStep = Math.cos(angle);

    // Rich dark alpine pine-needle browns (#2c1e14 .. #4a331f)
    const nR = 46 + Math.round(rng() * 28);
    const nG = 30 + Math.round(rng() * 20);
    const nB = 18 + Math.round(rng() * 12);

    const steps = Math.ceil(len * 1.5);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps - 0.5;
      const sx = cx + dxStep * len * t;
      const sy = cy + dyStep * len * t;
      const taper = 1 - Math.abs(t * 2) * 0.55;
      const r = Math.max(0.75, halfThick * taper);

      const ix = Math.round(sx);
      let iy = Math.round(sy) % size;
      if (iy < 0) iy += size;
      if (ix < 0 || ix >= size) continue;

      const minX = Math.max(0, Math.floor(ix - r));
      const maxX = Math.min(size - 1, Math.ceil(ix + r));
      for (let px = minX; px <= maxX; px++) {
        const idx = iy * size + px;
        const ci = idx * 4;
        if (colorData[ci + 3] < 48) continue;

        const w = clamp(1 - Math.abs(px - ix) / (r + 0.35), 0, 1);
        colorData[ci] = Math.round(lerp(colorData[ci], nR, w * 0.85));
        colorData[ci + 1] = Math.round(lerp(colorData[ci + 1], nG, w * 0.85));
        colorData[ci + 2] = Math.round(lerp(colorData[ci + 2], nB, w * 0.85));

        heightField[idx] = clamp(heightField[idx] + 0.028 * w, 0, 1);
        roughField[idx] = lerp(roughField[idx], 0.86, w * 0.65);
      }
    }
  }
}

/**
 * Converts a vertically seamless floating-point heightfield [0..1] into a
 * tangent-space RGB normal map via a 3x3 Sobel filter (wrapped on Y, clamped on X).
 */
function buildSobelNormalData(heightField, size, strength) {
  const out = new Uint8ClampedArray(size * size * 4);
  const s = strength;

  for (let y = 0; y < size; y++) {
    const ym = y === 0 ? size - 1 : y - 1;
    const yp = y === size - 1 ? 0 : y + 1;
    const rowM = ym * size;
    const row0 = y * size;
    const rowP = yp * size;

    for (let x = 0; x < size; x++) {
      const xm = x === 0 ? 0 : x - 1;
      const xp = x === size - 1 ? size - 1 : x + 1;

      const tl = heightField[rowM + xm];
      const tc = heightField[rowM + x];
      const tr = heightField[rowM + xp];
      const ml = heightField[row0 + xm];
      const mr = heightField[row0 + xp];
      const bl = heightField[rowP + xm];
      const bc = heightField[rowP + x];
      const br = heightField[rowP + xp];

      // 3x3 Sobel derivatives
      const dX = tr + 2 * mr + br - (tl + 2 * ml + bl);
      const dY = bl + 2 * bc + br - (tl + 2 * tc + tr);

      let nx = -dX * s;
      let ny = dY * s; // OpenGL tangent-space +Y up
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const ci = (row0 + x) * 4;
      out[ci] = Math.round((nx * 0.5 + 0.5) * 255);
      out[ci + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[ci + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[ci + 3] = 255;
    }
  }

  return out;
}

/**
 * Generates seamless 1024x1024 CanvasTextures for downhill MTB tire skid marks.
 *
 * @param {object} THREE - Three.js namespace.
 * @param {object} [options] - Optional overrides.
 * @param {number} [options.size=1024] - Texture resolution (square).
 * @param {number} [options.seed=0x517cc1b7] - Deterministic PRNG seed.
 * @param {number} [options.anisotropy=8] - Texture anisotropic filtering level.
 * @param {number} [options.normalStrength=3.2] - Sobel normal intensity.
 * @returns {{ colorMap: object|null, normalMap: object|null, roughnessMap: object|null, dispose: Function }}
 */
export function createTrailSkidTextures(THREE, options = {}) {
  if (typeof document === 'undefined' || !THREE) {
    return {
      colorMap: null,
      normalMap: null,
      roughnessMap: null,
      dispose() {},
    };
  }

  const size = options.size || DEFAULT_SIZE;
  const seed = options.seed ?? DEFAULT_SEED;
  const anisotropy = options.anisotropy ?? DEFAULT_ANISOTROPY;
  const normalStrength = options.normalStrength ?? DEFAULT_NORMAL_STRENGTH;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d');
  const cImg = cCtx.createImageData(size, size);
  const cData = cImg.data;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  const saltA = seed & 0xffff;
  const saltB = (seed >>> 8) & 0xffff;
  const saltC = (seed >>> 16) & 0xffff;

  // Main synthesis pass (100% periodic along V)
  for (let y = 0; y < size; y++) {
    const v = y / size;

    // Slight organic lateral wander so the rut feels hand-carved, never ruler-straight
    const edgeWanderL =
      (fbmWrapY(0.11, v, 4, 6, 4, saltA + 13) - 0.5) * 0.055 +
      (valueNoiseWrapY(0.2, v, 8, 24, saltB + 31) - 0.5) * 0.022;
    const edgeWanderR =
      (fbmWrapY(0.89, v, 4, 6, 4, saltA + 29) - 0.5) * 0.055 +
      (valueNoiseWrapY(0.8, v, 8, 24, saltB + 47) - 0.5) * 0.022;

    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const idx = y * size + x;
      const ci = idx * 4;

      // Multi-scale soil, clod, and longitudinal rubber/loam shear noise
      const macroSoil = fbmWrapY(u, v, 10, 12, 4, saltA);
      const microGrain = fbmWrapY(u, v, 48, 48, 3, saltB);
      const highGrit = valueNoiseWrapY(u, v, 160, 160, saltC);
      const shearStreaks = fbmWrapY(u * 2.8, v, 36, 6, 3, saltB + 71);
      const clodNoise = fbmWrapY(u, v, 24, 24, 3, saltC + 101);

      // Slight organic distortion of tire tread UVs
      const treadU = clamp(u + (macroSoil - 0.5) * 0.012, 0, 1);
      const { lugDepth, lugEdge, shearLip } = evaluateTireTread(treadU, v);

      // Profile zones:
      //  - Central compacted trough: u = 0.24 .. 0.76
      //  - Flanking displaced dirt berms: u = 0.08 .. 0.24 and 0.76 .. 0.92
      //  - Torn multi-octave fade: u < 0.06 and u > 0.94
      const distCenter = Math.abs(u - 0.5);

      const troughMask = 1 - smoothstep(0.21, 0.275, distCenter);
      const bermLeft =
        smoothstep(0.065, 0.145, u + edgeWanderL) * (1 - smoothstep(0.195, 0.265, u));
      const bermRight =
        smoothstep(0.065, 0.145, 1 - u - edgeWanderR) * (1 - smoothstep(0.195, 0.265, 1 - u));
      const bermMask = clamp(bermLeft + bermRight, 0, 1);

      // --- Heightfield (floating-point 0..1) ---
      // Central compacted groove: 0.28..0.40
      const baseTroughH =
        0.31 + (macroSoil - 0.5) * 0.055 + (shearStreaks - 0.5) * 0.032 + (highGrit - 0.5) * 0.018;
      // Neutral ground baseline between trough and berm: ~0.50
      const neutralH = 0.48 + (macroSoil - 0.5) * 0.06;
      let h = lerp(neutralH, baseTroughH, troughMask);

      // Lug pockets sunken deep: height 0.05..0.18
      if (lugDepth > 0.001) {
        const pocketTarget = 0.075 + (microGrain - 0.5) * 0.065 + (highGrit - 0.5) * 0.025;
        h = lerp(h, pocketTarget, lugDepth * 0.95);
      }

      // Pushed-up smeared lip directly behind each braking lug
      h += shearLip * (0.095 + clodNoise * 0.05);
      // Crisp compressed rim ridge around shoulder/paddle edges
      h += lugEdge * 0.045;

      // Raised displaced dirt berm lips on both sides: 0.72..0.98
      const bermHeight = 0.74 + clodNoise * 0.18 + microGrain * 0.08 + (highGrit - 0.5) * 0.04;
      h = lerp(h, bermHeight, bermMask * 0.96);

      // Subtle micro-grit across entire dirt bed
      h = clamp(h + (microGrain - 0.5) * 0.028 + (highGrit - 0.5) * 0.016, 0.02, 0.99);
      heightField[idx] = h;

      // --- Albedo (sRGB moist loam trough + lighter dry topsoil berms) ---
      // Deep moist compacted loam: #1a110b (26,17,11) -> #2e1e14 (46,30,20)
      const loamT = clamp(macroSoil * 0.55 + shearStreaks * 0.35 + microGrain * 0.25 - 0.1, 0, 1);
      let tR = lerp(26, 46, loamT);
      let tG = lerp(17, 30, loamT);
      let tB = lerp(11, 20, loamT);

      // Deep pressed lug pockets: darker damp compacted loam with strong crevice AO
      const pocketAO = lugDepth * 0.72;
      tR = lerp(tR, 14, pocketAO);
      tG = lerp(tG, 9, pocketAO);
      tB = lerp(tB, 6, pocketAO);

      // Longitudinal rubber/soil shear striations inside central trough
      const streakHighlight = Math.max(0, shearStreaks - 0.52) * 2.0 * troughMask * (1 - lugDepth * 0.65);
      tR += streakHighlight * 18;
      tG += streakHighlight * 12;
      tB += streakHighlight * 8;

      // Slightly raised/scraped mud lip behind paddles catches a warmer loam tone
      tR += shearLip * 22;
      tG += shearLip * 15;
      tB += shearLip * 9;

      // Lighter pushed-up dry topsoil berms for crisp 3D figure-ground contrast
      const bermT = clamp(clodNoise * 0.65 + microGrain * 0.3 + highGrit * 0.18 - 0.08, 0, 1);
      const bR = lerp(136, 164, bermT);
      const bG = lerp(102, 126, bermT);
      const bB = lerp(72, 94, bermT);

      // Transition mid-soil tone between trough and dry berm
      const midR = lerp(66, 92, macroSoil);
      const midG = lerp(47, 68, macroSoil);
      const midB = lerp(33, 49, macroSoil);

      let outR = lerp(midR, tR, troughMask);
      let outG = lerp(midG, tG, troughMask);
      let outB = lerp(midB, tB, troughMask);

      outR = lerp(outR, bR, bermMask * 0.94);
      outG = lerp(outG, bG, bermMask * 0.94);
      outB = lerp(outB, bB, bermMask * 0.94);

      // Subtle micro-clod darkening & grit contrast
      const gritMod = 0.91 + highGrit * 0.18;
      cData[ci] = clamp(Math.round(outR * gritMod), 0, 255);
      cData[ci + 1] = clamp(Math.round(outG * gritMod), 0, 255);
      cData[ci + 2] = clamp(Math.round(outB * gritMod), 0, 255);

      // --- Physically accurate roughness ---
      // Pressed wet mud lug pockets: 0.44..0.60
      // Compacted central trough: 0.56..0.72
      // Torn flanking dry dirt berms: bone-matte 0.93..0.99
      const innerRimMask = smoothstep(0.20, 0.24, distCenter) * (1 - smoothstep(0.245, 0.29, distCenter));
      const troughRough = 0.38 + microGrain * 0.12 - shearStreaks * 0.06;
      const pocketRough = 0.28 + microGrain * 0.10 + highGrit * 0.04;
      const rimRough = 0.34 + microGrain * 0.10;
      const bermRough = 0.94 + clodNoise * 0.03 + highGrit * 0.02;

      let rough = lerp(0.84 + microGrain * 0.08, troughRough, troughMask);
      rough = lerp(rough, pocketRough, lugDepth * 0.92);
      rough = lerp(rough, rimRough, innerRimMask * 0.85);
      rough = lerp(rough, bermRough, bermMask * 0.96);
      roughField[idx] = clamp(rough, 0.28, 0.99);

      // --- Organic, jagged, torn multi-octave alpha mask along both outer edges ---
      // u < 0.06 and u > 0.94 fade organically to 0 with rough dirt crumbles.
      const edgeNoise =
        (fbmWrapY(u, v, 12, 18, 4, saltC + 211) - 0.5) * 0.11 +
        (valueNoiseWrapY(u, v, 42, 64, saltA + 307) - 0.5) * 0.055;
      const crumbleNoise = valueNoiseWrapY(u, v, 96, 128, saltB + 401);

      const leftDist = u + edgeWanderL + edgeNoise * 0.55;
      const rightDist = 1 - u - edgeWanderR + edgeNoise * 0.55;
      const outerDist = Math.min(leftDist, rightDist);

      let alpha = smoothstep(0.032, 0.105, outerDist);

      // Break up outer feathered fringe into rough torn dirt crumbles
      if (outerDist < 0.12) {
        const crumbleCut = smoothstep(0.28, 0.78, crumbleNoise + (outerDist - 0.05) * 5.0);
        alpha *= crumbleCut;
      }

      // Hard guarantee: outer extreme edges (u < 0.015 or u > 0.985) are always 0
      const hardEdge = Math.min(smoothstep(0.01, 0.045, u), smoothstep(0.01, 0.045, 1 - u));
      alpha *= hardEdge;

      cData[ci + 3] = clamp(Math.round(alpha * 255), 0, 255);
    }
  }

  // Scatter light-grey alpine gravel pebbles & dark pine-needle flecks on berms
  scatterBermDetails(size, seed, cData, heightField, roughField);

  // Write final color image
  cCtx.putImageData(cImg, 0, 0);

  // Convert heightfield via 3x3 Sobel filter into tangent-space normal map
  const normalData = buildSobelNormalData(heightField, size, normalStrength);
  nImg.data.set(normalData);
  nCtx.putImageData(nImg, 0, 0);

  // Write final grayscale roughness map
  for (let i = 0; i < size * size; i++) {
    const g = clamp(Math.round(roughField[i] * 255), 0, 255);
    const ci = i * 4;
    rData[ci] = g;
    rData[ci + 1] = g;
    rData[ci + 2] = g;
    rData[ci + 3] = 255;
  }
  rCtx.putImageData(rImg, 0, 0);

  // Build Three.js CanvasTextures with exact color spaces and wrapping
  const colorMap = new THREE.CanvasTexture(colorCanvas);
  const normalMap = new THREE.CanvasTexture(normalCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);

  if (THREE.SRGBColorSpace !== undefined) {
    colorMap.colorSpace = THREE.SRGBColorSpace;
  }
  if (THREE.NoColorSpace !== undefined) {
    normalMap.colorSpace = THREE.NoColorSpace;
    roughnessMap.colorSpace = THREE.NoColorSpace;
  }

  const repeatWrap = THREE.RepeatWrapping;
  const clampWrap = THREE.ClampToEdgeWrapping;
  const textures = [colorMap, normalMap, roughnessMap];
  for (let i = 0; i < textures.length; i++) {
    const tex = textures[i];
    tex.wrapT = repeatWrap;
    tex.wrapS = clampWrap;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
  }

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    colorMap.dispose();
    normalMap.dispose();
    roughnessMap.dispose();
  }

  return {
    colorMap,
    normalMap,
    roughnessMap,
    dispose,
  };
}
