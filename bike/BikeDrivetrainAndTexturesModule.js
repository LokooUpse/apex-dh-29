/**
 * BikeDrivetrainAndTexturesModule.js
 * Hyper-detailed 3D Downhill Mountain Bike (DH MTB)
 * Procedural Multi-Channel PBR Texture Suite & Drivetrain/Pedals Module
 *
 * Coordinate System (meters, right-handed Y-up):
 *   Ground plane: y = 0.000
 *   Forward:      +Z
 *   Up:           +Y
 *   Rider Left:   +X
 *   Rider Right:  -X (Driveside: chainring, chain, chainguide, derailleur)
 *
 * Exact Anchor Coordinates:
 *   Bottom Bracket (BB) Center: (0, 0.345, -0.200), shell width 83 mm (-0.0415..+0.0415)
 *   Chainline:                  x = -0.056 (36T narrow-wide, pitch radius = 0.074 m)
 *   Crank Arm Length:           0.165 m, outer faces x = ±0.088, spindles ±0.090..±0.185
 *   Rear Axle / Cassette:       (0, 0.370, -0.640), active cog x = -0.056, R = 0.036 m
 *   Derailleur Hanger:          (-0.086, 0.352, -0.648)
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// Deterministic PRNG & Tileable Noise Helpers
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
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

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function hash2DPeriodic(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}

function tileableValueNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const n00 = hash2DPeriodic(ix, iy, period, seed);
  const n10 = hash2DPeriodic(ix + 1, iy, period, seed);
  const n01 = hash2DPeriodic(ix, iy + 1, period, seed);
  const n11 = hash2DPeriodic(ix + 1, iy + 1, period, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function tileableFBM(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function createCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function configureTexture(THREE, tex, { srgb = false, repeatX = 1, repeatY = 1, anisotropy = 8 } = {}) {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function canvasToTexture(THREE, canvas, opts) {
  return configureTexture(THREE, new THREE.CanvasTexture(canvas), opts);
}

// ---------------------------------------------------------------------------
// Sobel Normal Map Generator (exported helper)
// ---------------------------------------------------------------------------

/**
 * Generates a tangent-space normal map THREE.CanvasTexture from a grayscale
 * height canvas using a wrapped 3x3 Sobel gradient filter (seamlessly tileable).
 */
export function makeNormalMapFromHeight(THREE, heightCanvas, strength = 2.0, repeatX = 1, repeatY = 1) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d', { willReadFrequently: true });
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = createCanvas(w, h);
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  const sample = (x, y) => {
    const wx = (x + w) % w;
    const wy = (y + h) % h;
    return srcData[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const gx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -gx * strength;
      let ny = -gy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return canvasToTexture(THREE, outCanvas, { srgb: false, repeatX, repeatY });
}

// ---------------------------------------------------------------------------
// Internal Texture Builders
// ---------------------------------------------------------------------------

function buildCarbonWeaveCanvases(size = 1024, cells = 64) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);
  const metal = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');
  const mCtx = metal.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const mImg = mCtx.createImageData(size, size);

  const cellPx = size / cells;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cellPx);
      const cy = Math.floor(y / cellPx);
      const lx = (x % cellPx) / cellPx;
      const ly = (y % cellPx) / cellPx;

      // True 2x2 diagonal twill weave pattern:
      // (cx + cy) % 4 < 2 => horizontal warp tow over; else vertical weft tow over
      const isHoriz = ((cx + cy) & 3) < 2;

      const across = isHoriz ? ly : lx;
      const along = isHoriz ? lx : ly;

      // Crowned tow cross-section with crisp resin valley between tows
      const archAcross = Math.sin(across * Math.PI);
      const towCrown = Math.pow(clamp(archAcross, 0, 1), 0.55);

      // Gentle undulation as tow ducks under/over adjacent tows
      const phaseOffset = ((cx + cy) & 1) === 0 ? 0.25 : 0.75;
      const waveAlong = 0.76 + 0.24 * Math.sin((along * 0.5 + phaseOffset) * Math.PI);

      // Individual 3K carbon filament micro-lines along the tow
      const filament = Math.sin(across * Math.PI * 18) * 0.5 + 0.5;
      const filamentMicro = 0.86 + 0.14 * filament;

      // Resin gap darkening between cells
      const edgeGap = Math.min(across, 1 - across);
      const gapAO = edgeGap < 0.06 ? edgeGap / 0.06 : 1.0;

      const hVal = clamp(towCrown * waveAlong * (0.9 + 0.1 * filament) * gapAO, 0, 1);

      // Directional anisotropic sheen contrast between warp and weft tows
      const dirSheen = isHoriz ? 1.06 : 0.78;
      const baseTone = 34 + hVal * 52 * dirSheen * filamentMicro;
      const coolTint = isHoriz ? 4 : 8;

      const u = x / size;
      const v = y / size;
      const microVar = tileableValueNoise(u, v, 24, 101) * 4;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = clamp(Math.round(baseTone + microVar), 0, 255);
      aImg.data[idx + 1] = clamp(Math.round(baseTone + 2 + microVar), 0, 255);
      aImg.data[idx + 2] = clamp(Math.round(baseTone + coolTint + microVar), 0, 255);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(hVal * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      // Alternating weave roughness (resin valleys smoother, weft/warp sheen alternates)
      const rVal = clamp((isHoriz ? 0.30 : 0.44) + (1 - hVal) * 0.16 + (1 - filament) * 0.05, 0.22, 0.80);
      const rg = Math.round(rVal * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;

      const mVal = clamp((isHoriz ? 0.28 : 0.14) * towCrown * gapAO, 0.04, 0.36);
      const mg = Math.round(mVal * 255);
      mImg.data[idx] = mImg.data[idx + 1] = mImg.data[idx + 2] = mg;
      mImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);

  return { albedo, height, rough, metal };
}

function buildFrameLiveryCanvases(size = 1024) {
  const base = buildCarbonWeaveCanvases(size, 64);
  const aCtx = base.albedo.getContext('2d');
  const rCtx = base.rough.getContext('2d');
  const mCtx = base.metal.getContext('2d');
  const hCtx = base.height.getContext('2d');

  // Subtle matte lacquer wash over carbon base
  aCtx.fillStyle = 'rgba(14, 15, 18, 0.28)';
  aCtx.fillRect(0, 0, size, size);

  // Cohesive motorsport rose & brushed titanium-silver diagonal factory racing stripes
  aCtx.save();
  aCtx.translate(size * 0.5, size * 0.5);
  aCtx.rotate(-Math.PI / 5.2);

  // Main wide metallic motorsport rose panel
  aCtx.fillStyle = '#e862a8';
  aCtx.fillRect(-size * 0.9, -size * 0.16, size * 1.8, size * 0.20);

  // Razor sharp brushed titanium-silver accent slash
  aCtx.fillStyle = '#aeb6c2';
  aCtx.fillRect(-size * 0.9, size * 0.055, size * 1.8, size * 0.055);

  // Fine white technical pinstripes
  aCtx.fillStyle = 'rgba(245, 247, 250, 0.92)';
  aCtx.fillRect(-size * 0.9, -size * 0.176, size * 1.8, size * 0.009);
  aCtx.fillRect(-size * 0.9, size * 0.042, size * 1.8, size * 0.006);

  // Secondary micro carbon-reveal chevron band
  aCtx.fillStyle = 'rgba(18, 20, 24, 0.92)';
  for (let i = -8; i < 8; i++) {
    aCtx.beginPath();
    const ox = i * 110;
    aCtx.moveTo(ox, size * 0.125);
    aCtx.lineTo(ox + 48, size * 0.125);
    aCtx.lineTo(ox + 26, size * 0.16);
    aCtx.lineTo(ox - 22, size * 0.16);
    aCtx.closePath();
    aCtx.fill();
  }

  // Painted stripe roughness (slightly glossier painted finish than raw matte carbon)
  rCtx.save();
  rCtx.translate(size * 0.5, size * 0.5);
  rCtx.rotate(-Math.PI / 5.2);
  rCtx.fillStyle = 'rgba(72, 72, 72, 0.85)';
  rCtx.fillRect(-size * 0.9, -size * 0.176, size * 1.8, size * 0.29);
  rCtx.restore();

  // Slightly raised paint edge in height map for subtle clear-over-decal relief
  hCtx.save();
  hCtx.translate(size * 0.5, size * 0.5);
  hCtx.rotate(-Math.PI / 5.2);
  hCtx.fillStyle = 'rgba(185, 185, 185, 0.35)';
  hCtx.fillRect(-size * 0.9, -size * 0.176, size * 1.8, size * 0.29);
  hCtx.restore();

  // Crisp white factory micro-stencils along stripe
  aCtx.font = 'bold 54px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  aCtx.fillStyle = '#f8f9fb';
  aCtx.letterSpacing = '6px';
  aCtx.fillText('APEX DH-29 // CARBON', -330, -40);

  aCtx.font = 'bold 20px monospace';
  aCtx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  aCtx.fillText('FACTORY RACE CHASSIS  •  203MM TRAVEL  •  HI-MOD 3K TWILL', -326, 20);
  aCtx.restore();

  // Reduce metalness across decal zone
  mCtx.save();
  mCtx.translate(size * 0.5, size * 0.5);
  mCtx.rotate(-Math.PI / 5.2);
  mCtx.fillStyle = 'rgba(20, 20, 20, 0.78)';
  mCtx.fillRect(-size * 0.9, -size * 0.176, size * 1.8, size * 0.29);
  mCtx.restore();

  // Subtle dried trail mud flecks & dust mist wear
  const rand = mulberry32(4409);
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 3.8;
    const isDust = rand() > 0.35;
    const alpha = isDust ? 0.08 + rand() * 0.14 : 0.18 + rand() * 0.28;
    const cr = isDust ? 148 + Math.floor(rand() * 25) : 96 + Math.floor(rand() * 24);
    const cg = isDust ? 124 + Math.floor(rand() * 20) : 74 + Math.floor(rand() * 18);
    const cb = isDust ? 92 + Math.floor(rand() * 18) : 52 + Math.floor(rand() * 14);

    aCtx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
    aCtx.beginPath();
    aCtx.ellipse(x, y, r, r * (0.55 + rand() * 0.85), rand() * Math.PI, 0, Math.PI * 2);
    aCtx.fill();

    // Dust makes surface much rougher (matte)
    rCtx.fillStyle = `rgba(232,232,232,${(alpha * 1.4).toFixed(3)})`;
    rCtx.beginPath();
    rCtx.arc(x, y, r * 1.25, 0, Math.PI * 2);
    rCtx.fill();

    if (!isDust) {
      hCtx.fillStyle = `rgba(240,240,240,${(alpha * 0.5).toFixed(3)})`;
      hCtx.beginPath();
      hCtx.arc(x, y, r * 0.9, 0, Math.PI * 2);
      hCtx.fill();
    }
  }

  return base;
}

function buildCNCAlloyCanvases(size, baseRGB, {
  roughBase = 0.28,
  roughVar = 0.10,
  metalBase = 0.90,
  millingArcs = true,
  verticalPolish = false,
  flake = false,
  dustSpecks = 0,
  seed = 100
} = {}) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);
  const metal = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');
  const mCtx = metal.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const mImg = mCtx.createImageData(size, size);

  const rand = mulberry32(seed);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Fine directional brushed grain (vertical for stanchions, horizontal for machined blocks)
      const streak = verticalPolish
        ? tileableValueNoise(u, v * 0.15, 192, seed + 3) * 0.65 + tileableValueNoise(u, v * 0.05, 64, seed + 7) * 0.35
        : tileableValueNoise(u * 0.12, v, 192, seed + 3) * 0.65 + tileableValueNoise(u * 0.04, v, 64, seed + 7) * 0.35;

      // Subtle overlapping CNC end-mill toolpath arcs
      let arcRelief = 0;
      if (millingArcs) {
        const dx = (u - 0.5) * 2;
        const dy = ((v * 2) % 1) - 0.5;
        const d1 = Math.hypot(dx, dy);
        arcRelief = Math.sin(d1 * 210) * 0.12;
      }

      const fbm = tileableFBM(u, v, 8, 3, seed + 19);
      const hVal = clamp(0.5 + (streak - 0.5) * 0.45 + arcRelief + (fbm - 0.5) * 0.15, 0, 1);

      const shade = 0.86 + hVal * 0.28;
      let flakeBoost = 0;
      if (flake) {
        const fn = hash2DPeriodic(x, y, size, seed + 91);
        if (fn > 0.965) flakeBoost = 24;
      }

      const idx = (y * size + x) * 4;
      aImg.data[idx] = clamp(Math.round(baseRGB[0] * shade + flakeBoost), 0, 255);
      aImg.data[idx + 1] = clamp(Math.round(baseRGB[1] * shade + flakeBoost), 0, 255);
      aImg.data[idx + 2] = clamp(Math.round(baseRGB[2] * shade + flakeBoost), 0, 255);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(hVal * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rVal = clamp(roughBase + (0.5 - streak) * roughVar + (fbm - 0.5) * 0.05, 0.05, 0.95);
      const rg = Math.round(rVal * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;

      const mVal = clamp(metalBase + (hVal - 0.5) * 0.08, 0, 1);
      const mg = Math.round(mVal * 255);
      mImg.data[idx] = mImg.data[idx + 1] = mImg.data[idx + 2] = mg;
      mImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);

  if (dustSpecks > 0) {
    for (let i = 0; i < dustSpecks; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.6 + rand() * 2.2;
      const al = 0.07 + rand() * 0.14;
      aCtx.fillStyle = `rgba(155, 132, 102, ${al.toFixed(3)})`;
      aCtx.beginPath();
      aCtx.arc(x, y, r, 0, Math.PI * 2);
      aCtx.fill();

      rCtx.fillStyle = `rgba(220, 220, 220, ${(al * 1.4).toFixed(3)})`;
      rCtx.beginPath();
      rCtx.arc(x, y, r * 1.15, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  return { albedo, height, rough, metal };
}

function buildTireRubberCanvases(size = 1024) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Micro-grain vulcanized rubber + mold seam stipple
      const grain = tileableFBM(u, v, 32, 4, 307);
      const stipple = tileableValueNoise(u, v, 128, 311);

      // Diagonal micro-siping grooves across knobs
      const sipePhase = ((u * 24 + v * 12) % 1);
      const sipeDip = (sipePhase < 0.065) ? 0.25 : 1.0;

      // Dried ochre/brown trail dust settled in micro-recesses
      const dustMask = clamp(tileableFBM(u, v, 12, 4, 419) * 1.4 - 0.52 + (1 - sipeDip) * 0.45, 0, 1);

      const hVal = clamp((0.45 + grain * 0.35 + stipple * 0.20) * sipeDip, 0, 1);

      const baseR = 24 + hVal * 16;
      const baseG = 25 + hVal * 16;
      const baseB = 27 + hVal * 17;

      const dustR = 132;
      const dustG = 105;
      const dustB = 72;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round(baseR + (dustR - baseR) * dustMask * 0.55);
      aImg.data[idx + 1] = Math.round(baseG + (dustG - baseG) * dustMask * 0.55);
      aImg.data[idx + 2] = Math.round(baseB + (dustB - baseB) * dustMask * 0.55);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(hVal * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      // Rubber matte ~0.82, dried dust ultra-matte ~0.97
      const rVal = clamp(0.78 + grain * 0.10 + dustMask * 0.16, 0.72, 0.99);
      const rg = Math.round(rVal * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return { albedo, height, rough };
}

function buildTireSidewallCanvases(size = 1024) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');

  // Diagonal 60TPI casing cord weave
  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const cord1 = Math.sin((u * 96 + v * 96) * Math.PI * 2) * 0.5 + 0.5;
      const cord2 = Math.sin((u * 96 - v * 96) * Math.PI * 2) * 0.5 + 0.5;
      const weave = 0.7 * Math.max(cord1, cord2) + 0.3 * tileableValueNoise(u, v, 32, 503);
      const dustBand = clamp(1.0 - Math.abs(v - 0.85) * 4.5, 0, 1) * tileableFBM(u, v, 10, 3, 509);

      const idx = (y * size + x) * 4;
      const base = 24 + weave * 14;
      aImg.data[idx] = Math.round(base + (128 - base) * dustBand * 0.45);
      aImg.data[idx + 1] = Math.round(base + 1 + (102 - base) * dustBand * 0.45);
      aImg.data[idx + 2] = Math.round(base + 3 + (70 - base) * dustBand * 0.45);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(weave * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rg = Math.round(clamp(0.84 + dustBand * 0.14, 0.75, 0.99) * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Bold yellow/white race tire graphics
  aCtx.save();
  aCtx.textAlign = 'center';
  aCtx.textBaseline = 'middle';

  // Top hot-patch
  aCtx.fillStyle = '#f5c400';
  aCtx.font = 'italic 900 58px "Arial Black", Impact, sans-serif';
  aCtx.fillText('GRAVITY PRO', size * 0.5, size * 0.30);

  aCtx.fillStyle = '#f4f6f8';
  aCtx.font = 'bold 34px "Arial Narrow", Arial, sans-serif';
  aCtx.fillText('29x2.50  //  3C MAXXGRIP  //  DH CASING', size * 0.5, size * 0.38);

  // Lower mirror hot-patch for radial legibility
  aCtx.fillStyle = '#f5c400';
  aCtx.font = 'italic 900 44px "Arial Black", Impact, sans-serif';
  aCtx.fillText('GRAVITY PRO // 29x2.50 // 3C MAXXGRIP', size * 0.5, size * 0.68);
  aCtx.restore();

  // Slightly raised rubber molding for lettering
  hCtx.save();
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'middle';
  hCtx.fillStyle = 'rgba(255,255,255,0.45)';
  hCtx.font = 'italic 900 58px "Arial Black", Impact, sans-serif';
  hCtx.fillText('GRAVITY PRO', size * 0.5, size * 0.30);
  hCtx.font = 'bold 34px "Arial Narrow", Arial, sans-serif';
  hCtx.fillText('29x2.50  //  3C MAXXGRIP  //  DH CASING', size * 0.5, size * 0.38);
  hCtx.restore();

  return { albedo, height, rough };
}

function buildGripRubberCanvases(size = 512) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Top half waffle ribs, bottom half micro-diamond knurl (classic MTB lock-on grip!)
      let hVal;
      if (v < 0.45) {
        const wx = Math.abs(((u * 16) % 1) - 0.5) * 2;
        const wy = Math.abs(((v * 14) % 1) - 0.5) * 2;
        const rib = Math.min(wx, wy);
        hVal = rib < 0.36 ? 0.96 - rib * 0.5 : 0.14;
      } else {
        // Tactile 45-degree diamond pyramids
        const d1 = ((u * 28 + v * 28) % 1);
        const d2 = ((u * 28 - v * 28 + 28) % 1);
        const py1 = 1 - Math.abs(d1 - 0.5) * 2;
        const py2 = 1 - Math.abs(d2 - 0.5) * 2;
        hVal = 0.12 + Math.min(py1, py2) * 0.88;
      }

      // Soft rubber compound dust darkening in recesses (lifted so grips never crush in shadow)
      const base = 32 + hVal * 34;
      const micro = tileableValueNoise(u, v, 64, 701) * 6;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round(base + micro);
      aImg.data[idx + 1] = Math.round(base + 2 + micro);
      aImg.data[idx + 2] = Math.round(base + 4 + micro);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(clamp(hVal, 0, 1) * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rg = Math.round(clamp(0.76 + (1 - hVal) * 0.16, 0.68, 0.94) * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return { albedo, height, rough };
}

function buildRotorSteelCanvases(size = 512) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);
  const metal = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');
  const mCtx = metal.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const mImg = mCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / size) - 0.5;
      const dy = (y / size) - 0.5;
      const rad = Math.hypot(dx, dy) * 2.0; // 0 center .. 1 edge
      const ang = Math.atan2(dy, dx);

      // Concentric brake pad wear scoring
      const ring1 = Math.sin(rad * 185) * 0.5 + 0.5;
      const ring2 = Math.sin(rad * 430 + 1.4) * 0.5 + 0.5;
      const angVar = Math.sin(ang * 24 + rad * 40) * 0.06;
      const groove = ring1 * 0.55 + ring2 * 0.35 + 0.10 + angVar;

      // Subtle straw/blue heat-tempering tint on heavy braking track
      const heatBand = clamp(1.0 - Math.abs(rad - 0.78) * 5.2, 0, 1);
      const blueBand = clamp(1.0 - Math.abs(rad - 0.68) * 7.0, 0, 1);

      const base = 178 + groove * 42;
      const r = clamp(Math.round(base + heatBand * 22 - blueBand * 16), 0, 255);
      const g = clamp(Math.round(base + heatBand * 8 - blueBand * 6), 0, 255);
      const b = clamp(Math.round(base - heatBand * 28 + blueBand * 26), 0, 255);

      const idx = (y * size + x) * 4;
      aImg.data[idx] = r;
      aImg.data[idx + 1] = g;
      aImg.data[idx + 2] = b;
      aImg.data[idx + 3] = 255;

      const hg = Math.round(clamp(groove, 0, 1) * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rVal = clamp(0.16 + (1 - groove) * 0.18 + heatBand * 0.08, 0.10, 0.45);
      const rg = Math.round(rVal * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;

      const mg = Math.round(clamp(0.94 - heatBand * 0.06, 0.82, 0.98) * 255);
      mImg.data[idx] = mImg.data[idx + 1] = mImg.data[idx + 2] = mg;
      mImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);

  return { albedo, height, rough, metal };
}

function buildRubberArmorCanvases(size = 512) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      // Molded horizontal shock-absorbing ribs
      const ribWave = Math.sin(v * Math.PI * 2 * 18) * 0.5 + 0.5;
      const rib = Math.pow(ribWave, 0.45);
      const grain = tileableFBM(u, v, 24, 3, 811);
      const dust = clamp((1 - rib) * 0.65 * tileableFBM(u, v, 10, 3, 821), 0, 1);

      const hVal = clamp(rib * 0.82 + grain * 0.18, 0, 1);
      const base = 24 + hVal * 16;

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round(base + (120 - base) * dust * 0.45);
      aImg.data[idx + 1] = Math.round(base + 1 + (100 - base) * dust * 0.45);
      aImg.data[idx + 2] = Math.round(base + 3 + (74 - base) * dust * 0.45);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(hVal * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rg = Math.round(clamp(0.76 + (1 - rib) * 0.14 + dust * 0.08, 0.68, 0.98) * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return { albedo, height, rough };
}

function buildSaddleLeatherCanvases(size = 512) {
  const albedo = createCanvas(size, size);
  const height = createCanvas(size, size);
  const rough = createCanvas(size, size);

  const aCtx = albedo.getContext('2d');
  const hCtx = height.getContext('2d');
  const rCtx = rough.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const hImg = hCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const grid = 26;
  const cell = size / grid;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;

      const grain = tileableFBM(u, v, 30, 3, 907);

      // Edge Kevlar abrasion reinforcement bands
      const isKevlar = u < 0.16 || u > 0.84;

      let hVal;
      let baseR;
      let baseG;
      let baseB;
      let rVal;

      if (isKevlar) {
        const kw = Math.sin((u * 80 + v * 80) * Math.PI * 2) * 0.5 + 0.5;
        const kw2 = Math.sin((u * 80 - v * 80) * Math.PI * 2) * 0.5 + 0.5;
        hVal = 0.3 + Math.max(kw, kw2) * 0.65;
        baseR = 32 + hVal * 26;
        baseG = 33 + hVal * 24;
        baseB = 34 + hVal * 20;
        rVal = 0.72 + (1 - hVal) * 0.16;
      } else {
        // Staggered micro-perforated racing leather dots
        const row = Math.floor(y / cell);
        const shiftX = (row % 2) * (cell * 0.5);
        const lx = ((x + shiftX) % cell) / cell - 0.5;
        const ly = (y % cell) / cell - 0.5;
        const d = Math.hypot(lx, ly);
        const hole = d < 0.21 ? 0.0 : d < 0.27 ? (d - 0.21) / 0.06 : 1.0;

        hVal = clamp((0.68 + grain * 0.22) * hole + 0.08 * (1 - hole), 0, 1);
        baseR = (22 + grain * 14) * (0.45 + 0.55 * hole);
        baseG = (22 + grain * 13) * (0.45 + 0.55 * hole);
        baseB = (25 + grain * 14) * (0.45 + 0.55 * hole);
        rVal = 0.56 + grain * 0.16 + (1 - hole) * 0.35;
      }

      const idx = (y * size + x) * 4;
      aImg.data[idx] = Math.round(baseR);
      aImg.data[idx + 1] = Math.round(baseG);
      aImg.data[idx + 2] = Math.round(baseB);
      aImg.data[idx + 3] = 255;

      const hg = Math.round(clamp(hVal, 0, 1) * 255);
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hg;
      hImg.data[idx + 3] = 255;

      const rg = Math.round(clamp(rVal, 0.35, 0.96) * 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rg;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return { albedo, height, rough };
}

// ---------------------------------------------------------------------------
// Public API 1: createBikePBRTextures(THREE)
// ---------------------------------------------------------------------------

export function createBikePBRTextures(THREE) {
  // 1. 3K Twill Carbon Fiber Weave (1024x1024)
  const carbon = buildCarbonWeaveCanvases(1024, 64);
  const carbonMat = new THREE.MeshPhysicalMaterial({
    map: canvasToTexture(THREE, carbon.albedo, { srgb: true, repeatX: 3, repeatY: 3 }),
    normalMap: makeNormalMapFromHeight(THREE, carbon.height, 2.2, 3, 3),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: canvasToTexture(THREE, carbon.rough, { srgb: false, repeatX: 3, repeatY: 3 }),
    metalnessMap: canvasToTexture(THREE, carbon.metal, { srgb: false, repeatX: 3, repeatY: 3 }),
    roughness: 1.0,
    metalness: 1.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.45
  });

  // 2. Factory DH Race Livery (1024x1024)
  const livery = buildFrameLiveryCanvases(1024);
  const frameLiveryMat = new THREE.MeshPhysicalMaterial({
    map: canvasToTexture(THREE, livery.albedo, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, livery.height, 1.9, 1, 1),
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: canvasToTexture(THREE, livery.rough, { srgb: false, repeatX: 1, repeatY: 1 }),
    metalnessMap: canvasToTexture(THREE, livery.metal, { srgb: false, repeatX: 1, repeatY: 1 }),
    roughness: 1.0,
    metalness: 1.0,
    clearcoat: 0.52,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.25
  });

  // 3. CNC Machined Satin Gunmetal-Titanium Alloy (#485160)
  const anoBlk = buildCNCAlloyCanvases(512, [72, 81, 96], {
    roughBase: 0.32, roughVar: 0.08, metalBase: 0.84, millingArcs: true, seed: 11
  });
  const anodizedBlackMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, anoBlk.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, anoBlk.height, 1.6, 2, 2),
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: canvasToTexture(THREE, anoBlk.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalnessMap: canvasToTexture(THREE, anoBlk.metal, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.45
  });

  // 4. CNC Anodized Metallic Motorsport Rose Alloy (#e862a8)
  const anoRed = buildCNCAlloyCanvases(512, [232, 98, 168], {
    roughBase: 0.30, roughVar: 0.08, metalBase: 0.86, millingArcs: true, seed: 23
  });
  const anodizedRedMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, anoRed.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, anoRed.height, 1.5, 2, 2),
    normalScale: new THREE.Vector2(0.40, 0.40),
    roughnessMap: canvasToTexture(THREE, anoRed.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalnessMap: canvasToTexture(THREE, anoRed.metal, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.35
  });

  // 5. CNC Anodized Satin Slate-Titanium Alloy (#566070)
  const anoBlue = buildCNCAlloyCanvases(512, [86, 96, 112], {
    roughBase: 0.34, roughVar: 0.08, metalBase: 0.84, millingArcs: true, seed: 37
  });
  const anodizedBlueMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, anoBlue.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, anoBlue.height, 1.5, 2, 2),
    normalScale: new THREE.Vector2(0.38, 0.38),
    roughnessMap: canvasToTexture(THREE, anoBlue.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalnessMap: canvasToTexture(THREE, anoBlue.metal, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.40
  });

  // 6. Satin Gunmetal-Titanium Structural Accent (#4a5464)
  const anoOrg = buildCNCAlloyCanvases(512, [74, 84, 100], {
    roughBase: 0.34, roughVar: 0.08, metalBase: 0.82, millingArcs: false, flake: true, dustSpecks: 100, seed: 53
  });
  const anodizedOrangeMat = new THREE.MeshPhysicalMaterial({
    map: canvasToTexture(THREE, anoOrg.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, anoOrg.height, 0.9, 2, 2),
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughnessMap: canvasToTexture(THREE, anoOrg.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalness: 0.82,
    roughness: 1.0,
    clearcoat: 0.55,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.40
  });

  // 7. CNC Anodized Warm Kashima-Gold Accent (#c99c4e)
  const anoGold = buildCNCAlloyCanvases(512, [201, 156, 78], {
    roughBase: 0.28, roughVar: 0.08, metalBase: 0.90, millingArcs: true, seed: 71
  });
  const anodizedGoldMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, anoGold.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, anoGold.height, 1.4, 2, 2),
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: canvasToTexture(THREE, anoGold.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalnessMap: canvasToTexture(THREE, anoGold.metal, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughness: 1.0,
    metalness: 1.0,
    envMapIntensity: 1.40
  });

  // 8. Kashima Gold Stanchion Coating (#c99c4e)
  const kashima = buildCNCAlloyCanvases(512, [201, 156, 78], {
    roughBase: 0.10, roughVar: 0.04, metalBase: 0.94, millingArcs: false, verticalPolish: true, seed: 89
  });
  const kashimaGoldMat = new THREE.MeshPhysicalMaterial({
    map: canvasToTexture(THREE, kashima.albedo, { srgb: true, repeatX: 2, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, kashima.height, 0.85, 2, 1),
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughnessMap: canvasToTexture(THREE, kashima.rough, { srgb: false, repeatX: 2, repeatY: 1 }),
    metalness: 0.94,
    roughness: 0.11,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.35
  });

  // 9. Vulcanized DH Tire Rubber + Trail Dust (1024x1024)
  const tire = buildTireRubberCanvases(1024);
  const tireRubberMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, tire.albedo, { srgb: true, repeatX: 4, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, tire.height, 2.8, 4, 2),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: canvasToTexture(THREE, tire.rough, { srgb: false, repeatX: 4, repeatY: 2 }),
    roughness: 1.0,
    metalness: 0.02
  });

  // 10. DH Tire Sidewall (1024x1024)
  const sidewall = buildTireSidewallCanvases(1024);
  const tireSidewallMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, sidewall.albedo, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, sidewall.height, 2.0, 1, 1),
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: canvasToTexture(THREE, sidewall.rough, { srgb: false, repeatX: 1, repeatY: 1 }),
    roughness: 1.0,
    metalness: 0.02
  });

  // 11. Tactile Waffle & Diamond Knurl Grip Rubber (512x512)
  const grip = buildGripRubberCanvases(512);
  const gripRubberMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, grip.albedo, { srgb: true, repeatX: 2, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, grip.height, 4.2, 2, 1),
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: canvasToTexture(THREE, grip.rough, { srgb: false, repeatX: 2, repeatY: 1 }),
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.65
  });

  // 12. Radial Brushed Brake Rotor Steel (512x512)
  const rotor = buildRotorSteelCanvases(512);
  const rotorSteelMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, rotor.albedo, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, rotor.height, 1.8, 1, 1),
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: canvasToTexture(THREE, rotor.rough, { srgb: false, repeatX: 1, repeatY: 1 }),
    metalnessMap: canvasToTexture(THREE, rotor.metal, { srgb: false, repeatX: 1, repeatY: 1 }),
    roughness: 1.0,
    metalness: 0.94
  });

  // 13. Brushed Raw Titanium / Silver Hardware (#aeb6c2)
  const ss = buildCNCAlloyCanvases(512, [174, 182, 194], {
    roughBase: 0.28, roughVar: 0.08, metalBase: 0.92, millingArcs: false, seed: 127
  });
  const stainlessMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, ss.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, ss.height, 1.2, 2, 2),
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: canvasToTexture(THREE, ss.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalness: 0.92,
    roughness: 0.28,
    envMapIntensity: 1.45
  });

  // 14. Machined Satin Titanium / Steel Cassette Cogs (#525b6a)
  const ti = buildCNCAlloyCanvases(512, [82, 91, 106], {
    roughBase: 0.34, roughVar: 0.10, metalBase: 0.86, millingArcs: true, seed: 149
  });
  const cassetteTitaniumMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, ti.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, ti.height, 1.7, 2, 2),
    normalScale: new THREE.Vector2(0.50, 0.50),
    roughnessMap: canvasToTexture(THREE, ti.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    metalness: 0.86,
    roughness: 1.0,
    envMapIntensity: 1.35
  });

  // 15. Molded Ribbed Frame Armor / Mudguard Rubber (512x512)
  const armor = buildRubberArmorCanvases(512);
  const rubberArmorMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, armor.albedo, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: makeNormalMapFromHeight(THREE, armor.height, 3.2, 2, 2),
    normalScale: new THREE.Vector2(0.90, 0.90),
    roughnessMap: canvasToTexture(THREE, armor.rough, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.65
  });

  // 16. Micro-Perforated Kevlar/Leather Race Saddle (512x512)
  const saddle = buildSaddleLeatherCanvases(512);
  const saddleLeatherMat = new THREE.MeshStandardMaterial({
    map: canvasToTexture(THREE, saddle.albedo, { srgb: true, repeatX: 1, repeatY: 1 }),
    normalMap: makeNormalMapFromHeight(THREE, saddle.height, 3.0, 1, 1),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: canvasToTexture(THREE, saddle.rough, { srgb: false, repeatX: 1, repeatY: 1 }),
    roughness: 1.0,
    metalness: 0.04,
    envMapIntensity: 0.65
  });

  return {
    carbonMat,
    frameLiveryMat,
    anodizedBlackMat,
    anodizedRedMat,
    anodizedBlueMat,
    anodizedOrangeMat,
    anodizedGoldMat,
    kashimaGoldMat,
    tireRubberMat,
    tireSidewallMat,
    gripRubberMat,
    rotorSteelMat,
    stainlessMat,
    cassetteTitaniumMat,
    rubberArmorMat,
    saddleLeatherMat
  };
}

// ---------------------------------------------------------------------------
// Geometry Helpers
// ---------------------------------------------------------------------------

/**
 * Creates a toothed gear/chainring/pulley geometry in the YZ plane, extruded along X.
 */
function createToothedRingGeometry(THREE, {
  teeth,
  pitchRadius,
  addendum = 0.0042,
  dedendum = 0.0048,
  thickness = 0.0038,
  bevelSize = 0.0007,
  innerHoleRadius = 0.015,
  cutoutCount = 0,
  cutoutInner = 0.024,
  cutoutOuter = 0.056,
  cutoutPadAngle = 0.16,
  narrowWide = false
}) {
  const shape = new THREE.Shape();
  const rOut = pitchRadius + addendum;
  const rRoot = pitchRadius - dedendum;
  const step = (Math.PI * 2) / teeth;

  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const isWide = narrowWide && (i % 2 === 0);
    const tipHalf = step * (isWide ? 0.165 : 0.125);
    const rootHalf = step * 0.255;

    const aRootL = a0 - rootHalf;
    const aTipL = a0 - tipHalf;
    const aTipR = a0 + tipHalf;
    const aRootR = a0 + rootHalf;

    const x0 = Math.cos(aRootL) * rRoot;
    const y0 = Math.sin(aRootL) * rRoot;
    if (i === 0) shape.moveTo(x0, y0);
    else shape.lineTo(x0, y0);

    shape.lineTo(Math.cos(aTipL) * rOut, Math.sin(aTipL) * rOut);
    shape.lineTo(Math.cos(aTipR) * rOut, Math.sin(aTipR) * rOut);
    shape.lineTo(Math.cos(aRootR) * rRoot, Math.sin(aRootR) * rRoot);
  }
  shape.closePath();

  // Center bore
  const centerHole = new THREE.Path();
  centerHole.absarc(0, 0, innerHoleRadius, 0, Math.PI * 2, true);
  shape.holes.push(centerHole);

  // Spider / lightening window cutouts
  if (cutoutCount > 0) {
    const sector = (Math.PI * 2) / cutoutCount;
    for (let i = 0; i < cutoutCount; i++) {
      const aStart = i * sector + cutoutPadAngle;
      const aEnd = (i + 1) * sector - cutoutPadAngle;
      const hole = new THREE.Path();
      const segs = 8;
      hole.moveTo(Math.cos(aStart) * cutoutOuter, Math.sin(aStart) * cutoutOuter);
      for (let s = 1; s <= segs; s++) {
        const a = aStart + ((aEnd - aStart) * s) / segs;
        hole.lineTo(Math.cos(a) * cutoutOuter, Math.sin(a) * cutoutOuter);
      }
      for (let s = segs; s >= 0; s--) {
        const a = aStart + ((aEnd - aStart) * s) / segs;
        hole.lineTo(Math.cos(a) * cutoutInner, Math.sin(a) * cutoutInner);
      }
      hole.closePath();
      shape.holes.push(hole);
    }
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 16
  });
  geo.center();
  // Rotate so gear disc lies in the YZ plane, thickness along X
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Creates a figure-8 bicycle chain link plate oriented along +Z, thickness along X.
 */
function createChainLinkPlateGeometry(THREE, pitch = 0.0127, rEnd = 0.0044, waist = 0.0031, thickness = 0.0012) {
  const half = pitch * 0.5;
  const s = new THREE.Shape();
  s.absarc(-half, 0, rEnd, Math.PI * 0.35, Math.PI * 1.65, false);
  s.quadraticCurveTo(0, -waist, half - rEnd * 0.45, -rEnd * 0.89);
  s.absarc(half, 0, rEnd, -Math.PI * 0.65, Math.PI * 0.65, false);
  s.quadraticCurveTo(0, waist, -half + rEnd * 0.45, rEnd * 0.89);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.00025,
    bevelSize: 0.00025,
    bevelSegments: 1,
    curveSegments: 10
  });
  geo.center();
  // Shape XY -> bike ZY so link lies along Z with thickness along X
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Builds a closed 2D chain centerline path in (z, y) coordinates with arc-length LUT.
 * Accurately traces:
 *   - 36T Chainring front wrap
 *   - Upper tension run straight to rear cassette cog top
 *   - Rear cassette cog rear wrap
 *   - Derailleur upper jockey pulley S-curve (front side of upper pulley)
 *   - Derailleur lower tension pulley wrap (rear + bottom)
 *   - Lower slack return straight to bottom of 36T chainring
 */
function buildChainArcLengthSampler(ringZ, ringY, ringR, cogZ, cogY, cogR, upZ, upY, upR, loZ, loY, loR) {
  const pts = [];

  const pushArc = (cz, cy, r, aStart, aEnd, ccw, segs) => {
    let delta = aEnd - aStart;
    if (ccw && delta < 0) delta += Math.PI * 2;
    if (!ccw && delta > 0) delta -= Math.PI * 2;
    for (let i = 0; i <= segs; i++) {
      const a = aStart + (delta * i) / segs;
      pts.push({ z: cz + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  };

  // Angles in standard (z, y) plane: 0 = +Z (front), +PI/2 = +Y (top), PI = -Z (rear), -PI/2 = -Y (bottom)
  // 1. Chainring wrap: bottom -> front (+Z) -> top (CCW)
  pushArc(ringZ, ringY, ringR, -Math.PI * 0.50, Math.PI * 0.49, true, 32);

  // 2. Rear cassette cog wrap: top -> rear (-Z) -> bottom-rear (CCW)
  pushArc(cogZ, cogY, cogR, Math.PI * 0.49, -Math.PI * 0.38, true, 24);

  // 3. Upper jockey pulley S-curve: enter top-front -> wrap front-down (CW)
  pushArc(upZ, upY, upR, Math.PI * 0.38, -Math.PI * 0.72, false, 18);

  // 4. Lower tension pulley wrap: rear -> bottom -> front-bottom (CCW)
  pushArc(loZ, loY, loR, Math.PI * 0.85, -Math.PI * 0.52, true, 22);

  // Deduplicate near-identical consecutive points & build cumulative arc-length table
  const clean = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = clean[clean.length - 1];
    if (Math.hypot(pts[i].z - prev.z, pts[i].y - prev.y) > 0.0005) {
      clean.push(pts[i]);
    }
  }

  // Build dense straight-segment subdivisions so interpolation stays ultra crisp
  const cumLen = [0];
  let total = 0;
  for (let i = 1; i <= clean.length; i++) {
    const a = clean[i - 1];
    const b = clean[i % clean.length];
    total += Math.hypot(b.z - a.z, b.y - a.y);
    cumLen.push(total);
  }

  const sampleAt = (dist) => {
    const d = ((dist % total) + total) % total;
    let lo = 0;
    let hi = clean.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumLen[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const a = clean[lo];
    const b = clean[(lo + 1) % clean.length];
    const segLen = Math.max(1e-6, cumLen[lo + 1] - cumLen[lo]);
    const t = (d - cumLen[lo]) / segLen;
    const dz = b.z - a.z;
    const dy = b.y - a.y;
    return {
      z: a.z + dz * t,
      y: a.y + dy * t,
      angle: Math.atan2(dy, dz)
    };
  };

  return { totalLength: total, sampleAt };
}

/**
 * Builds one CNC sculpted 165mm crank arm with I-beam relief pocket and rubber crank boot.
 */
function createCrankArm(THREE, pbr, sideSign /* +1 = left (+X), -1 = right (-X) */, directionZ /* +1 fwd, -1 back */) {
  const armGroup = new THREE.Group();
  const len = 0.165;
  const armThickness = 0.0165;
  // Outer face sits at x = sideSign * 0.088 -> arm center at sideSign * (0.088 - armThickness/2)
  const centerX = sideSign * (0.088 - armThickness * 0.5);

  const s = new THREE.Shape();
  s.absarc(0, 0, 0.024, Math.PI * 0.5, Math.PI * 1.5, false);
  s.lineTo(len, -0.0185);
  s.absarc(len, 0, 0.0185, -Math.PI * 0.5, Math.PI * 0.5, false);
  s.closePath();

  const armGeo = new THREE.ExtrudeGeometry(s, {
    depth: armThickness,
    bevelEnabled: true,
    bevelThickness: 0.0022,
    bevelSize: 0.0020,
    bevelSegments: 2,
    curveSegments: 18
  });
  armGeo.center();
  // Shift back so BB axis is at origin (0, 0, 0) and pedal axis is at z = directionZ * 0.165
  armGeo.translate(len * 0.5, 0, 0);
  // Rotate from +X to +Z (or -Z)
  armGeo.rotateY(directionZ > 0 ? -Math.PI / 2 : Math.PI / 2);

  const armMesh = new THREE.Mesh(armGeo, pbr.anodizedBlackMat);
  armMesh.position.x = centerX;
  armMesh.castShadow = true;
  armMesh.receiveShadow = true;
  armGroup.add(armMesh);

  // Milled CNC I-beam weight-relief pocket on outer face
  const pocketGeo = new THREE.BoxGeometry(0.0032, 0.013, 0.098);
  const pocket = new THREE.Mesh(pocketGeo, pbr.cassetteTitaniumMat);
  pocket.position.set(sideSign * 0.0885, 0, directionZ * 0.082);
  armGroup.add(pocket);

  // Red anodized CNC pocket highlight pinstripe
  const stripeGeo = new THREE.BoxGeometry(0.0036, 0.0032, 0.078);
  const stripe = new THREE.Mesh(stripeGeo, pbr.anodizedRedMat);
  stripe.position.set(sideSign * 0.0890, 0, directionZ * 0.082);
  armGroup.add(stripe);

  // BB boss clamping collar / cap
  const capGeo = new THREE.CylinderGeometry(0.0145, 0.0145, 0.006, 18);
  capGeo.rotateZ(Math.PI / 2);
  const cap = new THREE.Mesh(capGeo, pbr.anodizedRedMat);
  cap.position.set(sideSign * 0.089, 0, 0);
  armGroup.add(cap);

  // Protective molded rubber crank-boot end-cap
  const bootGeo = new THREE.BoxGeometry(0.025, 0.044, 0.042);
  const boot = new THREE.Mesh(bootGeo, pbr.rubberArmorMat);
  boot.position.set(centerX, 0, directionZ * (len + 0.004));
  boot.castShadow = true;
  armGroup.add(boot);

  // Pedal insert stainless threaded bushing
  const bushGeo = new THREE.CylinderGeometry(0.0095, 0.0095, armThickness + 0.005, 16);
  bushGeo.rotateZ(Math.PI / 2);
  const bush = new THREE.Mesh(bushGeo, pbr.stainlessMat);
  bush.position.set(centerX, 0, directionZ * len);
  armGroup.add(bush);

  return armGroup;
}

/**
 * Builds one aggressive concave flat DH pedal with 10 top + 10 bottom steel traction pins.
 * Local origin sits at the crank-arm spindle exit (x = ±0.090).
 */
function createFlatPedal(THREE, pbr, sideSign /* +1 = left (+X), -1 = right (-X) */) {
  const pedal = new THREE.Group();

  // CroMo spindle extending outward from ±0.090 to ±0.185 (length = 0.095 m)
  const spindleLen = 0.095;
  const spindleGeo = new THREE.CylinderGeometry(0.0058, 0.0058, spindleLen, 16);
  spindleGeo.rotateZ(Math.PI / 2);
  const spindle = new THREE.Mesh(spindleGeo, pbr.stainlessMat);
  spindle.position.x = sideSign * (spindleLen * 0.5);
  spindle.castShadow = true;
  pedal.add(spindle);

  // Inner bearing seal collar
  const sealGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.011, 16);
  sealGeo.rotateZ(Math.PI / 2);
  const seal = new THREE.Mesh(sealGeo, pbr.anodizedRedMat);
  seal.position.x = sideSign * 0.010;
  pedal.add(seal);

  // Platform dimensions: 0.105 m (Z length) x 0.098 m (X width) x 0.014 m (Y thickness)
  const pLenZ = 0.105;
  const pWidX = 0.098;
  const pThickY = 0.014;
  const pCenterX = sideSign * 0.050; // spans ~0.091..0.189 world X

  const shape = new THREE.Shape();
  const hz = pLenZ * 0.5;
  const hx = pWidX * 0.5;
  const ch = 0.014; // chamfered corners for rock strikes
  shape.moveTo(-hx + ch, -hz);
  shape.lineTo(hx - ch, -hz);
  shape.lineTo(hx, -hz + ch);
  shape.lineTo(hx, hz - ch);
  shape.lineTo(hx - ch, hz);
  shape.lineTo(-hx + ch, hz);
  shape.lineTo(-hx, hz - ch);
  shape.lineTo(-hx, -hz + ch);
  shape.closePath();

  // 4 large CNC weight-relief window cutouts flanking the spindle bridge
  const addWindow = (cx, cz, wx, wz) => {
    const hole = new THREE.Path();
    hole.moveTo(cx - wx * 0.5, cz - wz * 0.5);
    hole.lineTo(cx + wx * 0.5, cz - wz * 0.5);
    hole.lineTo(cx + wx * 0.5, cz + wz * 0.5);
    hole.lineTo(cx - wx * 0.5, cz + wz * 0.5);
    hole.closePath();
    shape.holes.push(hole);
  };
  addWindow(-0.023, -0.024, 0.028, 0.026);
  addWindow(0.023, -0.024, 0.028, 0.026);
  addWindow(-0.023, 0.024, 0.028, 0.026);
  addWindow(0.023, 0.024, 0.028, 0.026);

  const bodyGeo = new THREE.ExtrudeGeometry(shape, {
    depth: pThickY,
    bevelEnabled: true,
    bevelThickness: 0.0014,
    bevelSize: 0.0012,
    bevelSegments: 2
  });
  bodyGeo.center();
  // Rotate so shape X stays X, shape Y becomes Z, extrusion depth becomes Y
  bodyGeo.rotateX(Math.PI / 2);

  const body = new THREE.Mesh(bodyGeo, pbr.anodizedBlackMat);
  body.position.x = pCenterX;
  body.castShadow = true;
  body.receiveShadow = true;
  pedal.add(body);

  // Outer anodized hex axle end-cap
  const endCapGeo = new THREE.CylinderGeometry(0.0072, 0.0072, 0.005, 6);
  endCapGeo.rotateZ(Math.PI / 2);
  const endCap = new THREE.Mesh(endCapGeo, pbr.anodizedRedMat);
  endCap.position.x = pCenterX + sideSign * (pWidX * 0.5 + 0.001);
  pedal.add(endCap);

  // 10 steel traction pins on TOP + 10 on BOTTOM = 20 pins per pedal
  const pinCoords = [
    [-0.036, -0.044], [-0.012, -0.046], [0.012, -0.046], [0.036, -0.044],
    [-0.042, 0.000],  [0.042, 0.000],
    [-0.036, 0.044],  [-0.012, 0.046],  [0.012, 0.046],  [0.036, 0.044]
  ];

  const pinGeo = new THREE.CylinderGeometry(0.0015, 0.0019, 0.0058, 8);
  const pinCollarGeo = new THREE.CylinderGeometry(0.0028, 0.0028, 0.0016, 6);
  const pinTopY = pThickY * 0.5 + 0.0028;

  for (const [dx, dz] of pinCoords) {
    // Top pin
    const pTop = new THREE.Mesh(pinGeo, pbr.stainlessMat);
    pTop.position.set(pCenterX + dx, pinTopY, dz);
    pedal.add(pTop);

    const cTop = new THREE.Mesh(pinCollarGeo, pbr.stainlessMat);
    cTop.position.set(pCenterX + dx, pThickY * 0.5 + 0.0008, dz);
    pedal.add(cTop);

    // Bottom pin
    const pBot = new THREE.Mesh(pinGeo, pbr.stainlessMat);
    pBot.position.set(pCenterX + dx, -pinTopY, dz);
    pedal.add(pBot);

    const cBot = new THREE.Mesh(pinCollarGeo, pbr.stainlessMat);
    cBot.position.set(pCenterX + dx, -pThickY * 0.5 - 0.0008, dz);
    pedal.add(cBot);
  }

  mergeStaticMeshesInGroup(pedal);
  return pedal;
}

// ---------------------------------------------------------------------------
// Public API 2: buildDrivetrainAndPedals(THREE, pbr)
// ---------------------------------------------------------------------------

export function buildDrivetrainAndPedals(THREE, pbr) {
  const BB_Y = 0.345;
  const BB_Z = -0.200;
  const CHAINLINE_X = -0.056;
  const RING_R = 0.074;

  const COG_Y = 0.370;
  const COG_Z = -0.640;
  const COG_R = 0.036;

  const HANGER_X = -0.086;
  const HANGER_Y = 0.352;
  const HANGER_Z = -0.648;

  // Derailleur pulley centers in world (Y, Z) inside chainline x = -0.056
  const UP_PULLEY_Y = 0.312;
  const UP_PULLEY_Z = -0.652;
  const LO_PULLEY_Y = 0.232;
  const LO_PULLEY_Z = -0.618;
  const PULLEY_R = 0.023;

  const drivetrainGroup = new THREE.Group();
  drivetrainGroup.name = 'drivetrainGroup';

  // -------------------------------------------------------------------------
  // Stationary External Bottom Bracket Cups (83mm shell: -0.0415 .. +0.0415)
  // -------------------------------------------------------------------------
  const bbCupGeo = new THREE.CylinderGeometry(0.0245, 0.0245, 0.011, 24);
  bbCupGeo.rotateZ(Math.PI / 2);

  const bbCupL = new THREE.Mesh(bbCupGeo, pbr.anodizedRedMat);
  bbCupL.position.set(0.047, BB_Y, BB_Z);
  drivetrainGroup.add(bbCupL);

  const bbCupR = new THREE.Mesh(bbCupGeo, pbr.anodizedRedMat);
  bbCupR.position.set(-0.047, BB_Y, BB_Z);
  drivetrainGroup.add(bbCupR);

  // -------------------------------------------------------------------------
  // 1. CNC DH Crankset (crankGroup centered at BB)
  // -------------------------------------------------------------------------
  const crankGroup = new THREE.Group();
  crankGroup.name = 'crankGroup';
  crankGroup.position.set(0, BB_Y, BB_Z);
  drivetrainGroup.add(crankGroup);

  // Hollow 30mm anodized spindle
  const spindleGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.168, 24);
  spindleGeo.rotateZ(Math.PI / 2);
  const spindleMesh = new THREE.Mesh(spindleGeo, pbr.anodizedBlackMat);
  crankGroup.add(spindleMesh);

  // Preload adjuster ring on non-drive side (+X)
  const preloadGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.0085, 24);
  preloadGeo.rotateZ(Math.PI / 2);
  const preloadRing = new THREE.Mesh(preloadGeo, pbr.anodizedGoldMat);
  preloadRing.position.x = 0.058;
  crankGroup.add(preloadRing);

  const preloadBoltGeo = new THREE.CylinderGeometry(0.0028, 0.0028, 0.006, 6);
  const preloadBolt = new THREE.Mesh(preloadBoltGeo, pbr.stainlessMat);
  preloadBolt.position.set(0.058, 0.020, 0);
  crankGroup.add(preloadBolt);

  // 165mm forged/CNC crank arms (180° opposed; level attack position at rest)
  const rightArm = createCrankArm(THREE, pbr, -1, 1);  // Driveside (-X), forward (+Z)
  const leftArm = createCrankArm(THREE, pbr, 1, -1);   // Non-drive (+X), rear (-Z)
  crankGroup.add(rightArm, leftArm);

  // -------------------------------------------------------------------------
  // 2. 36T Narrow-Wide CNC Chainring (x = -0.056 inside crankGroup)
  // -------------------------------------------------------------------------
  const chainringGeo = createToothedRingGeometry(THREE, {
    teeth: 36,
    pitchRadius: RING_R,
    addendum: 0.0044,
    dedendum: 0.0052,
    thickness: 0.0038,
    bevelSize: 0.0007,
    innerHoleRadius: 0.024,
    cutoutCount: 4,
    cutoutInner: 0.032,
    cutoutOuter: 0.060,
    cutoutPadAngle: 0.22,
    narrowWide: true
  });
  const chainring = new THREE.Mesh(chainringGeo, pbr.anodizedBlackMat);
  chainring.position.x = CHAINLINE_X;
  chainring.castShadow = true;
  chainring.receiveShadow = true;
  crankGroup.add(chainring);

  // 4-arm spider collar & 4 anodized red chainring bolts
  const spiderHubGeo = new THREE.CylinderGeometry(0.029, 0.029, 0.011, 20);
  spiderHubGeo.rotateZ(Math.PI / 2);
  const spiderHub = new THREE.Mesh(spiderHubGeo, pbr.anodizedBlackMat);
  spiderHub.position.x = CHAINLINE_X - 0.006;
  crankGroup.add(spiderHub);

  const boltHeadGeo = new THREE.CylinderGeometry(0.0052, 0.0052, 0.0068, 12);
  boltHeadGeo.rotateZ(Math.PI / 2);
  const boltSocketGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 0.0074, 6);
  boltSocketGeo.rotateZ(Math.PI / 2);

  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI * 0.5);
    const r = 0.049;
    const by = Math.sin(a) * r;
    const bz = Math.cos(a) * r;
    const bHead = new THREE.Mesh(boltHeadGeo, pbr.anodizedRedMat);
    bHead.position.set(CHAINLINE_X - 0.001, by, bz);
    crankGroup.add(bHead);

    const bSock = new THREE.Mesh(boltSocketGeo, pbr.cassetteTitaniumMat);
    bSock.position.set(CHAINLINE_X - 0.0015, by, bz);
    crankGroup.add(bSock);
  }

  // -------------------------------------------------------------------------
  // 3. Aggressive Concave Flat MTB Pedals (pedalL & pedalR)
  // -------------------------------------------------------------------------
  const pedalL = createFlatPedal(THREE, pbr, 1);
  pedalL.name = 'pedalL';
  pedalL.position.set(0.090, 0, -0.165);
  crankGroup.add(pedalL);

  const pedalR = createFlatPedal(THREE, pbr, -1);
  pedalR.name = 'pedalR';
  pedalR.position.set(-0.090, 0, 0.165);
  crankGroup.add(pedalR);

  // -------------------------------------------------------------------------
  // 4. ISCG-05 DH Chainguide & Lower Bashguard (stationary at BB)
  // -------------------------------------------------------------------------
  const guideGroup = new THREE.Group();
  guideGroup.name = 'iscgChainguide';
  guideGroup.position.set(0, BB_Y, BB_Z);
  drivetrainGroup.add(guideGroup);

  // Backplate (x = -0.045)
  const bpShape = new THREE.Shape();
  bpShape.absarc(0, 0, 0.036, 0, Math.PI * 2, false);
  const bpHole = new THREE.Path();
  bpHole.absarc(0, 0, 0.025, 0, Math.PI * 2, true);
  bpShape.holes.push(bpHole);
  const bpGeo = new THREE.ExtrudeGeometry(bpShape, { depth: 0.0045, bevelEnabled: false });
  bpGeo.center();
  bpGeo.rotateY(Math.PI / 2);
  const backplate = new THREE.Mesh(bpGeo, pbr.anodizedBlackMat);
  backplate.position.x = -0.045;
  guideGroup.add(backplate);

  // Backplate vertical boom up to upper guide & down to bashguard
  const boomUpGeo = new THREE.BoxGeometry(0.005, 0.088, 0.020);
  const boomUp = new THREE.Mesh(boomUpGeo, pbr.anodizedBlackMat);
  boomUp.position.set(-0.046, 0.046, 0.006);
  boomUp.rotation.x = 0.08;
  guideGroup.add(boomUp);

  const boomDownGeo = new THREE.BoxGeometry(0.005, 0.084, 0.024);
  const boomDown = new THREE.Mesh(boomDownGeo, pbr.anodizedBlackMat);
  boomDown.position.set(-0.046, -0.044, 0.008);
  boomDown.rotation.x = -0.18;
  guideGroup.add(boomDown);

  // 3 ISCG-05 anodized bolts
  const iscgBoltGeo = new THREE.CylinderGeometry(0.0038, 0.0038, 0.006, 6);
  iscgBoltGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    const a = i * ((Math.PI * 2) / 3) + 0.4;
    const ib = new THREE.Mesh(iscgBoltGeo, pbr.stainlessMat);
    ib.position.set(-0.048, Math.sin(a) * 0.031, Math.cos(a) * 0.031);
    guideGroup.add(ib);
  }

  // Upper composite chain retention cage wrapping top of chainring
  const cageOuter = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.026, 0.056), pbr.rubberArmorMat);
  cageOuter.position.set(CHAINLINE_X - 0.007, RING_R + 0.006, 0.005);
  guideGroup.add(cageOuter);

  const cageInner = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.026, 0.056), pbr.rubberArmorMat);
  cageInner.position.set(CHAINLINE_X + 0.007, RING_R + 0.006, 0.005);
  guideGroup.add(cageInner);

  const cageTop = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.004, 0.056), pbr.rubberArmorMat);
  cageTop.position.set(CHAINLINE_X, RING_R + 0.019, 0.005);
  guideGroup.add(cageTop);

  const cageBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.020, 10).rotateZ(Math.PI / 2), pbr.anodizedRedMat);
  cageBolt.position.set(CHAINLINE_X, RING_R + 0.010, 0.024);
  guideGroup.add(cageBolt);

  // Heavy-duty lower polycarbonate/rubber bashguard protecting bottom-front of chainring
  const bashShape = new THREE.Shape();
  const rBashIn = RING_R + 0.002;
  const rBashOut = RING_R + 0.017;
  bashShape.absarc(0, 0, rBashOut, -Math.PI * 0.62, -Math.PI * 0.08, false);
  bashShape.absarc(0, 0, rBashIn, -Math.PI * 0.08, -Math.PI * 0.62, true);
  bashShape.closePath();

  const bashGeo = new THREE.ExtrudeGeometry(bashShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.002,
    bevelSize: 0.0015,
    bevelSegments: 2,
    curveSegments: 24
  });
  bashGeo.center();
  bashGeo.rotateY(Math.PI / 2);
  const bashguard = new THREE.Mesh(bashGeo, pbr.rubberArmorMat);
  // Reposition accurately relative to BB origin (since center() shifted bounding box)
  bashguard.position.set(CHAINLINE_X, -0.056, 0.036);
  bashguard.castShadow = true;
  guideGroup.add(bashguard);

  // Small anodized red lower guide roller
  const rollerGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.009, 20);
  rollerGeo.rotateZ(Math.PI / 2);
  const lowerRoller = new THREE.Mesh(rollerGeo, pbr.anodizedRedMat);
  lowerRoller.position.set(CHAINLINE_X, -0.088, -0.034);
  guideGroup.add(lowerRoller);

  const rollerFlangeGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.002, 20);
  rollerFlangeGeo.rotateZ(Math.PI / 2);
  const rfL = new THREE.Mesh(rollerFlangeGeo, pbr.anodizedBlackMat);
  rfL.position.set(CHAINLINE_X + 0.0055, -0.088, -0.034);
  const rfR = rfL.clone();
  rfR.position.x = CHAINLINE_X - 0.0055;
  guideGroup.add(rfL, rfR);

  // -------------------------------------------------------------------------
  // 5. Short-Cage Clutch DH Rear Derailleur (derailleurGroup at hanger)
  // -------------------------------------------------------------------------
  const derailleurGroup = new THREE.Group();
  derailleurGroup.name = 'derailleurGroup';
  derailleurGroup.position.set(HANGER_X, HANGER_Y, HANGER_Z);
  drivetrainGroup.add(derailleurGroup);

  const chainXLocal = CHAINLINE_X - HANGER_X; // +0.030 m inward toward bike
  const upLocal = new THREE.Vector3(chainXLocal, UP_PULLEY_Y - HANGER_Y, UP_PULLEY_Z - HANGER_Z);
  const loLocal = new THREE.Vector3(chainXLocal, LO_PULLEY_Y - HANGER_Y, LO_PULLEY_Z - HANGER_Z);

  // B-knuckle mounted right at hanger (0, 0, 0)
  const bKnuckleGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.014, 18);
  bKnuckleGeo.rotateZ(Math.PI / 2);
  const bKnuckle = new THREE.Mesh(bKnuckleGeo, pbr.anodizedBlackMat);
  bKnuckle.position.set(0.004, 0, 0);
  derailleurGroup.add(bKnuckle);

  const bBolt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.018, 6).rotateZ(Math.PI / 2),
    pbr.anodizedRedMat
  );
  bBolt.position.set(0.004, 0, 0);
  derailleurGroup.add(bBolt);

  // Sculpted parallelogram linkage connecting B-knuckle to P-knuckle
  const linkStart = new THREE.Vector3(0.006, -0.004, 0.002);
  const pKnucklePos = new THREE.Vector3(chainXLocal - 0.010, upLocal.y + 0.012, upLocal.z + 0.016);

  const makeLink = (offsetY, offsetZ, mat) => {
    const a = linkStart.clone().add(new THREE.Vector3(0, offsetY, offsetZ));
    const b = pKnucklePos.clone().add(new THREE.Vector3(0, offsetY, offsetZ));
    const dir = b.clone().sub(a);
    const len = dir.length();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.0085, 0.010, len), mat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.lookAt(b);
    // Align lookAt properly inside derailleurGroup space
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    mesh.castShadow = true;
    return mesh;
  };
  derailleurGroup.add(
    makeLink(0.006, 0.004, pbr.anodizedBlackMat),
    makeLink(-0.009, -0.006, pbr.cassetteTitaniumMat)
  );

  // Shadow Clutch cylindrical housing
  const clutchGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.022, 22);
  clutchGeo.rotateZ(Math.PI / 2);
  const clutchHousing = new THREE.Mesh(clutchGeo, pbr.anodizedBlackMat);
  clutchHousing.position.copy(upLocal).add(new THREE.Vector3(-0.014, 0.008, 0.010));
  clutchHousing.castShadow = true;
  derailleurGroup.add(clutchHousing);

  // Clutch gold/grey ON-OFF lever switch
  const clutchLever = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.024, 0.007), pbr.anodizedGoldMat);
  clutchLever.position.copy(clutchHousing.position).add(new THREE.Vector3(-0.013, 0.012, 0.006));
  clutchLever.rotation.x = 0.42;
  derailleurGroup.add(clutchLever);

  // Carbon/Alloy Outer & Inner Pulley Cage Plates spanning upper -> lower pulley
  const cageMid = upLocal.clone().add(loLocal).multiplyScalar(0.5);
  const cageVec = loLocal.clone().sub(upLocal);
  const cageLen = cageVec.length();
  const cageAngleX = Math.atan2(cageVec.z, -cageVec.y);

  const cagePlateGeo = new THREE.BoxGeometry(0.0030, cageLen + 0.032, 0.022);
  const outerCage = new THREE.Mesh(cagePlateGeo, pbr.carbonMat);
  outerCage.position.set(chainXLocal - 0.0085, cageMid.y, cageMid.z);
  outerCage.rotation.x = -cageAngleX;
  outerCage.castShadow = true;
  derailleurGroup.add(outerCage);

  const innerCage = new THREE.Mesh(cagePlateGeo, pbr.anodizedBlackMat);
  innerCage.position.set(chainXLocal + 0.0085, cageMid.y, cageMid.z);
  innerCage.rotation.x = -cageAngleX;
  innerCage.castShadow = true;
  derailleurGroup.add(innerCage);

  // Two toothed 12T anodized red jockey pulley wheels
  const pulleyGeo = createToothedRingGeometry(THREE, {
    teeth: 12,
    pitchRadius: PULLEY_R,
    addendum: 0.0034,
    dedendum: 0.0040,
    thickness: 0.0032,
    bevelSize: 0.0005,
    innerHoleRadius: 0.0045,
    cutoutCount: 4,
    cutoutInner: 0.008,
    cutoutOuter: 0.0155,
    cutoutPadAngle: 0.25
  });

  const pulleyBoltGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.022, 10);
  pulleyBoltGeo.rotateZ(Math.PI / 2);

  const upperPulley = new THREE.Mesh(pulleyGeo, pbr.anodizedRedMat);
  upperPulley.position.copy(upLocal);
  upperPulley.castShadow = true;
  derailleurGroup.add(upperPulley);

  const upBolt = new THREE.Mesh(pulleyBoltGeo, pbr.stainlessMat);
  upBolt.position.copy(upLocal);
  derailleurGroup.add(upBolt);

  const lowerPulley = new THREE.Mesh(pulleyGeo, pbr.anodizedRedMat);
  lowerPulley.position.copy(loLocal);
  lowerPulley.castShadow = true;
  derailleurGroup.add(lowerPulley);

  const loBolt = new THREE.Mesh(pulleyBoltGeo, pbr.stainlessMat);
  loBolt.position.copy(loLocal);
  derailleurGroup.add(loBolt);

  // -------------------------------------------------------------------------
  // 6. Realistic 3D Roller Chain (InstancedMesh, ~112 links in x = -0.056)
  // -------------------------------------------------------------------------
  const chainSampler = buildChainArcLengthSampler(
    BB_Z, BB_Y, RING_R,
    COG_Z, COG_Y, COG_R,
    UP_PULLEY_Z, UP_PULLEY_Y, PULLEY_R,
    LO_PULLEY_Z, LO_PULLEY_Y, PULLEY_R
  );

  const LINK_COUNT = 112;
  const pitch = chainSampler.totalLength / LINK_COUNT;

  const outerPlateGeo = createChainLinkPlateGeometry(THREE, pitch * 1.12, 0.0044, 0.0032, 0.0012);
  const innerPlateGeo = createChainLinkPlateGeometry(THREE, pitch * 1.10, 0.0040, 0.0028, 0.0011);
  const rollerGeoChain = new THREE.CylinderGeometry(0.0034, 0.0034, 0.0064, 12);
  rollerGeoChain.rotateZ(Math.PI / 2);

  // Gold KMC-style outer plates + dark Ti inner plates + brushed stainless rollers
  const outerLinksMesh = new THREE.InstancedMesh(outerPlateGeo, pbr.anodizedGoldMat, LINK_COUNT);
  const innerLinksMesh = new THREE.InstancedMesh(innerPlateGeo, pbr.cassetteTitaniumMat, LINK_COUNT);
  const rollersMesh = new THREE.InstancedMesh(rollerGeoChain, pbr.stainlessMat, LINK_COUNT);
  outerLinksMesh.name = 'chainOuterLinks';
  innerLinksMesh.name = 'chainInnerLinks';
  rollersMesh.name = 'chainRollers';
  outerLinksMesh.castShadow = true;
  innerLinksMesh.castShadow = true;
  rollersMesh.castShadow = true;
  drivetrainGroup.add(outerLinksMesh, innerLinksMesh, rollersMesh);

  const dummy = new THREE.Object3D();
  let chainOffset = 0;

  const updateChainInstances = (offsetDist) => {
    for (let i = 0; i < LINK_COUNT; i++) {
      const sRoller = chainSampler.sampleAt(offsetDist + i * pitch);
      dummy.position.set(CHAINLINE_X, sRoller.y, sRoller.z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      rollersMesh.setMatrixAt(i, dummy.matrix);
    }

    // Properly populate all 112 outer plates (56 pairs) & 112 inner plates (56 pairs)
    const pairs = LINK_COUNT >> 1;
    for (let k = 0; k < pairs; k++) {
      const sOut = chainSampler.sampleAt(offsetDist + (k * 2 + 0.5) * pitch);
      dummy.rotation.set(-sOut.angle, 0, 0);

      dummy.position.set(CHAINLINE_X + 0.0036, sOut.y, sOut.z);
      dummy.updateMatrix();
      outerLinksMesh.setMatrixAt(k * 2, dummy.matrix);

      dummy.position.set(CHAINLINE_X - 0.0036, sOut.y, sOut.z);
      dummy.updateMatrix();
      outerLinksMesh.setMatrixAt(k * 2 + 1, dummy.matrix);

      const sIn = chainSampler.sampleAt(offsetDist + (k * 2 + 1.5) * pitch);
      dummy.rotation.set(-sIn.angle, 0, 0);

      dummy.position.set(CHAINLINE_X + 0.0024, sIn.y, sIn.z);
      dummy.updateMatrix();
      innerLinksMesh.setMatrixAt(k * 2, dummy.matrix);

      dummy.position.set(CHAINLINE_X - 0.0024, sIn.y, sIn.z);
      dummy.updateMatrix();
      innerLinksMesh.setMatrixAt(k * 2 + 1, dummy.matrix);
    }

    outerLinksMesh.instanceMatrix.needsUpdate = true;
    innerLinksMesh.instanceMatrix.needsUpdate = true;
    rollersMesh.instanceMatrix.needsUpdate = true;
  };

  // Initial resting pose
  updateChainInstances(0);

  // Batch static leaf meshes per rigid/articulated drivetrain sub-group (preserves cranks, pedals, pulleys, roller, chain)
  mergeStaticMeshesInGroup(crankGroup, { exclude: [pedalL, pedalR], recursive: true });
  mergeStaticMeshesInGroup(guideGroup, { exclude: [lowerRoller], recursive: true });
  mergeStaticMeshesInGroup(derailleurGroup, { exclude: [upperPulley, lowerPulley], recursive: true });
  mergeStaticMeshesInGroup(drivetrainGroup, {
    exclude: [crankGroup, guideGroup, derailleurGroup, outerLinksMesh, innerLinksMesh, rollersMesh],
  });

  // -------------------------------------------------------------------------
  // Animation / Update Loop
  // -------------------------------------------------------------------------
  const pulleyRatio = RING_R / PULLEY_R;

  function update(dt = 0, crankAngularSpeed = 0) {
    if (dt === 0 || crankAngularSpeed === 0) return;

    const dTheta = crankAngularSpeed * dt;
    crankGroup.rotation.x += dTheta;

    // Counter-rotate pedals so platforms remain level relative to the ground plane
    pedalL.rotation.x = -crankGroup.rotation.x;
    pedalR.rotation.x = -crankGroup.rotation.x;

    // Spin both 12T derailleur jockey pulleys in sync with chain travel
    upperPulley.rotation.x -= dTheta * pulleyRatio;
    lowerPulley.rotation.x += dTheta * pulleyRatio;

    // Spin lower chainguide roller
    lowerRoller.rotation.x += dTheta * (RING_R / 0.016);

    // Advance chain links along closed S-curve LUT
    chainOffset += dTheta * RING_R;
    updateChainInstances(chainOffset);
  }

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    drivetrainGroup.traverse((obj) => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          if (!m || materials.has(m)) continue;
          materials.add(m);
          for (const key in m) {
            const val = m[key];
            if (val && val.isTexture) textures.add(val);
          }
        }
      }
    });

    for (const tex of textures) {
      if (typeof tex.dispose === 'function') tex.dispose();
    }
    for (const geo of geometries) {
      if (typeof geo.dispose === 'function') geo.dispose();
    }
    for (const m of materials) {
      if (typeof m.dispose === 'function') m.dispose();
    }
  }

  return {
    drivetrainGroup,
    crankGroup,
    pedalL,
    pedalR,
    derailleurGroup,
    update,
    dispose,
  };
}
