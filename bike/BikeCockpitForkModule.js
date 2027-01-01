// BikeCockpitForkModule.js
// Hyper-detailed First-Person View (FPV) Cockpit & Dual-Crown DH Fork Module
// Compatible with Three.js r180+ (ES Modules, zero external asset URLs)

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

const HEAD_ANGLE_RAD = (63 * Math.PI) / 180; // 63° slack DH head angle
const STEER_TILT_X = -(Math.PI / 2 - HEAD_ANGLE_RAD); // -27° = -0.471238898 rad

// Exact shared anchor coordinates (meters, right-handed Y-up, +Z forward, +X rider left)
const LOWER_CROWN_WORLD = { x: 0, y: 0.848, z: 0.345 };
const FORK_LEG_X = 0.072; // 144mm center-to-center; 110mm hub inner face at ±0.055
const STANCHION_Z_LOCAL = 0.046; // Offset along dir_fwd -> maps axle to (0, 0.370, 0.640)
const UPPER_CROWN_Y_LOCAL = 0.135; // Maps to (0, 0.968, 0.284)
const AXLE_Y_LOCAL = -0.560; // Maps to (0, 0.370, 0.640)
const MAX_FORK_TRAVEL = 0.200; // Smooth compression travel along local +Y (200mm visible stroke)

// Handlebar clamp center (0, 1.022, +0.305) expressed in steerPivot local space:
// dx = 0, dy = +0.174, dz = -0.040
// y_local = 0.174 * cos(-27°) + (-0.040) * sin(-27°) = +0.1732
// z_local = 0.174 * (-sin(-27°)) + (-0.040) * cos(-27°) = +0.0434
const BAR_CLAMP_LOCAL = { x: 0, y: 0.1732, z: 0.0434 };

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  return null;
}

function createCanvasTexture(THREE, canvas, { srgb = true, repeatX = 1, repeatY = 1, wrap = true } = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural Texture Generators (Zero External Assets)
// ---------------------------------------------------------------------------

function buildCarbonTextures(THREE) {
  const size = 256;
  const col = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (!col || !bump) return { map: null, bumpMap: null };

  const cc = col.getContext('2d');
  const bc = bump.getContext('2d');

  cc.fillStyle = '#242932';
  cc.fillRect(0, 0, size, size);
  bc.fillStyle = '#555555';
  bc.fillRect(0, 0, size, size);

  const cell = 16;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const ix = x / cell;
      const iy = y / cell;
      const phase = (ix + iy) % 4;
      const isWarp = phase < 2;

      const grad = isWarp
        ? cc.createLinearGradient(x, y, x + cell, y)
        : cc.createLinearGradient(x, y, x, y + cell);
      grad.addColorStop(0.0, isWarp ? '#222730' : '#2c323d');
      grad.addColorStop(0.5, isWarp ? '#444c59' : '#39414e');
      grad.addColorStop(1.0, isWarp ? '#222730' : '#252a34');
      cc.fillStyle = grad;
      cc.fillRect(x, y, cell, cell);

      // Subtle diagonal twill sheen lines
      cc.strokeStyle = 'rgba(255,255,255,0.035)';
      cc.lineWidth = 1;
      for (let s = 2; s < cell; s += 4) {
        cc.beginPath();
        if (isWarp) {
          cc.moveTo(x + s, y);
          cc.lineTo(x + s, y + cell);
        } else {
          cc.moveTo(x, y + s);
          cc.lineTo(x + cell, y + s);
        }
        cc.stroke();
      }

      const bGrad = isWarp
        ? bc.createLinearGradient(x, y, x + cell, y)
        : bc.createLinearGradient(x, y, x, y + cell);
      bGrad.addColorStop(0.0, '#404040');
      bGrad.addColorStop(0.5, isWarp ? '#d8d8d8' : '#a8a8a8');
      bGrad.addColorStop(1.0, '#404040');
      bc.fillStyle = bGrad;
      bc.fillRect(x, y, cell, cell);
    }
  }

  return {
    map: createCanvasTexture(THREE, col, { srgb: true, repeatX: 5, repeatY: 2 }),
    bumpMap: createCanvasTexture(THREE, bump, { srgb: false, repeatX: 5, repeatY: 2 }),
  };
}

function buildGripWaffleTextures(THREE) {
  const size = 256;
  const col = makeCanvas(size, size);
  const bump = makeCanvas(size, size);
  if (!col || !bump) return { map: null, bumpMap: null };

  const cc = col.getContext('2d');
  const bc = bump.getContext('2d');

  // Deep matte rubber base (lifted graphite so grips stay legible in deep shade)
  cc.fillStyle = '#262930';
  cc.fillRect(0, 0, size, size);
  bc.fillStyle = '#202020';
  bc.fillRect(0, 0, size, size);

  // Subtle rubber micro-grain
  for (let i = 0; i < 4000; i++) {
    const gx = Math.random() * size;
    const gy = Math.random() * size;
    const v = 36 + Math.floor(Math.random() * 16);
    cc.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
    cc.fillRect(gx, gy, 1.5, 1.5);
  }

  // Half-waffle ribs + diamond knurl pattern
  const half = size / 2;
  // Upper half: square waffle ribs
  for (let y = 0; y < half; y += 16) {
    for (let x = 0; x < size; x += 16) {
      cc.fillStyle = '#3a3f47';
      cc.fillRect(x + 2, y + 2, 12, 12);
      cc.fillStyle = '#1f2228';
      cc.fillRect(x + 4, y + 4, 8, 8);

      bc.fillStyle = '#e8e8e8';
      bc.fillRect(x + 2, y + 2, 12, 12);
      bc.fillStyle = '#1a1a1a';
      bc.fillRect(x + 4, y + 4, 8, 8);
    }
  }

  // Lower half: crisp diamond knurl pyramids
  const step = 12;
  for (let y = half; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const cx = x + step / 2;
      const cy = y + step / 2;
      cc.beginPath();
      cc.moveTo(cx, y + 1);
      cc.lineTo(x + step - 1, cy);
      cc.lineTo(cx, y + step - 1);
      cc.lineTo(x + 1, cy);
      cc.closePath();
      cc.fillStyle = '#3f444e';
      cc.fill();

      bc.beginPath();
      bc.moveTo(cx, y + 1);
      bc.lineTo(x + step - 1, cy);
      bc.lineTo(cx, y + step - 1);
      bc.lineTo(x + 1, cy);
      bc.closePath();
      bc.fillStyle = '#dedede';
      bc.fill();
    }
  }

  // Thin motorsport rose wear-channel accent ring line
  cc.fillStyle = 'rgba(217, 75, 128, 0.42)';
  cc.fillRect(0, half - 2, size, 4);

  return {
    map: createCanvasTexture(THREE, col, { srgb: true, repeatX: 4, repeatY: 2 }),
    bumpMap: createCanvasTexture(THREE, bump, { srgb: false, repeatX: 4, repeatY: 2 }),
  };
}

function buildKnurlBumpTexture(THREE, rx = 10, ry = 1) {
  const c = makeCanvas(128, 64);
  if (!c) return null;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#202020';
  ctx.fillRect(0, 0, 128, 64);
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = '#f0f0f0';
    ctx.fillRect(x, 0, 2, 64);
  }
  return createCanvasTexture(THREE, c, { srgb: false, repeatX: rx, repeatY: ry });
}

function buildBarClampMarkTexture(THREE) {
  const c = makeCanvas(512, 256);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // Dark matte carbon clamp background (lifted gunmetal-black for shade legibility)
  ctx.fillStyle = '#252a33';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle twill weave lines
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 2;
  for (let i = -256; i < 768; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
  }

  // Center alignment motorsport rose crosshair band
  ctx.fillStyle = '#e0558a';
  ctx.fillRect(253, 0, 6, 256);

  // Crisp white angle/degree tick marks along the clamp face
  ctx.strokeStyle = 'rgba(240,244,248,0.88)';
  ctx.lineWidth = 2.5;
  for (let i = -6; i <= 6; i++) {
    const x = 256 + i * 24;
    if (i === 0) continue;
    const h = i % 2 === 0 ? 44 : 26;
    ctx.beginPath();
    ctx.moveTo(x, 128 - h);
    ctx.lineTo(x, 128 + h);
    ctx.stroke();
  }

  // Side accent stripes & telemetry markings
  ctx.fillStyle = 'rgba(235, 240, 245, 0.88)';
  ctx.font = 'bold 26px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('800MM  ·  35Ø', 132, 82);
  ctx.fillText('25 RISE · 8° BS', 380, 82);

  ctx.fillStyle = '#e0558a';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('FACTORY CARBON', 132, 190);
  ctx.fillText('DH PRO SERIES', 380, 190);

  return createCanvasTexture(THREE, c, { srgb: true, wrap: false });
}

function buildForkLowerDecalTexture(THREE) {
  const c = makeCanvas(512, 512);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // Satin machined gunmetal-titanium lower base
  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0.0, '#3a414d');
  grad.addColorStop(0.35, '#4c5666');
  grad.addColorStop(0.65, '#566070');
  grad.addColorStop(1.0, '#343b46');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Diagonal racing stripes (motorsport rose + brushed silver)
  ctx.fillStyle = '#e862a8';
  ctx.beginPath();
  ctx.moveTo(0, 120);
  ctx.lineTo(512, 50);
  ctx.lineTo(512, 150);
  ctx.lineTo(0, 220);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#aeb6c2';
  ctx.beginPath();
  ctx.moveTo(0, 220);
  ctx.lineTo(512, 150);
  ctx.lineTo(512, 168);
  ctx.lineTo(0, 238);
  ctx.closePath();
  ctx.fill();

  // Bold "40" Factory numeral on outer side
  ctx.save();
  ctx.translate(256, 305);
  ctx.rotate(-0.12);
  ctx.fillStyle = '#181c22';
  ctx.font = 'italic 900 132px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('40', 0, 0);
  ctx.strokeStyle = '#e8edf2';
  ctx.lineWidth = 4;
  ctx.strokeText('40', 0, 0);
  ctx.restore();

  // Sub-label
  ctx.fillStyle = '#e8edf2';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FACTORY SERIES', 256, 405);
  ctx.fillStyle = '#e0558a';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('200MM · GRIP2', 256, 438);

  return createCanvasTexture(THREE, c, { srgb: true, wrap: false });
}

function buildFenderTexture(THREE) {
  const c = makeCanvas(512, 512);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // Deep carbon base (lifted gunmetal-black)
  ctx.fillStyle = '#232831';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle twill grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 3;
  for (let i = -512; i < 1024; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 512, 512);
    ctx.stroke();
  }

  // Center motorsport rose / brushed silver racing accent stripe
  ctx.fillStyle = '#e862a8';
  ctx.fillRect(236, 0, 40, 512);
  ctx.fillStyle = '#aeb6c2';
  ctx.fillRect(228, 0, 6, 512);
  ctx.fillRect(278, 0, 6, 512);

  // Subtle organic mud splatter speckles near front/rear edges
  const mudColors = ['rgba(68, 48, 30, 0.55)', 'rgba(86, 62, 38, 0.42)', 'rgba(42, 30, 19, 0.65)'];
  for (let i = 0; i < 160; i++) {
    const mx = Math.random() * 512;
    const my = Math.random() * 512;
    const mr = 1.5 + Math.random() * 7.5;
    ctx.fillStyle = mudColors[i % mudColors.length];
    ctx.beginPath();
    ctx.ellipse(mx, my, mr, mr * (0.6 + Math.random() * 0.8), Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  return createCanvasTexture(THREE, c, { srgb: true, wrap: false });
}

function buildNumberPlateTexture(THREE) {
  const c = makeCanvas(512, 384);
  if (!c) return null;
  const ctx = c.getContext('2d');

  // Carbon border outer frame
  ctx.fillStyle = '#181a1e';
  ctx.fillRect(0, 0, 512, 384);

  // Inner crisp race-white panel
  ctx.fillStyle = '#f4f6f8';
  ctx.beginPath();
  ctx.roundRect(22, 22, 468, 340, 26);
  ctx.fill();

  // Top dark motorsport header bar
  ctx.fillStyle = '#181d24';
  ctx.beginPath();
  ctx.roundRect(22, 22, 468, 72, [26, 26, 0, 0]);
  ctx.fill();

  // Motorsport rose diagonal slash accent
  ctx.fillStyle = '#e862a8';
  ctx.beginPath();
  ctx.moveTo(300, 22);
  ctx.lineTo(445, 22);
  ctx.lineTo(410, 94);
  ctx.lineTo(265, 94);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('WORLD CUP DH', 48, 68);

  // Giant bold #47 race number
  ctx.fillStyle = '#181d24';
  ctx.font = 'italic 900 218px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('47', 248, 228);

  // Metallic motorsport rose thin drop shadow echo
  ctx.strokeStyle = 'rgba(217, 75, 128, 0.85)';
  ctx.lineWidth = 5;
  ctx.strokeText('47', 248, 228);

  // Corner zip-tie hole indicators
  const holes = [
    [54, 128],
    [458, 128],
    [54, 308],
    [458, 308],
  ];
  ctx.fillStyle = '#25282e';
  for (const [hx, hy] of holes) {
    ctx.beginPath();
    ctx.arc(hx, hy, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Light realistic mud specks
  for (let i = 0; i < 65; i++) {
    ctx.fillStyle = `rgba(74, 52, 32, ${0.18 + Math.random() * 0.35})`;
    ctx.beginPath();
    ctx.arc(Math.random() * 512, 180 + Math.random() * 204, 1 + Math.random() * 4, 0, Math.PI * 2);
    ctx.fill();
  }

  return createCanvasTexture(THREE, c, { srgb: true, wrap: false });
}

function buildBraidedHoseBumpTexture(THREE) {
  const size = 128;
  const c = makeCanvas(size, size);
  if (!c) return null;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#383838';
  ctx.fillRect(0, 0, size, size);

  // Diagonal criss-cross polymer braid pattern
  const step = 16;
  ctx.lineWidth = 4;
  for (let i = -size; i < size * 2; i += step) {
    ctx.strokeStyle = '#d4d4d4';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.strokeStyle = '#9c9c9c';
    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }

  // Subtle dark center grooves
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#202020';
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i + step * 0.5, 0);
    ctx.lineTo(i + size + step * 0.5, size);
    ctx.stroke();
  }

  return createCanvasTexture(THREE, c, { srgb: false, repeatX: 28, repeatY: 2 });
}

function buildMudSplatterTexture(THREE) {
  const size = 512;
  const c = makeCanvas(size, size);
  if (!c) return null;
  const ctx = c.getContext('2d');

  ctx.clearRect(0, 0, size, size);

  // Seeded deterministic PRNG for consistent alpine mud splatter look
  let seed = 45017;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Base dusty alpine grime wash (heavier near bottom/edges)
  const wash = ctx.createLinearGradient(0, 0, 0, size);
  wash.addColorStop(0.0, 'rgba(62, 46, 30, 0.22)');
  wash.addColorStop(0.45, 'rgba(72, 54, 34, 0.36)');
  wash.addColorStop(1.0, 'rgba(48, 35, 22, 0.62)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, size, size);

  // Organic alpine mud streaks (trailing direction)
  const streakColors = [
    'rgba(46, 33, 20, 0.78)',
    'rgba(66, 48, 29, 0.66)',
    'rgba(88, 66, 42, 0.50)',
    'rgba(34, 24, 15, 0.82)',
  ];
  for (let i = 0; i < 140; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const sw = 3 + rand() * 14;
    const sh = 18 + rand() * 72;
    ctx.fillStyle = streakColors[Math.floor(rand() * streakColors.length)];
    ctx.beginPath();
    ctx.ellipse(sx, sy, sw * 0.5, sh * 0.5, (rand() - 0.5) * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }

  // Heavy dark loam clumps & radial splatter droplets
  for (let i = 0; i < 420; i++) {
    const mx = rand() * size;
    const my = rand() * size;
    const mr = 1.5 + Math.pow(rand(), 1.8) * 14;
    const shade = Math.floor(rand() * streakColors.length);
    ctx.fillStyle = streakColors[shade];
    ctx.beginPath();
    ctx.ellipse(
      mx,
      my,
      mr,
      mr * (0.55 + rand() * 0.9),
      rand() * Math.PI,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // Fine pale-tan alpine mineral dust grit specks
  for (let i = 0; i < 900; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gr = 0.8 + rand() * 2.2;
    const a = 0.18 + rand() * 0.36;
    ctx.fillStyle = `rgba(128, 102, 72, ${a.toFixed(2)})`;
    ctx.fillRect(gx, gy, gr, gr);
  }

  return createCanvasTexture(THREE, c, { srgb: true, repeatX: 1, repeatY: 1, wrap: true });
}


// ---------------------------------------------------------------------------
// Dynamic GPS Telemetry Screen (512x384 CanvasTexture)
// ---------------------------------------------------------------------------

function createTelemetryDisplay(THREE) {
  const width = 512;
  const height = 384;
  const canvas = makeCanvas(width, height);
  const ctx = canvas ? canvas.getContext('2d') : null;
  const texture = canvas ? createCanvasTexture(THREE, canvas, { srgb: true, wrap: false }) : null;

  let lastKey = '';
  const elevPoints = [];
  for (let i = 0; i < 24; i++) {
    const t = i / 23;
    const h = 0.88 - t * 0.72 + Math.sin(t * 14) * 0.055 + Math.cos(t * 7) * 0.03;
    elevPoints.push(Math.max(0.08, Math.min(0.95, h)));
  }

  function updateHUD(speedKmh = 48, gradePct = -18, gear = 5, rpm = 92, forkPct = 0.35, rearPct = 0.30) {
    if (!ctx || !texture) return;

    const spd = Math.round(speedKmh);
    const grd = Math.round(gradePct);
    const g = Math.max(1, Math.min(7, Math.round(gear)));
    const r = Math.round(rpm);
    const fKey = `${spd}|${grd}|${g}|${r}|${Math.round(forkPct * 20)}|${Math.round(rearPct * 20)}`;
    if (fKey === lastKey) return;
    lastKey = fKey;

    // Deep OLED background
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#070b10');
    bg.addColorStop(1, '#0b121b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle HUD grid lines
    ctx.strokeStyle = 'rgba(110, 175, 220, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 32; x < width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 48);
      ctx.lineTo(x, height - 16);
      ctx.stroke();
    }

    // Header status bar
    ctx.fillStyle = '#141a22';
    ctx.fillRect(0, 0, width, 44);
    ctx.fillStyle = '#e0558a';
    ctx.fillRect(0, 42, width, 2);

    ctx.fillStyle = '#6be3a8';
    ctx.beginPath();
    ctx.arc(22, 22, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d8e2ec';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('GPS 3D · DH ГОНКА', 38, 22);

    // Battery icon right side
    ctx.strokeStyle = '#9aa8b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(width - 66, 12, 40, 20);
    ctx.fillStyle = '#6be3a8';
    ctx.fillRect(width - 62, 16, 28, 12);
    ctx.fillStyle = '#9aa8b8';
    ctx.fillRect(width - 25, 17, 4, 10);

    // Giant crisp digital speed readout
    ctx.fillStyle = '#f3f6fa';
    ctx.font = '900 124px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(String(spd).padStart(2, '0'), 22, 162);

    ctx.fillStyle = '#e0558a';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('КМ/Ч', 194, 156);
    ctx.fillStyle = '#8b9aaa';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('СКОРОСТЬ', 194, 118);

    // Right column: Grade + Gear
    const gradeColor = grd < -10 ? '#e0558a' : grd > 5 ? '#d4ad63' : '#6be3a8';
    ctx.fillStyle = 'rgba(22, 28, 38, 0.92)';
    ctx.beginPath();
    ctx.roundRect(318, 60, 174, 58, 10);
    ctx.fill();
    ctx.fillStyle = '#8b9aaa';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('УКЛОН', 332, 81);
    ctx.fillStyle = gradeColor;
    ctx.font = '900 32px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${grd > 0 ? '+' : ''}${grd}%`, 478, 107);

    // Gear Box
    ctx.fillStyle = 'rgba(22, 28, 38, 0.92)';
    ctx.beginPath();
    ctx.roundRect(318, 126, 174, 62, 10);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = '#8b9aaa';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('ПЕРЕДАЧА', 332, 148);
    ctx.fillStyle = '#d4ad63';
    ctx.font = '900 36px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${g}/7`, 478, 176);

    // Visual 7-speed gear pills
    for (let i = 1; i <= 7; i++) {
      ctx.fillStyle = i <= g ? '#d4ad63' : 'rgba(212, 173, 99, 0.18)';
      ctx.fillRect(332 + (i - 1) * 10, 162, 7, 14);
    }

    // Dual Suspension Telemetry Bars (F / R)
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(20, 26, 36, 0.92)';
    ctx.beginPath();
    ctx.roundRect(22, 198, 470, 56, 10);
    ctx.fill();

    const drawBar = (label, pct, y, color) => {
      ctx.fillStyle = '#aeb6c2';
      ctx.font = 'bold 16px monospace';
      ctx.fillText(label, 36, y + 12);
      ctx.fillStyle = '#1e2530';
      ctx.beginPath();
      ctx.roundRect(68, y, 250, 14, 5);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(68, y, Math.max(8, Math.round(250 * clamp01(pct))), 14, 5);
      ctx.fill();
      ctx.fillStyle = '#e0e6ee';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(`${Math.round(clamp01(pct) * 200)}мм`, 328, y + 12);
    };
    drawBar('П', forkPct, 208, '#e0558a');
    drawBar('З', rearPct, 230, '#d4ad63');

    ctx.textAlign = 'right';
    ctx.fillStyle = '#8b9aaa';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('ОБ/М', 476, 219);
    ctx.fillStyle = '#6be3a8';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(`${r}`, 476, 243);

    // Motorsport Rose Elevation Profile Graph
    ctx.textAlign = 'left';
    const gx = 22;
    const gy = 268;
    const gw = 470;
    const gh = 98;
    ctx.fillStyle = 'rgba(18, 24, 32, 0.95)';
    ctx.beginPath();
    ctx.roundRect(gx, gy, gw, gh, 10);
    ctx.fill();

    ctx.fillStyle = '#8b9aaa';
    ctx.font = 'bold 14px monospace';
    ctx.fillText('ПРОФИЛЬ ВЫСОТЫ · -420М', gx + 14, gy + 20);

    // Filled area under curve
    ctx.beginPath();
    elevPoints.forEach((val, i) => {
      const px = gx + 12 + (i / (elevPoints.length - 1)) * (gw - 24);
      const py = gy + gh - 12 - val * (gh - 36);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.lineTo(gx + gw - 12, gy + gh - 10);
    ctx.lineTo(gx + 12, gy + gh - 10);
    ctx.closePath();
    const eg = ctx.createLinearGradient(0, gy + 26, 0, gy + gh);
    eg.addColorStop(0, 'rgba(224, 85, 138, 0.48)');
    eg.addColorStop(1, 'rgba(224, 85, 138, 0.04)');
    ctx.fillStyle = eg;
    ctx.fill();

    // Glowing line
    ctx.beginPath();
    elevPoints.forEach((val, i) => {
      const px = gx + 12 + (i / (elevPoints.length - 1)) * (gw - 24);
      const py = gy + gh - 12 - val * (gh - 36);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#e0558a';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Rider live dot
    const dotIdx = Math.min(elevPoints.length - 1, Math.max(0, Math.floor(0.42 * elevPoints.length)));
    const dx = gx + 12 + (dotIdx / (elevPoints.length - 1)) * (gw - 24);
    const dy = gy + gh - 12 - elevPoints[dotIdx] * (gh - 36);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(dx, dy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e0558a';
    ctx.lineWidth = 3;
    ctx.stroke();

    texture.needsUpdate = true;
  }

  // Initial frame
  updateHUD(48, -18, 5, 92, 0.25, 0.22);

  const screenGeo = new THREE.PlaneGeometry(0.068, 0.051);
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: texture,
    emissive: 0xffffff,
    emissiveMap: texture,
    emissiveIntensity: 0.92,
    roughness: 0.14,
    metalness: 0.05,
  });
  const mesh = new THREE.Mesh(screenGeo, screenMat);
  mesh.name = 'GPSTelemetryScreen';

  return { mesh, texture, updateHUD };
}

// ---------------------------------------------------------------------------
// Variable-Radius Handlebar Tube Builder
// ---------------------------------------------------------------------------

function createTaperedTubeGeometry(THREE, curve, radialSegments = 20, tubularSegments = 72, radiusFn) {
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const positions = [];
  const uvs = [];
  const indices = [];

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const v = new THREE.Vector3();

  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments;
    curve.getPointAt(u, P);
    N.copy(frames.normals[i]);
    B.copy(frames.binormals[i]);
    const r = radiusFn(u);

    for (let j = 0; j <= radialSegments; j++) {
      const ang = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(ang);
      const cos = -Math.cos(ang);

      v.copy(P)
        .addScaledVector(N, r * cos)
        .addScaledVector(B, r * sin);
      positions.push(v.x, v.y, v.z);
      uvs.push(u, j / radialSegments);
    }
  }

  for (let i = 1; i <= tubularSegments; i++) {
    for (let j = 1; j <= radialSegments; j++) {
      const a = (radialSegments + 1) * (i - 1) + (j - 1);
      const b = (radialSegments + 1) * i + (j - 1);
      const c = (radialSegments + 1) * i + j;
      const d = (radialSegments + 1) * (i - 1) + j;
      indices.push(a, b, d);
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

// ---------------------------------------------------------------------------
// Sculpted Crown Extrude Builder
// ---------------------------------------------------------------------------

function createCrownPlateGeometry(THREE, widthHalf = 0.095, depth = 0.068, thickness = 0.022, zOffset = 0.046) {
  const shape = new THREE.Shape();
  // XY in shape space maps to XZ in world after rotating -PI/2 around X
  // y_shape = +z_local (forward), x_shape = x_local
  shape.moveTo(-widthHalf, -0.022);
  shape.quadraticCurveTo(-widthHalf - 0.008, zOffset * 0.55, -widthHalf, zOffset + 0.025);
  shape.quadraticCurveTo(-0.045, zOffset + 0.032, 0, zOffset + 0.017);
  shape.quadraticCurveTo(0.045, zOffset + 0.032, widthHalf, zOffset + 0.025);
  shape.quadraticCurveTo(widthHalf + 0.008, zOffset * 0.55, widthHalf, -0.022);
  shape.quadraticCurveTo(0.032, -0.026, 0, -0.024);
  shape.quadraticCurveTo(-0.032, -0.026, -widthHalf, -0.022);

  // Weight-relief machined pockets
  for (const side of [-1, 1]) {
    const hole = new THREE.Path();
    const cx = side * 0.039;
    const cy = 0.022;
    hole.moveTo(cx - 0.014, cy - 0.007);
    hole.lineTo(cx + 0.014, cy - 0.007);
    hole.lineTo(cx + 0.010, cy + 0.011);
    hole.lineTo(cx - 0.010, cy + 0.011);
    hole.closePath();
    shape.holes.push(hole);
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.0025,
    bevelThickness: 0.0025,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Main Export
// ---------------------------------------------------------------------------

export function buildCockpitAndFork(THREE, pbr = {}) {
  const carbonTex = buildCarbonTextures(THREE);
  const gripTex = buildGripWaffleTextures(THREE);
  const knurlBump = buildKnurlBumpTexture(THREE, 12, 1);
  const barMarkTex = buildBarClampMarkTexture(THREE);
  const lowerDecalTex = buildForkLowerDecalTexture(THREE);
  const fenderTex = buildFenderTexture(THREE);
  const numberPlateTex = buildNumberPlateTexture(THREE);
  const braidedHoseBump = buildBraidedHoseBumpTexture(THREE);
  const mudTex = buildMudSplatterTexture(THREE);

  // Safe PBR material fallbacks
  const carbonMat =
    pbr.carbonMat ||
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: carbonTex.map,
      bumpMap: carbonTex.bumpMap,
      bumpScale: 0.0018,
      roughness: 0.30,
      metalness: 0.18,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
      envMapIntensity: 1.45,
    });

  const kashimaGoldMat =
    pbr.kashimaGoldMat ||
    new THREE.MeshPhysicalMaterial({
      color: 0xc99c4e,
      metalness: 0.90,
      roughness: 0.14,
      clearcoat: 0.5,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.35,
    });

  const anodizedBlackMat =
    pbr.anodizedBlackMat ||
    new THREE.MeshStandardMaterial({
      color: 0x465060,
      metalness: 0.84,
      roughness: 0.34,
      envMapIntensity: 1.45,
    });

  const anodizedRedMat =
    pbr.anodizedRedMat ||
    new THREE.MeshStandardMaterial({
      color: 0xe862a8,
      metalness: 0.86,
      roughness: 0.30,
      envMapIntensity: 1.35,
    });

  const anodizedBlueMat =
    pbr.anodizedBlueMat ||
    new THREE.MeshStandardMaterial({
      color: 0x566070,
      metalness: 0.84,
      roughness: 0.34,
      envMapIntensity: 1.40,
    });

  const anodizedOrangeMat =
    pbr.anodizedOrangeMat ||
    new THREE.MeshPhysicalMaterial({
      color: 0x4a5464,
      metalness: 0.82,
      roughness: 0.34,
      clearcoat: 0.55,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.40,
    });

  const lowerLegDecalMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: lowerDecalTex || null,
    metalness: 0.42,
    roughness: 0.32,
    clearcoat: 0.65,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.35,
  });

  const gripRubberMat =
    pbr.gripRubberMat ||
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: gripTex.map,
      bumpMap: gripTex.bumpMap,
      bumpScale: 0.0045,
      roughness: 0.86,
      metalness: 0.03,
      envMapIntensity: 0.65,
    });

  const frameLiveryMat =
    pbr.frameLiveryMat ||
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: fenderTex,
      roughness: 0.34,
      metalness: 0.12,
      clearcoat: 0.45,
      clearcoatRoughness: 0.24,
      envMapIntensity: 1.30,
    });

  const stainlessMat =
    pbr.stainlessMat ||
    new THREE.MeshStandardMaterial({
      color: 0xaeb6c2,
      metalness: 0.92,
      roughness: 0.28,
      envMapIntensity: 1.45,
    });

  const matteRubberMat = new THREE.MeshStandardMaterial({
    color: 0x282c34,
    roughness: 0.86,
    metalness: 0.04,
    envMapIntensity: 0.65,
  });

  // v45 matte-black braided-polymer hydraulic hose & shift housing material
  const hoseMat = new THREE.MeshStandardMaterial({
    color: 0x1e2228,
    bumpMap: braidedHoseBump || null,
    bumpScale: 0.0014,
    roughness: 0.62,
    metalness: 0.12,
    envMapIntensity: 0.78,
  });

  // v45 dynamic alpine mud splatter overlay material (zero-alloc opacity modulation)
  const mudOverlayMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mudTex || null,
    transparent: true,
    opacity: 0.0,
    roughness: 0.94,
    metalness: 0.02,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    envMapIntensity: 0.42,
  });
  mudOverlayMat.visible = false;

  const mudFenderOverlayMat = mudOverlayMat.clone();
  mudFenderOverlayMat.side = THREE.DoubleSide;
  mudFenderOverlayMat.visible = false;

  const knurledBlueMat = anodizedBlueMat.clone();
  if (knurlBump) {
    knurledBlueMat.bumpMap = knurlBump;
    knurledBlueMat.bumpScale = 0.0022;
  }

  const knurledRedMat = anodizedRedMat.clone();
  if (knurlBump) {
    knurledRedMat.bumpMap = knurlBump;
    knurledRedMat.bumpScale = 0.002;
  }

  const forgedLeverMat = new THREE.MeshStandardMaterial({
    color: 0x525d6e,
    metalness: 0.84,
    roughness: 0.32,
    envMapIntensity: 1.50,
  });

  // -------------------------------------------------------------------------
  // Sunset Fresnel Rim-Light (Point 4: Silhouette Pop in Forest Shadows)
  // -------------------------------------------------------------------------
  const _rimPatched = new WeakSet();
  function applySunsetRimLight(material, intensity = 0.28, cacheKey = 'dh-sunset-rim-fork-028') {
    if (!material || _rimPatched.has(material) || material.userData?.sunsetRimApplied) return material;
    _rimPatched.add(material);
    material.userData = material.userData || {};
    material.userData.sunsetRimApplied = true;
    const prevOnBeforeCompile = typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
    const strengthStr = intensity.toFixed(2);
    material.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) prevOnBeforeCompile(shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float rimFresnel = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
          float rimUp = smoothstep(-0.25, 0.8, normal.y);
          float rim = rimFresnel * rimUp;
          totalEmissiveRadiance += vec3(1.0, 0.74, 0.50) * rim * ${strengthStr};
        }`
      );
    };
    material.customProgramCacheKey = () => cacheKey;
    material.needsUpdate = true;
    return material;
  }

  applySunsetRimLight(carbonMat, 0.28, 'dh-sunset-rim-fork-028');
  applySunsetRimLight(lowerLegDecalMat, 0.28, 'dh-sunset-rim-fork-028');
  applySunsetRimLight(anodizedOrangeMat, 0.28, 'dh-sunset-rim-fork-028');
  applySunsetRimLight(frameLiveryMat, 0.28, 'dh-sunset-rim-fork-028');
  applySunsetRimLight(anodizedBlackMat, 0.28, 'dh-sunset-rim-fork-028');

  // -------------------------------------------------------------------------
  // Root Steerer Hierarchy
  // -------------------------------------------------------------------------
  const forkSteerGroup = new THREE.Group();
  forkSteerGroup.name = 'ForkSteerGroup';
  forkSteerGroup.position.set(LOWER_CROWN_WORLD.x, LOWER_CROWN_WORLD.y, LOWER_CROWN_WORLD.z);
  forkSteerGroup.rotation.x = STEER_TILT_X;

  const steerPivot = new THREE.Group();
  steerPivot.name = 'SteerPivot';
  forkSteerGroup.add(steerPivot);

  const setShadows = (obj, cast = true, receive = true) => {
    obj.traverse((n) => {
      if (n.isMesh) {
        n.castShadow = cast;
        n.receiveShadow = receive;
      }
    });
  };

  // Helper: Stainless hex/socket bolt
  function createBolt(radius = 0.0035, length = 0.010, mat = stainlessMat) {
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length * 0.45, 6), mat);
    head.position.y = length * 0.22;
    g.add(head);
    const washer = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.15, radius * 1.15, 0.0012, 12),
      anodizedBlackMat
    );
    washer.position.y = 0.0005;
    g.add(washer);
    return g;
  }

  // -------------------------------------------------------------------------
  // 1. Steerer Tube & Dual-Crown CNC Aluminum Bridges
  // -------------------------------------------------------------------------
  const steererTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0143, 0.0195, 0.165, 24),
    anodizedBlackMat
  );
  steererTube.position.set(0, 0.068, 0);
  steerPivot.add(steererTube);

  // Crown race seal ring at lower head tube cup
  const crownRace = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.027, 0.010, 28),
    anodizedBlackMat
  );
  crownRace.position.set(0, 0.012, 0);
  steerPivot.add(crownRace);

  // Headset spacer stack & preload top cap
  const headsetSpacer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0185, 0.0185, 0.012, 24),
    carbonMat
  );
  headsetSpacer.position.set(0, UPPER_CROWN_Y_LOCAL + 0.015, 0);
  steerPivot.add(headsetSpacer);

  const preloadCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.017, 0.006, 24),
    anodizedRedMat
  );
  preloadCap.position.set(0, UPPER_CROWN_Y_LOCAL + 0.023, 0);
  steerPivot.add(preloadCap);

  // Preload bolt (brushed raw titanium/silver #b8c0cc)
  const tiBoltMat = new THREE.MeshStandardMaterial({
    color: 0xb8c0cc,
    metalness: 0.90,
    roughness: 0.28,
    envMapIntensity: 1.45,
  });

  const preloadBolt = createBolt(0.0032, 0.006, tiBoltMat);
  preloadBolt.position.set(0, UPPER_CROWN_Y_LOCAL + 0.0255, 0);
  steerPivot.add(preloadBolt);

  // Lower Crown (y_local = 0) & Upper Crown (y_local = +0.135)
  // Lifted machined satin gunmetal-titanium CNC billet so bevels & pockets read crisply in deep forest shade
  const crownBilletMat = new THREE.MeshStandardMaterial({
    color: 0x5a6578,
    metalness: 0.84,
    roughness: 0.32,
    envMapIntensity: 1.55,
  });
  applySunsetRimLight(crownBilletMat, 0.28, 'dh-sunset-rim-fork-028');

  const lowerCrownGeo = createCrownPlateGeometry(THREE, 0.095, 0.070, 0.022, STANCHION_Z_LOCAL);
  const lowerCrown = new THREE.Mesh(lowerCrownGeo, crownBilletMat);
  lowerCrown.name = 'LowerForkCrown';
  lowerCrown.position.set(0, 0, 0);
  steerPivot.add(lowerCrown);

  const upperCrownGeo = createCrownPlateGeometry(THREE, 0.093, 0.068, 0.019, STANCHION_Z_LOCAL);
  const upperCrown = new THREE.Mesh(upperCrownGeo, crownBilletMat);
  upperCrown.name = 'UpperForkCrown';
  upperCrown.position.set(0, UPPER_CROWN_Y_LOCAL, 0);
  steerPivot.add(upperCrown);

  // Twin Stanchion Pinch Bolts on both crowns (crisp bright titanium/silver #cbd5e1)
  for (const crownY of [0, UPPER_CROWN_Y_LOCAL]) {
    for (const side of [-1, 1]) {
      // Split clamp ear pinch bolts
      for (const dy of [-0.005, 0.005]) {
        const bolt = createBolt(0.0032, 0.010, tiBoltMat);
        bolt.rotation.z = -side * Math.PI * 0.5;
        bolt.position.set(side * 0.096, crownY + dy, STANCHION_Z_LOCAL + 0.012);
        steerPivot.add(bolt);
      }
      // Subtle anodized red accent ring under upper crown stanchion clamp
      if (crownY > 0.05) {
        const accent = new THREE.Mesh(
          new THREE.TorusGeometry(0.0225, 0.0018, 8, 28),
          anodizedRedMat
        );
        accent.rotation.x = Math.PI / 2;
        accent.position.set(side * FORK_LEG_X, crownY + 0.011, STANCHION_Z_LOCAL);
        steerPivot.add(accent);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. Twin 40mm Kashima-Gold Stanchions + FPV Hero Anodized Top Caps
  // -------------------------------------------------------------------------
  const stanchionLength = 0.412; // from y_local = -0.250 to +0.162
  const stanchionGeo = new THREE.CylinderGeometry(0.020, 0.020, stanchionLength, 32);

  for (const side of [-1, 1]) {
    const stanchion = new THREE.Mesh(stanchionGeo, kashimaGoldMat);
    stanchion.name = side > 0 ? 'KashimaStanchionL' : 'KashimaStanchionR';
    stanchion.position.set(side * FORK_LEG_X, -0.250 + stanchionLength / 2, STANCHION_Z_LOCAL);
    steerPivot.add(stanchion);

    // Molded rubber frame bumper between crowns (y_local = 0.075..0.112)
    const bumperGroup = new THREE.Group();
    bumperGroup.position.set(side * FORK_LEG_X, 0.095, STANCHION_Z_LOCAL);
    const bumperBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.036, 24),
      matteRubberMat
    );
    bumperGroup.add(bumperBody);
    for (const ry of [-0.012, 0, 0.012]) {
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.0255, 0.0022, 8, 24),
        matteRubberMat
      );
      rib.rotation.x = Math.PI / 2;
      rib.position.y = ry;
      bumperGroup.add(rib);
    }
    steerPivot.add(bumperGroup);

    // Sag O-ring (anodized red/orange) sitting around stanchion
    const oRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0204, 0.0018, 10, 28),
      anodizedRedMat
    );
    oRing.rotation.x = Math.PI / 2;
    oRing.position.set(side * FORK_LEG_X, -0.175, STANCHION_Z_LOCAL);
    oRing.name = side > 0 ? 'SagORingL' : 'SagORingR';
    steerPivot.add(oRing);
  }

  // LEFT (+X) Top Cap: Air Spring Valve Cap (Knurled Blue Cover + Hex Base)
  const capL = new THREE.Group();
  capL.name = 'ForkTopCapAirL';
  capL.position.set(+FORK_LEG_X, 0.162, STANCHION_Z_LOCAL);
  capL.add(
    new THREE.Mesh(new THREE.CylinderGeometry(0.0205, 0.0205, 0.008, 6), anodizedBlackMat)
  );
  const airRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.016, 0.0022, 10, 24),
    stainlessMat
  );
  airRing.rotation.x = Math.PI / 2;
  airRing.position.y = 0.0045;
  capL.add(airRing);
  const airCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0125, 0.0135, 0.014, 24),
    knurledBlueMat
  );
  airCap.position.y = 0.010;
  capL.add(airCap);
  const airTopDot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 16),
    anodizedRedMat
  );
  airTopDot.position.y = 0.0175;
  capL.add(airTopDot);
  steerPivot.add(capL);

  // RIGHT (-X) Top Cap: Dual Concentric HSC (Blue) + LSC (Black/Red) Clicker Dials
  const capR = new THREE.Group();
  capR.name = 'ForkTopCapDamperR';
  capR.position.set(-FORK_LEG_X, 0.162, STANCHION_Z_LOCAL);
  capR.add(
    new THREE.Mesh(new THREE.CylinderGeometry(0.0205, 0.0205, 0.008, 6), anodizedBlackMat)
  );
  const hscDial = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0155, 0.0165, 0.011, 24),
    knurledBlueMat
  );
  hscDial.position.y = 0.009;
  capR.add(hscDial);
  // 6 machined lobing notches around HSC dial
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const lug = new THREE.Mesh(
      new THREE.BoxGeometry(0.0038, 0.009, 0.0045),
      anodizedBlueMat
    );
    lug.position.set(Math.cos(a) * 0.0152, 0.0095, Math.sin(a) * 0.0152);
    lug.rotation.y = -a;
    capR.add(lug);
  }
  const lscDial = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0088, 0.0094, 0.010, 20),
    knurledRedMat
  );
  lscDial.position.y = 0.0185;
  capR.add(lscDial);
  const lscTick = new THREE.Mesh(
    new THREE.BoxGeometry(0.0022, 0.002, 0.0075),
    stainlessMat
  );
  lscTick.position.set(0, 0.0242, 0.0022);
  capR.add(lscTick);
  steerPivot.add(capR);

  // -------------------------------------------------------------------------
  // 3. Lower Fork Legs, Sculpted Arch, Thru-Axle & Carbon Front Fender
  // -------------------------------------------------------------------------
  const lowerForkGroup = new THREE.Group();
  lowerForkGroup.name = 'LowerForkGroup';
  steerPivot.add(lowerForkGroup);

  // 48mm tapered factory orange lower castings (y_local = -0.578 to -0.205)
  const lowerProfile = [
    new THREE.Vector2(0.018, 0.0),
    new THREE.Vector2(0.0235, 0.018),
    new THREE.Vector2(0.0238, 0.14),
    new THREE.Vector2(0.0252, 0.28),
    new THREE.Vector2(0.0265, 0.355),
    new THREE.Vector2(0.0235, 0.373),
  ];
  const lowerLegGeo = new THREE.LatheGeometry(lowerProfile, 28);

  for (const side of [-1, 1]) {
    const leg = new THREE.Mesh(lowerLegGeo, lowerLegDecalMat);
    leg.name = side > 0 ? 'LowerForkLegL' : 'LowerForkLegR';
    leg.position.set(side * FORK_LEG_X, -0.578, STANCHION_Z_LOCAL);
    // Orient "40" graphic to face outward
    leg.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    lowerForkGroup.add(leg);

    // v45 dynamic alpine mud splatter sleeve coating lower fork casting
    const legMud = new THREE.Mesh(lowerLegGeo, mudOverlayMat);
    legMud.name = side > 0 ? 'MudOverlayLegL' : 'MudOverlayLegR';
    legMud.position.set(side * FORK_LEG_X, -0.578, STANCHION_Z_LOCAL);
    legMud.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    legMud.scale.set(1.032, 1.002, 1.032);
    legMud.castShadow = false;
    legMud.receiveShadow = false;
    legMud.renderOrder = 2;
    lowerForkGroup.add(legMud);

    // Matte-black dust wiper seal collar at top of lower leg
    const seal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0252, 0.0272, 0.016, 28),
      matteRubberMat
    );
    seal.position.set(side * FORK_LEG_X, -0.202, STANCHION_Z_LOCAL);
    lowerForkGroup.add(seal);

    // Garter tension spring ring around wiper seal
    const springRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0246, 0.0012, 8, 28),
      stainlessMat
    );
    springRing.rotation.x = Math.PI / 2;
    springRing.position.set(side * FORK_LEG_X, -0.197, STANCHION_Z_LOCAL);
    lowerForkGroup.add(springRing);

    // Rear lower-leg air pressure-bleed button
    const bleeder = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0055, 0.0065, 0.012, 16),
      anodizedBlackMat
    );
    bleeder.rotation.x = Math.PI / 2;
    bleeder.position.set(side * FORK_LEG_X, -0.246, STANCHION_Z_LOCAL - 0.028);
    lowerForkGroup.add(bleeder);
    const bleederTip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0032, 0.0032, 0.004, 12),
      anodizedRedMat
    );
    bleederTip.rotation.x = Math.PI / 2;
    bleederTip.position.set(side * FORK_LEG_X, -0.246, STANCHION_Z_LOCAL - 0.035);
    lowerForkGroup.add(bleederTip);

    // Dropout axle pinch boss block at (side*0.072, -0.560, +0.046)
    const dropout = new THREE.Mesh(
      new THREE.BoxGeometry(0.030, 0.048, 0.044),
      anodizedOrangeMat
    );
    dropout.position.set(side * FORK_LEG_X, AXLE_Y_LOCAL, STANCHION_Z_LOCAL + 0.002);
    lowerForkGroup.add(dropout);

    // Inner flat dropout face aligned to x = ±0.055 for 110mm hub
    const innerFace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 0.004, 20),
      anodizedBlackMat
    );
    innerFace.rotation.z = Math.PI / 2;
    innerFace.position.set(side * 0.057, AXLE_Y_LOCAL, STANCHION_Z_LOCAL);
    lowerForkGroup.add(innerFace);

    // Twin stainless pinch bolts on dropout front face
    for (const dy of [-0.012, 0.012]) {
      const pBolt = createBolt(0.0028, 0.008, stainlessMat);
      pBolt.rotation.x = Math.PI / 2;
      pBolt.position.set(side * FORK_LEG_X, AXLE_Y_LOCAL + dy, STANCHION_Z_LOCAL + 0.024);
      lowerForkGroup.add(pBolt);
    }
  }

  // Hollow 20mm Thru-Axle Shaft spanning between dropouts
  const thruAxle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.010, 0.010, 0.176, 24),
    anodizedBlackMat
  );
  thruAxle.rotation.z = Math.PI / 2;
  thruAxle.position.set(0, AXLE_Y_LOCAL, STANCHION_Z_LOCAL);
  lowerForkGroup.add(thruAxle);

  for (const side of [-1, 1]) {
    const axleCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0135, 0.0135, 0.009, 6),
      stainlessMat
    );
    axleCap.rotation.z = Math.PI / 2;
    axleCap.position.set(side * 0.088, AXLE_Y_LOCAL, STANCHION_Z_LOCAL);
    lowerForkGroup.add(axleCap);
  }

  // Disc Brake Post-Mount Bosses on Rider's LEFT (+X) lower leg
  const pmUpper = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0085, 0.0095, 0.026, 16),
    anodizedOrangeMat
  );
  pmUpper.rotation.x = Math.PI / 2;
  pmUpper.position.set(+FORK_LEG_X - 0.014, -0.438, STANCHION_Z_LOCAL - 0.032);
  lowerForkGroup.add(pmUpper);

  const pmLower = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0085, 0.0095, 0.026, 16),
    anodizedOrangeMat
  );
  pmLower.rotation.x = Math.PI / 2;
  pmLower.position.set(+FORK_LEG_X - 0.014, -0.512, STANCHION_Z_LOCAL - 0.032);
  lowerForkGroup.add(pmLower);

  const pmBridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.074, 0.014),
    anodizedOrangeMat
  );
  pmBridge.position.set(+FORK_LEG_X - 0.014, -0.475, STANCHION_Z_LOCAL - 0.022);
  lowerForkGroup.add(pmBridge);

  // Sculpted Curved Fork Arch / Brace (clears 29" tire R=0.370 above y_local=-0.190 -> arch sits at y_local=-0.155..-0.168)
  const archCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-FORK_LEG_X, -0.228, STANCHION_Z_LOCAL + 0.018),
    new THREE.Vector3(-0.056, -0.172, STANCHION_Z_LOCAL + 0.030),
    new THREE.Vector3(0, -0.156, STANCHION_Z_LOCAL + 0.034),
    new THREE.Vector3(0.056, -0.172, STANCHION_Z_LOCAL + 0.030),
    new THREE.Vector3(FORK_LEG_X, -0.228, STANCHION_Z_LOCAL + 0.018),
  ]);
  const archGeo = new THREE.TubeGeometry(archCurve, 36, 0.0145, 16, false);
  const forkArch = new THREE.Mesh(archGeo, anodizedOrangeMat);
  forkArch.name = 'ForkArchBrace';
  lowerForkGroup.add(forkArch);

  // v45 dynamic alpine mud splatter coat over fork arch brace
  const archMudGeo = new THREE.TubeGeometry(archCurve, 32, 0.0152, 14, false);
  const forkArchMud = new THREE.Mesh(archMudGeo, mudOverlayMat);
  forkArchMud.name = 'MudOverlayArch';
  forkArchMud.castShadow = false;
  forkArchMud.receiveShadow = false;
  forkArchMud.renderOrder = 2;
  lowerForkGroup.add(forkArchMud);

  // Small arch rib crest
  const archRib = new THREE.Mesh(
    new THREE.BoxGeometry(0.056, 0.010, 0.016),
    anodizedBlackMat
  );
  archRib.position.set(0, -0.145, STANCHION_Z_LOCAL + 0.036);
  lowerForkGroup.add(archRib);

  // v45 Lower Front Brake Hose routed from fork arch guide clip down left (+X) lower leg to caliper
  const lowerFrontHoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(+FORK_LEG_X + 0.008, -0.172, STANCHION_Z_LOCAL + 0.034),
    new THREE.Vector3(+FORK_LEG_X + 0.020, -0.228, STANCHION_Z_LOCAL + 0.026),
    new THREE.Vector3(+FORK_LEG_X + 0.018, -0.305, STANCHION_Z_LOCAL + 0.012),
    new THREE.Vector3(+FORK_LEG_X + 0.008, -0.388, STANCHION_Z_LOCAL - 0.016),
    new THREE.Vector3(+FORK_LEG_X - 0.014, -0.448, STANCHION_Z_LOCAL - 0.032),
  ]);
  const lowerFrontHose = new THREE.Mesh(
    new THREE.TubeGeometry(lowerFrontHoseCurve, 28, 0.0028, 10, false),
    hoseMat
  );
  lowerFrontHose.name = 'LowerFrontBrakeHose';
  lowerForkGroup.add(lowerFrontHose);

  // Tiny anodized cable-guide clips + stainless M2/socket bolts securing front brake hose
  const buildCableGuideClip = (name, x, y, z, rotY = 0, rotZ = 0) => {
    const clip = new THREE.Group();
    clip.name = name;
    clip.position.set(x, y, z);
    clip.rotation.set(0, rotY, rotZ);

    const cradle = new THREE.Mesh(
      new THREE.BoxGeometry(0.010, 0.012, 0.009),
      anodizedBlackMat
    );
    clip.add(cradle);

    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(0.0038, 0.0012, 8, 14),
      anodizedRedMat
    );
    strap.rotation.x = Math.PI / 2;
    strap.position.set(0.0035, 0, 0.0015);
    clip.add(strap);

    const clipBolt = createBolt(0.0019, 0.0055, stainlessMat);
    clipBolt.rotation.x = Math.PI / 2;
    clipBolt.position.set(-0.0025, 0, 0.0045);
    clip.add(clipBolt);

    return clip;
  };
  lowerForkGroup.add(
    buildCableGuideClip('ArchHoseClip', +FORK_LEG_X + 0.008, -0.172, STANCHION_Z_LOCAL + 0.033, 0.35, -0.18)
  );
  lowerForkGroup.add(
    buildCableGuideClip('LowerLegHoseClip', +FORK_LEG_X + 0.017, -0.305, STANCHION_Z_LOCAL + 0.012, 0.85, 0.06)
  );

  // Carbon DH Front Mudguard (Fender) bolted under the arch, clearing R=0.370 tire at R=0.388
  const fenderRadius = 0.386;
  const fenderArc = 0.72; // radians snug over top of tire right under fork arch
  const fenderGeo = new THREE.CylinderGeometry(
    fenderRadius,
    fenderRadius,
    0.092,
    32,
    1,
    true,
    Math.PI * 0.5 - fenderArc * 0.48,
    fenderArc
  );
  // Orient cylinder arc so it wraps around X-axis centered at axle (0, AXLE_Y_LOCAL, STANCHION_Z_LOCAL)
  fenderGeo.rotateZ(Math.PI / 2);
  // Make double-sided thin curved carbon plate
  const fenderMat = frameLiveryMat.clone();
  fenderMat.side = THREE.DoubleSide;
  fenderMat.userData = { ...(fenderMat.userData || {}), sunsetRimApplied: false };
  applySunsetRimLight(fenderMat, 0.28, 'dh-sunset-rim-fork-028');
  const fender = new THREE.Mesh(fenderGeo, fenderMat);
  fender.name = 'CarbonFrontFender';
  fender.position.set(0, AXLE_Y_LOCAL, STANCHION_Z_LOCAL);
  lowerForkGroup.add(fender);

  // v45 dynamic alpine mud splatter shell coating front fender
  const fenderMudGeo = new THREE.CylinderGeometry(
    fenderRadius + 0.0014,
    fenderRadius + 0.0014,
    0.093,
    32,
    1,
    true,
    Math.PI * 0.5 - fenderArc * 0.48,
    fenderArc
  );
  fenderMudGeo.rotateZ(Math.PI / 2);
  const fenderMud = new THREE.Mesh(fenderMudGeo, mudFenderOverlayMat);
  fenderMud.name = 'MudOverlayFender';
  fenderMud.position.set(0, AXLE_Y_LOCAL, STANCHION_Z_LOCAL);
  fenderMud.castShadow = false;
  fenderMud.receiveShadow = false;
  fenderMud.renderOrder = 2;
  lowerForkGroup.add(fenderMud);

  // 4 mounting bolts fastening fender to fork arch
  for (const bx of [-0.024, 0.024]) {
    const fBolt = createBolt(0.0024, 0.007, anodizedRedMat);
    fBolt.position.set(bx, -0.168, STANCHION_Z_LOCAL + 0.036);
    fBolt.rotation.x = 0.35;
    lowerForkGroup.add(fBolt);
  }

  // -------------------------------------------------------------------------
  // 4. Front DH Race Number Plate (#47)
  // -------------------------------------------------------------------------
  const plateGeo = new THREE.PlaneGeometry(0.195, 0.148, 24, 6);
  const pPos = plateGeo.attributes.position;
  for (let i = 0; i < pPos.count; i++) {
    const px = pPos.getX(i);
    // Curve gently backwards around the stanchions
    const bend = (px * px) * -2.2;
    pPos.setZ(i, bend);
  }
  plateGeo.computeVertexNormals();

  const plateMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: numberPlateTex,
    roughness: 0.32,
    metalness: 0.08,
    clearcoat: 0.45,
    side: THREE.DoubleSide,
  });
  const numberPlate = new THREE.Mesh(plateGeo, plateMat);
  numberPlate.name = 'RaceNumberPlate';
  numberPlate.position.set(0, 0.068, STANCHION_Z_LOCAL + 0.038);
  numberPlate.rotation.x = -0.18;
  steerPivot.add(numberPlate);

  // -------------------------------------------------------------------------
  // 5. Handlebar Group (Anchored at (0, 1.022, +0.305) World Space)
  //    Counter-rotated by -STEER_TILT_X so local +Y is world UP at steer=0
  // -------------------------------------------------------------------------
  const handlebarGroup = new THREE.Group();
  handlebarGroup.name = 'HandlebarGroup';
  handlebarGroup.position.set(BAR_CLAMP_LOCAL.x, BAR_CLAMP_LOCAL.y, BAR_CLAMP_LOCAL.z);
  handlebarGroup.rotation.x = -STEER_TILT_X;
  steerPivot.add(handlebarGroup);

  // 2-Piece Direct-Mount CNC Stem (mounted down to upper crown top face)
  for (const side of [-1, 1]) {
    const stemArm = new THREE.Group();
    stemArm.position.set(side * 0.026, -0.022, -0.011);

    // Stem base foot bolted onto upper crown
    const foot = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.012, 0.056),
      crownBilletMat
    );
    foot.rotation.x = STEER_TILT_X;
    foot.position.set(0, -0.008, -0.002);
    stemArm.add(foot);

    // Riser arm bridging up to handlebar clamp
    const riser = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.034, 0.034),
      crownBilletMat
    );
    riser.rotation.x = 0.28;
    riser.position.set(0, 0.010, 0.008);
    stemArm.add(riser);

    // Clamp cradle collar around 35mm bar
    const clamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0225, 0.0225, 0.015, 24),
      crownBilletMat
    );
    clamp.rotation.z = Math.PI / 2;
    clamp.position.set(0, 0.022, 0.011);
    stemArm.add(clamp);

    // 2 crown-mounting titanium bolts
    for (const bz of [-0.018, 0.014]) {
      const cb = createBolt(0.0032, 0.009, tiBoltMat);
      cb.rotation.x = STEER_TILT_X;
      cb.position.set(0, -0.001, bz);
      stemArm.add(cb);
    }

    // 2 faceplate titanium bolts
    for (const by of [0.011, 0.033]) {
      const fb = createBolt(0.0028, 0.008, tiBoltMat);
      fb.rotation.x = Math.PI / 2;
      fb.position.set(0, by, 0.032);
      stemArm.add(fb);
    }

    // Subtle anodized red side pocket accent
    const redPocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.0152, 0.010, 0.018),
      anodizedRedMat
    );
    redPocket.position.set(0, 0.008, 0.008);
    stemArm.add(redPocket);

    handlebarGroup.add(stemArm);
  }

  // 800mm 3K Carbon Riser Handlebar (x: -0.400 to +0.400, 25mm rise, 8° backsweep, 5° upsweep)
  const barCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.400, 0.027, -0.044),
    new THREE.Vector3(-0.335, 0.023, -0.037), // Right grip center (~world ±0.335, 1.045, +0.268)
    new THREE.Vector3(-0.220, 0.018, -0.022),
    new THREE.Vector3(-0.115, 0.009, -0.007),
    new THREE.Vector3(-0.055, 0.001, 0.000),
    new THREE.Vector3(0.000, 0.000, 0.000),
    new THREE.Vector3(0.055, 0.001, 0.000),
    new THREE.Vector3(0.115, 0.009, -0.007),
    new THREE.Vector3(0.220, 0.018, -0.022),
    new THREE.Vector3(0.335, 0.023, -0.037), // Left grip center
    new THREE.Vector3(0.400, 0.027, -0.044),
  ]);

  const barGeo = createTaperedTubeGeometry(THREE, barCurve, 22, 80, (u) => {
    const d = Math.abs(u - 0.5) * 2; // 0 at center, 1 at bar ends
    if (d < 0.14) return 0.0175; // 35.0mm clamp zone
    if (d < 0.34) {
      const t = (d - 0.14) / 0.20;
      const s = t * t * (3 - 2 * t);
      return 0.0175 * (1 - s) + 0.0111 * s; // smooth taper to 22.2mm grip zone
    }
    return 0.0111; // 22.2mm grip zone
  });
  const handlebarMesh = new THREE.Mesh(barGeo, carbonMat);
  handlebarMesh.name = 'CarbonRiserHandlebar';
  handlebarGroup.add(handlebarMesh);

  // Center clamp white/red alignment hash marks sleeve
  const clampSleeveGeo = new THREE.CylinderGeometry(0.01775, 0.01775, 0.088, 32, 1, true);
  clampSleeveGeo.rotateZ(Math.PI / 2);
  const clampSleeveMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: barMarkTex,
    roughness: 0.32,
    metalness: 0.18,
    envMapIntensity: 1.35,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const clampSleeve = new THREE.Mesh(clampSleeveGeo, clampSleeveMat);
  clampSleeve.rotation.x = -0.35; // Rotate marks to face rider's FPV eyes
  handlebarGroup.add(clampSleeve);

  // Helper to orient a group along the handlebar curve tangent at parameter u
  const _pt = new THREE.Vector3();
  const _tan = new THREE.Vector3();
  function orientOnBar(obj, u, offsetAlongNormal = 0) {
    barCurve.getPointAt(u, _pt);
    barCurve.getTangentAt(u, _tan);
    obj.position.copy(_pt);
    const up = new THREE.Vector3(0, 1, 0);
    const xAxis = _tan.clone().normalize();
    const zAxis = new THREE.Vector3().crossVectors(xAxis, up).normalize();
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
    obj.quaternion.setFromRotationMatrix(m);
    if (offsetAlongNormal !== 0) {
      obj.position.addScaledVector(yAxis, offsetAlongNormal);
    }
  }

  // -------------------------------------------------------------------------
  // 6. FPV Hero Waffle Lock-On Grips (Left +X & Right -X)
  // -------------------------------------------------------------------------
  for (const side of [-1, 1]) {
    const uGrip = side > 0 ? 0.916 : 0.084; // centered ~0.335m from center
    const gripGroup = new THREE.Group();
    gripGroup.name = side > 0 ? 'GripL' : 'GripR';
    orientOnBar(gripGroup, uGrip);

    // Textured waffle/knurled rubber sleeve (135mm long, R=16.5mm)
    const rubber = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0165, 0.0165, 0.125, 28),
      gripRubberMat
    );
    rubber.rotation.z = Math.PI / 2;
    gripGroup.add(rubber);

    // Subtle inboard finger flange
    const flange = new THREE.Mesh(
      new THREE.CylinderGeometry(0.021, 0.017, 0.006, 24),
      matteRubberMat
    );
    flange.rotation.z = Math.PI / 2;
    flange.position.x = -side * 0.062;
    gripGroup.add(flange);

    // Inner & Outer Anodized Red CNC Lock-On Collars + M3 pinch bolts
    for (const end of [-1, 1]) {
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0176, 0.0176, 0.009, 28),
        anodizedRedMat
      );
      collar.rotation.z = Math.PI / 2;
      collar.position.x = end * 0.066;
      gripGroup.add(collar);

      const lockBolt = createBolt(0.0020, 0.006, stainlessMat);
      lockBolt.position.set(end * 0.066, 0.0175, 0.005);
      lockBolt.rotation.x = 0.25;
      gripGroup.add(lockBolt);
    }

    // Protective End-Cap
    const endCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0168, 0.0180, 0.008, 24),
      anodizedBlackMat
    );
    endCap.rotation.z = Math.PI / 2;
    endCap.position.x = side * 0.073;
    gripGroup.add(endCap);

    const endRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.010, 0.0018, 8, 20),
      anodizedRedMat
    );
    endRing.rotation.y = Math.PI / 2;
    endRing.position.x = side * 0.0772;
    gripGroup.add(endRing);

    handlebarGroup.add(gripGroup);
  }

  // -------------------------------------------------------------------------
  // 7. FPV Hero Hydraulic Brake Assemblies + 1-Finger Levers
  //    Left (+X) = Front Brake, Right (-X) = Rear Brake
  // -------------------------------------------------------------------------
  function buildHydraulicBrake(side) {
    const uBrake = side > 0 ? 0.785 : 0.215; // just inboard of grip collar
    const asm = new THREE.Group();
    asm.name = side > 0 ? 'HydraulicBrakeL' : 'HydraulicBrakeR';
    orientOnBar(asm, uBrake);

    // Angle brake body ergonomically downward toward rider (~28° down)
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.46;
    asm.add(tilt);

    // Bar clamp ring
    const clamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0155, 0.0155, 0.016, 20),
      anodizedBlackMat
    );
    clamp.rotation.z = Math.PI / 2;
    tilt.add(clamp);

    const clampBolt = createBolt(0.0024, 0.006, stainlessMat);
    clampBolt.position.set(0, 0.0145, -0.006);
    clampBolt.rotation.x = -0.35;
    tilt.add(clampBolt);

    // v45 Bar clamp rear hinge pin & split-collar visual detail
    const clampHinge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0026, 0.0026, 0.017, 12),
      stainlessMat
    );
    clampHinge.rotation.z = Math.PI / 2;
    clampHinge.position.set(0, -0.0135, -0.004);
    tilt.add(clampHinge);

    // Clamp arm connecting bar to radial master cylinder
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.014, 0.032),
      anodizedBlackMat
    );
    arm.position.set(side * 0.006, 0.002, 0.022);
    tilt.add(arm);

    // Master cylinder reservoir body (angled slightly inboard)
    const mcGroup = new THREE.Group();
    mcGroup.position.set(side * 0.010, 0.008, 0.036);
    mcGroup.rotation.y = -side * 0.16;

    const mcBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, 0.022, 0.052),
      anodizedBlackMat
    );
    mcGroup.add(mcBody);

    // v45 Machined reservoir gasket bezel rim beneath expansion tank cap
    const tankRim = new THREE.Mesh(
      new THREE.BoxGeometry(0.0245, 0.0024, 0.039),
      stainlessMat
    );
    tankRim.position.set(0, 0.0106, -0.002);
    mcGroup.add(tankRim);

    // Machined expansion tank cap + 2 tiny Torx screws
    const tankCap = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.005, 0.036),
      forgedLeverMat
    );
    tankCap.position.set(0, 0.0125, -0.002);
    mcGroup.add(tankCap);

    for (const sz of [-0.013, 0.009]) {
      const screw = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0022, 0.0022, 0.002, 6),
        stainlessMat
      );
      screw.position.set(0, 0.0155, sz);
      mcGroup.add(screw);
    }

    // v45 Metallic bleed port screw + recessed boss on reservoir cap
    const bleedBoss = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0038, 0.0044, 0.0022, 12),
      anodizedBlackMat
    );
    bleedBoss.position.set(-side * 0.007, 0.0156, 0.002);
    mcGroup.add(bleedBoss);
    const bleedScrew = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0020, 0.0020, 0.0018, 6),
      tiBoltMat
    );
    bleedScrew.position.set(-side * 0.007, 0.0170, 0.002);
    mcGroup.add(bleedScrew);

    // Tool-free Anodized Red Reach-Adjust Barrel Knob
    const reachKnob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0058, 0.0058, 0.015, 16),
      knurledRedMat
    );
    reachKnob.rotation.z = Math.PI / 2;
    reachKnob.position.set(side * 0.014, -0.003, -0.014);
    mcGroup.add(reachKnob);

    // v45 Metallic bite-point / barrel adjuster collar on inboard nose of reservoir
    const biteDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0062, 0.0062, 0.0085, 16),
      tiBoltMat
    );
    biteDial.rotation.z = Math.PI / 2;
    biteDial.position.set(-side * 0.0155, 0.002, 0.010);
    mcGroup.add(biteDial);

    const biteLockRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0068, 0.0068, 0.0024, 6),
      stainlessMat
    );
    biteLockRing.rotation.z = Math.PI / 2;
    biteLockRing.position.set(-side * 0.0205, 0.002, 0.010);
    mcGroup.add(biteLockRing);

    // Hose compression boot exiting inboard front of reservoir
    const hoseBoot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0046, 0.0060, 0.022, 14),
      matteRubberMat
    );
    hoseBoot.rotation.z = Math.PI / 2;
    hoseBoot.position.set(-side * 0.029, 0.002, 0.010);
    mcGroup.add(hoseBoot);

    // Metallic compression ferrule at boot tip where braided hose exits
    const hoseFerrule = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0040, 0.0044, 0.0045, 12),
      tiBoltMat
    );
    hoseFerrule.rotation.z = Math.PI / 2;
    hoseFerrule.position.set(-side * 0.041, 0.002, 0.010);
    mcGroup.add(hoseFerrule);

    tilt.add(mcGroup);

    // Pivoting 1-Finger Ergonomic Lever Blade
    const leverPivot = new THREE.Group();
    leverPivot.name = side > 0 ? 'brakeLeverL' : 'brakeLeverR';
    leverPivot.position.set(side * 0.018, 0.004, 0.022);

    // Pivot pin cap
    const pin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0045, 0.0045, 0.026, 14),
      stainlessMat
    );
    leverPivot.add(pin);

    // Sculpted 1-finger blade extending outward toward grip zone
    const bladeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, -0.004),
      new THREE.Vector3(side * 0.016, -0.001, -0.008),
      new THREE.Vector3(side * 0.042, -0.002, -0.009),
      new THREE.Vector3(side * 0.068, -0.002, -0.015),
      new THREE.Vector3(side * 0.080, -0.002, -0.026), // Hooked tip
    ]);
    const bladeGeo = new THREE.TubeGeometry(bladeCurve, 22, 0.0044, 10, false);
    bladeGeo.scale(1.0, 1.45, 0.72); // Flatten vertically into forged lever blade
    const bladeMesh = new THREE.Mesh(bladeGeo, forgedLeverMat);
    leverPivot.add(bladeMesh);

    // Red finger-grip tip accent
    const tipCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.0048, 12, 10),
      anodizedRedMat
    );
    tipCap.position.set(side * 0.080, -0.002, -0.026);
    leverPivot.add(tipCap);

    tilt.add(leverPivot);
    handlebarGroup.add(asm);
    return leverPivot;
  }

  const brakeLeverL = buildHydraulicBrake(1);  // Left (+X) = Front Brake
  const brakeLeverR = buildHydraulicBrake(-1); // Right (-X) = Rear Brake

  // v45 Curved Hydraulic Brake Hoses & Shifter Housing (matte-black braided polymer, r=0.0028m)
  // Front brake hose arcs gracefully in front of the number plate / upper crown toward the fork guide
  const frontHoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.205, 0.012, 0.026),
    new THREE.Vector3(0.145, -0.016, 0.072),
    new THREE.Vector3(0.068, -0.056, 0.112),
    new THREE.Vector3(0.048, -0.118, 0.114),
    new THREE.Vector3(0.072, -0.188, 0.092),
    new THREE.Vector3(0.080, -0.246, 0.068),
  ]);
  const frontHose = new THREE.Mesh(
    new THREE.TubeGeometry(frontHoseCurve, 36, 0.0028, 10, false),
    hoseMat
  );
  frontHose.name = 'FrontBrakeHose';
  handlebarGroup.add(frontHose);

  // Rear brake hose sweeping gracefully past crown into sealed headtube/downtube rubber grommet port
  const rearHoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.205, 0.012, 0.026),
    new THREE.Vector3(-0.142, -0.022, 0.074),
    new THREE.Vector3(-0.062, -0.074, 0.106),
    new THREE.Vector3(-0.026, -0.132, 0.082),
    new THREE.Vector3(-0.022, -0.194, 0.022),
  ]);
  const rearHose = new THREE.Mesh(
    new THREE.TubeGeometry(rearHoseCurve, 34, 0.0028, 10, false),
    hoseMat
  );
  rearHose.name = 'RearBrakeHose';
  handlebarGroup.add(rearHose);

  // v45 Helper: Rubber Grommet Headtube / Downtube Cable Entry Port
  const buildEntryPortGrommet = (name, x, y, z, rotX = 0.52, rotZ = 0) => {
    const port = new THREE.Group();
    port.name = name;
    port.position.set(x, y, z);
    port.rotation.set(rotX, 0, rotZ);

    const flange = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0072, 0.0086, 0.006, 16),
      matteRubberMat
    );
    port.add(flange);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.0056, 0.0014, 8, 16),
      anodizedBlackMat
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.0025;
    port.add(collar);

    const sealRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0034, 0.0042, 0.011, 12),
      matteRubberMat
    );
    sealRing.position.y = 0.006;
    port.add(sealRing);

    return port;
  };
  handlebarGroup.add(buildEntryPortGrommet('RearBrakeEntryPort', -0.022, -0.194, 0.022, 0.62, 0.14));
  handlebarGroup.add(buildEntryPortGrommet('ShiftCableEntryPort', -0.015, -0.208, 0.014, 0.58, 0.18));

  // Tiny twin-cable organizer clip / band binding rear brake hose & shift housing mid-arc
  const cableClipGroup = new THREE.Group();
  cableClipGroup.name = 'CockpitCableOrganizerClip';
  cableClipGroup.position.set(-0.044, -0.098, 0.096);
  cableClipGroup.rotation.set(0.35, -0.55, 0.25);
  const clipBand = new THREE.Mesh(
    new THREE.TorusGeometry(0.0068, 0.0013, 8, 18),
    anodizedBlackMat
  );
  clipBand.scale.set(1.0, 1.45, 1.0);
  cableClipGroup.add(clipBand);
  handlebarGroup.add(cableClipGroup);

  // -------------------------------------------------------------------------
  // 8. 7-Speed Trigger Shifter (Right -X) & Dropper Remote (Left +X)
  // -------------------------------------------------------------------------
  const shifterGroup = new THREE.Group();
  shifterGroup.name = 'TriggerShifterR';
  orientOnBar(shifterGroup, 0.255);
  shifterGroup.position.y -= 0.024;
  shifterGroup.position.z += 0.004;
  shifterGroup.rotation.x += 0.22;

  const shifterBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.036, 0.026, 0.044),
    anodizedBlackMat
  );
  shifterGroup.add(shifterBody);

  // Shifter mounting link to brake clamp
  const shifterLink = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.024, 0.012),
    forgedLeverMat
  );
  shifterLink.position.set(0.014, 0.018, -0.004);
  shifterGroup.add(shifterLink);

  // v45 Metallic knurled barrel adjuster exiting inboard face of shifter housing
  const shifterBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0048, 0.0048, 0.012, 16),
    tiBoltMat
  );
  shifterBarrel.rotation.z = Math.PI / 2;
  shifterBarrel.position.set(0.023, 0.002, 0.010);
  shifterGroup.add(shifterBarrel);

  const shifterBarrelCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0056, 0.0056, 0.0032, 12),
    anodizedRedMat
  );
  shifterBarrelCollar.rotation.z = Math.PI / 2;
  shifterBarrelCollar.position.set(0.018, 0.002, 0.010);
  shifterGroup.add(shifterBarrelCollar);

  // Sculpted thumb upshift paddle (longer lower paddle)
  const paddleUp = new THREE.Mesh(
    new THREE.BoxGeometry(0.046, 0.006, 0.016),
    forgedLeverMat
  );
  paddleUp.position.set(-0.018, -0.016, -0.020);
  paddleUp.rotation.y = 0.35;
  shifterGroup.add(paddleUp);

  // Textured red thumb grip pad on paddle
  const paddlePad = new THREE.Mesh(
    new THREE.BoxGeometry(0.016, 0.007, 0.014),
    anodizedRedMat
  );
  paddlePad.position.set(-0.034, -0.016, -0.025);
  paddlePad.rotation.y = 0.35;
  shifterGroup.add(paddlePad);

  // Shorter downshift release paddle
  const paddleDown = new THREE.Mesh(
    new THREE.BoxGeometry(0.026, 0.005, 0.014),
    anodizedBlackMat
  );
  paddleDown.position.set(-0.010, -0.006, -0.026);
  paddleDown.rotation.y = 0.22;
  shifterGroup.add(paddleDown);

  handlebarGroup.add(shifterGroup);

  // v45 Shift cable housing curving cleanly alongside rear brake hose into headtube grommet
  const shiftCableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.184, -0.014, 0.032),
    new THREE.Vector3(-0.122, -0.048, 0.080),
    new THREE.Vector3(-0.044, -0.104, 0.094),
    new THREE.Vector3(-0.014, -0.156, 0.064),
    new THREE.Vector3(-0.015, -0.208, 0.014),
  ]);
  const shiftCable = new THREE.Mesh(
    new THREE.TubeGeometry(shiftCableCurve, 34, 0.0028, 10, false),
    hoseMat
  );
  shiftCable.name = 'ShiftCableHousing';
  handlebarGroup.add(shiftCable);

  // Compact Dropper / Lockout Thumb Remote (Left +X)
  const dropperGroup = new THREE.Group();
  dropperGroup.name = 'DropperRemoteL';
  orientOnBar(dropperGroup, 0.745);
  dropperGroup.position.y -= 0.022;
  dropperGroup.position.z += 0.004;

  const dropperClamp = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.020, 0.024),
    anodizedBlackMat
  );
  dropperGroup.add(dropperClamp);

  const dropperPaddle = new THREE.Mesh(
    new THREE.BoxGeometry(0.038, 0.006, 0.016),
    forgedLeverMat
  );
  dropperPaddle.position.set(0.014, -0.010, -0.018);
  dropperPaddle.rotation.y = -0.32;
  dropperGroup.add(dropperPaddle);

  const dropperTip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.006, 0.006, 0.0065, 16),
    knurledBlueMat
  );
  dropperTip.position.set(0.029, -0.010, -0.023);
  dropperGroup.add(dropperTip);

  handlebarGroup.add(dropperGroup);

  // -------------------------------------------------------------------------
  // 9. Stem-Mounted Rugged GPS Telemetry Bike Computer (FPV Centerpiece!)
  // -------------------------------------------------------------------------
  const gpsMount = new THREE.Group();
  gpsMount.name = 'GPSComputerMount';
  gpsMount.position.set(0, 0.026, 0.020);
  handlebarGroup.add(gpsMount);

  // Out-front CNC anodized bracket arms
  for (const side of [-1, 1]) {
    const bArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.007, 0.007, 0.048),
      anodizedBlackMat
    );
    bArm.position.set(side * 0.016, 0.004, 0.018);
    bArm.rotation.x = -0.35;
    gpsMount.add(bArm);
  }

  // Quarter-turn puck base
  const puck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.016, 0.007, 20),
    anodizedRedMat
  );
  puck.position.set(0, 0.010, 0.038);
  puck.rotation.x = 0.72;
  gpsMount.add(puck);

  // Rugged chamfered computer body tilted toward rider's FPV eyes
  const gpsBodyGroup = new THREE.Group();
  gpsBodyGroup.position.set(0, 0.031, 0.035);
  gpsBodyGroup.rotation.order = 'YXZ';
  gpsBodyGroup.rotation.y = Math.PI; // Flip screen (+Z) to face rider (-Z)!
  gpsBodyGroup.rotation.x = -0.64;   // Tilt upward cleanly toward rider's FPV eyes!
  gpsMount.add(gpsBodyGroup);

  const gw = 0.075;
  const gh = 0.057;
  const gr = 0.007;
  const gpsShape = new THREE.Shape();
  gpsShape.moveTo(-gw / 2 + gr, -gh / 2);
  gpsShape.lineTo(gw / 2 - gr, -gh / 2);
  gpsShape.quadraticCurveTo(gw / 2, -gh / 2, gw / 2, -gh / 2 + gr);
  gpsShape.lineTo(gw / 2, gh / 2 - gr);
  gpsShape.quadraticCurveTo(gw / 2, gh / 2, gw / 2 - gr, gh / 2);
  gpsShape.lineTo(-gw / 2 + gr, gh / 2);
  gpsShape.quadraticCurveTo(-gw / 2, gh / 2, -gw / 2, gh / 2 - gr);
  gpsShape.lineTo(-gw / 2, -gh / 2 + gr);
  gpsShape.quadraticCurveTo(-gw / 2, -gh / 2, -gw / 2 + gr, -gh / 2);
  const bodyGeo = new THREE.ExtrudeGeometry(gpsShape, {
    depth: 0.011,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0015,
    bevelSegments: 2,
    curveSegments: 6,
  });
  bodyGeo.translate(0, 0, -0.0055);
  const bodyMesh = new THREE.Mesh(bodyGeo, anodizedBlackMat);
  gpsBodyGroup.add(bodyMesh);

  // Orange ruggedized side bumper accents
  for (const side of [-1, 1]) {
    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(0.0045, 0.048, 0.0152),
      anodizedOrangeMat
    );
    bumper.position.set(side * 0.039, 0, 0);
    gpsBodyGroup.add(bumper);

    // Tactile side rubber buttons
    for (const by of [-0.014, 0.010]) {
      const btn = new THREE.Mesh(
        new THREE.BoxGeometry(0.004, 0.010, 0.007),
        matteRubberMat
      );
      btn.position.set(side * 0.042, by, 0);
      gpsBodyGroup.add(btn);
    }
  }

  // Dynamic 512x384 CanvasTexture telemetry screen
  const telemetryDisplay = createTelemetryDisplay(THREE);
  telemetryDisplay.mesh.position.set(0, 0.0005, 0.0076);
  gpsBodyGroup.add(telemetryDisplay.mesh);

  // Glossy protective glass border bezel
  const bezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.072, 0.055, 0.0012),
    new THREE.MeshPhysicalMaterial({
      color: 0x101318,
      roughness: 0.10,
      metalness: 0.15,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    })
  );
  bezel.position.set(0, 0.0005, 0.0096);
  gpsBodyGroup.add(bezel);

  // Enable clean shadows across the full assembly
  setShadows(forkSteerGroup, true, true);

  // -------------------------------------------------------------------------
  // Runtime Animation / Telemetry Update
  // -------------------------------------------------------------------------
  let smoothSteer = 0;
  let smoothCompress = 0;
  let smoothBrakeL = 0;
  let smoothBrakeR = 0;
  let hudAccum = 0;

  const sagRingL = steerPivot.getObjectByName('SagORingL');
  const sagRingR = steerPivot.getObjectByName('SagORingR');
  const gripRefL = handlebarGroup.getObjectByName('GripL');
  const gripRefR = handlebarGroup.getObjectByName('GripR');
  const legRefL = lowerForkGroup.getObjectByName('LowerForkLegL');
  const legRefR = lowerForkGroup.getObjectByName('LowerForkLegR');
  const archRef = lowerForkGroup.getObjectByName('ForkArchBrace');
  const mudLegRefL = lowerForkGroup.getObjectByName('MudOverlayLegL');
  const mudLegRefR = lowerForkGroup.getObjectByName('MudOverlayLegR');
  const mudArchRef = lowerForkGroup.getObjectByName('MudOverlayArch');
  const mudFenderRef = lowerForkGroup.getObjectByName('MudOverlayFender');
  const lowerHoseRef = lowerForkGroup.getObjectByName('LowerFrontBrakeHose');

  let dirtLevel = 0;

  function setDirtLevel(level = 0) {
    const d = clamp01(Number.isFinite(level) ? level : 0);
    if (Math.abs(d - dirtLevel) < 1e-4 && d !== 0) return;
    dirtLevel = d;

    const showMud = d > 0.005;
    mudOverlayMat.visible = showMud;
    mudFenderOverlayMat.visible = showMud;
    mudOverlayMat.opacity = d * 0.90;
    mudFenderOverlayMat.opacity = d * 0.94;

    // Subtle dusty/matte grime shift on lower castings & front fender while preserving v42 legibility
    lowerLegDecalMat.roughness = 0.32 + d * 0.28;
    lowerLegDecalMat.clearcoat = 0.65 * (1 - d * 0.68);
    fenderMat.roughness = 0.34 + d * 0.32;
    fenderMat.clearcoat = 0.45 * (1 - d * 0.72);
  }

  // Batch static leaf meshes per articulated sub-group while keeping animated & named refs intact
  mergeStaticMeshesInGroup(steerPivot, {
    exclude: [lowerForkGroup, handlebarGroup, upperCrown, capL, capR, sagRingL, sagRingR].filter(Boolean),
    recursive: true,
  });
  mergeStaticMeshesInGroup(lowerForkGroup, {
    exclude: [legRefL, legRefR, archRef, mudLegRefL, mudLegRefR, mudArchRef, mudFenderRef, lowerHoseRef].filter(Boolean),
    recursive: true,
  });
  if (gripRefL) mergeStaticMeshesInGroup(gripRefL, { recursive: true });
  if (gripRefR) mergeStaticMeshesInGroup(gripRefR, { recursive: true });
  mergeStaticMeshesInGroup(handlebarGroup, {
    exclude: [frontHose, rearHose, shiftCable, brakeLeverL, brakeLeverR, gripRefL, gripRefR, gpsMount].filter(Boolean),
    recursive: true,
  });

  function update(
    dt = 0.016,
    {
      steerAngle = 0,
      forkCompress01 = 0,
      brakeL = 0,
      brakeR = 0,
      speedKmh = 48,
      gradePct = -18,
      gear = 5,
      rpm = 92,
    } = {}
  ) {
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    const lerpRate = 1 - Math.exp(-18 * safeDt);

    const targetComp = clamp01(forkCompress01);
    const targetBL = clamp01(brakeL);
    const targetBR = clamp01(brakeR);

    smoothSteer += (steerAngle - smoothSteer) * lerpRate;
    smoothCompress += (targetComp - smoothCompress) * lerpRate;
    smoothBrakeL += (targetBL - smoothBrakeL) * lerpRate;
    smoothBrakeR += (targetBR - smoothBrakeR) * lerpRate;

    // 1. Steering cleanly around exact 63° local steerer Y axis
    steerPivot.rotation.y = smoothSteer;

    // 2. Fork compression sliding along local +Y steerer axis
    const travelM = smoothCompress * MAX_FORK_TRAVEL;
    lowerForkGroup.position.y = travelM;

    // Gently flex front brake hose so full 200mm compression never clips lower fork
    const hoseRatio = travelM / MAX_FORK_TRAVEL;
    frontHose.scale.set(1, 1 - hoseRatio * 0.18, 1 + hoseRatio * 0.12);

    // Push sag O-ring up to maximum recent compression mark visually
    const sagY = -0.175 + travelM;
    if (sagRingL && sagY > sagRingL.position.y) sagRingL.position.y = sagY;
    if (sagRingR && sagY > sagRingR.position.y) sagRingR.position.y = sagY;

    // 3. Hydraulic 1-finger brake lever pulls (rotates blade cleanly inward toward grip)
    brakeLeverL.rotation.y = -smoothBrakeL * 0.44;
    brakeLeverR.rotation.y = +smoothBrakeR * 0.44;

    // 4. Sync GPS telemetry display immediately whenever rounded values change
    //    (telemetryDisplay.updateHUD deduplicates via lastKey so idle frames cost zero redraws)
    telemetryDisplay.updateHUD(
      Math.round(speedKmh),
      gradePct,
      gear,
      rpm,
      smoothCompress,
      Math.min(1, smoothCompress * 0.85)
    );
  }

  function reset() {
    smoothSteer = 0;
    smoothCompress = 0;
    smoothBrakeL = 0;
    smoothBrakeR = 0;
    hudAccum = 0;
    steerPivot.rotation.y = 0;
    lowerForkGroup.position.y = 0;
    frontHose.scale.set(1, 1, 1);
    if (sagRingL) sagRingL.position.y = -0.175;
    if (sagRingR) sagRingR.position.y = -0.175;
    brakeLeverL.rotation.y = 0;
    brakeLeverR.rotation.y = 0;
    setDirtLevel(0);
  }

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    const localTextures = [
      carbonTex && carbonTex.map,
      carbonTex && carbonTex.bumpMap,
      gripTex && gripTex.map,
      gripTex && gripTex.bumpMap,
      knurlBump,
      barMarkTex,
      lowerDecalTex,
      fenderTex,
      numberPlateTex,
      braidedHoseBump,
      mudTex,
      telemetryDisplay && telemetryDisplay.texture,
    ];
    for (let i = 0; i < localTextures.length; i++) {
      if (localTextures[i]) textures.add(localTextures[i]);
    }

    forkSteerGroup.traverse((obj) => {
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
    forkSteerGroup,
    lowerForkGroup,
    handlebarGroup,
    brakeLeverL,
    brakeLeverR,
    telemetryDisplay: {
      mesh: telemetryDisplay.mesh,
      updateHUD(speedKmh, gradePct, gear, rpm) {
        telemetryDisplay.updateHUD(speedKmh, gradePct, gear, rpm, smoothCompress, smoothCompress * 0.85);
      },
    },
    setDirtLevel,
    update,
    reset,
    dispose,
  };
}
