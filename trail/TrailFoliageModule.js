/**
 * TrailFoliageModule.js
 * Hyper-detailed procedural Pacific-Northwest / Alpine forest undergrowth module
 * for a first-person Downhill Mountain Biking game.
 *
 * Pure ES module with ZERO bare 'three' imports. Pass the Three.js namespace to
 * createTrailFoliage(THREE, options).
 *
 * Exports:
 *   - createTrailFoliage(THREE, options = {}) => { group, variants, bounds, dispose }
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// -----------------------------------------------------------------------------
// Deterministic PRNG & Noise Utilities
// -----------------------------------------------------------------------------

function createRng(seed = 1337) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function rgbStr(r, g, b, a = 1) {
  const cr = clamp(Math.round(r), 0, 255);
  const cg = clamp(Math.round(g), 0, 255);
  const cb = clamp(Math.round(b), 0, 255);
  return a >= 1 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${clamp(a, 0, 1).toFixed(3)})`;
}

// -----------------------------------------------------------------------------
// Canvas & Texture Helpers
// -----------------------------------------------------------------------------

function makeCanvas(width, height) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  throw new Error('TrailFoliageModule: A browser DOM canvas or OffscreenCanvas is required to synthesize procedural textures.');
}

function finalizeTexture(THREE, canvas, {
  isColor = true,
  wrapS = null,
  wrapT = null,
  anisotropy = 4,
  generateMipmaps = true,
  register = null,
} = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (!isColor && THREE.NoColorSpace) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  if (wrapS) tex.wrapS = wrapS;
  if (wrapT) tex.wrapT = wrapT;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = generateMipmaps;
  tex.needsUpdate = true;
  if (register) register(tex);
  return tex;
}

/**
 * Generates a tangent-space normal map CanvasTexture from a normalized height field [0..1]
 * using a 3x3 Sobel filter.
 */
function createSobelNormalCanvas(heightField, width, height, strength = 2.5, wrap = false) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const sample = (x, y) => {
    let sx = x;
    let sy = y;
    if (wrap) {
      sx = ((x % width) + width) % width;
      sy = ((y % height) + height) % height;
    } else {
      sx = clamp(x, 0, width - 1);
      sy = clamp(y, 0, height - 1);
    }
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

      const gx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -gx * strength;
      let ny = -gy * strength;
      let nz = 1.0;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0;
      nx /= len;
      ny /= len;
      nz /= len;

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

function createRoughnessCanvas(roughField, width, height) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;
  for (let i = 0; i < width * height; i++) {
    const v = clamp(Math.round(roughField[i] * 255), 0, 255);
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function lumaHeightFromCanvas(canvas, alphaWeight = 0.55) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const lum = (0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2]) / 255;
    const a = img[idx + 3] / 255;
    out[i] = lerp(lum, a, alphaWeight) * (a > 0.05 ? 1 : 0);
  }
  return out;
}

function applyShadowsRecursive(root) {
  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
}

// -----------------------------------------------------------------------------
// Procedural Texture Generators (512x512 & 256x256)
// -----------------------------------------------------------------------------

/**
 * 1. Sword Fern Frond RGBA (512x512) + subtle vein normalMap
 *    Central tapered rachis stem + 28 pairs of tapered serrated pinnae with
 *    characteristic basal auricle lobes, sunlit yellow-green tips, deep forest bases.
 */
function createSwordFernTextures(THREE, seed, registerTex) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed + 101);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // Separate height canvas for crisp midrib / lateral vein normal map
  const hCanvas = makeCanvas(W, H);
  const hCtx = hCanvas.getContext('2d');
  hCtx.fillStyle = 'rgb(0,0,0)';
  hCtx.fillRect(0, 0, W, H);

  const cx = W * 0.5;
  const stemBaseY = H - 8;
  const stemTipY = 16;
  const stemLen = stemBaseY - stemTipY;

  // Helper to draw a single serrated pinna leaflet
  const drawPinna = (y, side, pairIndex, totalPairs, lenScale) => {
    const t = pairIndex / (totalPairs - 1); // 0 = base, 1 = tip
    const baseHalfW = lerp(192, 18, Math.pow(t, 1.15)) * lenScale;
    // Slight diamond-lanceolate sword fern silhouette (broadest around 20-35%)
    const env = Math.sin(clamp(t * 0.92 + 0.08, 0, 1) * Math.PI * 0.88);
    const length = baseHalfW * lerp(0.76, 1.05, env) * (0.94 + rng() * 0.12);
    const width = lerp(10.5, 4.2, t) * (0.92 + rng() * 0.16);
    const angle = lerp(-0.14, -0.58, t) + (rng() - 0.5) * 0.06; // sweep upward near tip
    const yOffset = (side > 0 ? 2.2 : 0) * (1 - t * 0.4); // slight alternate offset

    ctx.save();
    ctx.translate(cx + side * lerp(2.2, 0.7, t), y + yOffset);
    ctx.scale(side, 1);
    ctx.rotate(angle);

    hCtx.save();
    hCtx.translate(cx + side * lerp(2.2, 0.7, t), y + yOffset);
    hCtx.scale(side, 1);
    hCtx.rotate(angle);

    // Build serrated pinna outline with basal auricle ("sword hilt" thumb lobe)
    const serrations = Math.max(4, Math.round(lerp(13, 4, t)));
    const buildOutline = (c) => {
      c.beginPath();
      c.moveTo(0, 0.6);
      // Basal auricle on upper edge
      const auricleH = width * lerp(1.18, 0.75, t);
      c.quadraticCurveTo(length * 0.04, -auricleH * 0.95, length * 0.09, -auricleH * 0.78);
      c.quadraticCurveTo(length * 0.14, -width * 0.55, length * 0.17, -width * 0.62);

      // Upper serrated edge
      for (let s = 1; s < serrations; s++) {
        const u = lerp(0.17, 0.96, s / serrations);
        const uNext = lerp(0.17, 0.96, (s + 0.55) / serrations);
        const wHere = width * Math.sin(clamp(u, 0, 1) * Math.PI * 0.94 + 0.06) * (1 - u * 0.42);
        const tooth = wHere * 0.24;
        c.lineTo(length * u, -(wHere + tooth));
        c.lineTo(length * Math.min(uNext, 0.98), -(wHere * 0.74));
      }
      // Sharp tapered apex
      c.lineTo(length, -0.35);

      // Lower serrated edge back toward base
      for (let s = serrations; s >= 1; s--) {
        const u = lerp(0.12, 0.95, s / serrations);
        const uPrev = lerp(0.12, 0.95, (s - 0.5) / serrations);
        const wHere = width * 0.88 * Math.sin(clamp(u, 0, 1) * Math.PI * 0.94 + 0.06) * (1 - u * 0.44);
        const tooth = wHere * 0.2;
        c.lineTo(length * u, wHere * 0.72);
        c.lineTo(length * Math.max(uPrev, 0.08), wHere + tooth);
      }
      c.quadraticCurveTo(length * 0.04, width * 0.65, 0, 1.8);
      c.closePath();
    };

    // Muted alpine moss-fern tips and deep forest bases
    const grad = ctx.createLinearGradient(0, 0, length, -width * 0.5);
    const baseR = lerp(22, 48, t) + (rng() - 0.5) * 9;
    const baseG = lerp(52, 86, t) + (rng() - 0.5) * 12;
    const baseB = lerp(22, 32, t) + (rng() - 0.5) * 7;
    const midR = lerp(40, 82, t) + (rng() - 0.5) * 10;
    const midG = lerp(78, 114, t) + (rng() - 0.5) * 12;
    const midB = lerp(28, 38, t) + (rng() - 0.5) * 7;
    const tipR = lerp(70, 114, t) + (rng() - 0.5) * 10;
    const tipG = lerp(104, 136, t) + (rng() - 0.5) * 10;
    const tipB = lerp(36, 46, t) + (rng() - 0.5) * 7;

    grad.addColorStop(0.0, rgbStr(baseR, baseG, baseB));
    grad.addColorStop(0.45, rgbStr(midR, midG, midB));
    grad.addColorStop(1.0, rgbStr(tipR, tipG, tipB));

    buildOutline(ctx);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle darker underside edge shadow along lower margin
    ctx.strokeStyle = rgbStr(baseR * 0.65, baseG * 0.72, baseB * 0.65, 0.55);
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Pinna central vein (costa) + subtle lateral veins
    ctx.strokeStyle = rgbStr(lerp(66, 134, t), lerp(124, 182, t), lerp(36, 48, t), 0.75);
    ctx.lineWidth = lerp(1.5, 0.7, t);
    ctx.beginPath();
    ctx.moveTo(0, 0.2);
    ctx.lineTo(length * 0.94, 0);
    ctx.stroke();

    const veinCount = Math.max(3, serrations);
    ctx.strokeStyle = rgbStr(midR * 0.78, midG * 0.85, midB * 0.75, 0.42);
    ctx.lineWidth = 0.65;
    for (let v = 1; v <= veinCount; v++) {
      const vx = length * lerp(0.09, 0.88, v / veinCount);
      const vw = width * Math.sin(clamp(v / veinCount, 0, 1) * Math.PI * 0.92 + 0.08) * 0.72;
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx + length * 0.045, -vw);
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx + length * 0.04, vw * 0.82);
      ctx.stroke();
    }

    // Height map fill + vein relief
    buildOutline(hCtx);
    hCtx.fillStyle = 'rgb(148,148,148)';
    hCtx.fill();
    hCtx.strokeStyle = 'rgb(215,215,215)';
    hCtx.lineWidth = lerp(2.0, 1.0, t);
    hCtx.beginPath();
    hCtx.moveTo(0, 0.2);
    hCtx.lineTo(length * 0.92, 0);
    hCtx.stroke();
    hCtx.strokeStyle = 'rgb(108,108,108)';
    hCtx.lineWidth = 1.0;
    for (let v = 1; v <= veinCount; v++) {
      const vx = length * lerp(0.09, 0.88, v / veinCount);
      const vw = width * Math.sin(clamp(v / veinCount, 0, 1) * Math.PI * 0.92 + 0.08) * 0.72;
      hCtx.beginPath();
      hCtx.moveTo(vx, 0);
      hCtx.lineTo(vx + length * 0.045, -vw);
      hCtx.moveTo(vx, 0);
      hCtx.lineTo(vx + length * 0.04, vw * 0.82);
      hCtx.stroke();
    }

    ctx.restore();
    hCtx.restore();
  };

  // Draw 28 pairs of pinnae from base to tip
  const totalPairs = 28;
  for (let i = 0; i < totalPairs; i++) {
    const t = i / (totalPairs - 1);
    const y = lerp(stemBaseY - 38, stemTipY + 14, Math.pow(t, 0.96));
    const lenScale = i < 2 ? lerp(0.62, 0.86, i / 2) : 1.0;
    drawPinna(y, -1, i, totalPairs, lenScale);
    drawPinna(y, 1, i, totalPairs, lenScale);
  }

  // Tiny apical tip leaflet
  ctx.save();
  ctx.translate(cx, stemTipY + 14);
  const tipGrad = ctx.createLinearGradient(0, 0, 0, -18);
  tipGrad.addColorStop(0, 'rgb(74,142,38)');
  tipGrad.addColorStop(1, 'rgb(154,198,54)');
  ctx.fillStyle = tipGrad;
  ctx.beginPath();
  ctx.moveTo(-4, 2);
  ctx.quadraticCurveTo(0, -18, 0, -22);
  ctx.quadraticCurveTo(4, -10, 4, 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Central tapered rachis stem (drawn over pinna bases)
  const stemGrad = ctx.createLinearGradient(0, stemBaseY, 0, stemTipY);
  stemGrad.addColorStop(0.0, 'rgb(52,58,28)');
  stemGrad.addColorStop(0.28, 'rgb(64,86,32)');
  stemGrad.addColorStop(0.75, 'rgb(96,136,40)');
  stemGrad.addColorStop(1.0, 'rgb(138,176,52)');

  ctx.fillStyle = stemGrad;
  ctx.beginPath();
  ctx.moveTo(cx - 5.8, stemBaseY);
  ctx.quadraticCurveTo(cx - 2.9, stemBaseY - stemLen * 0.5, cx - 0.7, stemTipY + 4);
  ctx.lineTo(cx + 0.7, stemTipY + 4);
  ctx.quadraticCurveTo(cx + 2.9, stemBaseY - stemLen * 0.5, cx + 5.8, stemBaseY);
  ctx.closePath();
  ctx.fill();

  // Raised rachis ridge in height canvas
  hCtx.fillStyle = 'rgb(245,245,245)';
  hCtx.beginPath();
  hCtx.moveTo(cx - 5.2, stemBaseY);
  hCtx.lineTo(cx - 0.8, stemTipY + 4);
  hCtx.lineTo(cx + 0.8, stemTipY + 4);
  hCtx.lineTo(cx + 5.2, stemBaseY);
  hCtx.closePath();
  hCtx.fill();

  // Subtle rusty-brown basal scales on lower stipe typical of Polystichum munitum
  for (let i = 0; i < 16; i++) {
    const sy = stemBaseY - rng() * 68;
    const sx = cx + (rng() - 0.5) * 9;
    ctx.fillStyle = rgbStr(108 + rng() * 35, 68 + rng() * 24, 30 + rng() * 14, 0.72);
    ctx.beginPath();
    ctx.ellipse(sx, sy, 2.2 + rng() * 1.4, 4.2 + rng() * 2.4, (rng() - 0.5) * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  const heightField = lumaHeightFromCanvas(hCanvas, 0.25);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 3.2, false);

  return {
    map: finalizeTexture(THREE, canvas, { isColor: true, register: registerTex }),
    normalMap: finalizeTexture(THREE, normalCanvas, { isColor: false, register: registerTex }),
  };
}

/**
 * 2. Wild Alpine Grass / Sedge RGBA (512x512) + subtle blade normalMap
 *    Varied forest-green, sage, emerald, and dry golden-straw tapered blades.
 */
function createAlpineGrassTextures(THREE, seed, registerTex) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed + 202);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const hCanvas = makeCanvas(W, H);
  const hCtx = hCanvas.getContext('2d');
  hCtx.fillStyle = 'rgb(0,0,0)';
  hCtx.fillRect(0, 0, W, H);

  const bladeCount = 34;
  for (let i = 0; i < bladeCount; i++) {
    const normX = i / (bladeCount - 1);
    const startX = lerp(34, W - 34, normX) + (rng() - 0.5) * 20;
    const startY = H - 2;
    const bladeH = lerp(220, 488, Math.pow(rng(), 0.72));
    const lean = (normX - 0.5) * 155 + (rng() - 0.5) * 110;
    const width = lerp(7.5, 16.5, rng());
    const tipX = clamp(startX + lean, 12, W - 12);
    const tipY = Math.max(8, startY - bladeH);
    const ctrlX = startX + lean * 0.32 + (rng() - 0.5) * 32;
    const ctrlY = startY - bladeH * 0.56;

    // Decide whether blade is fresh sedge green or dry golden-straw
    const isDry = rng() < 0.36;
    const isYellowTip = !isDry && rng() < 0.58;

    const grad = ctx.createLinearGradient(startX, startY, tipX, tipY);
    if (isDry) {
      grad.addColorStop(0.0, rgbStr(72 + rng() * 18, 62 + rng() * 14, 30 + rng() * 10));
      grad.addColorStop(0.38, rgbStr(156 + rng() * 24, 134 + rng() * 20, 62 + rng() * 14));
      grad.addColorStop(0.82, rgbStr(198 + rng() * 22, 174 + rng() * 18, 92 + rng() * 18));
      grad.addColorStop(1.0, rgbStr(216 + rng() * 18, 194 + rng() * 18, 118 + rng() * 16));
    } else {
      grad.addColorStop(0.0, rgbStr(26 + rng() * 12, 46 + rng() * 14, 22 + rng() * 8));
      grad.addColorStop(0.42, rgbStr(46 + rng() * 16, 76 + rng() * 16, 30 + rng() * 10));
      grad.addColorStop(
        0.82,
        isYellowTip
          ? rgbStr(116 + rng() * 20, 118 + rng() * 16, 52 + rng() * 12)
          : rgbStr(66 + rng() * 16, 100 + rng() * 16, 40 + rng() * 10)
      );
      grad.addColorStop(
        1.0,
        isYellowTip
          ? rgbStr(144 + rng() * 18, 132 + rng() * 16, 66 + rng() * 12)
          : rgbStr(86 + rng() * 16, 114 + rng() * 16, 48 + rng() * 10)
      );
    }

    const drawBladePath = (c, scaleW = 1) => {
      const hw = width * 0.5 * scaleW;
      c.beginPath();
      c.moveTo(startX - hw, startY);
      c.quadraticCurveTo(ctrlX - hw * 0.58, ctrlY, tipX, tipY);
      c.quadraticCurveTo(ctrlX + hw * 0.58, ctrlY, startX + hw, startY);
      c.closePath();
    };

    drawBladePath(ctx, 1);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle central mid-rib highlight on sedge blades
    ctx.strokeStyle = isDry ? 'rgba(208,188,132,0.42)' : 'rgba(114,136,72,0.34)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    // Occasional alpine seed panicle near top of tall dry blades
    if (isDry && bladeH > 350 && rng() < 0.45) {
      for (let s = 0; s < 5; s++) {
        const u = lerp(0.84, 0.99, s / 4);
        const sx = lerp(lerp(startX, ctrlX, u), lerp(ctrlX, tipX, u), u);
        const sy = lerp(lerp(startY, ctrlY, u), lerp(ctrlY, tipY, u), u);
        ctx.fillStyle = rgbStr(192 + rng() * 26, 166 + rng() * 22, 92 + rng() * 16, 0.92);
        ctx.beginPath();
        ctx.ellipse(sx + (s % 2 === 0 ? -4 : 4), sy, 2.6, 5.2, (s % 2 === 0 ? -0.45 : 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    drawBladePath(hCtx, 1);
    hCtx.fillStyle = `rgb(${Math.round(135 + (i % 5) * 18)},${Math.round(135 + (i % 5) * 18)},${Math.round(135 + (i % 5) * 18)})`;
    hCtx.fill();
    hCtx.strokeStyle = 'rgb(235,235,235)';
    hCtx.lineWidth = 1.5;
    hCtx.beginPath();
    hCtx.moveTo(startX, startY);
    hCtx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    hCtx.stroke();
  }

  const heightField = lumaHeightFromCanvas(hCanvas, 0.3);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 2.6, false);

  return {
    map: finalizeTexture(THREE, canvas, { isColor: true, register: registerTex }),
    normalMap: finalizeTexture(THREE, normalCanvas, { isColor: false, register: registerTex }),
  };
}

/**
 * 3. Mountain Shrub Leaf Cluster RGBA (512x512) + subtle vein normalMap
 *    Glossy oval mountain huckleberry/rhododendron leaves + branching woody twigs + subtle berries.
 */
function createShrubClusterTextures(THREE, seed, registerTex) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed + 303);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const hCanvas = makeCanvas(W, H);
  const hCtx = hCanvas.getContext('2d');
  hCtx.fillStyle = 'rgb(0,0,0)';
  hCtx.fillRect(0, 0, W, H);

  // Branching woody twig skeleton
  const branches = [
    { x0: 256, y0: 496, x1: 256, y1: 318, w: 9.5 },
    { x0: 256, y0: 365, x1: 124, y1: 222, w: 6.2 },
    { x0: 256, y0: 350, x1: 392, y1: 214, w: 6.2 },
    { x0: 256, y0: 320, x1: 248, y1: 102, w: 5.5 },
    { x0: 185, y0: 290, x1: 112, y1: 132, w: 4.0 },
    { x0: 324, y0: 280, x1: 404, y1: 126, w: 4.0 },
    { x0: 252, y0: 212, x1: 178, y1: 92, w: 3.6 },
    { x0: 252, y0: 205, x1: 334, y1: 88, w: 3.6 },
    { x0: 158, y0: 258, x1: 68, y1: 266, w: 3.4 },
    { x0: 354, y0: 254, x1: 448, y1: 262, w: 3.4 },
  ];

  const drawTwig = (c, b, color, widthScale = 1) => {
    c.strokeStyle = color;
    c.lineCap = 'round';
    c.lineWidth = b.w * widthScale;
    c.beginPath();
    c.moveTo(b.x0, b.y0);
    c.quadraticCurveTo(
      (b.x0 + b.x1) * 0.5 + (rng() - 0.5) * 14,
      (b.y0 + b.y1) * 0.5 + (rng() - 0.5) * 10,
      b.x1,
      b.y1
    );
    c.stroke();
  };

  for (const b of branches) {
    drawTwig(ctx, b, rgbStr(74 + rng() * 16, 48 + rng() * 12, 34 + rng() * 10), 1);
    drawTwig(hCtx, b, 'rgb(165,165,165)', 1.1);
  }

  // Helper to paint an oval huckleberry / rhododendron leaf
  const drawLeaf = (lx, ly, angle, rx, ry, shade) => {
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(angle);
    hCtx.save();
    hCtx.translate(lx, ly);
    hCtx.rotate(angle);

    const buildLeafPath = (c) => {
      c.beginPath();
      c.moveTo(0, ry * 0.92);
      c.bezierCurveTo(-rx * 1.12, ry * 0.36, -rx * 0.96, -ry * 0.58, 0, -ry);
      c.bezierCurveTo(rx * 0.96, -ry * 0.58, rx * 1.12, ry * 0.36, 0, ry * 0.92);
      c.closePath();
    };

    const g = ctx.createLinearGradient(-rx * 0.5, -ry, rx * 0.5, ry);
    const hasHeatherTint = rng() < 0.24;
    if (hasHeatherTint) {
      g.addColorStop(0.0, rgbStr(106 * shade, 70 * shade, 56 * shade));
      g.addColorStop(0.55, rgbStr(76 * shade, 84 * shade, 46 * shade));
      g.addColorStop(1.0, rgbStr(42 * shade, 56 * shade, 32 * shade));
    } else {
      g.addColorStop(0.0, rgbStr(58 * shade, 92 * shade, 46 * shade));
      g.addColorStop(0.52, rgbStr(36 * shade, 66 * shade, 34 * shade));
      g.addColorStop(1.0, rgbStr(20 * shade, 42 * shade, 24 * shade));
    }

    buildLeafPath(ctx);
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle crisp margin
    ctx.strokeStyle = rgbStr(18 * shade, 36 * shade, 18 * shade, 0.55);
    ctx.lineWidth = 1.0;
    ctx.stroke();

    // Central glossy midrib + delicate lateral veins
    ctx.strokeStyle = rgbStr(88 * shade, 114 * shade, 62 * shade, 0.58);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, ry * 0.85);
    ctx.lineTo(0, -ry * 0.88);
    ctx.stroke();

    ctx.strokeStyle = rgbStr(74 * shade, 98 * shade, 52 * shade, 0.32);
    ctx.lineWidth = 0.8;
    for (let v = -2; v <= 2; v++) {
      const vy = v * ry * 0.28;
      const vw = rx * (0.68 - Math.abs(v) * 0.12);
      ctx.beginPath();
      ctx.moveTo(0, vy);
      ctx.lineTo(-vw, vy - ry * 0.16);
      ctx.moveTo(0, vy);
      ctx.lineTo(vw, vy - ry * 0.16);
      ctx.stroke();
    }

    // Specular waxy highlight spot on upper half
    ctx.fillStyle = 'rgba(176,192,154,0.09)';
    ctx.beginPath();
    ctx.ellipse(-rx * 0.24, -ry * 0.26, rx * 0.28, ry * 0.22, -0.35, 0, Math.PI * 2);
    ctx.fill();

    // Height map leaf dome + midrib
    buildLeafPath(hCtx);
    hCtx.fillStyle = rgbStr(140 + rng() * 35, 140 + rng() * 35, 140 + rng() * 35);
    hCtx.fill();
    hCtx.strokeStyle = 'rgb(228,228,228)';
    hCtx.lineWidth = 1.8;
    hCtx.beginPath();
    hCtx.moveTo(0, ry * 0.85);
    hCtx.lineTo(0, -ry * 0.85);
    hCtx.stroke();

    ctx.restore();
    hCtx.restore();
  };

  // Scatter 54 layered leaves along the branches (back darker, front brighter)
  for (let pass = 0; pass < 2; pass++) {
    const shadeBase = pass === 0 ? 0.78 : 1.06;
    const count = pass === 0 ? 28 : 26;
    for (let i = 0; i < count; i++) {
      const b = branches[Math.floor(rng() * branches.length)];
      const t = lerp(0.22, 1.02, rng());
      const bx = lerp(b.x0, b.x1, t);
      const by = lerp(b.y0, b.y1, t);
      const angle = Math.atan2(b.y1 - b.y0, b.x1 - b.x0) + Math.PI * 0.5 + (rng() - 0.5) * 2.1;
      const rx = lerp(20, 34, rng());
      const ry = lerp(34, 56, rng());
      const ox = (rng() - 0.5) * 42;
      const oy = (rng() - 0.5) * 34;
      drawLeaf(
        clamp(bx + ox, 44, W - 44),
        clamp(by + oy, 48, H - 56),
        angle,
        rx,
        ry,
        shadeBase + (rng() - 0.5) * 0.16
      );
    }
  }

  // Painted subtle red/purple mountain huckleberries nestled in the cluster
  for (let i = 0; i < 14; i++) {
    const bx = 110 + rng() * 292;
    const by = 110 + rng() * 260;
    const r = 6.2 + rng() * 3.8;
    const isPurple = rng() < 0.55;
    const bg = ctx.createRadialGradient(bx - r * 0.3, by - r * 0.35, 1, bx, by, r);
    if (isPurple) {
      bg.addColorStop(0.0, 'rgb(168,96,178)');
      bg.addColorStop(0.55, 'rgb(88,28,96)');
      bg.addColorStop(1.0, 'rgb(38,12,48)');
    } else {
      bg.addColorStop(0.0, 'rgb(232,96,92)');
      bg.addColorStop(0.55, 'rgb(148,26,34)');
      bg.addColorStop(1.0, 'rgb(72,10,18)');
    }
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();

    hCtx.fillStyle = 'rgb(248,248,248)';
    hCtx.beginPath();
    hCtx.arc(bx, by, r, 0, Math.PI * 2);
    hCtx.fill();
  }

  const heightField = lumaHeightFromCanvas(hCanvas, 0.3);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 2.8, false);

  return {
    map: finalizeTexture(THREE, canvas, { isColor: true, register: registerTex }),
    normalMap: finalizeTexture(THREE, normalCanvas, { isColor: false, register: registerTex }),
  };
}

/**
 * 4a. Mossy Decaying Bark PBR Set (512x512): color + Sobel normalMap + roughnessMap
 */
function createMossyBarkTextures(THREE, seed, registerTex) {
  const W = 512;
  const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  const heightField = new Float32Array(W * H);
  const roughField = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;

      // Elongated fissured conifer bark ridges
      const warp = fbm2D(u * 6, v * 3, seed + 17, 3) * 0.28;
      const ridge = fbm2D((u + warp) * 18, v * 5.2, seed + 41, 4);
      const fine = fbm2D(u * 42, v * 28, seed + 73, 3);
      const crack = Math.pow(clamp(1.0 - Math.abs(ridge * 2 - 1) * 1.45, 0, 1), 2.2);

      // Damp velvet moss patches creeping over the bark
      const mossNoise = fbm2D(u * 5.5, v * 4.5, seed + 113, 4);
      const mossMask = clamp((mossNoise - 0.54) * 3.8, 0, 1);

      const barkH = clamp(ridge * 0.72 + fine * 0.22 - crack * 0.55, 0, 1);
      const mossH = clamp(0.65 + fine * 0.35, 0, 1);
      const h = lerp(barkH, mossH, mossMask * 0.85);
      heightField[y * W + x] = h;

      // Bark color: damp espresso fissures, warm weathered grey-brown plates
      let r = lerp(38, 92, barkH) - crack * 18;
      let g = lerp(29, 68, barkH) - crack * 15;
      let b = lerp(22, 48, barkH) - crack * 12;

      // Velvet moss color: lush Pacific-NW olive to bright emerald tips
      const mR = lerp(42, 92, fine);
      const mG = lerp(78, 134, fine);
      const mB = lerp(24, 38, fine);

      r = lerp(r, mR, mossMask);
      g = lerp(g, mG, mossMask);
      b = lerp(b, mB, mossMask);

      // Damp dark crevices are slightly glossier; velvet moss is very matte
      const barkRough = lerp(0.56, 0.86, barkH) - crack * 0.14;
      roughField[y * W + x] = clamp(lerp(barkRough, 0.94, mossMask), 0.42, 0.97);

      const idx = (y * W + x) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 5.2, true);
  const roughCanvas = createRoughnessCanvas(roughField, W, H);

  return {
    map: finalizeTexture(THREE, canvas, {
      isColor: true,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
    normalMap: finalizeTexture(THREE, normalCanvas, {
      isColor: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
    roughnessMap: finalizeTexture(THREE, roughCanvas, {
      isColor: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
  };
}

/**
 * 4b. Thick Velvet Forest Moss PBR Set (512x512) for the log's moss cap
 */
function createVelvetMossTextures(THREE, seed, registerTex) {
  const W = 512;
  const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  const heightField = new Float32Array(W * H);
  const roughField = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const v = y / H;
      const clump = fbm2D(u * 9, v * 9, seed + 409, 4);
      const tuft = fbm2D(u * 38, v * 38, seed + 433, 3);
      const h = clamp(clump * 0.58 + tuft * 0.42, 0, 1);
      heightField[y * W + x] = h;
      roughField[y * W + x] = clamp(lerp(0.96, 0.84, tuft), 0.78, 0.98);

      const r = lerp(30, 82, Math.pow(h, 1.15));
      const g = lerp(52, 112, h);
      const b = lerp(20, 42, h);

      const idx = (y * W + x) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 4.4, true);
  const roughCanvas = createRoughnessCanvas(roughField, W, H);

  return {
    map: finalizeTexture(THREE, canvas, {
      isColor: true,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
    normalMap: finalizeTexture(THREE, normalCanvas, {
      isColor: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
    roughnessMap: finalizeTexture(THREE, roughCanvas, {
      isColor: false,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      register: registerTex,
    }),
  };
}

/**
 * 4c. Bracket Shelf Mushroom (Polypore) Cap Texture (256x256)
 *     Concentric cream, warm ochre, pale cinnamon, and amber bands + Sobel normal + roughness.
 */
function createPolyporeTextures(THREE, seed, registerTex) {
  const W = 256;
  const H = 256;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  const heightField = new Float32Array(W * H);
  const roughField = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Polar distance from attachment base at bottom-center (0.5, 1.0)
      const dx = x / W - 0.5;
      const dy = (1.0 - y / H);
      const dist = clamp(Math.sqrt(dx * dx * 2.2 + dy * dy * 1.15), 0, 1);
      const n = fbm2D(x / 36, y / 36, seed + 521, 3);
      const bandCoord = dist * 7.2 + n * 0.65;
      const ring = Math.sin(bandCoord * Math.PI * 2) * 0.5 + 0.5;

      heightField[y * W + x] = clamp(ring * 0.48 + n * 0.25 + (1 - dist) * 0.27, 0, 1);
      roughField[y * W + x] = clamp(lerp(0.62, 0.88, ring), 0.55, 0.92);

      // Cream outer rim -> warm ochre -> cinnamon amber inner bands
      let r = lerp(196, 238, dist);
      let g = lerp(142, 224, dist);
      let b = lerp(84, 186, dist);

      // Darken alternating concentric growth rings
      const bandDark = (1 - ring) * (1 - dist * 0.55);
      r = lerp(r, 118, bandDark * 0.62);
      g = lerp(g, 74, bandDark * 0.62);
      b = lerp(b, 40, bandDark * 0.62);

      // Soft cream rim highlight
      if (dist > 0.86) {
        const rim = (dist - 0.86) / 0.14;
        r = lerp(r, 245, rim * 0.72);
        g = lerp(g, 238, rim * 0.72);
        b = lerp(b, 212, rim * 0.72);
      }

      const idx = (y * W + x) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const normalCanvas = createSobelNormalCanvas(heightField, W, H, 3.4, false);
  const roughCanvas = createRoughnessCanvas(roughField, W, H);

  return {
    map: finalizeTexture(THREE, canvas, { isColor: true, register: registerTex }),
    normalMap: finalizeTexture(THREE, normalCanvas, { isColor: false, register: registerTex }),
    roughnessMap: finalizeTexture(THREE, roughCanvas, { isColor: false, register: registerTex }),
  };
}

/**
 * End-grain heartwood texture (256x256) for the decaying log cut/broken ends.
 */
function createHeartwoodTexture(THREE, seed, registerTex) {
  const W = 256;
  const H = 256;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x / W - 0.5) * 2;
      const dy = (y / H - 0.5) * 2;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const n = fbm2D(x / 48, y / 48, seed + 619, 3);
      const rings = Math.sin((dist * 14 + n * 1.4) * Math.PI * 2) * 0.5 + 0.5;
      const crack = Math.pow(clamp(Math.cos(Math.atan2(dy, dx) * 5 + n * 3) * 0.5 + 0.5, 0, 1), 16) * dist;

      let r = lerp(74, 134, rings) * (1 - crack * 0.65);
      let g = lerp(52, 98, rings) * (1 - crack * 0.65);
      let b = lerp(34, 62, rings) * (1 - crack * 0.65);

      // Darker damp decaying rim
      if (dist > 0.72) {
        const edge = clamp((dist - 0.72) / 0.28, 0, 1);
        r = lerp(r, 42, edge * 0.65);
        g = lerp(g, 34, edge * 0.65);
        b = lerp(b, 24, edge * 0.65);
      }

      const idx = (y * W + x) * 4;
      data[idx] = clamp(Math.round(r), 0, 255);
      data[idx + 1] = clamp(Math.round(g), 0, 255);
      data[idx + 2] = clamp(Math.round(b), 0, 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return finalizeTexture(THREE, canvas, { isColor: true, register: registerTex });
}

// -----------------------------------------------------------------------------
// Custom 3D Geometry Builders
// -----------------------------------------------------------------------------

/**
 * Lightweight zero-dependency BufferGeometry merge helper for consolidating
 * multi-frond fern rosettes into minimal draw calls.
 */
function mergeSimpleGeometries(THREE, geometries, registerGeo = null) {
  let totalVerts = 0;
  let totalIndices = 0;
  let hasUV = false;
  let hasColor = false;

  for (const g of geometries) {
    const pos = g.attributes.position;
    if (!pos) continue;
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
    if (g.attributes.uv) hasUV = true;
    if (g.attributes.color) hasColor = true;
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
    positions.set(pos.array, vOffset * 3);
    normals.set(g.attributes.normal.array, vOffset * 3);
    if (uvs && g.attributes.uv) uvs.set(g.attributes.uv.array, vOffset * 2);
    if (colors) {
      if (g.attributes.color) {
        colors.set(g.attributes.color.array, vOffset * 3);
      } else {
        for (let k = 0; k < pos.count * 3; k++) colors[vOffset * 3 + k] = 1.0;
      }
    }
    if (g.index) {
      const idx = g.index.array;
      for (let k = 0; k < idx.length; k++) indices[iOffset + k] = idx[k] + vOffset;
      iOffset += idx.length;
    } else {
      for (let k = 0; k < pos.count; k++) indices[iOffset + k] = vOffset + k;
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
  if (registerGeo) registerGeo(merged);
  return merged;
}

/**
 * Bakes smooth vertical ground-contact ambient occlusion into a geometry's vertex colors
 * (multiplying existing colors if present, or creating a fresh RGB attribute).
 * Darkens vertices near the root/ground (y <= 0.18m) to ~0.42..0.55x ramping smoothly to 1.0x.
 */
function bakeBaseAOToGeometry(THREE, geo, {
  yLow = 0.06,
  yHigh = 0.42,
  minAO = 0.45,
  maxAO = 1.0,
  coolShift = 0.06,
} = {}) {
  const pos = geo && geo.attributes && geo.attributes.position;
  if (!pos) return geo;

  const count = pos.count;
  const existing = geo.attributes.color;
  const colors = new Float32Array(count * 3);
  const invSpan = 1.0 / Math.max(yHigh - yLow, 1e-4);

  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const t = clamp((y - yLow) * invSpan, 0, 1);
    const s = t * t * (3 - 2 * t); // smoothstep
    const ao = lerp(minAO, maxAO, s);
    const invS = 1.0 - s;

    const rBase = existing ? existing.getX(i) : 1.0;
    const gBase = existing ? existing.getY(i) : 1.0;
    const bBase = existing ? existing.getZ(i) : 1.0;

    const cIdx = i * 3;
    colors[cIdx] = clamp(rBase * ao * (1.0 - invS * coolShift), 0.08, 1.15);
    colors[cIdx + 1] = clamp(gBase * ao * (1.0 - invS * coolShift * 0.35), 0.10, 1.15);
    colors[cIdx + 2] = clamp(bBase * ao * (1.0 + invS * coolShift * 0.25), 0.08, 1.12);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Builds a low, organic dark soil-humus contact-shadow collar / base skirt centered at y = 0.015.
 * Designed to be merged directly into an existing opaque root/crown/wood material (zero extra draw calls).
 */
function buildGroundContactCollarGeometry(THREE, {
  innerRadius = 0.08,
  outerRadius = 0.30,
  topY = 0.024,
  rimY = 0.015,
  skirtY = -0.028,
  radialSegs = 12,
  seed = 17,
  wobble = 0.18,
  innerColor = [0.24, 0.20, 0.16],
  outerColor = [0.11, 0.10, 0.08],
} = {}) {
  const rings = 3;
  const cols = radialSegs + 1;
  const positions = new Float32Array(rings * cols * 3);
  const uvs = new Float32Array(rings * cols * 2);
  const colors = new Float32Array(rings * cols * 3);
  const indices = [];

  for (let a = 0; a <= radialSegs; a++) {
    const an = a / radialSegs;
    const theta = an * Math.PI * 2;
    const wNoise = hash2D(a % radialSegs, seed, 911) * 2 - 1;
    const wWave = Math.sin(theta * 3.0 + seed * 0.7) * 0.5 + wNoise * 0.5;
    const rMult = 1.0 + wWave * wobble;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const ringSpecs = [
      { r: innerRadius * (1.0 + wWave * wobble * 0.45), y: topY, v: 0.0, col: innerColor },
      { r: outerRadius * rMult, y: rimY, v: 0.65, col: outerColor },
      { r: outerRadius * rMult * 1.06, y: skirtY, v: 1.0, col: [outerColor[0] * 0.72, outerColor[1] * 0.72, outerColor[2] * 0.72] },
    ];

    for (let r = 0; r < rings; r++) {
      const spec = ringSpecs[r];
      const idx = r * cols + a;
      positions[idx * 3] = cosT * spec.r;
      positions[idx * 3 + 1] = spec.y;
      positions[idx * 3 + 2] = sinT * spec.r;
      uvs[idx * 2] = an;
      uvs[idx * 2 + 1] = spec.v;
      colors[idx * 3] = spec.col[0];
      colors[idx * 3 + 1] = spec.col[1];
      colors[idx * 3 + 2] = spec.col[2];
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    for (let a = 0; a < radialSegs; a++) {
      const i0 = r * cols + a;
      const i1 = i0 + 1;
      const i2 = i0 + cols;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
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

/**
 * Sculpted 3D arched, axially twisted & cupped sword-fern frond blade anchored at (0,0,0),
 * extending along +Z with tapered base/tip, subtle serrated edge wave, and vertex-color AO
 * darkening at the center rhizome stem.
 */
function buildFernFrondGeometry(THREE, {
  length = 0.66,
  width = 0.27,
  liftHeight = 0.36,
  droopAmount = 0.24,
  vFold = 0.036,
  twist = 0.24,
  latBend = 0.0,
  serrationAmp = 0.055,
  aoBase = 0.34,
  aoTip = 1.06,
  segmentsL = 14,
  segmentsW = 4,
  registerGeo = null,
} = {}) {
  const geo = new THREE.PlaneGeometry(width, length, segmentsW, segmentsL);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const xRaw = pos.getX(i); // [-width/2 .. +width/2]
    const yRaw = pos.getY(i); // [-length/2 .. +length/2]
    const u = clamp((yRaw + length * 0.5) / length, 0, 1); // 0 = base stem, 1 = tip
    const sx = xRaw / (width * 0.5); // -1..+1
    const absS = Math.abs(sx);

    // Tapered lanceolate contour + subtle serrated pinna scallop along outer edge
    const env = Math.sin(Math.pow(u, 0.72) * Math.PI * 0.94 + 0.06);
    const serration = 1.0 + Math.sin(u * Math.PI * 11.0) * serrationAmp * absS * (1.0 - Math.pow(u, 2.0));
    const widthScale = lerp(0.58, 1.08, env) * (u > 0.85 ? lerp(1.0, 0.42, (u - 0.85) / 0.15) : 1.0) * serration;
    const xLocal = xRaw * widthScale;

    // Graceful S-curve arch up then cascade downward
    const archY = Math.sin(Math.pow(u, 0.76) * Math.PI * 0.90) * liftHeight - Math.pow(u, 2.15) * droopAmount;
    const zOut = Math.pow(u, 0.93) * length * 0.92;

    // Pronounced V-channel along central rachis + gentle drooping outer pinna curl
    const foldY = absS * vFold * (1.0 - u * 0.35) - Math.pow(absS, 2.2) * (vFold * 0.62) * Math.sin(u * Math.PI);

    // Axial twist along frond length so blades never look like flat paper planes in FPV
    const ang = twist * Math.pow(u, 1.25);
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const xRot = xLocal * cosA - foldY * sinA;
    const yRot = xLocal * sinA + foldY * cosA;

    // Subtle lateral S-sway
    const swayX = Math.sin(u * Math.PI * 1.15) * latBend * length;

    pos.setXYZ(i, xRot + swayX, archY + yRot, zOut);

    // Vertex-color AO: cool dark spruce-emerald near center stem, warm sunlit olive-gold at tips
    const ao = lerp(aoBase, aoTip, Math.pow(u, 0.72)) * lerp(0.86, 1.04, absS);
    const cIdx = i * 3;
    colors[cIdx] = clamp(ao * lerp(0.76, 1.08, u), 0.18, 1.12);
    colors[cIdx + 1] = clamp(ao * lerp(0.95, 1.05, u), 0.22, 1.12);
    colors[cIdx + 2] = clamp(ao * lerp(1.04, 0.78, u), 0.18, 1.08);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  if (registerGeo) registerGeo(geo);
  return geo;
}

/**
 * Curved multi-plane grass card geometry anchored at y=0.
 */
function buildGrassCardGeometry(THREE, {
  width = 0.42,
  height = 0.52,
  bend = 0.14,
  twist = 0.15,
  segmentsW = 2,
  segmentsH = 6,
  registerGeo = null,
} = {}) {
  const geo = new THREE.PlaneGeometry(width, height, segmentsW, segmentsH);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const yRaw = pos.getY(i);
    const u = clamp((yRaw + height * 0.5) / height, 0, 1);
    const flare = lerp(0.55, 1.18, Math.pow(u, 0.72));
    const nx = x * flare;
    const ny = u * height - Math.pow(u, 2.2) * (bend * 0.35);
    const nz = Math.pow(u, 1.85) * bend;
    const cosT = Math.cos(twist * u);
    const sinT = Math.sin(twist * u);
    pos.setXYZ(i, nx * cosT - nz * sinT, ny, nx * sinT + nz * cosT);
  }
  geo.computeVertexNormals();
  if (registerGeo) registerGeo(geo);
  return geo;
}

/**
 * Slightly convex cupped leaf-cluster card for volumetric shrubs.
 */
function buildShrubCardGeometry(THREE, size = 0.42, cup = 0.08, registerGeo = null) {
  const geo = new THREE.PlaneGeometry(size, size, 3, 3);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r2 = (x * x + y * y) / (size * size * 0.5 + 1e-6);
    pos.setZ(i, -r2 * cup);
  }
  geo.computeVertexNormals();
  if (registerGeo) registerGeo(geo);
  return geo;
}

/**
 * Sculpted fan-shaped bracket shelf mushroom (polypore) geometry anchored at (0,0,0),
 * extending outward along +Z.
 */
function buildPolyporeGeometry(THREE, {
  radius = 0.11,
  thickness = 0.024,
  radialSegs = 14,
  ringSegs = 6,
  registerGeo = null,
} = {}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  // Top + bottom shell welded around outer scalloped rim
  const buildShell = (isTop) => {
    const baseVertexOffset = positions.length / 3;
    for (let r = 0; r <= ringSegs; r++) {
      const rn = r / ringSegs; // 0 = wood attachment, 1 = outer rim
      for (let a = 0; a <= radialSegs; a++) {
        const an = a / radialSegs; // 0..1 across fan arc
        const theta = lerp(-Math.PI * 0.46, Math.PI * 0.46, an);
        const scallop = 1.0 + Math.sin(an * Math.PI * 5) * 0.045 * rn;
        const dist = rn * radius * scallop;

        const x = Math.sin(theta) * dist * 1.18;
        const z = Math.cos(theta) * dist;

        // Tapered profile: thicker near attachment, delicate wavy margin at rim
        const wave = Math.sin(rn * Math.PI * 3.0) * 0.004 + Math.sin(an * Math.PI * 4.0) * 0.004 * rn;
        const halfT = thickness * 0.5 * lerp(1.0, 0.18, Math.pow(rn, 0.85));
        const y = isTop ? (halfT + wave) : (-halfT * 0.65 + wave * 0.5);

        positions.push(x, y, z);
        uvs.push(clamp(0.5 + (x / (radius * 2.4)), 0, 1), clamp(rn, 0, 1));
      }
    }

    const stride = radialSegs + 1;
    for (let r = 0; r < ringSegs; r++) {
      for (let a = 0; a < radialSegs; a++) {
        const i0 = baseVertexOffset + r * stride + a;
        const i1 = i0 + 1;
        const i2 = i0 + stride;
        const i3 = i2 + 1;
        if (isTop) {
          indices.push(i0, i2, i1, i1, i2, i3);
        } else {
          indices.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  buildShell(true);
  buildShell(false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  if (registerGeo) registerGeo(geo);
  return geo;
}

// -----------------------------------------------------------------------------
// Variant Builders
// -----------------------------------------------------------------------------

function buildSwordFernVariant(THREE, {
  rng,
  fernMatOuter,
  fernMatInner,
  crownMat,
  frondCount = 12,
  scale = 1.0,
  registerGeo,
}) {
  const root = new THREE.Group();
  root.name = 'swordFern';

  // Dark mossy rhizome crown anchored slightly below y=0 (-0.08m)
  // merged with a subtle ground contact-shadow base skirt at y = 0.015 (zero extra draw calls)
  const crownGeo = new THREE.SphereGeometry(0.115 * scale, 12, 8);
  crownGeo.scale(1.14, 0.78, 1.14);
  crownGeo.translate(0, 0.005 * scale, 0); // bottoms at ~ -0.08m
  bakeBaseAOToGeometry(THREE, crownGeo, {
    yLow: -0.06 * scale,
    yHigh: 0.09 * scale,
    minAO: 0.44,
    maxAO: 0.94,
    coolShift: 0.08,
  });
  const fernCollarGeo = buildGroundContactCollarGeometry(THREE, {
    innerRadius: 0.085 * scale,
    outerRadius: 0.32 * scale,
    topY: 0.022 * scale,
    rimY: 0.015 * scale,
    skirtY: -0.028 * scale,
    radialSegs: 12,
    seed: Math.round(scale * 100) + 19,
    wobble: 0.18,
    innerColor: [0.34, 0.30, 0.24],
    outerColor: [0.16, 0.14, 0.12],
  });
  const crown = new THREE.Mesh(
    mergeSimpleGeometries(THREE, [crownGeo, fernCollarGeo], registerGeo),
    crownMat
  );
  crown.name = 'swordFern_crown';
  root.add(crown);

  // Outer mature gracefully arching rosette (6–8 sculpted twisted fronds)
  const outerCount = clamp(Math.round(frondCount * 0.65), 6, 8);
  const innerCount = clamp(frondCount - outerCount, 3, 6);

  const outerFrondGeos = [];
  const innerFrondGeos = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < outerCount; i++) {
    const yaw = (i / outerCount) * Math.PI * 2 + (rng() - 0.5) * 0.34;
    const fGeo = buildFernFrondGeometry(THREE, {
      length: lerp(0.58, 0.72, rng()) * scale,
      width: lerp(0.24, 0.30, rng()) * scale,
      liftHeight: lerp(0.32, 0.44, rng()) * scale,
      droopAmount: lerp(0.18, 0.30, rng()) * scale,
      vFold: lerp(0.032, 0.044, rng()) * scale,
      twist: (rng() < 0.5 ? 1 : -1) * lerp(0.18, 0.36, rng()),
      latBend: (rng() - 0.5) * 0.14,
      serrationAmp: 0.06,
      aoBase: 0.42,
      aoTip: 1.06,
      segmentsL: 14,
      segmentsW: 4,
    });
    dummy.position.set(Math.sin(yaw) * 0.028 * scale, 0.032 * scale, Math.cos(yaw) * 0.028 * scale);
    dummy.rotation.set(
      -0.08 + (rng() - 0.5) * 0.16,
      yaw,
      (rng() - 0.5) * 0.18
    );
    const s = lerp(0.92, 1.08, rng());
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    fGeo.applyMatrix4(dummy.matrix);
    outerFrondGeos.push(fGeo);
  }

  // Inner younger upright rosette fronds rising from the dark rhizome heart
  for (let i = 0; i < innerCount; i++) {
    const yaw = (i / innerCount) * Math.PI * 2 + Math.PI / innerCount + (rng() - 0.5) * 0.38;
    const fGeo = buildFernFrondGeometry(THREE, {
      length: lerp(0.42, 0.54, rng()) * scale,
      width: lerp(0.19, 0.24, rng()) * scale,
      liftHeight: lerp(0.40, 0.52, rng()) * scale,
      droopAmount: lerp(0.08, 0.15, rng()) * scale,
      vFold: lerp(0.034, 0.046, rng()) * scale,
      twist: (rng() < 0.5 ? 1 : -1) * lerp(0.16, 0.30, rng()),
      latBend: (rng() - 0.5) * 0.10,
      serrationAmp: 0.05,
      aoBase: 0.46,
      aoTip: 1.12,
      segmentsL: 12,
      segmentsW: 4,
    });
    dummy.position.set(Math.sin(yaw) * 0.015 * scale, 0.045 * scale, Math.cos(yaw) * 0.015 * scale);
    dummy.rotation.set(
      -0.42 + (rng() - 0.5) * 0.16,
      yaw,
      (rng() - 0.5) * 0.14
    );
    const s = lerp(0.88, 1.06, rng());
    dummy.scale.set(s, lerp(0.98, 1.18, rng()), s);
    dummy.updateMatrix();
    fGeo.applyMatrix4(dummy.matrix);
    innerFrondGeos.push(fGeo);
  }

  const outerMerged = mergeSimpleGeometries(THREE, outerFrondGeos, registerGeo);
  bakeBaseAOToGeometry(THREE, outerMerged, {
    yLow: 0.04 * scale,
    yHigh: 0.34 * scale,
    minAO: 0.72,
    maxAO: 1.0,
    coolShift: 0.06,
  });
  const outerMesh = new THREE.Mesh(outerMerged, fernMatOuter);
  outerMesh.name = 'swordFern_outerRosette';
  root.add(outerMesh);

  const innerMerged = mergeSimpleGeometries(THREE, innerFrondGeos, registerGeo);
  bakeBaseAOToGeometry(THREE, innerMerged, {
    yLow: 0.04 * scale,
    yHigh: 0.36 * scale,
    minAO: 0.74,
    maxAO: 1.0,
    coolShift: 0.05,
  });
  const innerMesh = new THREE.Mesh(innerMerged, fernMatInner);
  innerMesh.name = 'swordFern_innerRosette';
  root.add(innerMesh);

  applyShadowsRecursive(root);
  return root;
}

function buildAlpineGrassVariant(THREE, { rng, grassMat, grassMatDry, humusMat, registerGeo }) {
  const root = new THREE.Group();
  root.name = 'alpineGrassClump';

  // Dark soil/humus root tuft with -0.06m root skirt anchored to y = -0.14m
  // merged with a subtle ground contact-shadow collar at y = 0.015 (zero extra draw calls)
  const moundGeo = new THREE.CylinderGeometry(0.19, 0.26, 0.17, 10);
  moundGeo.translate(0, -0.055, 0); // bottom at y = -0.14 (-0.06m deeper root skirt)
  bakeBaseAOToGeometry(THREE, moundGeo, {
    yLow: -0.12,
    yHigh: 0.06,
    minAO: 0.42,
    maxAO: 0.90,
    coolShift: 0.08,
  });
  const grassCollarGeo = buildGroundContactCollarGeometry(THREE, {
    innerRadius: 0.17,
    outerRadius: 0.34,
    topY: 0.024,
    rimY: 0.015,
    skirtY: -0.028,
    radialSegs: 12,
    seed: 43,
    wobble: 0.16,
    innerColor: [0.32, 0.28, 0.22],
    outerColor: [0.15, 0.13, 0.11],
  });
  const mound = new THREE.Mesh(
    mergeSimpleGeometries(THREE, [moundGeo, grassCollarGeo], registerGeo),
    humusMat
  );
  mound.name = 'alpineGrass_rootMound';
  root.add(mound);

  const cardGeoTall = buildGrassCardGeometry(THREE, {
    width: 0.44,
    height: 0.55,
    bend: 0.15,
    twist: 0.18,
    registerGeo,
  });
  const cardGeoMid = buildGrassCardGeometry(THREE, {
    width: 0.40,
    height: 0.43,
    bend: 0.18,
    twist: -0.14,
    registerGeo,
  });

  // 10 outer splaying tussock planes (sunk -0.06m for clean terrain grounding)
  const outerPlanes = 10;
  for (let i = 0; i < outerPlanes; i++) {
    const yaw = (i / outerPlanes) * Math.PI * 2 + (rng() - 0.5) * 0.26;
    const mat = rng() < 0.34 ? grassMatDry : grassMat;
    const card = new THREE.Mesh(cardGeoMid, mat);
    card.position.set(Math.sin(yaw) * 0.11, -0.09, Math.cos(yaw) * 0.11);
    card.rotation.set(0.18 + rng() * 0.18, yaw, (rng() - 0.5) * 0.12);
    card.scale.set(lerp(0.88, 1.12, rng()), lerp(0.88, 1.14, rng()), 1);
    root.add(card);
  }

  // 8 inner upright sedge planes for dense core silhouette
  const innerPlanes = 8;
  for (let i = 0; i < innerPlanes; i++) {
    const yaw = (i / innerPlanes) * Math.PI * 2 + 0.2 + (rng() - 0.5) * 0.32;
    const card = new THREE.Mesh(cardGeoTall, rng() < 0.25 ? grassMatDry : grassMat);
    card.position.set(Math.sin(yaw) * 0.045, -0.10, Math.cos(yaw) * 0.045);
    card.rotation.set(-0.04 + rng() * 0.14, yaw, (rng() - 0.5) * 0.14);
    card.scale.set(lerp(0.86, 1.05, rng()), lerp(0.90, 1.05, rng()), 1);
    root.add(card);
  }

  applyShadowsRecursive(root);
  const srcGeos = new Set();
  root.traverse((obj) => { if (obj.isMesh && obj.geometry) srcGeos.add(obj.geometry); });
  mergeStaticMeshesInGroup(root, { recursive: true });
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry && !srcGeos.has(obj.geometry)) {
      registerGeo(obj.geometry);
      if (obj.material === grassMat || obj.material === grassMatDry) {
        bakeBaseAOToGeometry(THREE, obj.geometry, {
          yLow: 0.06,
          yHigh: 0.40,
          minAO: 0.44,
          maxAO: 1.0,
          coolShift: 0.06,
        });
      }
    }
  });
  return root;
}

function buildForestShrubVariant(THREE, {
  rng,
  woodMat,
  leafMat,
  berryRedMat,
  berryPurpleMat,
  registerGeo,
}) {
  const root = new THREE.Group();
  root.name = 'forestShrub';

  // Root collar anchor with -0.06m root skirt reaching down to y = -0.14m
  const collarGeo = new THREE.CylinderGeometry(0.085, 0.155, 0.20, 9);
  registerGeo(collarGeo);
  const collar = new THREE.Mesh(collarGeo, woodMat);
  collar.position.y = -0.04; // bottom at y = -0.14 (-0.06m deeper root skirt)
  root.add(collar);

  const cardGeo = buildShrubCardGeometry(THREE, 0.44, 0.085, registerGeo);
  const smallCardGeo = buildShrubCardGeometry(THREE, 0.33, 0.065, registerGeo);
  const berryGeo = new THREE.SphereGeometry(0.014, 7, 6);
  registerGeo(berryGeo);

  // 5 gnarled primary woody branches + secondary twigs
  const mainBranches = 5;
  for (let i = 0; i < mainBranches; i++) {
    const yaw = (i / mainBranches) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const reach = lerp(0.32, 0.48, rng());
    const topY = lerp(0.40, 0.58, rng());

    const pts = [
      new THREE.Vector3(0, -0.13, 0),
      new THREE.Vector3(Math.sin(yaw) * reach * 0.32 + (rng() - 0.5) * 0.06, topY * 0.34, Math.cos(yaw) * reach * 0.32 + (rng() - 0.5) * 0.06),
      new THREE.Vector3(Math.sin(yaw + 0.15) * reach * 0.72, topY * 0.72, Math.cos(yaw + 0.15) * reach * 0.72),
      new THREE.Vector3(Math.sin(yaw) * reach, topY, Math.cos(yaw) * reach),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const branchGeo = new THREE.TubeGeometry(curve, 10, 0.021, 6, false);
    registerGeo(branchGeo);
    const branchMesh = new THREE.Mesh(branchGeo, woodMat);
    root.add(branchMesh);

    // 2 diverging secondary twigs per primary limb
    for (let t = 0; t < 2; t++) {
      const origin = pts[t === 0 ? 1 : 2].clone();
      const twigYaw = yaw + (t === 0 ? -0.65 : 0.65) + (rng() - 0.5) * 0.3;
      const twigReach = lerp(0.18, 0.28, rng());
      const twigTop = origin.y + lerp(0.16, 0.26, rng());
      const twigPts = [
        origin,
        new THREE.Vector3(
          origin.x + Math.sin(twigYaw) * twigReach * 0.55,
          lerp(origin.y, twigTop, 0.6),
          origin.z + Math.cos(twigYaw) * twigReach * 0.55
        ),
        new THREE.Vector3(
          origin.x + Math.sin(twigYaw) * twigReach,
          twigTop,
          origin.z + Math.cos(twigYaw) * twigReach
        ),
      ];
      const twigCurve = new THREE.CatmullRomCurve3(twigPts);
      const twigGeo = new THREE.TubeGeometry(twigCurve, 6, 0.011, 5, false);
      registerGeo(twigGeo);
      root.add(new THREE.Mesh(twigGeo, woodMat));

      // Place layered leaf-cluster cards around twig tips
      const tip = twigPts[2];
      for (let c = 0; c < 2; c++) {
        const card = new THREE.Mesh(c === 0 ? cardGeo : smallCardGeo, leafMat);
        card.position.set(
          tip.x + (rng() - 0.5) * 0.08,
          tip.y + (rng() - 0.5) * 0.07,
          tip.z + (rng() - 0.5) * 0.08
        );
        card.rotation.set(
          -0.55 + (rng() - 0.5) * 0.65,
          twigYaw + (c === 0 ? 0.35 : -0.95) + (rng() - 0.5) * 0.4,
          (rng() - 0.5) * 0.55
        );
        root.add(card);
      }

      // Tiny red/purple mountain huckleberries beneath twig sprays
      for (let b = 0; b < 2; b++) {
        const berry = new THREE.Mesh(berryGeo, rng() < 0.52 ? berryPurpleMat : berryRedMat);
        berry.position.set(
          tip.x + (rng() - 0.5) * 0.14,
          tip.y - 0.02 + (rng() - 0.5) * 0.08,
          tip.z + (rng() - 0.5) * 0.14
        );
        root.add(berry);
      }
    }

    // Crown cards at primary limb tip
    const pTip = pts[3];
    for (let c = 0; c < 2; c++) {
      const card = new THREE.Mesh(cardGeo, leafMat);
      card.position.set(
        pTip.x + (rng() - 0.5) * 0.08,
        pTip.y + (rng() - 0.5) * 0.08,
        pTip.z + (rng() - 0.5) * 0.08
      );
      card.rotation.set(
        -0.7 + (rng() - 0.5) * 0.55,
        yaw + c * 1.45 + (rng() - 0.5) * 0.35,
        (rng() - 0.5) * 0.45
      );
      root.add(card);
    }
  }

  // Central upper crown volume cards
  for (let i = 0; i < 4; i++) {
    const yaw = (i / 4) * Math.PI * 2 + 0.4;
    const card = new THREE.Mesh(cardGeo, leafMat);
    card.position.set(Math.sin(yaw) * 0.11, 0.56 + (rng() - 0.5) * 0.12, Math.cos(yaw) * 0.11);
    card.rotation.set(-0.92 + (rng() - 0.5) * 0.35, yaw, (rng() - 0.5) * 0.4);
    root.add(card);
  }

  applyShadowsRecursive(root);
  const srcGeos = new Set();
  root.traverse((obj) => { if (obj.isMesh && obj.geometry) srcGeos.add(obj.geometry); });
  mergeStaticMeshesInGroup(root, { recursive: true });
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry && !srcGeos.has(obj.geometry)) {
      if (obj.material === leafMat) {
        registerGeo(obj.geometry);
        bakeBaseAOToGeometry(THREE, obj.geometry, {
          yLow: 0.08,
          yHigh: 0.54,
          minAO: 0.45,
          maxAO: 1.0,
          coolShift: 0.06,
        });
      } else if (obj.material === woodMat) {
        bakeBaseAOToGeometry(THREE, obj.geometry, {
          yLow: -0.02,
          yHigh: 0.36,
          minAO: 0.44,
          maxAO: 1.0,
          coolShift: 0.07,
        });
        const shrubCollarGeo = buildGroundContactCollarGeometry(THREE, {
          innerRadius: 0.11,
          outerRadius: 0.40,
          topY: 0.024,
          rimY: 0.015,
          skirtY: -0.030,
          radialSegs: 14,
          seed: 71,
          wobble: 0.19,
          innerColor: [0.30, 0.25, 0.20],
          outerColor: [0.14, 0.12, 0.10],
        });
        obj.geometry = mergeSimpleGeometries(THREE, [obj.geometry, shrubCollarGeo], registerGeo);
      } else {
        registerGeo(obj.geometry);
      }
    }
  });
  return root;
}

function buildMossyFallenLogVariant(THREE, {
  rng,
  seed,
  barkMat,
  mossMat,
  heartwoodMat,
  polyporeMat,
  fernMatOuter,
  fernMatInner,
  crownMat,
  registerGeo,
}) {
  const root = new THREE.Group();
  root.name = 'mossyFallenLog';

  const length = 2.6;
  const radius = 0.18; // diameter = 0.36m
  const radialSegs = 24;
  const heightSegs = 22;

  // Displaced decaying log oriented horizontally along Z axis
  const logGeo = new THREE.CylinderGeometry(radius * 0.92, radius * 1.04, length, radialSegs, heightSegs, true);
  logGeo.rotateX(Math.PI * 0.5);
  const pos = logGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(y, x);
    const zn = (z + length * 0.5) / length;
    const bendX = Math.sin(zn * Math.PI) * 0.055;
    const gnarl = (fbm2D(angle * 1.8 + 3.1, zn * 4.5, seed + 701, 3) - 0.5) * 0.036;
    const rOrig = Math.sqrt(x * x + y * y) || 1;
    const nr = rOrig + gnarl;
    pos.setXYZ(i, (x / rOrig) * nr + bendX, (y / rOrig) * nr, z);
  }
  logGeo.computeVertexNormals();
  registerGeo(logGeo);

  const logYCenter = 0.105; // bottom of radius 0.18 sits at ~ -0.075..-0.08m
  const logMesh = new THREE.Mesh(logGeo, barkMat);
  logMesh.name = 'fallenLog_bark';
  logMesh.position.y = logYCenter;
  root.add(logMesh);

  // Heartwood end caps (both ends)
  for (const endSign of [-1, 1]) {
    const capR = endSign < 0 ? radius * 1.02 : radius * 0.91;
    const capGeo = new THREE.CircleGeometry(capR, radialSegs);
    if (endSign < 0) capGeo.rotateY(Math.PI);
    registerGeo(capGeo);
    const cap = new THREE.Mesh(capGeo, heartwoodMat);
    cap.position.set(0, logYCenter, endSign * (length * 0.5));
    root.add(cap);
  }

  // Thick velvet green moss cap draping the upper ~150° arc of the log
  const mossArcStart = Math.PI * 0.08;
  const mossArcLen = Math.PI * 0.84;
  const mossGeo = new THREE.CylinderGeometry(
    radius * 0.96,
    radius * 1.06,
    length * 0.94,
    20,
    18,
    true,
    mossArcStart,
    mossArcLen
  );
  // Orient open half-shell onto the top (+Y) of the Z-aligned log
  mossGeo.rotateZ(Math.PI * 0.5);
  mossGeo.rotateY(Math.PI * 0.5);
  const mPos = mossGeo.attributes.position;
  for (let i = 0; i < mPos.count; i++) {
    const x = mPos.getX(i);
    const y = mPos.getY(i);
    const z = mPos.getZ(i);
    const zn = (z + length * 0.47) / (length * 0.94);
    const bendX = Math.sin(clamp(zn, 0, 1) * Math.PI) * 0.055;
    const edgeFade = Math.sin(clamp(zn, 0, 1) * Math.PI);
    const puff = fbm2D(x * 7.5 + 2.0, z * 4.2 + 1.0, seed + 811, 3);
    const thickness = lerp(0.015, 0.058, puff) * lerp(0.45, 1.0, edgeFade);
    const len = Math.sqrt(x * x + y * y) || 1;
    mPos.setXYZ(i, (x / len) * (len + thickness) + bendX, (y / len) * (len + thickness) + 0.008, z);
  }
  mossGeo.computeVertexNormals();
  registerGeo(mossGeo);
  const mossCap = new THREE.Mesh(mossGeo, mossMat);
  mossCap.name = 'fallenLog_mossCap';
  mossCap.position.y = logYCenter;
  root.add(mossCap);

  // 6 sculpted cream/ochre bracket shelf mushrooms (polypores) along damp side
  const polyporeSpecs = [
    { z: -0.78, y: 0.14, r: 0.125, t: 0.026, side: -1, yaw: -0.14 },
    { z: -0.62, y: 0.09, r: 0.095, t: 0.022, side: -1, yaw: 0.08 },
    { z: -0.46, y: 0.16, r: 0.082, t: 0.019, side: -1, yaw: -0.06 },
    { z: 0.14, y: 0.15, r: 0.118, t: 0.025, side: -1, yaw: 0.12 },
    { z: 0.30, y: 0.10, r: 0.086, t: 0.020, side: -1, yaw: -0.08 },
    { z: 0.72, y: 0.13, r: 0.106, t: 0.023, side: 1, yaw: 0.06 },
  ];

  for (const spec of polyporeSpecs) {
    const pGeo = buildPolyporeGeometry(THREE, {
      radius: spec.r,
      thickness: spec.t,
      registerGeo,
    });
    const shelf = new THREE.Mesh(pGeo, polyporeMat);
    const zn = (spec.z + length * 0.5) / length;
    const bendX = Math.sin(zn * Math.PI) * 0.055;
    shelf.position.set(bendX + spec.side * (radius * 0.86), spec.y, spec.z);
    shelf.rotation.set(
      (rng() - 0.5) * 0.06,
      (spec.side < 0 ? -Math.PI * 0.5 : Math.PI * 0.5) + spec.yaw,
      (rng() - 0.5) * 0.08
    );
    root.add(shelf);
  }

  // Two small sprouting ferns tucked beside the damp flanks of the log
  const smallFernA = buildSwordFernVariant(THREE, {
    rng,
    fernMatOuter,
    fernMatInner,
    crownMat,
    frondCount: 10,
    scale: 0.52,
    registerGeo,
  });
  smallFernA.name = 'fallenLog_sproutFernA';
  smallFernA.position.set(0.24, -0.02, -0.42);
  smallFernA.rotation.y = 0.5;
  root.add(smallFernA);

  const smallFernB = buildSwordFernVariant(THREE, {
    rng,
    fernMatOuter,
    fernMatInner,
    crownMat,
    frondCount: 9,
    scale: 0.44,
    registerGeo,
  });
  smallFernB.name = 'fallenLog_sproutFernB';
  smallFernB.position.set(-0.22, -0.02, 0.58);
  smallFernB.rotation.y = 2.1;
  root.add(smallFernB);

  applyShadowsRecursive(root);
  const srcGeos = new Set();
  root.traverse((obj) => { if (obj.isMesh && obj.geometry) srcGeos.add(obj.geometry); });
  mergeStaticMeshesInGroup(root, { recursive: true });
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry && !srcGeos.has(obj.geometry)) registerGeo(obj.geometry);
  });
  return root;
}

// -----------------------------------------------------------------------------
// Main Public Factory
// -----------------------------------------------------------------------------

/**
 * Creates hyper-detailed Pacific-Northwest / Alpine trail foliage variants and
 * arranges them in a showcase cluster.
 *
 * @param {object} THREE - The Three.js module namespace (no bare imports).
 * @param {object} [options] - Optional settings.
 * @param {number} [options.seed=1337] - Deterministic PRNG seed.
 * @param {number} [options.anisotropy=4] - Max anisotropy hint for textures.
 * @returns {{ group: THREE.Group, variants: object, bounds: THREE.Box3, dispose: Function }}
 */
export function createTrailFoliage(THREE, options = {}) {
  if (!THREE || !THREE.Group || !THREE.CanvasTexture) {
    throw new Error('createTrailFoliage(THREE, options) requires a valid Three.js namespace object.');
  }

  const seed = options.seed ?? 1337;
  const anisotropy = options.anisotropy ?? 4;
  const rng = createRng(seed);

  const disposables = {
    textures: [],
    materials: [],
    geometries: [],
  };

  const registerTex = (tex) => {
    tex.anisotropy = anisotropy;
    disposables.textures.push(tex);
    return tex;
  };
  const registerMat = (mat) => {
    disposables.materials.push(mat);
    return mat;
  };
  const registerGeo = (geo) => {
    disposables.geometries.push(geo);
    return geo;
  };

  // --- Synthesize Procedural PBR Texture Sets ---
  const fernTex = createSwordFernTextures(THREE, seed, registerTex);
  const grassTex = createAlpineGrassTextures(THREE, seed, registerTex);
  const shrubTex = createShrubClusterTextures(THREE, seed, registerTex);
  const barkTex = createMossyBarkTextures(THREE, seed, registerTex);
  const mossTex = createVelvetMossTextures(THREE, seed, registerTex);
  const polyporeTex = createPolyporeTextures(THREE, seed, registerTex);
  const heartwoodMap = createHeartwoodTexture(THREE, seed, registerTex);

  // --- Shared Golden Hour Sun & Wind Shader Helper ---
  const sharedTime = { value: 0.0 };
  const sharedWind = { value: options.windStrength ?? 1.0 };
  const sharedSunDir = {
    value: options.sunDir
      ? new THREE.Vector3(options.sunDir.x, options.sunDir.y, options.sunDir.z).normalize()
      : new THREE.Vector3(0.58, 0.28, 0.76).normalize(),
  };

  const applyGoldenHourUndergrowthShader = (mat, cacheKey, { swayAmp = 0.045, sssStrength = 1.55, tipAxis = 'uvY' } = {}) => {
    mat.userData.uTime = sharedTime;
    mat.userData.uWindStrength = sharedWind;
    mat.userData.uSunDir = sharedSunDir;
    mat.customProgramCacheKey = () => cacheKey;

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = sharedTime;
      shader.uniforms.uWindStrength = sharedWind;
      shader.uniforms.uSunDir = sharedSunDir;
      shader.uniforms.uSwayAmp = { value: swayAmp };
      shader.uniforms.uSssStrength = { value: sssStrength };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWindStrength;
          uniform float uSwayAmp;
          varying vec3 vUgWorldPos;
          varying vec3 vUgWorldNormal;
          varying float vUgTip;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 _ugAnchor = modelMatrix[3].xyz;
          #ifdef USE_INSTANCING
            _ugAnchor = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
          #endif
          float _ugTip = 0.5;
          #ifdef USE_UV
            _ugTip = ${tipAxis === 'uvY' ? 'uv.y' : 'clamp(transformed.y * 1.8, 0.0, 1.0)'};
          #endif
          float _ugFlex = _ugTip * _ugTip;
          float _ugPhase = _ugAnchor.x * 0.41 + _ugAnchor.z * 0.37 + transformed.x * 1.9 + transformed.z * 1.7;
          float _ugWave = sin(uTime * 1.85 + _ugPhase) + 0.42 * sin(uTime * 3.15 + _ugPhase * 1.5);
          transformed.x += _ugWave * uSwayAmp * _ugFlex * uWindStrength;
          transformed.z += cos(uTime * 1.45 + _ugPhase * 1.15) * (uSwayAmp * 0.68) * _ugFlex * uWindStrength;
          transformed.y += sin(uTime * 2.3 + _ugPhase) * (uSwayAmp * 0.22) * _ugFlex * uWindStrength;

          vUgTip = _ugTip;

          vec4 _ugWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            _ugWp = instanceMatrix * _ugWp;
          #endif
          _ugWp = modelMatrix * _ugWp;
          vUgWorldPos = _ugWp.xyz;

          vec3 _ugWN = objectNormal;
          #ifdef USE_INSTANCING
            _ugWN = mat3(instanceMatrix) * _ugWN;
          #endif
          vUgWorldNormal = normalize(mat3(modelMatrix) * _ugWN);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform vec3 uSunDir;
          uniform float uSssStrength;
          varying vec3 vUgWorldPos;
          varying vec3 vUgWorldNormal;
          varying float vUgTip;`
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          // Golden Hour Undergrowth: Wrap-diffuse + Cool Spruce-Teal Shadow + Backlit SSS
          vec3 _uSun = normalize(uSunDir);
          vec3 _uN = normalize(gl_FrontFacing ? vUgWorldNormal : -vUgWorldNormal);
          vec3 _uV = normalize(cameraPosition - vUgWorldPos);

          float _uNdotL = dot(_uN, _uSun);
          float _uSky = clamp(_uN.y * 0.5 + 0.5, 0.0, 1.0);

          // Warm wrap-diffuse for soft sunlit frond readability
          float _uWrap = pow(clamp((_uNdotL + 0.62) / 1.62, 0.0, 1.0), 1.3);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.16, 0.88, 0.42) * (_uWrap * 0.20 * (0.4 + 0.6 * vUgTip));

          // Cool deep spruce-teal shadow lift (eliminates flat muddy shadow floor)
          float _uShadow = clamp(1.0 - max(_uNdotL, 0.0) * 1.1, 0.0, 1.0);
          vec3 _uTeal = vec3(0.015, 0.042, 0.048) * (0.45 + 0.55 * _uSky);
          reflectedLight.indirectDiffuse += _uTeal * _uShadow * (0.42 + 0.58 * vUgTip) * (0.7 + 0.6 * diffuseColor.rgb);

          // Warm golden backlit subsurface translucency through thin fern pinnae / grass blades
          float _uBack = pow(clamp(dot(_uV, -_uSun), 0.0, 1.0), 2.35);
          float _uThin = smoothstep(0.12, 0.92, vUgTip);
          vec3 _uSssTint = vec3(0.66, 0.52, 0.10);
          reflectedLight.directDiffuse += diffuseColor.rgb * _uSssTint * _uBack * (0.35 + 1.05 * _uThin) * uSssStrength;

          // Delicate golden rim highlight along serrated frond edges
          float _uRim = pow(clamp(1.0 - abs(dot(_uN, _uV)), 0.0, 1.0), 2.4);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(0.45, 0.34, 0.09) * _uRim * smoothstep(-0.3, 0.6, _uNdotL) * _uThin * 0.42;`
        );
    };
  };

  // --- Construct PBR Materials ---
  const fernMatOuter = registerMat(new THREE.MeshStandardMaterial({
    map: fernTex.map,
    normalMap: fernTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    alphaTest: 0.40,
    side: THREE.DoubleSide,
    roughness: 0.62,
    metalness: 0.0,
    color: new THREE.Color(0xcfd8c0),
    vertexColors: true,
  }));
  applyGoldenHourUndergrowthShader(fernMatOuter, 'apex-dh29-fern-outer-gh-v1', {
    swayAmp: 0.052,
    sssStrength: 1.45,
    tipAxis: 'uvY',
  });

  const fernMatInner = registerMat(new THREE.MeshStandardMaterial({
    map: fernTex.map,
    normalMap: fernTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    alphaTest: 0.40,
    side: THREE.DoubleSide,
    roughness: 0.56,
    metalness: 0.0,
    color: new THREE.Color(0xdde4cc),
    vertexColors: true,
  }));
  applyGoldenHourUndergrowthShader(fernMatInner, 'apex-dh29-fern-inner-gh-v1', {
    swayAmp: 0.044,
    sssStrength: 1.65,
    tipAxis: 'uvY',
  });

  const crownMat = registerMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x233018),
    roughness: 0.94,
    metalness: 0.0,
    normalMap: mossTex.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    vertexColors: true,
  }));

  const grassMat = registerMat(new THREE.MeshStandardMaterial({
    map: grassTex.map,
    normalMap: grassTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    alphaTest: 0.40,
    side: THREE.DoubleSide,
    roughness: 0.74,
    metalness: 0.0,
    color: new THREE.Color(0xcfd4be),
    vertexColors: true,
  }));
  applyGoldenHourUndergrowthShader(grassMat, 'apex-dh29-grass-gh-v1', {
    swayAmp: 0.068,
    sssStrength: 1.30,
    tipAxis: 'uvY',
  });

  const grassMatDry = registerMat(new THREE.MeshStandardMaterial({
    map: grassTex.map,
    normalMap: grassTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    alphaTest: 0.40,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.0,
    color: new THREE.Color(0xcab282),
    vertexColors: true,
  }));
  applyGoldenHourUndergrowthShader(grassMatDry, 'apex-dh29-grass-dry-gh-v1', {
    swayAmp: 0.072,
    sssStrength: 1.40,
    tipAxis: 'uvY',
  });

  const humusMat = registerMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x2b2318),
    roughness: 0.96,
    metalness: 0.0,
    vertexColors: true,
  }));

  const woodMat = registerMat(new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: barkTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.0,
    color: new THREE.Color(0x8e725c),
    vertexColors: true,
  }));

  const shrubLeafMat = registerMat(new THREE.MeshStandardMaterial({
    map: shrubTex.map,
    normalMap: shrubTex.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    alphaTest: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.56,
    metalness: 0.02,
    color: new THREE.Color(0xcbd0bd),
    vertexColors: true,
  }));
  applyGoldenHourUndergrowthShader(shrubLeafMat, 'apex-dh29-shrub-gh-v1', {
    swayAmp: 0.032,
    sssStrength: 1.25,
    tipAxis: 'worldH',
  });

  const berryRedMat = registerMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x9b1f2c),
    roughness: 0.28,
    metalness: 0.05,
  }));

  const berryPurpleMat = registerMat(new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x4b1d5a),
    roughness: 0.26,
    metalness: 0.06,
  }));

  const barkMat = registerMat(new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: barkTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
  }));

  const mossMat = registerMat(new THREE.MeshStandardMaterial({
    map: mossTex.map,
    normalMap: mossTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: mossTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
  }));

  const heartwoodMat = registerMat(new THREE.MeshStandardMaterial({
    map: heartwoodMap,
    roughness: 0.88,
    metalness: 0.0,
  }));

  const polyporeMat = registerMat(new THREE.MeshStandardMaterial({
    map: polyporeTex.map,
    normalMap: polyporeTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: polyporeTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
  }));

  // --- Build 4 Distinct Ready-to-Place Variant Groups ---
  const swordFern = buildSwordFernVariant(THREE, {
    rng,
    fernMatOuter,
    fernMatInner,
    crownMat,
    frondCount: 12,
    scale: 1.0,
    registerGeo,
  });

  const alpineGrassClump = buildAlpineGrassVariant(THREE, {
    rng,
    grassMat,
    grassMatDry,
    humusMat,
    registerGeo,
  });

  const forestShrub = buildForestShrubVariant(THREE, {
    rng,
    woodMat,
    leafMat: shrubLeafMat,
    berryRedMat,
    berryPurpleMat,
    registerGeo,
  });

  const mossyFallenLog = buildMossyFallenLogVariant(THREE, {
    rng,
    seed,
    barkMat,
    mossMat,
    heartwoodMat,
    polyporeMat,
    fernMatOuter,
    fernMatInner,
    crownMat,
    registerGeo,
  });

  const variants = {
    swordFern,
    alpineGrassClump,
    forestShrub,
    mossyFallenLog,
  };

  // --- Arrange Showcase Cluster ---
  const group = new THREE.Group();
  group.name = 'trailFoliageShowcase';

  swordFern.position.set(-2.2, 0, 0);
  alpineGrassClump.position.set(-0.7, 0, 0);
  forestShrub.position.set(0.9, 0, 0);
  mossyFallenLog.position.set(2.7, 0, 0);

  group.add(swordFern, alpineGrassClump, forestShrub, mossyFallenLog);

  const bounds = new THREE.Box3().setFromObject(group);

  const dispose = () => {
    for (const geo of disposables.geometries) {
      if (geo && typeof geo.dispose === 'function') geo.dispose();
    }
    for (const mat of disposables.materials) {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
    for (const tex of disposables.textures) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    }
    disposables.geometries.length = 0;
    disposables.materials.length = 0;
    disposables.textures.length = 0;
  };

  return {
    group,
    variants,
    bounds,
    dispose,
  };
}
