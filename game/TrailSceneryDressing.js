/**
 * TrailSceneryDressing.js
 * High-density Pacific-Northwest / Whistler alpine forest & trailside micro-dressing.
 *
 * v5 Upgrades (Trail-Margin Micro-Clutter & Strict Tape Clearance):
 * - Enforced dynamic per-sample tape-clearance buffer relative to track halfWidth
 *   (matching CourseTapeLayout DEFAULT_EDGE_OFFSET = 0.42m) so NO ferns, tall grass,
 *   heather bushes, or trees intersect or poke through course tape or poles — even
 *   along widened start gates, split sections, and finish run-outs.
 * - Added 4 lightweight, zero-GC InstancedMesh micro-clutter batches along the dirt
 *   corridor margins: embedded angular pebbles, small mossy rocks, weathered root
 *   strips, and fallen pine branches aligned to the terrain normal.
 *
 * v45 Upgrades (Physical 3D Micro-Relief IN the Track Surface):
 * - Added 3 purely visual (zero physics hitbox interference), Z-chunked instanced
 *   micro-relief layers directly along the inner dirt trail margins & surface:
 *   1) Embedded Track-Margin Cobbles & Gravel Clusters (~65% sunk, slope-normal aligned)
 *   2) Timber Trail Water Bars (weathered half-buried drainage planks, ~0.045m max
 *      protrusion, pinned with dark iron stakes on steeper straight/transition sections)
 *   3) Fine Surface Rootlets (thin gnarled woody tendrils peeking out along rut margins)
 * - Strictly zero spectators/crowd props; quality-scaled via setShadowQuality.
 *
 * Point 5 Upgrades (Lush Mid-Slope Vegetation Coverage):
 * - Added Z-chunked instanced Mid-Slope Embankment Flora (1.6m..6.8m beyond halfWidth)
 *   reusing sharedGrassMat / sharedGrassTex (zero extra shader compiles) and Mid-Slope
 *   Weathered Alpine Stones (1.8m..6.2m beyond halfWidth) reusing sharedGraniteTextures,
 *   tilted to exact local terrainNormal and deeply embedded (-0.08m..-0.14m + slope-adaptive
 *   sink). Strictly castShadow = false, zero per-frame allocations, zero crowd props.
 *
 * Zero bare 'three' imports — pass the THREE namespace explicitly.
 * All procedural textures are DOM-guarded so the module can also be imported/validated
 * safely in headless Node environments.
 */

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createSeededRandom(seed = 20261231) {
  let state = seed >>> 0;
  return function rand() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rand, min, max) {
  return min + (max - min) * rand();
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------------------------------------------------------------------------
// Safe Track Query Helpers
// ---------------------------------------------------------------------------
function safeGetTrackCenter(track, z) {
  if (track && typeof track.getTrackCenterAtZ === 'function') {
    const res = track.getTrackCenterAtZ(z);
    if (res && typeof res === 'object') {
      return {
        cx: Number.isFinite(res.cx) ? res.cx : 0,
        cy: Number.isFinite(res.cy) ? res.cy : 0,
        yaw: Number.isFinite(res.yaw) ? res.yaw : 0,
        halfWidth: Number.isFinite(res.halfWidth) ? res.halfWidth : 2.6,
        bankAngle: Number.isFinite(res.bankAngle) ? res.bankAngle : 0,
      };
    }
  }
  return { cx: 0, cy: 0, yaw: 0, halfWidth: 2.6, bankAngle: 0 };
}

function safeGetTerrainHeight(track, x, z, fallbackY = 0) {
  if (track && typeof track.getTerrainHeight === 'function') {
    const y = track.getTerrainHeight(x, z);
    if (Number.isFinite(y)) return y;
  }
  return Number.isFinite(fallbackY) ? fallbackY : 0;
}

function sampleTerrainNormal(track, x, z, fallbackY = 0, outVec = null) {
  const eps = 0.45;
  const hxPos = safeGetTerrainHeight(track, x + eps, z, fallbackY);
  const hxNeg = safeGetTerrainHeight(track, x - eps, z, fallbackY);
  const hzPos = safeGetTerrainHeight(track, x, z + eps, fallbackY);
  const hzNeg = safeGetTerrainHeight(track, x, z - eps, fallbackY);

  const nx = hxNeg - hxPos;
  const ny = 2 * eps;
  const nz = hzNeg - hzPos;
  const len = Math.hypot(nx, ny, nz) || 1;

  if (outVec) {
    outVec.set(nx / len, ny / len, nz / len);
    return outVec;
  }
  return { x: nx / len, y: ny / len, z: nz / len };
}

// ---------------------------------------------------------------------------
// Minimal Zero-Dependency BufferGeometry Merger
// ---------------------------------------------------------------------------
function mergeGeometries(THREE, geometries) {
  const nonIndexed = geometries.map((g) => (g.index ? g.toNonIndexed() : g));

  let totalVerts = 0;
  let hasUv = true;
  let hasColor = false;

  for (const g of nonIndexed) {
    const pos = g.getAttribute('position');
    if (!pos) continue;
    totalVerts += pos.count;
    if (!g.getAttribute('uv')) hasUv = false;
    if (g.getAttribute('color')) hasColor = true;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = hasUv ? new Float32Array(totalVerts * 2) : null;
  const colors = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of nonIndexed) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const col = g.getAttribute('color');
    const count = pos.count;

    positions.set(pos.array.subarray(0, count * 3), offset * 3);
    if (norm) normals.set(norm.array.subarray(0, count * 3), offset * 3);
    if (uvs && uv) uvs.set(uv.array.subarray(0, count * 2), offset * 2);
    if (colors) {
      if (col) {
        colors.set(col.array.subarray(0, count * 3), offset * 3);
      } else {
        for (let i = 0; i < count * 3; i++) colors[offset * 3 + i] = 1;
      }
    }
    offset += count;
  }

  // Dispose temporary geometries created during merging
  for (let i = 0; i < geometries.length; i++) {
    if (nonIndexed[i] !== geometries[i]) nonIndexed[i].dispose();
    geometries[i].dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

// ---------------------------------------------------------------------------
// DOM-Guarded Procedural CanvasTexture Factories
// ---------------------------------------------------------------------------
function hasDOMCanvas() {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

function configureTexture(THREE, canvas, { repeat = null, srgb = true, clampEdges = false, anisotropy = 4 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Floods transparent/low-alpha texels with matching neighbor RGB (plus fallbackRGB
 * for unreached texels) and uploads via THREE.DataTexture so Canvas2D premultiplied
 * backing stores cannot wipe alpha=0 RGB channels back to black (0,0,0).
 * Eliminates dark stippling/halos under bilinear and mipmap filtering.
 */
function createBleedDataTexture(
  THREE,
  canvas,
  fallbackRGB,
  { repeat = null, srgb = true, clampEdges = false, anisotropy = 4, alphaThresh = 24, passes = 3 } = {}
) {
  if (!THREE || typeof THREE.DataTexture !== 'function') {
    return configureTexture(THREE, canvas, { repeat, srgb, clampEdges, anisotropy });
  }
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.getImageData !== 'function') {
    return configureTexture(THREE, canvas, { repeat, srgb, clampEdges, anisotropy });
  }

  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.getImageData(0, 0, w, h);
  const data = new Uint8Array(img.data.length);
  data.set(img.data);

  const tmp = new Uint8Array(data.length);
  for (let pass = 0; pass < passes; pass++) {
    tmp.set(data);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (data[i + 3] >= alphaThresh) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = (ny * w + nx) * 4;
            if (tmp[ni + 3] >= alphaThresh) {
              r += tmp[ni];
              g += tmp[ni + 1];
              b += tmp[ni + 2];
              count++;
            }
          }
        }
        if (count > 0) {
          data[i] = Math.round(r / count);
          data[i + 1] = Math.round(g / count);
          data[i + 2] = Math.round(b / count);
        }
      }
    }
  }

  const fbR = fallbackRGB[0];
  const fbG = fallbackRGB[1];
  const fbB = fallbackRGB[2];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < alphaThresh && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0) {
      data[i] = fbR;
      data[i + 1] = fbG;
      data[i + 2] = fbB;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.flipY = true;
  tex.premultiplyAlpha = false;
  tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  if (repeat) tex.repeat.set(repeat[0], repeat[1]);
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function createContactAOTexture(THREE) {
  if (!hasDOMCanvas()) return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.5;

  // Soft dark-earth radial AO falloff
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  grad.addColorStop(0.0, 'rgba(14, 11, 8, 1.0)');
  grad.addColorStop(0.32, 'rgba(18, 14, 10, 0.78)');
  grad.addColorStop(0.62, 'rgba(22, 18, 12, 0.34)');
  grad.addColorStop(0.86, 'rgba(24, 20, 14, 0.08)');
  grad.addColorStop(1.0, 'rgba(24, 20, 14, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return configureTexture(THREE, canvas, { repeat: [1, 1], srgb: true, clampEdges: true });
}

function buildTangentNormalCanvas(heightField, size, strength) {
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const nData = nImg.data;

  for (let y = 0; y < size; y++) {
    const yU = ((y - 1 + size) % size) * size;
    const yD = ((y + 1) % size) * size;
    const yC = y * size;
    for (let x = 0; x < size; x++) {
      const xL = (x - 1 + size) % size;
      const xR = (x + 1) % size;
      const hL = heightField[yC + xL];
      const hR = heightField[yC + xR];
      const hU = heightField[yU + x];
      const hD = heightField[yD + x];

      // flipY=true OpenGL tangent-space convention (+X right, +Y up, +Z out)
      const nx = (hL - hR) * strength;
      const ny = (hD - hU) * strength;
      const nz = 1.0;
      const invLen = 1.0 / (Math.hypot(nx, ny, nz) || 1.0);

      const idx = (yC + x) * 4;
      nData[idx] = clamp(Math.round((nx * invLen * 0.5 + 0.5) * 255), 0, 255);
      nData[idx + 1] = clamp(Math.round((ny * invLen * 0.5 + 0.5) * 255), 0, 255);
      nData[idx + 2] = clamp(Math.round((nz * invLen * 0.5 + 0.5) * 255), 0, 255);
      nData[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  return normalCanvas;
}

function createPeriodicNoiseHelpers() {
  const hash2 = (ix, iy, px, py, seed) => {
    const wx = ((ix % px) + px) % px;
    const wy = ((iy % py) + py) % py;
    let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  };
  const vNoise = (u, v, px, py, seed) => {
    const x = u * px;
    const y = v * py;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = hash2(ix, iy, px, py, seed);
    const n10 = hash2(ix + 1, iy, px, py, seed);
    const n01 = hash2(ix, iy + 1, px, py, seed);
    const n11 = hash2(ix + 1, iy + 1, px, py, seed);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };
  const ridged = (u, v, px, py, seed) => {
    const n = vNoise(u, v, px, py, seed);
    const r = 1 - Math.abs(n * 2 - 1);
    return r * r;
  };
  return { hash2, vNoise, ridged };
}

function createBarkTextures(THREE) {
  if (!hasDOMCanvas()) return { map: null, normalMap: null, roughnessMap: null };
  const rand = createSeededRandom(1013);
  const size = 512;
  const height = new Float32Array(size * size);
  const { vNoise, ridged } = createPeriodicNoiseHelpers();

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const aData = aImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle domain warp so vertical bark furrows snake organically
      const warpX = (vNoise(u, v, 6, 4, 19) - 0.5) * 0.085 + (vNoise(u, v, 12, 6, 47) - 0.5) * 0.028;
      const warpY = (vNoise(u, v, 6, 4, 31) - 0.5) * 0.032;
      const wu = u + warpX;
      const wv = v + warpY;

      // Multi-scale elongated ridged conifer bark plates (anisotropic vertical scaling)
      const p1 = ridged(wu, wv, 14, 4, 73);
      const p2 = ridged(wu, wv, 28, 7, 107);
      const p3 = vNoise(wu, wv, 48, 12, 139);
      const fiber = vNoise(u, v, 96, 20, 181);
      const crossSplit = Math.pow(clamp(1.0 - ridged(u, wv, 8, 18, 223), 0, 1), 3.6);

      // Deep vertical fissures between raised irregular bark plates
      const plateProfile = clamp(p1 * 0.56 + p2 * 0.28 + p3 * 0.16, 0, 1);
      const furrow = Math.pow(clamp(1.0 - p1, 0, 1), 2.35);
      const microFurrow = Math.pow(clamp(1.0 - p2, 0, 1), 2.8);
      const fissureMask = clamp(furrow * 0.72 + microFurrow * 0.28 + crossSplit * 0.42, 0, 1);

      const h = clamp(plateProfile * 0.78 + fiber * 0.14 - fissureMask * 0.44 + 0.14, 0, 1);
      height[y * size + x] = h;

      // Warm weathered Douglas-fir / Sitka spruce bark palette
      const warmVar = vNoise(u, v, 5, 5, 257);
      const ao = 1.0 - fissureMask * 0.62;
      let cr = (82 + plateProfile * 44 + (warmVar - 0.45) * 24 + (fiber - 0.5) * 18) * ao;
      let cg = (59 + plateProfile * 31 + (warmVar - 0.45) * 16 + (fiber - 0.5) * 14) * ao;
      let cb = (43 + plateProfile * 20 + (warmVar - 0.5) * 10 + (fiber - 0.5) * 10) * ao;

      // Subtle dry moss/lichen tucked into damp vertical fissures
      const mossMacro = vNoise(u, v, 6, 4, 293);
      const mossDetail = vNoise(u, v, 32, 24, 331);
      const mossMask = clamp((mossMacro - 0.52) * 3.4, 0, 1)
        * clamp(fissureMask * 0.9 + (1.0 - plateProfile) * 0.4, 0, 1)
        * (mossDetail > 0.36 ? 1.0 : 0.25);
      if (mossMask > 0.02) {
        const mm = Math.min(0.58, mossMask * 0.55);
        cr = cr + (62 - cr) * mm;
        cg = cg + (86 - cg) * mm;
        cb = cb + (46 - cb) * mm;
      }

      const idx = (y * size + x) * 4;
      aData[idx] = clamp(Math.round(cr), 0, 255);
      aData[idx + 1] = clamp(Math.round(cg), 0, 255);
      aData[idx + 2] = clamp(Math.round(cb), 0, 255);
      aData[idx + 3] = 255;

      // Roughness: deep crevices slightly rougher/matte (~0.97), raised weathered plates ~0.82–0.91
      const roughVal = clamp(0.84 + fissureMask * 0.13 + mossMask * 0.04 + (0.5 - fiber) * 0.06, 0.78, 0.98);
      const rByte = clamp(Math.round(roughVal * 255), 0, 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Subtle weathered bark plate edge highlights and dark fiber creases
  for (let i = 0; i < 64; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = randRange(rand, 24, 96);
    aCtx.strokeStyle = rand() < 0.65 ? 'rgba(26, 17, 11, 0.28)' : 'rgba(128, 96, 70, 0.18)';
    aCtx.lineWidth = randRange(rand, 0.9, 2.2);
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.quadraticCurveTo(x0 + randRange(rand, -7, 7), y0 + len * 0.5, x0 + randRange(rand, -5, 5), y0 + len);
    aCtx.stroke();
  }

  const normalCanvas = buildTangentNormalCanvas(height, size, 4.8);

  return {
    map: configureTexture(THREE, albedoCanvas, { repeat: [1, 2], srgb: true, anisotropy: 8 }),
    normalMap: configureTexture(THREE, normalCanvas, { repeat: [1, 2], srgb: false, anisotropy: 8 }),
    roughnessMap: configureTexture(THREE, roughCanvas, { repeat: [1, 2], srgb: false, anisotropy: 8 }),
  };
}

function createBarkTexture(THREE) {
  return createBarkTextures(THREE).map;
}

function createPineNeedleTexture(THREE) {
  if (!hasDOMCanvas()) return null;
  const rand = createSeededRandom(2027);
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Clear transparent background — zero flat painted core!
  // UV convention (flipY=true): y=0 (v=1) is trunk attachment, y=size (v=0) is outer needle tip.
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const paletteDeep = [
    [28, 50, 31],   // #1c321f shaded inner crown needle
    [37, 65, 39],   // #254127 deep alpine pine
    [48, 82, 49],   // #305231 rich mid spruce
  ];
  const paletteMid = [
    [48, 82, 49],   // #305231 mid spruce
    [60, 98, 57],   // #3c6239 sunlit spruce
    [74, 114, 65],  // #4a7241 warm alpine green
  ];
  const paletteTip = [
    [74, 114, 65],  // #4a7241 warm sunlit spruce
    [92, 131, 74],  // #5c834a golden-lit outer tip
    [110, 147, 83], // #6e9353 warm sunlit new growth
  ];

  // Helper to paint radiating conifer needles along a twig segment
  const drawNeedleSprayAlongCurve = (x0, y0, cpx, cpy, x1, y1, needleCount, minLen, maxLen, spreadRad, tipBiasBase, baseWidth) => {
    for (let i = 0; i < needleCount; i++) {
      const t = needleCount <= 1 ? 0.5 : i / (needleCount - 1);
      const u = 1 - t;
      const px = u * u * x0 + 2 * u * t * cpx + t * t * x1;
      const py = u * u * y0 + 2 * u * t * cpy + t * t * y1;

      const tx = 2 * u * (cpx - x0) + 2 * t * (x1 - cpx);
      const ty = 2 * u * (cpy - y0) + 2 * t * (y1 - cpy);
      const dir = Math.atan2(ty, tx);

      const side = i % 2 === 0 ? 1 : -1;
      const ang = dir + side * randRange(rand, spreadRad * 0.42, spreadRad) + randRange(rand, -0.14, 0.14);
      const lenTaper = 0.65 + 0.35 * Math.sin(clamp(t, 0, 1) * Math.PI * 0.92 + 0.25);
      const len = randRange(rand, minLen, maxLen) * lenTaper;
      const ex = px + Math.cos(ang) * len;
      const ey = py + Math.sin(ang) * len;

      const tipMix = clamp(tipBiasBase + t * 0.55 + randRange(rand, -0.18, 0.18), 0, 1);
      const pal = tipMix < 0.38 ? paletteDeep : tipMix < 0.74 ? paletteMid : paletteTip;
      const [r, g, b] = pal[Math.floor(rand() * pal.length)];

      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${randRange(rand, 0.88, 1.0).toFixed(2)})`;
      ctx.lineWidth = randRange(rand, baseWidth * 0.75, baseWidth * 1.25);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
  };

  // 1. Central woody spruce bough spine from trunk base (top center) to drooping tip
  const stemEndY = size * 0.89;
  const stemGrad = ctx.createLinearGradient(cx, 0, cx, stemEndY);
  stemGrad.addColorStop(0.0, '#4a3524');
  stemGrad.addColorStop(0.65, '#59422c');
  stemGrad.addColorStop(1.0, '#3e4f2f');
  ctx.strokeStyle = stemGrad;
  ctx.lineWidth = 7.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, 6);
  ctx.quadraticCurveTo(cx + 4, size * 0.44, cx - 2, stemEndY);
  ctx.stroke();

  // 2. Layered lateral sub-twigs radiating outward with organic transparent gaps between pairs
  const twigPairs = 13;
  for (let p = 0; p < twigPairs; p++) {
    const f = p / (twigPairs - 1); // 0 = near trunk, 1 = outer bough tip
    const baseY = 26 + f * (stemEndY - 56);
    const stemX = cx + Math.sin(f * Math.PI) * 3;
    // Fan silhouette envelope: broad near trunk-mid, tapering to slender ragged tip
    const envelope = Math.sin(Math.pow(clamp(f * 0.92 + 0.08, 0, 1), 0.72) * Math.PI);
    const baseSpan = (size * 0.16 + size * 0.31 * envelope) * randRange(rand, 0.82, 1.08);

    for (const side of [-1, 1]) {
      const jitterY = randRange(rand, -10, 10);
      const sx = stemX;
      const sy = clamp(baseY + jitterY, 12, stemEndY - 12);
      const twigSpan = baseSpan * randRange(rand, 0.78, 1.06);
      const dropY = twigSpan * randRange(rand, 0.30, 0.62) + (1 - f) * 14;
      const ex = clamp(sx + side * twigSpan, 14, size - 14);
      const ey = clamp(sy + dropY, 18, size - 14);
      const cpx = (sx + ex) * 0.5 + side * randRange(rand, 6, 18);
      const cpy = (sy + ey) * 0.5 - randRange(rand, 8, 22);

      // Subtle woody sub-twig
      ctx.strokeStyle = f < 0.7 ? 'rgba(72, 52, 34, 0.92)' : 'rgba(60, 74, 42, 0.88)';
      ctx.lineWidth = Math.max(1.8, 4.4 * (1 - f * 0.55));
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(cpx, cpy, ex, ey);
      ctx.stroke();

      // Secondary feathered sub-shootlets branching off the lateral twig
      const shootCount = f < 0.75 ? 3 : 2;
      for (let s = 1; s <= shootCount; s++) {
        const st = s / (shootCount + 0.55);
        const su = 1 - st;
        const bx = su * su * sx + 2 * su * st * cpx + st * st * ex;
        const by = su * su * sy + 2 * su * st * cpy + st * st * ey;
        const sLen = randRange(rand, 22, 46) * (0.65 + 0.35 * (1 - f));
        const sSide = s % 2 === 0 ? side : -side * 0.55;
        const sAng = Math.atan2(ey - sy, ex - sx) + sSide * randRange(rand, 0.48, 0.88);
        const sex = clamp(bx + Math.cos(sAng) * sLen, 8, size - 8);
        const sey = clamp(by + Math.sin(sAng) * sLen, 8, size - 8);
        const scpx = (bx + sex) * 0.5;
        const scpy = (by + sey) * 0.5 - 4;

        drawNeedleSprayAlongCurve(
          bx, by, scpx, scpy, sex, sey,
          Math.floor(randRange(rand, 16, 24)),
          10, 22,
          0.92,
          f * 0.48 + 0.16,
          4.2
        );
      }

      // Main fine needle layer along lateral twig (thickened ~55% for mipmap resilience)
      drawNeedleSprayAlongCurve(
        sx, sy, cpx, cpy, ex, ey,
        Math.floor(randRange(rand, 30, 44)),
        12, 26,
        1.05,
        f * 0.52,
        4.7
      );
    }
  }

  // 3. Central leader needle tuft running down the spine & ragged outer tip
  drawNeedleSprayAlongCurve(cx, 12, cx + 3, size * 0.45, cx - 2, size * 0.94, 96, 14, 30, 0.95, 0.25, 5.1);

  // 3b. Inner spine density pass (120 thick strokes) so midground mipmaps never erode needles into sticks
  for (let i = 0; i < 120; i++) {
    const t = randRange(rand, 0.04, 0.92);
    const sx = cx + Math.sin(t * Math.PI) * 3 + randRange(rand, -38, 38) * (0.45 + 0.55 * Math.sin(t * Math.PI));
    const sy = 14 + t * (stemEndY - 12) + randRange(rand, -10, 10);
    const side = i % 2 === 0 ? 1 : -1;
    const ang = Math.PI * 0.5 + side * randRange(rand, 0.42, 1.18) + randRange(rand, -0.18, 0.18);
    const len = randRange(rand, 18, 42) * (0.72 + 0.28 * Math.sin(t * Math.PI));
    const pal = t < 0.36 ? paletteDeep : t < 0.72 ? paletteMid : paletteTip;
    const [r, g, b] = pal[Math.floor(rand() * pal.length)];
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${randRange(rand, 0.92, 1.0).toFixed(2)})`;
    ctx.lineWidth = randRange(rand, 5.5, 7.5);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    ctx.stroke();
  }

  // 4. Extra sunlit fine tip wisps for airy broken silhouettes
  for (let i = 0; i < 60; i++) {
    const u = randRange(rand, 0.14, 0.86);
    const v = randRange(rand, 0.18, 0.92);
    const px = u * size;
    const py = v * size;
    const distFromCenter = Math.abs(u - 0.5) * 2;
    if (distFromCenter > 0.90) continue;
    const ang = Math.PI * 0.5 + (u < 0.5 ? 0.55 : -0.55) + randRange(rand, -0.45, 0.45);
    const len = randRange(rand, 12, 26);
    const [r, g, b] = paletteTip[Math.floor(rand() * paletteTip.length)];
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.92)`;
    ctx.lineWidth = randRange(rand, 3.0, 4.6);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + Math.cos(ang) * len, py + Math.sin(ang) * len);
    ctx.stroke();
  }

  return createBleedDataTexture(THREE, canvas, [46, 74, 46], {
    repeat: [1, 1],
    srgb: true,
    clampEdges: true,
    anisotropy: 8,
    alphaThresh: 20,
    passes: 4,
  });
}

function createGrassFernTexture(THREE) {
  if (!hasDOMCanvas()) return null;
  const rand = createSeededRandom(3041);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, size, size);

  // Brightened sunlit alpine olive / spruce-fern palette:
  // #4a6839 -> [74, 104, 57]
  // #5f7d47 -> [95, 125, 71]
  // #789458 -> [120, 148, 88]

  // 1. Background sword-fern fronds (3 arched fronds fanning out low & wide)
  const fronds = [
    { baseX: size * 0.50, lean: -0.52, height: size * 0.84, hue: [74, 104, 57] },
    { baseX: size * 0.50, lean: 0.50, height: size * 0.80, hue: [95, 125, 71] },
    { baseX: size * 0.49, lean: -0.06, height: size * 0.90, hue: [88, 118, 66] },
  ];

  for (const f of fronds) {
    const steps = 22;
    // Draw muted woody-olive rachis stem
    ctx.strokeStyle = `rgba(${Math.max(0, f.hue[0] - 14)}, ${Math.max(0, f.hue[1] - 16)}, ${Math.max(0, f.hue[2] - 10)}, 0.98)`;
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = f.baseX + Math.sin(t * 1.45) * f.lean * size * 0.58;
      const sy = size - t * f.height;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    // Draw paired pinnae leaflets
    for (let i = 2; i < steps; i++) {
      const t = i / steps;
      const sx = f.baseX + Math.sin(t * 1.45) * f.lean * size * 0.58;
      const sy = size - t * f.height;
      const span = Math.sin(Math.pow(t, 0.7) * Math.PI) * 32 + 5;
      const tilt = f.lean * 0.5;
      for (const side of [-1, 1]) {
        const shade = randRange(rand, 0.90, 1.14);
        const r = Math.min(255, Math.round(f.hue[0] * shade));
        const g = Math.min(255, Math.round(f.hue[1] * shade));
        const b = Math.min(255, Math.round(f.hue[2] * shade));
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.98)`;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(
          sx + side * span * 0.55,
          sy - 6 + tilt * side * 6,
          sx + side * span,
          sy - 1 + tilt * side * 9
        );
        ctx.quadraticCurveTo(
          sx + side * span * 0.5,
          sy + 5 + tilt * side * 5,
          sx,
          sy + 2.5
        );
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // 2. Sunlit olive/spruce alpine grass blades sweeping outward
  for (let i = 0; i < 66; i++) {
    const bx = randRange(rand, size * 0.16, size * 0.84);
    const bladeH = randRange(rand, size * 0.34, size * 0.86);
    const bend = randRange(rand, -52, 52);
    const baseW = randRange(rand, 4.2, 8.8);

    const gMix = rand();
    let r, g, b;
    if (gMix < 0.34) { r = 74; g = 104; b = 57; }       // #4a6839 sunlit spruce-olive
    else if (gMix < 0.74) { r = 95; g = 125; b = 71; }  // #5f7d47 lively meadow olive
    else { r = 120; g = 148; b = 88; }                  // #789458 warm sunlit sage-olive

    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 1)`;
    ctx.beginPath();
    ctx.moveTo(bx - baseW * 0.5, size);
    ctx.quadraticCurveTo(bx + bend * 0.44, size - bladeH * 0.56, bx + bend, size - bladeH);
    ctx.quadraticCurveTo(bx + bend * 0.50 + baseW * 0.24, size - bladeH * 0.52, bx + baseW * 0.5, size);
    ctx.closePath();
    ctx.fill();
  }

  return createBleedDataTexture(THREE, canvas, [74, 104, 57], { repeat: [1, 1], srgb: true, clampEdges: true });
}

function createHeatherBushTexture(THREE) {
  if (!hasDOMCanvas()) return null;
  const rand = createSeededRandom(4099);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Clear transparent background for feathered ragged shrub spray silhouettes (zero round sphere look)
  ctx.clearRect(0, 0, size, size);

  // 1. Woody branching heather/rhododendron stems radiating from bottom center
  const stemCount = 11;
  const branchTips = [];
  for (let s = 0; s < stemCount; s++) {
    const spread = ((s / (stemCount - 1)) - 0.5) * 1.75 + randRange(rand, -0.08, 0.08);
    const stemH = size * randRange(rand, 0.48, 0.88);
    const x0 = size * 0.5 + randRange(rand, -18, 18);
    const y0 = size * 0.98;
    const cx = x0 + spread * size * 0.24;
    const cy = y0 - stemH * 0.52;
    const x1 = x0 + spread * size * 0.44;
    const y1 = y0 - stemH;

    ctx.strokeStyle = rand() < 0.5 ? '#3c2e22' : '#4a3829';
    ctx.lineWidth = randRange(rand, 2.2, 4.0);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();

    branchTips.push({ x: x1, y: y1, x0, y0, cx, cy, spread });
  }

  // 2. Dense overlapping sunlit alpine olive/spruce foliage leaves along stems
  const leafPalette = ['#4a6839', '#567542', '#5f7d47', '#6c8a50', '#789458'];
  for (const b of branchTips) {
    const leaves = 32;
    for (let i = 0; i < leaves; i++) {
      const t = randRange(rand, 0.14, 1.0);
      const inv = 1 - t;
      const sx = inv * inv * b.x0 + 2 * inv * t * b.cx + t * t * b.x;
      const sy = inv * inv * b.y0 + 2 * inv * t * b.cy + t * t * b.y;
      const lx = sx + randRange(rand, -22, 22);
      const ly = sy + randRange(rand, -16, 16);
      const rx = randRange(rand, 6, 15);
      const ry = randRange(rand, 2.8, 6.2);
      const rot = randRange(rand, -Math.PI, Math.PI);

      ctx.fillStyle = leafPalette[Math.floor(rand() * leafPalette.length)];
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Extra jagged outer foliage sprigs at lower-mid body so the tuft feels dense yet ragged
  for (let i = 0; i < 120; i++) {
    const angle = randRange(rand, -Math.PI * 0.92, -Math.PI * 0.08);
    const radius = Math.pow(rand(), 0.7) * size * 0.42;
    const lx = size * 0.5 + Math.cos(angle) * radius * 1.12;
    const ly = size * 0.88 + Math.sin(angle) * radius * 1.45;
    if (lx < 6 || lx > size - 6 || ly < 8 || ly > size - 2) continue;

    ctx.fillStyle = leafPalette[Math.floor(rand() * leafPalette.length)];
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(angle + randRange(rand, -0.5, 0.5));
    ctx.beginPath();
    ctx.ellipse(0, 0, randRange(rand, 7, 14), randRange(rand, 2.8, 5.4), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Subtle dusty alpine heather blossom spikes & delicate petals (#a8647c / #be7e94 / #9e6d82)
  // Elongated floral sprigs clustered along upper branch tips — zero polka-dot circles!
  for (let s = 0; s < branchTips.length; s++) {
    if (rand() < 0.28) continue; // Not every twig blooms — keeps foliage natural
    const b = branchTips[s];
    const floretCount = Math.floor(randRange(rand, 4, 9));
    for (let f = 0; f < floretCount; f++) {
      const ft = randRange(rand, 0.62, 1.04);
      const inv = 1 - Math.min(1, ft);
      const fx = inv * inv * b.x0 + 2 * inv * Math.min(1, ft) * b.cx + Math.min(1, ft) * Math.min(1, ft) * b.x + randRange(rand, -10, 10);
      const fy = inv * inv * b.y0 + 2 * inv * Math.min(1, ft) * b.cy + Math.min(1, ft) * Math.min(1, ft) * b.y + randRange(rand, -12, 8);
      if (fx < 8 || fx > size - 8 || fy < 8 || fy > size - 20) continue;

      const tone = rand();
      ctx.fillStyle = tone < 0.46 ? '#a8647c' : tone < 0.82 ? '#be7e94' : '#9e6d82';
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(b.spread * 0.45 + randRange(rand, -0.65, 0.65));
      ctx.beginPath();
      ctx.ellipse(0, 0, randRange(rand, 2.2, 4.4), randRange(rand, 3.8, 7.2), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  return createBleedDataTexture(THREE, canvas, [74, 104, 57], { repeat: [1, 1], srgb: true, clampEdges: true });
}

function createGraniteTextures(THREE) {
  if (!hasDOMCanvas()) return { map: null, normalMap: null, roughnessMap: null };
  const rand = createSeededRandom(5107);
  const size = 512;
  const height = new Float32Array(size * size);
  const { hash2, vNoise, ridged } = createPeriodicNoiseHelpers();

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const aData = aImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);
  const rData = rImg.data;

  // Tileable Worley / Voronoi cell edge distance for crisp angular rock fracture facets
  const voronoiEdge = (u, v, cells, seed) => {
    const gx = u * cells;
    const gy = v * cells;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let d1 = 99;
    let d2 = 99;
    let cellId = 0;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const px = cx + 0.12 + 0.76 * hash2(cx, cy, cells, cells, seed);
        const py = cy + 0.12 + 0.76 * hash2(cx, cy, cells, cells, seed + 17);
        const dist = Math.hypot(px - gx, py - gy);
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          cellId = hash2(cx, cy, cells, cells, seed + 43);
        } else if (dist < d2) {
          d2 = dist;
        }
      }
    }
    return { edge: d2 - d1, d1, cellId };
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Subtle domain warp so rock fractures feel natural rather than purely polygonal
      const warpX = (vNoise(u, v, 5, 5, 17) - 0.5) * 0.085 + (vNoise(u, v, 11, 11, 41) - 0.5) * 0.028;
      const warpY = (vNoise(u, v, 5, 5, 29) - 0.5) * 0.082 + (vNoise(u, v, 11, 11, 53) - 0.5) * 0.028;
      const wu = ((u + warpX) % 1 + 1) % 1;
      const wv = ((v + warpY) % 1 + 1) % 1;

      // Two scales of angular fractured alpine granite planes (macro slabs + sharp chips)
      const vfMacro = voronoiEdge(wu, wv, 5, 67);
      const vfMid = voronoiEdge(wu, wv, 11, 113);

      const macroCrevice = 1.0 - clamp(vfMacro.edge / 0.16, 0, 1);
      const midCrevice = 1.0 - clamp(vfMid.edge / 0.14, 0, 1);
      const facetStep = (vfMacro.cellId - 0.5) * 0.22 + (vfMid.cellId - 0.5) * 0.10;

      // Tilted bedding planes & angular ridged cracks
      const strataWave = Math.sin((wv * 5.0 + wu * 1.6) * Math.PI * 2 + warpX * 12.0);
      const strata = Math.pow(clamp(strataWave * 0.5 + 0.5, 0, 1), 1.45);
      const r1 = ridged(wu, wv, 6, 6, 71);
      const r2 = ridged(u, v, 16, 16, 103);
      const ridgeCrack = Math.pow(clamp(1.0 - r1, 0, 1), 3.6) * 0.58 + Math.pow(clamp(1.0 - r2, 0, 1), 4.2) * 0.30;

      const crackMask = clamp(macroCrevice * 0.78 + midCrevice * 0.42 + ridgeCrack * 0.55, 0, 1);

      // Fine crystalline granite grain (feldspar, biotite, quartz)
      const grainA = vNoise(u, v, 64, 64, 137);
      const grainB = vNoise(u, v, 128, 128, 179);
      const crystal = grainA * 0.50 + grainB * 0.50;
      const warmBand = vNoise(u, v, 4, 4, 211);
      const quartzVein = Math.pow(clamp(1.0 - Math.abs(Math.sin((wv * 3.0 - wu * 2.0 + warpY * 1.7) * Math.PI * 2)), 0, 1), 10.0) * 0.08;

      // Crisp height field for real tangent-space normal map relief
      const h = clamp(
        0.52 + facetStep + strata * 0.14 + r1 * 0.11 + r2 * 0.06 + crystal * 0.08 + quartzVein * 0.25 - crackMask * 0.42,
        0,
        1
      );
      height[y * size + x] = h;

      // Warmer alpine-taupe weathered granite palette (harmonized with trail loam & sunlit boulders)
      const earthDust = clamp(0.16 + (1.0 - strata) * 0.12 + crackMask * 0.28 + (warmBand - 0.5) * 0.14, 0, 0.42);
      const facetTint = (vfMacro.cellId - 0.5) * 20;
      let cr = 156 + facetTint + strata * 16 + (crystal - 0.5) * 34 + (warmBand - 0.44) * 22 + quartzVein * 46 + earthDust * 14;
      let cg = 144 + facetTint * 0.92 + strata * 14 + (crystal - 0.5) * 30 + (warmBand - 0.44) * 14 + quartzVein * 40 + earthDust * 7;
      let cb = 128 + facetTint * 0.80 + strata * 11 + (crystal - 0.5) * 26 - (warmBand - 0.44) * 5 + quartzVein * 32 - earthDust * 5;

      // Strong crevice AO darkening in angular rock fractures
      const ao = 1.0 - crackMask * 0.48;
      cr *= ao;
      cg *= ao;
      cb *= ao;

      // Crisp micro alpine lichen flecks on exposed flat faces (kept out of deep crevices)
      const lichenMacro = vNoise(u, v, 8, 8, 251);
      const lichenFleck = vNoise(u, v, 56, 56, 283);
      const lichenMask = clamp((lichenMacro - 0.46) * 5.0, 0, 1) * (lichenFleck > 0.46 ? 1.0 : 0.22) * (1.0 - crackMask * 0.92);
      if (lichenMask > 0.02) {
        const lm = Math.min(0.62, lichenMask * 0.60);
        cr = cr + (168 - cr) * lm;
        cg = cg + (174 - cg) * lm;
        cb = cb + (122 - cb) * lm;
      }

      const idx = (y * size + x) * 4;
      aData[idx] = clamp(Math.round(cr), 0, 255);
      aData[idx + 1] = clamp(Math.round(cg), 0, 255);
      aData[idx + 2] = clamp(Math.round(cb), 0, 255);
      aData[idx + 3] = 255;

      // Roughness: matte weathered rock (0.86–0.98), slightly rougher inside dust-filled fractures
      const roughVal = clamp(0.89 - quartzVein * 0.12 + crackMask * 0.08 + lichenMask * 0.04 + (0.5 - crystal) * 0.05, 0.84, 0.98);
      const roughByte = clamp(Math.round(roughVal * 255), 0, 255);
      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Additional razor-crisp fine mineral fracture scratches & crystal flecks via Canvas2D
  for (let i = 0; i < 90; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = randRange(rand, 18, 68);
    const ang = randRange(rand, -0.52, 0.52) + (rand() < 0.35 ? Math.PI * 0.5 : 0);
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;

    aCtx.strokeStyle = 'rgba(42, 37, 32, 0.32)';
    aCtx.lineWidth = randRange(rand, 0.9, 1.9);
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.lineTo(x1, y1);
    aCtx.stroke();
  }

  for (let i = 0; i < 360; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = randRange(rand, 1.4, 3.8);
    const h = randRange(rand, 1.2, 3.2);
    const pick = rand();
    if (pick < 0.36) aCtx.fillStyle = 'rgba(48, 43, 38, 0.38)'; // dark biotite speck
    else if (pick < 0.74) aCtx.fillStyle = 'rgba(176, 166, 150, 0.28)'; // warm feldspar/quartz fleck
    else aCtx.fillStyle = 'rgba(138, 146, 86, 0.38)'; // crisp tiny lichen fleck
    aCtx.fillRect(x, y, w, h);
  }

  const normalCanvas = buildTangentNormalCanvas(height, size, 6.2);

  return {
    map: configureTexture(THREE, albedoCanvas, { repeat: [1, 1], srgb: true, anisotropy: 8 }),
    normalMap: configureTexture(THREE, normalCanvas, { repeat: [1, 1], srgb: false, anisotropy: 8 }),
    roughnessMap: configureTexture(THREE, roughCanvas, { repeat: [1, 1], srgb: false, anisotropy: 8 }),
  };
}

function createGraniteTexture(THREE) {
  return createGraniteTextures(THREE).map;
}

// ---------------------------------------------------------------------------
// Procedural Sculpted Geometries
// ---------------------------------------------------------------------------
function buildConiferTrunkGeometry(THREE) {
  // v53.2: Terminate at ~81-82% of full ~10.3m spire height so trunk never pokes naked above foliage
  const height = 8.4;
  // Slight taper to 0.04m buried cleanly inside the upper whorls & dense apical crown tuft
  const geo = new THREE.CylinderGeometry(0.04, 0.34, height, 7, 4, false);
  // Shift base to y = 0 (will be embedded -0.48m+ per instance)
  geo.translate(0, height * 0.5, 0);

  // Slight organic root flare at very bottom + gentle upper taper bend
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < 0.85) {
      const flare = 1 + (1 - y / 0.85) * 0.26;
      pos.setX(i, pos.getX(i) * flare);
      pos.setZ(i, pos.getZ(i) * flare);
    }
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildConiferFoliageGeometry(THREE, variant = 0) {
  // v53 Stage 1: Natural sharp-spired alpine spruce with 2 distinct organic archetypes:
  //   variant 0 = slender pointed alpine spruce
  //   variant 1 = rugged asymmetric older spruce with broader lower boughs & irregular tier rhythm
  const isRugged = variant === 1;
  const boughRand = createSeededRandom(isRugged ? 19423 : 8317);
  const windBiasAng = isRugged ? 0.85 : -0.4;

  const whorls = isRugged
    ? [
        { yBase: 1.55, count: 6, len: 3.68, width: 2.86, droop: 0.96, pitch: 0.58, baseAO: 0.64 },
        { yBase: 2.42, count: 6, len: 3.38, width: 2.66, droop: 0.88, pitch: 0.56, baseAO: 0.68 },
        { yBase: 3.28, count: 5, len: 2.94, width: 2.38, droop: 0.78, pitch: 0.53, baseAO: 0.73 },
        { yBase: 4.18, count: 6, len: 2.68, width: 2.18, droop: 0.68, pitch: 0.51, baseAO: 0.78 },
        { yBase: 5.02, count: 5, len: 2.28, width: 1.92, droop: 0.56, pitch: 0.49, baseAO: 0.82 },
        { yBase: 5.86, count: 5, len: 1.96, width: 1.72, droop: 0.46, pitch: 0.46, baseAO: 0.86 },
        { yBase: 6.66, count: 4, len: 1.62, width: 1.48, droop: 0.35, pitch: 0.44, baseAO: 0.90 },
        { yBase: 7.42, count: 4, len: 1.30, width: 1.24, droop: 0.24, pitch: 0.40, baseAO: 0.94 },
        { yBase: 8.12, count: 3, len: 0.98, width: 0.96, droop: 0.16, pitch: 0.34, baseAO: 0.97 },
        { yBase: 8.76, count: 3, len: 0.68, width: 0.72, droop: 0.09, pitch: 0.26, baseAO: 0.99 },
        { yBase: 9.32, count: 3, len: 0.42, width: 0.48, droop: 0.04, pitch: 0.16, baseAO: 1.00 },
      ]
    : [
        { yBase: 1.75, count: 6, len: 3.18, width: 2.54, droop: 0.84, pitch: 0.55, baseAO: 0.66 },
        { yBase: 2.52, count: 6, len: 2.94, width: 2.38, droop: 0.78, pitch: 0.54, baseAO: 0.70 },
        { yBase: 3.30, count: 6, len: 2.66, width: 2.20, droop: 0.70, pitch: 0.52, baseAO: 0.74 },
        { yBase: 4.08, count: 5, len: 2.40, width: 2.02, droop: 0.62, pitch: 0.50, baseAO: 0.78 },
        { yBase: 4.88, count: 5, len: 2.12, width: 1.82, droop: 0.52, pitch: 0.48, baseAO: 0.82 },
        { yBase: 5.66, count: 5, len: 1.84, width: 1.62, droop: 0.43, pitch: 0.46, baseAO: 0.86 },
        { yBase: 6.44, count: 4, len: 1.56, width: 1.42, droop: 0.34, pitch: 0.43, baseAO: 0.90 },
        { yBase: 7.20, count: 4, len: 1.26, width: 1.18, droop: 0.24, pitch: 0.38, baseAO: 0.94 },
        { yBase: 7.92, count: 4, len: 0.96, width: 0.94, droop: 0.16, pitch: 0.32, baseAO: 0.97 },
        { yBase: 8.60, count: 3, len: 0.66, width: 0.68, droop: 0.09, pitch: 0.24, baseAO: 0.99 },
        { yBase: 9.20, count: 3, len: 0.40, width: 0.44, droop: 0.04, pitch: 0.14, baseAO: 1.00 },
      ];

  const parts = [];
  const tmpNorm = new THREE.Vector3();
  const radialUp = new THREE.Vector3();

  for (let wIdx = 0; wIdx < whorls.length; wIdx++) {
    const w = whorls[wIdx];
    const whorlPhase = wIdx * 1.47 + randRange(boughRand, -0.42, 0.42);
    const tierBreath = randRange(boughRand, 0.88, 1.12);

    for (let i = 0; i < w.count; i++) {
      const yaw = whorlPhase + (i / w.count) * Math.PI * 2 + randRange(boughRand, -0.34, 0.34);
      // Natural windward/leeward crown asymmetry so trees never look like machine-turned cones
      const asym = 1.0 + (isRugged ? 0.18 : 0.10) * Math.cos(yaw - windBiasAng);
      const len = w.len * tierBreath * asym * randRange(boughRand, 0.76, 1.22);
      const width = w.width * randRange(boughRand, 0.82, 1.18);
      const droop = w.droop * randRange(boughRand, 0.72, 1.28);
      const pitch = w.pitch + randRange(boughRand, -0.16, 0.18);
      const roll = randRange(boughRand, -0.26, 0.26);

      // 1x2 segments = 4 tris/card -> smooth arched droop along length
      const card = new THREE.PlaneGeometry(width, len, 1, 2);
      // Orient so v=1 (trunk attach) is at -Z and v=0 (ragged needle tip) is at +Z
      card.rotateX(-Math.PI / 2);
      card.translate(0, 0, len * 0.38);

      const pos = card.getAttribute('position');
      const uv = card.getAttribute('uv');
      const colors = new Float32Array(pos.count * 3);

      for (let v = 0; v < pos.count; v++) {
        // t = 0 at trunk attachment (v=1), t = 1 at outer needle tip (v=0)
        const t = clamp(1.0 - uv.getY(v), 0, 1);
        const yArch = -droop * t * t;
        pos.setY(v, pos.getY(v) + yArch);

        // Subtle inner-to-outer sunlit lift (shaded near trunk, warmer at tips)
        const ao = clamp(w.baseAO * (0.74 + 0.30 * t), 0.52, 1.0);
        colors[v * 3] = ao;
        colors[v * 3 + 1] = clamp(ao * 1.02, 0.52, 1.0);
        colors[v * 3 + 2] = ao * 0.96;
      }

      card.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      card.rotateX(pitch);
      card.rotateZ(roll);
      card.rotateY(yaw);
      card.translate(
        randRange(boughRand, -0.07, 0.07),
        w.yBase + randRange(boughRand, -0.24, 0.24),
        randRange(boughRand, -0.07, 0.07)
      );

      // Blend normals outward/upward like a unified conifer crown for smooth wrap lighting
      card.computeVertexNormals();
      const norm = card.getAttribute('normal');
      for (let v = 0; v < pos.count; v++) {
        radialUp.set(pos.getX(v), Math.max(0.25, (pos.getY(v) - 1.5) * 0.45), pos.getZ(v)).normalize();
        tmpNorm.fromBufferAttribute(norm, v).lerp(radialUp, 0.72).normalize();
        norm.setXYZ(v, tmpNorm.x, tmpNorm.y, tmpNorm.z);
      }

      parts.push(card);
    }
  }

  // v53.2: Dense, softly tapered evergreen crown tuft (4 crossed planes + apical crown tuft collar)
  // Full height reaches ~10.25m (rugged) / ~10.40m (slender), keeping trunk (8.4m) buried at ~81-82%.
  const spireH = isRugged ? 2.75 : 2.90;
  const spireW = isRugged ? 1.56 : 1.48;
  const spireBaseY = 7.50;
  const tipBendX = isRugged ? 0.06 : -0.04;
  const tipBendZ = isRugged ? -0.05 : 0.03;
  const spirePlanes = 4;
  for (let s = 0; s < spirePlanes; s++) {
    const spire = new THREE.PlaneGeometry(spireW, spireH, 1, 3);
    // Flip 180 deg around Z so v=1 (stem base) is at bottom and v=0 (needle tip) is at top
    spire.rotateZ(Math.PI);
    const pos = spire.getAttribute('position');
    const uv = spire.getAttribute('uv');
    const colors = new Float32Array(pos.count * 3);

    for (let v = 0; v < pos.count; v++) {
      const t = clamp(1.0 - uv.getY(v), 0, 1); // 0 bottom, 1 apex
      // Keep enough width (0.14 min) so alpha-tested needles stay lush at the tip instead of eroding to a black spike
      const taper = 0.14 + 0.86 * Math.pow(1.0 - t, 1.05);
      pos.setX(v, pos.getX(v) * taper);
      const ao = clamp(0.84 + 0.16 * t, 0.82, 1.0);
      colors[v * 3] = ao;
      colors[v * 3 + 1] = clamp(ao * 1.03, 0.82, 1.0);
      colors[v * 3 + 2] = ao * 0.96;
    }

    spire.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    spire.translate(0, spireH * 0.5, 0);
    spire.rotateY(s * (Math.PI / spirePlanes) + (isRugged ? 0.36 : 0.14));
    // Gentle organic tip curve
    const sPos = spire.getAttribute('position');
    for (let v = 0; v < sPos.count; v++) {
      const ht = clamp(sPos.getY(v) / spireH, 0, 1);
      sPos.setX(v, sPos.getX(v) + tipBendX * ht * ht);
      sPos.setZ(v, sPos.getZ(v) + tipBendZ * ht * ht);
    }
    spire.translate(0, spireBaseY, 0);
    spire.computeVertexNormals();

    const norm = spire.getAttribute('normal');
    for (let v = 0; v < sPos.count; v++) {
      radialUp.set(sPos.getX(v), 1.6, sPos.getZ(v)).normalize();
      tmpNorm.fromBufferAttribute(norm, v).lerp(radialUp, 0.68).normalize();
      norm.setXYZ(v, tmpNorm.x, tmpNorm.y, tmpNorm.z);
    }

    parts.push(spire);
  }

  // Extra dense apical crown tuft collar wrapping the trunk top (y = 8.35..9.60)
  const tuftLayers = [
    { y: 8.35, count: 4, len: 1.05, width: 1.06, pitch: 0.42 },
    { y: 9.05, count: 4, len: 0.72, width: 0.82, pitch: 0.30 },
    { y: 9.60, count: 3, len: 0.48, width: 0.62, pitch: 0.18 },
  ];
  for (let tl = 0; tl < tuftLayers.length; tl++) {
    const layer = tuftLayers[tl];
    const phase = tl * 1.15 + (isRugged ? 0.4 : -0.2);
    for (let i = 0; i < layer.count; i++) {
      const card = new THREE.PlaneGeometry(layer.width, layer.len, 1, 2);
      card.rotateX(-Math.PI / 2);
      card.translate(0, 0, layer.len * 0.30);
      const pos = card.getAttribute('position');
      const uv = card.getAttribute('uv');
      const colors = new Float32Array(pos.count * 3);
      for (let v = 0; v < pos.count; v++) {
        const t = clamp(1.0 - uv.getY(v), 0, 1);
        pos.setY(v, pos.getY(v) - 0.08 * t * t);
        const ao = clamp(0.88 + 0.12 * t, 0.86, 1.0);
        colors[v * 3] = ao;
        colors[v * 3 + 1] = clamp(ao * 1.02, 0.86, 1.0);
        colors[v * 3 + 2] = ao * 0.96;
      }
      card.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      card.rotateX(-layer.pitch);
      card.rotateZ(randRange(boughRand, -0.18, 0.18));
      card.rotateY(phase + (i / layer.count) * Math.PI * 2 + randRange(boughRand, -0.28, 0.28));
      card.translate(0, layer.y, 0);
      card.computeVertexNormals();
      const norm = card.getAttribute('normal');
      for (let v = 0; v < pos.count; v++) {
        radialUp.set(pos.getX(v), 1.4, pos.getZ(v)).normalize();
        tmpNorm.fromBufferAttribute(norm, v).lerp(radialUp, 0.70).normalize();
        norm.setXYZ(v, tmpNorm.x, tmpNorm.y, tmpNorm.z);
      }
      parts.push(card);
    }
  }

  return mergeGeometries(THREE, parts);
}

function buildGrassFernClusterGeometry(THREE) {
  // v53.2: Organic asymmetric splayed rosette: 6 varied frond cards with per-frond width/height,
  // roll twist, uneven splay (26°-54°), and deeper root tuck so tufts never read as flat X-cards.
  const fernRand = createSeededRandom(3191);
  const parts = [];
  const baseW = 1.08;
  const baseH = 0.66;
  const splayAnglesDeg = [28, 49, 35, 54, 31, 44];
  const cardCount = splayAnglesDeg.length;

  for (let i = 0; i < cardCount; i++) {
    const planeW = baseW * randRange(fernRand, 0.84, 1.16);
    const planeH = baseH * randRange(fernRand, 0.74, 1.14);
    const archScale = randRange(fernRand, 0.16, 0.28);
    const cupScale = randRange(fernRand, 0.03, 0.08);
    const sideSkew = randRange(fernRand, -0.05, 0.05);
    const p = new THREE.PlaneGeometry(planeW, planeH, 2, 3);
    const pos = p.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const frondTint = 0.92 + ((i * 7) % 5) * 0.028;

    for (let v = 0; v < pos.count; v++) {
      const yNorm = clamp((pos.getY(v) + planeH * 0.5) / planeH, 0, 1); // 0 bottom, 1 top
      const xNorm = pos.getX(v) / (planeW * 0.5);

      // Tuck wide base corners inward so slopes don't expose flat card edges
      const baseTaper = 0.74 + 0.26 * clamp(yNorm / 0.55, 0, 1);
      pos.setX(v, pos.getX(v) * baseTaper + sideSkew * yNorm * yNorm);

      // Deeper soil-line vertex tuck (0.06..0.11m); gently curl outer upper tips downward
      const baseDip = (1.0 - clamp(yNorm / 0.40, 0, 1)) * (0.065 + Math.abs(xNorm) * 0.04);
      const tipDroop = Math.max(0, yNorm - 0.52) * Math.max(0, yNorm - 0.52) * 0.26;
      pos.setY(v, pos.getY(v) - baseDip - tipDroop);

      // Asymmetric outward arch & slight blade cupping
      const arch = yNorm * yNorm * archScale + Math.abs(xNorm) * yNorm * cupScale;
      pos.setZ(v, arch);

      // Deepened root-base AO (bottom 28% darkened to 0.40-0.54) -> sunlit alpine olive tips
      const rootMask = clamp(yNorm / 0.28, 0, 1);
      const aoBase = 0.40 + 0.14 * rootMask;
      const ao = aoBase + (1.0 - aoBase) * Math.pow(yNorm, 0.78);
      const warmTip = yNorm * 0.05;
      colors[v * 3] = clamp((ao + warmTip * 0.5) * frondTint, 0.36, 1.0);
      colors[v * 3 + 1] = clamp((ao + warmTip) * frondTint, 0.38, 1.0);
      colors[v * 3 + 2] = clamp((ao - warmTip * 0.35) * frondTint, 0.34, 0.96);
    }

    p.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Pivot bottom edge slightly below ground (y = 0)
    p.translate(0, planeH * 0.5 - 0.02, 0);
    // Asymmetric splay & subtle roll twist to break planar symmetry
    p.rotateX(((splayAnglesDeg[i] + randRange(fernRand, -4, 5)) * Math.PI) / 180);
    p.rotateZ(randRange(fernRand, -0.18, 0.18));
    // Slight varied radial offset from center
    p.translate(randRange(fernRand, -0.04, 0.04), 0, randRange(fernRand, 0.02, 0.08));
    p.rotateY((i * Math.PI * 2) / cardCount + randRange(fernRand, -0.34, 0.34));
    p.computeVertexNormals();
    parts.push(p);
  }

  return mergeGeometries(THREE, parts);
}

function buildHeatherBushGeometry(THREE) {
  // Multi-lobe ragged clustered mountain shrub (4 overlapping organic tufts).
  // Built from splayed, arched alpha-tested foliage spray cards with core vertex-color
  // AO darkening — completely eliminates smooth polka-dot sphere silhouettes.
  const rand = createSeededRandom(6121);
  const tufts = [
    { x: 0.00, y: -0.02, z: 0.00, scale: 1.06, cardCount: 5 },
    { x: 0.38, y: -0.06, z: 0.20, scale: 0.80, cardCount: 4 },
    { x: -0.36, y: -0.06, z: -0.16, scale: 0.84, cardCount: 4 },
    { x: 0.07, y: -0.07, z: -0.34, scale: 0.76, cardCount: 4 },
  ];

  const parts = [];
  for (let t = 0; t < tufts.length; t++) {
    const tuft = tufts[t];
    for (let c = 0; c < tuft.cardCount; c++) {
      const w = randRange(rand, 0.86, 1.12) * tuft.scale;
      const h = randRange(rand, 0.62, 0.84) * tuft.scale;
      const card = new THREE.PlaneGeometry(w, h, 2, 2);
      const pos = card.getAttribute('position');
      const sprayTint = randRange(rand, 0.93, 1.05);

      // Base orientation of this foliage spray inside the tuft
      const splayDeg = randRange(rand, 22, 46);
      const yaw = (c * Math.PI * 2) / tuft.cardCount + randRange(rand, -0.35, 0.35);

      for (let v = 0; v < pos.count; v++) {
        const yNorm = clamp((pos.getY(v) + h * 0.5) / h, 0, 1);
        const xNorm = pos.getX(v) / (w * 0.5);
        // Tuck base skirt inward & downward so outer bush edges hug slopes
        const baseTaper = 0.80 + 0.20 * clamp(yNorm / 0.50, 0, 1);
        pos.setX(v, pos.getX(v) * baseTaper);
        const baseDip = (1.0 - clamp(yNorm / 0.35, 0, 1)) * (0.045 + Math.abs(xNorm) * 0.035);
        const tipDroop = Math.max(0, yNorm - 0.60) * 0.08 * Math.abs(xNorm);
        pos.setY(v, pos.getY(v) - baseDip - tipDroop);
        // Subtle organic cup/arch so cards catch light across curved leaves
        const arch = yNorm * yNorm * 0.16 - xNorm * xNorm * 0.09;
        pos.setZ(v, arch);
      }

      card.translate(0, h * 0.5, 0);
      card.rotateX((splayDeg * Math.PI) / 180);
      card.translate(0, 0, 0.04 * tuft.scale);
      card.rotateY(yaw);
      card.translate(tuft.x, tuft.y, tuft.z);

      // Root-first core-to-tip vertex-color AO: bottom 25% darkened to 0.42-0.54
      const worldPos = card.getAttribute('position');
      const colors = new Float32Array(worldPos.count * 3);
      for (let v = 0; v < worldPos.count; v++) {
        const vx = worldPos.getX(v);
        const vy = worldPos.getY(v);
        const vz = worldPos.getZ(v);
        const distFromCore = Math.hypot(vx, vy * 1.1, vz);
        const heightNorm = clamp((vy + 0.06) / 0.86, 0, 1);
        const radialNorm = clamp(distFromCore / 1.05, 0, 1);
        const rootMask = clamp(heightNorm / 0.25, 0, 1);
        const aoBase = 0.42 + 0.12 * rootMask;
        // Only apply radial sunlit lift above the soil base so low outer corners stay anchored
        const radialLift = radialNorm * clamp((heightNorm - 0.22) / 0.55, 0, 1) * 0.14;
        const ao = clamp(aoBase + (0.48 * Math.pow(heightNorm, 0.80)) + radialLift, 0.42, 1.0);
        const crownWarm = heightNorm * 0.04;
        colors[v * 3] = clamp((ao + crownWarm * 0.4) * sprayTint, 0.38, 1.0);
        colors[v * 3 + 1] = clamp((ao + crownWarm * 0.8) * sprayTint, 0.40, 1.0);
        colors[v * 3 + 2] = clamp((ao - crownWarm * 0.25) * sprayTint, 0.36, 0.96);
      }

      card.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      card.computeVertexNormals();
      parts.push(card);
    }
  }

  return mergeGeometries(THREE, parts);
}

function buildGraniteStoneGeometry(THREE) {
  // Smooth organic alpine granite boulder: detail-2 icosahedron with shared-vertex displacement,
  // welded indexed topology (no toNonIndexed()), and smooth averaged normals across UV seams.
  const baseGeo = new THREE.IcosahedronGeometry(0.39, 2);
  const pos = baseGeo.getAttribute('position');
  const uv = baseGeo.getAttribute('uv');

  // Cleavage planes that gently shape organic alpine boulder profiles
  const planes = [
    { nx: 0.78, ny: 0.42, nz: -0.46, d: 0.27 },
    { nx: -0.64, ny: 0.54, nz: 0.55, d: 0.29 },
    { nx: 0.16, ny: 0.90, nz: 0.40, d: 0.23 },
    { nx: -0.48, ny: 0.28, nz: -0.83, d: 0.28 },
    { nx: 0.42, ny: -0.18, nz: 0.89, d: 0.26 },
  ];

  // Weld vertices into an indexed buffer keyed by (pos, uv) so UVs stay clean while
  // adjacent triangles share vertices and produce smooth interpolated normals.
  const vertMap = new Map();
  const outPositions = [];
  const outUvs = [];
  const indices = [];

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Deterministic smooth displacement (identical for coincident vertex positions)
    const n1 = Math.sin(x * 9.7 + z * 7.3 + y * 3.1) * 0.13;
    const n2 = Math.cos(y * 10.4 - x * 6.8 + z * 5.2) * 0.09;
    const scale = 1.0 + n1 + n2;
    x *= scale * 1.24;
    y *= scale * 0.76;
    z *= scale * 0.94;

    // Gentle granite cleavage flattening
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const push = (dot - pl.d) * 0.82;
        x -= pl.nx * push;
        y -= pl.ny * push;
        z -= pl.nz * push;
      }
    }

    // Flatten embedded underside solidly so boulders sit firmly on embankments
    if (y < -0.12) y = -0.12 + (y + 0.12) * 0.28;
    const vy = y + 0.08;

    const u = uv ? uv.getX(i) : 0;
    const v = uv ? uv.getY(i) : 0;
    const key = `${Math.round(x * 1e4)},${Math.round(vy * 1e4)},${Math.round(z * 1e4)},${Math.round(u * 1e4)},${Math.round(v * 1e4)}`;

    let idx = vertMap.get(key);
    if (idx === undefined) {
      idx = outPositions.length / 3;
      vertMap.set(key, idx);
      outPositions.push(x, vy, z);
      if (uv) outUvs.push(u, v);
    }
    indices.push(idx);
  }

  baseGeo.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
  if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(outUvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Average normals across coincident 3D positions so UV-seam edges shade seamlessly too
  const gPos = geo.getAttribute('position');
  const gNorm = geo.getAttribute('normal');
  const normAccum = new Map();
  for (let i = 0; i < gPos.count; i++) {
    const pKey = `${Math.round(gPos.getX(i) * 1e4)},${Math.round(gPos.getY(i) * 1e4)},${Math.round(gPos.getZ(i) * 1e4)}`;
    let acc = normAccum.get(pKey);
    if (!acc) {
      acc = [0, 0, 0];
      normAccum.set(pKey, acc);
    }
    acc[0] += gNorm.getX(i);
    acc[1] += gNorm.getY(i);
    acc[2] += gNorm.getZ(i);
  }
  for (let i = 0; i < gPos.count; i++) {
    const pKey = `${Math.round(gPos.getX(i) * 1e4)},${Math.round(gPos.getY(i) * 1e4)},${Math.round(gPos.getZ(i) * 1e4)}`;
    const acc = normAccum.get(pKey);
    const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
    gNorm.setXYZ(i, acc[0] / len, acc[1] / len, acc[2] / len);
  }
  gNorm.needsUpdate = true;

  geo.computeBoundingSphere();
  return geo;
}

function buildPebbleShardGeometry(THREE) {
  // Low-profile angular alpine trailside pebble / gravel shard (ultra-low poly)
  const geo = new THREE.OctahedronGeometry(0.11, 0);
  const pos = geo.getAttribute('position');

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const squash = y < 0 ? 0.34 : 0.48;
    const asym = 1.0 + Math.sin(x * 19.0 + z * 13.0) * 0.22;
    pos.setXYZ(i, x * 1.28 * asym, y * squash + 0.045, z * 0.88 * asym);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildMossyRockGeometry(THREE) {
  // Chiseled angular alpine granite rock with vertex-color moss cap on upward-facing ledges
  const baseGeo = new THREE.IcosahedronGeometry(0.31, 1);
  const pos = baseGeo.getAttribute('position');

  const planes = [
    { nx: -0.72, ny: 0.48, nz: -0.50, d: 0.22 },
    { nx: 0.66, ny: 0.50, nz: 0.56, d: 0.24 },
    { nx: -0.12, ny: 0.92, nz: -0.37, d: 0.19 },
    { nx: 0.46, ny: 0.22, nz: -0.86, d: 0.23 },
  ];

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const n1 = Math.sin(x * 10.2 - z * 7.9 + y * 4.1) * 0.14;
    const n2 = Math.cos(y * 11.4 + x * 6.5 - z * 3.8) * 0.10;
    const s = 1.0 + n1 + n2;
    x *= s * 1.26;
    y *= s * 0.72;
    z *= s * 0.92;

    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = x * pl.nx + y * pl.ny + z * pl.nz;
      if (dot > pl.d) {
        const push = (dot - pl.d) * 0.80;
        x -= pl.nx * push;
        y -= pl.ny * push;
        z -= pl.nz * push;
      }
    }

    if (y < -0.10) y = -0.10 + (y + 0.10) * 0.25;
    pos.setXYZ(i, x, y + 0.05, z);
  }

  const geo = baseGeo.index ? baseGeo.toNonIndexed() : baseGeo;
  if (geo !== baseGeo) baseGeo.dispose();
  geo.computeVertexNormals();

  // Compute vertex-color moss cap using crisp upward facet normals + height
  const gPos = geo.getAttribute('position');
  const gNorm = geo.getAttribute('normal');
  const colors = new Float32Array(gPos.count * 3);
  for (let i = 0; i < gPos.count; i++) {
    const py = gPos.getY(i);
    const ny = gNorm.getY(i);
    const slopeMoss = clamp((ny - 0.36) * 2.1, 0, 1);
    const heightMoss = clamp((py - 0.06) * 3.4, 0, 1);
    const mossMix = clamp(slopeMoss * heightMoss, 0, 1);
    // Warm sunlit grey-brown granite on flanks, subtle olive-moss cap on flat upper facets
    colors[i * 3] = 0.74 - mossMix * 0.12;
    colors[i * 3 + 1] = 0.73 + mossMix * 0.08;
    colors[i * 3 + 2] = 0.70 - mossMix * 0.22;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

function buildRootStripGeometry(THREE) {
  // Low weathered exposed root strip curving gently across the dirt-to-bank shoulder
  const segs = 6;
  const geo = new THREE.CylinderGeometry(0.022, 0.038, 1.05, 5, segs, false);
  geo.rotateZ(Math.PI / 2); // Lay horizontally along X axis

  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // -0.525 .. +0.525
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const t = clamp((x + 0.525) / 1.05, 0, 1);
    // Subtle serpentine bend & gentle downward arch so both ends bury cleanly in soil
    const curveZ = Math.sin(t * Math.PI * 1.8) * 0.075;
    const archY = Math.sin(t * Math.PI) * 0.038 - 0.012;
    const flattenY = y * 0.62;
    pos.setXYZ(i, x, flattenY + archY, z + curveZ);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildFallenBranchGeometry(THREE) {
  // Fallen pine branch with one forked twig (merged, low poly)
  const main = new THREE.CylinderGeometry(0.012, 0.026, 1.15, 5, 4, false);
  main.rotateZ(Math.PI / 2);
  const mPos = main.getAttribute('position');
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const t = clamp((x + 0.575) / 1.15, 0, 1);
    const edgeDrop = Math.pow(Math.abs(t - 0.5) * 2, 2) * 0.022;
    mPos.setZ(i, mPos.getZ(i) + Math.sin(t * Math.PI) * 0.05);
    mPos.setY(i, mPos.getY(i) * 0.78 + 0.008 - edgeDrop);
  }
  main.computeVertexNormals();

  const fork = new THREE.CylinderGeometry(0.007, 0.014, 0.42, 4, 1, false);
  fork.rotateZ(Math.PI / 2);
  fork.rotateY(0.58);
  fork.translate(0.18, 0.010, 0.12);
  fork.computeVertexNormals();

  return mergeGeometries(THREE, [main, fork]);
}

function buildShoulderGrassTuftGeometry(THREE) {
  // Compact low-profile splayed alpine grass/fern tuft built to hug the dirt-to-grass lip.
  // 4 arched frond cards leaning gently outward so shoulders break up without obscuring sightlines.
  const parts = [];
  const planeW = 0.62;
  const planeH = 0.36;
  const splayAnglesDeg = [26, 42, 30, 44];
  const cardCount = splayAnglesDeg.length;

  for (let i = 0; i < cardCount; i++) {
    const p = new THREE.PlaneGeometry(planeW, planeH, 2, 2);
    const pos = p.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);

    const tuftTint = 0.94 + ((i * 3) % 4) * 0.03;
    for (let v = 0; v < pos.count; v++) {
      const yNorm = clamp((pos.getY(v) + planeH * 0.5) / planeH, 0, 1);
      const xNorm = pos.getX(v) / (planeW * 0.5);
      // Tuck base skirt inward & downward to anchor into shoulder soil
      const baseTaper = 0.80 + 0.20 * clamp(yNorm / 0.50, 0, 1);
      pos.setX(v, pos.getX(v) * baseTaper);
      const baseDip = (1.0 - clamp(yNorm / 0.35, 0, 1)) * (0.04 + Math.abs(xNorm) * 0.02);
      const tipDroop = Math.max(0, yNorm - 0.65) * 0.06;
      pos.setY(v, pos.getY(v) - baseDip - tipDroop);
      // Graceful outward curl toward the dirt shoulder
      const arch = yNorm * yNorm * 0.12 + Math.abs(xNorm) * yNorm * 0.035;
      pos.setZ(v, arch);

      // Deepened root-to-tip vertex-color AO (0.42-0.54 bottom 25% -> sunlit olive tips)
      const rootMask = clamp(yNorm / 0.25, 0, 1);
      const aoBase = 0.42 + 0.12 * rootMask;
      const ao = aoBase + (1.0 - aoBase) * Math.pow(yNorm, 0.78);
      const warmTip = yNorm * 0.04;
      colors[v * 3] = clamp((ao + warmTip * 0.5) * tuftTint, 0.38, 1.0);
      colors[v * 3 + 1] = clamp((ao + warmTip) * tuftTint, 0.40, 1.0);
      colors[v * 3 + 2] = clamp((ao - warmTip * 0.35) * tuftTint, 0.36, 0.96);
    }

    p.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    p.translate(0, planeH * 0.5, 0);
    p.rotateX((splayAnglesDeg[i] * Math.PI) / 180);
    p.translate(0, 0, 0.02);
    p.rotateY((i * Math.PI * 2) / cardCount + ((i % 2) * 0.22 - 0.11));
    p.computeVertexNormals();
    parts.push(p);
  }

  return mergeGeometries(THREE, parts);
}

function buildLooseStoneGeometry(THREE) {
  // Small angular loose alpine shoulder stone (low-poly, flattened underside for slope seating)
  const geo = new THREE.DodecahedronGeometry(0.14, 0);
  const pos = geo.getAttribute('position');

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const asym = 1.0 + Math.sin(x * 16.5 - z * 11.2 + y * 5.3) * 0.18;
    x *= 1.22 * asym;
    y *= y < 0 ? 0.46 : 0.68;
    z *= 0.94 * asym;
    pos.setXYZ(i, x, y + 0.048, z);
  }

  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function buildSmallTwigGeometry(THREE) {
  // Slender fallen woody twig with a tiny angled side shoot (ultra-low poly)
  const main = new THREE.CylinderGeometry(0.006, 0.013, 0.54, 4, 3, false);
  main.rotateZ(Math.PI / 2);
  const mPos = main.getAttribute('position');
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const t = clamp((x + 0.27) / 0.54, 0, 1);
    const edgeDrop = Math.pow(Math.abs(t - 0.5) * 2, 2) * 0.012;
    mPos.setZ(i, mPos.getZ(i) + Math.sin(t * Math.PI * 1.4) * 0.028);
    mPos.setY(i, mPos.getY(i) * 0.85 + 0.006 - edgeDrop);
  }
  main.computeVertexNormals();

  const shoot = new THREE.CylinderGeometry(0.003, 0.007, 0.19, 3, 1, false);
  shoot.rotateZ(Math.PI / 2);
  shoot.rotateY(0.68);
  shoot.translate(0.09, 0.008, 0.055);
  shoot.computeVertexNormals();

  return mergeGeometries(THREE, [main, shoot]);
}

function buildPineConeGeometry(THREE) {
  // Low-poly fallen conifer cone composed of 3 overlapping open-scale whorls laid horizontally
  const parts = [];
  const whorls = [
    { offsetX: -0.026, rTop: 0.028, rBot: 0.018, h: 0.036, shadeTop: 0.96, shadeBot: 0.52 },
    { offsetX: 0.002, rTop: 0.032, rBot: 0.024, h: 0.038, shadeTop: 1.00, shadeBot: 0.48 },
    { offsetX: 0.030, rTop: 0.020, rBot: 0.026, h: 0.034, shadeTop: 0.88, shadeBot: 0.45 },
  ];

  for (let w = 0; w < whorls.length; w++) {
    const wh = whorls[w];
    const cone = new THREE.CylinderGeometry(wh.rTop, wh.rBot, wh.h, 6, 1, false);
    const pos = cone.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);

    for (let v = 0; v < pos.count; v++) {
      const py = pos.getY(v);
      const isTop = py > 0;
      const shade = isTop ? wh.shadeTop : wh.shadeBot;
      // Warm weathered russet-umber scale tips over dark inner crevices
      colors[v * 3] = shade * 0.62;
      colors[v * 3 + 1] = shade * 0.42;
      colors[v * 3 + 2] = shade * 0.28;
    }

    cone.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Lay sideways along local X axis so cone rests naturally on the slope
    cone.rotateZ(-Math.PI / 2);
    cone.translate(wh.offsetX, 0.022, 0);
    cone.computeVertexNormals();
    parts.push(cone);
  }

  return mergeGeometries(THREE, parts);
}

function buildEmbeddedCobbleClusterGeometry(THREE) {
  // Cluster of 3 angular half-buried track-margin cobbles/gravel chips merged into 1 low-poly mesh.
  // Vertical profile is centered so ~65% of stone height sits below y=0 (soil line),
  // protruding only ~0.025..0.042m above the dirt at scale 1.0.
  const specs = [
    { ox: 0.0, oz: 0.0, r: 0.082, sx: 1.38, sy: 0.78, sz: 1.06, rotY: 0.35, sinkFrac: 0.56, shade: 1.02 },
    { ox: 0.112, oz: 0.048, r: 0.056, sx: 1.26, sy: 0.72, sz: 1.08, rotY: 1.62, sinkFrac: 0.59, shade: 0.95 },
    { ox: -0.092, oz: -0.054, r: 0.046, sx: 1.30, sy: 0.68, sz: 0.92, rotY: 2.74, sinkFrac: 0.62, shade: 0.90 },
    { ox: -0.028, oz: 0.088, r: 0.036, sx: 1.22, sy: 0.62, sz: 0.96, rotY: 4.18, sinkFrac: 0.64, shade: 0.88 },
  ];

  const parts = [];
  for (let s = 0; s < specs.length; s++) {
    const sp = specs[s];
    const base = new THREE.DodecahedronGeometry(sp.r, 0);
    const geo = base.index ? base.toNonIndexed() : base;
    if (geo !== base) base.dispose();

    const pos = geo.getAttribute('position');
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const asym = 1.0 + Math.sin(x * 29.0 + z * 23.0 + s * 2.1) * 0.16;
      x *= sp.sx * asym;
      y *= sp.sy * (y < 0 ? 0.85 : 1.0);
      z *= sp.sz * asym;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      pos.setXYZ(i, x, y, z);
    }

    // Shift vertically so ~65-70% of height sits buried below y=0
    const height = Math.max(1e-4, maxY - minY);
    const shiftY = -minY - height * sp.sinkFrac;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, pos.getY(i) + shiftY);
    }

    geo.rotateY(sp.rotY);
    geo.translate(sp.ox, 0, sp.oz);
    geo.computeVertexNormals();

    const gNorm = geo.getAttribute('normal');
    const gPos = geo.getAttribute('position');
    const colors = new Float32Array(gPos.count * 3);
    for (let i = 0; i < gPos.count; i++) {
      const py = gPos.getY(i);
      const ny = gNorm.getY(i);
      const dirtRim = clamp(1.0 - (py + 0.012) / 0.034, 0, 1);
      const topLift = clamp(ny, 0, 1) * 0.16;
      const baseLum = (sp.shade + topLift) * (1.0 - dirtRim * 0.22);
      colors[i * 3] = clamp(baseLum * 1.00, 0, 1);
      colors[i * 3 + 1] = clamp(baseLum * 0.99, 0, 1);
      colors[i * 3 + 2] = clamp(baseLum * 0.96, 0, 1);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(geo);
  }

  return mergeGeometries(THREE, parts);
}

function buildTimberWaterBarGeometry(THREE) {
  // Hand-built alpine bike-park timber drainage plank / half-buried log running along local X.
  // Built at real-world width (3.4m) so subtle X scaling preserves round iron end stakes.
  // Total thickness ~0.105m with ~0.042m max protrusion above y=0 (soil line).
  const width = 3.4;
  const height = 0.105;
  const depth = 0.135;
  const protrusion = 0.042;
  const parts = [];

  const plankBase = new THREE.BoxGeometry(width, height, depth, 8, 1, 2);
  const plank = plankBase.index ? plankBase.toNonIndexed() : plankBase;
  if (plank !== plankBase) plankBase.dispose();
  const pPos = plank.getAttribute('position');
  const pCol = new Float32Array(pPos.count * 3);
  const centerY = protrusion - height * 0.5;

  for (let i = 0; i < pPos.count; i++) {
    let x = pPos.getX(i);
    let y = pPos.getY(i);
    let z = pPos.getZ(i);
    const t = clamp((x + width * 0.5) / width, 0, 1);
    const endTaper = 1.0 - Math.pow(Math.max(0, Math.abs(t - 0.5) * 2 - 0.72) / 0.28, 2) * 0.28;
    // Slight bevel & organic hand-hewn wobble along the exposed upper edge
    const isTop = y > 0;
    if (isTop) {
      z *= 0.84;
      y += Math.sin(x * 3.1 + z * 11.0) * 0.0035;
    }
    const worldY = y * endTaper + centerY;
    pPos.setXYZ(i, x, worldY, z);

    // Weathered grey-brown larch/cedar timber with darker damp soil-line base
    const soilAO = isTop ? 0.96 : 0.48;
    const grain = 0.90 + 0.16 * Math.sin(x * 4.7 + 0.8);
    const lum = soilAO * grain;
    pCol[i * 3] = clamp(0.68 * lum, 0, 1);
    pCol[i * 3 + 1] = clamp(0.56 * lum, 0, 1);
    pCol[i * 3 + 2] = clamp(0.43 * lum, 0, 1);
  }
  plank.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  plank.computeVertexNormals();
  parts.push(plank);

  // Dark forged iron stakes pinning both ends of the drainage plank into the dirt
  const stakeOffsets = [-width * 0.44, width * 0.44];
  for (let s = 0; s < stakeOffsets.length; s++) {
    const sx = stakeOffsets[s];
    const sz = s === 0 ? -0.022 : 0.022;
    const stakeBase = new THREE.CylinderGeometry(0.015, 0.017, 0.125, 6, 1, false);
    const stake = stakeBase.index ? stakeBase.toNonIndexed() : stakeBase;
    if (stake !== stakeBase) stakeBase.dispose();
    stake.translate(sx, protrusion - 0.052, sz);
    const sPos = stake.getAttribute('position');
    const sCol = new Float32Array(sPos.count * 3);
    for (let i = 0; i < sPos.count; i++) {
      // Dark weathered iron-oxide stake
      sCol[i * 3] = 0.16;
      sCol[i * 3 + 1] = 0.14;
      sCol[i * 3 + 2] = 0.13;
    }
    stake.setAttribute('color', new THREE.BufferAttribute(sCol, 3));
    stake.computeVertexNormals();
    parts.push(stake);

    // Flared hammered iron stake cap peeking cleanly at ~0.045m
    const capBase = new THREE.CylinderGeometry(0.024, 0.018, 0.012, 6, 1, false);
    const cap = capBase.index ? capBase.toNonIndexed() : capBase;
    if (cap !== capBase) capBase.dispose();
    cap.translate(sx, protrusion + 0.008, sz);
    const cPos = cap.getAttribute('position');
    const cCol = new Float32Array(cPos.count * 3);
    for (let i = 0; i < cPos.count; i++) {
      cCol[i * 3] = 0.22;
      cCol[i * 3 + 1] = 0.19;
      cCol[i * 3 + 2] = 0.17;
    }
    cap.setAttribute('color', new THREE.BufferAttribute(cCol, 3));
    cap.computeVertexNormals();
    parts.push(cap);
  }

  return mergeGeometries(THREE, parts);
}

function buildSurfaceRootletGeometry(THREE) {
  // v53.1: Fuller weathered trail-root geometry so roots read as rounded wood, not thin scratches.
  // Gentle arch (~0.028..0.044m) with buried ends (-0.018m) so both ends anchor cleanly into dirt.
  const mainLen = 1.02;
  const main = new THREE.CylinderGeometry(0.016, 0.032, mainLen, 6, 6, false);
  main.rotateZ(Math.PI / 2);

  const mPos = main.getAttribute('position');
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i); // -0.51 .. +0.51
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    const t = clamp((x + mainLen * 0.5) / mainLen, 0, 1);
    const curveZ = Math.sin(t * Math.PI * 2.1) * 0.062 + Math.cos(t * Math.PI * 3.4) * 0.018;
    const archY = Math.sin(t * Math.PI) * 0.044 - 0.018;
    const gnarl = 1.0 + Math.sin(t * Math.PI * 5.0) * 0.18;
    mPos.setXYZ(i, x, y * 0.72 * gnarl + archY, z * gnarl + curveZ);
  }
  main.computeVertexNormals();

  const fork = new THREE.CylinderGeometry(0.009, 0.018, 0.42, 5, 2, false);
  fork.rotateZ(Math.PI / 2);
  fork.rotateY(0.56);
  const fPos = fork.getAttribute('position');
  for (let i = 0; i < fPos.count; i++) {
    const fx = fPos.getX(i);
    const t = clamp((fx + 0.21) / 0.42, 0, 1);
    fPos.setY(i, fPos.getY(i) * 0.74 + Math.sin(t * Math.PI) * 0.028 - 0.015);
  }
  fork.translate(0.15, 0.0, 0.095);
  fork.computeVertexNormals();

  return mergeGeometries(THREE, [main, fork]);
}

// ---------------------------------------------------------------------------
// Track Bounds, Scenery Style & Arc-Length / Curvature-Aware Z Sampler
// ---------------------------------------------------------------------------
const LEGACY_Z_SPAN = 740; // -10 .. 730 baseline

function hashStringSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function wrapAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function resolveSceneryConfig(track, options = {}) {
  const manifest = track && track.manifest && typeof track.manifest === 'object'
    ? track.manifest
    : null;

  const rawStartZ = Number.isFinite(track && track.startZ)
    ? track.startZ
    : (Number.isFinite(manifest && manifest.startZ) ? manifest.startZ : 8);

  const rawFinishZ = Number.isFinite(track && track.finishZ)
    ? track.finishZ
    : (Number.isFinite(manifest && manifest.finishZ) ? manifest.finishZ : null);

  const rawCourseLength = [
    track && track.courseLength,
    manifest && manifest.courseLength,
    track && track.totalLength,
    manifest && manifest.totalLength,
    track && track.length,
    manifest && manifest.length,
  ].find((v) => Number.isFinite(v) && v > 0) ?? null;

  let defaultZMin = -10;
  let defaultZMax = 730;
  let courseLength = 720;

  if (rawFinishZ !== null) {
    const zLo = Math.min(rawStartZ, rawFinishZ);
    const zHi = Math.max(rawStartZ, rawFinishZ);
    defaultZMin = zLo - 18;
    defaultZMax = zHi + 30;
    courseLength = rawCourseLength !== null ? rawCourseLength : Math.max(200, zHi - zLo + 20);
  } else if (rawCourseLength !== null) {
    courseLength = rawCourseLength;
    defaultZMin = -10;
    defaultZMax = courseLength + 10;
  }

  const zMin = Number.isFinite(options.zMin) ? options.zMin : defaultZMin;
  const zMax = Number.isFinite(options.zMax) ? options.zMax : Math.max(zMin + 20, defaultZMax);
  const zSpan = Math.max(1, zMax - zMin);
  const lengthScale = clamp(zSpan / LEGACY_Z_SPAN, 0.4, 3.5);

  const explicitTerrainHalfWidth = [
    options.terrainHalfWidth,
    track && track.terrainHalfWidth,
    manifest && manifest.terrainHalfWidth,
  ].find((v) => Number.isFinite(v) && v > 10) ?? null;

  const terrainHalfWidth = explicitTerrainHalfWidth !== null
    ? explicitTerrainHalfWidth
    : clamp(46 + (lengthScale - 1) * 40, 44, 124);

  const styleSrc = options.sceneryStyle
    || (track && track.sceneryStyle)
    || (manifest && manifest.sceneryStyle)
    || {};

  const treeDensity = Number.isFinite(styleSrc.treeDensity)
    ? clamp(styleSrc.treeDensity, 0.25, 2.5)
    : 1.0;
  const boulderDensity = Number.isFinite(styleSrc.boulderDensity)
    ? clamp(styleSrc.boulderDensity, 0.25, 2.5)
    : 1.0;
  const undergrowthDensity = Number.isFinite(styleSrc.undergrowthDensity)
    ? clamp(styleSrc.undergrowthDensity, 0.25, 2.5)
    : 1.0;

  let seed = 20261231;
  if (Number.isFinite(options.seed)) {
    seed = options.seed;
  } else if (Number.isFinite(manifest && manifest.scenerySeed)) {
    seed = manifest.scenerySeed;
  } else if (manifest && typeof manifest.id === 'string' && manifest.id.length > 0 && manifest.id !== 'roseline-stage') {
    seed = (20261231 ^ hashStringSeed(manifest.id)) >>> 0;
  }

  return {
    startZ: rawStartZ,
    finishZ: rawFinishZ !== null ? rawFinishZ : zMax - 30,
    courseLength,
    zMin,
    zMax,
    zSpan,
    lengthScale,
    terrainHalfWidth,
    sceneryStyle: { treeDensity, boulderDensity, undergrowthDensity },
    seed,
  };
}

function buildCurvatureArcZSamp(track, zMin, zMax) {
  const span = Math.max(1, zMax - zMin);
  const steps = clamp(Math.round(span / 8), 80, 320);
  const cdf = new Float32Array(steps + 1);
  const dz = span / steps;

  let prev = safeGetTrackCenter(track, zMin);
  let totalWeight = 0;
  cdf[0] = 0;

  for (let i = 1; i <= steps; i++) {
    const z = zMin + i * dz;
    const cur = safeGetTrackCenter(track, z);
    const dx = cur.cx - prev.cx;
    const ds = Math.hypot(dx, dz);
    const dYaw = Math.abs(wrapAngleDelta(cur.yaw - prev.yaw));
    // Boost sampling slightly along curved switchbacks so hairpins frame naturally
    const curvBoost = 1 + clamp(dYaw * 2.2, 0, 0.85);
    totalWeight += Math.max(0.05, ds) * curvBoost;
    cdf[i] = totalWeight;
    prev = cur;
  }

  const invTotal = totalWeight > 0 ? 1 / totalWeight : 1;
  for (let i = 1; i <= steps; i++) {
    cdf[i] *= invTotal;
  }
  cdf[steps] = 1;

  return function sampleZ(rand) {
    const u = clamp(rand(), 0, 1);
    let lo = 0;
    let hi = steps;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.max(1, lo);
    const c0 = cdf[idx - 1];
    const c1 = cdf[idx];
    const frac = c1 > c0 ? (u - c0) / (c1 - c0) : 0;
    return zMin + (idx - 1 + frac) * dz;
  };
}

// ---------------------------------------------------------------------------
// Helper to Place Along Track Centerline at Lateral Offset
// Matches CourseTapeLayout DEFAULT_EDGE_OFFSET = 0.42m so tall foliage stays
// strictly clear of the pink/white tape & poles on every curve/widening.
// ---------------------------------------------------------------------------
const COURSE_TAPE_EDGE_OFFSET = 0.42;

function isClearOfNeighboringTrail(track, x, z, minClearance) {
  if (!track || typeof track.getClosestTrackPoint !== 'function') return true;
  const closest = track.getClosestTrackPoint(x, z);
  if (!closest || !Number.isFinite(closest.dist)) return true;
  const hw = Number.isFinite(closest.halfWidth) ? closest.halfWidth : 2.6;
  return closest.dist >= hw + COURSE_TAPE_EDGE_OFFSET + minClearance;
}

function sampleTrackSidePosition(track, rand, zMin, zMax, distMin, distMax, sampleZFn = null) {
  const z = sampleZFn ? sampleZFn(rand) : randRange(rand, zMin, zMax);
  const center = safeGetTrackCenter(track, z);
  const side = rand() < 0.5 ? -1 : 1;
  const dist = randRange(rand, distMin, distMax);

  // Perpendicular to track heading (yaw = 0 faces +Z)
  const cosY = Math.cos(center.yaw);
  const sinY = Math.sin(center.yaw);
  const x = center.cx + side * dist * cosY;
  const wz = z - side * dist * sinY;
  const y = safeGetTerrainHeight(track, x, wz, center.cy);

  return { x, y, z: wz, side, dist, center };
}

function sampleTrackSidePositionRelative(
  track,
  rand,
  zMin,
  zMax,
  offsetMin,
  offsetMax,
  strictMinFromTape = null,
  sampleZFn = null,
  maxCorridorX = null
) {
  const maxAttempts = strictMinFromTape !== null ? 4 : 1;
  const effectiveOffsetMin = Math.max(0.25, offsetMin);
  const effectiveOffsetMax = Math.max(effectiveOffsetMin, offsetMax);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const z = sampleZFn ? sampleZFn(rand) : randRange(rand, zMin, zMax);
    const center = safeGetTrackCenter(track, z);
    let side = rand() < 0.5 ? -1 : 1;
    const rawOffset = randRange(rand, effectiveOffsetMin, effectiveOffsetMax);
    const minDist = strictMinFromTape !== null
      ? center.halfWidth + COURSE_TAPE_EDGE_OFFSET + strictMinFromTape
      : center.halfWidth + 0.25;
    const dist = Math.max(minDist, center.halfWidth + rawOffset);

    const cosY = Math.cos(center.yaw);
    const sinY = Math.sin(center.yaw);
    let x = center.cx + side * dist * cosY;
    let wz = z - side * dist * sinY;

    // Flip side if placement would exceed terrain corridor boundary
    if (maxCorridorX !== null && Math.abs(x) > maxCorridorX) {
      const flippedX = center.cx - side * dist * cosY;
      const flippedZ = z + side * dist * sinY;
      if (Math.abs(flippedX) < Math.abs(x)) {
        side = -side;
        x = flippedX;
        wz = flippedZ;
      }
      x = clamp(x, -maxCorridorX, maxCorridorX);
    }

    // Verify neighboring trail clearance AFTER clamping to ±maxCorridorX
    if (strictMinFromTape !== null && !isClearOfNeighboringTrail(track, x, wz, strictMinFromTape * 0.72)) {
      continue;
    }

    const y = safeGetTerrainHeight(track, x, wz, center.cy);
    return { x, y, z: wz, side, dist, center };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Shadow Quality Helper
// ---------------------------------------------------------------------------
function normalizeShadowQuality(quality) {
  const q = typeof quality === 'string' ? quality.trim().toLowerCase() : '';
  if (q === 'low' || q === 'medium' || q === 'high' || q === 'ultra') return q;
  return 'high';
}

// ---------------------------------------------------------------------------
// Main Export
// ---------------------------------------------------------------------------
export function createTrailSceneryDressing(THREE, track, options = {}) {
  if (!THREE) {
    throw new Error('createTrailSceneryDressing requires THREE namespace as first argument.');
  }

  const cfg = resolveSceneryConfig(track, options);
  const { zMin, zMax, startZ, lengthScale, terrainHalfWidth, sceneryStyle, seed } = cfg;
  const rand = createSeededRandom(seed);
  const sampleZ = buildCurvatureArcZSamp(track, zMin, zMax);
  const maxCorridorX = Math.max(24, terrainHalfWidth - 6);

  // Sublinear scaling over 2km multi-track courses keeps forest lush (~2.2x density over ~2.6x length)
  // while protecting GPU vertex budgets with hard InstanceMesh caps.
  const treeScale = lengthScale > 1 ? Math.pow(lengthScale, 0.84) : lengthScale;
  const undergrowthScale = lengthScale > 1 ? Math.pow(lengthScale, 0.82) : lengthScale;
  const boulderScale = lengthScale > 1 ? Math.pow(lengthScale, 0.85) : lengthScale;
  const pebbleScale = lengthScale > 1 ? Math.pow(lengthScale, 0.80) : lengthScale;

  const treeCount = Number.isFinite(options.treeCount)
    ? Math.max(0, Math.floor(options.treeCount))
    : Math.min(1400, Math.round(420 * treeScale * sceneryStyle.treeDensity));
  const grassFernCount = Number.isFinite(options.grassFernCount)
    ? Math.max(0, Math.floor(options.grassFernCount))
    : Math.min(3000, Math.round(1100 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const bushCount = Number.isFinite(options.bushCount)
    ? Math.max(0, Math.floor(options.bushCount))
    : Math.min(750, Math.round(260 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const stoneCount = Number.isFinite(options.stoneCount)
    ? Math.max(0, Math.floor(options.stoneCount))
    : Math.min(1400, Math.round(320 * boulderScale * sceneryStyle.boulderDensity));
  const pebbleCount = Number.isFinite(options.pebbleCount)
    ? Math.max(0, Math.floor(options.pebbleCount))
    : Math.min(2800, Math.round(900 * pebbleScale * clamp(0.65 + sceneryStyle.boulderDensity * 0.35, 0.5, 1.8)));
  const mossyRockCount = Number.isFinite(options.mossyRockCount)
    ? Math.max(0, Math.floor(options.mossyRockCount))
    : Math.min(850, Math.round(190 * boulderScale * sceneryStyle.boulderDensity));
  const rootCount = Number.isFinite(options.rootCount)
    ? Math.max(0, Math.floor(options.rootCount))
    : Math.min(750, Math.round(220 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const branchCount = Number.isFinite(options.branchCount)
    ? Math.max(0, Math.floor(options.branchCount))
    : Math.min(600, Math.round(160 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const edgeTuftCount = Number.isFinite(options.edgeTuftCount)
    ? Math.max(0, Math.floor(options.edgeTuftCount))
    : Math.min(2400, Math.round(920 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const edgeStoneCount = Number.isFinite(options.edgeStoneCount)
    ? Math.max(0, Math.floor(options.edgeStoneCount))
    : Math.min(1200, Math.round(420 * pebbleScale * clamp(0.65 + sceneryStyle.boulderDensity * 0.35, 0.5, 1.8)));
  const twigCount = Number.isFinite(options.twigCount)
    ? Math.max(0, Math.floor(options.twigCount))
    : Math.min(1000, Math.round(320 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const pineConeCount = Number.isFinite(options.pineConeCount)
    ? Math.max(0, Math.floor(options.pineConeCount))
    : Math.min(900, Math.round(280 * undergrowthScale * sceneryStyle.undergrowthDensity));
  // Stage 3B pure-visual track surface micro-relief counts (strictly zero physics colliders)
  const surfaceCobbleCount = Number.isFinite(options.surfaceCobbleCount)
    ? Math.max(0, Math.floor(options.surfaceCobbleCount))
    : Math.min(2400, Math.round(960 * pebbleScale * clamp(0.70 + sceneryStyle.boulderDensity * 0.35, 0.5, 1.8)));
  const waterBarCount = Number.isFinite(options.waterBarCount)
    ? Math.max(0, Math.floor(options.waterBarCount))
    : Math.min(90, Math.round(28 * lengthScale));
  const surfaceRootletCount = Number.isFinite(options.surfaceRootletCount)
    ? Math.max(0, Math.floor(options.surfaceRootletCount))
    : Math.min(1400, Math.round(540 * undergrowthScale * sceneryStyle.undergrowthDensity));
  // Point 5 mid-slope embankment flora & weathered alpine stones (zero extra shader compiles, strictly visual)
  const midSlopeFloraCount = Number.isFinite(options.midSlopeFloraCount)
    ? Math.max(0, Math.floor(options.midSlopeFloraCount))
    : Math.min(3600, Math.round(1450 * undergrowthScale * sceneryStyle.undergrowthDensity));
  const midSlopeStoneCount = Number.isFinite(options.midSlopeStoneCount)
    ? Math.max(0, Math.floor(options.midSlopeStoneCount))
    : Math.min(1100, Math.round(380 * boulderScale * clamp(0.75 + sceneryStyle.boulderDensity * 0.35, 0.5, 1.8)));

  const castShadows = Boolean(options.castShadows ?? true);
  const receiveShadows = Boolean(options.receiveShadows ?? true);
  let currentShadowQuality = normalizeShadowQuality(options.shadowQuality ?? (castShadows ? 'high' : 'low'));

  const group = new THREE.Group();
  group.name = 'TrailSceneryDressing';

  const textures = [];
  const geometries = [];
  const materials = [];
  const meshes = [];
  const aoPlacements = [];
  const shadowGroups = {
    trunks: null,
    foliage: null,
    foliageB: null,
    ferns: null,
    edgeTufts: null,
    midSlopeFlora: null,
    bushes: null,
    ao: null,
    stones: null,
    midSlopeStones: null,
    pebbles: null,
    edgeStones: null,
    mossyRocks: null,
    roots: null,
    branches: null,
    twigs: null,
    pineCones: null,
    surfaceCobbles: null,
    waterBars: null,
    surfaceRootlets: null,
  };

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const terrainNormal = new THREE.Vector3(0, 1, 0);
  const alignQuat = new THREE.Quaternion();
  const tiltQuat = new THREE.Quaternion();

  // Z-chunking along the track extent for accurate per-chunk frustum culling.
  // Keeps every chunk strictly inside [8, 12] chunks with shared geo/mat (zero extra shader compiles).
  const chunkCount = clamp(
    Number.isFinite(options.chunkCount) ? Math.floor(options.chunkCount) : 10,
    8,
    12
  );
  const chunkZSpan = Math.max(1e-3, zMax - zMin);
  const chunkInvZSpan = chunkCount / chunkZSpan;
  const _chunkTmpMat = new THREE.Matrix4();
  const _chunkTmpCol = new THREE.Color();

  function computeChunkBounds(chunkMesh, geo, mats, count, pad = 0) {
    if (typeof chunkMesh.computeBoundingBox === 'function') {
      chunkMesh.computeBoundingBox();
    }
    if (typeof chunkMesh.computeBoundingSphere === 'function') {
      chunkMesh.computeBoundingSphere();
    }
    if (!chunkMesh.boundingBox || !chunkMesh.boundingSphere) {
      if (!geo.boundingBox && typeof geo.computeBoundingBox === 'function') geo.computeBoundingBox();
      if (!geo.boundingSphere && typeof geo.computeBoundingSphere === 'function') geo.computeBoundingSphere();
      const baseRadius = (geo.boundingSphere && Number.isFinite(geo.boundingSphere.radius))
        ? geo.boundingSphere.radius
        : 1;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < count; i++) {
        const o = i * 16;
        const sx = Math.hypot(mats[o], mats[o + 1], mats[o + 2]);
        const sy = Math.hypot(mats[o + 4], mats[o + 5], mats[o + 6]);
        const sz = Math.hypot(mats[o + 8], mats[o + 9], mats[o + 10]);
        const r = baseRadius * Math.max(sx, sy, sz);
        const px = mats[o + 12];
        const py = mats[o + 13];
        const pz = mats[o + 14];
        if (px - r < minX) minX = px - r;
        if (py - r < minY) minY = py - r;
        if (pz - r < minZ) minZ = pz - r;
        if (px + r > maxX) maxX = px + r;
        if (py + r > maxY) maxY = py + r;
        if (pz + r > maxZ) maxZ = pz + r;
      }
      if (count > 0 && typeof THREE.Box3 === 'function' && typeof THREE.Vector3 === 'function') {
        if (!chunkMesh.boundingBox) {
          chunkMesh.boundingBox = new THREE.Box3(
            new THREE.Vector3(minX, minY, minZ),
            new THREE.Vector3(maxX, maxY, maxZ)
          );
        }
        if (!chunkMesh.boundingSphere && typeof THREE.Sphere === 'function') {
          const cx = (minX + maxX) * 0.5;
          const cy = (minY + maxY) * 0.5;
          const cz = (minZ + maxZ) * 0.5;
          const rad = Math.hypot(maxX - cx, maxY - cy, maxZ - cz);
          chunkMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), rad);
        }
      }
    }
    if (pad > 0) {
      if (chunkMesh.boundingSphere) chunkMesh.boundingSphere.radius += pad;
      if (chunkMesh.boundingBox && typeof chunkMesh.boundingBox.expandByScalar === 'function') {
        chunkMesh.boundingBox.expandByScalar(pad);
      }
    }
  }

  function createChunkedInstancedLayer(
    geo,
    mat,
    {
      name,
      hasColor = true,
      castShadow = false,
      receiveShadow = true,
      renderOrder = 0,
      spherePad = 0,
    }
  ) {
    const bucketMatrices = Array.from({ length: chunkCount }, () => []);
    const bucketColors = hasColor ? Array.from({ length: chunkCount }, () => []) : null;

    function add(matrix, col = null) {
      const e = matrix.elements;
      const wz = e[14];
      const idx = clamp(Math.floor((wz - zMin) * chunkInvZSpan), 0, chunkCount - 1);
      const bm = bucketMatrices[idx];
      for (let k = 0; k < 16; k++) bm.push(e[k]);
      if (bucketColors) {
        const bc = bucketColors[idx];
        if (col) {
          bc.push(col.r, col.g, col.b);
        } else {
          bc.push(1, 1, 1);
        }
      }
    }

    function finalize() {
      const chunkMeshes = [];
      for (let c = 0; c < chunkCount; c++) {
        const bm = bucketMatrices[c];
        const count = bm.length / 16;
        if (count === 0) continue;

        const chunkMesh = new THREE.InstancedMesh(geo, mat, count);
        chunkMesh.name = `${name}_Chunk${c}`;
        chunkMesh.castShadow = castShadow;
        chunkMesh.receiveShadow = receiveShadow;
        chunkMesh.frustumCulled = true;
        if (renderOrder !== 0) chunkMesh.renderOrder = renderOrder;

        const bc = bucketColors ? bucketColors[c] : null;
        for (let i = 0; i < count; i++) {
          const o = i * 16;
          _chunkTmpMat.fromArray(bm, o);
          chunkMesh.setMatrixAt(i, _chunkTmpMat);
          if (bc) {
            const co = i * 3;
            _chunkTmpCol.setRGB(bc[co], bc[co + 1], bc[co + 2]);
            chunkMesh.setColorAt(i, _chunkTmpCol);
          }
        }

        chunkMesh.count = count;
        chunkMesh.instanceMatrix.needsUpdate = true;
        if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
        computeChunkBounds(chunkMesh, geo, bm, count, spherePad);

        group.add(chunkMesh);
        meshes.push(chunkMesh);
        chunkMeshes.push(chunkMesh);
      }
      return chunkMeshes;
    }

    return { add, finalize };
  }

  // -------------------------------------------------------------------------
  // 1. Dense Alpine Forest Slopes (2 InstancedMeshes: Trunk + Layered Boughs)
  // -------------------------------------------------------------------------
  const createFoliageTSL = typeof options.createFoliageTSL === 'function' ? options.createFoliageTSL : null;
  const foliageSunUniform = { value: new THREE.Vector3(0.58, 0.28, 0.76).normalize() };
  const foliageSunColorUniform = { value: new THREE.Color(1.0, 0.86, 0.66) };
  const ultraSssUniform = { value: 0.0 };
  // Shared GPU wind uniforms for Living World understory & conifer sway (zero per-frame allocs)
  const windUniforms = {
    uWindTime: { value: 0 },
    uWindStrength: { value: 1.0 },
  };
  const windSwayLayers = [];
  const tslFoliageMats = [];

  /**
   * Hooks material.onBeforeCompile to inject GPU-driven traveling alpine wind sway
   * anchored to world XZ so instance bases stay 100% rooted to the terrain.
   * Safely chains with any existing onBeforeCompile and customProgramCacheKey.
   */
  function applyWindSway(
    material,
    { amp = 0.08, freq = 1.8, heightMin = 0.05, heightMax = 0.6, isCanopy = false, label = 'vegetation', sss = true } = {}
  ) {
    if (!material) return material;
    const prevOnBeforeCompile = typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
    const prevCacheKey = typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey() : '';
    const cacheTag = `wind-sway-v33:${label}:${amp.toFixed(3)}:${freq.toFixed(2)}:${heightMin.toFixed(2)}:${heightMax.toFixed(2)}:${isCanopy ? 1 : 0}:${sss ? 1 : 0}`;
    const fullCacheKey = prevCacheKey ? `${prevCacheKey}|${cacheTag}` : cacheTag;

    material.customProgramCacheKey = () => fullCacheKey;
    material.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) {
        prevOnBeforeCompile.call(material, shader, renderer);
      }
      shader.uniforms.uWindTime = windUniforms.uWindTime;
      shader.uniforms.uWindStrength = windUniforms.uWindStrength;

      const ampLit = Number(amp).toFixed(4);
      const freqLit = Number(freq).toFixed(4);
      const hMinLit = Number(heightMin).toFixed(4);
      const hMaxLit = Number(heightMax).toFixed(4);
      const zScaleLit = isCanopy ? '0.68' : '0.78';
      const flutterLit = isCanopy ? '0.18' : '0.25';

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWindTime;
          uniform float uWindStrength;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec2 _windWorldXZ = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
          #else
            vec2 _windWorldXZ = vec2(modelMatrix[3][0], modelMatrix[3][2]);
          #endif
          float _windGust = 0.65 + 0.35 * sin(uWindTime * 0.72 + _windWorldXZ.x * 0.045 + _windWorldXZ.y * 0.032);
          float _windPhase = uWindTime * ${freqLit} + _windWorldXZ.x * 0.31 + _windWorldXZ.y * 0.27;
          float _windH = smoothstep(${hMinLit}, ${hMaxLit}, position.y);
          float _windWeight = _windH * _windH;
          float _windDisp = (sin(_windPhase) + cos(_windPhase * 2.13) * ${flutterLit}) * ${ampLit} * _windWeight * _windGust * uWindStrength;
          vec3 _windWorldDelta = vec3(_windDisp, 0.0, _windDisp * ${zScaleLit});
          #ifdef USE_INSTANCING
            vec3 _windColX = vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]);
            vec3 _windColZ = vec3(instanceMatrix[2][0], instanceMatrix[2][1], instanceMatrix[2][2]);
            float _windLenX2 = max(dot(_windColX, _windColX), 1e-6);
            float _windLenZ2 = max(dot(_windColZ, _windColZ), 1e-6);
            transformed.x += dot(_windWorldDelta, _windColX) / _windLenX2;
            transformed.z += dot(_windWorldDelta, _windColZ) / _windLenZ2;
          #else
            transformed.x += _windWorldDelta.x;
            transformed.z += _windWorldDelta.z;
          #endif`
        );

      if (sss) {
        shader.uniforms.uUltraSss = ultraSssUniform;
        if (!shader.uniforms.uSunDir) shader.uniforms.uSunDir = foliageSunUniform;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vSssWorldPos;')
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            vec4 _sssWp = vec4( transformed, 1.0 );
            #ifdef USE_INSTANCING
              _sssWp = instanceMatrix * _sssWp;
            #endif
            _sssWp = modelMatrix * _sssWp;
            vSssWorldPos = _sssWp.xyz;`
          );
        const needSunDecl = !shader.fragmentShader.includes('uniform vec3 uSunDir;');
        const fragHeader = `#include <common>
uniform float uUltraSss;
varying vec3 vSssWorldPos;
${needSunDecl ? 'uniform vec3 uSunDir;' : ''}`;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', fragHeader)
          .replace(
            '#include <opaque_fragment>',
            `if (uUltraSss > 0.5) {
              vec3 _sssViewDir = normalize(cameraPosition - vSssWorldPos);
              vec3 _sssSunDir = normalize(uSunDir);
              float _sssLit = smoothstep(0.03, 0.26, dot(reflectedLight.directDiffuse, vec3(0.3333)));
              float _sssBack = pow(clamp(dot(_sssViewDir, -_sssSunDir), 0.0, 1.0), 3.0) * _sssLit;
              vec3 _sssTint = vec3(0.36, 0.46, 0.14);
              outgoingLight += diffuseColor.rgb * _sssTint * (_sssBack * 0.26);
            }
            #include <opaque_fragment>`
          );
      }
    };
    material.needsUpdate = true;

    windSwayLayers.push({
      label,
      amp,
      freq,
      heightMin,
      heightMax,
      isCanopy: Boolean(isCanopy),
    });
    return material;
  }

  let placedTrees = 0;
  let placedFerns = 0;
  let placedBushes = 0;
  let placedStones = 0;
  let placedPebbles = 0;
  let placedMossyRocks = 0;
  let placedRoots = 0;
  let placedBranches = 0;
  let placedEdgeTufts = 0;
  let placedEdgeStones = 0;
  let placedTwigs = 0;
  let placedPineCones = 0;
  let placedSurfaceCobbles = 0;
  let placedWaterBars = 0;
  let placedSurfaceRootlets = 0;
  let placedMidSlopeFlora = 0;
  let placedMidSlopeStones = 0;

  // Shared 512x512 organic fBm/ridged bark PBR texture set (reused by trunks, roots, branches, twigs, water bars & rootlets)
  const sharedBarkTextures = (treeCount > 0 || rootCount > 0 || branchCount > 0 || twigCount > 0 || waterBarCount > 0 || surfaceRootletCount > 0)
    ? createBarkTextures(THREE)
    : { map: null, normalMap: null, roughnessMap: null };
  if (sharedBarkTextures.map) textures.push(sharedBarkTextures.map);
  if (sharedBarkTextures.normalMap) textures.push(sharedBarkTextures.normalMap);
  if (sharedBarkTextures.roughnessMap) textures.push(sharedBarkTextures.roughnessMap);

  if (treeCount > 0) {
    const needleTex = createPineNeedleTexture(THREE);
    if (needleTex) textures.push(needleTex);

    const trunkGeo = buildConiferTrunkGeometry(THREE);
    const foliageGeo = buildConiferFoliageGeometry(THREE, 0);
    const foliageGeoB = buildConiferFoliageGeometry(THREE, 1);
    geometries.push(trunkGeo, foliageGeo, foliageGeoB);

    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.94,
      metalness: 0.02,
    });
    if (!sharedBarkTextures.map) trunkMat.color.setHex(0x4b382a);
    const trunkTSL = createFoliageTSL?.(trunkMat, {
      amp: 0.14,
      freq: 1.05,
      heightMin: 1.8,
      heightMax: 9.5,
      isCanopy: true,
      sssEnabled: false,
      mossStrength: 0.0,
    });
    const activeTrunkMat = trunkTSL || trunkMat;
    if (trunkTSL) {
      tslFoliageMats.push(trunkTSL);
      materials.push(trunkMat);
    } else {
      applyWindSway(trunkMat, {
        amp: 0.14,
        freq: 1.05,
        heightMin: 1.8,
        heightMax: 9.5,
        isCanopy: true,
        label: 'conifer-trunk',
        sss: false,
      });
    }

    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: needleTex || null,
      vertexColors: true,
      alphaTest: needleTex ? 0.28 : 0,
      side: THREE.DoubleSide,
      roughness: 0.85,
      metalness: 0.02,
    });
    if (!needleTex) foliageMat.color.setHex(0x2d4d31);
    const foliageTSL = createFoliageTSL?.(foliageMat, {
      amp: 0.14,
      freq: 1.05,
      heightMin: 1.8,
      heightMax: 10.6,
      isCanopy: true,
      sssEnabled: true,
      sssStrength: 0.42,
      sssColor: [0.72, 0.80, 0.22],
      mossStrength: 0.28,
      mossColor: [0.44, 0.56, 0.22],
      localHeightSpan: 9.2,
      localHeightOffset: 1.6,
    });
    const activeFoliageMat = foliageTSL || foliageMat;
    if (foliageTSL) {
      tslFoliageMats.push(foliageTSL);
      materials.push(foliageMat);
    } else {
      foliageMat.customProgramCacheKey = () => 'alpine-conifer-foliage-v8';
      foliageMat.onBeforeCompile = (shader) => {
        shader.uniforms.uSunDir = foliageSunUniform;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            varying vec3 vFoliageWorldNormal;
            varying float vFoliageLocalHeight;`
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            mat3 _foliageNormMat = mat3(modelMatrix);
            #ifdef USE_INSTANCING
              _foliageNormMat = _foliageNormMat * mat3(instanceMatrix);
            #endif
            vFoliageWorldNormal = normalize(_foliageNormMat * objectNormal);
            vFoliageLocalHeight = clamp((position.y - 1.6) / 7.8, 0.0, 1.0);`
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform vec3 uSunDir;
            varying vec3 vFoliageWorldNormal;
            varying float vFoliageLocalHeight;`
          )
          .replace(
            '#include <opaque_fragment>',
            `// v8 Golden Hour Conifer Wrap-Diffuse + Backlit Translucency (live uSunDir)
            vec3 _ghSunDir = normalize(uSunDir);
            float _skyWrap = vFoliageWorldNormal.y * 0.5 + 0.5;
            float _sunWrap = clamp(dot(vFoliageWorldNormal, _ghSunDir) * 0.5 + 0.5, 0.0, 1.0);
            float _crownTip = smoothstep(0.28, 0.96, vFoliageLocalHeight);
            vec3 _coolShadow = diffuseColor.rgb * vec3(0.045, 0.075, 0.095) * (0.55 + 0.45 * _skyWrap);
            outgoingLight = max(outgoingLight, _coolShadow);
            outgoingLight += diffuseColor.rgb * vec3(0.11, 0.085, 0.028) * pow(_sunWrap, 1.6) * (0.35 + 0.65 * _crownTip);
            #include <opaque_fragment>`
          );
      };
      applyWindSway(foliageMat, {
        amp: 0.14,
        freq: 1.05,
        heightMin: 1.8,
        heightMax: 9.5,
        isCanopy: true,
        label: 'conifer-foliage',
      });
    }

    materials.push(activeTrunkMat, activeFoliageMat);

    const trunkLayer = createChunkedInstancedLayer(trunkGeo, activeTrunkMat, {
      name: 'AlpineForestTrunks',
      hasColor: true,
      castShadow: castShadows,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });
    const foliageLayer = createChunkedInstancedLayer(foliageGeo, activeFoliageMat, {
      name: 'AlpineForestFoliage',
      hasColor: true,
      castShadow: castShadows,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });
    const foliageLayerB = createChunkedInstancedLayer(foliageGeoB, activeFoliageMat, {
      name: 'AlpineForestFoliageRugged',
      hasColor: true,
      castShadow: castShadows,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });

    // Rich natural alpine conifer palette: deep blue-spruce, shaded pine, classic spruce, sunlit olive young growth
    const treePalettes = [
      0x74968e, // cool blue-spruce
      0x809d86, // deep alpine pine
      0x90ae86, // rich forest spruce
      0xa6bf8e, // mid sunlit spruce
      0xbed096, // warm olive-green young spruce
      0xd0d898, // golden-lit meadow edge spruce
      0x7a968c, // slate-green shadow spruce
      0x9eb898, // misty valley spruce
      0xb2c4a0, // sage-tinted alpine conifer
      0xdce4b8, // bright warm sunlit spire
    ];

    const sceneryObstacles = [];
    const treeOuterOffset = clamp(terrainHalfWidth * 0.50, 40.0, 56.0);
    for (let i = 0; i < treeCount; i++) {
      // Strictly clear dynamic halfWidth + tape offset + canopy radius buffer everywhere
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 6.2, treeOuterOffset, 5.4, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z, dist } = pos;

      // Varied natural tree proportions: mix of tall slender spires & broader rugged spruces
      const s = randRange(rand, 0.62, 1.48);
      const shapeRoll = rand();
      let sx, sy, sz;
      if (shapeRoll < 0.36) {
        // Tall slender alpine spire
        sx = s * randRange(rand, 0.76, 1.02);
        sy = s * randRange(rand, 1.08, 1.42);
        sz = s * randRange(rand, 0.76, 1.02);
      } else if (shapeRoll < 0.70) {
        // Broader rugged spruce
        sx = s * randRange(rand, 0.96, 1.32);
        sy = s * randRange(rand, 0.84, 1.12);
        sz = s * randRange(rand, 0.96, 1.32);
      } else {
        // Balanced conifer
        sx = s * randRange(rand, 0.86, 1.18);
        sy = s * randRange(rand, 0.92, 1.26);
        sz = s * randRange(rand, 0.86, 1.18);
      }

      const yaw = rand() * Math.PI * 2;
      // Slope-adaptive vertical embedding + natural slight phototropic lean
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      const leanX = randRange(rand, -0.082, 0.082) + terrainNormal.z * 0.04;
      const leanZ = randRange(rand, -0.082, 0.082) - terrainNormal.x * 0.04;

      const slopeSin = Math.sqrt(Math.max(0, 1 - terrainNormal.y * terrainNormal.y));
      const trunkRadius = Math.max(sx, sz) * 0.5;
      const sink = 0.48 + trunkRadius * clamp(slopeSin, 0, 0.48);
      dummy.position.set(x, y - sink, z);
      dummy.rotation.set(leanX, yaw, leanZ);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      // Register tree trunk collider if within 22m laterally of track center
      if (dist <= 22.0) {
        sceneryObstacles.push({
          x,
          y,
          z,
          radius: trunkRadius * 1.05 + 0.14,
          height: 6.0,
          kind: 'tree',
        });
      }

      // Queue tighter contact AO shadow disc under tree canopy so quads never
      // poke out or float on steep singletrack embankments.
      aoPlacements.push({
        x,
        y,
        z,
        rx: sx * 3.8,
        rz: sz * 3.8,
        yaw,
      });

      // Bark color subtle variation
      const barkTint = randRange(rand, 0.78, 1.14);
      color.setRGB(barkTint, barkTint * 0.96, barkTint * 0.91);
      trunkLayer.add(dummy.matrix, color);

      // Rich natural alpine foliage variation across neighboring trees
      const baseHex = treePalettes[Math.floor(rand() * treePalettes.length)];
      color.setHex(baseHex);
      color.offsetHSL(randRange(rand, -0.035, 0.035), randRange(rand, -0.07, 0.08), randRange(rand, -0.05, 0.07));
      if (rand() < 0.48) {
        foliageLayerB.add(dummy.matrix, color);
      } else {
        foliageLayer.add(dummy.matrix, color);
      }
      placedTrees++;
    }

    shadowGroups.trunks = trunkLayer.finalize();
    shadowGroups.foliage = foliageLayer.finalize();
    shadowGroups.foliageB = foliageLayerB.finalize();

    if (typeof track?.registerObstacles === 'function' && sceneryObstacles.length > 0) {
      track.registerObstacles(sceneryObstacles);
    }
  }

  // -------------------------------------------------------------------------
  // 2. Natural Alpine Ferns & Grass Tufts (splayed rosette + root-to-tip AO)
  // -------------------------------------------------------------------------
  // Shared grass/fern texture & wind-sway material (reused by both outer ferns and tight edge tufts)
  let sharedGrassTex = null;
  let sharedGrassMat = null;
  if (grassFernCount > 0 || edgeTuftCount > 0 || midSlopeFloraCount > 0) {
    sharedGrassTex = createGrassFernTexture(THREE);
    if (sharedGrassTex) textures.push(sharedGrassTex);

    sharedGrassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedGrassTex || null,
      vertexColors: true,
      alphaTest: sharedGrassTex ? 0.35 : 0,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.0,
    });
    if (!sharedGrassTex) sharedGrassMat.color.setHex(0x5f7d47);
    const grassTSL = createFoliageTSL?.(sharedGrassMat, {
      amp: 0.095,
      freq: 2.35,
      heightMin: 0.03,
      heightMax: 0.45,
      isCanopy: false,
      sssEnabled: true,
      sssStrength: 0.38,
      sssColor: [0.76, 0.78, 0.22],
      mossStrength: 0.24,
      mossColor: [0.46, 0.56, 0.22],
      localHeightSpan: 0.68,
      localHeightOffset: 0.0,
    });
    if (grassTSL) {
      tslFoliageMats.push(grassTSL);
      materials.push(sharedGrassMat);
      sharedGrassMat = grassTSL;
    } else {
      applyWindSway(sharedGrassMat, {
        amp: 0.095,
        freq: 2.35,
        heightMin: 0.03,
        heightMax: 0.45,
        isCanopy: false,
        label: 'meadow-grass-ferns',
      });
    }
    materials.push(sharedGrassMat);
  }

  if (grassFernCount > 0) {
    const grassGeo = buildGrassFernClusterGeometry(THREE);
    geometries.push(grassGeo);

    const grassLayer = createChunkedInstancedLayer(grassGeo, sharedGrassMat, {
      name: 'TrailShoulderGrassFerns',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });

    let attempts = 0;
    const maxAttempts = grassFernCount * 2;
    let preferredFernSide = 1;
    while (placedFerns < grassFernCount && attempts < maxAttempts) {
      attempts++;
      // Strict tape clearance: keep grass/fern cluster anchor >= 0.48m outside tape (COURSE_TAPE_EDGE_OFFSET = 0.42)
      // v53.1: Slightly tighter band (0.85..7.6m) concentrates ferns on visible embankments
      const anchor = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.85, 7.6, 0.48, sampleZ, maxCorridorX
      );
      if (!anchor) continue;

      // Bias balanced left/right embankment fern coverage so neither bank looks stripped
      if ((anchor.side || preferredFernSide) !== preferredFernSide && rand() < 0.55) {
        const cosY = Math.cos(anchor.center.yaw);
        const sinY = Math.sin(anchor.center.yaw);
        const mirrorDist = anchor.dist;
        const candX = anchor.center.cx + preferredFernSide * mirrorDist * cosY;
        const candZ = anchor.z + ((anchor.side || -preferredFernSide) - preferredFernSide) * mirrorDist * sinY;
        if (Math.abs(candX) <= maxCorridorX && isClearOfNeighboringTrail(track, candX, candZ, 0.48 * 0.72)) {
          anchor.x = candX;
          anchor.z = candZ;
          anchor.y = safeGetTerrainHeight(track, candX, candZ, anchor.center.cy);
          anchor.side = preferredFernSide;
        }
      }
      preferredFernSide = -preferredFernSide;

      const clusterSize = Math.min(grassFernCount - placedFerns, Math.floor(randRange(rand, 3, 5))); // 3-4 tufts
      const clusterIsGolden = rand() < 0.36;
      const anchorYaw = rand() * Math.PI * 2;

      // Single contact AO disc anchored under the cluster base
      aoPlacements.push({
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        rx: randRange(rand, 1.65, 2.35),
        rz: randRange(rand, 1.65, 2.35),
        yaw: anchorYaw,
      });

      for (let c = 0; c < clusterSize; c++) {
        // First tuft sits at cluster center; siblings overlap naturally within 0.24-0.72m
        let tx = anchor.x;
        let tz = anchor.z;
        let ty = anchor.y;
        if (c > 0) {
          const offsetR = randRange(rand, 0.24, 0.72);
          const offsetAng = anchorYaw + c * (Math.PI * 2 / clusterSize) + randRange(rand, -0.55, 0.55);
          // Push slightly outward along trail side to avoid ever encroaching on tape
          const candX = anchor.x + Math.cos(offsetAng) * offsetR;
          const candZ = anchor.z + Math.sin(offsetAng) * offsetR;
          const tc = safeGetTrackCenter(track, candZ);
          const dx = candX - tc.cx;
          const minClear = (tc.halfWidth || 2.6) + 0.42 + 0.65;
          if (Math.abs(dx) >= minClear) {
            tx = candX;
            tz = candZ;
            ty = safeGetTerrainHeight(track, tx, tz, anchor.y);
          } else {
            tx = anchor.x + (anchor.side || 1) * randRange(rand, 0.18, 0.48);
            tz = anchor.z + randRange(rand, -0.45, 0.45);
            ty = safeGetTerrainHeight(track, tx, tz, anchor.y);
          }
        }

        sampleTerrainNormal(track, tx, tz, ty, terrainNormal);
        const ny = clamp(terrainNormal.y, 0.0, 1.0);
        const slopeSin = Math.sqrt(Math.max(0.0, 1.0 - ny * ny));
        // Sheer bare-rock slate cliffs (>51 deg): shrink & tuck ferns into crevices
        const cliffScale = ny < 0.62 ? clamp(ny / 0.62, 0.45, 0.68) : 1.0;

        const s = randRange(rand, 0.62, 1.48) * cliffScale;
        const fx = s * randRange(rand, 0.84, 1.22);
        const fy = s * randRange(rand, 0.58, 1.38);
        const fz = s * randRange(rand, 0.84, 1.22);
        const yaw = rand() * Math.PI * 2;

        const plantRadius = 0.48 * Math.max(fx, fz);
        const slerpWeight = clamp(0.60 + slopeSin * 0.20, 0.60, 0.78);
        const geoDrop = (plantRadius * slopeSin) / Math.max(ny, 0.45);
        const baseBurial = clamp(0.14 + plantRadius * slopeSin * 0.28, 0.14, 0.24);
        const extraSlopeSink = slopeSin * 0.09;
        const fernSink = baseBurial + extraSlopeSink + clamp(geoDrop * (1.0 - slerpWeight), 0.0, 0.36);

        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        tiltQuat.identity().slerp(alignQuat, slerpWeight);

        dummy.position.set(tx, ty - fernSink, tz);
        dummy.rotation.set(randRange(rand, -0.09, 0.09), yaw, randRange(rand, -0.09, 0.09));
        dummy.quaternion.premultiply(tiltQuat);
        dummy.scale.set(fx, fy, fz);
        dummy.updateMatrix();

        // Harmonized Stage 2B alpine undergrowth: autumn russet/amber, warm olive-moss, deep fern emerald
        const toneRoll = clusterIsGolden ? rand() * 0.58 : rand();
        if (toneRoll < 0.24) {
          // Autumn-touched russet / amber fern tip
          color.setRGB(
            randRange(rand, 1.06, 1.24),
            randRange(rand, 0.76, 0.90),
            randRange(rand, 0.40, 0.52)
          );
        } else if (toneRoll < 0.50) {
          // Warm olive-moss alpine grass
          color.setRGB(
            randRange(rand, 0.84, 1.00),
            randRange(rand, 0.86, 1.00),
            randRange(rand, 0.48, 0.60)
          );
        } else if (toneRoll < 0.80) {
          // Rich forest-fern emerald
          color.setRGB(
            randRange(rand, 0.62, 0.78),
            randRange(rand, 0.74, 0.90),
            randRange(rand, 0.46, 0.58)
          );
        } else {
          // Deep shaded undergrowth moss (grounds into dark slate bank)
          color.setRGB(
            randRange(rand, 0.48, 0.62),
            randRange(rand, 0.58, 0.72),
            randRange(rand, 0.36, 0.46)
          );
        }
        // Subtle warm-neutral desaturation (~10%) with blue suppression to remove slate-bank blue-green cast
        const fLuma = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
        const fDesat = 0.10;
        color.setRGB(
          (color.r + (fLuma - color.r) * fDesat) * 0.98,
          (color.g + (fLuma - color.g) * fDesat) * 0.97,
          (color.b + (fLuma - color.b) * fDesat) * 0.88
        );
        grassLayer.add(dummy.matrix, color);
        placedFerns++;
      }
    }

    shadowGroups.ferns = grassLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 2b. Tight Trail-Edge Grass Tufts & Low Fern Fringes (hugging dirt-to-grass lip)
  // -------------------------------------------------------------------------
  if (edgeTuftCount > 0 && sharedGrassMat) {
    const edgeTuftGeo = buildShoulderGrassTuftGeometry(THREE);
    geometries.push(edgeTuftGeo);

    const edgeTuftLayer = createChunkedInstancedLayer(edgeTuftGeo, sharedGrassMat, {
      name: 'TrailEdgeGrassTufts',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
      spherePad: 0.30,
    });

    const leanAxis = new THREE.Vector3();
    const leanQuat = new THREE.Quaternion();

    let attempts = 0;
    const maxAttempts = edgeTuftCount * 2;
    let preferredTuftSide = 1;
    while (placedEdgeTufts < edgeTuftCount && attempts < maxAttempts) {
      attempts++;
      // v53.1: Bridge shoulder lip to midSlopeFlora inner edge (0.25..1.45m past halfWidth)
      const anchor = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.25, 1.45, null, sampleZ, maxCorridorX
      );
      if (!anchor) continue;

      if ((anchor.side || preferredTuftSide) !== preferredTuftSide && rand() < 0.55) {
        const mirrorCos = Math.cos(anchor.center.yaw);
        const mirrorSin = Math.sin(anchor.center.yaw);
        const candX = anchor.center.cx + preferredTuftSide * anchor.dist * mirrorCos;
        const candZ = anchor.z + ((anchor.side || -preferredTuftSide) - preferredTuftSide) * anchor.dist * mirrorSin;
        if (Math.abs(candX) <= maxCorridorX) {
          anchor.x = candX;
          anchor.z = candZ;
          anchor.y = safeGetTerrainHeight(track, candX, candZ, anchor.center.cy);
          anchor.side = preferredTuftSide;
        }
      }
      preferredTuftSide = -preferredTuftSide;

      const clusterSize = Math.min(edgeTuftCount - placedEdgeTufts, Math.floor(randRange(rand, 2, 4)));
      const clusterGolden = rand() < 0.38;
      const sideSign = anchor.side || 1;
      const cosY = Math.cos(anchor.center.yaw);
      const sinY = Math.sin(anchor.center.yaw);
      // Horizontal tangent axis along track forward direction for leaning slightly toward track center
      leanAxis.set(sinY, 0, cosY).normalize();

      for (let c = 0; c < clusterSize; c++) {
        let tx = anchor.x;
        let tz = anchor.z;
        let ty = anchor.y;
        if (c > 0) {
          const along = randRange(rand, -0.58, 0.58);
          const across = randRange(rand, -0.18, 0.34);
          tx = anchor.x + sinY * along + cosY * sideSign * across;
          tz = anchor.z + cosY * along - sinY * sideSign * across;
          // Ensure sibling stays outside rideable halfWidth
          const tc = safeGetTrackCenter(track, tz);
          if (Math.abs(tx - tc.cx) < (tc.halfWidth || 2.6) + 0.22) {
            tx = tc.cx + sideSign * ((tc.halfWidth || 2.6) + randRange(rand, 0.25, 0.55)) * cosY;
          }
          ty = safeGetTerrainHeight(track, tx, tz, anchor.y);
        }

        sampleTerrainNormal(track, tx, tz, ty, terrainNormal);
        const ny = clamp(terrainNormal.y, 0.0, 1.0);
        const slopeSin = Math.sqrt(Math.max(0.0, 1.0 - ny * ny));
        const cliffScale = ny < 0.56 ? clamp(ny / 0.56, 0.52, 0.78) : 1.0;

        const s = randRange(rand, 0.68, 1.28) * cliffScale;
        const fx = s * randRange(rand, 0.88, 1.26);
        const fy = s * randRange(rand, 0.62, 1.18);
        const fz = s * randRange(rand, 0.88, 1.26);
        const yaw = rand() * Math.PI * 2;

        const plantRadius = 0.28 * Math.max(fx, fz);
        const slerpWeight = clamp(0.70 + slopeSin * 0.12, 0.70, 0.82);
        const geoDrop = (plantRadius * slopeSin) / Math.max(ny, 0.45);
        const baseBurial = clamp(0.10 + plantRadius * slopeSin * 0.28, 0.10, 0.18);
        const extraSlopeSink = slopeSin * 0.06;
        const slopeSink = baseBurial + extraSlopeSink + clamp(geoDrop * (1.0 - slerpWeight), 0.0, 0.24);

        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        tiltQuat.identity().slerp(alignQuat, slerpWeight);
        // Subtle inward lean toward the dirt track so tufts spill organically over the shoulder lip
        const inwardLean = sideSign * randRange(rand, 0.16, 0.30);
        leanQuat.setFromAxisAngle(leanAxis, inwardLean);

        dummy.position.set(tx, ty - slopeSink, tz);
        dummy.rotation.set(randRange(rand, -0.06, 0.06), yaw, randRange(rand, -0.06, 0.06));
        dummy.quaternion.premultiply(leanQuat).premultiply(tiltQuat);
        dummy.scale.set(fx, fy, fz);
        dummy.updateMatrix();

        const toneRoll = clusterGolden ? rand() * 0.60 : rand();
        if (toneRoll < 0.30) {
          // Sun-dried amber-straw edge grass
          color.setRGB(
            randRange(rand, 1.04, 1.22),
            randRange(rand, 0.82, 0.96),
            randRange(rand, 0.42, 0.54)
          );
        } else if (toneRoll < 0.66) {
          // Warm dusty olive shoulder grass
          color.setRGB(
            randRange(rand, 0.82, 0.98),
            randRange(rand, 0.84, 0.98),
            randRange(rand, 0.48, 0.60)
          );
        } else {
          // Deep damp alpine fern fringe
          color.setRGB(
            randRange(rand, 0.58, 0.74),
            randRange(rand, 0.70, 0.84),
            randRange(rand, 0.44, 0.54)
          );
        }
        const tLuma = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
        color.setRGB(
          (color.r + (tLuma - color.r) * 0.10) * 0.97,
          (color.g + (tLuma - color.g) * 0.10) * 0.96,
          (color.b + (tLuma - color.b) * 0.10) * 0.87
        );
        edgeTuftLayer.add(dummy.matrix, color);
        placedEdgeTufts++;
      }
    }

    shadowGroups.edgeTufts = edgeTuftLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 3. Organic Alpine Rose-Heather Bushes (#d95c98 / #f08bbd blossoms)
  // -------------------------------------------------------------------------
  if (bushCount > 0) {
    const bushTex = createHeatherBushTexture(THREE);
    if (bushTex) textures.push(bushTex);

    const bushGeo = buildHeatherBushGeometry(THREE);
    geometries.push(bushGeo);

    const bushMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bushTex || null,
      vertexColors: true,
      alphaTest: bushTex ? 0.35 : 0,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.01,
    });
    if (!bushTex) bushMat.color.setHex(0x4a6839);
    const bushTSL = createFoliageTSL?.(bushMat, {
      amp: 0.075,
      freq: 1.85,
      heightMin: 0.06,
      heightMax: 0.75,
      isCanopy: false,
      sssEnabled: true,
      sssStrength: 0.30,
      sssColor: [0.74, 0.76, 0.24],
      mossStrength: 0.20,
      mossColor: [0.46, 0.55, 0.22],
      localHeightSpan: 0.82,
      localHeightOffset: 0.0,
    });
    const activeBushMat = bushTSL || bushMat;
    if (bushTSL) {
      tslFoliageMats.push(bushTSL);
      materials.push(bushMat);
    } else {
      applyWindSway(bushMat, {
        amp: 0.075,
        freq: 1.85,
        heightMin: 0.06,
        heightMax: 0.75,
        isCanopy: false,
        label: 'heather-bushes',
      });
    }
    materials.push(activeBushMat);

    const bushLayer = createChunkedInstancedLayer(bushGeo, activeBushMat, {
      name: 'AlpineHeatherBushes',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });

    for (let i = 0; i < bushCount; i++) {
      // Strict tape clearance: keep bush center >= 1.05m outside tape
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 1.45, 14.5, 1.05, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      const ny = clamp(terrainNormal.y, 0.0, 1.0);
      // Skip large heather bushes on sheer bare-rock slate cliffs (>51 deg)
      if (ny < 0.62) continue;

      const slopeSin = Math.sqrt(Math.max(0.0, 1.0 - ny * ny));
      const s = randRange(rand, 0.78, 1.38);
      const sx = s * randRange(rand, 0.92, 1.18);
      const sy = s * randRange(rand, 0.84, 1.14);
      const sz = s * randRange(rand, 0.92, 1.18);
      const yaw = rand() * Math.PI * 2;

      const plantRadius = 0.82 * Math.max(sx, sz);
      const slerpWeight = clamp(0.55 + slopeSin * 0.18, 0.55, 0.70);
      const geoDrop = (plantRadius * slopeSin) / Math.max(ny, 0.45);
      const baseBurial = clamp(0.10 + plantRadius * slopeSin * 0.18, 0.10, 0.18);
      const bushSink = baseBurial + clamp(geoDrop * (1.0 - slerpWeight), 0.0, 0.42);

      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      tiltQuat.identity().slerp(alignQuat, slerpWeight);

      dummy.position.set(x, y - bushSink, z);
      dummy.rotation.set(randRange(rand, -0.06, 0.06), yaw, randRange(rand, -0.06, 0.06));
      dummy.quaternion.premultiply(tiltQuat);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      // Queue contact AO shadow disc under shrub cluster
      aoPlacements.push({
        x,
        y,
        z,
        rx: sx * 2.25,
        rz: sz * 2.25,
        yaw,
      });

      // Muted alpine heather / bilberry / warm olive-moss shrub variation
      const bushRoll = rand();
      if (bushRoll < 0.42) {
        // Warm olive-moss alpine shrub
        color.setRGB(
          randRange(rand, 0.78, 0.94),
          randRange(rand, 0.80, 0.96),
          randRange(rand, 0.52, 0.66)
        );
      } else if (bushRoll < 0.74) {
        // Deep forest-fern / bilberry shrub
        color.setRGB(
          randRange(rand, 0.62, 0.78),
          randRange(rand, 0.70, 0.84),
          randRange(rand, 0.50, 0.62)
        );
      } else {
        // Russet-warmed dusty heather shrub
        color.setRGB(
          randRange(rand, 0.86, 1.00),
          randRange(rand, 0.74, 0.86),
          randRange(rand, 0.56, 0.68)
        );
      }
      const bLuma = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
      const bDesat = 0.10;
      color.setRGB(
        (color.r + (bLuma - color.r) * bDesat) * 0.97,
        (color.g + (bLuma - color.g) * bDesat) * 0.95,
        (color.b + (bLuma - color.b) * bDesat) * 0.89
      );
      bushLayer.add(dummy.matrix, color);
      placedBushes++;
    }

    shadowGroups.bushes = bushLayer.finalize();
  }

  // Shared crisp 512x512 fractured alpine granite PBR texture set (reused by boulders, mossy rocks, pebbles & surface cobbles)
  const sharedGraniteTextures = (stoneCount > 0 || mossyRockCount > 0 || pebbleCount > 0 || edgeStoneCount > 0 || surfaceCobbleCount > 0 || midSlopeStoneCount > 0)
    ? createGraniteTextures(THREE)
    : { map: null, normalMap: null, roughnessMap: null };
  if (sharedGraniteTextures.map) textures.push(sharedGraniteTextures.map);
  if (sharedGraniteTextures.normalMap) textures.push(sharedGraniteTextures.normalMap);
  if (sharedGraniteTextures.roughnessMap) textures.push(sharedGraniteTextures.roughnessMap);

  // -------------------------------------------------------------------------
  // 5. Scattered Trail-Edge Faceted Alpine Granite Boulders (embedded y - 0.08m)
  // -------------------------------------------------------------------------
  if (stoneCount > 0) {
    const stoneGeo = buildGraniteStoneGeometry(THREE);
    geometries.push(stoneGeo);

    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: false,
    });
    if (!sharedGraniteTextures.map) stoneMat.color.setHex(0x6b645c);
    materials.push(stoneMat);

    const stoneLayer = createChunkedInstancedLayer(stoneGeo, stoneMat, {
      name: 'TrailEdgeGraniteStones',
      hasColor: true,
      castShadow: castShadows,
      receiveShadow: receiveShadows,
    });

    const boulderObstacles = [];
    for (let i = 0; i < stoneCount; i++) {
      // Mix of low shoulder pebbles/stones and larger outer granite boulders (strictly outside tape)
      const isBoulder = rand() < 0.22;
      const pos = isBoulder
        ? sampleTrackSidePositionRelative(track, rand, zMin, zMax, 1.35, 7.2, 0.85, sampleZ, maxCorridorX)
        : sampleTrackSidePositionRelative(track, rand, zMin, zMax, 0.25, 3.2, null, sampleZ, maxCorridorX);
      if (!pos) continue;
      const { x, y, z, dist } = pos;
      const base = isBoulder ? randRange(rand, 0.85, 1.45) : randRange(rand, 0.26, 0.72);
      const sx = base * randRange(rand, 0.8, 1.35);
      const sy = base * randRange(rand, 0.55, 0.92);
      const sz = base * randRange(rand, 0.8, 1.30);
      const yaw = rand() * Math.PI * 2;

      // Slope-adaptive vertical embedding so boulders & stones sit firmly on steep embankments
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      const slopeSin = Math.sqrt(Math.max(0, 1 - terrainNormal.y * terrainNormal.y));
      const baseSink = isBoulder ? 0.18 : 0.10;
      const radius = Math.max(sx, sz) * 0.5;
      const sink = baseSink + radius * clamp(slopeSin, 0, 0.45);
      dummy.position.set(x, y - sink, z);
      dummy.rotation.set(randRange(rand, -0.25, 0.25), yaw, randRange(rand, -0.25, 0.25));
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      // Register granite boulder/large stone collider if within 18m laterally of track center
      if (dist <= 18.0 && (isBoulder || radius >= 0.32)) {
        boulderObstacles.push({
          x,
          y,
          z,
          radius: radius * 0.78,
          height: sy * 0.9,
          kind: 'rock',
        });
      }

      // Queue subtle contact AO decal under granite stone/boulder
      aoPlacements.push({
        x,
        y,
        z,
        rx: sx * 1.22,
        rz: sz * 1.10,
        yaw,
      });

      // Warm earthy alpine granite to slightly mossy weathered tints (harmonized with trail dirt)
      const tone = randRange(rand, 0.82, 1.10);
      const moss = rand() < 0.35 ? 0.04 : 0;
      color.setRGB(tone * 1.04, tone * 0.98 + moss, tone * 0.88);
      stoneLayer.add(dummy.matrix, color);
      placedStones++;
    }

    shadowGroups.stones = stoneLayer.finalize();

    if (typeof track?.registerObstacles === 'function' && boulderObstacles.length > 0) {
      track.registerObstacles(boulderObstacles);
    }
  }

  // Reusable scratch quaternion for yaw around terrain normal (zero-GC)
  const yawQuat = new THREE.Quaternion();

  // -------------------------------------------------------------------------
  // 6. Embedded Angular Trailside Pebbles / Gravel Chips (1 draw call)
  // -------------------------------------------------------------------------
  if (pebbleCount > 0) {
    const pebbleGeo = buildPebbleShardGeometry(THREE);
    geometries.push(pebbleGeo);

    const pebbleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.94,
      metalness: 0.02,
    });
    materials.push(pebbleMat);

    const pebbleLayer = createChunkedInstancedLayer(pebbleGeo, pebbleMat, {
      name: 'TrailMarginPebbles',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < pebbleCount; i++) {
      // Cluster tightly along both dirt shoulders outside the riding corridor
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.25, 1.65, null, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      yawQuat.setFromAxisAngle(worldUp, rand() * Math.PI * 2);

      const s = randRange(rand, 0.45, 1.35);
      dummy.position.set(x, y - randRange(rand, 0.05, 0.08), z);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(
        s * randRange(rand, 0.85, 1.45),
        s * randRange(rand, 0.55, 0.95),
        s * randRange(rand, 0.80, 1.30)
      );
      dummy.updateMatrix();

      // Warm earthy ochre, weathered taupe granite, and dark umber-slate tones (harmonized with dirt)
      const pick = rand();
      if (pick < 0.52) {
        const b = randRange(rand, 0.28, 0.42);
        color.setRGB(b * 1.15, b * 0.92, b * 0.70);
      } else if (pick < 0.84) {
        const b = randRange(rand, 0.30, 0.44);
        color.setRGB(b * 1.08, b * 0.96, b * 0.82);
      } else {
        const b = randRange(rand, 0.19, 0.30);
        color.setRGB(b * 1.08, b * 0.95, b * 0.82);
      }
      pebbleLayer.add(dummy.matrix, color);
      placedPebbles++;
    }

    shadowGroups.pebbles = pebbleLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 7. Small Faceted Mossy Alpine Rocks Along Outer Bank (1 draw call)
  // -------------------------------------------------------------------------
  if (mossyRockCount > 0) {
    const mossyGeo = buildMossyRockGeometry(THREE);
    geometries.push(mossyGeo);

    const mossyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: false,
    });
    materials.push(mossyMat);

    const mossyLayer = createChunkedInstancedLayer(mossyGeo, mossyMat, {
      name: 'TrailMarginMossyRocks',
      hasColor: true,
      castShadow: castShadows,
      receiveShadow: receiveShadows,
    });

    const mossyObstacles = [];
    for (let i = 0; i < mossyRockCount; i++) {
      // Strictly outside the course tape corridor so riders & tape stay clear
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.92, 5.4, 0.50, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z, dist } = pos;
      const s = randRange(rand, 0.52, 1.28);
      const sx = s * randRange(rand, 0.85, 1.40);
      const sy = s * randRange(rand, 0.58, 0.96);
      const sz = s * randRange(rand, 0.82, 1.32);
      const yaw = rand() * Math.PI * 2;

      // Slope-adaptive vertical embedding for mossy rocks on steep embankments
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      const slopeSin = Math.sqrt(Math.max(0, 1 - terrainNormal.y * terrainNormal.y));
      const radius = Math.max(sx, sz) * 0.5;
      const sink = 0.10 + radius * clamp(slopeSin, 0, 0.45);
      dummy.position.set(x, y - sink, z);
      dummy.rotation.set(randRange(rand, -0.18, 0.18), yaw, randRange(rand, -0.18, 0.18));
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      // Register mossy rock collider if within 18m laterally of track center
      if (dist <= 18.0 && radius >= 0.30) {
        mossyObstacles.push({
          x,
          y,
          z,
          radius: radius * 0.78,
          height: sy * 0.85,
          kind: 'rock',
        });
      }

      // Queue subtle contact AO decal under mossy rock
      aoPlacements.push({
        x,
        y,
        z,
        rx: sx * 1.22,
        rz: sz * 1.18,
        yaw,
      });

      const tint = randRange(rand, 0.84, 1.12);
      color.setRGB(tint * 0.98, tint * randRange(rand, 0.98, 1.05), tint * 0.94);
      mossyLayer.add(dummy.matrix, color);
      placedMossyRocks++;
    }

    shadowGroups.mossyRocks = mossyLayer.finalize();

    if (typeof track?.registerObstacles === 'function' && mossyObstacles.length > 0) {
      track.registerObstacles(mossyObstacles);
    }
  }

  // -------------------------------------------------------------------------
  // 7b. 1-Draw-Call Contact AO Decals beneath Trees, Ferns, Bushes, Stones & Mossy Rocks
  // -------------------------------------------------------------------------
  const aoDecalCount = aoPlacements.length;
  if (aoDecalCount > 0) {
    const aoTex = createContactAOTexture(THREE);
    if (aoTex) textures.push(aoTex);

    const aoGeo = new THREE.PlaneGeometry(1, 1);
    aoGeo.rotateX(-Math.PI / 2); // +Y normal before terrain alignment
    geometries.push(aoGeo);

    const aoMat = new THREE.MeshBasicMaterial({
      color: aoTex ? 0xffffff : 0x120f0b,
      map: aoTex || null,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    materials.push(aoMat);

    const aoLayer = createChunkedInstancedLayer(aoGeo, aoMat, {
      name: 'AlpineContactAO',
      hasColor: false,
      castShadow: false,
      receiveShadow: false,
      renderOrder: 1,
    });

    for (let i = 0; i < aoDecalCount; i++) {
      const p = aoPlacements[i];
      sampleTerrainNormal(track, p.x, p.z, p.y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      yawQuat.setFromAxisAngle(worldUp, p.yaw || 0);

      dummy.position.set(
        p.x + terrainNormal.x * 0.03,
        p.y + terrainNormal.y * 0.03,
        p.z + terrainNormal.z * 0.03
      );
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(p.rx, 1, p.rz);
      dummy.updateMatrix();
      aoLayer.add(dummy.matrix);
    }

    shadowGroups.ao = aoLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 8. Weathered Exposed Root Strips Along Trail Edge (1 draw call)
  // -------------------------------------------------------------------------
  if (rootCount > 0) {
    const rootGeo = buildRootStripGeometry(THREE);
    geometries.push(rootGeo);

    const rootMat = new THREE.MeshStandardMaterial({
      color: 0xd8c3ab,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.91,
      metalness: 0.01,
    });
    materials.push(rootMat);

    const rootLayer = createChunkedInstancedLayer(rootGeo, rootMat, {
      name: 'TrailMarginRoots',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < rootCount; i++) {
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.25, 1.85, null, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z, side, center } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      // Orient roughly perpendicular/diagonal to the trail edge so roots appear to reach from the bank
      const edgeYaw = -center.yaw + (side > 0 ? 0 : Math.PI) + randRange(rand, -0.68, 0.68);
      yawQuat.setFromAxisAngle(worldUp, edgeYaw);

      const s = randRange(rand, 0.72, 1.65);
      const halfLen = 0.525 * s;
      const dx = Math.cos(edgeYaw) * halfLen;
      const dz = -Math.sin(edgeYaw) * halfLen;
      const yA = safeGetTerrainHeight(track, x - dx, z - dz, y);
      const yB = safeGetTerrainHeight(track, x + dx, z + dz, y);
      const groundedY = Math.min(y, (yA + yB) * 0.5) - 0.028;

      dummy.position.set(x, groundedY, z);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(s, randRange(rand, 0.75, 1.35), randRange(rand, 0.80, 1.45));
      dummy.updateMatrix();

      // Weathered amber-umber conifer root tones
      const tone = randRange(rand, 0.24, 0.42);
      color.setRGB(tone * 1.16, tone * 0.82, tone * 0.56);
      rootLayer.add(dummy.matrix, color);
      placedRoots++;
    }

    shadowGroups.roots = rootLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 9. Fallen Dry Pine Branches & Twigs (1 draw call)
  // -------------------------------------------------------------------------
  if (branchCount > 0) {
    const branchGeo = buildFallenBranchGeometry(THREE);
    geometries.push(branchGeo);

    const branchMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.95,
      metalness: 0.0,
    });
    materials.push(branchMat);

    const branchLayer = createChunkedInstancedLayer(branchGeo, branchMat, {
      name: 'TrailMarginBranches',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < branchCount; i++) {
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.25, 4.8, null, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      const branchYaw = rand() * Math.PI * 2;
      yawQuat.setFromAxisAngle(worldUp, branchYaw);

      const s = randRange(rand, 0.55, 1.32);
      const halfLen = 0.575 * s;
      const dx = Math.cos(branchYaw) * halfLen;
      const dz = -Math.sin(branchYaw) * halfLen;
      const yA = safeGetTerrainHeight(track, x - dx, z - dz, y);
      const yB = safeGetTerrainHeight(track, x + dx, z + dz, y);
      const groundedY = Math.min(y, (yA + yB) * 0.5) - 0.026;

      dummy.position.set(x, groundedY, z);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(s, randRange(rand, 0.78, 1.28), s * randRange(rand, 0.82, 1.22));
      dummy.updateMatrix();

      // Weathered bark-umber to dark russet pine branch variation (avoid bright floating splinters)
      const shade = randRange(rand, 0.18, 0.32);
      const warm = rand() < 0.55 ? 1.12 : 0.98;
      color.setRGB(shade * warm, shade * 0.88, shade * 0.72);
      branchLayer.add(dummy.matrix, color);
      placedBranches++;
    }

    shadowGroups.branches = branchLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 10. Loose Shoulder Stones Along the Dirt-to-Grass Lip (Z-chunked InstancedMesh)
  // -------------------------------------------------------------------------
  if (edgeStoneCount > 0) {
    const looseStoneGeo = buildLooseStoneGeometry(THREE);
    geometries.push(looseStoneGeo);

    const looseStoneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.92,
      metalness: 0.02,
    });
    materials.push(looseStoneMat);

    const looseStoneLayer = createChunkedInstancedLayer(looseStoneGeo, looseStoneMat, {
      name: 'TrailEdgeLooseStones',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < edgeStoneCount; i++) {
      // Hug both left & right dirt shoulders right outside the rideable rut
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.22, 1.35, null, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      yawQuat.setFromAxisAngle(worldUp, rand() * Math.PI * 2);

      const s = randRange(rand, 0.58, 1.42);
      const slopeExtra = clamp((1.0 - terrainNormal.y) * 0.28, 0.0, 0.12);
      const sink = randRange(rand, 0.05, 0.09) + slopeExtra;

      dummy.position.set(x, y - sink, z);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(
        s * randRange(rand, 0.85, 1.35),
        s * randRange(rand, 0.62, 1.05),
        s * randRange(rand, 0.82, 1.30)
      );
      dummy.updateMatrix();

      // Natural alpine granite, warm ochre-taupe, and cool slate-umber variation
      const tone = rand();
      if (tone < 0.45) {
        const b = randRange(rand, 0.34, 0.50);
        color.setRGB(b * 1.04, b * 0.99, b * 0.92);
      } else if (tone < 0.78) {
        const b = randRange(rand, 0.30, 0.45);
        color.setRGB(b * 1.14, b * 0.94, b * 0.74);
      } else {
        const b = randRange(rand, 0.22, 0.34);
        color.setRGB(b * 0.96, b * 0.97, b * 1.02);
      }
      looseStoneLayer.add(dummy.matrix, color);
      placedEdgeStones++;
    }

    shadowGroups.edgeStones = looseStoneLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 11. Fallen Woody Twigs Along Track Shoulders (Z-chunked InstancedMesh)
  // -------------------------------------------------------------------------
  if (twigCount > 0) {
    const twigGeo = buildSmallTwigGeometry(THREE);
    geometries.push(twigGeo);

    const twigMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.96,
      metalness: 0.0,
    });
    materials.push(twigMat);

    const twigLayer = createChunkedInstancedLayer(twigGeo, twigMat, {
      name: 'TrailEdgeTwigs',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < twigCount; i++) {
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.22, 1.75, null, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      sampleTerrainNormal(track, x, z, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      const twigYaw = rand() * Math.PI * 2;
      yawQuat.setFromAxisAngle(worldUp, twigYaw);

      const s = randRange(rand, 0.72, 1.38);
      const halfLen = 0.27 * s;
      const dx = Math.cos(twigYaw) * halfLen;
      const dz = -Math.sin(twigYaw) * halfLen;
      const yA = safeGetTerrainHeight(track, x - dx, z - dz, y);
      const yB = safeGetTerrainHeight(track, x + dx, z + dz, y);
      const groundedY = Math.min(y, (yA + yB) * 0.5) - randRange(rand, 0.05, 0.08);

      dummy.position.set(x, groundedY, z);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(s, randRange(rand, 0.85, 1.25), s * randRange(rand, 0.85, 1.20));
      dummy.updateMatrix();

      const shade = randRange(rand, 0.20, 0.36);
      color.setRGB(shade * 1.12, shade * 0.86, shade * 0.66);
      twigLayer.add(dummy.matrix, color);
      placedTwigs++;
    }

    shadowGroups.twigs = twigLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 12. Fallen Pine Cones Clustered on Shoulders (Z-chunked InstancedMesh)
  // -------------------------------------------------------------------------
  if (pineConeCount > 0) {
    const coneGeo = buildPineConeGeometry(THREE);
    geometries.push(coneGeo);

    const coneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
    });
    materials.push(coneMat);

    const coneLayer = createChunkedInstancedLayer(coneGeo, coneMat, {
      name: 'TrailEdgePineCones',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    let attempts = 0;
    const maxAttempts = pineConeCount * 2;
    while (placedPineCones < pineConeCount && attempts < maxAttempts) {
      attempts++;
      const anchor = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 0.24, 1.85, null, sampleZ, maxCorridorX
      );
      if (!anchor) continue;

      const clusterSize = Math.min(pineConeCount - placedPineCones, Math.floor(randRange(rand, 1, 4)));
      for (let c = 0; c < clusterSize; c++) {
        let cx = anchor.x;
        let cz = anchor.z;
        let cy = anchor.y;
        if (c > 0) {
          const r = randRange(rand, 0.14, 0.55);
          const ang = rand() * Math.PI * 2;
          cx = anchor.x + Math.cos(ang) * r;
          cz = anchor.z + Math.sin(ang) * r;
          cy = safeGetTerrainHeight(track, cx, cz, anchor.y);
        }

        sampleTerrainNormal(track, cx, cz, cy, terrainNormal);
        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        yawQuat.setFromAxisAngle(worldUp, rand() * Math.PI * 2);

        const s = randRange(rand, 0.95, 1.55);
        const sink = randRange(rand, 0.05, 0.075);

        dummy.position.set(cx, cy - sink, cz);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        dummy.scale.set(
          s * randRange(rand, 0.90, 1.18),
          s * randRange(rand, 0.88, 1.12),
          s * randRange(rand, 0.90, 1.15)
        );
        dummy.updateMatrix();

        // Warm weathered cedar-russet to dark espresso-brown pine cone tint
        const tint = randRange(rand, 0.72, 1.16);
        color.setRGB(tint * 1.06, tint * 0.94, tint * 0.82);
        coneLayer.add(dummy.matrix, color);
        placedPineCones++;
      }
    }

    shadowGroups.pineCones = coneLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 13. v45 Embedded Track-Margin Cobbles & Gravel Clusters (pure visual, zero collider)
  // -------------------------------------------------------------------------
  if (surfaceCobbleCount > 0) {
    const cobbleGeo = buildEmbeddedCobbleClusterGeometry(THREE);
    geometries.push(cobbleGeo);

    const cobbleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.93,
      metalness: 0.02,
    });
    materials.push(cobbleMat);

    const cobbleLayer = createChunkedInstancedLayer(cobbleGeo, cobbleMat, {
      name: 'TrailSurfaceCobbles',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    const zStartSafe = Math.max(zMin + 2.0, startZ + 4.0);
    const zEndSafe = Math.max(zStartSafe + 1.0, zMax - 2.0);
    const introCobbleTarget = Math.min(Math.floor(surfaceCobbleCount * 0.10), 85);
    const zIntroEnd = Math.min(zEndSafe, zStartSafe + 28.0);
    for (let i = 0; i < surfaceCobbleCount; i++) {
      const z = i < introCobbleTarget
        ? randRange(rand, zStartSafe, zIntroEnd)
        : (sampleZ ? clamp(sampleZ(rand), zStartSafe, zEndSafe) : randRange(rand, zStartSafe, zEndSafe));
      const center = safeGetTrackCenter(track, z);
      const side = rand() < 0.5 ? -1 : 1;
      // Stage 3B: ~22% flatter mid-trail embedded cobbles + ~78% tire-rut shoulder cobbles
      const isMidTrail = rand() < 0.22;
      const dist = isMidTrail
        ? center.halfWidth * randRange(rand, 0.18, 0.52)
        : center.halfWidth * randRange(rand, 0.50, 0.96);
      const cosY = Math.cos(center.yaw);
      const sinY = Math.sin(center.yaw);
      const x = center.cx + side * dist * cosY;
      const wz = z - side * dist * sinY;
      const y = safeGetTerrainHeight(track, x, wz, center.cy);

      sampleTerrainNormal(track, x, wz, y, terrainNormal);
      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      yawQuat.setFromAxisAngle(worldUp, rand() * Math.PI * 2);

      const s = isMidTrail ? randRange(rand, 0.68, 1.18) : randRange(rand, 0.76, 1.42);
      const slopeSin = Math.sqrt(Math.max(0, 1 - terrainNormal.y * terrainNormal.y));
      const extraSink = (isMidTrail ? 0.006 : 0.003) + slopeSin * 0.008;

      dummy.position.set(x, y - extraSink, wz);
      dummy.quaternion.copy(alignQuat).multiply(yawQuat);
      dummy.scale.set(
        s * randRange(rand, 0.88, 1.32),
        s * (isMidTrail ? randRange(rand, 0.64, 0.88) : randRange(rand, 0.76, 1.04)),
        s * randRange(rand, 0.86, 1.28)
      );
      dummy.updateMatrix();

      // Stage 3B: Crisper alpine granite, warm ochre-dusted cobble & cool slate mineral tones
      const pick = rand();
      if (pick < 0.44) {
        const b = randRange(rand, 0.46, 0.64);
        color.setRGB(b * 1.02, b * 1.00, b * 0.96);
      } else if (pick < 0.78) {
        const b = randRange(rand, 0.40, 0.56);
        color.setRGB(b * 1.12, b * 0.96, b * 0.80);
      } else {
        const b = randRange(rand, 0.30, 0.44);
        color.setRGB(b * 0.92, b * 0.96, b * 1.04);
      }
      cobbleLayer.add(dummy.matrix, color);
      placedSurfaceCobbles++;
    }

    shadowGroups.surfaceCobbles = cobbleLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 14. v45 Timber Trail Water Bars / Drainage Planks (pure visual, zero collider)
  // -------------------------------------------------------------------------
  if (waterBarCount > 0) {
    const waterBarGeo = buildTimberWaterBarGeometry(THREE);
    geometries.push(waterBarGeo);

    const waterBarMat = new THREE.MeshStandardMaterial({
      color: 0x6b5038,
      vertexColors: true,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.94,
      metalness: 0.02,
    });
    materials.push(waterBarMat);

    const waterBarLayer = createChunkedInstancedLayer(waterBarGeo, waterBarMat, {
      name: 'TrailWaterBars',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    const zStartBar = zMin + 38.0;
    const zEndBar = zMax - 18.0;
    const minSpacing = Math.max(16.0, (zEndBar - zStartBar) / Math.max(1, waterBarCount * 1.4));
    let lastBarZ = -Infinity;

    // Two-pass grade threshold so gentler courses still receive periodic drainage bars
    const gradeThresholds = [0.14, 0.08];
    const placedBarZs = [];
    for (let pass = 0; pass < gradeThresholds.length && placedWaterBars < waterBarCount; pass++) {
      const minGrade = gradeThresholds[pass];
      lastBarZ = -Infinity;
      for (let z = zStartBar; z <= zEndBar && placedWaterBars < waterBarCount; z += 6.5) {
        if (z - lastBarZ < minSpacing) continue;
        // Skip near bars placed in pass 0
        let tooClose = false;
        for (let k = 0; k < placedBarZs.length; k++) {
          if (Math.abs(z - placedBarZs[k]) < minSpacing) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        const center = safeGetTrackCenter(track, z);
        const prev = safeGetTrackCenter(track, z - 2.0);
        const next = safeGetTrackCenter(track, z + 2.0);
        const grade = Math.abs(next.cy - prev.cy) / 4.0;
        const curvature = Math.abs(wrapAngleDelta(next.yaw - prev.yaw));
        // Only place on steeper straight / transition sections (avoid banked berms & sharp corners)
        if (grade < minGrade || Math.abs(center.bankAngle) >= 0.16 || curvature >= 0.14) continue;

        const sideSign = (placedWaterBars % 2 === 0 ? 1 : -1);
        const drainAngle = sideSign * randRange(rand, 0.22, 0.38);
        const barYaw = -center.yaw + drainAngle;
        const sx = clamp((center.halfWidth * randRange(rand, 1.24, 1.54)) / 3.4, 0.78, 1.22);
        const sy = randRange(rand, 0.90, 1.05); // keeps max protrusion <= ~0.045m
        const sz = randRange(rand, 0.88, 1.14);

        const halfLen = 1.7 * sx;
        const dx = Math.cos(barYaw) * halfLen;
        const dz = -Math.sin(barYaw) * halfLen;
        const x = center.cx;
        const yC = safeGetTerrainHeight(track, x, z, center.cy);
        const yA = safeGetTerrainHeight(track, x - dx, z - dz, yC);
        const yB = safeGetTerrainHeight(track, x + dx, z + dz, yC);
        // v53.2: Seat flush above center dirt crown so timber drainage log reads continuously without z-clipping into grey scraps
        const groundedY = Math.max(yC, (yA + yB) * 0.5) + 0.012;

        sampleTerrainNormal(track, x, z, yC, terrainNormal);
        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        yawQuat.setFromAxisAngle(worldUp, barYaw);

        dummy.position.set(x, groundedY, z);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();

        // v53.2: Warm damp alpine cedar-umber variation (never silvery grey)
        const tint = randRange(rand, 0.72, 0.94);
        color.setRGB(tint * 1.04, tint * 0.88, tint * 0.72);
        waterBarLayer.add(dummy.matrix, color);

        lastBarZ = z;
        placedBarZs.push(z);
        placedWaterBars++;
      }
    }

    shadowGroups.waterBars = waterBarLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // 15. v45 Fine Surface Rootlets Along Forest Rut Margins (pure visual, zero collider)
  // -------------------------------------------------------------------------
  if (surfaceRootletCount > 0) {
    const rootletGeo = buildSurfaceRootletGeometry(THREE);
    geometries.push(rootletGeo);

    const rootletMat = new THREE.MeshStandardMaterial({
      color: 0xf2ece2,
      map: sharedBarkTextures.map || null,
      normalMap: sharedBarkTextures.normalMap || null,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: sharedBarkTextures.roughnessMap || null,
      roughness: 0.91,
      metalness: 0.0,
    });
    materials.push(rootletMat);

    const rootletLayer = createChunkedInstancedLayer(rootletGeo, rootletMat, {
      name: 'TrailSurfaceRootlets',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    const zStartRoot = Math.max(zMin + 4.0, startZ + 4.0);
    const zEndRoot = Math.max(zStartRoot + 1.0, zMax - 4.0);
    const introRootTarget = Math.min(Math.floor(surfaceRootletCount * 0.12), 56);
    const zIntroRootEnd = Math.min(zEndRoot, zStartRoot + 28.0);
    let rootAttempts = 0;
    const maxRootAttempts = surfaceRootletCount * 2;
    while (placedSurfaceRootlets < surfaceRootletCount && rootAttempts < maxRootAttempts) {
      rootAttempts++;
      const baseZ = placedSurfaceRootlets < introRootTarget
        ? randRange(rand, zStartRoot, zIntroRootEnd)
        : (sampleZ ? clamp(sampleZ(rand), zStartRoot, zEndRoot) : randRange(rand, zStartRoot, zEndRoot));
      const baseCenter = safeGetTrackCenter(track, baseZ);
      const side = rand() < 0.5 ? -1 : 1;

      // Place organic clusters of 1..3 gnarled root tendrils reaching across the rut margin
      const clusterSize = Math.min(surfaceRootletCount - placedSurfaceRootlets, Math.floor(randRange(rand, 1, 4)));
      for (let c = 0; c < clusterSize; c++) {
        const z = clamp(baseZ + (c > 0 ? randRange(rand, -0.85, 0.85) : 0), zStartRoot, zEndRoot);
        const center = c === 0 ? baseCenter : safeGetTrackCenter(track, z);
        const dist = center.halfWidth * randRange(rand, 0.42, 0.96);
        const cosY = Math.cos(center.yaw);
        const sinY = Math.sin(center.yaw);
        const x = center.cx + side * dist * cosY;
        const wz = z - side * dist * sinY;
        const y = safeGetTerrainHeight(track, x, wz, center.cy);

        sampleTerrainNormal(track, x, wz, y, terrainNormal);
        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        const edgeYaw = -center.yaw + (side > 0 ? 0 : Math.PI) + randRange(rand, -0.78, 0.78);
        yawQuat.setFromAxisAngle(worldUp, edgeYaw);

        const s = randRange(rand, 0.78, 1.34);
        const halfLen = 0.51 * s;
        const dx = Math.cos(edgeYaw) * halfLen;
        const dz = -Math.sin(edgeYaw) * halfLen;
        const yA = safeGetTerrainHeight(track, x - dx, wz - dz, y);
        const yB = safeGetTerrainHeight(track, x + dx, wz + dz, y);
        const groundedY = Math.min(y, (yA + yB) * 0.5) - 0.002;

        dummy.position.set(x, groundedY, wz);
        dummy.quaternion.copy(alignQuat).multiply(yawQuat);
        dummy.scale.set(s, randRange(rand, 0.94, 1.22), randRange(rand, 0.96, 1.32));
        dummy.updateMatrix();

        // v53.1: Natural weathered grey-brown trail roots (lifted to prevent black-scratch aliasing)
        const tone = randRange(rand, 0.62, 0.82);
        const isSunBleached = rand() < 0.38;
        if (isSunBleached) {
          color.setRGB(tone * 1.06, tone * 1.00, tone * 0.91);
        } else {
          color.setRGB(tone * 1.10, tone * 0.95, tone * 0.78);
        }
        rootletLayer.add(dummy.matrix, color);
        placedSurfaceRootlets++;
      }
    }

    shadowGroups.surfaceRootlets = rootletLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // Point 5: Lush Mid-Slope Embankment Flora (1.6m..6.8m beyond halfWidth)
  // Reuses sharedGrassMat / sharedGrassTex for ZERO extra shader compiles.
  // -------------------------------------------------------------------------
  if (midSlopeFloraCount > 0 && sharedGrassMat) {
    const midFloraGeo = buildGrassFernClusterGeometry(THREE);
    geometries.push(midFloraGeo);

    const midFloraLayer = createChunkedInstancedLayer(midFloraGeo, sharedGrassMat, {
      name: 'MidSlopeEmbankmentFlora',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
      spherePad: 0.45,
    });

    let attempts = 0;
    const maxAttempts = midSlopeFloraCount * 2;
    let preferredSide = 1;
    while (placedMidSlopeFlora < midSlopeFloraCount && attempts < maxAttempts) {
      attempts++;
      // Keep anchor strictly in the mid-slope bank band (1.35m..6.8m beyond halfWidth; bridges edgeTufts)
      const anchor = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 1.35, 6.8, 1.05, sampleZ, maxCorridorX
      );
      if (!anchor) continue;

      // Bias balanced left/right slope coverage when sampling lands on opposite side
      let baseX = anchor.x;
      let baseZ = anchor.z;
      let baseY = anchor.y;
      let sideSign = anchor.side || preferredSide;
      if (sideSign !== preferredSide && rand() < 0.5) {
        const cosY = Math.cos(anchor.center.yaw);
        const sinY = Math.sin(anchor.center.yaw);
        const mirrorDist = anchor.dist;
        const candX = anchor.center.cx + preferredSide * mirrorDist * cosY;
        const candZ = anchor.center.wz !== undefined
          ? anchor.center.wz
          : anchor.z + (anchor.side - preferredSide) * mirrorDist * sinY;
        if (Math.abs(candX) <= maxCorridorX && isClearOfNeighboringTrail(track, candX, candZ, 0.85)) {
          baseX = candX;
          baseZ = candZ;
          baseY = safeGetTerrainHeight(track, baseX, baseZ, anchor.center.cy);
          sideSign = preferredSide;
        }
      }
      preferredSide = -preferredSide;

      const clusterSize = Math.min(midSlopeFloraCount - placedMidSlopeFlora, Math.floor(randRange(rand, 3, 6))); // 3-5 tufts
      const clusterGolden = rand() < 0.30;
      const anchorYaw = rand() * Math.PI * 2;

      for (let c = 0; c < clusterSize; c++) {
        let tx = baseX;
        let tz = baseZ;
        let ty = baseY;
        if (c > 0) {
          const offsetR = randRange(rand, 0.28, 0.92);
          const offsetAng = anchorYaw + c * (Math.PI * 2 / clusterSize) + randRange(rand, -0.5, 0.5);
          const candX = baseX + Math.cos(offsetAng) * offsetR;
          const candZ = baseZ + Math.sin(offsetAng) * offsetR;
          const tc = safeGetTrackCenter(track, candZ);
          const absFromCenter = Math.abs(candX - tc.cx);
          const minMid = (tc.halfWidth || 2.6) + 1.35;
          const maxMid = (tc.halfWidth || 2.6) + 6.8;
          if (absFromCenter >= minMid && absFromCenter <= maxMid && Math.abs(candX) <= maxCorridorX) {
            tx = candX;
            tz = candZ;
            ty = safeGetTerrainHeight(track, tx, tz, baseY);
          } else {
            tx = baseX + sideSign * randRange(rand, 0.14, 0.42);
            tz = baseZ + randRange(rand, -0.55, 0.55);
            ty = safeGetTerrainHeight(track, tx, tz, baseY);
          }
        }

        sampleTerrainNormal(track, tx, tz, ty, terrainNormal);
        const ny = clamp(terrainNormal.y, 0.0, 1.0);
        const slopeSin = Math.sqrt(Math.max(0.0, 1.0 - ny * ny));
        const isFern = rand() < 0.45;
        // Sheer bare-rock slate cliffs (>51 deg): shrink & tuck ferns into crevices
        const cliffScale = ny < 0.62 ? (isFern ? clamp(ny / 0.62, 0.42, 0.66) : 0.48) : 1.0;

        const s = (isFern ? randRange(rand, 0.78, 1.56) : randRange(rand, 0.68, 1.28)) * cliffScale;
        const fx = s * randRange(rand, 0.88, 1.24);
        const fy = s * (isFern ? randRange(rand, 0.72, 1.32) : randRange(rand, 0.56, 1.06));
        const fz = s * randRange(rand, 0.88, 1.24);
        const yaw = rand() * Math.PI * 2;

        const plantRadius = 0.48 * Math.max(fx, fz);
        const slerpWeight = clamp(0.62 + slopeSin * 0.22, 0.62, 0.80);
        const geoDrop = (plantRadius * slopeSin) / Math.max(ny, 0.45);
        const baseBurial = clamp(0.14 + plantRadius * slopeSin * 0.28, 0.14, 0.24);
        const extraSlopeSink = slopeSin * 0.09;
        const slopeSink = baseBurial + extraSlopeSink + clamp(geoDrop * (1.0 - slerpWeight), 0.0, 0.38);

        alignQuat.setFromUnitVectors(worldUp, terrainNormal);
        tiltQuat.identity().slerp(alignQuat, slerpWeight);

        dummy.position.set(tx, ty - slopeSink, tz);
        dummy.rotation.set(randRange(rand, -0.06, 0.06), yaw, randRange(rand, -0.06, 0.06));
        dummy.quaternion.premultiply(tiltQuat);
        dummy.scale.set(fx, fy, fz);
        dummy.updateMatrix();

        const toneRoll = clusterGolden ? rand() * 0.56 : rand();
        if (toneRoll < 0.22) {
          // Autumn-touched golden-amber embankment grass
          color.setRGB(
            randRange(rand, 1.02, 1.20),
            randRange(rand, 0.76, 0.90),
            randRange(rand, 0.40, 0.52)
          );
        } else if (toneRoll < 0.52) {
          // Warm olive-moss mid-bank grass
          color.setRGB(
            randRange(rand, 0.80, 0.96),
            randRange(rand, 0.84, 0.98),
            randRange(rand, 0.46, 0.58)
          );
        } else if (toneRoll < 0.82) {
          // Rich forest-fern emerald
          color.setRGB(
            randRange(rand, 0.58, 0.74),
            randRange(rand, 0.70, 0.86),
            randRange(rand, 0.44, 0.56)
          );
        } else {
          // Deep shaded russet-moss slope fern
          color.setRGB(
            randRange(rand, 0.50, 0.64),
            randRange(rand, 0.56, 0.68),
            randRange(rand, 0.34, 0.44)
          );
        }
        const mLuma = color.r * 0.299 + color.g * 0.587 + color.b * 0.114;
        color.setRGB(
          (color.r + (mLuma - color.r) * 0.10) * 0.97,
          (color.g + (mLuma - color.g) * 0.10) * 0.96,
          (color.b + (mLuma - color.b) * 0.10) * 0.87
        );
        midFloraLayer.add(dummy.matrix, color);
        placedMidSlopeFlora++;
      }
    }

    shadowGroups.midSlopeFlora = midFloraLayer.finalize();
  }

  // -------------------------------------------------------------------------
  // Point 5: Mid-Slope Weathered Alpine Stones (1.8m..6.2m beyond halfWidth)
  // Reuses sharedGraniteTextures to break up smooth embankment triangles.
  // -------------------------------------------------------------------------
  if (midSlopeStoneCount > 0) {
    const midStoneGeo = buildGraniteStoneGeometry(THREE);
    geometries.push(midStoneGeo);

    const midStoneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sharedGraniteTextures.map || null,
      normalMap: sharedGraniteTextures.normalMap || null,
      normalScale: new THREE.Vector2(1.12, 1.12),
      roughnessMap: sharedGraniteTextures.roughnessMap || null,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: false,
    });
    if (!sharedGraniteTextures.map) midStoneMat.color.setHex(0x6b645c);
    materials.push(midStoneMat);

    const midStoneLayer = createChunkedInstancedLayer(midStoneGeo, midStoneMat, {
      name: 'MidSlopeEmbankmentStones',
      hasColor: true,
      castShadow: false,
      receiveShadow: receiveShadows,
    });

    for (let i = 0; i < midSlopeStoneCount; i++) {
      // Purely visual weathered stones strictly in the mid-slope band (1.8m..6.2m beyond halfWidth)
      const pos = sampleTrackSidePositionRelative(
        track, rand, zMin, zMax, 1.8, 6.2, 1.35, sampleZ, maxCorridorX
      );
      if (!pos) continue;
      const { x, y, z } = pos;
      const base = randRange(rand, 0.24, 0.68);
      const sx = base * randRange(rand, 0.85, 1.38);
      const sy = base * randRange(rand, 0.48, 0.84);
      const sz = base * randRange(rand, 0.85, 1.32);
      const yaw = rand() * Math.PI * 2;

      sampleTerrainNormal(track, x, z, y, terrainNormal);
      const slopeSin = Math.sqrt(Math.max(0, 1 - terrainNormal.y * terrainNormal.y));
      const radius = Math.max(sx, sz) * 0.5;
      const sink = randRange(rand, 0.09, 0.14)
        + radius * clamp(slopeSin, 0, 0.55)
        + clamp((1.0 - terrainNormal.y) * 0.35, 0.0, 0.22);

      alignQuat.setFromUnitVectors(worldUp, terrainNormal);
      yawQuat.setFromAxisAngle(terrainNormal, yaw);
      dummy.position.set(x, y - sink, z);
      dummy.quaternion.copy(alignQuat).premultiply(yawQuat);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      const tone = randRange(rand, 0.78, 1.08);
      const moss = rand() < 0.42 ? 0.05 : 0;
      color.setRGB(tone * 1.02, tone * 0.98 + moss, tone * 0.90);
      midStoneLayer.add(dummy.matrix, color);
      placedMidSlopeStones++;
    }

    shadowGroups.midSlopeStones = midStoneLayer.finalize();
  }

  const stats = {
    treeCount: placedTrees,
    grassFernCount: placedFerns,
    edgeTuftCount: placedEdgeTufts,
    midSlopeFloraCount: placedMidSlopeFlora,
    bushCount: placedBushes,
    stoneCount: placedStones,
    midSlopeStoneCount: placedMidSlopeStones,
    pebbleCount: placedPebbles,
    edgeStoneCount: placedEdgeStones,
    mossyRockCount: placedMossyRocks,
    rootCount: placedRoots,
    branchCount: placedBranches,
    twigCount: placedTwigs,
    pineConeCount: placedPineCones,
    surfaceCobbleCount: placedSurfaceCobbles,
    waterBarCount: placedWaterBars,
    surfaceRootletCount: placedSurfaceRootlets,
    aoDecalCount,
    totalInstances:
      placedTrees +
      placedFerns +
      placedEdgeTufts +
      placedMidSlopeFlora +
      placedBushes +
      placedStones +
      placedMidSlopeStones +
      placedPebbles +
      placedEdgeStones +
      placedMossyRocks +
      placedRoots +
      placedBranches +
      placedTwigs +
      placedPineCones +
      placedSurfaceCobbles +
      placedWaterBars +
      placedSurfaceRootlets +
      aoDecalCount,
    meshCount: meshes.length,
    drawCalls: meshes.length,
    chunkCount,
    zRange: [zMin, zMax],
    courseLength: cfg.courseLength,
    terrainHalfWidth,
    lengthScale: Number(lengthScale.toFixed(3)),
    sceneryStyle: { ...sceneryStyle },
    seed,
    shadowQuality: currentShadowQuality,
  };

  let disposed = false;

  /**
   * Updates the live directional sun vector used by the conifer foliage wrap-diffuse
   * and backlit translucency shader uniform (`uSunDir`).
   */
  function setSunDirection(dir, sunColor = null) {
    if (disposed || !dir) return;
    const x = Number(dir.x);
    const y = Number(dir.y);
    const z = Number(dir.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (x * x + y * y + z * z < 1e-8) return;
    foliageSunUniform.value.set(x, y, z).normalize();
    if (sunColor && foliageSunColorUniform.value?.copy) {
      foliageSunColorUniform.value.copy(sunColor);
    }
    for (let i = 0; i < tslFoliageMats.length; i++) {
      const u = tslFoliageMats[i]?.uniforms;
      if (u?.uSunDir) u.uSunDir.value.copy(foliageSunUniform.value);
      if (u?.uSunColor && sunColor) u.uSunColor.value.copy(foliageSunColorUniform.value);
    }
  }

  /**
   * Smart shadow quality gating for desktop vs mobile/integrated GPUs.
   * - 'ultra':  same castShadow set as 'high' plus backlit foliage SSS enabled (uUltraSss = 1.0).
   * - 'high':   trees, large granite boulders, mossy rocks, and bushes cast shadows;
   *             tiny ground clutter (branches, roots, pebbles, ferns) stay castShadow = false.
   * - 'medium': ONLY trees (trunks + foliage) cast shadows; all small stones, mossy rocks,
   *             roots, branches, bushes, and ferns disable castShadow while keeping receiveShadow.
   * - 'low':    disable castShadow on all scenery clutter & trees (receiveShadow preserved).
   */
  function setShadowQuality(quality) {
    if (disposed) return currentShadowQuality;
    const q = normalizeShadowQuality(quality);
    currentShadowQuality = q;
    stats.shadowQuality = q;
    ultraSssUniform.value = q === 'ultra' ? 1.0 : 0.0;

    const allow = castShadows;
    const setCast = (target, enabled) => {
      if (!target) return;
      const flag = Boolean(enabled);
      if (Array.isArray(target)) {
        for (let i = 0; i < target.length; i++) {
          if (target[i]) target[i].castShadow = flag;
        }
      } else {
        target.castShadow = flag;
      }
    };
    const setVisible = (target, enabled) => {
      if (!target) return;
      const flag = Boolean(enabled);
      if (Array.isArray(target)) {
        for (let i = 0; i < target.length; i++) {
          if (target[i]) target[i].visible = flag;
        }
      } else {
        target.visible = flag;
      }
    };

    if (q === 'ultra' || q === 'high') {
      setCast(shadowGroups.trunks, allow);
      setCast(shadowGroups.foliage, allow);
      setCast(shadowGroups.foliageB, allow);
      setCast(shadowGroups.stones, allow);
      setCast(shadowGroups.mossyRocks, allow);
      setCast(shadowGroups.bushes, false);
      setCast(shadowGroups.ferns, false);
      setCast(shadowGroups.edgeTufts, false);
      setCast(shadowGroups.midSlopeFlora, false);
      setCast(shadowGroups.pebbles, false);
      setCast(shadowGroups.edgeStones, false);
      setCast(shadowGroups.midSlopeStones, false);
      setCast(shadowGroups.roots, false);
      setCast(shadowGroups.branches, false);
      setCast(shadowGroups.twigs, false);
      setCast(shadowGroups.pineCones, false);
      setCast(shadowGroups.surfaceCobbles, false);
      setCast(shadowGroups.waterBars, false);
      setCast(shadowGroups.surfaceRootlets, false);
      setCast(shadowGroups.ao, false);
      setVisible(shadowGroups.midSlopeFlora, true);
      setVisible(shadowGroups.midSlopeStones, true);
      setVisible(shadowGroups.surfaceCobbles, true);
      setVisible(shadowGroups.waterBars, true);
      setVisible(shadowGroups.surfaceRootlets, true);
    } else if (q === 'medium') {
      setCast(shadowGroups.trunks, allow);
      setCast(shadowGroups.foliage, allow);
      setCast(shadowGroups.foliageB, allow);
      setCast(shadowGroups.stones, false);
      setCast(shadowGroups.mossyRocks, false);
      setCast(shadowGroups.bushes, false);
      setCast(shadowGroups.ferns, false);
      setCast(shadowGroups.edgeTufts, false);
      setCast(shadowGroups.midSlopeFlora, false);
      setCast(shadowGroups.pebbles, false);
      setCast(shadowGroups.edgeStones, false);
      setCast(shadowGroups.midSlopeStones, false);
      setCast(shadowGroups.roots, false);
      setCast(shadowGroups.branches, false);
      setCast(shadowGroups.twigs, false);
      setCast(shadowGroups.pineCones, false);
      setCast(shadowGroups.surfaceCobbles, false);
      setCast(shadowGroups.waterBars, false);
      setCast(shadowGroups.surfaceRootlets, false);
      setCast(shadowGroups.ao, false);
      setVisible(shadowGroups.midSlopeFlora, true);
      setVisible(shadowGroups.midSlopeStones, true);
      setVisible(shadowGroups.surfaceCobbles, true);
      setVisible(shadowGroups.waterBars, true);
      setVisible(shadowGroups.surfaceRootlets, false);
    } else {
      // 'low'
      setCast(shadowGroups.trunks, false);
      setCast(shadowGroups.foliage, false);
      setCast(shadowGroups.foliageB, false);
      setCast(shadowGroups.stones, false);
      setCast(shadowGroups.mossyRocks, false);
      setCast(shadowGroups.bushes, false);
      setCast(shadowGroups.ferns, false);
      setCast(shadowGroups.edgeTufts, false);
      setCast(shadowGroups.midSlopeFlora, false);
      setCast(shadowGroups.pebbles, false);
      setCast(shadowGroups.edgeStones, false);
      setCast(shadowGroups.midSlopeStones, false);
      setCast(shadowGroups.roots, false);
      setCast(shadowGroups.branches, false);
      setCast(shadowGroups.twigs, false);
      setCast(shadowGroups.pineCones, false);
      setCast(shadowGroups.surfaceCobbles, false);
      setCast(shadowGroups.waterBars, false);
      setCast(shadowGroups.surfaceRootlets, false);
      setCast(shadowGroups.ao, false);
      setVisible(shadowGroups.midSlopeFlora, true);
      setVisible(shadowGroups.midSlopeStones, false);
      setVisible(shadowGroups.surfaceCobbles, false);
      setVisible(shadowGroups.waterBars, true);
      setVisible(shadowGroups.surfaceRootlets, false);
    }

    return q;
  }

  // Apply initial shadow gating cleanly
  setShadowQuality(currentShadowQuality);

  function dispose() {
    if (disposed) return;
    disposed = true;

    for (const mesh of meshes) {
      if (mesh && mesh.parent) mesh.parent.remove(mesh);
      if (mesh && typeof mesh.dispose === 'function') mesh.dispose();
    }

    const disposedGeos = new Set();
    for (const geo of geometries) {
      if (geo && !disposedGeos.has(geo)) {
        disposedGeos.add(geo);
        if (typeof geo.dispose === 'function') geo.dispose();
      }
    }

    const disposedMats = new Set();
    for (const mat of materials) {
      if (mat && !disposedMats.has(mat)) {
        disposedMats.add(mat);
        if (typeof mat.dispose === 'function') mat.dispose();
      }
    }

    const disposedTex = new Set();
    for (const tex of textures) {
      if (tex && !disposedTex.has(tex)) {
        disposedTex.add(tex);
        if (typeof tex.dispose === 'function') tex.dispose();
      }
    }

    meshes.length = 0;
    geometries.length = 0;
    materials.length = 0;
    textures.length = 0;
    aoPlacements.length = 0;
    for (const key of Object.keys(shadowGroups)) {
      shadowGroups[key] = null;
    }
    if (typeof group.clear === 'function') group.clear();
  }

  /**
   * Updates GPU wind sway uniforms with zero per-frame allocations.
   */
  function updateLivingWorld(elapsedSec, windStrength = 1.0) {
    if (disposed) return;
    if (Number.isFinite(elapsedSec)) {
      windUniforms.uWindTime.value = elapsedSec;
    }
    if (Number.isFinite(windStrength)) {
      windUniforms.uWindStrength.value = Math.max(0, windStrength);
    }
    for (let i = 0; i < tslFoliageMats.length; i++) {
      const u = tslFoliageMats[i]?.uniforms;
      if (u?.uTime) u.uTime.value = windUniforms.uWindTime.value;
      if (u?.uWindStrength) u.uWindStrength.value = windUniforms.uWindStrength.value;
    }
  }

  /**
   * Returns diagnostic info about the active Living World wind-sway layers.
   */
  function getLivingWorldInfo() {
    return {
      windTime: windUniforms.uWindTime.value,
      windStrength: windUniforms.uWindStrength.value,
      layerCount: windSwayLayers.length,
      layers: windSwayLayers.map((layer) => ({ ...layer })),
      disposed,
    };
  }

  return { group, stats, setShadowQuality, setSunDirection, updateLivingWorld, getLivingWorldInfo, dispose };
}
