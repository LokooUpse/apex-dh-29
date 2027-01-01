/**
 * TrailWetRootsModule.js
 * Procedural 3D asset module for APEX DH-29 v45:
 *   - wetRootCrossing: diagonal wet gnarled root crossing with tire-scuffed pale wood ridges & deep contact AO
 *   - aLineRockStep: stratified granite rock step/drop with driven log braces & pink/white lip markers
 *   - offCamberWarningStake: low marker stake with reflective pink-white diagonal stripe
 *
 * Pure ES module — ZERO bare 'three' imports. Pass THREE into createWetRootsAssetPack.
 * 100% offline procedural 512x512 PBR textures with clean Set-based dispose().
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

function createRng(seed = 3601) {
  let a = seed >>> 0;
  return function rng() {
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

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function tileableValueNoise(u, v, periodX, periodY, seed) {
  const x = u * periodX;
  const y = v * periodY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix % periodX) + periodX) % periodX;
  const x1 = (x0 + 1) % periodX;
  const y0 = ((iy % periodY) + periodY) % periodY;
  const y1 = (y0 + 1) % periodY;

  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);

  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

function makeCanvas(size = 512) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function configureTexture(THREE, tex, isColor, repeatX = 1, repeatY = 1) {
  if (!tex) return null;
  if (THREE.RepeatWrapping !== undefined) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  if (tex.repeat && typeof tex.repeat.set === 'function') {
    tex.repeat.set(repeatX, repeatY);
  }
  if (isColor) {
    if (THREE.SRGBColorSpace !== undefined) {
      tex.colorSpace = THREE.SRGBColorSpace;
    } else if (THREE.sRGBEncoding !== undefined) {
      tex.encoding = THREE.sRGBEncoding;
    }
  }
  tex.needsUpdate = true;
  return tex;
}

function createCanvasTexture(THREE, canvas, isColor, repeatX, repeatY, trackedTextures) {
  if (!canvas || !THREE.CanvasTexture) return null;
  const tex = new THREE.CanvasTexture(canvas);
  configureTexture(THREE, tex, isColor, repeatX, repeatY);
  trackedTextures.add(tex);
  return tex;
}

function buildWetBarkTextures(THREE, seed, trackedTextures) {
  const size = 512;
  const albedoCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const roughCanvas = makeCanvas(size);
  if (!albedoCanvas || !bumpCanvas || !roughCanvas) {
    return { map: null, bumpMap: null, roughnessMap: null };
  }

  const aCtx = albedoCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const aData = aImg.data;
  const bData = bImg.data;
  const rData = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Longitudinal wet bark grain warped by low-frequency knot noise
      const warp =
        (tileableValueNoise(u, v, 4, 4, seed + 11) - 0.5) * 0.16 +
        (tileableValueNoise(u, v, 8, 8, seed + 29) - 0.5) * 0.07;
      const grain = tileableValueNoise(u, v + warp, 6, 40, seed + 53);
      const fine = tileableValueNoise(u * 2, v + warp * 0.55, 16, 64, seed + 79);
      const fineFiber = tileableValueNoise(u * 2.5, v + warp * 0.35, 24, 96, seed + 163);
      const microFiber = tileableValueNoise(u * 3, v + warp * 0.22, 36, 128, seed + 191);
      const knot = tileableValueNoise(u, v, 5, 5, seed + 103);

      // Sharp longitudinal bark fissures carved between fibrous ridges
      const fiberMix = grain * 0.38 + fine * 0.24 + fineFiber * 0.22 + microFiber * 0.16;
      const ridgeHeight = clamp(fiberMix * 0.84 + knot * 0.16, 0, 1);
      const fissureMask = clamp((0.36 - fiberMix) * 3.4, 0, 1);

      // Tire-scuffed ridge bands: exposed pale tan/amber stripped wood along top crests
      const crestBand = Math.pow(0.5 + 0.5 * Math.sin(v * Math.PI * 6 + warp * 12), 2.0);
      const scuffMask = clamp(
        (ridgeHeight - 0.44) * 2.6 * (0.42 + 0.58 * crestBand) * (1 - fissureMask * 0.85),
        0,
        1
      );

      // Dark wet bark/soil groove color blended with scuffed damp pale wood crest
      const dampGroove = Math.pow(1 - ridgeHeight, 1.45);
      const mossTint = clamp((tileableValueNoise(u, v, 10, 10, seed + 137) - 0.60) * 3.1 * dampGroove, 0, 1);

      let r = lerp(26, 60, ridgeHeight);
      let g = lerp(18, 42, ridgeHeight);
      let b = lerp(13, 27, ridgeHeight);

      // Fine stringy inner-wood fiber streaks exposed on tire-scuffed crests
      const fiberStreak = lerp(0.86, 1.12, fineFiber * 0.6 + microFiber * 0.4);
      r = lerp(r, clamp(184 * fiberStreak, 0, 255), scuffMask * 0.88);
      g = lerp(g, clamp(150 * fiberStreak, 0, 255), scuffMask * 0.85);
      b = lerp(b, clamp(108 * fiberStreak, 0, 255), scuffMask * 0.80);

      // Subtle dark olive moss in deep damp bark crevices
      r = lerp(r, 34, mossTint * 0.58);
      g = lerp(g, 54, mossTint * 0.68);
      b = lerp(b, 24, mossTint * 0.48);

      // Deepened crevice AO inside bark seams & longitudinal splits
      const creviceAO = lerp(0.42, 1.0, clamp(ridgeHeight * 1.18 - fissureMask * 0.42, 0, 1));
      aData[idx] = clamp(Math.round(r * creviceAO), 0, 255);
      aData[idx + 1] = clamp(Math.round(g * creviceAO), 0, 255);
      aData[idx + 2] = clamp(Math.round(b * creviceAO), 0, 255);
      aData[idx + 3] = 255;

      // Bump map: crisp longitudinal wood fibers, bark fissures, and knot whorls
      const bumpHeight = clamp(ridgeHeight * 0.82 + microFiber * 0.14 + scuffMask * 0.12 - fissureMask * 0.36, 0, 1);
      const bumpVal = clamp(Math.round(bumpHeight * 255), 0, 255);
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;

      // Roughness map: wet polished gloss 0.14..0.32 on worn ridges, rougher 0.54..0.82 in crevices
      const rough = lerp(0.80, 0.14, clamp(scuffMask * 0.82 + ridgeHeight * 0.24 - fissureMask * 0.28, 0, 1));
      const roughByte = clamp(Math.round(rough * 255), 0, 255);
      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: createCanvasTexture(THREE, albedoCanvas, true, 2, 1, trackedTextures),
    bumpMap: createCanvasTexture(THREE, bumpCanvas, false, 2, 1, trackedTextures),
    roughnessMap: createCanvasTexture(THREE, roughCanvas, false, 2, 1, trackedTextures),
  };
}

function buildWetMudMossTextures(THREE, seed, trackedTextures) {
  const size = 512;
  const albedoCanvas = makeCanvas(size);
  const roughCanvas = makeCanvas(size);
  if (!albedoCanvas || !roughCanvas) return { map: null, roughnessMap: null };

  const aCtx = albedoCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const aData = aImg.data;
  const rData = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const n1 = tileableValueNoise(u, v, 6, 6, seed + 211);
      const n2 = tileableValueNoise(u, v, 14, 14, seed + 239);
      const n3 = tileableValueNoise(u, v, 32, 32, seed + 263);
      const h = n1 * 0.55 + n2 * 0.30 + n3 * 0.15;

      const moss = clamp((n1 * 0.65 + n2 * 0.35 - 0.56) * 3.1, 0, 1);
      const puddle = clamp((0.40 - h) * 3.5, 0, 1);

      let r = lerp(28, 52, h);
      let g = lerp(22, 39, h);
      let b = lerp(16, 27, h);

      // Wet forest moss patches for contrast against dry trail dirt
      r = lerp(r, 34, moss * 0.72);
      g = lerp(g, 58, moss * 0.80);
      b = lerp(b, 26, moss * 0.68);

      // Subtle edge alpha fade is handled on mesh geometry skirt; keep opaque RGB here
      aData[idx] = clamp(Math.round(r * lerp(1, 0.72, puddle)), 0, 255);
      aData[idx + 1] = clamp(Math.round(g * lerp(1, 0.74, puddle)), 0, 255);
      aData[idx + 2] = clamp(Math.round(b * lerp(1, 0.78, puddle)), 0, 255);
      aData[idx + 3] = 255;

      const rough = lerp(0.82, 0.18, puddle);
      const roughByte = clamp(Math.round(rough * 255), 0, 255);
      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: createCanvasTexture(THREE, albedoCanvas, true, 1, 1, trackedTextures),
    roughnessMap: createCanvasTexture(THREE, roughCanvas, false, 1, 1, trackedTextures),
  };
}

function buildGraniteTextures(THREE, seed, trackedTextures) {
  const size = 512;
  const albedoCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const roughCanvas = makeCanvas(size);
  if (!albedoCanvas || !bumpCanvas || !roughCanvas) {
    return { map: null, bumpMap: null, roughnessMap: null };
  }

  const aCtx = albedoCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const aData = aImg.data;
  const bData = bImg.data;
  const rData = rImg.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Stratified granite bands
      const strata = 0.5 + 0.5 * Math.sin((v * 10 + tileableValueNoise(u, v, 5, 5, seed + 307) * 1.6) * Math.PI);
      const speck = tileableValueNoise(u, v, 44, 44, seed + 331);
      const coarse = tileableValueNoise(u, v, 8, 8, seed + 353);
      const fissure = Math.abs(tileableValueNoise(u, v, 10, 4, seed + 383) - 0.5) * 2;
      const crack = clamp((0.18 - fissure) * 5.0, 0, 1);

      const val = clamp(coarse * 0.42 + strata * 0.32 + speck * 0.26, 0, 1);
      let r = lerp(74, 138, val);
      let g = lerp(76, 140, val);
      let b = lerp(80, 144, val);

      // Dark mineral speckles & cracks
      const dark = clamp(crack * 0.72 + (speck < 0.22 ? 0.25 : 0), 0, 0.85);
      r = lerp(r, 34, dark);
      g = lerp(g, 36, dark);
      b = lerp(b, 40, dark);

      aData[idx] = clamp(Math.round(r), 0, 255);
      aData[idx + 1] = clamp(Math.round(g), 0, 255);
      aData[idx + 2] = clamp(Math.round(b), 0, 255);
      aData[idx + 3] = 255;

      const bumpByte = clamp(Math.round((val * (1 - crack * 0.6)) * 255), 0, 255);
      bData[idx] = bumpByte;
      bData[idx + 1] = bumpByte;
      bData[idx + 2] = bumpByte;
      bData[idx + 3] = 255;

      const rough = lerp(0.84, 0.52, strata * 0.5 + speck * 0.2);
      const roughByte = clamp(Math.round(rough * 255), 0, 255);
      rData[idx] = roughByte;
      rData[idx + 1] = roughByte;
      rData[idx + 2] = roughByte;
      rData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: createCanvasTexture(THREE, albedoCanvas, true, 1, 1, trackedTextures),
    bumpMap: createCanvasTexture(THREE, bumpCanvas, false, 1, 1, trackedTextures),
    roughnessMap: createCanvasTexture(THREE, roughCanvas, false, 1, 1, trackedTextures),
  };
}

function buildMarkerStripeTexture(THREE, trackedTextures) {
  const size = 512;
  const canvas = makeCanvas(size);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  // Crisp white reflective base
  ctx.fillStyle = '#f5f7fa';
  ctx.fillRect(0, 0, size, size);

  // Hot-pink diagonal hazard stripes
  ctx.fillStyle = '#ff2a78';
  const stripeW = 84;
  for (let i = -size; i < size * 2; i += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + stripeW, 0);
    ctx.lineTo(i + stripeW - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle vertical specular grain for reflective sheeting look
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let x = 0; x < size; x += 12) {
    ctx.fillRect(x, 0, 3, size);
  }

  return createCanvasTexture(THREE, canvas, true, 1, 1, trackedTextures);
}

/**
 * Builds a gnarled root TubeGeometry with knobby bends, burl swellings, radial ribs,
 * and baked vertex colors: deep damp soil AO (~0.42x) on lower/embedded undersides
 * and tire-scuffed pale tan/amber stripped wood on topmost exposed ridges (normal.y > 0.65).
 */
function buildGnarledRootGeometry(THREE, curve, baseRadius, tubularSegments, radialSegments, rng, trackedGeometries) {
  const geom = new THREE.TubeGeometry(curve, tubularSegments, baseRadius, radialSegments, false);
  const pos = geom.attributes.position;
  const ringStride = radialSegments + 1;

  // Per-root organic phase & 2..3 localized knot burl positions along the exposed span
  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const burlCount = 2 + (rng() > 0.45 ? 1 : 0);
  const burls = [];
  for (let b = 0; b < burlCount; b++) {
    burls.push({
      t: 0.18 + rng() * 0.64,
      width: 0.045 + rng() * 0.055,
      amp: 0.24 + rng() * 0.22,
    });
  }

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = curve.getPointAt(t);
    // Taper smoothly at buried ends while bulging organically across the middle exposed crest
    const endTaper = Math.sin(clamp(t, 0, 1) * Math.PI);
    const knotWave =
      1.0 +
      0.26 * Math.sin(t * Math.PI * 5 + phaseA) +
      0.14 * Math.sin(t * Math.PI * 11 + phaseB) +
      0.10 * (rng() - 0.5);

    let burlBoost = 0;
    for (let b = 0; b < burls.length; b++) {
      const d = (t - burls[b].t) / burls[b].width;
      burlBoost += burls[b].amp * Math.exp(-d * d);
    }

    const radiusScale = lerp(0.52, 1.18, Math.pow(endTaper, 0.68)) * (knotWave + burlBoost);

    // Subtle knobby spine bends that fade to zero at buried endpoints
    const kinkEnv = Math.sin(clamp(t, 0, 1) * Math.PI);
    const kinkAmp = baseRadius * 0.95 * kinkEnv;
    const kinkX = (Math.sin(t * Math.PI * 4.5 + phaseA) * 0.6 + Math.sin(t * Math.PI * 9.0 + phaseB) * 0.4) * kinkAmp;
    const kinkY = (Math.sin(t * Math.PI * 3.5 + phaseB) * 0.45 + Math.cos(t * Math.PI * 8.0 + phaseA) * 0.25) * kinkAmp * 0.38;
    const kinkZ = (Math.cos(t * Math.PI * 5.0 + phaseA) * 0.6 + Math.sin(t * Math.PI * 10.0 + phaseB) * 0.4) * kinkAmp;

    for (let j = 0; j < ringStride; j++) {
      const idx = i * ringStride + j;
      const dx = pos.getX(idx) - center.x;
      const dy = pos.getY(idx) - center.y;
      const dz = pos.getZ(idx) - center.z;
      const angle = (j / radialSegments) * Math.PI * 2;
      // Pronounced gnarled bark ribs & twists along root circumference
      const rib =
        1.0 +
        0.16 * Math.sin(angle * 3 + t * 10 + phaseA) +
        0.09 * Math.sin(angle * 5 - t * 14 + phaseB);
      const scale = radiusScale * rib;

      // Slightly flatten vertical cross-section so roots sit naturally and catch tire light on top
      pos.setXYZ(
        idx,
        center.x + kinkX + dx * scale * 1.14,
        center.y + kinkY + dy * scale * 0.86,
        center.z + kinkZ + dz * scale * 1.14
      );
    }
  }

  pos.needsUpdate = true;
  geom.computeVertexNormals();

  // Bake vertex-color wear & grounding AO
  const normal = geom.attributes.normal;
  const vCount = pos.count;
  const colors = new Float32Array(vCount * 3);

  for (let i = 0; i < vCount; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const ny = normal ? normal.getY(i) : 0.5;

    // Ground contact / embedded underside AO (~0.42x damp dark soil tone)
    const heightAo = clamp((py + 0.045) / 0.085, 0, 1);
    const normalAo = clamp((ny + 0.45) / 1.10, 0, 1);
    const aoFactor = lerp(0.42, 1.0, heightAo * 0.52 + normalAo * 0.48);

    // Base damp dark bark tint modulated by contact AO
    let cr = 0.86 * aoFactor;
    let cg = 0.82 * aoFactor;
    let cb = 0.78 * aoFactor;

    // Deepen embedded soil grime right where root dives below y = 0.008
    if (py < 0.008) {
      const bury = clamp((0.008 - py) / 0.06, 0, 1);
      cr = lerp(cr, 0.42, bury * 0.55);
      cg = lerp(cg, 0.39, bury * 0.55);
      cb = lerp(cb, 0.36, bury * 0.55);
    }

    // Tire-scuffed pale tan/amber stripped-wood tone on topmost exposed ridges (normal.y > 0.65)
    if (ny > 0.65 && py > 0.005) {
      const topMask = clamp((ny - 0.65) / 0.35, 0, 1);
      const exposedMask = clamp((py - 0.005) / 0.06, 0, 1);
      // Organic patchy scuff breakup so tire wear follows natural root crests
      const patch = 0.68 + 0.32 * Math.sin(px * 5.7 + pz * 4.3 + phaseA);
      const scuff = topMask * exposedMask * clamp(patch, 0.4, 1.0);
      cr = lerp(cr, 1.0, scuff * 0.90);
      cg = lerp(cg, 0.91, scuff * 0.85);
      cb = lerp(cb, 0.74, scuff * 0.78);
    }

    colors[i * 3] = clamp(cr, 0, 1);
    colors[i * 3 + 1] = clamp(cg, 0, 1);
    colors[i * 3 + 2] = clamp(cb, 0, 1);
  }

  if (THREE.BufferAttribute) {
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }

  trackedGeometries.add(geom);
  return geom;
}

function buildGraniteBlockGeometry(THREE, w, h, d, segX, segY, segZ, seed, trackedGeometries) {
  const geom = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = (y + h * 0.5) / h; // 0 bottom .. 1 top
    const strataShift = Math.sin(ny * Math.PI * 4.5 + seed * 0.17) * 0.055;
    const jitterX = (hash2(Math.round(x * 13), Math.round(y * 17), seed + 19) - 0.5) * 0.09;
    const jitterZ = (hash2(Math.round(z * 13), Math.round(y * 19), seed + 41) - 0.5) * 0.09;

    // Slight bevel/taper near top face edges for crisp rock-step silhouette
    if (ny > 0.78) {
      x *= 0.96;
      z *= 0.95;
      y += (hash2(Math.round(x * 11), Math.round(z * 11), seed + 73) - 0.5) * 0.032;
    }

    // Keep front drop face (+Z) steeper so A-Line drop reads sharply
    const frontFactor = z > d * 0.2 ? 0.55 : 1.0;
    pos.setXYZ(
      i,
      x + (jitterX + strataShift) * frontFactor,
      y,
      z + (jitterZ + strataShift * 0.65) * frontFactor
    );
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  trackedGeometries.add(geom);
  return geom;
}

export function createWetRootsAssetPack(THREE, seed = 3601) {
  const rng = createRng(seed);
  const trackedGeometries = new Set();
  const trackedMaterials = new Set();
  const trackedTextures = new Set();

  // Procedural 512x512 PBR textures
  const barkTex = buildWetBarkTextures(THREE, seed, trackedTextures);
  const mudTex = buildWetMudMossTextures(THREE, seed + 17, trackedTextures);
  const graniteTex = buildGraniteTextures(THREE, seed + 31, trackedTextures);
  const markerTex = buildMarkerStripeTexture(THREE, trackedTextures);

  // Materials
  const wetBarkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: barkTex.map,
    bumpMap: barkTex.bumpMap,
    bumpScale: 0.058,
    roughnessMap: barkTex.roughnessMap,
    vertexColors: true,
    metalness: 0.05,
    roughness: 1.0,
    envMapIntensity: 1.38,
  });
  trackedMaterials.add(wetBarkMat);

  const wetMudPadMat = new THREE.MeshStandardMaterial({
    color: 0x3b3127,
    map: mudTex.map,
    roughnessMap: mudTex.roughnessMap,
    metalness: 0.02,
    roughness: 1.0,
    envMapIntensity: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  trackedMaterials.add(wetMudPadMat);

  const graniteMat = new THREE.MeshStandardMaterial({
    color: 0xd9dde2,
    map: graniteTex.map,
    bumpMap: graniteTex.bumpMap,
    bumpScale: 0.06,
    roughnessMap: graniteTex.roughnessMap,
    metalness: 0.04,
    roughness: 1.0,
    envMapIntensity: 1.0,
  });
  trackedMaterials.add(graniteMat);

  const braceLogMat = new THREE.MeshStandardMaterial({
    color: 0xc2aa90,
    map: barkTex.map,
    bumpMap: barkTex.bumpMap,
    bumpScale: 0.035,
    metalness: 0.02,
    roughness: 0.64,
    envMapIntensity: 0.95,
  });
  trackedMaterials.add(braceLogMat);

  const pinkPaintMat = new THREE.MeshStandardMaterial({
    color: 0xff2f7d,
    emissive: 0xff1e6e,
    emissiveIntensity: 0.16,
    roughness: 0.42,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  trackedMaterials.add(pinkPaintMat);

  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xf5f7fa,
    emissive: 0xffffff,
    emissiveIntensity: 0.08,
    roughness: 0.38,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  trackedMaterials.add(whitePaintMat);

  const stakeWoodMat = new THREE.MeshStandardMaterial({
    color: 0x5c4634,
    roughness: 0.78,
    metalness: 0.02,
  });
  trackedMaterials.add(stakeWoodMat);

  const stakeReflectiveMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: markerTex,
    emissive: 0xff2f7d,
    emissiveIntensity: 0.14,
    roughness: 0.28,
    metalness: 0.08,
    envMapIntensity: 1.25,
  });
  trackedMaterials.add(stakeReflectiveMat);

  const stakeCollarMat = new THREE.MeshStandardMaterial({
    color: 0x26292e,
    roughness: 0.52,
    metalness: 0.35,
  });
  trackedMaterials.add(stakeCollarMat);

  // =========================================================================
  // 1. wetRootCrossing (~3.4 m X x ~2.8 m Z)
  // =========================================================================
  const wetRootCrossing = new THREE.Group();
  wetRootCrossing.name = 'wetRootCrossing';

  // Dark damp soil/moss cushion so the wet root crossing reads clearly from afar
  const padGeo = new THREE.PlaneGeometry(3.4, 2.8, 12, 10);
  padGeo.rotateX(-Math.PI / 2);
  const padPos = padGeo.attributes.position;
  for (let i = 0; i < padPos.count; i++) {
    const px = padPos.getX(i);
    const pz = padPos.getZ(i);
    const nx = px / 1.7;
    const nz = pz / 1.4;
    const distSq = nx * nx + nz * nz;
    // Gently domed center (~0.024 m), tapered down into soil around perimeter (-0.075 m)
    const dome = 0.024 * Math.exp(-distSq * 1.4);
    const rimDrop = distSq > 0.65 ? -0.075 * clamp((distSq - 0.65) / 0.85, 0, 1) : 0;
    const micro = (hash2(Math.round(px * 11), Math.round(pz * 13), seed + 503) - 0.5) * 0.012;
    padPos.setY(i, dome + rimDrop + micro);
  }
  padPos.needsUpdate = true;
  padGeo.computeVertexNormals();
  trackedGeometries.add(padGeo);

  const mudPad = new THREE.Mesh(padGeo, wetMudPadMat);
  mudPad.name = 'wetRootMudPad';
  mudPad.castShadow = false;
  mudPad.userData.noCastShadow = true;
  mudPad.receiveShadow = true;
  wetRootCrossing.add(mudPad);

  // 6 diagonal gnarled primary roots (protruding 0.04..0.11 m above y=0, ends buried to y=-0.15 m)
  const rootConfigs = [
    { z: -0.96, angle: -0.38, len: 3.15, r: 0.056, h: 0.078, wave: 0.19 },
    { z: -0.58, angle: 0.28, len: 3.25, r: 0.064, h: 0.095, wave: -0.22 },
    { z: -0.18, angle: -0.24, len: 3.32, r: 0.070, h: 0.106, wave: 0.17 },
    { z: 0.24, angle: 0.34, len: 3.20, r: 0.062, h: 0.088, wave: -0.20 },
    { z: 0.62, angle: -0.44, len: 3.05, r: 0.054, h: 0.072, wave: 0.23 },
    { z: 0.98, angle: 0.22, len: 2.95, r: 0.048, h: 0.058, wave: -0.16 },
  ];

  rootConfigs.forEach((cfg, idx) => {
    const half = cfg.len * 0.5;
    const cosA = Math.cos(cfg.angle);
    const sinA = Math.sin(cfg.angle);

    const localPts = [
      [-half, -0.15, cfg.wave * 0.35],
      [-half * 0.72, cfg.h * 0.42, -cfg.wave * 0.42],
      [-half * 0.46, cfg.h * 0.78, -cfg.wave * 0.88],
      [-half * 0.14, cfg.h * 1.04, cfg.wave * 0.92],
      [half * 0.22, cfg.h * 0.92, -cfg.wave * 0.68],
      [half * 0.50, cfg.h * 0.72, cfg.wave * 0.62],
      [half * 0.76, cfg.h * 0.38, -cfg.wave * 0.28],
      [half, -0.15, -cfg.wave * 0.25],
    ];

    const pts = localPts.map(([lx, ly, lz]) => {
      const wx = lx * cosA - lz * sinA;
      const wz = cfg.z + lx * sinA + lz * cosA;
      return new THREE.Vector3(wx, ly, wz);
    });

    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = buildGnarledRootGeometry(THREE, curve, cfg.r, 22, 9, rng, trackedGeometries);
    const mesh = new THREE.Mesh(geo, wetBarkMat);
    mesh.name = `wetRootPrimary_${idx}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    wetRootCrossing.add(mesh);
  });

  // 2 secondary root offshoots + 4 finer gnarled tendrils weaving into the dirt (castShadow = false)
  const twigConfigs = [
    {
      name: 'wetRootOffshoot_0',
      r: 0.030,
      tub: 14,
      rad: 7,
      pts: [
        new THREE.Vector3(-0.42, 0.06, -0.18),
        new THREE.Vector3(-0.18, 0.068, -0.28),
        new THREE.Vector3(0.08, 0.052, -0.39),
        new THREE.Vector3(0.36, 0.042, -0.46),
        new THREE.Vector3(0.62, -0.14, -0.52),
      ],
    },
    {
      name: 'wetRootOffshoot_1',
      r: 0.028,
      tub: 14,
      rad: 7,
      pts: [
        new THREE.Vector3(0.18, 0.062, 0.26),
        new THREE.Vector3(0.42, 0.064, 0.34),
        new THREE.Vector3(0.68, 0.048, 0.48),
        new THREE.Vector3(0.92, 0.034, 0.58),
        new THREE.Vector3(1.16, -0.14, 0.68),
      ],
    },
    {
      name: 'wetRootTendril_0',
      r: 0.022,
      tub: 12,
      rad: 6,
      pts: [
        new THREE.Vector3(-0.92, 0.054, -0.78),
        new THREE.Vector3(-0.68, 0.048, -0.62),
        new THREE.Vector3(-0.46, 0.052, -0.44),
        new THREE.Vector3(-0.22, -0.13, -0.38),
      ],
    },
    {
      name: 'wetRootTendril_1',
      r: 0.020,
      tub: 12,
      rad: 6,
      pts: [
        new THREE.Vector3(0.02, 0.066, -0.22),
        new THREE.Vector3(0.24, 0.044, -0.02),
        new THREE.Vector3(0.44, 0.048, 0.14),
        new THREE.Vector3(0.64, -0.13, 0.22),
      ],
    },
    {
      name: 'wetRootTendril_2',
      r: 0.021,
      tub: 12,
      rad: 6,
      pts: [
        new THREE.Vector3(-0.76, 0.048, 0.42),
        new THREE.Vector3(-0.52, 0.056, 0.66),
        new THREE.Vector3(-0.24, 0.036, 0.84),
        new THREE.Vector3(0.04, -0.13, 0.96),
      ],
    },
    {
      name: 'wetRootTendril_3',
      r: 0.019,
      tub: 10,
      rad: 6,
      pts: [
        new THREE.Vector3(0.56, 0.046, -0.58),
        new THREE.Vector3(0.82, 0.042, -0.72),
        new THREE.Vector3(1.06, 0.028, -0.82),
        new THREE.Vector3(1.26, -0.13, -0.88),
      ],
    },
  ];

  twigConfigs.forEach((cfg) => {
    const curve = new THREE.CatmullRomCurve3(cfg.pts);
    const geo = buildGnarledRootGeometry(THREE, curve, cfg.r, cfg.tub, cfg.rad, rng, trackedGeometries);
    const mesh = new THREE.Mesh(geo, wetBarkMat);
    mesh.name = cfg.name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    wetRootCrossing.add(mesh);
  });

  // =========================================================================
  // 2. aLineRockStep (~2.2 m X x ~2.0 m Z x 0.42 m H, skirt down to y = -0.25 m)
  // =========================================================================
  const aLineRockStep = new THREE.Group();
  aLineRockStep.name = 'aLineRockStep';

  // Total height from y = -0.25 to y = 0.42 is 0.67 m; center y = 0.085 m
  const mainSlabGeo = buildGraniteBlockGeometry(THREE, 2.05, 0.67, 1.72, 6, 4, 5, seed + 601, trackedGeometries);
  const mainSlab = new THREE.Mesh(mainSlabGeo, graniteMat);
  mainSlab.name = 'aLineRockMainSlab';
  mainSlab.position.set(0, 0.085, -0.10);
  mainSlab.castShadow = true;
  mainSlab.receiveShadow = true;
  aLineRockStep.add(mainSlab);

  // Upper approach stone lip shelf
  const lipGeo = buildGraniteBlockGeometry(THREE, 1.88, 0.24, 0.56, 5, 2, 3, seed + 617, trackedGeometries);
  const lipMesh = new THREE.Mesh(lipGeo, graniteMat);
  lipMesh.name = 'aLineRockLipShelf';
  lipMesh.position.set(0, 0.30, 0.62);
  lipMesh.castShadow = true;
  lipMesh.receiveShadow = true;
  aLineRockStep.add(lipMesh);

  // Two side buttress rocks anchoring the step down to y = -0.25 m
  const leftRockGeo = buildGraniteBlockGeometry(THREE, 0.48, 0.60, 1.18, 3, 3, 3, seed + 641, trackedGeometries);
  const leftRock = new THREE.Mesh(leftRockGeo, graniteMat);
  leftRock.name = 'aLineRockButtressL';
  leftRock.position.set(-0.88, 0.05, 0.20);
  leftRock.rotation.y = 0.14;
  leftRock.castShadow = true;
  leftRock.receiveShadow = true;
  aLineRockStep.add(leftRock);

  const rightRockGeo = buildGraniteBlockGeometry(THREE, 0.46, 0.58, 1.14, 3, 3, 3, seed + 659, trackedGeometries);
  const rightRock = new THREE.Mesh(rightRockGeo, graniteMat);
  rightRock.name = 'aLineRockButtressR';
  rightRock.position.set(0.87, 0.04, 0.24);
  rightRock.rotation.y = -0.12;
  rightRock.castShadow = true;
  rightRock.receiveShadow = true;
  aLineRockStep.add(rightRock);

  // Driven wooden brace logs pinned against the front drop face (+Z)
  const braceLogGeo = new THREE.CylinderGeometry(0.068, 0.078, 0.72, 8);
  trackedGeometries.add(braceLogGeo);
  const bracePositions = [-0.62, -0.20, 0.22, 0.64];
  bracePositions.forEach((bx, idx) => {
    const log = new THREE.Mesh(braceLogGeo, braceLogMat);
    log.name = `aLineBraceLog_${idx}`;
    log.position.set(bx, 0.06, 0.89 + (idx % 2) * 0.02);
    log.rotation.x = 0.08;
    log.rotation.z = (idx % 2 === 0 ? 1 : -1) * 0.04;
    log.castShadow = false;
    log.receiveShadow = true;
    aLineRockStep.add(log);
  });

  // Horizontal retaining timber beam tucked under the front drop lip
  const beamGeo = new THREE.CylinderGeometry(0.062, 0.066, 1.94, 8);
  beamGeo.rotateZ(Math.PI / 2);
  trackedGeometries.add(beamGeo);
  const beam = new THREE.Mesh(beamGeo, braceLogMat);
  beam.name = 'aLineRetainingBeam';
  beam.position.set(0, 0.21, 0.88);
  beam.castShadow = false;
  beam.receiveShadow = true;
  aLineRockStep.add(beam);

  // High-contrast pink & white spray-painted edge markers on the A-Line drop lip
  const pinkStripeGeo = new THREE.BoxGeometry(0.34, 0.016, 0.14);
  trackedGeometries.add(pinkStripeGeo);
  const whiteStripeGeo = new THREE.BoxGeometry(0.28, 0.016, 0.12);
  trackedGeometries.add(whiteStripeGeo);

  const markerSlots = [
    { x: -0.66, mat: pinkPaintMat, geo: pinkStripeGeo },
    { x: -0.32, mat: whitePaintMat, geo: whiteStripeGeo },
    { x: 0.0, mat: pinkPaintMat, geo: pinkStripeGeo },
    { x: 0.32, mat: whitePaintMat, geo: whiteStripeGeo },
    { x: 0.66, mat: pinkPaintMat, geo: pinkStripeGeo },
  ];
  markerSlots.forEach((slot, idx) => {
    const m = new THREE.Mesh(slot.geo, slot.mat);
    m.name = `aLineEdgeMarker_${idx}`;
    m.position.set(slot.x, 0.422, 0.77);
    m.castShadow = false;
    m.userData.noCastShadow = true;
    m.receiveShadow = false;
    aLineRockStep.add(m);
  });

  // Front vertical edge paint dashes for readability on steep approach
  const frontDashGeo = new THREE.BoxGeometry(0.26, 0.075, 0.02);
  trackedGeometries.add(frontDashGeo);
  [-0.50, 0.0, 0.50].forEach((fx, idx) => {
    const dash = new THREE.Mesh(frontDashGeo, idx === 1 ? whitePaintMat : pinkPaintMat);
    dash.name = `aLineFrontDash_${idx}`;
    dash.position.set(fx, 0.35, 0.90);
    dash.castShadow = false;
    dash.userData.noCastShadow = true;
    dash.receiveShadow = false;
    aLineRockStep.add(dash);
  });

  // =========================================================================
  // 3. offCamberWarningStake (~0.75 m high)
  // =========================================================================
  const offCamberWarningStake = new THREE.Group();
  offCamberWarningStake.name = 'offCamberWarningStake';

  // Stake shaft: buried down to y = -0.12 m, top at y = 0.75 m (length 0.87 m)
  const shaftGeo = new THREE.CylinderGeometry(0.028, 0.036, 0.87, 8);
  trackedGeometries.add(shaftGeo);
  const shaft = new THREE.Mesh(shaftGeo, stakeWoodMat);
  shaft.name = 'offCamberStakeShaft';
  shaft.position.set(0, 0.315, 0);
  shaft.castShadow = false;
  shaft.receiveShadow = true;
  offCamberWarningStake.add(shaft);

  // Tapered reflective pink-white diagonal stripe sleeve on upper section
  const sleeveGeo = new THREE.CylinderGeometry(0.0315, 0.0335, 0.34, 10);
  trackedGeometries.add(sleeveGeo);
  const sleeve = new THREE.Mesh(sleeveGeo, stakeReflectiveMat);
  sleeve.name = 'offCamberStakeReflectiveSleeve';
  sleeve.position.set(0, 0.535, 0);
  sleeve.castShadow = false;
  sleeve.userData.noCastShadow = true;
  sleeve.receiveShadow = false;
  offCamberWarningStake.add(sleeve);

  // Lower mounting collar
  const collarGeo = new THREE.CylinderGeometry(0.038, 0.040, 0.035, 8);
  trackedGeometries.add(collarGeo);
  const collar = new THREE.Mesh(collarGeo, stakeCollarMat);
  collar.name = 'offCamberStakeCollar';
  collar.position.set(0, 0.355, 0);
  collar.castShadow = false;
  collar.userData.noCastShadow = true;
  collar.receiveShadow = false;
  offCamberWarningStake.add(collar);

  // Chamfered safety cap
  const capGeo = new THREE.CylinderGeometry(0.022, 0.034, 0.045, 8);
  trackedGeometries.add(capGeo);
  const cap = new THREE.Mesh(capGeo, pinkPaintMat);
  cap.name = 'offCamberStakeCap';
  cap.position.set(0, 0.728, 0);
  cap.castShadow = false;
  cap.userData.noCastShadow = true;
  cap.receiveShadow = false;
  offCamberWarningStake.add(cap);

  // Small directional reflector plate angled slightly up the trail
  const plateGeo = new THREE.BoxGeometry(0.095, 0.24, 0.012);
  trackedGeometries.add(plateGeo);
  const plate = new THREE.Mesh(plateGeo, stakeReflectiveMat);
  plate.name = 'offCamberStakeFlagPlate';
  plate.position.set(0, 0.56, 0.034);
  plate.castShadow = false;
  plate.userData.noCastShadow = true;
  plate.receiveShadow = false;
  offCamberWarningStake.add(plate);

  // Merge static same-material sub-meshes within each prefab for zero-visual-loss draw-call savings
  for (const prefab of [wetRootCrossing, aLineRockStep, offCamberWarningStake]) {
    mergeStaticMeshesInGroup(prefab, { recursive: true });
    prefab.traverse((obj) => {
      if (obj.isMesh && obj.geometry) trackedGeometries.add(obj.geometry);
    });
  }

  // Clean Set-based disposal
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const geo of trackedGeometries) {
      geo?.dispose?.();
    }
    trackedGeometries.clear();
    for (const mat of trackedMaterials) {
      mat?.dispose?.();
    }
    trackedMaterials.clear();
    for (const tex of trackedTextures) {
      tex?.dispose?.();
    }
    trackedTextures.clear();
  }

  return {
    wetRootCrossing,
    aLineRockStep,
    offCamberWarningStake,
    dispose,
  };
}
