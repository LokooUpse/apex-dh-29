/**
 * TrailRaceGatesModule.js (v45 Maximum Detail)
 * Realistic Three.js ES module for first-person Downhill Mountain Biking
 * race course dressing (UCI World Cup / Red Bull DH aesthetic):
 *   - Tubular dark-galvanized/gunmetal 4-chord space-frame truss towers & bridge
 *   - Matte tensioned alpine-magenta & charcoal woven fabric banners with 3D grommets & bungees
 *   - Stacked dark-canvas sandbags & strapped DH impact safety pads with vertex-color contact AO
 *
 * Pure ES module — ZERO bare 'three' imports. Pass THREE as first argument.
 *
 * Export contract:
 *   export function createTrailRaceGates(THREE, options = {})
 *     -> { group, variants: { startFinishArch, courseTapeSection, treeCrashPad }, bounds, dispose }
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

const DEFAULT_OPTIONS = {
  bannerTitle: 'APEX DH SERIES',
  bannerSubtitle: 'STAGE 01',
  timerText: '01:42.87',
  sectorLabel: 'SECTOR 1',
  enableShadows: true,
  textureScale: 1,
};

// ---------------------------------------------------------------------------
// Deterministic PRNG for procedural textures (no Math.random flicker)
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Canvas helper (graceful fallback if executed outside browser DOM)
// ---------------------------------------------------------------------------
function createCanvas(width, height) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

function makeCanvasTexture(THREE, canvas, {
  colorSpace = null,
  wrapS = null,
  wrapT = null,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 8,
} = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  if (colorSpace && 'colorSpace' in tex) {
    tex.colorSpace = colorSpace;
  }
  tex.wrapS = wrapS !== null ? wrapS : THREE.ClampToEdgeWrapping;
  tex.wrapT = wrapT !== null ? wrapT : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (tex.anisotropy !== undefined) {
    tex.anisotropy = anisotropy;
  }
  tex.needsUpdate = true;
  return tex;
}

function heightBufferToNormalCanvas(heights, width, height, strength = 2.4) {
  const canvas = createCanvas(width, height);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const sample = (x, y) => {
    const cx = (x + width) % width;
    const cy = (y + height) % height;
    return heights[cy * width + cx];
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

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const i = (y * width + x) * 4;
      data[i] = Math.max(0, Math.min(255, Math.round((dx * invLen * 0.5 + 0.5) * 255)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round((dy * invLen * 0.5 + 0.5) * 255)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round((dz * invLen * 0.5 + 0.5) * 255)));
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/// ---------------------------------------------------------------------------
// 1. Procedural PBR Textures: Matte Tensioned Fabric Race Banner (1024 x 512)
//    Muted alpine-magenta / charcoal woven cloth canvas (no neon glow / heavy outlines)
// ---------------------------------------------------------------------------
function createBannerTextures(THREE, title, subtitle) {
  const w = 1024;
  const h = 512;
  const rng = mulberry32(1017);

  const colorCanvas = createCanvas(w, h);
  const roughCanvas = createCanvas(w, h);
  const heights = new Float32Array(w * h);

  if (colorCanvas && roughCanvas) {
    const ctx = colorCanvas.getContext('2d');
    const rCtx = roughCanvas.getContext('2d');

    // Muted matte charcoal woven fabric base
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#1e2228');
    bgGrad.addColorStop(0.5, '#252a32');
    bgGrad.addColorStop(1, '#1b1f25');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle fabric tension vertical pleats shading aligned with grommet intervals
    for (let x = 0; x < w; x += 4) {
      const gx = (x / w) * 8;
      const pleat = Math.sin(gx * Math.PI * 2) * 0.5 + 0.5;
      const alpha = 0.018 + pleat * 0.028;
      ctx.fillStyle = pleat > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha * 1.4})`;
      ctx.fillRect(x, 0, 4, h);
    }

    // Classy muted alpine-magenta angled racing bands on left & right flanks
    const drawSlash = (x, slant, width, color) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + width, 0);
      ctx.lineTo(x + width - slant, h);
      ctx.lineTo(x - slant, h);
      ctx.closePath();
      ctx.fill();
    };
    drawSlash(88, 62, 54, '#8f3052');   // muted alpine magenta
    drawSlash(154, 62, 16, '#cfd4dc');  // soft off-white pinstripe
    drawSlash(178, 62, 8, '#c29248');   // brushed warm gold accent

    drawSlash(w - 142, -62, 54, '#8f3052');
    drawSlash(w - 158, -62, 16, '#cfd4dc');
    drawSlash(w - 170, -62, 8, '#c29248');

    // Subtle woven horizontal selvedge hem borders (stitched double-fold edges)
    ctx.fillStyle = '#171a1f';
    ctx.fillRect(0, 0, w, 30);
    ctx.fillRect(0, h - 32, w, 32);

    ctx.fillStyle = '#7c2846';
    ctx.fillRect(0, 30, w, 6);
    ctx.fillRect(0, h - 38, w, 6);

    // Subtle dashed fabric stitch line along top & bottom hems
    ctx.save();
    ctx.strokeStyle = 'rgba(220,224,232,0.28)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(0, 26);
    ctx.lineTo(w, 26);
    ctx.moveTo(0, h - 28);
    ctx.lineTo(w, h - 28);
    ctx.stroke();
    ctx.restore();

    // Fine diagonal mesh weave overlay inside charcoal field
    ctx.strokeStyle = 'rgba(255,255,255,0.025)';
    ctx.lineWidth = 1.5;
    for (let i = -h; i < w + h; i += 24) {
      ctx.beginPath();
      ctx.moveTo(i, 36);
      ctx.lineTo(i + 120, h - 38);
      ctx.stroke();
    }

    // Center typography: understated UCI World Cup race banner
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Muted alpine-magenta header tab (flat fabric ink, no glow)
    ctx.fillStyle = '#8f3052';
    ctx.beginPath();
    ctx.roundRect(w / 2 - 148, 92, 296, 42, 4);
    ctx.fill();
    ctx.fillStyle = '#eef0f4';
    ctx.font = '800 21px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('UCI WORLD CUP FORMAT', w / 2, 114);

    // Main title in crisp matte off-white (soft subtle fabric shadow)
    ctx.font = '900 70px "Helvetica Neue", "Arial Black", Arial, sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText(title, w / 2 + 2, 236 + 2);
    ctx.fillStyle = '#e7eaf0';
    ctx.fillText(title, w / 2, 236);

    // Hairline gold divider + subtitle
    ctx.fillStyle = '#c29248';
    ctx.fillRect(w / 2 - 230, 292, 460, 4);

    ctx.font = '700 44px "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#b4486d';
    ctx.fillText(`// ${subtitle}`, w / 2, 344);

    // Subtle footer line
    ctx.font = '600 18px "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = 'rgba(218,224,232,0.72)';
    ctx.fillText(`${title}  ·  ${subtitle}  ·  DOWNHILL COURSE`, w / 2, 404);

    // Reinforced fabric grommet reinforcement patches along hems
    const drawGrommetPatch = (gx, gy) => {
      ctx.fillStyle = '#14171c';
      ctx.beginPath();
      ctx.arc(gx, gy, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#090a0c';
      ctx.beginPath();
      ctx.arc(gx, gy, 5.5, 0, Math.PI * 2);
      ctx.fill();
    };
    const grommetXs = [56, 184, 312, 448, 576, 712, 840, 968];
    for (const gx of grommetXs) {
      drawGrommetPatch(gx, 16);
      drawGrommetPatch(gx, h - 16);
    }

    // Roughness base: very matte woven fabric (0.82–0.90 -> ~210–230)
    rCtx.fillStyle = '#d8d8d8'; // ~0.85 baseline roughness
    rCtx.fillRect(0, 0, w, h);

    // Printed graphic ink is still matte cloth-dyed (very slight shift to ~0.82)
    rCtx.fillStyle = '#d1d1d1';
    rCtx.fillRect(190, 175, w - 380, 190);

    // Dense woven canvas cloth warp/weft micro-heightfield + subtle vertical crease waves
    for (let y = 0; y < h; y++) {
      const warp = Math.sin(y * 1.65) * 0.5 + 0.5;
      for (let x = 0; x < w; x++) {
        const weft = Math.sin(x * 1.65) * 0.5 + 0.5;
        const checker = ((x + y) & 1) ? 0.08 : -0.08;
        let v = (warp * 0.42 + weft * 0.42) * 0.32 + checker + (rng() - 0.5) * 0.08;
        // Double-stitched hem ridge
        if (y === 29 || y === 30 || y === h - 32 || y === h - 33) {
          v += 0.42;
        }
        // Subtle vertical tension wrinkles radiating from grommets
        const tensionRipple = Math.sin((x / w) * Math.PI * 16) * 0.09 * (0.4 + 0.6 * Math.abs(y / h - 0.5) * 2);
        v += tensionRipple;
        heights[y * w + x] = v;
      }
    }

    // Fine alpine trail dust & dried mud speckle along lower hem
    for (let i = 0; i < 720; i++) {
      const mx = rng() * w;
      const my = h - Math.pow(rng(), 2.3) * 145;
      const mr = 1.0 + rng() * (my > h - 60 ? 5.2 : 2.8);
      const tone = 46 + Math.floor(rng() * 32);
      const alpha = 0.16 + rng() * 0.38;
      ctx.fillStyle = `rgba(${tone + 18}, ${tone + 10}, ${tone - 4}, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(mx, my, mr * (0.8 + rng() * 0.8), mr * (0.55 + rng() * 0.7), rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();

      rCtx.fillStyle = `rgba(244,244,244,${alpha})`;
      rCtx.beginPath();
      rCtx.arc(mx, my, mr * 1.1, 0, Math.PI * 2);
      rCtx.fill();

      const ix = Math.floor(mx);
      const iy = Math.floor(my);
      if (ix >= 0 && ix < w && iy >= 0 && iy < h) {
        heights[iy * w + ix] += 0.25 * alpha;
      }
    }
  }

  const normalCanvas = heightBufferToNormalCanvas(heights, w, h, 2.35);

  return {
    map: makeCanvasTexture(THREE, colorCanvas, { colorSpace: THREE.SRGBColorSpace }),
    normalMap: makeCanvasTexture(THREE, normalCanvas),
    roughnessMap: makeCanvasTexture(THREE, roughCanvas),
  };
}

// ---------------------------------------------------------------------------
// 2. Side Vertical Sponsor / Sector Banner Texture (256 x 768)
//    Matte alpine-magenta / charcoal woven cloth canvas
// ---------------------------------------------------------------------------
function createSideBannerTexture(THREE, sideLabel, accentColor = '#8f3052') {
  const w = 256;
  const h = 768;
  const rng = mulberry32(sideLabel.length * 791 + 53);
  const canvas = createCanvas(w, h);
  const roughCanvas = createCanvas(w, h);
  const heights = new Float32Array(w * h);

  if (canvas && roughCanvas) {
    const ctx = canvas.getContext('2d');
    const rCtx = roughCanvas.getContext('2d');

    ctx.fillStyle = '#1f2329';
    ctx.fillRect(0, 0, w, h);

    // Subtle fabric crease shading
    for (let x = 0; x < w; x += 4) {
      const shade = Math.sin((x / w) * Math.PI * 4) * 0.5 + 0.5;
      ctx.fillStyle = shade > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.04)';
      ctx.fillRect(x, 0, 4, h);
    }

    // Top muted alpine-magenta chevron header block
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, w, 120);
    ctx.fillStyle = '#1f2329';
    for (let x = -40; x < w + 60; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 20, 0);
      ctx.lineTo(x - 16, 120);
      ctx.lineTo(x - 36, 120);
      ctx.closePath();
      ctx.fill();
    }

    // Accent bars
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 120, w, 10);
    ctx.fillStyle = '#d4d8df';
    ctx.fillRect(0, 130, w, 4);

    // Rotated vertical typography
    ctx.save();
    ctx.translate(w / 2, h * 0.51);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e7eaf0';
    ctx.font = '800 66px "Helvetica Neue", "Arial Black", Arial, sans-serif';
    ctx.fillText(sideLabel, 0, 0);
    ctx.fillStyle = '#c29248';
    ctx.font = '700 24px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('APEX DH · WORLD CUP', 0, 52);
    ctx.restore();

    // Bottom muted accent block
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, h - 110, w, 110);
    ctx.fillStyle = '#eef0f4';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 32px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('DH PRO', w / 2, h - 66);
    ctx.font = '600 16px "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = 'rgba(238,240,244,0.82)';
    ctx.fillText('DOWNHILL CUP', w / 2, h - 34);

    // Subtle stitched border lines
    ctx.save();
    ctx.strokeStyle = 'rgba(220,224,232,0.22)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.restore();

    // Bottom trail dust speckle
    for (let i = 0; i < 240; i++) {
      const mx = rng() * w;
      const my = h - Math.pow(rng(), 2.1) * 190;
      const mr = 1 + rng() * 4.8;
      const tone = 44 + Math.floor(rng() * 32);
      ctx.fillStyle = `rgba(${tone + 18}, ${tone + 10}, ${tone - 6}, ${0.18 + rng() * 0.42})`;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Matte fabric roughness (~0.85)
    rCtx.fillStyle = '#dadada';
    rCtx.fillRect(0, 0, w, h);

    // Woven canvas cloth normal heights
    for (let y = 0; y < h; y++) {
      const warp = Math.sin(y * 1.65) * 0.5 + 0.5;
      for (let x = 0; x < w; x++) {
        const weft = Math.sin(x * 1.65) * 0.5 + 0.5;
        heights[y * w + x] = (warp * 0.45 + weft * 0.45) * 0.28 + (rng() - 0.5) * 0.06;
      }
    }
  }

  const normalCanvas = heightBufferToNormalCanvas(heights, w, h, 2.0);
  return {
    map: makeCanvasTexture(THREE, canvas, { colorSpace: THREE.SRGBColorSpace }),
    normalMap: makeCanvasTexture(THREE, normalCanvas),
    roughnessMap: makeCanvasTexture(THREE, roughCanvas),
  };
}

// ---------------------------------------------------------------------------
// 3. Emissive Digital Race Timer LED Screen Texture (512 x 256)
// ---------------------------------------------------------------------------
const SEVEN_SEG_MAP = {
  '0': [1, 1, 1, 1, 1, 1, 0],
  '1': [0, 1, 1, 0, 0, 0, 0],
  '2': [1, 1, 0, 1, 1, 0, 1],
  '3': [1, 1, 1, 1, 0, 0, 1],
  '4': [0, 1, 1, 0, 0, 1, 1],
  '5': [1, 0, 1, 1, 0, 1, 1],
  '6': [1, 0, 1, 1, 1, 1, 1],
  '7': [1, 1, 1, 0, 0, 0, 0],
  '8': [1, 1, 1, 1, 1, 1, 1],
  '9': [1, 1, 1, 1, 0, 1, 1],
};

function drawSevenSegmentDigit(ctx, x, y, dw, dh, thick, char, onColor, offColor) {
  const segs = SEVEN_SEG_MAP[char] || [0, 0, 0, 0, 0, 0, 0];
  const half = dh / 2;
  const g = thick * 0.35;

  const rects = [
    [x + g, y, dw - 2 * g, thick],                         // a (top)
    [x + dw - thick, y + g, thick, half - 1.5 * g],        // b (top-right)
    [x + dw - thick, y + half + g * 0.5, thick, half - 1.5 * g], // c (bottom-right)
    [x + g, y + dh - thick, dw - 2 * g, thick],            // d (bottom)
    [x, y + half + g * 0.5, thick, half - 1.5 * g],        // e (bottom-left)
    [x, y + g, thick, half - 1.5 * g],                     // f (top-left)
    [x + g, y + half - thick * 0.5, dw - 2 * g, thick],    // g (middle)
  ];

  for (let i = 0; i < 7; i++) {
    const [rx, ry, rw, rh] = rects[i];
    if (segs[i]) {
      ctx.save();
      ctx.fillStyle = onColor;
      ctx.shadowColor = onColor;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, thick * 0.28);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = offColor;
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, thick * 0.28);
      ctx.fill();
    }
  }
}

function createTimerLedTextures(THREE, timerText = '01:42.87', sectorLabel = 'SECTOR 1') {
  const w = 512;
  const h = 256;

  const drawScreen = (isEmissive) => {
    const canvas = createCanvas(w, h);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = isEmissive ? '#070303' : '#0b0a0c';
    ctx.fillRect(0, 0, w, h);

    // Subtle LED matrix pixel grid
    ctx.fillStyle = isEmissive ? 'rgba(255,60,20,0.03)' : 'rgba(255,255,255,0.025)';
    for (let y = 0; y < h; y += 6) {
      ctx.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 6) {
      ctx.fillRect(x, 0, 1, h);
    }

    // Header band: "SECTOR 1" in amber LEDs
    ctx.fillStyle = '#1b0f0a';
    ctx.fillRect(18, 16, w - 36, 48);
    ctx.save();
    ctx.fillStyle = '#ff9c1a';
    ctx.shadowColor = '#ff7b00';
    ctx.shadowBlur = 10;
    ctx.font = '900 32px "Courier New", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(sectorLabel, 32, 42);

    // Live indicator dot & label
    ctx.fillStyle = '#ff2a1f';
    ctx.shadowColor = '#ff2a1f';
    ctx.beginPath();
    ctx.arc(w - 118, 40, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '900 24px "Courier New", monospace';
    ctx.textAlign = 'right';
    ctx.fillText('LIVE', w - 32, 42);
    ctx.restore();

    // Parse 7-segment characters: digits, ':', '.'
    const startX = 28;
    const digitY = 86;
    const digitW = 58;
    const digitH = 132;
    const thick = 11;
    let cursorX = startX;

    for (let i = 0; i < timerText.length; i++) {
      const ch = timerText[i];
      if (ch === ':') {
        ctx.save();
        ctx.fillStyle = '#ff3a1f';
        ctx.shadowColor = '#ff2200';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(cursorX + 10, digitY + 42, 7.5, 0, Math.PI * 2);
        ctx.arc(cursorX + 10, digitY + 90, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        cursorX += 26;
      } else if (ch === '.') {
        ctx.save();
        ctx.fillStyle = '#ffaa22';
        ctx.shadowColor = '#ff8800';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(cursorX + 9, digitY + digitH - 9, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        cursorX += 22;
      } else {
        const isFraction = i >= timerText.indexOf('.') && timerText.indexOf('.') !== -1;
        drawSevenSegmentDigit(
          ctx,
          cursorX,
          digitY,
          digitW,
          digitH,
          thick,
          ch,
          isFraction ? '#ff9f1c' : '#ff2e1a',
          '#260b09'
        );
        cursorX += digitW + 14;
      }
    }

    // Subtle brushed bezel border inside texture
    ctx.strokeStyle = '#2d2d34';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    return canvas;
  };

  return {
    map: makeCanvasTexture(THREE, drawScreen(false), { colorSpace: THREE.SRGBColorSpace }),
    emissiveMap: makeCanvasTexture(THREE, drawScreen(true), { colorSpace: THREE.SRGBColorSpace }),
  };
}

// ---------------------------------------------------------------------------
// 4. Red-and-White Diagonal Course Tape Texture (512 x 128)
// ---------------------------------------------------------------------------
function createCourseTapeTexture(THREE) {
  const w = 512;
  const h = 128;
  const rng = mulberry32(4242);
  const canvas = createCanvas(w, h);

  if (canvas) {
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, w, h);

    // Repeating diagonal UCI hazard red stripes (tileable across X)
    const stripeW = 64;
    ctx.fillStyle = '#df1623';
    for (let x = -h; x < w + h; x += stripeW * 2) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + stripeW, 0);
      ctx.lineTo(x + stripeW - h * 0.75, h);
      ctx.lineTo(x - h * 0.75, h);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp subtle top/bottom dark selvedge edge
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, 0, w, 5);
    ctx.fillRect(0, h - 5, w, 5);

    // Slight polyethylene crinkle streaks
    for (let i = 0; i < 160; i++) {
      ctx.strokeStyle = rng() > 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.09)';
      ctx.lineWidth = 1 + rng() * 1.4;
      const sx = rng() * w;
      const sy = rng() * h;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (rng() - 0.5) * 40, sy + (rng() - 0.5) * 28);
      ctx.stroke();
    }
  }

  return makeCanvasTexture(THREE, canvas, {
    colorSpace: THREE.SRGBColorSpace,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    repeatX: 2.2,
    repeatY: 1,
  });
}

/// ---------------------------------------------------------------------------
// 5. Matte Heavy-Canvas DH Impact Pad Textures (512 x 512) + Stitched Seam Normal/Rough
// ---------------------------------------------------------------------------
function createCrashPadTextures(THREE) {
  const w = 512;
  const h = 512;
  const rng = mulberry32(9001);

  const colorCanvas = createCanvas(w, h);
  const roughCanvas = createCanvas(w, h);
  const heights = new Float32Array(w * h);

  if (colorCanvas && roughCanvas) {
    const ctx = colorCanvas.getContext('2d');
    const rCtx = roughCanvas.getContext('2d');

    // Heavy matte charcoal/slate Cordura canvas base (no garish neon yellow/orange)
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#22262d');
    grad.addColorStop(0.5, '#2b3038');
    grad.addColorStop(1, '#22262d');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Top & bottom muted alpine-magenta / warm-amber reinforced chevron bands
    const drawHazardBand = (y0, bh) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, w, bh);
      ctx.clip();
      ctx.fillStyle = '#181b20';
      ctx.fillRect(0, y0, w, bh);
      ctx.fillStyle = '#8f3052';
      for (let x = -bh; x < w + bh; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x + 28, y0);
        ctx.lineTo(x + 28 - bh * 0.85, y0 + bh);
        ctx.lineTo(x - bh * 0.85, y0 + bh);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    };
    drawHazardBand(0, 68);
    drawHazardBand(h - 68, 68);

    // Subtle brushed-amber hairline trim below/above bands
    ctx.fillStyle = '#c29248';
    ctx.fillRect(0, 68, w, 5);
    ctx.fillRect(0, h - 73, w, 5);

    // Center dark charcoal graphic panel
    ctx.fillStyle = '#191d22';
    ctx.fillRect(32, 180, w - 64, 152);
    ctx.strokeStyle = '#8f3052';
    ctx.lineWidth = 4;
    ctx.strokeRect(34, 182, w - 68, 148);

    // Clean "CAUTION // DH RACE" typography
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#d9b16a';
    ctx.font = '800 54px "Helvetica Neue", "Arial Black", Arial, sans-serif';
    ctx.fillText('CAUTION', w / 2, 234);

    ctx.fillStyle = '#e2e6ec';
    ctx.font = '700 32px "Helvetica Neue", Arial, sans-serif';
    ctx.fillText('// DH RACE', w / 2, 286);

    // Vertical & horizontal quilted stitched seams
    const drawStitchLine = (x1, y1, x2, y2) => {
      ctx.save();
      ctx.strokeStyle = 'rgba(0,0,0,0.48)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
    };
    drawStitchLine(18, 0, 18, h);
    drawStitchLine(w - 18, 0, w - 18, h);
    drawStitchLine(w * 0.5, 74, w * 0.5, 174);
    drawStitchLine(w * 0.5, 338, w * 0.5, h - 74);
    drawStitchLine(0, 74, w, 74);
    drawStitchLine(0, h - 74, w, h - 74);

    // Roughness base: matte Cordura canvas (0.82–0.88)
    rCtx.fillStyle = '#d6d6d6';
    rCtx.fillRect(0, 0, w, h);

    // Printed graphic area slightly more matte
    rCtx.fillStyle = '#e0e0e0';
    rCtx.fillRect(32, 180, w - 64, 152);

    // Seam & heavy canvas grain heightfield
    for (let y = 0; y < h; y++) {
      const warp = Math.sin(y * 1.45) * 0.5 + 0.5;
      for (let x = 0; x < w; x++) {
        const weft = Math.sin(x * 1.45) * 0.5 + 0.5;
        let v = (warp * 0.35 + weft * 0.35) * 0.25 + (rng() - 0.5) * 0.08;

        const nearBorderX = Math.min(Math.abs(x - 18), Math.abs(x - (w - 18)));
        const nearBorderY = Math.min(Math.abs(y - 74), Math.abs(y - (h - 74)));
        if (nearBorderX < 3) {
          v -= (3 - nearBorderX) * 0.22 * (y % 12 < 7 ? 1 : 0.2);
        }
        if (nearBorderY < 3) {
          v -= (3 - nearBorderY) * 0.22 * (x % 12 < 7 ? 1 : 0.2);
        }
        const px = (x / w) * Math.PI;
        v += Math.sin(px) * 0.16;

        heights[y * w + x] = v;
      }
    }

    // Bottom trail mud splatter
    for (let i = 0; i < 480; i++) {
      const mx = rng() * w;
      const my = h - Math.pow(rng(), 2.1) * 195;
      const mr = 1.5 + rng() * 7.2;
      const tone = 42 + Math.floor(rng() * 34);
      const alpha = 0.22 + rng() * 0.52;
      ctx.fillStyle = `rgba(${tone + 18}, ${tone + 8}, ${tone - 8}, ${alpha})`;
      ctx.beginPath();
      ctx.ellipse(mx, my, mr * (0.7 + rng() * 0.9), mr * (0.5 + rng() * 0.7), rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();

      rCtx.fillStyle = `rgba(244,244,244,${alpha})`;
      rCtx.beginPath();
      ctx.arc(mx, my, mr * 1.1, 0, Math.PI * 2);
      rCtx.fill();
    }
  }

  const normalCanvas = heightBufferToNormalCanvas(heights, w, h, 2.8);

  return {
    map: makeCanvasTexture(THREE, colorCanvas, { colorSpace: THREE.SRGBColorSpace }),
    normalMap: makeCanvasTexture(THREE, normalCanvas),
    roughnessMap: makeCanvasTexture(THREE, roughCanvas),
  };
}

// ---------------------------------------------------------------------------
// 6. Brushed Dark-Galvanized / Gunmetal Steel Truss Texture (256 x 256)
// ---------------------------------------------------------------------------
function createBrushedAluminumTextures(THREE) {
  const w = 256;
  const h = 256;
  const rng = mulberry32(2560);

  const colorCanvas = createCanvas(w, h);
  const roughCanvas = createCanvas(w, h);
  const heights = new Float32Array(w * h);

  if (colorCanvas && roughCanvas) {
    const ctx = colorCanvas.getContext('2d');
    const rCtx = roughCanvas.getContext('2d');

    // Gunmetal / dark-galvanized steel base
    ctx.fillStyle = '#5f6771';
    ctx.fillRect(0, 0, w, h);

    rCtx.fillStyle = '#626262'; // ~0.38 baseline roughness
    rCtx.fillRect(0, 0, w, h);

    // Brushed lathe streaks along tube axis
    for (let y = 0; y < h; y++) {
      const streakTone = 88 + Math.floor((rng() - 0.5) * 28);
      ctx.fillStyle = `rgb(${streakTone}, ${streakTone + 5}, ${streakTone + 11})`;
      ctx.fillRect(0, y, w, 1);

      const roughTone = 82 + Math.floor(rng() * 44);
      rCtx.fillStyle = `rgb(${roughTone}, ${roughTone}, ${roughTone})`;
      rCtx.fillRect(0, y, w, 1);

      const base = (rng() - 0.5) * 0.36;
      for (let x = 0; x < w; x++) {
        heights[y * w + x] = base + (rng() - 0.5) * 0.1 + Math.sin(x * 0.08) * 0.05;
      }
    }

    // Subtle galvanized zinc spangle flecks
    for (let i = 0; i < 180; i++) {
      const sx = rng() * w;
      const sy = rng() * h;
      const sr = 3 + rng() * 11;
      const tone = 72 + Math.floor(rng() * 52);
      ctx.fillStyle = `rgba(${tone}, ${tone + 5}, ${tone + 10}, 0.14)`;
      ctx.beginPath();
      ctx.ellipse(sx, sy, sr, sr * (0.5 + rng() * 0.6), rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fine field scratches from rigging & transport
    for (let i = 0; i < 75; i++) {
      const sy = rng() * h;
      const sx = rng() * w;
      const len = 20 + rng() * 85;
      ctx.strokeStyle = rng() > 0.45 ? 'rgba(205,215,225,0.16)' : 'rgba(28,32,38,0.22)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + len, sy + (rng() - 0.5) * 2.5);
      ctx.stroke();
    }
  }

  const normalCanvas = heightBufferToNormalCanvas(heights, w, h, 1.7);

  return {
    map: makeCanvasTexture(THREE, colorCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 4,
    }),
    normalMap: makeCanvasTexture(THREE, normalCanvas, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 4,
    }),
    roughnessMap: makeCanvasTexture(THREE, roughCanvas, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 4,
    }),
  };
}

// ---------------------------------------------------------------------------
// 7. Heavy Dark-Canvas Sandbag Texture (256 x 256)
// ---------------------------------------------------------------------------
function createSandbagCanvasTextures(THREE) {
  const w = 256;
  const h = 256;
  const rng = mulberry32(7331);

  const colorCanvas = createCanvas(w, h);
  const roughCanvas = createCanvas(w, h);
  const heights = new Float32Array(w * h);

  if (colorCanvas && roughCanvas) {
    const ctx = colorCanvas.getContext('2d');
    const rCtx = roughCanvas.getContext('2d');

    ctx.fillStyle = '#31302c';
    ctx.fillRect(0, 0, w, h);

    rCtx.fillStyle = '#e8e8e8'; // ~0.91 very matte heavy canvas
    rCtx.fillRect(0, 0, w, h);

    // Coarse woven duck/burlap crosshatch
    for (let y = 0; y < h; y += 2) {
      const shade = 42 + Math.floor(rng() * 14);
      ctx.fillStyle = `rgba(${shade + 4}, ${shade + 2}, ${shade - 2}, 0.55)`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 2) {
      const shade = 38 + Math.floor(rng() * 14);
      ctx.fillStyle = `rgba(${shade + 3}, ${shade + 1}, ${shade - 3}, 0.45)`;
      ctx.fillRect(x, 0, 1, h);
    }

    // Subtle dirt smudges on canvas
    for (let i = 0; i < 160; i++) {
      const mx = rng() * w;
      const my = rng() * h;
      const mr = 4 + rng() * 18;
      ctx.fillStyle = `rgba(54, 44, 34, ${0.12 + rng() * 0.2})`;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let y = 0; y < h; y++) {
      const warp = Math.sin(y * 1.9) * 0.5 + 0.5;
      for (let x = 0; x < w; x++) {
        const weft = Math.sin(x * 1.9) * 0.5 + 0.5;
        heights[y * w + x] = (warp * 0.45 + weft * 0.45) * 0.45 + (rng() - 0.5) * 0.14;
      }
    }
  }

  const normalCanvas = heightBufferToNormalCanvas(heights, w, h, 2.8);

  return {
    map: makeCanvasTexture(THREE, colorCanvas, {
      colorSpace: THREE.SRGBColorSpace,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 1,
    }),
    normalMap: makeCanvasTexture(THREE, normalCanvas, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 1,
    }),
    roughnessMap: makeCanvasTexture(THREE, roughCanvas, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      repeatX: 2,
      repeatY: 1,
    }),
  };
}

// ---------------------------------------------------------------------------
// Utility: Create a cylinder strut between two 3D points
// ---------------------------------------------------------------------------
function addStrut(THREE, parent, p1, p2, radius, material, radialSegments = 8, shadow = true) {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = dir.length();
  if (len < 1e-4) return null;

  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Utility: Build a 4-chord box-truss segment along an axis
// ---------------------------------------------------------------------------
function buildBoxTrussSegment(THREE, parent, {
  axis = 'y',       // 'x' or 'y'
  start = 0,
  end = 3.5,
  center = new THREE.Vector3(0, 0, 0),
  size = 0.32,      // chord-to-chord spacing
  chordRadius = 0.022,
  strutRadius = 0.011,
  bays = 7,
  material,
  shadow = true,
}) {
  const half = size * 0.5;
  const offsets = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];

  const pt = (along, u, v) => {
    if (axis === 'y') {
      return new THREE.Vector3(center.x + u, along, center.z + v);
    }
    return new THREE.Vector3(along, center.y + u, center.z + v);
  };

  // 4 main chord tubes
  for (const [u, v] of offsets) {
    addStrut(THREE, parent, pt(start, u, v), pt(end, u, v), chordRadius, material, 10, shadow);
  }

  // Horizontal/transverse rungs + Warren alternating diagonal lattice struts on all 4 faces
  const step = (end - start) / bays;
  for (let i = 0; i <= bays; i++) {
    const a = start + i * step;
    for (let f = 0; f < 4; f++) {
      const [u0, v0] = offsets[f];
      const [u1, v1] = offsets[(f + 1) % 4];
      // Transverse rung
      addStrut(THREE, parent, pt(a, u0, v0), pt(a, u1, v1), strutRadius, material, 6, shadow);

      if (i < bays) {
        const b = a + step;
        // Diagonal brace alternating direction per bay
        if ((i + f) % 2 === 0) {
          addStrut(THREE, parent, pt(a, u0, v0), pt(b, u1, v1), strutRadius * 0.92, material, 6, shadow);
        } else {
          addStrut(THREE, parent, pt(a, u1, v1), pt(b, u0, v0), strutRadius * 0.92, material, 6, shadow);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Utility: Apply smooth bottom-up vertex-color contact AO darkening
// ---------------------------------------------------------------------------
function applyContactDarkening(THREE, geo, minY, maxY, bottomShade = 0.42, power = 1.65) {
  const pos = geo.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const span = Math.max(1e-4, maxY - minY);

  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (y - minY) / span));
    const shade = bottomShade + (1.0 - bottomShade) * Math.pow(t, power);
    const c = i * 3;
    colors[c] = shade;
    colors[c + 1] = shade;
    colors[c + 2] = shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Utility: Build a realistic pillowed dark-canvas sandbag geometry with cinched ends
// ---------------------------------------------------------------------------
function createSandbagGeometry(THREE, length = 0.50, width = 0.28, height = 0.125, seed = 1) {
  const rng = mulberry32(seed);
  const geo = new THREE.BoxGeometry(length, height, width, 12, 4, 8);
  const pos = geo.attributes.position;
  const halfL = length * 0.5;
  const halfH = height * 0.5;
  const halfW = width * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / halfL; // -1..1 along bag length
    const ny = y / halfH; // -1..1 vertical
    const nz = z / halfW; // -1..1 width

    // Taper/cinch the two ends like a stitched & tied sandbag
    const endPinch = Math.max(0.28, 1.0 - Math.pow(Math.abs(nx), 2.4) * 0.72);
    // Bulge softly in the middle
    const midBulge = 1.0 + (1.0 - nx * nx) * 0.12;
    const edgeRound = Math.sqrt(Math.max(0.18, 1.0 - nz * nz * 0.48));

    // Flatten bottom so it sits squarely on dirt/lower bag, pillow the top
    if (ny < 0) {
      y = -halfH + (y + halfH) * 0.35;
    } else {
      y = y * endPinch * edgeRound * midBulge;
    }

    z = z * (0.94 + (1.0 - Math.abs(nx)) * 0.14) * (1.0 - ny * ny * 0.12);
    // Subtle cloth sag / organic ripple
    const bump = (rng() - 0.5) * 0.008;
    pos.setXYZ(i, x, y + bump * (ny > 0 ? 1 : 0.2), z + bump);
  }

  geo.computeVertexNormals();
  // Shift so bottom rests at local y = 0
  geo.computeBoundingBox();
  const yOffset = -geo.boundingBox.min.y;
  geo.translate(0, yOffset, 0);
  geo.computeBoundingBox();
  applyContactDarkening(THREE, geo, geo.boundingBox.min.y, geo.boundingBox.max.y, 0.36, 1.35);
  return geo;
}

// ---------------------------------------------------------------------------
// Variant 1: Start / Finish Arch (4.8m clear span X, 3.5m tall, anchored y = -0.35m)
// ---------------------------------------------------------------------------
function buildStartFinishArch(THREE, mats, shadow = true) {
  const arch = new THREE.Group();
  arch.name = 'startFinishArch';

  // Truss dimensions: clear span between inner tower faces = 4.80m (PRESERVED)
  const trussSize = 0.32;
  const chordRadius = 0.022;
  const outerHalf = trussSize * 0.5 + chordRadius; // 0.182m
  const clearHalfSpan = 2.4;                       // 4.8m clear span
  const towerCenterX = clearHalfSpan + outerHalf;  // 2.582m
  const totalHeight = 3.5;                         // top edge y = 3.50m
  const beamCenterY = totalHeight - outerHalf;     // 3.318m
  const anchorDepthY = -0.35;

  const sideBannerGrommetY = [2.42, 2.00, 1.58, 1.16];
  const overheadGrommetXs = [-2.08, -1.49, -0.89, -0.30, 0.30, 0.89, 1.49, 2.08];

  // Shared minor hardware geometries (safe for mergeStaticMeshesInGroup which clones each)
  const boltGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.026, 6);
  const spigotGeo = new THREE.CylinderGeometry(0.032, 0.034, 0.045, 10);
  const grommetRingGeo = new THREE.TorusGeometry(0.014, 0.004, 6, 12);

  // Underground steel anchor posts (y = -0.35m up to y = 0.02m) + bolted baseplate
  for (const side of [-1, 1]) {
    const tx = side * towerCenterX;
    const half = trussSize * 0.5;

    // 4 embedded anchor pins extending down to y = -0.35m + spigot mounting collars
    for (const [ox, oz] of [[-half, -half], [half, -half], [half, half], [-half, half]]) {
      const pinGeo = new THREE.CylinderGeometry(0.024, 0.018, 0.37, 8);
      const pin = new THREE.Mesh(pinGeo, mats.steelDark);
      pin.position.set(tx + ox, (anchorDepthY + 0.02) * 0.5, oz);
      pin.castShadow = shadow;
      pin.receiveShadow = shadow;
      arch.add(pin);

      // Welded spigot collar at top of base plate
      const collar = new THREE.Mesh(spigotGeo, mats.steelDark);
      collar.position.set(tx + ox, 0.044, oz);
      collar.castShadow = shadow;
      collar.receiveShadow = shadow;
      arch.add(collar);
    }

    // Thick steel baseplate flange on ground y = 0.0
    const plateGeo = new THREE.BoxGeometry(0.58, 0.028, 0.58);
    const plate = new THREE.Mesh(plateGeo, mats.steelDark);
    plate.position.set(tx, 0.014, 0);
    plate.castShadow = shadow;
    plate.receiveShadow = shadow;
    arch.add(plate);

    // 4 corner hex anchor bolt heads on baseplate flange
    for (const [bx, bz] of [[-0.24, -0.24], [0.24, -0.24], [0.24, 0.24], [-0.24, 0.24]]) {
      const bolt = new THREE.Mesh(boltGeo, mats.aluminum);
      bolt.position.set(tx + bx, 0.036, bz);
      bolt.castShadow = shadow;
      arch.add(bolt);
    }

    // Grounded weighted base: 2-tier stacked dark-canvas sandbags around each truss tower
    const bagSpecs = [
      // Tier 1 (resting solidly on ground y = 0.0)
      { dx: 0,    dz:  0.34, ry:  0.04, len: 0.52, w: 0.28, h: 0.125, y: 0.0,   seed: 11 },
      { dx: 0,    dz: -0.34, ry: -0.05, len: 0.52, w: 0.28, h: 0.125, y: 0.0,   seed: 23 },
      { dx: 0.34, dz:  0.0,  ry:  1.54, len: 0.50, w: 0.27, h: 0.122, y: 0.0,   seed: 37 },
      { dx: -0.34,dz:  0.0,  ry:  1.61, len: 0.50, w: 0.27, h: 0.122, y: 0.0,   seed: 41 },
      // Tier 2 (staggered cross-stacked corners resting on tier 1)
      { dx: 0.21, dz:  0.27, ry:  0.62, len: 0.46, w: 0.25, h: 0.112, y: 0.105, seed: 53 },
      { dx: -0.21,dz:  0.27, ry: -0.58, len: 0.46, w: 0.25, h: 0.112, y: 0.105, seed: 67 },
      { dx: 0.21, dz: -0.27, ry: -0.64, len: 0.46, w: 0.25, h: 0.112, y: 0.105, seed: 79 },
      { dx: -0.21,dz: -0.27, ry:  0.55, len: 0.46, w: 0.25, h: 0.112, y: 0.105, seed: 89 },
    ];
    for (const bs of bagSpecs) {
      const sideSeed = bs.seed + (side > 0 ? 100 : 0);
      const bagGeo = createSandbagGeometry(THREE, bs.len, bs.w, bs.h, sideSeed);
      const bag = new THREE.Mesh(bagGeo, mats.sandbagCanvas);
      bag.position.set(tx + bs.dx * side, bs.y, bs.dz);
      bag.rotation.y = bs.ry * side;
      bag.castShadow = shadow;
      bag.receiveShadow = shadow;
      arch.add(bag);
    }

    // Vertical 4-chord brushed dark-galvanized steel box-truss tower (y = 0.02m to 3.48m)
    buildBoxTrussSegment(THREE, arch, {
      axis: 'y',
      start: 0.02,
      end: totalHeight - chordRadius,
      center: new THREE.Vector3(tx, 0, 0),
      size: trussSize,
      chordRadius,
      strutRadius: 0.011,
      bays: 9,
      material: mats.aluminum,
      shadow,
    });

    // Lower wrap-around DH impact safety pad (matte charcoal/alpine-magenta canvas + contact AO)
    const guardH = 0.80;
    const guardGeo = new THREE.BoxGeometry(0.42, guardH, 0.42, 2, 6, 2);
    // Slightly soften outer vertical corners for padded foam silhouette
    const gPos = guardGeo.attributes.position;
    for (let i = 0; i < gPos.count; i++) {
      const gx = gPos.getX(i);
      const gy = gPos.getY(i);
      const gz = gPos.getZ(i);
      if (Math.abs(gx) > 0.18 && Math.abs(gz) > 0.18) {
        gPos.setX(i, gx * 0.92);
        gPos.setZ(i, gz * 0.92);
      }
      // Subtle pillowing mid-height between cinch straps
      const puff = 1.0 + Math.sin(((gy / guardH) + 0.5) * Math.PI * 3) * 0.025;
      gPos.setX(i, gPos.getX(i) * puff);
      gPos.setZ(i, gPos.getZ(i) * puff);
    }
    guardGeo.computeVertexNormals();
    applyContactDarkening(THREE, guardGeo, -guardH * 0.5, guardH * 0.5, 0.52, 1.45);
    const guard = new THREE.Mesh(guardGeo, mats.legGuardPad);
    guard.position.set(tx, 0.59, 0);
    guard.castShadow = shadow;
    guard.receiveShadow = shadow;
    arch.add(guard);

    // Muted alpine-magenta wrap identification band on DH impact pad
    const bandGeo = new THREE.BoxGeometry(0.432, 0.085, 0.432);
    const band = new THREE.Mesh(bandGeo, mats.alpineAccentBand);
    band.position.set(tx, 0.61, 0);
    band.castShadow = false;
    band.userData.noCastShadow = true;
    arch.add(band);

    // Black nylon Velcro cinch straps + side snap buckles on leg guard
    for (const sy of [0.30, 0.59, 0.88]) {
      const strapGeo = new THREE.BoxGeometry(0.436, 0.036, 0.436);
      const strap = new THREE.Mesh(strapGeo, mats.nylonStrap);
      strap.position.set(tx, sy, 0);
      arch.add(strap);

      const buckleGeo = new THREE.BoxGeometry(0.026, 0.048, 0.062);
      const buckle = new THREE.Mesh(buckleGeo, mats.bucklePlastic);
      buckle.position.set(tx + side * 0.222, sy, 0.06);
      buckle.castShadow = shadow;
      arch.add(buckle);
    }

    // Open bolted tubular corner junction coupler at top of tower (replaces blocky cube)
    const cHalf = trussSize * 0.5;
    const cTop = beamCenterY + cHalf;
    const cBot = beamCenterY - cHalf;
    for (const [ox, oz] of [[-cHalf, -cHalf], [cHalf, -cHalf], [cHalf, cHalf], [-cHalf, cHalf]]) {
      const capPlate = new THREE.Mesh(boltGeo, mats.steelDark);
      capPlate.scale.set(2.2, 0.6, 2.2);
      capPlate.position.set(tx + ox, cTop + 0.022, oz);
      arch.add(capPlate);
    }
    // Corner diagonal stiffening plate struts
    for (const cz of [-cHalf, cHalf]) {
      addStrut(
        THREE,
        arch,
        new THREE.Vector3(tx - cHalf, cBot, cz),
        new THREE.Vector3(tx + cHalf, cTop, cz),
        0.014,
        mats.steelDark,
        8,
        shadow
      );
      addStrut(
        THREE,
        arch,
        new THREE.Vector3(tx + cHalf, cBot, cz),
        new THREE.Vector3(tx - cHalf, cTop, cz),
        0.014,
        mats.steelDark,
        8,
        shadow
      );
    }

    // Photocell timing gate sensor box on inner face (y = 0.92m)
    const sensorGeo = new THREE.BoxGeometry(0.075, 0.135, 0.095);
    const sensor = new THREE.Mesh(sensorGeo, mats.anodizedBlack);
    sensor.position.set(side * (clearHalfSpan - 0.03), 0.92, 0.06);
    sensor.castShadow = shadow;
    arch.add(sensor);

    const lensGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.018, 12);
    const lens = new THREE.Mesh(lensGeo, mats.beaconRed);
    lens.rotation.z = Math.PI / 2;
    lens.position.set(side * (clearHalfSpan - 0.069), 0.92, 0.06);
    lens.castShadow = false;
    lens.userData.noCastShadow = true;
    arch.add(lens);

    // Angled knee-brace struts connecting vertical tower to overhead beam + clamp collars
    for (const bz of [-0.15, 0.15]) {
      const pTower = new THREE.Vector3(side * (clearHalfSpan + 0.02), 2.66, bz);
      const pBeam = new THREE.Vector3(side * (clearHalfSpan - 0.44), beamCenterY - 0.16, bz);
      addStrut(THREE, arch, pTower, pBeam, 0.015, mats.aluminum, 8, shadow);

      const clampT = new THREE.Mesh(spigotGeo, mats.steelDark);
      clampT.scale.set(0.85, 0.75, 0.85);
      clampT.position.copy(pTower);
      arch.add(clampT);

      const clampB = new THREE.Mesh(spigotGeo, mats.steelDark);
      clampB.scale.set(0.85, 0.75, 0.85);
      clampB.rotation.z = Math.PI / 2;
      clampB.position.copy(pBeam);
      arch.add(clampB);
    }

    // Side vertical matte fabric banner tensioned inside steel truss frame faces
    const sideBannerW = 0.27;
    const sideBannerH = 1.44;
    const sideBannerY = 1.79;
    const sideBannerGeo = new THREE.PlaneGeometry(sideBannerW, sideBannerH, 6, 12);
    const sbPos = sideBannerGeo.attributes.position;
    for (let i = 0; i < sbPos.count; i++) {
      const px = sbPos.getX(i);
      const py = sbPos.getY(i);
      // Subtle vertical tension wrinkles & gentle fabric draw
      const crease = Math.sin((px / sideBannerW) * Math.PI * 3.0) * 0.005 * Math.cos((py / sideBannerH) * Math.PI);
      const bow = Math.sin(((py / sideBannerH) + 0.5) * Math.PI) * 0.008;
      sbPos.setZ(i, crease + bow);
    }
    sideBannerGeo.computeVertexNormals();
    const sideBannerMat = side < 0 ? mats.sideBannerLeft : mats.sideBannerRight;

    for (const sz of [-1, 1]) {
      const zPlane = sz * (trussSize * 0.5 - 0.006);
      const sideBanner = new THREE.Mesh(sideBannerGeo.clone(), sideBannerMat);
      sideBanner.position.set(tx, sideBannerY, zPlane);
      if (sz < 0) sideBanner.rotation.y = Math.PI;
      sideBanner.castShadow = shadow;
      sideBanner.receiveShadow = shadow;
      arch.add(sideBanner);

      // 3D grommet eyelets & bungee ties anchoring side banner edges to vertical truss chords
      for (const gy of sideBannerGrommetY) {
        for (const gxSide of [-1, 1]) {
          const gX = tx + gxSide * (sideBannerW * 0.5 - 0.016);
          const ring = new THREE.Mesh(grommetRingGeo, mats.steelDark);
          ring.position.set(gX, gy, zPlane);
          arch.add(ring);

          addStrut(
            THREE,
            arch,
            new THREE.Vector3(gX, gy, zPlane),
            new THREE.Vector3(tx + gxSide * half, gy, sz * half),
            0.0045,
            mats.nylonStrap,
            5,
            false
          );
        }
      }
    }
  }

  // Horizontal overhead 4-chord box-truss bridge spanning between tower inner faces
  buildBoxTrussSegment(THREE, arch, {
    axis: 'x',
    start: -clearHalfSpan + 0.01,
    end: clearHalfSpan - 0.01,
    center: new THREE.Vector3(0, beamCenterY, 0),
    size: trussSize,
    chordRadius,
    strutRadius: 0.011,
    bays: 12,
    material: mats.aluminum,
    shadow,
  });

  // Tensioned matte woven fabric overhead race banner hung cleanly inside the bridge plane
  const bannerW = 4.62;
  const bannerH = 0.68;
  const bannerCenterY = 2.75;
  const makeBannerSheet = (zOffset, rotY) => {
    const geo = new THREE.PlaneGeometry(bannerW, bannerH, 32, 8);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const u = px / bannerW + 0.5;
      const v = py / bannerH + 0.5;
      // Subtle realistic wind billow + vertical tension creases originating from grommet points
      const billow = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.014;
      const verticalPleat = Math.sin(u * Math.PI * 14.0) * 0.007 * (0.35 + 0.65 * Math.abs(v - 0.5) * 2.0);
      const microRipple = Math.sin(px * 4.2 + py * 1.8) * 0.003;
      pos.setZ(i, billow + verticalPleat + microRipple);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mats.bannerVinyl);
    mesh.position.set(0, bannerCenterY, zOffset);
    mesh.rotation.y = rotY;
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    return mesh;
  };

  arch.add(makeBannerSheet(trussSize * 0.5 - 0.012, 0));
  arch.add(makeBannerSheet(-(trussSize * 0.5 - 0.012), Math.PI));

  // 3D metallic grommet eyelets + bungee tie-down cords attaching top edge to overhead truss chord
  const topHemY = bannerCenterY + bannerH * 0.5 - 0.022;
  const botHemY = bannerCenterY - bannerH * 0.5 + 0.022;
  const trussChordY = beamCenterY - trussSize * 0.5;
  for (const bx of overheadGrommetXs) {
    for (const sz of [-1, 1]) {
      const bz = sz * (trussSize * 0.5 - 0.012);
      const ringTop = new THREE.Mesh(grommetRingGeo, mats.steelDark);
      ringTop.position.set(bx, topHemY, bz);
      arch.add(ringTop);

      const ringBot = new THREE.Mesh(grommetRingGeo, mats.steelDark);
      ringBot.position.set(bx, botHemY, bz);
      arch.add(ringBot);

      // Elastic bungee cord from top grommet up to lower overhead truss chord
      addStrut(
        THREE,
        arch,
        new THREE.Vector3(bx, topHemY + 0.012, bz),
        new THREE.Vector3(bx, trussChordY, sz * (trussSize * 0.5)),
        0.0055,
        mats.nylonStrap,
        5,
        false
      );
    }
  }

  // Dual side bungee ties anchoring banner ends cleanly to vertical tower chords
  for (const side of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const bz = sz * (trussSize * 0.5 - 0.012);
      for (const ty of [bannerCenterY + 0.22, bannerCenterY - 0.22]) {
        addStrut(
          THREE,
          arch,
          new THREE.Vector3(side * (bannerW * 0.5 - 0.01), ty, bz),
          new THREE.Vector3(side * (clearHalfSpan + 0.02), ty, sz * (trussSize * 0.5)),
          0.005,
          mats.nylonStrap,
          5,
          false
        );
      }
    }
  }

  // Dual overhead LED timing clock boxes (01:42.87 // SECTOR 1)
  const buildTimingClock = (posX) => {
    const clockGroup = new THREE.Group();
    const boxW = 0.84;
    const boxH = 0.34;
    const boxD = 0.14;

    const bodyGeo = new THREE.BoxGeometry(boxW, boxH, boxD);
    const body = new THREE.Mesh(bodyGeo, mats.anodizedBlack);
    body.castShadow = shadow;
    body.receiveShadow = shadow;
    clockGroup.add(body);

    // Rain hood glare visor over the front LED lens
    const visorGeo = new THREE.BoxGeometry(boxW + 0.02, 0.018, 0.085);
    const visor = new THREE.Mesh(visorGeo, mats.anodizedBlack);
    visor.position.set(0, boxH * 0.5 + 0.005, boxD * 0.5 + 0.032);
    visor.castShadow = shadow;
    clockGroup.add(visor);

    // Side rubber corner bumpers
    for (const sx of [-1, 1]) {
      const bumperGeo = new THREE.BoxGeometry(0.032, boxH + 0.024, boxD + 0.024);
      const bumper = new THREE.Mesh(bumperGeo, mats.rubberBallast);
      bumper.position.set(sx * (boxW * 0.5 + 0.004), 0, 0);
      clockGroup.add(bumper);
    }

    // Emissive LED screen face (front)
    const screenGeo = new THREE.PlaneGeometry(boxW - 0.06, boxH - 0.05);
    const screen = new THREE.Mesh(screenGeo, mats.timerLed);
    screen.position.set(0, 0, boxD * 0.5 + 0.003);
    clockGroup.add(screen);

    // Rear mounting yoke brackets to truss beam
    for (const sx of [-0.26, 0.26]) {
      addStrut(
        THREE,
        clockGroup,
        new THREE.Vector3(sx, 0, -boxD * 0.5),
        new THREE.Vector3(sx, 0, -boxD * 0.5 - 0.14),
        0.014,
        mats.steelDark,
        8,
        shadow
      );
    }

    clockGroup.position.set(posX, beamCenterY, trussSize * 0.5 + boxD * 0.5 + 0.08);
    clockGroup.rotation.x = 0.08;
    return clockGroup;
  };

  arch.add(buildTimingClock(-1.12));
  arch.add(buildTimingClock(1.12));

  return arch;
}

// ---------------------------------------------------------------------------
// Variant 2: Course Tape Section (4.5m long along Z, 3 fiberglass slalom poles)
// ---------------------------------------------------------------------------
function buildCourseTapeSection(THREE, mats, shadow = true) {
  const section = new THREE.Group();
  section.name = 'courseTapeSection';

  const zPositions = [-2.25, 0.0, 2.25];
  const poleHeight = 1.24;
  const spikeDepth = -0.25;

  // Store exact anchor points on poles for upper & lower fluttering tape spans
  const upperAnchors = [];
  const lowerAnchors = [];

  zPositions.forEach((pz, idx) => {
    const poleGroup = new THREE.Group();
    poleGroup.position.set(0, 0, pz);

    // Steel ground spike anchored down to y = -0.25m
    const spikeShaftLen = 0.21;
    const shaftGeo = new THREE.CylinderGeometry(0.012, 0.011, spikeShaftLen, 10);
    const shaft = new THREE.Mesh(shaftGeo, mats.steelDark);
    shaft.position.y = spikeDepth + 0.06 + spikeShaftLen * 0.5;
    shaft.castShadow = shadow;
    shaft.receiveShadow = shadow;
    poleGroup.add(shaft);

    // Sharpened conical tip ending at y = -0.25m
    const tipGeo = new THREE.ConeGeometry(0.011, 0.06, 10);
    const tip = new THREE.Mesh(tipGeo, mats.steelDark);
    tip.rotation.x = Math.PI;
    tip.position.y = spikeDepth + 0.03;
    poleGroup.add(tip);

    // Step-in steel foot flange just above ground y = 0.01m
    const flangeGeo = new THREE.BoxGeometry(0.08, 0.014, 0.026);
    const flange = new THREE.Mesh(flangeGeo, mats.steelDark);
    flange.position.set(0.03, 0.012, 0);
    flange.castShadow = shadow;
    poleGroup.add(flange);

    // Flexible fiberglass pole with slight organic bend curve
    const leanX = idx === 1 ? -0.045 : 0.025;
    const leanZ = idx === 0 ? -0.03 : idx === 2 ? 0.03 : 0.0;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.01, 0),
      new THREE.Vector3(leanX * 0.35, 0.42, leanZ * 0.35),
      new THREE.Vector3(leanX * 0.8, 0.85, leanZ * 0.8),
      new THREE.Vector3(leanX, poleHeight, leanZ),
    ]);

    // Alternating orange & white fiberglass segments
    const bandCount = 5;
    for (let b = 0; b < bandCount; b++) {
      const t0 = b / bandCount;
      const t1 = (b + 1) / bandCount;
      const subPts = [];
      for (let s = 0; s <= 4; s++) {
        subPts.push(curve.getPoint(t0 + (t1 - t0) * (s / 4)));
      }
      const subCurve = new THREE.CatmullRomCurve3(subPts);
      const segGeo = new THREE.TubeGeometry(subCurve, 6, 0.014, 10, false);
      const segMat = b % 2 === 0 ? mats.poleOrange : mats.poleWhite;
      const segMesh = new THREE.Mesh(segGeo, segMat);
      segMesh.castShadow = shadow;
      segMesh.receiveShadow = shadow;
      poleGroup.add(segMesh);
    }

    // Mushroom rubber safety cap at pole top
    const topPt = curve.getPoint(1.0);
    const capGeo = new THREE.SphereGeometry(0.024, 12, 10);
    capGeo.scale(1, 0.65, 1);
    const cap = new THREE.Mesh(capGeo, mats.poleOrange);
    cap.position.copy(topPt).add(new THREE.Vector3(0, 0.008, 0));
    cap.castShadow = shadow;
    poleGroup.add(cap);

    // Tape spring clip collars
    const upPt = curve.getPoint(0.79);
    const loPt = curve.getPoint(0.41);
    for (const pt of [upPt, loPt]) {
      const collarGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.032, 10);
      const collar = new THREE.Mesh(collarGeo, mats.nylonStrap);
      collar.position.copy(pt);
      poleGroup.add(collar);
    }

    upperAnchors.push(upPt.clone().add(new THREE.Vector3(0, 0, pz)));
    lowerAnchors.push(loPt.clone().add(new THREE.Vector3(0, 0, pz)));
    section.add(poleGroup);
  });

  // Fluttering catenary-sagging red-and-white course tape ribbon builder
  const buildTapeRibbon = (pA, pB, {
    width = 0.082,
    sag = 0.11,
    segments = 32,
    wavePhase = 0,
    waveAmp = 0.028,
  } = {}) => {
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const base = new THREE.Vector3().lerpVectors(pA, pB, t);

      // Parabolic catenary sag
      const sagAmount = 4 * t * (1 - t) * sag;
      base.y -= sagAmount;

      // Subtle wind-wave lateral flutter & gentle ribbon twist
      const envelope = Math.sin(t * Math.PI);
      const waveX = Math.sin(t * Math.PI * 3.5 + wavePhase) * waveAmp * envelope;
      const waveY = Math.cos(t * Math.PI * 4.2 + wavePhase * 1.3) * 0.012 * envelope;
      const twist = Math.sin(t * Math.PI * 2.5 + wavePhase) * 0.28 * envelope;

      base.x += waveX;
      base.y += waveY;

      // Cross-vector for ribbon width with slight aerodynamic twist
      const halfW = width * 0.5;
      const dy = Math.cos(twist) * halfW;
      const dx = Math.sin(twist) * halfW;

      positions.push(base.x - dx, base.y + dy, base.z);
      positions.push(base.x + dx, base.y - dy, base.z);

      uvs.push(t, 1);
      uvs.push(t, 0);

      if (i < segments) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mats.courseTape);
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    return mesh;
  };

  for (let i = 0; i < 2; i++) {
    section.add(buildTapeRibbon(upperAnchors[i], upperAnchors[i + 1], {
      width: 0.085,
      sag: 0.115,
      wavePhase: i * 1.9 + 0.4,
      waveAmp: 0.032,
    }));
    section.add(buildTapeRibbon(lowerAnchors[i], lowerAnchors[i + 1], {
      width: 0.078,
      sag: 0.085,
      wavePhase: i * 2.4 + 1.7,
      waveAmp: 0.025,
    }));
  }

  return section;
}

// ---------------------------------------------------------------------------
// Variant 3: Tree Crash Pad (1.6m tall × 0.65m wide curved wrap-around mattress)
// ---------------------------------------------------------------------------
function buildTreeCrashPad(THREE, mats, shadow = true) {
  const pad = new THREE.Group();
  pad.name = 'treeCrashPad';

  const padHeight = 1.60;
  const targetWidth = 0.65;
  // Curved arc shell wrapping around a ~0.24m radius tree trunk
  const innerRadius = 0.235;
  const thickness = 0.09;
  const outerRadius = innerRadius + thickness; // 0.325m -> diameter 0.65m
  const arcAngle = Math.PI * 1.12;             // ~201° wrap-around coverage
  const arcStart = -arcAngle * 0.5;
  const radialSegs = 28;
  const heightSegs = 12;

  // Build plump quilted curved mattress shell via Shape + ExtrudeGeometry
  const shape = new THREE.Shape();
  for (let i = 0; i <= radialSegs; i++) {
    const t = i / radialSegs;
    const a = arcStart + t * arcAngle;
    const x = Math.sin(a) * outerRadius;
    const y = Math.cos(a) * outerRadius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  for (let i = radialSegs; i >= 0; i--) {
    const t = i / radialSegs;
    const a = arcStart + t * arcAngle;
    const x = Math.sin(a) * innerRadius;
    const y = Math.cos(a) * innerRadius;
    shape.lineTo(x, y);
  }
  shape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: padHeight - 0.04,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.016,
    bevelSegments: 3,
    curveSegments: radialSegs,
    steps: heightSegs,
  });

  // Orient upright along +Y with front facing +Z and resting squarely on y = 0.0
  extrudeGeo.rotateX(-Math.PI / 2);
  extrudeGeo.translate(0, 0.02, 0);

  // Remap planar cylindrical UVs onto outer vinyl surface so "CAUTION // DH RACE"
  // reads crisply centered facing the rider (+Z)
  const pos = extrudeGeo.attributes.position;
  const uv = extrudeGeo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const angle = Math.atan2(px, pz);
    const u = Math.max(0, Math.min(1, (angle + arcAngle * 0.5) / arcAngle));
    const v = Math.max(0, Math.min(1, py / padHeight));
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  extrudeGeo.computeVertexNormals();
  applyContactDarkening(THREE, extrudeGeo, 0.0, padHeight, 0.44, 1.8);

  // Confirm projected X width matches ~0.65m cleanly
  const mattress = new THREE.Mesh(extrudeGeo, mats.crashPadVinyl);
  mattress.castShadow = shadow;
  mattress.receiveShadow = shadow;
  pad.add(mattress);

  // Reinforced black edge trim strips along top & bottom rims
  for (const rimY of [0.022, padHeight - 0.022]) {
    const rimGeo = new THREE.TorusGeometry(outerRadius - 0.004, 0.018, 8, radialSegs, arcAngle);
    rimGeo.rotateX(Math.PI / 2);
    rimGeo.rotateY(Math.PI / 2 - arcAngle * 0.5);
    const rim = new THREE.Mesh(rimGeo, mats.nylonStrap);
    rim.position.y = rimY;
    rim.castShadow = shadow;
    pad.add(rim);
  }

  // 3 Heavy black nylon cinch straps + side-release plastic snap buckles
  const strapHeights = [0.28, 0.80, 1.32];
  for (const sy of strapHeights) {
    // Full loop webbing strap hugging the mattress outer face & continuing around the back tree side
    const strapCurvePts = [];
    const totalPts = 36;
    for (let i = 0; i <= totalPts; i++) {
      const a = (i / totalPts) * Math.PI * 2;
      const onPad = Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) <= arcAngle * 0.5 + 0.04;
      const r = onPad ? outerRadius + 0.022 : innerRadius + 0.015;
      strapCurvePts.push(new THREE.Vector3(Math.sin(a) * r, sy, Math.cos(a) * r));
    }
    const strapCurve = new THREE.CatmullRomCurve3(strapCurvePts, true);
    const strapTubeGeo = new THREE.TubeGeometry(strapCurve, 44, 0.021, 6, true);
    // Flatten vertically to emulate flat 42mm nylon webbing strap
    const sPos = strapTubeGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const dy = sPos.getY(i) - sy;
      sPos.setY(i, sy + dy * 1.15);
      // Slight radial thinness achieved naturally by tube radius
    }
    strapTubeGeo.computeVertexNormals();
    const strapMesh = new THREE.Mesh(strapTubeGeo, mats.nylonStrap);
    strapMesh.castShadow = shadow;
    strapMesh.receiveShadow = shadow;
    pad.add(strapMesh);

    // Side-release plastic snap buckle positioned on outer right flank of the pad
    const buckleAngle = arcAngle * 0.34;
    const buckleGroup = new THREE.Group();
    const bx = Math.sin(buckleAngle) * (outerRadius + 0.032);
    const bz = Math.cos(buckleAngle) * (outerRadius + 0.032);
    buckleGroup.position.set(bx, sy, bz);
    buckleGroup.rotation.y = buckleAngle;

    // Female buckle body housing
    const fGeo = new THREE.BoxGeometry(0.068, 0.058, 0.024);
    const fMesh = new THREE.Mesh(fGeo, mats.bucklePlastic);
    fMesh.castShadow = shadow;
    buckleGroup.add(fMesh);

    // Male snap latch prong accent
    const mGeo = new THREE.BoxGeometry(0.036, 0.048, 0.028);
    const mMesh = new THREE.Mesh(mGeo, mats.bucklePlastic);
    mMesh.position.set(0.028, 0, 0);
    buckleGroup.add(mMesh);

    // Release push tabs on top & bottom edges of buckle
    for (const ty of [-0.03, 0.03]) {
      const tabGeo = new THREE.BoxGeometry(0.022, 0.014, 0.026);
      const tab = new THREE.Mesh(tabGeo, mats.anodizedBlack);
      tab.position.set(0.008, ty, 0);
      buckleGroup.add(tab);
    }

    pad.add(buckleGroup);
  }

  // Slight width verification marker comment: outer diameter = 2 * 0.325 = 0.65m exact
  pad.userData.nominalSize = { width: targetWidth, height: padHeight };

  return pad;
}

// ---------------------------------------------------------------------------
// Public Factory Function
// ---------------------------------------------------------------------------
export function createTrailRaceGates(THREE, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const shadow = opts.enableShadows !== false;

  // Build all procedural PBR textures
  const bannerTex = createBannerTextures(THREE, opts.bannerTitle, opts.bannerSubtitle);
  const sideBannerLeftTex = createSideBannerTexture(THREE, 'SECTOR 01', '#8f3052');
  const sideBannerRightTex = createSideBannerTexture(THREE, 'HARDLINE', '#7e6338');
  const timerTex = createTimerLedTextures(THREE, opts.timerText, opts.sectorLabel);
  const courseTapeTex = createCourseTapeTexture(THREE);
  const crashPadTex = createCrashPadTextures(THREE);
  const aluminumTex = createBrushedAluminumTextures(THREE);
  const sandbagTex = createSandbagCanvasTextures(THREE);

  const allTextures = [
    bannerTex.map,
    bannerTex.normalMap,
    bannerTex.roughnessMap,
    sideBannerLeftTex.map,
    sideBannerLeftTex.normalMap,
    sideBannerLeftTex.roughnessMap,
    sideBannerRightTex.map,
    sideBannerRightTex.normalMap,
    sideBannerRightTex.roughnessMap,
    timerTex.map,
    timerTex.emissiveMap,
    courseTapeTex,
    crashPadTex.map,
    crashPadTex.normalMap,
    crashPadTex.roughnessMap,
    aluminumTex.map,
    aluminumTex.normalMap,
    aluminumTex.roughnessMap,
    sandbagTex.map,
    sandbagTex.normalMap,
    sandbagTex.roughnessMap,
  ].filter(Boolean);

  // Build shared PBR materials
  const mats = {
    aluminum: new THREE.MeshStandardMaterial({
      color: 0x86909a,
      map: aluminumTex.map,
      normalMap: aluminumTex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: aluminumTex.roughnessMap,
      metalness: 0.84,
      roughness: 0.36,
    }),
    steelDark: new THREE.MeshStandardMaterial({
      color: 0x262b31,
      metalness: 0.78,
      roughness: 0.44,
    }),
    anodizedBlack: new THREE.MeshStandardMaterial({
      color: 0x15181c,
      metalness: 0.65,
      roughness: 0.36,
    }),
    rubberBallast: new THREE.MeshStandardMaterial({
      color: 0x1b1d20,
      metalness: 0.04,
      roughness: 0.92,
    }),
    sandbagCanvas: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sandbagTex.map,
      normalMap: sandbagTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: sandbagTex.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
      vertexColors: true,
    }),
    legGuardPad: new THREE.MeshStandardMaterial({
      color: 0x272b32,
      metalness: 0.02,
      roughness: 0.86,
      vertexColors: true,
    }),
    alpineAccentBand: new THREE.MeshStandardMaterial({
      color: 0x8f3052,
      metalness: 0.02,
      roughness: 0.85,
    }),
    bannerVinyl: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bannerTex.map,
      normalMap: bannerTex.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: bannerTex.roughnessMap,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    sideBannerLeft: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sideBannerLeftTex.map,
      normalMap: sideBannerLeftTex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: sideBannerLeftTex.roughnessMap,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    sideBannerRight: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sideBannerRightTex.map,
      normalMap: sideBannerRightTex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: sideBannerRightTex.roughnessMap,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
    timerLed: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: timerTex.map,
      emissive: 0xffffff,
      emissiveMap: timerTex.emissiveMap,
      emissiveIntensity: 1.55,
      roughness: 0.22,
      metalness: 0.12,
    }),
    beaconRed: new THREE.MeshStandardMaterial({
      color: 0xff2211,
      emissive: 0xff2211,
      emissiveIntensity: 1.85,
      roughness: 0.2,
      metalness: 0.1,
    }),
    poleOrange: new THREE.MeshStandardMaterial({
      color: 0xd96828,
      metalness: 0.05,
      roughness: 0.42,
    }),
    poleWhite: new THREE.MeshStandardMaterial({
      color: 0xe6eaf0,
      metalness: 0.04,
      roughness: 0.38,
    }),
    courseTape: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: courseTapeTex,
      roughness: 0.48,
      metalness: 0.03,
      side: THREE.DoubleSide,
    }),
    crashPadVinyl: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: crashPadTex.map,
      normalMap: crashPadTex.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: crashPadTex.roughnessMap,
      roughness: 0.84,
      metalness: 0.02,
      vertexColors: true,
    }),
    nylonStrap: new THREE.MeshStandardMaterial({
      color: 0x16181c,
      metalness: 0.02,
      roughness: 0.88,
    }),
    bucklePlastic: new THREE.MeshStandardMaterial({
      color: 0x22262c,
      metalness: 0.08,
      roughness: 0.42,
    }),
  };

  // Construct all 3 ready-to-place variants
  const startFinishArch = buildStartFinishArch(THREE, mats, shadow);
  const courseTapeSection = buildCourseTapeSection(THREE, mats, shadow);
  const treeCrashPad = buildTreeCrashPad(THREE, mats, shadow);

  // Merge static same-material sub-meshes within each variant for draw-call savings
  mergeStaticMeshesInGroup(startFinishArch, { recursive: true });
  mergeStaticMeshesInGroup(courseTapeSection, { recursive: true });
  mergeStaticMeshesInGroup(treeCrashPad, { recursive: true });

  // Assemble showcase group per exact layout spec
  const group = new THREE.Group();
  group.name = 'trailRaceGates';

  startFinishArch.position.set(0, 0, 0);
  courseTapeSection.position.set(2.6, 0, 1.5);
  treeCrashPad.position.set(-2.8, 0, 1.0);

  group.add(startFinishArch);
  group.add(courseTapeSection);
  group.add(treeCrashPad);

  // Compute bounding boxes
  group.updateMatrixWorld(true);
  const overallBox = new THREE.Box3().setFromObject(group);
  const bounds = {
    overall: overallBox,
    startFinishArch: new THREE.Box3().setFromObject(startFinishArch),
    courseTapeSection: new THREE.Box3().setFromObject(courseTapeSection),
    treeCrashPad: new THREE.Box3().setFromObject(treeCrashPad),
  };

  // Clean GPU resource disposal
  const dispose = () => {
    const disposedGeos = new Set();
    const disposedMats = new Set();

    group.traverse((obj) => {
      if (obj.geometry && !disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose();
      }
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of list) {
          if (!disposedMats.has(mat)) {
            disposedMats.add(mat);
            mat.dispose();
          }
        }
      }
    });

    for (const tex of allTextures) {
      if (tex && typeof tex.dispose === 'function') {
        tex.dispose();
      }
    }
  };

  return {
    group,
    variants: {
      startFinishArch,
      courseTapeSection,
      treeCrashPad,
    },
    bounds,
    dispose,
  };
}
