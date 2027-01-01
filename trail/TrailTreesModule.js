/**
 * TrailTreesModule.js
 * Hyper-detailed, near-realistic procedural conifer & storm-snag assets for a
 * first-person Downhill Mountain Biking game (Alpine / Pacific-Northwest forest).
 *
 * Pure ES module — ZERO bare 'three' imports. Pass the Three.js namespace into
 * `createTrailTrees(THREE, options)`.
 *
 * Export contract:
 *   export function createTrailTrees(THREE, options = {})
 *   Returns: { group, variants: { heroPine, mediumSpruce, brokenSnag }, bounds, dispose }
 */

// ---------------------------------------------------------------------------
// Seeded PRNG & Tileable 2D Value Noise / FBM
// ---------------------------------------------------------------------------

function createRng(seed = 133742) {
  let s = seed >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2Periodic(ix, iy, px, py, seed) {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function valueNoisePeriodic(x, y, px, py, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const a = hash2Periodic(ix, iy, px, py, seed);
  const b = hash2Periodic(ix + 1, iy, px, py, seed);
  const c = hash2Periodic(ix, iy + 1, px, py, seed);
  const d = hash2Periodic(ix + 1, iy + 1, px, py, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function fbmPeriodic(u, v, baseFreqX, baseFreqY, octaves, seed, persistence = 0.52) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoisePeriodic(u * fx, v * fy, fx, fy, seed + i * 97);
    norm += amp;
    amp *= persistence;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Canvas & Wrapped 3x3 Sobel Normal Map Helpers
// ---------------------------------------------------------------------------

function createCanvas(width, height, canvasFactory) {
  if (typeof canvasFactory === 'function') {
    return canvasFactory(width, height);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  throw new Error('TrailTreesModule: no DOM/canvas environment available; pass options.canvasFactory.');
}

/**
 * Generates a seamless 3x3 Sobel tangent-space normal map from a Float32Array heightfield.
 */
function buildSobelNormalCanvas(heightField, width, height, strength, canvasFactory, wrapY = true) {
  const canvas = createCanvas(width, height, canvasFactory);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const sample = (x, y) => {
    const sx = ((x % width) + width) % width;
    const sy = wrapY ? ((y % height) + height) % height : clamp(y, 0, height - 1);
    return heightField[sy * width + sx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength;
      let ny = dy * strength; // OpenGL +Y up
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * width + x) * 4;
      data[idx] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function configureTexture(THREE, tex, { srgb = false, repeat = true, anisotropy = 8 } = {}) {
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (!srgb && 'NoColorSpace' in THREE) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// 1. Procedural PBR Conifer Bark Textures (1024x1024)
// ---------------------------------------------------------------------------

function createBarkTextures(THREE, options = {}) {
  const size = options.barkSize || 1024;
  const cf = options.canvasFactory;
  const seed = (options.seed || 133742) + 101;
  const anisotropy = options.anisotropy || 8;

  const albedoCanvas = createCanvas(size, size, cf);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aData = albedoImg.data;

  const mossAlbedoCanvas = createCanvas(size, size, cf);
  const mossCtx = mossAlbedoCanvas.getContext('2d');
  const mossImg = mossCtx.createImageData(size, size);
  const mData = mossImg.data;

  const roughCanvas = createCanvas(size, size, cf);
  const roughCtx = roughCanvas.getContext('2d');
  const roughImg = roughCtx.createImageData(size, size);
  const rData = roughImg.data;

  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    // Canvas y=0 is UV v=1 (top), canvas y=size-1 is UV v=0 (base).
    const v = y / size;
    const baseFactor = clamp((v - 0.62) / 0.38, 0, 1); // stronger moss near bottom of UV (v=0)

    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Warp coordinates slightly for organic winding bark furrows
      const warpX = (fbmPeriodic(u, v, 4, 4, 3, seed + 7) - 0.5) * 0.065;
      const warpY = (fbmPeriodic(u, v, 6, 3, 2, seed + 23) - 0.5) * 0.04;
      const wu = u + warpX;
      const wv = v + warpY;

      // Deep vertical fissure plates (Alpine Spruce / Douglas Fir)
      const primaryRidges = Math.abs(fbmPeriodic(wu, wv, 16, 3, 4, seed + 41, 0.57) * 2.0 - 1.0);
      const furrowShape = Math.pow(clamp(1.0 - primaryRidges, 0, 1), 2.15);

      const secondaryFurrows = Math.abs(fbmPeriodic(wu, wv, 32, 7, 3, seed + 89, 0.52) * 2.0 - 1.0);
      const subGroove = Math.pow(clamp(1.0 - secondaryFurrows, 0, 1), 2.35);

      // Scaly horizontal & slightly angled plate breaks (characteristic of alpine spruce bark)
      const plateCrackRaw = Math.abs(fbmPeriodic(u + warpY * 0.6, v + warpX * 0.55, 10, 22, 3, seed + 131, 0.54) * 2.0 - 1.0);
      const plateCrack = Math.pow(clamp(1.0 - plateCrackRaw * 3.8, 0, 1), 1.35);

      // Crisp scaly plate edge lift + fine rough bark grain
      const plateScale = fbmPeriodic(wu, wv, 22, 44, 2, seed + 167);
      const microGrain = fbmPeriodic(u, v, 80, 40, 2, seed + 193);

      // Combined height [0 = deep fissure, 1 = outer ridge plate]
      let h = clamp(1.0 - furrowShape * 0.80 - subGroove * 0.28 - plateCrack * 0.34, 0, 1);
      h = clamp(h + (plateScale - 0.5) * 0.16 + (microGrain - 0.5) * 0.18, 0, 1);
      // Slight plateau push so scaly plates catch raking light cleanly
      h = clamp(Math.pow(h, 0.92), 0, 1);
      heightField[y * size + x] = h;

      // Base bark coloring:
      // Deep crevices: dark charcoal-umber (#100c0a)
      // Mid inner bark walls: warm reddish-brown cinnamon (#7a4328)
      // Weathered outer plate ridges: grey-brown spruce bark (#5e544d)
      const innerWarmth = clamp(fbmPeriodic(u, v, 10, 5, 3, seed + 251) * 1.22, 0, 1);
      const cinnamonBand = clamp(Math.sin(h * Math.PI) * 1.25, 0, 1) * innerWarmth;

      let r = lerp(15, 96, h);
      let g = lerp(11, 70, h);
      let b = lerp(10, 59, h);

      // Warm reddish-brown spruce cork tint on fissure shoulders
      r = lerp(r, 128, cinnamonBand * 0.58);
      g = lerp(g, 68, cinnamonBand * 0.44);
      b = lerp(b, 42, cinnamonBand * 0.32);

      // Cool weathered grey-brown dust & scaly highlights on highest ridge caps
      const ridgeCap = clamp((h - 0.62) / 0.38, 0, 1);
      const greyPatch = fbmPeriodic(u, v, 9, 9, 2, seed + 307);
      const greyAmt = ridgeCap * greyPatch * 0.58;
      r = lerp(r, 112, greyAmt);
      g = lerp(g, 104, greyAmt);
      b = lerp(b, 97, greyAmt);

      // Darken deep cracks sharply for close-up fissure depth
      const crackAO = lerp(0.38, 1.0, clamp(Math.pow(h, 0.85) * 1.52, 0, 1));
      r *= crackAO;
      g *= crackAO;
      b *= crackAO;

      // Subtle greenish-grey alpine lichen patches (stronger on ridge caps near the lower trunk)
      const lichenN = fbmPeriodic(u, v, 18, 18, 3, seed + 353);
      const lichenSpeck = fbmPeriodic(u, v, 42, 42, 2, seed + 379);
      const lichenBaseBoost = 0.72 + baseFactor * 0.95;
      const lichenAmt = clamp((lichenN * lichenBaseBoost - 0.58) * 4.4, 0, 1) * ridgeCap * lerp(0.65, 1.15, lichenSpeck);
      r = lerp(r, 114, lichenAmt * 0.52);
      g = lerp(g, 128, lichenAmt * 0.56);
      b = lerp(b, 104, lichenAmt * 0.46);

      // Pacific-Northwest green moss patches near base (also nestled in fissures)
      const mossNoise = fbmPeriodic(u, v, 10, 10, 4, seed + 409);
      const mossCreviceBias = lerp(1.22, 0.72, h);
      const mossMask = clamp((mossNoise * mossCreviceBias * (0.24 + baseFactor * 1.18) - 0.45) * 4.3, 0, 1);
      const mossShade = fbmPeriodic(u, v, 32, 32, 2, seed + 449);
      const mr = lerp(38, 70, mossShade);
      const mg = lerp(62, 100, mossShade);
      const mb = lerp(26, 42, mossShade);

      const idx = (y * size + x) * 4;
      aData[idx] = clamp(Math.round(lerp(r, mr, mossMask)), 0, 255);
      aData[idx + 1] = clamp(Math.round(lerp(g, mg, mossMask)), 0, 255);
      aData[idx + 2] = clamp(Math.round(lerp(b, mb, mossMask)), 0, 255);
      aData[idx + 3] = 255;

      // Heavier moss & weathered variant for fallen log / lower root buttresses
      const heavyMossMask = clamp((mossNoise * 1.32 + (1.0 - h) * 0.28 - 0.42) * 3.9, 0, 1);
      mData[idx] = clamp(Math.round(lerp(r * 0.86, mr * 1.06, heavyMossMask)), 0, 255);
      mData[idx + 1] = clamp(Math.round(lerp(g * 0.86, mg * 1.08, heavyMossMask)), 0, 255);
      mData[idx + 2] = clamp(Math.round(lerp(b * 0.88, mb * 1.0, heavyMossMask)), 0, 255);
      mData[idx + 3] = 255;

      // Matte bark roughness strictly in [0.80, 0.965]
      let rough = lerp(0.962, 0.805, Math.pow(h, 0.9)) + (microGrain - 0.5) * 0.032;
      rough = lerp(rough, 0.945, mossMask * 0.72);
      rough = clamp(rough, 0.805, 0.965);
      const rv = Math.round(rough * 255);
      rData[idx] = rv;
      rData[idx + 1] = rv;
      rData[idx + 2] = rv;
      rData[idx + 3] = 255;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  mossCtx.putImageData(mossImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const normalCanvas = buildSobelNormalCanvas(heightField, size, size, 6.4, cf, true);

  const map = configureTexture(THREE, new THREE.CanvasTexture(albedoCanvas), { srgb: true, repeat: true, anisotropy });
  const mossyMap = configureTexture(THREE, new THREE.CanvasTexture(mossAlbedoCanvas), { srgb: true, repeat: true, anisotropy });
  const normalMap = configureTexture(THREE, new THREE.CanvasTexture(normalCanvas), { srgb: false, repeat: true, anisotropy });
  const roughnessMap = configureTexture(THREE, new THREE.CanvasTexture(roughCanvas), { srgb: false, repeat: true, anisotropy });

  return { map, mossyMap, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 2. Procedural Pine Needle Bough Cluster Texture (512x512 RGBA + Normal)
// ---------------------------------------------------------------------------

function createNeedleTextures(THREE, options = {}) {
  const size = options.needleSize || 512;
  const cf = options.canvasFactory;
  const rng = createRng((options.seed || 133742) + 503);
  const anisotropy = options.anisotropy || 8;

  const colorCanvas = createCanvas(size, size, cf);
  const ctx = colorCanvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const heightCanvas = createCanvas(size, size, cf);
  const hctx = heightCanvas.getContext('2d');
  hctx.fillStyle = '#000000';
  hctx.fillRect(0, 0, size, size);

  // Build radiating twig skeleton anchored at bottom-center (x = 0.5, y = 0.96)
  // pointing upward along -Y in canvas space (UV v=0 -> stem base, v=1 -> tip).
  const branches = [];

  const mainStem = {
    pts: [
      [0.50 * size, 0.97 * size],
      [0.49 * size, 0.72 * size],
      [0.51 * size, 0.44 * size],
      [0.50 * size, 0.14 * size],
    ],
    width: size * 0.022,
    depth: 0,
  };
  branches.push(mainStem);

  // Primary lateral twigs fanning out naturally in opposite/sub-opposite pairs
  const lateralSpecs = [
    { t: 0.12, side: -1, angle: -0.96, len: 0.34, width: 0.015 },
    { t: 0.15, side: 1, angle: 0.92, len: 0.35, width: 0.015 },
    { t: 0.28, side: -1, angle: -0.82, len: 0.41, width: 0.013 },
    { t: 0.31, side: 1, angle: 0.85, len: 0.40, width: 0.013 },
    { t: 0.45, side: -1, angle: -0.72, len: 0.37, width: 0.012 },
    { t: 0.49, side: 1, angle: 0.74, len: 0.38, width: 0.012 },
    { t: 0.62, side: -1, angle: -0.64, len: 0.31, width: 0.010 },
    { t: 0.66, side: 1, angle: 0.62, len: 0.30, width: 0.010 },
    { t: 0.77, side: -1, angle: -0.52, len: 0.22, width: 0.008 },
    { t: 0.80, side: 1, angle: 0.50, len: 0.21, width: 0.008 },
  ];

  function evalCubic(pts, t) {
    const it = 1 - t;
    const x =
      it * it * it * pts[0][0] +
      3 * it * it * t * pts[1][0] +
      3 * it * t * t * pts[2][0] +
      t * t * t * pts[3][0];
    const y =
      it * it * it * pts[0][1] +
      3 * it * it * t * pts[1][1] +
      3 * it * t * t * pts[2][1] +
      t * t * t * pts[3][1];
    return [x, y];
  }

  for (const sp of lateralSpecs) {
    const [sx, sy] = evalCubic(mainStem.pts, sp.t);
    const baseAngle = -Math.PI * 0.5 + sp.angle + (rng() - 0.5) * 0.08;
    const L = sp.len * size * (0.94 + rng() * 0.14);
    const ex = sx + Math.cos(baseAngle) * L;
    const ey = sy + Math.sin(baseAngle) * L;
    const mx1 = sx + Math.cos(baseAngle - sp.side * 0.08) * L * 0.38;
    const my1 = sy + Math.sin(baseAngle - sp.side * 0.08) * L * 0.38;
    const mx2 = sx + Math.cos(baseAngle + sp.side * 0.10) * L * 0.72;
    const my2 = sy + Math.sin(baseAngle + sp.side * 0.10) * L * 0.72;

    const twig = {
      pts: [[sx, sy], [mx1, my1], [mx2, my2], [ex, ey]],
      width: sp.width * size,
      depth: 1,
    };
    branches.push(twig);

    // Sub-twigs branching off longer laterals for rich lacy conifer silhouette
    if (sp.len > 0.25) {
      const subCount = sp.len > 0.36 ? 3 : 2;
      for (let k = 0; k < subCount; k++) {
        const st = 0.28 + k * 0.26;
        const [bx, by] = evalCubic(twig.pts, st);
        const subSide = (k % 2 === 0 ? 1 : -1) * sp.side;
        const subAng = baseAngle + subSide * (0.55 + rng() * 0.18);
        const subL = L * (0.42 - k * 0.08) * (0.88 + rng() * 0.22);
        const sex = bx + Math.cos(subAng) * subL;
        const sey = by + Math.sin(subAng) * subL;
        const smx = (bx + sex) * 0.5 + (rng() - 0.5) * 6;
        const smy = (by + sey) * 0.5 - 3;
        branches.push({
          pts: [[bx, by], [smx, smy], [smx, smy], [sex, sey]],
          width: twig.width * 0.62,
          depth: 2,
        });
      }
    }
  }

  // Draw dense back-layer shaded needles first, then woody twigs, then front sunlit needles
  function drawNeedlesPass(pass) {
    for (const br of branches) {
      const steps = br.depth === 0 ? 44 : br.depth === 1 ? 30 : 18;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const [px, py] = evalCubic(br.pts, t);
        const [px2, py2] = evalCubic(br.pts, Math.min(1, t + 0.02));
        const tx = px2 - px;
        const ty = py2 - py;
        const dir = Math.atan2(ty, tx);

        const needlesPerNode = pass === 0 ? 3 : 2;
        for (let n = 0; n < needlesPerNode; n++) {
          const side = n % 2 === 0 ? -1 : 1;
          const spread = (0.42 + rng() * 0.58) * (1.0 - t * 0.18);
          const nAng = dir + side * spread + (rng() - 0.5) * 0.18;
          const tipTaper = lerp(1.0, 0.58, Math.pow(t, 2.2));
          const nLen =
            (br.depth === 0 ? 0.088 : br.depth === 1 ? 0.072 : 0.056) *
            size *
            tipTaper *
            (0.76 + rng() * 0.42);
          const nWidth = Math.max(1.8, (pass === 0 ? 3.2 : 2.5) * (size / 512) * (0.85 + rng() * 0.35));

          const nx = px + Math.cos(nAng) * nLen;
          const ny = py + Math.sin(nAng) * nLen;
          const cx = (px + nx) * 0.5 + Math.cos(nAng + side * 1.1) * nLen * 0.10;
          const cy = (py + ny) * 0.5 + Math.sin(nAng + side * 1.1) * nLen * 0.10;

          // Natural alpine conifer ramp: deep spruce-green with subtle olive-pine variation
          const tipFresh = clamp((t - 0.55) / 0.45, 0, 1);
          const oliveShift = rng() < 0.36 ? 0.35 + rng() * 0.45 : 0.0;
          const rBase0 = lerp(16, 38, tipFresh) + oliveShift * 14;
          const gBase0 = lerp(36, 62, tipFresh) + oliveShift * 6;
          const bBase0 = lerp(22, 32, tipFresh) - oliveShift * 4;
          const rBase1 = lerp(30, 74, tipFresh) + oliveShift * 22;
          const gBase1 = lerp(56, 106, tipFresh) + oliveShift * 8;
          const bBase1 = lerp(30, 46, tipFresh) - oliveShift * 6;
          const rVal = pass === 0
            ? Math.round(rBase0 + rng() * 9)
            : Math.round(rBase1 + rng() * 14);
          const gVal = pass === 0
            ? Math.round(gBase0 + rng() * 10)
            : Math.round(gBase1 + rng() * 16);
          const bVal = pass === 0
            ? Math.round(bBase0 + rng() * 7)
            : Math.round(bBase1 + rng() * 9);

          ctx.strokeStyle = `rgb(${rVal},${gVal},${bVal})`;
          ctx.lineWidth = nWidth;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.quadraticCurveTo(cx, cy, nx, ny);
          ctx.stroke();

          // Write needle ridge height for subtle normal map
          const hv = pass === 0 ? 115 : Math.round(170 + tipFresh * 65);
          hctx.strokeStyle = `rgb(${hv},${hv},${hv})`;
          hctx.lineWidth = nWidth * 1.15;
          hctx.lineCap = 'round';
          hctx.beginPath();
          hctx.moveTo(px, py);
          hctx.quadraticCurveTo(cx, cy, nx, ny);
          hctx.stroke();
        }
      }
    }
  }

  function drawTwigs() {
    for (const br of branches) {
      const segs = 12;
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs;
        const t1 = (i + 1) / segs;
        const [x0, y0] = evalCubic(br.pts, t0);
        const [x1, y1] = evalCubic(br.pts, t1);
        const w = lerp(br.width, Math.max(1.5, br.width * 0.25), t0);
        ctx.strokeStyle = br.depth === 0 ? '#3f2d20' : '#4d3726';
        ctx.lineWidth = w;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        hctx.strokeStyle = 'rgb(205,205,205)';
        hctx.lineWidth = w * 1.1;
        hctx.lineCap = 'round';
        hctx.beginPath();
        hctx.moveTo(x0, y0);
        hctx.lineTo(x1, y1);
        hctx.stroke();
      }
    }
  }

  // Pass 0: dense deep shaded needles
  drawNeedlesPass(0);
  // Woody central twigs
  drawTwigs();
  // Pass 1: bright fresh outer/top needles
  drawNeedlesPass(1);

  // Subtle green-matched RGB dilation into transparent pixels to prevent mipmap black halos
  const img = ctx.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 20) {
      d[i] = 32;
      d[i + 1] = 62;
      d[i + 2] = 28;
    }
  }
  ctx.putImageData(img, 0, 0);

  // Build subtle normal map from height canvas
  const hData = hctx.getImageData(0, 0, size, size).data;
  const hField = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    hField[i] = hData[i * 4] / 255;
  }
  const normalCanvas = buildSobelNormalCanvas(hField, size, size, 1.85, cf, false);

  const map = configureTexture(THREE, new THREE.CanvasTexture(colorCanvas), { srgb: true, repeat: false, anisotropy });
  const normalMap = configureTexture(THREE, new THREE.CanvasTexture(normalCanvas), { srgb: false, repeat: false, anisotropy });

  return { map, normalMap };
}

// ---------------------------------------------------------------------------
// 3. Procedural Splintered Heartwood Texture (512x512)
// ---------------------------------------------------------------------------

function createHeartwoodTextures(THREE, options = {}) {
  const size = options.heartwoodSize || 512;
  const cf = options.canvasFactory;
  const seed = (options.seed || 133742) + 811;
  const anisotropy = options.anisotropy || 8;

  const albedoCanvas = createCanvas(size, size, cf);
  const ctx = albedoCanvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const roughCanvas = createCanvas(size, size, cf);
  const rctx = roughCanvas.getContext('2d');
  const rimg = rctx.createImageData(size, size);
  const rd = rimg.data;

  const hField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Longitudinal fibrous wood grain
      const fibers = fbmPeriodic(u, v, 36, 4, 4, seed + 13, 0.54);
      const streak = fbmPeriodic(u, v, 14, 2, 3, seed + 37, 0.5);
      const crackNoise = Math.abs(fbmPeriodic(u, v, 20, 4, 3, seed + 71) * 2.0 - 1.0);
      const crack = clamp(1.0 - crackNoise * 5.2, 0, 1);

      const h = clamp(fibers * 0.72 + streak * 0.28 - crack * 0.55, 0, 1);
      hField[y * size + x] = h;

      // Fresh amber-tan pine heartwood mixed with weathered grey-brown streaks
      const weatherMix = clamp((v - 0.55) / 0.45, 0, 1) * 0.42;
      let r = lerp(118, 206, h);
      let g = lerp(90, 168, h);
      let b = lerp(60, 118, h);

      // Darken deep longitudinal split cracks
      r = lerp(r, 52, crack * 0.78);
      g = lerp(g, 40, crack * 0.78);
      b = lerp(b, 30, crack * 0.78);

      // Slightly greyed weathered top splinters
      r = lerp(r, 128, weatherMix * 0.55);
      g = lerp(g, 118, weatherMix * 0.55);
      b = lerp(b, 102, weatherMix * 0.55);

      const idx = (y * size + x) * 4;
      d[idx] = clamp(Math.round(r), 0, 255);
      d[idx + 1] = clamp(Math.round(g), 0, 255);
      d[idx + 2] = clamp(Math.round(b), 0, 255);
      d[idx + 3] = 255;

      const rough = clamp(lerp(0.95, 0.80, h), 0.78, 0.96);
      const rv = Math.round(rough * 255);
      rd[idx] = rv;
      rd[idx + 1] = rv;
      rd[idx + 2] = rv;
      rd[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  rctx.putImageData(rimg, 0, 0);

  const normalCanvas = buildSobelNormalCanvas(hField, size, size, 3.2, cf, true);

  const map = configureTexture(THREE, new THREE.CanvasTexture(albedoCanvas), { srgb: true, repeat: true, anisotropy });
  const normalMap = configureTexture(THREE, new THREE.CanvasTexture(normalCanvas), { srgb: false, repeat: true, anisotropy });
  const roughnessMap = configureTexture(THREE, new THREE.CanvasTexture(roughCanvas), { srgb: false, repeat: true, anisotropy });

  return { map, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// Zero-Dependency BufferGeometry Merge Helper
// ---------------------------------------------------------------------------

function mergeBufferGeometries(THREE, geometries) {
  if (!geometries.length) return null;

  let totalVerts = 0;
  let totalIndices = 0;
  let hasColor = false;
  let hasUV = false;

  for (const g of geometries) {
    const pos = g.attributes.position;
    if (!pos) continue;
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
    if (g.attributes.color) hasColor = true;
    if (g.attributes.uv) hasUV = true;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUV ? new Float32Array(totalVerts * 2) : null;
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of geometries) {
    const pos = g.attributes.position;
    if (!pos) continue;
    if (!g.attributes.normal) g.computeVertexNormals();
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;

    positions.set(pos.array, vOffset * 3);
    normals.set(norm.array, vOffset * 3);

    if (uvs) {
      if (uv) {
        uvs.set(uv.array, vOffset * 2);
      }
    }
    if (colors) {
      if (col) {
        colors.set(col.array, vOffset * 3);
      } else {
        for (let k = 0; k < pos.count * 3; k++) colors[vOffset * 3 + k] = 1.0;
      }
    }

    if (g.index) {
      const idxArr = g.index.array;
      for (let k = 0; k < idxArr.length; k++) {
        indices[iOffset + k] = idxArr[k] + vOffset;
      }
      iOffset += idxArr.length;
    } else {
      for (let k = 0; k < pos.count; k++) {
        indices[iOffset + k] = vOffset + k;
      }
      iOffset += pos.count;
    }

    vOffset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// ---------------------------------------------------------------------------
// Organic 3D Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Creates a tapered, slightly curved trunk with organic buttress root flare.
 */
function createTaperedTrunkGeometry(THREE, cfg) {
  const {
    baseY = -0.35,
    topY = 13.5,
    radiusBottom = 0.34,
    radiusTop = 0.045,
    radialSegments = 18,
    heightSegments = 18,
    flareHeight = 1.65,
    flareScale = 1.68,
    lobeCount = 5,
    lobePhase = 0.4,
    lobeAmp = 0.24,
    curveX = (t) => Math.sin(t * Math.PI * 1.1) * 0.18,
    curveZ = (t) => Math.cos(t * Math.PI * 0.85 - 0.6) * 0.12,
    taperPow = 1.08,
    uvScaleU = 1.6,
    uvScaleV = 4.2,
    seed = 1,
    capTop = true,
  } = cfg;

  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  const totalH = topY - baseY;

  for (let iy = 0; iy <= heightSegments; iy++) {
    const tv = iy / heightSegments;
    const y = baseY + tv * totalH;
    const cx = curveX(tv);
    const cz = curveZ(tv);

    // Base taper from ground line upward
    const aboveGround = clamp(y / topY, 0, 1);
    let rBase = lerp(radiusBottom, radiusTop, Math.pow(aboveGround, taperPow));

    // Organic root flare expanding from flareHeight down to baseY
    let flare = 0;
    if (y < flareHeight) {
      const ft = clamp((flareHeight - y) / (flareHeight - baseY), 0, 1);
      flare = Math.pow(ft, 2.15);
      rBase *= lerp(1.0, flareScale, flare);
    }

    // Subtle organic bark swell variation along height
    const swell = 1.0 + Math.sin(tv * 11.0 + seed) * 0.025 + Math.cos(tv * 23.0 + seed * 2) * 0.015;

    for (let ix = 0; ix <= radialSegments; ix++) {
      const tu = ix / radialSegments;
      const theta = tu * Math.PI * 2;

      const lobe =
        (Math.cos(theta * lobeCount + lobePhase) * 0.55 +
          Math.cos(theta * (lobeCount - 1) - lobePhase * 1.7) * 0.45) *
        lobeAmp *
        flare;

      const ridgeWobble = Math.sin(theta * 3.0 + tv * 9.0 + seed * 1.3) * 0.028 * (1.0 - tv * 0.6);
      const r = rBase * swell * (1.0 + lobe + ridgeWobble);

      positions.push(cx + Math.cos(theta) * r, y, cz + Math.sin(theta) * r);
      // UV v=0 at base so moss patch aligns naturally near the ground
      uvs.push(tu * uvScaleU, tv * uvScaleV);

      // Deep earthy vertex AO: strongly darkened at root flare base & hollows so trunk grips slope
      const rootAO = lerp(0.34, 1.0, smoothstep01(tv / 0.16));
      const creviceAO = clamp(1.0 + lobe * 1.05, 0.58, 1.08);
      const crownShade = lerp(0.88, 0.62, smoothstep01((tv - 0.35) / 0.5)) + smoothstep01((tv - 0.78) / 0.22) * 0.22;
      const ao = clamp(rootAO * creviceAO * crownShade, 0.28, 1.05);
      const soilWarmth = smoothstep01(tv / 0.14);
      colors.push(
        ao * lerp(0.82, lerp(0.92, 1.02, tv), soilWarmth),
        ao * lerp(0.78, 0.98, soilWarmth),
        ao * lerp(0.70, lerp(1.02, 0.94, tv), soilWarmth)
      );
    }
  }

  const row = radialSegments + 1;
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < radialSegments; ix++) {
      const a = iy * row + ix;
      const b = a + 1;
      const c = (iy + 1) * row + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  if (capTop && radiusTop > 0.005) {
    const topCenterIdx = positions.length / 3;
    positions.push(curveX(1), topY + 0.02, curveZ(1));
    uvs.push(0.5, uvScaleV);
    colors.push(0.88, 0.88, 0.84);
    const baseRow = heightSegments * row;
    for (let ix = 0; ix < radialSegments; ix++) {
      indices.push(baseRow + ix, topCenterIdx, baseRow + ix + 1);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function smoothstep01(x) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Creates a curved, tapered 3D tube along an array of THREE.Vector3 control points.
 * Used for primary conifer branches, dead stubs, exposed gnarled roots, and fallen logs.
 */
function createCurvedTubeGeometry(THREE, points, rStart, rEnd, radialSegments = 6, lengthSegments = 4, uvRepeatU = 1.0, uvRepeatV = 1.6, colorFn = null, ridgeAmp = 0.0) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(lengthSegments, false);

  const positions = [];
  const uvs = [];
  const colors = colorFn ? [] : null;
  const indices = [];

  for (let i = 0; i <= lengthSegments; i++) {
    const t = i / lengthSegments;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const rBase = lerp(rStart, rEnd, Math.pow(t, 0.85));

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const ridge = ridgeAmp > 0 ? 1.0 + Math.sin(theta * 3.0 + t * 5.0) * ridgeAmp * (1.0 - t * 0.5) : 1.0;
      const r = rBase * ridge;

      const vx = p.x + r * (cos * N.x + sin * B.x);
      const vy = p.y + r * (cos * N.y + sin * B.y);
      const vz = p.z + r * (cos * N.z + sin * B.z);

      positions.push(vx, vy, vz);
      uvs.push(u * uvRepeatU, t * uvRepeatV);
      if (colors) {
        const c = colorFn(t, vy, theta);
        colors.push(c[0], c[1], c[2]);
      }
    }
  }

  const row = radialSegments + 1;
  for (let i = 0; i < lengthSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * row + j;
      const b = a + 1;
      const c = (i + 1) * row + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colors) geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Sculpts 4–5 flared alpine buttress root ridges radiating outward from the lower trunk
 * (y = +0.45m..+0.85m) down into the mountainside (y = -0.35m..-0.42m) with deep dark
 * earthy vertex-color AO at the base so trees visibly grip the slope.
 * Merged into barkGeos for ZERO extra draw calls.
 */
function appendButtressRootFlares(THREE, barkGeos, cfg) {
  const {
    rng,
    count = 5,
    trunkRadius = 0.34,
    startYMin = 0.48,
    startYMax = 0.85,
    endY = -0.36,
    reachMin = 0.82,
    reachMax = 1.38,
    rStart = 0.145,
    rEnd = 0.042,
    radialSegments = 6,
    lengthSegments = 5,
    curveX = () => 0,
    curveZ = () => 0,
  } = cfg;

  const baseAngle = rng() * Math.PI * 2;
  const rootColorFn = (t, y) => {
    const soilAO = smoothstep01((y - endY) / (0.38 - endY));
    const trunkAO = smoothstep01(t / 0.25);
    const ao = clamp(lerp(0.24, 0.86, soilAO) * lerp(0.76, 1.0, trunkAO), 0.20, 0.92);
    // Darker earthy umber-olive near soil contact, slightly warmer bark higher up
    return [
      ao * lerp(0.78, 0.94, soilAO),
      ao * lerp(0.74, 0.90, soilAO),
      ao * lerp(0.64, 0.84, soilAO),
    ];
  };

  for (let i = 0; i < count; i++) {
    const ang = baseAngle + (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.42;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    const startY = lerp(startYMin, startYMax, rng());
    const reach = lerp(reachMin, reachMax, rng());
    const sway = (rng() - 0.5) * 0.24;
    const ox = curveX(0.02);
    const oz = curveZ(0.02);

    const pts = [
      new THREE.Vector3(ox + dx * (trunkRadius * 0.48), startY, oz + dz * (trunkRadius * 0.48)),
      new THREE.Vector3(
        ox + dx * (trunkRadius * 0.85 + reach * 0.26) + px * sway * 0.35,
        startY * 0.46 + (rng() - 0.5) * 0.06,
        oz + dz * (trunkRadius * 0.85 + reach * 0.26) + pz * sway * 0.35
      ),
      new THREE.Vector3(
        ox + dx * (trunkRadius * 0.65 + reach * 0.68) + px * sway * 0.85,
        0.06 + (rng() - 0.5) * 0.07,
        oz + dz * (trunkRadius * 0.65 + reach * 0.68) + pz * sway * 0.85
      ),
      new THREE.Vector3(
        ox + dx * (trunkRadius * 0.50 + reach) + px * sway * 1.15,
        endY,
        oz + dz * (trunkRadius * 0.50 + reach) + pz * sway * 1.15
      ),
    ];

    const rootR0 = rStart * (0.86 + rng() * 0.28);
    const rootR1 = rEnd * (0.82 + rng() * 0.32);
    barkGeos.push(
      createCurvedTubeGeometry(THREE, pts, rootR0, rootR1, radialSegments, lengthSegments, 0.9, 1.35, rootColorFn, 0.14)
    );
  }
}

/**
 * Adds 5–8 gnarled, bare, broken lower deadwood snag branches sticking out asymmetrically
 * from the lower trunk below the green canopy (with optional secondary broken forks).
 * Merged into barkGeos for ZERO extra draw calls.
 */
function appendDeadSnagBranches(THREE, barkGeos, cfg) {
  const {
    rng,
    count = 7,
    baseY = -0.35,
    topY = 13.35,
    minY = 1.35,
    maxY = 4.0,
    radiusBottom = 0.34,
    radiusTop = 0.04,
    taperPow = 1.04,
    lenMin = 0.42,
    lenMax = 1.18,
    rStartBase = 0.062,
    forkChance = 0.48,
    curveX = () => 0,
    curveZ = () => 0,
  } = cfg;

  const deadwoodColorFn = (t) => {
    // Dark shadowed collar at trunk junction, weathered grey-brown deadwood toward broken tip
    const ao = lerp(0.46, 0.84, smoothstep01(t / 0.38));
    return [
      ao * lerp(0.88, 0.96, t),
      ao * lerp(0.84, 0.92, t),
      ao * lerp(0.80, 0.88, t),
    ];
  };

  const baseAngle = rng() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const ht = i / Math.max(1, count - 1);
    const sy = clamp(lerp(minY, maxY, ht) + (rng() - 0.5) * 0.28, minY - 0.15, maxY + 0.15);
    const tv = clamp((sy - baseY) / (topY - baseY), 0, 1);
    const sx = curveX(tv);
    const sz = curveZ(tv);
    const trunkR = lerp(radiusBottom, radiusTop, Math.pow(clamp(sy / topY, 0, 1), taperPow));

    // Golden-angle asymmetric spiral around lower trunk
    const ang = baseAngle + i * 2.39996 + (rng() - 0.5) * 0.65;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;

    const stubLen = lerp(lenMin, lenMax, rng());
    const sag = (0.08 + rng() * 0.22) * stubLen;
    const tipHook = (rng() < 0.42 ? 1 : -1) * (0.06 + rng() * 0.14);
    const kink = (rng() - 0.5) * 0.24;

    const p0 = new THREE.Vector3(sx + dx * (trunkR * 0.52), sy, sz + dz * (trunkR * 0.52));
    const p1 = new THREE.Vector3(
      sx + dx * (trunkR * 0.55 + stubLen * 0.36) + px * kink * 0.45,
      sy - sag * 0.45,
      sz + dz * (trunkR * 0.55 + stubLen * 0.36) + pz * kink * 0.45
    );
    const p2 = new THREE.Vector3(
      sx + dx * (trunkR * 0.55 + stubLen * 0.72) + px * kink * 0.9,
      sy - sag * 0.92 + (rng() - 0.5) * 0.08,
      sz + dz * (trunkR * 0.55 + stubLen * 0.72) + pz * kink * 0.9
    );
    const p3 = new THREE.Vector3(
      sx + dx * (trunkR * 0.55 + stubLen) + px * kink * 1.1,
      sy - sag * 0.78 + tipHook,
      sz + dz * (trunkR * 0.55 + stubLen) + pz * kink * 1.1
    );

    const r0 = rStartBase * lerp(1.08, 0.74, ht) * (0.85 + rng() * 0.3);
    const r1 = Math.max(0.012, r0 * (0.20 + rng() * 0.10));
    barkGeos.push(
      createCurvedTubeGeometry(THREE, [p0, p1, p2, p3], r0, r1, 5, 4, 0.65, 0.9, deadwoodColorFn, 0.08)
    );

    // Occasional gnarled broken side fork sticking off the dead branch
    if (stubLen > lenMin + (lenMax - lenMin) * 0.25 && rng() < forkChance) {
      const side = rng() < 0.5 ? 1 : -1;
      const fAng = ang + side * (0.65 + rng() * 0.55);
      const fdx = Math.cos(fAng);
      const fdz = Math.sin(fAng);
      const fLen = stubLen * (0.34 + rng() * 0.24);
      const fPts = [
        p1.clone(),
        new THREE.Vector3(
          p1.x + fdx * fLen * 0.55,
          p1.y - fLen * 0.12 + (rng() - 0.5) * 0.08,
          p1.z + fdz * fLen * 0.55
        ),
        new THREE.Vector3(
          p1.x + fdx * fLen,
          p1.y - fLen * 0.22 + (rng() - 0.3) * 0.16,
          p1.z + fdz * fLen
        ),
      ];
      barkGeos.push(
        createCurvedTubeGeometry(THREE, fPts, r0 * 0.52, 0.009, 4, 2, 0.4, 0.5, deadwoodColorFn, 0.05)
      );
    }
  }
}

/**
 * Creates a sculpted arched, slightly asymmetric & V-folded foliage bough card (2x3 grid = 12 tris).
 * UV v=0 is anchored at the twig base (z=0), extending outward to +Z (v=1).
 * Encodes vertex-color ambient occlusion: cooler/darker deep spruce near the inner trunk,
 * warmer sunlit olive-gold at outer needle tips.
 */
function createBoughCardGeometry(THREE, { width, length, arch = 0.16, fold = 0.12, twist = 0, skew = 0, shadeBase = 0.48, shadeTip = 1.05, oliveMix = 0.0 }) {
  const segX = 2;
  const segZ = 3;
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ; // 0 = base (inner trunk), 1 = outer tip
    const z = vz * length;
    // Organic S-curve arch: subtle upward lift mid-spray, drooping jagged tip
    const droopY = -Math.pow(vz, 1.95) * arch * length + Math.sin(vz * Math.PI * 0.92) * arch * 0.36 * length;
    const taper = lerp(0.86, 1.06, Math.sin(vz * Math.PI * 0.85)) * (vz > 0.82 ? lerp(1.0, 0.78, (vz - 0.82) / 0.18) : 1.0);
    const latOffset = skew * vz * vz * width * 0.22;
    const shade = lerp(shadeBase, shadeTip, Math.pow(vz, 0.78));

    for (let ix = 0; ix <= segX; ix++) {
      const ux = ix / segX; // 0..1
      const sx = (ux - 0.5) * 2.0; // -1..1
      const edgeDrop = Math.abs(sx) * vz * arch * 0.14 * length;
      const x = sx * (width * 0.5 * taper) + latOffset;
      // V-dihedral fold lifts outer edges subtly like a conifer spray
      const foldY = Math.abs(sx) * fold * width * (0.58 + 0.42 * (1.0 - vz)) - edgeDrop;
      const twistY = sx * vz * twist * width * 0.30;

      positions.push(x, droopY + foldY + twistY, z);
      uvs.push(ux, vz);

      // Inner crown: cool deep spruce-teal AO; outer tips: subtle alpine olive-pine warmth
      const edgeLight = lerp(0.92, 1.04, Math.abs(sx));
      const rTone = lerp(0.74, 1.06, vz) * lerp(0.92, 1.12, oliveMix);
      const gTone = lerp(0.92, 1.02, vz) * lerp(0.96, 1.00, oliveMix);
      const bTone = lerp(1.08, 0.82, vz) * lerp(1.08, 0.78, oliveMix);
      const cR = clamp(shade * edgeLight * rTone, 0.20, 1.10);
      const cG = clamp(shade * edgeLight * gTone, 0.24, 1.08);
      const cB = clamp(shade * edgeLight * bTone, 0.24, 1.06);
      colors.push(cR, cG, cB);
    }
  }

  const row = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * row + ix;
      const b = a + 1;
      const c = (iz + 1) * row + ix;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Helper to place a transformed bough card into an accumulator array.
 */
function pushBoughCard(THREE, list, cardCfg, matrix) {
  const g = createBoughCardGeometry(THREE, cardCfg);
  g.applyMatrix4(matrix);
  list.push(g);
}

/**
 * Builds dense, asymmetric, staggered multi-layered alpha-tested foliage boughs along a primary branch.
 * Breaks flat horizontal disc silhouettes with varied pitch/roll tilts and irregular radial lobe reach.
 */
function populateBranchFoliage(THREE, foliageGeos, branchPts, opts) {
  const {
    rng,
    boughScale = 1.0,
    density = 1.0,
    heightRatio = 0.5,
    oliveMix = 0.25,
  } = opts;

  const curve = new THREE.CatmullRomCurve3(branchPts);
  const clusterCount = Math.max(2, Math.round((2.7 + boughScale * 0.95) * density));

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const tangent = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const localUp = new THREE.Vector3();
  const target = new THREE.Vector3();

  for (let i = 0; i < clusterCount; i++) {
    const tBase = lerp(0.20, 0.97, i / Math.max(1, clusterCount - 1));
    // Stagger position slightly along branch for organic clumping
    const t = clamp(tBase + (rng() - 0.5) * 0.08, 0.14, 0.98);
    const p = curve.getPointAt(t);
    curve.getTangentAt(t, tangent).normalize();

    right.crossVectors(tangent, up).normalize();
    if (right.lengthSq() < 0.001) right.set(1, 0, 0);
    localUp.crossVectors(right, tangent).normalize();

    const sizeT = lerp(1.26, 0.68, Math.pow(t, 1.18)) * boughScale * (0.86 + rng() * 0.28);
    // Stronger AO near inner trunk (low t, low heightRatio) -> warm bright outer tips
    const innerAO = clamp(heightRatio * 0.34 + t * 0.56, 0.0, 1.0);
    const baseShade = lerp(0.36, 0.66, innerAO);
    const tipShade = lerp(0.82, 1.08, clamp(heightRatio * 0.32 + t * 0.68, 0.0, 1.0));
    const clusterOlive = clamp(oliveMix + (rng() - 0.5) * 0.28, 0.0, 1.0);

    // Irregular fanned sprays: alternate side bias & occasional extra drooping plume
    const yawOffsets =
      i === clusterCount - 1
        ? [0, -0.58 + (rng() - 0.5) * 0.16, 0.58 + (rng() - 0.5) * 0.16]
        : (rng() < 0.34 ? [-0.92, 0.42, 0.96] : [-0.78 - rng() * 0.2, 0.78 + rng() * 0.2]);

    for (let k = 0; k < yawOffsets.length; k++) {
      const lowerWeight = clamp(1.0 - heightRatio * 1.45, 0.0, 1.0);
      const yaw = yawOffsets[k] + (rng() - 0.5) * (0.28 + lowerWeight * 0.14);
      // Mix upturned shoots & heavily drooping weeping tufts to destroy flat umbrella discs
      const pitch = k === 0 && i === clusterCount - 1
        ? 0.04 - lowerWeight * 0.16 + (rng() - 0.5) * 0.26
        : -0.06 - lowerWeight * 0.18 - rng() * (0.44 + lowerWeight * 0.18) + (rng() < 0.24 ? 0.30 : 0.0);
      const roll = (rng() - 0.5) * (0.62 + lowerWeight * 0.22);

      dummy.position.copy(p);
      dummy.position.addScaledVector(localUp, (rng() - 0.42 - lowerWeight * 0.10) * 0.20 * sizeT);
      dummy.position.addScaledVector(right, (rng() - 0.5) * 0.10 * sizeT);

      forward.copy(tangent);
      target.copy(dummy.position).add(forward);
      dummy.lookAt(target);
      dummy.rotateY(yaw);
      dummy.rotateX(pitch);
      dummy.rotateZ(roll);
      dummy.updateMatrix();

      pushBoughCard(
        THREE,
        foliageGeos,
        {
          width: (0.98 + rng() * 0.40) * sizeT,
          length: (1.12 + rng() * 0.44) * sizeT,
          arch: 0.18 + lowerWeight * 0.09 + rng() * 0.18,
          fold: 0.13 + rng() * 0.10,
          twist: (rng() - 0.5) * (0.48 + lowerWeight * 0.18),
          skew: (rng() - 0.5) * (0.55 + lowerWeight * 0.22),
          shadeBase: baseShade * (0.92 + rng() * 0.14),
          shadeTip: tipShade * (0.94 + rng() * 0.12),
          oliveMix: clusterOlive,
        },
        dummy.matrix.clone()
      );
    }

    // Crossed vertical/angled inner needle tuft for genuine 3D canopy volume from side & FPV angles
    if (i % 2 === 0 || (i === clusterCount - 1 && rng() < 0.65)) {
      dummy.position.copy(p);
      dummy.position.addScaledVector(localUp, (0.04 + rng() * 0.12) * sizeT);
      target.copy(dummy.position).add(tangent);
      dummy.lookAt(target);
      dummy.rotateY((rng() - 0.5) * 0.72);
      dummy.rotateX(0.24 + rng() * 0.34);
      dummy.rotateZ(Math.PI * (0.26 + rng() * 0.14) * (i % 4 === 0 ? 1 : -1));
      dummy.updateMatrix();

      pushBoughCard(
        THREE,
        foliageGeos,
        {
          width: (0.82 + rng() * 0.28) * sizeT,
          length: (0.92 + rng() * 0.32) * sizeT,
          arch: 0.14 + rng() * 0.08,
          fold: 0.18 + rng() * 0.08,
          twist: (rng() - 0.5) * 0.28,
          skew: (rng() - 0.5) * 0.3,
          shadeBase: baseShade * 0.88,
          shadeTip: tipShade * 0.98,
          oliveMix: clusterOlive,
        },
        dummy.matrix.clone()
      );
    }
  }
}

/**
 * Adds a sculpted pointed, slightly irregular crown leader tuft at the top of a conifer.
 */
function populateCrownLeader(THREE, foliageGeos, topPos, height, radius, rng) {
  const dummy = new THREE.Object3D();
  const count = 9;
  for (let i = 0; i < count; i++) {
    const yaw = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.36;
    const hOff = ((i % 3) * -0.22 + (rng() - 0.5) * 0.18) * height;
    dummy.position.set(
      topPos.x + (rng() - 0.5) * radius * 0.12,
      topPos.y + hOff,
      topPos.z + (rng() - 0.5) * radius * 0.12
    );
    dummy.rotation.set(0, yaw, 0);
    // Irregular upward spire angles for authentic jagged alpine leader silhouette
    dummy.rotateX(-1.0 + (rng() - 0.5) * 0.28 - (i % 2) * 0.14);
    dummy.rotateZ((rng() - 0.5) * 0.32);
    dummy.updateMatrix();
    pushBoughCard(
      THREE,
      foliageGeos,
      {
        width: radius * (0.78 + rng() * 0.30),
        length: height * (0.78 + rng() * 0.34),
        arch: 0.08 + rng() * 0.06,
        fold: 0.17,
        twist: (rng() - 0.5) * 0.24,
        skew: (rng() - 0.5) * 0.3,
        shadeBase: 0.72,
        shadeTip: 1.08,
      },
      dummy.matrix.clone()
    );
  }
}

// ---------------------------------------------------------------------------
// Variant 1: heroPine (~13.5m Tall Slender Asymmetric Alpine Spruce)
// ---------------------------------------------------------------------------

function buildHeroPine(THREE, materials, seed) {
  const rng = createRng(seed + 1001);
  const group = new THREE.Group();
  group.name = 'heroPine';

  const topY = 13.35;
  const baseY = -0.35;
  // Slightly gnarled alpine curve instead of a laser-straight pole
  const curveX = (t) => Math.sin(t * Math.PI * 1.35) * 0.24 + Math.pow(t, 2.2) * 0.14 - Math.sin(t * Math.PI * 2.8) * 0.04;
  const curveZ = (t) => Math.cos(t * Math.PI * 1.05 - 0.55) * 0.17 - 0.08 + Math.sin(t * Math.PI * 2.4) * 0.03;

  const barkGeos = [];
  const foliageGeos = [];

  // Tapered slightly gnarled trunk with organic root flare extending to y = -0.35m
  barkGeos.push(
    createTaperedTrunkGeometry(THREE, {
      baseY,
      topY,
      radiusBottom: 0.37,
      radiusTop: 0.038,
      radialSegments: 18,
      heightSegments: 20,
      flareHeight: 1.80,
      flareScale: 1.76,
      lobeCount: 5,
      lobePhase: 0.35,
      lobeAmp: 0.28,
      curveX,
      curveZ,
      taperPow: 1.04,
      uvScaleU: 1.7,
      uvScaleV: 4.5,
      seed: 3,
      capTop: true,
    })
  );

  // 5 flared alpine buttress roots gripping the slope (y = +0.52..+0.85m down to -0.36m)
  appendButtressRootFlares(THREE, barkGeos, {
    rng,
    count: 5,
    trunkRadius: 0.37,
    startYMin: 0.52,
    startYMax: 0.85,
    endY: -0.36,
    reachMin: 0.88,
    reachMax: 1.48,
    rStart: 0.165,
    rEnd: 0.044,
    radialSegments: 6,
    lengthSegments: 5,
    curveX,
    curveZ,
  });

  // 8 gnarled, bare, broken lower deadwood snag branches below the green canopy
  appendDeadSnagBranches(THREE, barkGeos, {
    rng,
    count: 8,
    baseY,
    topY,
    minY: 1.35,
    maxY: 4.15,
    radiusBottom: 0.37,
    radiusTop: 0.038,
    taperPow: 1.04,
    lenMin: 0.48,
    lenMax: 1.24,
    rStartBase: 0.070,
    forkChance: 0.55,
    curveX,
    curveZ,
  });

  // Windward direction for natural asymmetric crown thinning
  const windAng = 2.4;
  // 11 staggered, irregular multi-point branch tiers (y = 3.85m -> 12.60m)
  const whorlCount = 11;
  for (let w = 0; w < whorlCount; w++) {
    const wt = w / (whorlCount - 1); // 0 = bottom whorl, 1 = upper whorl
    // Stagger vertical height irregularly so tiers don't stack like uniform umbrellas
    const wy = clamp(lerp(3.85, 12.60, Math.pow(wt, 0.94)) + (rng() - 0.5) * 0.44, 3.45, 12.75);
    const tv = (wy - baseY) / (topY - baseY);
    const cx = curveX(tv);
    const cz = curveZ(tv);

    const branchesInWhorl = wt < 0.55 ? (rng() < 0.50 ? 5 : 4) : (wt < 0.85 ? 4 : 3);
    // Fuller asymmetric bell-to-spire taper with broader sweeping lower boughs
    const lowerSpread = 1.0 + Math.pow(1.0 - wt, 1.85) * 0.28;
    const crownProfile = Math.pow(1.0 - wt, 0.74) * (0.84 + 0.28 * Math.sin(wt * Math.PI * 1.15));
    const baseBranchLen = lerp(0.76, 3.82, crownProfile) * lowerSpread;
    const whorlYawOffset = w * 1.12 + rng() * 0.65;

    for (let b = 0; b < branchesInWhorl; b++) {
      // Break radial symmetry with golden-ish angular jitter
      const ang = whorlYawOffset + (b / branchesInWhorl) * Math.PI * 2 + (rng() - 0.5) * 0.56;
      // Intentional windward gaps/shortening so silhouette has organic negative space
      const windDot = Math.cos(ang - windAng);
      if (wt > 0.15 && wt < 0.82 && windDot > 0.55 && rng() < 0.22) continue;

      const lobeBias = 0.72 + 0.40 * Math.sin(ang * 3.0 + w * 0.9) + (windDot < 0 ? 0.20 : -0.18);
      const len = baseBranchLen * clamp(lobeBias * (0.78 + rng() * 0.42), 0.54, 1.48);
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);

      const trunkR = lerp(0.24, 0.06, wt);
      const rStart = lerp(0.088, 0.025, wt);
      const rEnd = Math.max(0.011, rStart * 0.22);

      // Irregular droop: heavier sweeping boughs lower down, upturned shoots high up
      const droop = lerp(1.18, 0.08, Math.pow(wt, 0.80)) * (0.82 + rng() * 0.44);
      const tipLift = lerp(0.42, 0.22, wt) * (0.65 + rng() * 0.65);
      const sway = (rng() - 0.5) * 0.42;
      const px = -dz;
      const pz = dx;
      const bY = wy + (rng() - 0.5) * 0.30;

      const pts = [
        new THREE.Vector3(cx + dx * (trunkR * 0.45), bY, cz + dz * (trunkR * 0.45)),
        new THREE.Vector3(cx + dx * len * 0.34 + px * sway * 0.4, bY - droop * 0.52, cz + dz * len * 0.34 + pz * sway * 0.4),
        new THREE.Vector3(cx + dx * len * 0.70 + px * sway * 0.85, bY - droop * 0.94 + tipLift * 0.38, cz + dz * len * 0.70 + pz * sway * 0.85),
        new THREE.Vector3(cx + dx * len + px * sway, bY - droop * 0.80 + tipLift, cz + dz * len + pz * sway),
      ];

      barkGeos.push(createCurvedTubeGeometry(THREE, pts, rStart, rEnd, 6, 4, 0.8, 1.4));

      populateBranchFoliage(THREE, foliageGeos, pts, {
        rng,
        boughScale: lerp(1.30, 0.62, wt) * (0.88 + rng() * 0.26),
        density: lerp(1.10, 0.82, wt),
        heightRatio: wt,
        oliveMix: clamp(0.28 + (wt * 0.24) + (rng() - 0.5) * 0.46, 0.0, 1.0),
      });
    }
  }

  // Crown spire leader tufts reaching ~13.9m
  populateCrownLeader(
    THREE,
    foliageGeos,
    new THREE.Vector3(curveX(1), topY - 0.62, curveZ(1)),
    1.22,
    0.66,
    rng
  );

  const trunkMesh = new THREE.Mesh(mergeBufferGeometries(THREE, barkGeos), materials.bark);
  trunkMesh.name = 'heroPine_trunkAndBranches';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;

  const foliageMesh = new THREE.Mesh(mergeBufferGeometries(THREE, foliageGeos), materials.needles);
  foliageMesh.name = 'heroPine_foliage';
  foliageMesh.castShadow = true;
  foliageMesh.receiveShadow = true;

  group.add(trunkMesh, foliageMesh);
  return group;
}

// ---------------------------------------------------------------------------
// Variant 2: mediumSpruce (~8.8m Fuller Windswept Spruce)
// ---------------------------------------------------------------------------

function buildMediumSpruce(THREE, materials, seed) {
  const rng = createRng(seed + 2003);
  const group = new THREE.Group();
  group.name = 'mediumSpruce';

  const topY = 8.45;
  const baseY = -0.30;
  // Subtle windswept lean toward +X/+Z
  const curveX = (t) => Math.pow(t, 1.45) * 0.34 + Math.sin(t * Math.PI * 1.3 + 0.6) * 0.09;
  const curveZ = (t) => Math.pow(t, 1.35) * 0.14 + Math.sin(t * Math.PI * 0.9 - 0.3) * 0.07;

  const barkGeos = [];
  const foliageGeos = [];

  // Tighter trunk with root skirt to y = -0.30m
  barkGeos.push(
    createTaperedTrunkGeometry(THREE, {
      baseY,
      topY,
      radiusBottom: 0.25,
      radiusTop: 0.032,
      radialSegments: 14,
      heightSegments: 15,
      flareHeight: 1.25,
      flareScale: 1.66,
      lobeCount: 5,
      lobePhase: 1.2,
      lobeAmp: 0.22,
      curveX,
      curveZ,
      taperPow: 1.0,
      uvScaleU: 1.4,
      uvScaleV: 3.2,
      seed: 19,
      capTop: true,
    })
  );

  // 4 flared alpine buttress roots gripping the slope (y = +0.42..+0.70m down to -0.35m)
  appendButtressRootFlares(THREE, barkGeos, {
    rng,
    count: 4,
    trunkRadius: 0.25,
    startYMin: 0.42,
    startYMax: 0.70,
    endY: -0.35,
    reachMin: 0.68,
    reachMax: 1.12,
    rStart: 0.118,
    rEnd: 0.036,
    radialSegments: 6,
    lengthSegments: 5,
    curveX,
    curveZ,
  });

  // 6 gnarled, bare, broken lower deadwood snag branches below the green skirt
  appendDeadSnagBranches(THREE, barkGeos, {
    rng,
    count: 6,
    baseY,
    topY,
    minY: 0.72,
    maxY: 2.15,
    radiusBottom: 0.25,
    radiusTop: 0.032,
    taperPow: 1.0,
    lenMin: 0.36,
    lenMax: 0.92,
    rStartBase: 0.052,
    forkChance: 0.45,
    curveX,
    curveZ,
  });

  // 9 fuller asymmetric whorls starting low down at ~1.25m height (revealing dead snags underneath)
  const whorlCount = 9;
  for (let w = 0; w < whorlCount; w++) {
    const wt = w / (whorlCount - 1);
    const wy = clamp(lerp(1.28, 7.95, wt) + (rng() - 0.5) * 0.38, 1.05, 8.1);
    const tv = (wy - baseY) / (topY - baseY);
    const cx = curveX(tv);
    const cz = curveZ(tv);

    const branchesInWhorl = wt < 0.65 ? 5 : 4;
    // Fuller asymmetric lower skirt to break up uniform narrow-cone silhouette
    const lowerSpread = 1.0 + Math.pow(1.0 - wt, 1.65) * 0.30;
    const crownBell = Math.pow(1.0 - wt, 0.70) * (0.92 + 0.20 * Math.sin(wt * Math.PI));
    const baseBranchLen = lerp(0.58, 3.02, crownBell) * lowerSpread;
    const whorlYawOffset = w * 1.18 + rng() * 0.55;

    for (let b = 0; b < branchesInWhorl; b++) {
      const ang = whorlYawOffset + (b / branchesInWhorl) * Math.PI * 2 + (rng() - 0.5) * 0.50;
      // Windswept asymmetry: fuller on leeward (+X) side with irregular radial lobes
      const windBias = 1.0 + Math.cos(ang - 0.4) * 0.28 + Math.sin(ang * 2.0 + w * 0.8) * 0.24;
      const len = baseBranchLen * clamp(windBias * (0.76 + rng() * 0.42), 0.54, 1.48);
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);

      const trunkR = lerp(0.20, 0.045, wt);
      const rStart = lerp(0.058, 0.018, wt);
      const rEnd = Math.max(0.009, rStart * 0.22);

      // Irregular droop: lower boughs sag naturally to break up uniform stacked-cone rings
      const droop = lerp(1.06, 0.12, wt) * (0.80 + rng() * 0.44);
      const tipLift = lerp(0.32, 0.12, wt);
      const sway = (rng() - 0.5) * 0.28;
      const px = -dz;
      const pz = dx;
      const bY = wy + (rng() - 0.5) * 0.20;

      const pts = [
        new THREE.Vector3(cx + dx * trunkR * 0.4, bY, cz + dz * trunkR * 0.4),
        new THREE.Vector3(cx + dx * len * 0.38 + px * sway * 0.4, bY - droop * 0.58, cz + dz * len * 0.38 + pz * sway * 0.4),
        new THREE.Vector3(cx + dx * len * 0.74 + px * sway * 0.8, bY - droop * 0.96 + tipLift * 0.35, cz + dz * len * 0.74 + pz * sway * 0.8),
        new THREE.Vector3(cx + dx * len + px * sway, bY - droop * 0.86 + tipLift, cz + dz * len + pz * sway),
      ];

      barkGeos.push(createCurvedTubeGeometry(THREE, pts, rStart, rEnd, 5, 4, 0.7, 1.2));

      populateBranchFoliage(THREE, foliageGeos, pts, {
        rng,
        boughScale: lerp(1.12, 0.52, wt) * (0.88 + rng() * 0.24),
        density: lerp(1.18, 0.84, wt),
        heightRatio: wt,
        oliveMix: clamp(0.14 + (wt * 0.16) + (rng() - 0.5) * 0.36, 0.0, 0.85),
      });
    }
  }

  // Irregular pointed spruce apex reaching ~8.95m
  populateCrownLeader(
    THREE,
    foliageGeos,
    new THREE.Vector3(curveX(1), topY - 0.55, curveZ(1)),
    1.02,
    0.54,
    rng
  );

  const trunkMesh = new THREE.Mesh(mergeBufferGeometries(THREE, barkGeos), materials.bark);
  trunkMesh.name = 'mediumSpruce_trunkAndBranches';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;

  const foliageMesh = new THREE.Mesh(mergeBufferGeometries(THREE, foliageGeos), materials.needles);
  foliageMesh.name = 'mediumSpruce_foliage';
  foliageMesh.castShadow = true;
  foliageMesh.receiveShadow = true;

  group.add(trunkMesh, foliageMesh);
  return group;
}

// ---------------------------------------------------------------------------
// Variant 2b: sapling (~4.2m Younger Irregular Alpine Sapling)
// ---------------------------------------------------------------------------

function buildYoungSapling(THREE, materials, seed) {
  const rng = createRng(seed + 2501);
  const group = new THREE.Group();
  group.name = 'sapling';

  const topY = 3.95;
  const baseY = -0.22;
  const curveX = (t) => Math.sin(t * Math.PI * 1.6) * 0.11 + t * 0.08;
  const curveZ = (t) => Math.cos(t * Math.PI * 1.2 - 0.4) * 0.07;

  const barkGeos = [];
  const foliageGeos = [];

  barkGeos.push(
    createTaperedTrunkGeometry(THREE, {
      baseY,
      topY,
      radiusBottom: 0.105,
      radiusTop: 0.018,
      radialSegments: 10,
      heightSegments: 10,
      flareHeight: 0.55,
      flareScale: 1.45,
      lobeCount: 4,
      lobePhase: 0.8,
      lobeAmp: 0.14,
      curveX,
      curveZ,
      taperPow: 1.05,
      uvScaleU: 1.0,
      uvScaleV: 2.0,
      seed: 47,
      capTop: true,
    })
  );

  // Sparse quirky whorls giving young sapling a lively, non-uniform silhouette
  const whorlCount = 6;
  for (let w = 0; w < whorlCount; w++) {
    const wt = w / (whorlCount - 1);
    const wy = clamp(lerp(0.65, 3.55, wt) + (rng() - 0.5) * 0.24, 0.5, 3.65);
    const tv = (wy - baseY) / (topY - baseY);
    const cx = curveX(tv);
    const cz = curveZ(tv);

    const branches = wt < 0.7 ? 4 : 3;
    const baseLen = lerp(1.12, 0.34, Math.pow(wt, 0.85));
    const yawOff = w * 1.35 + rng() * 0.8;

    for (let b = 0; b < branches; b++) {
      const ang = yawOff + (b / branches) * Math.PI * 2 + (rng() - 0.5) * 0.58;
      const len = baseLen * (0.72 + rng() * 0.48);
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const droop = lerp(0.28, -0.04, wt) * (0.7 + rng() * 0.6);

      const pts = [
        new THREE.Vector3(cx + dx * 0.03, wy, cz + dz * 0.03),
        new THREE.Vector3(cx + dx * len * 0.52, wy - droop * 0.55, cz + dz * len * 0.52),
        new THREE.Vector3(cx + dx * len, wy - droop * 0.72 + 0.14, cz + dz * len),
      ];
      barkGeos.push(createCurvedTubeGeometry(THREE, pts, lerp(0.026, 0.011, wt), 0.006, 4, 3, 0.5, 0.8));

      populateBranchFoliage(THREE, foliageGeos, pts, {
        rng,
        boughScale: lerp(0.56, 0.32, wt),
        density: lerp(0.85, 0.65, wt),
        heightRatio: clamp(wt * 0.85 + 0.15, 0, 1),
      });
    }
  }

  populateCrownLeader(
    THREE,
    foliageGeos,
    new THREE.Vector3(curveX(1), topY - 0.32, curveZ(1)),
    0.72,
    0.34,
    rng
  );

  const trunkMesh = new THREE.Mesh(mergeBufferGeometries(THREE, barkGeos), materials.bark);
  trunkMesh.name = 'sapling_trunkAndBranches';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;

  const foliageMesh = new THREE.Mesh(mergeBufferGeometries(THREE, foliageGeos), materials.needles);
  foliageMesh.name = 'sapling_foliage';
  foliageMesh.castShadow = true;
  foliageMesh.receiveShadow = true;

  group.add(trunkMesh, foliageMesh);
  return group;
}

// ---------------------------------------------------------------------------
// Variant 3: brokenSnag (~4.5m splintered dead tree + moss-covered fallen log)
// ---------------------------------------------------------------------------

function buildBrokenSnag(THREE, materials, seed) {
  const rng = createRng(seed + 3007);
  const group = new THREE.Group();
  group.name = 'brokenSnag';

  const baseY = -0.35;
  const breakY = 3.92;
  const leanX = (t) => Math.pow(t, 1.35) * 0.28 + Math.sin(t * Math.PI * 1.4) * 0.06;
  const leanZ = (t) => -Math.pow(t, 1.25) * 0.14;

  const barkGeos = [];
  const mossyBarkGeos = [];
  const heartwoodGeos = [];

  // Standing storm-broken trunk
  barkGeos.push(
    createTaperedTrunkGeometry(THREE, {
      baseY,
      topY: breakY,
      radiusBottom: 0.34,
      radiusTop: 0.24,
      radialSegments: 16,
      heightSegments: 14,
      flareHeight: 1.55,
      flareScale: 1.65,
      lobeCount: 5,
      lobePhase: 0.7,
      lobeAmp: 0.28,
      curveX: leanX,
      curveZ: leanZ,
      taperPow: 0.92,
      uvScaleU: 1.6,
      uvScaleV: 2.0,
      seed: 31,
      capTop: false,
    })
  );

  // Exposed gnarled surface roots arching out and gripping below ground (to y = -0.38m)
  const rootCount = 5;
  for (let i = 0; i < rootCount; i++) {
    const ang = (i / rootCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const reach = 1.05 + rng() * 0.45;
    const px = -dz;
    const pz = dx;
    const sway = (rng() - 0.5) * 0.26;
    const pts = [
      new THREE.Vector3(dx * 0.22, 0.52 + rng() * 0.18, dz * 0.22),
      new THREE.Vector3(dx * reach * 0.42 + px * sway * 0.4, 0.22 + rng() * 0.10, dz * reach * 0.42 + pz * sway * 0.4),
      new THREE.Vector3(dx * reach * 0.78 + px * sway, 0.04, dz * reach * 0.78 + pz * sway),
      new THREE.Vector3(dx * reach + px * sway * 1.1, -0.38, dz * reach + pz * sway * 1.1),
    ];
    mossyBarkGeos.push(createCurvedTubeGeometry(THREE, pts, 0.12, 0.038, 6, 5, 1.0, 1.4));
  }

  // Jagged dead lower branch stubs on the standing snag
  for (let i = 0; i < 4; i++) {
    const sy = 1.35 + i * 0.62 + (rng() - 0.5) * 0.16;
    const tv = (sy - baseY) / (breakY - baseY);
    const sx = leanX(tv);
    const sz = leanZ(tv);
    const ang = i * 2.25 + 0.5 + rng() * 0.4;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const sLen = 0.38 + rng() * 0.48;
    const pts = [
      new THREE.Vector3(sx + dx * 0.18, sy, sz + dz * 0.18),
      new THREE.Vector3(sx + dx * sLen * 0.58, sy - 0.05, sz + dz * sLen * 0.58),
      new THREE.Vector3(sx + dx * sLen, sy - 0.14 + rng() * 0.12, sz + dz * sLen),
    ];
    barkGeos.push(createCurvedTubeGeometry(THREE, pts, 0.072, 0.018, 5, 3, 0.6, 0.6));
  }

  // Peeling bark detail strips curling outward from trunk
  const peelCount = 7;
  for (let i = 0; i < peelCount; i++) {
    const py = lerp(1.15, 3.55, i / (peelCount - 1)) + (rng() - 0.5) * 0.25;
    const tv = (py - baseY) / (breakY - baseY);
    const sx = leanX(tv);
    const sz = leanZ(tv);
    const rTrunk = lerp(0.34, 0.24, tv);
    const ang = i * 1.9 + rng() * 0.6;
    const peelH = 0.42 + rng() * 0.48;
    const peelW = 0.12 + rng() * 0.10;

    const strip = new THREE.PlaneGeometry(peelW, peelH, 1, 3);
    const pos = strip.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const ly = pos.getY(k); // -peelH/2 .. +peelH/2
      const curlT = clamp((ly + peelH * 0.5) / peelH, 0, 1);
      // Curl outward sharply away from trunk at bottom or top edge
      const flareOut = Math.pow(curlT, 1.8) * (0.09 + rng() * 0.05);
      pos.setZ(k, flareOut);
    }
    strip.computeVertexNormals();

    const dummy = new THREE.Object3D();
    dummy.position.set(sx + Math.cos(ang) * (rTrunk + 0.008), py, sz + Math.sin(ang) * (rTrunk + 0.008));
    dummy.lookAt(sx + Math.cos(ang) * (rTrunk + 2.0), py, sz + Math.sin(ang) * (rTrunk + 2.0));
    if (i % 2 === 1) dummy.rotateZ(Math.PI);
    dummy.updateMatrix();
    strip.applyMatrix4(dummy.matrix);
    barkGeos.push(strip);
  }

  // Splintered heartwood top shards (reaching ~4.55m total height)
  const topX = leanX(1);
  const topZ = leanZ(1);
  const shardCount = 13;

  // Inner splintered core cone recess so you never see inside a hollow cylinder
  const coreCap = new THREE.CylinderGeometry(0.11, 0.238, 0.26, 12, 1);
  coreCap.translate(topX, breakY + 0.04, topZ);
  heartwoodGeos.push(coreCap);

  for (let i = 0; i < shardCount; i++) {
    const ang = (i / shardCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
    const isTall = i % 3 === 0 || i === 1;
    const shardH = isTall ? 0.48 + rng() * 0.28 : 0.18 + rng() * 0.26;
    const ringR = 0.14 + rng() * 0.09;
    const sx = topX + Math.cos(ang) * ringR;
    const sz = topZ + Math.sin(ang) * ringR;

    const shard = new THREE.ConeGeometry(0.052 + rng() * 0.025, shardH, 4, 1);
    shard.scale(1.0, 1.0, 0.48); // flattened splinter shard
    const dummy = new THREE.Object3D();
    dummy.position.set(sx, breakY + shardH * 0.44 - 0.08, sz);
    dummy.rotation.set(
      (rng() - 0.5) * 0.22,
      ang + Math.PI * 0.5,
      (rng() - 0.5) * 0.24
    );
    dummy.updateMatrix();
    shard.applyMatrix4(dummy.matrix);
    heartwoodGeos.push(shard);
  }

  // Moss-covered fallen log section resting across the ground beside the snag
  const logPts = [
    new THREE.Vector3(0.55, 0.18, 0.52),
    new THREE.Vector3(1.38, 0.20, 0.68),
    new THREE.Vector3(2.22, 0.17, 0.48),
    new THREE.Vector3(2.96, 0.13, 0.18),
  ];
  mossyBarkGeos.push(createCurvedTubeGeometry(THREE, logPts, 0.23, 0.17, 12, 8, 1.4, 2.0));

  // Splintered heartwood break cap on the near end of the fallen log
  const logStart = logPts[0];
  const logDir = new THREE.Vector3().subVectors(logPts[1], logPts[0]).normalize();
  const logBreakCap = new THREE.CylinderGeometry(0.22, 0.16, 0.16, 10, 1);
  const capDummy = new THREE.Object3D();
  capDummy.position.copy(logStart).addScaledVector(logDir, -0.02);
  capDummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), logDir.clone().negate());
  capDummy.updateMatrix();
  logBreakCap.applyMatrix4(capDummy.matrix);
  heartwoodGeos.push(logBreakCap);

  // Small splinter teeth on the broken fallen-log end
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.3;
    const len = 0.16 + rng() * 0.16;
    const tooth = new THREE.ConeGeometry(0.042, len, 4, 1);
    tooth.scale(1.0, 1.0, 0.5);
    const td = new THREE.Object3D();
    const ortho = new THREE.Vector3(0, Math.cos(a) * 0.12, Math.sin(a) * 0.12);
    td.position.copy(logStart).add(ortho).addScaledVector(logDir, -len * 0.35);
    td.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), logDir.clone().negate());
    td.rotateZ((rng() - 0.5) * 0.28);
    td.updateMatrix();
    tooth.applyMatrix4(td.matrix);
    heartwoodGeos.push(tooth);
  }

  // Far end cap of the fallen log
  const logEnd = logPts[logPts.length - 1];
  const logEndDir = new THREE.Vector3().subVectors(logPts[logPts.length - 1], logPts[logPts.length - 2]).normalize();
  const endCap = new THREE.CylinderGeometry(0.165, 0.165, 0.06, 10, 1);
  const ecDummy = new THREE.Object3D();
  ecDummy.position.copy(logEnd);
  ecDummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), logEndDir);
  ecDummy.updateMatrix();
  endCap.applyMatrix4(ecDummy.matrix);
  heartwoodGeos.push(endCap);

  const trunkMesh = new THREE.Mesh(mergeBufferGeometries(THREE, barkGeos), materials.barkDouble);
  trunkMesh.name = 'brokenSnag_trunk';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;

  const mossyMesh = new THREE.Mesh(mergeBufferGeometries(THREE, mossyBarkGeos), materials.mossyBark);
  mossyMesh.name = 'brokenSnag_rootsAndFallenLog';
  mossyMesh.castShadow = true;
  mossyMesh.receiveShadow = true;

  const heartwoodMesh = new THREE.Mesh(mergeBufferGeometries(THREE, heartwoodGeos), materials.heartwood);
  heartwoodMesh.name = 'brokenSnag_splinteredHeartwood';
  heartwoodMesh.castShadow = true;
  heartwoodMesh.receiveShadow = true;

  group.add(trunkMesh, mossyMesh, heartwoodMesh);
  return group;
}

// ---------------------------------------------------------------------------
// Utility: Count triangles & measure bounding box
// ---------------------------------------------------------------------------

function measureObject(THREE, obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  let triangles = 0;
  let meshes = 0;
  obj.traverse((child) => {
    if (child.isMesh && child.geometry) {
      meshes++;
      const g = child.geometry;
      if (g.index) {
        triangles += g.index.count / 3;
      } else if (g.attributes && g.attributes.position) {
        triangles += g.attributes.position.count / 3;
      }
    }
  });

  return {
    box,
    min: { x: +box.min.x.toFixed(3), y: +box.min.y.toFixed(3), z: +box.min.z.toFixed(3) },
    max: { x: +box.max.x.toFixed(3), y: +box.max.y.toFixed(3), z: +box.max.z.toFixed(3) },
    size: { x: +size.x.toFixed(3), y: +size.y.toFixed(3), z: +size.z.toFixed(3) },
    center: { x: +center.x.toFixed(3), y: +center.y.toFixed(3), z: +center.z.toFixed(3) },
    meshes,
    triangles: Math.round(triangles),
  };
}

// ---------------------------------------------------------------------------
// Shared Golden Hour Foliage & Bark Shader Hooks
// ---------------------------------------------------------------------------

function applyBarkWindShader(THREE, material, options = {}) {
  const windStrength = options.windStrength ?? 1.0;
  const sunDir = options.sunDir
    ? new THREE.Vector3(options.sunDir.x, options.sunDir.y, options.sunDir.z).normalize()
    : new THREE.Vector3(0.58, 0.28, 0.76).normalize();

  const uTime = options.uTime ?? { value: 0.0 };
  const uWindStrength = options.uWindStrength ?? { value: windStrength };
  const uSunDir = options.uSunDir ?? { value: sunDir };

  material.userData.uTime = uTime;
  material.userData.uWindStrength = uWindStrength;
  material.userData.uSunDir = uSunDir;
  material.customProgramCacheKey = () => 'apex-dh29-bark-wind-v1';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uWindStrength = uWindStrength;
    shader.uniforms.uSunDir = uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        varying vec3 vBarkWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 _bAnchor = modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
          _bAnchor = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        #endif
        float _bH = clamp(max(transformed.y, 0.0) * 0.075, 0.0, 1.0);
        float _bSwayAmt = _bH * _bH * 0.14 * uWindStrength;
        float _bPhase = _bAnchor.x * 0.19 + _bAnchor.z * 0.15;
        transformed.x += (sin(uTime * 1.15 + _bPhase) + 0.35 * sin(uTime * 2.1 + _bPhase * 1.7)) * _bSwayAmt;
        transformed.z += (cos(uTime * 0.92 + _bPhase * 1.2) * 0.75) * _bSwayAmt;

        vec3 _bWN = objectNormal;
        #ifdef USE_INSTANCING
          _bWN = mat3(instanceMatrix) * _bWN;
        #endif
        vBarkWorldNormal = normalize(mat3(modelMatrix) * _bWN);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying vec3 vBarkWorldNormal;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Subtle cool spruce-teal shadow lift on unlit side of bark
        float _bSky = clamp(vBarkWorldNormal.y * 0.5 + 0.5, 0.0, 1.0);
        float _bSun = clamp(dot(vBarkWorldNormal, normalize(uSunDir)), 0.0, 1.0);
        vec3 _bCoolShadow = vec3(0.012, 0.026, 0.032) * (0.45 + 0.55 * _bSky) * (1.0 - _bSun * 0.75);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * _bCoolShadow * 1.6;`
      );
  };
}

function applyGoldenHourNeedlesShader(THREE, material, options = {}) {
  const windStrength = options.windStrength ?? 1.0;
  const sunDir = options.sunDir
    ? new THREE.Vector3(options.sunDir.x, options.sunDir.y, options.sunDir.z).normalize()
    : new THREE.Vector3(0.58, 0.28, 0.76).normalize();

  const uTime = options.uTime ?? { value: 0.0 };
  const uWindStrength = options.uWindStrength ?? { value: windStrength };
  const uSunDir = options.uSunDir ?? { value: sunDir };

  material.userData.uTime = uTime;
  material.userData.uWindStrength = uWindStrength;
  material.userData.uSunDir = uSunDir;
  material.customProgramCacheKey = () => 'apex-dh29-spruce-needles-gh-v1';

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.uniforms.uWindStrength = uWindStrength;
    shader.uniforms.uSunDir = uSunDir;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        varying vec3 vGhWorldPos;
        varying vec3 vGhWorldNormal;
        varying float vGhTip;
        varying float vGhHeight;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 _nAnchor = modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
          _nAnchor = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        #endif
        float _nH = clamp(max(transformed.y, 0.0) * 0.075, 0.0, 1.0);
        float _nSwayAmt = _nH * _nH * 0.14 * uWindStrength;
        float _nPhase = _nAnchor.x * 0.19 + _nAnchor.z * 0.15;
        // Exact same base sway as trunk/branches so boughs never detach
        transformed.x += (sin(uTime * 1.15 + _nPhase) + 0.35 * sin(uTime * 2.1 + _nPhase * 1.7)) * _nSwayAmt;
        transformed.z += (cos(uTime * 0.92 + _nPhase * 1.2) * 0.75) * _nSwayAmt;

        // Subtle local needle-tip flutter driven by bough UV.y
        float _nTip = 0.5;
        #ifdef USE_UV
          _nTip = uv.y;
        #endif
        float _flutter = sin(uTime * 2.75 + transformed.x * 2.3 + transformed.y * 1.6 + transformed.z * 2.1 + _nPhase) * 0.022 * _nTip * (0.35 + 0.65 * _nH) * uWindStrength;
        transformed.y += _flutter;
        transformed.x += _flutter * 0.55;

        vGhTip = _nTip;
        vGhHeight = _nH;

        vec4 _ghWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          _ghWp = instanceMatrix * _ghWp;
        #endif
        _ghWp = modelMatrix * _ghWp;
        vGhWorldPos = _ghWp.xyz;

        vec3 _ghWN = objectNormal;
        #ifdef USE_INSTANCING
          _ghWN = mat3(instanceMatrix) * _ghWN;
        #endif
        vGhWorldNormal = normalize(mat3(modelMatrix) * _ghWN);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        varying vec3 vGhWorldPos;
        varying vec3 vGhWorldNormal;
        varying float vGhTip;
        varying float vGhHeight;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Golden Hour Alpine Spruce: Wrap-diffuse + Cool Spruce-Teal Shadow + Backlit Translucency
        vec3 _sDir = normalize(uSunDir);
        vec3 _wN = normalize(gl_FrontFacing ? vGhWorldNormal : -vGhWorldNormal);
        vec3 _vDir = normalize(cameraPosition - vGhWorldPos);

        float _sunDot = dot(_wN, _sDir);
        float _skyUp = clamp(_wN.y * 0.5 + 0.5, 0.0, 1.0);

        // Soft wrap-diffuse around low-angle Golden Hour sun
        float _wrap = clamp((_sunDot + 0.58) / 1.58, 0.0, 1.0);
        float _wrapPow = pow(_wrap, 1.35);
        vec3 _warmSunTint = vec3(1.18, 0.88, 0.44);
        reflectedLight.directDiffuse += diffuseColor.rgb * _warmSunTint * (_wrapPow * 0.24 * (0.45 + 0.55 * vGhHeight));

        // Rich cool deep spruce-teal shadow lift (replaces flat muddy shadow floor)
        float _shadowMask = clamp(1.0 - max(_sunDot, 0.0) * 1.15, 0.0, 1.0);
        float _aoMask = 0.45 + 0.55 * vGhTip;
        vec3 _spruceTeal = vec3(0.016, 0.044, 0.052) * (0.50 + 0.50 * _skyUp);
        reflectedLight.indirectDiffuse += _spruceTeal * _shadowMask * _aoMask * (0.65 + 0.75 * diffuseColor.rgb);

        // Warm olive-gold backlit subsurface translucency when looking toward the low sun
        float _backDot = clamp(dot(_vDir, -_sDir), 0.0, 1.0);
        float _backlit = pow(_backDot, 2.6);
        float _thinness = smoothstep(0.18, 0.96, vGhTip);
        float _sideWrap = clamp(1.0 - abs(_sunDot) * 0.45, 0.25, 1.0);
        vec3 _sssColor = vec3(0.62, 0.46, 0.11);
        reflectedLight.directDiffuse += diffuseColor.rgb * _sssColor * _backlit * _sideWrap * (0.35 + 1.05 * _thinness) * 1.35;

        // Subtle golden rim kiss on upper outer needles facing the sun
        float _rim = pow(clamp(1.0 - abs(dot(_wN, _vDir)), 0.0, 1.0), 2.5);
        float _sunSide = smoothstep(-0.25, 0.65, _sunDot);
        reflectedLight.directDiffuse += vec3(0.42, 0.30, 0.08) * diffuseColor.rgb * _rim * _sunSide * _thinness * 0.45;`
      );
  };
}

// ---------------------------------------------------------------------------
// Main Public Export
// ---------------------------------------------------------------------------

/**
 * Creates a hyper-detailed set of Alpine / Pacific-Northwest forest trail trees.
 *
 * @param {object} THREE - The Three.js module namespace (no bare imports).
 * @param {object} [options] - Optional configuration:
 *   - seed {number} PRNG seed (default 133742)
 *   - barkSize {number} Bark texture resolution (default 1024)
 *   - needleSize {number} Needle bough texture resolution (default 512)
 *   - heartwoodSize {number} Splintered heartwood texture resolution (default 512)
 *   - anisotropy {number} Texture anisotropy (default 8)
 *   - canvasFactory {function(w, h)} Optional custom canvas factory for headless use
 * @returns {{ group, variants, bounds, dispose }}
 */
export function createTrailTrees(THREE, options = {}) {
  const seed = options.seed ?? 133742;

  // Build procedural PBR texture sets
  const barkTex = createBarkTextures(THREE, options);
  const needleTex = createNeedleTextures(THREE, options);
  const heartwoodTex = createHeartwoodTextures(THREE, options);

  const allTextures = [
    barkTex.map,
    barkTex.mossyMap,
    barkTex.normalMap,
    barkTex.roughnessMap,
    needleTex.map,
    needleTex.normalMap,
    heartwoodTex.map,
    heartwoodTex.normalMap,
    heartwoodTex.roughnessMap,
  ];

  // Shared wind & Golden Hour sun uniforms (zero-GC updatable via material.userData)
  const sharedTime = { value: 0.0 };
  const sharedWind = { value: options.windStrength ?? 1.0 };
  const sharedSunDir = {
    value: options.sunDir
      ? new THREE.Vector3(options.sunDir.x, options.sunDir.y, options.sunDir.z).normalize()
      : new THREE.Vector3(0.58, 0.28, 0.76).normalize(),
  };

  // Shared PBR Materials
  const barkMat = new THREE.MeshStandardMaterial({
    name: 'ConiferBarkPBR',
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0, // roughnessMap already encodes matte bark range 0.805–0.965
    metalness: 0.0,
    vertexColors: true,
  });
  applyBarkWindShader(THREE, barkMat, {
    uTime: sharedTime,
    uWindStrength: sharedWind,
    uSunDir: sharedSunDir,
  });

  const barkDoubleMat = new THREE.MeshStandardMaterial({
    name: 'ConiferBarkPeelingPBR',
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const mossyBarkMat = new THREE.MeshStandardMaterial({
    name: 'MossyConiferBarkPBR',
    map: barkTex.mossyMap,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.70, 1.70),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
  });

  const needlesMat = new THREE.MeshStandardMaterial({
    name: 'PineNeedleBoughPBR',
    map: needleTex.map,
    normalMap: needleTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.70,
    metalness: 0.0,
    vertexColors: true,
  });
  applyGoldenHourNeedlesShader(THREE, needlesMat, {
    uTime: sharedTime,
    uWindStrength: sharedWind,
    uSunDir: sharedSunDir,
  });

  const heartwoodMat = new THREE.MeshStandardMaterial({
    name: 'SplinteredHeartwoodPBR',
    map: heartwoodTex.map,
    normalMap: heartwoodTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: heartwoodTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const materials = {
    bark: barkMat,
    barkDouble: barkDoubleMat,
    mossyBark: mossyBarkMat,
    needles: needlesMat,
    heartwood: heartwoodMat,
  };

  // Build the distinct ready-to-place variants
  const heroPine = buildHeroPine(THREE, materials, seed);
  const mediumSpruce = buildMediumSpruce(THREE, materials, seed);
  const sapling = buildYoungSapling(THREE, materials, seed);
  const brokenSnag = buildBrokenSnag(THREE, materials, seed);

  // Cleanly spaced preview arrangement
  heroPine.position.set(0, 0, 0);
  mediumSpruce.position.set(-5.5, 0, 0);
  sapling.position.set(-9.2, 0, 0);
  brokenSnag.position.set(4.5, 0, 0);

  const group = new THREE.Group();
  group.name = 'TrailTreesPreviewGroup';
  group.add(sapling, mediumSpruce, heroPine, brokenSnag);

  const bounds = {
    heroPine: measureObject(THREE, heroPine),
    mediumSpruce: measureObject(THREE, mediumSpruce),
    sapling: measureObject(THREE, sapling),
    brokenSnag: measureObject(THREE, brokenSnag),
    group: measureObject(THREE, group),
  };

  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;

    const seenGeos = new Set();
    group.traverse((child) => {
      if (child.isMesh && child.geometry && !seenGeos.has(child.geometry)) {
        seenGeos.add(child.geometry);
        child.geometry.dispose();
      }
    });

    Object.values(materials).forEach((m) => m.dispose());
    allTextures.forEach((t) => t.dispose());
  }

  return {
    group,
    variants: {
      heroPine,
      mediumSpruce,
      sapling,
      brokenSnag,
    },
    bounds,
    dispose,
  };
}

export default createTrailTrees;
