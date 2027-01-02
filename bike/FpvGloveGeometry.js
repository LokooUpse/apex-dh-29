/**
 * FpvGloveGeometry.js — Standalone First-Person DH MTB Rider Glove Module
 *
 * Anatomically proportioned, muscular, chunky DH MTB glove sized for an 800mm
 * DH handlebar lock-on grip (grip radius = 0.017m).
 *
 * Local Coordinate System (meters):
 *   - Origin (0, 0, 0): Handlebar lock-on grip center
 *   - +Y: Up
 *   - +Z: Forward (toward front wheel / hydraulic brake lever blade)
 *   - -Z: Rearward (toward rider wrist / forearm)
 *   - +X: Rider left  (side === 'left'  => s = +1, outboard = +X, inboard = -X)
 *   - -X: Rider right (side === 'right' => s = -1, outboard = -X, inboard = +X)
 *
 * Key Dimensions (real-world meters):
 *   - Grip radius: 0.017m
 *   - Knuckle width across 4 MCPs: 0.096m (rx = 0.048m)
 *   - Palm/backhand thickness: 0.044m..0.052m wrapping over & around the grip
 *   - Wrist joint center (wristSocket): (0, 0.006, -0.080)
 *   - Short snug neoprene cuff: z = -0.068m (rx=0.036, ry=0.026) to -0.104m (rx=0.0372, ry=0.0272)
 *
 * Exported API:
 *   createSharedFpvGloveAssets(THREE)
 *     => { textures, materials, dispose() }
 *   createFpvGlove(THREE, side = 'left', sharedAssets = null)
 *     => {
 *          group,
 *          indexFingerPivot,
 *          indexMiddlePivot,
 *          indexDistalPivot,
 *          gripFingersPivot,
 *          middleFingerPivot: gripFingersPivot,
 *          ringFingerPivot: null,
 *          pinkyFingerPivot: null,
 *          thumbPivot,
 *          wristSocket,
 *          materials,
 *          dispose()
 *        }
 *
 * Zero external assets or CDNs — 100% procedural Three.js geometry and
 * 512x512 offscreen <canvas> PBR textures (Albedo, Sobel Normal, Roughness)
 * guarded for headless Node execution.
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

// ---------------------------------------------------------------------------
// Constants (meters)
// ---------------------------------------------------------------------------

const GRIP_RADIUS = 0.017;
const GLOVE_PALM_THICKNESS = 0.0052;
const GRIP_CLEAR_R = GRIP_RADIUS + GLOVE_PALM_THICKNESS; // ~0.0222m
const KNUCKLE_WIDTH = 0.096; // 4-knuckle span (rx = 0.048m)

// ---------------------------------------------------------------------------
// Deterministic Hash & Canvas Helpers (Headless-Node Safe)
// ---------------------------------------------------------------------------

function hash2D(x, y, seed = 1337) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function makeCanvas(width, height) {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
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
  }
  if (typeof anisotropy === 'number') {
    tex.anisotropy = anisotropy;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Convert a Float32Array grayscale heightfield (0..1) into a 512x512 tangent-space
 * normal map canvas using a wrapped 3x3 Sobel kernel.
 */
function buildSobelNormalCanvas(heightField, W, H, strength = 2.6) {
  const canvas = makeCanvas(W, H);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const data = img.data;

  const sample = (x, y) => {
    const wx = ((x % W) + W) % W;
    const wy = ((y % H) + H) % H;
    return heightField[wy * W + wx];
  };

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const tl = sample(x - 1, y - 1);
      const t  = sample(x,     y - 1);
      const tr = sample(x + 1, y - 1);
      const l  = sample(x - 1, y);
      const r  = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b  = sample(x,     y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * W + x) * 4;
      data[idx]     = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// High-Res 512x512 Procedural PBR Texture Generators (Preserved)
// ---------------------------------------------------------------------------

/**
 * Woven stretch-mesh backhand texture set (512x512):
 * - Albedo: dark fabric #242933, diamond micro-weave, subtle panel shading
 * - Sobel normal map from heightfield (knit cells, diagonal rib, stitched seams)
 * - Roughness map: woven mesh ~0.78, seams ~0.85, TPR micro-accent ~0.42
 */
function createBackhandMeshTextures(THREE) {
  const W = 512;
  const H = 512;
  const cMap = makeCanvas(W, H);
  const cRough = makeCanvas(W, H);
  if (!cMap || !cRough) {
    return { map: null, normalMap: null, bumpMap: null, roughnessMap: null };
  }

  const ctx = cMap.getContext('2d');
  const rtx = cRough.getContext('2d');
  const heightField = new Float32Array(W * H);

  const imgMap = ctx.createImageData(W, H);
  const imgRough = rtx.createImageData(W, H);
  const mData = imgMap.data;
  const rData = imgRough.data;

  // v53.2: Lift to #2e3542 so mesh pores & stitching read clearly in shadow
  const baseR = 46;
  const baseG = 53;
  const baseB = 66;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const cell = 8;
      const row = Math.floor(y / cell);
      const u = (x + (row & 1) * (cell * 0.5)) % cell;
      const v = y % cell;
      const du = (u / cell) - 0.5;
      const dv = (v / cell) - 0.5;
      const dist = Math.sqrt(du * du + dv * dv);

      const warp = Math.sin((x / cell) * Math.PI * 2.0) * 0.5 + 0.5;
      const weft = Math.sin((y / cell) * Math.PI * 2.0) * 0.5 + 0.5;
      const pore = dist < 0.24 ? (1.0 - dist / 0.24) : 0.0;
      const noise = (hash2D(x, y, 42) - 0.5) * 0.06;

      const diag = Math.abs(((x + y) % 32) - 16) < 1.5 ? 0.14 : 0.0;

      const h = Math.max(0, Math.min(1, 0.52 + warp * 0.14 + weft * 0.12 + diag - pore * 0.38 + noise));
      heightField[y * W + x] = h;

      const shade = 0.78 + h * 0.34 - pore * 0.24 + diag * 0.18;
      const idx = (y * W + x) * 4;
      mData[idx]     = Math.max(0, Math.min(255, Math.round(baseR * shade)));
      mData[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG * shade)));
      mData[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB * shade)));
      mData[idx + 3] = 255;

      const roughVal = Math.max(0, Math.min(1, 0.78 + pore * 0.10 - diag * 0.14 + noise * 0.25));
      const rByte = Math.round(roughVal * 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgMap, 0, 0);
  rtx.putImageData(imgRough, 0, 0);

  const drawStitchLine = (x1, y1, x2, y2) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(18, 22, 28, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(102, 114, 134, 0.62)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();

    rtx.save();
    rtx.strokeStyle = '#d9d9d9';
    rtx.lineWidth = 2;
    rtx.setLineDash([7, 5]);
    rtx.beginPath();
    rtx.moveTo(x1, y1);
    rtx.lineTo(x2, y2);
    rtx.stroke();
    rtx.restore();
  };

  drawStitchLine(0, 128, W, 128);
  drawStitchLine(0, 384, W, 384);
  drawStitchLine(160, 0, 160, H);
  drawStitchLine(352, 0, 352, H);

  for (const sy of [128, 384]) {
    for (let x = 0; x < W; x++) {
      const dash = (x % 12) < 7 ? 0.25 : -0.18;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = (sy + dy + H) % H;
        heightField[yy * W + x] = Math.max(0, Math.min(1, heightField[yy * W + x] + (dy === 0 ? dash : -0.12)));
      }
    }
  }

  ctx.fillStyle = 'rgba(255, 77, 141, 0.16)';
  ctx.fillRect(0, 250, W, 4);
  rtx.fillStyle = '#6b6b6b';
  rtx.fillRect(0, 250, W, 4);

  const cNormal = buildSobelNormalCanvas(heightField, W, H, 2.8);

  const cBump = makeCanvas(W, H);
  if (cBump) {
    const btx = cBump.getContext('2d');
    const bImg = btx.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const v = Math.round(heightField[i] * 255);
      bImg.data[i * 4] = v;
      bImg.data[i * 4 + 1] = v;
      bImg.data[i * 4 + 2] = v;
      bImg.data[i * 4 + 3] = 255;
    }
    btx.putImageData(bImg, 0, 0);
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 2, repeatY: 2 }),
    bumpMap: configureTexture(THREE, cBump, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 2, repeatY: 2 }),
  };
}

/**
 * Perforated Clarino suede palm texture set (512x512):
 * - Albedo: charcoal-slate suede (#2d313a) with micro-perforation holes & double stitching
 * - Sobel normal map: fine suede nap + recessed perforation dimples + raised stitch thread
 * - Roughness map: matte suede ~0.86
 */
function createSuedePalmTextures(THREE) {
  const W = 512;
  const H = 512;
  const cMap = makeCanvas(W, H);
  const cRough = makeCanvas(W, H);
  if (!cMap || !cRough) {
    return { map: null, normalMap: null, bumpMap: null, roughnessMap: null };
  }

  const ctx = cMap.getContext('2d');
  const rtx = cRough.getContext('2d');
  const heightField = new Float32Array(W * H);

  const imgMap = ctx.createImageData(W, H);
  const imgRough = rtx.createImageData(W, H);
  const mData = imgMap.data;
  const rData = imgRough.data;

  const baseR = 56;
  const baseG = 62;
  const baseB = 74;
  const perfPitch = 16;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const n1 = hash2D(x, y, 101) - 0.5;
      const n2 = hash2D(Math.floor(x / 2), Math.floor(y / 2), 202) - 0.5;
      const nap = Math.sin(x * 0.045 + y * 0.028) * 0.05;

      const row = Math.floor(y / perfPitch);
      const cx = (row & 1) ? perfPitch * 0.5 : 0;
      const px = ((x + cx) % perfPitch) - perfPitch * 0.5;
      const py = (y % perfPitch) - perfPitch * 0.5;
      const pd = Math.sqrt(px * px + py * py);
      const inHole = pd < 2.2;
      const rim = !inHole && pd < 3.4;

      let h = 0.58 + n1 * 0.14 + n2 * 0.08 + nap;
      if (inHole) h = 0.08;
      else if (rim) h += 0.08;
      h = Math.max(0, Math.min(1, h));
      heightField[y * W + x] = h;

      const idx = (y * W + x) * 4;
      const shade = inHole ? 0.32 : (0.86 + n1 * 0.16 + n2 * 0.08 + nap * 0.6);
      mData[idx]     = Math.max(0, Math.min(255, Math.round(baseR * shade)));
      mData[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG * shade)));
      mData[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB * shade)));
      mData[idx + 3] = 255;

      const roughVal = inHole ? 0.94 : Math.max(0.76, Math.min(0.95, 0.86 + n1 * 0.08));
      const rByte = Math.round(roughVal * 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  ctx.putImageData(imgMap, 0, 0);
  rtx.putImageData(imgRough, 0, 0);

  const drawStitchCurve = (yOffset) => {
    ctx.save();
    ctx.strokeStyle = 'rgba(20, 22, 26, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, yOffset);
    ctx.bezierCurveTo(W * 0.33, yOffset - 22, W * 0.66, yOffset + 22, W, yOffset);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(130, 138, 152, 0.7)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(0, yOffset - 3);
    ctx.bezierCurveTo(W * 0.33, yOffset - 25, W * 0.66, yOffset + 19, W, yOffset - 3);
    ctx.stroke();
    ctx.restore();
  };
  drawStitchCurve(150);
  drawStitchCurve(360);

  const cNormal = buildSobelNormalCanvas(heightField, W, H, 3.0);

  const cBump = makeCanvas(W, H);
  if (cBump) {
    const btx = cBump.getContext('2d');
    const bImg = btx.createImageData(W, H);
    for (let i = 0; i < W * H; i++) {
      const v = Math.round(heightField[i] * 255);
      bImg.data[i * 4] = v;
      bImg.data[i * 4 + 1] = v;
      bImg.data[i * 4 + 2] = v;
      bImg.data[i * 4 + 3] = 255;
    }
    btx.putImageData(bImg, 0, 0);
  }

  return {
    map: configureTexture(THREE, cMap, { srgb: true, repeatX: 2, repeatY: 2 }),
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 2, repeatY: 2 }),
    bumpMap: configureTexture(THREE, cBump, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 2, repeatY: 2 }),
  };
}

/**
 * Molded TPR rubber micro-texture (512x512): semi-gloss 0.42 with fine molded stipple.
 */
function createTprArmorTextures(THREE) {
  const W = 512;
  const H = 512;
  const heightField = new Float32Array(W * H);
  const cRough = makeCanvas(W, H);
  if (!cRough) return { normalMap: null, roughnessMap: null };

  const rtx = cRough.getContext('2d');
  const rImg = rtx.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const stipple = hash2D(x, y, 777) * 0.22 + hash2D(x >> 1, y >> 1, 888) * 0.16;
      const ridge = Math.sin(x * 0.35) * 0.08 + 0.5;
      heightField[y * W + x] = Math.max(0, Math.min(1, ridge + stipple - 0.18));

      const rough = Math.max(0.32, Math.min(0.55, 0.42 + (stipple - 0.18) * 0.35));
      const b = Math.round(rough * 255);
      const idx = (y * W + x) * 4;
      rImg.data[idx] = b;
      rImg.data[idx + 1] = b;
      rImg.data[idx + 2] = b;
      rImg.data[idx + 3] = 255;
    }
  }
  rtx.putImageData(rImg, 0, 0);

  const cNormal = buildSobelNormalCanvas(heightField, W, H, 1.8);
  return {
    normalMap: configureTexture(THREE, cNormal, { srgb: false, repeatX: 2, repeatY: 2 }),
    roughnessMap: configureTexture(THREE, cRough, { srgb: false, repeatX: 2, repeatY: 2 }),
  };
}

function getOrCreateGloveTextures(THREE, sharedAssets) {
  if (sharedAssets && sharedAssets.fpvGloveTextures) {
    return { textures: sharedAssets.fpvGloveTextures, ownsTextures: false };
  }
  const textures = {
    backhand: createBackhandMeshTextures(THREE),
    suede: createSuedePalmTextures(THREE),
    tpr: createTprArmorTextures(THREE),
  };
  if (sharedAssets) {
    sharedAssets.fpvGloveTextures = textures;
    return { textures, ownsTextures: false };
  }
  return { textures, ownsTextures: true };
}

// ---------------------------------------------------------------------------
// Sunset Fresnel Rim-Light Shader Hook (Preserved)
// ---------------------------------------------------------------------------

function applySunsetRimLight(mat, cacheKey, { intensity = 0.28, power = 2.75, colorVec = 'vec3(1.0, 0.72, 0.48)' } = {}) {
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
      {
        vec3 _gRimN = normalize(normal);
        vec3 _gRimV = normalize(vViewPosition);
        float _gRimFresnel = pow(1.0 - clamp(dot(_gRimN, _gRimV), 0.0, 1.0), ${power.toFixed(2)});
        float _gRimUpBias = smoothstep(-0.25, 0.80, _gRimN.y);
        float _gRimSkyFill = smoothstep(-0.45, 0.65, _gRimN.y) * 0.045;
        gl_FragColor.rgb += ${colorVec} * (_gRimFresnel * (0.28 + 0.72 * _gRimUpBias)) * ${intensity.toFixed(3)};
        gl_FragColor.rgb += vec3(0.18, 0.22, 0.30) * _gRimSkyFill;
      }`
    );
  };
  mat.customProgramCacheKey = () => cacheKey;
  return mat;
}

// ---------------------------------------------------------------------------
// Procedural Anatomy Geometry Builders
// ---------------------------------------------------------------------------

/**
 * Create a smooth lofted shell along a sequence of cross-section rings.
 * Each section: { x, y, z, rx, ry, rotX, flatBottom, squircle, dorsalArch }
 */
function buildLoftedShell(THREE, sections, radialSegs = 18, capEnds = true) {
  const numS = sections.length;
  const ringVerts = radialSegs + 1;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < numS; i++) {
    const sec = sections[i];
    const v = i / Math.max(1, numS - 1);
    const rx = sec.rx;
    const ry = sec.ry;
    const rotX = sec.rotX || 0;
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const flatB = sec.flatBottom || 0;
    const squircle = sec.squircle || 0;
    const dorsalArch = sec.dorsalArch || 0;

    for (let j = 0; j < ringVerts; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      let lx = Math.cos(theta);
      let ly = Math.sin(theta);

      if (squircle > 0) {
        const exp = 1.0 - squircle * 0.48;
        lx = Math.sign(lx) * Math.pow(Math.abs(lx), exp);
        ly = Math.sign(ly) * Math.pow(Math.abs(ly), exp);
      }

      if (flatB > 0 && ly < 0) {
        ly *= (1.0 - flatB);
      }

      // Gentle convex dome across the metacarpal arch so backhand feels full & muscular
      const archLift = dorsalArch !== 0 ? dorsalArch * (1.0 - lx * lx) * (ly >= 0 ? 1.0 : 0.45) : 0;

      const px = lx * rx;
      const py = ly * ry + archLift;
      const wy = py * cosX;
      const wz = py * sinX;

      positions.push(sec.x + px, sec.y + wy, sec.z + wz);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < numS - 1; i++) {
    const rowA = i * ringVerts;
    const rowB = (i + 1) * ringVerts;
    for (let j = 0; j < radialSegs; j++) {
      const a = rowA + j;
      const b = rowB + j;
      const c = rowB + j + 1;
      const d = rowA + j + 1;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  if (capEnds && numS >= 2) {
    const s0 = sections[0];
    const startCenterIdx = positions.length / 3;
    positions.push(s0.x, s0.y, s0.z);
    uvs.push(0.5, 0.0);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(startCenterIdx, j, j + 1);
    }

    const sLast = sections[numS - 1];
    const endCenterIdx = positions.length / 3;
    const lastRow = (numS - 1) * ringVerts;
    positions.push(sLast.x, sLast.y, sLast.z);
    uvs.push(0.5, 1.0);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(endCenterIdx, lastRow + j + 1, lastRow + j);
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
 * Create a curved strap / band geometry hugging an elliptical wrist cuff surface.
 * Angles theta0..theta1 sweep around the cuff cross-section (0 = +X, PI/2 = +Y dorsal, PI = -X).
 */
function buildContouredBandGeo(THREE, {
  zCenter,
  zWidth,
  rxInner,
  ryInner,
  thickness,
  yCenter = 0.006,
  thetaStart = 0.22,
  thetaEnd = Math.PI - 0.22,
  arcSegs = 16,
  squircle = 0.14,
}) {
  const rxOut = rxInner + thickness;
  const ryOut = ryInner + thickness;
  const z0 = zCenter - zWidth * 0.5;
  const z1 = zCenter + zWidth * 0.5;

  const evalPt = (theta, rx, ry) => {
    let lx = Math.cos(theta);
    let ly = Math.sin(theta);
    if (squircle > 0) {
      const exp = 1.0 - squircle * 0.48;
      lx = Math.sign(lx) * Math.pow(Math.abs(lx), exp);
      ly = Math.sign(ly) * Math.pow(Math.abs(ly), exp);
    }
    return [lx * rx, yCenter + ly * ry];
  };

  const positions = [];
  const uvs = [];
  const indices = [];

  // 4 rings around the cross-section loop for a closed smooth band:
  // 0: inner-rear, 1: inner-front, 2: outer-front, 3: outer-rear
  const stride = arcSegs + 1;
  for (let i = 0; i <= arcSegs; i++) {
    const t = i / arcSegs;
    const theta = thetaStart + (thetaEnd - thetaStart) * t;
    const [ix, iy] = evalPt(theta, rxInner, ryInner);
    const [ox, oy] = evalPt(theta, rxOut, ryOut);

    // Slight bevel taper near ends of the strap
    const endTaper = Math.sin(Math.min(1, t * 8) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - t) * 8) * Math.PI * 0.5);
    const thickFactor = 0.55 + 0.45 * endTaper;
    const bx = ix + (ox - ix) * thickFactor;
    const by = iy + (oy - iy) * thickFactor;

    // inner-rear
    positions.push(ix, iy, z0); uvs.push(t, 0.0);
    // inner-front
    positions.push(ix, iy, z1); uvs.push(t, 0.25);
    // outer-front
    positions.push(bx, by, z1); uvs.push(t, 0.75);
    // outer-rear
    positions.push(bx, by, z0); uvs.push(t, 1.0);
  }

  for (let i = 0; i < arcSegs; i++) {
    const a = i * 4;
    const b = (i + 1) * 4;
    // Wrap 4 faces around the band
    for (let f = 0; f < 4; f++) {
      const fNext = (f + 1) % 4;
      const v0 = a + f;
      const v1 = a + fNext;
      const v2 = b + fNext;
      const v3 = b + f;
      indices.push(v0, v3, v1);
      indices.push(v1, v3, v2);
    }
  }

  // End caps
  indices.push(0, 1, 2, 0, 2, 3);
  const last = (stride - 1) * 4;
  indices.push(last + 0, last + 2, last + 1, last + 0, last + 3, last + 2);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a single chunky, gloved phalanx segment oriented along +Z from z=0 to z=length.
 * Slightly overlaps at z = -radiusStart * 0.28 for seamless rounded knuckle bending.
 */
function createPhalanxGeo(THREE, length, radiusStart, radiusEnd, { flatPalm = 0.16, squircle = 0.18, radialSegs = 10 } = {}) {
  const sections = [
    { x: 0, y: 0, z: -radiusStart * 0.24, rx: radiusStart * 0.68, ry: radiusStart * 0.66, flatBottom: flatPalm, squircle },
    { x: 0, y: 0, z: 0,                   rx: radiusStart * 0.98, ry: radiusStart * 0.95, flatBottom: flatPalm, squircle },
    { x: 0, y: 0, z: length * 0.20,       rx: radiusStart * 1.03, ry: radiusStart * 0.99, flatBottom: flatPalm, squircle },
    { x: 0, y: 0, z: length * 0.56,       rx: (radiusStart + radiusEnd) * 0.50, ry: (radiusStart + radiusEnd) * 0.47, flatBottom: flatPalm, squircle },
    { x: 0, y: 0, z: length * 0.88,       rx: radiusEnd * 1.02,   ry: radiusEnd * 0.96,   flatBottom: flatPalm, squircle },
    { x: 0, y: 0, z: length * 1.05,       rx: radiusEnd * 0.72,   ry: radiusEnd * 0.68,   flatBottom: flatPalm, squircle },
  ];
  return buildLoftedShell(THREE, sections, radialSegs, true);
}

/**
 * Build a plump, rounded gloved fingertip cap oriented along +Z from z=0 to z=tipLen.
 */
function createFingertipGeo(THREE, tipLen, radius, radialSegs = 10) {
  const sections = [
    { x: 0, y: 0, z: -radius * 0.12, rx: radius * 0.98, ry: radius * 0.92, flatBottom: 0.20, squircle: 0.14 },
    { x: 0, y: 0, z: tipLen * 0.35,  rx: radius * 0.94, ry: radius * 0.86, flatBottom: 0.22, squircle: 0.12 },
    { x: 0, y: 0, z: tipLen * 0.72,  rx: radius * 0.72, ry: radius * 0.66, flatBottom: 0.16, squircle: 0.08 },
    { x: 0, y: 0, z: tipLen * 0.95,  rx: radius * 0.34, ry: radius * 0.30, flatBottom: 0.06, squircle: 0.04 },
    { x: 0, y: 0, z: tipLen,         rx: radius * 0.12, ry: radius * 0.10, flatBottom: 0.0,  squircle: 0.0 },
  ];
  return buildLoftedShell(THREE, sections, radialSegs, true);
}

// ---------------------------------------------------------------------------
// Shared 512x512 PBR Textures & Materials Factory
// ---------------------------------------------------------------------------

/**
 * Create the 512x512 procedural PBR textures and materials ONCE so Left & Right
 * gloves share identical textures and WebGL shader programs (halves VRAM).
 *
 * @param {object} THREE - Three.js module namespace
 * @returns {{ textures: object, materials: object, dispose: () => void }}
 */
export function createSharedFpvGloveAssets(THREE) {
  const textures = {
    backhand: createBackhandMeshTextures(THREE),
    suede: createSuedePalmTextures(THREE),
    tpr: createTprArmorTextures(THREE),
  };

  const backhandMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.backhand.map,
      normalMap: textures.backhand.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      bumpMap: textures.backhand.bumpMap,
      bumpScale: 0.0014,
      roughnessMap: textures.backhand.roughnessMap,
      roughness: 0.78,
      metalness: 0.06,
    }),
    'fpv-glove-backhand-rim-v2',
    { intensity: 0.30, power: 2.65 }
  );
  backhandMat.name = 'GloveBackhand';

  const suedePalmMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.suede.map,
      normalMap: textures.suede.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      bumpMap: textures.suede.bumpMap,
      bumpScale: 0.0018,
      roughnessMap: textures.suede.roughnessMap,
      roughness: 0.86,
      metalness: 0.03,
    }),
    'fpv-glove-suede-rim-v2',
    { intensity: 0.22, power: 2.85 }
  );
  suedePalmMat.name = 'GloveSuede';

  const tprArmorMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0x2e3542,
      normalMap: textures.tpr.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: textures.tpr.roughnessMap,
      roughness: 0.36,
      metalness: 0.24,
      envMapIntensity: 1.15,
    }),
    'fpv-glove-tpr-rim-v2',
    { intensity: 0.34, power: 2.40 }
  );
  tprArmorMat.name = 'GloveTpr';

  const neopreneMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0x292f3b,
      roughness: 0.86,
      metalness: 0.03,
      side: THREE.FrontSide,
      bumpMap: textures.backhand.bumpMap,
      bumpScale: 0.0008,
    }),
    'fpv-glove-neoprene-rim-v4',
    { intensity: 0.06, power: 3.40 }
  );
  neopreneMat.name = 'GloveNeoprene';

  const velcroMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0x252b36,
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.FrontSide,
    }),
    'fpv-glove-velcro-rim-v4',
    { intensity: 0.06, power: 3.40 }
  );
  velcroMat.name = 'GloveVelcro';

  const cuffHemMat = new THREE.MeshStandardMaterial({
    color: 0x262c37,
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.FrontSide,
  });
  cuffHemMat.name = 'GloveCuffHem';

  const cuffBackingMat = new THREE.MeshStandardMaterial({
    color: 0x212630,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  cuffBackingMat.name = 'GloveCuffBacking';

  const apexAccentMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0xff4d8d,
      emissive: 0x3b081b,
      emissiveIntensity: 0.35,
      roughness: 0.38,
      metalness: 0.14,
    }),
    'fpv-glove-accent-rim-v2',
    { intensity: 0.38, power: 2.2, colorVec: 'vec3(1.0, 0.62, 0.78)' }
  );
  apexAccentMat.name = 'GloveApexAccent';

  const siliconeGripMat = applySunsetRimLight(
    new THREE.MeshStandardMaterial({
      color: 0xff2b68,
      emissive: 0x450618,
      emissiveIntensity: 0.42,
      roughness: 0.34,
      metalness: 0.08,
    }),
    'fpv-glove-silicone-rim-v2',
    { intensity: 0.36, power: 2.3, colorVec: 'vec3(1.0, 0.58, 0.70)' }
  );
  siliconeGripMat.name = 'GloveSilicone';

  const stitchMat = new THREE.MeshStandardMaterial({
    color: 0x6f798d,
    roughness: 0.85,
    metalness: 0.04,
  });
  stitchMat.name = 'GloveStitch';

  const materials = {
    backhandMat,
    suedePalmMat,
    tprArmorMat,
    neopreneMat,
    velcroMat,
    cuffHemMat,
    cuffBackingMat,
    apexAccentMat,
    siliconeGripMat,
    stitchMat,
  };

  const dispose = () => {
    for (const mat of Object.values(materials)) {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
    for (const groupSet of Object.values(textures)) {
      if (!groupSet) continue;
      for (const tex of Object.values(groupSet)) {
        if (tex && typeof tex.dispose === 'function') tex.dispose();
      }
    }
  };

  return { textures, materials, dispose };
}

// ---------------------------------------------------------------------------
// Main Factory: createFpvGlove
// ---------------------------------------------------------------------------

/**
 * Build a standalone, anatomically solid, articulated First-Person DH MTB glove.
 *
 * @param {object} THREE - Three.js module namespace
 * @param {'left'|'right'} [side='left'] - 'left' (+X outboard) or 'right' (-X outboard)
 * @param {object|null} [sharedAssets=null] - optional shared assets from createSharedFpvGloveAssets(THREE)
 */
export function createFpvGlove(THREE, side = 'left', sharedAssets = null) {
  const s = side === 'right' ? -1 : 1; // +1 = left hand (+X outboard), -1 = right hand (-X outboard)

  const group = new THREE.Group();
  group.name = `FpvGlove_${side}`;

  const wristSocket = new THREE.Vector3(0, 0.006, -0.080);

  const geometries = [];
  const trackGeo = (g) => {
    geometries.push(g);
    return g;
  };

  // --- Shared / Owned 512x512 Procedural PBR Textures & Materials ---
  let textures;
  let materials;
  let ownsTextures = false;
  let ownsMaterials = false;

  if (sharedAssets && sharedAssets.materials && sharedAssets.textures) {
    textures = sharedAssets.textures;
    materials = sharedAssets.materials;
  } else {
    const texResult = getOrCreateGloveTextures(THREE, sharedAssets);
    textures = texResult.textures;
    ownsTextures = texResult.ownsTextures;
    ownsMaterials = true;

    const backhandMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: textures.backhand.map,
        normalMap: textures.backhand.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        bumpMap: textures.backhand.bumpMap,
        bumpScale: 0.0014,
        roughnessMap: textures.backhand.roughnessMap,
        roughness: 0.78,
        metalness: 0.06,
      }),
      'fpv-glove-backhand-rim-v2',
      { intensity: 0.30, power: 2.65 }
    );
    backhandMat.name = 'GloveBackhand';

    const suedePalmMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: textures.suede.map,
        normalMap: textures.suede.normalMap,
        normalScale: new THREE.Vector2(0.95, 0.95),
        bumpMap: textures.suede.bumpMap,
        bumpScale: 0.0018,
        roughnessMap: textures.suede.roughnessMap,
        roughness: 0.86,
        metalness: 0.03,
      }),
      'fpv-glove-suede-rim-v2',
      { intensity: 0.22, power: 2.85 }
    );
    suedePalmMat.name = 'GloveSuede';

    const tprArmorMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0x2e3542,
        normalMap: textures.tpr.normalMap,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: textures.tpr.roughnessMap,
        roughness: 0.36,
        metalness: 0.24,
        envMapIntensity: 1.15,
      }),
      'fpv-glove-tpr-rim-v2',
      { intensity: 0.34, power: 2.40 }
    );
    tprArmorMat.name = 'GloveTpr';

    const neopreneMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0x292f3b,
        roughness: 0.86,
        metalness: 0.03,
        side: THREE.FrontSide,
        bumpMap: textures.backhand.bumpMap,
        bumpScale: 0.0008,
      }),
      'fpv-glove-neoprene-rim-v4',
      { intensity: 0.06, power: 3.40 }
    );
    neopreneMat.name = 'GloveNeoprene';

    const velcroMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0x252b36,
        roughness: 0.88,
        metalness: 0.02,
        side: THREE.FrontSide,
      }),
      'fpv-glove-velcro-rim-v4',
      { intensity: 0.06, power: 3.40 }
    );
    velcroMat.name = 'GloveVelcro';

    const cuffHemMat = new THREE.MeshStandardMaterial({
      color: 0x262c37,
      roughness: 0.88,
      metalness: 0.02,
      side: THREE.FrontSide,
    });
    cuffHemMat.name = 'GloveCuffHem';

    const cuffBackingMat = new THREE.MeshStandardMaterial({
      color: 0x212630,
      roughness: 0.94,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    cuffBackingMat.name = 'GloveCuffBacking';

    const apexAccentMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xff4d8d,
        emissive: 0x3b081b,
        emissiveIntensity: 0.35,
        roughness: 0.38,
        metalness: 0.14,
      }),
      'fpv-glove-accent-rim-v2',
      { intensity: 0.38, power: 2.2, colorVec: 'vec3(1.0, 0.62, 0.78)' }
    );
    apexAccentMat.name = 'GloveApexAccent';

    const siliconeGripMat = applySunsetRimLight(
      new THREE.MeshStandardMaterial({
        color: 0xff2b68,
        emissive: 0x450618,
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.08,
      }),
      'fpv-glove-silicone-rim-v2',
      { intensity: 0.36, power: 2.3, colorVec: 'vec3(1.0, 0.58, 0.70)' }
    );
    siliconeGripMat.name = 'GloveSilicone';

    const stitchMat = new THREE.MeshStandardMaterial({
      color: 0x6f798d,
      roughness: 0.85,
      metalness: 0.04,
    });
    stitchMat.name = 'GloveStitch';

    materials = {
      backhandMat,
      suedePalmMat,
      tprArmorMat,
      neopreneMat,
      velcroMat,
      cuffHemMat,
      cuffBackingMat,
      apexAccentMat,
      siliconeGripMat,
      stitchMat,
    };
  }

  const {
    backhandMat,
    suedePalmMat,
    tprArmorMat,
    neopreneMat,
    velcroMat,
    cuffHemMat,
    cuffBackingMat,
    apexAccentMat,
    siliconeGripMat,
    stitchMat,
  } = materials;

  const addMesh = (parent, geo, mat, name = '') => {
    const m = new THREE.Mesh(geo, mat);
    if (name) m.name = name;
    // FPV hands sit ~20cm from camera; never cast into the 2048px directional shadow map
    m.castShadow = false;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // =========================================================================
  // 1–3. STATIC GLOVE BODY (Merged into ~9 draw calls instead of ~26 meshes)
  // =========================================================================

  const staticBodyGroup = new THREE.Group();
  staticBodyGroup.name = 'StaticGloveBody';
  group.add(staticBodyGroup);

  // =========================================================================
  // 1. FULL, MUSCULAR METACARPAL PALM & BACKHAND (0.096m wide, 0.044..0.052m thick)
  // =========================================================================

  const handShellGroup = new THREE.Group();
  handShellGroup.name = 'HandShell';
  staticBodyGroup.add(handShellGroup);

  // Muscular metacarpal body wrapping OVER and AROUND the 0.017m handlebar grip.
  // Total thickness: 2 * ry = 0.044m..0.052m (full closed-fist volume, NOT a flat sheet).
  const palmShellSections = [
    // Wrist base junction (matches neoprene cuff entry)
    { x: 0.000 * s, y: 0.006, z: -0.078, rx: 0.036, ry: 0.025, rotX: -0.04, squircle: 0.22, flatBottom: 0.08, dorsalArch: 0.0020 },
    // Proximal carpal / heel of hand
    { x: 0.000 * s, y: 0.006, z: -0.060, rx: 0.041, ry: 0.026, rotX: -0.04, squircle: 0.26, flatBottom: 0.12, dorsalArch: 0.0032 },
    // Mid-palm (thickest muscular bulk: 2*0.026 = 0.052m dorsal-to-palmar)
    { x: 0.000 * s, y: 0.007, z: -0.036, rx: 0.046, ry: 0.026, rotX:  0.00, squircle: 0.30, flatBottom: 0.16, dorsalArch: 0.0040 },
    // Wrapping snugly over the rear/top of the 0.017m grip
    { x: 0.000 * s, y: 0.010, z: -0.012, rx: 0.048, ry: 0.024, rotX:  0.14, squircle: 0.32, flatBottom: 0.22, dorsalArch: 0.0042 },
    // Full knuckle arch (width = 2 * 0.048 = 0.096m)
    { x: 0.000 * s, y: 0.012, z:  0.010, rx: 0.048, ry: 0.022, rotX:  0.30, squircle: 0.34, flatBottom: 0.22, dorsalArch: 0.0036 },
    // Forward knuckle roll into finger roots
    { x: 0.000 * s, y: 0.011, z:  0.025, rx: 0.045, ry: 0.017, rotX:  0.48, squircle: 0.32, flatBottom: 0.18, dorsalArch: 0.0020 },
  ];
  addMesh(handShellGroup, trackGeo(buildLoftedShell(THREE, palmShellSections, 18, true)), backhandMat, 'BackhandShell');

  // Deep Clarino Suede Palm Wrap hugging the rear, top, and lower-rear of the 0.017m grip
  const palmPadGeo = trackGeo(
    new THREE.CylinderGeometry(
      GRIP_CLEAR_R + 0.0012,
      GRIP_CLEAR_R + 0.0012,
      KNUCKLE_WIDTH * 0.90,
      16,
      1,
      true,
      Math.PI * 0.48,
      Math.PI * 1.10
    )
  );
  palmPadGeo.rotateZ(Math.PI * 0.5);
  const palmPad = addMesh(handShellGroup, palmPadGeo, suedePalmMat, 'SuedePalmCradle');
  palmPad.position.set(0, 0.000, -0.002);

  // Sculpted Thenar Eminence smoothly blended into inboard-lower palm (-X*s, -Y thumb base)
  const thenarGeo = trackGeo(new THREE.SphereGeometry(0.0185, 12, 8));
  thenarGeo.scale(0.86, 0.72, 1.32);
  const thenarPad = addMesh(handShellGroup, thenarGeo, suedePalmMat, 'ThenarMound');
  thenarPad.position.set(-0.036 * s, -0.008, -0.034);
  thenarPad.rotation.set(0.26, -0.22 * s, 0.16 * s);

  // Secondary lower thenar ridge blending smoothly into wrist heel
  const thenarHeelGeo = trackGeo(new THREE.SphereGeometry(0.0155, 10, 8));
  thenarHeelGeo.scale(0.84, 0.68, 1.26);
  const thenarHeel = addMesh(handShellGroup, thenarHeelGeo, suedePalmMat, 'ThenarHeel');
  thenarHeel.position.set(-0.024 * s, -0.006, -0.052);
  thenarHeel.rotation.set(0.12, -0.16 * s, 0.10 * s);

  // Sculpted Hypothenar Muscle Pad (outer-bottom +X*s, -Y pinky palm heel)
  const hypothenarGeo = trackGeo(new THREE.SphereGeometry(0.0205, 12, 8));
  hypothenarGeo.scale(0.96, 0.82, 1.36);
  const hypothenarPad = addMesh(handShellGroup, hypothenarGeo, suedePalmMat, 'HypothenarPad');
  hypothenarPad.position.set(0.028 * s, -0.006, -0.038);
  hypothenarPad.rotation.set(0.16, 0.18 * s, -0.18 * s);

  // Seamless Thumb-Index Web (purlicue) connecting thumb base to index MCP knuckle
  const webSections = [
    { x: -0.040 * s, y: -0.007, z: -0.024, rx: 0.013, ry: 0.012, rotX: 0.14, squircle: 0.12 },
    { x: -0.040 * s, y:  0.002, z: -0.008, rx: 0.013, ry: 0.012, rotX: 0.24, squircle: 0.14 },
    { x: -0.036 * s, y:  0.011, z:  0.008, rx: 0.013, ry: 0.011, rotX: 0.34, squircle: 0.14 },
    { x: -0.032 * s, y:  0.016, z:  0.018, rx: 0.012, ry: 0.010, rotX: 0.40, squircle: 0.12 },
  ];
  addMesh(handShellGroup, trackGeo(buildLoftedShell(THREE, webSections, 12, true)), suedePalmMat, 'ThumbIndexWeb');

  // Subtle recessed double-stitched Clarino palm seam curve
  const stitchArcGeo = trackGeo(new THREE.TorusGeometry(0.027, 0.0010, 5, 16, Math.PI * 0.72));
  const palmStitch = addMesh(handShellGroup, stitchArcGeo, stitchMat, 'PalmStitchSeam');
  palmStitch.position.set(0.002 * s, -0.010, -0.044);
  palmStitch.rotation.set(Math.PI * 0.52, 0, -Math.PI * 0.36);

  // =========================================================================
  // 2. CONTOURED TPR KNUCKLE ARMOR & APEX ACCENT STRIPES
  // =========================================================================

  const armorGroup = new THREE.Group();
  armorGroup.name = 'KnuckleArmor';
  staticBodyGroup.add(armorGroup);

  // Exact finger X positions (touching side-by-side with NO air gaps!)
  // Index: -0.031*s, Middle: -0.008*s, Ring: +0.014*s, Pinky: +0.034*s
  const fingerXOffsets = [-0.031 * s, -0.008 * s, 0.014 * s, 0.034 * s];
  const knucklePlateY = [0.030, 0.033, 0.031, 0.027];
  const knucklePlateZ = [0.017, 0.019, 0.017, 0.013];
  const knucklePlateR = [0.0110, 0.0116, 0.0110, 0.0098];

  for (let i = 0; i < 4; i++) {
    const fx = fingerXOffsets[i];
    const r = knucklePlateR[i];

    // Sculpted rounded TPR knuckle dome (no boxy sharp corners)
    const domeGeo = trackGeo(new THREE.SphereGeometry(r, 10, 8));
    domeGeo.scale(1.06, 0.52, 0.96);
    const dome = addMesh(armorGroup, domeGeo, tprArmorMat, `KnuckleDome_${i}`);
    dome.position.set(fx, knucklePlateY[i], knucklePlateZ[i]);
    dome.rotation.set(0.30, (i - 1.5) * -0.04 * s, (i - 1.5) * -0.06 * s);

    // Sleek, low-profile molded TPR tendon rib lying flush along the backhand contour (height <= 0.0014m)
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(fx, knucklePlateY[i] - 0.0020, knucklePlateZ[i] - 0.008),
      new THREE.Vector3(fx * 0.92, knucklePlateY[i] + 0.0004, -0.014),
      new THREE.Vector3(fx * 0.78, 0.0312, -0.044),
      new THREE.Vector3(fx * 0.66, 0.0278, -0.068),
    ]);
    const ribGeo = trackGeo(new THREE.TubeGeometry(ribCurve, 10, 0.0012, 6, false));
    addMesh(armorGroup, ribGeo, tprArmorMat, `MetacarpalRib_${i}`);

    // Flush micro-molded rose-magenta APEX accent stripe inlaid along index & ring dorsal ribs
    if (i === 0 || i === 2) {
      const accentCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(fx, knucklePlateY[i] - 0.0012, knucklePlateZ[i] - 0.006),
        new THREE.Vector3(fx * 0.92, knucklePlateY[i] + 0.0011, -0.014),
        new THREE.Vector3(fx * 0.79, 0.0319, -0.044),
      ]);
      const accentGeo = trackGeo(new THREE.TubeGeometry(accentCurve, 10, 0.00075, 5, false));
      addMesh(armorGroup, accentGeo, apexAccentMat, `ApexAccentStripe_${i}`);
    }
  }

  // Curved, low-profile TPR knuckle bridge tying all 4 domes together
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.036 * s, 0.0272, 0.011),
    new THREE.Vector3(-0.011 * s, 0.0316, 0.014),
    new THREE.Vector3( 0.014 * s, 0.0302, 0.013),
    new THREE.Vector3( 0.038 * s, 0.0254, 0.008),
  ]);
  addMesh(armorGroup, trackGeo(new THREE.TubeGeometry(bridgeCurve, 12, 0.0030, 6, false)), tprArmorMat, 'KnuckleBridge');

  // Flush rose-magenta APEX transverse accent bar across the knuckle bridge
  const apexBridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.028 * s, 0.0298, 0.009),
    new THREE.Vector3(-0.004 * s, 0.0332, 0.012),
    new THREE.Vector3( 0.022 * s, 0.0308, 0.010),
  ]);
  addMesh(armorGroup, trackGeo(new THREE.TubeGeometry(apexBridgeCurve, 10, 0.0009, 5, false)), apexAccentMat, 'ApexBridgeBar');

  // =========================================================================
  // 3. SHORT, SNUG, CONTOURED NEOPRENE WRIST CUFF (z = -0.064m to -0.102m)
  // =========================================================================

  const cuffGroup = new THREE.Group();
  cuffGroup.name = 'WristCuff';
  staticBodyGroup.add(cuffGroup);

  // Smooth elliptical collar overlapping rear of palmShellSections (z = -0.064..-0.102, rx=0.0370, ry=0.0268)
  // Kept in INCREASING Z order (-0.102 -> -0.064) so normals stay 100% outward-facing!
  const cuffSections = [
    { x: 0.000 * s, y: 0.006, z: -0.102, rx: 0.0370, ry: 0.0268, rotX:  0.00, squircle: 0.14 },
    { x: 0.000 * s, y: 0.006, z: -0.092, rx: 0.0370, ry: 0.0268, rotX:  0.00, squircle: 0.14 },
    { x: 0.000 * s, y: 0.006, z: -0.078, rx: 0.0370, ry: 0.0268, rotX: -0.01, squircle: 0.14 },
    { x: 0.000 * s, y: 0.006, z: -0.064, rx: 0.0370, ry: 0.0268, rotX: -0.02, squircle: 0.16 },
  ];
  addMesh(cuffGroup, trackGeo(buildLoftedShell(THREE, cuffSections, 18, true)), neopreneMat, 'NeopreneCuff');

  // Subtle matte stitched cuff hem flush at z = -0.100m (no protruding underside lip)
  const cuffHemGeo = trackGeo(buildContouredBandGeo(THREE, {
    zCenter: -0.100,
    zWidth: 0.0036,
    rxInner: 0.0368,
    ryInner: 0.0266,
    thickness: 0.0008,
    yCenter: 0.006,
    thetaStart: 0,
    thetaEnd: Math.PI * 2,
    arcSegs: 18,
    squircle: 0.14,
  }));
  addMesh(cuffGroup, cuffHemGeo, cuffHemMat, 'CuffStitchedHem');

  // Closed dark matte inner backing ring at z = -0.100m so light can never leak under the cuff
  const cuffBackingGeo = trackGeo(new THREE.CircleGeometry(1, 18));
  cuffBackingGeo.scale(0.0368, 0.0266, 1);
  const cuffBacking = addMesh(cuffGroup, cuffBackingGeo, cuffBackingMat, 'CuffInnerBacking');
  cuffBacking.position.set(0, 0.006, -0.100);

  // Curved contoured Velcro cinch strap strictly on dorsal/upper-sides (theta 0.05*PI..0.95*PI),
  // sitting flush (+0.0018m radial offset) on the neoprene cuff — never hanging below -Y.
  const strapGeo = trackGeo(buildContouredBandGeo(THREE, {
    zCenter: -0.084,
    zWidth: 0.015,
    rxInner: 0.0370,
    ryInner: 0.0268,
    thickness: 0.0018,
    yCenter: 0.006,
    thetaStart: 0.05 * Math.PI,
    thetaEnd: 0.95 * Math.PI,
    arcSegs: 16,
    squircle: 0.14,
  }));
  addMesh(cuffGroup, strapGeo, velcroMat, 'VelcroCinchStrap');

  // Small contoured molded rubber pull-tab hugging the dorsal-inboard curve
  const pullTabThetaStart = s === 1 ? Math.PI - 0.85 : 0.35;
  const pullTabThetaEnd   = s === 1 ? Math.PI - 0.35 : 0.85;
  const pullTabGeo = trackGeo(buildContouredBandGeo(THREE, {
    zCenter: -0.084,
    zWidth: 0.013,
    rxInner: 0.0384,
    ryInner: 0.0282,
    thickness: 0.0016,
    yCenter: 0.006,
    thetaStart: pullTabThetaStart,
    thetaEnd: pullTabThetaEnd,
    arcSegs: 8,
    squircle: 0.14,
  }));
  addMesh(cuffGroup, pullTabGeo, tprArmorMat, 'VelcroPullTab');

  // Rose-magenta APEX accent stripe inlaid on the contoured pull-tab
  const accentThetaStart = s === 1 ? Math.PI - 0.56 : 0.38;
  const accentThetaEnd   = s === 1 ? Math.PI - 0.38 : 0.56;
  const tabAccentGeo = trackGeo(buildContouredBandGeo(THREE, {
    zCenter: -0.084,
    zWidth: 0.009,
    rxInner: 0.0398,
    ryInner: 0.0296,
    thickness: 0.0009,
    yCenter: 0.006,
    thetaStart: accentThetaStart,
    thetaEnd: accentThetaEnd,
    arcSegs: 5,
    squircle: 0.14,
  }));
  addMesh(cuffGroup, tabAccentGeo, apexAccentMat, 'VelcroTabAccent');

  // Batch all static glove body meshes by material
  mergeStaticMeshesInGroup(staticBodyGroup, { recursive: true });

  // =========================================================================
  // 4. THICK, TOUCHING, REALISTICALLY CURLED FINGERS (5 Named Pivots)
  // =========================================================================

  // -------------------------------------------------------------------------
  // 4a. 1-FINGER BRAKING INDEX FINGER (3 REAL PHALANGES)
  //     Seated 6mm deeper inside MCP knuckle socket at (-0.031*s, 0.019, 0.017)
  //     proxLen = 0.033m, midLen = 0.021m, distLen = 0.018m
  //     Rest curve hooks rose-silicone distal tip snugly onto brake lever blade
  // -------------------------------------------------------------------------
  const indexFingerPivot = new THREE.Group();
  indexFingerPivot.name = 'indexFingerPivot';
  indexFingerPivot.position.set(-0.031 * s, 0.019, 0.017);
  indexFingerPivot.rotation.set(0.14, -0.14 * s, 0);
  group.add(indexFingerPivot);

  const idxProxStatic = new THREE.Group();
  idxProxStatic.name = 'IndexProxStatic';
  indexFingerPivot.add(idxProxStatic);

  const idxProxLen = 0.033;
  addMesh(
    idxProxStatic,
    trackGeo(createPhalanxGeo(THREE, idxProxLen, 0.0116, 0.0106)),
    backhandMat,
    'IndexProximal'
  );

  // Subtle rounded TPR flex strip on index proximal back
  const idxTprGeo = trackGeo(new THREE.SphereGeometry(0.0062, 10, 8));
  idxTprGeo.scale(1.15, 0.42, 1.85);
  const idxTpr = addMesh(idxProxStatic, idxTprGeo, tprArmorMat, 'IndexProximalTpr');
  idxTpr.position.set(0, 0.0108, idxProxLen * 0.46);

  // Flex crease band
  const idxCrease1 = addMesh(
    idxProxStatic,
    trackGeo(new THREE.TorusGeometry(0.0105, 0.0012, 5, 12)),
    neopreneMat,
    'IndexKnuckleCrease1'
  );
  idxCrease1.position.set(0, 0, idxProxLen * 0.94);

  mergeStaticMeshesInGroup(idxProxStatic);

  // Middle phalanx pivot (2nd segment)
  const indexMiddlePivot = new THREE.Group();
  indexMiddlePivot.name = 'IndexMiddlePivot';
  indexMiddlePivot.position.set(0, 0, idxProxLen - 0.002);
  indexMiddlePivot.rotation.set(0.26, 0, 0);
  indexFingerPivot.add(indexMiddlePivot);

  const idxMidStatic = new THREE.Group();
  idxMidStatic.name = 'IndexMidStatic';
  indexMiddlePivot.add(idxMidStatic);

  const idxMidLen = 0.021;
  addMesh(
    idxMidStatic,
    trackGeo(createPhalanxGeo(THREE, idxMidLen, 0.0105, 0.0098)),
    backhandMat,
    'IndexMiddle'
  );

  const idxCrease2 = addMesh(
    idxMidStatic,
    trackGeo(new THREE.TorusGeometry(0.0097, 0.0011, 5, 12)),
    neopreneMat,
    'IndexKnuckleCrease2'
  );
  idxCrease2.position.set(0, 0, idxMidLen * 0.94);

  mergeStaticMeshesInGroup(idxMidStatic);

  // Distal phalanx pivot (3rd segment — hooks snugly onto brake lever blade)
  const indexDistalPivot = new THREE.Group();
  indexDistalPivot.name = 'IndexDistalPivot';
  indexDistalPivot.position.set(0, 0, idxMidLen - 0.002);
  indexDistalPivot.rotation.set(0.32, 0, 0);
  indexMiddlePivot.add(indexDistalPivot);

  const idxDistStatic = new THREE.Group();
  idxDistStatic.name = 'IndexDistStatic';
  indexDistalPivot.add(idxDistStatic);

  const idxDistLen = 0.018;
  addMesh(
    idxDistStatic,
    trackGeo(createPhalanxGeo(THREE, idxDistLen, 0.0097, 0.0092)),
    suedePalmMat,
    'IndexDistal'
  );

  const idxTip = addMesh(
    idxDistStatic,
    trackGeo(createFingertipGeo(THREE, 0.011, 0.0092)),
    suedePalmMat,
    'IndexTip'
  );
  idxTip.position.set(0, 0, idxDistLen - 0.001);

  // Flush rose silicone brake-grip prints (0.0012m thick) on inner palmar pad of index fingertip
  const idxSiliconePadGeo = trackGeo(new THREE.BoxGeometry(0.0106, 0.0012, 0.0120));
  const idxSiliconePad = addMesh(idxDistStatic, idxSiliconePadGeo, siliconeGripMat, 'IndexSiliconeGripTip');
  idxSiliconePad.position.set(0, -0.0074, idxDistLen * 0.74);

  const idxSiliconeBarGeo = trackGeo(new THREE.BoxGeometry(0.0098, 0.0012, 0.0024));
  for (let b = 0; b < 3; b++) {
    const bar = addMesh(idxDistStatic, idxSiliconeBarGeo, siliconeGripMat, `IndexSiliconeBar_${b}`);
    bar.position.set(0, -0.0076, 0.004 + b * 0.0046);
  }

  mergeStaticMeshesInGroup(idxDistStatic);

  // -------------------------------------------------------------------------
  // 4b. MIDDLE, RING & PINKY FINGERS (Merged into ONE articulated gripFingersPivot)
  //     Closely spaced so adjacent gloved fingers physically touch side-by-side
  //     Curled tightly 165–180° completely around the 0.017m grip!
  // -------------------------------------------------------------------------
  const gripFingersPivot = new THREE.Group();
  gripFingersPivot.name = 'gripFingersPivot';
  group.add(gripFingersPivot);

  const createCurledFinger = (parentGroup, name, xOffset, yBase, zBase, basePitchRad, midFlexRad, distFlexRad, segLens, radii) => {
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(xOffset, yBase, zBase);
    pivot.rotation.set(basePitchRad, 0, 0);
    parentGroup.add(pivot);

    // Proximal phalanx
    addMesh(
      pivot,
      trackGeo(createPhalanxGeo(THREE, segLens[0], radii[0], radii[1])),
      backhandMat,
      `${name}_Proximal`
    );

    // Rounded low-profile TPR micro-armor pad on proximal phalanx
    const bumpGeo = trackGeo(new THREE.SphereGeometry(radii[0] * 0.56, 10, 8));
    bumpGeo.scale(1.05, 0.40, 1.55);
    const bump = addMesh(pivot, bumpGeo, tprArmorMat, `${name}_ProximalTpr`);
    bump.position.set(0, radii[0] * 0.88, segLens[0] * 0.48);

    // Knuckle crease band
    const c1 = addMesh(
      pivot,
      trackGeo(new THREE.TorusGeometry(radii[1] * 0.99, 0.0011, 5, 12)),
      neopreneMat,
      `${name}_Crease1`
    );
    c1.position.set(0, 0, segLens[0] * 0.95);

    // Middle phalanx
    const midPivot = new THREE.Group();
    midPivot.name = `${name}_MiddlePivot`;
    midPivot.position.set(0, 0, segLens[0] - 0.002);
    midPivot.rotation.set(midFlexRad, 0, 0);
    pivot.add(midPivot);

    addMesh(
      midPivot,
      trackGeo(createPhalanxGeo(THREE, segLens[1], radii[1], radii[2])),
      backhandMat,
      `${name}_Middle`
    );

    const c2 = addMesh(
      midPivot,
      trackGeo(new THREE.TorusGeometry(radii[2] * 0.99, 0.0010, 5, 12)),
      neopreneMat,
      `${name}_Crease2`
    );
    c2.position.set(0, 0, segLens[1] * 0.95);

    // Distal phalanx + stitched suede fingertip
    const distPivot = new THREE.Group();
    distPivot.name = `${name}_DistalPivot`;
    distPivot.position.set(0, 0, segLens[1] - 0.002);
    distPivot.rotation.set(distFlexRad, 0, 0);
    midPivot.add(distPivot);

    addMesh(
      distPivot,
      trackGeo(createPhalanxGeo(THREE, segLens[2], radii[2], radii[3])),
      suedePalmMat,
      `${name}_Distal`
    );

    const tip = addMesh(
      distPivot,
      trackGeo(createFingertipGeo(THREE, 0.010, radii[3])),
      suedePalmMat,
      `${name}_Tip`
    );
    tip.position.set(0, 0, segLens[2] - 0.001);

    // Flush silicone micro-grip print (0.0012m thick) strictly on middle fingertip inner palmar pad;
    // omitted on ring & pinky so no pink box ever protrudes near the outer bar-end collar.
    if (name === 'middleFingerPivot') {
      const gripDotGeo = trackGeo(new THREE.BoxGeometry(radii[3] * 0.90, 0.0012, 0.0068));
      const gripDot = addMesh(distPivot, gripDotGeo, siliconeGripMat, `${name}_SiliconeDot`);
      gripDot.position.set(0, -radii[3] * 0.72, segLens[2] * 0.56);
    }

    return pivot;
  };

  // Middle: x = -0.008*s, seated inside knuckle socket (z=+0.019), hugs 0.017m grip cleanly
  createCurledFinger(
    gripFingersPivot,
    'middleFingerPivot',
    -0.008 * s, 0.022, 0.019,
    1.05, 0.80, 0.82,
    [0.023, 0.022, 0.018],
    [0.0118, 0.0109, 0.0103, 0.0098]
  );

  // Ring: x = +0.014*s, seated inside knuckle socket (z=+0.018), hugs 0.017m grip cleanly
  createCurledFinger(
    gripFingersPivot,
    'ringFingerPivot',
    0.014 * s, 0.021, 0.018,
    1.03, 0.78, 0.80,
    [0.022, 0.021, 0.017],
    [0.0112, 0.0104, 0.0097, 0.0092]
  );

  // Pinky: x = +0.034*s, seated inside knuckle socket (z=+0.017), hugs 0.017m grip cleanly
  createCurledFinger(
    gripFingersPivot,
    'pinkyFingerPivot',
    0.034 * s, 0.019, 0.017,
    1.00, 0.75, 0.78,
    [0.020, 0.019, 0.015],
    [0.0102, 0.0094, 0.0088, 0.0082]
  );

  // Collapse all ~25 meshes across middle, ring & pinky into ~4-5 batched draw calls
  mergeStaticMeshesInGroup(gripFingersPivot, { recursive: true });

  // -------------------------------------------------------------------------
  // 4c. THUMB (Cleanly routed around outside of 0.017m handlebar grip)
  //     Anchored inboard & behind grip at (-0.042*s, -0.010, -0.026).
  //     Proximal (0.030m, r=0.0124->0.0110) drops forward/down clearly under
  //     the grip; distal (0.026m, r=0.0108->0.0092) curves forward & slightly
  //     upward/outward cradling the grip underside beside middle fingertip.
  // -------------------------------------------------------------------------
  const thumbPivot = new THREE.Group();
  thumbPivot.name = 'thumbPivot';
  thumbPivot.position.set(-0.042 * s, -0.010, -0.026);
  // Aim forward (+Z), downward clear of the 0.017m grip (-Y), and gently outward (+X*s)
  thumbPivot.rotation.set(0.62, 0.30 * s, 0);
  group.add(thumbPivot);

  const thumbProxStatic = new THREE.Group();
  thumbProxStatic.name = 'ThumbProxStatic';
  thumbPivot.add(thumbProxStatic);

  const thProxLen = 0.030;
  addMesh(
    thumbProxStatic,
    trackGeo(createPhalanxGeo(THREE, thProxLen, 0.0124, 0.0110, { flatPalm: 0.22, squircle: 0.16 })),
    suedePalmMat,
    'ThumbProximal'
  );

  // Rounded thumb MCP knuckle reinforcement dome
  const thKnuckleGeo = trackGeo(new THREE.SphereGeometry(0.0108, 10, 8));
  thKnuckleGeo.scale(1.00, 0.68, 1.10);
  const thKnuckle = addMesh(thumbProxStatic, thKnuckleGeo, tprArmorMat, 'ThumbKnucklePad');
  thKnuckle.position.set(0, 0.0046, thProxLen * 0.88);

  mergeStaticMeshesInGroup(thumbProxStatic);

  // Distal thumb phalanx curving forward & slightly upward/outward along front-underside of grip
  const thDistPivot = new THREE.Group();
  thDistPivot.name = 'ThumbDistalPivot';
  thDistPivot.position.set(0, 0, thProxLen - 0.002);
  thDistPivot.rotation.set(-0.56, 0.36 * s, 0);
  thumbPivot.add(thDistPivot);

  const thumbDistStatic = new THREE.Group();
  thumbDistStatic.name = 'ThumbDistStatic';
  thDistPivot.add(thumbDistStatic);

  const thDistLen = 0.026;
  addMesh(
    thumbDistStatic,
    trackGeo(createPhalanxGeo(THREE, thDistLen, 0.0108, 0.0092, { flatPalm: 0.24, squircle: 0.14 })),
    backhandMat,
    'ThumbDistal'
  );

  // Flush suede grip patch on inner (upper) thumb pad facing the grip underside
  const thPatchGeo = trackGeo(new THREE.BoxGeometry(0.013, 0.0016, 0.017));
  const thPatch = addMesh(thumbDistStatic, thPatchGeo, suedePalmMat, 'ThumbSuedePatch');
  thPatch.position.set(0, 0.0080, thDistLen * 0.50);

  const thTip = addMesh(
    thumbDistStatic,
    trackGeo(createFingertipGeo(THREE, 0.010, 0.0092)),
    suedePalmMat,
    'ThumbTip'
  );
  thTip.position.set(0, 0, thDistLen - 0.001);

  mergeStaticMeshesInGroup(thumbDistStatic);

  // =========================================================================
  // Dispose Helper
  // =========================================================================

  const dispose = () => {
    const disposedGeos = new Set();
    const disposeOneGeo = (g) => {
      if (g && !disposedGeos.has(g) && typeof g.dispose === 'function') {
        disposedGeos.add(g);
        g.dispose();
      }
    };
    for (const g of geometries) {
      disposeOneGeo(g);
    }
    group.traverse((obj) => {
      if (obj && obj.isMesh && obj.geometry) {
        disposeOneGeo(obj.geometry);
      }
    });
    if (ownsMaterials) {
      for (const mat of Object.values(materials)) {
        if (mat && typeof mat.dispose === 'function') mat.dispose();
      }
    }
    if (ownsTextures) {
      for (const groupSet of Object.values(textures)) {
        if (!groupSet) continue;
        for (const tex of Object.values(groupSet)) {
          if (tex && typeof tex.dispose === 'function') tex.dispose();
        }
      }
    }
  };

  return {
    group,
    indexFingerPivot,
    indexMiddlePivot,
    indexDistalPivot,
    gripFingersPivot,
    middleFingerPivot: gripFingersPivot,
    ringFingerPivot: null,
    pinkyFingerPivot: null,
    thumbPivot,
    wristSocket,
    materials,
    dispose,
  };
}
