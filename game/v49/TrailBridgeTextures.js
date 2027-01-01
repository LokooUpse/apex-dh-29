/**
 * TrailBridgeTextures.js
 * 100% offline, deterministic procedural Canvas2D PBR texture generator
 * for North-Shore / alpine DH trail bridges.
 *
 * Exported contract:
 *   export function createTrailBridgePBRSet(THREE, options = {})
 * Returns:
 *   {
 *     plank: { map, normalMap, roughnessMap },
 *     logBark: { map, normalMap, roughnessMap },
 *     rustMetal: { map, normalMap, roughnessMap },
 *     wireMesh: { map, alphaMap, normalMap, roughnessMap },
 *     dustTex,
 *     dispose()
 *   }
 */

// ---------------------------------------------------------------------------
// Deterministic PRNG & seamless periodic noise helpers
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v) {
  const n = Math.round(v);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function quintic(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function hash2Periodic(ix, iy, px, py, seed) {
  const wx = ((ix % px) + px) % px;
  const wy = ((iy % py) + py) % py;
  let h = Math.imul(wx, 374761393) ^ Math.imul(wy, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/**
 * Tileable 2D value noise evaluated on unit domain [0,1) x [0,1)
 * with integer periods (px, py).
 */
function valueNoise2P(u, v, px, py, seed) {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = quintic(x - ix);
  const fy = quintic(y - iy);

  const n00 = hash2Periodic(ix, iy, px, py, seed);
  const n10 = hash2Periodic(ix + 1, iy, px, py, seed);
  const n01 = hash2Periodic(ix, iy + 1, px, py, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, px, py, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

/**
 * Tileable multi-octave fractional Brownian motion.
 */
function fbm2P(u, v, basePx, basePy, octaves, seed, lacunarity = 2, gain = 0.5) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2P(u, v, px, py, seed + i * 977);
    norm += amp;
    amp *= gain;
    px *= lacunarity;
    py *= lacunarity;
  }
  return sum / (norm || 1);
}

/**
 * Shortest wrapped delta on unit torus [-0.5, 0.5].
 */
function wrappedDelta(a, b) {
  let d = a - b;
  if (d > 0.5) d -= 1;
  else if (d < -0.5) d += 1;
  return d;
}

// ---------------------------------------------------------------------------
// Canvas & Three.js texture helpers
// ---------------------------------------------------------------------------

function makeCanvas(width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function finalizeTexture(THREE, canvas, { isColor = false, wrap = null } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  const wrapMode = wrap != null ? wrap : THREE.RepeatWrapping;
  tex.wrapS = wrapMode;
  tex.wrapT = wrapMode;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (isColor) {
    if ('SRGBColorSpace' in THREE) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if ('sRGBEncoding' in THREE) {
      tex.encoding = THREE.sRGBEncoding;
    }
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a seamless tangent-space OpenGL normal map canvas (+X right, +Y up, +Z out)
 * from a tileable Float32Array heightmap using a 3x3 Sobel kernel.
 */
function buildNormalCanvasFromHeight(height, width, heightPx, strength) {
  const canvas = makeCanvas(width, heightPx);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;

  for (let y = 0; y < heightPx; y++) {
    const ym = y === 0 ? heightPx - 1 : y - 1;
    const yp = y === heightPx - 1 ? 0 : y + 1;
    const rowM = ym * width;
    const rowC = y * width;
    const rowP = yp * width;

    for (let x = 0; x < width; x++) {
      const xm = x === 0 ? width - 1 : x - 1;
      const xp = x === width - 1 ? 0 : x + 1;

      const tl = height[rowM + xm];
      const t = height[rowM + x];
      const tr = height[rowM + xp];
      const l = height[rowC + xm];
      const r = height[rowC + xp];
      const bl = height[rowP + xm];
      const b = height[rowP + x];
      const br = height[rowP + xp];

      // dH/dU = right - left; dH/dV (V up) = top - bottom
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr); // already inverted for +Y up normal

      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (rowC + x) * 4;
      data[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function buildGrayCanvasFromFloat(buf, width, heightPx) {
  const canvas = makeCanvas(width, heightPx);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;
  const total = width * heightPx;
  for (let i = 0; i < total; i++) {
    const b = clampByte(buf[i] * 255);
    const idx = i * 4;
    data[idx] = b;
    data[idx + 1] = b;
    data[idx + 2] = b;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// 1. PLANK — Rough-sawn weathered alpine larch/cedar timber
// ---------------------------------------------------------------------------

function generatePlankPBR(THREE, size, seed, allTextures) {
  const rand = mulberry32(seed + 101);
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aData = albedoImg.data;

  const total = size * size;
  const height = new Float32Array(total);
  const rough = new Float32Array(total);

  // Place 3 cracked knots safely away from seams
  const knots = [];
  for (let i = 0; i < 3; i++) {
    knots.push({
      u: 0.2 + i * 0.3 + (rand() - 0.5) * 0.08,
      v: 0.22 + rand() * 0.56,
      rx: 0.032 + rand() * 0.022,
      ry: 0.048 + rand() * 0.03,
      strength: 0.8 + rand() * 0.4,
      crackAngle: (rand() - 0.5) * 0.5,
    });
  }

  // Longitudinal drying check splits
  const checks = [];
  for (let i = 0; i < 3; i++) {
    checks.push({
      uStart: rand(),
      length: 0.22 + rand() * 0.36,
      vCenter: 0.14 + rand() * 0.72,
      width: 0.002 + rand() * 0.0025,
      wobbleSeed: seed + 551 + i * 73,
    });
  }

  // Circular saw arc passes (subtle kerf striations across the plank)
  const sawCenters = [];
  const passCount = 6;
  for (let i = 0; i < passCount; i++) {
    sawCenters.push({
      u: (i + 0.5) / passCount + (rand() - 0.5) * 0.04,
      v: rand() < 0.5 ? -0.45 - rand() * 0.2 : 1.45 + rand() * 0.2,
      radius: 0.65 + rand() * 0.25,
      freq: 220 + rand() * 60,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;

    // Slight plank edge darkening/bevel near top & bottom seams
    const edgeDist = Math.min(v, 1 - v);
    const edgeBevel = smoothstep(0.0, 0.045, edgeDist);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pIdx = y * size + x;

      // Macro domain warp for cathedral wood grain
      const warpLow = fbm2P(u, v, 2, 4, 4, seed + 11) - 0.5;
      const warpMid = fbm2P(u, v, 4, 12, 3, seed + 37) - 0.5;

      // Knot displacement & masking
      let knotMask = 0;
      let knotRing = 0;
      let knotCrack = 0;
      let knotFlow = 0;
      for (let k = 0; k < knots.length; k++) {
        const kn = knots[k];
        const du = wrappedDelta(u, kn.u) / kn.rx;
        const dv = (v - kn.v) / kn.ry;
        const dist = Math.sqrt(du * du + dv * dv);
        if (dist < 2.8) {
          // Grain flows around knot
          const push = Math.exp(-dist * dist * 0.55) * 0.16 * kn.strength;
          knotFlow += (dv >= 0 ? 1 : -1) * push;
        }
        if (dist < 1.25) {
          const core = 1 - smoothstep(0.15, 1.15, dist);
          knotMask = Math.max(knotMask, core);
          // Tight concentric knot rings
          knotRing = Math.max(knotRing, Math.sin(dist * 26.0 + warpMid * 2.5) * 0.5 + 0.5);
          // Radial star checking cracks inside knot
          const ang = Math.atan2(dv, du) + kn.crackAngle;
          const crackA = Math.abs(Math.sin(ang * 2.0));
          const crackB = Math.abs(Math.sin(ang * 3.0 + 0.8));
          const cHit = (crackA < 0.12 || crackB < 0.08) ? 1 : 0;
          const cFade = (1 - smoothstep(0.05, 0.92, dist)) * smoothstep(0.02, 0.15, dist);
          knotCrack = Math.max(knotCrack, cHit * cFade);
        }
      }

      // Deep cathedral growth rings
      const vCathedral = v + warpLow * 0.24 + warpMid * 0.06 + knotFlow;
      const uRing = Math.sin((u + warpLow * 0.15) * Math.PI * 2) * 0.5 + 0.5;
      const ringCoord = Math.abs(vCathedral - 0.5) * 18.0 + uRing * 3.2 + warpLow * 3.5;
      const ringWave = Math.sin(ringCoord * Math.PI * 2);
      // Latewood = sharp recessed dark bands
      const latewood = smoothstep(0.28, 0.94, ringWave * 0.5 + 0.5);

      // High-frequency longitudinal rough-sawn wood fibers & vessel pores
      const fiber = fbm2P(u, v, 8, 96, 3, seed + 193);
      const fineStreak = valueNoise2P(u, v, 16, 192, seed + 257);
      const pores = smoothstep(0.76, 0.96, valueNoise2P(u, v, 24, 160, seed + 307));

      // Circular saw kerf striations
      let sawKerf = 0;
      for (let s = 0; s < sawCenters.length; s++) {
        const sc = sawCenters[s];
        const du = wrappedDelta(u, sc.u);
        const dv = v - sc.v;
        const r = Math.sqrt(du * du + dv * dv);
        const band = Math.exp(-Math.pow((r - sc.radius) * 14.0, 2));
        if (band > 0.02) {
          sawKerf += band * Math.sin(r * sc.freq + warpMid * 1.4);
        }
      }
      sawKerf = Math.max(-1, Math.min(1, sawKerf)) * 0.5 + 0.5;
      const sawTooth = (sawKerf - 0.5) * 0.14;

      // Longitudinal drying check cracks
      let checkMask = 0;
      for (let c = 0; c < checks.length; c++) {
        const ck = checks[c];
        const du = wrappedDelta(u, ck.uStart);
        if (Math.abs(du) < ck.length * 0.5) {
          const endFade = smoothstep(0, 0.07, ck.length * 0.5 - Math.abs(du));
          const wob = (valueNoise2P(u, ck.vCenter, 10, 4, ck.wobbleSeed) - 0.5) * 0.012;
          const distV = Math.abs(v - (ck.vCenter + wob));
          const crack = (1 - smoothstep(ck.width * 0.2, ck.width, distV)) * endFade;
          checkMask = Math.max(checkMask, crack);
        }
      }

      // Central MTB tire-wear band (rubber/mud burnish along v ~ 0.5)
      const tireNoise = fbm2P(u, v, 4, 8, 3, seed + 409);
      const tireCenter = 0.5 + (valueNoise2P(u, 0.5, 3, 2, seed + 419) - 0.5) * 0.06;
      const tireDist = Math.abs(v - tireCenter);
      const tireBand = (1 - smoothstep(0.11, 0.25, tireDist)) * (0.62 + tireNoise * 0.38);

      // Damp velvety olive-green moss encroaching near outer plank ends & edges
      const mossNoise = fbm2P(u, v, 6, 6, 4, seed + 521);
      const mossDetail = fbm2P(u, v, 24, 24, 3, seed + 563);
      const endProx = Math.max(smoothstep(0.22, 0.0, u), smoothstep(0.78, 1.0, u));
      const sideProx = Math.max(smoothstep(0.16, 0.0, v), smoothstep(0.84, 1.0, v));
      const mossZone = Math.max(endProx * 1.05, sideProx * 0.72);
      const mossMask = clamp01(smoothstep(0.46, 0.78, mossZone * 0.9 + mossNoise * 0.62 - 0.22));
      const mossTuft = mossMask * (0.45 + mossDetail * 0.55);

      // Base weathered alpine larch/cedar color palette
      // Earlywood: warm weathered golden-taupe; Latewood: deeper cinnamon-umber
      const weatherVar = fbm2P(u, v, 3, 5, 3, seed + 613);
      let r = lerp(146, 98, latewood);
      let g = lerp(112, 72, latewood);
      let b = lerp(79, 49, latewood);

      // Blend silvery-grey alpine sun-bleaching patchiness
      const bleach = smoothstep(0.42, 0.82, weatherVar) * 0.36;
      r = lerp(r, 128, bleach);
      g = lerp(g, 118, bleach);
      b = lerp(b, 104, bleach);

      // Fiber & saw kerf micro-shading
      const microTone = (fiber - 0.5) * 26 + (fineStreak - 0.5) * 18 + sawTooth * 42;
      r += microTone;
      g += microTone * 0.92;
      b += microTone * 0.82;

      // Vessel pores darken slightly
      r -= pores * 22;
      g -= pores * 20;
      b -= pores * 17;

      // Knot color (darker dense amber-espresso heartwood)
      if (knotMask > 0.001) {
        const kr = lerp(52, 86, knotRing);
        const kg = lerp(34, 58, knotRing);
        const kb = lerp(22, 36, knotRing);
        r = lerp(r, kr, knotMask * 0.9);
        g = lerp(g, kg, knotMask * 0.9);
        b = lerp(b, kb, knotMask * 0.9);
      }

      // Deep dark cracks & checks
      const crackTotal = Math.max(knotCrack, checkMask);
      r = lerp(r, 22, crackTotal * 0.92);
      g = lerp(g, 17, crackTotal * 0.92);
      b = lerp(b, 13, crackTotal * 0.92);

      // Subtle darker rubber/mud MTB tire-wear band along central zone
      const mudTint = smoothstep(0.28, 0.72, tireNoise);
      const tireR = lerp(52, 68, mudTint);
      const tireG = lerp(45, 56, mudTint);
      const tireB = lerp(38, 43, mudTint);
      r = lerp(r, tireR, tireBand * 0.44);
      g = lerp(g, tireG, tireBand * 0.44);
      b = lerp(b, tireB, tireBand * 0.44);

      // Velvety olive-green moss encroaching at outer plank ends/edges
      if (mossMask > 0.001) {
        const mr = lerp(46, 84, mossDetail);
        const mg = lerp(64, 108, mossDetail);
        const mb = lerp(28, 48, mossDetail);
        r = lerp(r, mr, mossMask * 0.88);
        g = lerp(g, mg, mossMask * 0.88);
        b = lerp(b, mb, mossMask * 0.88);
      }

      // Subtle AO near plank seam edges
      const seamAO = 0.76 + 0.24 * edgeBevel;
      r *= seamAO;
      g *= seamAO;
      b *= seamAO;

      const idx4 = pIdx * 4;
      aData[idx4] = clampByte(r);
      aData[idx4 + 1] = clampByte(g);
      aData[idx4 + 2] = clampByte(b);
      aData[idx4 + 3] = 255;

      // Heightmap: wood grain + rough fibers + saw kerf + knot depression + moss tufts
      let h = 0.56
        - latewood * 0.14
        + (fiber - 0.5) * 0.18
        + (fineStreak - 0.5) * 0.09
        - pores * 0.12
        + sawTooth * 0.26;
      h = lerp(h, 0.42 + knotRing * 0.08, knotMask * 0.7);
      h -= crackTotal * 0.42;
      h -= tireBand * 0.05; // slightly compressed tire track
      h += mossTuft * 0.14;
      h *= (0.85 + 0.15 * edgeBevel);
      height[pIdx] = clamp01(h);

      // Roughness: 0.68 on worn smooth tire line up to 0.96 on mossy/rough edges
      let rg = 0.86 - (1 - latewood) * 0.04 + (fiber - 0.5) * 0.06;
      rg = lerp(rg, 0.68 + mudTint * 0.04, tireBand * 0.85);
      rg = lerp(rg, 0.96, mossMask * 0.92);
      rg = lerp(rg, 0.95, crackTotal * 0.7);
      rg = lerp(rg, 0.94, (1 - edgeBevel) * 0.7);
      rg = Math.max(0.68, Math.min(0.96, rg));
      rough[pIdx] = rg;
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, size, 3.8);
  const roughCanvas = buildGrayCanvasFromFloat(rough, size, size);

  const map = finalizeTexture(THREE, albedoCanvas, { isColor: true });
  const normalMap = finalizeTexture(THREE, normalCanvas, { isColor: false });
  const roughnessMap = finalizeTexture(THREE, roughCanvas, { isColor: false });

  allTextures.push(map, normalMap, roughnessMap);
  return { map, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 2. LOG BARK — Peeled/semi-barked cedar support log (stringers & posts)
// ---------------------------------------------------------------------------

function generateLogBarkPBR(THREE, size, seed, allTextures) {
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aData = albedoImg.data;

  const total = size * size;
  const height = new Float32Array(total);
  const rough = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pIdx = y * size + x;

      // Vertical fibrous cedar grain & bark patch distribution
      const warp = (fbm2P(u, v, 4, 2, 4, seed + 1009) - 0.5) * 0.12;
      const patchField = fbm2P(u + warp * 0.4, v, 5, 3, 4, seed + 1033);
      const patchEdgeNoise = fbm2P(u, v, 16, 8, 3, seed + 1061);
      // ~50% remaining rugged bark islands over peeled cedar heartwood
      const barkRaw = patchField + (patchEdgeNoise - 0.5) * 0.24;
      const barkMask = smoothstep(0.46, 0.55, barkRaw);
      // Dark amber cambium residue border where bark was stripped
      const cambiumRim = smoothstep(0.39, 0.47, barkRaw) * (1 - barkMask);

      // Peeled cedar inner wood (vertical stringy fibers)
      const woodFiber = fbm2P(u + warp * 0.3, v, 48, 6, 4, seed + 1091);
      const woodFine = valueNoise2P(u, v, 144, 16, seed + 1123);
      const woodStreak = fbm2P(u, v, 12, 4, 3, seed + 1151);

      let wr = lerp(136, 98, woodStreak);
      let wg = lerp(104, 73, woodStreak);
      let wb = lerp(74, 51, woodStreak);
      const wMod = (woodFiber - 0.5) * 34 + (woodFine - 0.5) * 18;
      wr += wMod;
      wg += wMod * 0.9;
      wb += wMod * 0.8;

      // Warm reddish-amber cambium border
      wr = lerp(wr, 98, cambiumRim * 0.72);
      wg = lerp(wg, 62, cambiumRim * 0.72);
      wb = lerp(wb, 36, cambiumRim * 0.72);

      // Deeply furrowed cedar bark plates
      const furrowWarp = (fbm2P(u, v, 6, 3, 3, seed + 1187) - 0.5) * 0.06;
      const furrowField = fbm2P(u + furrowWarp, v, 24, 5, 4, seed + 1217);
      const ridgeShape = Math.abs(Math.sin((u + furrowWarp) * Math.PI * 30 + furrowField * 4.5));
      const barkFurrow = smoothstep(0.18, 0.86, ridgeShape);
      const barkMicro = fbm2P(u, v, 64, 24, 3, seed + 1249);
      const lichen = smoothstep(0.74, 0.89, fbm2P(u, v, 14, 14, 3, seed + 1283)) * barkFurrow;

      let br = lerp(42, 92, barkFurrow) + (barkMicro - 0.5) * 20;
      let bg = lerp(31, 66, barkFurrow) + (barkMicro - 0.5) * 16;
      let bb = lerp(24, 48, barkFurrow) + (barkMicro - 0.5) * 12;

      // Subtle sage-grey alpine lichen flecks on exposed bark ridges
      br = lerp(br, 118, lichen * 0.55);
      bg = lerp(bg, 128, lichen * 0.55);
      bb = lerp(bb, 98, lichen * 0.55);

      const r = lerp(wr, br, barkMask);
      const g = lerp(wg, bg, barkMask);
      const b = lerp(wb, bb, barkMask);

      const idx4 = pIdx * 4;
      aData[idx4] = clampByte(r);
      aData[idx4 + 1] = clampByte(g);
      aData[idx4 + 2] = clampByte(b);
      aData[idx4 + 3] = 255;

      // Strong stepped height between peeled cedar and rugged bark plates
      const woodH = 0.28 + (woodFiber - 0.5) * 0.16 + (woodFine - 0.5) * 0.08;
      const barkH = 0.52 + barkFurrow * 0.36 + (barkMicro - 0.5) * 0.12 + cambiumRim * 0.06;
      height[pIdx] = clamp01(lerp(woodH, barkH, barkMask));

      const woodR = 0.80 + (1 - woodFiber) * 0.08 - cambiumRim * 0.08;
      const barkR = 0.90 + (1 - barkFurrow) * 0.08;
      rough[pIdx] = Math.max(0.66, Math.min(0.98, lerp(woodR, barkR, barkMask)));
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, size, 5.2);
  const roughCanvas = buildGrayCanvasFromFloat(rough, size, size);

  const map = finalizeTexture(THREE, albedoCanvas, { isColor: true });
  const normalMap = finalizeTexture(THREE, normalCanvas, { isColor: false });
  const roughnessMap = finalizeTexture(THREE, roughCanvas, { isColor: false });

  allTextures.push(map, normalMap, roughnessMap);
  return { map, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 3. RUST METAL — Dark oxidized forged iron/steel with orange-brown rust pitting
// ---------------------------------------------------------------------------

function generateRustMetalPBR(THREE, size, seed, allTextures) {
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aData = albedoImg.data;

  const total = size * size;
  const height = new Float32Array(total);
  const rough = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pIdx = y * size + x;

      // Forged hammer peen & mill scale undulation
      const peen = fbm2P(u, v, 8, 8, 4, seed + 2003);
      const microBrush = fbm2P(u, v, 32, 8, 3, seed + 2029);

      // Multi-stage rust corrosion mask
      const rustBase = fbm2P(u, v, 5, 5, 5, seed + 2053);
      const rustDetail = fbm2P(u, v, 20, 20, 4, seed + 2081);
      const rustScore = rustBase * 0.68 + rustDetail * 0.32;

      const patinaMask = smoothstep(0.36, 0.56, rustScore);
      const orangeRustMask = smoothstep(0.54, 0.74, rustScore);
      const brightRustMask = smoothstep(0.70, 0.88, rustDetail * 0.6 + rustBase * 0.4);

      // Crisp corrosion pitting craters inside rusted zones
      const pitNoise = fbm2P(u, v, 28, 28, 3, seed + 2113);
      const pitMask = smoothstep(0.60, 0.85, pitNoise) * (0.25 + 0.75 * patinaMask);

      // Dark forged iron/steel base
      let r = lerp(46, 76, peen) + (microBrush - 0.5) * 14;
      let g = lerp(48, 78, peen) + (microBrush - 0.5) * 14;
      let b = lerp(52, 84, peen) + (microBrush - 0.5) * 14;

      // Deep dark brown-black iron oxide patina
      r = lerp(r, 64, patinaMask * 0.75);
      g = lerp(g, 42, patinaMask * 0.75);
      b = lerp(b, 32, patinaMask * 0.75);

      // Burnt sienna / orange-brown rust
      r = lerp(r, 128, orangeRustMask * 0.9);
      g = lerp(g, 62, orangeRustMask * 0.9);
      b = lerp(b, 28, orangeRustMask * 0.9);

      // Active flaky ochre-orange highlights
      r = lerp(r, 174, brightRustMask * 0.65);
      g = lerp(g, 88, brightRustMask * 0.65);
      b = lerp(b, 34, brightRustMask * 0.65);

      // Darken inside deep corrosion pits
      r *= (1 - pitMask * 0.35);
      g *= (1 - pitMask * 0.38);
      b *= (1 - pitMask * 0.40);

      const idx4 = pIdx * 4;
      aData[idx4] = clampByte(r);
      aData[idx4 + 1] = clampByte(g);
      aData[idx4 + 2] = clampByte(b);
      aData[idx4 + 3] = 255;

      // Height: forged undulation + flaking rust lift + recessed pitting craters
      let h = 0.62 + (peen - 0.5) * 0.16 + (microBrush - 0.5) * 0.06;
      h += orangeRustMask * 0.09 + brightRustMask * 0.05;
      h -= pitMask * 0.28;
      height[pIdx] = clamp01(h);

      // Roughness strictly in 0.42–0.85
      let rg = 0.42 + (1 - peen) * 0.10;
      rg = lerp(rg, 0.66, patinaMask);
      rg = lerp(rg, 0.80, orangeRustMask);
      rg = lerp(rg, 0.85, Math.max(brightRustMask, pitMask));
      rough[pIdx] = Math.max(0.42, Math.min(0.85, rg));
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, size, 4.0);
  const roughCanvas = buildGrayCanvasFromFloat(rough, size, size);

  const map = finalizeTexture(THREE, albedoCanvas, { isColor: true });
  const normalMap = finalizeTexture(THREE, normalCanvas, { isColor: false });
  const roughnessMap = finalizeTexture(THREE, roughCanvas, { isColor: false });

  allTextures.push(map, normalMap, roughnessMap);
  return { map, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 4. WIRE MESH — 512x512 galvanized diamond anti-slip traction mesh
// ---------------------------------------------------------------------------

function generateWireMeshPBR(THREE, seed, allTextures) {
  const size = 512;
  const albedoCanvas = makeCanvas(size, size);
  const albedoCtx = albedoCanvas.getContext('2d');
  const albedoImg = albedoCtx.createImageData(size, size);
  const aData = albedoImg.data;

  const total = size * size;
  const height = new Float32Array(total);
  const alpha = new Float32Array(total);
  const rough = new Float32Array(total);

  // Seamless periodic diamond lattice: repeatX x repeatY cells
  const cellsX = 10;
  const cellsY = 8;
  const halfWire = 0.085; // relative to diamond diagonal distance

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pIdx = y * size + x;

      // Two perpendicular diagonal waves form crisp seamless diamonds
      const gx = u * cellsX;
      const gy = v * cellsY;
      const d1 = Math.abs(((gx + gy) % 1 + 1) % 1 - 0.5) * 2; // 0 at wire center, 1 at diamond center
      const d2 = Math.abs(((gx - gy) % 1 + 1) % 1 - 0.5) * 2;

      const s1 = d1;
      const s2 = d2;
      const dMin = Math.min(s1, s2);

      // Anti-aliased crisp alpha edge
      const aa = 0.018;
      const aMask = 1 - smoothstep(halfWire - aa, halfWire + aa, dMin);
      alpha[pIdx] = aMask;

      // Cylindrical cross-section profile for each strand + subtle woven twist bump at intersections
      const n1 = Math.max(0, 1 - (s1 / halfWire) * (s1 / halfWire));
      const n2 = Math.max(0, 1 - (s2 / halfWire) * (s2 / halfWire));
      const z1 = Math.sqrt(n1);
      const z2 = Math.sqrt(n2);

      // Alternate over/under weave at diamond crossings
      const parity = (Math.floor(gx + gy) + Math.floor(gx - gy)) & 1;
      const over1 = parity === 0 ? 1.0 : 0.86;
      const over2 = parity === 0 ? 0.86 : 1.0;
      const strandH = Math.max(z1 * over1, z2 * over2);

      // Galvanized zinc spangle & faint weathering / rust speckling at crossings
      const spangle = fbm2P(u, v, 32, 32, 3, seed + 3001);
      const rustSpec = smoothstep(0.68, 0.88, fbm2P(u, v, 14, 14, 3, seed + 3037));
      const isCross = smoothstep(halfWire * 1.4, halfWire * 0.2, Math.max(s1, s2));

      let r = lerp(142, 198, spangle * 0.65 + strandH * 0.35);
      let g = lerp(146, 202, spangle * 0.65 + strandH * 0.35);
      let b = lerp(152, 208, spangle * 0.65 + strandH * 0.35);

      // Subtle rusty/oxidized grit near wire intersections
      const ox = rustSpec * (0.35 + 0.65 * isCross);
      r = lerp(r, 118, ox * 0.65);
      g = lerp(g, 76, ox * 0.65);
      b = lerp(b, 48, ox * 0.65);

      // Keep background dark-neutral (rgb won't bleed during mipmapping)
      if (aMask < 0.01) {
        r = 128;
        g = 132;
        b = 136;
      }

      const idx4 = pIdx * 4;
      aData[idx4] = clampByte(r);
      aData[idx4 + 1] = clampByte(g);
      aData[idx4 + 2] = clampByte(b);
      aData[idx4 + 3] = 255;

      height[pIdx] = clamp01(aMask * (0.28 + strandH * 0.72));
      rough[pIdx] = Math.max(0.36, Math.min(0.84, lerp(0.42 + (1 - spangle) * 0.14, 0.78, ox)));
    }
  }

  albedoCtx.putImageData(albedoImg, 0, 0);
  const alphaCanvas = buildGrayCanvasFromFloat(alpha, size, size);
  const normalCanvas = buildNormalCanvasFromHeight(height, size, size, 4.4);
  const roughCanvas = buildGrayCanvasFromFloat(rough, size, size);

  const map = finalizeTexture(THREE, albedoCanvas, { isColor: true });
  const alphaMap = finalizeTexture(THREE, alphaCanvas, { isColor: false });
  const normalMap = finalizeTexture(THREE, normalCanvas, { isColor: false });
  const roughnessMap = finalizeTexture(THREE, roughCanvas, { isColor: false });

  allTextures.push(map, alphaMap, normalMap, roughnessMap);
  return { map, alphaMap, normalMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 5. DUST TEX — 128x128 soft warm sawdust / dried-mud grit puff sprite
// ---------------------------------------------------------------------------

function generateDustSprite(THREE, seed, allTextures) {
  const size = 128;
  const rand = mulberry32(seed + 4001);
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // 5 soft organic sub-puffs inside the sprite for billowing silhouette
  const puffs = [];
  for (let i = 0; i < 5; i++) {
    const ang = (i / 5) * Math.PI * 2 + rand() * 0.8;
    const rad = i === 0 ? 0.0 : 0.12 + rand() * 0.14;
    puffs.push({
      cx: 0.5 + Math.cos(ang) * rad,
      cy: 0.5 + Math.sin(ang) * rad,
      r: i === 0 ? 0.34 : 0.22 + rand() * 0.09,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;

      const dx0 = u - 0.5;
      const dy0 = v - 0.5;
      const dEdge = Math.sqrt(dx0 * dx0 + dy0 * dy0) * 2; // 0 center, 1 inscribed edge
      const outerClamp = 1 - smoothstep(0.62, 0.98, dEdge);

      let density = 0;
      for (let i = 0; i < puffs.length; i++) {
        const pf = puffs[i];
        const dx = u - pf.cx;
        const dy = v - pf.cy;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const lobe = 1 - smoothstep(0.0, pf.r, dist);
        density = Math.max(density, lobe * lobe);
      }

      const n = fbm2P(u, v, 4, 4, 3, seed + 4027);
      const grit = valueNoise2P(u, v, 32, 32, seed + 4057);

      const alpha = clamp01(density * outerClamp * (0.65 + n * 0.55));

      // Warm sunlit sawdust / dried-mud ochre tone
      const r = lerp(168, 214, n * 0.7 + grit * 0.3);
      const g = lerp(132, 176, n * 0.7 + grit * 0.3);
      const b = lerp(92, 128, n * 0.7 + grit * 0.3);

      const idx4 = (y * size + x) * 4;
      data[idx4] = clampByte(r);
      data[idx4 + 1] = clampByte(g);
      data[idx4 + 2] = clampByte(b);
      data[idx4 + 3] = clampByte(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Subtle fine grit specks near center
  for (let i = 0; i < 42; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand()) * size * 0.34;
    const px = size * 0.5 + Math.cos(ang) * rad;
    const py = size * 0.5 + Math.sin(ang) * rad;
    const pr = 0.6 + rand() * 1.4;
    ctx.fillStyle = `rgba(${108 + Math.floor(rand() * 44)}, ${82 + Math.floor(rand() * 34)}, ${52 + Math.floor(rand() * 24)}, ${(0.18 + rand() * 0.28).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  const dustTex = finalizeTexture(THREE, canvas, {
    isColor: true,
    wrap: THREE.ClampToEdgeWrapping,
  });
  allTextures.push(dustTex);
  return dustTex;
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

export function createTrailBridgePBRSet(THREE, options = {}) {
  const textureSize = Math.max(64, Math.round(options.textureSize || 1024));
  const seed = Number.isFinite(options.seed) ? (options.seed | 0) : 29203;
  const allTextures = [];

  const plank = generatePlankPBR(THREE, textureSize, seed, allTextures);
  const logBark = generateLogBarkPBR(THREE, textureSize, seed, allTextures);
  const rustMetal = generateRustMetalPBR(THREE, textureSize, seed, allTextures);
  const wireMesh = generateWireMeshPBR(THREE, seed, allTextures);
  const dustTex = generateDustSprite(THREE, seed, allTextures);

  return {
    plank,
    logBark,
    rustMetal,
    wireMesh,
    dustTex,
    dispose() {
      for (let i = 0; i < allTextures.length; i++) {
        if (allTextures[i] && typeof allTextures[i].dispose === 'function') {
          allTextures[i].dispose();
        }
      }
      allTextures.length = 0;
    },
  };
}
