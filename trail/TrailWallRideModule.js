/**
 * TrailWallRideModule.js
 * Hyper-detailed, near-realistic banked wooden wall-ride berm for a first-person
 * Downhill Mountain Biking game (Three.js pure ES module, zero bare imports).
 *
 * Export contract:
 *   export function createTrailWallRide(THREE, options = {})
 *     -> { group, variants: { woodenWallRide }, bounds, dispose }
 */

const DEG2RAD = Math.PI / 180;

/**
 * Deterministic Mulberry32 PRNG for reproducible textures and timber jitter.
 * @param {number} seed
 * @returns {() => number}
 */
function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smooth 2D value noise with wrap-around period for seamless tileable/wrapped textures.
 * @param {number} size
 * @param {number} seed
 */
function createWrappedNoise(size, seed) {
  const rng = createRng(seed);
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const sample = (x, y) => {
    const gx = ((x % size) + size) % size;
    const gy = ((y % size) + size) % size;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % size;
    const y1 = (y0 + 1) % size;
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const n00 = grid[y0 * size + x0];
    const n10 = grid[y0 * size + x1];
    const n01 = grid[y1 * size + x0];
    const n11 = grid[y1 * size + x1];
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  };

  return (u, v, freq) => sample(u * freq, v * freq);
}

/**
 * Generate a wrapped 3x3 Sobel normal map CanvasTexture from a Float32Array heightfield.
 * @param {object} THREE
 * @param {Float32Array} heightField  Values roughly in [0, 1]
 * @param {number} width
 * @param {number} height
 * @param {number} strength
 * @param {boolean} wrapX
 * @param {boolean} wrapY
 */
function buildSobelNormalTexture(THREE, heightField, width, height, strength = 2.4, wrapX = true, wrapY = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const hAt = (x, y) => {
    const sx = wrapX ? ((x % width) + width) % width : Math.max(0, Math.min(width - 1, x));
    const sy = wrapY ? ((y % height) + height) % height : Math.max(0, Math.min(height - 1, y));
    return heightField[sy * width + sx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(dX * dX + dY * dY + nz * nz);

      const nx = -dX * invLen;
      const ny = dY * invLen; // OpenGL tangent space (+Y up)
      const nzz = nz * invLen;

      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nzz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace || '';
  tex.needsUpdate = true;
  return tex;
}

/**
 * Convert a Float32Array [0,1] scalar field into a grayscale CanvasTexture.
 */
function buildScalarTexture(THREE, field, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, height);
  const data = img.data;
  for (let i = 0; i < width * height; i++) {
    const v = Math.max(0, Math.min(255, Math.round(field[i] * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace || '';
  tex.needsUpdate = true;
  return tex;
}

/**
 * Clamp helper.
 */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Smoothstep helper.
 */
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Procedural PBR Texture 1: Weathered heavy timber wall planks (1024x1024)
 * Includes:
 *   - 22 distinct horizontal plank bands with wood grain, knots, splits, seam bevel shadows
 *   - Worn dark rubber tire-skid arcs sweeping across the mid-upper sweet spot
 *   - Gritty ochre/brown trail dust buildup near the bottom planks
 *   - High-contrast white-and-orange directional chevron stripes (>>>) near the top rail
 *   - Wrapped 3x3 Sobel normalMap + roughnessMap
 */
function createWallPlankPBR(THREE, options, size = 1024) {
  // size parameterized for mobile
  const plankCount = options.plankCount || 22;
  const seed = options.seed || 20261231;
  const showChevrons = options.showChevrons !== false;
  const showSkidMarks = options.showSkidMarks !== false;

  const rng = createRng(seed + 101);
  const noiseA = createWrappedNoise(64, seed + 17);
  const noiseB = createWrappedNoise(128, seed + 53);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  // Per-plank characteristics (index 0 = top plank in canvas y=0, index plankCount-1 = bottom)
  const plankMeta = [];
  for (let p = 0; p < plankCount; p++) {
    plankMeta.push({
      tone: (rng() - 0.5) * 0.24,
      warmth: (rng() - 0.5) * 0.14,
      grainShift: rng() * 10.0,
      grainFreq: 18 + rng() * 14,
      knotCount: 1 + Math.floor(rng() * 3),
      knots: Array.from({ length: 3 }, () => ({
        u: 0.06 + rng() * 0.88,
        vLocal: 0.22 + rng() * 0.56,
        rx: 0.012 + rng() * 0.016,
        ry: 0.16 + rng() * 0.14,
      })),
      splitU: rng() * 0.7 + 0.1,
      splitLen: 0.08 + rng() * 0.22,
      splitV: 0.25 + rng() * 0.5,
      hasSplit: rng() < 0.65,
      weatherBleach: rng() * 0.16,
    });
  }

  // Generate base weathered wood planks + height + roughness
  for (let y = 0; y < size; y++) {
    const vTopDown = y / size; // 0 = top of wall (chevrons), 1 = bottom of wall (dust)
    const vBottomUp = 1.0 - vTopDown; // 0 = bottom, 1 = top
    const plankFloat = vTopDown * plankCount;
    const pIdx = Math.min(plankCount - 1, Math.floor(plankFloat));
    const vLocal = plankFloat - pIdx; // 0..1 within plank (top edge to bottom edge)
    const meta = plankMeta[pIdx];

    // Seam darkening & bevel relief at top and bottom of each plank
    const seamDist = Math.min(vLocal, 1.0 - vLocal);
    const bevel = smoothstep(0.0, 0.11, seamDist);
    const seamGroove = smoothstep(0.0, 0.045, seamDist);

    // Subtle dirt/dust gradient near the bottom
    const dustBase = smoothstep(0.32, 0.0, vBottomUp);

    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Multi-octave wood grain running horizontally along u
      const warp = (noiseA(u + meta.grainShift, vLocal * 0.35 + pIdx * 0.17, 6) - 0.5) * 0.26;
      const fine = noiseB(u * 2.0 + meta.grainShift, vLocal * 0.8 + pIdx * 0.31, 16);
      const fiber = noiseB(u * 5.0 + meta.grainShift, vLocal * 2.2 + pIdx * 0.13, 32);

      // Ring grain wave
      const ringCoord = (vLocal + warp) * meta.grainFreq;
      let grain = 0.5 + 0.5 * Math.sin(ringCoord * Math.PI * 2 + fine * 2.2);
      grain = grain * 0.58 + fine * 0.24 + fiber * 0.18;

      // Knots
      let knotDark = 0.0;
      let knotHeight = 0.0;
      for (let k = 0; k < meta.knotCount; k++) {
        const kn = meta.knots[k];
        const du = (u - kn.u) / kn.rx;
        const dv = (vLocal - kn.vLocal) / kn.ry;
        const d2 = du * du + dv * dv;
        if (d2 < 2.5) {
          const ring = Math.exp(-d2 * 1.45);
          knotDark = Math.max(knotDark, ring * 0.58);
          knotHeight = Math.max(knotHeight, ring * (Math.cos(Math.sqrt(d2) * 5.0) * 0.12 - 0.1));
        }
      }

      // Hairline check / split crack
      let splitDark = 0.0;
      if (meta.hasSplit && u >= meta.splitU && u <= meta.splitU + meta.splitLen) {
        const t = (u - meta.splitU) / meta.splitLen;
        const env = Math.sin(t * Math.PI);
        const dv = Math.abs(vLocal - (meta.splitV + (noiseA(u * 3, pIdx * 0.2, 8) - 0.5) * 0.09));
        if (dv < 0.025 * env) {
          splitDark = (1.0 - dv / (0.025 * env)) * 0.72;
        }
      }

      // Weathered timber base color (warm greyed cedar/douglas fir)
      const bleach = meta.weatherBleach + smoothstep(0.65, 1.0, vBottomUp) * 0.08;
      let r = 132 + meta.tone * 115 + meta.warmth * 60 + (grain - 0.5) * 44;
      let g = 104 + meta.tone * 98 + meta.warmth * 26 + (grain - 0.5) * 36;
      let b = 78 + meta.tone * 78 - meta.warmth * 16 + (grain - 0.5) * 26;

      // Sun-bleach greying
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      r = r + (lum * 1.06 - r) * bleach;
      g = g + (lum * 1.03 - g) * bleach;
      b = b + (lum * 1.00 - b) * bleach;

      // Vertical weathering drip / water streaks
      const streak = noiseA(u * 3.5, vTopDown * 0.8, 12);
      const streakDark = smoothstep(0.62, 0.92, streak) * 0.14;
      r *= 1.0 - streakDark;
      g *= 1.0 - streakDark;
      b *= 1.0 - streakDark;

      // Apply knot and split darkening
      const shade = (1.0 - knotDark) * (1.0 - splitDark) * (0.28 + 0.72 * seamGroove);
      r *= shade;
      g *= shade;
      b *= shade;

      // Dust / ochre soil buildup near bottom planks
      const dustNoise = noiseB(u * 2.5, vTopDown * 2.5, 24);
      const dustAmt = clamp(dustBase * (0.58 + dustNoise * 0.65), 0, 0.82);
      r = r + (146 - r) * dustAmt;
      g = g + (119 - g) * dustAmt;
      b = b + (86 - b) * dustAmt;

      // Slight darkening along very top edge (weather grime under cap rail)
      const topGrime = smoothstep(0.955, 1.0, vBottomUp) * 0.22;
      r *= 1.0 - topGrime;
      g *= 1.0 - topGrime;
      b *= 1.0 - topGrime;

      // Height & roughness fields
      let h = 0.5 + (grain - 0.5) * 0.28 + knotHeight - splitDark * 0.45;
      h = h * (0.35 + 0.65 * bevel) * (0.25 + 0.75 * seamGroove);
      h += dustAmt * (dustNoise - 0.5) * 0.12;
      let rough = 0.80 + (1.0 - grain) * 0.10 + dustAmt * 0.12 + splitDark * 0.08 - knotDark * 0.06;

      const idx = y * size + x;
      heightField[idx] = clamp(h, 0, 1);
      roughField[idx] = clamp(rough, 0.35, 0.98);

      const p4 = idx * 4;
      data[p4] = clamp(Math.round(r), 0, 255);
      data[p4 + 1] = clamp(Math.round(g), 0, 255);
      data[p4 + 2] = clamp(Math.round(b), 0, 255);
      data[p4 + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  // Layer 1: Worn dark rubber tire-skid arcs in the mid-upper sweet spot
  if (showSkidMarks) {
    const skidArcs = [
      { vStart: 0.56, vMid: 0.34, vEnd: 0.52, width: 22, alpha: 0.44, freq: 34 },
      { vStart: 0.62, vMid: 0.41, vEnd: 0.59, width: 16, alpha: 0.34, freq: 28 },
      { vStart: 0.48, vMid: 0.27, vEnd: 0.44, width: 19, alpha: 0.38, freq: 31 },
      { vStart: 0.68, vMid: 0.49, vEnd: 0.66, width: 14, alpha: 0.28, freq: 26 },
      { vStart: 0.52, vMid: 0.31, vEnd: 0.47, width: 11, alpha: 0.26, freq: 38 },
      { vStart: 0.43, vMid: 0.24, vEnd: 0.38, width: 13, alpha: 0.24, freq: 30 },
    ];

    ctx.save();
    for (const arc of skidArcs) {
      const steps = 160;
      for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        const u = t;
        // Quadratic Bezier curve across wall
        const inv = 1 - t;
        const v = inv * inv * arc.vStart + 2 * inv * t * arc.vMid + t * t * arc.vEnd;
        const px = u * size;
        const py = v * size;

        // Pressure fades in and out across the arc + knobby tread modulation
        const env = Math.sin(t * Math.PI);
        const tread = 0.55 + 0.45 * Math.sin(u * arc.freq * Math.PI * 2);
        const breakUp = 0.72 + 0.28 * Math.sin(u * 19.0 + arc.vMid * 20.0);
        const alpha = arc.alpha * Math.pow(env, 0.7) * tread * breakUp;

        if (alpha > 0.03) {
          // Slightly skip across plank gaps for realistic discontinuity
          const vLocal = (v * plankCount) % 1;
          const gapMask = smoothstep(0.0, 0.07, Math.min(vLocal, 1 - vLocal));
          const finalA = alpha * gapMask;

          ctx.fillStyle = `rgba(24, 21, 19, ${finalA.toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(px, py, 9, arc.width * (0.45 + 0.35 * env) * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();

          // Record burnished rubber slightly lower roughness into roughField
          const rx = Math.round(px);
          const ry = Math.round(py);
          const hw = Math.max(2, Math.round(arc.width * 0.35));
          for (let oy = -hw; oy <= hw; oy++) {
            const yy = ry + oy;
            if (yy < 0 || yy >= size) continue;
            for (let ox = -4; ox <= 4; ox++) {
              const xx = (rx + ox + size) % size;
              const fIdx = yy * size + xx;
              roughField[fIdx] = Math.max(0.56, roughField[fIdx] - finalA * 0.32);
            }
          }
        }
      }
    }
    ctx.restore();
  }

  // Layer 2: High-contrast painted white-and-orange directional chevrons (>>>) near top rail
  if (showChevrons) {
    ctx.save();
    // Stencil band runs vertically across top ~3 planks (y = 0.035..0.195)
    const bandTop = size * 0.04;
    const bandBot = size * 0.195;
    const bandMid = (bandTop + bandBot) * 0.5;
    const halfH = (bandBot - bandTop) * 0.5;

    // Subtle dark backing guide band
    ctx.fillStyle = 'rgba(20, 18, 16, 0.36)';
    ctx.fillRect(0, bandTop - 8, size, bandBot - bandTop + 16);

    // Repeating >>> arrows pointing rightward (+u, forward along trail)
    const chevronCount = 7;
    const cellW = size / chevronCount;
    const strokeW = cellW * 0.30;
    const tipOffset = cellW * 0.42;

    for (let i = 0; i < chevronCount; i++) {
      const cx = (i + 0.16) * cellW;
      const isOrange = i % 2 === 1;
      const color = isOrange ? 'rgba(242, 102, 24, 0.90)' : 'rgba(246, 244, 238, 0.92)';

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx, bandTop);
      ctx.lineTo(cx + strokeW, bandTop);
      ctx.lineTo(cx + strokeW + tipOffset, bandMid);
      ctx.lineTo(cx + strokeW, bandBot);
      ctx.lineTo(cx, bandBot);
      ctx.lineTo(cx + tipOffset, bandMid);
      ctx.closePath();
      ctx.fill();
    }

    // Top & bottom pin-stripe accent rules
    ctx.fillStyle = 'rgba(246, 244, 238, 0.80)';
    ctx.fillRect(0, bandTop - 11, size, 5);
    ctx.fillStyle = 'rgba(242, 102, 24, 0.82)';
    ctx.fillRect(0, bandBot + 6, size, 5);

    // Distressed scuffs/chips so the wood plank seams and grain show through the paint
    const scuffRng = createRng(seed + 777);
    ctx.globalCompositeOperation = 'source-atop';
    for (let s = 0; s < 520; s++) {
      const sx = scuffRng() * size;
      const sy = bandTop - 12 + scuffRng() * (bandBot - bandTop + 24);
      const sw = 2 + scuffRng() * 14;
      const sh = 1 + scuffRng() * 4;
      ctx.fillStyle = `rgba(92, 74, 56, ${(0.12 + scuffRng() * 0.34).toFixed(2)})`;
      ctx.fillRect(sx, sy, sw, sh);
    }

    ctx.restore();

    // Slightly punch plank seam grooves back over the stencil paint so slats read crisp
    ctx.save();
    for (let p = 1; p < plankCount; p++) {
      const py = (p / plankCount) * size;
      if (py < bandBot + 24) {
        ctx.fillStyle = 'rgba(22, 17, 13, 0.78)';
        ctx.fillRect(0, py - 2.5, size, 5);
      }
    }
    ctx.restore();

    // Slightly lower roughness on painted chevron region (semi-matte acrylic stencil)
    const yStart = Math.max(0, Math.floor(bandTop - 10));
    const yEnd = Math.min(size - 1, Math.ceil(bandBot + 10));
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        roughField[idx] = Math.min(roughField[idx], 0.70);
      }
    }
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace || '';
  map.anisotropy = 8;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.needsUpdate = true;

  const normalMap = buildSobelNormalTexture(THREE, heightField, size, size, 2.8, false, false);
  normalMap.anisotropy = 8;

  const roughnessMap = buildScalarTexture(THREE, roughField, size, size);
  roughnessMap.anisotropy = 4;

  return { map, normalMap, roughnessMap };
}

/**
 * Procedural PBR Texture 2: Rough-sawn structural buttress timber (512x512)
 */
function createButtressTimberPBR(THREE, seed = 20261231) {
  const size = 512;
  const rng = createRng(seed + 303);
  const noiseA = createWrappedNoise(64, seed + 89);
  const noiseB = createWrappedNoise(64, seed + 131);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const heightField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  const knots = Array.from({ length: 4 }, () => ({
    u: rng(),
    v: rng(),
    r: 0.03 + rng() * 0.04,
  }));

  for (let y = 0; y < size; y++) {
    const v = y / size;
    // Slight saw-kerf band modulation perpendicular to grain
    const sawKerf = 0.5 + 0.5 * Math.sin(v * 92 * Math.PI * 2 + noiseA(0.1, v, 8) * 1.4);
    const dampBase = smoothstep(0.32, 0.0, 1.0 - v);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = (noiseA(u, v, 6) - 0.5) * 0.12;
      const fine = noiseB(u * 2.0, v * 0.6, 20);
      const grain = 0.5 + 0.5 * Math.sin((u + warp) * 26 * Math.PI * 2 + fine * 1.8);
      const fiber = grain * 0.62 + fine * 0.38;

      let knotDark = 0;
      for (const kn of knots) {
        const du = Math.min(Math.abs(u - kn.u), 1 - Math.abs(u - kn.u)) / kn.r;
        const dv = Math.min(Math.abs(v - kn.v), 1 - Math.abs(v - kn.v)) / (kn.r * 1.8);
        const d2 = du * du + dv * dv;
        if (d2 < 1.8) knotDark = Math.max(knotDark, Math.exp(-d2 * 1.6) * 0.45);
      }

      let r = 98 + (fiber - 0.5) * 34 - sawKerf * 10;
      let g = 77 + (fiber - 0.5) * 26 - sawKerf * 8;
      let b = 56 + (fiber - 0.5) * 20 - sawKerf * 6;

      // Subtle damp darkening and olive moss tint near bottom
      r = r * (1 - knotDark) * (1 - dampBase * 0.28);
      g = (g * (1 - knotDark) + dampBase * 10) * (1 - dampBase * 0.22);
      b = b * (1 - knotDark) * (1 - dampBase * 0.30);

      const idx = y * size + x;
      heightField[idx] = clamp(0.5 + (fiber - 0.5) * 0.35 - sawKerf * 0.12 - knotDark * 0.2, 0, 1);
      roughField[idx] = clamp(0.84 + (1 - fiber) * 0.10 + sawKerf * 0.04, 0.72, 0.98);

      const p4 = idx * 4;
      data[p4] = clamp(Math.round(r), 0, 255);
      data[p4 + 1] = clamp(Math.round(g), 0, 255);
      data[p4 + 2] = clamp(Math.round(b), 0, 255);
      data[p4 + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace || '';
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const normalMap = buildSobelNormalTexture(THREE, heightField, size, size, 2.2, true, true);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;

  const roughnessMap = buildScalarTexture(THREE, roughField, size, size);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, normalMap, roughnessMap };
}

/**
 * Procedural PBR Texture 3: Galvanized / oxidized steel bracket texture (256x256)
 */
function createSteelBracketPBR(THREE, seed = 20261231) {
  const size = 256;
  const noiseA = createWrappedNoise(32, seed + 401);
  const noiseB = createWrappedNoise(64, seed + 433);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const metalField = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Zinc spangle crystals + brushed lines
      const spangle = noiseA(u, v, 14);
      const fine = noiseB(u, v, 36);
      const brush = noiseB(u * 0.4, v * 4.0, 24);
      const rustMask = smoothstep(0.68, 0.90, noiseA(u + 0.3, v + 0.7, 9) * 0.7 + fine * 0.3);

      let r = 158 + (spangle - 0.5) * 42 + (brush - 0.5) * 14;
      let g = 164 + (spangle - 0.5) * 40 + (brush - 0.5) * 14;
      let b = 170 + (spangle - 0.5) * 38 + (brush - 0.5) * 14;

      // Oxidized rust speckling
      r = r + (116 - r) * rustMask;
      g = g + (72 - g) * rustMask;
      b = b + (48 - b) * rustMask;

      const idx = y * size + x;
      metalField[idx] = clamp(0.88 - rustMask * 0.68 - (1 - spangle) * 0.08, 0.16, 0.96);
      roughField[idx] = clamp(0.36 + rustMask * 0.46 + (1 - spangle) * 0.10, 0.28, 0.88);

      const p4 = idx * 4;
      data[p4] = clamp(Math.round(r), 0, 255);
      data[p4 + 1] = clamp(Math.round(g), 0, 255);
      data[p4 + 2] = clamp(Math.round(b), 0, 255);
      data[p4 + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace || '';
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const metalnessMap = buildScalarTexture(THREE, metalField, size, size);
  metalnessMap.wrapS = THREE.RepeatWrapping;
  metalnessMap.wrapT = THREE.RepeatWrapping;

  const roughnessMap = buildScalarTexture(THREE, roughField, size, size);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;

  return { map, metalnessMap, roughnessMap };
}

/**
 * Compute world-space point on the sweeping right-hand arc.
 * At phi = 0: origin (0, 0, 0), forward tangent = (0, 0, 1) (+Z).
 * Turning right curves toward -X as Z increases.
 * Outward bank rises toward +X (left/outside of right-hand turn).
 */
function evalWallFrame(R, phi, s, bankRad, radialExtra = 0) {
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const cosB = Math.cos(bankRad);
  const sinB = Math.sin(bankRad);

  const rOut = R + s * cosB + radialExtra;
  const x = -R + rOut * cosP;
  const y = s * sinB;
  const z = rOut * sinP;

  // Inward surface normal (points toward rider / center of turn & upward)
  const nx = -sinB * cosP;
  const ny = cosB;
  const nz = -sinB * sinP;

  // Up-the-wall tangent
  const ux = cosB * cosP;
  const uy = sinB;
  const uz = cosB * sinP;

  // Forward arc tangent
  const tx = -sinP;
  const ty = 0;
  const tz = cosP;

  return { x, y, z, nx, ny, nz, ux, uy, uz, tx, ty, tz };
}

/**
 * Build a true 3D curved beveled timber plank BufferGeometry along the arc.
 */
function buildCurvedPlankGeometry(THREE, {
  R,
  arcAngleRad,
  arcSegments,
  s0,
  s1,
  bankRad,
  thickness,
  bevelSize,
  radialOffset = 0,
  v0,
  v1,
}) {
  const positions = [];
  const uvs = [];
  const indices = [];

  // Cross-section profile (counter-clockwise looking along +T):
  // Starting at bottom-back -> bottom-front-bevel -> front-face -> top-front-bevel -> top-back
  // Local coords: (s, n) where n = 0 is riding surface, n = -thickness is back face
  const b = Math.min(bevelSize, (s1 - s0) * 0.28, thickness * 0.35);
  const profile = [
    { s: s0, n: -thickness, v: v0 },       // 0 bottom back
    { s: s0, n: -b, v: v0 },               // 1 bottom bevel start
    { s: s0 + b, n: 0, v: v0 },            // 2 front lower edge
    { s: s1 - b, n: 0, v: v1 },            // 3 front upper edge
    { s: s1, n: -b, v: v1 },               // 4 top bevel end
    { s: s1, n: -thickness, v: v1 },       // 5 top back
  ];

  // Add side rings along arc for smooth curved face
  const ringCount = arcSegments + 1;
  const profLen = profile.length;

  for (let i = 0; i < ringCount; i++) {
    const u = i / arcSegments;
    const phi = u * arcAngleRad;

    for (let k = 0; k < profLen; k++) {
      const pt = profile[k];
      const f = evalWallFrame(R, phi, pt.s, bankRad, radialOffset);
      positions.push(
        f.x + f.nx * pt.n,
        f.y + f.ny * pt.n,
        f.z + f.nz * pt.n
      );
      uvs.push(u, pt.v);
    }
  }

  // Side faces connecting rings
  for (let i = 0; i < arcSegments; i++) {
    const r0 = i * profLen;
    const r1 = (i + 1) * profLen;
    for (let k = 0; k < profLen; k++) {
      const kNext = (k + 1) % profLen;
      const a = r0 + k;
      const bIdx = r1 + k;
      const c = r1 + kNext;
      const d = r0 + kNext;
      // Outward winding matches T x profileEdge
      indices.push(a, bIdx, c, a, c, d);
    }
  }

  // Start cap (u = 0, facing -T)
  const capStartBase = positions.length / 3;
  for (let k = 0; k < profLen; k++) {
    const pt = profile[k];
    const f = evalWallFrame(R, 0, pt.s, bankRad, radialOffset);
    positions.push(f.x + f.nx * pt.n, f.y + f.ny * pt.n, f.z + f.nz * pt.n);
    uvs.push(pt.n / thickness * 0.08 + 0.08, pt.v);
  }
  indices.push(
    capStartBase + 0, capStartBase + 1, capStartBase + 2,
    capStartBase + 0, capStartBase + 2, capStartBase + 3,
    capStartBase + 0, capStartBase + 3, capStartBase + 4,
    capStartBase + 0, capStartBase + 4, capStartBase + 5
  );

  // End cap (u = 1, facing +T)
  const capEndBase = positions.length / 3;
  for (let k = 0; k < profLen; k++) {
    const pt = profile[k];
    const f = evalWallFrame(R, arcAngleRad, pt.s, bankRad, radialOffset);
    positions.push(f.x + f.nx * pt.n, f.y + f.ny * pt.n, f.z + f.nz * pt.n);
    uvs.push(pt.n / thickness * 0.08 + 0.08, pt.v);
  }
  indices.push(
    capEndBase + 0, capEndBase + 2, capEndBase + 1,
    capEndBase + 0, capEndBase + 3, capEndBase + 2,
    capEndBase + 0, capEndBase + 4, capEndBase + 3,
    capEndBase + 0, capEndBase + 5, capEndBase + 4
  );

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Helper to create a timber beam stretched cleanly between two 3D points.
 */
function createBeamBetween(THREE, pA, pB, width, depth, material) {
  const dir = new THREE.Vector3().subVectors(pB, pA);
  const len = dir.length();
  const geom = new THREE.BoxGeometry(width, len, depth);
  const mesh = new THREE.Mesh(geom, material);
  mesh.position.copy(pA).addScaledVector(dir, 0.5);
  const up = new THREE.Vector3(0, 1, 0);
  if (len > 1e-5) {
    mesh.quaternion.setFromUnitVectors(up, dir.clone().normalize());
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Helper to orient a Box/beam whose local Y runs along pA->pB and local X aligns with hintX.
 */
function createOrientedBeam(THREE, pA, pB, sizeX, sizeZ, hintX, material) {
  const dir = new THREE.Vector3().subVectors(pB, pA);
  const len = dir.length();
  const yAxis = dir.clone().normalize();
  const zAxis = new THREE.Vector3().crossVectors(hintX, yAxis).normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();

  const geom = new THREE.BoxGeometry(sizeX, len, sizeZ);
  // Tile UVs gently along length so wood grain stretches naturally
  const uv = geom.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, uv.getY(i) * Math.max(0.5, len * 0.65));
  }
  uv.needsUpdate = true;

  const mesh = new THREE.Mesh(geom, material);
  mesh.position.copy(pA).addScaledVector(dir, 0.5);
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  mesh.quaternion.setFromRotationMatrix(basis);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Main factory: createTrailWallRide(THREE, options = {})
 * @param {object} THREE
 * @param {object} [options]
 * @returns {{ group: THREE.Group, variants: { woodenWallRide: THREE.Group }, bounds: THREE.Box3, dispose: () => void }}
 */
export function createTrailWallRide(THREE, options = {}) {
  const arcLength = options.arcLength ?? 5.6;
  const arcAngleDeg = options.arcAngleDeg ?? 45;
  const wallHeight = options.wallHeight ?? 2.15; // Riding face slope height along the wall
  const bankAngleDeg = options.bankAngleDeg ?? 56;
  const skirtBottomY = options.skirtBottomY ?? -0.30;
  const plankCount = options.plankCount ?? 22;
  const buttressCount = options.buttressCount ?? 7;
  const arcSegments = options.arcSegments ?? 28;
  const seed = options.seed ?? 20261231;

  const arcAngleRad = arcAngleDeg * DEG2RAD;
  const bankRad = bankAngleDeg * DEG2RAD;
  const R = arcLength / arcAngleRad; // ~7.1301m

  const rng = createRng(seed);

  // Track resources for clean disposal
  const geometries = [];
  const materials = [];
  const textures = [];

  const trackGeom = (g) => {
    geometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    materials.push(m);
    return m;
  };
  const trackTex = (t) => {
    textures.push(t);
    return t;
  };

  // --- Procedural PBR Materials ---
  const plankPBR = createWallPlankPBR(THREE, {
    plankCount,
    seed,
    showChevrons: options.showChevrons !== false,
    showSkidMarks: options.showSkidMarks !== false,
  });
  trackTex(plankPBR.map);
  trackTex(plankPBR.normalMap);
  trackTex(plankPBR.roughnessMap);

  const plankMat = trackMat(new THREE.MeshStandardMaterial({
    map: plankPBR.map,
    normalMap: plankPBR.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: plankPBR.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  }));

  const buttressPBR = createButtressTimberPBR(THREE, seed);
  trackTex(buttressPBR.map);
  trackTex(buttressPBR.normalMap);
  trackTex(buttressPBR.roughnessMap);

  const timberMat = trackMat(new THREE.MeshStandardMaterial({
    map: buttressPBR.map,
    normalMap: buttressPBR.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: buttressPBR.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  }));

  const steelPBR = createSteelBracketPBR(THREE, seed);
  trackTex(steelPBR.map);
  trackTex(steelPBR.metalnessMap);
  trackTex(steelPBR.roughnessMap);

  const steelMat = trackMat(new THREE.MeshStandardMaterial({
    map: steelPBR.map,
    metalnessMap: steelPBR.metalnessMap,
    roughnessMap: steelPBR.roughnessMap,
    metalness: 1.0,
    roughness: 1.0,
  }));

  const boltMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x9aa2a8,
    metalness: 0.88,
    roughness: 0.34,
  }));

  // --- Root groups ---
  const group = new THREE.Group();
  group.name = 'TrailWallRideRoot';

  const woodenWallRide = new THREE.Group();
  woodenWallRide.name = 'WoodenWallRide';
  group.add(woodenWallRide);

  // --- 1. Riding Surface: 22 Beveled Curved Timber Deck Planks ---
  const planksGroup = new THREE.Group();
  planksGroup.name = 'DeckPlanks';
  woodenWallRide.add(planksGroup);

  const pitch = wallHeight / plankCount;
  const gap = pitch * 0.088; // ~8.6mm crisp air gap between planks
  const plankThickness = 0.044;
  const plankBevel = 0.008;

  for (let i = 0; i < plankCount; i++) {
    const s0 = i * pitch + gap * 0.5;
    const s1 = (i + 1) * pitch - gap * 0.5;
    const jitterN = (rng() - 0.5) * 0.004; // Subtle hand-built timber variance

    const v0 = (i + 0.04) / plankCount;
    const v1 = (i + 0.96) / plankCount;

    const geom = trackGeom(buildCurvedPlankGeometry(THREE, {
      R,
      arcAngleRad,
      arcSegments,
      s0,
      s1,
      bankRad,
      thickness: plankThickness,
      bevelSize: plankBevel,
      radialOffset: jitterN,
      v0,
      v1,
    }));

    const mesh = new THREE.Mesh(geom, plankMat);
    mesh.name = `WallPlank_${String(i + 1).padStart(2, '0')}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    planksGroup.add(mesh);
  }

  // --- 2. Bottom Transition Skirt (embedded down to y = -0.30m) ---
  const skirtGroup = new THREE.Group();
  skirtGroup.name = 'BottomTransitionSkirt';
  woodenWallRide.add(skirtGroup);

  const skirtCount = 4;
  const skirtSlopeLen = Math.abs(skirtBottomY) / Math.sin(bankRad); // projects down to y = -0.30m
  const skirtPitch = skirtSlopeLen / skirtCount;

  for (let i = 0; i < skirtCount; i++) {
    const s0 = -skirtSlopeLen + i * skirtPitch + 0.004;
    const s1 = -skirtSlopeLen + (i + 1) * skirtPitch - 0.004;
    const geom = trackGeom(buildCurvedPlankGeometry(THREE, {
      R,
      arcAngleRad,
      arcSegments,
      s0,
      s1,
      bankRad,
      thickness: 0.052,
      bevelSize: 0.007,
      radialOffset: -0.002,
      v0: 0.02,
      v1: 0.09,
    }));
    const mesh = new THREE.Mesh(geom, plankMat);
    mesh.name = `SkirtPlank_${i + 1}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    skirtGroup.add(mesh);
  }

  // --- 3. Top Cap Rail / Coping Beam ---
  const capGeom = trackGeom(buildCurvedPlankGeometry(THREE, {
    R,
    arcAngleRad,
    arcSegments,
    s0: wallHeight - 0.008,
    s1: wallHeight + 0.068,
    bankRad,
    thickness: 0.145,
    bevelSize: 0.012,
    radialOffset: 0.012,
    v0: 0.12,
    v1: 0.16,
  }));
  const capMesh = new THREE.Mesh(capGeom, timberMat);
  capMesh.name = 'TopCapRail';
  capMesh.castShadow = true;
  capMesh.receiveShadow = true;
  woodenWallRide.add(capMesh);

  // --- 4. Structural Frame: 7 Curved A-Frame Buttresses + Cross-Bracing + Hardware ---
  const frameGroup = new THREE.Group();
  frameGroup.name = 'StructuralFrame';
  woodenWallRide.add(frameGroup);

  const buttressNodes = [];
  const bracketTransforms = [];
  const boltTransforms = [];

  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);

  const addBracket = (pos, basisMatrix, scaleX = 1, scaleY = 1, scaleZ = 1) => {
    dummy.position.copy(pos);
    dummy.quaternion.setFromRotationMatrix(basisMatrix);
    dummy.scale.set(scaleX, scaleY, scaleZ);
    dummy.updateMatrix();
    bracketTransforms.push(dummy.matrix.clone());
  };

  const addBolt = (pos, normalDir) => {
    dummy.position.copy(pos);
    dummy.quaternion.setFromUnitVectors(upVec, normalDir.clone().normalize());
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    boltTransforms.push(dummy.matrix.clone());
  };

  const frameBackDepth = 0.044; // plank thickness
  const stringerDepth = 0.135;
  const stringerWidth = 0.105;
  const sillTopY = -0.17;
  const sillBottomY = skirtBottomY; // -0.30m
  const sillMidY = (sillTopY + sillBottomY) * 0.5;
  const rearLegGroundOffset = 1.48; // how far behind bottom edge the rear A-frame leg lands

  for (let i = 0; i < buttressCount; i++) {
    const u = i / (buttressCount - 1);
    const phi = u * arcAngleRad;
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi);

    const outDir = new THREE.Vector3(cosP, 0, sinP);       // Radial outward (behind wall)
    const tangDir = new THREE.Vector3(-sinP, 0, cosP);     // Forward along arc

    // Frame points along the centerline of the front sloped stringer
    const stringerCenterOff = -(frameBackDepth + stringerDepth * 0.5);
    const fBot = evalWallFrame(R, phi, -skirtSlopeLen * 0.85, bankRad, 0);
    const fTop = evalWallFrame(R, phi, wallHeight - 0.08, bankRad, 0);
    const fMid = evalWallFrame(R, phi, wallHeight * 0.50, bankRad, 0);
    const fLowPurlin = evalWallFrame(R, phi, wallHeight * 0.25, bankRad, 0);
    const fHighPurlin = evalWallFrame(R, phi, wallHeight * 0.78, bankRad, 0);

    const pFrontBot = new THREE.Vector3(
      fBot.x + fBot.nx * stringerCenterOff,
      sillTopY,
      fBot.z + fBot.nz * stringerCenterOff
    );
    const pFrontTop = new THREE.Vector3(
      fTop.x + fTop.nx * stringerCenterOff,
      fTop.y + fTop.ny * stringerCenterOff,
      fTop.z + fTop.nz * stringerCenterOff
    );
    const pFrontMid = new THREE.Vector3(
      fMid.x + fMid.nx * stringerCenterOff,
      fMid.y + fMid.ny * stringerCenterOff,
      fMid.z + fMid.nz * stringerCenterOff
    );
    const pPurlinLow = new THREE.Vector3(
      fLowPurlin.x + fLowPurlin.nx * stringerCenterOff,
      fLowPurlin.y + fLowPurlin.ny * stringerCenterOff,
      fLowPurlin.z + fLowPurlin.nz * stringerCenterOff
    );
    const pPurlinHigh = new THREE.Vector3(
      fHighPurlin.x + fHighPurlin.nx * stringerCenterOff,
      fHighPurlin.y + fHighPurlin.ny * stringerCenterOff,
      fHighPurlin.z + fHighPurlin.nz * stringerCenterOff
    );

    // Rear leg anchors out on the ground sill beam
    const baseZero = evalWallFrame(R, phi, 0, bankRad, 0);
    const pRearBot = new THREE.Vector3(baseZero.x, sillTopY, baseZero.z)
      .addScaledVector(outDir, rearLegGroundOffset);
    const pSillFront = new THREE.Vector3(pFrontBot.x, sillMidY, pFrontBot.z)
      .addScaledVector(outDir, -0.10);
    const pSillRear = new THREE.Vector3(pRearBot.x, sillMidY, pRearBot.z)
      .addScaledVector(outDir, 0.14);

    // Rear compression leg connects upper apex slightly below top cap to rear sill
    const pRearTop = pFrontTop.clone().addScaledVector(outDir, 0.04);
    pRearTop.y -= 0.06;

    // Horizontal intermediate tie beam from front stringer midpoint to rear leg
    const tieT = (pFrontMid.y - pRearBot.y) / (pRearTop.y - pRearBot.y);
    const pRearMid = new THREE.Vector3().lerpVectors(pRearBot, pRearTop, clamp(tieT, 0.15, 0.85));
    const pTieFront = pFrontMid.clone();
    const pTieRear = new THREE.Vector3(pRearMid.x, pFrontMid.y, pRearMid.z);

    // Internal vertical knee post connecting sill to midpoint of tie beam
    const pKneeBot = new THREE.Vector3(
      (pFrontBot.x + pRearBot.x) * 0.52,
      sillTopY,
      (pFrontBot.z + pRearBot.z) * 0.52
    );
    const pKneeTop = new THREE.Vector3(pKneeBot.x, pTieFront.y, pKneeBot.z);

    const bGroup = new THREE.Group();
    bGroup.name = `Buttress_${i + 1}`;

    // Front sloped stringer
    const frontStr = createOrientedBeam(THREE, pFrontBot, pFrontTop, stringerWidth, stringerDepth, tangDir, timberMat);
    trackGeom(frontStr.geometry);
    bGroup.add(frontStr);

    // Rear compression leg
    const rearLeg = createOrientedBeam(THREE, pRearBot, pRearTop, 0.105, 0.125, tangDir, timberMat);
    trackGeom(rearLeg.geometry);
    bGroup.add(rearLeg);

    // Ground sill beam (embedded flush y=-0.30 to -0.17)
    const sillBeam = createOrientedBeam(THREE, pSillFront, pSillRear, 0.135, 0.130, tangDir, timberMat);
    trackGeom(sillBeam.geometry);
    bGroup.add(sillBeam);

    // Horizontal tie beam
    const tieBeam = createOrientedBeam(THREE, pTieFront, pTieRear, 0.092, 0.102, tangDir, timberMat);
    trackGeom(tieBeam.geometry);
    bGroup.add(tieBeam);

    // Internal knee post
    const kneePost = createOrientedBeam(THREE, pKneeBot, pKneeTop, 0.088, 0.095, tangDir, timberMat);
    trackGeom(kneePost.geometry);
    bGroup.add(kneePost);

    // Anchor stakes protruding slightly from ends of sill
    const stakeA = createBeamBetween(
      THREE,
      pSillRear.clone().add(new THREE.Vector3(0, -0.08, 0)).addScaledVector(outDir, 0.04),
      pSillRear.clone().add(new THREE.Vector3(0, 0.14, 0)).addScaledVector(outDir, 0.04),
      0.068,
      0.068,
      timberMat
    );
    trackGeom(stakeA.geometry);
    bGroup.add(stakeA);

    frameGroup.add(bGroup);

    // Basis matrix aligned with local frame (X = tangDir, Y = up, Z = outDir)
    const localBasis = new THREE.Matrix4().makeBasis(tangDir, upVec, outDir);

    // Galvanized steel L-brackets at major joints
    const frontSillCorner = pFrontBot.clone().add(new THREE.Vector3(0, 0.045, 0)).addScaledVector(outDir, 0.065);
    addBracket(frontSillCorner, localBasis, 1.0, 1.0, 1.0);

    const rearSillCorner = pRearBot.clone().add(new THREE.Vector3(0, 0.045, 0)).addScaledVector(outDir, -0.055);
    addBracket(rearSillCorner, localBasis, 1.0, 1.0, -1.0);

    const apexJoint = pRearTop.clone().addScaledVector(outDir, -0.025).add(new THREE.Vector3(0, -0.055, 0));
    addBracket(apexJoint, localBasis, 1.05, 1.05, 1.0);

    const tieFrontJoint = pTieFront.clone().addScaledVector(outDir, 0.06);
    addBracket(tieFrontJoint, localBasis, 0.9, 0.85, 1.0);

    const tieRearJoint = pTieRear.clone().addScaledVector(outDir, -0.06);
    addBracket(tieRearJoint, localBasis, 0.9, 0.85, -1.0);

    // Carriage bolt heads protruding on both sides (+tangDir and -tangDir) of key timber joints
    const boltJoints = [
      pFrontBot.clone().add(new THREE.Vector3(0, 0.09, 0)),
      pRearBot.clone().add(new THREE.Vector3(0, 0.09, 0)),
      pRearTop.clone().add(new THREE.Vector3(0, -0.07, 0)),
      pTieFront.clone().addScaledVector(outDir, 0.04),
      pTieRear.clone().addScaledVector(outDir, -0.04),
      pKneeTop.clone(),
      pKneeBot.clone().add(new THREE.Vector3(0, 0.05, 0)),
    ];

    for (const bp of boltJoints) {
      addBolt(bp.clone().addScaledVector(tangDir, 0.062), tangDir);
      addBolt(bp.clone().addScaledVector(tangDir, -0.062), tangDir.clone().negate());
    }

    // Store nodes for cross-bracing & purlins
    buttressNodes.push({
      pPurlinLow,
      pPurlinHigh,
      pRearBot: pRearBot.clone().add(new THREE.Vector3(0, 0.14, 0)),
      pRearMid: pRearMid.clone(),
      pRearTop: pRearTop.clone().add(new THREE.Vector3(0, -0.14, 0)),
      pTieRear,
    });
  }

  // --- 5. Longitudinal Back Purlins & Diagonal X Cross-Bracing Struts ---
  for (let i = 0; i < buttressCount - 1; i++) {
    const a = buttressNodes[i];
    const b = buttressNodes[i + 1];

    // Lower & upper rear purlin rails tying A-frames together
    const lowRail = createBeamBetween(THREE, a.pPurlinLow, b.pPurlinLow, 0.088, 0.095, timberMat);
    trackGeom(lowRail.geometry);
    frameGroup.add(lowRail);

    const highRail = createBeamBetween(THREE, a.pPurlinHigh, b.pPurlinHigh, 0.088, 0.095, timberMat);
    trackGeom(highRail.geometry);
    frameGroup.add(highRail);

    const rearMidRail = createBeamBetween(THREE, a.pRearMid, b.pRearMid, 0.085, 0.085, timberMat);
    trackGeom(rearMidRail.geometry);
    frameGroup.add(rearMidRail);

    // Lower rear bay X-bracing
    const xLow1 = createBeamBetween(THREE, a.pRearBot, b.pRearMid, 0.064, 0.072, timberMat);
    const xLow2 = createBeamBetween(THREE, a.pRearMid, b.pRearBot, 0.064, 0.072, timberMat);
    trackGeom(xLow1.geometry);
    trackGeom(xLow2.geometry);
    frameGroup.add(xLow1, xLow2);

    // Upper rear bay X-bracing
    const xHi1 = createBeamBetween(THREE, a.pRearMid, b.pRearTop, 0.060, 0.068, timberMat);
    const xHi2 = createBeamBetween(THREE, a.pRearTop, b.pRearMid, 0.060, 0.068, timberMat);
    trackGeom(xHi1.geometry);
    trackGeom(xHi2.geometry);
    frameGroup.add(xHi1, xHi2);
  }

  // --- 6. Instanced Galvanized Steel L-Brackets & Carriage Bolt Heads ---
  const lBracketGroup = new THREE.Group();
  lBracketGroup.name = 'GalvanizedSteelHardware';
  woodenWallRide.add(lBracketGroup);

  // Two-flange L-bracket geometry built as vertical + horizontal merged plates
  const flangeH = 0.13;
  const flangeL = 0.13;
  const flangeW = 0.116;
  const flangeT = 0.008;

  const vFlangeGeom = trackGeom(new THREE.BoxGeometry(flangeW, flangeH, flangeT));
  vFlangeGeom.translate(0, flangeH * 0.5 - 0.01, flangeT * 0.5);

  const hFlangeGeom = trackGeom(new THREE.BoxGeometry(flangeW, flangeT, flangeL));
  hFlangeGeom.translate(0, -flangeT * 0.5, flangeL * 0.5);

  const vInst = new THREE.InstancedMesh(vFlangeGeom, steelMat, bracketTransforms.length);
  const hInst = new THREE.InstancedMesh(hFlangeGeom, steelMat, bracketTransforms.length);
  vInst.name = 'SteelLBrackets_VerticalFlange';
  hInst.name = 'SteelLBrackets_HorizontalFlange';
  vInst.castShadow = true;
  vInst.receiveShadow = true;
  hInst.castShadow = true;
  hInst.receiveShadow = true;

  for (let i = 0; i < bracketTransforms.length; i++) {
    vInst.setMatrixAt(i, bracketTransforms[i]);
    hInst.setMatrixAt(i, bracketTransforms[i]);
  }
  vInst.instanceMatrix.needsUpdate = true;
  hInst.instanceMatrix.needsUpdate = true;
  lBracketGroup.add(vInst, hInst);

  // Domed carriage bolt heads
  const boltGeom = trackGeom(new THREE.SphereGeometry(0.014, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const washerGeom = trackGeom(new THREE.CylinderGeometry(0.020, 0.020, 0.005, 8));

  const boltInst = new THREE.InstancedMesh(boltGeom, boltMat, boltTransforms.length);
  const washerInst = new THREE.InstancedMesh(washerGeom, steelMat, boltTransforms.length);
  boltInst.name = 'CarriageBoltHeads';
  washerInst.name = 'CarriageBoltWashers';
  boltInst.castShadow = true;
  boltInst.receiveShadow = true;
  washerInst.castShadow = true;
  washerInst.receiveShadow = true;

  for (let i = 0; i < boltTransforms.length; i++) {
    boltInst.setMatrixAt(i, boltTransforms[i]);
    washerInst.setMatrixAt(i, boltTransforms[i]);
  }
  boltInst.instanceMatrix.needsUpdate = true;
  washerInst.instanceMatrix.needsUpdate = true;
  lBracketGroup.add(boltInst, washerInst);

  // --- 7. Compute exact world bounds ---
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);

  // --- Dispose helper ---
  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  };

  return {
    group,
    variants: { woodenWallRide },
    bounds,
    dispose,
  };
}
