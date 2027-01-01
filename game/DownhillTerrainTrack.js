/**
 * DownhillTerrainTrack.js
 * Procedural Multi-Track Alpine Downhill Terrain & Course Builder
 * (Pure ES module, zero bare 'three' imports).
 *
 * APEX DH-29 // ROSELINE STAGE v19
 *
 * Exports:
 *   TRACK_MANIFEST
 *   createDownhillTrack(THREE, trailAssets = {}, options = {})
 *
 * Supports all full-length ~2-minute tracks from TrackCatalog.js:
 *   - Dynamic length, width, elevation, slope, checkpoints, gold/silver, features
 *   - Precomputed 1.0m monotonic cubic Hermite spline LUT (O(1) lookup)
 *   - 8 contiguous frustum-culled terrain chunks with seamless analytical normals
 *   - Dynamic placement of start gate, pump rollers, kickers, rock gardens,
 *     North-Shore bridge, wooden drop, rideable wall-ride, Pro/Safe split zone,
 *     checkpoints, finish step-up, finish arch & auto-detected corner chevrons
 *   - Full GPU resource disposal via track.dispose()
 *   - ZERO spectators or crowd props
 */

import { getTrackConfig, DEFAULT_TRACK_ID } from './TrackCatalog.js';

const CYBER_ROSE_HEX = 0xff3d9a;
const MATTE_GRAPHITE_HEX = 0x242830;
const CRISP_WHITE_HEX = 0xf4f6fa;
const MAX_WALLRIDE_BANK = 0.70; // ~40.1 deg
const MAX_BANK_ANGLE = 0.60; // ±34.4 deg for deep carved berms
const NUM_TERRAIN_CHUNKS = 8;

function normalizeSplitZones(features, finishZ = 1860) {
  const raw = Array.isArray(features.splitZones) && features.splitZones.length > 0
    ? features.splitZones
    : features.splitZone
      ? [features.splitZone]
      : [{ zMin: Math.round(finishZ * 0.75), zMax: Math.round(finishZ * 0.75) + 65 }];
  return raw.map((sz, idx) => ({
    id: sz.id || `split-${idx}`,
    zMin: sz.zMin,
    zMax: sz.zMax,
    aLineSide: sz.aLineSide === -1 ? -1 : 1,
    kind: sz.kind || 'high_berm',
  }));
}

function normalizeOffCamberZones(features) {
  const raw = Array.isArray(features.offCamberZones) ? features.offCamberZones : [];
  return raw
    .map((oc, idx) => {
      if (!oc) return null;
      const zMin = Number.isFinite(oc.zMin) ? oc.zMin : oc.zStart;
      const zMax = Number.isFinite(oc.zMax) ? oc.zMax : oc.zEnd;
      if (!Number.isFinite(zMin) || !Number.isFinite(zMax) || zMax <= zMin) return null;
      const rawRad = finiteOr(oc.offCamberRad ?? oc.camberAngleRad ?? oc.angleRad ?? oc.rad, 0.14);
      const signedRad = (oc.side === -1 || oc.side === 1) ? Math.abs(rawRad) * oc.side : rawRad;
      return {
        id: oc.id || `offcamber-${idx}`,
        zMin,
        zMax,
        offCamberRad: signedRad,
        side: signedRad < 0 ? -1 : 1,
        fadeLen: clamp(finiteOr(oc.fadeLen, 12.0), 10.0, 14.0),
      };
    })
    .filter(Boolean);
}

function normalizeWetRootZones(features) {
  const raw = Array.isArray(features.wetRootZones) ? features.wetRootZones : [];
  return raw
    .map((wr, idx) => {
      if (!wr) return null;
      const zMin = Number.isFinite(wr.zMin) ? wr.zMin : wr.zStart;
      const zMax = Number.isFinite(wr.zMax) ? wr.zMax : wr.zEnd;
      if (!Number.isFinite(zMin) || !Number.isFinite(zMax) || zMax <= zMin) return null;
      const density = clamp(finiteOr(wr.density, 0.78), 0.35, 1.2);
      const defaultSpacing = clamp(2.8 - density * 1.1, 1.2, 2.6);
      return {
        id: wr.id || `wet-root-${idx}`,
        zMin,
        zMax,
        angleRad: finiteOr(wr.angleRad ?? wr.rootAngleRad, 0.38),
        density,
        slipperiness: clamp(finiteOr(wr.slipperiness, 0.78), 0, 1),
        spacing: Math.max(0.9, finiteOr(wr.spacing, defaultSpacing)),
        ridgeWidth: clamp(finiteOr(wr.ridgeWidth, 0.24), 0.12, 0.60),
        bumpHeight: clamp(finiteOr(wr.bumpHeight, 0.065), 0.02, 0.15),
      };
    })
    .filter(Boolean);
}

function buildManifestFromConfig(cfg, arcLengthM = null) {
  const features = cfg.features || {};
  const bridge = features.bridge || { z: 420, zMin: 408, zMax: 432 };
  const woodDrop = features.woodDrop || { z: 815, signZ: 775, zMin: 810, zMax: 822 };
  const wallRide = features.wallRide || { z: 1095, zMin: 1084, zMax: 1108 };
  const splitZones = normalizeSplitZones(features, cfg.finishZ);
  const offCamberZones = normalizeOffCamberZones(features);
  const wetRootZones = normalizeWetRootZones(features);
  const primarySplit = splitZones[splitZones.length - 1];
  const rockGardens = (features.rockGardens || []).map((rg) => {
    const halfLen = rg.halfLen ?? 10;
    return {
      zMin: rg.z - halfLen,
      zMax: rg.z + halfLen,
      zCenter: rg.z,
      halfLen,
      signZ: rg.signZ ?? rg.z - 36,
    };
  });
  const kickers = (features.kickers || []).map((k) => ({
    z: k.z,
    signZ: k.signZ ?? k.z - 36,
    h: k.h ?? 1.55,
  }));

  return {
    trackId: cfg.id,
    trackName: cfg.name,
    length: cfg.finishZ,
    courseLength: cfg.courseLength,
    startZ: cfg.startZ,
    finishZ: cfg.finishZ,
    totalLength: cfg.finishZ,
    arcLengthM: arcLengthM ?? cfg.finishZ - cfg.startZ,
    terrainHalfWidth: cfg.terrainHalfWidth ?? 108,
    atmosphere: cfg.atmosphere || null,
    sceneryStyle: cfg.sceneryStyle || null,
    checkpoints: Array.isArray(cfg.checkpoints) ? cfg.checkpoints.slice() : [],
    goldSec: cfg.goldSec,
    silverSec: cfg.silverSec,
    bridgeZone: {
      zMin: bridge.zMin ?? bridge.z - 12,
      zMax: bridge.zMax ?? bridge.z + 12,
      zCenter: bridge.z,
      signZ: bridge.signZ ?? bridge.z - 36,
      creekX: 0,
      creekY: 0,
      creekZ: bridge.z,
    },
    dropZone: {
      zMin: woodDrop.zMin ?? woodDrop.z - 5,
      zMax: woodDrop.zMax ?? woodDrop.z + 7,
      zCenter: woodDrop.z,
      signZ: woodDrop.signZ ?? woodDrop.z - 36,
    },
    wallRideZone: {
      zMin: wallRide.zMin ?? wallRide.z - 11,
      zMax: wallRide.zMax ?? wallRide.z + 13,
      zCenter: wallRide.z,
      signZ: wallRide.signZ ?? wallRide.z - 36,
    },
    rockGardenZones: rockGardens,
    offCamberZones,
    wetRootZones,
    splitZones,
    splitZone: {
      id: primarySplit.id,
      zMin: primarySplit.zMin,
      zMax: primarySplit.zMax,
      aLineSide: primarySplit.aLineSide,
      kind: primarySplit.kind,
    },
    proLineZone: {
      zMin: primarySplit.zMin,
      zMax: primarySplit.zMax,
    },
    kickers,
  };
}

// Backward-compatible default manifest export
export const TRACK_MANIFEST = buildManifestFromConfig(getTrackConfig(DEFAULT_TRACK_ID));

// ---------------------------------------------------------------------------
// Deterministic RNG & Math Helpers
// ---------------------------------------------------------------------------

function createRng(seed = 42077) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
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

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function safeClone(obj) {
  if (!obj || typeof obj.clone !== 'function') return null;
  return obj.clone(true);
}

function enableShadows(root, cast = true, receive = true) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse((child) => {
    if (child.isMesh) {
      const ud = child.userData;
      if (ud && ud.noShadow) return;
      if (ud && ud.noCastShadow) {
        child.castShadow = false;
        child.receiveShadow = receive;
        return;
      }
      child.castShadow = cast;
      if (cast === false) {
        child.userData = ud || {};
        child.userData._explicitCastShadowFalse = true;
      }
      child.receiveShadow = receive;
    }
  });
}

function hash2(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function tileableNoise2(u, v, freq) {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const wx0 = ((ix % freq) + freq) % freq;
  const wx1 = (wx0 + 1) % freq;
  const wy0 = ((iy % freq) + freq) % freq;
  const wy1 = (wy0 + 1) % freq;
  const a = hash2(wx0, wy0);
  const b = hash2(wx1, wy0);
  const c = hash2(wx0, wy1);
  const d = hash2(wx1, wy1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbmTileable(u, v, baseFreq = 8, octaves = 5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = baseFreq;
  for (let i = 0; i < octaves; i++) {
    sum += tileableNoise2(u, v, f) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// Fritsch-Carlson Monotone Cubic Hermite Spline Builder
// ---------------------------------------------------------------------------

function buildMonotoneSpline(zs, vals) {
  const n = zs.length;
  if (n === 0) {
    return {
      eval: () => 0,
      evalDeriv: () => 0,
      evalSecondDeriv: () => 0,
    };
  }
  if (n === 1) {
    const v0 = vals[0];
    return {
      eval: () => v0,
      evalDeriv: () => 0,
      evalSecondDeriv: () => 0,
    };
  }

  const h = new Float64Array(n - 1);
  const delta = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = Math.max(1e-6, zs[i + 1] - zs[i]);
    delta[i] = (vals[i + 1] - vals[i]) / h[i];
  }

  const m = new Float64Array(n);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      m[i] = 0;
    } else {
      m[i] = (delta[i - 1] + delta[i]) * 0.5;
    }
  }

  // Fritsch-Carlson monotonicity limiter (prevents overshoot on tight switchbacks)
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(delta[i]) < 1e-12) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / delta[i];
      const b = m[i + 1] / delta[i];
      const s = a * a + b * b;
      if (s > 9.0) {
        const tau = 3.0 / Math.sqrt(s);
        m[i] = tau * a * delta[i];
        m[i + 1] = tau * b * delta[i];
      }
    }
  }

  function findSegment(z) {
    if (z <= zs[0]) return 0;
    if (z >= zs[n - 1]) return n - 2;
    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (zs[mid] <= z) {
        if (z <= zs[mid + 1]) return mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return clamp(lo, 0, n - 2);
  }

  function evalAt(z) {
    if (z <= zs[0]) return vals[0];
    if (z >= zs[n - 1]) return vals[n - 1];
    const i = findSegment(z);
    const hi = h[i];
    const t = clamp((z - zs[i]) / hi, 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * vals[i] + h10 * hi * m[i] + h01 * vals[i + 1] + h11 * hi * m[i + 1];
  }

  function evalDeriv(z) {
    if (z <= zs[0] || z >= zs[n - 1]) return 0;
    const i = findSegment(z);
    const hi = h[i];
    const t = clamp((z - zs[i]) / hi, 0, 1);
    const t2 = t * t;
    const dh00 = 6 * t2 - 6 * t;
    const dh10 = 3 * t2 - 4 * t + 1;
    const dh01 = -6 * t2 + 6 * t;
    const dh11 = 3 * t2 - 2 * t;
    return (dh00 * vals[i] + dh10 * hi * m[i] + dh01 * vals[i + 1] + dh11 * hi * m[i + 1]) / hi;
  }

  function evalSecondDeriv(z) {
    if (z <= zs[0] || z >= zs[n - 1]) return 0;
    const i = findSegment(z);
    const hi = h[i];
    const t = clamp((z - zs[i]) / hi, 0, 1);
    const d2h00 = 12 * t - 6;
    const d2h10 = 6 * t - 4;
    const d2h01 = -12 * t + 6;
    const d2h11 = 6 * t - 2;
    return (
      (d2h00 * vals[i] + d2h10 * hi * m[i] + d2h01 * vals[i + 1] + d2h11 * hi * m[i + 1]) / (hi * hi)
    );
  }

  return { eval: evalAt, evalDeriv, evalSecondDeriv };
}

// ---------------------------------------------------------------------------
// Cyber-Rose Accent & Start/Finish Cohesion Helpers
// ---------------------------------------------------------------------------

function applyCyberRoseAccent(THREE, root, opts = {}) {
  if (!root || typeof root.traverse !== 'function') return;
  const accentHex = opts.accentHex ?? CYBER_ROSE_HEX;
  const strength = opts.strength ?? 0.55;
  const emissiveIntensity = opts.emissiveIntensity ?? 0.28;
  const roseColor = new THREE.Color(accentHex);
  const clonedMaterials = opts.disposablesMaterials || null;
  const nameFilter = opts.namePattern || null;

  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    if (nameFilter && !nameFilter.test(child.name || '') && !nameFilter.test(child.material.name || '')) {
      return;
    }
    const mat = child.material.clone ? child.material.clone() : child.material;
    if (mat && mat.color && typeof mat.color.lerp === 'function') {
      mat.color.lerp(roseColor, strength);
    }
    if (mat && mat.emissive && typeof mat.emissive.setHex === 'function') {
      mat.emissive.setHex(accentHex);
      if ('emissiveIntensity' in mat) {
        mat.emissiveIntensity = Math.max(mat.emissiveIntensity || 0, emissiveIntensity);
      }
    }
    const prevMat = child.material;
    child.material = mat;
    if (clonedMaterials && mat !== prevMat && typeof mat.dispose === 'function') {
      clonedMaterials.push(mat);
    }
  });
}

function applyStartFinishCohesion(THREE, root, disposablesMaterials = null, accentHex = CYBER_ROSE_HEX) {
  if (!root || typeof root.traverse !== 'function') return;
  const roseColor = new THREE.Color(accentHex);
  const graphiteColor = new THREE.Color(MATTE_GRAPHITE_HEX);
  const whiteColor = new THREE.Color(CRISP_WHITE_HEX);

  root.traverse((child) => {
    if (!child.isMesh || !child.material) return;
    const prevMat = child.material;
    const mat = prevMat.clone ? prevMat.clone() : prevMat;
    const label = `${child.name || ''} ${mat.name || ''}`;

    const isBannerOrAccent = /banner|tape|ribbon|flag|trim|accent|strip|stripe|pennant|header|panel/i.test(label);
    const isPillarOrFrame = /pillar|post|leg|truss|frame|pole|base|foot|support|col|beam|upright|arch/i.test(label);
    const isWhiteDetail = /logo|white|board|face|text|number/i.test(label);

    const hasWarmColor =
      mat.color &&
      typeof mat.color.r === 'number' &&
      mat.color.r > 0.55 &&
      mat.color.g < 0.62 &&
      mat.color.b < 0.45;

    if (isBannerOrAccent || hasWarmColor) {
      if (mat.color && typeof mat.color.lerp === 'function') {
        mat.color.lerp(roseColor, 0.85);
      }
      if (mat.emissive && typeof mat.emissive.setHex === 'function') {
        mat.emissive.setHex(accentHex);
        if ('emissiveIntensity' in mat) {
          mat.emissiveIntensity = Math.max(mat.emissiveIntensity || 0, 0.36);
        }
      }
      if ('roughness' in mat) mat.roughness = 0.42;
    } else if (isWhiteDetail) {
      if (mat.color && typeof mat.color.lerp === 'function') {
        mat.color.lerp(whiteColor, 0.80);
      }
      if ('roughness' in mat) mat.roughness = 0.48;
    } else if (isPillarOrFrame) {
      if (mat.color && typeof mat.color.lerp === 'function') {
        mat.color.lerp(graphiteColor, 0.82);
      }
      if (mat.emissive && typeof mat.emissive.setHex === 'function') {
        mat.emissive.setHex(0x000000);
        if ('emissiveIntensity' in mat) mat.emissiveIntensity = 0;
      }
      if ('roughness' in mat) mat.roughness = 0.66;
      if ('metalness' in mat) mat.metalness = 0.28;
    }

    child.material = mat;
    if (disposablesMaterials && mat !== prevMat && typeof mat.dispose === 'function') {
      disposablesMaterials.push(mat);
    }
  });
}

// ---------------------------------------------------------------------------
// Procedural 1024px Tileable Terrain PBR Textures (DOM-guarded for Node checks)
// ---------------------------------------------------------------------------

function generateTerrainTextures(THREE, size = 1024) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return { map: null, normalMap: null, roughnessMap: null, textures: [] };
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(size, size);

  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p = idx * 4;

      const macro = fbmTileable(u, v, 6, 4);
      const med = fbmTileable(u + 0.37, v + 0.19, 16, 3);
      const grit = tileableNoise2(u, v, 64);
      const pebble = tileableNoise2(u + 0.11, v + 0.43, 128);
      const pebbleMask = pebble > 0.78 ? (pebble - 0.78) * 3.2 : 0;

      const h = clamp(macro * 0.45 + med * 0.30 + grit * 0.15 + pebbleMask * 0.25, 0, 1);
      heightField[idx] = h;

      const lum = clamp(
        0.68 + (macro - 0.5) * 0.22 + (med - 0.5) * 0.18 + (grit - 0.5) * 0.14 + pebbleMask * 0.10,
        0.35,
        1.0
      );
      const warm = pebbleMask * 0.06 + (med - 0.5) * 0.04;
      aImg.data[p] = clamp(Math.round((lum + warm) * 255), 0, 255);
      aImg.data[p + 1] = clamp(Math.round((lum + warm * 0.4) * 255), 0, 255);
      aImg.data[p + 2] = clamp(Math.round((lum - warm * 0.5) * 255), 0, 255);
      aImg.data[p + 3] = 255;

      const rVal = clamp(0.88 - pebbleMask * 0.28 + (0.5 - grit) * 0.12, 0.52, 0.98);
      const rByte = Math.round(rVal * 255);
      rImg.data[p] = rByte;
      rImg.data[p + 1] = rByte;
      rImg.data[p + 2] = rByte;
      rImg.data[p + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext('2d');
  const nImg = nCtx.createImageData(size, size);
  const strength = 2.6;

  const sampleH = (sx, sy) => {
    const wx = ((sx % size) + size) % size;
    const wy = ((sy % size) + size) % size;
    return heightField[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const gx = tr + 2 * r + br - (tl + 2 * l + bl);
      const gy = bl + 2 * b + br - (tl + 2 * t + tr);
      let nx = -gx * strength;
      let ny = -gy * strength;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p = (y * size + x) * 4;
      nImg.data[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  const normalMap = new THREE.CanvasTexture(normCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);

  if (THREE.SRGBColorSpace) {
    map.colorSpace = THREE.SRGBColorSpace;
  }

  const textures = [map, normalMap, roughnessMap];
  for (const tex of textures) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(32, 300);
    tex.anisotropy = 4;
    tex.needsUpdate = true;
  }

  return { map, normalMap, roughnessMap, textures };
}

// ---------------------------------------------------------------------------
// Procedural 512x256 Weathered Alpine Cedar Plank PBR Set (DOM-guarded)
// ---------------------------------------------------------------------------

function generateWeatheredTimberTextures(THREE, width = 512, height = 256) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return { map: null, normalMap: null, roughnessMap: null, textures: [] };
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = width;
  albedoCanvas.height = height;
  const aCtx = albedoCanvas.getContext('2d');
  const aImg = aCtx.createImageData(width, height);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const rCtx = roughCanvas.getContext('2d');
  const rImg = rCtx.createImageData(width, height);

  const heightField = new Float32Array(width * height);
  const plankCount = 4;
  const plankH = height / plankCount;

  // Per-plank bolt/nail head positions (two pairs along each plank)
  const bolts = [];
  for (let pl = 0; pl < plankCount; pl++) {
    const py0 = pl * plankH;
    const xA = (pl % 2 === 0 ? 0.14 : 0.32) * width;
    const xB = (pl % 2 === 0 ? 0.86 : 0.68) * width;
    bolts.push(
      { x: xA, y: py0 + plankH * 0.27, r: 4.0 },
      { x: xA, y: py0 + plankH * 0.73, r: 4.0 },
      { x: xB, y: py0 + plankH * 0.27, r: 4.0 },
      { x: xB, y: py0 + plankH * 0.73, r: 4.0 }
    );
  }

  for (let y = 0; y < height; y++) {
    const v = y / height;
    const plankIdx = Math.min(plankCount - 1, Math.floor(y / plankH));
    const localY = y - plankIdx * plankH;
    const plankPhase = (plankIdx * 0.371) % 1;
    const plankTone = ((plankIdx * 17 + 3) % 7) / 6 - 0.5; // [-0.5, 0.5]
    const seamDist = Math.min(localY, plankH - 1 - localY);
    const seamMask = seamDist < 2 ? 1.0 : seamDist < 4 ? (4 - seamDist) / 2.5 : 0.0;

    for (let x = 0; x < width; x++) {
      const u = x / width;
      const idx = y * width + x;
      const p = idx * 4;

      // Flowing cedar grain along X with subtle wave warp
      const warp = fbmTileable(u + plankPhase, v * 0.5 + plankPhase * 0.7, 4, 3);
      const grainBand = Math.sin((localY / plankH) * Math.PI * (14 + (plankIdx % 2) * 3) + warp * 5.2);
      const fineFiber = tileableNoise2(u * 2.0 + plankPhase, v * 12.0, 24);
      const weatherStreak = fbmTileable(u + plankIdx * 0.23, v * 0.25 + 0.41, 8, 3);

      // Base height (grooves recessed, fibers slightly raised)
      let h = clamp(
        0.58 + grainBand * 0.12 + (fineFiber - 0.5) * 0.16 + (warp - 0.5) * 0.10 - seamMask * 0.50,
        0,
        1
      );

      // Darkened iron bolt/nail head check
      let boltMask = 0;
      for (let b = 0; b < bolts.length; b++) {
        const dx = x - bolts[b].x;
        const dy = y - bolts[b].y;
        const d2 = dx * dx + dy * dy;
        const r = bolts[b].r;
        if (d2 < (r + 2.5) * (r + 2.5)) {
          const d = Math.sqrt(d2);
          if (d < r) {
            boltMask = Math.max(boltMask, 1.0 - (d / r) * 0.25);
            h = Math.min(h, 0.22);
          } else {
            // Subtle dark iron stain halo around bolt head
            boltMask = Math.max(boltMask, (1.0 - (d - r) / 2.5) * 0.42);
          }
        }
      }
      heightField[idx] = h;

      // Weathered alpine cedar palette: warm brown + cool silver-grey weather streaks
      const greyMix = clamp((weatherStreak - 0.42) * 1.4, 0, 0.52);
      const baseShade = clamp(
        0.72 + plankTone * 0.11 + grainBand * 0.08 + (fineFiber - 0.5) * 0.10 - seamMask * 0.48 - boltMask * 0.52,
        0.10,
        1.0
      );

      const rCedar = baseShade * (1.08 - greyMix * 0.16);
      const gCedar = baseShade * (0.94 - greyMix * 0.04);
      const bCedar = baseShade * (0.78 + greyMix * 0.14);

      aImg.data[p] = clamp(Math.round(rCedar * 255), 0, 255);
      aImg.data[p + 1] = clamp(Math.round(gCedar * 255), 0, 255);
      aImg.data[p + 2] = clamp(Math.round(bCedar * 255), 0, 255);
      aImg.data[p + 3] = 255;

      const rVal = clamp(
        0.86 - grainBand * 0.05 + seamMask * 0.10 + (0.5 - fineFiber) * 0.08 - (boltMask > 0.65 ? 0.24 : 0),
        0.48,
        0.98
      );
      const rByte = Math.round(rVal * 255);
      rImg.data[p] = rByte;
      rImg.data[p + 1] = rByte;
      rImg.data[p + 2] = rByte;
      rImg.data[p + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = width;
  normCanvas.height = height;
  const nCtx = normCanvas.getContext('2d');
  const nImg = nCtx.createImageData(width, height);
  const strength = 2.8;

  const sampleH = (sx, sy) => {
    const wx = ((sx % width) + width) % width;
    const wy = ((sy % height) + height) % height;
    return heightField[wy * width + wx];
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const gx = tr + 2 * r + br - (tl + 2 * l + bl);
      const gy = bl + 2 * b + br - (tl + 2 * t + tr);
      let nx = -gx * strength;
      let ny = -gy * strength;
      let nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p = (y * width + x) * 4;
      nImg.data[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      nImg.data[p + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  const normalMap = new THREE.CanvasTexture(normCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);

  if (THREE.SRGBColorSpace) {
    map.colorSpace = THREE.SRGBColorSpace;
  }

  const textures = [map, normalMap, roughnessMap];
  for (const tex of textures) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
  }

  return { map, normalMap, roughnessMap, textures };
}

function createContactAOTexture(THREE, size = 64) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(16, 13, 10, 0.85)');
  grad.addColorStop(0.45, 'rgba(20, 16, 12, 0.48)');
  grad.addColorStop(0.78, 'rgba(22, 18, 14, 0.16)');
  grad.addColorStop(1.0, 'rgba(22, 18, 14, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Exact Feature Deck Profiles
// ---------------------------------------------------------------------------

function evalKickerLocalY(localZ, kickerHeight = 1.20) {
  const t = clamp((localZ + 2.8) / 5.6, 0, 1);
  return 0.02 + kickerHeight * t * t;
}

function evalKickerLocalSlope(localZ, kickerHeight = 1.20) {
  const t = clamp((localZ + 2.8) / 5.6, 0, 1);
  return (2 * kickerHeight * t) / 5.6;
}

function evalWoodDropLocalY(localZ) {
  const t = clamp((localZ + 2.3) / 3.6, 0, 1);
  const smooth = t * t * (3 - 2 * t);
  return 0.04 + 1.51 * smooth;
}

function evalWoodDropLocalSlope(localZ) {
  if (localZ <= -2.3 || localZ >= 1.3) return 0;
  const t = (localZ + 2.3) / 3.6;
  const dSmooth = 6 * t * (1 - t);
  return (1.51 * dSmooth) / 3.6;
}

function evalBridgeFallbackY(localZ) {
  const halfLen = 4.5;
  const az = Math.abs(clamp(localZ, -halfLen, halfLen));
  const rampStart = 2.25;
  if (az <= rampStart) {
    const t = az / rampStart;
    return 1.05 - 0.10 * t * t;
  }
  const t = (az - rampStart) / (halfLen - rampStart);
  return lerp(0.95, 0.0, smoothstep(0, 1, t));
}

function evalRockGardenSlabBump(x, z, rockGardenColliders) {
  if (!rockGardenColliders || rockGardenColliders.length === 0) return 0;
  let maxDome = 0;
  let additive = 0;
  for (let i = 0; i < rockGardenColliders.length; i += 4) {
    const rx = rockGardenColliders[i];
    const rz = rockGardenColliders[i + 1];
    const rad = rockGardenColliders[i + 2];
    const h = rockGardenColliders[i + 3];
    const dx = x - rx;
    const dz = z - rz;
    const d2 = dx * dx + dz * dz;
    const r2 = rad * rad;
    if (d2 >= r2) continue;
    const u = 1 - d2 / r2;
    const dome = u * u * (3 - 2 * u) * h;
    if (dome > maxDome) maxDome = dome;
    additive += dome * 0.25;
  }
  return clamp(maxDome + Math.min(additive, 0.04), -0.05, 0.26);
}

function evalRockGardenMicroBump(x, z, halfWidth, sLat, rz, rockGardenColliders = null) {
  if (z < rz.zMin || z > rz.zMax) return 0;
  const zEnv = smoothstep(rz.zMin, rz.zMin + 2.2, z) * (1 - smoothstep(rz.zMax - 2.2, rz.zMax, z));
  const latEnv = 1 - smoothstep(Math.max(0.5, halfWidth - 0.30), halfWidth + 0.70, Math.abs(sLat));
  if (zEnv <= 0 || latEnv <= 0) return 0;

  const slabBump = evalRockGardenSlabBump(x, z, rockGardenColliders);
  const b1 = Math.sin(z * 2.15 + x * 1.45) * 0.028;
  const b2 = Math.cos(z * 3.85 - x * 2.95 + 1.1) * 0.020;
  const cobble = (valueNoise2(x * 1.9 + 5.2, z * 1.9 - 3.7) - 0.5) * 0.036;
  const chatter = clamp(b1 + b2 + cobble, -0.055, 0.055);
  return (slabBump + chatter * zEnv) * latEnv;
}

// ---------------------------------------------------------------------------
// Main Export: createDownhillTrack
// ---------------------------------------------------------------------------

export function createDownhillTrack(THREE, trailAssets = {}, options = {}) {
  const cfg = options.trackConfig || getTrackConfig(options.trackId || DEFAULT_TRACK_ID);
  const accentHex = cfg.atmosphere?.accentHex ?? CYBER_ROSE_HEX;

  const COURSE_LENGTH = cfg.courseLength;
  const START_Z = cfg.startZ;
  const FINISH_Z = cfg.finishZ;
  const CHECKPOINTS = Array.isArray(cfg.checkpoints) ? cfg.checkpoints.slice() : [];
  const BASE_HALF_WIDTH = cfg.baseHalfWidth ?? 1.95;
  const SINGLETRACK_SHOULDER_MARGIN = cfg.shoulderMargin ?? 0.70;
  const START_ELEVATION = cfg.startElevation ?? 385;
  const AVG_SLOPE = cfg.avgSlope ?? 0.19;

  const TERRAIN_Z_MIN = -35;
  const TERRAIN_Z_MAX = COURSE_LENGTH + 60;
  const TERRAIN_LENGTH = TERRAIN_Z_MAX - TERRAIN_Z_MIN;
  const TERRAIN_HALF_WIDTH = cfg.terrainHalfWidth ?? 108;
  const TERRAIN_WIDTH = TERRAIN_HALF_WIDTH * 2;

  const features = cfg.features || {};
  const pumpRollers = Array.isArray(features.pumpRollers) ? features.pumpRollers : [];
  const kickersCfg = Array.isArray(features.kickers) ? features.kickers : [];
  const rockGardensCfg = Array.isArray(features.rockGardens) ? features.rockGardens : [];
  const bridgeCfg = features.bridge || { z: Math.round(FINISH_Z * 0.23), zMin: Math.round(FINISH_Z * 0.23) - 12, zMax: Math.round(FINISH_Z * 0.23) + 12 };
  const woodDropCfg = features.woodDrop || { z: Math.round(FINISH_Z * 0.44), signZ: Math.round(FINISH_Z * 0.44) - 38, zMin: Math.round(FINISH_Z * 0.44) - 5, zMax: Math.round(FINISH_Z * 0.44) + 7 };
  const wallRideCfg = features.wallRide || { z: Math.round(FINISH_Z * 0.59), zMin: Math.round(FINISH_Z * 0.59) - 11, zMax: Math.round(FINISH_Z * 0.59) + 13 };
  const SPLIT_ZONES = normalizeSplitZones(features, FINISH_Z);
  const OFF_CAMBER_ZONES = normalizeOffCamberZones(features);
  const WET_ROOT_ZONES = normalizeWetRootZones(features);
  const primarySplitCfg = SPLIT_ZONES[SPLIT_ZONES.length - 1];
  const finishStepUpZ = features.finishStepUp ?? FINISH_Z - 95;
  const finishArchZ = features.finishArch ?? FINISH_Z;
  const startGateZ = Math.max(2, START_Z - 4);

  const BRIDGE_ZONE = { zMin: bridgeCfg.zMin ?? bridgeCfg.z - 12, zMax: bridgeCfg.zMax ?? bridgeCfg.z + 12, zCenter: bridgeCfg.z, signZ: bridgeCfg.signZ ?? bridgeCfg.z - 36 };
  const DROP_ZONE = { zMin: woodDropCfg.zMin ?? woodDropCfg.z - 5, zMax: woodDropCfg.zMax ?? woodDropCfg.z + 7, zCenter: woodDropCfg.z, signZ: woodDropCfg.signZ ?? woodDropCfg.z - 36 };
  const WALL_RIDE_ZONE = { zMin: wallRideCfg.zMin ?? wallRideCfg.z - 11, zMax: wallRideCfg.zMax ?? wallRideCfg.z + 13, zCenter: wallRideCfg.z, signZ: wallRideCfg.signZ ?? wallRideCfg.z - 36 };
  const PRO_LINE_ZONE = { zMin: primarySplitCfg.zMin, zMax: primarySplitCfg.zMax };
  const rockGardenZones = rockGardensCfg.map((rg) => {
    const hl = rg.halfLen ?? 10;
    return { zMin: rg.z - hl, zMax: rg.z + hl, zCenter: rg.z, halfLen: hl, signZ: rg.signZ ?? rg.z - 36 };
  });
  let splitRockColliders = new Float32Array(0);

  // Deterministic seed derived from track id + optional override
  let idHash = 0;
  for (let i = 0; i < (cfg.id || '').length; i++) {
    idHash = ((idHash << 5) - idHash + cfg.id.charCodeAt(i)) | 0;
  }
  const seed = options.seed ?? (42077 ^ (idHash >>> 0));
  const rng = createRng(seed);

  const segX = options.terrainSegX ?? 144;
  const chunkSegZ = options.terrainSegZ ?? 116;

  const rootGroup = new THREE.Group();
  rootGroup.name = 'DownhillAlpineTrack';

  const disposables = {
    geometries: [],
    materials: [],
    textures: [],
  };

  // Safe asset getters
  const assets = trailAssets || {};
  const treeVars = assets.trees?.variants ?? {};
  const rockVars = assets.rocks?.variants ?? {};
  const bridgeVars = assets.bridge?.variants ?? {};
  const jumpVars = assets.jumpRamp?.variants ?? {};
  const wallVars = assets.wallRide?.variants ?? {};
  const gateVars = assets.raceGates?.variants ?? {};
  const foliageVars = assets.foliage?.variants ?? {};
  const signVars = assets.signage?.variants ?? {};
  const offCamberStakeProto =
    assets.offCamberWarningStake ||
    signVars.offCamberWarningStake ||
    assets.signage?.offCamberWarningStake ||
    assets.stakes?.variants?.offCamberWarningStake ||
    null;
  const wetRootProto =
    assets.wetRootCrossing ||
    rockVars.wetRootCrossing ||
    foliageVars.wetRootCrossing ||
    assets.roots?.variants?.wetRootCrossing ||
    assets.obstacles?.variants?.wetRootCrossing ||
    null;
  const aLineRockStepProto =
    assets.aLineRockStep ||
    rockVars.aLineRockStep ||
    assets.rocks?.aLineRockStep ||
    assets.obstacles?.variants?.aLineRockStep ||
    null;

  const bridgeGetSurfaceY =
    typeof assets.bridge?.bounds?.getSurfaceY === 'function'
      ? assets.bridge.bounds.getSurfaceY
      : evalBridgeFallbackY;

  // -------------------------------------------------------------------------
  // 1. Precomputed 1.0m Monotonic Cubic Hermite Spline LUT (O(1) lookup)
  // -------------------------------------------------------------------------
  const rawPts = Array.isArray(cfg.spinePoints) && cfg.spinePoints.length >= 2
    ? cfg.spinePoints
    : [
        { z: -30, x: 0, bank: 0 },
        { z: FINISH_Z + 60, x: 0, bank: 0 },
      ];
  const spZs = rawPts.map((p) => p.z);
  const spXs = rawPts.map((p) => p.x);
  const spBanks = rawPts.map((p) => p.bank ?? 0);

  const splineX = buildMonotoneSpline(spZs, spXs);
  const splineBank = buildMonotoneSpline(spZs, spBanks);

  const DIFF_LEVEL = cfg.difficultyLevel || 1;

  function evalRawCenterY(zc) {
    const zClamped = clamp(zc, TERRAIN_Z_MIN, TERRAIN_Z_MAX);
    const base = START_ELEVATION - Math.max(0, zClamped) * AVG_SLOPE;
    // Slightly ease negative z behind start gate
    const startPad = zClamped < 0 ? -zClamped * 0.08 : 0;
    // Rhythmic grade waves scaled by difficulty (bounded so slope stays strictly downhill)
    const waveEnv =
      smoothstep(22, 68, zClamped) *
      (1 - smoothstep(FINISH_Z - 60, FINISH_Z - 6, zClamped));
    const waveAmp = 1.0 + (DIFF_LEVEL - 1) * 0.28;
    const waves =
      1.85 * waveAmp * Math.sin(zClamped * 0.019) * waveEnv +
      0.90 * waveAmp * Math.sin(zClamped * 0.045 + 0.75) * waveEnv;
    // Slight start/finish flow flatteners
    const startStep = -2.2 * smoothstep(10, 72, zClamped);
    return base + startPad + startStep + waves;
  }

  const LUT_STEP = 1.0;
  const lutCount = Math.floor((TERRAIN_Z_MAX - TERRAIN_Z_MIN) / LUT_STEP) + 1;
  const lutCx = new Float32Array(lutCount);
  const lutCy = new Float32Array(lutCount);
  const lutDx = new Float32Array(lutCount);
  const lutYaw = new Float32Array(lutCount);
  const lutCurv = new Float32Array(lutCount);
  const lutBank = new Float32Array(lutCount);
  const lutHalfW = new Float32Array(lutCount);
  const lutSlope = new Float32Array(lutCount);
  const lutArc = new Float32Array(lutCount);

  let runningArc = 0;
  for (let i = 0; i < lutCount; i++) {
    const z = TERRAIN_Z_MIN + i * LUT_STEP;
    const cx = splineX.eval(z);
    const cy = evalRawCenterY(z);
    const dx = splineX.evalDeriv(z);
    const d2x = splineX.evalSecondDeriv(z);
    const yaw = Math.atan2(dx, 1.0);
    const denom = Math.pow(1.0 + dx * dx, 1.5);
    const curvature = d2x / (denom || 1.0);
    const dy = (evalRawCenterY(z + 0.5) - evalRawCenterY(z - 0.5));

    if (i > 0) {
      const pdx = cx - lutCx[i - 1];
      const pdy = cy - lutCy[i - 1];
      runningArc += Math.sqrt(pdx * pdx + pdy * pdy + LUT_STEP * LUT_STEP);
    }

    // Dynamic half-width: widens smoothly in split zones & tight hairpin apexes
    let halfWidth = BASE_HALF_WIDTH + 0.22 * Math.sin(z * 0.015);
    halfWidth += 0.65 * (1 - smoothstep(0, 26, z));
    halfWidth += 0.80 * smoothstep(FINISH_Z - 28, FINISH_Z, z);
    let splitWiden = 0;
    for (let si = 0; si < SPLIT_ZONES.length; si++) {
      const sz = SPLIT_ZONES[si];
      const w =
        smoothstep(sz.zMin - 10, sz.zMin + 4, z) *
        (1 - smoothstep(sz.zMax - 4, sz.zMax + 10, z));
      if (w > splitWiden) splitWiden = w;
    }
    halfWidth += 2.35 * splitWiden;
    // Widen slightly on tight switchback apexes so carving feels awesome
    halfWidth += 0.45 * smoothstep(0.008, 0.024, Math.abs(curvature));
    for (let ri = 0; ri < rockGardenZones.length; ri++) {
      const rgz = rockGardenZones[ri].zCenter;
      halfWidth -= (0.16 + (DIFF_LEVEL - 1) * 0.04) * Math.exp(-Math.pow((z - rgz) / 16, 2));
    }
    halfWidth = clamp(halfWidth, 1.25, 5.20);

    // Suppress banking around start, finish, bridge, drop takeoff, and kicker ramps
    let featureFlat =
      smoothstep(0, 22, z) *
      (1 - smoothstep(FINISH_Z - 26, FINISH_Z + 12, z)) *
      (1 - 0.95 * Math.exp(-Math.pow((z - BRIDGE_ZONE.zCenter) / 10, 2))) *
      (1 - 0.80 * Math.exp(-Math.pow((z - DROP_ZONE.zCenter) / 8, 2)));
    for (let ki = 0; ki < kickersCfg.length; ki++) {
      featureFlat *= 1 - 0.85 * Math.exp(-Math.pow((z - kickersCfg[ki].z) / 10, 2));
    }

    // Blend explicit spine bank with curvature-driven banking (±0.60 rad)
    const explicitBank = splineBank.eval(z);
    const curvBank = clamp(-curvature * 20.0, -MAX_BANK_ANGLE, MAX_BANK_ANGLE);
    const bankAngle = clamp(lerp(explicitBank, curvBank, 0.45), -MAX_BANK_ANGLE, MAX_BANK_ANGLE) * featureFlat;

    lutCx[i] = finiteOr(cx, 0);
    lutCy[i] = finiteOr(cy, START_ELEVATION);
    lutDx[i] = finiteOr(dx, 0);
    lutYaw[i] = finiteOr(yaw, 0);
    lutCurv[i] = finiteOr(curvature, 0);
    lutBank[i] = finiteOr(bankAngle, 0);
    lutHalfW[i] = halfWidth;
    lutSlope[i] = finiteOr(dy, -AVG_SLOPE);
    lutArc[i] = runningArc;
  }

  function sampleLutScalar(arr, z) {
    const f = clamp((z - TERRAIN_Z_MIN) / LUT_STEP, 0, lutCount - 1.0001);
    const i0 = Math.floor(f);
    const t = f - i0;
    return arr[i0] + (arr[i0 + 1] - arr[i0]) * t;
  }

  function getTrackCenterAtZ(z) {
    const zSafe = finiteOr(z, 0);
    const f = clamp((zSafe - TERRAIN_Z_MIN) / LUT_STEP, 0, lutCount - 1.0001);
    const i0 = Math.floor(f);
    const i1 = i0 + 1;
    const t = f - i0;
    return {
      cx: lutCx[i0] + (lutCx[i1] - lutCx[i0]) * t,
      cy: lutCy[i0] + (lutCy[i1] - lutCy[i0]) * t,
      yaw: lutYaw[i0] + (lutYaw[i1] - lutYaw[i0]) * t,
      halfWidth: lutHalfW[i0] + (lutHalfW[i1] - lutHalfW[i0]) * t,
      bankAngle: lutBank[i0] + (lutBank[i1] - lutBank[i0]) * t,
      curvature: lutCurv[i0] + (lutCurv[i1] - lutCurv[i0]) * t,
      arcLengthM: lutArc[i0] + (lutArc[i1] - lutArc[i0]) * t,
    };
  }

  function getTrackSlopeAtZ(z) {
    return sampleLutScalar(lutSlope, finiteOr(z, 0));
  }

  const startArcM = sampleLutScalar(lutArc, START_Z);
  const finishArcM = sampleLutScalar(lutArc, FINISH_Z);
  const totalArcLengthM = Math.max(FINISH_Z - START_Z, finishArcM - startArcM);

  // Zero-allocation scratch structs for closest-point projection
  const _projScratchSurf = {
    z: 0, cx: 0, cy: 0, yaw: 0, sLat: 0, dist: 0, tx: 0, tz: 1, nx: 1, nz: 0,
    curvature: 0, halfWidth: BASE_HALF_WIDTH, bankAngle: 0,
  };
  const _projScratchPublic = {
    z: 0, cx: 0, cy: 0, yaw: 0, sLat: 0, dist: 0, tx: 0, tz: 1, nx: 1, nz: 0,
    curvature: 0, halfWidth: BASE_HALF_WIDTH, bankAngle: 0,
  };
  const _projScratchHeight = {
    z: 0, cx: 0, cy: 0, yaw: 0, sLat: 0, dist: 0, tx: 0, tz: 1, nx: 1, nz: 0,
    curvature: 0, halfWidth: BASE_HALF_WIDTH, bankAngle: 0,
  };
  const _projScratchTerrainHeight = {
    z: 0, cx: 0, cy: 0, yaw: 0, sLat: 0, dist: 0, tx: 0, tz: 1, nx: 1, nz: 0,
    curvature: 0, halfWidth: BASE_HALF_WIDTH, bankAngle: 0,
  };

  // Fast LUT-backed Newton-Raphson closest-point projection (zero allocations)
  function projectClosestTrackPoint(x, z, out) {
    let s = clamp(finiteOr(z, 0), TERRAIN_Z_MIN, TERRAIN_Z_MAX);
    const xSafe = finiteOr(x, 0);
    const zSafe = finiteOr(z, 0);

    for (let iter = 0; iter < 4; iter++) {
      const fIdx = clamp((s - TERRAIN_Z_MIN) / LUT_STEP, 0, lutCount - 1.0001);
      const i0 = Math.floor(fIdx);
      const t = fIdx - i0;
      const cx0 = lutCx[i0] + (lutCx[i0 + 1] - lutCx[i0]) * t;
      const dx = lutDx[i0] + (lutDx[i0 + 1] - lutDx[i0]) * t;
      const d2x = (lutDx[i0 + 1] - lutDx[i0]) / LUT_STEP;
      const f = (cx0 - xSafe) * dx + (s - zSafe);
      const fp = dx * dx + (cx0 - xSafe) * d2x + 1.0;
      const step = clamp(f / (Math.abs(fp) > 0.25 ? fp : 1.0), -8.0, 8.0);
      s = clamp(s - step, TERRAIN_Z_MIN, TERRAIN_Z_MAX);
    }

    const fIdx = clamp((s - TERRAIN_Z_MIN) / LUT_STEP, 0, lutCount - 1.0001);
    const i0 = Math.floor(fIdx);
    const i1 = i0 + 1;
    const t = fIdx - i0;

    const cx = lutCx[i0] + (lutCx[i1] - lutCx[i0]) * t;
    const cy = lutCy[i0] + (lutCy[i1] - lutCy[i0]) * t;
    const dx = lutDx[i0] + (lutDx[i1] - lutDx[i0]) * t;
    const yaw = lutYaw[i0] + (lutYaw[i1] - lutYaw[i0]) * t;
    const curvature = lutCurv[i0] + (lutCurv[i1] - lutCurv[i0]) * t;
    const halfWidth = lutHalfW[i0] + (lutHalfW[i1] - lutHalfW[i0]) * t;
    const bankAngle = lutBank[i0] + (lutBank[i1] - lutBank[i0]) * t;

    const tLen = Math.sqrt(dx * dx + 1.0) || 1.0;
    const tx = dx / tLen;
    const tz = 1.0 / tLen;
    const nx = tz;
    const nz = -tx;
    const sLat = (xSafe - cx) * nx + (zSafe - s) * nz;

    out.z = s;
    out.cx = cx;
    out.cy = cy;
    out.yaw = yaw;
    out.sLat = sLat;
    out.dist = Math.abs(sLat);
    out.tx = tx;
    out.tz = tz;
    out.nx = nx;
    out.nz = nz;
    out.curvature = curvature;
    out.halfWidth = halfWidth;
    out.bankAngle = bankAngle;
    return out;
  }

  function getClosestTrackPoint(x, z, out) {
    return projectClosestTrackPoint(x, z, out || _projScratchPublic);
  }

  // -------------------------------------------------------------------------
  // 2. Sculpted Mountain Terrain Heightfield: getBaseTerrainHeight(x, z)
  // -------------------------------------------------------------------------
  function findSplitZoneAtZ(zProj) {
    for (let i = 0; i < SPLIT_ZONES.length; i++) {
      const sz = SPLIT_ZONES[i];
      if (zProj >= sz.zMin && zProj <= sz.zMax) return sz;
    }
    return null;
  }

  function evalProEdgeMicroBump(x, z, halfWidth, sLat, zProjOverride = null) {
    const zQuery = zProjOverride !== null ? zProjOverride : z;
    const sz = findSplitZoneAtZ(zQuery);
    if (!sz || sz.kind !== 'rock_chute') return 0;
    const span = Math.max(1, sz.zMax - sz.zMin);
    const u = (zQuery - sz.zMin) / span;
    if (u < 0.22 || u > 0.82) return 0;
    const aOffset = sLat * sz.aLineSide;
    if (aOffset < 0.68 || aOffset > halfWidth + 0.35) return 0;
    const zEnv = smoothstep(0.22, 0.28, u) * (1 - smoothstep(0.75, 0.82, u));
    const latEnv = smoothstep(0.68, 1.05, aOffset) * (1 - smoothstep(halfWidth - 0.15, halfWidth + 0.35, aOffset));
    if (zEnv <= 0 || latEnv <= 0) return 0;
    const slab = evalRockGardenSlabBump(x, z, splitRockColliders);
    const b = Math.sin(z * 2.3 + x * 1.6) * 0.030 + Math.cos(z * 4.1 - x * 3.0 + 0.9) * 0.022;
    const cobble = (valueNoise2(x * 1.9 + 5.2, z * 1.9 - 3.7) - 0.5) * 0.034;
    return (slab + clamp(b + cobble, -0.055, 0.055) * zEnv) * latEnv;
  }

  function evalOffCamberAtZ(zProj) {
    if (OFF_CAMBER_ZONES.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < OFF_CAMBER_ZONES.length; i++) {
      const oc = OFF_CAMBER_ZONES[i];
      if (zProj < oc.zMin - oc.fadeLen || zProj > oc.zMax + oc.fadeLen) continue;
      const env =
        smoothstep(oc.zMin - oc.fadeLen, oc.zMin, zProj) *
        (1 - smoothstep(oc.zMax, oc.zMax + oc.fadeLen, zProj));
      total += oc.offCamberRad * env;
    }
    return clamp(total, -0.45, 0.45);
  }

  function findWetRootZoneAtZ(zProj) {
    for (let i = 0; i < WET_ROOT_ZONES.length; i++) {
      const wr = WET_ROOT_ZONES[i];
      if (zProj >= wr.zMin && zProj <= wr.zMax) return wr;
    }
    return null;
  }

  function evalWetRootAtXZ(xSafe, zSafe, zProj, out) {
    const wr = findWetRootZoneAtZ(zProj);
    if (!wr) {
      out.onWetRoot = false;
      out.wetRootSlip = 0;
      out.wetRootAngleRad = 0;
      out.rootBump = 0;
      return false;
    }
    const zEnv =
      smoothstep(wr.zMin, wr.zMin + 1.8, zProj) *
      (1 - smoothstep(wr.zMax - 1.8, wr.zMax, zProj));
    const cosA = Math.cos(wr.angleRad);
    const sinA = Math.sin(wr.angleRad);
    const u = zSafe * cosA + xSafe * sinA;
    const phase = ((u % wr.spacing) + wr.spacing) % wr.spacing;
    const distToCrest = Math.min(phase, wr.spacing - phase);
    const rootBand = distToCrest < wr.ridgeWidth
      ? Math.cos((distToCrest / wr.ridgeWidth) * Math.PI * 0.5)
      : 0;
    const bump = rootBand * rootBand * zEnv;
    out.onWetRoot = true;
    out.wetRootSlip = clamp(wr.slipperiness * (0.65 + 0.35 * bump) * (zEnv > 0.1 ? 1 : zEnv * 10), 0, 1);
    out.wetRootAngleRad = wr.angleRad;
    out.rootBump = bump;
    return true;
  }

  function getBaseTerrainHeight(x, z, outCenter) {
    const xSafe = finiteOr(x, 0);
    const zSafe = finiteOr(z, 0);
    const center = projectClosestTrackPoint(xSafe, zSafe, outCenter || _projScratchHeight);
    const zProj = center.z;
    const sLat = center.sLat;
    const dist = center.dist;

    // C1-smooth trail bed banking
    const bankLimit = center.halfWidth + SINGLETRACK_SHOULDER_MARGIN;
    const bankFadeStart = bankLimit - 0.55;
    const bankFadeSpan = 1.45;
    const absLat = Math.abs(sLat);
    let smoothBankLat = sLat;
    if (absLat > bankFadeStart) {
      const t = clamp((absLat - bankFadeStart) / bankFadeSpan, 0, 1);
      const ease = t - t * t + (t * t * t) / 3;
      smoothBankLat = Math.sign(sLat) * (bankFadeStart + bankFadeSpan * ease);
    }
    // v36 Off-camber / cross-slope (smoothstep entry/exit 10-14m)
    // Negative height slope along +sLat when offCamberRad > 0 pulls rider toward +sLat
    const offCamberRad = evalOffCamberAtZ(zProj);
    const absOffCamber = Math.abs(offCamberRad);
    const bankOffCamberAtten = absOffCamber > 0.01
      ? 1 - smoothstep(0, 0.08, absOffCamber) * 0.75
      : 1;
    const bankLift = smoothBankLat * Math.tan(center.bankAngle) * bankOffCamberAtten;
    const offCamberLift = offCamberRad !== 0 ? -offCamberRad * smoothBankLat : 0;
    const trailMicro =
      -0.032 * Math.cos(clamp(sLat / center.halfWidth, -1, 1) * Math.PI * 0.5) +
      0.014 * Math.sin(zProj * 0.27 + sLat * 1.4);

    // Outside corner carved dirt berms
    let bermLift = 0;
    const absCurv = Math.abs(center.curvature);
    if (absCurv > 0.0038) {
      const outsideSign = center.curvature > 0 ? -1 : 1;
      const outsideOffset = sLat * outsideSign;
      if (outsideOffset > 0) {
        const bermPeakDist = center.halfWidth + 0.42;
        const bermProfile = Math.exp(-Math.pow((dist - bermPeakDist) / 1.18, 2));
        const innerFade = smoothstep(0, 0.85, outsideOffset);
        const bermStrength = clamp((absCurv - 0.0038) * 58.0, 0, 1.05);
        const flatMask =
          smoothstep(18, 34, zProj) *
          (1 - smoothstep(FINISH_Z - 26, FINISH_Z - 4, zProj)) *
          (1 - Math.exp(-Math.pow((zProj - BRIDGE_ZONE.zCenter) / 11, 2)));
        bermLift = bermProfile * innerFade * bermStrength * flatMask;
      }
    }

    // Pump-Track Rhythm Rollers
    let rhythmLift = 0;
    if (pumpRollers.length > 0 && dist < center.halfWidth + 1.2) {
      const latMask = 1 - smoothstep(center.halfWidth * 0.72, center.halfWidth + 0.9, dist);
      for (let i = 0; i < pumpRollers.length; i++) {
        const dz = zProj - pumpRollers[i];
        if (Math.abs(dz) < 10) {
          rhythmLift += Math.exp(-Math.pow(dz / 3.1, 2)) * 0.56 * latMask;
        }
      }
    }

    // Final Step-Up Roller
    let stepUpLift = 0;
    if (zProj >= finishStepUpZ - 14 && zProj <= finishStepUpZ + 14) {
      const latMask = 1 - smoothstep(center.halfWidth * 0.75, center.halfWidth + 0.95, dist);
      const up = Math.exp(-Math.pow((zProj - finishStepUpZ) / 3.8, 2)) * 0.78;
      const catchDip = -0.22 * Math.exp(-Math.pow((zProj - (finishStepUpZ + 6.5)) / 3.0, 2));
      stepUpLift = (up + catchDip) * latMask;
    }

    // Multi-split A-Line / B-Line Zones with sculpted median island
    let splitFeatureLift = 0;
    for (let si = 0; si < SPLIT_ZONES.length; si++) {
      const sz = SPLIT_ZONES[si];
      if (zProj < sz.zMin - 5 || zProj > sz.zMax + 5) continue;
      const span = Math.max(1, sz.zMax - sz.zMin);
      const u = (zProj - sz.zMin) / span;
      const splitEnv =
        smoothstep(sz.zMin - 5, sz.zMin + 4, zProj) *
        (1 - smoothstep(sz.zMax - 4, sz.zMax + 5, zProj));

      // Sculpted median divider island (|sLat| < 0.72m, feathered laterally) over middle 65%
      if (u >= 0.12 && u <= 0.88 && dist < 1.05) {
        const islandZEnv = smoothstep(0.12, 0.20, u) * (1 - smoothstep(0.80, 0.88, u));
        const islandLatEnv = 1 - smoothstep(0.32, 0.96, dist);
        const crestH = 0.72 + 0.10 * Math.sin((u - 0.16) * Math.PI * 4.4);
        splitFeatureLift += crestH * islandZEnv * islandLatEnv;
      }

      // A-Line side features (sLat * aLineSide > 0.72); B-Line stays smooth dirt bypass
      const aOffset = sLat * sz.aLineSide;
      if (aOffset > 0.60 && aOffset < center.halfWidth + 0.85) {
        const aLatEnv =
          smoothstep(0.60, 1.15, aOffset) *
          (1 - smoothstep(center.halfWidth - 0.10, center.halfWidth + 0.85, aOffset));
        if (sz.kind === 'gap_kicker') {
          // Crisp launch lip around u = 0.34 (+0.85m), fast drop-off behind lip
          const lipDist = u - 0.34;
          const lipShape = lipDist <= 0
            ? Math.exp(-Math.pow(lipDist / 0.085, 2))
            : Math.exp(-Math.pow(lipDist / 0.028, 2));
          const kickerLip = 0.85 * lipShape * aLatEnv * splitEnv;
          // Smooth sloped landing chute around u = 0.56..0.76
          let chuteDelta = 0;
          if (u >= 0.48 && u <= 0.84) {
            const cIn = smoothstep(0.48, 0.56, u);
            const cOut = 1 - smoothstep(0.74, 0.84, u);
            chuteDelta = -0.92 * Math.exp(-Math.pow((u - 0.64) / 0.11, 2)) * cIn * cOut * aLatEnv;
          }
          splitFeatureLift += kickerLip + chuteDelta;
        } else if (sz.kind === 'rock_chute') {
          if (u >= 0.22 && u <= 0.82) {
            const rZEnv = smoothstep(0.22, 0.28, u) * (1 - smoothstep(0.75, 0.82, u));
            const slabLift = evalRockGardenSlabBump(xSafe, zSafe, splitRockColliders);
            // v36 real rock-step / drop relief along A-Line
            const stepPlateau = 0.42 * (1 - smoothstep(0.44, 0.50, u));
            const stepCatch = -0.28 * Math.exp(-Math.pow((u - 0.56) / 0.08, 2));
            splitFeatureLift += (slabLift + 0.06 + stepPlateau + stepCatch) * rZEnv * aLatEnv;
          }
        } else if (sz.kind === 'high_berm') {
          // Fast elevated outer shelf/camber (+0.45m banked inward) + crisp exit step-down
          const hZEnv = smoothstep(0.14, 0.24, u) * (1 - smoothstep(0.76, 0.88, u));
          const outerBank = smoothstep(0.85, Math.max(1.5, center.halfWidth - 0.25), aOffset);
          const outerFade = 1 - smoothstep(center.halfWidth - 0.05, center.halfWidth + 0.85, aOffset);
          const stepDrop = 0.22 * smoothstep(0.32, 0.38, u) * (1 - smoothstep(0.62, 0.68, u));
          splitFeatureLift += (0.45 * outerBank * outerFade + stepDrop * 0.55) * hZEnv;
        }
      }
    }

    // Landing chutes after every kicker
    let kickerLandingDelta = 0;
    if (dist < 3.8) {
      for (let i = 0; i < kickersCfg.length; i++) {
        const kz = kickersCfg[i].z;
        if (zProj >= kz + 2.0 && zProj <= kz + 25.0) {
          const latMask = 1 - smoothstep(1.3, 3.6, dist);
          const entryFade = smoothstep(kz + 2.0, kz + 5.5, zProj);
          const exitFade = 1 - smoothstep(kz + 16.0, kz + 25.0, zProj);
          const depth = 2.0 + ((kickersCfg[i].h ?? 1.55) - 1.4) * 0.55;
          const pocket = -depth * Math.exp(-Math.pow((zProj - (kz + 12.0)) / 5.4, 2));
          kickerLandingDelta += pocket * entryFade * exitFade * latMask;
        }
      }
    }

    // Carved landing chute after Wooden Drop
    let dropLandingDelta = 0;
    const dropZ = DROP_ZONE.zCenter;
    if (zProj >= dropZ + 0.9 && zProj <= dropZ + 16.2) {
      const latMask = 1 - smoothstep(1.2, 3.3, dist);
      const pocket = -1.25 * Math.exp(-Math.pow((zProj - (dropZ + 6.5)) / 3.6, 2));
      const exitFade = 1 - smoothstep(dropZ + 10.7, dropZ + 16.2, zProj);
      const entryFade = smoothstep(dropZ + 0.9, dropZ + 2.9, zProj);
      dropLandingDelta = pocket * entryFade * exitFade * latMask;
    }

    // Carved creek gully beneath North-Shore bridge
    const gullyMaskZ = Math.exp(-Math.pow((zProj - BRIDGE_ZONE.zCenter) / 2.15, 2));
    const gullyMeander = Math.sin(xSafe * 0.11) * 0.22;
    const gullyDepth =
      (1.35 + 0.25 * smoothstep(2.5, 16, dist)) * gullyMaskZ + gullyMeander * gullyMaskZ * 0.1;

    // Outer mountain valley walls & organic ridge noise
    const edgeStart = center.halfWidth + SINGLETRACK_SHOULDER_MARGIN;
    let hillLift = 0;
    if (dist > edgeStart) {
      const off = dist - edgeStart;
      // Bounded alpine valley slope + smooth outer rim taper so wide 2km switchback corridors never form cut-off cliff fins
      const effOff = off / (1.0 + off / 52.0);
      const wallRise = Math.pow(effOff / 24.0, 1.32) * 13.5;
      const edgeTaper = 1.0 - 0.65 * smoothstep(TERRAIN_HALF_WIDTH - 28.0, TERRAIN_HALF_WIDTH, Math.abs(xSafe));
      const wallBase = wallRise * edgeTaper;
      const valleyWave = Math.sin(zProj * 0.011 + (sLat > 0 ? 0.5 : 2.3)) * 2.2 * edgeTaper;
      const n1 = (valueNoise2(xSafe * 0.042, zSafe * 0.042) - 0.5) * 5.2 * edgeTaper;
      const n2 = (valueNoise2(xSafe * 0.11 + 13.7, zSafe * 0.11 - 7.3) - 0.5) * 1.9 * edgeTaper;
      const blend = smoothstep(0, 6.0, off);
      hillLift = (wallBase + valleyWave + n1 + n2) * blend;
    }

    const trailMask = 1 - smoothstep(center.halfWidth, center.halfWidth + 1.6, dist);
    const y =
      center.cy +
      bankLift +
      offCamberLift +
      trailMicro * trailMask +
      bermLift +
      rhythmLift +
      stepUpLift +
      splitFeatureLift +
      kickerLandingDelta +
      dropLandingDelta -
      gullyDepth +
      hillLift;
    return finiteOr(y, center.cy);
  }

  function getTerrainNormalInto(x, z, out) {
    const eps = 0.24;
    const hL = getBaseTerrainHeight(x - eps, z);
    const hR = getBaseTerrainHeight(x + eps, z);
    const hD = getBaseTerrainHeight(x, z - eps);
    const hU = getBaseTerrainHeight(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    out.nx = nx / len;
    out.ny = ny / len;
    out.nz = nz / len;
    return out;
  }

  function getTerrainNormal(x, z) {
    return getTerrainNormalInto(x, z, { nx: 0, ny: 1, nz: 0 });
  }

  // -------------------------------------------------------------------------
  // 3. Analytical Placement Metadata for Physics Surfaces
  // -------------------------------------------------------------------------
  function createFeatureFrame(zCenter, length, halfWidth, height = 1.20) {
    const c = getTrackCenterAtZ(zCenter);
    const baseY = getBaseTerrainHeight(c.cx, zCenter);
    const slope = getTrackSlopeAtZ(zCenter);
    const cosY = Math.cos(c.yaw);
    const sinY = Math.sin(c.yaw);
    return {
      cx: c.cx,
      cz: zCenter,
      baseY,
      yaw: c.yaw,
      slope,
      cosY,
      sinY,
      length,
      halfLen: length * 0.5,
      halfWidth,
      height,
    };
  }

  function worldToFeatureLocal(x, z, f) {
    const dx = x - f.cx;
    const dz = z - f.cz;
    return {
      lx: dx * f.cosY - dz * f.sinY,
      lz: dx * f.sinY + dz * f.cosY,
    };
  }

  function rotateLocalNormalToWorld(lnx, lny, lnz, yaw) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const nx = lnx * c + lnz * s;
    const nz = -lnx * s + lnz * c;
    const len = Math.sqrt(nx * nx + lny * lny + nz * nz) || 1;
    return { nx: nx / len, ny: lny / len, nz: nz / len };
  }

  const kickerFrames = kickersCfg.map((k) => {
    const deckH = clamp((k.h ?? 1.55) * 0.78, 0.95, 1.55);
    return {
      ...createFeatureFrame(k.z, 5.6, 1.15, deckH),
      signZ: k.signZ ?? k.z - 36,
      rawH: k.h ?? 1.55,
    };
  });

  const woodDropFrame = createFeatureFrame(DROP_ZONE.zCenter, 4.6, 1.25);

  const bridgeCenterInfo = getTrackCenterAtZ(BRIDGE_ZONE.zCenter);
  const bridgeHalfLen = 4.5;
  const bridgeCosY = Math.cos(bridgeCenterInfo.yaw);
  const bridgeSinY = Math.sin(bridgeCenterInfo.yaw);
  const bridgeEntryX = bridgeCenterInfo.cx - bridgeSinY * bridgeHalfLen;
  const bridgeEntryZ = BRIDGE_ZONE.zCenter - bridgeCosY * bridgeHalfLen;
  const bridgeExitX = bridgeCenterInfo.cx + bridgeSinY * bridgeHalfLen;
  const bridgeExitZ = BRIDGE_ZONE.zCenter + bridgeCosY * bridgeHalfLen;
  const yBridgeEntry = getBaseTerrainHeight(bridgeEntryX, bridgeEntryZ);
  const yBridgeExit = getBaseTerrainHeight(bridgeExitX, bridgeExitZ);
  const bridgeDeckSlope = (yBridgeExit - yBridgeEntry) / (2 * bridgeHalfLen);
  const bridgeFrame = {
    cx: bridgeCenterInfo.cx,
    cz: BRIDGE_ZONE.zCenter,
    baseY: 0.5 * (yBridgeEntry + yBridgeExit) + 0.04,
    yaw: bridgeCenterInfo.yaw,
    slope: bridgeDeckSlope,
    deckSlope: bridgeDeckSlope,
    yEntry: yBridgeEntry,
    yExit: yBridgeExit,
    cosY: bridgeCosY,
    sinY: bridgeSinY,
    length: bridgeHalfLen * 2,
    halfLen: bridgeHalfLen,
    halfWidth: 1.45,
  };

  const wrCenter = getTrackCenterAtZ(WALL_RIDE_ZONE.zCenter);
  const wrOutsideSign = wrCenter.curvature >= 0 ? -1 : 1;

  // v36 Precomputed Jump / Case-Zone / Landing Slope Metadata
  function computeLandingSlopeSin(zStart, zEnd, sLatOffset = 0) {
    const zMidA = zStart + Math.min(2.0, (zEnd - zStart) * 0.20);
    const zMidB = zStart + Math.min(9.5, (zEnd - zStart) * 0.72);
    const cA = getTrackCenterAtZ(zMidA);
    const cB = getTrackCenterAtZ(zMidB);
    const xA = cA.cx + sLatOffset / (Math.cos(cA.yaw) || 1);
    const xB = cB.cx + sLatOffset / (Math.cos(cB.yaw) || 1);
    const yA = getBaseTerrainHeight(xA, zMidA);
    const yB = getBaseTerrainHeight(xB, zMidB);
    const dz = Math.max(0.5, zMidB - zMidA);
    const dy = yA - yB;
    const hyp = Math.sqrt(dz * dz + dy * dy) || 1;
    return clamp(dy / hyp, 0, 0.85);
  }

  const jumpZones = [];
  for (let i = 0; i < kickerFrames.length; i++) {
    const kf = kickerFrames[i];
    const lipZ = kf.cz + kf.halfLen;
    const tableEndZ = kf.cz + 8.0;
    const landingEndZ = kf.cz + 24.0;
    jumpZones.push({
      id: `kicker-${i}`,
      kind: 'kicker',
      lipZ,
      tableEndZ,
      landingEndZ,
      aLineSide: 0,
      landingSlopeSin: computeLandingSlopeSin(tableEndZ, landingEndZ, 0),
    });
  }
  {
    const lipZ = woodDropFrame.cz + woodDropFrame.halfLen;
    const tableEndZ = woodDropFrame.cz + 6.0;
    const landingEndZ = woodDropFrame.cz + 20.0;
    jumpZones.push({
      id: 'wood-drop',
      kind: 'drop',
      lipZ,
      tableEndZ,
      landingEndZ,
      aLineSide: 0,
      landingSlopeSin: computeLandingSlopeSin(tableEndZ, landingEndZ, 0),
    });
  }
  for (let i = 0; i < SPLIT_ZONES.length; i++) {
    const sz = SPLIT_ZONES[i];
    if (sz.kind !== 'gap_kicker') continue;
    const span = Math.max(1, sz.zMax - sz.zMin);
    const lipZ = sz.zMin + span * 0.34;
    const tableEndZ = lipZ + 7.5;
    const landingEndZ = lipZ + 23.0;
    jumpZones.push({
      id: `split-gap-${sz.id}`,
      kind: 'gap_kicker',
      lipZ,
      tableEndZ,
      landingEndZ,
      aLineSide: sz.aLineSide,
      landingSlopeSin: computeLandingSlopeSin(tableEndZ, landingEndZ, sz.aLineSide * 1.9),
    });
  }
  {
    const lipZ = finishStepUpZ + 1.5;
    const tableEndZ = finishStepUpZ + 4.8;
    const landingEndZ = finishStepUpZ + 12.5;
    jumpZones.push({
      id: 'finish-stepup',
      kind: 'stepup',
      lipZ,
      tableEndZ,
      landingEndZ,
      aLineSide: 0,
      landingSlopeSin: computeLandingSlopeSin(tableEndZ, landingEndZ, 0),
    });
  }

  // Authoritative per-instance manifest
  const manifest = buildManifestFromConfig(cfg, totalArcLengthM);
  manifest.bridgeZone.creekX = bridgeFrame.cx;
  manifest.bridgeZone.creekY = bridgeFrame.baseY - 1.08;
  manifest.bridgeZone.creekZ = BRIDGE_ZONE.zCenter;
  manifest.jumpZones = jumpZones;

  const rockGardenColliderList = [];
  let rockGardenColliders = new Float32Array(0);

  function evalWallRideSurface(xSafe, zSafe, center, sLat, baseY) {
    if (zSafe < WALL_RIDE_ZONE.zMin || zSafe > WALL_RIDE_ZONE.zMax) return null;
    const outsideSign = wrOutsideSign;
    const sOut = sLat * outsideSign;
    const startLat = center.halfWidth * 0.35;
    const endLat = center.halfWidth + 2.35;
    if (sOut < startLat || sOut > endLat) return null;

    const uZ =
      smoothstep(WALL_RIDE_ZONE.zMin, WALL_RIDE_ZONE.zMin + 4.0, zSafe) *
      (1 - smoothstep(WALL_RIDE_ZONE.zMax - 4.0, WALL_RIDE_ZONE.zMax, zSafe));
    const uLat = clamp((sOut - startLat) / (endLat - startLat), 0, 1);

    const heightRise = Math.pow(uLat, 1.55) * 2.15 * uZ;
    const bankMag = smoothstep(0.0, 0.85, uLat) * MAX_WALLRIDE_BANK * uZ;
    const signedBank = outsideSign * bankMag;

    const nLat = -outsideSign * Math.sin(bankMag);
    const nUp = Math.cos(bankMag);
    const wn = rotateLocalNormalToWorld(nLat, nUp, 0, center.yaw);

    return {
      y: baseY + heightRise,
      nx: wn.nx,
      ny: wn.ny,
      nz: wn.nz,
      bankAngle: signedBank,
    };
  }

  // -------------------------------------------------------------------------
  // 4. Chunked 3D Terrain Mesh (8 contiguous chunks, seamless normals)
  // -------------------------------------------------------------------------
  const texSet = options.skipDefaultTerrainTextures
    ? { map: null, normalMap: null, roughnessMap: null, textures: [] }
    : generateTerrainTextures(THREE, 1024);
  if (texSet.textures.length > 0) {
    disposables.textures.push(...texSet.textures);
  }

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: texSet.map || null,
    normalMap: texSet.normalMap || null,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: texSet.roughnessMap || null,
    roughness: 0.94,
    metalness: 0.02,
  });
  disposables.materials.push(terrainMat);

  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'AlpineDownhillTerrainGroup';
  rootGroup.add(terrainGroup);

  const terrainMeshes = [];

  // Biome palette tuned for AlpineTerrainMaterial vertexColors
  const colPackedDirt = new THREE.Color(0x5d432c);
  const colBermLip = new THREE.Color(0x7c5c3d);
  const colDustyShoulder = new THREE.Color(0x886b4a);
  const colWetCreek = new THREE.Color(0x3a3731);
  const colPineNeedles = new THREE.Color(0x4b4a2f);
  const colAlpineGrass = new THREE.Color(0x436332);
  const colRockyRidge = new THREE.Color(0x6d706c);
  const colCyberRoseDirt = new THREE.Color(0x8c3a62);
  const tmpColor = new THREE.Color();

  const rowStride = segX + 1;
  const sharedIndices = new Uint32Array(segX * chunkSegZ * 6);
  {
    let ii = 0;
    for (let iz = 0; iz < chunkSegZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * rowStride + ix;
        const b = a + 1;
        const c = a + rowStride;
        const d = c + 1;
        sharedIndices[ii++] = a;
        sharedIndices[ii++] = c;
        sharedIndices[ii++] = b;
        sharedIndices[ii++] = b;
        sharedIndices[ii++] = c;
        sharedIndices[ii++] = d;
      }
    }
  }
  const indexAttr = new THREE.BufferAttribute(sharedIndices, 1);

  for (let ci = 0; ci < NUM_TERRAIN_CHUNKS; ci++) {
    const zStart = TERRAIN_Z_MIN + (ci / NUM_TERRAIN_CHUNKS) * TERRAIN_LENGTH;
    const zEnd = TERRAIN_Z_MIN + ((ci + 1) / NUM_TERRAIN_CHUNKS) * TERRAIN_LENGTH;
    const zSpan = zEnd - zStart;

    const vertCount = (segX + 1) * (chunkSegZ + 1);
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);

    let vi = 0;
    for (let iz = 0; iz <= chunkSegZ; iz++) {
      const localVz = iz / chunkSegZ;
      const z = zStart + localVz * zSpan;
      const globalVz = (z - TERRAIN_Z_MIN) / TERRAIN_LENGTH;
      const center = getTrackCenterAtZ(z);
      const cosY = Math.cos(center.yaw);
      const gullyBlend = Math.exp(-Math.pow((z - BRIDGE_ZONE.zCenter) / 2.6, 2));
      const activeSplit = findSplitZoneAtZ(z);
      const absCurv = Math.abs(center.curvature);
      const outsideSign = center.curvature >= 0 ? -1 : 1;

      for (let ix = 0; ix <= segX; ix++) {
        const ux = ix / segX;
        const s = (ux - 0.5) * 2.0;
        const localOffsetX = Math.sign(s) * (Math.abs(s) * 0.25 + Math.pow(Math.abs(s), 2.4) * 0.75) * (TERRAIN_WIDTH * 0.5);
        const x = center.cx + localOffsetX;
        const y = getBaseTerrainHeight(x, z);
        const n = getTerrainNormal(x, z);

        positions[vi * 3] = x;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = z;

        // Analytical finite-difference normals guarantee zero seams across chunks
        normals[vi * 3] = n.nx;
        normals[vi * 3 + 1] = n.ny;
        normals[vi * 3 + 2] = n.nz;

        uvs[vi * 2] = ux;
        uvs[vi * 2 + 1] = globalVz;

        const sLat = localOffsetX * cosY;
        const dist = Math.abs(sLat);
        const noiseMod = (valueNoise2(x * 0.14, z * 0.14) - 0.5) * 0.35;
        const edgeNoise = (valueNoise2(x * 0.55, z * 0.55) - 0.5) * 0.35;

        const tShoulder = smoothstep(center.halfWidth * 0.72, center.halfWidth + 0.28, dist);
        const tNeedles = smoothstep(center.halfWidth + 0.15, center.halfWidth + 1.6, dist + edgeNoise * 1.4);
        const tGrass = smoothstep(center.halfWidth + 1.4, center.halfWidth + 5.5, dist + edgeNoise * 2.2);
        const slopeSteep = 1.0 - n.ny;
        const tRock = clamp(
          smoothstep(32.0, 52.0, dist + noiseMod * 7.0) + smoothstep(0.11, 0.28, slopeSteep) * 0.92,
          0,
          1
        );

        tmpColor.copy(colPackedDirt);
        // Subtle berm lip highlight on outside of carved turns
        if (absCurv > 0.0055 && sLat * outsideSign > 0.4) {
          const lipFactor =
            Math.exp(-Math.pow((dist - (center.halfWidth + 0.35)) / 0.85, 2)) *
            smoothstep(0.0055, 0.018, absCurv);
          tmpColor.lerp(colBermLip, lipFactor * 0.65);
        }
        tmpColor.lerp(colDustyShoulder, tShoulder);
        tmpColor.lerp(colPineNeedles, tNeedles);
        tmpColor.lerp(colAlpineGrass, tGrass);
        tmpColor.lerp(colRockyRidge, tRock);

        if (activeSplit) {
          const splitSpan = Math.max(1, activeSplit.zMax - activeSplit.zMin);
          const u = (z - activeSplit.zMin) / splitSpan;
          const aOffset = sLat * activeSplit.aLineSide;

          // Median divider island: green/rocky alpine divider tint
          if (u >= 0.12 && u <= 0.88 && dist < 1.02) {
            const izEnv = smoothstep(0.12, 0.20, u) * (1 - smoothstep(0.80, 0.88, u));
            const ilEnv = 1 - smoothstep(0.35, 0.96, dist);
            const islandMask = izEnv * ilEnv;
            tmpColor.lerp(colAlpineGrass, islandMask * 0.72);
            tmpColor.lerp(colRockyRidge, islandMask * (0.28 + Math.max(0, noiseMod) * 0.45));
          }

          // A-Line highlight
          if (aOffset > 0.72 && aOffset < center.halfWidth) {
            const aEnv =
              smoothstep(0.02, 0.12, u) *
              (1 - smoothstep(0.88, 0.98, u)) *
              smoothstep(0.72, 1.25, aOffset);
            tmpColor.lerp(colCyberRoseDirt, aEnv * 0.30);

            if (activeSplit.kind === 'rock_chute' && u >= 0.22 && u <= 0.82) {
              const rcEnv = smoothstep(0.22, 0.28, u) * (1 - smoothstep(0.75, 0.82, u));
              tmpColor.lerp(colRockyRidge, rcEnv * aEnv * 0.62);
            } else if (activeSplit.kind === 'gap_kicker' && u >= 0.26 && u <= 0.40) {
              const lipTint = Math.exp(-Math.pow((u - 0.34) / 0.045, 2));
              tmpColor.lerp(colBermLip, lipTint * 0.55);
            }
          }
        }

        if (gullyBlend > 0.05) {
          tmpColor.lerp(colWetCreek, gullyBlend * 0.78);
        }

        colors[vi * 3] = tmpColor.r;
        colors[vi * 3 + 1] = tmpColor.g;
        colors[vi * 3 + 2] = tmpColor.b;
        vi++;
      }
    }

    const chunkGeo = new THREE.BufferGeometry();
    chunkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    chunkGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    chunkGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    chunkGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    chunkGeo.setIndex(indexAttr);
    chunkGeo.computeBoundingBox();
    chunkGeo.computeBoundingSphere();
    disposables.geometries.push(chunkGeo);

    const chunkMesh = new THREE.Mesh(chunkGeo, terrainMat);
    chunkMesh.name = ci === 0 ? 'AlpineDownhillTerrainMesh' : `AlpineDownhillTerrainChunk_${ci}`;
    chunkMesh.receiveShadow = true;
    chunkMesh.castShadow = false;
    chunkMesh.frustumCulled = true;
    terrainGroup.add(chunkMesh);
    terrainMeshes.push(chunkMesh);
  }

  let activeTerrainMat = terrainMat;
  function setTerrainMaterial(mat) {
    if (!mat) return;
    const prevMat = activeTerrainMat;
    activeTerrainMat = mat;
    for (let i = 0; i < terrainMeshes.length; i++) {
      terrainMeshes[i].material = mat;
    }
    if (prevMat && prevMat !== mat && prevMat === terrainMat && typeof prevMat.dispose === 'function') {
      const idx = disposables.materials.indexOf(prevMat);
      if (idx !== -1) disposables.materials.splice(idx, 1);
      prevMat.dispose();
      if (texSet && Array.isArray(texSet.textures) && texSet.textures.length > 0) {
        for (const t of texSet.textures) {
          const tIdx = disposables.textures.indexOf(t);
          if (tIdx !== -1) disposables.textures.splice(tIdx, 1);
          if (t && typeof t.dispose === 'function') t.dispose();
        }
        texSet.textures.length = 0;
        texSet.map = null;
        texSet.normalMap = null;
        texSet.roughnessMap = null;
      }
    }
  }

  // Creek water strip at bottom of bridge gully
  const creekGeo = new THREE.PlaneGeometry(38, 3.2, 8, 1);
  creekGeo.rotateX(-Math.PI / 2);
  const creekMat = new THREE.MeshStandardMaterial({
    color: 0x2b5060,
    roughness: 0.14,
    metalness: 0.25,
    transparent: true,
    opacity: 0.78,
  });
  const creekMesh = new THREE.Mesh(creekGeo, creekMat);
  creekMesh.position.set(bridgeFrame.cx, bridgeFrame.baseY - 1.08, BRIDGE_ZONE.zCenter);
  creekMesh.rotation.y = bridgeFrame.yaw;
  creekMesh.name = 'BridgeCreekWater';
  rootGroup.add(creekMesh);
  disposables.geometries.push(creekGeo);
  disposables.materials.push(creekMat);

  // -------------------------------------------------------------------------
  // 5. Place Dynamic Trail Features & Signature Roseline Accents
  // -------------------------------------------------------------------------
  const featuresGroup = new THREE.Group();
  featuresGroup.name = 'TrailFeatures';
  rootGroup.add(featuresGroup);

  const roseAccentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.05,
    roughness: 0.38,
    metalness: 0.14,
  });
  const graphiteMat = new THREE.MeshStandardMaterial({
    color: MATTE_GRAPHITE_HEX,
    roughness: 0.65,
    metalness: 0.28,
  });
  const whiteTrimMat = new THREE.MeshStandardMaterial({
    color: CRISP_WHITE_HEX,
    roughness: 0.48,
    metalness: 0.08,
  });
  const timberTex = generateWeatheredTimberTextures(THREE, 512, 256);
  if (timberTex.textures.length > 0) {
    disposables.textures.push(...timberTex.textures);
  }
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0xc8b299,
    map: timberTex.map || null,
    normalMap: timberTex.normalMap || null,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: timberTex.roughnessMap || null,
    roughness: 0.92,
    metalness: 0.04,
  });
  const darkTimberMat = new THREE.MeshStandardMaterial({
    color: 0x826a52,
    map: timberTex.map || null,
    normalMap: timberTex.normalMap || null,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughnessMap: timberTex.roughnessMap || null,
    roughness: 0.95,
    metalness: 0.03,
  });
  const signBackTimberMat = new THREE.MeshStandardMaterial({
    color: 0x766250,
    map: timberTex.map || null,
    normalMap: timberTex.normalMap || null,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: timberTex.roughnessMap || null,
    roughness: 0.95,
    metalness: 0.04,
  });
  const chevronRedMat = new THREE.MeshStandardMaterial({
    color: 0xd92534,
    emissive: 0x550810,
    emissiveIntensity: 0.16,
    roughness: 0.42,
    metalness: 0.08,
  });
  disposables.materials.push(
    roseAccentMat,
    graphiteMat,
    whiteTrimMat,
    timberMat,
    darkTimberMat,
    signBackTimberMat,
    chevronRedMat
  );

  function applySignTimberBacking(signObj) {
    if (!signObj || typeof signObj.traverse !== 'function') return;
    const targets = [];
    signObj.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      const label = `${child.name || ''} ${child.material?.name || ''}`;
      if (/post|pole|stake|frame|bracket|screw|base|stand|bar|rail|leg|support|bolt|cap/i.test(label)) {
        return;
      }
      if (typeof child.geometry.computeBoundingBox === 'function') {
        child.geometry.computeBoundingBox();
      }
      const bb = child.geometry.boundingBox;
      if (!bb) return;
      const dx = bb.max.x - bb.min.x;
      const dy = bb.max.y - bb.min.y;
      const dz = bb.max.z - bb.min.z;
      const isNamedBoard = /board|panel|face|sign|plate|diamond|arrow|chevron|graphic|canvas/i.test(label);
      const isFlatPanel = dx > 0.2 && dy > 0.16 && dz <= Math.min(dx, dy) * 0.35;
      if (!isNamedBoard && !isFlatPanel) return;
      targets.push({ child, bb, dx, dy });
    });

    for (const { child, bb, dx, dy } of targets) {
      if (Array.isArray(child.material) && child.material.length >= 6) {
        const cloned = child.material.map((m) => (m && typeof m.clone === 'function' ? m.clone() : m));
        for (const m of cloned) {
          if (m && m !== child.material && typeof m.dispose === 'function') {
            disposables.materials.push(m);
          }
        }
        cloned[5] = signBackTimberMat;
        child.material = cloned;
        continue;
      }
      const plankCount = dy >= 0.45 ? 3 : 2;
      const gap = 0.012;
      const plankW = Math.max(0.18, dx * 0.98);
      const plankH = Math.max(0.06, (dy * 0.96 - gap * (plankCount - 1)) / plankCount);
      const plankD = 0.022;
      const cx = (bb.min.x + bb.max.x) * 0.5;
      const cy = (bb.min.y + bb.max.y) * 0.5;
      const backZ = bb.min.z - plankD * 0.5 - 0.004;
      const plankGeo = new THREE.BoxGeometry(plankW, plankH, plankD);
      disposables.geometries.push(plankGeo);
      for (let pi = 0; pi < plankCount; pi++) {
        const py = cy + (pi - (plankCount - 1) * 0.5) * (plankH + gap);
        const plank = new THREE.Mesh(plankGeo, signBackTimberMat);
        plank.name = 'SignBackTimberPlank';
        plank.position.set(cx, py, backZ);
        plank.castShadow = true;
        plank.receiveShadow = true;
        child.add(plank);
      }
    }
  }

  function placeOnTerrain(proto, z, sLat, opts = {}) {
    const obj = safeClone(proto);
    if (!obj) return null;
    const c = getTrackCenterAtZ(z);
    const cosY = Math.cos(c.yaw) || 1;
    const x = c.cx + sLat / cosY;
    const y = (opts.yOverride !== undefined ? opts.yOverride : getBaseTerrainHeight(x, z)) + (opts.yOffset ?? 0);
    obj.position.set(x, y, z);
    obj.rotation.set(opts.rotX ?? 0, opts.yaw ?? c.yaw, opts.rotZ ?? 0);
    if (opts.scale !== undefined) {
      if (typeof opts.scale === 'number') {
        obj.scale.setScalar(opts.scale);
      } else {
        obj.scale.set(opts.scale.x, opts.scale.y, opts.scale.z);
      }
    }
    enableShadows(obj, opts.castShadow ?? true, opts.receiveShadow ?? true);
    featuresGroup.add(obj);
    return { obj, x, y, z, yaw: opts.yaw ?? c.yaw, sLat };
  }

  const colliders = [];

  // Zero-allocation 12m spatial hash grid for world-space obstacle collision queries
  const OBSTACLE_CELL_SIZE = 12;
  const OBSTACLE_CELL_INV = 1 / OBSTACLE_CELL_SIZE;
  const obstacleGrid = new Map();
  const allObstacles = [];
  let maxObstacleRadius = 1.5;

  function obstacleCellKey(cx, cz) {
    return (cx + 4096) * 8192 + (cz + 4096);
  }

  function registerObstacles(list) {
    if (!Array.isArray(list) || list.length === 0) return;
    for (let i = 0; i < list.length; i++) {
      const obs = list[i];
      if (!obs || !Number.isFinite(obs.x) || !Number.isFinite(obs.z)) continue;
      const radius = Number.isFinite(obs.radius) && obs.radius > 0 ? obs.radius : 0.35;
      const height = Number.isFinite(obs.height) && obs.height > 0 ? obs.height : 1.0;
      const y = Number.isFinite(obs.y) ? obs.y : (Number.isFinite(obs.groundY) ? obs.groundY : 0);
      const entry = {
        x: obs.x,
        y,
        z: obs.z,
        radius,
        height,
        kind: obs.kind || 'rock',
      };
      allObstacles.push(entry);
      if (radius > maxObstacleRadius) maxObstacleRadius = radius;
      const cx = Math.floor(entry.x * OBSTACLE_CELL_INV);
      const cz = Math.floor(entry.z * OBSTACLE_CELL_INV);
      const key = obstacleCellKey(cx, cz);
      let bucket = obstacleGrid.get(key);
      if (!bucket) {
        bucket = [];
        obstacleGrid.set(key, bucket);
      }
      bucket.push(entry);
    }
  }

  function registerSingleObstacle(x, y, z, radius, height, kind) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const entry = {
      x,
      y: Number.isFinite(y) ? y : 0,
      z,
      radius: Number.isFinite(radius) && radius > 0 ? radius : 0.35,
      height: Number.isFinite(height) && height > 0 ? height : 1.0,
      kind: kind || 'rock',
    };
    allObstacles.push(entry);
    if (entry.radius > maxObstacleRadius) maxObstacleRadius = entry.radius;
    const cx = Math.floor(entry.x * OBSTACLE_CELL_INV);
    const cz = Math.floor(entry.z * OBSTACLE_CELL_INV);
    const key = obstacleCellKey(cx, cz);
    let bucket = obstacleGrid.get(key);
    if (!bucket) {
      bucket = [];
      obstacleGrid.set(key, bucket);
    }
    bucket.push(entry);
  }

  function getNearbyObstacles(x, z, searchRadius = 3.5, outArray) {
    const out = outArray || [];
    out.length = 0;
    if (!Number.isFinite(x) || !Number.isFinite(z) || allObstacles.length === 0) {
      return out;
    }
    const r = Number.isFinite(searchRadius) && searchRadius > 0 ? searchRadius : 3.5;
    const pad = r + maxObstacleRadius;
    const minCx = Math.floor((x - pad) * OBSTACLE_CELL_INV);
    const maxCx = Math.floor((x + pad) * OBSTACLE_CELL_INV);
    const minCz = Math.floor((z - pad) * OBSTACLE_CELL_INV);
    const maxCz = Math.floor((z + pad) * OBSTACLE_CELL_INV);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = obstacleGrid.get(obstacleCellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const obs = bucket[i];
          const dx = obs.x - x;
          const dz = obs.z - z;
          const hitR = r + obs.radius;
          if (dx * dx + dz * dz <= hitR * hitR) {
            out.push(obs);
          }
        }
      }
    }
    return out;
  }

  function addGateCohesionTrim(z, width = 5.2, height = 3.65, labelPrefix = 'Gate') {
    const c = getTrackCenterAtZ(z);
    const baseY = getBaseTerrainHeight(c.cx, z);
    const cosY = Math.cos(c.yaw) || 1;
    const rotY = Math.abs(cosY) < 0.01 ? 0 : c.yaw;
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const halfW = width * 0.5;

    const gateGroup = new THREE.Group();
    gateGroup.name = `${labelPrefix}_CohesionTrim_${z}`;

    const stripGeo = new THREE.BoxGeometry(width + 0.25, 0.16, 0.20);
    const whiteBarGeo = new THREE.BoxGeometry(width + 0.05, 0.08, 0.22);
    const pillarGeo = new THREE.BoxGeometry(0.24, height + 0.18, 0.24);
    const collarGeo = new THREE.BoxGeometry(0.30, 0.22, 0.30);
    disposables.geometries.push(stripGeo, whiteBarGeo, pillarGeo, collarGeo);

    const topRose = new THREE.Mesh(stripGeo, roseAccentMat);
    topRose.position.set(0, height, 0);
    gateGroup.add(topRose);

    const topWhite = new THREE.Mesh(whiteBarGeo, whiteTrimMat);
    topWhite.position.set(0, height - 0.14, 0);
    gateGroup.add(topWhite);

    for (const side of [-1, 1]) {
      const px = side * halfW;
      const pillar = new THREE.Mesh(pillarGeo, graphiteMat);
      pillar.position.set(px, height * 0.5, 0);
      gateGroup.add(pillar);

      const roseCollarHigh = new THREE.Mesh(collarGeo, roseAccentMat);
      roseCollarHigh.position.set(px, height * 0.72, 0);
      gateGroup.add(roseCollarHigh);

      const whiteCollarMid = new THREE.Mesh(collarGeo, whiteTrimMat);
      whiteCollarMid.position.set(px, height * 0.58, 0);
      gateGroup.add(whiteCollarMid);

      const gx = c.cx + px * cosR;
      const gz = z - px * sinR;
      const gy = getBaseTerrainHeight(gx, gz);
      colliders.push({
        x: gx,
        z: gz,
        radius: 0.24,
        height: height + 0.18,
        groundY: gy,
        kind: 'gate_post',
      });
      registerSingleObstacle(gx, gy, gz, 0.26, height + 0.18, 'wood_post');
    }

    gateGroup.position.set(c.cx, baseY - 0.05, z);
    gateGroup.rotation.y = rotY;
    featuresGroup.add(gateGroup);
  }

  // Start Gate
  const startGatePlaced = placeOnTerrain(gateVars.startFinishArch, startGateZ, 0, { yOffset: -0.05 });
  if (startGatePlaced) {
    applyStartFinishCohesion(THREE, startGatePlaced.obj, disposables.materials, accentHex);
  }
  addGateCohesionTrim(startGateZ, 5.2, 3.65, 'Sector01Start');
  placeOnTerrain(signVars.trailheadRestRack, startGateZ + 1.5, 4.6, {
    yaw: getTrackCenterAtZ(startGateZ).yaw - Math.PI * 0.42,
    yOffset: -0.03,
  });

  // Pump-Track Rhythm Roller sector bollards
  if (pumpRollers.length > 0) {
    const socketGeo = new THREE.CylinderGeometry(0.044, 0.068, 0.26, 10);
    const shaftGeo = new THREE.CylinderGeometry(0.021, 0.028, 0.78, 10);
    const bandWhiteGeo = new THREE.CylinderGeometry(0.0245, 0.0249, 0.042, 10);
    const bandRoseGeo = new THREE.CylinderGeometry(0.0235, 0.0241, 0.068, 10);
    disposables.geometries.push(socketGeo, shaftGeo, bandWhiteGeo, bandRoseGeo);

    for (const rz of pumpRollers) {
      const rc = getTrackCenterAtZ(rz);
      const cosY = Math.cos(rc.yaw) || 1;
      for (const side of [-1, 1]) {
        const mx = rc.cx + (side * (rc.halfWidth + 0.35)) / cosY;
        const my = getBaseTerrainHeight(mx, rz);
        const bollard = new THREE.Group();
        bollard.name = `RollerSectorBollard_${rz}_${side < 0 ? 'L' : 'R'}`;
        bollard.position.set(mx, my, rz);

        const socket = new THREE.Mesh(socketGeo, graphiteMat);
        socket.position.y = -0.05;
        bollard.add(socket);

        const shaft = new THREE.Mesh(shaftGeo, graphiteMat);
        shaft.position.y = 0.45;
        bollard.add(shaft);

        const bandLow = new THREE.Mesh(bandWhiteGeo, whiteTrimMat);
        bandLow.position.y = 0.56;
        bollard.add(bandLow);

        const bandRose = new THREE.Mesh(bandRoseGeo, roseAccentMat);
        bandRose.position.y = 0.66;
        bollard.add(bandRose);

        const bandHigh = new THREE.Mesh(bandWhiteGeo, whiteTrimMat);
        bandHigh.position.y = 0.75;
        bollard.add(bandHigh);

        featuresGroup.add(bollard);
      }
    }
  }

  // Kickers + warning signs
  for (let i = 0; i < kickerFrames.length; i++) {
    const frame = kickerFrames[i];
    const hScale = clamp(frame.height / 1.28, 0.78, 1.35);
    placeOnTerrain(jumpVars.kickerRamp, frame.cz, 0, {
      yOverride: frame.baseY - 0.04,
      yaw: frame.yaw,
      rotX: Math.atan(frame.slope) * -0.35,
      scale: { x: 1.07, y: 0.92 * hScale, z: 1.273 },
    });

    const lipGeo = new THREE.BoxGeometry(frame.halfWidth * 2.0, 0.06, 0.14);
    const lipMesh = new THREE.Mesh(lipGeo, roseAccentMat);
    const lipZ = frame.cz + frame.halfLen * frame.cosY;
    const lipX = frame.cx + frame.halfLen * frame.sinY;
    const lipTopY = frame.baseY - 0.04 + evalKickerLocalY(frame.halfLen, frame.height) + frame.halfLen * frame.slope * 0.35;
    lipMesh.position.set(lipX, lipTopY - 0.02, lipZ);
    lipMesh.rotation.y = frame.yaw;
    featuresGroup.add(lipMesh);
    disposables.geometries.push(lipGeo);

    const gapSignC = getTrackCenterAtZ(frame.signZ);
    const signSide = (i % 2 === 0 ? -1 : 1) * (gapSignC.halfWidth + 0.68);
    const gapSignProto = signVars.featureSignGap || signVars.dangerTrailSign;
    const signPlaced = placeOnTerrain(gapSignProto, frame.signZ, signSide, {
      yaw: gapSignC.yaw + Math.PI + (signSide < 0 ? -0.15 : 0.15),
    });
    if (signPlaced) {
      applySignTimberBacking(signPlaced.obj);
      registerSingleObstacle(signPlaced.x, signPlaced.y, signPlaced.z, 0.20, 2.0, 'sign');
    }

    // Landing zone markers flanking sweet-spot at +11m and +19m past each kicker
    if (signVars.landingZoneMarker) {
      for (const dz of [11, 19]) {
        const mz = frame.cz + dz;
        const mc = getTrackCenterAtZ(mz);
        const edgeLat = mc.halfWidth + 0.15;
        for (const side of [-1, 1]) {
          placeOnTerrain(signVars.landingZoneMarker, mz, side * edgeLat, {
            yaw: mc.yaw + Math.PI + side * 0.10,
          });
        }
      }
    }
  }

  // North-Shore Wooden Bridge + approach sign
  placeOnTerrain(bridgeVars.northShoreBridge, BRIDGE_ZONE.zCenter, 0, {
    yOverride: bridgeFrame.baseY,
    yaw: bridgeFrame.yaw,
    rotX: Math.atan(bridgeFrame.deckSlope) * -1,
    scale: { x: bridgeFrame.halfWidth / 0.90, y: 1, z: bridgeFrame.halfLen / 3.2 },
  });
  // Register wooden bridge side railings / beams spaced ~1.4m along left & right edges
  {
    const railLat = bridgeFrame.halfWidth + 0.15;
    const railSpacing = 1.4;
    const railCos = Math.cos(bridgeFrame.yaw);
    const railSin = Math.sin(bridgeFrame.yaw);
    for (let lz = -bridgeFrame.halfLen; lz <= bridgeFrame.halfLen + 0.01; lz += railSpacing) {
      const clampedLz = Math.min(lz, bridgeFrame.halfLen);
      for (const side of [-1, 1]) {
        const lx = side * railLat;
        const wx = bridgeFrame.cx + lx * railCos + clampedLz * railSin;
        const wz = bridgeFrame.cz - lx * railSin + clampedLz * railCos;
        const wy = bridgeFrame.baseY + clampedLz * bridgeFrame.deckSlope;
        registerSingleObstacle(wx, wy, wz, 0.22, 1.05, 'wood_rail');
      }
    }
  }
  {
    const bridgeSignZ = Math.max(START_Z + 8, BRIDGE_ZONE.signZ ?? BRIDGE_ZONE.zCenter - 36);
    const bridgeSignC = getTrackCenterAtZ(bridgeSignZ);
    const bridgeSignSide = bridgeSignC.halfWidth + 0.68;
    const bridgeSignProto = signVars.featureSignBridge || signVars.dangerTrailSign;
    const bridgeSignPlaced = placeOnTerrain(bridgeSignProto, bridgeSignZ, bridgeSignSide, {
      yaw: bridgeSignC.yaw + Math.PI + 0.15,
    });
    if (bridgeSignPlaced) {
      applySignTimberBacking(bridgeSignPlaced.obj);
      registerSingleObstacle(bridgeSignPlaced.x, bridgeSignPlaced.y, bridgeSignPlaced.z, 0.20, 2.0, 'sign');
    }
  }

  // Wooden Drop / Step-Down + warning sign
  {
    const dropGroup = new THREE.Group();
    dropGroup.name = 'WoodenDropStepDown';
    const plankCount = 16;
    const deckWidth = woodDropFrame.halfWidth * 2.0;
    const deckLen = woodDropFrame.length;
    const plankDepth = (deckLen / plankCount) * 0.90;
    const plankGeo = new THREE.BoxGeometry(deckWidth, 0.08, plankDepth);
    const curbGeo = new THREE.BoxGeometry(0.11, 0.14, deckLen / plankCount);
    disposables.geometries.push(plankGeo, curbGeo);

    for (let i = 0; i < plankCount; i++) {
      const t = (i + 0.5) / plankCount;
      const lz = -woodDropFrame.halfLen + t * deckLen;
      const ly = evalWoodDropLocalY(lz) + lz * woodDropFrame.slope * 0.35;
      const slopeLocal = evalWoodDropLocalSlope(lz) + woodDropFrame.slope * 0.35;

      const plank = new THREE.Mesh(plankGeo, i === plankCount - 1 ? roseAccentMat : timberMat);
      plank.position.set(0, ly - 0.04, lz);
      plank.rotation.x = -Math.atan(slopeLocal);
      dropGroup.add(plank);

      for (const side of [-1, 1]) {
        const curb = new THREE.Mesh(curbGeo, darkTimberMat);
        curb.position.set(side * (woodDropFrame.halfWidth - 0.055), ly + 0.04, lz);
        curb.rotation.x = -Math.atan(slopeLocal);
        dropGroup.add(curb);
      }
    }

    const postGeo = new THREE.BoxGeometry(0.16, 1.45, 0.16);
    disposables.geometries.push(postGeo);
    const dropCos = Math.cos(woodDropFrame.yaw);
    const dropSin = Math.sin(woodDropFrame.yaw);
    for (const lz of [0.1, 1.95]) {
      const ly = evalWoodDropLocalY(lz) + lz * woodDropFrame.slope * 0.35;
      for (const side of [-1, 1]) {
        const lx = side * (woodDropFrame.halfWidth - 0.22);
        const post = new THREE.Mesh(postGeo, darkTimberMat);
        post.position.set(lx, ly - 0.78, lz);
        dropGroup.add(post);
        // Register wooden drop support post in world space
        const wx = woodDropFrame.cx + lx * dropCos + lz * dropSin;
        const wz = woodDropFrame.cz - lx * dropSin + lz * dropCos;
        registerSingleObstacle(wx, woodDropFrame.baseY + ly - 1.5, wz, 0.20, 1.55, 'wood_post');
      }
    }

    dropGroup.position.set(woodDropFrame.cx, woodDropFrame.baseY - 0.04, woodDropFrame.cz);
    dropGroup.rotation.y = woodDropFrame.yaw;
    featuresGroup.add(dropGroup);

    const dropSignZ = Math.max(START_Z + 8, woodDropCfg.signZ ?? DROP_ZONE.zCenter - 36);
    const dropSignC = getTrackCenterAtZ(dropSignZ);
    const dropSignProto = signVars.featureSignDrop || signVars.dangerTrailSign;
    const woodDropSignPlaced = placeOnTerrain(dropSignProto, dropSignZ, -(dropSignC.halfWidth + 0.68), {
      yaw: dropSignC.yaw + Math.PI - 0.16,
    });
    if (woodDropSignPlaced) {
      applySignTimberBacking(woodDropSignPlaced.obj);
      registerSingleObstacle(woodDropSignPlaced.x, woodDropSignPlaced.y, woodDropSignPlaced.z, 0.20, 2.0, 'sign');
    }

    // Landing zone markers flanking sweet-spot at +11m and +19m past wooden drop
    if (signVars.landingZoneMarker) {
      for (const dz of [11, 19]) {
        const mz = woodDropFrame.cz + dz;
        const mc = getTrackCenterAtZ(mz);
        const edgeLat = mc.halfWidth + 0.15;
        for (const side of [-1, 1]) {
          placeOnTerrain(signVars.landingZoneMarker, mz, side * edgeLat, {
            yaw: mc.yaw + Math.PI + side * 0.10,
          });
        }
      }
    }
  }

  // Rideable Wooden Wall-Ride
  {
    const wrPlaced = placeOnTerrain(
      wallVars.woodenWallRide,
      WALL_RIDE_ZONE.zCenter,
      wrOutsideSign * (wrCenter.halfWidth + 0.05),
      {
        yOffset: -0.06,
        yaw: wrCenter.yaw + (wrOutsideSign < 0 ? 0.08 : -0.08),
      }
    );
    if (wrPlaced) {
      applyCyberRoseAccent(THREE, wrPlaced.obj, {
        accentHex,
        strength: 0.48,
        emissiveIntensity: 0.25,
        namePattern: /trim|stripe|edge|tape|banner/i,
        disposablesMaterials: disposables.materials,
      });
    }

    const wrGroup = new THREE.Group();
    wrGroup.name = 'RideableWallRideDeck';
    const zSlices = 14;
    const latSlices = 5;
    const slatGeo = new THREE.BoxGeometry(0.48, 0.06, 1.65);
    const edgeGeo = new THREE.BoxGeometry(0.10, 0.09, 1.65);
    disposables.geometries.push(slatGeo, edgeGeo);

    for (let iz = 0; iz < zSlices; iz++) {
      const zMid = WALL_RIDE_ZONE.zMin + ((iz + 0.5) / zSlices) * (WALL_RIDE_ZONE.zMax - WALL_RIDE_ZONE.zMin);
      const c = getTrackCenterAtZ(zMid);
      const outSign = wrOutsideSign;
      const cosY = Math.cos(c.yaw) || 1;
      const startLat = c.halfWidth * 0.35;
      const endLat = c.halfWidth + 2.35;

      for (let il = 0; il < latSlices; il++) {
        const uLat = (il + 0.5) / latSlices;
        const sLat = outSign * lerp(startLat, endLat, uLat);
        const x = c.cx + sLat / cosY;
        const baseY = getBaseTerrainHeight(x, zMid);
        const wrSurf = evalWallRideSurface(x, zMid, c, sLat, baseY);
        if (!wrSurf) continue;

        const mesh = new THREE.Mesh(
          il === latSlices - 1 ? edgeGeo : slatGeo,
          il === latSlices - 1 ? roseAccentMat : timberMat
        );
        mesh.position.set(x, wrSurf.y - 0.025, zMid);
        mesh.rotation.set(0, c.yaw, wrSurf.bankAngle);
        wrGroup.add(mesh);
      }
    }
    featuresGroup.add(wrGroup);

    const wallSignZ = Math.max(START_Z + 8, WALL_RIDE_ZONE.signZ ?? WALL_RIDE_ZONE.zCenter - 36);
    const wallSignC = getTrackCenterAtZ(wallSignZ);
    const wallSignSide = wrOutsideSign * (wallSignC.halfWidth + 0.68);
    const wallSignProto = signVars.featureSignWall || signVars.dangerTrailSign;
    const wallSignPlaced = placeOnTerrain(wallSignProto, wallSignZ, wallSignSide, {
      yaw: wallSignC.yaw + Math.PI + (wallSignSide < 0 ? -0.15 : 0.15),
    });
    if (wallSignPlaced) {
      applySignTimberBacking(wallSignPlaced.obj);
      registerSingleObstacle(wallSignPlaced.x, wallSignPlaced.y, wallSignPlaced.z, 0.20, 2.0, 'sign');
    }
  }

  // Multi-Split A-Line / B-Line Zones: fork signage, median island dividers, landing markers & breakaway A-Line gates
  const splitRockColliderList = [];
  {
    const splitGroup = new THREE.Group();
    splitGroup.name = 'ProSafeLineSplitMarkers';
    const proGatePostGeo = new THREE.CylinderGeometry(0.038, 0.046, 2.38, 8);
    const proGateBarGeo = new THREE.BoxGeometry(2.35, 0.12, 0.09);
    const proGateRoseStripGeo = new THREE.BoxGeometry(2.31, 0.048, 0.102);
    const lipStripGeo = new THREE.BoxGeometry(2.25, 0.06, 0.14);
    disposables.geometries.push(
      proGatePostGeo,
      proGateBarGeo,
      proGateRoseStripGeo,
      lipStripGeo
    );

    for (let si = 0; si < SPLIT_ZONES.length; si++) {
      const sz = SPLIT_ZONES[si];
      const splitSpan = Math.max(1, sz.zMax - sz.zMin);

      // Entry fork sign at z = zMin + 5, sLat = 0 facing oncoming rider
      const forkZ = sz.zMin + 5;
      const forkC = getTrackCenterAtZ(forkZ);
      const forkProto = sz.aLineSide > 0
        ? (signVars.splitForkSignLeft || signVars.dangerTrailSign)
        : (signVars.splitForkSignRight || signVars.dangerTrailSign);
      const forkPlaced = placeOnTerrain(forkProto, forkZ, 0, {
        yaw: forkC.yaw + Math.PI,
      });
      if (forkPlaced) {
        applySignTimberBacking(forkPlaced.obj);
        registerSingleObstacle(forkPlaced.x, forkPlaced.y, forkPlaced.z, 0.20, 2.0, 'sign');
      }

      // Median island crest: 2-3 weathered grey granite boulders with colliders + mossy log / grass tufts
      const islandBoulderFracs = [0.28, 0.52, 0.74];
      for (let bi = 0; bi < islandBoulderFracs.length; bi++) {
        const bz = sz.zMin + splitSpan * islandBoulderFracs[bi];
        const bc = getTrackCenterAtZ(bz);
        const bLat = (bi % 2 === 0 ? -0.10 : 0.10);
        const sc = 0.58 + (bi === 1 ? 0.14 : 0.02);
        const bPlaced = placeOnTerrain(rockVars.mossyBoulder, bz, bLat, {
          yOffset: -0.14 * sc,
          yaw: bc.yaw + rng() * Math.PI * 2,
          scale: sc,
        });
        const bx = bPlaced ? bPlaced.x : bc.cx + bLat / (Math.cos(bc.yaw) || 1);
        const by = bPlaced ? bPlaced.y : getBaseTerrainHeight(bx, bz);
        if (bPlaced) {
          colliders.push({
            x: bPlaced.x,
            z: bz,
            radius: 0.72 * sc,
            height: 1.25 * sc,
            groundY: bPlaced.y,
            kind: 'boulder',
          });
        }
        registerSingleObstacle(bx, by, bz, 0.75 * sc, 1.25 * sc, 'rock');
      }

      // Grass tufts & mossy log along median island crest
      if (foliageVars.alpineGrassClump) {
        for (const gf of [0.21, 0.36, 0.45, 0.62, 0.68, 0.81]) {
          const gz = sz.zMin + splitSpan * gf;
          const gc = getTrackCenterAtZ(gz);
          placeOnTerrain(foliageVars.alpineGrassClump, gz, (rng() - 0.5) * 0.55, {
            yOffset: -0.04,
            yaw: gc.yaw + rng() * Math.PI * 2,
            scale: 0.78 + rng() * 0.35,
            castShadow: false,
          });
        }
      }
      if (foliageVars.mossyFallenLog) {
        const logZ = sz.zMin + splitSpan * 0.40;
        const lc = getTrackCenterAtZ(logZ);
        const logPlaced = placeOnTerrain(foliageVars.mossyFallenLog, logZ, 0, {
          yOffset: -0.08,
          yaw: lc.yaw + 0.08,
          scale: 0.68,
        });
        const lx = logPlaced ? logPlaced.x : lc.cx;
        const ly = logPlaced ? logPlaced.y : getBaseTerrainHeight(lx, logZ);
        registerSingleObstacle(lx, ly, logZ, 0.48, 0.65, 'log');
      }

      // Flexible breakaway A-Line overhead gates at entry and exit
      for (const gf of [0.18, 0.82]) {
        const pz = sz.zMin + splitSpan * gf;
        const c = getTrackCenterAtZ(pz);
        const cosY = Math.cos(c.yaw) || 1;
        const gx = c.cx + (sz.aLineSide * 2.15) / cosY;
        const gy = getBaseTerrainHeight(gx, pz);
        const pGate = new THREE.Group();
        pGate.name = `ProLineGate_${sz.id}_${Math.round(pz)}`;
        pGate.userData.flexible = true;
        const crossBar = new THREE.Mesh(proGateBarGeo, graphiteMat);
        crossBar.position.set(0, 2.34, 0);
        pGate.add(crossBar);
        const roseStrip = new THREE.Mesh(proGateRoseStripGeo, roseAccentMat);
        roseStrip.position.set(0, 2.34, 0);
        pGate.add(roseStrip);
        for (const gs of [-1, 1]) {
          const gPost = new THREE.Mesh(proGatePostGeo, graphiteMat);
          gPost.position.set(gs * 1.12, 1.19, 0);
          pGate.add(gPost);
        }
        pGate.position.set(gx, gy - 0.04, pz);
        pGate.rotation.y = c.yaw;
        splitGroup.add(pGate);
      }

      // Kind-specific A-Line props & markers
      if (sz.kind === 'gap_kicker') {
        const lipZ = sz.zMin + splitSpan * 0.34;
        const lc = getTrackCenterAtZ(lipZ);
        const cosY = Math.cos(lc.yaw) || 1;
        const lipX = lc.cx + (sz.aLineSide * 2.15) / cosY;
        const lipY = getBaseTerrainHeight(lipX, lipZ);
        const lipMesh = new THREE.Mesh(lipStripGeo, roseAccentMat);
        lipMesh.position.set(lipX, lipY + 0.02, lipZ);
        lipMesh.rotation.y = lc.yaw;
        splitGroup.add(lipMesh);

        // Landing zone markers flanking A-Line landing sweet-spot (+11m and +19m past lip)
        if (signVars.landingZoneMarker) {
          for (const dz of [11, 19]) {
            const mz = lipZ + dz;
            const mc = getTrackCenterAtZ(mz);
            const innerLat = sz.aLineSide * 1.05;
            const outerLat = sz.aLineSide * (mc.halfWidth + 0.10);
            placeOnTerrain(signVars.landingZoneMarker, mz, innerLat, {
              yaw: mc.yaw + Math.PI - sz.aLineSide * 0.08,
            });
            placeOnTerrain(signVars.landingZoneMarker, mz, outerLat, {
              yaw: mc.yaw + Math.PI + sz.aLineSide * 0.08,
            });
          }
        }
      } else if (sz.kind === 'rock_chute') {
        const slabFracs = [0.28, 0.42, 0.56, 0.72];
        for (let ri = 0; ri < slabFracs.length; ri++) {
          const rz = sz.zMin + splitSpan * slabFracs[ri];
          const rc = getTrackCenterAtZ(rz);
          const cosY = Math.cos(rc.yaw) || 1;
          const rLat = sz.aLineSide * (1.85 + (ri % 2 === 0 ? -0.35 : 0.42));
          const slabProto = ri % 2 === 0
            ? (rockVars.rockGardenSlab || rockVars.rootAndScreeCluster)
            : (rockVars.rootAndScreeCluster || rockVars.rockGardenSlab);
          const placed = placeOnTerrain(slabProto, rz, rLat, {
            yOffset: -0.18,
            yaw: rc.yaw + rng() * Math.PI * 2,
            scale: 0.85,
          });
          const rx = placed ? placed.x : rc.cx + rLat / cosY;
          const ry = placed ? placed.y : getBaseTerrainHeight(rx, rz);
          splitRockColliderList.push(rx, rz, 0.92, 0.16);
          // Register low hoppable rock-chute edges as physical obstacles
          registerSingleObstacle(rx, ry, rz, 0.46, 0.38, 'rock');
        }
      }

      // v36 A-Line Rock Step 3D asset (if provided in assetPack)
      if (aLineRockStepProto && (sz.aLineHasRockStep || sz.kind === 'rock_chute')) {
        const stepZ = sz.zMin + splitSpan * (sz.kind === 'rock_chute' ? 0.46 : 0.40);
        const sc = getTrackCenterAtZ(stepZ);
        const stepLat = sz.aLineSide * Math.min(1.85, sc.halfWidth * 0.68);
        const stepPlaced = placeOnTerrain(aLineRockStepProto, stepZ, stepLat, {
          yOffset: -0.06,
          yaw: sc.yaw,
          scale: 0.96,
        });
        if (stepPlaced) {
          stepPlaced.obj.name = `ALineRockStep_${sz.id}`;
        }
      }
    }

    featuresGroup.add(splitGroup);
  }
  splitRockColliders = new Float32Array(splitRockColliderList);

  // v36 Off-Camber Warning Stakes along outer (downhill) edge (~11m interval)
  const v36PlacedGroups = [];
  if (OFF_CAMBER_ZONES.length > 0 && offCamberStakeProto) {
    const ocGroup = new THREE.Group();
    ocGroup.name = 'OffCamberWarningStakes';
    for (let oi = 0; oi < OFF_CAMBER_ZONES.length; oi++) {
      const oc = OFF_CAMBER_ZONES[oi];
      const outerSign = oc.side >= 0 ? 1 : -1;
      const stepM = 11.0;
      for (let z = oc.zMin; z <= oc.zMax + 0.01; z += stepM) {
        const zUse = Math.min(z, oc.zMax);
        const c = getTrackCenterAtZ(zUse);
        const sLat = outerSign * (c.halfWidth + 0.38);
        const cosY = Math.cos(c.yaw) || 1;
        const x = c.cx + sLat / cosY;
        const y = getBaseTerrainHeight(x, zUse);
        const stake = safeClone(offCamberStakeProto);
        if (!stake) continue;
        stake.name = `OffCamberStake_${oc.id}_${Math.round(zUse)}`;
        stake.position.set(x, y - 0.04, zUse);
        stake.rotation.set(0, c.yaw + Math.PI, outerSign * -0.08);
        ocGroup.add(stake);
      }
    }
    featuresGroup.add(ocGroup);
    v36PlacedGroups.push(ocGroup);
  }

  // v36 Wet Root Crossing 3D assets (2-4 clones per zone, rotated by angleRad & slope-aligned)
  if (WET_ROOT_ZONES.length > 0 && wetRootProto) {
    const wrGroup = new THREE.Group();
    wrGroup.name = 'WetRootCrossings';
    const _vUp = new THREE.Vector3(0, 1, 0);
    const _vNorm = new THREE.Vector3();
    const _qYaw = new THREE.Quaternion();
    const _nScratch = { nx: 0, ny: 1, nz: 0 };

    for (let wi = 0; wi < WET_ROOT_ZONES.length; wi++) {
      const wr = WET_ROOT_ZONES[wi];
      const span = Math.max(1, wr.zMax - wr.zMin);
      const cloneCount = clamp(Math.round(span / 7.5), 2, 4);
      for (let ci = 0; ci < cloneCount; ci++) {
        const frac = (ci + 0.5) / cloneCount;
        const rz = wr.zMin + span * frac;
        const c = getTrackCenterAtZ(rz);
        const x = c.cx;
        const y = getBaseTerrainHeight(x, rz);
        const rootObj = safeClone(wetRootProto);
        if (!rootObj) continue;
        rootObj.name = `WetRootCrossing_${wr.id}_${ci}`;
        getTerrainNormalInto(x, rz, _nScratch);
        _vNorm.set(_nScratch.nx, _nScratch.ny, _nScratch.nz).normalize();
        _qYaw.setFromAxisAngle(_vUp, c.yaw + wr.angleRad);
        rootObj.quaternion.setFromUnitVectors(_vUp, _vNorm).multiply(_qYaw);
        rootObj.position.set(x, y - 0.012, rz);
        const widthScale = clamp((c.halfWidth * 1.95) / 3.2, 0.85, 1.35);
        rootObj.scale.set(widthScale, 1.0, 1.0);
        wrGroup.add(rootObj);
      }
    }
    featuresGroup.add(wrGroup);
    v36PlacedGroups.push(wrGroup);
  }

  // Final Step-Up Roller crest marker
  {
    const sc = getTrackCenterAtZ(finishStepUpZ);
    const crestWidth = sc.halfWidth * 1.5;
    const beamGeo = new THREE.BoxGeometry(crestWidth, 0.10, 0.28);
    const edgeLineGeo = new THREE.BoxGeometry(crestWidth - 0.18, 0.018, 0.055);
    disposables.geometries.push(beamGeo, edgeLineGeo);

    const crestGroup = new THREE.Group();
    crestGroup.name = 'FinalStepUpRollerCrest';
    crestGroup.add(new THREE.Mesh(beamGeo, darkTimberMat));
    const edgeLine = new THREE.Mesh(edgeLineGeo, roseAccentMat);
    edgeLine.position.set(0, 0.052, -0.09);
    crestGroup.add(edgeLine);
    crestGroup.position.set(sc.cx, getBaseTerrainHeight(sc.cx, finishStepUpZ) - 0.015, finishStepUpZ);
    crestGroup.rotation.y = sc.yaw;
    featuresGroup.add(crestGroup);
  }

  // Dynamic Rock Gardens (all cfg.features.rockGardens with 3D rock bumps + physical colliding boulders)
  for (let rgi = 0; rgi < rockGardenZones.length; rgi++) {
    const rg = rockGardenZones[rgi];
    const rgZ = rg.zCenter;
    const rgSignZ = Math.max(START_Z + 8, rg.signZ ?? rgZ - 36);
    const rgSignC = getTrackCenterAtZ(rgSignZ);
    const rgSignSide = (rgi % 2 === 0 ? 1 : -1) * (rgSignC.halfWidth + 0.68);
    const rgSignProto = signVars.featureSignRocks || signVars.dangerTrailSign;
    const rgSignPlaced = placeOnTerrain(rgSignProto, rgSignZ, rgSignSide, {
      yaw: rgSignC.yaw + Math.PI + (rgSignSide < 0 ? -0.15 : 0.15),
    });
    if (rgSignPlaced) {
      applySignTimberBacking(rgSignPlaced.obj);
      registerSingleObstacle(rgSignPlaced.x, rgSignPlaced.y, rgSignPlaced.z, 0.20, 2.0, 'sign');
    }
    const spanScale = clamp((rg.halfLen ?? 10) / 8.5, 0.85, 1.5);
    const slabOffsets = [
      { dz: -4.2 * spanScale, sLat: -0.95, sc: 0.92, ry: 0.4, radius: 1.05, bumpHeight: 0.16, obsH: 0.42 },
      { dz: -0.8 * spanScale, sLat: 0.88, sc: 1.02, ry: -0.6, radius: 1.18, bumpHeight: 0.19, obsH: 0.45 },
      { dz: 3.1 * spanScale, sLat: -0.65, sc: 0.90, ry: 1.2, radius: 1.02, bumpHeight: 0.15, obsH: 0.40 },
    ];
    for (const o of slabOffsets) {
      const sz = rgZ + o.dz;
      const sc = getTrackCenterAtZ(sz);
      const cosY = Math.cos(sc.yaw) || 1;
      const placed = placeOnTerrain(rockVars.rockGardenSlab, sz, o.sLat, {
        yOffset: -0.20,
        yaw: sc.yaw + o.ry,
        scale: o.sc,
      });
      const rx = placed ? placed.x : sc.cx + o.sLat / cosY;
      const ry = placed ? placed.y : getBaseTerrainHeight(rx, sz);
      rockGardenColliderList.push(rx, sz, o.radius * o.sc, o.bumpHeight);
      // Register as hoppable/dodgeable rock obstacle (height <= 0.45m, always leaves weaving clearance)
      registerSingleObstacle(rx, ry, sz, 0.42 * o.sc, o.obsH, 'rock');
    }
    // Edge-guarding boulders outside the clean weaving racing line (scales with difficultyLevel)
    const guardOffsets = DIFF_LEVEL >= 3
      ? [
          { dz: -5.2 * spanScale, side: 1, sc: 0.86 },
          { dz: -1.4 * spanScale, side: -1, sc: 0.92 },
          { dz: 2.8 * spanScale, side: 1, sc: 0.88 },
          { dz: 6.2 * spanScale, side: -1, sc: 0.82 },
        ]
      : DIFF_LEVEL === 2
        ? [
            { dz: -4.8 * spanScale, side: 1, sc: 0.84 },
            { dz: 1.8 * spanScale, side: -1, sc: 0.88 },
          ]
        : [
            { dz: -3.2 * spanScale, side: 1, sc: 0.78 },
          ];
    for (const g of guardOffsets) {
      const gz = rgZ + g.dz;
      const gc = getTrackCenterAtZ(gz);
      const cosY = Math.cos(gc.yaw) || 1;
      const gLat = g.side * Math.max(1.15, gc.halfWidth - 0.18);
      const placed = placeOnTerrain(rockVars.mossyBoulder || rockVars.rockGardenSlab, gz, gLat, {
        yOffset: -0.18 * g.sc,
        yaw: gc.yaw + rng() * Math.PI * 2,
        scale: g.sc,
      });
      const gx = placed ? placed.x : gc.cx + gLat / cosY;
      const gy = placed ? placed.y : getBaseTerrainHeight(gx, gz);
      registerSingleObstacle(gx, gy, gz, 0.56 * g.sc, 0.95 * g.sc, 'rock');
    }
    const rootOffsets = [
      { dz: -5.8 * spanScale, sLat: 1.25, sc: 0.86, radius: 0.88, bumpHeight: 0.09 },
      { dz: 1.4 * spanScale, sLat: -1.30, sc: 0.98, radius: 0.96, bumpHeight: 0.11 },
      { dz: 5.5 * spanScale, sLat: 1.15, sc: 0.84, radius: 0.86, bumpHeight: 0.085 },
    ];
    for (const o of rootOffsets) {
      const rz = rgZ + o.dz;
      const rc = getTrackCenterAtZ(rz);
      const cosY = Math.cos(rc.yaw) || 1;
      const placed = placeOnTerrain(rockVars.rootAndScreeCluster, rz, o.sLat, {
        yOffset: -0.14,
        yaw: rc.yaw + rng() * Math.PI * 2,
        scale: o.sc,
      });
      const rx = placed ? placed.x : rc.cx + o.sLat / cosY;
      rockGardenColliderList.push(rx, rz, o.radius * o.sc, o.bumpHeight);
    }
  }
  rockGardenColliders = new Float32Array(rockGardenColliderList);

  // Finish Arch
  const finishGatePlaced = placeOnTerrain(gateVars.startFinishArch, finishArchZ, 0, { yOffset: -0.05 });
  if (finishGatePlaced) {
    applyStartFinishCohesion(THREE, finishGatePlaced.obj, disposables.materials, accentHex);
  }
  addGateCohesionTrim(finishArchZ, 5.4, 3.65, 'FinishArch');

  // Checkpoints with Marshal Flags
  for (const cpZ of CHECKPOINTS) {
    const cpC = getTrackCenterAtZ(cpZ);
    const fl = placeOnTerrain(signVars.marshalCheckpointFlag, cpZ, -(cpC.halfWidth + 0.85), {
      yaw: cpC.yaw + 0.1,
    });
    const fr = placeOnTerrain(signVars.marshalCheckpointFlag, cpZ, cpC.halfWidth + 0.85, {
      yaw: cpC.yaw - 0.1,
    });
    if (fl) {
      applyCyberRoseAccent(THREE, fl.obj, {
        accentHex,
        strength: 0.62,
        emissiveIntensity: 0.30,
        namePattern: /flag|cloth|banner|pennant|tape/i,
        disposablesMaterials: disposables.materials,
      });
    }
    if (fr) {
      applyCyberRoseAccent(THREE, fr.obj, {
        accentHex,
        strength: 0.62,
        emissiveIntensity: 0.30,
        namePattern: /flag|cloth|banner|pennant|tape/i,
        disposablesMaterials: disposables.materials,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Automatic Red/White Chevron Corner Signs on Outside of Every Sharp Turn
  // -------------------------------------------------------------------------
  {
    const chevPostGeo = new THREE.BoxGeometry(0.08, 1.55, 0.08);
    const chevBoardGeo = new THREE.BoxGeometry(0.92, 0.46, 0.045);
    const chevStripeGeo = new THREE.BoxGeometry(0.18, 0.34, 0.055);
    disposables.geometries.push(chevPostGeo, chevBoardGeo, chevStripeGeo);

    const lastChevZByMinGap = 28;
    let lastChevZ = -999;

    for (let z = 36; z <= FINISH_Z - 26; z += 4) {
      if (z - lastChevZ < lastChevZByMinGap) continue;
      if (Math.abs(z - BRIDGE_ZONE.zCenter) < 12) continue;
      if (z >= DROP_ZONE.zMin - 6 && z <= DROP_ZONE.zMax + 10) continue;

      const cPrev = getTrackCenterAtZ(z - 4);
      const c = getTrackCenterAtZ(z);
      const cNext = getTrackCenterAtZ(z + 4);
      const ac = Math.abs(c.curvature);
      // Detect local curvature peaks above sharp-turn threshold
      if (ac > 0.0062 && ac >= Math.abs(cPrev.curvature) && ac >= Math.abs(cNext.curvature)) {
        const outsideSign = c.curvature >= 0 ? -1 : 1;
        const sLat = outsideSign * (c.halfWidth + 1.15);

        if (signVars.hairpinChevronBoard) {
          const chev = placeOnTerrain(signVars.hairpinChevronBoard, z, sLat, {
            yaw: c.yaw + Math.PI + (outsideSign < 0 ? -0.35 : 0.35),
          });
          if (chev) {
            applyCyberRoseAccent(THREE, chev.obj, {
              accentHex,
              strength: 0.42,
              emissiveIntensity: 0.22,
              namePattern: /arrow|chevron|board|sign|stripe/i,
              disposablesMaterials: disposables.materials,
            });
            applySignTimberBacking(chev.obj);
          }
        } else {
          // Crisp red/white procedural corner chevron fallback
          const cosY = Math.cos(c.yaw) || 1;
          const x = c.cx + sLat / cosY;
          const y = getBaseTerrainHeight(x, z);
          const cg = new THREE.Group();
          cg.name = `AutoCornerChevron_${z}`;
          const p = new THREE.Mesh(chevPostGeo, graphiteMat);
          p.position.y = 0.72;
          cg.add(p);
          const b = new THREE.Mesh(chevBoardGeo, whiteTrimMat);
          b.position.set(0, 1.32, 0.02);
          cg.add(b);
          for (const ox of [-0.24, 0, 0.24]) {
            const st = new THREE.Mesh(chevStripeGeo, chevronRedMat);
            st.position.set(ox, 1.32, 0.028);
            st.rotation.z = outsideSign < 0 ? -0.48 : 0.48;
            cg.add(st);
          }
          cg.position.set(x, y, z);
          cg.rotation.y = c.yaw + Math.PI + (outsideSign < 0 ? -0.35 : 0.35);
          featuresGroup.add(cg);
        }
        lastChevZ = z;
      }
    }
  }

  // -------------------------------------------------------------------------
  // 6. Forest Dressing & Colliders (scaled to track length & sceneryStyle)
  //    ZERO spectators / crowd props anywhere.
  // -------------------------------------------------------------------------
  const dressingGroup = new THREE.Group();
  dressingGroup.name = 'ForestDressing';
  rootGroup.add(dressingGroup);

  const lengthScale = clamp(COURSE_LENGTH / 720, 1.0, 2.8);
  const sceneryStyle = cfg.sceneryStyle || {};
  const treeDensity = sceneryStyle.treeDensity ?? 1.0;
  const boulderDensity = sceneryStyle.boulderDensity ?? 1.0;
  const undergrowthDensity = sceneryStyle.undergrowthDensity ?? 1.0;

  const treeProtos = [
    { proto: treeVars.heroPine, weight: 0.48, radius: 0.58, height: 14.0 },
    { proto: treeVars.mediumSpruce, weight: 0.52, radius: 0.46, height: 11.0 },
  ].filter((t) => Boolean(t.proto));

  function pickTree() {
    if (treeProtos.length === 0) return null;
    const r = rng();
    let acc = 0;
    for (const t of treeProtos) {
      acc += t.weight;
      if (r <= acc) return t;
    }
    return treeProtos[0];
  }

  function nearFeatureZone(z) {
    if (z < 12 || z > FINISH_Z + 8) return true;
    if (Math.abs(z - BRIDGE_ZONE.zCenter) < 6.5) return true;
    for (let i = 0; i < kickerFrames.length; i++) {
      const kz = kickerFrames[i].cz;
      if (z >= kz - 5.0 && z <= kz + 24.0) return true;
    }
    if (z >= DROP_ZONE.zMin - 5 && z <= DROP_ZONE.zMax + 14) return true;
    if (z >= WALL_RIDE_ZONE.zMin - 2 && z <= WALL_RIDE_ZONE.zMax + 2) return true;
    return false;
  }

  const NUM_INST_CHUNKS = 10;
  const instChunkSpan = Math.max(1, FINISH_Z / NUM_INST_CHUNKS);
  const instancedMeshesToDispose = [];
  const _instPos = new THREE.Vector3();
  const _instQuat = new THREE.Quaternion();
  const _instScale = new THREE.Vector3();
  const _instEuler = new THREE.Euler();
  const _instFinalMat = new THREE.Matrix4();
  const _instPartBox = new THREE.Box3();
  const _instChunkBox = new THREE.Box3();

  function getInstChunkIndex(z) {
    return clamp(Math.floor(z / instChunkSpan), 0, NUM_INST_CHUNKS - 1);
  }

  function extractProtoParts(proto, materialTransform = null) {
    if (!proto) return [];
    const parts = [];
    proto.updateMatrixWorld(true);
    const invProto = new THREE.Matrix4().copy(proto.matrixWorld).invert();
    proto.traverse((child) => {
      if (!child || !child.isMesh || !child.geometry || !child.material || Array.isArray(child.material)) return;
      if (!child.visible) return;
      const geo = child.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const localMatrix = new THREE.Matrix4().multiplyMatrices(invProto, child.matrixWorld);
      const mat = materialTransform ? materialTransform(child.material) : child.material;
      parts.push({
        geometry: geo,
        material: mat,
        localMatrix,
        renderOrder: child.renderOrder || 0,
        userData: child.userData || {},
      });
    });
    return parts;
  }

  function createInstancedBuckets(label) {
    /** @type {Map<string, { part: object, castShadow: boolean, receiveShadow: boolean, matrices: THREE.Matrix4[] }>} */
    const buckets = new Map();
    return {
      add(z, parts, instanceMatrix, castShadow, receiveShadow = true) {
        if (!parts || parts.length === 0) return;
        const chunkIdx = getInstChunkIndex(z);
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          const noShadow = !!(part.userData && part.userData.noShadow);
          const partCast = noShadow ? false : !!(castShadow && !(part.userData && part.userData.noCastShadow));
          const partRecv = noShadow ? false : !!receiveShadow;
          const key = `${chunkIdx}|${p}|${partCast ? 1 : 0}|${partRecv ? 1 : 0}|${part.material.uuid}`;
          let b = buckets.get(key);
          if (!b) {
            b = {
              chunkIdx,
              part,
              castShadow: partCast,
              receiveShadow: partRecv,
              noShadow,
              matrices: [],
            };
            buckets.set(key, b);
          }
          const finalMat = new THREE.Matrix4().multiplyMatrices(instanceMatrix, part.localMatrix);
          b.matrices.push(finalMat);
        }
      },
      flush(targetGroup) {
        for (const b of buckets.values()) {
          const count = b.matrices.length;
          if (count === 0) continue;
          const { part } = b;
          const inst = new THREE.InstancedMesh(part.geometry, part.material, count);
          inst.name = `${label}_c${b.chunkIdx}_${part.material.name || 'part'}`;
          inst.castShadow = b.castShadow;
          inst.receiveShadow = b.receiveShadow;
          inst.renderOrder = part.renderOrder || 0;
          if (b.noShadow) {
            inst.userData.noShadow = true;
          }
          _instChunkBox.makeEmpty();
          const baseBox = part.geometry.boundingBox;
          for (let i = 0; i < count; i++) {
            const m = b.matrices[i];
            inst.setMatrixAt(i, m);
            if (baseBox) {
              _instPartBox.copy(baseBox).applyMatrix4(m);
              _instChunkBox.union(_instPartBox);
            }
          }
          inst.instanceMatrix.needsUpdate = true;
          if (!_instChunkBox.isEmpty()) {
            inst.boundingBox = _instChunkBox.clone();
            inst.boundingSphere = _instChunkBox.getBoundingSphere(new THREE.Sphere());
          } else {
            inst.computeBoundingBox();
            inst.computeBoundingSphere();
          }
          inst.frustumCulled = true;
          targetGroup.add(inst);
          instancedMeshesToDispose.push(inst);
        }
        buckets.clear();
      },
    };
  }

  // Shared Z-chunked Ground Contact Shadow AO layer (zero shadow-map cost)
  const _upVec = new THREE.Vector3(0, 1, 0);
  const _slopeNormalVec = new THREE.Vector3();
  const _yawQuat = new THREE.Quaternion();
  const _identityMat4 = new THREE.Matrix4();
  const CONTACT_AO_LIFT = 0.025;
  const CONTACT_AO_SCALE = 1.15;

  const contactAOTex = createContactAOTexture(THREE, 64);
  if (contactAOTex) disposables.textures.push(contactAOTex);
  const contactAOGeo = new THREE.CircleGeometry(1.0, 16);
  contactAOGeo.rotateX(-Math.PI / 2);
  contactAOGeo.computeBoundingBox();
  const contactAOMat = new THREE.MeshBasicMaterial({
    map: contactAOTex || null,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  disposables.geometries.push(contactAOGeo);
  disposables.materials.push(contactAOMat);

  const groundContactAOParts = [{
    geometry: contactAOGeo,
    material: contactAOMat,
    localMatrix: _identityMat4,
    renderOrder: 0,
    userData: { noShadow: true },
  }];
  const groundContactAOBuckets = createInstancedBuckets('GroundContactAOInst');

  function addGroundContactAO(z, x, y, nx, ny, nz, radiusX, radiusZ = radiusX, yaw = 0) {
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq > 1e-8) {
      _slopeNormalVec.set(nx, ny, nz).normalize();
    } else {
      _slopeNormalVec.set(0, 1, 0);
    }
    _instPos.set(
      x + _slopeNormalVec.x * CONTACT_AO_LIFT,
      y + _slopeNormalVec.y * CONTACT_AO_LIFT,
      z + _slopeNormalVec.z * CONTACT_AO_LIFT
    );
    _instQuat.setFromUnitVectors(_upVec, _slopeNormalVec);
    if (yaw !== 0) {
      _yawQuat.setFromAxisAngle(_upVec, yaw);
      _instQuat.multiply(_yawQuat);
    }
    _instScale.set(radiusX, 1, radiusZ);
    _instFinalMat.compose(_instPos, _instQuat, _instScale);
    groundContactAOBuckets.add(z, groundContactAOParts, _instFinalMat, false, false);
  }

  // Cache extracted prototype parts
  const treePartsMap = new Map();
  for (const t of treeProtos) {
    treePartsMap.set(t.proto, extractProtoParts(t.proto));
  }
  const treeInstBuckets = createInstancedBuckets('TreeInst');

  const targetTrees = options.treeCount ?? Math.min(320, Math.round(98 * lengthScale * treeDensity));
  let placedTrees = 0;
  let crashPadsPlaced = 0;
  const maxAttempts = targetTrees * 4;
  for (let i = 0; i < maxAttempts && placedTrees < targetTrees; i++) {
    const z = 12 + rng() * (FINISH_Z - 14);
    if (nearFeatureZone(z)) continue;
    const c = getTrackCenterAtZ(z);
    const side = rng() < 0.5 ? -1 : 1;
    const minTreeDist = Math.max(5.0, c.halfWidth + 2.45);
    const absDist = minTreeDist + Math.pow(rng(), 0.85) * 34.0;
    const sLat = side * absDist;
    const cosY = Math.cos(c.yaw) || 1;
    const x = c.cx + sLat / cosY;
    const y = getBaseTerrainHeight(x, z);

    const pick = pickTree();
    if (!pick) break;
    const sc = 0.82 + rng() * 0.48;
    const yaw = rng() * Math.PI * 2;
    _instPos.set(x, y - 0.12, z);
    _instEuler.set(0, yaw, 0);
    _instQuat.setFromEuler(_instEuler);
    _instScale.setScalar(sc);
    _instFinalMat.compose(_instPos, _instQuat, _instScale);
    treeInstBuckets.add(z, treePartsMap.get(pick.proto), _instFinalMat, absDist < 18, true);
    placedTrees++;

    if (absDist <= 18.0) {
      const tn = getTerrainNormal(x, z);
      const trunkAORadius = pick.radius * sc * CONTACT_AO_SCALE;
      addGroundContactAO(z, x, y, tn.nx, tn.ny, tn.nz, trunkAORadius);
      colliders.push({ x, z, radius: pick.radius * sc, height: pick.height * sc, groundY: y, kind: 'tree' });
    }

    if (crashPadsPlaced < 12 && absDist < 8.5 && Math.abs(c.curvature) > 0.008 && gateVars.treeCrashPad) {
      const pad = safeClone(gateVars.treeCrashPad);
      if (pad) {
        const lookZ = z - 2.2;
        const lookC = getTrackCenterAtZ(lookZ);
        pad.position.set(x, y + 0.05, z);
        pad.rotation.y = Math.atan2(lookC.cx - x, lookZ - z);
        applyCyberRoseAccent(THREE, pad, {
          accentHex,
          strength: 0.30,
          emissiveIntensity: 0.14,
          namePattern: /stripe|pad|band|trim/i,
          disposablesMaterials: disposables.materials,
        });
        dressingGroup.add(pad);
        crashPadsPlaced++;
      }
    }
  }
  treeInstBuckets.flush(dressingGroup);

  const boulderWarmTintCache = new Map();
  const _warmLoamTint = new THREE.Color(0xe8ecee);
  const boulderParts = rockVars.mossyBoulder
    ? extractProtoParts(rockVars.mossyBoulder, (srcMat) => {
        if (!srcMat || !srcMat.color) return srcMat;
        let tinted = boulderWarmTintCache.get(srcMat);
        if (!tinted) {
          tinted = srcMat.clone();
          tinted.color.multiply(_warmLoamTint);
          boulderWarmTintCache.set(srcMat, tinted);
          disposables.materials.push(tinted);
        }
        return tinted;
      })
    : [];
  const boulderInstBuckets = createInstancedBuckets('BoulderInst');

  const targetBoulders = options.boulderCount ?? Math.min(130, Math.round(36 * lengthScale * boulderDensity));
  for (let i = 0; i < targetBoulders; i++) {
    if (!rockVars.mossyBoulder) break;
    const z = 14 + rng() * (FINISH_Z - 20);
    if (nearFeatureZone(z)) continue;
    const c = getTrackCenterAtZ(z);
    const side = rng() < 0.5 ? -1 : 1;
    const minBoulderDist = Math.max(4.4, c.halfWidth + 1.95);
    const absDist = minBoulderDist + Math.pow(rng(), 0.9) * 30.0;
    const sLat = side * absDist;
    const cosY = Math.cos(c.yaw) || 1;
    const x = c.cx + sLat / cosY;
    const y = getBaseTerrainHeight(x, z);

    const bn = getTerrainNormal(x, z);
    _slopeNormalVec.set(bn.nx, bn.ny, bn.nz).normalize();
    const slopeSink = 0.08 + clamp((1.0 - _slopeNormalVec.y) * 0.8, 0.0, 0.30);

    const sc = 0.65 + rng() * 0.85;
    _instPos.set(x, y - 0.22 * sc - slopeSink, z);
    _instEuler.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    _instQuat.setFromEuler(_instEuler);
    _instScale.setScalar(sc);
    _instFinalMat.compose(_instPos, _instQuat, _instScale);
    boulderInstBuckets.add(z, boulderParts, _instFinalMat, absDist < 16, true);

    const boulderAORadius = 0.95 * sc * CONTACT_AO_SCALE;
    addGroundContactAO(z, x, y, _slopeNormalVec.x, _slopeNormalVec.y, _slopeNormalVec.z, boulderAORadius);

    if (absDist <= 18.0) {
      colliders.push({ x, z, radius: 0.95 * sc, height: 1.45 * sc, groundY: y, kind: 'boulder' });
    }
  }

  // Mid-slope embankment boulder clusters (1.8m..7.2m from track edge)
  // Small embedded outcrop/talus rocks using the same instanced bucket & zero colliders.
  const targetEmbankmentClusters = options.embankmentBoulderClusters ?? Math.min(48, Math.round(18 * lengthScale * boulderDensity));
  for (let i = 0; i < targetEmbankmentClusters && rockVars.mossyBoulder; i++) {
    const cz = 14 + (i / Math.max(1, targetEmbankmentClusters)) * (FINISH_Z - 24) + (rng() - 0.5) * 10;
    if (nearFeatureZone(cz)) continue;
    const c = getTrackCenterAtZ(cz);
    const side = i % 2 === 0 ? -1 : 1;
    const baseEdgeOffset = 1.8 + rng() * 5.4;
    const clusterSize = 2 + Math.floor(rng() * 2);
    for (let j = 0; j < clusterSize; j++) {
      const bz = clamp(cz + (rng() - 0.5) * 2.4, 12, FINISH_Z - 10);
      const edgeOffset = clamp(baseEdgeOffset + (rng() - 0.5) * 1.3, 1.8, 7.2);
      const bc = getTrackCenterAtZ(bz);
      const sLat = side * (bc.halfWidth + edgeOffset);
      const cosY = Math.cos(bc.yaw) || 1;
      const bx = bc.cx + sLat / cosY;
      const by = getBaseTerrainHeight(bx, bz);

      const bn = getTerrainNormal(bx, bz);
      _slopeNormalVec.set(bn.nx, bn.ny, bn.nz).normalize();
      const slopeSink = 0.08 + clamp((1.0 - _slopeNormalVec.y) * 0.8, 0.0, 0.30);

      const sc = 0.28 + rng() * 0.34;
      _instPos.set(bx, by - 0.32 * sc - slopeSink, bz);
      _instEuler.set((rng() - 0.5) * 0.32, rng() * Math.PI * 2, (rng() - 0.5) * 0.32);
      _instQuat.setFromEuler(_instEuler);
      _instScale.set(sc * (0.9 + rng() * 0.25), sc * (0.72 + rng() * 0.22), sc * (0.9 + rng() * 0.25));
      _instFinalMat.compose(_instPos, _instQuat, _instScale);
      boulderInstBuckets.add(bz, boulderParts, _instFinalMat, edgeOffset < 5.5, true);

      const boulderAORadius = 0.90 * sc * CONTACT_AO_SCALE;
      addGroundContactAO(bz, bx, by, _slopeNormalVec.x, _slopeNormalVec.y, _slopeNormalVec.z, boulderAORadius);
    }
  }
  boulderInstBuckets.flush(dressingGroup);

  const foliageProtos = [
    foliageVars.swordFern,
    foliageVars.alpineGrassClump,
    foliageVars.forestShrub,
    foliageVars.mossyFallenLog,
  ].filter(Boolean);
  const foliagePartsMap = new Map();
  for (const proto of foliageProtos) {
    foliagePartsMap.set(proto, extractProtoParts(proto));
  }
  const foliageInstBuckets = createInstancedBuckets('FoliageInst');

  const targetFoliage = options.foliageCount ?? Math.min(220, Math.round(68 * lengthScale * undergrowthDensity));
  for (let i = 0; i < targetFoliage && foliageProtos.length > 0; i++) {
    const z = 10 + (i / targetFoliage) * (FINISH_Z - 12) + (rng() - 0.5) * 8;
    const c = getTrackCenterAtZ(z);
    const side = i % 2 === 0 ? -1 : 1;
    const proto = foliageProtos[Math.floor(rng() * foliageProtos.length)];
    const isGrassClump = proto === foliageVars.alpineGrassClump;
    const isShrub = proto === foliageVars.forestShrub;
    const isLog = proto === foliageVars.mossyFallenLog;
    const absDist = isGrassClump
      ? c.halfWidth + 0.25 + rng() * 1.15
      : Math.max(2.9, c.halfWidth + 0.95) + rng() * 4.8;
    const sLat = side * absDist;
    const cosY = Math.cos(c.yaw) || 1;
    const x = c.cx + sLat / cosY;
    const y = getBaseTerrainHeight(x, z);

    const sc = 0.78 + rng() * 0.55;
    const yaw = rng() * Math.PI * 2;
    if (isLog) {
      const halfLen = 0.8 * Math.max(1.0, sc);
      const dx = Math.sin(yaw) * halfLen;
      const dz = Math.cos(yaw) * halfLen;
      const yA = getBaseTerrainHeight(x - dx, z - dz);
      const yB = getBaseTerrainHeight(x + dx, z + dz);
      const ln = getTerrainNormal(x, z);
      _slopeNormalVec.set(ln.nx, ln.ny, ln.nz).normalize();
      const slopeSink = 0.08 + clamp((1.0 - _slopeNormalVec.y) * 0.8, 0.0, 0.30);
      _yawQuat.setFromAxisAngle(_upVec, yaw);
      _instQuat.setFromUnitVectors(_upVec, _slopeNormalVec).multiply(_yawQuat);
      _instPos.set(x, Math.min(y, (yA + yB) * 0.5) - 0.14 - slopeSink, z);
      _instScale.setScalar(sc);
      _instFinalMat.compose(_instPos, _instQuat, _instScale);
      foliageInstBuckets.add(z, foliagePartsMap.get(proto), _instFinalMat, true, true);

      addGroundContactAO(
        z, x, y,
        _slopeNormalVec.x, _slopeNormalVec.y, _slopeNormalVec.z,
        0.58 * sc * CONTACT_AO_SCALE,
        1.22 * sc * CONTACT_AO_SCALE,
        yaw
      );
    } else {
      const fn = getTerrainNormal(x, z);
      _slopeNormalVec.set(fn.nx, fn.ny, fn.nz).normalize();
      const slopeSink = 0.08 + clamp((1.0 - _slopeNormalVec.y) * 0.8, 0.0, 0.30);
      _instPos.set(x, y - slopeSink, z);
      _instEuler.set(0, yaw, 0);
      _instQuat.setFromEuler(_instEuler);
      _instScale.setScalar(sc);
      _instFinalMat.compose(_instPos, _instQuat, _instScale);
      foliageInstBuckets.add(z, foliagePartsMap.get(proto), _instFinalMat, absDist < 8.5, true);

      const baseRadius = isShrub ? 0.78 : isGrassClump ? 0.44 : 0.62;
      addGroundContactAO(
        z, x, y,
        _slopeNormalVec.x, _slopeNormalVec.y, _slopeNormalVec.z,
        baseRadius * sc * CONTACT_AO_SCALE
      );
    }
  }

  // Denser mid-slope embankment undergrowth clusters (1.8m..7.2m from track edge)
  // Weighted toward swordFern and forestShrub on sloped banks; reuses existing instanced buckets.
  const bankUndergrowthPool = [
    foliageVars.swordFern,
    foliageVars.swordFern,
    foliageVars.forestShrub,
    foliageVars.forestShrub,
    foliageVars.alpineGrassClump,
  ].filter(Boolean);
  const targetMidSlopeClusters = options.midSlopeUndergrowthClusters ?? Math.min(95, Math.round(28 * lengthScale * undergrowthDensity));
  for (let i = 0; i < targetMidSlopeClusters && bankUndergrowthPool.length > 0; i++) {
    const cz = 12 + (i / Math.max(1, targetMidSlopeClusters)) * (FINISH_Z - 16) + (rng() - 0.5) * 9;
    if (nearFeatureZone(cz)) continue;
    const side = i % 2 === 0 ? -1 : 1;
    const baseEdgeOffset = 1.8 + rng() * 5.4;
    const patchSize = 2 + Math.floor(rng() * 2);
    for (let j = 0; j < patchSize; j++) {
      const proto = bankUndergrowthPool[Math.floor(rng() * bankUndergrowthPool.length)];
      const isGrassClump = proto === foliageVars.alpineGrassClump;
      const isShrub = proto === foliageVars.forestShrub;
      const pz = clamp(cz + (rng() - 0.5) * 3.0, 10, FINISH_Z - 6);
      const edgeOffset = clamp(baseEdgeOffset + (rng() - 0.5) * 1.4, 1.8, 7.2);
      const pc = getTrackCenterAtZ(pz);
      const sLat = side * (pc.halfWidth + edgeOffset);
      const cosY = Math.cos(pc.yaw) || 1;
      const px = pc.cx + sLat / cosY;
      const py = getBaseTerrainHeight(px, pz);

      const fn = getTerrainNormal(px, pz);
      _slopeNormalVec.set(fn.nx, fn.ny, fn.nz).normalize();
      const slopeSink = 0.08 + clamp((1.0 - _slopeNormalVec.y) * 0.8, 0.0, 0.30);

      const sc = isShrub ? 0.85 + rng() * 0.60 : isGrassClump ? 0.80 + rng() * 0.45 : 0.82 + rng() * 0.58;
      const yaw = rng() * Math.PI * 2;
      _instPos.set(px, py - slopeSink, pz);
      _instEuler.set(0, yaw, 0);
      _instQuat.setFromEuler(_instEuler);
      _instScale.setScalar(sc);
      _instFinalMat.compose(_instPos, _instQuat, _instScale);
      foliageInstBuckets.add(pz, foliagePartsMap.get(proto), _instFinalMat, edgeOffset < 5.5, true);

      const baseRadius = isShrub ? 0.78 : isGrassClump ? 0.44 : 0.62;
      addGroundContactAO(
        pz, px, py,
        _slopeNormalVec.x, _slopeNormalVec.y, _slopeNormalVec.z,
        baseRadius * sc * CONTACT_AO_SCALE
      );
    }
  }
  foliageInstBuckets.flush(dressingGroup);
  groundContactAOBuckets.flush(dressingGroup);

  featuresGroup.traverse((child) => {
    if (!child || !child.isMesh) return;
    const ud = child.userData;
    if (ud && ud.noShadow) return;
    const skipCast = ud && (ud.noCastShadow === true || ud._explicitCastShadowFalse === true);
    if (!skipCast) {
      child.castShadow = true;
    }
    child.receiveShadow = true;
  });

  // Sort colliders ascending by z for fast binary Z-window search
  colliders.sort((a, b) => a.z - b.z);

  // -------------------------------------------------------------------------
  // 7. Exact Physics Query API (ZERO per-frame allocations in sampleSurface / getGroundHeight)
  // -------------------------------------------------------------------------
  const _normalScratch = { nx: 0, ny: 1, nz: 0 };
  const _localScratch = { lx: 0, lz: 0 };
  const _wetRootScratch = {
    onWetRoot: false,
    wetRootSlip: 0,
    wetRootAngleRad: 0,
    rootBump: 0,
  };
  const _surfaceScratch = {
    y: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    surface: 'dirt',
    featureKind: 'none',
    bankAngle: 0,
    onTrack: true,
    halfWidth: BASE_HALF_WIDTH,
    distFromCenter: 0,
    trackYaw: 0,
    lineChoice: null,
    splitId: null,
    inLandingZone: false,
    caseZone01: 0,
    landingSlopeSin: 0,
    offCamberRad: 0,
    onWetRoot: false,
    wetRootSlip: 0,
    wetRootAngleRad: 0,
    rootBump: 0,
    onALine: false,
    aLineRisk: 0,
  };

  function worldToFeatureLocalInto(x, z, f, out) {
    const dx = x - f.cx;
    const dz = z - f.cz;
    out.lx = dx * f.cosY - dz * f.sinY;
    out.lz = dx * f.sinY + dz * f.cosY;
    return out;
  }

  function rotateLocalNormalToWorldInto(lnx, lny, lnz, yaw, out) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const nx = lnx * c + lnz * s;
    const nz = -lnx * s + lnz * c;
    const len = Math.sqrt(nx * nx + lny * lny + nz * nz) || 1;
    out.nx = nx / len;
    out.ny = lny / len;
    out.nz = nz / len;
    return out;
  }

  function sampleSurface(x, z, out = _surfaceScratch) {
    const xSafe = finiteOr(x, 0);
    const zSafe = finiteOr(z, 0);
    const center = projectClosestTrackPoint(xSafe, zSafe, _projScratchSurf);
    const sLat = center.sLat;
    const distFromCenter = center.dist;

    let y = getBaseTerrainHeight(xSafe, zSafe, _projScratchHeight);
    getTerrainNormalInto(xSafe, zSafe, _normalScratch);
    let nx = _normalScratch.nx;
    let ny = _normalScratch.ny;
    let nz = _normalScratch.nz;
    let bankAngle = center.bankAngle;
    let onTrack = distFromCenter <= center.halfWidth + SINGLETRACK_SHOULDER_MARGIN;
    let surface = onTrack ? 'dirt' : 'offtrack';
    let featureKind = 'none';

    if (onTrack) {
      for (let i = 0; i < rockGardenZones.length; i++) {
        const rz = rockGardenZones[i];
        if (center.z >= rz.zMin && center.z <= rz.zMax) {
          surface = 'rock';
          const bump = evalRockGardenMicroBump(xSafe, zSafe, center.halfWidth, sLat, rz, rockGardenColliders);
          if (bump !== 0) {
            const eps = 0.14;
            const bL = evalRockGardenMicroBump(xSafe - eps, zSafe, center.halfWidth, sLat - eps * center.nx, rz, rockGardenColliders);
            const bR = evalRockGardenMicroBump(xSafe + eps, zSafe, center.halfWidth, sLat + eps * center.nx, rz, rockGardenColliders);
            const bD = evalRockGardenMicroBump(xSafe, zSafe - eps, center.halfWidth, sLat - eps * center.nz, rz, rockGardenColliders);
            const bU = evalRockGardenMicroBump(xSafe, zSafe + eps, center.halfWidth, sLat + eps * center.nz, rz, rockGardenColliders);
            const hL = getBaseTerrainHeight(xSafe - eps, zSafe, _projScratchHeight) + bL;
            const hR = getBaseTerrainHeight(xSafe + eps, zSafe, _projScratchHeight) + bR;
            const hD = getBaseTerrainHeight(xSafe, zSafe - eps, _projScratchHeight) + bD;
            const hU = getBaseTerrainHeight(xSafe, zSafe + eps, _projScratchHeight) + bU;
            const gx = hL - hR;
            const gy = 2 * eps;
            const gz = hD - hU;
            const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
            y += bump;
            nx = gx / len;
            ny = gy / len;
            nz = gz / len;
          }
          break;
        }
      }

      if (surface === 'dirt') {
        const proRiskBump = evalProEdgeMicroBump(xSafe, zSafe, center.halfWidth, sLat, center.z);
        if (proRiskBump !== 0) {
          const eps = 0.14;
          const bL = evalProEdgeMicroBump(xSafe - eps, zSafe, center.halfWidth, sLat - eps * center.nx, center.z - eps * center.tx);
          const bR = evalProEdgeMicroBump(xSafe + eps, zSafe, center.halfWidth, sLat + eps * center.nx, center.z + eps * center.tx);
          const bD = evalProEdgeMicroBump(xSafe, zSafe - eps, center.halfWidth, sLat - eps * center.nz, center.z - eps * center.tz);
          const bU = evalProEdgeMicroBump(xSafe, zSafe + eps, center.halfWidth, sLat + eps * center.nz, center.z + eps * center.tz);
          const hL = getBaseTerrainHeight(xSafe - eps, zSafe, _projScratchHeight) + bL;
          const hR = getBaseTerrainHeight(xSafe + eps, zSafe, _projScratchHeight) + bR;
          const hD = getBaseTerrainHeight(xSafe, zSafe - eps, _projScratchHeight) + bD;
          const hU = getBaseTerrainHeight(xSafe, zSafe + eps, _projScratchHeight) + bU;
          const gx = hL - hR;
          const gy = 2 * eps;
          const gz = hD - hU;
          const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
          y += proRiskBump;
          nx = gx / len;
          ny = gy / len;
          nz = gz / len;
          surface = 'rock';
        }
      }
    }

    // Wooden Wall-Ride (zero-alloc inline check)
    if (zSafe >= WALL_RIDE_ZONE.zMin && zSafe <= WALL_RIDE_ZONE.zMax) {
      const outsideSign = wrOutsideSign;
      const sOut = sLat * outsideSign;
      const startLat = center.halfWidth * 0.35;
      const endLat = center.halfWidth + 2.35;
      if (sOut >= startLat && sOut <= endLat) {
        const uZ =
          smoothstep(WALL_RIDE_ZONE.zMin, WALL_RIDE_ZONE.zMin + 4.0, zSafe) *
          (1 - smoothstep(WALL_RIDE_ZONE.zMax - 4.0, WALL_RIDE_ZONE.zMax, zSafe));
        const uLat = clamp((sOut - startLat) / (endLat - startLat), 0, 1);
        const heightRise = Math.pow(uLat, 1.55) * 2.15 * uZ;
        const wrY = y + heightRise;
        if (wrY >= y - 0.05) {
          const bankMag = smoothstep(0.0, 0.85, uLat) * MAX_WALLRIDE_BANK * uZ;
          rotateLocalNormalToWorldInto(-outsideSign * Math.sin(bankMag), Math.cos(bankMag), 0, center.yaw, _normalScratch);
          y = wrY;
          nx = _normalScratch.nx;
          ny = _normalScratch.ny;
          nz = _normalScratch.nz;
          bankAngle = outsideSign * bankMag;
          surface = 'wallride';
          featureKind = 'wallride';
          onTrack = true;
        }
      }
    }

    // Kicker Ramps
    for (let i = 0; i < kickerFrames.length; i++) {
      const kf = kickerFrames[i];
      if (Math.abs(zSafe - kf.cz) > kf.halfLen + 3.0) continue;
      worldToFeatureLocalInto(xSafe, zSafe, kf, _localScratch);
      if (Math.abs(_localScratch.lx) <= kf.halfWidth && _localScratch.lz >= -kf.halfLen && _localScratch.lz <= kf.halfLen) {
        const rampY = kf.baseY - 0.04 + evalKickerLocalY(_localScratch.lz, kf.height) + _localScratch.lz * kf.slope * 0.35;
        if (rampY >= y - 0.15) {
          const dy_dlz = evalKickerLocalSlope(_localScratch.lz, kf.height) + kf.slope * 0.35;
          rotateLocalNormalToWorldInto(0, 1, -dy_dlz, kf.yaw, _normalScratch);
          y = rampY;
          nx = _normalScratch.nx;
          ny = _normalScratch.ny;
          nz = _normalScratch.nz;
          surface = 'wood';
          featureKind = 'kicker';
          onTrack = true;
        }
      }
    }

    // Wooden Drop takeoff deck
    if (Math.abs(zSafe - woodDropFrame.cz) <= woodDropFrame.halfLen + 3.0) {
      worldToFeatureLocalInto(xSafe, zSafe, woodDropFrame, _localScratch);
      if (
        Math.abs(_localScratch.lx) <= woodDropFrame.halfWidth &&
        _localScratch.lz >= -woodDropFrame.halfLen &&
        _localScratch.lz <= woodDropFrame.halfLen
      ) {
        const dropY =
          woodDropFrame.baseY - 0.04 + evalWoodDropLocalY(_localScratch.lz) + _localScratch.lz * woodDropFrame.slope * 0.35;
        if (dropY >= y - 0.15) {
          const dy_dlz = evalWoodDropLocalSlope(_localScratch.lz) + woodDropFrame.slope * 0.35;
          rotateLocalNormalToWorldInto(0, 1, -dy_dlz, woodDropFrame.yaw, _normalScratch);
          y = dropY;
          nx = _normalScratch.nx;
          ny = _normalScratch.ny;
          nz = _normalScratch.nz;
          surface = 'wood';
          featureKind = 'drop';
          onTrack = true;
        }
      }
    }

    // North-Shore Bridge deck
    if (Math.abs(zSafe - bridgeFrame.cz) <= bridgeFrame.halfLen + 4.0) {
      worldToFeatureLocalInto(xSafe, zSafe, bridgeFrame, _localScratch);
      if (
        Math.abs(_localScratch.lx) <= bridgeFrame.halfWidth &&
        _localScratch.lz >= -bridgeFrame.halfLen &&
        _localScratch.lz <= bridgeFrame.halfLen
      ) {
        const bridgeAssetScale = bridgeGetSurfaceY !== evalBridgeFallbackY ? (3.2 / bridgeFrame.halfLen) : 1;
        const localDeckY = finiteOr(bridgeGetSurfaceY(_localScratch.lz * bridgeAssetScale), evalBridgeFallbackY(_localScratch.lz));
        const deckY = bridgeFrame.baseY + localDeckY + _localScratch.lz * bridgeFrame.deckSlope;
        if (deckY >= y - 0.10) {
          const eps = 0.08;
          const dY =
            finiteOr(bridgeGetSurfaceY((_localScratch.lz + eps) * bridgeAssetScale), evalBridgeFallbackY(_localScratch.lz + eps)) -
            finiteOr(bridgeGetSurfaceY((_localScratch.lz - eps) * bridgeAssetScale), evalBridgeFallbackY(_localScratch.lz - eps));
          const slopeLocal = dY / (2 * eps) + bridgeFrame.deckSlope;
          rotateLocalNormalToWorldInto(0, 1, -slopeLocal, bridgeFrame.yaw, _normalScratch);
          y = deckY;
          nx = _normalScratch.nx;
          ny = _normalScratch.ny;
          nz = _normalScratch.nz;
          surface = 'wood';
          featureKind = 'bridge';
          onTrack = true;
        }
      }
    }

    // v36 Off-camber signed angle (0 outside zone)
    const offCamberRad = onTrack && featureKind === 'none' ? evalOffCamberAtZ(center.z) : 0;

    // v36 Wet root periodic stripes & bump pulse
    let onWetRoot = false;
    let wetRootSlip = 0;
    let wetRootAngleRad = 0;
    let rootBump = 0;
    if (onTrack && featureKind === 'none' && WET_ROOT_ZONES.length > 0) {
      if (evalWetRootAtXZ(xSafe, zSafe, center.z, _wetRootScratch)) {
        onWetRoot = _wetRootScratch.onWetRoot;
        wetRootSlip = _wetRootScratch.wetRootSlip;
        wetRootAngleRad = _wetRootScratch.wetRootAngleRad;
        rootBump = _wetRootScratch.rootBump;
        if (surface === 'dirt') surface = 'root';
      }
    }

    // Split-line & A-Line risk metadata
    const activeSplit = findSplitZoneAtZ(center.z);
    let splitId = null;
    let lineChoice = null;
    let onALine = false;
    let aLineRisk = 0;
    if (activeSplit) {
      splitId = activeSplit.id;
      const aOffset = sLat * activeSplit.aLineSide;
      if (aOffset > 0.65) {
        lineChoice = 'a_line';
        if (onTrack) {
          onALine = true;
          aLineRisk = activeSplit.kind === 'rock_chute' ? 0.92 : activeSplit.kind === 'gap_kicker' ? 0.88 : 0.78;
        }
      } else if (aOffset < -0.65) {
        lineChoice = 'b_line';
      }
    }

    // v36 Case zone (0..1) and clean landing slope detection
    let inLandingZone = false;
    let caseZone01 = 0;
    let landingSlopeSin = 0;
    if (onTrack) {
      const zp = center.z;
      for (let i = 0; i < jumpZones.length; i++) {
        const jz = jumpZones[i];
        if (zp < jz.lipZ || zp > jz.landingEndZ) continue;
        if (jz.aLineSide !== 0 && sLat * jz.aLineSide <= 0.5) continue;

        if (zp <= jz.tableEndZ) {
          // Flat table & upper knuckle right before landing slope: 0.80..1.0
          const t = clamp((zp - jz.lipZ) / Math.max(0.5, jz.tableEndZ - jz.lipZ), 0, 1);
          const cz = 0.80 + 0.20 * t;
          if (cz > caseZone01) caseZone01 = cz;
        } else {
          // Clean landing slope past tableEndZ: fade caseZone01 down to 0 over 2.5m
          inLandingZone = true;
          if (jz.landingSlopeSin > landingSlopeSin) {
            landingSlopeSin = jz.landingSlopeSin;
          }
          const past = zp - jz.tableEndZ;
          if (past < 2.5) {
            const fade = 0.80 * (1 - smoothstep(0, 2.5, past));
            if (fade > caseZone01) caseZone01 = fade;
          }
        }
      }
    }

    out.y = finiteOr(y, center.cy);
    out.nx = finiteOr(nx, 0);
    out.ny = finiteOr(ny, 1);
    out.nz = finiteOr(nz, 0);
    out.surface = surface;
    out.featureKind = featureKind;
    out.bankAngle = finiteOr(bankAngle, 0);
    out.onTrack = Boolean(onTrack);
    out.halfWidth = finiteOr(center.halfWidth, BASE_HALF_WIDTH);
    out.distFromCenter = finiteOr(distFromCenter, 0);
    out.trackYaw = finiteOr(center.yaw, 0);
    out.lineChoice = lineChoice;
    out.splitId = splitId;
    out.inLandingZone = inLandingZone;
    out.caseZone01 = finiteOr(caseZone01, 0);
    out.landingSlopeSin = finiteOr(landingSlopeSin, 0);
    out.offCamberRad = finiteOr(offCamberRad, 0);
    out.onWetRoot = onWetRoot;
    out.wetRootSlip = finiteOr(wetRootSlip, 0);
    out.wetRootAngleRad = finiteOr(wetRootAngleRad, 0);
    out.rootBump = finiteOr(rootBump, 0);
    out.onALine = onALine;
    out.aLineRisk = finiteOr(aLineRisk, 0);
    return out;
  }

  function getSurfaceAt(x, z) {
    const s = sampleSurface(x, z, _surfaceScratch);
    return {
      y: s.y,
      nx: s.nx,
      ny: s.ny,
      nz: s.nz,
      surface: s.surface,
      featureKind: s.featureKind,
      bankAngle: s.bankAngle,
      onTrack: s.onTrack,
      halfWidth: s.halfWidth,
      distFromCenter: s.distFromCenter,
      trackYaw: s.trackYaw,
      lineChoice: s.lineChoice,
      splitId: s.splitId,
      inLandingZone: s.inLandingZone,
      caseZone01: s.caseZone01,
      landingSlopeSin: s.landingSlopeSin,
      offCamberRad: s.offCamberRad,
      onWetRoot: s.onWetRoot,
      wetRootSlip: s.wetRootSlip,
      wetRootAngleRad: s.wetRootAngleRad,
      rootBump: s.rootBump,
      onALine: s.onALine,
      aLineRisk: s.aLineRisk,
    };
  }

  function getTerrainHeight(x, z) {
    const xSafe = finiteOr(x, 0);
    const zSafe = finiteOr(z, 0);
    const center = _projScratchTerrainHeight;
    let y = getBaseTerrainHeight(xSafe, zSafe, center);

    if (zSafe >= WALL_RIDE_ZONE.zMin - 4 && zSafe <= WALL_RIDE_ZONE.zMax + 4) {
      const outsideSign = wrOutsideSign;
      const sOut = center.sLat * outsideSign;
      const startLat = center.halfWidth * 0.35;
      const endLat = center.halfWidth + 2.35;
      if (sOut >= startLat && sOut <= endLat && zSafe >= WALL_RIDE_ZONE.zMin && zSafe <= WALL_RIDE_ZONE.zMax) {
        const uZ =
          smoothstep(WALL_RIDE_ZONE.zMin, WALL_RIDE_ZONE.zMin + 4.0, zSafe) *
          (1 - smoothstep(WALL_RIDE_ZONE.zMax - 4.0, WALL_RIDE_ZONE.zMax, zSafe));
        const uLat = clamp((sOut - startLat) / (endLat - startLat), 0, 1);
        const wrY = y + Math.pow(uLat, 1.55) * 2.15 * uZ;
        if (wrY >= y - 0.05) y = wrY;
      }
    }

    for (let i = 0; i < kickerFrames.length; i++) {
      const kf = kickerFrames[i];
      if (Math.abs(zSafe - kf.cz) > 6) continue;
      worldToFeatureLocalInto(xSafe, zSafe, kf, _localScratch);
      if (Math.abs(_localScratch.lx) <= kf.halfWidth && _localScratch.lz >= -kf.halfLen && _localScratch.lz <= kf.halfLen) {
        const rampY = kf.baseY - 0.04 + evalKickerLocalY(_localScratch.lz, kf.height) + _localScratch.lz * kf.slope * 0.35;
        if (rampY >= y - 0.15) y = Math.max(y, rampY);
      }
    }

    if (Math.abs(zSafe - woodDropFrame.cz) <= 6) {
      worldToFeatureLocalInto(xSafe, zSafe, woodDropFrame, _localScratch);
      if (
        Math.abs(_localScratch.lx) <= woodDropFrame.halfWidth &&
        _localScratch.lz >= -woodDropFrame.halfLen &&
        _localScratch.lz <= woodDropFrame.halfLen
      ) {
        const dropY =
          woodDropFrame.baseY - 0.04 + evalWoodDropLocalY(_localScratch.lz) + _localScratch.lz * woodDropFrame.slope * 0.35;
        if (dropY >= y - 0.15) y = Math.max(y, dropY);
      }
    }

    if (Math.abs(zSafe - bridgeFrame.cz) <= 10) {
      worldToFeatureLocalInto(xSafe, zSafe, bridgeFrame, _localScratch);
      if (
        Math.abs(_localScratch.lx) <= bridgeFrame.halfWidth &&
        _localScratch.lz >= -bridgeFrame.halfLen &&
        _localScratch.lz <= bridgeFrame.halfLen
      ) {
        const bridgeAssetScale = bridgeGetSurfaceY !== evalBridgeFallbackY ? (3.2 / bridgeFrame.halfLen) : 1;
        const localDeckY = finiteOr(bridgeGetSurfaceY(_localScratch.lz * bridgeAssetScale), evalBridgeFallbackY(_localScratch.lz));
        const deckY = bridgeFrame.baseY + localDeckY + _localScratch.lz * bridgeFrame.deckSlope;
        if (deckY >= y - 0.10) y = Math.max(y, deckY);
      }
    }

    return finiteOr(y, center.cy);
  }

  function getGroundHeight(x, z) {
    return getTerrainHeight(x, z);
  }

  function getColliders() {
    return colliders;
  }

  function getTrackProgress(x, z) {
    const zSafe = finiteOr(z, 0);
    return clamp((zSafe - START_Z) / Math.max(1, FINISH_Z - START_Z), 0, 1);
  }

  const startCenter = getTrackCenterAtZ(START_Z);
  const startPose = {
    x: startCenter.cx,
    y: getSurfaceAt(startCenter.cx, START_Z).y,
    z: START_Z,
    yaw: startCenter.yaw,
  };

  function dispose() {
    for (let i = 0; i < instancedMeshesToDispose.length; i++) {
      const inst = instancedMeshesToDispose[i];
      if (!inst) continue;
      if (inst.parent && typeof inst.parent.remove === 'function') {
        inst.parent.remove(inst);
      }
      if (typeof inst.dispose === 'function') inst.dispose();
    }
    instancedMeshesToDispose.length = 0;
    for (let i = 0; i < v36PlacedGroups.length; i++) {
      const grp = v36PlacedGroups[i];
      if (!grp) continue;
      if (grp.parent && typeof grp.parent.remove === 'function') {
        grp.parent.remove(grp);
      }
      if (typeof grp.clear === 'function') grp.clear();
    }
    v36PlacedGroups.length = 0;
    for (const g of disposables.geometries) {
      if (g && typeof g.dispose === 'function') g.dispose();
    }
    for (const m of disposables.materials) {
      if (m && typeof m.dispose === 'function') m.dispose();
    }
    for (const t of disposables.textures) {
      if (t && typeof t.dispose === 'function') t.dispose();
    }
    disposables.geometries.length = 0;
    disposables.materials.length = 0;
    disposables.textures.length = 0;
  }

  return {
    group: rootGroup,
    terrainGroup,
    terrainMesh: terrainMeshes[0] || null,
    terrainMeshes,
    setTerrainMaterial,
    manifest,
    getTrackCenterAtZ,
    getCenterAtZ: getTrackCenterAtZ,
    getClosestTrackPoint,
    getTerrainHeight,
    getGroundHeight,
    getSurfaceAt,
    sampleSurface,
    getColliders,
    registerObstacles,
    getNearbyObstacles,
    getObstacleCount: () => allObstacles.length,
    getTrackProgress,
    rockGardenColliders,
    startPose,
    trackId: manifest.trackId,
    trackName: manifest.trackName,
    arcLengthM: manifest.arcLengthM,
    startZ: manifest.startZ,
    finishZ: manifest.finishZ,
    totalLength: manifest.totalLength,
    checkpoints: manifest.checkpoints,
    courseLength: manifest.courseLength,
    halfWidth: BASE_HALF_WIDTH,
    bridgeZone: manifest.bridgeZone,
    dropZone: manifest.dropZone,
    wallRideZone: manifest.wallRideZone,
    rockGardenZones: manifest.rockGardenZones,
    offCamberZones: manifest.offCamberZones,
    wetRootZones: manifest.wetRootZones,
    jumpZones: manifest.jumpZones,
    splitZones: manifest.splitZones,
    splitZone: manifest.splitZone,
    proLineZone: manifest.proLineZone,
    dispose,
  };
}
