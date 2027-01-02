// =============================================================================
// RiderLegsModule.js — APEX DH-29 Rider V3
// Modular ultra-detailed Downhill Rider Legs:
//   - Tailored Cordura Ripstop DH Race Shorts (Fox Flexair / TLD Sprint Ultra)
//   - Sculpted Pelvis / Shorts Seat + CNC Ratchet Waist Buckle (pelvisGroup)
//   - Articulated Pro Knee/Shin Guards (Fox Launch Pro D3O / POC VPD)
//   - Anatomical Calves & Ribbed Technical MTB Crew Socks
//   - CAD-Level Five Ten Impact Pro / Freerider Pro MTB Flat Shoes
//
// Coordinate System: Y-up, +Z forward, +X rider left, -X rider right (meters).
// Zero external assets — 100% procedural Three.js geometry & Canvas PBR textures.
// =============================================================================

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

const ACCENT_ROSE = 0xff4d8d;
const PEDAL_TOP_Y = 0.353;

// -----------------------------------------------------------------------------
// 1. Procedural High-Resolution PBR Texture Generators
// -----------------------------------------------------------------------------

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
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

function configureTexture(THREE, canvas, repeatX, repeatY, isColor = true) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor && 'colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createLegTextures(THREE) {
  const disposables = [];
  const track = (t) => {
    if (t) disposables.push(t);
    return t;
  };

  // --- A. Cordura Ripstop Nylon (512x512 albedo + bump + roughness, logical 1024 space via scale) ---
  const ripSize = 1024;
  const ripCanvasSize = 512;
  const ripAlbedo = makeCanvas(ripCanvasSize, ripCanvasSize);
  const ripBump = makeCanvas(ripCanvasSize, ripCanvasSize);
  const ripRough = makeCanvas(ripCanvasSize, ripCanvasSize);
  if (ripAlbedo && ripBump && ripRough) {
    const aCtx = ripAlbedo.getContext('2d');
    const bCtx = ripBump.getContext('2d');
    const rCtx = ripRough.getContext('2d');
    aCtx.scale(0.5, 0.5);
    bCtx.scale(0.5, 0.5);
    rCtx.scale(0.5, 0.5);
    const rand = seededRand(2911);

    aCtx.fillStyle = '#2d333f';
    aCtx.fillRect(0, 0, ripSize, ripSize);
    bCtx.fillStyle = '#606060';
    bCtx.fillRect(0, 0, ripSize, ripSize);
    rCtx.fillStyle = '#d8d8d8'; // ~0.85 matte fabric
    rCtx.fillRect(0, 0, ripSize, ripSize);

    // Fine twill/weave background noise
    for (let y = 0; y < ripSize; y += 2) {
      const shade = 45 + Math.floor((y % 4 === 0 ? 4 : -1) + rand() * 5);
      aCtx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 11})`;
      aCtx.fillRect(0, y, ripSize, 1);
      const bVal = 92 + Math.floor(rand() * 18);
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(0, y, ripSize, 1);
    }
    for (let x = 0; x < ripSize; x += 2) {
      aCtx.fillStyle = x % 4 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.035)';
      aCtx.fillRect(x, 0, 1, ripSize);
    }

    // Crisp Ripstop reinforcement grid (every 16px, double-thread every 64px)
    const step = 16;
    for (let i = 0; i < ripSize; i += step) {
      const major = i % 64 === 0;
      const lw = major ? 2 : 1;
      aCtx.fillStyle = major ? 'rgba(66, 75, 92, 0.58)' : 'rgba(52, 59, 73, 0.45)';
      aCtx.fillRect(i, 0, lw, ripSize);
      aCtx.fillRect(0, i, ripSize, lw);

      bCtx.fillStyle = major ? 'rgba(225, 225, 225, 0.85)' : 'rgba(180, 180, 180, 0.65)';
      bCtx.fillRect(i, 0, lw, ripSize);
      bCtx.fillRect(0, i, ripSize, lw);

      // Slightly smoother sheen on raised ripstop threads
      rCtx.fillStyle = major ? 'rgba(165, 165, 165, 0.7)' : 'rgba(190, 190, 190, 0.55)';
      rCtx.fillRect(i, 0, lw, ripSize);
      rCtx.fillRect(0, i, ripSize, lw);
    }

    // Subtle fabric crease shading
    for (let i = 0; i < 40; i++) {
      const cx = rand() * ripSize;
      const cy = rand() * ripSize;
      const rad = 60 + rand() * 140;
      const g = aCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
      g.addColorStop(0, i % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
  }

  // --- B. Brushed Titanium Stretch Panel w/ Laser-Perforated Vent Dots (512x512) ---
  const tiSize = 512;
  const tiAlbedo = makeCanvas(tiSize, tiSize);
  const tiBump = makeCanvas(tiSize, tiSize);
  if (tiAlbedo && tiBump) {
    const aCtx = tiAlbedo.getContext('2d');
    const bCtx = tiBump.getContext('2d');
    const rand = seededRand(4412);

    aCtx.fillStyle = '#4f5866';
    aCtx.fillRect(0, 0, tiSize, tiSize);
    bCtx.fillStyle = '#9a9a9a';
    bCtx.fillRect(0, 0, tiSize, tiSize);

    // Fine brushed vertical streaks
    for (let x = 0; x < tiSize; x += 2) {
      const v = 74 + Math.floor(rand() * 20);
      aCtx.fillStyle = `rgba(${v + 12}, ${v + 18}, ${v + 28}, 0.25)`;
      aCtx.fillRect(x, 0, 1, tiSize);
      const bv = 135 + Math.floor(rand() * 25);
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.fillRect(x, 0, 1, tiSize);
    }

    // Laser-perforated staggered vent dot matrix
    const spacingX = 24;
    const spacingY = 20;
    for (let row = 0; row < tiSize / spacingY; row++) {
      const ox = (row % 2) * (spacingX * 0.5);
      for (let col = 0; col < tiSize / spacingX; col++) {
        const px = col * spacingX + ox;
        const py = row * spacingY;
        aCtx.fillStyle = '#14171d';
        aCtx.beginPath();
        aCtx.arc(px, py, 2.4, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.strokeStyle = 'rgba(207, 214, 222, 0.28)';
        aCtx.lineWidth = 0.8;
        aCtx.stroke();

        bCtx.fillStyle = '#121212';
        bCtx.beginPath();
        bCtx.arc(px, py, 2.7, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // --- C. 2x2 Twill Carbon Weave Armor (512x512 albedo + bump) ---
  const cSize = 512;
  const carbAlbedo = makeCanvas(cSize, cSize);
  const carbBump = makeCanvas(cSize, cSize);
  if (carbAlbedo && carbBump) {
    const aCtx = carbAlbedo.getContext('2d');
    const bCtx = carbBump.getContext('2d');
    aCtx.fillStyle = '#20242c';
    aCtx.fillRect(0, 0, cSize, cSize);
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(0, 0, cSize, cSize);

    const cell = 16;
    for (let y = 0; y < cSize; y += cell) {
      for (let x = 0; x < cSize; x += cell) {
        const phase = ((x / cell) + (y / cell)) % 4;
        const isWarp = phase < 2;
        if (isWarp) {
          const g = aCtx.createLinearGradient(x, y, x + cell, y);
          g.addColorStop(0, '#22262e');
          g.addColorStop(0.5, '#3e4556');
          g.addColorStop(1, '#20242c');
          aCtx.fillStyle = g;
          aCtx.fillRect(x, y, cell, cell - 1);

          const bg = bCtx.createLinearGradient(x, y, x + cell, y);
          bg.addColorStop(0, '#555555');
          bg.addColorStop(0.5, '#e0e0e0');
          bg.addColorStop(1, '#555555');
          bCtx.fillStyle = bg;
          bCtx.fillRect(x, y, cell, cell - 1);
        } else {
          const g = aCtx.createLinearGradient(x, y, x, y + cell);
          g.addColorStop(0, '#1b1f27');
          g.addColorStop(0.5, '#323846');
          g.addColorStop(1, '#1b1f27');
          aCtx.fillStyle = g;
          aCtx.fillRect(x, y, cell - 1, cell);

          const bg = bCtx.createLinearGradient(x, y, x, y + cell);
          bg.addColorStop(0, '#3a3a3a');
          bg.addColorStop(0.5, '#a8a8a8');
          bg.addColorStop(1, '#3a3a3a');
          bCtx.fillStyle = bg;
          bCtx.fillRect(x, y, cell - 1, cell);
        }
      }
    }
  }

  // --- D. Perforated Neoprene Backing (512x512) ---
  const nSize = 512;
  const neoAlbedo = makeCanvas(nSize, nSize);
  const neoBump = makeCanvas(nSize, nSize);
  if (neoAlbedo && neoBump) {
    const aCtx = neoAlbedo.getContext('2d');
    const bCtx = neoBump.getContext('2d');
    aCtx.fillStyle = '#252932';
    aCtx.fillRect(0, 0, nSize, nSize);
    bCtx.fillStyle = '#b0b0b0';
    bCtx.fillRect(0, 0, nSize, nSize);

    const sx = 16;
    const sy = 14;
    for (let row = 0; row < nSize / sy; row++) {
      const ox = (row % 2) * (sx * 0.5);
      for (let col = 0; col < nSize / sx; col++) {
        const px = col * sx + ox;
        const py = row * sy;
        aCtx.fillStyle = '#14171e';
        aCtx.beginPath();
        aCtx.arc(px, py, 2.8, 0, Math.PI * 2);
        aCtx.fill();

        bCtx.fillStyle = '#181818';
        bCtx.beginPath();
        bCtx.arc(px, py, 3.2, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // --- E. Ribbed Knit MTB Crew Socks (512x512) ---
  const sSize = 512;
  const sockAlbedo = makeCanvas(sSize, sSize);
  const sockBump = makeCanvas(sSize, sSize);
  if (sockAlbedo && sockBump) {
    const aCtx = sockAlbedo.getContext('2d');
    const bCtx = sockBump.getContext('2d');
    aCtx.fillStyle = '#242832';
    aCtx.fillRect(0, 0, sSize, sSize);
    bCtx.fillStyle = '#707070';
    bCtx.fillRect(0, 0, sSize, sSize);

    // Vertical ribbed knit wales
    for (let x = 0; x < sSize; x += 8) {
      aCtx.fillStyle = '#2f3441';
      aCtx.fillRect(x, 0, 4, sSize);
      aCtx.fillStyle = '#1a1d24';
      aCtx.fillRect(x + 4, 0, 4, sSize);

      bCtx.fillStyle = '#d8d8d8';
      bCtx.fillRect(x, 0, 4, sSize);
      bCtx.fillStyle = '#383838';
      bCtx.fillRect(x + 4, 0, 4, sSize);

      // Knit V-stitch ticks
      for (let y = 0; y < sSize; y += 8) {
        bCtx.fillStyle = 'rgba(255,255,255,0.18)';
        bCtx.fillRect(x + 1, y, 2, 3);
      }
    }
  }

  // --- F. Five Ten Synthetic Suede Upper (512x512 albedo + bump) ---
  const uSize = 512;
  const suedeAlbedo = makeCanvas(uSize, uSize);
  const suedeBump = makeCanvas(uSize, uSize);
  if (suedeAlbedo && suedeBump) {
    const aCtx = suedeAlbedo.getContext('2d');
    const bCtx = suedeBump.getContext('2d');
    const rand = seededRand(8871);

    aCtx.fillStyle = '#262b34';
    aCtx.fillRect(0, 0, uSize, uSize);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, uSize, uSize);

    // Dense suede micro-nap grain
    for (let i = 0; i < 16000; i++) {
      const px = rand() * uSize;
      const py = rand() * uSize;
      const s = 1 + rand() * 2.2;
      const shade = 34 + Math.floor(rand() * 22);
      aCtx.fillStyle = `rgba(${shade}, ${shade + 4}, ${shade + 10}, 0.45)`;
      aCtx.fillRect(px, py, s, s);

      const bv = 70 + Math.floor(rand() * 115);
      bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.55)`;
      bCtx.fillRect(px, py, s, s);
    }
  }

  // --- G. Stealth S1 Dot-Tread Outsole (512x512 albedo + bump) ---
  const tSize = 512;
  const treadAlbedo = makeCanvas(tSize, tSize);
  const treadBump = makeCanvas(tSize, tSize);
  if (treadAlbedo && treadBump) {
    const aCtx = treadAlbedo.getContext('2d');
    const bCtx = treadBump.getContext('2d');
    aCtx.fillStyle = '#1b1f27';
    aCtx.fillRect(0, 0, tSize, tSize);
    bCtx.fillStyle = '#1c1c1c';
    bCtx.fillRect(0, 0, tSize, tSize);

    const step = 20;
    for (let row = 0; row < tSize / step; row++) {
      const ox = (row % 2) * (step * 0.5);
      for (let col = 0; col < tSize / step; col++) {
        const px = col * step + ox;
        const py = row * step;
        aCtx.fillStyle = '#2a303c';
        aCtx.beginPath();
        aCtx.arc(px, py, 6.4, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.strokeStyle = '#14171e';
        aCtx.lineWidth = 1.4;
        aCtx.stroke();

        bCtx.fillStyle = '#efefef';
        bCtx.beginPath();
        bCtx.arc(px, py, 6.2, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  return {
    ripAlbedo: track(configureTexture(THREE, ripAlbedo, 2.2, 2.2, true)),
    ripBump: track(configureTexture(THREE, ripBump, 2.2, 2.2, false)),
    ripRough: track(configureTexture(THREE, ripRough, 2.2, 2.2, false)),
    tiAlbedo: track(configureTexture(THREE, tiAlbedo, 1.4, 1.8, true)),
    tiBump: track(configureTexture(THREE, tiBump, 1.4, 1.8, false)),
    carbAlbedo: track(configureTexture(THREE, carbAlbedo, 2.4, 2.4, true)),
    carbBump: track(configureTexture(THREE, carbBump, 2.4, 2.4, false)),
    neoAlbedo: track(configureTexture(THREE, neoAlbedo, 2.6, 1.8, true)),
    neoBump: track(configureTexture(THREE, neoBump, 2.6, 1.8, false)),
    sockAlbedo: track(configureTexture(THREE, sockAlbedo, 2.2, 1.4, true)),
    sockBump: track(configureTexture(THREE, sockBump, 2.2, 1.4, false)),
    suedeAlbedo: track(configureTexture(THREE, suedeAlbedo, 2.0, 2.0, true)),
    suedeBump: track(configureTexture(THREE, suedeBump, 2.0, 2.0, false)),
    treadAlbedo: track(configureTexture(THREE, treadAlbedo, 2.0, 3.8, true)),
    treadBump: track(configureTexture(THREE, treadBump, 2.0, 3.8, false)),
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

// -----------------------------------------------------------------------------
// 2. Geometry Helpers
// -----------------------------------------------------------------------------

function setShadow(obj, cast = true, receive = true) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
  return obj;
}

/**
 * Builds a tailored, subtly pleated DH shorts leg along local +Y (0 -> endY).
 * Anterior (quad) = -Z, Posterior (hamstring) = +Z, Lateral = side * X.
 */
function createTailoredShortsThighGeometry(THREE, startY, endY, topR, botR, side) {
  const radSegs = 28;
  const hSegs = 16;
  const geo = new THREE.CylinderGeometry(botR, topR, endY - startY, radSegs, hSegs, true);
  // Shift base to startY -> endY
  geo.translate(0, (startY + endY) * 0.5, 0);

  const pos = geo.attributes.position;
  const span = endY - startY;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y - startY) / span)); // 0 hip -> 1 cuff
    const ang = Math.atan2(z, x); // +Z = PI/2, -Z = -PI/2

    // Slight anatomical quad swell on anterior (-Z) and hamstring fill on posterior (+Z)
    const quadBulge = Math.max(0, -Math.sin(ang)) * Math.sin(t * Math.PI) * 0.011;
    const hamBulge = Math.max(0, Math.sin(ang)) * Math.sin(Math.pow(t, 0.8) * Math.PI) * 0.008;
    const lateralFlare = Math.max(0, Math.cos(ang) * side) * (1 - t) * 0.007;

    // Loose-tailored fabric drape folds intensifying near the knee cuff
    const foldAmp = 0.0018 + t * t * 0.0046;
    const drape =
      Math.sin(ang * 5.0 + t * 3.4 + side * 0.7) * foldAmp +
      Math.cos(ang * 3.0 - t * 2.1) * foldAmp * 0.55;

    // Subtle relaxed cuff flare just above the knee pad
    const cuffKick = t > 0.72 ? Math.sin(((t - 0.72) / 0.28) * Math.PI * 0.65) * 0.0065 : 0;

    // Slight forward bias on lower cuff to drape over upper knee guard
    const cuffForwardBias = -t * t * 0.006;

    const r = Math.hypot(x, z) || 1e-4;
    const newR = r + quadBulge + hamBulge + lateralFlare + drape + cuffKick;
    const scale = newR / r;
    x *= scale;
    z = z * scale + cuffForwardBias;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth sculpted asymmetric anatomical patella cup (Fox Launch Pro D3O style).
 * Local +Z faces forward.
 */
function createPatellaCupGeometry(THREE, width, height, depth) {
  const geo = new THREE.BoxGeometry(width, height, depth, 10, 12, 6);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5);
    const nz = z / (depth * 0.5);

    // Taper smoothly toward top & bottom into ergonomic shield silhouette
    const widthProfile = 1.0 - 0.22 * ny * ny - (ny < 0 ? 0.12 * (-ny) : 0.05 * ny);
    x *= widthProfile;

    // Anatomical dome curvature wrapping around the knee
    const wrapZ = -0.028 * nx * nx - 0.016 * ny * ny;
    // Slight central vertical ridge + rounded corners
    const cornerRound = Math.max(0, Math.abs(nx) - 0.55) * Math.max(0, Math.abs(ny) - 0.55);
    const ridge = Math.max(0, 1.0 - Math.abs(nx) * 2.2) * (1.0 - ny * ny * 0.6) * 0.006;

    if (nz > 0) {
      z += ridge - cornerRound * 0.026;
    } else {
      z *= 0.65;
    }
    z += wrapZ;

    // Slight upper-brow forward lip
    if (ny > 0.35 && nz > 0) {
      z += (ny - 0.35) * 0.010;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the articulated upper-shin deflector armor plate along local +Y (knee -> down).
 * Anterior side faces -Z in shinGroup's rotated frame.
 */
function createShinDeflectorGeometry(THREE, width, height, depth) {
  const geo = new THREE.BoxGeometry(width, height, depth, 8, 12, 4);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5); // +1 top near knee, -1 bottom toward ankle

    // Taper narrower toward ankle (-1 -> 0.58 width, +1 -> 1.0 width)
    const widthScale = 0.78 + ny * 0.22 - ny * ny * 0.04;
    x *= widthScale;

    // Wrap curvature around the tibial crest (facing -Z)
    const wrap = 0.022 * nx * nx;
    const ridge = Math.max(0, 1.0 - Math.abs(nx) * 1.9) * 0.0055;
    if (z < 0) {
      z -= ridge;
    }
    z += wrap;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an anatomical gastrocnemius calf contour wrapped in ribbed crew sock.
 * Local +Y spans 0 (knee) -> shinLen (ankle). Anterior = -Z, Posterior = +Z.
 */
function createAnatomicalCalfGeometry(THREE, shinLen, side) {
  const radSegs = 24;
  const profile = [
    new THREE.Vector2(0.047, 0.0),
    new THREE.Vector2(0.050, shinLen * 0.10),
    new THREE.Vector2(0.056, shinLen * 0.24),
    new THREE.Vector2(0.058, shinLen * 0.34),
    new THREE.Vector2(0.053, shinLen * 0.48),
    new THREE.Vector2(0.046, shinLen * 0.64),
    new THREE.Vector2(0.041, shinLen * 0.80),
    new THREE.Vector2(0.039, shinLen * 0.94),
    new THREE.Vector2(0.038, shinLen * 1.04), // tucks cleanly inside shoe collar
  ];
  const geo = new THREE.LatheGeometry(profile, radSegs);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, y / shinLen));
    const ang = Math.atan2(z, x); // +Z = PI/2 (back calf), -Z = -PI/2 (front shin)

    // Strong anatomical gastrocnemius muscle swell on posterior (+Z) at upper third
    const calfEnvelope = Math.exp(-Math.pow((t - 0.31) / 0.19, 2));
    const backBias = Math.max(0, Math.sin(ang));
    const calfSwell = backBias * calfEnvelope * 0.017;

    // Slight medial/lateral asymmetry (real calves curve slightly inward/higher medially)
    const medialBias = Math.max(0, -Math.cos(ang) * side) * calfEnvelope * 0.0045;

    // Sharper flatter tibial crest on front (-Z)
    const frontBias = Math.max(0, -Math.sin(ang));
    const shinFlatten = frontBias * (0.0055 * (1 - t * 0.45));

    // Achilles tendon taper near bottom rear
    const achillesPinch = backBias * Math.max(0, (t - 0.65) / 0.35) * 0.0055;

    const r = Math.hypot(x, z) || 1e-4;
    const newR = r + calfSwell + medialBias - shinFlatten - achillesPinch;
    const scale = newR / r;
    x *= scale * 0.94;
    z *= scale * 1.04;

    // Shift muscle mass subtly backward so knee-to-ankle line aligns naturally
    z += calfEnvelope * 0.008;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the 2D Five Ten athletic sneaker sole footprint (X = width, Y = Z length).
 * Length ≈ 0.275m (heel -0.112 -> toe +0.163), Width ≈ 0.102m.
 */
function createShoeFootprintShape(THREE, widthScale = 1.0, lenScale = 1.0) {
  const s = new THREE.Shape();
  const hw = 0.051 * widthScale;
  const heelZ = -0.112 * lenScale;
  const toeZ = 0.163 * lenScale;

  // Outline counter-clockwise in (x, z)
  s.moveTo(-hw * 0.72, heelZ + 0.018 * lenScale);
  s.quadraticCurveTo(-hw * 0.88, -0.045 * lenScale, -hw * 0.96, 0.032 * lenScale);
  s.quadraticCurveTo(-hw * 1.02, 0.105 * lenScale, -hw * 0.64, toeZ - 0.022 * lenScale);
  s.quadraticCurveTo(0, toeZ + 0.006 * lenScale, hw * 0.64, toeZ - 0.022 * lenScale);
  s.quadraticCurveTo(hw * 1.00, 0.105 * lenScale, hw * 0.92, 0.032 * lenScale);
  s.quadraticCurveTo(hw * 0.80, -0.045 * lenScale, hw * 0.72, heelZ + 0.018 * lenScale);
  s.quadraticCurveTo(hw * 0.56, heelZ - 0.002 * lenScale, 0, heelZ - 0.002 * lenScale);
  s.quadraticCurveTo(-hw * 0.56, heelZ - 0.002 * lenScale, -hw * 0.72, heelZ + 0.018 * lenScale);
  return s;
}

/**
 * Builds an extruded sole/midsole layer lying flat in XZ with bottom at y = 0.
 */
function createExtrudedSoleLayer(THREE, widthScale, lenScale, thickness, bevel = 0.002) {
  const shape = createShoeFootprintShape(THREE, widthScale, lenScale);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.9,
    bevelSegments: 2,
    curveSegments: 16,
  });
  // ExtrudeGeometry puts shape in XY and depth along +Z.
  // Rotate so shape X->X, shape Y->+Z, depth->+Y.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness + bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the sculpted multi-segment Five Ten upper shoe body (no sharp blocks).
 * Bottom at y ≈ 0.025, rising to ankle collar around y ≈ 0.095.
 */
function createShoeUpperGeometry(THREE) {
  const geo = new THREE.BoxGeometry(0.098, 0.068, 0.258, 12, 8, 18);
  geo.translate(0, 0.060, 0.022);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = Math.max(0, Math.min(1, (y - 0.026) / 0.068)); // 0 midsole -> 1 collar/top
    const nz = (z + 0.107) / 0.258; // 0 heel -> 1 toe

    // Width tapers from forefoot/ball down into snug heel and rounded toe box
    let wScale = 0.96;
    if (nz < 0.28) {
      const k = 1 - nz / 0.28;
      wScale = 0.88 - k * 0.18;
    } else if (nz > 0.72) {
      const k = (nz - 0.72) / 0.28;
      wScale = 0.98 - k * k * 0.44;
    } else {
      wScale = 0.96 + Math.sin(((nz - 0.28) / 0.44) * Math.PI) * 0.07;
    }
    // Slight inward rounding near the top of the upper
    wScale *= 1.0 - ny * ny * 0.20;
    x *= wScale;

    // Height profile: sculpted low toe box, sweeping instep slope, supportive heel cup
    let topH = 0.094;
    if (nz > 0.48) {
      const k = (nz - 0.48) / 0.52;
      topH = 0.094 - Math.pow(k, 1.35) * 0.044;
    } else if (nz > 0.22 && nz <= 0.48) {
      topH = 0.094 + Math.sin(((nz - 0.22) / 0.26) * Math.PI) * 0.004;
    } else {
      // Slight dip for ankle bone + sturdy raised heel counter
      const k = nz / 0.22;
      topH = 0.096 - Math.sin(k * Math.PI) * 0.006;
    }
    y = 0.026 + ny * (topH - 0.026);

    // Gently round top edges
    const edgeRound = Math.abs(x) / 0.046;
    if (ny > 0.55) {
      y -= edgeRound * edgeRound * (ny - 0.55) * 0.016;
    }

    // Subtle toe-spring lift at very tip
    if (nz > 0.84) {
      const tk = (nz - 0.84) / 0.16;
      y += tk * tk * 0.0055;
      z -= (1 - ny) * tk * 0.004;
    }

    // Slight heel wrap contour
    if (nz < 0.08 && ny > 0.4) {
      z += (ny - 0.4) * 0.012;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the sculpted shorts pelvis / seat shell in bodyPivot-local space.
 */
function createShortsPelvisGeometry(THREE, width, height, depth) {
  const geo = new THREE.BoxGeometry(width, height, depth, 14, 10, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / (width * 0.5);
    const ny = y / (height * 0.5); // -1 bottom -> +1 waistband
    const nz = z / (depth * 0.5); // -1 rear seat -> +1 front

    // Rounded organic pelvis cross-section
    const rXZ = Math.hypot(nx, nz);
    if (rXZ > 0.01) {
      const roundFactor = 0.86 + 0.14 / Math.max(1, rXZ);
      x *= roundFactor;
      z *= roundFactor;
    }

    // Slightly wider across the hips/seat, tapering gently to the waistband
    const waistTaper = ny > 0.1 ? 1.0 - (ny - 0.1) * 0.14 : 1.0 + Math.max(0, -ny) * 0.06;
    x *= waistTaper;

    // Slight sculpted rear seat/glute curve (-Z)
    if (nz < 0) {
      const seatFill = Math.sin(((ny + 1) * 0.5) * Math.PI) * 0.022;
      z -= seatFill * (1 - Math.abs(nx) * 0.35);
    }

    // Slight forward pelvic tilt contour matching DH attack position
    z += ny * 0.014;

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

// -----------------------------------------------------------------------------
// 3. Main Builder
// -----------------------------------------------------------------------------

function applySunsetRimLight(mat, intensity = 0.24, key = 'legs-matte') {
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

export function buildRiderLegs(THREE, opts = {}) {
  const baseBodyPos = opts.baseBodyPos
    ? opts.baseBodyPos.clone()
    : new THREE.Vector3(0, 1.04, -0.27);

  const textures = createLegTextures(THREE);
  const ownedGeos = [];
  const ownedMats = [];
  const trackGeo = (g) => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = (m) => {
    ownedMats.push(m);
    return m;
  };

  // --- Shared PBR Material Palette ---
  const ripstopShortsMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.ripAlbedo,
    bumpMap: textures.ripBump,
    bumpScale: 0.0028,
    roughnessMap: textures.ripRough,
    roughness: 0.88,
    metalness: 0.06,
  }));

  const ripstopDarkMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    roughness: 0.88,
    metalness: 0.03,
    side: THREE.DoubleSide,
  }));

  const titaniumPanelMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x9aa4b4,
    map: textures.tiAlbedo,
    bumpMap: textures.tiBump,
    bumpScale: 0.0024,
    roughness: 0.44,
    metalness: 0.42,
  }));

  const stitchTrimMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x3b4252,
    roughness: 0.78,
    metalness: 0.08,
  }));

  const zipTapeMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2a303b,
    roughness: 0.32,
    metalness: 0.28,
    envMapIntensity: 1.10,
  }));

  const roseAnodizedMat = trackMat(new THREE.MeshStandardMaterial({
    color: ACCENT_ROSE,
    roughness: 0.28,
    metalness: 0.72,
    emissive: 0x3a081b,
    emissiveIntensity: 0.22,
  }));

  const cncAlloyMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2a2f39,
    roughness: 0.30,
    metalness: 0.84,
  }));

  const brushedSilverMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd0d6e0,
    roughness: 0.24,
    metalness: 0.90,
  }));

  const carbonArmorMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.carbAlbedo,
    bumpMap: textures.carbBump,
    bumpScale: 0.0026,
    roughness: 0.36,
    metalness: 0.34,
  }));

  const impactFoamMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x303643,
    roughness: 0.86,
    metalness: 0.05,
  }));

  const neopreneMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.neoAlbedo,
    bumpMap: textures.neoBump,
    bumpScale: 0.0025,
    roughness: 0.82,
    metalness: 0.05,
  }));

  const strapMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2d333f,
    roughness: 0.68,
    metalness: 0.10,
  }));

  const sockMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.sockAlbedo,
    bumpMap: textures.sockBump,
    bumpScale: 0.0032,
    roughness: 0.94,
    metalness: 0.02,
  }));

  const sockStripeWhiteMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xe6eaf2,
    roughness: 0.86,
    metalness: 0.02,
  }));

  const sockStripeRoseMat = trackMat(new THREE.MeshStandardMaterial({
    color: ACCENT_ROSE,
    roughness: 0.78,
    metalness: 0.08,
  }));

  const suedeUpperMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.suedeAlbedo,
    bumpMap: textures.suedeBump,
    bumpScale: 0.0028,
    roughness: 0.86,
    metalness: 0.04,
  }));

  const suedePanelMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x323845,
    bumpMap: textures.suedeBump,
    bumpScale: 0.0022,
    roughness: 0.78,
    metalness: 0.06,
  }));

  const toeBumperMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2f3542,
    roughness: 0.52,
    metalness: 0.14,
  }));

  const midsoleMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x454d5b,
    roughness: 0.66,
    metalness: 0.10,
  }));

  const stealthOutsoleMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.treadAlbedo,
    bumpMap: textures.treadBump,
    bumpScale: 0.0038,
    roughness: 0.72,
    metalness: 0.06,
  }));

  const laceMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x262a33,
    roughness: 0.88,
    metalness: 0.04,
  }));

  const laceTipMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x2f3542,
    roughness: 0.45,
    metalness: 0.45,
  }));

  // Sunset Fresnel rim-light on matte pants, knee guards, socks & shoes for shadow legibility
  applySunsetRimLight(ripstopShortsMat, 0.24, 'shorts-ripstop');
  applySunsetRimLight(ripstopDarkMat, 0.24, 'shorts-dark');
  applySunsetRimLight(carbonArmorMat, 0.24, 'guard-carbon');
  applySunsetRimLight(impactFoamMat, 0.24, 'guard-foam');
  applySunsetRimLight(neopreneMat, 0.24, 'guard-neoprene');
  applySunsetRimLight(strapMat, 0.24, 'guard-strap');
  applySunsetRimLight(sockMat, 0.24, 'sock-knit');
  applySunsetRimLight(suedeUpperMat, 0.24, 'shoe-suede');
  applySunsetRimLight(suedePanelMat, 0.24, 'shoe-panel');
  applySunsetRimLight(toeBumperMat, 0.24, 'shoe-bumper');
  applySunsetRimLight(stealthOutsoleMat, 0.24, 'shoe-outsole');

  // ---------------------------------------------------------------------------
  // A. Exact Interface Anchors (Matched to DownhillBikeAssembly.js pedals)
  // ---------------------------------------------------------------------------
  const legConfigs = [
    {
      side: 1, // Left (rear pedal)
      hip: new THREE.Vector3(0.112, 0.968, -0.340),
      knee: new THREE.Vector3(0.156, 0.692, -0.145),
      ankle: new THREE.Vector3(0.140, 0.402, -0.375),
      pedalZ: -0.365,
      footPitch: -0.06,
      crankPhase: Math.PI,
    },
    {
      side: -1, // Right (forward pedal)
      hip: new THREE.Vector3(-0.112, 0.968, -0.320),
      knee: new THREE.Vector3(-0.156, 0.708, 0.038),
      ankle: new THREE.Vector3(-0.140, 0.408, -0.055),
      pedalZ: -0.035,
      footPitch: -0.09,
      crankPhase: 0,
    },
  ];

  // ---------------------------------------------------------------------------
  // B. Pelvis / Shorts Seat + CNC Ratchet Waist Buckle (bodyPivot-relative)
  // ---------------------------------------------------------------------------
  const pelvisGroup = new THREE.Group();
  pelvisGroup.name = 'RiderPelvisShorts';

  const avgHipLocal = new THREE.Vector3()
    .addVectors(legConfigs[0].hip, legConfigs[1].hip)
    .multiplyScalar(0.5)
    .sub(baseBodyPos);

  // Main sculpted shorts pelvis / seat shell (tight athletic profile matching torso crouch)
  const seatGeo = trackGeo(createShortsPelvisGeometry(THREE, 0.278, 0.132, 0.178));
  const seatMesh = new THREE.Mesh(seatGeo, ripstopShortsMat);
  seatMesh.position.set(avgHipLocal.x, avgHipLocal.y + 0.028, avgHipLocal.z + 0.016);
  seatMesh.rotation.x = 0.44;
  pelvisGroup.add(seatMesh);

  // Bilateral hip-root bridge domes so thigh roots never reveal gaps at any crouch
  const hipBridgeGeo = trackGeo(new THREE.SphereGeometry(0.092, 18, 14));
  hipBridgeGeo.scale(1.02, 0.96, 1.08);
  for (const leg of legConfigs) {
    const hipLocal = leg.hip.clone().sub(baseBodyPos);
    const bridge = new THREE.Mesh(hipBridgeGeo, ripstopShortsMat);
    bridge.position.set(hipLocal.x, hipLocal.y + 0.002, hipLocal.z);
    pelvisGroup.add(bridge);
  }

  // Rear reinforced seat panel & subtle rose logo slash (tucked flush on shorts seat)
  const rearYokeGeo = trackGeo(new THREE.BoxGeometry(0.165, 0.036, 0.012));
  const rearYoke = new THREE.Mesh(rearYokeGeo, titaniumPanelMat);
  rearYoke.position.set(avgHipLocal.x, avgHipLocal.y + 0.052, avgHipLocal.z - 0.068);
  rearYoke.rotation.x = 0.44;
  pelvisGroup.add(rearYoke);

  const rearRoseSlashGeo = trackGeo(new THREE.BoxGeometry(0.058, 0.009, 0.008));
  const rearRoseSlash = new THREE.Mesh(rearRoseSlashGeo, roseAnodizedMat);
  rearRoseSlash.position.set(avgHipLocal.x, avgHipLocal.y + 0.053, avgHipLocal.z - 0.075);
  rearRoseSlash.rotation.x = 0.44;
  pelvisGroup.add(rearRoseSlash);

  // Textured Nylon Waistband Ring (angled cleanly with lower torso)
  const waistY = avgHipLocal.y + 0.072;
  const waistZ = avgHipLocal.z + 0.044;
  const bandGeo = trackGeo(new THREE.TorusGeometry(0.114, 0.016, 12, 36));
  bandGeo.scale(1.14, 0.78, 1.0);
  const waistBand = new THREE.Mesh(bandGeo, strapMat);
  waistBand.rotation.x = Math.PI / 2 + 0.42;
  waistBand.position.set(avgHipLocal.x, waistY, waistZ);
  pelvisGroup.add(waistBand);

  // Contrast double-needle waistband stitch strip
  const stitchBandGeo = trackGeo(new THREE.TorusGeometry(0.116, 0.0028, 6, 12));
  stitchBandGeo.scale(1.14, 0.78, 1.0);
  const stitchBand = new THREE.Mesh(stitchBandGeo, stitchTrimMat);
  stitchBand.rotation.x = Math.PI / 2 + 0.42;
  stitchBand.position.set(avgHipLocal.x, waistY + 0.008, waistZ + 0.003);
  pelvisGroup.add(stitchBand);

  // CNC Anodized Aluminum Ratchet Waist Buckle (Front Center)
  const buckleGroup = new THREE.Group();
  buckleGroup.name = 'ShortsRatchetBuckle';
  buckleGroup.position.set(avgHipLocal.x, waistY + 0.002, waistZ + 0.118);
  buckleGroup.rotation.x = -0.08;
  pelvisGroup.add(buckleGroup);

  // Machined housing base
  const housingGeo = trackGeo(new THREE.BoxGeometry(0.064, 0.030, 0.014));
  const housing = new THREE.Mesh(housingGeo, cncAlloyMat);
  buckleGroup.add(housing);

  // Metallic clasp lever
  const leverGeo = trackGeo(new THREE.BoxGeometry(0.044, 0.022, 0.008));
  const lever = new THREE.Mesh(leverGeo, brushedSilverMat);
  lever.position.set(-0.006, 0, 0.008);
  buckleGroup.add(lever);

  // Micro-teeth ratchet ladder strap extending right
  const ladderGeo = trackGeo(new THREE.BoxGeometry(0.068, 0.014, 0.005));
  const ladder = new THREE.Mesh(ladderGeo, strapMat);
  ladder.position.set(0.056, 0, -0.001);
  buckleGroup.add(ladder);

  const toothGeo = trackGeo(new THREE.BoxGeometry(0.0035, 0.012, 0.004));
  for (let i = 0; i < 8; i++) {
    const tooth = new THREE.Mesh(toothGeo, cncAlloyMat);
    tooth.position.set(0.028 + i * 0.0075, 0, 0.0025);
    buckleGroup.add(tooth);
  }

  // Signature #ff4d8d anodized release tab
  const releaseTabGeo = trackGeo(new THREE.BoxGeometry(0.018, 0.016, 0.009));
  const releaseTab = new THREE.Mesh(releaseTabGeo, roseAnodizedMat);
  releaseTab.position.set(0.024, 0, 0.009);
  buckleGroup.add(releaseTab);

  // Twin micro pivot pins
  const screwGeo = trackGeo(new THREE.CylinderGeometry(0.0028, 0.0028, 0.006, 8));
  screwGeo.rotateX(Math.PI / 2);
  for (const sy of [-0.009, 0.009]) {
    const screw = new THREE.Mesh(screwGeo, brushedSilverMat);
    screw.position.set(-0.026, sy, 0.007);
    buckleGroup.add(screw);
  }

  setShadow(pelvisGroup, true, true);

  // ---------------------------------------------------------------------------
  // C. Legs Group (world space, direct child of riderGroup)
  // ---------------------------------------------------------------------------
  const legsGroup = new THREE.Group();
  legsGroup.name = 'RiderLegs';

  const hipMarkers = [];
  const legRigs = [];
  const upAxis = new THREE.Vector3(0, 1, 0);

  // Shared minor geometries for knees, hinges, eyelets
  const kneeNeoSphereGeo = trackGeo(new THREE.SphereGeometry(0.056, 20, 16));
  const patellaShellGeo = trackGeo(createPatellaCupGeometry(THREE, 0.098, 0.118, 0.038));
  const patellaBezelGeo = trackGeo(createPatellaCupGeometry(THREE, 0.110, 0.130, 0.028));
  const kneeBrowGeo = trackGeo(new THREE.BoxGeometry(0.068, 0.014, 0.012));
  const kneeRoseGeo = trackGeo(new THREE.BoxGeometry(0.054, 0.007, 0.010));
  const kneeVentGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.0045, 0.012));

  const hingeHousingGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.014, 12));
  hingeHousingGeo.rotateZ(Math.PI / 2);
  const hingeRingGeo = trackGeo(new THREE.TorusGeometry(0.014, 0.0022, 6, 12));
  hingeRingGeo.rotateY(Math.PI / 2);
  const hingePinGeo = trackGeo(new THREE.CylinderGeometry(0.0072, 0.0072, 0.018, 12));
  hingePinGeo.rotateZ(Math.PI / 2);

  const strapRingGeo = trackGeo(new THREE.TorusGeometry(0.058, 0.0085, 6, 12, Math.PI * 1.45));
  strapRingGeo.rotateX(Math.PI / 2);
  const strapBuckleGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.020, 0.026));
  const strapTabGeo = trackGeo(new THREE.BoxGeometry(0.006, 0.014, 0.018));

  // Shared shoe geometries (left/right share same symmetric base last)
  const outsoleGeo = trackGeo(createExtrudedSoleLayer(THREE, 1.00, 1.00, 0.009, 0.002));
  const midsoleGeo = trackGeo(createExtrudedSoleLayer(THREE, 1.02, 1.01, 0.019, 0.0025));
  const upperGeo = trackGeo(createShoeUpperGeometry(THREE));
  const toeBumperGeo = trackGeo(new THREE.SphereGeometry(0.044, 16, 12));
  toeBumperGeo.scale(1.04, 0.66, 1.18);
  const tongueGeo = trackGeo(new THREE.BoxGeometry(0.054, 0.062, 0.022));
  const collarRingGeo = trackGeo(new THREE.TorusGeometry(0.042, 0.013, 12, 24));
  collarRingGeo.rotateX(Math.PI / 2);
  collarRingGeo.scale(0.95, 1.0, 1.24);
  const eyeletGeo = trackGeo(new THREE.CylinderGeometry(0.0028, 0.0028, 0.005, 8));
  eyeletGeo.rotateZ(Math.PI / 2);
  const sidePanelGeo = trackGeo(new THREE.BoxGeometry(0.008, 0.032, 0.118));
  const heelAccentGeo = trackGeo(new THREE.BoxGeometry(0.066, 0.007, 0.010));
  const heelLoopGeo = trackGeo(new THREE.TorusGeometry(0.010, 0.0028, 8, 12, Math.PI));

  for (const leg of legConfigs) {
    const isLeft = leg.side > 0;
    const tag = isLeft ? 'L' : 'R';
    const thighLen = leg.hip.distanceTo(leg.knee);
    const shinLen = leg.knee.distanceTo(leg.ankle);

    // -------------------------------------------------------------------------
    // 1. Thigh Group (local +Y spans hip 0 -> knee thighLen)
    //    NOTE: Under setFromUnitVectors((0,1,0), downwardDir),
    //          local -Z faces ANTERIOR (front/quad), +Z faces POSTERIOR (back).
    // -------------------------------------------------------------------------
    const thighGroup = new THREE.Group();
    thighGroup.name = `RiderThigh${tag}`;
    thighGroup.position.copy(leg.hip);
    const initThighDir = new THREE.Vector3().subVectors(leg.knee, leg.hip).normalize();
    thighGroup.quaternion.setFromUnitVectors(upAxis, initThighDir);

    // Dark compression liner beneath shorts (extends into knee guard for gapless flexion)
    const linerGeo = trackGeo(new THREE.CylinderGeometry(0.060, 0.049, thighLen * 0.98, 18));
    linerGeo.translate(0, thighLen * 0.50, 0);
    const liner = new THREE.Mesh(linerGeo, neopreneMat);
    thighGroup.add(liner);

    // Sculpted Cordura Ripstop DH Shorts leg (draping to ~84% down the thigh above knee armor)
    const shortsStart = thighLen * 0.02;
    const shortsEnd = thighLen * 0.85;
    const shortsGeo = trackGeo(createTailoredShortsThighGeometry(
      THREE,
      shortsStart,
      shortsEnd,
      0.092,
      0.076,
      leg.side
    ));
    const shortsMesh = new THREE.Mesh(shortsGeo, ripstopShortsMat);
    thighGroup.add(shortsMesh);

    // Tucked dark interior hem ring closing the shorts cuff cleanly (zero sharp tube ends)
    const hemTorusGeo = trackGeo(new THREE.TorusGeometry(0.075, 0.0085, 8, 12));
    hemTorusGeo.rotateX(Math.PI / 2);
    const hemTorus = new THREE.Mesh(hemTorusGeo, ripstopDarkMat);
    hemTorus.position.set(0, shortsEnd - 0.004, -0.005);
    thighGroup.add(hemTorus);

    // Brushed titanium outer thigh panel with laser-perforated vent dots
    const panelGeo = trackGeo(new THREE.BoxGeometry(0.014, thighLen * 0.44, 0.068));
    const sidePanel = new THREE.Mesh(panelGeo, titaniumPanelMat);
    sidePanel.position.set(leg.side * 0.082, thighLen * 0.42, -0.008);
    sidePanel.rotation.z = leg.side * 0.05;
    sidePanel.rotation.x = 0.06;
    thighGroup.add(sidePanel);

    // Double-needle contrast stitching rails along outer-front and rear-outer seams
    const seamGeo = trackGeo(new THREE.CylinderGeometry(0.0022, 0.0022, thighLen * 0.72, 6));
    const frontSeam = new THREE.Mesh(seamGeo, stitchTrimMat);
    frontSeam.position.set(leg.side * 0.066, thighLen * 0.46, -0.058);
    thighGroup.add(frontSeam);

    const rearSeam = new THREE.Mesh(seamGeo, stitchTrimMat);
    rearSeam.position.set(leg.side * 0.068, thighLen * 0.46, 0.052);
    thighGroup.add(rearSeam);

    // Waterproof taped side zip pocket + tiny #ff4d8d anodized zipper pull
    const zipTapeGeo = trackGeo(new THREE.BoxGeometry(0.006, 0.118, 0.016));
    const zipTape = new THREE.Mesh(zipTapeGeo, zipTapeMat);
    zipTape.position.set(leg.side * 0.087, thighLen * 0.38, -0.032);
    zipTape.rotation.z = leg.side * 0.05;
    zipTape.rotation.x = 0.14;
    thighGroup.add(zipTape);

    const zipPullBarGeo = trackGeo(new THREE.BoxGeometry(0.008, 0.018, 0.008));
    const zipPull = new THREE.Mesh(zipPullBarGeo, roseAnodizedMat);
    zipPull.position.set(leg.side * 0.092, thighLen * 0.31, -0.022);
    zipPull.rotation.z = leg.side * 0.15;
    thighGroup.add(zipPull);

    // Subtle rose micro-piping accent along bottom outer corner of shorts cuff
    const cuffRoseGeo = trackGeo(new THREE.BoxGeometry(0.008, 0.009, 0.048));
    const cuffRose = new THREE.Mesh(cuffRoseGeo, roseAnodizedMat);
    cuffRose.position.set(leg.side * 0.079, shortsEnd - 0.028, -0.012);
    thighGroup.add(cuffRose);

    setShadow(thighGroup, true, true);
    legsGroup.add(thighGroup);

    // -------------------------------------------------------------------------
    // 2. Knee Group (world axes, tracks IK knee position)
    //    Local +Z faces FORWARD (patella cup, knee guard)!
    // -------------------------------------------------------------------------
    const kneeGroup = new THREE.Group();
    kneeGroup.name = `RiderKnee${tag}`;
    kneeGroup.position.copy(leg.knee);

    // Breathable perforated neoprene wrap backing preventing gaps during deep crouch
    const neoBacking = new THREE.Mesh(kneeNeoSphereGeo, neopreneMat);
    neoBacking.scale.set(1.04, 1.14, 1.02);
    kneeGroup.add(neoBacking);

    // Perforated impact-foam bezel framing the patella cup
    const bezel = new THREE.Mesh(patellaBezelGeo, impactFoamMat);
    bezel.position.set(0, 0.002, 0.044);
    bezel.rotation.x = 0.18;
    kneeGroup.add(bezel);

    // Sculpted asymmetric anatomical patella cup (carbon-weave hardshell)
    const patella = new THREE.Mesh(patellaShellGeo, carbonArmorMat);
    patella.position.set(0, 0.004, 0.052);
    patella.rotation.x = 0.18;
    kneeGroup.add(patella);

    // Upper titanium vent brow ridge + recessed twin intake vent slots
    const kneeBrow = new THREE.Mesh(kneeBrowGeo, titaniumPanelMat);
    kneeBrow.position.set(0, 0.048, 0.062);
    kneeBrow.rotation.x = 0.06;
    kneeGroup.add(kneeBrow);

    for (const vx of [-0.018, 0.018]) {
      const vent = new THREE.Mesh(kneeVentGeo, ripstopDarkMat);
      vent.position.set(vx, 0.048, 0.067);
      vent.rotation.x = 0.06;
      kneeGroup.add(vent);
    }

    // Signature #ff4d8d lower micro-stripe on patella cup
    const kneeRose = new THREE.Mesh(kneeRoseGeo, roseAnodizedMat);
    kneeRose.position.set(0, -0.036, 0.066);
    kneeRose.rotation.x = 0.24;
    kneeGroup.add(kneeRose);

    // Lateral mechanical hinge discs with anodized rose pins (both inner & outer)
    for (const hSide of [-1, 1]) {
      const hx = hSide * 0.058;
      const hingeHousing = new THREE.Mesh(hingeHousingGeo, cncAlloyMat);
      hingeHousing.position.set(hx, 0.002, 0.006);
      kneeGroup.add(hingeHousing);

      const hingeRing = new THREE.Mesh(hingeRingGeo, brushedSilverMat);
      hingeRing.position.set(hx + hSide * 0.0072, 0.002, 0.006);
      kneeGroup.add(hingeRing);

      const hingePin = new THREE.Mesh(hingePinGeo, roseAnodizedMat);
      hingePin.position.set(hx + hSide * 0.002, 0.002, 0.006);
      kneeGroup.add(hingePin);
    }

    // Dual upper & lower elastic Velcro cinch straps with molded pull-tabs
    for (const sConf of [
      { y: 0.062, z: -0.006, scaleX: 1.08 },
      { y: -0.058, z: -0.002, scaleX: 0.96 },
    ]) {
      const strap = new THREE.Mesh(strapRingGeo, strapMat);
      strap.position.set(0, sConf.y, sConf.z);
      strap.rotation.z = -Math.PI * 0.22; // wraps cleanly across rear & sides
      strap.scale.set(sConf.scaleX, 1.0, 1.02);
      kneeGroup.add(strap);

      const buckle = new THREE.Mesh(strapBuckleGeo, cncAlloyMat);
      buckle.position.set(leg.side * 0.060 * sConf.scaleX, sConf.y, sConf.z + 0.016);
      kneeGroup.add(buckle);

      const pullTab = new THREE.Mesh(strapTabGeo, roseAnodizedMat);
      pullTab.position.set(leg.side * 0.065 * sConf.scaleX, sConf.y, sConf.z + 0.032);
      kneeGroup.add(pullTab);
    }

    setShadow(kneeGroup, true, true);
    legsGroup.add(kneeGroup);

    // -------------------------------------------------------------------------
    // 3. Shin Group (local +Y spans knee 0 -> ankle shinLen)
    //    NOTE: Under setFromUnitVectors((0,1,0), downwardDir),
    //          local -Z faces ANTERIOR (tibia / shin guard),
    //          local +Z faces POSTERIOR (gastrocnemius calf swell)!
    // -------------------------------------------------------------------------
    const shinGroup = new THREE.Group();
    shinGroup.name = `RiderShin${tag}`;
    shinGroup.position.copy(leg.knee);
    const initShinDir = new THREE.Vector3().subVectors(leg.ankle, leg.knee).normalize();
    shinGroup.quaternion.setFromUnitVectors(upAxis, initShinDir);

    // Anatomical gastrocnemius calf wrapped in ribbed knit MTB crew sock
    const calfGeo = trackGeo(createAnatomicalCalfGeometry(THREE, shinLen, leg.side));
    const calfMesh = new THREE.Mesh(calfGeo, sockMat);
    shinGroup.add(calfMesh);

    // Crisp white & #ff4d8d racing cuff bands around upper sock (above shoe collar)
    const whiteBandGeo = trackGeo(new THREE.TorusGeometry(0.055, 0.0055, 6, 12));
    whiteBandGeo.rotateX(Math.PI / 2);
    whiteBandGeo.scale(0.95, 1.0, 1.05);
    const whiteBand = new THREE.Mesh(whiteBandGeo, sockStripeWhiteMat);
    whiteBand.position.set(0, shinLen * 0.25, 0.007);
    shinGroup.add(whiteBand);

    const roseBandGeo = trackGeo(new THREE.TorusGeometry(0.0545, 0.0038, 6, 12));
    roseBandGeo.rotateX(Math.PI / 2);
    roseBandGeo.scale(0.95, 1.0, 1.05);
    const roseBand = new THREE.Mesh(roseBandGeo, sockStripeRoseMat);
    roseBand.position.set(0, shinLen * 0.295, 0.008);
    shinGroup.add(roseBand);

    const lowerWhiteBandGeo = trackGeo(new THREE.TorusGeometry(0.0525, 0.0032, 6, 12));
    lowerWhiteBandGeo.rotateX(Math.PI / 2);
    lowerWhiteBandGeo.scale(0.95, 1.0, 1.05);
    const lowerWhiteBand = new THREE.Mesh(lowerWhiteBandGeo, sockStripeWhiteMat);
    lowerWhiteBand.position.set(0, shinLen * 0.33, 0.008);
    shinGroup.add(lowerWhiteBand);

    // Articulated upper-shin deflector armor plate (anterior = -Z)
    const shinPlateLen = shinLen * 0.50;
    const shinFoamGeo = trackGeo(createShinDeflectorGeometry(THREE, 0.072, shinPlateLen + 0.010, 0.012));
    const shinFoam = new THREE.Mesh(shinFoamGeo, impactFoamMat);
    shinFoam.position.set(0, shinPlateLen * 0.5 + shinLen * 0.05, -0.049);
    shinFoam.rotation.x = -0.03;
    shinGroup.add(shinFoam);

    const shinPlateGeo = trackGeo(createShinDeflectorGeometry(THREE, 0.064, shinPlateLen, 0.014));
    const shinPlate = new THREE.Mesh(shinPlateGeo, carbonArmorMat);
    shinPlate.position.set(0, shinPlateLen * 0.5 + shinLen * 0.05, -0.056);
    shinPlate.rotation.x = -0.03;
    shinGroup.add(shinPlate);

    // 3 horizontal ventilation slots recessed along the shin deflector spine
    const shinSlotGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.006, 0.008));
    for (let s = 0; s < 3; s++) {
      const slot = new THREE.Mesh(shinSlotGeo, ripstopDarkMat);
      slot.position.set(0, shinLen * (0.19 + s * 0.085), -0.065);
      slot.rotation.x = -0.03;
      shinGroup.add(slot);
    }

    // #ff4d8d micro-stripe down the lateral edge of the shin plate
    const shinStripeGeo = trackGeo(new THREE.BoxGeometry(0.0045, shinPlateLen * 0.72, 0.005));
    const shinStripe = new THREE.Mesh(shinStripeGeo, roseAnodizedMat);
    shinStripe.position.set(leg.side * 0.024, shinPlateLen * 0.5 + shinLen * 0.06, -0.060);
    shinStripe.rotation.x = -0.03;
    shinGroup.add(shinStripe);

    setShadow(shinGroup, true, true);
    legsGroup.add(shinGroup);

    // -------------------------------------------------------------------------
    // 4. Five Ten Impact Pro / Freerider Pro MTB Flat Shoe (world axes + footPitch)
    //    Outsole bottom sits flush at local y = 0.000 => world y = 0.353!
    // -------------------------------------------------------------------------
    const shoeGroup = new THREE.Group();
    shoeGroup.name = `RiderShoe${tag}`;
    const shoeZ = leg.pedalZ - 0.006;
    shoeGroup.position.set(leg.ankle.x, PEDAL_TOP_Y, shoeZ);
    shoeGroup.rotation.x = leg.footPitch;

    // Stealth S1 dot-tread rubber outsole (y = 0.000 -> 0.011)
    const outsole = new THREE.Mesh(outsoleGeo, stealthOutsoleMat);
    shoeGroup.add(outsole);

    // Contrast dark-titanium EVA midsole foxing (y = 0.009 -> 0.032)
    const midsole = new THREE.Mesh(midsoleGeo, midsoleMat);
    midsole.position.y = 0.008;
    shoeGroup.add(midsole);

    // Subtle #ff4d8d heel midsole accent tab
    const heelAccent = new THREE.Mesh(heelAccentGeo, roseAnodizedMat);
    heelAccent.position.set(0, 0.021, -0.109);
    shoeGroup.add(heelAccent);

    // Synthetic suede sculpted upper body (y = 0.026 -> 0.095)
    const upper = new THREE.Mesh(upperGeo, suedeUpperMat);
    shoeGroup.add(upper);

    // Molded rubber Poron-style toe bumper wrapping front toe box
    const toeBumper = new THREE.Mesh(toeBumperGeo, toeBumperMat);
    toeBumper.position.set(0, 0.038, 0.118);
    toeBumper.rotation.x = 0.12;
    shoeGroup.add(toeBumper);

    // Stitched synthetic suede quarter panels (outer & inner)
    for (const qSide of [-1, 1]) {
      const qPanel = new THREE.Mesh(sidePanelGeo, suedePanelMat);
      qPanel.position.set(qSide * 0.044, 0.056, -0.006);
      qPanel.rotation.z = qSide * -0.14;
      qPanel.rotation.x = 0.05;
      shoeGroup.add(qPanel);
    }

    // Sculpted padded tongue rising under the laces
    const tongue = new THREE.Mesh(tongueGeo, suedePanelMat);
    tongue.position.set(0, 0.088, 0.016);
    tongue.rotation.x = -0.34;
    shoeGroup.add(tongue);

    // Rolled plush ankle collar wrapping around the ribbed crew sock entry
    const collar = new THREE.Mesh(collarRingGeo, suedeUpperMat);
    collar.position.set(0, 0.094, -0.048);
    collar.rotation.x = 0.10;
    shoeGroup.add(collar);

    // Rear woven nylon heel pull-loop with subtle rose bar-tack
    const heelLoop = new THREE.Mesh(heelLoopGeo, strapMat);
    heelLoop.position.set(0, 0.096, -0.102);
    heelLoop.rotation.x = -0.35;
    shoeGroup.add(heelLoop);

    const loopTackGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.004, 0.005));
    const loopTack = new THREE.Mesh(loopTackGeo, roseAnodizedMat);
    loopTack.position.set(0, 0.088, -0.106);
    shoeGroup.add(loopTack);

    // 5 pairs of recessed metallic lace eyelets + real 3D crisscrossed tubular shoelaces
    const laceCount = 5;
    const eyeletPositionsL = [];
    const eyeletPositionsR = [];
    for (let i = 0; i < laceCount; i++) {
      const t = i / (laceCount - 1);
      const lz = 0.088 - t * 0.068; // forefoot -> instep
      const ly = 0.064 + t * 0.026;
      const lx = 0.026 - t * 0.003;

      const eL = new THREE.Vector3(lx, ly, lz);
      const eR = new THREE.Vector3(-lx, ly, lz);
      eyeletPositionsL.push(eL);
      eyeletPositionsR.push(eR);

      for (const ep of [eL, eR]) {
        const eyelet = new THREE.Mesh(eyeletGeo, brushedSilverMat);
        eyelet.position.copy(ep);
        eyelet.rotation.z = Math.sign(ep.x) * -0.45;
        shoeGroup.add(eyelet);
      }
    }

    // Bottom horizontal lace bar
    const baseCurve = new THREE.CatmullRomCurve3([
      eyeletPositionsL[0].clone(),
      new THREE.Vector3(0, eyeletPositionsL[0].y + 0.006, eyeletPositionsL[0].z + 0.002),
      eyeletPositionsR[0].clone(),
    ]);
    shoeGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(baseCurve, 10, 0.0032, 6, false)), laceMat));

    // Crisscrossed 3D tubular shoelace pairs
    for (let i = 0; i < laceCount - 1; i++) {
      const a1 = eyeletPositionsL[i];
      const b1 = eyeletPositionsR[i + 1];
      const mid1 = a1.clone().lerp(b1, 0.5);
      mid1.y += 0.0085;
      const c1 = new THREE.CatmullRomCurve3([a1.clone(), mid1, b1.clone()]);
      shoeGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(c1, 10, 0.0031, 6, false)), laceMat));

      const a2 = eyeletPositionsR[i];
      const b2 = eyeletPositionsL[i + 1];
      const mid2 = a2.clone().lerp(b2, 0.5);
      mid2.y += 0.011;
      const c2 = new THREE.CatmullRomCurve3([a2.clone(), mid2, b2.clone()]);
      shoeGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(c2, 10, 0.0031, 6, false)), laceMat));
    }

    // Top lace knot + tucked bow loops
    const knotPos = new THREE.Vector3(0, 0.099, 0.020);
    const knotGeo = trackGeo(new THREE.SphereGeometry(0.0062, 10, 8));
    knotGeo.scale(1.4, 0.85, 1.0);
    const knot = new THREE.Mesh(knotGeo, laceMat);
    knot.position.copy(knotPos);
    shoeGroup.add(knot);

    for (const bSide of [-1, 1]) {
      const bowCurve = new THREE.CatmullRomCurve3([
        knotPos.clone(),
        new THREE.Vector3(bSide * 0.020, 0.105, 0.016),
        new THREE.Vector3(bSide * 0.028, 0.094, 0.022),
        knotPos.clone(),
      ]);
      shoeGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(bowCurve, 12, 0.0026, 6, false)), laceMat));

      // Tiny lace aglet tip tucked beside tongue
      const agletGeo = trackGeo(new THREE.CylinderGeometry(0.0018, 0.0018, 0.009, 6));
      const aglet = new THREE.Mesh(agletGeo, laceTipMat);
      aglet.position.set(bSide * 0.018, 0.092, 0.029);
      aglet.rotation.z = bSide * 0.65;
      shoeGroup.add(aglet);
    }

    setShadow(shoeGroup, true, true);
    legsGroup.add(shoeGroup);

    // Merge static leaf meshes inside each articulated limb group (keeping animated bone refs separate)
    const knownLegGeos = new Set(ownedGeos);
    for (const limbGroup of [thighGroup, kneeGroup, shinGroup, shoeGroup]) {
      const res = mergeStaticMeshesInGroup(limbGroup, { recursive: true });
      if (res.mergedMeshes > 0) {
        limbGroup.traverse((obj) => {
          if (obj.isMesh && obj.geometry && !knownLegGeos.has(obj.geometry)) {
            trackGeo(obj.geometry);
            knownLegGeos.add(obj.geometry);
          }
        });
      }
    }

    hipMarkers.push(leg.hip.clone());
    legRigs.push({
      side: leg.side,
      crankPhase: leg.crankPhase,
      footPitch: leg.footPitch,
      baseHip: leg.hip.clone(),
      baseKnee: leg.knee.clone(),
      baseAnkle: leg.ankle.clone(),
      baseShoeOffsetY: PEDAL_TOP_Y - leg.ankle.y,
      baseShoeOffsetZ: shoeZ - leg.ankle.z,
      baseFootPitch: leg.footPitch,
      thighLen,
      shinLen,
      thighGroup,
      kneeGroup,
      shinGroup,
      shoeGroup,
    });
  }

  // Merge static leaf meshes inside pelvisGroup (including ShortsRatchetBuckle)
  const knownPelvisGeos = new Set(ownedGeos);
  const pelvisMergeRes = mergeStaticMeshesInGroup(pelvisGroup, { recursive: true });
  if (pelvisMergeRes.mergedMeshes > 0) {
    pelvisGroup.traverse((obj) => {
      if (obj.isMesh && obj.geometry && !knownPelvisGeos.has(obj.geometry)) {
        trackGeo(obj.geometry);
        knownPelvisGeos.add(obj.geometry);
      }
    });
  }

  return {
    legsGroup,
    pelvisGroup,
    legRigs,
    hipMarkers,
    dispose() {
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      textures.dispose();
    },
  };
}
