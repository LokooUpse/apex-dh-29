/**
 * FpvForearmGeometry.js — First-Person DH MTB Rider Forearms, Jersey Sleeves & Elbow Guards
 *
 * Completely rebuilt anatomical standalone procedural 3D geometry & PBR texture module
 * for the APEX DH-29 rider. Zero external assets or CDNs — 100% procedural Three.js
 * geometry + 512×512 offscreen <canvas> PBR maps (Albedo + Tangent-Space Normal + Roughness)
 * with graceful headless fallback.
 *
 * Local coordinate system (meters):
 *   - Origin (0, 0, 0): wrist center (`wristSocket`)
 *   - Forearm axis: extends straight along -Z from wrist (z = 0.00) to elbow (z = -0.34)
 *   - +Y: dorsal / top of forearm
 *   - -Y: palmar / ventral underside of forearm
 *   - +X (side === 'left') / -X (side === 'right'): outer / lateral side
 *   - `elbowSocket` & `elbowPivot`: located at (0, 0, -0.34)
 *
 * Anatomical proportions (athletic DH MTB rider, zero pinch):
 *   - Wrist entry (t = 0.00..0.06): rx = 0.035m, ry = 0.026m (matches FpvGlove cuff 0.038×0.028)
 *   - Mid-forearm belly (t = 0.55): rx = 0.053m, ry = 0.049m (smooth brachioradialis + flexor swell)
 *   - Upper forearm / elbow (t = 0.65..1.00): rx = 0.055m, ry = 0.052m with closed dark end-cap
 *
 * Exported API:
 *   createSharedFpvForearmAssets(THREE)
 *     -> { fpvJerseyTextures, fpvCarbonTextures, fpvRibCuffTextures, materials, dispose() }
 *   createFpvForearm(THREE, side = 'left', sharedAssets = null)
 *     -> { group, wristSocket, elbowSocket, elbowPivot, materials, dispose() }
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

const TEXTURE_SIZE = 512;
const FOREARM_LENGTH = 0.34;
const ROSE_HEX = '#e04a82';
const ROSE_INT = 0xe04a82;
const CHARCOAL_HEX = '#2c323e';
const STONE_CREAM_HEX = '#e4dfd6';

// ---------------------------------------------------------------------------
// Math & Deterministic PRNG Helpers
// ---------------------------------------------------------------------------

function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width, height) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

function configureTexture(THREE, canvas, { srgb = false, repeatX = 1, repeatY = 1, anisotropy = 4 } = {}) {
  if (!canvas || !THREE || !THREE.CanvasTexture) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (srgb && 'sRGBEncoding' in THREE) {
    tex.encoding = THREE.sRGBEncoding;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Convert a Float32Array height field [0..1] of size w×h into a tangent-space RGB normal canvas.
 */
function heightFieldToNormalCanvas(heights, w, h, strength = 2.4) {
  const canvas = makeCanvas(w, h);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const sample = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return heights[wy * w + wx];
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Sobel 3x3 gradient for clean, artifact-free normal vectors
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// 512×512 Procedural PBR Texture Generators
// ---------------------------------------------------------------------------

/**
 * APEX DH-29 Team Livery — 512×512 Albedo + Normal + Roughness
 * Note: Three.js CanvasTexture defaults to flipY = true, so:
 *   - canvas y = 0   maps to v = 1 (elbow end)
 *   - canvas y = 512 maps to v = 0 (wrist end)
 * Horizontal UV mapping (with theta = u * 2*PI - PI/2):
 *   - u = 0.00 / 1.00 : -Y (ventral underside seam)
 *   - u = 0.25        : +X (left arm outer face)
 *   - u = 0.36        : left arm outer-dorsal (prime FPV view!)
 *   - u = 0.50        : +Y (dorsal top)
 *   - u = 0.64        : right arm outer-dorsal (prime FPV view!)
 *   - u = 0.75        : -X (right arm outer face)
 */
function createJerseyLiveryTextures(THREE) {
  const W = TEXTURE_SIZE;
  const H = TEXTURE_SIZE;

  const cMap = makeCanvas(W, H);
  const cRough = makeCanvas(W, H);
  if (!cMap || !cRough) {
    return { map: null, normalMap: null, roughnessMap: null };
  }

  const ctx = cMap.getContext('2d');
  const rtx = cRough.getContext('2d');
  const heights = new Float32Array(W * H);
  const rng = mulberry32(292027);

  // Base fill: athletic charcoal moisture-wicking knit jersey
  ctx.fillStyle = CHARCOAL_HEX;
  ctx.fillRect(0, 0, W, H);
  // Base matte cloth roughness (~0.84)
  rtx.fillStyle = '#d6d6d6';
  rtx.fillRect(0, 0, W, H);

  // Longitudinal ambient occlusion (darker near elbow guard edge y=0 and wrist cuff y=H)
  const vGrad = ctx.createLinearGradient(0, 0, 0, H);
  vGrad.addColorStop(0.0, 'rgba(7, 9, 13, 0.44)');   // elbow guard overlap (v = 1)
  vGrad.addColorStop(0.18, 'rgba(10, 12, 17, 0.16)');
  vGrad.addColorStop(0.50, 'rgba(46, 52, 64, 0.08)'); // mid-forearm highlight
  vGrad.addColorStop(0.86, 'rgba(14, 18, 24, 0.10)');
  vGrad.addColorStop(1.0, 'rgba(8, 10, 14, 0.36)');   // wrist cuff AO (v = 0)
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, W, H);

  const drawPoly = (targetCtx, pts, fill) => {
    targetCtx.fillStyle = fill;
    targetCtx.beginPath();
    targetCtx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      targetCtx.lineTo(pts[i][0], pts[i][1]);
    }
    targetCtx.closePath();
    targetCtx.fill();
  };

  // Symmetrical outer-dorsal stone-cream speed panels + motorsport-rose (#e04a82) accents
  // Centered at u = 0.36 (left outer-top) and u = 0.64 (right outer-top) for crisp FPV legibility
  const panelSpecs = [
    { u: 0.355, dir: 1 },  // left arm (+X/+Y outer-top)
    { u: 0.645, dir: -1 }, // right arm (-X/+Y outer-top)
  ];

  for (const { u, dir } of panelSpecs) {
    const cx = u * W;

    // Swept stone-cream forearm speed panel
    const panelPts = [
      [cx - dir * 56, 118],
      [cx + dir * 52, 142],
      [cx + dir * 64, 356],
      [cx + dir * 18, 412],
      [cx - dir * 62, 384],
      [cx - dir * 68, 198],
    ];
    drawPoly(ctx, panelPts, STONE_CREAM_HEX);
    drawPoly(rtx, panelPts, '#b4b4b4'); // sublimated panel slightly smoother (~0.70)

    // Charcoal racing notch for aero silhouette
    const notchPts = [
      [cx + dir * 18, 286],
      [cx + dir * 70, 266],
      [cx + dir * 70, 294],
      [cx + dir * 14, 314],
    ];
    drawPoly(ctx, notchPts, CHARCOAL_HEX);
    drawPoly(rtx, notchPts, '#d4d4d4');

    // Primary motorsport-rose leading slash (#e04a82)
    const roseMain = [
      [cx - dir * 60, 108],
      [cx + dir * 56, 134],
      [cx + dir * 58, 152],
      [cx - dir * 62, 126],
    ];
    drawPoly(ctx, roseMain, ROSE_HEX);
    drawPoly(rtx, roseMain, '#9c9c9c'); // semi-satin heat-transfer ink (~0.61)

    // Secondary thin motorsport-rose trailing accent
    const roseSlash = [
      [cx + dir * 10, 298],
      [cx + dir * 66, 278],
      [cx + dir * 66, 289],
      [cx + dir * 8, 309],
    ];
    drawPoly(ctx, roseSlash, ROSE_HEX);
    drawPoly(rtx, roseSlash, '#9c9c9c');

    // Fine charcoal speed pinstripe
    const pinPts = [
      [cx - dir * 50, 148],
      [cx + dir * 44, 170],
      [cx + dir * 45, 177],
      [cx - dir * 51, 155],
    ];
    drawPoly(ctx, pinPts, '#3c4352');

    // Crisp APEX DH-29 wordmark oriented cleanly along the outer-top forearm from FPV
    // With canvas y increasing toward wrist, rotating ±90° aligns text along the forearm axis.
    ctx.save();
    ctx.translate(cx - dir * 8, 240);
    ctx.rotate(dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    ctx.scale(-1, 1);
    ctx.transform(1, 0, -0.14, 1, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '900 34px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = CHARCOAL_HEX;
    ctx.fillText('APEX', 0, -4);

    // Dual underline bar (rose + charcoal)
    ctx.fillStyle = ROSE_HEX;
    ctx.fillRect(-46, 16, 62, 4.5);
    ctx.fillStyle = CHARCOAL_HEX;
    ctx.fillRect(19, 16, 27, 4.5);

    ctx.font = '700 12px "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#4c5466';
    ctx.fillText('DH-29 FACTORY', 0, 30);
    ctx.restore();

    // Match gloss roughness on the printed logo
    rtx.save();
    rtx.translate(cx - dir * 8, 240);
    rtx.rotate(dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
    rtx.transform(1, 0, -0.14, 1, 0, 0);
    rtx.textAlign = 'center';
    rtx.textBaseline = 'middle';
    rtx.font = '900 34px "Arial Black", "Helvetica Neue", Arial, sans-serif';
    rtx.fillStyle = '#929292';
    rtx.fillText('APEX', 0, -4);
    rtx.restore();
  }

  // Wrist-adjacent subtle racing chevron bands (near y = 430..458, v ≈ 0.11..0.16)
  const drawChevron = (yCenter, thickness, skew, color, roughHex) => {
    const pts = [
      [0, yCenter - thickness * 0.5],
      [W * 0.25, yCenter - thickness * 0.5 + skew],
      [W * 0.5, yCenter - thickness * 0.5],
      [W * 0.75, yCenter - thickness * 0.5 + skew],
      [W, yCenter - thickness * 0.5],
      [W, yCenter + thickness * 0.5],
      [W * 0.75, yCenter + thickness * 0.5 + skew],
      [W * 0.5, yCenter + thickness * 0.5],
      [W * 0.25, yCenter + thickness * 0.5 + skew],
      [0, yCenter + thickness * 0.5],
    ];
    drawPoly(ctx, pts, color);
    drawPoly(rtx, pts, roughHex);
  };

  drawChevron(436, 10, 8, STONE_CREAM_HEX, '#b2b2b2');
  drawChevron(452, 5.5, 8, ROSE_HEX, '#969696');

  // Subtle fabric compression crease shadows matching the geometric folds
  const creaseBands = [
    { y: 68, w: 20, a: 0.24 },  // elbow bend crease
    { y: 108, w: 22, a: 0.18 },
    { y: 382, w: 18, a: 0.14 }, // wrist approach fold
    { y: 416, w: 16, a: 0.16 },
    { y: 468, w: 16, a: 0.20 },
  ];
  for (const band of creaseBands) {
    const cg = ctx.createLinearGradient(0, band.y - band.w, 0, band.y + band.w);
    cg.addColorStop(0.0, 'rgba(0,0,0,0)');
    cg.addColorStop(0.45, `rgba(6, 8, 12, ${band.a})`);
    cg.addColorStop(0.68, `rgba(228, 223, 214, ${band.a * 0.20})`);
    cg.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, band.y - band.w, W, band.w * 2);
  }

  // Flatlock raglan seam stitching baked cleanly into albedo/normal/roughness (zero floating tubes!)
  const seamXs = [3, W - 3, W * 0.5];
  for (const sx of seamXs) {
    ctx.strokeStyle = '#171a21';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, H);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(224, 74, 130, 0.52)';
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(sx - 2, 0);
    ctx.lineTo(sx - 2, H);
    ctx.moveTo(sx + 2, 0);
    ctx.lineTo(sx + 2, H);
    ctx.stroke();
    ctx.setLineDash([]);

    rtx.strokeStyle = '#e2e2e2';
    rtx.lineWidth = 5;
    rtx.beginPath();
    rtx.moveTo(sx, 0);
    rtx.lineTo(sx, H);
    rtx.stroke();
  }

  // Breathable mesh / diamond-piqué knit weave synthesis + normal height field
  const mapImg = ctx.getImageData(0, 0, W, H);
  const md = mapImg.data;

  for (let y = 0; y < H; y++) {
    const vNorm = y / H;
    let foldH = 0;
    for (const band of creaseBands) {
      const dist = (y - band.y) / (band.w * 0.9);
      if (Math.abs(dist) < 2.2) {
        foldH += Math.sin(dist * 2.1) * Math.exp(-dist * dist * 0.9) * band.a * 1.1;
      }
    }

    for (let x = 0; x < W; x++) {
      // Breathable diamond-piqué knit micro-mesh
      const wx = x % 4;
      const wy = y % 4;
      const checker = ((x >> 1) + (y >> 1)) & 1;
      const pique =
        (checker ? 0.085 : -0.045) +
        Math.sin((x / 4) * Math.PI * 2) * 0.048 +
        Math.sin((y / 4) * Math.PI * 2 + (x & 2 ? 1.57 : 0)) * 0.048;

      // Subtle diagonal rip-stop micro-rib
      const diag = Math.sin((x + y * 0.65) * 0.54) * 0.026;

      // Baked flatlock seam relief at u = 0.0, 0.5, 1.0
      const dSeam0 = Math.min(x, W - x);
      const dSeamMid = Math.abs(x - W * 0.5);
      const dSeam = Math.min(dSeam0, dSeamMid);
      let seamH = 0;
      if (dSeam < 5.5) {
        seamH = Math.cos((dSeam / 5.5) * Math.PI * 0.5) * 0.22;
        if (dSeam > 1.5 && dSeam < 3.2 && y % 9 < 4) {
          seamH += 0.12;
        }
      }

      // Soft organic cloth micro-ripple near wrist & elbow
      const endWeight = Math.max(0, 1 - vNorm * 3.6) + Math.max(0, (vNorm - 0.72) * 2.6);
      const organicRipple = Math.sin(x * 0.07 + Math.sin(y * 0.045) * 1.6) * 0.055 * endWeight;

      const microNoise = (rng() - 0.5) * 0.026;
      const hVal = 0.5 + pique + diag + foldH + seamH + organicRipple + microNoise;
      heights[y * W + x] = Math.max(0, Math.min(1, hVal));

      // Subtle albedo micro-grain so fabric feels tactile up close in FPV
      const grain = (pique * 17 + microNoise * 20) * (wx === 0 || wy === 0 ? 1.15 : 0.72);
      const idx = (y * W + x) * 4;
      md[idx] = Math.max(0, Math.min(255, md[idx] + grain));
      md[idx + 1] = Math.max(0, Math.min(255, md[idx + 1] + grain));
      md[idx + 2] = Math.max(0, Math.min(255, md[idx + 2] + grain));
    }
  }
  ctx.putImageData(mapImg, 0, 0);

  const cNormal = heightFieldToNormalCanvas(heights, W, H, 2.35);

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 1, repeatY: 1, anisotropy: 4 }),
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 1, repeatY: 1, anisotropy: 4 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 1, repeatY: 1, anisotropy: 4 }),
  };
}

/**
 * 512×512 Matte Cordura / 2×2 Twill Carbon PBR set for the flush elbow guard sleeve transition.
 */
function createCarbonGuardTextures(THREE) {
  const W = TEXTURE_SIZE;
  const H = TEXTURE_SIZE;
  const cMap = makeCanvas(W, H);
  const cRough = makeCanvas(W, H);
  if (!cMap || !cRough) {
    return { map: null, normalMap: null, roughnessMap: null };
  }

  const ctx = cMap.getContext('2d');
  const rtx = cRough.getContext('2d');
  const mapImg = ctx.createImageData(W, H);
  const roughImg = rtx.createImageData(W, H);
  const heights = new Float32Array(W * H);

  const cell = 16;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const tx = Math.floor(x / cell);
      const ty = Math.floor(y / cell);
      const lx = (x % cell) / cell;
      const ly = (y % cell) / cell;

      const phase = (tx + ty) % 4;
      const isWarp = phase < 2;

      const across = isWarp ? Math.sin(lx * Math.PI) : Math.sin(ly * Math.PI);
      const along = isWarp
        ? 0.85 + 0.15 * Math.sin((ly + (phase % 2) * 0.5) * Math.PI)
        : 0.85 + 0.15 * Math.sin((lx + (phase % 2) * 0.5) * Math.PI);
      const sheen = across * along;

      // Dark matte Cordura-carbon tone
      const base = isWarp ? 40 + sheen * 34 : 32 + sheen * 24;
      const rough = isWarp ? 164 - sheen * 38 : 186 - sheen * 28;

      const idx = (y * W + x) * 4;
      mapImg.data[idx] = base;
      mapImg.data[idx + 1] = base + 2;
      mapImg.data[idx + 2] = base + 6;
      mapImg.data[idx + 3] = 255;

      roughImg.data[idx] = rough;
      roughImg.data[idx + 1] = rough;
      roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;

      heights[y * W + x] = 0.22 + sheen * 0.68;
    }
  }

  ctx.putImageData(mapImg, 0, 0);
  rtx.putImageData(roughImg, 0, 0);
  const cNormal = heightFieldToNormalCanvas(heights, W, H, 2.0);

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 2.5, repeatY: 1.5, anisotropy: 4 }),
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 2.5, repeatY: 1.5, anisotropy: 4 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 2.5, repeatY: 1.5, anisotropy: 4 }),
  };
}

/**
 * 512×512 Fine Rib-Knit Cuff PBR set (subtle tactile ribs for the wrist cuff tucked inside glove).
 */
function createRibCuffTextures(THREE) {
  const W = TEXTURE_SIZE;
  const H = TEXTURE_SIZE;
  const cMap = makeCanvas(W, H);
  const cRough = makeCanvas(W, H);
  if (!cMap || !cRough) {
    return { map: null, normalMap: null, roughnessMap: null };
  }

  const ctx = cMap.getContext('2d');
  const rtx = cRough.getContext('2d');
  const mapImg = ctx.createImageData(W, H);
  const roughImg = rtx.createImageData(W, H);
  const heights = new Float32Array(W * H);
  const rng = mulberry32(41902);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // 32 longitudinal elastic ribs
      const rib = Math.cos((x / W) * Math.PI * 2 * 32) * 0.5 + 0.5;
      const stitch = Math.sin((y / H) * Math.PI * 2 * 64 + (rib > 0.5 ? 0 : 1.57)) * 0.08;
      const noise = (rng() - 0.5) * 0.03;

      const h = clamp01(0.25 + rib * 0.58 + stitch + noise);
      const shade = Math.max(0, Math.min(255, Math.round(38 + h * 22)));
      const rough = Math.max(0, Math.min(255, Math.round(234 - h * 24)));

      const idx = (y * W + x) * 4;
      mapImg.data[idx] = shade;
      mapImg.data[idx + 1] = shade + 2;
      mapImg.data[idx + 2] = shade + 6;
      mapImg.data[idx + 3] = 255;

      roughImg.data[idx] = rough;
      roughImg.data[idx + 1] = rough;
      roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;

      heights[y * W + x] = h;
    }
  }

  ctx.putImageData(mapImg, 0, 0);
  rtx.putImageData(roughImg, 0, 0);
  const cNormal = heightFieldToNormalCanvas(heights, W, H, 2.2);

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 1.0, repeatY: 1.0, anisotropy: 4 }),
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 1.0, repeatY: 1.0, anisotropy: 4 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 1.0, repeatY: 1.0, anisotropy: 4 }),
  };
}

// ---------------------------------------------------------------------------
// Sunset Fresnel Rim-Light Shader Patch
// ---------------------------------------------------------------------------

/**
 * Applies a warm golden-peach sunset Fresnel rim highlight to a MeshStandardMaterial
 * so rider forearms stay sculpted and legible inside deep forest shade.
 */
function applySunsetFresnel(material, cacheKey, { color = [1.0, 0.72, 0.46], power = 3.0, strength = 0.25 } = {}) {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: { r: color[0], g: color[1], b: color[2] } };
    shader.uniforms.uRimPower = { value: power };
    shader.uniforms.uRimStrength = { value: strength };

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
uniform vec3 uRimColor;
uniform float uRimPower;
uniform float uRimStrength;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `{
  vec3 fpvN = normalize(normal);
  vec3 fpvV = normalize(vViewPosition);
  float fpvNdotV = clamp(abs(dot(fpvN, fpvV)), 0.0, 1.0);
  float fpvFresnel = pow(1.0 - fpvNdotV, uRimPower);
  // Bias slightly toward upper/edge silhouettes catching low sunset light
  float fpvSkyWeight = clamp(fpvN.y * 0.45 + 0.65, 0.25, 1.0);
  gl_FragColor.rgb += uRimColor * fpvFresnel * fpvSkyWeight * uRimStrength;
}
#include <dithering_fragment>`
    );
  };
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Athletic Human Forearm Cross-Section Evaluator
// ---------------------------------------------------------------------------

/**
 * Evaluates a point (x, y, z) on the full-volume athletic human forearm surface.
 *
 * Exact profile (meters):
 *   - Wrist entry (t = 0.00..0.06): rx = 0.035m, ry = 0.026m (matches FpvGlove cuff 0.038×0.028)
 *   - Lower-to-mid forearm swell (t = 0.15..0.55): monotonic expansion to rx = 0.053m, ry = 0.049m
 *   - Upper forearm / elbow cuff (t = 0.65..1.00): rx = 0.055m, ry = 0.052m (zero pinch!)
 *
 * @param {number} t - Normalized position from wrist (0.0) to elbow end (1.0).
 * @param {number} theta - Angle around forearm axis (0 = +X, PI/2 = +Y dorsal, PI = -X, 3PI/2 = -Y ventral).
 * @param {number} sideSign - +1 for left arm (+X outer), -1 for right arm (-X outer).
 * @param {boolean} withFolds - Include subtle diagonal jersey compression folds and gravity drape.
 */
function sampleForearmPoint(t, theta, sideSign, withFolds = true) {
  const tc = clamp01(t);
  const z = -t * FOREARM_LENGTH;

  // Monotonic athletic expansion: ZERO hourglass pinch at the wrist cuff!
  const swell = smoothstep(0.04, 0.56, tc);
  const elbowSettle = smoothstep(0.52, 0.90, tc);

  const rxBase = 0.035 + 0.018 * swell + 0.002 * elbowSettle; // 0.035 -> 0.053 -> 0.055
  const ryBase = 0.026 + 0.023 * swell + 0.003 * elbowSettle; // 0.026 -> 0.049 -> 0.052

  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // Align local lateral sign so +1 is always the outer/lateral edge of the arm
  const outerFactor = cosT * sideSign;
  const dorsalFactor = sinT;

  // 1. Brachioradialis outer-top muscle ridge (peaks smoothly mid-forearm)
  const brachioEnv = Math.exp(-Math.pow((tc - 0.50) / 0.28, 2)) * smoothstep(0.06, 0.22, tc);
  const brachioDir = Math.max(0, outerFactor * 0.72 + dorsalFactor * 0.69);
  const brachio = brachioDir * brachioEnv * 0.0032;

  // 2. Flexor muscle belly inner-bottom mass
  const flexorEnv = Math.exp(-Math.pow((tc - 0.54) / 0.30, 2)) * smoothstep(0.06, 0.22, tc);
  const flexorDir = Math.max(0, -outerFactor * 0.58 - dorsalFactor * 0.81);
  const flexor = flexorDir * flexorEnv * 0.0026;

  // 3. Subtle natural elbow contour near t = 0.82..1.0 (gentle olecranon fullness)
  const elbowEnv = smoothstep(0.70, 0.96, tc);
  const elbowContour = Math.max(0, outerFactor * 0.45 - dorsalFactor * 0.65) * elbowEnv * 0.0018;

  // 4. Gentle underside sleeve drape (-4mm gravity sag at mid-forearm)
  const drapeEnv = Math.sin(tc * Math.PI);
  const drapeY = -0.004 * Math.max(0, -dorsalFactor) * drapeEnv;

  // 5. Subtle diagonal jersey compression folds (±2.5mm max amplitude)
  let foldOffset = 0;
  if (withFolds) {
    const foldFade = smoothstep(0.05, 0.14, tc);
    const wristZone = Math.exp(-Math.pow((tc - 0.19) / 0.11, 2));
    const elbowZone = Math.exp(-Math.pow((tc - 0.82) / 0.13, 2));

    const diagWrist = Math.sin(tc * 58.0 + outerFactor * 2.2 - dorsalFactor * 1.4) * 0.0018 * wristZone;
    const diagElbow = Math.sin(tc * 52.0 - outerFactor * 1.9 + dorsalFactor * 1.7) * 0.0022 * elbowZone;
    const softMid = Math.sin(tc * 22.0 + theta * 2.0 * sideSign) * 0.0005 * drapeEnv;

    foldOffset = Math.max(-0.0025, Math.min(0.0025, (diagWrist + diagElbow + softMid) * foldFade));
  }

  // Slight natural centerline S-arc keeping wrist at (0,0,0) and elbow aligned at (0,0,-0.34)
  const cx = sideSign * Math.sin(tc * Math.PI) * 0.0024;
  const cy = Math.sin(tc * Math.PI) * 0.0015;

  const rXFinal = rxBase + brachio + flexor * 0.72 + elbowContour + foldOffset;
  const rYFinal = ryBase + brachio * 0.68 + flexor + elbowContour * 0.8 + foldOffset;

  return {
    x: cx + cosT * rXFinal,
    y: cy + sinT * rYFinal + drapeY,
    z,
  };
}

// ---------------------------------------------------------------------------
// Custom Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Builds the full-volume athletic jersey sleeve BufferGeometry.
 * Starts tucked cleanly inside the rib-knit wrist cuff (t = 0.05) and runs
 * smoothly to the closed elbow end (t = 1.00).
 */
function buildJerseySleeveGeometry(THREE, sideSign) {
  const segZ = 18;
  const segR = 20;
  const tStart = 0.045;
  const tEnd = 1.0;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const fz = iz / segZ;
    const t = tStart + (tEnd - tStart) * fz;

    for (let ir = 0; ir <= segR; ir++) {
      const fr = ir / segR;
      // Rotate UV seam to ventral underside (-Y) so top/outer views stay completely seamless
      const theta = fr * Math.PI * 2 - Math.PI * 0.5;
      const p = sampleForearmPoint(t, theta, sideSign, true);
      positions.push(p.x, p.y, p.z);
      uvs.push(fr, fz);
    }
  }

  const rowStride = segR + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ir = 0; ir < segR; ir++) {
      const a = iz * rowStride + ir;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      // Right-handed outward-facing winding along -Z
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

/**
 * Builds the short, seamless rib-knit wrist cuff (t = 0.0..0.08).
 * Tucks cleanly inside the glove's neoprene cuff (rx = 0.038, ry = 0.028)
 * with ZERO protruding ring, step, or wire loop.
 */
function buildRibKnitCuffGeometry(THREE, sideSign) {
  const segZ = 6;
  const segR = 20;
  const tStart = 0.0;
  const tEnd = 0.08;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const fz = iz / segZ;
    const t = tStart + (tEnd - tStart) * fz;

    // Gentle feather into the jersey sleeve at back edge so there is zero harsh step
    const featherBack = 1.0 - smoothstep(0.68, 1.0, fz);
    const radialLayer = 0.0004 + 0.0009 * featherBack;

    for (let ir = 0; ir <= segR; ir++) {
      const fr = ir / segR;
      const theta = fr * Math.PI * 2 - Math.PI * 0.5;
      const base = sampleForearmPoint(t, theta, sideSign, false);

      // Fine 32-rib tactile detail is carried by the 512×512 rib-knit normal map
      const offset = radialLayer;

      const nx = Math.cos(theta);
      const ny = Math.sin(theta);
      positions.push(base.x + nx * offset, base.y + ny * offset, base.z);
      uvs.push(fr, fz);
    }
  }

  const rowStride = segR + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ir = 0; ir < segR; ir++) {
      const a = iz * rowStride + ir;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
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

/**
 * Builds the contoured, flush dark matte Cordura/carbon elbow guard sleeve transition
 * at t = 0.78..1.00. Follows the sleeve contour tightly with smooth beveled edges (zero boxes!).
 */
function buildElbowGuardSleeveGeometry(THREE, sideSign) {
  const segZ = 12;
  const segR = 20;
  const tStart = 0.78;
  const tEnd = 1.0;

  const positions = [];
  const uvs = [];
  const indices = [];

  // Outer-dorsal/rear center of subtle integrated armor contour
  const armorCenterTheta = sideSign > 0 ? -Math.PI * 0.14 : -Math.PI * 0.86;

  for (let iz = 0; iz <= segZ; iz++) {
    const fz = iz / segZ;
    const t = tStart + (tEnd - tStart) * fz;

    // Feather leading edge smoothly onto the jersey sleeve
    const leadFeather = smoothstep(0.0, 0.22, fz);
    const sleeveLift = 0.0008 + 0.0016 * leadFeather;

    for (let ir = 0; ir <= segR; ir++) {
      const fr = ir / segR;
      const theta = fr * Math.PI * 2 - Math.PI * 0.5;
      const p = sampleForearmPoint(t, theta, sideSign, false);

      // Flush integrated pad contour (only +2.6mm peak over outer elbow, feathered smoothly)
      let angDiff = Math.abs(Math.atan2(Math.sin(theta - armorCenterTheta), Math.cos(theta - armorCenterTheta)));
      const padMask = 1.0 - smoothstep(Math.PI * 0.18, Math.PI * 0.46, angDiff);
      const padZone = smoothstep(0.16, 0.42, fz);
      const padLift = padMask * padZone * 0.0026;

      const offset = sleeveLift + padLift;
      const nx = Math.cos(theta);
      const ny = Math.sin(theta);
      positions.push(p.x + nx * offset, p.y + ny * offset, p.z);
      uvs.push(fr, fz);
    }
  }

  const rowStride = segR + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ir = 0; ir < segR; ir++) {
      const a = iz * rowStride + ir;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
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

/**
 * Builds the flush rose-magenta APEX piping accent collar right at the leading edge
 * of the elbow guard transition (t = 0.780..0.796). Zero floating wires!
 */
function buildElbowPipingBandGeometry(THREE, sideSign) {
  const segZ = 2;
  const segR = 20;
  const tStart = 0.779;
  const tEnd = 0.796;

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iz = 0; iz <= segZ; iz++) {
    const fz = iz / segZ;
    const t = tStart + (tEnd - tStart) * fz;
    const crown = Math.sin(fz * Math.PI) * 0.00075;
    const offset = 0.0014 + crown;

    for (let ir = 0; ir <= segR; ir++) {
      const fr = ir / segR;
      const theta = fr * Math.PI * 2 - Math.PI * 0.5;
      const p = sampleForearmPoint(t, theta, sideSign, false);
      const nx = Math.cos(theta);
      const ny = Math.sin(theta);
      positions.push(p.x + nx * offset, p.y + ny * offset, p.z);
      uvs.push(fr, fz);
    }
  }

  const rowStride = segR + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ir = 0; ir < segR; ir++) {
      const a = iz * rowStride + ir;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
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

/**
 * Builds a closed dark matte interior end-cap so the sleeve NEVER looks like a hollow pipe.
 */
function buildEndCapGeometry(THREE, tPos, sideSign, outwardBoost = 0.0, faceNegZ = true) {
  const segR = 20;
  const positions = [];
  const uvs = [];
  const indices = [];

  const pRight = sampleForearmPoint(tPos, 0, sideSign, false);
  const pLeft = sampleForearmPoint(tPos, Math.PI, sideSign, false);
  const pTop = sampleForearmPoint(tPos, Math.PI * 0.5, sideSign, false);
  const pBot = sampleForearmPoint(tPos, -Math.PI * 0.5, sideSign, false);

  const cx = (pRight.x + pLeft.x) * 0.5;
  const cy = (pTop.y + pBot.y) * 0.5;
  const cz = pRight.z;

  positions.push(cx, cy, cz);
  uvs.push(0.5, 0.5);

  for (let i = 0; i <= segR; i++) {
    const fr = i / segR;
    const theta = fr * Math.PI * 2;
    const p = sampleForearmPoint(tPos, theta, sideSign, false);
    const nx = Math.cos(theta);
    const ny = Math.sin(theta);
    positions.push(p.x + nx * outwardBoost, p.y + ny * outwardBoost, p.z);
    uvs.push(0.5 + nx * 0.5, 0.5 + ny * 0.5);
  }

  for (let i = 1; i <= segR; i++) {
    if (faceNegZ) {
      indices.push(0, i + 1, i);
    } else {
      indices.push(0, i, i + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Shared PBR Texture & Material Factory
// ---------------------------------------------------------------------------

function createForearmMaterials(THREE, jerseyTex, carbonTex, cuffTex) {
  const jersey = applySunsetFresnel(
    new THREE.MeshStandardMaterial({
      name: 'FpvJerseySleeveMat',
      color: 0xffffff,
      map: jerseyTex.map || null,
      normalMap: jerseyTex.normalMap || null,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: jerseyTex.roughnessMap || null,
      roughness: jerseyTex.roughnessMap ? 1.0 : 0.84,
      metalness: 0.04,
      side: THREE.DoubleSide,
    }),
    'fpv-forearm-jersey-fresnel-v2',
    { color: [1.0, 0.72, 0.46], power: 3.0, strength: 0.24 }
  );

  const cuff = applySunsetFresnel(
    new THREE.MeshStandardMaterial({
      name: 'FpvWristCuffMat',
      color: 0xffffff,
      map: cuffTex.map || null,
      normalMap: cuffTex.normalMap || null,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: cuffTex.roughnessMap || null,
      roughness: cuffTex.roughnessMap ? 1.0 : 0.88,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    'fpv-forearm-cuff-fresnel-v2',
    { color: [1.0, 0.72, 0.46], power: 3.2, strength: 0.18 }
  );

  const carbon = applySunsetFresnel(
    new THREE.MeshStandardMaterial({
      name: 'FpvElbowGuardMat',
      color: 0xffffff,
      map: carbonTex.map || null,
      normalMap: carbonTex.normalMap || null,
      normalScale: new THREE.Vector2(0.72, 0.72),
      roughnessMap: carbonTex.roughnessMap || null,
      roughness: carbonTex.roughnessMap ? 1.0 : 0.62,
      metalness: 0.18,
      envMapIntensity: 1.15,
      side: THREE.DoubleSide,
    }),
    'fpv-forearm-carbon-fresnel-v2',
    { color: [1.0, 0.76, 0.52], power: 2.7, strength: 0.28 }
  );

  const accent = applySunsetFresnel(
    new THREE.MeshStandardMaterial({
      name: 'FpvApexRosePipingMat',
      color: ROSE_INT,
      roughness: 0.54,
      metalness: 0.12,
    }),
    'fpv-forearm-rose-fresnel-v2',
    { color: [1.0, 0.76, 0.54], power: 2.8, strength: 0.26 }
  );

  const lining = new THREE.MeshStandardMaterial({
    name: 'FpvInnerLiningMat',
    color: 0x212630,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  return { jersey, cuff, carbon, accent, lining };
}

/**
 * Creates shared 512×512 PBR textures and materials once for both left and right
 * FPV forearms, halving VRAM usage and shader compilations.
 *
 * @param {object} THREE - Three.js namespace.
 * @returns {{ fpvJerseyTextures: object, fpvCarbonTextures: object, fpvRibCuffTextures: object, materials: object, dispose: Function }}
 */
export function createSharedFpvForearmAssets(THREE) {
  const fpvJerseyTextures = createJerseyLiveryTextures(THREE);
  const fpvCarbonTextures = createCarbonGuardTextures(THREE);
  const fpvRibCuffTextures = createRibCuffTextures(THREE);
  const materials = createForearmMaterials(THREE, fpvJerseyTextures, fpvCarbonTextures, fpvRibCuffTextures);

  function dispose() {
    for (const mat of Object.values(materials)) {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
    for (const set of [fpvJerseyTextures, fpvCarbonTextures, fpvRibCuffTextures]) {
      if (!set) continue;
      if (set.map && typeof set.map.dispose === 'function') set.map.dispose();
      if (set.normalMap && typeof set.normalMap.dispose === 'function') set.normalMap.dispose();
      if (set.roughnessMap && typeof set.roughnessMap.dispose === 'function') set.roughnessMap.dispose();
    }
  }

  return {
    fpvJerseyTextures,
    fpvCarbonTextures,
    fpvRibCuffTextures,
    materials,
    dispose,
  };
}

// ---------------------------------------------------------------------------
// Public Factory Function
// ---------------------------------------------------------------------------

/**
 * Creates a standalone First-Person DH MTB rider forearm, jersey sleeve & elbow guard assembly.
 *
 * @param {object} THREE - Three.js namespace.
 * @param {'left'|'right'} [side='left'] - `'left'` (+X outer) or `'right'` (-X outer).
 * @param {object|null} [sharedAssets=null] - Optional cache object from `createSharedFpvForearmAssets(THREE)`.
 * @returns {{ group: THREE.Group, wristSocket: THREE.Object3D, elbowSocket: THREE.Object3D, elbowPivot: THREE.Object3D, materials: object, dispose: Function }}
 */
export function createFpvForearm(THREE, side = 'left', sharedAssets = null) {
  const normalizedSide = side === 'right' ? 'right' : 'left';
  const sideSign = normalizedSide === 'left' ? 1 : -1;

  const group = new THREE.Group();
  group.name = `FpvForearm_${normalizedSide}`;

  // Attachment sockets & elbow pivot
  const wristSocket = new THREE.Object3D();
  wristSocket.name = `wristSocket_${normalizedSide}`;
  wristSocket.position.set(0, 0, 0);
  group.add(wristSocket);

  const elbowSocket = new THREE.Object3D();
  elbowSocket.name = `elbowSocket_${normalizedSide}`;
  elbowSocket.position.set(0, 0, -FOREARM_LENGTH);
  group.add(elbowSocket);

  const elbowPivot = new THREE.Group();
  elbowPivot.name = `elbowPivot_${normalizedSide}`;
  elbowPivot.position.set(0, 0, -FOREARM_LENGTH);
  group.add(elbowPivot);

  // Owned vs shared resource tracking for leak-free disposal
  const ownedGeometries = [];
  const ownedMaterials = [];
  const ownedTextures = [];

  const trackGeo = (g) => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    ownedMaterials.push(m);
    return m;
  };
  const trackTexSet = (set) => {
    if (!set) return;
    if (set.map) ownedTextures.push(set.map);
    if (set.normalMap) ownedTextures.push(set.normalMap);
    if (set.roughnessMap) ownedTextures.push(set.roughnessMap);
  };

  // Reuse shared PBR materials directly when provided (halves VRAM & shader compilations)
  let materials;
  if (sharedAssets && sharedAssets.materials) {
    materials = sharedAssets.materials;
  } else {
    const hasSharedJersey = !!(sharedAssets && sharedAssets.fpvJerseyTextures);
    const jerseyTex = hasSharedJersey
      ? sharedAssets.fpvJerseyTextures
      : createJerseyLiveryTextures(THREE);
    if (!hasSharedJersey) trackTexSet(jerseyTex);

    const hasSharedCarbon = !!(sharedAssets && sharedAssets.fpvCarbonTextures);
    const carbonTex = hasSharedCarbon
      ? sharedAssets.fpvCarbonTextures
      : createCarbonGuardTextures(THREE);
    if (!hasSharedCarbon) trackTexSet(carbonTex);

    const hasSharedCuff = !!(sharedAssets && sharedAssets.fpvRibCuffTextures);
    const cuffTex = hasSharedCuff
      ? sharedAssets.fpvRibCuffTextures
      : createRibCuffTextures(THREE);
    if (!hasSharedCuff) trackTexSet(cuffTex);

    if (sharedAssets && typeof sharedAssets === 'object') {
      if (!hasSharedJersey && jerseyTex.map) sharedAssets.fpvJerseyTextures = jerseyTex;
      if (!hasSharedCarbon && carbonTex.map) sharedAssets.fpvCarbonTextures = carbonTex;
      if (!hasSharedCuff && cuffTex.map) sharedAssets.fpvRibCuffTextures = cuffTex;
    }

    materials = createForearmMaterials(THREE, jerseyTex, carbonTex, cuffTex);
    trackMat(materials.jersey);
    trackMat(materials.cuff);
    trackMat(materials.carbon);
    trackMat(materials.accent);
    trackMat(materials.lining);
  }

  const { jersey: jerseyMat, cuff: cuffMat, carbon: carbonMat, accent: accentMat, lining: liningMat } = materials;

  // -------------------------------------------------------------------------
  // Assemble Meshes (Clean Silhouette — Zero Floating Wires/Rings/Boxes!)
  // Zero shadow-map pass cost: castShadow = false, receiveShadow = true on ALL
  // -------------------------------------------------------------------------

  // 1. Full-volume athletic jersey sleeve
  const sleeveMesh = new THREE.Mesh(
    trackGeo(buildJerseySleeveGeometry(THREE, sideSign)),
    jerseyMat
  );
  sleeveMesh.name = `JerseySleeve_${normalizedSide}`;
  sleeveMesh.castShadow = false;
  sleeveMesh.receiveShadow = true;
  group.add(sleeveMesh);

  // 2. Seamless rib-knit wrist cuff (tucked into glove neoprene cuff, zero ring)
  const cuffMesh = new THREE.Mesh(
    trackGeo(buildRibKnitCuffGeometry(THREE, sideSign)),
    cuffMat
  );
  cuffMesh.name = `WristCuff_${normalizedSide}`;
  cuffMesh.castShadow = false;
  cuffMesh.receiveShadow = true;
  group.add(cuffMesh);

  // 3. Contoured dark matte Cordura/carbon elbow guard sleeve transition (t = 0.78..1.00)
  const guardSleeveMesh = new THREE.Mesh(
    trackGeo(buildElbowGuardSleeveGeometry(THREE, sideSign)),
    carbonMat
  );
  guardSleeveMesh.name = `ElbowGuardSleeve_${normalizedSide}`;
  guardSleeveMesh.castShadow = false;
  guardSleeveMesh.receiveShadow = true;
  group.add(guardSleeveMesh);

  // 4. Flush motorsport-rose APEX piping accent along leading edge of elbow guard
  const pipingMesh = new THREE.Mesh(
    trackGeo(buildElbowPipingBandGeometry(THREE, sideSign)),
    accentMat
  );
  pipingMesh.name = `ElbowPipingAccent_${normalizedSide}`;
  pipingMesh.castShadow = false;
  pipingMesh.receiveShadow = true;
  group.add(pipingMesh);

  // 5. Closed dark matte end-caps (prevent hollow pipe look from any camera angle)
  const wristCapMesh = new THREE.Mesh(
    trackGeo(buildEndCapGeometry(THREE, 0.004, sideSign, 0.0, false)),
    liningMat
  );
  wristCapMesh.name = `WristInnerCap_${normalizedSide}`;
  wristCapMesh.castShadow = false;
  wristCapMesh.receiveShadow = true;
  group.add(wristCapMesh);

  const elbowCapMesh = new THREE.Mesh(
    trackGeo(buildEndCapGeometry(THREE, 1.0, sideSign, 0.0022, true)),
    liningMat
  );
  elbowCapMesh.name = `ElbowInnerCap_${normalizedSide}`;
  elbowCapMesh.castShadow = false;
  elbowCapMesh.receiveShadow = true;
  group.add(elbowCapMesh);

  // Batch static meshes sharing identical (material.uuid, castShadow, receiveShadow, renderOrder)
  mergeStaticMeshesInGroup(group);

  function dispose() {
    group.traverse((obj) => {
      if (obj.isMesh && obj.geometry && typeof obj.geometry.dispose === 'function') {
        obj.geometry.dispose();
      }
    });
    for (const g of ownedGeometries) {
      if (g && typeof g.dispose === 'function') g.dispose();
    }
    for (const m of ownedMaterials) {
      if (m && typeof m.dispose === 'function') m.dispose();
    }
    for (const t of ownedTextures) {
      if (t && typeof t.dispose === 'function') t.dispose();
    }
  }

  return {
    group,
    wristSocket,
    elbowSocket,
    elbowPivot,
    materials,
    dispose,
  };
}
