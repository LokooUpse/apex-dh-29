/**
 * RiderHelmetModule.js — APEX DH-29 Rider V3
 * Ultra-detailed procedural full-face downhill MTB helmet (Fox Rampage Pro Carbon /
 * Troy Lee D4 Carbon inspired) + Oakley Airbrake MTB goggles.
 *
 * Coordinate system: Y-up, +Z forward, +X rider left, -X rider right (meters).
 * Local origin (0, 0, 0) = center of rider's head.
 * Target envelope: H ~0.25m (y: -0.12..+0.13), W ~0.22m (x: ±0.11), L ~0.31m (z: -0.155..+0.155).
 *
 * Zero external assets or CDNs. 100% procedural Three.js geometry + offscreen canvas PBR maps.
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// Procedural Canvas PBR Texture Generators
// ---------------------------------------------------------------------------

function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTexture(canvas, THREE, {
  repeatX = 1,
  repeatY = 1,
  srgb = false,
  wrapS = THREE.RepeatWrapping,
  wrapT = THREE.RepeatWrapping,
  anisotropy = 4,
} = {}) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  if (srgb && 'SRGBColorSpace' in THREE) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1024×1024 2×2 Twill Carbon Fiber PBR set (albedo, bump, roughness).
 */
function createCarbonPBRMaps(THREE, anisotropy = 4) {
  const origSize = 1024;
  const size = 512;
  const scale = size / origSize;
  const cell = 32; // 32px per tow bundle in original 1024 space -> 32×32 bundles

  const albedoC = makeCanvas(size, size);
  const bumpC = makeCanvas(size, size);
  const roughC = makeCanvas(size, size);
  if (!albedoC) return { map: null, bumpMap: null, roughnessMap: null };

  const aCtx = albedoC.getContext('2d');
  const bCtx = bumpC.getContext('2d');
  const rCtx = roughC.getContext('2d');

  aCtx.scale(scale, scale);
  bCtx.scale(scale, scale);
  rCtx.scale(scale, scale);

  // Base fill
  aCtx.fillStyle = '#0e1014';
  aCtx.fillRect(0, 0, origSize, origSize);
  bCtx.fillStyle = '#404040';
  bCtx.fillRect(0, 0, origSize, origSize);
  rCtx.fillStyle = '#707070';
  rCtx.fillRect(0, 0, origSize, origSize);

  const count = origSize / cell;

  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      // 2×2 twill pattern: (col + row) % 4 < 2 => horizontal weft on top
      const horiz = ((col + row) & 3) < 2;
      const x = col * cell;
      const y = row * cell;

      // Subtle cell-to-cell micro variation
      const jitter = ((Math.sin(row * 12.9898 + col * 78.233) * 43758.5453) % 1 + 1) % 1;
      const sheen = horiz ? (0.85 + jitter * 0.15) : (0.55 + jitter * 0.12);

      // Albedo gradient simulating curved fiber tow sheen
      const aGrad = horiz
        ? aCtx.createLinearGradient(x, y, x, y + cell)
        : aCtx.createLinearGradient(x, y, x + cell, y);

      const cEdge = Math.round(14 * sheen);
      const cMid = Math.round((horiz ? 54 : 38) * sheen);
      const cHi = Math.round((horiz ? 72 : 48) * sheen);

      aGrad.addColorStop(0.0, `rgb(${cEdge},${cEdge + 2},${cEdge + 5})`);
      aGrad.addColorStop(0.3, `rgb(${cMid},${cMid + 3},${cMid + 8})`);
      aGrad.addColorStop(0.5, `rgb(${cHi},${cHi + 4},${cHi + 10})`);
      aGrad.addColorStop(0.7, `rgb(${cMid},${cMid + 3},${cMid + 8})`);
      aGrad.addColorStop(1.0, `rgb(${cEdge},${cEdge + 2},${cEdge + 5})`);

      aCtx.fillStyle = aGrad;
      aCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);

      // Fine individual filament striations
      aCtx.strokeStyle = horiz ? 'rgba(200,215,235,0.08)' : 'rgba(180,195,215,0.06)';
      aCtx.lineWidth = 1;
      for (let f = 3; f < cell - 2; f += 4) {
        aCtx.beginPath();
        if (horiz) {
          aCtx.moveTo(x + 1, y + f);
          aCtx.lineTo(x + cell - 1, y + f);
        } else {
          aCtx.moveTo(x + f, y + 1);
          aCtx.lineTo(x + f, y + cell - 1);
        }
        aCtx.stroke();
      }

      // Bump gradient (convex pillowed tow)
      const bGrad = horiz
        ? bCtx.createLinearGradient(x, y, x, y + cell)
        : bCtx.createLinearGradient(x, y, x + cell, y);
      bGrad.addColorStop(0.0, '#2a2a2a');
      bGrad.addColorStop(0.5, horiz ? '#ececec' : '#d2d2d2');
      bGrad.addColorStop(1.0, '#2a2a2a');
      bCtx.fillStyle = bGrad;
      bCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);

      // Roughness map (lower value = glossier)
      const rGrad = horiz
        ? rCtx.createLinearGradient(x, y, x, y + cell)
        : rCtx.createLinearGradient(x, y, x + cell, y);
      rGrad.addColorStop(0.0, '#7a7a7a');
      rGrad.addColorStop(0.5, horiz ? '#2b2b2b' : '#424242');
      rGrad.addColorStop(1.0, '#7a7a7a');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
    }
  }

  return {
    map: finalizeTexture(albedoC, THREE, { repeatX: 3.5, repeatY: 3.5, srgb: true, anisotropy }),
    bumpMap: finalizeTexture(bumpC, THREE, { repeatX: 3.5, repeatY: 3.5, anisotropy }),
    roughnessMap: finalizeTexture(roughC, THREE, { repeatX: 3.5, repeatY: 3.5, anisotropy }),
  };
}

/**
 * 512×512 Perforated Stainless / Titanium Diamond Vent Mesh.
 */
function createDiamondMeshMaps(THREE, anisotropy = 4) {
  const size = 512;
  const c = makeCanvas(size, size);
  const b = makeCanvas(size, size);
  if (!c) return { map: null, bumpMap: null };

  const ctx = c.getContext('2d');
  const bCtx = b.getContext('2d');

  // Dark backing hole interior
  ctx.fillStyle = '#07080a';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, size, size);

  const step = 32;
  ctx.strokeStyle = '#9aa3b0';
  ctx.lineWidth = 4.5;
  bCtx.strokeStyle = '#e8e8e8';
  bCtx.lineWidth = 5;

  for (let y = -size; y < size * 2; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y + size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y - size);
    ctx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(size, y + size);
    bCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(size, y - size);
    bCtx.stroke();
  }

  // Highlight metallic strand intersections
  ctx.fillStyle = '#c8d0dc';
  for (let y = 0; y <= size; y += step / 2) {
    const offset = ((y / (step / 2)) & 1) ? step / 2 : 0;
    for (let x = offset; x <= size; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return {
    map: finalizeTexture(c, THREE, { repeatX: 2, repeatY: 2, srgb: true, anisotropy }),
    bumpMap: finalizeTexture(b, THREE, { repeatX: 2, repeatY: 2, anisotropy }),
  };
}

/**
 * 256×256 Dark Honeycomb Backing Texture for lateral cheek scoops & exhausts.
 */
function createHoneycombMap(THREE, anisotropy = 4) {
  const size = 256;
  const c = makeCanvas(size, size);
  const b = makeCanvas(size, size);
  if (!c) return { map: null, bumpMap: null };

  const ctx = c.getContext('2d');
  const bCtx = b.getContext('2d');

  ctx.fillStyle = '#060709';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#121212';
  bCtx.fillRect(0, 0, size, size);

  const r = 14;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);

  const drawHex = (g, cx, cy, rad) => {
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  };

  for (let col = -1; col < size / dx + 2; col++) {
    for (let row = -1; row < size / dy + 2; row++) {
      const cx = col * dx;
      const cy = row * dy + (col & 1 ? dy / 2 : 0);

      drawHex(ctx, cx, cy, r - 2.2);
      ctx.fillStyle = '#090b0f';
      ctx.fill();
      ctx.strokeStyle = '#3a404c';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      drawHex(bCtx, cx, cy, r - 2.2);
      bCtx.strokeStyle = '#d4d4d4';
      bCtx.lineWidth = 2.8;
      bCtx.stroke();
    }
  }

  return {
    map: finalizeTexture(c, THREE, { repeatX: 2.2, repeatY: 1.4, srgb: true, anisotropy }),
    bumpMap: finalizeTexture(b, THREE, { repeatX: 2.2, repeatY: 1.4, anisotropy }),
  };
}

/**
 * 1024×256 Woven Jacquard Elastic Goggle Strap ("APEX // 29").
 */
function createGoggleStrapMaps(THREE, anisotropy = 4) {
  const w = 1024;
  const h = 256;
  const c = makeCanvas(w, h);
  const b = makeCanvas(w, h);
  if (!c) return { map: null, bumpMap: null };

  const ctx = c.getContext('2d');
  const bCtx = b.getContext('2d');

  // Dark matte elastic base
  ctx.fillStyle = '#15171d';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 0, w, h);

  // Subtle horizontal woven ribs
  for (let y = 0; y < h; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, y, w, 3);
    bCtx.fillStyle = y % 12 === 0 ? '#a8a8a8' : '#3a3a3a';
    bCtx.fillRect(0, y, w, 3);
  }
  // Subtle vertical jacquard thread ticks
  for (let x = 0; x < w; x += 8) {
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fillRect(x, 0, 2, h);
    bCtx.fillStyle = 'rgba(255,255,255,0.16)';
    bCtx.fillRect(x, 0, 2, h);
  }

  // Top & bottom rose-magenta / silver pinstripe trim
  ctx.fillStyle = '#ff4d8d';
  ctx.fillRect(0, 22, w, 12);
  ctx.fillRect(0, h - 34, w, 12);

  ctx.fillStyle = '#cfd6e3';
  ctx.fillRect(0, 42, w, 4);
  ctx.fillRect(0, h - 46, w, 4);

  // Repeating bold racing diagonal hazard ticks in center band background
  ctx.save();
  ctx.fillStyle = 'rgba(255,77,141,0.10)';
  for (let x = -128; x < w + 128; x += 96) {
    ctx.beginPath();
    ctx.moveTo(x, 56);
    ctx.lineTo(x + 28, 56);
    ctx.lineTo(x + 4, h - 56);
    ctx.lineTo(x - 24, h - 56);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Crisp APEX // 29 woven typography (repeated cleanly across left/rear/right)
  const labels = [
    { x: 185, text: 'APEX // 29' },
    { x: 512, text: 'APEX // DH-29' },
    { x: 840, text: 'APEX // 29' },
  ];

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';

  for (const item of labels) {
    ctx.font = 'italic 900 58px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = '#f2f5fa';
    ctx.fillText(item.text, item.x, h / 2 + 2);

    // Rose accent slash glow over '//'
    ctx.fillStyle = '#ff4d8d';
    ctx.font = 'italic 900 58px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('//', item.x + (item.text.length > 10 ? 0 : 18), h / 2 + 2);

    // Raised jacquard thread bump for text
    bCtx.font = 'italic 900 58px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    bCtx.fillStyle = '#efefef';
    bCtx.fillText(item.text, item.x, h / 2 + 2);
  }

  return {
    map: finalizeTexture(c, THREE, {
      repeatX: 1,
      repeatY: 1,
      srgb: true,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      anisotropy,
    }),
    bumpMap: finalizeTexture(b, THREE, {
      repeatX: 1,
      repeatY: 1,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      anisotropy,
    }),
  };
}

/**
 * 1024×512 Iridium Rose-Gold / Magenta-Violet Mirror Lens Map.
 * Gives rich depth and crisp horizon reflection even in neutral studio lighting.
 */
function createIridiumLensMap(THREE, anisotropy = 4) {
  const origW = 1024;
  const origH = 512;
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  if (!c) return null;

  const ctx = c.getContext('2d');
  ctx.scale(w / origW, h / origH);

  // Vertical multi-band iridium spectrum sweep
  const vGrad = ctx.createLinearGradient(0, 0, 0, origH);
  vGrad.addColorStop(0.0, '#1e0b38');
  vGrad.addColorStop(0.18, '#5a1e72');
  vGrad.addColorStop(0.36, '#d93878');
  vGrad.addColorStop(0.50, '#ff866b');
  vGrad.addColorStop(0.62, '#ffd09c');
  vGrad.addColorStop(0.76, '#c43b85');
  vGrad.addColorStop(0.92, '#3a165a');
  vGrad.addColorStop(1.0, '#160926');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, origW, origH);

  // Horizontal Fresnel violet darkening at lateral lens edges
  const hGrad = ctx.createLinearGradient(0, 0, origW, 0);
  hGrad.addColorStop(0.0, 'rgba(30,10,58,0.68)');
  hGrad.addColorStop(0.22, 'rgba(90,22,110,0.18)');
  hGrad.addColorStop(0.50, 'rgba(255,210,180,0.14)');
  hGrad.addColorStop(0.78, 'rgba(90,22,110,0.18)');
  hGrad.addColorStop(1.0, 'rgba(30,10,58,0.68)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, origW, origH);

  // Subtle curved studio sky reflection streak near top third
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(origW * 0.08, origH * 0.24);
  ctx.quadraticCurveTo(origW * 0.5, origH * 0.14, origW * 0.92, origH * 0.26);
  ctx.lineTo(origW * 0.90, origH * 0.36);
  ctx.quadraticCurveTo(origW * 0.5, origH * 0.25, origW * 0.10, origH * 0.34);
  ctx.closePath();
  const sGrad = ctx.createLinearGradient(0, origH * 0.16, 0, origH * 0.36);
  sGrad.addColorStop(0, 'rgba(255,255,255,0.45)');
  sGrad.addColorStop(0.5, 'rgba(255,220,235,0.18)');
  sGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = sGrad;
  ctx.fill();
  ctx.restore();

  // Crisp subtle lower secondary bounce streak
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(origW * 0.20, origH * 0.72);
  ctx.quadraticCurveTo(origW * 0.5, origH * 0.65, origW * 0.80, origH * 0.73);
  ctx.lineTo(origW * 0.76, origH * 0.78);
  ctx.quadraticCurveTo(origW * 0.5, origH * 0.71, origW * 0.24, origH * 0.77);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,195,215,0.18)';
  ctx.fill();
  ctx.restore();

  return finalizeTexture(c, THREE, {
    repeatX: 1,
    repeatY: 1,
    srgb: true,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    anisotropy,
  });
}

// ---------------------------------------------------------------------------
// Sculpted Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Shared outer cranium radius function so the shell, temple pocket, EPS liner,
 * and goggle strap ALL hug the exact same mathematical surface with zero gaps.
 */
function evalCraniumPoint(theta, phi, inset = 0) {
  // phi: 0 (top crown) -> ~0.72*PI (lower neck rim)
  // theta: 0 (+Z front), PI/2 (+X rider left), PI (-Z back), -PI/2 (-X rider right)
  const sp = Math.sin(phi);
  const cp = Math.cos(phi);
  const st = Math.sin(theta);
  const ct = Math.cos(theta);

  // Base DH ovoid dimensions (matching envelope W±0.109, H -0.118..+0.128, L -0.148..+0.12)
  let rx = 0.106;
  let ryTop = 0.126;
  let ryBot = 0.114;
  let rzFront = 0.106;
  let rzBack = 0.136;

  // Elongated aggressive rear tail silhouette (Fox Rampage Pro Carbon profile)
  const rearWeight = Math.max(0, -ct);
  const midHeightBand = Math.exp(-Math.pow((phi - 1.38) / 0.52, 2));
  rzBack += 0.015 * Math.pow(rearWeight, 1.4) * midHeightBand;

  // Slight crown taper toward top for sleek aero look
  const crownTaper = 1.0 - 0.06 * Math.pow(Math.max(0, cp), 2.2);

  // Lower shell tuck under occiput
  const lowerTuck = phi > 1.72 ? Math.pow((phi - 1.72) / 0.65, 1.6) * 0.018 : 0;

  let x = sp * st * rx * crownTaper;
  let y = (cp >= 0 ? cp * ryTop : cp * ryBot);
  let z = sp * ct * (ct >= 0 ? rzFront : rzBack);

  // Flatten lower jaw/temple sides slightly for pro DH aggressive stance
  const sideWeight = Math.pow(Math.abs(st), 2.2);
  if (phi > 1.0 && phi < 2.1) {
    x *= 1.0 - 0.03 * sideWeight;
  }

  // Sculpted Center Spine Aero Crease running front brow -> rear crown
  const spineCenter = Math.exp(-Math.pow(st / 0.13, 2));
  const spineAlong = phi > 0.32 && phi < 2.25 ? Math.sin(((phi - 0.32) / 1.93) * Math.PI) : 0;
  const spineBoost = 0.0062 * spineCenter * spineAlong;
  y += spineBoost * Math.max(0.25, cp);
  z -= spineBoost * rearWeight * 0.85;

  // Twin lateral aero channels sweeping back from brow corners
  const chanAbs = Math.abs(Math.abs(st) - 0.44);
  const chanCross = Math.exp(-Math.pow(chanAbs / 0.11, 2));
  const chanAlong = phi > 0.55 && phi < 1.85 ? Math.sin(((phi - 0.55) / 1.30) * Math.PI) : 0;
  const chanRecess = 0.0044 * chanCross * chanAlong * (1 - 0.3 * Math.max(0, ct));
  x -= Math.sign(st) * chanRecess * Math.abs(st);
  y -= chanRecess * Math.max(0.2, cp);
  z += chanRecess * ct * 0.4;

  // Recessed Temple Pocket for Goggle Strap (clean horizontal groove around y ≈ 0.012..0.044)
  const strapBand = Math.exp(-Math.pow((y - 0.012) / 0.025, 2));
  const strapAngle = Math.max(0, Math.min(1, (0.68 - ct) * 1.6)); // sides & rear only
  const pocketDepth = 0.0038 * strapBand * strapAngle;
  x -= Math.sign(st) * pocketDepth * Math.abs(st);
  z -= ct * pocketDepth;

  // Slight front brow peak forward flare above eyeport
  const browFlare = Math.exp(-Math.pow((y - 0.068) / 0.026, 2)) * Math.pow(Math.max(0, ct), 2.5);
  z += 0.0085 * browFlare;

  // Apply lower occiput tuck
  if (ct < 0) {
    z += lowerTuck * rearWeight;
    x *= 1.0 - lowerTuck * 1.1;
  } else {
    // Taper front lower cheek cut below eyeport so chinbar joins crisply
    if (y < 0.01 && ct > 0.48) {
      const cut = Math.min(1, (ct - 0.48) / 0.52) * Math.min(1, (0.01 - y) / 0.08);
      z -= 0.016 * cut;
    }
  }

  // Uniform normal-ish inset for inner EPS shell
  if (inset !== 0) {
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    x -= (x / len) * inset;
    y -= (y / len) * inset;
    z -= (z / len) * inset;
  }

  return [x, y, z];
}

/**
 * Builds the main 48×36 sculpted cranium carbon shell (or inner EPS foam shell).
 */
function buildCraniumShellGeometry(THREE, segU = 48, segV = 36, inset = 0) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const phiStart = 0.025; // tiny pole cap avoids degenerate normal pinch
  const phiEnd = 2.26;    // cleanly down to neck/base rim

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const phi = phiStart + v * (phiEnd - phiStart);

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = -Math.PI + u * Math.PI * 2;
      let [x, y, z] = evalCraniumPoint(theta, phi, inset);

      // Push lower front slightly back inside the eyeport zone for realistic depth
      if (inset === 0 && z > 0.032 && y < 0.048 && y > -0.042) {
        const horiz = Math.exp(-Math.pow(x / 0.072, 4));
        const vert = Math.exp(-Math.pow((y - 0.004) / 0.036, 4));
        const recess = 0.016 * horiz * vert;
        z -= recess;
      }

      // Sweep base neck line slightly higher at the rear for DH mobility
      if (iv === segV) {
        const backLift = Math.max(0, -Math.cos(theta)) * 0.018;
        y += backLift;
      }

      positions.push(x, y, z);
      uvs.push(u * 2.0, v * 1.4);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Close the very top crown pole cleanly
  const topCenterIdx = positions.length / 3;
  const [, topY, topZ] = evalCraniumPoint(0, 0.001, inset);
  positions.push(0, topY, topZ);
  uvs.push(0.5, 0);
  for (let iu = 0; iu < segU; iu++) {
    indices.push(topCenterIdx, iu + 1, iu);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single tapered sculpted jaw arm lofted from the ear pod forward to the chin prow.
 */
function buildJawArmGeometry(THREE, side) {
  // side: +1 = rider left (+X), -1 = rider right (-X)
  const stations = [
    // Ear-pod root (broad, high)
    { cx: 0.095 * side, cy: -0.056, cz: -0.012, w: 0.020, h: 0.044, tilt: 0.14 * side },
    { cx: 0.092 * side, cy: -0.062, cz: 0.024,  w: 0.019, h: 0.039, tilt: 0.10 * side },
    { cx: 0.080 * side, cy: -0.069, cz: 0.062,  w: 0.017, h: 0.034, tilt: 0.06 * side },
    { cx: 0.058 * side, cy: -0.072, cz: 0.102,  w: 0.016, h: 0.031, tilt: 0.02 * side },
    { cx: 0.030 * side, cy: -0.071, cz: 0.132,  w: 0.015, h: 0.030, tilt: 0.00 },
  ];

  // Beveled hexagonal-oval cross section (10 pts)
  const profileAngles = 10;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    const u = s / (stations.length - 1);
    for (let p = 0; p <= profileAngles; p++) {
      const a = (p / profileAngles) * Math.PI * 2;
      // Slightly squared aggressive outer chamfer
      const sx = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), 0.72) * st.w;
      const sy = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.78) * st.h;
      const rx = sx * Math.cos(st.tilt) - sy * Math.sin(st.tilt);
      const ry = sx * Math.sin(st.tilt) + sy * Math.cos(st.tilt);
      positions.push(st.cx + rx, st.cy + ry, st.cz);
      uvs.push(u, p / profileAngles);
    }
  }

  const stride = profileAngles + 1;
  for (let s = 0; s < stations.length - 1; s++) {
    for (let p = 0; p < profileAngles; p++) {
      const a = s * stride + p;
      const b = a + 1;
      const c = (s + 1) * stride + p;
      const d = c + 1;
      if (side > 0) {
        indices.push(a, c, b);
        indices.push(b, c, d);
      } else {
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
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
 * Builds the aggressive double-curved aerodynamic DH moto visor.
 */
function buildMotoVisorGeometry(THREE, segU = 28, segV = 12) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = rear brow attachment, 1 = front leading tip
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0 = right (-X), 1 = left (+X)
      const s = (u - 0.5) * 2; // -1 .. +1

      // Width tapers slightly toward front tip for aggressive moto cut
      const halfWidth = 0.104 - 0.022 * Math.pow(v, 1.35);
      const x = s * halfWidth;

      // Forward sweep with subtle pointed center prow
      const prow = (1 - Math.abs(s)) * 0.016 * Math.pow(v, 1.15);
      const z = 0.028 + v * 0.108 + prow - 0.024 * s * s;

      // Double curvature: arch across X + gentle droop along Z + crisp center ridge
      const arch = -0.044 * s * s * (1 - 0.25 * v);
      const droop = 0.098 + 0.010 * Math.sin(v * Math.PI * 0.72) - 0.022 * Math.pow(v, 1.8);
      const ridge = 0.0052 * Math.exp(-Math.pow(s / 0.14, 2)) * (0.35 + 0.65 * v);
      const sideEdgeDrop = -0.012 * Math.pow(Math.abs(s), 3.0) * (1 - 0.4 * v);
      const y = droop + arch + ridge + sideEdgeDrop;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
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
 * Builds the thick trailing/leading visor accent stripe following the exact visor tip curve.
 */
function buildVisorTipStripeGeometry(THREE, segU = 28) {
  const pts = [];
  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU;
    const s = (u - 0.5) * 2;
    const v = 0.99;
    const halfWidth = 0.104 - 0.022 * Math.pow(v, 1.35);
    const x = s * halfWidth;
    const prow = (1 - Math.abs(s)) * 0.016 * Math.pow(v, 1.15);
    const z = 0.028 + v * 0.108 + prow - 0.024 * s * s + 0.0012;
    const arch = -0.044 * s * s * (1 - 0.25 * v);
    const droop = 0.098 + 0.010 * Math.sin(v * Math.PI * 0.72) - 0.022 * Math.pow(v, 1.8);
    const ridge = 0.0052 * Math.exp(-Math.pow(s / 0.14, 2)) * (0.35 + 0.65 * v);
    const sideEdgeDrop = -0.012 * Math.pow(Math.abs(s), 3.0) * (1 - 0.4 * v);
    pts.push(new THREE.Vector3(x, droop + arch + ridge + sideEdgeDrop, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, 24, 0.0026, 6, false);
}

/**
 * Builds a curved goggle mirror lens following a cylindrical wrap around the eyeport.
 */
function buildCurvedLensGeometry(THREE, segU = 36, segV = 14) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const arcHalf = 0.76; // radians each side
  const cylR = 0.099;
  const centerZ = 0.012;

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = bottom edge, 1 = top brow edge
    const sv = (v - 0.5) * 2; // -1 .. +1

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const su = (u - 0.5) * 2; // -1 .. +1
      const ang = su * arcHalf;

      // Sculpted Oakley Airbrake bottom nose-bridge notch
      const noseNotch = 0.013 * Math.exp(-Math.pow(su / 0.20, 2)) * Math.max(0, 1 - v * 2.2);
      // Slight outer-edge height taper
      const halfH = 0.032 - 0.0045 * Math.pow(Math.abs(su), 2.2);
      // Subtle spherical bulge forward
      const bulge = 0.0065 * (1 - su * su * 0.65) * (1 - sv * sv * 0.7);

      const x = Math.sin(ang) * (cylR + bulge);
      const z = centerZ + Math.cos(ang) * (cylR + bulge);
      const y = 0.010 + sv * halfH + noseNotch;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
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
 * Builds the closed wrap-around Oakley Airbrake goggle frame (outer rim or triple foam backing).
 */
function buildGoggleFrameLoopGeometry(THREE, tubeRadius = 0.0068, rOffset = 0, yShift = 0, foamSquash = 1.0) {
  const pts = [];
  const arcHalf = 0.80;
  const cylR = 0.0985 + rOffset;
  const centerZ = 0.012;
  const count = 44;

  // Top edge (left to right)
  for (let i = 0; i <= count; i++) {
    const su = 1 - (i / count) * 2;
    const ang = su * arcHalf;
    const halfH = (0.0355 - 0.005 * Math.pow(Math.abs(su), 2.2)) * foamSquash;
    const bulge = 0.002 * (1 - su * su * 0.5);
    pts.push(new THREE.Vector3(
      Math.sin(ang) * (cylR + bulge),
      0.010 + yShift + halfH,
      centerZ + Math.cos(ang) * (cylR + bulge)
    ));
  }
  // Right outer edge down
  pts.push(new THREE.Vector3(
    Math.sin(-arcHalf - 0.04) * cylR,
    0.010 + yShift,
    centerZ + Math.cos(-arcHalf - 0.04) * cylR
  ));
  // Bottom edge (right to left) with sculpted nose notch
  for (let i = 0; i <= count; i++) {
    const su = -1 + (i / count) * 2;
    const ang = su * arcHalf;
    const noseNotch = 0.0145 * Math.exp(-Math.pow(su / 0.19, 2));
    const halfH = (0.0355 - 0.005 * Math.pow(Math.abs(su), 2.2)) * foamSquash;
    const bulge = 0.002 * (1 - su * su * 0.5);
    pts.push(new THREE.Vector3(
      Math.sin(ang) * (cylR + bulge),
      0.010 + yShift - halfH + noseNotch,
      centerZ + Math.cos(ang) * (cylR + bulge)
    ));
  }
  // Left outer edge up
  pts.push(new THREE.Vector3(
    Math.sin(arcHalf + 0.04) * cylR,
    0.010 + yShift,
    centerZ + Math.cos(arcHalf + 0.04) * cylR
  ));

  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.25);
  return new THREE.TubeGeometry(curve, 64, tubeRadius, 8, true);
}

/**
 * Builds the woven jacquard elastic goggle strap hugging the helmet temple recess.
 */
function buildGoggleStrapGeometry(THREE, segU = 64) {
  const halfStrapH = 0.0205;
  const thickness = 0.0026;
  const positions = [];
  const uvs = [];
  const indices = [];

  // Wrap from left outrigger (theta ≈ +0.86) around rear (PI / -PI) to right outrigger (theta ≈ -0.86)
  const thetaStart = 0.86;
  const thetaSpan = (Math.PI * 2) - (thetaStart * 2); // ~4.563 rad sweeping behind the head

  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU;
    const theta = thetaStart + u * thetaSpan;
    const phiMid = 1.48; // aligned directly inside the recessed temple pocket

    // Outer & inner radius at the pocket center
    const [bx, by, bz] = evalCraniumPoint(theta, phiMid, 0);
    const len = Math.sqrt(bx * bx + bz * bz) || 1;
    const nx = bx / len;
    const nz = bz / len;

    // Slight smooth outward bow at very rear so strap rides cleanly over shell ridge
    const rearClear = 0.0025 + 0.0018 * Math.max(0, -Math.cos(theta));
    const yCenter = 0.012;

    // Upper outer, lower outer (single crisp ribbon; thickness handled by double side or tiny shell offset)
    const ox = bx + nx * (rearClear + thickness);
    const oz = bz + nz * (rearClear + thickness);

    positions.push(ox, yCenter + halfStrapH, oz);
    uvs.push(u, 1);

    positions.push(ox, yCenter - halfStrapH, oz);
    uvs.push(u, 0);
  }

  for (let iu = 0; iu < segU; iu++) {
    const a = iu * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Helper: builds a recessed aero vent (beveled carbon outer bezel + dark well + metallic mesh).
 */
function createRecessedVent(THREE, {
  w = 0.032,
  h = 0.012,
  depth = 0.008,
  carbonMat,
  wellMat,
  meshMat,
  accentMat = null,
}) {
  const g = new THREE.Group();

  // Outer beveled carbon bezel frame
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(hw, hh) * 0.42;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const hole = new THREE.Path();
  const iw = hw - 0.0032;
  const ih = hh - 0.0026;
  const ir = Math.min(iw, ih) * 0.35;
  hole.moveTo(-iw + ir, -ih);
  hole.lineTo(iw - ir, -ih);
  hole.quadraticCurveTo(iw, -ih, iw, -ih + ir);
  hole.lineTo(iw, ih - ir);
  hole.quadraticCurveTo(iw, ih, iw - ir, ih);
  hole.lineTo(-iw + ir, ih);
  hole.quadraticCurveTo(-iw, ih, -iw, ih - ir);
  hole.lineTo(-iw, -ih + ir);
  hole.quadraticCurveTo(-iw, -ih, -iw + ir, -ih);
  shape.holes.push(hole);

  const bezelGeo = new THREE.ExtrudeGeometry(shape, {
    depth: depth * 0.55,
    bevelEnabled: true,
    bevelThickness: 0.0014,
    bevelSize: 0.0012,
    bevelSegments: 2,
  });
  bezelGeo.center();
  const bezel = new THREE.Mesh(bezelGeo, carbonMat);
  bezel.castShadow = true;
  bezel.receiveShadow = true;
  g.add(bezel);

  // Dark inner recess well
  const wellGeo = new THREE.PlaneGeometry(iw * 2.02, ih * 2.02);
  const well = new THREE.Mesh(wellGeo, wellMat);
  well.position.z = -depth * 0.25;
  g.add(well);

  // Perforated metallic mesh grille seated inside bezel
  const meshGeo = new THREE.PlaneGeometry(iw * 1.98, ih * 1.98);
  const grille = new THREE.Mesh(meshGeo, meshMat);
  grille.position.z = -depth * 0.04;
  g.add(grille);

  // Optional anodized trim rib across vent
  if (accentMat) {
    const barGeo = new THREE.BoxGeometry(iw * 1.9, 0.0018, 0.0024);
    const bar = new THREE.Mesh(barGeo, accentMat);
    bar.position.z = depth * 0.14;
    g.add(bar);
  }

  return g;
}

/**
 * Helper: builds an anodized CNC thumb-bolt with knurled washer ring & recessed hex socket.
 */
function createCNCHardwareBolt(THREE, { radius = 0.011, anodizeMat, darkMetalMat }) {
  const g = new THREE.Group();

  // Base recessed washer collar
  const collarGeo = new THREE.CylinderGeometry(radius * 1.18, radius * 1.24, 0.0038, 12);
  collarGeo.rotateX(Math.PI / 2);
  const collar = new THREE.Mesh(collarGeo, darkMetalMat);
  collar.castShadow = true;
  g.add(collar);

  // Anodized rose CNC main disc
  const discGeo = new THREE.CylinderGeometry(radius, radius * 1.04, 0.0056, 12);
  discGeo.rotateX(Math.PI / 2);
  const disc = new THREE.Mesh(discGeo, anodizeMat);
  disc.position.z = 0.0018;
  disc.castShadow = true;
  g.add(disc);

  // Knurled grip notches around perimeter (12 micro ribs)
  const ribGeo = new THREE.BoxGeometry(0.0016, 0.0022, 0.0048);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rib = new THREE.Mesh(ribGeo, anodizeMat);
    rib.position.set(
      Math.cos(a) * (radius * 0.99),
      Math.sin(a) * (radius * 0.99),
      0.0018
    );
    rib.rotation.z = a + Math.PI / 2;
    g.add(rib);
  }

  // Dark inner hex socket cap
  const hexGeo = new THREE.CylinderGeometry(radius * 0.34, radius * 0.34, 0.0032, 6);
  hexGeo.rotateX(Math.PI / 2);
  const hex = new THREE.Mesh(hexGeo, darkMetalMat);
  hex.position.z = 0.0044;
  g.add(hex);

  return g;
}

// ---------------------------------------------------------------------------
// Main Export
// ---------------------------------------------------------------------------

/**
 * Builds the ultra-detailed APEX DH-29 Rider V3 full-face helmet + goggles.
 *
 * @param {object} THREE — Three.js module namespace
 * @param {object} [opts]
 * @param {string} [opts.accentColor='#ff4d8d'] — Anodized rose-magenta accent color
 * @param {number} [opts.anisotropy=4] — Texture anisotropy level
 * @returns {{ headGroup: THREE.Group, dispose: () => void }}
 */
function applySunsetRimLight(mat, intensity = 0.30, key = 'helmet-gloss') {
  if (!mat) return mat;
  const rimStr = Number(intensity).toFixed(3);
  mat.customProgramCacheKey = () => `apex-sunset-rim-${key}-${rimStr}`;
  mat.onBeforeCompile = (shader) => {
    const snippet = `
      float _dhNdotV = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
      float _dhFresnel = pow(1.0 - _dhNdotV, 2.8);
      float _dhUpBias = smoothstep(-0.2, 0.75, normal.y);
      float _dhRim = _dhFresnel * (0.35 + 0.65 * _dhUpBias);
      outgoingLight += vec3(1.0, 0.72, 0.48) * _dhRim * ${rimStr};
    `;
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${snippet}\n#include <opaque_fragment>`
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${snippet}\n#include <dithering_fragment>`
      );
    }
  };
  mat.needsUpdate = true;
  return mat;
}

export function buildRiderHelmet(THREE, opts = {}) {
  const accentHex = opts.accentColor ?? '#ff4d8d';
  const anisotropy = opts.anisotropy ?? 4;

  const headGroup = new THREE.Group();
  headGroup.name = 'RiderFullFaceHelmet';

  // Track created textures for clean disposal
  const textures = [];
  const trackTex = (t) => {
    if (t) textures.push(t);
    return t;
  };

  // --- Procedural PBR Textures ---
  const carbonMaps = createCarbonPBRMaps(THREE, anisotropy);
  trackTex(carbonMaps.map);
  trackTex(carbonMaps.bumpMap);
  trackTex(carbonMaps.roughnessMap);

  const diamondMaps = createDiamondMeshMaps(THREE, anisotropy);
  trackTex(diamondMaps.map);
  trackTex(diamondMaps.bumpMap);

  const honeycombMaps = createHoneycombMap(THREE, anisotropy);
  trackTex(honeycombMaps.map);
  trackTex(honeycombMaps.bumpMap);

  const strapMaps = createGoggleStrapMaps(THREE, anisotropy);
  trackTex(strapMaps.map);
  trackTex(strapMaps.bumpMap);

  const iridiumMap = trackTex(createIridiumLensMap(THREE, anisotropy));

  // --- Shared PBR Materials ---
  const carbonShellMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: carbonMaps.map,
    bumpMap: carbonMaps.bumpMap,
    bumpScale: 0.0018,
    roughnessMap: carbonMaps.roughnessMap,
    roughness: 0.42,
    metalness: 0.28,
    clearcoat: 0.92,
    clearcoatRoughness: 0.12,
  });

  const carbonMatteMat = new THREE.MeshStandardMaterial({
    color: 0xd0d4dc,
    map: carbonMaps.map,
    bumpMap: carbonMaps.bumpMap,
    bumpScale: 0.0014,
    roughness: 0.56,
    metalness: 0.20,
  });

  const anodizedRoseMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    metalness: 0.88,
    roughness: 0.22,
  });

  const anodizedDarkMat = new THREE.MeshStandardMaterial({
    color: 0x2a303b,
    metalness: 0.82,
    roughness: 0.30,
    envMapIntensity: 1.20,
  });

  const rubberTrimMat = new THREE.MeshStandardMaterial({
    color: 0x252a34,
    metalness: 0.04,
    roughness: 0.82,
  });

  const epsFoamMat = new THREE.MeshStandardMaterial({
    color: 0x232831,
    metalness: 0.0,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });

  const cheekPadMat = new THREE.MeshStandardMaterial({
    color: 0x2b303b,
    metalness: 0.0,
    roughness: 0.88,
  });

  const ventWellMat = new THREE.MeshBasicMaterial({
    color: 0x050608,
  });

  const diamondMeshMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: diamondMaps.map,
    bumpMap: diamondMaps.bumpMap,
    bumpScale: 0.0022,
    metalness: 0.86,
    roughness: 0.32,
  });

  const honeycombMeshMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: honeycombMaps.map,
    bumpMap: honeycombMaps.bumpMap,
    bumpScale: 0.0025,
    metalness: 0.45,
    roughness: 0.58,
  });

  const goggleFrameMat = new THREE.MeshStandardMaterial({
    color: 0x282d38,
    metalness: 0.16,
    roughness: 0.40,
    envMapIntensity: 1.10,
  });

  const goggleFoamMat = new THREE.MeshStandardMaterial({
    color: 0x212630,
    metalness: 0.0,
    roughness: 0.94,
  });

  const goggleLensMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: iridiumMap,
    metalness: 0.92,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.9,
    iridescenceIOR: 1.38,
    side: THREE.DoubleSide,
  });

  const goggleStrapMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: strapMaps.map,
    bumpMap: strapMaps.bumpMap,
    bumpScale: 0.0016,
    metalness: 0.02,
    roughness: 0.84,
    side: THREE.DoubleSide,
  });

  const redLedMat = new THREE.MeshStandardMaterial({
    color: 0xff2244,
    emissive: 0xff1133,
    emissiveIntensity: 1.4,
    roughness: 0.3,
    metalness: 0.1,
  });

  applySunsetRimLight(carbonShellMat, 0.30, 'helmet-gloss');
  applySunsetRimLight(carbonMatteMat, 0.24, 'helmet-matte');
  applySunsetRimLight(goggleFrameMat, 0.24, 'goggle-frame');
  applySunsetRimLight(goggleStrapMat, 0.24, 'goggle-strap');

  const allMaterials = [
    carbonShellMat,
    carbonMatteMat,
    anodizedRoseMat,
    anodizedDarkMat,
    rubberTrimMat,
    epsFoamMat,
    cheekPadMat,
    ventWellMat,
    diamondMeshMat,
    honeycombMeshMat,
    goggleFrameMat,
    goggleFoamMat,
    goggleLensMat,
    goggleStrapMat,
    redLedMat,
  ];

  const shadowOn = (mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // =========================================================================
  // 1. MULTI-PART SCULPTED CARBON SHELL (48×36)
  // =========================================================================
  const shellGroup = new THREE.Group();
  shellGroup.name = 'CarbonShell';
  headGroup.add(shellGroup);

  const craniumGeo = buildCraniumShellGeometry(THREE, 48, 36, 0);
  const craniumMesh = shadowOn(new THREE.Mesh(craniumGeo, carbonShellMat));
  craniumMesh.name = 'CraniumOuterShell';
  shellGroup.add(craniumMesh);

  // Subtle raised racing stripe center spine decal on top crown
  const spinePts = [];
  for (let i = 0; i <= 18; i++) {
    const phi = 0.24 + (i / 18) * 1.46;
    const [, y, z] = evalCraniumPoint(Math.PI, phi, -0.0011);
    spinePts.push(new THREE.Vector3(0, y, z));
  }
  const spineCurve = new THREE.CatmullRomCurve3(spinePts);
  const spineTrimGeo = new THREE.TubeGeometry(spineCurve, 20, 0.0022, 6, false);
  shellGroup.add(shadowOn(new THREE.Mesh(spineTrimGeo, anodizedRoseMat)));

  // Bottom Rubber Edge Trim Gasket wrapping around lower neck opening
  const gasketPts = [];
  const gSteps = 44;
  for (let i = 0; i < gSteps; i++) {
    const theta = -Math.PI + (i / gSteps) * Math.PI * 2;
    let [x, y, z] = evalCraniumPoint(theta, 2.26, -0.0012);
    const backLift = Math.max(0, -Math.cos(theta)) * 0.018;
    y += backLift;
    // Slight dip along front jaw root so gasket connects seamlessly
    if (z > 0.025) z = 0.025;
    gasketPts.push(new THREE.Vector3(x, y, z));
  }
  const gasketCurve = new THREE.CatmullRomCurve3(gasketPts, true);
  const gasketGeo = new THREE.TubeGeometry(gasketCurve, 48, 0.0046, 8, true);
  const gasketMesh = shadowOn(new THREE.Mesh(gasketGeo, rubberTrimMat));
  gasketMesh.name = 'BottomEdgeGasket';
  shellGroup.add(gasketMesh);

  // =========================================================================
  // 2. INTERIOR REALISM (EPS Foam Liner + Cheek Pads + Chin Curtain)
  // =========================================================================
  const interiorGroup = new THREE.Group();
  interiorGroup.name = 'HelmetInterior';
  headGroup.add(interiorGroup);

  const epsGeo = buildCraniumShellGeometry(THREE, 28, 22, 0.011);
  const epsMesh = new THREE.Mesh(epsGeo, epsFoamMat);
  epsMesh.name = 'EPSInnerFoam';
  interiorGroup.add(epsMesh);

  // Plush sculpted left & right cheek pads visible inside eyeport/chinbar opening
  for (const side of [-1, 1]) {
    const padGeo = new THREE.SphereGeometry(0.036, 12, 10);
    padGeo.scale(0.68, 0.88, 1.38);
    const pad = new THREE.Mesh(padGeo, cheekPadMat);
    pad.position.set(0.059 * side, -0.048, 0.032);
    pad.rotation.set(0.12, -0.22 * side, 0.1 * side);
    interiorGroup.add(pad);
  }

  // Dark inner neck curtain / bottom plate sealing hollow interior view from below
  const curtainGeo = new THREE.CircleGeometry(0.088, 18);
  curtainGeo.rotateX(Math.PI / 2);
  curtainGeo.scale(0.95, 1.0, 1.16);
  const curtain = new THREE.Mesh(curtainGeo, epsFoamMat);
  curtain.position.set(0, -0.086, -0.008);
  interiorGroup.add(curtain);

  // =========================================================================
  // 3. PROTRUDING SCULPTED CHINBAR + MOUTH INTAKE + CHEEK SCOOPS
  // =========================================================================
  const chinGroup = new THREE.Group();
  chinGroup.name = 'SculptedChinbar';
  headGroup.add(chinGroup);

  // Dual swept jaw arms
  const leftJaw = shadowOn(new THREE.Mesh(buildJawArmGeometry(THREE, 1), carbonShellMat));
  const rightJaw = shadowOn(new THREE.Mesh(buildJawArmGeometry(THREE, -1), carbonShellMat));
  leftJaw.name = 'ChinbarJawLeft';
  rightJaw.name = 'ChinbarJawRight';
  chinGroup.add(leftJaw, rightJaw);

  // Beveled angular front chin nose piece
  const chinShape = new THREE.Shape();
  chinShape.moveTo(-0.044, -0.026);
  chinShape.lineTo(-0.026, -0.034);
  chinShape.lineTo(0.026, -0.034);
  chinShape.lineTo(0.044, -0.026);
  chinShape.lineTo(0.048, 0.008);
  chinShape.lineTo(0.030, 0.022);
  chinShape.lineTo(-0.030, 0.022);
  chinShape.lineTo(-0.048, 0.008);
  chinShape.closePath();

  const chinNoseGeo = new THREE.ExtrudeGeometry(chinShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 3,
  });
  chinNoseGeo.center();
  const chinNose = shadowOn(new THREE.Mesh(chinNoseGeo, carbonShellMat));
  chinNose.name = 'ChinbarAngularNose';
  chinNose.position.set(0, -0.068, 0.132);
  chinNose.rotation.x = 0.14;
  chinGroup.add(chinNose);

  // Dark inner chinbar lining block (prevents seeing straight through behind mouth grille)
  const chinBackGeo = new THREE.BoxGeometry(0.088, 0.044, 0.036);
  const chinBack = new THREE.Mesh(chinBackGeo, epsFoamMat);
  chinBack.position.set(0, -0.066, 0.106);
  chinBack.rotation.x = 0.12;
  chinGroup.add(chinBack);

  // Recessed Mouth-Intake Frame with perforated stainless diamond mesh + rose trim bar
  const mouthIntake = createRecessedVent(THREE, {
    w: 0.062,
    h: 0.028,
    depth: 0.011,
    carbonMat: carbonMatteMat,
    wellMat: ventWellMat,
    meshMat: diamondMeshMat,
    accentMat: anodizedRoseMat,
  });
  mouthIntake.name = 'MouthIntakeGrille';
  mouthIntake.position.set(0, -0.068, 0.149);
  mouthIntake.rotation.x = 0.16;
  chinGroup.add(mouthIntake);

  // Tiny vertical center divider rib inside mouth intake
  const mouthRibGeo = new THREE.BoxGeometry(0.0032, 0.024, 0.004);
  const mouthRib = new THREE.Mesh(mouthRibGeo, anodizedDarkMat);
  mouthRib.position.set(0, -0.068, 0.1505);
  mouthRib.rotation.x = 0.16;
  chinGroup.add(mouthRib);

  // Twin lateral chinbar rubber underside trim curves
  for (const side of [-1, 1]) {
    const chinTrimPts = [
      new THREE.Vector3(0.090 * side, -0.088, 0.012),
      new THREE.Vector3(0.078 * side, -0.095, 0.062),
      new THREE.Vector3(0.052 * side, -0.098, 0.106),
      new THREE.Vector3(0.018 * side, -0.096, 0.136),
    ];
    const ctGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chinTrimPts), 16, 0.0038, 6, false);
    chinGroup.add(shadowOn(new THREE.Mesh(ctGeo, rubberTrimMat)));
  }

  // Twin Lateral Cheek Exhaust Scoops with dark inner honeycomb backing
  for (const side of [-1, 1]) {
    const scoop = createRecessedVent(THREE, {
      w: 0.036,
      h: 0.018,
      depth: 0.009,
      carbonMat: carbonMatteMat,
      wellMat: ventWellMat,
      meshMat: honeycombMeshMat,
      accentMat: null,
    });
    scoop.name = side > 0 ? 'CheekScoopLeft' : 'CheekScoopRight';
    scoop.position.set(0.085 * side, -0.062, 0.064);
    scoop.rotation.set(0.06, side * 1.12, side * -0.08);
    chinGroup.add(scoop);

    // Sculpted aero flare lip leading into scoop
    const lipGeo = new THREE.BoxGeometry(0.006, 0.021, 0.028);
    const lip = shadowOn(new THREE.Mesh(lipGeo, carbonShellMat));
    lip.position.set(0.091 * side, -0.061, 0.050);
    lip.rotation.set(0.05, side * -0.35, 0);
    chinGroup.add(lip);
  }

  // =========================================================================
  // 4. REAL RECESSED VENTS (12 total: 3 brow + 4 crown + 2 cheek + 3 rear)
  //    (Mouth intake + 2 cheek scoops already count as 3, adding 9 more below = 12)
  // =========================================================================
  const ventsGroup = new THREE.Group();
  ventsGroup.name = 'AeroVents';
  headGroup.add(ventsGroup);

  // 3 Brow Intake Vents above the eyeport
  const browConfigs = [
    { x: 0,      y: 0.078, z: 0.094, rx: -0.58, ry: 0,     rz: 0,     w: 0.030, h: 0.010 },
    { x: 0.044,  y: 0.072, z: 0.082, rx: -0.52, ry: 0.44,  rz: -0.14, w: 0.026, h: 0.009 },
    { x: -0.044, y: 0.072, z: 0.082, rx: -0.52, ry: -0.44, rz: 0.14,  w: 0.026, h: 0.009 },
  ];
  browConfigs.forEach((cfg, idx) => {
    const v = createRecessedVent(THREE, {
      w: cfg.w,
      h: cfg.h,
      depth: 0.007,
      carbonMat: carbonMatteMat,
      wellMat: ventWellMat,
      meshMat: diamondMeshMat,
    });
    v.name = `BrowVent_${idx}`;
    v.position.set(cfg.x, cfg.y, cfg.z);
    v.rotation.set(cfg.rx, cfg.ry, cfg.rz);
    ventsGroup.add(v);
  });

  // 4 Crown Aero Vents (2 front-mid, 2 mid-rear) with titanium diamond mesh
  const crownConfigs = [
    { x: 0.038,  y: 0.114, z: 0.024,  rx: -1.32, ry: 0.24,  rz: -0.22, w: 0.028, h: 0.012 },
    { x: -0.038, y: 0.114, z: 0.024,  rx: -1.32, ry: -0.24, rz: 0.22,  w: 0.028, h: 0.012 },
    { x: 0.046,  y: 0.104, z: -0.044, rx: -1.86, ry: 0.26,  rz: 0.18,  w: 0.030, h: 0.013 },
    { x: -0.046, y: 0.104, z: -0.044, rx: -1.86, ry: -0.26, rz: -0.18, w: 0.030, h: 0.013 },
  ];
  crownConfigs.forEach((cfg, idx) => {
    const v = createRecessedVent(THREE, {
      w: cfg.w,
      h: cfg.h,
      depth: 0.008,
      carbonMat: carbonMatteMat,
      wellMat: ventWellMat,
      meshMat: diamondMeshMat,
      accentMat: idx < 2 ? null : anodizedRoseMat,
    });
    v.name = `CrownVent_${idx}`;
    v.position.set(cfg.x, cfg.y, cfg.z);
    v.rotation.set(cfg.rx, cfg.ry, cfg.rz);
    ventsGroup.add(v);
  });

  // 3 Rear Exhaust Ports tucked under the rear spoiler
  const rearConfigs = [
    { x: 0,      y: 0.028, z: -0.138, rx: 0.18, ry: Math.PI,        rz: 0, w: 0.034, h: 0.013 },
    { x: 0.048,  y: 0.024, z: -0.124, rx: 0.16, ry: Math.PI - 0.36, rz: 0, w: 0.028, h: 0.011 },
    { x: -0.048, y: 0.024, z: -0.124, rx: 0.16, ry: Math.PI + 0.36, rz: 0, w: 0.028, h: 0.011 },
  ];
  rearConfigs.forEach((cfg, idx) => {
    const v = createRecessedVent(THREE, {
      w: cfg.w,
      h: cfg.h,
      depth: 0.008,
      carbonMat: carbonMatteMat,
      wellMat: ventWellMat,
      meshMat: honeycombMeshMat,
    });
    v.name = `RearExhaust_${idx}`;
    v.position.set(cfg.x, cfg.y, cfg.z);
    v.rotation.set(cfg.rx, cfg.ry, cfg.rz);
    ventsGroup.add(v);
  });

  // =========================================================================
  // 5. MULTI-PLANE AERO REAR SPOILER (dual-wing ducktail + stabilizer fins)
  // =========================================================================
  const spoilerGroup = new THREE.Group();
  spoilerGroup.name = 'RearAeroSpoiler';
  headGroup.add(spoilerGroup);

  // Main upper ducktail wing
  const wingShape = new THREE.Shape();
  wingShape.moveTo(-0.072, 0.004);
  wingShape.lineTo(-0.042, 0.010);
  wingShape.lineTo(0.042, 0.010);
  wingShape.lineTo(0.072, 0.004);
  wingShape.lineTo(0.064, -0.004);
  wingShape.lineTo(0, -0.006);
  wingShape.lineTo(-0.064, -0.004);
  wingShape.closePath();

  const mainWingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.0028,
    bevelSize: 0.002,
    bevelSegments: 2,
  });
  mainWingGeo.center();
  const mainWing = shadowOn(new THREE.Mesh(mainWingGeo, carbonShellMat));
  mainWing.position.set(0, 0.062, -0.132);
  mainWing.rotation.x = 0.28;
  spoilerGroup.add(mainWing);

  // Rose trailing edge accent lip on spoiler
  const lipPts = [
    new THREE.Vector3(-0.068, 0.066, -0.146),
    new THREE.Vector3(-0.035, 0.070, -0.153),
    new THREE.Vector3(0,      0.071, -0.155),
    new THREE.Vector3(0.035,  0.070, -0.153),
    new THREE.Vector3(0.068,  0.066, -0.146),
  ];
  const spoilerLipGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lipPts), 16, 0.0024, 6, false);
  spoilerGroup.add(shadowOn(new THREE.Mesh(spoilerLipGeo, anodizedRoseMat)));

  // Lower secondary aero plane (bi-plane diffuser lip)
  const subWingGeo = new THREE.BoxGeometry(0.118, 0.0055, 0.022);
  const subWing = shadowOn(new THREE.Mesh(subWingGeo, carbonMatteMat));
  subWing.position.set(0, 0.044, -0.134);
  subWing.rotation.x = 0.14;
  spoilerGroup.add(subWing);

  // Twin vertical vortex stabilizer fins
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(-0.030, -0.004);
  finShape.lineTo(-0.034, 0.018);
  finShape.lineTo(-0.012, 0.022);
  finShape.closePath();

  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.0034,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0008,
    bevelSegments: 1,
  });
  finGeo.rotateY(Math.PI / 2);

  for (const side of [-1, 1]) {
    const fin = shadowOn(new THREE.Mesh(finGeo, carbonShellMat));
    fin.position.set(0.044 * side - 0.0017, 0.052, -0.112);
    fin.rotation.y = side * -0.06;
    spoilerGroup.add(fin);
  }

  // =========================================================================
  // 6. SCULPTED MOTO VISOR & ANODIZED CNC HARDWARE
  // =========================================================================
  const visorGroup = new THREE.Group();
  visorGroup.name = 'MotoVisor';
  headGroup.add(visorGroup);

  const visorGeo = buildMotoVisorGeometry(THREE, 28, 12);
  const visorMesh = shadowOn(new THREE.Mesh(visorGeo, new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: carbonMaps.map,
    bumpMap: carbonMaps.bumpMap,
    bumpScale: 0.0016,
    roughnessMap: carbonMaps.roughnessMap,
    roughness: 0.40,
    metalness: 0.28,
    clearcoat: 0.94,
    clearcoatRoughness: 0.10,
    side: THREE.DoubleSide,
  })));
  visorMesh.name = 'MotoVisorShell';
  applySunsetRimLight(visorMesh.material, 0.30, 'helmet-visor');
  allMaterials.push(visorMesh.material);
  visorGroup.add(visorMesh);

  // Leading-edge rose accent stripe
  const visorStripe = shadowOn(new THREE.Mesh(buildVisorTipStripeGeometry(THREE, 28), anodizedRoseMat));
  visorStripe.name = 'VisorLeadingStripe';
  visorGroup.add(visorStripe);

  // Twin visor cooling slot inserts (dark matte recessed vents on top of visor)
  for (const side of [-1, 1]) {
    const slotGeo = new THREE.BoxGeometry(0.028, 0.0032, 0.011);
    const slot = new THREE.Mesh(slotGeo, ventWellMat);
    slot.position.set(0.036 * side, 0.097, 0.095);
    slot.rotation.set(0.18, side * 0.16, side * -0.22);
    visorGroup.add(slot);
  }

  // Top center breakaway visor thumb-bolt
  const topBolt = createCNCHardwareBolt(THREE, {
    radius: 0.0082,
    anodizeMat: anodizedRoseMat,
    darkMetalMat: anodizedDarkMat,
  });
  topBolt.position.set(0, 0.111, 0.056);
  topBolt.rotation.x = -1.16;
  visorGroup.add(topBolt);

  // Recessed Circular Ear Pods + Anodized Rose CNC Aluminum Thumb-Bolts
  for (const side of [-1, 1]) {
    const podGroup = new THREE.Group();
    podGroup.name = side > 0 ? 'EarPodLeft' : 'EarPodRight';
    podGroup.position.set(0.102 * side, -0.018, 0.004);
    podGroup.rotation.y = side * (Math.PI / 2);

    // Recessed matte circular housing pod
    const podGeo = new THREE.CylinderGeometry(0.024, 0.027, 0.009, 16);
    podGeo.rotateX(Math.PI / 2);
    const pod = shadowOn(new THREE.Mesh(podGeo, carbonMatteMat));
    podGroup.add(pod);

    // Subtle dark bezel ring
    const ringGeo = new THREE.TorusGeometry(0.022, 0.0022, 6, 16);
    const ring = new THREE.Mesh(ringGeo, anodizedDarkMat);
    ring.position.z = 0.0046;
    podGroup.add(ring);

    // CNC rose thumb-bolt on ear pod pivot
    const podBolt = createCNCHardwareBolt(THREE, {
      radius: 0.0095,
      anodizeMat: anodizedRoseMat,
      darkMetalMat: anodizedDarkMat,
    });
    podBolt.position.set(0, 0.001, 0.0045);
    podGroup.add(podBolt);

    headGroup.add(podGroup);

    // Upper side visor pivot thumb-bolt
    const sideVisorBolt = createCNCHardwareBolt(THREE, {
      radius: 0.0088,
      anodizeMat: anodizedRoseMat,
      darkMetalMat: anodizedDarkMat,
    });
    sideVisorBolt.position.set(0.098 * side, 0.054, 0.032);
    sideVisorBolt.rotation.set(-0.08, side * 1.38, 0);
    visorGroup.add(sideVisorBolt);
  }

  // =========================================================================
  // 7. COMPACT CHINBAR ACTION CAMERA MOUNT BRACKET (pro-DH detail)
  // =========================================================================
  const camGroup = new THREE.Group();
  camGroup.name = 'ActionCamMount';
  camGroup.position.set(-0.036, -0.096, 0.128);
  camGroup.rotation.set(0.18, -0.22, 0.06);
  headGroup.add(camGroup);

  const camBaseGeo = new THREE.BoxGeometry(0.020, 0.0055, 0.018);
  camGroup.add(shadowOn(new THREE.Mesh(camBaseGeo, anodizedDarkMat)));

  for (const prongX of [-0.0045, 0.0045]) {
    const prongGeo = new THREE.BoxGeometry(0.0032, 0.013, 0.010);
    const prong = shadowOn(new THREE.Mesh(prongGeo, anodizedDarkMat));
    prong.position.set(prongX, -0.0085, 0.004);
    camGroup.add(prong);
  }

  // Tiny anodized hinge thumb-screw
  const camScrewGeo = new THREE.CylinderGeometry(0.0036, 0.0036, 0.018, 10);
  camScrewGeo.rotateZ(Math.PI / 2);
  const camScrew = new THREE.Mesh(camScrewGeo, anodizedRoseMat);
  camScrew.position.set(0, -0.012, 0.005);
  camGroup.add(camScrew);

  // Tiny status LED pip
  const ledGeo = new THREE.SphereGeometry(0.0014, 6, 4);
  const led = new THREE.Mesh(ledGeo, redLedMat);
  led.position.set(0.007, -0.002, 0.0095);
  camGroup.add(led);

  // =========================================================================
  // 8. OAKLEY AIRBRAKE-STYLE PRO MTB GOGGLES
  // =========================================================================
  const gogglesGroup = new THREE.Group();
  gogglesGroup.name = 'OakleyAirbrakeGoggles';
  headGroup.add(gogglesGroup);

  // Triple-layer dark charcoal foam backing pressed flush into eyeport
  const foamGeo = buildGoggleFrameLoopGeometry(THREE, 0.0082, -0.009, 0.0, 0.94);
  const foamMesh = new THREE.Mesh(foamGeo, goggleFoamMat);
  foamMesh.name = 'GoggleTripleFoam';
  gogglesGroup.add(foamMesh);

  // Beveled matte-obsidian outer goggle rim
  const rimGeo = buildGoggleFrameLoopGeometry(THREE, 0.0068, 0.0015, 0.0, 1.0);
  const rimMesh = shadowOn(new THREE.Mesh(rimGeo, goggleFrameMat));
  rimMesh.name = 'GoggleOuterRim';
  gogglesGroup.add(rimMesh);

  // Subtle top brow accent bar along goggle rim
  const browBarPts = [
    new THREE.Vector3(-0.062, 0.045, 0.091),
    new THREE.Vector3(0,      0.048, 0.112),
    new THREE.Vector3(0.062,  0.045, 0.091),
  ];
  const browBarGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(browBarPts), 16, 0.0020, 6, false);
  gogglesGroup.add(new THREE.Mesh(browBarGeo, anodizedDarkMat));

  // Curved Iridium Rose-Gold / Magenta-Violet Mirror Lens
  const lensGeo = buildCurvedLensGeometry(THREE, 36, 14);
  const lensMesh = new THREE.Mesh(lensGeo, goggleLensMat);
  lensMesh.name = 'GoggleIridiumLens';
  gogglesGroup.add(lensMesh);

  // Anodized #ff4d8d side outrigger arms + tear-off pins
  for (const side of [-1, 1]) {
    const outriggerPts = [
      new THREE.Vector3(0.072 * side, 0.014, 0.081),
      new THREE.Vector3(0.086 * side, 0.013, 0.070),
      new THREE.Vector3(0.092 * side, 0.012, 0.056),
    ];
    const armGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(outriggerPts), 10, 0.0048, 6, false);
    const arm = shadowOn(new THREE.Mesh(armGeo, anodizedRoseMat));
    arm.name = side > 0 ? 'GoggleOutriggerLeft' : 'GoggleOutriggerRight';
    gogglesGroup.add(arm);

    // Outrigger pivot rivet
    const rivetGeo = new THREE.CylinderGeometry(0.0035, 0.0035, 0.006, 8);
    rivetGeo.rotateZ(Math.PI / 2);
    const rivet = new THREE.Mesh(rivetGeo, anodizedDarkMat);
    rivet.position.set(0.088 * side, 0.013, 0.068);
    gogglesGroup.add(rivet);

    // Tear-off pin on outer lens tab
    const pinGeo = new THREE.CylinderGeometry(0.0018, 0.0022, 0.007, 6);
    pinGeo.rotateX(Math.PI / 2);
    const pin = new THREE.Mesh(pinGeo, anodizedRoseMat);
    pin.position.set(0.065 * side, 0.012, 0.091);
    pin.rotation.y = side * 0.62;
    gogglesGroup.add(pin);
  }

  // Tight helmet-hugging Woven Jacquard Elastic Strap ("APEX // 29")
  const strapGeo = buildGoggleStrapGeometry(THREE, 64);
  const strapMesh = shadowOn(new THREE.Mesh(strapGeo, goggleStrapMat));
  strapMesh.name = 'GoggleJacquardStrap';
  gogglesGroup.add(strapMesh);

  // Twin plastic tension adjuster sliders seated flush on strap sides
  for (const side of [-1, 1]) {
    const thetaSlider = side * 2.15;
    const [sx, , sz] = evalCraniumPoint(thetaSlider, 1.48, 0);
    const len = Math.sqrt(sx * sx + sz * sz) || 1;
    const nx = sx / len;
    const nz = sz / len;
    const sliderGeo = new THREE.BoxGeometry(0.006, 0.044, 0.018);
    const slider = shadowOn(new THREE.Mesh(sliderGeo, anodizedDarkMat));
    slider.name = side > 0 ? 'StrapSliderLeft' : 'StrapSliderRight';
    slider.position.set(sx + nx * 0.0068, 0.012, sz + nz * 0.0068);
    slider.rotation.y = Math.atan2(nx, nz) + Math.PI / 2;
    gogglesGroup.add(slider);
  }

  // Rear goggle-keeper clip molded onto back of shell
  const keeperGroup = new THREE.Group();
  keeperGroup.name = 'RearGoggleKeeper';
  keeperGroup.position.set(0, 0.012, -0.145);
  const keeperBase = shadowOn(new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.050, 0.006), anodizedDarkMat));
  const keeperLip = shadowOn(new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.042, 0.003), anodizedRoseMat));
  keeperLip.position.set(0, 0, -0.004);
  keeperGroup.add(keeperBase, keeperLip);
  gogglesGroup.add(keeperGroup);

  // Merge static leaf meshes by (material.uuid, castShadow, receiveShadow, renderOrder)
  const preMergeGeos = new Set();
  headGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) preMergeGeos.add(obj.geometry);
  });
  mergeStaticMeshesInGroup(headGroup, { recursive: true });

  // --- Resource Disposal ---
  function dispose() {
    const seenGeo = new Set();
    for (const g of preMergeGeos) {
      if (!seenGeo.has(g)) {
        seenGeo.add(g);
        g.dispose();
      }
    }
    headGroup.traverse((obj) => {
      if (obj.geometry && !seenGeo.has(obj.geometry)) {
        seenGeo.add(obj.geometry);
        obj.geometry.dispose();
      }
    });
    for (const mat of allMaterials) {
      mat.dispose();
    }
    for (const tex of textures) {
      tex.dispose();
    }
  }

  return { headGroup, dispose };
}
