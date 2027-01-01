/**
 * TrailSignagePropsModule.js
 * Hyper-detailed, near-realistic procedural Three.js ES module for a
 * first-person Downhill Mountain Biking (DH MTB) game.
 *
 * ZERO bare 'three' imports. Pass the THREE namespace into createTrailSignageProps().
 *
 * Exports:
 *   createTrailSignageProps(THREE, options = {})
 *     -> { group, variants, bounds, dispose }
 *
 * Variants (all posts/anchors extend to y = -0.30m for clean slope embedding;
 * primary painted faces point along local +Z, rotated by yaw + Math.PI in track):
 *   - dangerTrailSign       (~1.85m tall)
 *   - hairpinChevronBoard   (~1.45m tall x 1.10m wide)
 *   - trailheadRestRack     (~2.10m wide x 1.05m tall)
 *   - marshalCheckpointFlag (~2.30m tall)
 *   - splitForkSignLeft     (~1.55m wide x 0.62m board, A-LINE left / B-LINE right)
 *   - splitForkSignRight    (~1.55m wide x 0.62m board, B-LINE left / A-LINE right)
 *   - featureSignDrop       (DROP warning board)
 *   - featureSignGap        (GAP warning board)
 *   - featureSignRocks      (ROCKS warning board)
 *   - featureSignWall       (WALL warning board)
 *   - featureSignBridge     (BRIDGE warning board)
 *   - landingZoneMarker     (~0.85m tall low-profile sloped chevron pylon)
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// Deterministic PRNG & 2D Noise Helpers
// ---------------------------------------------------------------------------

function createRng(seed = 1337) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, seed = 0) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x, y, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm2D(x, y, octaves = 4, seed = 0) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, y * freq, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return value / norm;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function createCanvasElement(width, height, customFactory) {
  if (typeof customFactory === 'function') {
    return customFactory(width, height);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  throw new Error('TrailSignagePropsModule: No canvas implementation available in this environment.');
}

/**
 * Generates a tangent-space normal CanvasTexture from a Float32 heightfield [0..1]
 * using a 3x3 Sobel filter.
 */
function buildSobelNormalTexture(THREE, heightField, width, height, strength, canvasFactory, trackedTextures) {
  const canvas = createCanvasElement(width, height, canvasFactory);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const sample = (x, y) => {
    const cx = clamp(x, 0, width - 1);
    const cy = clamp(y, 0, height - 1);
    return heightField[cy * width + cx];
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
      let ny = -dy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1.0;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  trackedTextures.push(tex);
  return tex;
}

function configureTexture(THREE, canvas, { colorSpace = 'srgb', repeat = false, anisotropy = 4 } = {}, trackedTextures) {
  const tex = new THREE.CanvasTexture(canvas);
  if (colorSpace === 'srgb' && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if (colorSpace === 'linear' && 'NoColorSpace' in THREE) {
    tex.colorSpace = THREE.NoColorSpace;
  }
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  trackedTextures.push(tex);
  return tex;
}

function paintMudSplatters(ctx, width, height, rng, count, bottomBias = 0.65, heightData = null, roughData = null, metalData = null) {
  for (let i = 0; i < count; i++) {
    const x = rng() * width;
    const rawY = rng();
    const y = (1 - Math.pow(rawY, 1 + bottomBias * 2.2)) * height;
    const r = 1.5 + Math.pow(rng(), 2.2) * (width * 0.032);
    const tone = Math.floor(rng() * 30);
    const cr = 68 + tone;
    const cg = 49 + Math.floor(tone * 0.78);
    const cb = 33 + Math.floor(tone * 0.52);
    const alpha = 0.45 + rng() * 0.48;

    ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(2)})`;
    ctx.beginPath();
    const lobes = 5 + Math.floor(rng() * 4);
    for (let j = 0; j < lobes; j++) {
      const a = (j / lobes) * Math.PI * 2;
      const rad = r * (0.6 + rng() * 0.75);
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad * (0.75 + rng() * 0.5);
      if (j === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Fine satellite droplets
    const drops = Math.floor(rng() * 4);
    for (let d = 0; d < drops; d++) {
      const ang = rng() * Math.PI * 2;
      const dist = r * (1.2 + rng() * 2.2);
      const dr = 0.8 + rng() * 2.2;
      ctx.beginPath();
      ctx.arc(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist, dr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Imprint mud into optional PBR buffers
    const minX = clamp(Math.floor(x - r), 0, width - 1);
    const maxX = clamp(Math.ceil(x + r), 0, width - 1);
    const minY = clamp(Math.floor(y - r), 0, height - 1);
    const maxY = clamp(Math.ceil(y + r), 0, height - 1);
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dist = Math.hypot(px - x, py - y);
        if (dist <= r * 0.92) {
          const idx = py * width + px;
          const falloff = 1 - dist / (r * 0.92);
          if (heightData) heightData[idx] = clamp(heightData[idx] + falloff * 0.28, 0, 1);
          if (roughData) roughData[idx] = clamp(roughData[idx] + falloff * 0.55, 0, 1);
          if (metalData) metalData[idx] = clamp(metalData[idx] * (1 - falloff * 0.95), 0, 1);
        }
      }
    }
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function buildGrayscaleTexture(THREE, buffer, width, height, canvasFactory, trackedTextures, repeat = false) {
  const canvas = createCanvasElement(width, height, canvasFactory);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const d = img.data;
  for (let i = 0; i < width * height; i++) {
    const v = Math.round(clamp(buffer[i], 0, 1) * 255);
    const o = i * 4;
    d[o] = v;
    d[o + 1] = v;
    d[o + 2] = v;
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return configureTexture(THREE, canvas, { colorSpace: 'linear', repeat }, trackedTextures);
}

// ---------------------------------------------------------------------------
// Procedural PBR Texture Set Generators
// ---------------------------------------------------------------------------

/**
 * 1. Weathered cedar post & split-log wood (512x512) + Sobel normalMap + roughnessMap
 */
function createWeatheredCedarTextures(THREE, canvasFactory, trackedTextures, seed = 101) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);

  // Subtle knots
  const knots = [];
  for (let k = 0; k < 4; k++) {
    knots.push({
      x: rng() * W,
      y: rng() * H,
      rx: 10 + rng() * 14,
      ry: 24 + rng() * 34,
    });
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let warp = 0;
      let knotDark = 0;
      for (const knot of knots) {
        const dx = (x - knot.x) / knot.rx;
        const dy = (y - knot.y) / knot.ry;
        const dist = Math.hypot(dx, dy);
        if (dist < 2.8) {
          warp += (1 - dist / 2.8) * Math.sin(dist * 3.0) * 1.4;
        }
        if (dist < 1.1) {
          knotDark = Math.max(knotDark, (1 - dist / 1.1) * 0.55);
        }
      }

      const grain = fbm2D(x * 0.085 + warp, y * 0.009, 5, seed);
      const rings = Math.sin((x * 0.14 + warp * 2.1 + grain * 5.2)) * 0.5 + 0.5;
      const fineFiber = valueNoise2D(x * 0.65, y * 0.045, seed + 77);
      const weatherPatch = fbm2D(x * 0.015, y * 0.015, 4, seed + 211);

      // Vertical checking cracks
      const checkNoise = valueNoise2D(x * 0.35, y * 0.008, seed + 303);
      const crack = checkNoise > 0.87 ? (checkNoise - 0.87) / 0.13 : 0;

      // Blend warm cedar and sun-bleached silvered timber
      const silver = smoothstep(clamp((weatherPatch - 0.32) * 1.6, 0, 1)) * 0.52;
      const baseR = 128 + rings * 36 + fineFiber * 16;
      const baseG = 86 + rings * 26 + fineFiber * 12;
      const baseB = 56 + rings * 18 + fineFiber * 8;

      const grayR = 112 + fineFiber * 18;
      const grayG = 104 + fineFiber * 16;
      const grayB = 92 + fineFiber * 14;

      let r = baseR * (1 - silver) + grayR * silver;
      let g = baseG * (1 - silver) + grayG * silver;
      let b = baseB * (1 - silver) + grayB * silver;

      // Subtle green moss tint along bottom edge of texture
      const mossMask = clamp((y / H - 0.72) / 0.28, 0, 1) * smoothstep(clamp(weatherPatch * 1.35 - 0.25, 0, 1));
      r = r * (1 - mossMask * 0.45) + 64 * mossMask * 0.45;
      g = g * (1 - mossMask * 0.35) + 78 * mossMask * 0.35;
      b = b * (1 - mossMask * 0.5) + 46 * mossMask * 0.5;

      const shade = (1 - knotDark) * (1 - crack * 0.65);
      const idx = y * W + x;
      const o = idx * 4;
      d[o] = clamp(Math.round(r * shade), 0, 255);
      d[o + 1] = clamp(Math.round(g * shade), 0, 255);
      d[o + 2] = clamp(Math.round(b * shade), 0, 255);
      d[o + 3] = 255;

      heightData[idx] = clamp(rings * 0.4 + fineFiber * 0.35 + 0.25 - crack * 0.6 - knotDark * 0.25, 0, 1);
      roughData[idx] = clamp(0.76 + fineFiber * 0.16 + silver * 0.08 + crack * 0.12 - (rings * 0.06), 0.55, 0.98);
    }
  }

  ctx.putImageData(img, 0, 0);

  // Subtle alpine dirt gradient & mud splatters along the bottom of timber posts
  const dirtGrad = ctx.createLinearGradient(0, H * 0.62, 0, H);
  dirtGrad.addColorStop(0, 'rgba(54,39,25,0)');
  dirtGrad.addColorStop(0.55, 'rgba(52,37,24,0.22)');
  dirtGrad.addColorStop(1, 'rgba(38,26,16,0.52)');
  ctx.fillStyle = dirtGrad;
  ctx.fillRect(0, H * 0.62, W, H * 0.38);
  paintMudSplatters(ctx, W, H, rng, 48, 1.35, heightData, roughData, null);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb', repeat: true }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 3.4, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures, true),
  };
}

/**
 * 2. Double-black trail danger signplate (512x512)
 *    Typography: "DOUBLE BLACK ◆◆ / DROP AHEAD ⚠"
 *    PBR: albedo + Sobel normalMap + roughnessMap + metalnessMap
 */
function createDangerSignTextures(THREE, canvasFactory, trackedTextures, seed = 202) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);
  const metalData = new Float32Array(W * H);

  heightData.fill(0.5);
  roughData.fill(0.32); // Reflective hazard vinyl
  metalData.fill(0.08);

  // Outer brushed aluminum border backing
  const alumGrad = ctx.createLinearGradient(0, 0, W, H);
  alumGrad.addColorStop(0, '#c6cbd0');
  alumGrad.addColorStop(0.5, '#a8b0b8');
  alumGrad.addColorStop(1, '#cfd4d9');
  ctx.fillStyle = alumGrad;
  ctx.fillRect(0, 0, W, H);

  // Main yellow safety plate
  drawRoundedRect(ctx, 14, 14, W - 28, H - 28, 28);
  const yelGrad = ctx.createLinearGradient(0, 14, 0, H - 14);
  yelGrad.addColorStop(0, '#ffd400');
  yelGrad.addColorStop(0.55, '#f4be00');
  yelGrad.addColorStop(1, '#e1a800');
  ctx.fillStyle = yelGrad;
  ctx.fill();

  // Embossed black border
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#151515';
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 20);
  ctx.stroke();

  // Emboss rim in height/roughness buffers
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const edgeDist = Math.min(x, y, W - 1 - x, H - 1 - y);
      const idx = y * W + x;
      if (edgeDist < 16) {
        heightData[idx] = 0.28;
        roughData[idx] = 0.42;
        metalData[idx] = 0.88; // Exposed bare aluminum rim
      } else if (edgeDist >= 20 && edgeDist <= 38) {
        heightData[idx] = 0.72; // Raised border bead
      }
      // Subtle brushed aluminum micro-grain
      const micro = (valueNoise2D(x * 0.45, y * 0.08, seed) - 0.5) * 0.05;
      heightData[idx] = clamp(heightData[idx] + micro, 0, 1);
    }
  }

  // Top black banner for DOUBLE BLACK
  ctx.fillStyle = '#141414';
  drawRoundedRect(ctx, 42, 42, W - 84, 108, 10);
  ctx.fill();

  ctx.fillStyle = '#ffd400';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 44px "Arial Black", "Impact", sans-serif';
  ctx.fillText('DOUBLE BLACK', W / 2, 82);

  // Twin crisp diamond icons (♦♦)
  const drawDiamond = (cx, cy, size, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(cx, cy - size);
    ctx.lineTo(cx + size * 0.78, cy);
    ctx.lineTo(cx, cy + size);
    ctx.lineTo(cx - size * 0.78, cy);
    ctx.closePath();
    ctx.fill();
  };
  drawDiamond(W / 2 - 28, 126, 17, '#ffffff');
  drawDiamond(W / 2 + 28, 126, 17, '#ffffff');

  // Center hazard warning triangle
  const tx = W / 2;
  const tyTop = 166;
  const tyBot = 322;
  const halfBase = 92;

  ctx.beginPath();
  ctx.moveTo(tx, tyTop);
  ctx.lineTo(tx + halfBase, tyBot);
  ctx.lineTo(tx - halfBase, tyBot);
  ctx.closePath();
  ctx.fillStyle = '#d91f16';
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#151515';
  ctx.stroke();

  // Inner yellow warning triangle
  ctx.beginPath();
  ctx.moveTo(tx, tyTop + 26);
  ctx.lineTo(tx + halfBase - 24, tyBot - 16);
  ctx.lineTo(tx - halfBase + 24, tyBot - 16);
  ctx.closePath();
  ctx.fillStyle = '#ffd400';
  ctx.fill();

  // Exclamation mark inside warning triangle
  ctx.fillStyle = '#151515';
  ctx.beginPath();
  ctx.moveTo(tx - 10, tyTop + 62);
  ctx.lineTo(tx + 10, tyTop + 62);
  ctx.lineTo(tx + 6, tyBot - 52);
  ctx.lineTo(tx - 6, tyBot - 52);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(tx, tyBot - 34, 9.5, 0, Math.PI * 2);
  ctx.fill();

  // Bottom bold headline: "DROP AHEAD"
  ctx.fillStyle = '#111111';
  ctx.font = '900 58px "Arial Black", "Impact", sans-serif';
  ctx.fillText('DROP AHEAD', W / 2, 378);

  // Caution diagonal stripe bar at bottom
  ctx.save();
  drawRoundedRect(ctx, 44, 422, W - 88, 42, 6);
  ctx.clip();
  ctx.fillStyle = '#161616';
  ctx.fillRect(44, 422, W - 88, 42);
  ctx.fillStyle = '#d91f16';
  for (let sx = 0; sx < W + 60; sx += 44) {
    ctx.beginPath();
    ctx.moveTo(sx, 464);
    ctx.lineTo(sx + 22, 464);
    ctx.lineTo(sx + 48, 422);
    ctx.lineTo(sx + 26, 422);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Corner mounting bolt dimples
  const holes = [
    [54, 54],
    [W - 54, 54],
    [54, H - 54],
    [W - 54, H - 54],
  ];
  for (const [hx, hy] of holes) {
    ctx.fillStyle = 'rgba(20,20,20,0.6)';
    ctx.beginPath();
    ctx.arc(hx, hy, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(195,200,205,0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Realistic edge scuffs & diagonal branch scratches exposing bare aluminum
  for (let s = 0; s < 34; s++) {
    const x1 = rng() * W;
    const y1 = rng() * H;
    const len = 18 + rng() * 90;
    const ang = (rng() - 0.5) * 1.4;
    const x2 = x1 + Math.cos(ang) * len;
    const y2 = y1 + Math.sin(ang) * len;

    ctx.strokeStyle = s % 3 === 0 ? 'rgba(220,226,232,0.78)' : 'rgba(165,172,178,0.52)';
    ctx.lineWidth = 0.9 + rng() * 2.1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Scratch groove in PBR maps
    const steps = Math.ceil(len);
    for (let st = 0; st <= steps; st++) {
      const t = st / steps;
      const px = Math.round(x1 + (x2 - x1) * t);
      const py = Math.round(y1 + (y2 - y1) * t);
      if (px >= 0 && px < W && py >= 0 && py < H) {
        const idx = py * W + px;
        heightData[idx] = clamp(heightData[idx] - 0.24, 0, 1);
        roughData[idx] = 0.24;
        metalData[idx] = 0.92;
      }
    }
  }

  // Mud splashes heavier at bottom
  paintMudSplatters(ctx, W, H, rng, 65, 0.85, heightData, roughData, metalData);

  // Subtle top grime streak
  const grime = ctx.createLinearGradient(0, 0, 0, H);
  grime.addColorStop(0, 'rgba(30,26,20,0.20)');
  grime.addColorStop(0.25, 'rgba(0,0,0,0.0)');
  grime.addColorStop(0.75, 'rgba(54,40,26,0.08)');
  grime.addColorStop(1, 'rgba(48,34,20,0.34)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 0, W, H);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb' }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 2.6, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures),
    metalnessMap: buildGrayscaleTexture(THREE, metalData, W, H, canvasFactory, trackedTextures),
  };
}

/**
 * Lower wooden directional arrow slat ("PRO LINE →")
 */
function createProLineSlatTexture(THREE, canvasFactory, trackedTextures, seed = 303) {
  const W = 512;
  const H = 128;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  // Dark stained cedar background
  ctx.fillStyle = '#3c2e22';
  ctx.fillRect(0, 0, W, H);

  // Wood grain streaks
  for (let i = 0; i < 65; i++) {
    const y = rng() * H;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(92,68,48,0.35)' : 'rgba(28,20,14,0.32)';
    ctx.lineWidth = 1 + rng() * 2.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(W * 0.33, y + (rng() - 0.5) * 6, W * 0.66, y + (rng() - 0.5) * 6, W, y + (rng() - 0.5) * 4);
    ctx.stroke();
  }

  // Painted border trim
  ctx.strokeStyle = '#f2f0ea';
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, W - 46, H - 20);

  // Crisp stenciled text
  ctx.fillStyle = '#f6f3ec';
  ctx.font = '900 58px "Arial Black", "Impact", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('PRO LINE', 30, H / 2 + 2);

  // Bold arrow icon
  ctx.fillStyle = '#ffd400';
  ctx.beginPath();
  ctx.moveTo(356, 52);
  ctx.lineTo(418, 52);
  ctx.lineTo(418, 30);
  ctx.lineTo(476, 64);
  ctx.lineTo(418, 98);
  ctx.lineTo(418, 76);
  ctx.lineTo(356, 76);
  ctx.closePath();
  ctx.fill();

  // Light weathering flecks
  paintMudSplatters(ctx, W, H, rng, 18, 0.45);

  return configureTexture(THREE, canvas, { colorSpace: 'srgb' }, trackedTextures);
}

/**
 * 3. Hairpin chevron metal board (512x256)
 *    High-contrast red/orange background with bold white ">>>" chevrons,
 *    edge rust, branch scratches, mud splatters, Sobel normal/roughness/metalness.
 */
function createHairpinChevronTextures(THREE, canvasFactory, trackedTextures, seed = 404) {
  const W = 512;
  const H = 256;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);
  const metalData = new Float32Array(W * H);

  heightData.fill(0.5);
  roughData.fill(0.24); // Glossy retro-reflective base
  metalData.fill(0.16);

  // High-contrast rally crimson/amber-black base so white chevrons pop at 55m in day/dawn/dusk
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#ff3a14');
  bg.addColorStop(0.5, '#d81b10');
  bg.addColorStop(1, '#9e100a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Dark charcoal top & bottom framing bands for silhouette contrast against bright sky/snow or dusk forest
  ctx.fillStyle = '#121316';
  ctx.fillRect(0, 0, W, 22);
  ctx.fillRect(0, H - 22, W, 22);

  // Subtle dark outer halo behind chevrons to sharpen edge separation
  const chevronOffsets = [22, 178, 334];
  const thick = 94;
  const tipDepth = 100;
  for (const ox of chevronOffsets) {
    ctx.beginPath();
    ctx.moveTo(ox, 20);
    ctx.lineTo(ox + thick, 20);
    ctx.lineTo(ox + thick + tipDepth, H / 2);
    ctx.lineTo(ox + thick, H - 20);
    ctx.lineTo(ox, H - 20);
    ctx.lineTo(ox + tipDepth, H / 2);
    ctx.closePath();
    ctx.lineWidth = 14;
    ctx.lineJoin = 'miter';
    ctx.strokeStyle = '#111214';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }

  // Subtle retro-reflective honeycomb micro-pattern
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const cell = ((x % 8) < 2 || (y % 8) < 2) ? -0.025 : 0.025;
      heightData[idx] = clamp(heightData[idx] + cell, 0, 1);
      const edge = Math.min(x, y, W - 1 - x, H - 1 - y);
      if (edge < 8) {
        heightData[idx] = 0.25;
        roughData[idx] = 0.68;
        metalData[idx] = 0.62;
      }
    }
  }

  // Dark rolled border & wear
  ctx.strokeStyle = '#141518';
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // Subtle edge rust patches (kept to outer rim so central chevrons remain razor sharp)
  for (let r = 0; r < 16; r++) {
    const onTop = rng() < 0.35;
    const rx = onTop ? rng() * W : (rng() < 0.5 ? rng() * 16 : W - rng() * 16);
    const ry = onTop ? rng() * 14 : rng() * H;
    const rad = 6 + rng() * 14;
    const rustGrad = ctx.createRadialGradient(rx, ry, 1, rx, ry, rad);
    rustGrad.addColorStop(0, 'rgba(98,42,16,0.72)');
    rustGrad.addColorStop(0.55, 'rgba(130,58,20,0.34)');
    rustGrad.addColorStop(1, 'rgba(130,58,20,0)');
    ctx.fillStyle = rustGrad;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.fill();

    const minX = clamp(Math.floor(rx - rad), 0, W - 1);
    const maxX = clamp(Math.ceil(rx + rad), 0, W - 1);
    const minY = clamp(Math.floor(ry - rad), 0, H - 1);
    const maxY = clamp(Math.ceil(ry + rad), 0, H - 1);
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dist = Math.hypot(px - rx, py - ry);
        if (dist < rad) {
          const f = 1 - dist / rad;
          const idx = py * W + px;
          roughData[idx] = clamp(roughData[idx] + f * 0.55, 0, 1);
          metalData[idx] = clamp(metalData[idx] * (1 - f * 0.7), 0, 1);
        }
      }
    }
  }

  // Light branch scratches
  for (let s = 0; s < 14; s++) {
    const x1 = rng() * W;
    const y1 = rng() * H;
    const len = 20 + rng() * 85;
    const ang = (rng() - 0.5) * 0.9;
    const x2 = x1 + Math.cos(ang) * len;
    const y2 = y1 + Math.sin(ang) * len;
    ctx.strokeStyle = 'rgba(206,212,218,0.42)';
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    const steps = Math.ceil(len);
    for (let st = 0; st <= steps; st++) {
      const t = st / steps;
      const px = Math.round(x1 + (x2 - x1) * t);
      const py = Math.round(y1 + (y2 - y1) * t);
      if (px >= 0 && px < W && py >= 0 && py < H) {
        const idx = py * W + px;
        heightData[idx] = clamp(heightData[idx] - 0.18, 0, 1);
        metalData[idx] = 0.85;
        roughData[idx] = 0.28;
      }
    }
  }

  // Light bottom-rim trail mud splatters (keep chevrons legible from 55m)
  paintMudSplatters(ctx, W, H, rng, 20, 1.4, heightData, roughData, metalData);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb', anisotropy: 8 }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 2.2, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures),
    metalnessMap: buildGrayscaleTexture(THREE, metalData, W, H, canvasFactory, trackedTextures),
  };
}

/**
 * Weathered trailhead map plaque (512x384)
 */
function createTrailMapPlaqueTexture(THREE, canvasFactory, trackedTextures, seed = 505) {
  const W = 512;
  const H = 384;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  // Aged parchment/khaki aluminum base
  ctx.fillStyle = '#ddd6c2';
  ctx.fillRect(0, 0, W, H);

  // Subtle topographic contour rings
  ctx.strokeStyle = 'rgba(130,118,92,0.42)';
  ctx.lineWidth = 1.6;
  for (let i = 1; i <= 7; i++) {
    ctx.beginPath();
    ctx.ellipse(210, 215, i * 32, i * 19, -0.25, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Dark forest header
  ctx.fillStyle = '#1e3528';
  ctx.fillRect(0, 0, W, 68);
  ctx.fillStyle = '#f2f0e6';
  ctx.font = 'bold 28px "Arial", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('SECTOR 4 — TRAIL MAP', 24, 34);
  ctx.fillStyle = '#ffd400';
  ctx.font = 'bold 16px "Arial", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('ELEV 1,420m', W - 24, 34);

  // Color-coded trail paths
  const drawTrail = (color, pts, width = 5) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  };

  drawTrail('#2c9448', [[65, 118], [130, 140], [185, 178], [260, 200], [340, 265], [385, 310]]);
  drawTrail('#2170bd', [[65, 118], [105, 172], [175, 224], [250, 250], [340, 310]]);
  drawTrail('#141414', [[65, 118], [125, 198], [165, 258], [240, 298], [320, 336]], 6);
  drawTrail('#c92118', [[125, 198], [190, 212], [238, 272], [285, 326]], 4);

  // "YOU ARE HERE" red dot
  ctx.fillStyle = '#d91f16';
  ctx.beginPath();
  ctx.arc(65, 118, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Legend panel
  ctx.fillStyle = 'rgba(24,26,24,0.88)';
  drawRoundedRect(ctx, 348, 88, 142, 134, 8);
  ctx.fill();
  const items = [
    ['#2c9448', 'EASY'],
    ['#2170bd', 'BLUE FLOW'],
    ['#ffffff', 'PRO BLACK'],
    ['#f04328', 'DOUBLE BLK'],
  ];
  items.forEach(([col, label], i) => {
    const ly = 114 + i * 28;
    ctx.fillStyle = col;
    ctx.fillRect(364, ly - 5, 18, 10);
    ctx.fillStyle = '#f2f2ee';
    ctx.font = 'bold 13px "Arial", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, 392, ly);
  });

  // Outer frame border & light weathering
  ctx.strokeStyle = '#2d2820';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, W - 8, H - 8);
  paintMudSplatters(ctx, W, H, rng, 18, 0.55);

  return configureTexture(THREE, canvas, { colorSpace: 'srgb' }, trackedTextures);
}

/**
 * 4A. Checkered marshal flag cloth (512x256) with woven fabric bump/normal
 */
function createMarshalFlagTextures(THREE, canvasFactory, trackedTextures, seed = 606) {
  const W = 512;
  const H = 256;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);

  const cols = 8;
  const rows = 4;
  const cw = W / cols;
  const ch = H / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f6c800' : '#15171a';
      ctx.fillRect(c * cw, r * ch, cw, ch);
    }
  }

  // Sewn black hoist sleeve stripe on left edge
  ctx.fillStyle = '#111214';
  ctx.fillRect(0, 0, 20, H);

  // Subtle stitched hem lines
  ctx.strokeStyle = 'rgba(255,255,255,0.20)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 5]);
  ctx.strokeRect(24, 6, W - 30, H - 12);
  ctx.setLineDash([]);

  // Ripstop woven nylon heightfield & roughness
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const warp = Math.sin(x * 1.15) * 0.5 + 0.5;
      const weft = Math.sin(y * 1.15) * 0.5 + 0.5;
      const rip = ((x % 16) === 0 || (y % 16) === 0) ? 0.14 : 0;
      const idx = y * W + x;
      heightData[idx] = clamp(0.35 + (warp * 0.25 + weft * 0.25) + rip, 0, 1);
      roughData[idx] = clamp(0.76 + (warp * 0.08 - weft * 0.04), 0.62, 0.92);
    }
  }

  // Subtle trail dust near bottom trailing corner
  const dust = ctx.createRadialGradient(W * 0.92, H * 0.88, 10, W * 0.92, H * 0.88, 175);
  dust.addColorStop(0, 'rgba(98,74,50,0.42)');
  dust.addColorStop(1, 'rgba(98,74,50,0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, W, H);
  paintMudSplatters(ctx, W, H, rng, 14, 0.65);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb' }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 1.8, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures),
  };
}

/**
 * 4B. Rugged orange/black Pelican trailside tool & first-aid crate texture (512x512)
 */
function createPelicanCrateTextures(THREE, canvasFactory, trackedTextures, seed = 707) {
  const W = 512;
  const H = 512;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);

  // High-vis rescue orange molded polymer base
  ctx.fillStyle = '#e65a0b';
  ctx.fillRect(0, 0, W, H);

  // Fine stippled polymer texture
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const stipple = valueNoise2D(x * 0.55, y * 0.55, seed);
      const idx = y * W + x;
      heightData[idx] = 0.48 + stipple * 0.14;
      roughData[idx] = 0.58 + stipple * 0.18;
    }
  }

  // Molded structural rib shading
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let i = 0; i < 4; i++) {
    const rx = 68 + i * 102;
    drawRoundedRect(ctx, rx, 24, 62, H - 48, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,190,130,0.28)';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  // Recessed black badge plate + First Aid Cross
  ctx.fillStyle = '#181a1d';
  drawRoundedRect(ctx, 136, 178, 240, 156, 14);
  ctx.fill();
  ctx.strokeStyle = '#33363b';
  ctx.lineWidth = 4;
  ctx.stroke();

  // White cross
  ctx.fillStyle = '#f6f6f2';
  ctx.fillRect(240, 200, 32, 80);
  ctx.fillRect(216, 224, 80, 32);

  // Label
  ctx.fillStyle = '#f4f4ee';
  ctx.font = 'bold 20px "Arial", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FIRST AID / TOOLS', W / 2, 306);

  // Scuffs & trail mud
  paintMudSplatters(ctx, W, H, rng, 34, 0.5, heightData, roughData, null);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb' }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 1.9, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures),
  };
}

/**
 * 5. World Cup DH Split-Fork Sign Texture (1024x409, anisotropy = 8)
 *    side = 'left'  -> Left:  ◄ A-LINE (ПРО) | Right: B-LINE ► (ОБЪЕЗД)
 *    side = 'right' -> Left:  ◄ B-LINE (ОБЪЕЗД) | Right: A-LINE ► (ПРО)
 */
function createSplitForkSignTexture(THREE, side, canvasFactory, trackedTextures, seed = 808) {
  const W = 1024;
  const H = 409;
  const rng = createRng(seed + (side === 'left' ? 1 : 2));
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  // Weathered dark charcoal outer aluminum rim
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, W, H);

  const aOnLeft = side === 'left';
  const leftRect = { x: 16, y: 16, w: W / 2 - 22, h: H - 32 };
  const rightRect = { x: W / 2 + 6, y: 16, w: W / 2 - 22, h: H - 32 };

  const drawArrowTri = (cx, cy, dir, size, fill, stroke) => {
    ctx.beginPath();
    if (dir < 0) {
      ctx.moveTo(cx - size, cy);
      ctx.lineTo(cx + size * 0.65, cy - size * 0.85);
      ctx.lineTo(cx + size * 0.65, cy + size * 0.85);
    } else {
      ctx.moveTo(cx + size, cy);
      ctx.lineTo(cx - size * 0.65, cy - size * 0.85);
      ctx.lineTo(cx - size * 0.65, cy + size * 0.85);
    }
    ctx.closePath();
    if (stroke) {
      ctx.lineWidth = 8;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
    ctx.fillStyle = fill;
    ctx.fill();
  };

  const paintHalf = (rect, isALine, dir) => {
    ctx.save();
    drawRoundedRect(ctx, rect.x, rect.y, rect.w, rect.h, 14);
    ctx.clip();

    if (isALine) {
      // Bold rose / amber-black pro racing panel
      const g = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      g.addColorStop(0, '#1a1518');
      g.addColorStop(0.55, '#121013');
      g.addColorStop(1, '#26141a');
      ctx.fillStyle = g;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

      // Top & bottom rose/amber warning stripe bands
      ctx.fillStyle = '#e11d48';
      ctx.fillRect(rect.x, rect.y, rect.w, 30);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(rect.x, rect.y + rect.h - 26, rect.w, 26);

      // Subtle diagonal chevron accent behind arrow
      ctx.fillStyle = 'rgba(225, 29, 72, 0.22)';
      const sx = dir < 0 ? rect.x + 12 : rect.x + rect.w - 110;
      ctx.fillRect(sx, rect.y + 30, 98, rect.h - 56);
    } else {
      // Crisp white / emerald-slate bypass panel
      const g = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      g.addColorStop(0, '#1d2d2a');
      g.addColorStop(0.6, '#172422');
      g.addColorStop(1, '#101a18');
      ctx.fillStyle = g;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

      // Top & bottom emerald stripe bands
      ctx.fillStyle = '#10b981';
      ctx.fillRect(rect.x, rect.y, rect.w, 30);
      ctx.fillStyle = '#d1fae5';
      ctx.fillRect(rect.x, rect.y + rect.h - 22, rect.w, 22);
    }

    // Crisp inner border
    ctx.strokeStyle = isALine ? '#f59e0b' : '#e2e8f0';
    ctx.lineWidth = 6;
    drawRoundedRect(ctx, rect.x + 10, rect.y + 38, rect.w - 20, rect.h - 72, 8);
    ctx.stroke();

    // Directional vector arrow (zero missing-glyph risk)
    const arrowY = rect.y + rect.h * 0.44;
    const arrowX = dir < 0 ? rect.x + 76 : rect.x + rect.w - 76;
    drawArrowTri(
      arrowX,
      arrowY,
      dir,
      44,
      isALine ? '#fb7185' : '#ffffff',
      '#111214'
    );

    // Main label shifted away from arrow
    const textCenterX = dir < 0 ? rect.x + rect.w * 0.60 : rect.x + rect.w * 0.40;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '900 72px "Arial Black", "Helvetica Neue", "DejaVu Sans", sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0f1012';
    const mainLabel = isALine ? 'A-LINE' : 'B-LINE';
    ctx.strokeText(mainLabel, textCenterX, rect.y + rect.h * 0.39);
    ctx.fillStyle = isALine ? '#fbbf24' : '#f8fafc';
    ctx.fillText(mainLabel, textCenterX, rect.y + rect.h * 0.39);

    // Sub-label in Cyrillic
    ctx.font = '900 44px "Arial Black", "Helvetica Neue", "DejaVu Sans", sans-serif';
    const subLabel = isALine ? 'ПРО' : 'ОБЪЕЗД';
    ctx.strokeText(subLabel, textCenterX, rect.y + rect.h * 0.66);
    ctx.fillStyle = isALine ? '#fda4af' : '#6ee7b7';
    ctx.fillText(subLabel, textCenterX, rect.y + rect.h * 0.66);

    ctx.restore();
  };

  paintHalf(leftRect, aOnLeft, -1);
  paintHalf(rightRect, !aOnLeft, 1);

  // Center brushed vertical divider bar
  ctx.fillStyle = '#0e1014';
  ctx.fillRect(W / 2 - 8, 0, 16, H);
  ctx.fillStyle = '#d1d5db';
  ctx.fillRect(W / 2 - 3, 18, 6, H - 36);

  // Subtle bottom-edge alpine dirt & mud splatters (keep lettering razor crisp)
  const botDirt = ctx.createLinearGradient(0, H * 0.72, 0, H);
  botDirt.addColorStop(0, 'rgba(46,34,22,0)');
  botDirt.addColorStop(0.6, 'rgba(48,34,22,0.14)');
  botDirt.addColorStop(1, 'rgba(38,26,16,0.38)');
  ctx.fillStyle = botDirt;
  ctx.fillRect(0, H * 0.72, W, H * 0.28);
  paintMudSplatters(ctx, W, H, rng, 28, 1.55);

  return configureTexture(THREE, canvas, { colorSpace: 'srgb', anisotropy: 8 }, trackedTextures);
}

/**
 * 6. High-Contrast Alpine Feature Warning Board Texture (640x480, anisotropy = 8)
 *    kind: 'drop' | 'gap' | 'rocks' | 'wall' | 'bridge'
 */
function createFeatureSignTexture(THREE, kind, canvasFactory, trackedTextures, seed = 909) {
  const W = 640;
  const H = 480;
  const kindConfigs = {
    drop:   { title: 'DROP',   sub: 'ДРОП',     accent: '#e11d48', bar: '#f59e0b', seedOff: 1 },
    gap:    { title: 'GAP',    sub: 'ТРАМПЛИН', accent: '#f59e0b', bar: '#e11d48', seedOff: 2 },
    rocks:  { title: 'ROCKS',  sub: 'КАМНИ',    accent: '#f59e0b', bar: '#d97706', seedOff: 3 },
    wall:   { title: 'WALL',   sub: 'ВОЛЛРАЙД', accent: '#e11d48', bar: '#fbbf24', seedOff: 4 },
    bridge: { title: 'BRIDGE', sub: 'МОСТ',     accent: '#f59e0b', bar: '#e11d48', seedOff: 5 },
  };
  const cfg = kindConfigs[kind] || kindConfigs.drop;
  const rng = createRng(seed + cfg.seedOff);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  // Dark slate-black matte plate
  ctx.fillStyle = '#141518';
  ctx.fillRect(0, 0, W, H);

  // Bold amber/rose safety hazard top & bottom stripes
  const drawHazardBar = (y, h, colA, colB) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(14, y, W - 28, h);
    ctx.clip();
    ctx.fillStyle = colA;
    ctx.fillRect(14, y, W - 28, h);
    ctx.fillStyle = colB;
    for (let sx = -h; sx < W + h * 2; sx += 56) {
      ctx.beginPath();
      ctx.moveTo(sx, y + h);
      ctx.lineTo(sx + 28, y + h);
      ctx.lineTo(sx + 56, y);
      ctx.lineTo(sx + 28, y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };

  drawHazardBar(14, 34, '#141518', cfg.bar);
  drawHazardBar(H - 48, 34, '#141518', cfg.accent);

  // Inner high-contrast amber-yellow warning panel
  drawRoundedRect(ctx, 22, 62, W - 44, H - 124, 14);
  const plateGrad = ctx.createLinearGradient(0, 62, 0, H - 62);
  plateGrad.addColorStop(0, '#fbbf24');
  plateGrad.addColorStop(1, '#d97706');
  ctx.fillStyle = plateGrad;
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#111214';
  ctx.stroke();

  // Dark badge area for crisp vector icon on the right / upper-center
  ctx.fillStyle = '#141518';
  drawRoundedRect(ctx, 48, 86, W - 96, 178, 12);
  ctx.fill();

  const cx = W / 2;
  const cy = 175;
  ctx.fillStyle = cfg.accent;
  ctx.strokeStyle = '#ffffff';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (kind === 'drop') {
    // Stepped ledge + bold downward arrow
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(cx - 190, cy - 34, 140, 22);
    ctx.fillRect(cx - 72, cy - 34, 22, 92);
    ctx.fillRect(cx - 72, cy + 40, 262, 22);
    // Bold downward arrow triangle
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.moveTo(cx + 62, cy + 28);
    ctx.lineTo(cx + 122, cy - 48);
    ctx.lineTo(cx + 2, cy - 48);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#111214';
    ctx.stroke();
  } else if (kind === 'gap') {
    // Two kickers + upward jump arc triangle
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(cx - 195, cy + 54);
    ctx.lineTo(cx - 65, cy + 54);
    ctx.lineTo(cx - 65, cy - 22);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + 65, cy - 22);
    ctx.lineTo(cx + 195, cy + 54);
    ctx.lineTo(cx + 65, cy + 54);
    ctx.closePath();
    ctx.fill();
    // Upward chevron
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 66);
    ctx.lineTo(cx + 50, cy + 8);
    ctx.lineTo(cx - 50, cy + 8);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'rocks') {
    // Rugged rock silhouette + bold exclamation mark
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(cx - 185, cy + 58);
    ctx.lineTo(cx - 140, cy - 10);
    ctx.lineTo(cx - 86, cy + 12);
    ctx.lineTo(cx - 32, cy - 48);
    ctx.lineTo(cx + 38, cy + 58);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + 22, cy + 58);
    ctx.lineTo(cx + 76, cy - 18);
    ctx.lineTo(cx + 148, cy + 58);
    ctx.closePath();
    ctx.fill();
    // Exclamation mark in rose badge
    ctx.fillStyle = '#e11d48';
    drawRoundedRect(ctx, cx + 128, cy - 62, 68, 120, 12);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx + 152, cy - 48, 20, 62);
    ctx.beginPath();
    ctx.arc(cx + 162, cy + 36, 11, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'wall') {
    // Banked wall profile + curved turn arrow (↱)
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(cx - 165, cy + 58);
    ctx.lineTo(cx - 95, cy + 58);
    ctx.quadraticCurveTo(cx - 125, cy - 30, cx - 25, cy - 58);
    ctx.lineTo(cx - 72, cy - 58);
    ctx.quadraticCurveTo(cx - 165, cy - 28, cx - 165, cy + 58);
    ctx.closePath();
    ctx.fill();
    // Bold right-turn upward arrow (↱)
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(cx + 12, cy + 54);
    ctx.lineTo(cx + 12, cy - 28);
    ctx.lineTo(cx + 112, cy - 28);
    ctx.stroke();
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.moveTo(cx + 164, cy - 28);
    ctx.lineTo(cx + 98, cy - 66);
    ctx.lineTo(cx + 98, cy + 10);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'bridge') {
    // North-shore timber bridge deck & twin guard rails
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(cx - 190, cy + 6, 380, 20);
    ctx.fillRect(cx - 175, cy - 38, 350, 12);
    for (const px of [-150, -50, 50, 150]) {
      ctx.fillRect(cx + px - 8, cy - 38, 16, 48);
    }
    // Lower truss piers
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(cx - 135, cy + 26, 20, 40);
    ctx.fillRect(cx + 115, cy + 26, 20, 40);
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(cx - 125, cy + 58);
    ctx.quadraticCurveTo(cx, cy + 16, cx + 125, cy + 58);
    ctx.stroke();
  }

  // Bold English title
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 84px "Arial Black", "Helvetica Neue", "DejaVu Sans", sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#fbbf24';
  ctx.fillStyle = '#111214';
  ctx.fillText(cfg.title, cx, 326);

  // Crisp Cyrillic subtitle band
  ctx.fillStyle = '#141518';
  drawRoundedRect(ctx, 110, 368, W - 220, 42, 8);
  ctx.fill();
  ctx.font = '900 30px "Arial Black", "Helvetica Neue", "DejaVu Sans", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(cfg.sub, cx, 390);

  // Subtle bottom-edge alpine dirt & mud splatters
  const featDirt = ctx.createLinearGradient(0, H * 0.72, 0, H);
  featDirt.addColorStop(0, 'rgba(46,34,22,0)');
  featDirt.addColorStop(0.58, 'rgba(48,34,22,0.16)');
  featDirt.addColorStop(1, 'rgba(38,26,16,0.40)');
  ctx.fillStyle = featDirt;
  ctx.fillRect(0, H * 0.72, W, H * 0.28);
  paintMudSplatters(ctx, W, H, rng, 26, 1.55);

  return configureTexture(THREE, canvas, { colorSpace: 'srgb', anisotropy: 8 }, trackedTextures);
}

/**
 * 7. Landing Zone Marker Downward Chevron Texture (256x512, anisotropy = 8)
 *    Bold rose/white downward chevron stripes for high-contrast mid-air spotting.
 */
function createLandingZoneChevronTexture(THREE, canvasFactory, trackedTextures, seed = 1010) {
  const W = 256;
  const H = 512;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  // Deep charcoal-slate composite base
  ctx.fillStyle = '#181a20';
  ctx.fillRect(0, 0, W, H);

  // Bold rose/white downward chevron stripes
  const step = 110;
  const thick = 54;
  for (let i = -1; i < 6; i++) {
    const y0 = i * step + 10;
    const isRose = i % 2 === 0;
    ctx.fillStyle = isRose ? '#e11d48' : '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.lineTo(W / 2, y0 + 82);
    ctx.lineTo(W, y0);
    ctx.lineTo(W, y0 + thick);
    ctx.lineTo(W / 2, y0 + thick + 82);
    ctx.lineTo(0, y0 + thick);
    ctx.closePath();
    ctx.fill();
  }

  // Dark vertical framing rails left/right for silhouette crispness
  ctx.fillStyle = '#111216';
  ctx.fillRect(0, 0, 14, H);
  ctx.fillRect(W - 14, 0, 14, H);

  // Ground-contact alpine dirt gradient & trail mud splatters
  const lzDirt = ctx.createLinearGradient(0, H * 0.62, 0, H);
  lzDirt.addColorStop(0, 'rgba(46,34,22,0)');
  lzDirt.addColorStop(0.55, 'rgba(48,34,22,0.22)');
  lzDirt.addColorStop(1, 'rgba(34,24,15,0.56)');
  ctx.fillStyle = lzDirt;
  ctx.fillRect(0, H * 0.62, W, H * 0.38);
  paintMudSplatters(ctx, W, H, rng, 34, 1.5);

  return configureTexture(THREE, canvas, { colorSpace: 'srgb', anisotropy: 8 }, trackedTextures);
}

/**
 * 8. Weathered galvanized-steel hardware & bracket texture (256x256)
 *    Spangled zinc crystal grain, subtle rust oxidation streaks, light scratches & mud flecks.
 */
function createGalvanizedSteelTextures(THREE, canvasFactory, trackedTextures, seed = 1111) {
  const W = 256;
  const H = 256;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);
  const metalData = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Spangled zinc crystallization pattern
      const spangle = valueNoise2D(x * 0.14, y * 0.14, seed);
      const cell = valueNoise2D(x * 0.42, y * 0.42, seed + 17);
      const streak = fbm2D(x * 0.08, y * 0.015, 3, seed + 53);
      const oxidation = smoothstep(clamp((fbm2D(x * 0.03, y * 0.03, 4, seed + 91) - 0.52) * 2.2, 0, 1));

      const base = 132 + spangle * 28 + (cell - 0.5) * 20 - (1 - streak) * 14;
      let r = base * (1 - oxidation * 0.45) + 108 * oxidation * 0.45;
      let g = (base + 3) * (1 - oxidation * 0.55) + 64 * oxidation * 0.55;
      let b = (base + 7) * (1 - oxidation * 0.65) + 38 * oxidation * 0.65;

      const idx = y * W + x;
      const o = idx * 4;
      d[o] = clamp(Math.round(r), 0, 255);
      d[o + 1] = clamp(Math.round(g), 0, 255);
      d[o + 2] = clamp(Math.round(b), 0, 255);
      d[o + 3] = 255;

      heightData[idx] = clamp(0.45 + spangle * 0.16 + (cell - 0.5) * 0.12 - oxidation * 0.08, 0, 1);
      roughData[idx] = clamp(0.42 + spangle * 0.14 + oxidation * 0.42, 0.28, 0.94);
      metalData[idx] = clamp(0.84 - oxidation * 0.58, 0.15, 0.95);
    }
  }
  ctx.putImageData(img, 0, 0);

  // Subtle vertical rust-stain drips around fastener zones
  for (let i = 0; i < 8; i++) {
    const rx = rng() * W;
    const ry = rng() * H * 0.6;
    const len = 18 + rng() * 52;
    const g = ctx.createLinearGradient(rx, ry, rx, ry + len);
    g.addColorStop(0, 'rgba(98,52,26,0.42)');
    g.addColorStop(1, 'rgba(98,52,26,0)');
    ctx.fillStyle = g;
    ctx.fillRect(rx - 2, ry, 4 + rng() * 4, len);
  }

  // Light trail-mud flecks
  paintMudSplatters(ctx, W, H, rng, 18, 0.9, heightData, roughData, metalData);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb', repeat: true }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 1.8, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures, true),
    metalnessMap: buildGrayscaleTexture(THREE, metalData, W, H, canvasFactory, trackedTextures, true),
  };
}

/**
 * 9. DH Impact Safety Pad matte vinyl tarpaulin texture (512x512)
 *    Muted rescue red-oxide / burnt-clay matte PVC vinyl (zero flat neon),
 *    ripstop fabric weave normal, stitched seams, closure flap, and bottom mud weathering.
 */
function createSafetyPadVinylTextures(THREE, canvasFactory, trackedTextures, seed = 1212, variant = 'oxide') {
  const W = 512;
  const H = 512;
  const rng = createRng(seed);
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');

  const heightData = new Float32Array(W * H);
  const roughData = new Float32Array(W * H);

  // Muted, grounded World Cup DH safety pad palette (no flat neon!)
  const palettes = {
    oxide: { base: '#8e2d24', dark: '#5e1c16', band: '#d8d0c0', stripe: '#222426' },
    amber: { base: '#a65024', dark: '#6d3214', band: '#dbd4c6', stripe: '#1e2022' },
    slate: { base: '#2c353d', dark: '#1c2228', band: '#c87228', stripe: '#e0d9cb' },
  };
  const pal = palettes[variant] || palettes.oxide;

  // Base matte vinyl tarpaulin fill with subtle vertical shading
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, pal.dark);
  bg.addColorStop(0.12, pal.base);
  bg.addColorStop(0.84, pal.base);
  bg.addColorStop(1, pal.dark);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Horizontal subtle caution band (muted off-white & charcoal — not neon)
  ctx.fillStyle = pal.stripe;
  ctx.fillRect(0, Math.round(H * 0.22), W, 42);
  ctx.fillStyle = pal.band;
  ctx.fillRect(0, Math.round(H * 0.22) + 8, W, 26);

  // Subtle diagonal hash bars inside the muted caution band
  ctx.fillStyle = pal.stripe;
  for (let sx = -40; sx < W + 40; sx += 52) {
    ctx.beginPath();
    ctx.moveTo(sx, Math.round(H * 0.22) + 34);
    ctx.lineTo(sx + 20, Math.round(H * 0.22) + 34);
    ctx.lineTo(sx + 34, Math.round(H * 0.22) + 8);
    ctx.lineTo(sx + 14, Math.round(H * 0.22) + 8);
    ctx.closePath();
    ctx.fill();
  }

  // Lower reinforced black vinyl scuff skirt
  ctx.fillStyle = '#232426';
  ctx.fillRect(0, Math.round(H * 0.84), W, Math.round(H * 0.16));

  // Fine woven ripstop PVC tarpaulin grain into height/roughness buffers
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const warp = Math.sin(x * 0.92) * 0.5 + 0.5;
      const weft = Math.sin(y * 0.92) * 0.5 + 0.5;
      const rip = ((x % 14) === 0 || (y % 14) === 0) ? 0.12 : 0;
      const grain = (valueNoise2D(x * 0.25, y * 0.25, seed + 31) - 0.5) * 0.08;
      const idx = y * W + x;
      heightData[idx] = clamp(0.42 + (warp * 0.16 + weft * 0.16) + rip + grain, 0, 1);
      // Realistic matte coated vinyl roughness (~0.66 - 0.86)
      roughData[idx] = clamp(0.72 + (warp * 0.06 - weft * 0.04) + grain * 0.5, 0.62, 0.92);
    }
  }

  // Subtle fabric crease shadows near strap cinch zones (18%, 50%, 82%)
  for (const sy of [0.18, 0.50, 0.82]) {
    const cy = sy * H;
    const cg = ctx.createLinearGradient(0, cy - 22, 0, cy + 22);
    cg.addColorStop(0, 'rgba(0,0,0,0)');
    cg.addColorStop(0.5, 'rgba(0,0,0,0.28)');
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg;
    ctx.fillRect(0, cy - 22, W, 44);
  }

  // Double-stitched vertical closure seam + horizontal top/bottom hem stitching
  const drawStitchedLine = (x1, y1, x2, y2, col = 'rgba(225,216,198,0.68)') => {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };

  // Vertical overlap flap shadow & double stitch
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(W * 0.5 - 12, 0, 24, H);
  drawStitchedLine(W * 0.5 - 8, 10, W * 0.5 - 8, H - 10);
  drawStitchedLine(W * 0.5 + 8, 10, W * 0.5 + 8, H - 10);

  // Horizontal quilted seam lines and hem piping
  drawStitchedLine(0, 14, W, 14);
  drawStitchedLine(0, 22, W, 22);
  drawStitchedLine(0, Math.round(H * 0.84) - 4, W, Math.round(H * 0.84) - 4);
  drawStitchedLine(0, Math.round(H * 0.84) + 5, W, Math.round(H * 0.84) + 5);
  drawStitchedLine(0, H - 14, W, H - 14);

  // Subtle scuff scrapes exposing darker backing weave
  for (let s = 0; s < 22; s++) {
    const x1 = rng() * W;
    const y1 = rng() * H;
    const len = 14 + rng() * 64;
    const ang = (rng() - 0.5) * 1.1;
    ctx.strokeStyle = s % 2 === 0 ? 'rgba(20,18,16,0.26)' : 'rgba(220,210,196,0.16)';
    ctx.lineWidth = 1.2 + rng() * 2.2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Heavy bottom alpine mud & dust weathering
  const padDirt = ctx.createLinearGradient(0, H * 0.58, 0, H);
  padDirt.addColorStop(0, 'rgba(54,39,25,0)');
  padDirt.addColorStop(0.55, 'rgba(50,36,24,0.26)');
  padDirt.addColorStop(1, 'rgba(36,24,14,0.58)');
  ctx.fillStyle = padDirt;
  ctx.fillRect(0, H * 0.58, W, H * 0.42);
  paintMudSplatters(ctx, W, H, rng, 46, 1.3, heightData, roughData, null);

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb', repeat: true }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 2.2, canvasFactory, trackedTextures),
    roughnessMap: buildGrayscaleTexture(THREE, roughData, W, H, canvasFactory, trackedTextures, true),
  };
}

/**
 * 10. Heavy matte black nylon webbing cinch strap texture (256x64)
 */
function createCinchStrapTexture(THREE, canvasFactory, trackedTextures, seed = 1313) {
  const W = 256;
  const H = 64;
  const canvas = createCanvasElement(W, H, canvasFactory);
  const ctx = canvas.getContext('2d');
  const heightData = new Float32Array(W * H);

  ctx.fillStyle = '#1e2022';
  ctx.fillRect(0, 0, W, H);

  // Subtle ribbed webbing weave
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const rib = Math.sin(y * 0.85) * 0.5 + 0.5;
      const weave = Math.sin((x + (y % 4) * 2) * 0.65) * 0.5 + 0.5;
      heightData[y * W + x] = clamp(0.35 + rib * 0.35 + weave * 0.25, 0, 1);
    }
  }

  // Lightly worn charcoal edge binding
  ctx.fillStyle = '#2d3033';
  ctx.fillRect(0, 0, W, 5);
  ctx.fillRect(0, H - 5, W, 5);

  // Subtle stitched bar-tacks
  ctx.strokeStyle = 'rgba(185,178,164,0.42)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(0, 9);
  ctx.lineTo(W, 9);
  ctx.moveTo(0, H - 9);
  ctx.lineTo(W, H - 9);
  ctx.stroke();

  return {
    map: configureTexture(THREE, canvas, { colorSpace: 'srgb', repeat: true }, trackedTextures),
    normalMap: buildSobelNormalTexture(THREE, heightData, W, H, 1.8, canvasFactory, trackedTextures),
  };
}

// ---------------------------------------------------------------------------
// Geometry Helpers
// ---------------------------------------------------------------------------

function applyShadowFlags(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = !(child.userData && child.userData.noCastShadow);
      child.receiveShadow = true;
    }
  });
}

function addHexBolt(THREE, parent, x, y, z, mat, washerMat, rotX = Math.PI / 2, trackedGeos) {
  const washerGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.004, 12);
  const headGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 0.009, 6);
  trackedGeos.push(washerGeo, headGeo);

  const washer = new THREE.Mesh(washerGeo, washerMat);
  washer.position.set(x, y, z);
  washer.rotation.x = rotX;
  washer.castShadow = false;
  washer.userData.noCastShadow = true;
  parent.add(washer);

  const head = new THREE.Mesh(headGeo, mat);
  const offset = rotX === Math.PI / 2 ? [0, 0, 0.0045] : [0, 0.0045, 0];
  head.position.set(x + offset[0], y + offset[1], z + offset[2]);
  head.rotation.x = rotX;
  head.castShadow = false;
  head.userData.noCastShadow = true;
  parent.add(head);
}

/**
 * Creates a sloped rain-cap timber post extending from bottomY (-0.30) to topY.
 */
function createSlopedPost(THREE, width, depth, bottomY, topY, slopeDrop, material, trackedGeos) {
  const h = topY - bottomY;
  const geo = new THREE.BoxGeometry(width, h, depth, 1, 2, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    // Slope top vertices downward toward +Z (shed rain forward or back)
    if (py > h * 0.45 && pz > 0) {
      pos.setY(i, py - slopeDrop);
    }
  }
  geo.computeVertexNormals();
  trackedGeos.push(geo);

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = bottomY + h * 0.5;
  return mesh;
}

/**
 * Adds a weathered galvanized-steel wrap-around band clamp & flanged bracket
 * attaching a timber post to a horizontal sign rail with visible bolt heads.
 */
function addPostBracketClamp(THREE, parent, x, y, z, postW, postD, galvMat, boltMat, washerMat, trackedGeos) {
  const t = 0.006;
  const bandH = 0.044;
  // Front & back clamp plates wrapping the post
  const fbGeo = new THREE.BoxGeometry(postW + 0.018, bandH, t);
  const sideGeo = new THREE.BoxGeometry(t, bandH, postD + 0.018);
  const flangeGeo = new THREE.BoxGeometry(0.018, bandH, 0.022);
  trackedGeos.push(fbGeo, sideGeo, flangeGeo);

  const front = new THREE.Mesh(fbGeo, galvMat);
  front.position.set(x, y, z + postD * 0.5 + t * 0.5 + 0.001);
  parent.add(front);

  const back = new THREE.Mesh(fbGeo, galvMat);
  back.position.set(x, y, z - postD * 0.5 - t * 0.5 - 0.001);
  parent.add(back);

  for (const s of [-1, 1]) {
    const side = new THREE.Mesh(sideGeo, galvMat);
    side.position.set(x + s * (postW * 0.5 + t * 0.5 + 0.001), y, z);
    parent.add(side);

    // Side tensioning flange tab + clamp bolt
    const flange = new THREE.Mesh(flangeGeo, galvMat);
    flange.position.set(x + s * (postW * 0.5 + 0.014), y, z - postD * 0.5 + 0.004);
    parent.add(flange);

    addHexBolt(THREE, parent, x + s * (postW * 0.5 + 0.014), y, z - postD * 0.5 + 0.016, boltMat, washerMat, Math.PI / 2, trackedGeos);
  }
}

/**
 * Adds a galvanized-steel ground-level base collar / rot guard with corner lag bolts.
 */
function addBaseFlangeCollar(THREE, parent, x, z, postW, postD, galvMat, boltMat, washerMat, trackedGeos) {
  const collarH = 0.055;
  const collarGeo = new THREE.BoxGeometry(postW + 0.024, collarH, postD + 0.024);
  const plateGeo = new THREE.BoxGeometry(postW + 0.058, 0.010, postD + 0.058);
  trackedGeos.push(collarGeo, plateGeo);

  const plate = new THREE.Mesh(plateGeo, galvMat);
  plate.position.set(x, 0.005, z);
  parent.add(plate);

  const collar = new THREE.Mesh(collarGeo, galvMat);
  collar.position.set(x, 0.032, z);
  parent.add(collar);

  const ox = postW * 0.5 + 0.018;
  const oz = postD * 0.5 + 0.018;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addHexBolt(THREE, parent, x + sx * ox, 0.010, z + sz * oz, boltMat, washerMat, 0, trackedGeos);
    }
  }
}

/**
 * Adds a realistic DH impact safety pad / foam pole wrap with puffed profile
 * between 3 nylon cinch straps, raised closure seam flap, and buckle hardware.
 */
function addImpactSafetyPad(THREE, parent, x, yBottom, z, radius, height, padMat, strapMat, buckleMat, trackedGeos) {
  const segH = 18;
  const cylGeo = new THREE.CylinderGeometry(radius, radius * 1.03, height, 18, segH, false);
  const pos = cylGeo.attributes.position;
  // Slightly pinch radius at the 3 cinch strap heights (0.18, 0.50, 0.82) for realistic foam compression
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const v = clamp((py + height * 0.5) / height, 0, 1);
    let pinch = 0;
    for (const sy of [0.18, 0.50, 0.82]) {
      const d = Math.abs(v - sy) / 0.095;
      if (d < 1.0) pinch = Math.max(pinch, (1.0 - d * d) * 0.085);
    }
    // Slight puff between straps
    const puff = Math.sin(v * Math.PI) * 0.035;
    const scale = 1.0 + puff - pinch;
    pos.setX(i, pos.getX(i) * scale);
    pos.setZ(i, pos.getZ(i) * scale);
  }
  cylGeo.computeVertexNormals();
  trackedGeos.push(cylGeo);

  const padMesh = new THREE.Mesh(cylGeo, padMat);
  padMesh.position.set(x, yBottom + height * 0.5, z);
  padMesh.rotation.y = Math.PI; // Hide vertical closure flap toward -Z / trail backside
  parent.add(padMesh);

  // Raised vertical Velcro closure seam flap on rear side
  const flapGeo = new THREE.BoxGeometry(0.032, height * 0.96, 0.014);
  trackedGeos.push(flapGeo);
  const flap = new THREE.Mesh(flapGeo, padMat);
  flap.position.set(x, yBottom + height * 0.5, z - radius * 0.99);
  parent.add(flap);

  // 3 Heavy-duty nylon cinch straps + metal slide-buckle hardware
  const strapH = 0.030;
  const strapGeo = new THREE.CylinderGeometry(radius * 0.965, radius * 0.965, strapH, 18, 1, true);
  const buckleGeo = new THREE.BoxGeometry(0.028, strapH + 0.006, 0.012);
  trackedGeos.push(strapGeo, buckleGeo);

  for (const sy of [0.18, 0.50, 0.82]) {
    const cy = yBottom + height * sy;
    const strap = new THREE.Mesh(strapGeo, strapMat);
    strap.position.set(x, cy, z);
    parent.add(strap);

    const buckle = new THREE.Mesh(buckleGeo, buckleMat);
    buckle.position.set(x, cy, z - radius * 0.985 - 0.005);
    parent.add(buckle);
  }
}

/**
 * Applies subtle warm-earth bottom vertex-color AO darkening to all static meshes
 * inside a variant so posts, collars, shoes, and safety pads sit naturally in alpine dirt.
 * Clones any geometry shared across meshes before writing vertex colors.
 */
function applyBottomVertexAO(THREE, variant, aoHeight, minBrightness, excludeSet, trackedGeos, trackedGeoSet, mutatedGeoSet) {
  variant.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(variant.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const v = new THREE.Vector3();

  variant.traverse((child) => {
    if (!child.isMesh || (excludeSet && excludeSet.has(child))) return;
    if (!child.geometry || !child.geometry.attributes || !child.geometry.attributes.position) return;

    let geo = child.geometry;
    if (mutatedGeoSet.has(geo)) {
      geo = geo.clone();
      child.geometry = geo;
      if (!trackedGeoSet.has(geo)) {
        trackedGeoSet.add(geo);
        trackedGeos.push(geo);
      }
    }
    mutatedGeoSet.add(geo);

    relMat.multiplyMatrices(invRoot, child.matrixWorld);
    const pos = geo.attributes.position;
    const count = pos.count;
    const colors = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(relMat);
      const t = smoothstep(clamp((v.y + 0.06) / (aoHeight + 0.06), 0, 1));
      const shade = minBrightness + (1.0 - minBrightness) * t;
      // Subtle warm alpine-dirt tint near ground contact
      const r = shade;
      const g = shade * (0.96 + 0.04 * t);
      const b = shade * (0.90 + 0.10 * t);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  });
}

// ---------------------------------------------------------------------------
// Main Export
// ---------------------------------------------------------------------------

export function createTrailSignageProps(THREE, options = {}) {
  const seed = Number.isFinite(options.seed) ? options.seed : 2026;
  const canvasFactory = options.createCanvas || null;
  const embedDepth = Number.isFinite(options.embedDepth) ? Math.abs(options.embedDepth) : 0.30;
  const bottomY = -embedDepth;

  const trackedGeos = [];
  const trackedMats = [];
  const trackedTextures = [];

  const registerMat = (mat) => {
    trackedMats.push(mat);
    return mat;
  };
  const registerGeo = (geo) => {
    trackedGeos.push(geo);
    return geo;
  };

  // --- Shared PBR Textures ---
  const cedarTex = createWeatheredCedarTextures(THREE, canvasFactory, trackedTextures, seed + 11);
  const dangerTex = createDangerSignTextures(THREE, canvasFactory, trackedTextures, seed + 22);
  const proLineTex = createProLineSlatTexture(THREE, canvasFactory, trackedTextures, seed + 33);
  const chevronTex = createHairpinChevronTextures(THREE, canvasFactory, trackedTextures, seed + 44);
  const trailMapTex = createTrailMapPlaqueTexture(THREE, canvasFactory, trackedTextures, seed + 55);
  const flagTex = createMarshalFlagTextures(THREE, canvasFactory, trackedTextures, seed + 66);
  const crateTex = createPelicanCrateTextures(THREE, canvasFactory, trackedTextures, seed + 77);
  const galvTex = createGalvanizedSteelTextures(THREE, canvasFactory, trackedTextures, seed + 88);
  const safetyPadOxideTex = createSafetyPadVinylTextures(THREE, canvasFactory, trackedTextures, seed + 91, 'oxide');
  const safetyPadAmberTex = createSafetyPadVinylTextures(THREE, canvasFactory, trackedTextures, seed + 92, 'amber');
  const safetyPadSlateTex = createSafetyPadVinylTextures(THREE, canvasFactory, trackedTextures, seed + 93, 'slate');
  const cinchStrapTex = createCinchStrapTexture(THREE, canvasFactory, trackedTextures, seed + 97);

  // --- Shared PBR Materials (vertexColors enabled on static solids for ground AO) ---
  const cedarMat = registerMat(new THREE.MeshStandardMaterial({
    map: cedarTex.map,
    normalMap: cedarTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: cedarTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
    vertexColors: true,
  }));

  const darkCedarMat = registerMat(new THREE.MeshStandardMaterial({
    color: 0xb8a38d,
    map: cedarTex.map,
    normalMap: cedarTex.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: cedarTex.roughnessMap,
    roughness: 0.94,
    metalness: 0.02,
    vertexColors: true,
  }));

  const brushedAlumMat = registerMat(new THREE.MeshStandardMaterial({
    color: 0xbec5cc,
    roughness: 0.36,
    metalness: 0.85,
    vertexColors: true,
  }));

  const galvanizedMat = registerMat(new THREE.MeshStandardMaterial({
    map: galvTex.map,
    normalMap: galvTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: galvTex.roughnessMap,
    metalnessMap: galvTex.metalnessMap,
    roughness: 0.72,
    metalness: 0.82,
    vertexColors: true,
  }));

  const rubberMat = registerMat(new THREE.MeshStandardMaterial({
    color: 0x1b1d20,
    roughness: 0.88,
    metalness: 0.04,
    vertexColors: true,
  }));

  const poleMat = registerMat(new THREE.MeshStandardMaterial({
    color: 0x16181c,
    roughness: 0.38,
    metalness: 0.25,
    vertexColors: true,
  }));

  const makePadMat = (tex) => registerMat(new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: tex.roughnessMap,
    roughness: 0.94,
    metalness: 0.03,
    vertexColors: true,
  }));

  const safetyPadOxideMat = makePadMat(safetyPadOxideTex);
  const safetyPadAmberMat = makePadMat(safetyPadAmberTex);
  const safetyPadSlateMat = makePadMat(safetyPadSlateTex);

  const cinchStrapMat = registerMat(new THREE.MeshStandardMaterial({
    map: cinchStrapTex.map,
    normalMap: cinchStrapTex.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.88,
    metalness: 0.04,
    side: THREE.DoubleSide,
    vertexColors: true,
  }));

  const dangerFaceMat = registerMat(new THREE.MeshPhysicalMaterial({
    map: dangerTex.map,
    normalMap: dangerTex.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: dangerTex.roughnessMap,
    metalnessMap: dangerTex.metalnessMap,
    roughness: 0.62,
    metalness: 0.28,
    clearcoat: 0.48,
    clearcoatRoughness: 0.32,
  }));

  const proLineFaceMat = registerMat(new THREE.MeshStandardMaterial({
    map: proLineTex,
    normalMap: cedarTex.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.82,
    metalness: 0.02,
  }));

  const chevronFaceMat = registerMat(new THREE.MeshPhysicalMaterial({
    map: chevronTex.map,
    normalMap: chevronTex.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: chevronTex.roughnessMap,
    metalnessMap: chevronTex.metalnessMap,
    roughness: 0.56,
    metalness: 0.34,
    clearcoat: 0.72,
    clearcoatRoughness: 0.22,
  }));

  const trailMapFaceMat = registerMat(new THREE.MeshPhysicalMaterial({
    map: trailMapTex,
    roughness: 0.42,
    metalness: 0.12,
    clearcoat: 0.45,
    clearcoatRoughness: 0.28,
  }));

  const flagMat = registerMat(new THREE.MeshStandardMaterial({
    map: flagTex.map,
    normalMap: flagTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: flagTex.roughnessMap,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  }));

  const crateMat = registerMat(new THREE.MeshStandardMaterial({
    map: crateTex.map,
    normalMap: crateTex.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: crateTex.roughnessMap,
    roughness: 0.64,
    metalness: 0.08,
    vertexColors: true,
  }));

  // =========================================================================
  // VARIANT 1: dangerTrailSign (~1.85m tall)
  // =========================================================================
  const dangerTrailSign = new THREE.Group();
  dangerTrailSign.name = 'dangerTrailSign';

  // Heavy weathered 4x4 cedar post (0.105m x 0.105m), extending to y = -0.30m
  const mainPost = createSlopedPost(THREE, 0.105, 0.105, bottomY, 1.85, 0.04, cedarMat, trackedGeos);
  dangerTrailSign.add(mainPost);

  // Angled rain-cap overhang on top of the post
  const capGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.022, 0.15));
  const cap = new THREE.Mesh(capGeo, darkCedarMat);
  cap.position.set(0, 1.838, 0);
  cap.rotation.x = Math.atan2(0.04, 0.105);
  dangerTrailSign.add(cap);

  // Mud/rot ground collar around base + galvanized anchor flange with corner lag bolts
  const collarGeo = registerGeo(new THREE.BoxGeometry(0.116, 0.14, 0.116));
  const collar = new THREE.Mesh(collarGeo, darkCedarMat);
  collar.position.set(0, 0.04, 0);
  dangerTrailSign.add(collar);
  addBaseFlangeCollar(THREE, dangerTrailSign, 0, 0, 0.105, 0.105, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);

  // DH impact safety pad / foam wrap on lower post (muted red-oxide matte vinyl, stitched seams, 3 cinch straps)
  addImpactSafetyPad(THREE, dangerTrailSign, 0, 0.14, 0, 0.088, 0.58, safetyPadOxideMat, cinchStrapMat, galvanizedMat, trackedGeos);

  // Rear aluminum Z-bar mounting rails + wrap-around galvanized post bracket clamps
  const railGeo = registerGeo(new THREE.BoxGeometry(0.46, 0.032, 0.018));
  for (const ry of [1.62, 1.28]) {
    const rail = new THREE.Mesh(railGeo, galvanizedMat);
    rail.position.set(0, ry, 0.061);
    dangerTrailSign.add(rail);
    addPostBracketClamp(THREE, dangerTrailSign, 0, ry, 0, 0.105, 0.105, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);
  }

  // Bolted reflective aluminum signplate (0.58m x 0.58m x 0.008m)
  const signGeo = registerGeo(new THREE.BoxGeometry(0.58, 0.58, 0.008));
  const signMats = [
    brushedAlumMat, brushedAlumMat, brushedAlumMat, brushedAlumMat,
    dangerFaceMat, brushedAlumMat,
  ];
  const signPlate = new THREE.Mesh(signGeo, signMats);
  signPlate.position.set(0, 1.45, 0.074);
  dangerTrailSign.add(signPlate);

  // Corner mounting bolts + washers on signplate
  for (const bx of [-0.23, 0.23]) {
    for (const by of [1.68, 1.22]) {
      addHexBolt(THREE, dangerTrailSign, bx, by, 0.079, brushedAlumMat, rubberMat, Math.PI / 2, trackedGeos);
    }
  }
  // Center post carriage bolts through the plate
  for (const by of [1.62, 1.28]) {
    addHexBolt(THREE, dangerTrailSign, 0, by, 0.079, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);
  }

  // Lower wooden directional arrow slat ("PRO LINE →")
  const arrowShape = new THREE.Shape();
  arrowShape.moveTo(-0.30, -0.07);
  arrowShape.lineTo(0.22, -0.07);
  arrowShape.lineTo(0.32, 0.0);
  arrowShape.lineTo(0.22, 0.07);
  arrowShape.lineTo(-0.30, 0.07);
  arrowShape.closePath();

  const arrowGeo = registerGeo(new THREE.ExtrudeGeometry(arrowShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 1,
  }));
  // Remap front UV cleanly for the extruded slat
  const aPos = arrowGeo.attributes.position;
  const aUv = arrowGeo.attributes.uv;
  for (let i = 0; i < aPos.count; i++) {
    const px = aPos.getX(i);
    const py = aPos.getY(i);
    aUv.setXY(i, (px + 0.30) / 0.62, (py + 0.07) / 0.14);
  }
  aUv.needsUpdate = true;

  const arrowSlat = new THREE.Mesh(arrowGeo, [proLineFaceMat, darkCedarMat]);
  arrowSlat.position.set(0.06, 0.86, 0.052);
  arrowSlat.rotation.z = -0.028; // Slight trail-worn tilt
  dangerTrailSign.add(arrowSlat);

  addHexBolt(THREE, dangerTrailSign, -0.025, 0.86, 0.079, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);
  addHexBolt(THREE, dangerTrailSign, 0.025, 0.86, 0.079, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);

  applyShadowFlags(dangerTrailSign);

  // =========================================================================
  // VARIANT 2: hairpinChevronBoard (~1.45m tall x 1.10m wide)
  // =========================================================================
  const hairpinChevronBoard = new THREE.Group();
  hairpinChevronBoard.name = 'hairpinChevronBoard';

  // Twin wooden posts extending to y = -0.30m
  const postXs = [-0.34, 0.34];
  for (const px of postXs) {
    const p = createSlopedPost(THREE, 0.088, 0.088, bottomY, 1.45, 0.032, cedarMat, trackedGeos);
    p.position.x = px;
    hairpinChevronBoard.add(p);

    const pCapGeo = registerGeo(new THREE.BoxGeometry(0.115, 0.018, 0.12));
    const pCap = new THREE.Mesh(pCapGeo, darkCedarMat);
    pCap.position.set(px, 1.438, 0);
    pCap.rotation.x = Math.atan2(0.032, 0.088);
    hairpinChevronBoard.add(pCap);

    // Galvanized base anchor collar + lag bolts
    addBaseFlangeCollar(THREE, hairpinChevronBoard, px, 0, 0.088, 0.088, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);

    // Slim DH impact safety pad on each outer hairpin post (muted burnt-amber matte vinyl)
    addImpactSafetyPad(THREE, hairpinChevronBoard, px, 0.10, 0, 0.072, 0.56, safetyPadAmberMat, cinchStrapMat, galvanizedMat, trackedGeos);
  }

  // Lower horizontal structural cross-brace + visible mounting bolts
  const crossBraceGeo = registerGeo(new THREE.BoxGeometry(0.84, 0.068, 0.032));
  const crossBrace = new THREE.Mesh(crossBraceGeo, darkCedarMat);
  crossBrace.position.set(0, 0.48, -0.056);
  hairpinChevronBoard.add(crossBrace);
  for (const bx of postXs) {
    addHexBolt(THREE, hairpinChevronBoard, bx, 0.48, -0.073, galvanizedMat, brushedAlumMat, -Math.PI / 2, trackedGeos);
  }

  // Rear galvanized mounting rails + wrap-around post bracket clamps
  const chevRailGeo = registerGeo(new THREE.BoxGeometry(1.02, 0.036, 0.016));
  for (const ry of [1.22, 0.88]) {
    const rail = new THREE.Mesh(chevRailGeo, galvanizedMat);
    rail.position.set(0, ry, 0.052);
    hairpinChevronBoard.add(rail);
    for (const bx of postXs) {
      addPostBracketClamp(THREE, hairpinChevronBoard, bx, ry, 0, 0.088, 0.088, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);
    }
  }

  // Battered metal chevron board (1.10m x 0.55m x 0.012m)
  const chevGeo = registerGeo(new THREE.BoxGeometry(1.10, 0.55, 0.012, 16, 4, 1));
  // Very subtle impact warp along corners for realism
  const cPos = chevGeo.attributes.position;
  for (let i = 0; i < cPos.count; i++) {
    const x = cPos.getX(i);
    const y = cPos.getY(i);
    const z = cPos.getZ(i);
    if (x > 0.35 && y > 0.10) {
      cPos.setZ(i, z - (x - 0.35) * (y - 0.10) * 0.25);
    }
  }
  chevGeo.computeVertexNormals();

  const chevMats = [
    galvanizedMat, galvanizedMat, galvanizedMat, galvanizedMat,
    chevronFaceMat, brushedAlumMat,
  ];
  const chevBoard = new THREE.Mesh(chevGeo, chevMats);
  chevBoard.position.set(0, 1.05, 0.066);
  hairpinChevronBoard.add(chevBoard);

  // Bolts securing chevron board to twin posts
  for (const bx of postXs) {
    for (const by of [1.22, 0.88]) {
      addHexBolt(THREE, hairpinChevronBoard, bx, by, 0.073, galvanizedMat, rubberMat, Math.PI / 2, trackedGeos);
    }
  }

  // Rolled top/bottom edge trim strips
  const trimGeo = registerGeo(new THREE.BoxGeometry(1.108, 0.016, 0.020));
  const topTrim = new THREE.Mesh(trimGeo, galvanizedMat);
  topTrim.position.set(0, 1.325, 0.064);
  hairpinChevronBoard.add(topTrim);
  const botTrim = new THREE.Mesh(trimGeo, galvanizedMat);
  botTrim.position.set(0, 0.775, 0.064);
  hairpinChevronBoard.add(botTrim);

  applyShadowFlags(hairpinChevronBoard);

  // =========================================================================
  // VARIANT 3: trailheadRestRack (~2.10m wide x 1.05m tall)
  // =========================================================================
  const trailheadRestRack = new THREE.Group();
  trailheadRestRack.name = 'trailheadRestRack';

  // Two heavy timber uprights extending to y = -0.30m
  const rackX = 0.92;
  const rackZ = -0.18;
  for (const side of [-1, 1]) {
    const up = createSlopedPost(THREE, 0.12, 0.12, bottomY, 1.05, 0.025, cedarMat, trackedGeos);
    up.position.set(side * rackX, up.position.y, rackZ);
    trailheadRestRack.add(up);

    // Timber base stabilizer shoe near ground + bolted galvanized anchor plate
    const shoeGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.07, 0.44));
    const shoe = new THREE.Mesh(shoeGeo, darkCedarMat);
    shoe.position.set(side * rackX, 0.035, rackZ + 0.04);
    trailheadRestRack.add(shoe);

    const shoePlateGeo = registerGeo(new THREE.BoxGeometry(0.15, 0.010, 0.16));
    const shoePlate = new THREE.Mesh(shoePlateGeo, galvanizedMat);
    shoePlate.position.set(side * rackX, 0.074, rackZ);
    trailheadRestRack.add(shoePlate);
    for (const bx of [-0.056, 0.056]) {
      for (const bz of [-0.056, 0.056]) {
        addHexBolt(THREE, trailheadRestRack, side * rackX + bx, 0.079, rackZ + bz, brushedAlumMat, rubberMat, 0, trackedGeos);
      }
    }

    // Angled knee brace supporting horizontal bike-hang beam
    const braceGeo = registerGeo(new THREE.BoxGeometry(0.32, 0.075, 0.075));
    const brace = new THREE.Mesh(braceGeo, darkCedarMat);
    brace.position.set(side * (rackX - 0.14), 0.74, rackZ);
    brace.rotation.z = side * (Math.PI / 4);
    trailheadRestRack.add(brace);

    // Galvanized T-bracket gusset plate + bolts on upright-to-crossbar joint
    const gussetGeo = registerGeo(new THREE.BoxGeometry(0.20, 0.14, 0.010));
    const gusset = new THREE.Mesh(gussetGeo, galvanizedMat);
    gusset.position.set(side * rackX, 0.88, rackZ + 0.062);
    trailheadRestRack.add(gusset);
    addHexBolt(THREE, trailheadRestRack, side * rackX, 0.89, rackZ + 0.068, brushedAlumMat, rubberMat, Math.PI / 2, trackedGeos);
    addHexBolt(THREE, trailheadRestRack, side * (rackX - 0.065), 0.89, rackZ + 0.068, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);
    addHexBolt(THREE, trailheadRestRack, side * rackX, 0.825, rackZ + 0.068, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);
  }

  // Heavy horizontal bike-hang crossbar (2.10m wide)
  const crossGeo = registerGeo(new THREE.BoxGeometry(2.10, 0.105, 0.105));
  const crossbar = new THREE.Mesh(crossGeo, cedarMat);
  crossbar.position.set(0, 0.89, rackZ);
  trailheadRestRack.add(crossbar);

  // 4 Notched saddle/frame hang hooks along crossbar
  const hookXs = [-0.62, -0.24, 0.14, 0.52];
  const hookNotchGeo = registerGeo(new THREE.BoxGeometry(0.055, 0.045, 0.13));
  const hookLipGeo = registerGeo(new THREE.BoxGeometry(0.055, 0.062, 0.022));
  const rubberPadGeo = registerGeo(new THREE.BoxGeometry(0.06, 0.012, 0.11));
  for (const hx of hookXs) {
    const notch = new THREE.Mesh(hookNotchGeo, galvanizedMat);
    notch.position.set(hx, 0.84, rackZ + 0.10);
    trailheadRestRack.add(notch);

    const lip = new THREE.Mesh(hookLipGeo, galvanizedMat);
    lip.position.set(hx, 0.865, rackZ + 0.155);
    trailheadRestRack.add(lip);

    // Rubberized frame protector sleeve
    const pad = new THREE.Mesh(rubberPadGeo, rubberMat);
    pad.position.set(hx, 0.868, rackZ + 0.095);
    trailheadRestRack.add(pad);
  }

  // Weathered trail map plaque mounted on the right upright
  const plaqueGroup = new THREE.Group();
  plaqueGroup.position.set(rackX, 0.68, rackZ + 0.095);
  plaqueGroup.rotation.x = -0.32; // Tilted slightly upward for standing/seated rider readability
  const frameGeo = registerGeo(new THREE.BoxGeometry(0.44, 0.33, 0.024));
  const plaqueFrame = new THREE.Mesh(frameGeo, darkCedarMat);
  plaqueGroup.add(plaqueFrame);

  const mapGeo = registerGeo(new THREE.BoxGeometry(0.40, 0.29, 0.008));
  const mapMesh = new THREE.Mesh(mapGeo, [
    brushedAlumMat, brushedAlumMat, brushedAlumMat, brushedAlumMat,
    trailMapFaceMat, brushedAlumMat,
  ]);
  mapMesh.position.z = 0.013;
  plaqueGroup.add(mapMesh);
  for (const sx of [-0.18, 0.18]) {
    for (const sy of [-0.125, 0.125]) {
      addHexBolt(THREE, plaqueGroup, sx, sy, 0.018, galvanizedMat, brushedAlumMat, Math.PI / 2, trackedGeos);
    }
  }
  trailheadRestRack.add(plaqueGroup);

  // Rough-hewn split-log bench in front of rack
  const benchZ = 0.32;
  const legGeo = registerGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.42 - bottomY, 10));
  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(legGeo, darkCedarMat);
    leg.position.set(side * 0.64, bottomY + (0.42 - bottomY) * 0.5, benchZ);
    trailheadRestRack.add(leg);
  }
  // Bench stretcher rail
  const stretcherGeo = registerGeo(new THREE.BoxGeometry(1.26, 0.06, 0.06));
  const stretcher = new THREE.Mesh(stretcherGeo, darkCedarMat);
  stretcher.position.set(0, 0.22, benchZ);
  trailheadRestRack.add(stretcher);

  // Half-round rough-hewn split-log seat slab (1.72m wide)
  const seatShape = new THREE.Shape();
  seatShape.moveTo(-0.145, 0.05);
  seatShape.lineTo(0.145, 0.05);
  seatShape.absarc(0, 0.05, 0.145, 0, Math.PI, true);
  seatShape.closePath();

  const seatGeo = registerGeo(new THREE.ExtrudeGeometry(seatShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 12,
  }));
  seatGeo.rotateY(Math.PI / 2);
  seatGeo.translate(-0.86, 0, 0);

  const seatSlab = new THREE.Mesh(seatGeo, cedarMat);
  seatSlab.position.set(0, 0.415, benchZ);
  trailheadRestRack.add(seatSlab);

  applyShadowFlags(trailheadRestRack);

  // =========================================================================
  // VARIANT 4: marshalCheckpointFlag (~2.30m tall) + Pelican Crate
  // =========================================================================
  const marshalCheckpointFlag = new THREE.Group();
  marshalCheckpointFlag.name = 'marshalCheckpointFlag';

  // Ground anchor spike extending to y = -0.30m for slope embed contract
  const spikeGeo = registerGeo(new THREE.CylinderGeometry(0.022, 0.012, Math.abs(bottomY) + 0.04, 8));
  const spike = new THREE.Mesh(spikeGeo, galvanizedMat);
  spike.position.set(0, bottomY * 0.5 + 0.02, 0);
  marshalCheckpointFlag.add(spike);

  // Heavy weighted rubber base resting on y = 0.0
  const baseGeo = registerGeo(new THREE.CylinderGeometry(0.20, 0.25, 0.075, 8));
  const basePlate = new THREE.Mesh(baseGeo, rubberMat);
  basePlate.position.set(0, 0.0375, 0);
  marshalCheckpointFlag.add(basePlate);

  const socketGeo = registerGeo(new THREE.CylinderGeometry(0.038, 0.055, 0.13, 12));
  const socket = new THREE.Mesh(socketGeo, galvanizedMat);
  socket.position.set(0, 0.10, 0);
  marshalCheckpointFlag.add(socket);

  // Slim DH impact safety pad / foam pole wrap around lower shaft (muted slate matte vinyl + cinch straps)
  addImpactSafetyPad(THREE, marshalCheckpointFlag, 0.005, 0.16, 0.006, 0.056, 0.72, safetyPadSlateMat, cinchStrapMat, galvanizedMat, trackedGeos);

  // Flexible tapered black pole rising to y = 2.30m with natural wind curve
  const poleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.08, 0),
    new THREE.Vector3(0.008, 0.72, 0.01),
    new THREE.Vector3(0.032, 1.38, 0.028),
    new THREE.Vector3(0.082, 1.92, 0.052),
    new THREE.Vector3(0.145, 2.29, 0.068),
  ]);
  const poleGeo = registerGeo(new THREE.TubeGeometry(poleCurve, 28, 0.016, 10, false));
  // Taper pole radius toward tip
  const pPos = poleGeo.attributes.position;
  for (let i = 0; i < pPos.count; i++) {
    const py = pPos.getY(i);
    const t = clamp((py - 0.08) / 2.21, 0, 1);
    const center = poleCurve.getPoint(t);
    const taper = 1.0 - t * 0.42;
    pPos.setXYZ(
      i,
      center.x + (pPos.getX(i) - center.x) * taper,
      center.y + (pPos.getY(i) - center.y) * taper,
      center.z + (pPos.getZ(i) - center.z) * taper
    );
  }
  poleGeo.computeVertexNormals();
  const poleMesh = new THREE.Mesh(poleGeo, poleMat);
  marshalCheckpointFlag.add(poleMesh);

  // Finial ball cap at top
  const tipPt = poleCurve.getPoint(1);
  const finialGeo = registerGeo(new THREE.SphereGeometry(0.022, 12, 10));
  const finial = new THREE.Mesh(finialGeo, rubberMat);
  finial.position.copy(tipPt);
  marshalCheckpointFlag.add(finial);

  // Fluttering curved yellow-and-black checkered marshal flag (0.68m x 0.38m)
  const flagW = 0.68;
  const flagH = 0.38;
  const flagGeo = registerGeo(new THREE.PlaneGeometry(flagW, flagH, 24, 12));
  flagGeo.translate(flagW * 0.5, 0, 0); // Pivot at left hoist edge
  const fPos = flagGeo.attributes.position;
  for (let i = 0; i < fPos.count; i++) {
    const u = Math.max(0, Math.min(1, fPos.getX(i) / flagW));
    const v = (fPos.getY(i) + flagH * 0.5) / flagH;
    const waveZ = Math.sin(u * Math.PI * 2.4 + v * 0.6) * (0.048 * Math.pow(u, 0.85))
                + Math.sin(u * Math.PI * 4.5 - v * 1.4) * (0.012 * u);
    const droopY = -Math.pow(u, 1.5) * 0.045;
    fPos.setZ(i, waveZ);
    fPos.setY(i, fPos.getY(i) + droopY);
  }
  flagGeo.computeVertexNormals();

  const attachPt = poleCurve.getPoint(0.89);
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(attachPt.x, attachPt.y, attachPt.z);
  flagMesh.rotation.y = -0.18;
  flagMesh.rotation.z = -0.06;
  flagMesh.name = 'marshalFlagCloth';
  marshalCheckpointFlag.add(flagMesh);

  // Grommet zip-ties fastening flag sleeve to pole
  const tieGeo = registerGeo(new THREE.TorusGeometry(0.015, 0.0035, 6, 12));
  for (const ty of [attachPt.y + 0.16, attachPt.y - 0.16]) {
    const tie = new THREE.Mesh(tieGeo, rubberMat);
    tie.position.set(attachPt.x - 0.006, ty, attachPt.z);
    tie.rotation.x = Math.PI / 2;
    marshalCheckpointFlag.add(tie);
  }

  // Rugged trailside tool / first-aid Pelican crate beside the flag base
  const crateGroup = new THREE.Group();
  crateGroup.name = 'pelicanToolCrate';
  crateGroup.position.set(0.46, 0, 0.12);
  crateGroup.rotation.y = -0.28;

  // Lower body shell
  const cBodyGeo = registerGeo(new THREE.BoxGeometry(0.54, 0.165, 0.36));
  const cBody = new THREE.Mesh(cBodyGeo, crateMat);
  cBody.position.set(0, 0.0825, 0);
  crateGroup.add(cBody);

  // Waterproof gasket seam ring
  const gasketGeo = registerGeo(new THREE.BoxGeometry(0.548, 0.014, 0.368));
  const gasket = new THREE.Mesh(gasketGeo, rubberMat);
  gasket.position.set(0, 0.168, 0);
  crateGroup.add(gasket);

  // Upper molded lid
  const cLidGeo = registerGeo(new THREE.BoxGeometry(0.542, 0.068, 0.362));
  const cLid = new THREE.Mesh(cLidGeo, crateMat);
  cLid.position.set(0, 0.208, 0);
  crateGroup.add(cLid);

  // Dual black front draw latches
  const latchGeo = registerGeo(new THREE.BoxGeometry(0.056, 0.088, 0.022));
  for (const lx of [-0.16, 0.16]) {
    const latch = new THREE.Mesh(latchGeo, rubberMat);
    latch.position.set(lx, 0.168, 0.186);
    crateGroup.add(latch);
  }

  // Folding carry handle on front
  const handleBarGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.024, 0.024));
  const handleBar = new THREE.Mesh(handleBarGeo, rubberMat);
  handleBar.position.set(0, 0.115, 0.205);
  crateGroup.add(handleBar);
  const handleArmGeo = registerGeo(new THREE.BoxGeometry(0.022, 0.024, 0.036));
  for (const hx of [-0.062, 0.062]) {
    const arm = new THREE.Mesh(handleArmGeo, rubberMat);
    arm.position.set(hx, 0.115, 0.186);
    crateGroup.add(arm);
  }

  // Pressure equalization purge valve
  const valveGeo = registerGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.014, 10));
  const valve = new THREE.Mesh(valveGeo, rubberMat);
  valve.position.set(0, 0.075, 0.183);
  valve.rotation.x = Math.PI / 2;
  crateGroup.add(valve);

  // Reinforced black rubber corner bumpers
  const bumpGeo = registerGeo(new THREE.BoxGeometry(0.048, 0.244, 0.048));
  for (const bx of [-0.258, 0.258]) {
    for (const bz of [-0.168, 0.168]) {
      const bump = new THREE.Mesh(bumpGeo, rubberMat);
      bump.position.set(bx, 0.122, bz);
      crateGroup.add(bump);
    }
  }

  marshalCheckpointFlag.add(crateGroup);
  applyShadowFlags(marshalCheckpointFlag);

  // =========================================================================
  // NEW v26 WORLD CUP DH SIGHTLINE SIGNAGE & LANDING MARKERS
  // Facing convention: primary painted face on local +Z (BoxGeometry index 4),
  // matching dangerTrailSign and hairpinChevronBoard (track applies yaw + PI).
  // =========================================================================

  // Shared signage backing & face materials (matte/satin, zero emissive blowout)
  const makeFaceMat = (tex) => registerMat(new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.46,
    metalness: 0.14,
  }));

  const splitLeftTex = createSplitForkSignTexture(THREE, 'left', canvasFactory, trackedTextures, seed + 111);
  const splitRightTex = createSplitForkSignTexture(THREE, 'right', canvasFactory, trackedTextures, seed + 112);
  const dropSignTex = createFeatureSignTexture(THREE, 'drop', canvasFactory, trackedTextures, seed + 121);
  const gapSignTex = createFeatureSignTexture(THREE, 'gap', canvasFactory, trackedTextures, seed + 122);
  const rocksSignTex = createFeatureSignTexture(THREE, 'rocks', canvasFactory, trackedTextures, seed + 123);
  const wallSignTex = createFeatureSignTexture(THREE, 'wall', canvasFactory, trackedTextures, seed + 124);
  const bridgeSignTex = createFeatureSignTexture(THREE, 'bridge', canvasFactory, trackedTextures, seed + 125);
  const landingChevTex = createLandingZoneChevronTexture(THREE, canvasFactory, trackedTextures, seed + 131);

  const splitLeftMat = makeFaceMat(splitLeftTex);
  const splitRightMat = makeFaceMat(splitRightTex);
  const dropSignMat = makeFaceMat(dropSignTex);
  const gapSignMat = makeFaceMat(gapSignTex);
  const rocksSignMat = makeFaceMat(rocksSignTex);
  const wallSignMat = makeFaceMat(wallSignTex);
  const bridgeSignMat = makeFaceMat(bridgeSignTex);
  const landingChevMat = registerMat(new THREE.MeshStandardMaterial({
    map: landingChevTex,
    roughness: 0.52,
    metalness: 0.08,
  }));

  // --- Shared geometry for dual-post split-fork signs ---
  const splitPostXs = [-0.52, 0.52];
  const splitBoardY = 1.15;
  const splitCapGeo = registerGeo(new THREE.BoxGeometry(0.125, 0.022, 0.13));
  const splitBraceGeo = registerGeo(new THREE.BoxGeometry(1.24, 0.068, 0.036));
  const splitRailGeo = registerGeo(new THREE.BoxGeometry(1.44, 0.034, 0.018));
  const splitBackingGeo = registerGeo(new THREE.BoxGeometry(1.59, 0.66, 0.024));
  const splitPlateGeo = registerGeo(new THREE.BoxGeometry(1.55, 0.62, 0.012));

  const buildSplitForkSign = (name, faceMat) => {
    const grp = new THREE.Group();
    grp.name = name;

    // Dual weathered dark-timber posts extending from bottomY (-0.30m) to 1.54m
    for (const px of splitPostXs) {
      const post = createSlopedPost(THREE, 0.098, 0.098, bottomY, 1.54, 0.034, darkCedarMat, trackedGeos);
      post.position.x = px;
      grp.add(post);

      const cap = new THREE.Mesh(splitCapGeo, darkCedarMat);
      cap.position.set(px, 1.528, 0);
      cap.rotation.x = Math.atan2(0.034, 0.098);
      grp.add(cap);

      // Galvanized base anchor collar + corner lag bolts
      addBaseFlangeCollar(THREE, grp, px, 0, 0.098, 0.098, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);

      // Slim DH impact safety pad on lower outer posts (muted red-oxide matte vinyl)
      addImpactSafetyPad(THREE, grp, px, 0.12, 0, 0.078, 0.60, safetyPadOxideMat, cinchStrapMat, galvanizedMat, trackedGeos);
    }

    // Lower cross-brace for stiffness + mounting bolts
    const brace = new THREE.Mesh(splitBraceGeo, darkCedarMat);
    brace.position.set(0, 0.50, -0.056);
    grp.add(brace);
    for (const bx of splitPostXs) {
      addHexBolt(THREE, grp, bx, 0.50, -0.075, galvanizedMat, brushedAlumMat, -Math.PI / 2, trackedGeos);
    }

    // Rear galvanized mounting rails + wrap-around post bracket clamps
    for (const ry of [splitBoardY + 0.20, splitBoardY - 0.20]) {
      const rail = new THREE.Mesh(splitRailGeo, galvanizedMat);
      rail.position.set(0, ry, 0.054);
      grp.add(rail);
      for (const px of splitPostXs) {
        addPostBracketClamp(THREE, grp, px, ry, 0, 0.098, 0.098, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);
      }
    }

    // Weathered dark-timber backing board
    const backing = new THREE.Mesh(splitBackingGeo, darkCedarMat);
    backing.position.set(0, splitBoardY, 0.072);
    grp.add(backing);

    // Front aluminum/composite split sign face on +Z (material index 4)
    const plate = new THREE.Mesh(splitPlateGeo, [
      brushedAlumMat, brushedAlumMat, brushedAlumMat, brushedAlumMat,
      faceMat, darkCedarMat,
    ]);
    plate.position.set(0, splitBoardY, 0.090);
    grp.add(plate);

    // Mounting bolts on post lines and outer corners
    for (const bx of [-0.71, -0.52, 0.52, 0.71]) {
      for (const by of [splitBoardY + 0.22, splitBoardY - 0.22]) {
        addHexBolt(THREE, grp, bx, by, 0.097, galvanizedMat, rubberMat, Math.PI / 2, trackedGeos);
      }
    }

    applyShadowFlags(grp);
    return grp;
  };

  const splitForkSignLeft = buildSplitForkSign('splitForkSignLeft', splitLeftMat);
  const splitForkSignRight = buildSplitForkSign('splitForkSignRight', splitRightMat);

  // --- Shared geometry for single-post feature warning boards ---
  const featBoardY = 1.28;
  const featCapGeo = registerGeo(new THREE.BoxGeometry(0.135, 0.022, 0.145));
  const featCollarGeo = registerGeo(new THREE.BoxGeometry(0.118, 0.13, 0.118));
  const featRailGeo = registerGeo(new THREE.BoxGeometry(0.68, 0.032, 0.018));
  const featBackingGeo = registerGeo(new THREE.BoxGeometry(0.82, 0.62, 0.024));
  const featPlateGeo = registerGeo(new THREE.BoxGeometry(0.78, 0.58, 0.012));

  const buildFeatureWarningSign = (name, faceMat) => {
    const grp = new THREE.Group();
    grp.name = name;

    // Single heavy weathered dark-timber post extending to bottomY (-0.30m)
    const post = createSlopedPost(THREE, 0.105, 0.105, bottomY, 1.66, 0.038, darkCedarMat, trackedGeos);
    grp.add(post);

    const cap = new THREE.Mesh(featCapGeo, darkCedarMat);
    cap.position.set(0, 1.648, 0);
    cap.rotation.x = Math.atan2(0.038, 0.105);
    grp.add(cap);

    const collar = new THREE.Mesh(featCollarGeo, darkCedarMat);
    collar.position.set(0, 0.04, 0);
    grp.add(collar);
    addBaseFlangeCollar(THREE, grp, 0, 0, 0.105, 0.105, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);

    // DH impact safety pad on lower post (muted burnt-amber matte vinyl, stitched seams, 3 cinch straps)
    addImpactSafetyPad(THREE, grp, 0, 0.14, 0, 0.084, 0.72, safetyPadAmberMat, cinchStrapMat, galvanizedMat, trackedGeos);

    for (const ry of [featBoardY + 0.18, featBoardY - 0.18]) {
      const rail = new THREE.Mesh(featRailGeo, galvanizedMat);
      rail.position.set(0, ry, 0.056);
      grp.add(rail);
      addPostBracketClamp(THREE, grp, 0, ry, 0, 0.105, 0.105, galvanizedMat, brushedAlumMat, rubberMat, trackedGeos);
    }

    const backing = new THREE.Mesh(featBackingGeo, darkCedarMat);
    backing.position.set(0, featBoardY, 0.072);
    grp.add(backing);

    // Front warning face on +Z (material index 4)
    const plate = new THREE.Mesh(featPlateGeo, [
      brushedAlumMat, brushedAlumMat, brushedAlumMat, brushedAlumMat,
      faceMat, darkCedarMat,
    ]);
    plate.position.set(0, featBoardY, 0.090);
    grp.add(plate);

    for (const bx of [-0.33, 0.33]) {
      for (const by of [featBoardY + 0.22, featBoardY - 0.22]) {
        addHexBolt(THREE, grp, bx, by, 0.097, galvanizedMat, rubberMat, Math.PI / 2, trackedGeos);
      }
    }

    applyShadowFlags(grp);
    return grp;
  };

  const featureSignDrop = buildFeatureWarningSign('featureSignDrop', dropSignMat);
  const featureSignGap = buildFeatureWarningSign('featureSignGap', gapSignMat);
  const featureSignRocks = buildFeatureWarningSign('featureSignRocks', rocksSignMat);
  const featureSignWall = buildFeatureWarningSign('featureSignWall', wallSignMat);
  const featureSignBridge = buildFeatureWarningSign('featureSignBridge', bridgeSignMat);

  // --- VARIANT: landingZoneMarker (~0.85m tall sloped chevron pylon) ---
  const landingZoneMarker = new THREE.Group();
  landingZoneMarker.name = 'landingZoneMarker';

  // Low-profile sloped timber/composite pylon body extending to bottomY (-0.30m)
  const pylonW = 0.28;
  const pylonD = 0.16;
  const pylonTopY = 0.85;
  const pylonH = pylonTopY - bottomY;
  const pylonGeo = registerGeo(new THREE.BoxGeometry(pylonW, pylonH, pylonD, 1, 2, 1));
  const pyPos = pylonGeo.attributes.position;
  for (let i = 0; i < pyPos.count; i++) {
    const py = pyPos.getY(i);
    const pz = pyPos.getZ(i);
    // Chamfer top downward toward +Z so approaching/airborne riders catch the chevron plane
    if (py > pylonH * 0.42 && pz > 0) {
      pyPos.setY(i, py - 0.14);
    }
    // Slight taper near top for sleek composite silhouette
    if (py > pylonH * 0.42) {
      pyPos.setX(i, pyPos.getX(i) * 0.88);
    }
  }
  pylonGeo.computeVertexNormals();

  const pylonBody = new THREE.Mesh(pylonGeo, [
    darkCedarMat, darkCedarMat, darkCedarMat, darkCedarMat,
    landingChevMat, darkCedarMat,
  ]);
  pylonBody.position.set(0, bottomY + pylonH * 0.5, 0);
  landingZoneMarker.add(pylonBody);

  // Chamfered angled top cap stripe plate facing up & toward +Z for mid-air spotting
  const capSlopeAngle = Math.atan2(0.14, pylonD);
  const topCapGeo = registerGeo(new THREE.BoxGeometry(pylonW * 0.90, 0.018, Math.hypot(pylonD, 0.14) + 0.01));
  const topCap = new THREE.Mesh(topCapGeo, [
    darkCedarMat, darkCedarMat, landingChevMat, darkCedarMat,
    landingChevMat, darkCedarMat,
  ]);
  topCap.position.set(0, pylonTopY - 0.068, 0.004);
  topCap.rotation.x = capSlopeAngle;
  landingZoneMarker.add(topCap);

  // Ground stabilizer rubber collar
  const lzmCollarGeo = registerGeo(new THREE.BoxGeometry(pylonW + 0.04, 0.12, pylonD + 0.04));
  const lzmCollar = new THREE.Mesh(lzmCollarGeo, rubberMat);
  lzmCollar.position.set(0, 0.05, 0);
  landingZoneMarker.add(lzmCollar);

  applyShadowFlags(landingZoneMarker);

  // =========================================================================
  // Master Showcase Group (exact requested X spacing)
  // =========================================================================
  const group = new THREE.Group();
  group.name = 'TrailSignagePropsGroup';

  dangerTrailSign.position.set(-3.2, 0, 0);
  hairpinChevronBoard.position.set(-1.1, 0, 0);
  trailheadRestRack.position.set(1.2, 0, 0);
  marshalCheckpointFlag.position.set(3.4, 0, 0);

  // Second row for v26 World Cup DH sightline signage & landing markers
  splitForkSignLeft.position.set(-4.2, 0, -2.5);
  splitForkSignRight.position.set(-2.0, 0, -2.5);
  featureSignDrop.position.set(0.0, 0, -2.5);
  featureSignGap.position.set(1.2, 0, -2.5);
  featureSignRocks.position.set(2.4, 0, -2.5);
  featureSignWall.position.set(3.6, 0, -2.5);
  featureSignBridge.position.set(4.8, 0, -2.5);
  landingZoneMarker.position.set(6.0, 0, -2.5);

  group.add(
    dangerTrailSign,
    hairpinChevronBoard,
    trailheadRestRack,
    marshalCheckpointFlag,
    splitForkSignLeft,
    splitForkSignRight,
    featureSignDrop,
    featureSignGap,
    featureSignRocks,
    featureSignWall,
    featureSignBridge,
    landingZoneMarker
  );

  const variants = {
    dangerTrailSign,
    hairpinChevronBoard,
    trailheadRestRack,
    marshalCheckpointFlag,
    splitForkSignLeft,
    splitForkSignRight,
    featureSignDrop,
    featureSignGap,
    featureSignRocks,
    featureSignWall,
    featureSignBridge,
    landingZoneMarker,
  };

  // Merge static same-material sub-meshes within each variant (keep animated marshalFlagCloth separate)
  const trackedGeoSet = new Set(trackedGeos);
  const mutatedGeoSet = new WeakSet();
  for (const [vName, variant] of Object.entries(variants)) {
    const exclude = vName === 'marshalCheckpointFlag' ? [flagMesh] : undefined;
    mergeStaticMeshesInGroup(variant, { recursive: true, exclude });
    const aoExclude = vName === 'marshalCheckpointFlag' ? new Set([flagMesh]) : null;
    applyBottomVertexAO(THREE, variant, 0.62, 0.56, aoExclude, trackedGeos, trackedGeoSet, mutatedGeoSet);
    variant.traverse((obj) => {
      if (obj.isMesh && obj.geometry && !trackedGeoSet.has(obj.geometry)) {
        trackedGeoSet.add(obj.geometry);
        trackedGeos.push(obj.geometry);
      }
    });
  }

  // Compute exact world/local bounds via Box3
  group.updateMatrixWorld(true);
  const measureBox = (obj) => {
    const box = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      box,
      min: { x: box.min.x, y: box.min.y, z: box.min.z },
      max: { x: box.max.x, y: box.max.y, z: box.max.z },
      size: { x: size.x, y: size.y, z: size.z },
    };
  };

  const bounds = {
    group: measureBox(group),
    dangerTrailSign: measureBox(dangerTrailSign),
    hairpinChevronBoard: measureBox(hairpinChevronBoard),
    trailheadRestRack: measureBox(trailheadRestRack),
    marshalCheckpointFlag: measureBox(marshalCheckpointFlag),
    splitForkSignLeft: measureBox(splitForkSignLeft),
    splitForkSignRight: measureBox(splitForkSignRight),
    featureSignDrop: measureBox(featureSignDrop),
    featureSignGap: measureBox(featureSignGap),
    featureSignRocks: measureBox(featureSignRocks),
    featureSignWall: measureBox(featureSignWall),
    featureSignBridge: measureBox(featureSignBridge),
    landingZoneMarker: measureBox(landingZoneMarker),
  };

  function dispose() {
    for (const geo of trackedGeos) geo.dispose();
    for (const mat of trackedMats) mat.dispose();
    for (const tex of trackedTextures) tex.dispose();
    trackedGeos.length = 0;
    trackedMats.length = 0;
    trackedTextures.length = 0;
  }

  return { group, variants, bounds, dispose };
}

export default createTrailSignageProps;
