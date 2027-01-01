/**
 * TrailRocksModule.js
 * Hyper-detailed, deterministic Three.js ES module for first-person
 * Downhill Mountain Biking (Alpine / Pacific-Northwest rock gardens).
 *
 * Pure ES module — ZERO bare 'three' imports. Pass THREE into createTrailRocks.
 *
 * Exports:
 *   createTrailRocks(THREE, options = {}) -> { group, variants, bounds, dispose }
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// Deterministic PRNG & 3D / Tileable-2D Noise Helpers
// ---------------------------------------------------------------------------

function createRng(seed = 42) {
  let a = seed >>> 0;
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

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function hash3(ix, iy, iz, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1274126177);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function valueNoise3D(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  const nxy0 = lerp(nx00, nx10, fy);
  const nxy1 = lerp(nx01, nx11, fy);

  return lerp(nxy0, nxy1, fz) * 2 - 1;
}

function fbm3D(x, y, z, octaves = 5, lacunarity = 2.05, gain = 0.5, seed = 101) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq, seed + i * 31);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

function ridgeFbm3D(x, y, z, octaves = 4, lacunarity = 2.1, gain = 0.52, seed = 211) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1.0 - Math.abs(valueNoise3D(x * freq, y * freq, z * freq, seed + i * 47));
    sum += amp * n * n;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

function voronoi3D(x, y, z, seed = 307) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let f1 = 1e9;
  let f2 = 1e9;
  let cellId = 0;

  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const px = cx + hash3(cx, cy, cz, seed);
        const py = cy + hash3(cx, cy, cz, seed + 17);
        const pz = cz + hash3(cx, cy, cz, seed + 53);
        const ddx = px - x;
        const ddy = py - y;
        const ddz = pz - z;
        const d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
        if (d < f1) {
          f2 = f1;
          f1 = d;
          cellId = hash3(cx, cy, cz, seed + 97);
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
  }
  return { f1, f2, edge: f2 - f1, cellId };
}

function mod(n, m) {
  return ((n % m) + m) % m;
}

function tileHash2(ix, iy, period, seed) {
  const px = mod(ix, period);
  const py = mod(iy, period);
  let h = Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(seed, 1274126177);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function tileValueNoise2D(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const n00 = tileHash2(ix, iy, period, seed);
  const n10 = tileHash2(ix + 1, iy, period, seed);
  const n01 = tileHash2(ix, iy + 1, period, seed);
  const n11 = tileHash2(ix + 1, iy + 1, period, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

function tileFbm2D(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileValueNoise2D(u, v, period, seed + i * 71);
    norm += amp;
    period *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

function tileVoronoi2D(u, v, cells, seed) {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 1e9;
  let f2 = 1e9;
  let id = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const px = cx + tileHash2(cx, cy, cells, seed);
      const py = cy + tileHash2(cx, cy, cells, seed + 37);
      const ddx = px - x;
      const ddy = py - y;
      const d = Math.sqrt(ddx * ddx + ddy * ddy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = tileHash2(cx, cy, cells, seed + 89);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { f1, f2, edge: f2 - f1, id };
}

// ---------------------------------------------------------------------------
// Canvas / Texture Utilities (Wrapped 3x3 Sobel Normal Map Generator)
// ---------------------------------------------------------------------------

function createCanvas(size) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas;
  }
  return null;
}

function configureTexture(tex, THREE, isSRGB, anisotropy) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  if (isSRGB && 'colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function makeTextureFromRGBA(THREE, data, size, isSRGB, anisotropy) {
  const canvas = createCanvas(size);
  if (canvas) {
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(size, size);
    img.data.set(data);
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    return configureTexture(tex, THREE, isSRGB, anisotropy);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  return configureTexture(tex, THREE, isSRGB, anisotropy);
}

/**
 * Computes a seamlessly wrapped 3x3 Sobel normal map from a scalar height field.
 */
function buildSobelNormalRGBA(height, size, strength = 3.0) {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const tl = height[ym * size + xm];
      const t = height[ym * size + x];
      const tr = height[ym * size + xp];
      const l = height[y * size + xm];
      const r = height[y * size + xp];
      const bl = height[yp * size + xm];
      const b = height[yp * size + x];
      const br = height[yp * size + xp];

      // 3x3 Sobel gradient
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;

      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = dz * invLen;

      const i = (y * size + x) * 4;
      out[i] = Math.round((nx * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Procedural PBR Texture: Alpine Granite & Moss (1024 x 1024)
// ---------------------------------------------------------------------------

function generateAlpineGraniteTextures(THREE, size = 1024, seed = 1001, anisotropy = 8) {
  const albedo = new Uint8ClampedArray(size * size * 4);
  const rough = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Warp coordinates slightly so fractures look natural
      const wu = u + (tileFbm2D(u, v, 4, 3, seed + 5) - 0.5) * 0.08;
      const wv = v + (tileFbm2D(u, v, 4, 3, seed + 19) - 0.5) * 0.08;

      const vorMacro = tileVoronoi2D(wu, wv, 6, seed + 31);
      const vorFine = tileVoronoi2D(u, v, 14, seed + 59);
      const nMacro = tileFbm2D(u, v, 4, 4, seed + 73);
      const nMid = tileFbm2D(u, v, 16, 3, seed + 97);
      const nMicro = tileFbm2D(u, v, 64, 2, seed + 131);

      // Sharp fracture crevices
      const crackMacro = 1.0 - smoothstep(0.012, 0.085, vorMacro.edge);
      const crackFine = 1.0 - smoothstep(0.008, 0.05, vorFine.edge);
      const crevice = clamp(crackMacro * 0.85 + crackFine * 0.45, 0, 1);

      // Granite mineral speckling: quartz (light), feldspar (warm grey), biotite (dark mica)
      const grainA = tileHash2(x, y, size, seed + 201);
      const grainB = tileHash2(Math.floor(x * 0.5), Math.floor(y * 0.5), size >> 1, seed + 223);
      const crystal = grainA * 0.55 + grainB * 0.45;

      let r = 114 + (nMacro - 0.5) * 32 + (nMid - 0.5) * 24 + (vorMacro.id - 0.5) * 22;
      let g = 116 + (nMacro - 0.5) * 30 + (nMid - 0.5) * 23 + (vorMacro.id - 0.5) * 20;
      let b = 118 + (nMacro - 0.5) * 28 + (nMid - 0.5) * 22 + (vorMacro.id - 0.5) * 18;

      if (crystal > 0.78) {
        // Quartz fleck
        const q = (crystal - 0.78) / 0.22;
        r = lerp(r, 214, q * 0.65);
        g = lerp(g, 216, q * 0.65);
        b = lerp(b, 218, q * 0.65);
      } else if (crystal < 0.20) {
        // Biotite dark mica speck
        const m = (0.20 - crystal) / 0.20;
        r = lerp(r, 34, m * 0.72);
        g = lerp(g, 37, m * 0.72);
        b = lerp(b, 42, m * 0.72);
      } else if (crystal > 0.52 && crystal < 0.64) {
        // Warm feldspar crystal
        r += 10;
        g += 6;
        b -= 3;
      }

      // Iron oxide rust hint near fracture borders
      const rustMask = smoothstep(0.06, 0.22, vorMacro.edge) * (1.0 - smoothstep(0.22, 0.42, vorMacro.edge));
      const rustNoise = smoothstep(0.54, 0.80, tileFbm2D(u, v, 8, 3, seed + 281));
      const rust = rustMask * rustNoise * 0.35;
      r = lerp(r, 128, rust);
      g = lerp(g, 98, rust);
      b = lerp(b, 72, rust);

      // Darken wet fracture crevices
      r = lerp(r, 28, crevice * 0.78);
      g = lerp(g, 31, crevice * 0.78);
      b = lerp(b, 30, crevice * 0.78);

      // Pale crustose lichen rosettes on drier rock patches
      const lichenNoise = tileFbm2D(u, v, 10, 4, seed + 347);
      const lichenEdge = tileVoronoi2D(u, v, 18, seed + 373).f1;
      const lichen = smoothstep(0.58, 0.72, lichenNoise) * (1.0 - smoothstep(0.25, 0.52, lichenEdge)) * (1.0 - crevice * 0.8);
      r = lerp(r, 162, lichen * 0.62);
      g = lerp(g, 170, lichen * 0.62);
      b = lerp(b, 144, lichen * 0.62);

      // Realistic olive-green moss patches accumulating near damp seams & upper zones
      const mossField = tileFbm2D(u, v, 5, 4, seed + 409) * 0.65 + nMid * 0.25 + crevice * 0.30;
      const mossMask = smoothstep(0.56, 0.73, mossField);
      const mossTone = tileFbm2D(u, v, 24, 2, seed + 439);
      const mr = lerp(52, 92, mossTone);
      const mg = lerp(74, 114, mossTone);
      const mb = lerp(32, 48, mossTone);
      r = lerp(r, mr, mossMask * 0.88);
      g = lerp(g, mg, mossMask * 0.88);
      b = lerp(b, mb, mossMask * 0.88);

      albedo[p] = clamp(Math.round(r), 0, 255);
      albedo[p + 1] = clamp(Math.round(g), 0, 255);
      albedo[p + 2] = clamp(Math.round(b), 0, 255);
      albedo[p + 3] = 255;

      // Heightfield for Sobel normal map
      const hRock = 0.55 + (vorMacro.edge * 0.32) + (nMid - 0.5) * 0.22 + (nMicro - 0.5) * 0.14 + (crystal - 0.5) * 0.08;
      const hCrevice = -crevice * 0.65;
      const hMoss = mossMask * (0.09 + (mossTone - 0.5) * 0.08);
      height[idx] = hRock + hCrevice + hMoss;

      // Roughness calibrated strictly 0.68 (wet crevices) to 0.92 (dry rock / velvety moss)
      let rv = lerp(0.88, 0.68, crevice * 0.92);
      rv += (nMicro - 0.5) * 0.06;
      rv = lerp(rv, 0.92, mossMask * 0.85);
      rv = lerp(rv, 0.90, lichen * 0.5);
      rv = clamp(rv, 0.68, 0.92);
      const rByte = Math.round(rv * 255);
      rough[p] = rByte;
      rough[p + 1] = rByte;
      rough[p + 2] = rByte;
      rough[p + 3] = 255;
    }
  }

  const normalRGBA = buildSobelNormalRGBA(height, size, 4.2);

  return {
    map: makeTextureFromRGBA(THREE, albedo, size, true, anisotropy),
    normalMap: makeTextureFromRGBA(THREE, normalRGBA, size, false, anisotropy),
    roughnessMap: makeTextureFromRGBA(THREE, rough, size, false, anisotropy),
  };
}

// ---------------------------------------------------------------------------
// 2. Procedural PBR Texture: Layered Shale / Rock-Garden Stone (1024 x 1024)
// ---------------------------------------------------------------------------

function generateLayeredShaleTextures(THREE, size = 1024, seed = 2003, anisotropy = 8) {
  const albedo = new Uint8ClampedArray(size * size * 4);
  const rough = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Stratified cleavage lines across v, gently warped by low-freq FBM
      const warp = (tileFbm2D(u, v, 4, 3, seed + 13) - 0.5) * 0.14;
      const strataCoord = (v + warp) * 18.0;
      const strataBand = Math.floor(strataCoord);
      const strataFrac = strataCoord - strataBand;
      const bandTone = tileHash2(strataBand, 7, 64, seed + 41);

      // Sharp horizontal cleavage seams
      const seam = 1.0 - smoothstep(0.0, 0.13, Math.min(strataFrac, 1.0 - strataFrac));
      const crossCrack = 1.0 - smoothstep(0.01, 0.055, tileVoronoi2D(u, v, 9, seed + 67).edge);
      const nMid = tileFbm2D(u, v, 12, 4, seed + 103);
      const nFine = tileFbm2D(u, v, 48, 2, seed + 149);
      const dustNoise = tileFbm2D(u, v, 8, 3, seed + 191);

      // Slate-grey / warm charcoal layered shale base
      let r = lerp(74, 118, bandTone) + (nMid - 0.5) * 24 + (nFine - 0.5) * 16;
      let g = lerp(78, 120, bandTone) + (nMid - 0.5) * 24 + (nFine - 0.5) * 16;
      let b = lerp(82, 122, bandTone) + (nMid - 0.5) * 22 + (nFine - 0.5) * 14;

      // Occasional warm ochre iron-rich layer
      if (bandTone > 0.72) {
        r += 14;
        g += 7;
        b -= 8;
      }

      // Dusty damp mud tucked inside cleavage seams & cross cracks
      const mudMask = clamp(seam * (0.72 + dustNoise * 0.4) + crossCrack * 0.65, 0, 1);
      r = lerp(r, 78, mudMask * 0.78);
      g = lerp(g, 66, mudMask * 0.78);
      b = lerp(b, 52, mudMask * 0.78);

      // Subtle rubber/dust tire-scuff wear track down the center (u ~ 0.5)
      const trackCenter = 0.5 + Math.sin(v * Math.PI * 2) * 0.03;
      const distFromTrack = Math.abs(u - trackCenter);
      const tireBand = 1.0 - smoothstep(0.05, 0.21, distFromTrack);
      const scuffStreak = smoothstep(0.45, 0.85, tileFbm2D(u * 2.0, v * 0.5, 6, 3, seed + 257));
      const rubberMark = tireBand * (1.0 - smoothstep(0.0, 0.06, Math.abs(distFromTrack - 0.045))) * scuffStreak;
      const dustHighlight = tireBand * (0.28 + dustNoise * 0.24) * (1.0 - mudMask * 0.5);

      // Subtle pale dusty polish from knobby tires
      r = lerp(r, 146, dustHighlight * 0.45);
      g = lerp(g, 142, dustHighlight * 0.45);
      b = lerp(b, 134, dustHighlight * 0.45);

      // Subtle dark rubber smear specks along tire line
      r = lerp(r, 42, rubberMark * 0.34);
      g = lerp(g, 42, rubberMark * 0.34);
      b = lerp(b, 44, rubberMark * 0.34);

      albedo[p] = clamp(Math.round(r), 0, 255);
      albedo[p + 1] = clamp(Math.round(g), 0, 255);
      albedo[p + 2] = clamp(Math.round(b), 0, 255);
      albedo[p + 3] = 255;

      // Heightfield: stepped shelves + seams + flaky micro-texture
      const stepHeight = (bandTone - 0.5) * 0.26 + Math.min(strataFrac, 1.0 - strataFrac) * 0.30;
      height[idx] = 0.5 + stepHeight - seam * 0.45 - crossCrack * 0.32 + (nMid - 0.5) * 0.16 + (nFine - 0.5) * 0.08;

      // Roughness: damp mud seams ~0.62, tire-worn stone ~0.66-0.73, dry fractured shale ~0.88
      let rv = lerp(0.87, 0.62, mudMask * 0.85);
      rv = lerp(rv, 0.69, tireBand * 0.65);
      rv += (nFine - 0.5) * 0.06;
      rv = clamp(rv, 0.60, 0.92);
      const rByte = Math.round(rv * 255);
      rough[p] = rByte;
      rough[p + 1] = rByte;
      rough[p + 2] = rByte;
      rough[p + 3] = 255;
    }
  }

  const normalRGBA = buildSobelNormalRGBA(height, size, 3.8);

  return {
    map: makeTextureFromRGBA(THREE, albedo, size, true, anisotropy),
    normalMap: makeTextureFromRGBA(THREE, normalRGBA, size, false, anisotropy),
    roughnessMap: makeTextureFromRGBA(THREE, rough, size, false, anisotropy),
  };
}

// ---------------------------------------------------------------------------
// 3. Procedural PBR Texture: Damp Mud-Coated Bark (512 x 512)
// ---------------------------------------------------------------------------

function generateDampBarkTextures(THREE, size = 512, seed = 3001, anisotropy = 8) {
  const albedo = new Uint8ClampedArray(size * size * 4);
  const rough = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      // Stretched vertical fibrous bark ridges (anastomosing Douglas-fir/spruce pattern)
      const warpU = u + (tileFbm2D(u, v, 4, 3, seed + 7) - 0.5) * 0.09;
      const furrowA = Math.abs(Math.sin(warpU * Math.PI * 16 + tileFbm2D(u, v, 6, 3, seed + 29) * 2.4));
      const furrowB = tileFbm2D(warpU, v, 12, 3, seed + 53);
      const ridge = smoothstep(0.12, 0.72, furrowA * 0.7 + furrowB * 0.45);
      const fiber = tileFbm2D(u * 1.0, v, 32, 2, seed + 83);
      const mudField = tileFbm2D(u, v, 5, 4, seed + 127);

      // Rich reddish-brown inner bark in wet crevices -> weathered grey-brown outer ridges
      let r = lerp(42, 102, ridge) + (fiber - 0.5) * 20;
      let g = lerp(31, 76, ridge) + (fiber - 0.5) * 16;
      let b = lerp(22, 54, ridge) + (fiber - 0.5) * 12;

      // Damp mud coating in crevices and patches
      const mudMask = clamp((1.0 - ridge) * 0.75 + smoothstep(0.56, 0.80, mudField) * 0.55, 0, 1);
      r = lerp(r, 56, mudMask * 0.72);
      g = lerp(g, 46, mudMask * 0.72);
      b = lerp(b, 35, mudMask * 0.72);

      // Faint damp moss specks on bark ridges
      const mossMask = smoothstep(0.69, 0.85, tileFbm2D(u, v, 7, 3, seed + 179)) * ridge;
      r = lerp(r, 64, mossMask * 0.65);
      g = lerp(g, 84, mossMask * 0.65);
      b = lerp(b, 38, mossMask * 0.65);

      albedo[p] = clamp(Math.round(r), 0, 255);
      albedo[p + 1] = clamp(Math.round(g), 0, 255);
      albedo[p + 2] = clamp(Math.round(b), 0, 255);
      albedo[p + 3] = 255;

      height[idx] = ridge * 0.75 + (fiber - 0.5) * 0.18 - mudMask * 0.25;

      // Slick wet roots: mud ~0.50, dry fibrous outer bark ~0.86
      let rv = lerp(0.86, 0.50, mudMask * 0.88);
      rv = lerp(rv, 0.90, mossMask * 0.5);
      rv = clamp(rv, 0.48, 0.90);
      const rByte = Math.round(rv * 255);
      rough[p] = rByte;
      rough[p + 1] = rByte;
      rough[p + 2] = rByte;
      rough[p + 3] = 255;
    }
  }

  const normalRGBA = buildSobelNormalRGBA(height, size, 4.8);

  return {
    map: makeTextureFromRGBA(THREE, albedo, size, true, anisotropy),
    normalMap: makeTextureFromRGBA(THREE, normalRGBA, size, false, anisotropy),
    roughnessMap: makeTextureFromRGBA(THREE, rough, size, false, anisotropy),
  };
}

// ---------------------------------------------------------------------------
// 4. Procedural PBR Texture: Damp Forest Earth (512 x 512)
// ---------------------------------------------------------------------------

function generateDampEarthTextures(THREE, size = 512, seed = 4001, anisotropy = 8) {
  const albedo = new Uint8ClampedArray(size * size * 4);
  const rough = new Uint8ClampedArray(size * size * 4);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const nMacro = tileFbm2D(u, v, 5, 4, seed + 11);
      const nFine = tileFbm2D(u, v, 24, 3, seed + 43);
      const pebbleVor = tileVoronoi2D(u, v, 22, seed + 79);
      const grit = tileHash2(x, y, size, seed + 107);

      let r = 56 + (nMacro - 0.5) * 26 + (nFine - 0.5) * 18;
      let g = 45 + (nMacro - 0.5) * 22 + (nFine - 0.5) * 15;
      let b = 34 + (nMacro - 0.5) * 16 + (nFine - 0.5) * 12;

      // Tiny pale grit pebbles embedded in loam
      const pebble = (1.0 - smoothstep(0.12, 0.34, pebbleVor.f1)) * smoothstep(0.65, 0.92, pebbleVor.id);
      r = lerp(r, 118, pebble * 0.65);
      g = lerp(g, 112, pebble * 0.65);
      b = lerp(b, 102, pebble * 0.65);

      // Dark organic pine-duff flecks
      if (grit < 0.14) {
        r *= 0.72;
        g *= 0.72;
        b *= 0.68;
      }

      albedo[p] = clamp(Math.round(r), 0, 255);
      albedo[p + 1] = clamp(Math.round(g), 0, 255);
      albedo[p + 2] = clamp(Math.round(b), 0, 255);
      albedo[p + 3] = 255;

      height[idx] = 0.5 + (nMacro - 0.5) * 0.32 + (nFine - 0.5) * 0.22 + pebble * 0.30;

      const rv = clamp(lerp(0.90, 0.62, smoothstep(0.35, 0.78, 1.0 - nMacro)) - pebble * 0.08, 0.58, 0.92);
      const rByte = Math.round(rv * 255);
      rough[p] = rByte;
      rough[p + 1] = rByte;
      rough[p + 2] = rByte;
      rough[p + 3] = 255;
    }
  }

  const normalRGBA = buildSobelNormalRGBA(height, size, 3.6);

  return {
    map: makeTextureFromRGBA(THREE, albedo, size, true, anisotropy),
    normalMap: makeTextureFromRGBA(THREE, normalRGBA, size, false, anisotropy),
    roughnessMap: makeTextureFromRGBA(THREE, rough, size, false, anisotropy),
  };
}

// ---------------------------------------------------------------------------
// Geometry Helpers
// ---------------------------------------------------------------------------

function markShadows(mesh) {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Generates deterministic unit-normal fracture planes to carve crisp
 * geological facets into rock geometry.
 */
function buildFracturePlanes(rng, count) {
  const planes = [];
  for (let i = 0; i < count; i++) {
    const theta = rng() * Math.PI * 2;
    const z = rng() * 1.85 - 0.78; // bias slightly toward sides/top
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    const nx = r * Math.cos(theta);
    const ny = z;
    const nz = r * Math.sin(theta);
    const dist = lerp(0.58, 0.92, rng());
    planes.push({ nx, ny, nz, dist, sharpness: lerp(0.08, 0.20, rng()) });
  }
  return planes;
}

/**
 * Builds a sharp faceted boulder or angular scree rock using:
 *   - 3D FBM displacement
 *   - 3D Voronoi cell ridge/fracture carving
 *   - Directional geological fracture plane slicing
 *   - Optional skirt anchoring to y = minY
 */
function createFacetedRockGeometry(THREE, options) {
  const {
    detail = 4,
    scaleX = 1.0,
    scaleY = 1.0,
    scaleZ = 1.0,
    seed = 42,
    planeCount = 14,
    voronoiFreq = 2.1,
    voronoiDepth = 0.16,
    fbmFreq = 1.75,
    fbmAmp = 0.16,
    ridgeAmp = 0.10,
    uvScale = 0.85,
    mossStrength = 0.75,
    skirtBottomY = null, // if set, forces bottom skirt cleanly to this world Y
    peakTopY = null,     // if set, rescales rock height to match [skirtBottomY, peakTopY]
  } = options;

  const rng = createRng(seed);
  const planes = buildFracturePlanes(rng, planeCount);

  const geo = new THREE.IcosahedronGeometry(1.0, detail);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);
  const tmpColor = new THREE.Color();

  // Pass 1: Displace vertices along geological fractures & noise
  let rawMinY = Infinity;
  let rawMaxY = -Infinity;
  const crevices = new Float32Array(pos.count);
  const ridges = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    const dx = x / len;
    const dy = y / len;
    const dz = z / len;

    // 1. Directional planar slicing (creates real sharp granite fracture facets)
    let r = 1.0;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = dx * pl.nx + dy * pl.ny + dz * pl.nz;
      if (dot > pl.dist) {
        const excess = dot - pl.dist;
        // Soft-beveled cut so facets stay crisp without z-fighting
        r -= excess * (0.76 + (1.0 - pl.sharpness) * 0.18);
      }
    }

    // 2. Voronoi fracture edge crevasses + ridged multifractal + FBM
    const vData = voronoi3D(dx * voronoiFreq, dy * voronoiFreq, dz * voronoiFreq, seed + 17);
    const vCrevice = 1.0 - smoothstep(0.02, 0.22, vData.edge);
    const fbm = fbm3D(dx * fbmFreq, dy * fbmFreq, dz * fbmFreq, 5, 2.05, 0.5, seed + 41);
    const ridge = ridgeFbm3D(dx * 2.4, dy * 2.4, dz * 2.4, 4, 2.1, 0.5, seed + 83);

    crevices[i] = vCrevice;
    ridges[i] = ridge;

    r += fbm * fbmAmp + (ridge - 0.5) * ridgeAmp - vCrevice * voronoiDepth;
    r = Math.max(0.32, r);

    x = dx * r * scaleX;
    y = dy * r * scaleY;
    z = dz * r * scaleZ;

    // Subtle basal flare for grounded weight
    if (dy < -0.25) {
      const flare = 1.0 + smoothstep(-0.25, -1.0, dy) * 0.18;
      x *= flare;
      z *= flare;
    }

    pos.setXYZ(i, x, y, z);
    if (y < rawMinY) rawMinY = y;
    if (y > rawMaxY) rawMaxY = y;
  }

  // Pass 2: Ground/stretch cleanly into [skirtBottomY, peakTopY] if requested
  if (skirtBottomY !== null) {
    const rawH = rawMaxY - rawMinY || 1;
    const targetH = peakTopY !== null ? peakTopY - skirtBottomY : rawH;
    const yScale = targetH / rawH;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = skirtBottomY + (y - rawMinY) * yScale;
      pos.setXYZ(i, x, ny, z);
    }
  }

  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;

  // Pass 3: Triplanar-ish UV assignment + grounded contact AO / soil staining / alpine patina
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = nrm.getX(i);
    const ny = nrm.getY(i);
    const nz = nrm.getZ(i);

    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    let u, v;
    if (ay >= ax && ay >= az) {
      u = x * uvScale;
      v = z * uvScale;
    } else if (ax >= ay && ax >= az) {
      u = z * uvScale;
      v = y * uvScale;
    } else {
      u = x * uvScale;
      v = y * uvScale;
    }
    uv.setXY(i, u, v);

    // Normalized height from base skirt (0) to peak (1)
    const hNorm = skirtBottomY !== null && peakTopY !== null
      ? clamp((y - skirtBottomY) / (peakTopY - skirtBottomY), 0, 1)
      : clamp((y + scaleY) / (2 * scaleY), 0, 1);

    const patinaNoise = fbm3D(x * 1.45, y * 1.45, z * 1.45, 3, 2.0, 0.5, seed + 157);

    // 1. Bottom-hemisphere contact AO + damp soil staining (lower 28–35% of rock)
    const stainHeight = 0.31 + patinaNoise * 0.04;
    const contactT = 1.0 - smoothstep(0.0, stainHeight, hNorm);
    const underAO = lerp(1.0, 0.78, smoothstep(0.10, -0.55, ny));
    const soilAO_R = lerp(1.0, 0.49, contactT) * underAO;
    const soilAO_G = lerp(1.0, 0.43, contactT) * underAO;
    const soilAO_B = lerp(1.0, 0.38, contactT) * underAO;

    // 2. Sharper crevice contrast from Voronoi fracture lines
    const creviceShade = lerp(1.0, 0.58, clamp(crevices[i], 0, 1) * 0.85);

    // 3. Upward-facing alpine lichen/moss (ny > 0.58)
    const upFacet = smoothstep(0.56, 0.86, ny);
    const mossMask = upFacet * smoothstep(0.24, 0.62, hNorm)
      * smoothstep(-0.22, 0.34, patinaNoise)
      * mossStrength;

    // 4. Sun-bleached warm-grey granite ridge highlights on upper exposed facets
    const ridgeMask = smoothstep(0.46, 0.84, ridges[i]) * smoothstep(0.30, 0.78, hNorm)
      * (1.0 - mossMask * 0.65) * (1.0 - crevices[i] * 0.8);

    // Base granite -> alpine moss-olive -> warm-grey ridge highlight -> crevice & soil AO
    let cr = lerp(0.95, 0.64, mossMask);
    let cg = lerp(0.95, 0.74, mossMask);
    let cb = lerp(0.94, 0.50, mossMask);

    // Subtle warm-grey sun-bleached highlight along sharp ridges
    cr = lerp(cr, 1.04, ridgeMask * 0.42);
    cg = lerp(cg, 1.02, ridgeMask * 0.42);
    cb = lerp(cb, 0.98, ridgeMask * 0.42);

    cr = cr * creviceShade * soilAO_R;
    cg = cg * creviceShade * soilAO_G;
    cb = cb * creviceShade * soilAO_B;

    tmpColor.setRGB(clamp(cr, 0, 1), clamp(cg, 0, 1), clamp(cb, 0, 1));
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Variant 1: mossyBoulder (~2.4m wide x 1.7m tall, skirt to y = -0.25m)
// ---------------------------------------------------------------------------

function buildMossyBoulder(THREE, graniteMat, seed = 101) {
  const group = new THREE.Group();
  group.name = 'mossyBoulder';
  const rng = createRng(seed);

  // Main faceted granite boulder: ~2.35m wide, ~2.0m deep, y = -0.25m to +1.45m (1.70m tall)
  const mainGeo = createFacetedRockGeometry(THREE, {
    detail: 4,
    scaleX: 1.18,
    scaleY: 0.92,
    scaleZ: 1.04,
    seed: seed + 1,
    planeCount: 16,
    voronoiFreq: 2.2,
    voronoiDepth: 0.17,
    fbmFreq: 1.65,
    fbmAmp: 0.16,
    ridgeAmp: 0.12,
    uvScale: 0.72,
    mossStrength: 0.85,
    skirtBottomY: -0.25,
    peakTopY: 1.45,
  });
  const mainMesh = markShadows(new THREE.Mesh(mainGeo, graniteMat));
  mainMesh.name = 'mossyBoulder_main';
  group.add(mainMesh);

  // Secondary shoulder buttress fused into the main rock mass for asymmetrical profile
  const shoulderGeo = createFacetedRockGeometry(THREE, {
    detail: 3,
    scaleX: 0.62,
    scaleY: 0.50,
    scaleZ: 0.58,
    seed: seed + 29,
    planeCount: 12,
    voronoiFreq: 2.5,
    voronoiDepth: 0.14,
    fbmFreq: 1.9,
    fbmAmp: 0.14,
    ridgeAmp: 0.10,
    uvScale: 0.95,
    mossStrength: 0.8,
    skirtBottomY: -0.25,
    peakTopY: 0.72,
  });
  const shoulderMesh = markShadows(new THREE.Mesh(shoulderGeo, graniteMat));
  shoulderMesh.name = 'mossyBoulder_shoulder';
  shoulderMesh.position.set(0.68, 0, -0.34);
  shoulderMesh.rotation.y = 0.7;
  group.add(shoulderMesh);

  // 8 satellite talus rocks tucked cleanly around the base (all grounded to y = -0.25m)
  const talusSpecs = [
    { x: -0.96, z: 0.52, sx: 0.28, sy: 0.22, sz: 0.24, top: 0.26, ry: 0.4 },
    { x: -0.82, z: -0.68, sx: 0.34, sy: 0.26, sz: 0.28, top: 0.34, ry: 1.8 },
    { x: -0.22, z: 0.90, sx: 0.24, sy: 0.18, sz: 0.22, top: 0.20, ry: 2.5 },
    { x: 0.44, z: 0.84, sx: 0.30, sy: 0.24, sz: 0.26, top: 0.29, ry: 0.9 },
    { x: 0.98, z: 0.36, sx: 0.22, sy: 0.18, sz: 0.20, top: 0.19, ry: 3.1 },
    { x: 0.94, z: -0.64, sx: 0.20, sy: 0.16, sz: 0.18, top: 0.15, ry: 1.2 },
    { x: 0.18, z: -0.94, sx: 0.29, sy: 0.22, sz: 0.24, top: 0.25, ry: 4.0 },
    { x: -1.04, z: -0.10, sx: 0.21, sy: 0.17, sz: 0.19, top: 0.18, ry: 2.1 },
  ];

  talusSpecs.forEach((t, idx) => {
    const geo = createFacetedRockGeometry(THREE, {
      detail: 2,
      scaleX: t.sx,
      scaleY: t.sy,
      scaleZ: t.sz,
      seed: seed + 100 + idx * 19,
      planeCount: 10,
      voronoiFreq: 2.6,
      voronoiDepth: 0.13,
      fbmFreq: 2.0,
      fbmAmp: 0.15,
      ridgeAmp: 0.08,
      uvScale: 1.3,
      mossStrength: 0.45,
      skirtBottomY: -0.25,
      peakTopY: t.top,
    });
    const mesh = markShadows(new THREE.Mesh(geo, graniteMat));
    mesh.name = `mossyBoulder_talus_${idx}`;
    mesh.position.set(t.x + (rng() - 0.5) * 0.06, 0, t.z + (rng() - 0.5) * 0.06);
    mesh.rotation.y = t.ry;
    group.add(mesh);
  });

  // Merge all 10 static granite sub-meshes into a single mesh (identical visuals, 1 draw call)
  const srcGeos = [];
  for (const child of group.children) {
    if (child.isMesh && child.geometry) srcGeos.push(child.geometry);
  }
  const mergeRes = mergeStaticMeshesInGroup(group);
  if (mergeRes.mergedMeshes > 0) {
    const survivingGeos = new Set();
    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) survivingGeos.add(obj.geometry);
    });
    for (const g of srcGeos) {
      if (!survivingGeos.has(g)) g.dispose();
    }
  }

  return group;
}

// ---------------------------------------------------------------------------
// Variant 2: rockGardenSlab (~3.2m Z x 2.1m X x 0.45m peak, skirt y = -0.25m)
// ---------------------------------------------------------------------------

function createShaleSlabGeometry(THREE, width, depth, topHeight, bottomY, seed, tireCenterOffsetX = 0) {
  const segX = 18;
  const segY = 5;
  const segZ = 22;
  const geo = new THREE.BoxGeometry(width, 1.0, depth, segX, segY, segZ);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const colors = new Float32Array(pos.count * 3);

  const halfW = width * 0.5;
  const halfD = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i);
    const oy = pos.getY(i); // [-0.5, 0.5]
    const oz = pos.getZ(i);

    const tY = oy + 0.5; // 0 = bottom skirt, 1 = top surface
    const nx = ox / halfW; // [-1, 1]
    const nz = oz / halfD; // [-1, 1]
    const edgeDist = Math.max(Math.abs(nx), Math.abs(nz));

    // Organic irregular fracture contour along the slab perimeter
    const borderNoise = fbm3D(ox * 1.4, oy * 2.0, oz * 1.4, 3, 2.0, 0.5, seed + 17);
    const stepChip = ridgeFbm3D(ox * 2.6, tY * 3.0, oz * 2.6, 3, 2.1, 0.5, seed + 53) - 0.5;

    let x = ox;
    let z = oz;
    if (edgeDist > 0.72) {
      const pull = smoothstep(0.72, 1.0, edgeDist);
      x += Math.sign(ox || 1) * borderNoise * 0.14 * pull;
      z += Math.sign(oz || 1) * borderNoise * 0.14 * pull;
      // Slightly flare the buried skirt outward so it embeds seamlessly on slopes
      if (tY < 0.35) {
        const flare = (1.0 - tY / 0.35) * 0.08 * pull;
        x *= 1.0 + flare;
        z *= 1.0 + flare;
      }
    }

    // Stratified flat-ish top surface with rideable tire wear channel
    const flatRelief = fbm3D(x * 1.8, 0.25, z * 1.6, 4, 2.0, 0.45, seed + 89) * 0.055;
    const edgeDrop = smoothstep(0.68, 1.0, edgeDist) * 0.075;
    const tireCurveX = tireCenterOffsetX + Math.sin(z * 1.25) * 0.06;
    const distFromTire = Math.abs(x - tireCurveX);
    const tireGroove = (1.0 - smoothstep(0.06, 0.28, distFromTire)) * 0.022;

    const localTop = Math.max(bottomY + 0.18, topHeight + flatRelief - edgeDrop - tireGroove);

    // Side stratification shelf ripples
    let y = lerp(bottomY, localTop, tY);
    if (tY > 0.08 && tY < 0.96 && edgeDist > 0.92) {
      const strataLedge = Math.sin(tY * Math.PI * 6 + borderNoise * 2.5) * 0.028;
      x += nx * (strataLedge + stepChip * 0.045);
      z += nz * (strataLedge + stepChip * 0.045);
    }

    pos.setXYZ(i, x, y, z);

    // UV mapping aligned along Z so the tire-scuff wear line runs down the center
    const u = (x - tireCurveX) / 2.2 + 0.5;
    const v = z * 0.42 + 0.5;
    uv.setXY(i, u, v);
  }

  geo.computeVertexNormals();
  const nrm = geo.attributes.normal;

  // Vertex colors: dark earthy contact AO on lower 30–35%, alpine moss/lichen on upward shoulders,
  // warm dusty highlight along the rideable tire track
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = nrm.getY(i);

    const tY = clamp((y - bottomY) / Math.max(0.18, topHeight - bottomY), 0, 1);
    const tireCurveX = tireCenterOffsetX + Math.sin(z * 1.25) * 0.06;
    const distFromTire = Math.abs(x - tireCurveX);
    const patinaNoise = fbm3D(x * 1.6, y * 1.4, z * 1.6, 3, 2.0, 0.5, seed + 173);

    // Bottom-hemisphere contact AO + damp soil staining (lower ~30–35%)
    const stainHeight = 0.32 + patinaNoise * 0.04;
    const contactT = 1.0 - smoothstep(0.0, stainHeight, tY);
    const soilAO_R = lerp(1.0, 0.48, contactT);
    const soilAO_G = lerp(1.0, 0.42, contactT);
    const soilAO_B = lerp(1.0, 0.36, contactT);

    // Tire wear line vs mossy alpine shoulders on upward-facing facets (ny > 0.58)
    const tireMask = (1.0 - smoothstep(0.06, 0.32, distFromTire)) * smoothstep(0.65, 1.0, tY);
    const shoulderMoss = smoothstep(0.56, 0.86, ny) * smoothstep(0.45, 0.85, tY)
      * smoothstep(0.24, 0.55, distFromTire)
      * smoothstep(-0.15, 0.35, patinaNoise) * 0.55;

    let cr = lerp(0.92, 0.68, shoulderMoss);
    let cg = lerp(0.93, 0.77, shoulderMoss);
    let cb = lerp(0.94, 0.54, shoulderMoss);

    cr = lerp(cr, 1.04, tireMask * 0.65) * soilAO_R;
    cg = lerp(cg, 1.01, tireMask * 0.65) * soilAO_G;
    cb = lerp(cb, 0.96, tireMask * 0.65) * soilAO_B;

    colors[i * 3] = clamp(cr, 0, 1);
    colors[i * 3 + 1] = clamp(cg, 0, 1);
    colors[i * 3 + 2] = clamp(cb, 0, 1);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function buildRockGardenSlab(THREE, shaleMat, graniteMat, earthMat, seed = 202) {
  const group = new THREE.Group();
  group.name = 'rockGardenSlab';
  const rng = createRng(seed);

  // Embedded trailbed skirt underneath the entire feature (y = -0.25m to ~0.06m)
  const bedGeo = new THREE.BoxGeometry(2.02, 0.31, 3.12, 12, 2, 18);
  const bedPos = bedGeo.attributes.position;
  const bedColors = new Float32Array(bedPos.count * 3);
  for (let i = 0; i < bedPos.count; i++) {
    const x = bedPos.getX(i);
    const y = bedPos.getY(i);
    const z = bedPos.getZ(i);
    const isTop = y > 0;
    if (isTop) {
      const edge = Math.max(Math.abs(x) / 1.01, Math.abs(z) / 1.56);
      const bump = fbm3D(x * 1.9, 0.5, z * 1.5, 3, 2.0, 0.5, seed + 5) * 0.045;
      bedPos.setY(i, 0.055 + bump - smoothstep(0.75, 1.0, edge) * 0.09);
    } else {
      bedPos.setY(i, -0.25);
    }
    const bedAO = lerp(0.46, 0.96, smoothstep(-0.25, 0.08, bedPos.getY(i)));
    bedColors[i * 3] = bedAO;
    bedColors[i * 3 + 1] = bedAO * 0.95;
    bedColors[i * 3 + 2] = bedAO * 0.89;
  }
  bedGeo.computeVertexNormals();
  bedGeo.setAttribute('color', new THREE.BufferAttribute(bedColors, 3));
  const bedMesh = markShadows(new THREE.Mesh(bedGeo, earthMat));
  bedMesh.name = 'rockGardenSlab_earthBed';
  group.add(bedMesh);

  // 5 stepped rideable shale/granite slabs along Z (-1.6m to +1.6m, peak height = 0.45m)
  const slabDefs = [
    { x: -0.04, z: -1.16, w: 1.72, d: 0.90, top: 0.22, rx: 0.05, rz: -0.02, ry: 0.03 },
    { x: 0.08,  z: -0.52, w: 1.88, d: 0.86, top: 0.34, rx: -0.03, rz: 0.03, ry: -0.05 },
    { x: -0.02, z:  0.08, w: 2.04, d: 0.92, top: 0.45, rx: 0.015, rz: -0.015, ry: 0.02 },
    { x: 0.06,  z:  0.66, w: 1.86, d: 0.88, top: 0.32, rx: -0.045, rz: -0.02, ry: 0.04 },
    { x: -0.06, z:  1.18, w: 1.66, d: 0.82, top: 0.19, rx: -0.06, rz: 0.025, ry: -0.03 },
  ];

  slabDefs.forEach((s, i) => {
    const geo = createShaleSlabGeometry(THREE, s.w, s.d, s.top, -0.25, seed + 20 + i * 31, -s.x);
    const mesh = markShadows(new THREE.Mesh(geo, shaleMat));
    mesh.name = `rockGardenSlab_slab_${i}`;
    mesh.position.set(s.x, 0, s.z);
    mesh.rotation.set(s.rx, s.ry, s.rz);
    group.add(mesh);
  });

  // 14 embedded cobbles & shoulder chock stones framing the DH line
  const cobbleSpecs = [
    { x: -0.92, z: -1.10, sx: 0.18, sy: 0.14, sz: 0.16, top: 0.21 },
    { x:  0.88, z: -1.04, sx: 0.22, sy: 0.16, sz: 0.18, top: 0.24 },
    { x: -0.94, z: -0.44, sx: 0.24, sy: 0.18, sz: 0.20, top: 0.31 },
    { x:  0.94, z: -0.32, sx: 0.20, sy: 0.15, sz: 0.19, top: 0.29 },
    { x: -0.96, z:  0.18, sx: 0.20, sy: 0.17, sz: 0.22, top: 0.37 },
    { x:  0.96, z:  0.22, sx: 0.23, sy: 0.18, sz: 0.20, top: 0.38 },
    { x: -0.90, z:  0.76, sx: 0.21, sy: 0.15, sz: 0.17, top: 0.27 },
    { x:  0.90, z:  0.82, sx: 0.19, sy: 0.14, sz: 0.18, top: 0.25 },
    { x: -0.82, z:  1.26, sx: 0.17, sy: 0.13, sz: 0.15, top: 0.17 },
    { x:  0.80, z:  1.24, sx: 0.16, sy: 0.12, sz: 0.16, top: 0.16 },
    // Small embedded wedge cobbles near step seams (kept off dead center for rideability)
    { x: -0.48, z: -0.80, sx: 0.13, sy: 0.10, sz: 0.12, top: 0.28 },
    { x:  0.52, z: -0.18, sx: 0.14, sy: 0.11, sz: 0.13, top: 0.38 },
    { x: -0.46, z:  0.40, sx: 0.13, sy: 0.10, sz: 0.12, top: 0.36 },
    { x:  0.48, z:  0.94, sx: 0.12, sy: 0.09, sz: 0.11, top: 0.24 },
  ];

  cobbleSpecs.forEach((c, idx) => {
    const geo = createFacetedRockGeometry(THREE, {
      detail: 2,
      scaleX: c.sx,
      scaleY: c.sy,
      scaleZ: c.sz,
      seed: seed + 300 + idx * 23,
      planeCount: 10,
      voronoiFreq: 2.8,
      voronoiDepth: 0.12,
      fbmFreq: 2.1,
      fbmAmp: 0.14,
      ridgeAmp: 0.07,
      uvScale: 1.4,
      mossStrength: 0.35,
      skirtBottomY: -0.25,
      peakTopY: c.top,
    });
    const mesh = markShadows(new THREE.Mesh(geo, graniteMat));
    mesh.name = `rockGardenSlab_cobble_${idx}`;
    mesh.position.set(c.x, 0, c.z);
    mesh.rotation.y = rng() * Math.PI * 2;
    group.add(mesh);
  });

  // Merge same-material sub-meshes (5 shale slabs -> 1, 14 granite cobbles -> 1, earth bed untouched)
  const srcGeos = [];
  for (const child of group.children) {
    if (child.isMesh && child.geometry) srcGeos.push(child.geometry);
  }
  const mergeRes = mergeStaticMeshesInGroup(group);
  if (mergeRes.mergedMeshes > 0) {
    const survivingGeos = new Set();
    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) survivingGeos.add(obj.geometry);
    });
    for (const g of srcGeos) {
      if (!survivingGeos.has(g)) g.dispose();
    }
  }

  return group;
}

// ---------------------------------------------------------------------------
// Variant 3: rootAndScreeCluster (~2.2m wide x 0.55m tall, skirt y = -0.25m)
// ---------------------------------------------------------------------------

/**
 * Builds a tapered, oval, gnarled exposed tree root along a CatmullRomCurve3.
 */
function createGnarledRootGeometry(THREE, points, startRadius, endRadius, tubularSegs, radialSegs, seed) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const vertCount = (tubularSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const pt = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];

    // Knobby organic taper
    const baseR = lerp(startRadius, endRadius, Math.pow(t, 0.85));
    const knot = 1.0 + Math.sin(t * Math.PI * 5 + seed) * 0.14 + fbm3D(pt.x * 3.0, pt.y * 3.0, pt.z * 3.0, 2, 2.0, 0.5, seed) * 0.22;
    const r = Math.max(0.014, baseR * knot);

    for (let j = 0; j <= radialSegs; j++) {
      const s = j / radialSegs;
      const angle = s * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      // Slight vertical flattening + bark ridge irregularity
      const barkRib = 1.0 + Math.sin(angle * 5 + t * 8.0 + seed) * 0.08;
      const rx = cos * r * 1.12 * barkRib;
      const ry = sin * r * 0.84 * barkRib;

      const vx = pt.x + rx * N.x + ry * B.x;
      const vy = pt.y + rx * N.y + ry * B.y;
      const vz = pt.z + rx * N.z + ry * B.z;

      const idx = i * (radialSegs + 1) + j;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;

      uvs[idx * 2] = s * 1.6;
      uvs[idx * 2 + 1] = t * 3.2;

      // Darken undersides and buried ends
      const ao = lerp(0.46, 1.0, smoothstep(-0.18, 0.30, vy));
      colors[idx * 3] = ao;
      colors[idx * 3 + 1] = ao * 0.96;
      colors[idx * 3 + 2] = ao * 0.92;
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * (radialSegs + 1) + j;
      const b = (i + 1) * (radialSegs + 1) + j;
      const c = (i + 1) * (radialSegs + 1) + (j + 1);
      const d = i * (radialSegs + 1) + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildRootAndScreeCluster(THREE, barkMat, graniteMat, earthMat, seed = 303) {
  const group = new THREE.Group();
  group.name = 'rootAndScreeCluster';
  const rng = createRng(seed);

  // Damp earth mound base with solid skirt at y = -0.25m
  const moundGeo = new THREE.CylinderGeometry(1.02, 1.12, 0.42, 28, 4);
  const mPos = moundGeo.attributes.position;
  const mColors = new Float32Array(mPos.count * 3);
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    const dist = Math.sqrt(x * x + z * z);
    const normR = clamp(dist / 1.05, 0, 1);

    if (y > 0) {
      const dome = (1.0 - normR * normR) * 0.24;
      const rut = fbm3D(x * 2.1, 0.2, z * 2.1, 4, 2.0, 0.5, seed + 17) * 0.085;
      mPos.setY(i, 0.04 + dome + rut);
    } else {
      mPos.setY(i, -0.25);
    }
    const warp = fbm3D(x * 1.5, y * 1.2, z * 1.5, 2, 2.0, 0.5, seed + 33) * 0.09;
    mPos.setX(i, x * (1.0 + warp));
    mPos.setZ(i, z * (0.92 + warp));

    const ao = lerp(0.58, 1.0, smoothstep(-0.25, 0.22, mPos.getY(i)));
    mColors[i * 3] = ao;
    mColors[i * 3 + 1] = ao;
    mColors[i * 3 + 2] = ao;
  }
  moundGeo.computeVertexNormals();
  moundGeo.setAttribute('color', new THREE.BufferAttribute(mColors, 3));
  const moundMesh = markShadows(new THREE.Mesh(moundGeo, earthMat));
  moundMesh.name = 'rootAndScreeCluster_earthMound';
  group.add(moundMesh);

  // 7 primary gnarled roots arching across the damp earth (peaking near y = 0.52-0.55m)
  const rootPaths = [
    {
      startR: 0.115, endR: 0.028,
      pts: [
        new THREE.Vector3(-1.02, -0.26, -0.28),
        new THREE.Vector3(-0.56,  0.26, -0.10),
        new THREE.Vector3(-0.10,  0.46,  0.04),
        new THREE.Vector3( 0.42,  0.34,  0.18),
        new THREE.Vector3( 0.88,  0.08,  0.36),
        new THREE.Vector3( 1.04, -0.26,  0.48),
      ],
    },
    {
      startR: 0.095, endR: 0.024,
      pts: [
        new THREE.Vector3(-0.92, -0.26,  0.46),
        new THREE.Vector3(-0.48,  0.22,  0.30),
        new THREE.Vector3(-0.04,  0.40,  0.12),
        new THREE.Vector3( 0.34,  0.29, -0.18),
        new THREE.Vector3( 0.72,  0.06, -0.44),
        new THREE.Vector3( 0.92, -0.26, -0.58),
      ],
    },
    {
      startR: 0.088, endR: 0.022,
      pts: [
        new THREE.Vector3(-0.34, -0.26, -0.82),
        new THREE.Vector3(-0.20,  0.20, -0.44),
        new THREE.Vector3(-0.08,  0.42, -0.04),
        new THREE.Vector3( 0.10,  0.30,  0.38),
        new THREE.Vector3( 0.26,  0.06,  0.70),
        new THREE.Vector3( 0.36, -0.26,  0.86),
      ],
    },
    {
      startR: 0.072, endR: 0.020,
      pts: [
        new THREE.Vector3( 0.28, -0.26, -0.78),
        new THREE.Vector3( 0.14,  0.16, -0.42),
        new THREE.Vector3(-0.06,  0.31, -0.12),
        new THREE.Vector3(-0.32,  0.20,  0.22),
        new THREE.Vector3(-0.60, -0.26,  0.62),
      ],
    },
    {
      startR: 0.065, endR: 0.018,
      pts: [
        new THREE.Vector3(-0.98, -0.26,  0.10),
        new THREE.Vector3(-0.64,  0.18, -0.32),
        new THREE.Vector3(-0.28,  0.28, -0.58),
        new THREE.Vector3( 0.12,  0.14, -0.68),
        new THREE.Vector3( 0.44, -0.26, -0.62),
      ],
    },
    {
      startR: 0.062, endR: 0.018,
      pts: [
        new THREE.Vector3(-0.56, -0.26,  0.76),
        new THREE.Vector3(-0.18,  0.14,  0.56),
        new THREE.Vector3( 0.24,  0.26,  0.50),
        new THREE.Vector3( 0.62,  0.10,  0.42),
        new THREE.Vector3( 0.88, -0.26,  0.18),
      ],
    },
    {
      startR: 0.056, endR: 0.016,
      pts: [
        new THREE.Vector3(-0.68, -0.26, -0.60),
        new THREE.Vector3(-0.38,  0.30, -0.18),
        new THREE.Vector3( 0.04,  0.36, -0.24),
        new THREE.Vector3( 0.56,  0.16, -0.14),
        new THREE.Vector3( 0.96, -0.26, -0.02),
      ],
    },
  ];

  rootPaths.forEach((rp, idx) => {
    const geo = createGnarledRootGeometry(THREE, rp.pts, rp.startR, rp.endR, 26, 10, seed + 100 + idx * 29);
    const mesh = markShadows(new THREE.Mesh(geo, barkMat));
    mesh.name = `rootAndScreeCluster_root_${idx}`;
    group.add(mesh);
  });

  // 14 wedged angular scree rocks jammed between and beneath the arching roots
  const screeSpecs = [
    { x: -0.44, z:  0.04, sx: 0.22, sy: 0.18, sz: 0.19, top: 0.34 },
    { x:  0.22, z:  0.02, sx: 0.26, sy: 0.20, sz: 0.21, top: 0.36 },
    { x: -0.12, z:  0.44, sx: 0.24, sy: 0.16, sz: 0.18, top: 0.30 },
    { x:  0.04, z: -0.40, sx: 0.25, sy: 0.19, sz: 0.20, top: 0.35 },
    { x:  0.54, z: -0.24, sx: 0.21, sy: 0.17, sz: 0.17, top: 0.27 },
    { x: -0.58, z: -0.34, sx: 0.19, sy: 0.16, sz: 0.17, top: 0.25 },
    { x:  0.46, z:  0.42, sx: 0.20, sy: 0.15, sz: 0.16, top: 0.24 },
    { x: -0.48, z:  0.46, sx: 0.18, sy: 0.14, sz: 0.16, top: 0.22 },
    { x:  0.76, z:  0.14, sx: 0.17, sy: 0.13, sz: 0.15, top: 0.18 },
    { x: -0.78, z:  0.18, sx: 0.16, sy: 0.13, sz: 0.14, top: 0.17 },
    { x: -0.20, z: -0.64, sx: 0.15, sy: 0.12, sz: 0.13, top: 0.16 },
    { x:  0.26, z:  0.64, sx: 0.14, sy: 0.11, sz: 0.13, top: 0.15 },
    { x: -0.02, z:  0.18, sx: 0.16, sy: 0.14, sz: 0.15, top: 0.29 },
    { x:  0.34, z: -0.52, sx: 0.15, sy: 0.12, sz: 0.14, top: 0.19 },
  ];

  screeSpecs.forEach((sc, idx) => {
    const geo = createFacetedRockGeometry(THREE, {
      detail: 2,
      scaleX: sc.sx,
      scaleY: sc.sy,
      scaleZ: sc.sz,
      seed: seed + 400 + idx * 17,
      planeCount: 11,
      voronoiFreq: 2.9,
      voronoiDepth: 0.15,
      fbmFreq: 2.2,
      fbmAmp: 0.14,
      ridgeAmp: 0.10,
      uvScale: 1.5,
      mossStrength: 0.28,
      skirtBottomY: -0.25,
      peakTopY: sc.top,
    });
    const mesh = markShadows(new THREE.Mesh(geo, graniteMat));
    mesh.name = `rootAndScreeCluster_scree_${idx}`;
    mesh.position.set(sc.x, 0, sc.z);
    mesh.rotation.y = rng() * Math.PI * 2;
    group.add(mesh);
  });

  // Merge same-material sub-meshes (7 bark roots -> 1, 14 granite scree -> 1, earth mound untouched)
  const srcGeos = [];
  for (const child of group.children) {
    if (child.isMesh && child.geometry) srcGeos.push(child.geometry);
  }
  const mergeRes = mergeStaticMeshesInGroup(group);
  if (mergeRes.mergedMeshes > 0) {
    const survivingGeos = new Set();
    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) survivingGeos.add(obj.geometry);
    });
    for (const g of srcGeos) {
      if (!survivingGeos.has(g)) g.dispose();
    }
  }

  return group;
}

// ---------------------------------------------------------------------------
// Bounds Computation & Public Export
// ---------------------------------------------------------------------------

function computeBounds(THREE, obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    min: box.min.clone(),
    max: box.max.clone(),
    size,
    width: size.x,
    height: size.y,
    depth: size.z,
    minY: box.min.y,
    peakY: box.max.y,
  };
}

/**
 * Creates hyper-detailed Alpine / Pacific-Northwest DH trail rock features.
 *
 * @param {object} THREE - The Three.js namespace object (no bare imports).
 * @param {object} [options={}]
 * @param {number} [options.seed=42] - Deterministic PRNG seed.
 * @param {number} [options.anisotropy=8] - Texture anisotropic filtering level.
 * @param {number} [options.graniteSize=1024] - Granite albedo/normal/roughness resolution.
 * @param {number} [options.shaleSize=1024] - Shale albedo/normal/roughness resolution.
 * @param {number} [options.barkSize=512] - Bark albedo/normal/roughness resolution.
 * @returns {{ group, variants, bounds, dispose }}
 */
export function createTrailRocks(THREE, options = {}) {
  const {
    seed = 42,
    anisotropy = 8,
    graniteSize = 1024,
    shaleSize = 1024,
    barkSize = 512,
  } = options;

  // Generate procedural PBR texture sets
  const graniteTex = generateAlpineGraniteTextures(THREE, graniteSize, seed + 1001, anisotropy);
  const shaleTex = generateLayeredShaleTextures(THREE, shaleSize, seed + 2003, anisotropy);
  const barkTex = generateDampBarkTextures(THREE, barkSize, seed + 3001, anisotropy);
  const earthTex = generateDampEarthTextures(THREE, barkSize, seed + 4001, anisotropy);

  // Build physically-based MeshStandardMaterials
  // roughness = 1.0 so roughnessMap values [0.68..0.92] pass through unmodified.
  const graniteMat = new THREE.MeshStandardMaterial({
    name: 'AlpineGraniteMossMat',
    map: graniteTex.map,
    normalMap: graniteTex.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: graniteTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    vertexColors: true,
  });

  const shaleMat = new THREE.MeshStandardMaterial({
    name: 'LayeredShaleRockGardenMat',
    map: shaleTex.map,
    normalMap: shaleTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: shaleTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
    vertexColors: true,
  });

  const barkMat = new THREE.MeshStandardMaterial({
    name: 'DampMudBarkMat',
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    vertexColors: true,
  });

  const earthMat = new THREE.MeshStandardMaterial({
    name: 'DampForestEarthMat',
    map: earthTex.map,
    normalMap: earthTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: earthTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.01,
    vertexColors: true,
  });

  // Build 3 distinct ready-to-place variants (each centered at x=0, z=0, skirt at y=-0.25m)
  const mossyBoulder = buildMossyBoulder(THREE, graniteMat, seed + 101);
  const rockGardenSlab = buildRockGardenSlab(THREE, shaleMat, graniteMat, earthMat, seed + 202);
  const rootAndScreeCluster = buildRootAndScreeCluster(THREE, barkMat, graniteMat, earthMat, seed + 303);

  const variants = {
    mossyBoulder,
    rockGardenSlab,
    rootAndScreeCluster,
  };

  // Compute local bounds of each standalone variant before preview positioning
  const bounds = {
    mossyBoulder: computeBounds(THREE, mossyBoulder),
    rockGardenSlab: computeBounds(THREE, rockGardenSlab),
    rootAndScreeCluster: computeBounds(THREE, rootAndScreeCluster),
  };

  // Arrange preview group cleanly as specified
  const group = new THREE.Group();
  group.name = 'TrailRocksPreviewGroup';

  mossyBoulder.position.set(-3.6, 0, 0);
  rockGardenSlab.position.set(0, 0, 0);
  rootAndScreeCluster.position.set(3.6, 0, 0);

  group.add(mossyBoulder);
  group.add(rockGardenSlab);
  group.add(rootAndScreeCluster);

  bounds.group = computeBounds(THREE, group);

  // Full cleanup helper
  function dispose() {
    const geometries = new Set();
    const materials = new Set([graniteMat, shaleMat, barkMat, earthMat]);
    const textures = new Set([
      graniteTex.map, graniteTex.normalMap, graniteTex.roughnessMap,
      shaleTex.map, shaleTex.normalMap, shaleTex.roughnessMap,
      barkTex.map, barkTex.normalMap, barkTex.roughnessMap,
      earthTex.map, earthTex.normalMap, earthTex.roughnessMap,
    ]);

    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry) {
        geometries.add(obj.geometry);
      }
    });

    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }

  return { group, variants, bounds, dispose };
}
