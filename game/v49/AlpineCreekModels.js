/**
 * AlpineCreekModels.js
 * 100% offline, standalone Three.js ES module generating high-detail procedural
 * 3D models and 512x512 Canvas PBR textures for a living alpine mountain creek
 * and rocky waterfall gully (APEX DH-29).
 *
 * Exports:
 *   createAlpineCreekEnvironment(THREE, options = {})
 *     -> { group, boulderCoords, dispose() }
 *
 * Zero external imports or network requests. All geometries, materials, and
 * CanvasTextures are tracked and cleanly released by dispose().
 */

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRNG(seed = 29049) {
  let state = seed >>> 0;
  return function rand() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Fast Deterministic 3D & Tileable 2D Value Noise / fBm
// ---------------------------------------------------------------------------
function hash3(ix, iy, iz, seed = 0) {
  let n =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1274126177);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function noise3(x, y, z, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, fx);
  const x10 = lerp(c010, c110, fx);
  const x01 = lerp(c001, c101, fx);
  const x11 = lerp(c011, c111, fx);
  return lerp(lerp(x00, x10, fy), lerp(x01, x11, fy), fz) * 2 - 1;
}

function fbm3(x, y, z, octaves = 4, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x * freq, y * freq, z * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / (norm || 1);
}

function tileHash2(ix, iy, px, py, seed = 0) {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let n =
    Math.imul(x, 374761393) +
    Math.imul(y, 668265263) +
    Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function tileNoise2(u, v, px, py, seed = 0) {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const a = tileHash2(ix, iy, px, py, seed);
  const b = tileHash2(ix + 1, iy, px, py, seed);
  const c = tileHash2(ix, iy + 1, px, py, seed);
  const d = tileHash2(ix + 1, iy + 1, px, py, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function tileFbm2(u, v, basePeriod = 8, octaves = 5, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let p = basePeriod;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise2(u, v, p, p, seed + i * 57) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / (norm || 1);
}

// ---------------------------------------------------------------------------
// 512x512 Procedural Canvas PBR Texture Helpers (map, Sobel normalMap, roughnessMap)
// ---------------------------------------------------------------------------
function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function heightToSobelNormalCanvas(heightField, size, strength = 2.6) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const sample = (x, y) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightField[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      // 3x3 Sobel gradients
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;

      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function finalizeTexture(THREE, canvas, isColor, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  if (isColor) {
    if ('colorSpace' in tex && THREE.SRGBColorSpace) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if ('encoding' in tex && THREE.sRGBEncoding) {
      tex.encoding = THREE.sRGBEncoding;
    }
  } else if ('colorSpace' in tex && THREE.NoColorSpace) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function buildPBRTextureSet(
  THREE,
  size,
  generatorFn,
  normalStrength,
  repeatX,
  repeatY,
  registry
) {
  const albedoCanvas = makeCanvas(size);
  const roughCanvas = makeCanvas(size);
  const aCtx = albedoCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const heightField = new Float32Array(size * size);

  generatorFn(size, aImg.data, rImg.data, heightField);

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const normalCanvas = heightToSobelNormalCanvas(
    heightField,
    size,
    normalStrength
  );

  const map = finalizeTexture(THREE, albedoCanvas, true, repeatX, repeatY);
  const normalMap = finalizeTexture(
    THREE,
    normalCanvas,
    false,
    repeatX,
    repeatY
  );
  const roughnessMap = finalizeTexture(
    THREE,
    roughCanvas,
    false,
    repeatX,
    repeatY
  );

  registry.textures.push(map, normalMap, roughnessMap);
  return { map, normalMap, roughnessMap };
}

/**
 * 1) Alpine Granite PBR Texture Suite (512x512)
 *    Speckled quartz/feldspar/biotite crystals, iron mineral veins,
 *    crisp micro-fractures for close-up inspection.
 */
function createGraniteTextures(THREE, size, registry) {
  return buildPBRTextureSet(
    THREE,
    size,
    (s, aData, rData, hField) => {
      for (let y = 0; y < s; y++) {
        const v = y / s;
        for (let x = 0; x < s; x++) {
          const u = x / s;
          const idx = y * s + x;
          const p = idx * 4;

          const macro = tileFbm2(u, v, 6, 4, 11);
          const warpX = u + (macro - 0.5) * 0.08;
          const warpY = v + (tileFbm2(u, v, 8, 3, 29) - 0.5) * 0.08;

          // Stratified fissure cracks
          const strataRaw = tileFbm2(warpX, warpY * 1.8, 10, 4, 73);
          const crack = Math.pow(
            1 - clamp(Math.abs(strataRaw - 0.5) * 8.5, 0, 1),
            2.2
          );
          const fineGrain = tileNoise2(u, v, 96, 96, 101);
          const microCrystal = tileNoise2(u, v, 192, 192, 137);
          const speck = tileNoise2(u, v, 128, 128, 211);

          // Mineral composition: pale quartz, warm feldspar, dark biotite flecks
          let lum = lerp(0.58, 0.9, macro);
          if (speck > 0.72) lum += 0.14; // quartz glint
          else if (speck < 0.24) lum -= 0.28; // dark biotite
          lum += (fineGrain - 0.5) * 0.14 + (microCrystal - 0.5) * 0.09;
          lum -= crack * 0.36;

          // Subtle warm iron oxide staining along fractures
          const stain =
            smoothstep(0.58, 0.85, tileFbm2(u, v, 7, 3, 307)) * 0.14;
          const r = clamp((lum + stain * 0.38) * 244, 0, 255);
          const g = clamp((lum + stain * 0.14) * 240, 0, 255);
          const b = clamp((lum - stain * 0.2) * 234, 0, 255);

          aData[p] = r;
          aData[p + 1] = g;
          aData[p + 2] = b;
          aData[p + 3] = 255;

          const h = clamp(
            macro * 0.48 +
              fineGrain * 0.24 +
              microCrystal * 0.12 -
              crack * 0.48,
            0,
            1
          );
          hField[idx] = h;

          // Base roughness: quartz flecks slightly smoother, fissures rough
          let rough = lerp(0.68, 0.92, 1 - macro * 0.4);
          if (speck > 0.75) rough -= 0.18;
          rough += crack * 0.14;
          const rv = Math.round(clamp(rough, 0.18, 0.98) * 255);
          rData[p] = rv;
          rData[p + 1] = rv;
          rData[p + 2] = rv;
          rData[p + 3] = 255;
        }
      }
    },
    3.1,
    1.5,
    1.5,
    registry
  );
}

/**
 * 2) Stratified Waterfall Slate / Ledge PBR Texture Suite (512x512)
 *    Horizontal bedding planes, cleaved rock shelves, wet mineral sheen streaks.
 */
function createSlateTextures(THREE, size, registry) {
  return buildPBRTextureSet(
    THREE,
    size,
    (s, aData, rData, hField) => {
      for (let y = 0; y < s; y++) {
        const v = y / s;
        for (let x = 0; x < s; x++) {
          const u = x / s;
          const idx = y * s + x;
          const p = idx * 4;

          const macro = tileFbm2(u, v, 5, 4, 41);
          const waveV = v + (macro - 0.5) * 0.045;
          const bedding = Math.sin(waveV * Math.PI * 22) * 0.5 + 0.5;
          const shelfEdge = smoothstep(0.62, 0.96, bedding);
          const crevice = Math.pow(1 - bedding, 3.0);

          const streak = tileFbm2(u * 2.0, v * 0.5, 10, 4, 83);
          const micro = tileNoise2(u, v, 144, 144, 173);

          // Thin diagonal pale quartz vein
          const veinField = Math.abs(
            tileFbm2(u + v * 0.35, v, 9, 3, 251) - 0.5
          );
          const vein = smoothstep(0.032, 0.008, veinField);

          let baseR = lerp(0.32, 0.58, macro) * (1 - crevice * 0.42);
          let baseG = lerp(0.35, 0.6, macro) * (1 - crevice * 0.4);
          let baseB = lerp(0.38, 0.62, macro) * (1 - crevice * 0.36);

          // Subtle moss tint tucked inside deep horizontal bedding seams
          const seamMoss = crevice * smoothstep(0.5, 0.8, streak) * 0.35;
          baseR = lerp(baseR, 0.23, seamMoss);
          baseG = lerp(baseG, 0.36, seamMoss);
          baseB = lerp(baseB, 0.16, seamMoss);

          // Quartz vein highlight
          baseR = lerp(baseR, 0.82, vein * 0.55);
          baseG = lerp(baseG, 0.81, vein * 0.55);
          baseB = lerp(baseB, 0.78, vein * 0.55);

          baseR += (micro - 0.5) * 0.06;
          baseG += (micro - 0.5) * 0.06;
          baseB += (micro - 0.5) * 0.06;

          aData[p] = clamp(baseR * 255, 0, 255);
          aData[p + 1] = clamp(baseG * 255, 0, 255);
          aData[p + 2] = clamp(baseB * 255, 0, 255);
          aData[p + 3] = 255;

          hField[idx] = clamp(
            macro * 0.34 + shelfEdge * 0.38 + micro * 0.14 - crevice * 0.32,
            0,
            1
          );

          // Glossy wet water streaks down vertical faces
          const wetStreak = smoothstep(0.45, 0.78, streak);
          const rough = clamp(
            lerp(0.62, 0.18, wetStreak) + seamMoss * 0.38 + crevice * 0.14,
            0.14,
            0.96
          );
          const rv = Math.round(rough * 255);
          rData[p] = rv;
          rData[p + 1] = rv;
          rData[p + 2] = rv;
          rData[p + 3] = 255;
        }
      }
    },
    3.4,
    2.0,
    1.2,
    registry
  );
}

/**
 * 3) Smooth Wet Riverbed Cobble Texture Suite (512x512)
 */
function createCobbleTextures(THREE, size, registry) {
  return buildPBRTextureSet(
    THREE,
    size,
    (s, aData, rData, hField) => {
      for (let y = 0; y < s; y++) {
        const v = y / s;
        for (let x = 0; x < s; x++) {
          const u = x / s;
          const idx = y * s + x;
          const p = idx * 4;

          const macro = tileFbm2(u, v, 6, 4, 67);
          const band =
            Math.sin((u * 0.4 + v * 0.9 + macro * 0.5) * Math.PI * 10) * 0.5 +
            0.5;
          const pits = tileNoise2(u, v, 96, 96, 151);
          const micro = tileNoise2(u, v, 192, 192, 199);

          const lum = clamp(
            lerp(0.68, 0.96, macro * 0.72 + band * 0.28) +
              (pits - 0.5) * 0.12 +
              (micro - 0.5) * 0.06,
            0,
            1
          );

          aData[p] = clamp(lum * 250, 0, 255);
          aData[p + 1] = clamp(lum * 248, 0, 255);
          aData[p + 2] = clamp(lum * 243, 0, 255);
          aData[p + 3] = 255;

          hField[idx] = clamp(macro * 0.55 + band * 0.25 + pits * 0.2, 0, 1);

          // Glossy wet river-worn stone sheen
          const rough = clamp(0.16 + (1 - macro) * 0.18 + (1 - pits) * 0.08, 0.12, 0.46);
          const rv = Math.round(rough * 255);
          rData[p] = rv;
          rData[p + 1] = rv;
          rData[p + 2] = rv;
          rData[p + 3] = 255;
        }
      }
    },
    1.55,
    1.0,
    1.0,
    registry
  );
}

/**
 * 4) Weathered Cedar Driftwood Bark & Lichen PBR Texture Suite (512x512)
 */
function createBarkTextures(THREE, size, registry) {
  return buildPBRTextureSet(
    THREE,
    size,
    (s, aData, rData, hField) => {
      for (let y = 0; y < s; y++) {
        const v = y / s;
        for (let x = 0; x < s; x++) {
          const u = x / s;
          const idx = y * s + x;
          const p = idx * 4;

          const warp = tileFbm2(u, v, 6, 3, 19);
          // Longitudinal bark furrows along U
          const furrowBase = tileFbm2(u * 0.45, v * 5.0 + (warp - 0.5) * 0.28, 12, 4, 97);
          const ridge = smoothstep(0.28, 0.78, furrowBase);
          const split = Math.pow(1 - furrowBase, 2.8);
          const fiber = tileNoise2(u * 2, v * 8, 24, 96, 181);

          // Pale sage/chartreuse alpine lichen flecks
          const lichenNoise = tileFbm2(u, v, 10, 4, 313);
          const lichen = smoothstep(0.68, 0.8, lichenNoise) * ridge;

          // Neutral-warm cedar tone multiplied by vertex colors for moss/wetness
          let r = lerp(0.32, 0.78, ridge) * (1 - split * 0.45);
          let g = lerp(0.28, 0.68, ridge) * (1 - split * 0.45);
          let b = lerp(0.24, 0.56, ridge) * (1 - split * 0.45);

          r += (fiber - 0.5) * 0.08;
          g += (fiber - 0.5) * 0.07;
          b += (fiber - 0.5) * 0.06;

          // Blend lichen patches
          r = lerp(r, 0.62, lichen * 0.65);
          g = lerp(g, 0.7, lichen * 0.65);
          b = lerp(b, 0.52, lichen * 0.65);

          aData[p] = clamp(r * 255, 0, 255);
          aData[p + 1] = clamp(g * 255, 0, 255);
          aData[p + 2] = clamp(b * 255, 0, 255);
          aData[p + 3] = 255;

          hField[idx] = clamp(
            ridge * 0.62 + fiber * 0.18 + lichen * 0.12 - split * 0.38,
            0,
            1
          );

          const rough = clamp(0.76 + split * 0.18 + lichen * 0.06, 0.68, 0.98);
          const rv = Math.round(rough * 255);
          rData[p] = rv;
          rData[p + 1] = rv;
          rData[p + 2] = rv;
          rData[p + 3] = 255;
        }
      }
    },
    3.8,
    2.5,
    1.2,
    registry
  );
}

/**
 * 5) Alpine Foliage / Fern Vein PBR Texture Suite (512x512)
 */
function createFoliageTextures(THREE, size, registry) {
  return buildPBRTextureSet(
    THREE,
    size,
    (s, aData, rData, hField) => {
      for (let y = 0; y < s; y++) {
        const v = y / s;
        for (let x = 0; x < s; x++) {
          const u = x / s;
          const idx = y * s + x;
          const p = idx * 4;

          const midDist = Math.abs(u - 0.5) * 2.0;
          const veinWave =
            Math.sin((v * 24 - midDist * 6.5) * Math.PI) * 0.5 + 0.5;
          const midrib = smoothstep(0.11, 0.0, midDist);
          const fine = tileFbm2(u, v, 14, 3, 233);

          const lum = clamp(
            0.76 + veinWave * 0.12 + midrib * 0.1 + (fine - 0.5) * 0.12,
            0,
            1
          );
          aData[p] = clamp(lum * 228, 0, 255);
          aData[p + 1] = clamp(lum * 250, 0, 255);
          aData[p + 2] = clamp(lum * 212, 0, 255);
          aData[p + 3] = 255;

          hField[idx] = clamp(
            midrib * 0.55 + veinWave * 0.25 + fine * 0.2,
            0,
            1
          );

          // Waxy upper leaf sheen vs softer vein channels
          const rough = clamp(0.42 + veinWave * 0.16 + fine * 0.12, 0.34, 0.72);
          const rv = Math.round(rough * 255);
          rData[p] = rv;
          rData[p + 1] = rv;
          rData[p + 2] = rv;
          rData[p + 3] = 255;
        }
      }
    },
    1.75,
    1.0,
    1.0,
    registry
  );
}

// ---------------------------------------------------------------------------
// Per-Vertex Roughness Shader Patch (safe for standard Three.js WebGL2)
// Enables wet glossy lower waterline (roughness ~0.18), dry alpine granite
// midsection (~0.78), and velvet olive-emerald moss cushions (~0.94) on one mesh.
// ---------------------------------------------------------------------------
function applyVertexRoughnessPatch(material, cacheKey) {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    if (
      !shader.vertexShader.includes('void main()') ||
      !shader.fragmentShader.includes('#include <roughnessmap_fragment>')
    ) {
      return;
    }
    shader.vertexShader =
      `attribute float aRoughness;\nvarying float vVertexRoughness;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\nvVertexRoughness = aRoughness;`
      );
    shader.fragmentShader =
      `varying float vVertexRoughness;\n` +
      shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\nroughnessFactor = clamp(mix(roughnessFactor, vVertexRoughness, 0.88), 0.12, 0.98);`
      );
  };
}

// ---------------------------------------------------------------------------
// Geometry Merge Helper (preserves position, normal, uv, color, optional aRoughness)
// ---------------------------------------------------------------------------
function mergeBufferGeometriesSimple(THREE, geometries) {
  let totalVerts = 0;
  let totalIndices = 0;
  let hasColor = true;
  let hasRough = true;
  const normalized = [];

  for (let i = 0; i < geometries.length; i++) {
    const g = geometries[i];
    const pos = g.attributes.position;
    if (!pos) continue;
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.color) hasColor = false;
    if (!g.attributes.aRoughness) hasRough = false;
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
    normalized.push(g);
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;
  const roughs = hasRough ? new Float32Array(totalVerts) : null;
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (let gIdx = 0; gIdx < normalized.length; gIdx++) {
    const g = normalized[gIdx];
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
    const rgh = g.attributes.aRoughness;
    const count = pos.count;

    positions.set(pos.array, vOffset * 3);
    normals.set(norm.array, vOffset * 3);
    if (uv) {
      uvs.set(uv.array, vOffset * 2);
    }
    if (colors && col) {
      colors.set(col.array, vOffset * 3);
    }
    if (roughs && rgh) {
      roughs.set(rgh.array, vOffset);
    }

    if (g.index) {
      const srcIdx = g.index.array;
      for (let j = 0; j < srcIdx.length; j++) {
        indices[iOffset + j] = srcIdx[j] + vOffset;
      }
      iOffset += srcIdx.length;
    } else {
      for (let j = 0; j < count; j++) {
        indices[iOffset + j] = vOffset + j;
      }
      iOffset += count;
    }

    vOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  if (roughs) {
    merged.setAttribute('aRoughness', new THREE.BufferAttribute(roughs, 1));
  }
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

// ---------------------------------------------------------------------------
// Creek Channel Heightfield Function
// Shared by bed mesh, cobble placement, bank boulders, driftwood & flora.
// ---------------------------------------------------------------------------
function makeBedHeightFn(waterLevel, streamWidth) {
  return function getBedHeight(x, z) {
    // Gentle S-curve meander along Z
    const centerShift = Math.sin(z * 0.34 + 0.5) * 0.48;
    const dx = x - centerShift;
    const halfW = streamWidth * 0.5;

    // Downstream gentle slope with deeper plunge pool below waterfall (z ~ -1.8)
    const plungePool =
      Math.exp(-Math.pow((z + 1.55) / 1.6, 2)) *
      Math.exp(-Math.pow(dx / (halfW * 0.85), 2)) *
      -0.22;

    // Base channel cross-section
    const bankT = smoothstep(halfW * 0.52, halfW * 1.48, Math.abs(dx));
    let y = lerp(waterLevel - 0.34, waterLevel + 0.58, bankT) + plungePool;

    // Outer rocky gully walls rising steeply beyond banks
    const wallT = smoothstep(halfW * 1.28, halfW * 2.55, Math.abs(dx));
    y += wallT * wallT * 1.65;

    // Upstream waterfall headwall transition
    if (z < -2.35) {
      const upT = smoothstep(-2.35, -4.65, z);
      y = lerp(y, Math.max(y, waterLevel + 1.52), upT * 0.92);
    }

    // Subtle organic bed undulation
    y += fbm3(x * 0.6, 0.25, z * 0.6, 3, 509) * 0.14;
    return y;
  };
}

// ---------------------------------------------------------------------------
// MODEL FAMILY 1: Sculpted Wet Alpine Granite Boulders with Moss Caps
// ---------------------------------------------------------------------------
function buildGraniteBoulderGeometry(THREE, variant, seed, waterRelY = -0.18) {
  // High-subdivision angular rock base (detail 3 => 1,280 triangles per boulder)
  const geo = new THREE.IcosahedronGeometry(1.0, 3);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  // Variant-specific proportions & terraced fracture planes
  const configs = [
    {
      // Variant 0: Broad flat-topped river boulder (great for moss cap & white-water)
      scale: [1.18, 0.72, 1.04],
      planes: [
        { n: new THREE.Vector3(0.08, 0.96, 0.12).normalize(), d: 0.44, k: 0.52 },
        { n: new THREE.Vector3(0.84, 0.36, 0.4).normalize(), d: 0.66, k: 0.42 },
        { n: new THREE.Vector3(-0.76, 0.42, -0.49).normalize(), d: 0.64, k: 0.38 },
        { n: new THREE.Vector3(0.18, -0.95, -0.12).normalize(), d: 0.48, k: 0.68 },
      ],
      strataFreq: 5.2,
    },
    {
      // Variant 1: Tall angular pyramidal granite block with sheared faces
      scale: [0.95, 1.06, 0.88],
      planes: [
        { n: new THREE.Vector3(0.28, 0.9, 0.32).normalize(), d: 0.62, k: 0.48 },
        { n: new THREE.Vector3(-0.88, 0.3, 0.36).normalize(), d: 0.58, k: 0.52 },
        { n: new THREE.Vector3(0.76, 0.25, -0.6).normalize(), d: 0.6, k: 0.46 },
        { n: new THREE.Vector3(0.0, -0.98, 0.08).normalize(), d: 0.55, k: 0.6 },
      ],
      strataFreq: 6.4,
    },
    {
      // Variant 2: Wide low-slung stratified glacial erratic
      scale: [1.34, 0.66, 0.92],
      planes: [
        { n: new THREE.Vector3(-0.14, 0.95, 0.26).normalize(), d: 0.42, k: 0.55 },
        { n: new THREE.Vector3(0.9, 0.2, -0.38).normalize(), d: 0.72, k: 0.4 },
        { n: new THREE.Vector3(-0.82, 0.34, -0.44).normalize(), d: 0.74, k: 0.45 },
        { n: new THREE.Vector3(0.05, -0.99, -0.04).normalize(), d: 0.42, k: 0.72 },
      ],
      strataFreq: 7.0,
    },
  ];
  const cfg = configs[variant % configs.length];

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = fbm3(v.x * 1.45, v.y * 1.45, v.z * 1.45, 4, seed + variant * 17);
    const n2 = fbm3(v.x * 3.1, v.y * 2.4, v.z * 3.1, 3, seed + 91 + variant * 23);

    // Subtle stratified angular terracing
    const strata = Math.sin((v.y + n1 * 0.22) * cfg.strataFreq * Math.PI) * 0.032;
    let radius = 1.0 + n1 * 0.28 + n2 * 0.09 + strata;
    v.multiplyScalar(radius);

    // Apply angular fracture planes
    for (let p = 0; p < cfg.planes.length; p++) {
      const pl = cfg.planes[p];
      const proj = v.dot(pl.n);
      if (proj > pl.d) {
        const excess = proj - pl.d;
        v.addScaledVector(pl.n, -excess * pl.k);
      }
    }

    // Apply variant silhouette scale
    v.x *= cfg.scale[0];
    v.y *= cfg.scale[1];
    v.z *= cfg.scale[2];
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  // Planar-triplanar-like UV projection for seamless crystalline rock wrapping
  const uvs = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    uvs.setXY(i, (angle / (Math.PI * 2) + 0.5) * 1.6, y * 1.15 + 0.5);
  }

  geo.computeVertexNormals();

  // Rich vertex coloring + per-vertex roughness:
  //   - Wet dark glossy lower waterline (roughness ~0.18)
  //   - Dry sunlit warm-grey alpine granite midsection (~0.76)
  //   - Lush velvet olive-emerald moss cushions (#3b5e2b -> #5d8238) on upward tops (~0.94)
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const roughs = new Float32Array(pos.count);

  const wetDark = new THREE.Color('#252c30');
  const wetMid = new THREE.Color('#42484b');
  const dryGraniteLow = new THREE.Color('#78756e');
  const dryGraniteSun = new THREE.Color('#b0aa9f');
  const mossDeep = new THREE.Color('#3b5e2b');
  const mossBright = new THREE.Color('#5d8238');
  const tmpColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    const patchNoise = fbm3(x * 2.4, y * 2.4, z * 2.4, 3, seed + 223);
    const fineNoise = fbm3(x * 5.5, y * 5.5, z * 5.5, 2, seed + 347);

    // Base dry warm-grey alpine granite
    const sunMix = clamp(ny * 0.45 + 0.52 + patchNoise * 0.25, 0, 1);
    tmpColor.copy(dryGraniteLow).lerp(dryGraniteSun, sunMix);
    let rough = lerp(0.84, 0.7, sunMix) + fineNoise * 0.05;

    // Lower wet glossy waterline band
    const wetTop = waterRelY + 0.34 + patchNoise * 0.14;
    const wetFactor = 1.0 - smoothstep(wetTop - 0.26, wetTop + 0.08, y);
    if (wetFactor > 0.001) {
      const wCol = wetDark.clone().lerp(wetMid, clamp(0.4 + fineNoise * 0.4, 0, 1));
      tmpColor.lerp(wCol, wetFactor * 0.92);
      rough = lerp(rough, 0.18, wetFactor);
    }

    // Lush velvet olive-emerald moss cushions on upward-facing tops above waterline
    const mossHeightMask = smoothstep(wetTop - 0.02, wetTop + 0.22, y);
    const mossSlopeMask = smoothstep(0.48, 0.8, ny + patchNoise * 0.18);
    const mossFactor = clamp(mossHeightMask * mossSlopeMask * 1.15, 0, 1);
    if (mossFactor > 0.001) {
      const mMix = clamp(0.32 + fineNoise * 0.5 + ny * 0.3, 0, 1);
      const mCol = mossDeep.clone().lerp(mossBright, mMix);
      tmpColor.lerp(mCol, mossFactor);
      rough = lerp(rough, 0.94, mossFactor);
    }

    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
    roughs[i] = clamp(rough, 0.16, 0.96);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aRoughness', new THREE.BufferAttribute(roughs, 1));
  return geo;
}

// ---------------------------------------------------------------------------
// MODEL FAMILY 2: Stepped Rocky Waterfall Ledge & Wet Riverbed Cobble Bed
// ---------------------------------------------------------------------------
function buildWaterfallSlabGeometry(
  THREE,
  width,
  height,
  depth,
  seed,
  chuteHalfWidth = 1.4
) {
  const geo = new THREE.BoxGeometry(width, height, depth, 22, 8, 12);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = fbm3(x * 0.65, y * 1.4, z * 0.7, 4, seed);
    const n2 = fbm3(x * 1.9, y * 3.8, z * 1.9, 3, seed + 43);

    // Horizontal bedding shelf steps along vertical face
    const strata = Math.sin(y * 7.5 + n1 * 1.6) * 0.08;
    // Slight undercut on front cascade face (+Z)
    const frontMask = smoothstep(depth * 0.08, depth * 0.48, z);
    const lowerMask = 1 - smoothstep(-height * 0.42, height * 0.32, y);
    z -= frontMask * lowerMask * 0.24;

    // Slight waterfall notch carving in the center lip
    const chuteMask = 1 - smoothstep(chuteHalfWidth * 0.55, chuteHalfWidth * 1.15, Math.abs(x));
    const topMask = smoothstep(height * 0.12, height * 0.48, y);
    y -= chuteMask * topMask * 0.16;

    x += n1 * 0.16 + strata * 0.35;
    y += n1 * 0.08 + n2 * 0.035;
    z += n1 * 0.18 + strata + n2 * 0.04;

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();

  // Vertex color: wet darkened cascade chute in center, olive moss on side shelves
  const norm = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const roughs = new Float32Array(pos.count);

  const wetSlate = new THREE.Color('#23292d');
  const drySlate = new THREE.Color('#5a5f61');
  const mossCap = new THREE.Color('#3e622c');
  const mossTip = new THREE.Color('#5e8238');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm.getY(i);

    const n = fbm3(x * 1.2, y * 1.2, z * 1.2, 3, seed + 19);
    const chuteMask = 1 - smoothstep(chuteHalfWidth * 0.72, chuteHalfWidth * 1.28, Math.abs(x));
    const wetness = clamp(
      chuteMask * 0.92 + (1 - smoothstep(-height * 0.42, height * 0.15, y)) * 0.55,
      0,
      1
    );

    tmp.copy(drySlate).lerp(wetSlate, wetness * 0.85);
    let rough = lerp(0.76, 0.17, wetness);

    // Moss on drier flanking upper ledges
    const mossMask =
      clamp(1 - chuteMask * 0.95, 0, 1) *
      smoothstep(0.45, 0.82, ny + n * 0.22);
    if (mossMask > 0.01) {
      tmp.lerp(
        mossCap.clone().lerp(mossTip, clamp(0.45 + n * 0.5, 0, 1)),
        mossMask * 0.9
      );
      rough = lerp(rough, 0.92, mossMask);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
    roughs[i] = clamp(rough, 0.15, 0.96);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aRoughness', new THREE.BufferAttribute(roughs, 1));
  return geo;
}

function buildRiverbedGeometry(THREE, width, length, getBedHeight) {
  const geo = new THREE.PlaneGeometry(width, length, 48, 56);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const roughs = new Float32Array(pos.count);

  const deepWet = new THREE.Color('#20262a');
  const gravelBank = new THREE.Color('#6a6357');
  const bankMoss = new THREE.Color('#405e2e');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i) + 0.6;
    const y = getBedHeight(x, z);
    pos.setXYZ(i, x, y, z);

    const n = fbm3(x * 0.9, 0.1, z * 0.9, 3, 613);
    const wetT = 1 - smoothstep(-0.18, 0.34, y);
    const mossT = smoothstep(0.28, 0.78, y + n * 0.18);

    tmp.copy(gravelBank).lerp(deepWet, wetT * 0.9);
    tmp.lerp(bankMoss, mossT * 0.65);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
    roughs[i] = clamp(lerp(0.84, 0.2, wetT), 0.18, 0.94);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aRoughness', new THREE.BufferAttribute(roughs, 1));
  geo.computeVertexNormals();
  return geo;
}

function buildCobbleGeometry(THREE) {
  const geo = new THREE.SphereGeometry(1.0, 14, 10);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = fbm3(v.x * 1.6, v.y * 1.6, v.z * 1.6, 3, 733);
    v.multiplyScalar(1.0 + n * 0.16);
    // River-worn flattened pebble silhouette
    v.y *= 0.56;
    if (v.y < -0.3) v.y = lerp(v.y, -0.3, 0.6);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// MODEL FAMILY 3: Fallen Mossy Driftwood / Cedar Log with Splintered Ends
// ---------------------------------------------------------------------------
function buildFallenCedarLog(THREE, barkMat, mossMat, seed, registry) {
  const group = new THREE.Group();
  group.name = 'FallenMossyCedarLog';

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-3.05, 0.86, 0.72),
    new THREE.Vector3(-1.75, 0.48, 1.24),
    new THREE.Vector3(-0.32, 0.18, 1.72),
    new THREE.Vector3(1.18, 0.04, 2.26),
  ]);

  const tubularSegments = 36;
  const radialSegments = 18;
  const frames = curve.computeFrenetFrames(tubularSegments, false);

  const vertCount = (tubularSegments + 1) * (radialSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const roughs = new Float32Array(vertCount);
  const indices = [];

  const tmpPos = new THREE.Vector3();
  const radialDir = new THREE.Vector3();
  const cedarDry = new THREE.Color('#6b503b');
  const cedarWet = new THREE.Color('#352920');
  const lichenCol = new THREE.Color('#8c9b82');
  const mossDeep = new THREE.Color('#3b5e2b');
  const mossTop = new THREE.Color('#5f8638');
  const heartwood = new THREE.Color('#9a7a56');
  const cTmp = new THREE.Color();

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];

    // Organic taper from root-flare base to narrower broken tip
    const rootFlare = Math.pow(1 - t, 6) * 0.11;
    const baseRadius = lerp(0.25, 0.135, t) + rootFlare;

    for (let j = 0; j <= radialSegments; j++) {
      const s = j / radialSegments;
      const theta = s * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      radialDir.set(0, 0, 0).addScaledVector(N, cosT).addScaledVector(B, sinT);

      // Bark fluting + knot swellings + broken jagged rims at t=0 and t=1
      const barkNoise = fbm3(
        center.x * 2.2 + radialDir.x * 2.1,
        center.y * 2.2 + radialDir.y * 2.1,
        center.z * 2.2 + radialDir.z * 2.1,
        3,
        seed
      );
      const flute = Math.sin(theta * 9 + t * 5.0) * 0.012;
      const r = baseRadius + barkNoise * 0.032 + flute;

      // Splintered end overhang along tangent
      let endJagged = 0;
      if (i === 0 || i === tubularSegments) {
        const shard = Math.abs(Math.sin(theta * 7 + (i === 0 ? 0.3 : 1.7)));
        const shard2 = hash3(j, i, 7, seed);
        endJagged = (shard * 0.14 + shard2 * 0.12) * (i === 0 ? -1 : 1);
      }

      tmpPos.copy(center).addScaledVector(radialDir, r);
      tmpPos.addScaledVector(frames.tangents[i], endJagged);

      const idx = i * (radialSegments + 1) + j;
      positions[idx * 3] = tmpPos.x;
      positions[idx * 3 + 1] = tmpPos.y;
      positions[idx * 3 + 2] = tmpPos.z;
      uvs[idx * 2] = t * 3.2;
      uvs[idx * 2 + 1] = s * 1.4;

      // Vertex colors: wet tip near creek, lichen flanks, mossy top ridge
      const ny = radialDir.y;
      const wetT = smoothstep(0.55, 0.96, t);
      cTmp.copy(cedarDry).lerp(cedarWet, wetT * 0.78);
      let rough = lerp(0.86, 0.34, wetT);

      const lichenMask =
        smoothstep(0.28, 0.62, barkNoise) * (1 - Math.abs(ny) * 0.6);
      if (lichenMask > 0.01) {
        cTmp.lerp(lichenCol, lichenMask * 0.42);
      }

      const mossMask =
        smoothstep(0.32, 0.76, ny + barkNoise * 0.25) * (1 - wetT * 0.5);
      if (mossMask > 0.01) {
        cTmp.lerp(
          mossDeep.clone().lerp(mossTop, clamp(0.4 + barkNoise * 0.6, 0, 1)),
          mossMask * 0.95
        );
        rough = lerp(rough, 0.94, mossMask);
      }

      // Slightly paler splintered heartwood on very tips
      if (i === 0 || i === tubularSegments) {
        cTmp.lerp(heartwood, 0.55);
      }

      colors[idx * 3] = cTmp.r;
      colors[idx * 3 + 1] = cTmp.g;
      colors[idx * 3 + 2] = cTmp.b;
      roughs[idx] = clamp(rough, 0.26, 0.96);
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * (radialSegments + 1) + j;
      const b = (i + 1) * (radialSegments + 1) + j;
      const c = (i + 1) * (radialSegments + 1) + (j + 1);
      const d = i * (radialSegments + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const trunkGeo = new THREE.BufferGeometry();
  trunkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  trunkGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  trunkGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  trunkGeo.setAttribute('aRoughness', new THREE.BufferAttribute(roughs, 1));
  trunkGeo.setIndex(indices);
  trunkGeo.computeVertexNormals();
  registry.geometries.push(trunkGeo);

  const trunkMesh = new THREE.Mesh(trunkGeo, barkMat);
  trunkMesh.name = 'CedarDriftwoodTrunk';
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  group.add(trunkMesh);

  // Splintered inner heartwood shards protruding from both broken ends
  const shardGeos = [];
  for (const endIdx of [0, 1]) {
    const t = endIdx === 0 ? 0 : 1;
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).multiplyScalar(endIdx === 0 ? -1 : 1);
    const radius = endIdx === 0 ? 0.26 : 0.125;
    const numShards = 7;

    for (let k = 0; k < numShards; k++) {
      const angle = (k / numShards) * Math.PI * 2 + endIdx * 0.4;
      const h = lerp(0.12, 0.28, hash3(k, endIdx, 13, seed));
      const cone = new THREE.ConeGeometry(radius * 0.26, h, 5, 1);
      cone.translate(0, h * 0.45, 0);

      // Align Y axis with trunk tangent
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        tangent
      );
      cone.applyQuaternion(q);

      const N = frames.normals[endIdx === 0 ? 0 : tubularSegments];
      const B = frames.binormals[endIdx === 0 ? 0 : tubularSegments];
      const off = new THREE.Vector3()
        .addScaledVector(N, Math.cos(angle) * radius * 0.54)
        .addScaledVector(B, Math.sin(angle) * radius * 0.54);
      cone.translate(
        center.x + off.x,
        center.y + off.y,
        center.z + off.z
      );

      const cArr = new Float32Array(cone.attributes.position.count * 3);
      const rArr = new Float32Array(cone.attributes.position.count);
      const shardColor = endIdx === 1 ? new THREE.Color('#6a533c') : heartwood;
      for (let m = 0; m < cone.attributes.position.count; m++) {
        cArr[m * 3] = shardColor.r;
        cArr[m * 3 + 1] = shardColor.g;
        cArr[m * 3 + 2] = shardColor.b;
        rArr[m] = 0.88;
      }
      cone.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
      cone.setAttribute('aRoughness', new THREE.BufferAttribute(rArr, 1));
      shardGeos.push(cone);
    }
  }

  // Two broken stub branches radiating off the log
  const stubSpecs = [
    { t: 0.26, dir: new THREE.Vector3(0.32, 0.72, 0.62).normalize(), len: 0.56, r0: 0.08, r1: 0.025 },
    { t: 0.62, dir: new THREE.Vector3(-0.28, 0.68, -0.68).normalize(), len: 0.44, r0: 0.062, r1: 0.02 },
  ];
  for (let sIdx = 0; sIdx < stubSpecs.length; sIdx++) {
    const sp = stubSpecs[sIdx];
    const p0 = curve.getPointAt(sp.t);
    const stub = new THREE.CylinderGeometry(sp.r1, sp.r0, sp.len, 8, 2);
    stub.translate(0, sp.len * 0.42, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      sp.dir
    );
    stub.applyQuaternion(q);
    stub.translate(p0.x, p0.y, p0.z);

    const cArr = new Float32Array(stub.attributes.position.count * 3);
    const rArr = new Float32Array(stub.attributes.position.count);
    for (let m = 0; m < stub.attributes.position.count; m++) {
      cArr[m * 3] = cedarDry.r;
      cArr[m * 3 + 1] = cedarDry.g;
      cArr[m * 3 + 2] = cedarDry.b;
      rArr[m] = 0.85;
    }
    stub.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
    stub.setAttribute('aRoughness', new THREE.BufferAttribute(rArr, 1));
    shardGeos.push(stub);
  }

  const mergedDetails = mergeBufferGeometriesSimple(THREE, shardGeos);
  registry.geometries.push(mergedDetails);
  const detailsMesh = new THREE.Mesh(mergedDetails, barkMat);
  detailsMesh.name = 'CedarSplintersAndStubs';
  detailsMesh.castShadow = true;
  detailsMesh.receiveShadow = true;
  group.add(detailsMesh);

  // Subtle plush moss cushions & bracket fungi nestled along top ridge
  const cushionGeos = [];
  const cushionPositions = [0.16, 0.34, 0.5, 0.68];
  for (let c = 0; c < cushionPositions.length; c++) {
    const t = cushionPositions[c];
    const pt = curve.getPointAt(t);
    const puff = new THREE.IcosahedronGeometry(lerp(0.14, 0.09, t), 2);
    const pp = puff.attributes.position;
    for (let k = 0; k < pp.count; k++) {
      const px = pp.getX(k);
      const py = pp.getY(k);
      const pz = pp.getZ(k);
      const n = fbm3(px * 6, py * 6, pz * 6, 2, seed + c * 41);
      pp.setXYZ(k, px * (1.28 + n * 0.25), py * (0.42 + n * 0.14), pz * (0.95 + n * 0.2));
    }
    puff.translate(pt.x, pt.y + lerp(0.22, 0.14, t), pt.z);
    puff.computeVertexNormals();
    const cArr = new Float32Array(pp.count * 3);
    for (let k = 0; k < pp.count; k++) {
      const ny = puff.attributes.normal.getY(k);
      const mCol = mossDeep.clone().lerp(mossTop, clamp(ny * 0.6 + 0.35, 0, 1));
      cArr[k * 3] = mCol.r;
      cArr[k * 3 + 1] = mCol.g;
      cArr[k * 3 + 2] = mCol.b;
    }
    puff.setAttribute('color', new THREE.BufferAttribute(cArr, 3));
    cushionGeos.push(puff);
  }
  const mossCushionGeo = mergeBufferGeometriesSimple(THREE, cushionGeos);
  registry.geometries.push(mossCushionGeo);
  const mossMesh = new THREE.Mesh(mossCushionGeo, mossMat);
  mossMesh.name = 'CedarLogMossCushions';
  mossMesh.castShadow = true;
  mossMesh.receiveShadow = true;
  group.add(mossMesh);

  return group;
}

// ---------------------------------------------------------------------------
// MODEL FAMILY 4: 3D Multi-Frond Arched Ferns, Sedge Grass & Wildflower Tufts
// ---------------------------------------------------------------------------
function buildFernRosetteGeometry(THREE, seed) {
  const rand = createRNG(seed);
  const frondGeos = [];
  const frondCount = 10;

  const baseColor = new THREE.Color('#23421b');
  const midColor = new THREE.Color('#477a30');
  const tipColor = new THREE.Color('#6fa143');
  const tmpColor = new THREE.Color();

  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const isInner = f % 3 === 0;
    const frondLen = isInner ? lerp(0.54, 0.72, rand()) : lerp(0.76, 1.02, rand());
    const archHeight = isInner ? lerp(0.42, 0.55, rand()) : lerp(0.28, 0.4, rand());
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    const spinePos = (t) => {
      const forward = t * frondLen;
      const y = Math.sin(t * Math.PI * 0.86) * archHeight - t * t * 0.14;
      return new THREE.Vector3(forward * cosY, y, forward * sinY);
    };

    // Slender central rachis (stem)
    const stemCurve = new THREE.QuadraticBezierCurve3(
      spinePos(0),
      spinePos(0.52),
      spinePos(1.0)
    );
    const stemGeo = new THREE.TubeGeometry(stemCurve, 10, 0.0085, 4, false);
    const sc = new Float32Array(stemGeo.attributes.position.count * 3);
    for (let k = 0; k < stemGeo.attributes.position.count; k++) {
      sc[k * 3] = baseColor.r;
      sc[k * 3 + 1] = baseColor.g;
      sc[k * 3 + 2] = baseColor.b;
    }
    stemGeo.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    frondGeos.push(stemGeo);

    // 11 pairs of individually sculpted, curved, tapered 3D leaflets (pinnae)
    const pairs = 11;
    const positions = [];
    const normals = [];
    const uvs = [];
    const colors = [];
    const indices = [];
    let vIdx = 0;

    for (let p = 1; p <= pairs; p++) {
      const t = 0.12 + (p / (pairs + 0.6)) * 0.84;
      const origin = spinePos(t);
      const ahead = spinePos(Math.min(1, t + 0.04));
      const fwd = ahead.clone().sub(origin).normalize();
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();

      // Natural lance-shaped fern taper
      const envelope = Math.sin(Math.pow(t, 0.78) * Math.PI);
      const leafLen = envelope * (0.21 + (isInner ? -0.04 : 0.02));
      const leafWid = leafLen * 0.24;

      tmpColor.copy(baseColor).lerp(midColor, smoothstep(0.05, 0.55, t));
      tmpColor.lerp(tipColor, smoothstep(0.55, 0.98, t));

      for (const sgn of [-1, 1]) {
        const outDir = side
          .clone()
          .multiplyScalar(sgn)
          .addScaledVector(fwd, 0.28)
          .normalize();
        const upLift = 0.032 * envelope;

        // 4-point cupped tapered leaflet (base, left-mid, right-mid, tip)
        const p0 = origin.clone();
        const p1 = origin
          .clone()
          .addScaledVector(outDir, leafLen * 0.44)
          .addScaledVector(fwd, leafWid)
          .add(new THREE.Vector3(0, upLift, 0));
        const p2 = origin
          .clone()
          .addScaledVector(outDir, leafLen * 0.44)
          .addScaledVector(fwd, -leafWid)
          .add(new THREE.Vector3(0, upLift * 0.65, 0));
        const p3 = origin
          .clone()
          .addScaledVector(outDir, leafLen)
          .add(new THREE.Vector3(0, -leafLen * 0.12, 0));

        const pts = [p0, p1, p2, p3];
        const uvPts = [
          [0.5, 0.0],
          [0.0, 0.5],
          [1.0, 0.5],
          [0.5, 1.0],
        ];
        const nApprox = new THREE.Vector3()
          .crossVectors(
            p1.clone().sub(p0),
            p2.clone().sub(p0)
          )
          .normalize();
        if (nApprox.y < 0) nApprox.negate();

        for (let k = 0; k < 4; k++) {
          positions.push(pts[k].x, pts[k].y, pts[k].z);
          normals.push(nApprox.x, nApprox.y, nApprox.z);
          uvs.push(uvPts[k][0], uvPts[k][1]);
          const tipBright = k === 3 ? 1.12 : k === 0 ? 0.84 : 1.0;
          colors.push(
            clamp(tmpColor.r * tipBright, 0, 1),
            clamp(tmpColor.g * tipBright, 0, 1),
            clamp(tmpColor.b * tipBright, 0, 1)
          );
        }
        indices.push(vIdx, vIdx + 1, vIdx + 3, vIdx, vIdx + 3, vIdx + 2);
        vIdx += 4;
      }
    }

    const leafGeo = new THREE.BufferGeometry();
    leafGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3)
    );
    leafGeo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(normals, 3)
    );
    leafGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    leafGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    leafGeo.setIndex(indices);
    frondGeos.push(leafGeo);
  }

  return mergeBufferGeometriesSimple(THREE, frondGeos);
}

function buildSedgeClumpGeometry(THREE, seed) {
  const rand = createRNG(seed);
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  let vIdx = 0;

  const baseCol = new THREE.Color('#2a421e');
  const midCol = new THREE.Color('#517534');
  const tipCol = new THREE.Color('#8c9849');
  const tmpCol = new THREE.Color();

  const bladeCount = 15;
  const segs = 4;

  for (let b = 0; b < bladeCount; b++) {
    const yaw = rand() * Math.PI * 2;
    const rad = rand() * 0.14;
    const ox = Math.cos(yaw) * rad;
    const oz = Math.sin(yaw) * rad;
    const len = lerp(0.32, 0.72, rand());
    const bend = lerp(0.16, 0.42, rand());
    const w0 = lerp(0.018, 0.032, rand());
    const dirX = Math.cos(yaw);
    const dirZ = Math.sin(yaw);
    const perpX = -dirZ;
    const perpZ = dirX;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = w0 * (1 - t * 0.92);
      const px = ox + dirX * bend * t * t;
      const pz = oz + dirZ * bend * t * t;
      const py = len * t - t * t * bend * 0.38;

      tmpCol.copy(baseCol).lerp(midCol, smoothstep(0.0, 0.55, t));
      tmpCol.lerp(tipCol, smoothstep(0.55, 1.0, t));

      positions.push(
        px - perpX * w,
        py,
        pz - perpZ * w,
        px + perpX * w,
        py,
        pz + perpZ * w
      );
      uvs.push(0, t, 1, t);
      colors.push(
        tmpCol.r,
        tmpCol.g,
        tmpCol.b,
        tmpCol.r,
        tmpCol.g,
        tmpCol.b
      );
    }

    for (let s = 0; s < segs; s++) {
      const a = vIdx + s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    vIdx += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWildflowerTuftGeometry(THREE, petalHex, seed) {
  const rand = createRNG(seed);
  const parts = [];
  const stemColor = new THREE.Color('#3b5f27');
  const petalColor = new THREE.Color(petalHex);
  const centerColor = new THREE.Color(
    petalHex === '#e8b82e' ? '#704210' : '#e0a224'
  );

  const blossomCount = 4;
  for (let i = 0; i < blossomCount; i++) {
    const yaw = (i / blossomCount) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    const h = lerp(0.26, 0.44, rand());
    const lean = lerp(0.06, 0.16, rand());
    const tipX = Math.cos(yaw) * lean;
    const tipZ = Math.sin(yaw) * lean;

    // Slender stem
    const stemCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(tipX * 0.4, h * 0.55, tipZ * 0.4),
      new THREE.Vector3(tipX, h, tipZ)
    );
    const stem = new THREE.TubeGeometry(stemCurve, 5, 0.008, 4, false);
    const sc = new Float32Array(stem.attributes.position.count * 3);
    for (let k = 0; k < stem.attributes.position.count; k++) {
      sc[k * 3] = stemColor.r;
      sc[k * 3 + 1] = stemColor.g;
      sc[k * 3 + 2] = stemColor.b;
    }
    stem.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    parts.push(stem);

    // Warm pollen center button
    const center = new THREE.SphereGeometry(0.022, 6, 5);
    center.scale(1, 0.55, 1);
    center.translate(tipX, h + 0.006, tipZ);
    const cc = new Float32Array(center.attributes.position.count * 3);
    for (let k = 0; k < center.attributes.position.count; k++) {
      cc[k * 3] = centerColor.r;
      cc[k * 3 + 1] = centerColor.g;
      cc[k * 3 + 2] = centerColor.b;
    }
    center.setAttribute('color', new THREE.BufferAttribute(cc, 3));
    parts.push(center);

    // 6 cupped 3D petals
    const petals = 6;
    const pPos = [];
    const pUv = [];
    const pCol = [];
    const pIdx = [];
    for (let p = 0; p < petals; p++) {
      const pa = (p / petals) * Math.PI * 2 + rand() * 0.15;
      const dx = Math.cos(pa);
      const dz = Math.sin(pa);
      const px = -dz;
      const pz = dx;
      const len = lerp(0.048, 0.068, rand());
      const wid = len * 0.36;
      const baseI = p * 4;

      pPos.push(
        tipX, h + 0.005, tipZ,
        tipX + dx * len * 0.52 + px * wid, h + 0.018, tipZ + dz * len * 0.52 + pz * wid,
        tipX + dx * len * 0.52 - px * wid, h + 0.018, tipZ + dz * len * 0.52 - pz * wid,
        tipX + dx * len, h + 0.014, tipZ + dz * len
      );
      pUv.push(0.5, 0, 0, 0.5, 1, 0.5, 0.5, 1);
      for (let v = 0; v < 4; v++) {
        const b = v === 3 ? 1.08 : v === 0 ? 0.85 : 1.0;
        pCol.push(
          clamp(petalColor.r * b, 0, 1),
          clamp(petalColor.g * b, 0, 1),
          clamp(petalColor.b * b, 0, 1)
        );
      }
      pIdx.push(baseI, baseI + 1, baseI + 3, baseI, baseI + 3, baseI + 2);
    }
    const petalGeo = new THREE.BufferGeometry();
    petalGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    petalGeo.setAttribute('uv', new THREE.Float32BufferAttribute(pUv, 2));
    petalGeo.setAttribute('color', new THREE.Float32BufferAttribute(pCol, 3));
    petalGeo.setIndex(pIdx);
    petalGeo.computeVertexNormals();
    parts.push(petalGeo);
  }

  return mergeBufferGeometriesSimple(THREE, parts);
}

// ---------------------------------------------------------------------------
// Main Public Factory: createAlpineCreekEnvironment(THREE, options = {})
// ---------------------------------------------------------------------------
export function createAlpineCreekEnvironment(THREE, options = {}) {
  const {
    seed = 29049,
    waterLevel = 0.0,
    streamWidth = 3.8,
    textureSize = 512,
    cobbleCount = 168,
    fernCount = 18,
    sedgeCount = 34,
    wildflowerCount = 26,
    castShadow = true,
    receiveShadow = true,
  } = options;

  const rand = createRNG(seed);
  const getBedHeight = makeBedHeightFn(waterLevel, streamWidth);
  const registry = { geometries: [], materials: [], textures: [] };

  const group = new THREE.Group();
  group.name = 'AlpineCreekEnvironment';

  // Build 512x512 procedural Canvas PBR texture sets
  const graniteTex = createGraniteTextures(THREE, textureSize, registry);
  const slateTex = createSlateTextures(THREE, textureSize, registry);
  const cobbleTex = createCobbleTextures(THREE, textureSize, registry);
  const barkTex = createBarkTextures(THREE, textureSize, registry);
  const foliageTex = createFoliageTextures(THREE, textureSize, registry);

  // Materials
  const boulderMat = new THREE.MeshStandardMaterial({
    map: graniteTex.map,
    normalMap: graniteTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: graniteTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    vertexColors: true,
  });
  applyVertexRoughnessPatch(boulderMat, 'alpine_granite_vrough_v1');

  const slateMat = new THREE.MeshStandardMaterial({
    map: slateTex.map,
    normalMap: slateTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: slateTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.06,
    vertexColors: true,
  });
  applyVertexRoughnessPatch(slateMat, 'alpine_slate_vrough_v1');

  const riverbedMat = new THREE.MeshStandardMaterial({
    map: slateTex.map,
    normalMap: slateTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: slateTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.05,
    vertexColors: true,
  });
  applyVertexRoughnessPatch(riverbedMat, 'alpine_bed_vrough_v1');

  const cobbleMat = new THREE.MeshStandardMaterial({
    map: cobbleTex.map,
    normalMap: cobbleTex.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: cobbleTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.07,
  });

  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
    vertexColors: true,
  });
  applyVertexRoughnessPatch(barkMat, 'alpine_bark_vrough_v1');

  const mossMat = new THREE.MeshStandardMaterial({
    map: graniteTex.map,
    normalMap: graniteTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.95,
    metalness: 0.0,
    vertexColors: true,
  });

  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliageTex.map,
    normalMap: foliageTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: foliageTex.roughnessMap,
    roughness: 0.82,
    metalness: 0.02,
    vertexColors: true,
    side: THREE.DoubleSide,
  });

  registry.materials.push(
    boulderMat,
    slateMat,
    riverbedMat,
    cobbleMat,
    barkMat,
    mossMat,
    foliageMat
  );

  // -------------------------------------------------------------------------
  // 1) Sculpted Wet Alpine Granite Boulders with Moss Caps (3 distinct variants)
  // -------------------------------------------------------------------------
  const boulderGeos = [
    buildGraniteBoulderGeometry(THREE, 0, seed + 101, -0.14),
    buildGraniteBoulderGeometry(THREE, 1, seed + 202, -0.16),
    buildGraniteBoulderGeometry(THREE, 2, seed + 303, -0.12),
  ];
  registry.geometries.push(...boulderGeos);

  const boulderGroup = new THREE.Group();
  boulderGroup.name = 'AlpineGraniteBoulders';

  // Exactly 6 primary stream boulders exported in boulderCoords for foam collars
  const streamBoulderSpecs = [
    { x: -0.92, z: -0.82, s: 0.72, variant: 0, rotY: 0.6 },
    { x: 0.84, z: -0.35, s: 0.66, variant: 1, rotY: 2.1 },
    { x: -0.18, z: 0.85, s: 0.62, variant: 2, rotY: 1.3 },
    { x: 1.05, z: 2.05, s: 0.78, variant: 0, rotY: 3.5 },
    { x: -1.12, z: 3.18, s: 0.68, variant: 1, rotY: 4.8 },
    { x: 0.42, z: 4.35, s: 0.58, variant: 2, rotY: 2.8 },
  ];

  const boulderCoords = [];
  for (let i = 0; i < streamBoulderSpecs.length; i++) {
    const sp = streamBoulderSpecs[i];
    const mesh = new THREE.Mesh(boulderGeos[sp.variant], boulderMat);
    mesh.name = `StreamBoulder_${i}`;
    mesh.position.set(sp.x, waterLevel + 0.08 * sp.s, sp.z);
    mesh.rotation.set(
      (rand() - 0.5) * 0.14,
      sp.rotY,
      (rand() - 0.5) * 0.14
    );
    mesh.scale.set(
      sp.s * (0.94 + rand() * 0.14),
      sp.s * (0.92 + rand() * 0.16),
      sp.s * (0.94 + rand() * 0.14)
    );
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    boulderGroup.add(mesh);

    // Record exact footprint radius for AlpineStreamWaterVFX white-water foam collars
    const approxRadius =
      sp.s * (sp.variant === 2 ? 1.18 : sp.variant === 0 ? 1.05 : 0.92);
    boulderCoords.push({
      x: Number(sp.x.toFixed(3)),
      z: Number(sp.z.toFixed(3)),
      radius: Number(approxRadius.toFixed(3)),
    });
  }

  // Secondary framing bank boulders anchoring the rocky gully walls
  const bankBoulderSpecs = [
    { x: -2.55, z: -1.4, s: 1.08, variant: 1, rotY: 1.1 },
    { x: 2.65, z: -1.25, s: 1.15, variant: 2, rotY: 3.9 },
    { x: -2.85, z: 0.72, s: 0.94, variant: 0, rotY: 2.3 },
    { x: 2.55, z: 1.12, s: 0.88, variant: 1, rotY: 0.4 },
    { x: -2.42, z: 2.95, s: 1.02, variant: 2, rotY: 5.1 },
    { x: 2.72, z: 3.55, s: 1.1, variant: 0, rotY: 1.8 },
  ];
  for (let i = 0; i < bankBoulderSpecs.length; i++) {
    const sp = bankBoulderSpecs[i];
    const mesh = new THREE.Mesh(boulderGeos[sp.variant], boulderMat);
    mesh.name = `BankBoulder_${i}`;
    const by = getBedHeight(sp.x, sp.z);
    mesh.position.set(sp.x, by + 0.14 * sp.s, sp.z);
    mesh.rotation.set(
      (rand() - 0.5) * 0.22,
      sp.rotY,
      (rand() - 0.5) * 0.22
    );
    mesh.scale.setScalar(sp.s);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    boulderGroup.add(mesh);
  }
  group.add(boulderGroup);

  // -------------------------------------------------------------------------
  // 2) Stepped Rocky Waterfall Ledge, Riverbed Substrate & 168 Instanced Cobbles
  // -------------------------------------------------------------------------
  const waterfallGroup = new THREE.Group();
  waterfallGroup.name = 'SteppedWaterfallLedge';

  const shelfUpper = buildWaterfallSlabGeometry(THREE, 6.8, 0.85, 2.4, seed + 411, 1.5);
  const shelfMid = buildWaterfallSlabGeometry(THREE, 5.9, 0.72, 1.85, seed + 422, 1.35);
  const shelfLower = buildWaterfallSlabGeometry(THREE, 5.4, 0.48, 1.55, seed + 433, 1.55);
  const cheekWall = buildWaterfallSlabGeometry(THREE, 2.2, 2.6, 2.8, seed + 444, 0.0);
  registry.geometries.push(shelfUpper, shelfMid, shelfLower, cheekWall);

  const upperMesh = new THREE.Mesh(shelfUpper, slateMat);
  upperMesh.position.set(0, waterLevel + 1.38, -4.35);
  upperMesh.castShadow = castShadow;
  upperMesh.receiveShadow = receiveShadow;
  waterfallGroup.add(upperMesh);

  const midMesh = new THREE.Mesh(shelfMid, slateMat);
  midMesh.position.set(0.08, waterLevel + 0.74, -3.55);
  midMesh.rotation.y = 0.05;
  midMesh.castShadow = castShadow;
  midMesh.receiveShadow = receiveShadow;
  waterfallGroup.add(midMesh);

  const lowerMesh = new THREE.Mesh(shelfLower, slateMat);
  lowerMesh.position.set(-0.06, waterLevel + 0.14, -2.75);
  lowerMesh.rotation.y = -0.04;
  lowerMesh.castShadow = castShadow;
  lowerMesh.receiveShadow = receiveShadow;
  waterfallGroup.add(lowerMesh);

  // Flanking gorge walls framing the cascade drop
  const leftCheek = new THREE.Mesh(cheekWall, slateMat);
  leftCheek.position.set(-2.95, waterLevel + 1.15, -3.65);
  leftCheek.rotation.set(0.05, 0.42, -0.08);
  leftCheek.castShadow = castShadow;
  leftCheek.receiveShadow = receiveShadow;
  waterfallGroup.add(leftCheek);

  const rightCheek = new THREE.Mesh(cheekWall, slateMat);
  rightCheek.position.set(3.05, waterLevel + 1.22, -3.55);
  rightCheek.rotation.set(-0.04, -0.38, 0.09);
  rightCheek.castShadow = castShadow;
  rightCheek.receiveShadow = receiveShadow;
  waterfallGroup.add(rightCheek);

  group.add(waterfallGroup);

  // Contoured riverbed floor
  const bedGeo = buildRiverbedGeometry(THREE, 9.8, 12.6, getBedHeight);
  registry.geometries.push(bedGeo);
  const bedMesh = new THREE.Mesh(bedGeo, riverbedMat);
  bedMesh.name = 'WetRiverbedFloor';
  bedMesh.receiveShadow = receiveShadow;
  group.add(bedMesh);

  // InstancedMesh of 168 smooth river-worn cobbles & pebbles
  const cobbleGeo = buildCobbleGeometry(THREE);
  registry.geometries.push(cobbleGeo);
  const cobbleInstanced = new THREE.InstancedMesh(
    cobbleGeo,
    cobbleMat,
    cobbleCount
  );
  cobbleInstanced.name = 'RiverbedCobbles';
  cobbleInstanced.castShadow = false;
  cobbleInstanced.receiveShadow = receiveShadow;

  const cobblePalette = [
    new THREE.Color('#3a4249'), // wet alpine slate
    new THREE.Color('#8a7352'), // warm ochre quartzite
    new THREE.Color('#b6b1a6'), // river quartz
    new THREE.Color('#2f3437'), // dark wet granite
    new THREE.Color('#525d45'), // mossy olive stone
    new THREE.Color('#7c5e46'), // iron sandstone
  ];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < cobbleCount; i++) {
    const z = lerp(-2.65, 6.2, rand());
    const centerShift = Math.sin(z * 0.34 + 0.5) * 0.48;
    // Concentrate cobbles inside the shallow bed and along wet gravel bars
    const spread = (rand() + rand() - 1.0) * (streamWidth * 0.72);
    const x = centerShift + spread;
    const y = getBedHeight(x, z);

    const baseSize =
      rand() < 0.24 ? lerp(0.14, 0.25, rand()) : lerp(0.055, 0.145, rand());
    dummy.position.set(x, y + baseSize * 0.24, z);
    dummy.rotation.set(
      (rand() - 0.5) * 0.35,
      rand() * Math.PI * 2,
      (rand() - 0.5) * 0.35
    );
    dummy.scale.set(
      baseSize * lerp(0.85, 1.45, rand()),
      baseSize * lerp(0.65, 1.15, rand()),
      baseSize * lerp(0.8, 1.38, rand())
    );
    dummy.updateMatrix();
    cobbleInstanced.setMatrixAt(i, dummy.matrix);

    const baseCol = cobblePalette[Math.floor(rand() * cobblePalette.length)]
      .clone()
      .offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.09);
    // Darken slightly when submerged for authentic wet optics
    if (y < waterLevel) {
      baseCol.multiplyScalar(0.76);
    }
    cobbleInstanced.setColorAt(i, baseCol);
  }
  cobbleInstanced.instanceMatrix.needsUpdate = true;
  if (cobbleInstanced.instanceColor) {
    cobbleInstanced.instanceColor.needsUpdate = true;
  }
  group.add(cobbleInstanced);

  // -------------------------------------------------------------------------
  // 3) Fallen Mossy Driftwood / Cedar Log
  // -------------------------------------------------------------------------
  const cedarLogGroup = buildFallenCedarLog(
    THREE,
    barkMat,
    mossMat,
    seed + 887,
    registry
  );
  group.add(cedarLogGroup);

  // -------------------------------------------------------------------------
  // 4) Lush Creekside Alpine Ferns, Sedge Grass & Mountain Wildflower Tufts
  // -------------------------------------------------------------------------
  const floraGroup = new THREE.Group();
  floraGroup.name = 'CreeksideAlpineFlora';

  // 3D Multi-frond arched fern rosettes (InstancedMesh)
  const fernGeo = buildFernRosetteGeometry(THREE, seed + 1201);
  registry.geometries.push(fernGeo);
  const fernInst = new THREE.InstancedMesh(fernGeo, foliageMat, fernCount);
  fernInst.name = 'AlpineFernRosettes';
  fernInst.castShadow = castShadow;
  fernInst.receiveShadow = receiveShadow;

  const whiteTint = new THREE.Color('#ffffff');
  for (let i = 0; i < fernCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = lerp(-2.9, 5.4, rand());
    const centerShift = Math.sin(z * 0.34 + 0.5) * 0.48;
    const x = centerShift + side * lerp(streamWidth * 0.56, streamWidth * 1.15, rand());
    const y = Math.max(waterLevel + 0.08, getBedHeight(x, z));

    const sc = lerp(0.58, 1.05, rand());
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set(
      (rand() - 0.5) * 0.14,
      rand() * Math.PI * 2,
      (rand() - 0.5) * 0.14
    );
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    fernInst.setMatrixAt(i, dummy.matrix);

    const tint = whiteTint
      .clone()
      .offsetHSL((rand() - 0.5) * 0.03, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.08);
    fernInst.setColorAt(i, tint);
  }
  fernInst.instanceMatrix.needsUpdate = true;
  if (fernInst.instanceColor) fernInst.instanceColor.needsUpdate = true;
  floraGroup.add(fernInst);

  // Clustered river sedge grass tufts (InstancedMesh)
  const sedgeGeo = buildSedgeClumpGeometry(THREE, seed + 1409);
  registry.geometries.push(sedgeGeo);
  const sedgeInst = new THREE.InstancedMesh(sedgeGeo, foliageMat, sedgeCount);
  sedgeInst.name = 'RiverSedgeTufts';
  sedgeInst.castShadow = false;
  sedgeInst.receiveShadow = receiveShadow;

  for (let i = 0; i < sedgeCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = lerp(-2.4, 5.9, rand());
    const centerShift = Math.sin(z * 0.34 + 0.5) * 0.48;
    const x = centerShift + side * lerp(streamWidth * 0.38, streamWidth * 0.88, rand());
    const y = Math.max(waterLevel - 0.04, getBedHeight(x, z));

    const sc = lerp(0.75, 1.32, rand());
    dummy.position.set(x, y - 0.02, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * lerp(0.85, 1.25, rand()), sc);
    dummy.updateMatrix();
    sedgeInst.setMatrixAt(i, dummy.matrix);

    const tint = whiteTint
      .clone()
      .offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.1, (rand() - 0.5) * 0.1);
    sedgeInst.setColorAt(i, tint);
  }
  sedgeInst.instanceMatrix.needsUpdate = true;
  if (sedgeInst.instanceColor) sedgeInst.instanceColor.needsUpdate = true;
  floraGroup.add(sedgeInst);

  // Mountain wildflower clusters: purple, crisp white, golden arnica
  const flowerColors = ['#7d56b8', '#f2f0e8', '#e8b82e'];
  const flowerGeos = flowerColors.map((hex, idx) => {
    const fg = buildWildflowerTuftGeometry(THREE, hex, seed + 1601 + idx * 71);
    registry.geometries.push(fg);
    return fg;
  });

  const perColorCount = Math.max(1, Math.floor(wildflowerCount / 3));
  for (let c = 0; c < 3; c++) {
    const count = c === 2 ? wildflowerCount - perColorCount * 2 : perColorCount;
    const inst = new THREE.InstancedMesh(flowerGeos[c], foliageMat, count);
    inst.name = `AlpineWildflowers_${c}`;
    inst.castShadow = false;
    inst.receiveShadow = receiveShadow;

    for (let i = 0; i < count; i++) {
      const side = (i + c) % 2 === 0 ? -1 : 1;
      const z = lerp(-2.2, 5.4, rand());
      const centerShift = Math.sin(z * 0.34 + 0.5) * 0.48;
      const x = centerShift + side * lerp(streamWidth * 0.48, streamWidth * 1.12, rand());
      const y = Math.max(waterLevel + 0.08, getBedHeight(x, z));

      const sc = lerp(0.85, 1.38, rand());
      dummy.position.set(x, y - 0.01, z);
      dummy.rotation.set(
        (rand() - 0.5) * 0.12,
        rand() * Math.PI * 2,
        (rand() - 0.5) * 0.12
      );
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    floraGroup.add(inst);
  }
  group.add(floraGroup);

  // -------------------------------------------------------------------------
  // Clean Dispose
  // -------------------------------------------------------------------------
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (let i = 0; i < registry.geometries.length; i++) {
      registry.geometries[i].dispose();
    }
    for (let i = 0; i < registry.materials.length; i++) {
      registry.materials[i].dispose();
    }
    for (let i = 0; i < registry.textures.length; i++) {
      registry.textures[i].dispose();
    }
    registry.geometries.length = 0;
    registry.materials.length = 0;
    registry.textures.length = 0;
  }

  return { group, boulderCoords, dispose };
}

export default createAlpineCreekEnvironment;
