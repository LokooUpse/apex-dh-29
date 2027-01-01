/**
 * TrailBridgeModule.js
 * Hyper-detailed procedural Pacific Northwest "North-Shore" wooden MTB bridge.
 *
 * Pure ES module — ZERO bare 'three' imports. Pass the THREE namespace to createTrailBridge().
 *
 * Usage:
 *   import { createTrailBridge } from './TrailBridgeModule.js';
 *   const { group, variants, bounds, dispose } = createTrailBridge(THREE, { includeHandrail: true });
 *   scene.add(group);
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

const BRIDGE_DEFAULTS = {
  length: 6.4,          // z = -3.2 to +3.2
  deckWidth: 1.45,      // x = -0.725 to +0.725
  deckHeight: 1.05,     // elevated center span top surface Y
  rampLength: 1.8,      // entry & exit ramp length each
  footDepth: -0.6,      // support bent posts extend down to y = -0.60m
  stringerRadius: 0.11, // heavy peeled-log longitudinal stringers
  plankCount: 38,       // ~38 individual cedar deck planks
  plankLength: 1.45,    // X width
  plankDepth: 0.14,     // Z chord
  plankThickness: 0.045,// Y thickness
  meshWidth: 0.75,      // galvanized traction wire strip width
  includeHandrail: true,
  handrailSide: 1,      // +1 = +X side, -1 = -X side
  handrailHeight: 0.78, // low rustic MTB bar-clearance rail above deck
  seed: 20260405,
};

// ---------------------------------------------------------------------------
// Deterministic PRNG & Periodic 2D Noise Helpers
// ---------------------------------------------------------------------------

function createRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2Periodic(ix, iy, px, py, seed) {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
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

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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

function fbmPeriodic(u, v, baseFreqX, baseFreqY, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoisePeriodic(u * fx, v * fy, fx, fy, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

function buildWrappedNormalCanvas(heightField, width, height, strength = 2.8) {
  const { canvas, ctx } = makeCanvas(width, height);
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const hAt = (x, y) => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return heightField[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Wrapped 3x3 Sobel filter
      const tl = hAt(x - 1, y - 1);
      const tc = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const ml = hAt(x - 1, y);
      const mr = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const bc = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const dz = 1.0;

      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * width + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function configureTexture(THREE, canvas, isColor, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural PBR Texture Generators
// ---------------------------------------------------------------------------

/**
 * 1. Weathered Cedar Deck Planks (1024x1024)
 * Longitudinal wood grain (along U), knots, silver-grey weathering,
 * damp green moss creeping along plank edges (V near 0 and 1),
 * subtle dusty tire track wear down the center (U near 0.5).
 */
function createWeatheredCedarTextures(THREE, seed = 101) {
  const size = 1024;
  const { canvas: cAlbedo, ctx: gAlbedo } = makeCanvas(size, size);
  const { canvas: cRough, ctx: gRough } = makeCanvas(size, size);
  const imgA = gAlbedo.createImageData(size, size);
  const imgR = gRough.createImageData(size, size);
  const dA = imgA.data;
  const dR = imgR.data;
  const heightField = new Float32Array(size * size);

  const rng = createRng(seed);
  // Deterministic wood knots
  const knots = [];
  for (let i = 0; i < 6; i++) {
    knots.push({
      u: 0.08 + rng() * 0.84,
      v: 0.14 + rng() * 0.72,
      ru: 0.022 + rng() * 0.028,
      rv: 0.032 + rng() * 0.04,
      strength: 0.65 + rng() * 0.35,
    });
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Distance to nearest horizontal plank edge (V = 0 or 1)
    const edgeDist = Math.min(v, 1 - v);

    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Warp around knots so wood grain flows realistically
      let warpV = 0;
      let knotFactor = 0;
      for (let k = 0; k < knots.length; k++) {
        const kn = knots[k];
        const du = (u - kn.u) / kn.ru;
        const dv = (v - kn.v) / kn.rv;
        const dist2 = du * du + dv * dv;
        if (dist2 < 6.5) {
          const dist = Math.sqrt(dist2);
          const influence = Math.exp(-dist2 * 0.65);
          warpV += (v - kn.v) * influence * 0.65;
          const core = Math.exp(-dist2 * 1.9);
          knotFactor = Math.max(knotFactor, core * kn.strength);
        }
      }

      // Multi-scale longitudinal wood grain (stretched along U)
      const nMacro = fbmPeriodic(u, v + warpV, 3, 18, 4, seed + 11);
      const nFine = fbmPeriodic(u, v + warpV * 0.5, 10, 64, 3, seed + 37);
      const ringPhase = (v + warpV) * 26.0 + nMacro * 3.8;
      const ring = 0.5 + 0.5 * Math.sin(ringPhase * Math.PI * 2);
      const fiber = 0.5 + 0.5 * Math.sin((v * 180 + nFine * 4.5) * Math.PI);

      // Hairline drying checks (splits along grain)
      const checkNoise = fbmPeriodic(u, v, 4, 28, 3, seed + 73);
      const checkMask = smoothstep(0.76, 0.86, checkNoise) * smoothstep(0.05, 0.25, nFine);

      // Base warm western red cedar vs silver-grey UV weathering
      const weather = clamp(fbmPeriodic(u, v, 4, 6, 4, seed + 99) * 1.15 - 0.1, 0, 1);
      let r = lerp(128, 106, weather);
      let g = lerp(89, 100, weather);
      let b = lerp(60, 92, weather);

      // Modulate by growth rings and fine fibers
      const grainShade = 0.72 + ring * 0.24 + fiber * 0.14;
      r *= grainShade;
      g *= grainShade;
      b *= grainShade;

      // Darken knots
      if (knotFactor > 0.01) {
        const kr = 52;
        const kg = 34;
        const kb = 22;
        r = lerp(r, kr, knotFactor * 0.88);
        g = lerp(g, kg, knotFactor * 0.88);
        b = lerp(b, kb, knotFactor * 0.88);
      }

      // Darken hairline drying splits
      r *= 1 - checkMask * 0.55;
      g *= 1 - checkMask * 0.55;
      b *= 1 - checkMask * 0.55;

      // Subtle dusty tire track wear down center of deck (U near 0.5)
      const tireNoise = fbmPeriodic(u, v, 12, 16, 3, seed + 141);
      const centerWear = Math.exp(-Math.pow((u - 0.5) / 0.23, 2)) * (0.55 + 0.45 * tireNoise);
      // Slight dual-ridge tread feel
      const tread = 0.5 + 0.5 * Math.sin(u * 140 + tireNoise * 2.5);
      const dustAmount = centerWear * (0.28 + 0.16 * tread);
      r = lerp(r, 118, dustAmount);
      g = lerp(g, 104, dustAmount);
      b = lerp(b, 84, dustAmount);

      // Damp green PNW moss creeping in from plank edges
      const mossNoise = fbmPeriodic(u, v, 8, 8, 4, seed + 211);
      const edgeBias = 1.0 - smoothstep(0.015, 0.21, edgeDist);
      const endBias = 1.0 - smoothstep(0.02, 0.14, Math.min(u, 1 - u));
      const mossRaw = (edgeBias * 0.82 + endBias * 0.48) * (0.5 + 0.85 * mossNoise) - 0.22;
      const mossMask = clamp(mossRaw * 2.4, 0, 1) * (1.0 - centerWear * 0.72);
      if (mossMask > 0.01) {
        const mr = lerp(42, 74, mossNoise);
        const mg = lerp(66, 98, mossNoise);
        const mb = lerp(26, 40, mossNoise);
        r = lerp(r, mr, mossMask * 0.86);
        g = lerp(g, mg, mossMask * 0.86);
        b = lerp(b, mb, mossMask * 0.86);
      }

      // Slight darkening at very edges for plank bevel contact
      const bevelAO = smoothstep(0.0, 0.04, edgeDist);
      const ao = 0.62 + 0.38 * bevelAO;
      r *= ao;
      g *= ao;
      b *= ao;

      // Heightfield for Sobel normal map
      let h = 0.45 + ring * 0.16 + fiber * 0.14 - checkMask * 0.42 - knotFactor * 0.14 + mossMask * 0.22;
      h *= 0.78 + 0.22 * bevelAO;
      heightField[y * size + x] = clamp(h, 0, 1);

      // Roughness: weathered cedar very matte, center tire track slightly burnished, moss fuzzy, damp streaks lower
      const damp = smoothstep(0.58, 0.82, fbmPeriodic(u, v, 5, 5, 3, seed + 307));
      let rough = lerp(0.86, 0.96, weather);
      rough = lerp(rough, 0.66, centerWear * 0.55);
      rough = lerp(rough, 0.95, mossMask * 0.85);
      rough = lerp(rough, 0.56, damp * 0.35 * (1 - centerWear));
      rough = clamp(rough + (checkMask * 0.06), 0.35, 0.99);

      const idx = (y * size + x) * 4;
      dA[idx] = clamp(Math.round(r), 0, 255);
      dA[idx + 1] = clamp(Math.round(g), 0, 255);
      dA[idx + 2] = clamp(Math.round(b), 0, 255);
      dA[idx + 3] = 255;

      const rv = Math.round(rough * 255);
      dR[idx] = rv;
      dR[idx + 1] = rv;
      dR[idx + 2] = rv;
      dR[idx + 3] = 255;
    }
  }

  gAlbedo.putImageData(imgA, 0, 0);
  gRough.putImageData(imgR, 0, 0);
  const cNormal = buildWrappedNormalCanvas(heightField, size, size, 3.2);

  return {
    map: configureTexture(THREE, cAlbedo, true, 1, 1),
    normalMap: configureTexture(THREE, cNormal, false, 1, 1),
    roughnessMap: configureTexture(THREE, cRough, false, 1, 1),
  };
}

/**
 * 2. Peeled Structural Log Timber (512x512)
 * Rough bark remnants clinging to aged reddish-tan sapwood,
 * longitudinal drying checks, mossy damp patches.
 */
function createPeeledLogTextures(THREE, seed = 202) {
  const size = 512;
  const { canvas: cAlbedo, ctx: gAlbedo } = makeCanvas(size, size);
  const { canvas: cRough, ctx: gRough } = makeCanvas(size, size);
  const imgA = gAlbedo.createImageData(size, size);
  const imgR = gRough.createImageData(size, size);
  const dA = imgA.data;
  const dR = imgR.data;
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Fiber streaks along V (axis of cylinder)
      const nMacro = fbmPeriodic(u, v, 8, 4, 4, seed + 5);
      const nFiber = fbmPeriodic(u, v, 42, 6, 3, seed + 19);
      const nBark = fbmPeriodic(u, v, 6, 4, 4, seed + 43);
      const nMoss = fbmPeriodic(u, v, 5, 5, 3, seed + 87);

      // Aged sapwood base
      const sapWave = 0.5 + 0.5 * Math.sin((u * 18 + nMacro * 2.5) * Math.PI * 2);
      let r = lerp(108, 134, sapWave * 0.5 + nFiber * 0.5);
      let g = lerp(84, 106, sapWave * 0.5 + nFiber * 0.5);
      let b = lerp(62, 78, sapWave * 0.5 + nFiber * 0.5);

      // Subtle greyish weathering
      const grey = smoothstep(0.35, 0.8, nMacro);
      r = lerp(r, 98, grey * 0.35);
      g = lerp(g, 92, grey * 0.35);
      b = lerp(b, 84, grey * 0.35);

      // Rough dark bark remnants clinging in irregular strips
      const barkMask = smoothstep(0.56, 0.72, nBark + (nFiber - 0.5) * 0.25);
      if (barkMask > 0.01) {
        const br = lerp(58, 82, nFiber);
        const bg = lerp(36, 52, nFiber);
        const bb = lerp(24, 34, nFiber);
        r = lerp(r, br, barkMask * 0.92);
        g = lerp(g, bg, barkMask * 0.92);
        b = lerp(b, bb, barkMask * 0.92);
      }

      // Longitudinal drying checks
      const crackNoise = fbmPeriodic(u, v, 24, 3, 3, seed + 123);
      const crackMask = smoothstep(0.76, 0.86, crackNoise) * (1 - barkMask * 0.7);
      r *= 1 - crackMask * 0.55;
      g *= 1 - crackMask * 0.55;
      b *= 1 - crackMask * 0.55;

      // Damp mossy patches on shaded/aged areas
      const mossMask = smoothstep(0.57, 0.78, nMoss) * (0.45 + 0.55 * nFiber);
      if (mossMask > 0.01) {
        r = lerp(r, 52, mossMask * 0.78);
        g = lerp(g, 76, mossMask * 0.78);
        b = lerp(b, 32, mossMask * 0.78);
      }

      const h = clamp(0.45 + nFiber * 0.18 + barkMask * 0.35 - crackMask * 0.42 + mossMask * 0.14, 0, 1);
      heightField[y * size + x] = h;

      const rough = clamp(0.80 + nFiber * 0.10 + barkMask * 0.10 + mossMask * 0.06, 0.55, 0.99);
      const idx = (y * size + x) * 4;
      dA[idx] = clamp(Math.round(r), 0, 255);
      dA[idx + 1] = clamp(Math.round(g), 0, 255);
      dA[idx + 2] = clamp(Math.round(b), 0, 255);
      dA[idx + 3] = 255;

      const rv = Math.round(rough * 255);
      dR[idx] = rv;
      dR[idx + 1] = rv;
      dR[idx + 2] = rv;
      dR[idx + 3] = 255;
    }
  }

  gAlbedo.putImageData(imgA, 0, 0);
  gRough.putImageData(imgR, 0, 0);
  const cNormal = buildWrappedNormalCanvas(heightField, size, size, 3.6);

  return {
    map: configureTexture(THREE, cAlbedo, true, 1, 2),
    normalMap: configureTexture(THREE, cNormal, false, 1, 2),
    roughnessMap: configureTexture(THREE, cRough, false, 1, 2),
  };
}

/**
 * 3. Galvanized Traction Wire Mesh (512x512)
 * Diamond/expanded-metal traction lattice with RGBA transparency so cedar planks
 * show through the openings, plus metallic spangle, metalnessMap, roughnessMap, and Sobel normalMap.
 */
function createWireMeshTextures(THREE, seed = 303) {
  const size = 512;
  const { canvas: cAlbedo, ctx: gAlbedo } = makeCanvas(size, size);
  const { canvas: cRough, ctx: gRough } = makeCanvas(size, size);
  const { canvas: cMetal, ctx: gMetal } = makeCanvas(size, size);

  const imgA = gAlbedo.createImageData(size, size);
  const imgR = gRough.createImageData(size, size);
  const imgM = gMetal.createImageData(size, size);
  const dA = imgA.data;
  const dR = imgR.data;
  const dM = imgM.data;
  const heightField = new Float32Array(size * size);

  const cellsX = 16; // diamond columns per tile
  const cellsY = 16; // diamond rows per tile
  const wireHalfWidth = 0.085; // relative to cell

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Diamond expanded-metal lattice distance field (tileable)
      const px = u * cellsX;
      const py = v * cellsY;
      // Diagonal coordinates
      const s = px + py;
      const t = px - py;
      const ds = Math.abs((s - Math.floor(s)) - 0.5) * 2; // 0 at center, 1 at edge
      const dt = Math.abs((t - Math.floor(t)) - 0.5) * 2;
      const wireDist = Math.min(1 - ds, 1 - dt);

      // Cross-wire mask with smooth anti-aliased falloff
      const profile = 1.0 - smoothstep(wireHalfWidth * 0.45, wireHalfWidth * 1.15, wireDist);
      // Raised intersection twist knot
      const knot = Math.exp(-((1 - ds) * (1 - ds) + (1 - dt) * (1 - dt)) * 42.0);
      const wirePresence = clamp(profile + knot * 0.65, 0, 1);

      // Zinc spangle mottling & subtle outdoor rust flecks
      const spangle = fbmPeriodic(u, v, 24, 24, 3, seed + 17);
      const rustNoise = fbmPeriodic(u, v, 10, 10, 3, seed + 61);
      const rust = smoothstep(0.68, 0.84, rustNoise) * wirePresence;

      let r = lerp(142, 186, spangle);
      let g = lerp(148, 192, spangle);
      let b = lerp(152, 196, spangle);

      // Slight rust patina
      r = lerp(r, 118, rust * 0.72);
      g = lerp(g, 74, rust * 0.72);
      b = lerp(b, 46, rust * 0.72);

      // Heightfield for cylindrical wire relief
      const h = wirePresence * (0.68 + 0.32 * knot);
      heightField[y * size + x] = clamp(h, 0, 1);

      // Roughness & metalness
      const rough = clamp(lerp(0.32, 0.52, spangle) + rust * 0.38, 0.25, 0.92);
      const metal = clamp(lerp(0.88, 0.95, spangle) - rust * 0.72, 0.08, 0.98);

      const idx = (y * size + x) * 4;
      dA[idx] = clamp(Math.round(r), 0, 255);
      dA[idx + 1] = clamp(Math.round(g), 0, 255);
      dA[idx + 2] = clamp(Math.round(b), 0, 255);
      dA[idx + 3] = Math.round(wirePresence * 255);

      const rv = Math.round(rough * 255);
      dR[idx] = rv;
      dR[idx + 1] = rv;
      dR[idx + 2] = rv;
      dR[idx + 3] = 255;

      const mv = Math.round(metal * 255);
      dM[idx] = mv;
      dM[idx + 1] = mv;
      dM[idx + 2] = mv;
      dM[idx + 3] = 255;
    }
  }

  gAlbedo.putImageData(imgA, 0, 0);
  gRough.putImageData(imgR, 0, 0);
  gMetal.putImageData(imgM, 0, 0);
  const cNormal = buildWrappedNormalCanvas(heightField, size, size, 4.2);

  return {
    map: configureTexture(THREE, cAlbedo, true, 1.8, 14.0),
    normalMap: configureTexture(THREE, cNormal, false, 1.8, 14.0),
    roughnessMap: configureTexture(THREE, cRough, false, 1.8, 14.0),
    metalnessMap: configureTexture(THREE, cMetal, false, 1.8, 14.0),
  };
}

/**
 * 4. Solid Galvanized Steel Hardware (256x256)
 * Used for hex carriage bolts, washer plates, and traction mesh staples.
 */
function createGalvanizedHardwareTextures(THREE, seed = 404) {
  const size = 256;
  const { canvas: cAlbedo, ctx: gAlbedo } = makeCanvas(size, size);
  const { canvas: cRough, ctx: gRough } = makeCanvas(size, size);
  const imgA = gAlbedo.createImageData(size, size);
  const imgR = gRough.createImageData(size, size);
  const dA = imgA.data;
  const dR = imgR.data;
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const spangle = fbmPeriodic(u, v, 14, 14, 3, seed + 9);
      const grime = smoothstep(0.62, 0.85, fbmPeriodic(u, v, 8, 8, 3, seed + 51));
      const r = lerp(lerp(136, 178, spangle), 94, grime * 0.45);
      const g = lerp(lerp(142, 184, spangle), 84, grime * 0.45);
      const b = lerp(lerp(148, 190, spangle), 72, grime * 0.45);
      heightField[y * size + x] = clamp(0.45 + spangle * 0.25 - grime * 0.12, 0, 1);

      const rough = clamp(0.32 + spangle * 0.18 + grime * 0.3, 0.24, 0.85);
      const idx = (y * size + x) * 4;
      dA[idx] = Math.round(r);
      dA[idx + 1] = Math.round(g);
      dA[idx + 2] = Math.round(b);
      dA[idx + 3] = 255;
      const rv = Math.round(rough * 255);
      dR[idx] = rv;
      dR[idx + 1] = rv;
      dR[idx + 2] = rv;
      dR[idx + 3] = 255;
    }
  }

  gAlbedo.putImageData(imgA, 0, 0);
  gRough.putImageData(imgR, 0, 0);
  const cNormal = buildWrappedNormalCanvas(heightField, size, size, 1.8);

  return {
    map: configureTexture(THREE, cAlbedo, true, 1, 1),
    normalMap: configureTexture(THREE, cNormal, false, 1, 1),
    roughnessMap: configureTexture(THREE, cRough, false, 1, 1),
  };
}

// ---------------------------------------------------------------------------
// Bridge Profile Math (Single Source of Truth for Geometry & Physics)
// ---------------------------------------------------------------------------

function makeProfile(cfg) {
  const halfLen = cfg.length * 0.5;          // 3.2
  const spanHalf = halfLen - cfg.rampLength; // 1.4

  const getDeckY = (z) => {
    const az = Math.abs(z);
    if (az <= spanHalf) return cfg.deckHeight;
    if (az >= halfLen) return 0;
    // Smooth cosine/Hermite ramp from y = 0 at |z| = 3.2 to y = 1.05 at |z| = 1.4
    const t = (halfLen - az) / cfg.rampLength; // 0 at ends, 1 at flat span
    const s = t * t * (3 - 2 * t);
    return cfg.deckHeight * s;
  };

  const getDeckSlope = (z) => {
    const eps = 0.005;
    return (getDeckY(z + eps) - getDeckY(z - eps)) / (2 * eps);
  };

  const getPitchX = (z) => {
    // In right-handed coords with travel along +Z, upward slope (+dy/dz) tilts nose up => negative rotation.x
    return -Math.atan(getDeckSlope(z));
  };

  return { halfLen, spanHalf, getDeckY, getDeckSlope, getPitchX };
}

// ---------------------------------------------------------------------------
// Geometry Builders
// ---------------------------------------------------------------------------

function buildRibbonAlongProfile(THREE, profile, zStart, zEnd, segments, width, yOffset) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = lerp(zStart, zEnd, t);
    const y = profile.getDeckY(z) + yOffset;
    const pitch = profile.getPitchX(z);
    // Offset slightly along surface normal to eliminate z-fighting on sloped ramps
    const ny = Math.cos(pitch);
    const nz = -Math.sin(pitch);

    const halfW = width * 0.5;
    positions.push(-halfW, y + 0.0 * ny, z + 0.0 * nz);
    positions.push(halfW, y + 0.0 * ny, z + 0.0 * nz);
    uvs.push(0, t);
    uvs.push(1, t);

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function addBoltAssembly(THREE, parent, geoCache, hardwareMat, pos, normalVec, scale = 1.0) {
  const boltGroup = new THREE.Group();
  boltGroup.position.copy(pos);

  const up = new THREE.Vector3(0, 1, 0);
  const dir = normalVec.clone().normalize();
  boltGroup.quaternion.setFromUnitVectors(up, dir);

  const washer = new THREE.Mesh(geoCache.washerGeo, hardwareMat);
  washer.scale.setScalar(scale);
  washer.position.y = 0.004 * scale;
  washer.castShadow = false;
  washer.userData.noCastShadow = true;
  boltGroup.add(washer);

  const hexHead = new THREE.Mesh(geoCache.hexBoltGeo, hardwareMat);
  hexHead.scale.setScalar(scale);
  hexHead.position.y = 0.015 * scale;
  hexHead.castShadow = false;
  hexHead.userData.noCastShadow = true;
  boltGroup.add(hexHead);

  parent.add(boltGroup);
}

function buildLogBetween(THREE, start, end, radiusStart, radiusEnd, material, radialSegs = 12) {
  const dir = new THREE.Vector3().subVectors(end, start);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radiusEnd, radiusStart, len, radialSegs, 4);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(start).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

// ---------------------------------------------------------------------------
// Main Factory Export
// ---------------------------------------------------------------------------

export function createTrailBridge(THREE, options = {}) {
  const cfg = { ...BRIDGE_DEFAULTS, ...options };
  const rng = createRng(cfg.seed);
  const profile = makeProfile(cfg);

  const rootGroup = new THREE.Group();
  rootGroup.name = 'TrailBridgeRoot';

  const bridge = new THREE.Group();
  bridge.name = 'northShoreBridge';

  // Build procedural PBR texture sets
  const cedarTex = createWeatheredCedarTextures(THREE, cfg.seed + 101);
  const logTex = createPeeledLogTextures(THREE, cfg.seed + 202);
  const meshTex = createWireMeshTextures(THREE, cfg.seed + 303);
  const hwTex = createGalvanizedHardwareTextures(THREE, cfg.seed + 404);

  // Materials
  const cedarMat = new THREE.MeshStandardMaterial({
    name: 'WeatheredCedarDeck',
    map: cedarTex.map,
    normalMap: cedarTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: cedarTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  });

  // Slightly darker cedar variant for curb rails & spacer blocks
  const curbCedarMat = new THREE.MeshStandardMaterial({
    name: 'WeatheredCedarCurb',
    map: cedarTex.map,
    normalMap: cedarTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: cedarTex.roughnessMap,
    color: new THREE.Color(0xd2cbc0),
    roughness: 1.0,
    metalness: 0.02,
  });

  const logMat = new THREE.MeshStandardMaterial({
    name: 'PeeledLogTimber',
    map: logTex.map,
    normalMap: logTex.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: logTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  });

  const wireMeshMat = new THREE.MeshStandardMaterial({
    name: 'GalvanizedTractionMesh',
    map: meshTex.map,
    normalMap: meshTex.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: meshTex.roughnessMap,
    metalnessMap: meshTex.metalnessMap,
    roughness: 1.0,
    metalness: 1.0,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });

  const hardwareMat = new THREE.MeshStandardMaterial({
    name: 'GalvanizedSteelHardware',
    map: hwTex.map,
    normalMap: hwTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: hwTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.88,
  });

  // Shared hardware geometry cache
  const geoCache = {
    washerGeo: new THREE.CylinderGeometry(0.026, 0.028, 0.008, 12),
    hexBoltGeo: new THREE.CylinderGeometry(0.014, 0.014, 0.018, 6),
    stapleGeo: new THREE.BoxGeometry(0.026, 0.007, 0.006),
  };

  // -------------------------------------------------------------------------
  // 1. Heavy Peeled-Log Longitudinal Stringers (r = 0.11m)
  // -------------------------------------------------------------------------
  const stringerGroup = new THREE.Group();
  stringerGroup.name = 'LongitudinalStringers';

  const stringerXs = [-0.50, 0.0, 0.50];
  const stringerCenterOffset = -(cfg.plankThickness + cfg.stringerRadius * 0.96);
  const stringerEndZ = profile.halfLen - 0.04;

  stringerXs.forEach((sx, idx) => {
    const pts = [];
    const sampleCount = 24;
    for (let i = 0; i <= sampleCount; i++) {
      const t = i / sampleCount;
      const z = lerp(-stringerEndZ, stringerEndZ, t);
      const y = profile.getDeckY(z) + stringerCenterOffset;
      // Subtle natural peeled-log irregularity
      const wobbleX = Math.sin(t * Math.PI * 3 + idx * 2.1) * 0.008;
      const wobbleY = Math.cos(t * Math.PI * 4 + idx * 1.4) * 0.005;
      pts.push(new THREE.Vector3(sx + wobbleX, y + wobbleY, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const tubeGeo = new THREE.TubeGeometry(curve, 36, cfg.stringerRadius, 14, false);
    const mesh = new THREE.Mesh(tubeGeo, logMat);
    mesh.name = `Stringer_${idx}`;
    stringerGroup.add(mesh);

    // Closed end-caps so log ends are solid from first-person approach
    [-1, 1].forEach((endSign) => {
      const endPt = endSign < 0 ? pts[0] : pts[pts.length - 1];
      const tan = curve.getTangent(endSign < 0 ? 0 : 1);
      const capGeo = new THREE.CircleGeometry(cfg.stringerRadius * 0.99, 14);
      const cap = new THREE.Mesh(capGeo, logMat);
      cap.position.copy(endPt);
      cap.lookAt(endPt.clone().addScaledVector(tan, endSign));
      stringerGroup.add(cap);
    });
  });

  bridge.add(stringerGroup);

  // -------------------------------------------------------------------------
  // 2. ~38 Individual Weathered Cedar Deck Planks (1.45m x 0.14m x 0.045m)
  //    Deterministic per-plank jitter (yaw, height, roll, gap, UV slice)
  // -------------------------------------------------------------------------
  const planksGroup = new THREE.Group();
  planksGroup.name = 'CedarDeckPlanks';

  const plankCount = cfg.plankCount;
  const startZ = -profile.halfLen + cfg.plankDepth * 0.52;
  const endZ = profile.halfLen - cfg.plankDepth * 0.52;

  for (let i = 0; i < plankCount; i++) {
    const t = i / (plankCount - 1);
    const baseZ = lerp(startZ, endZ, t);
    const jitterZ = (rng() - 0.5) * 0.008;
    const z = clamp(baseZ + jitterZ, -profile.halfLen + cfg.plankDepth * 0.5, profile.halfLen - cfg.plankDepth * 0.5);

    const deckY = profile.getDeckY(z);
    const pitchX = profile.getPitchX(z);

    // Slight per-plank width variation while staying close to 1.45m
    const pLen = cfg.plankLength + (rng() - 0.5) * 0.035;
    const pThick = cfg.plankThickness + (rng() - 0.5) * 0.006;
    const pDepth = cfg.plankDepth + (rng() - 0.5) * 0.008;

    const geo = new THREE.BoxGeometry(pLen, pThick, pDepth);

    // Offset UVs per plank so each board displays a unique grain/moss/knot slice
    const uvAttr = geo.attributes.uv;
    const uShift = rng();
    const vShift = rng() * 0.55;
    const flipU = rng() > 0.5 ? -1 : 1;
    for (let uIdx = 0; uIdx < uvAttr.count; uIdx++) {
      const u = uvAttr.getX(uIdx);
      const v = uvAttr.getY(uIdx);
      uvAttr.setXY(uIdx, (flipU > 0 ? u : 1 - u) * 0.92 + uShift, v * 0.34 + vShift);
    }
    uvAttr.needsUpdate = true;

    const plank = new THREE.Mesh(geo, cedarMat);
    plank.name = `DeckPlank_${i}`;

    const jitterX = (rng() - 0.5) * 0.026;
    const jitterY = (rng() - 0.5) * 0.007;
    const jitterYaw = (rng() - 0.5) * 0.028;   // ±0.8 deg
    const jitterRoll = (rng() - 0.5) * 0.011;

    // Position plank so its top face sits right on deckY (+ jitter)
    const normalY = Math.cos(pitchX);
    const normalZ = -Math.sin(pitchX);
    plank.position.set(
      jitterX,
      deckY - (pThick * 0.5) * normalY + jitterY,
      z - (pThick * 0.5) * normalZ
    );
    plank.rotation.order = 'YXZ';
    plank.rotation.set(pitchX, jitterYaw, jitterRoll);

    planksGroup.add(plank);

    // Fastener lag bolts at outer stringer contacts every 3rd plank
    if (i % 3 === 0 || i === 0 || i === plankCount - 1) {
      [-0.50, 0.50].forEach((bx) => {
        const bPos = new THREE.Vector3(bx + jitterX * 0.3, deckY + jitterY + 0.001, z);
        const bNormal = new THREE.Vector3(0, normalY, normalZ);
        addBoltAssembly(THREE, planksGroup, geoCache, hardwareMat, bPos, bNormal, 0.72);
      });
    }
  }

  bridge.add(planksGroup);

  // -------------------------------------------------------------------------
  // 3. Galvanized Traction Wire Mesh Strip (center 0.75m) + U-Staples
  // -------------------------------------------------------------------------
  const meshStripGeo = buildRibbonAlongProfile(
    THREE,
    profile,
    -profile.halfLen + 0.08,
    profile.halfLen - 0.08,
    48,
    cfg.meshWidth,
    0.006
  );
  const meshStrip = new THREE.Mesh(meshStripGeo, wireMeshMat);
  meshStrip.name = 'TractionWireMesh';
  bridge.add(meshStrip);

  // Galvanized wire staples pinning the mesh strip down to planks
  const stapleGroup = new THREE.Group();
  stapleGroup.name = 'TractionMeshStaples';
  for (let i = 0; i < plankCount; i += 2) {
    const t = i / (plankCount - 1);
    const z = lerp(startZ, endZ, t);
    const y = profile.getDeckY(z) + 0.008;
    const pitchX = profile.getPitchX(z);
    [-cfg.meshWidth * 0.48, 0, cfg.meshWidth * 0.48].forEach((sx) => {
      const staple = new THREE.Mesh(geoCache.stapleGeo, hardwareMat);
      staple.position.set(sx, y, z);
      staple.rotation.x = pitchX;
      staple.rotation.y = (rng() - 0.5) * 0.14;
      staple.castShadow = false;
      staple.userData.noCastShadow = true;
      stapleGroup.add(staple);
    });
  }
  bridge.add(stapleGroup);

  // -------------------------------------------------------------------------
  // 4. Two Low Wooden Wheel-Guard Curb Rails along Outer Edges
  // -------------------------------------------------------------------------
  const curbGroup = new THREE.Group();
  curbGroup.name = 'WheelGuardCurbs';
  const curbX = cfg.deckWidth * 0.5 - 0.055; // ±0.67m
  const curbWidth = 0.075;
  const curbHeight = 0.068;
  const curbGapY = 0.018; // spacer block drainage gap

  [-1, 1].forEach((side) => {
    const xPos = side * curbX;
    const segCount = 3; // entry ramp, center span, exit ramp
    const segRanges = [
      [-profile.halfLen + 0.06, -profile.spanHalf],
      [-profile.spanHalf, profile.spanHalf],
      [profile.spanHalf, profile.halfLen - 0.06],
    ];

    segRanges.forEach(([z0, z1], sIdx) => {
      // Follow curve smoothly with short articulated segments
      const subSteps = sIdx === 1 ? 1 : 6;
      for (let k = 0; k < subSteps; k++) {
        const za = lerp(z0, z1, k / subSteps);
        const zb = lerp(z0, z1, (k + 1) / subSteps);
        const ya = profile.getDeckY(za) + curbGapY + curbHeight * 0.5;
        const yb = profile.getDeckY(zb) + curbGapY + curbHeight * 0.5;

        const pA = new THREE.Vector3(xPos, ya, za);
        const pB = new THREE.Vector3(xPos, yb, zb);
        const segVec = new THREE.Vector3().subVectors(pB, pA);
        const segLen = segVec.length() + 0.008;

        const railGeo = new THREE.BoxGeometry(curbWidth, curbHeight, segLen);
        const rail = new THREE.Mesh(railGeo, curbCedarMat);
        rail.position.copy(pA).addScaledVector(segVec, 0.5);
        rail.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), segVec.clone().normalize());
        curbGroup.add(rail);
      }
    });

    // Drainage spacer blocks + lag bolts every ~0.8m
    const spacerZs = [-2.95, -2.15, -1.38, -0.55, 0.55, 1.38, 2.15, 2.95];
    spacerZs.forEach((sz) => {
      const sy = profile.getDeckY(sz);
      const pitchX = profile.getPitchX(sz);
      const blockGeo = new THREE.BoxGeometry(curbWidth * 0.96, curbGapY + 0.008, 0.14);
      const block = new THREE.Mesh(blockGeo, logMat);
      block.position.set(xPos, sy + curbGapY * 0.5, sz);
      block.rotation.x = pitchX;
      curbGroup.add(block);

      // Bolt on top of curb rail
      const boltPos = new THREE.Vector3(xPos, sy + curbGapY + curbHeight, sz);
      const boltNorm = new THREE.Vector3(0, Math.cos(pitchX), -Math.sin(pitchX));
      addBoltAssembly(THREE, curbGroup, geoCache, hardwareMat, boltPos, boltNorm, 0.9);
    });
  });

  bridge.add(curbGroup);

  // -------------------------------------------------------------------------
  // 5. Three Pairs of Heavy Timber Support Bents (down to y = -0.60m),
  //    Cap Beams, Diagonal X-Bracing, Knee Braces & Galvanized Hex Bolts
  // -------------------------------------------------------------------------
  const bentsGroup = new THREE.Group();
  bentsGroup.name = 'SupportBents';

  const bentZs = [-1.35, 0.0, 1.35];
  const postTopRadius = 0.095;
  const postBottomRadius = 0.108;
  const postTopX = 0.58;
  const postBottomX = 0.72; // slight outward batter for lateral MTB cornering stability
  const braceRadius = 0.044;

  bentZs.forEach((bz, bIdx) => {
    const bent = new THREE.Group();
    bent.name = `SupportBent_${bIdx}`;

    const deckY = profile.getDeckY(bz);
    const capY = deckY - cfg.plankThickness - cfg.stringerRadius * 2.0 - 0.06;
    const capHalfLen = 0.76;

    // Horizontal heavy cap beam cradling all 3 longitudinal stringers
    const capStart = new THREE.Vector3(-capHalfLen, capY, bz);
    const capEnd = new THREE.Vector3(capHalfLen, capY, bz);
    const capBeam = buildLogBetween(THREE, capStart, capEnd, 0.092, 0.092, logMat, 12);
    bent.add(capBeam);

    // Steel saddle bolts anchoring stringers to cap beam
    stringerXs.forEach((sx) => {
      addBoltAssembly(
        THREE,
        bent,
        geoCache,
        hardwareMat,
        new THREE.Vector3(sx, capY - 0.09, bz),
        new THREE.Vector3(0, -1, 0),
        1.15
      );
    });

    // Left & right vertical-battered heavy support posts down to y = -0.60m
    [-1, 1].forEach((side) => {
      const topPt = new THREE.Vector3(side * postTopX, capY + 0.04, bz);
      const botPt = new THREE.Vector3(side * postBottomX, cfg.footDepth, bz);
      const post = buildLogBetween(THREE, botPt, topPt, postBottomRadius, postTopRadius, logMat, 12);
      bent.add(post);

      // Carriage bolts through post-to-cap joint (front & back faces)
      [-1, 1].forEach((faceZ) => {
        addBoltAssembly(
          THREE,
          bent,
          geoCache,
          hardwareMat,
          new THREE.Vector3(side * postTopX, capY, bz + faceZ * (postTopRadius + 0.005)),
          new THREE.Vector3(0, 0, faceZ),
          1.25
        );
      });
    });

    // Diagonal X-bracing beams between the pair of posts
    const xBraceTopY = capY - 0.14;
    const xBraceBotY = -0.10;
    const xBotX = lerp(postTopX, postBottomX, (capY - xBraceBotY) / (capY - cfg.footDepth));
    const xTopX = lerp(postTopX, postBottomX, (capY - xBraceTopY) / (capY - cfg.footDepth));

    // Offset front and back slightly so the two diagonal poles physically cross without clipping
    const brace1Start = new THREE.Vector3(-xBotX, xBraceBotY, bz + 0.075);
    const brace1End = new THREE.Vector3(xTopX, xBraceTopY, bz + 0.075);
    const brace2Start = new THREE.Vector3(xBotX, xBraceBotY, bz - 0.075);
    const brace2End = new THREE.Vector3(-xTopX, xBraceTopY, bz - 0.075);

    bent.add(buildLogBetween(THREE, brace1Start, brace1End, braceRadius, braceRadius, logMat, 10));
    bent.add(buildLogBetween(THREE, brace2Start, brace2End, braceRadius, braceRadius, logMat, 10));

    // Bolts at all 4 X-brace end joints + center crossing bolt
    [
      [brace1Start, 1],
      [brace1End, 1],
      [brace2Start, -1],
      [brace2End, -1],
    ].forEach(([pt, faceZ]) => {
      addBoltAssembly(
        THREE,
        bent,
        geoCache,
        hardwareMat,
        new THREE.Vector3(pt.x, pt.y, pt.z + faceZ * (braceRadius + 0.004)),
        new THREE.Vector3(0, 0, faceZ),
        1.0
      );
    });

    const crossY = (xBraceTopY + xBraceBotY) * 0.5;
    addBoltAssembly(
      THREE,
      bent,
      geoCache,
      hardwareMat,
      new THREE.Vector3(0, crossY, bz + 0.075 + braceRadius + 0.004),
      new THREE.Vector3(0, 0, 1),
      1.15
    );
    addBoltAssembly(
      THREE,
      bent,
      geoCache,
      hardwareMat,
      new THREE.Vector3(0, crossY, bz - 0.075 - braceRadius - 0.004),
      new THREE.Vector3(0, 0, -1),
      1.15
    );

    // Short longitudinal knee braces on outer bents for authentic truss feel
    if (bIdx === 0 || bIdx === bentZs.length - 1) {
      const outward = bIdx === 0 ? -1 : 1;
      [-1, 1].forEach((side) => {
        const kStart = new THREE.Vector3(side * postTopX, capY - 0.34, bz);
        const kZ = bz + outward * 0.42;
        const kEnd = new THREE.Vector3(
          side * 0.50,
          profile.getDeckY(kZ) + stringerCenterOffset - 0.02,
          kZ
        );
        bent.add(buildLogBetween(THREE, kStart, kEnd, 0.04, 0.04, logMat, 8));
      });
    }

    bentsGroup.add(bent);
  });

  bridge.add(bentsGroup);

  // -------------------------------------------------------------------------
  // 6. Optional Low Rustic Single-Rail Handrail on +X Side (or configured side)
  // -------------------------------------------------------------------------
  if (cfg.includeHandrail) {
    const railGroup = new THREE.Group();
    railGroup.name = 'RusticHandrail';

    const side = cfg.handrailSide >= 0 ? 1 : -1;
    const postX = side * (cfg.deckWidth * 0.5 + 0.03); // outside deck edge (+0.755m)
    const postZs = [-2.55, -1.35, 0.0, 1.35, 2.55];
    const railTopPoints = [];

    postZs.forEach((pz, idx) => {
      const deckY = profile.getDeckY(pz);
      const bottomY = deckY - 0.24; // bolted below deck level into side stringer/edge
      const topY = deckY + cfg.handrailHeight;
      const swayX = (rng() - 0.5) * 0.018;

      const botPt = new THREE.Vector3(postX, bottomY, pz);
      const topPt = new THREE.Vector3(postX + swayX, topY, pz);
      const post = buildLogBetween(THREE, botPt, topPt, 0.056, 0.048, logMat, 10);
      post.name = `HandrailPost_${idx}`;
      railGroup.add(post);

      // Steel carriage bolts anchoring stanchion to bridge deck edge
      addBoltAssembly(
        THREE,
        railGroup,
        geoCache,
        hardwareMat,
        new THREE.Vector3(postX + side * 0.058, deckY - 0.09, pz),
        new THREE.Vector3(side, 0, 0),
        1.05
      );
      addBoltAssembly(
        THREE,
        railGroup,
        geoCache,
        hardwareMat,
        new THREE.Vector3(postX + side * 0.058, topY - 0.06, pz),
        new THREE.Vector3(side, 0, 0),
        0.95
      );

      railTopPoints.push(new THREE.Vector3(postX + swayX + side * 0.042, topY - 0.05, pz));
    });

    // Extend single rail slightly past end posts with organic taper
    const leadInZ = -2.88;
    const leadOutZ = 2.88;
    railTopPoints.unshift(new THREE.Vector3(postX + side * 0.042, profile.getDeckY(leadInZ) + cfg.handrailHeight - 0.09, leadInZ));
    railTopPoints.push(new THREE.Vector3(postX + side * 0.042, profile.getDeckY(leadOutZ) + cfg.handrailHeight - 0.09, leadOutZ));

    const railCurve = new THREE.CatmullRomCurve3(railTopPoints);
    const railGeo = new THREE.TubeGeometry(railCurve, 32, 0.040, 10, false);
    const railMesh = new THREE.Mesh(railGeo, logMat);
    railMesh.name = 'HandrailTopBar';
    railGroup.add(railMesh);

    // End caps on handrail
    [-1, 1].forEach((endSign) => {
      const endPt = endSign < 0 ? railTopPoints[0] : railTopPoints[railTopPoints.length - 1];
      const tan = railCurve.getTangent(endSign < 0 ? 0 : 1);
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.039, 10), logMat);
      cap.position.copy(endPt);
      cap.lookAt(endPt.clone().addScaledVector(tan, endSign));
      railGroup.add(cap);
    });

    bridge.add(railGroup);
  }

  // -------------------------------------------------------------------------
  // Shadow Flags on ALL Meshes (skip tiny bolts/washers/staples marked noCastShadow)
  // -------------------------------------------------------------------------
  bridge.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = !(obj.userData && obj.userData.noCastShadow);
      obj.receiveShadow = true;
    }
  });

  // Merge static same-material sub-meshes within the bridge for massive draw-call savings
  mergeStaticMeshesInGroup(bridge, { recursive: true });

  rootGroup.add(bridge);

  // -------------------------------------------------------------------------
  // Bounds & Physics Helper
  // -------------------------------------------------------------------------
  const box = new THREE.Box3().setFromObject(bridge);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const bounds = {
    box,
    min: { x: box.min.x, y: box.min.y, z: box.min.z },
    max: { x: box.max.x, y: box.max.y, z: box.max.z },
    size: { x: size.x, y: size.y, z: size.z },
    center: { x: center.x, y: center.y, z: center.z },
    length: cfg.length,
    deckWidth: cfg.deckWidth,
    deckHeight: cfg.deckHeight,
    rampLength: cfg.rampLength,
    centerSpanLength: cfg.length - cfg.rampLength * 2,
    footDepth: cfg.footDepth,
    plankCount: cfg.plankCount,
    getSurfaceY: profile.getDeckY,
    getSurfaceSlope: profile.getDeckSlope,
  };

  // -------------------------------------------------------------------------
  // Dispose Helper
  // -------------------------------------------------------------------------
  const textures = [
    cedarTex.map, cedarTex.normalMap, cedarTex.roughnessMap,
    logTex.map, logTex.normalMap, logTex.roughnessMap,
    meshTex.map, meshTex.normalMap, meshTex.roughnessMap, meshTex.metalnessMap,
    hwTex.map, hwTex.normalMap, hwTex.roughnessMap,
  ];
  const materials = [cedarMat, curbCedarMat, logMat, wireMeshMat, hardwareMat];

  const dispose = () => {
    const disposedGeos = new Set();
    rootGroup.traverse((obj) => {
      if (obj.isMesh && obj.geometry && !disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose();
      }
    });
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  };

  return {
    group: rootGroup,
    variants: {
      northShoreBridge: bridge,
    },
    bounds,
    dispose,
  };
}
