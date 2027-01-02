/**
 * TrailInteractiveRocks.js
 * Standalone Three.js ES module for AAA close-up interactive alpine rock-garden
 * scree stones, sculpted semi-buried bedrock outcrops with mossy crevices,
 * dense fine scree bed (120 instanced angular pebbles), camera-facing wispy
 * dust sprites, and sharp 3D flying stone chips.
 *
 * Exports:
 *   createTrailInteractiveRocks(THREE, options = {})
 *     -> { group, rocks, update(dt, bikeState, getHeight), triggerDemoKick(), setQuality(q), dispose() }
 */

import { createTrailRockPBRSet } from './TrailRockTextures.js';

const GRAVITY = -14.5;
const RESTITUTION = 0.38;
const DUST_POOL_SIZE = 48;
const CHIP_POOL_SIZE = 48;
const SCREE_PEBBLE_COUNT = 120;
const TWO_PI = Math.PI * 2;

const QUALITY_CONFIG = {
  low: { castShadow: false, receiveShadow: true, anisotropy: 1, maxDust: 16, maxChips: 16, normalScale: 0.95 },
  medium: { castShadow: false, receiveShadow: true, anisotropy: 2, maxDust: 28, maxChips: 28, normalScale: 1.1 },
  high: { castShadow: true, receiveShadow: true, anisotropy: 4, maxDust: 40, maxChips: 40, normalScale: 1.25 },
  ultra: { castShadow: true, receiveShadow: true, anisotropy: 8, maxDust: DUST_POOL_SIZE, maxChips: CHIP_POOL_SIZE, normalScale: 1.4 },
};

/* -------------------------------------------------------------------------- */
/* Seeded PRNG & 3D Voronoi / Noise Math Helpers                              */
/* -------------------------------------------------------------------------- */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function softMin(a, b, k) {
  if (k <= 0.0001) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function hash3(ix, iy, iz, seed) {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * 3D Voronoi cell distance evaluator (F1, F2, edge = F2 - F1).
 * Drives crisp geological ridge beveling and crevice grooves on sculpted rocks.
 */
function voronoi3D(x, y, z, freq, seed) {
  const px = x * freq;
  const py = y * freq;
  const pz = z * freq;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);

  let f1 = 10.0;
  let f2 = 10.0;

  for (let oz = -1; oz <= 1; oz++) {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox;
        const cy = iy + oy;
        const cz = iz + oz;
        const jx = cx + 0.14 + 0.72 * hash3(cx, cy, cz, seed);
        const jy = cy + 0.14 + 0.72 * hash3(cx, cy, cz, seed + 101);
        const jz = cz + 0.14 + 0.72 * hash3(cx, cy, cz, seed + 211);
        const dx = jx - px;
        const dy = jy - py;
        const dz = jz - pz;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
  }

  return { f1, f2, edge: clamp01(f2 - f1) };
}

/**
 * Lightweight 3D ridged value noise for micro-chip fracture displacement.
 */
function microChipNoise3D(dx, dy, dz, seed) {
  const s1 = seed * 0.137;
  const s2 = seed * 0.073;
  const a = Math.sin(dx * 6.8 + dy * 4.3 - dz * 3.1 + s1) * Math.cos(dz * 7.2 + dx * 2.9 + s2);
  const b = Math.sin(dx * 15.4 - dz * 12.7 + dy * 9.1 - s2) * Math.cos(dy * 14.3 + dx * 6.2 + s1);
  const ridgeA = 1.0 - Math.abs(a);
  const ridgeB = 1.0 - Math.abs(b);
  return (ridgeA * 0.65 + ridgeB * 0.35) - 0.52;
}

/* -------------------------------------------------------------------------- */
/* High-Detail Sculpted Rock Geometry Builder                                 */
/* Multi-plane fracture clipping + Voronoi ridge beveling + micro-chips       */
/* -------------------------------------------------------------------------- */

function buildSculptedRockGeometry(THREE, protoConfig, seed) {
  const rand = mulberry32(seed);
  const subdivisions = protoConfig.subdivisions !== undefined ? protoConfig.subdivisions : 3;
  const baseGeo = new THREE.IcosahedronGeometry(1.16, subdivisions);
  const posAttr = baseGeo.attributes.position;

  // Build cleavage planes for sharp flat-faceted angular sculpting
  const planes = [];
  const planeCount = protoConfig.planeCount || 11;

  if (protoConfig.fixedPlanes) {
    for (let i = 0; i < protoConfig.fixedPlanes.length; i++) {
      const fp = protoConfig.fixedPlanes[i];
      const len = Math.sqrt(fp.nx * fp.nx + fp.ny * fp.ny + fp.nz * fp.nz) || 1;
      planes.push({
        nx: fp.nx / len,
        ny: fp.ny / len,
        nz: fp.nz / len,
        d: fp.d,
      });
    }
  }

  while (planes.length < planeCount) {
    const theta = rand() * TWO_PI;
    const cosPhi = rand() * 2 - 1;
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const nx = sinPhi * Math.cos(theta);
    const ny = cosPhi;
    const nz = sinPhi * Math.sin(theta);

    // Reject nearly parallel duplicate planes for cleaner angular facets
    let tooClose = false;
    for (let p = 0; p < planes.length; p++) {
      const dot = nx * planes[p].nx + ny * planes[p].ny + nz * planes[p].nz;
      if (dot > 0.91) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const d = lerp(protoConfig.minDist, protoConfig.maxDist, rand());
    planes.push({ nx, ny, nz, d });
  }

  const bevelK = protoConfig.bevelK !== undefined ? protoConfig.bevelK : 0.048;
  const sx = protoConfig.scaleX || 1.0;
  const sy = protoConfig.scaleY || 1.0;
  const sz = protoConfig.scaleZ || 1.0;
  const voronoiFreq = protoConfig.voronoiFreq || 2.35;
  const voronoiAmp = protoConfig.voronoiAmp !== undefined ? protoConfig.voronoiAmp : 0.075;
  const chipAmp = protoConfig.chipAmp !== undefined ? protoConfig.chipAmp : 0.042;
  const flatBottomY = protoConfig.flatBottomY; // optional hard flat rest plane
  const mossCrevices = Boolean(protoConfig.mossCrevices);

  let maxR = 0.0001;
  const vCount = posAttr.count;
  const xs = new Float32Array(vCount);
  const ys = new Float32Array(vCount);
  const zs = new Float32Array(vCount);
  const creviceArr = new Float32Array(vCount);

  for (let i = 0; i < vCount; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);

    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    const dx = x / len;
    const dy = y / len;
    const dz = z / len;

    // 1. Multi-plane half-space fracture clipping with tight bevel
    let r = 1.65;
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const dot = dx * pl.nx + dy * pl.ny + dz * pl.nz;
      if (dot > 0.07) {
        const hit = pl.d / dot;
        r = softMin(r, hit, bevelK);
      }
    }

    // 2. Voronoi ridge beveling (sharp fractures & inset grooves along cell borders)
    const vor = voronoi3D(dx, dy, dz, voronoiFreq, seed + 37);
    const grooveMask = 1.0 - smoothstep(0.0, 0.16, vor.edge);
    const ridgeBevel = smoothstep(0.08, 0.34, vor.edge) * 0.55 - grooveMask * 0.92;
    r += ridgeBevel * voronoiAmp;

    // 3. Secondary fine slate/strata stepping when requested
    if (protoConfig.strataAmp) {
      const strataPos = (dy * 11.5 + dx * 2.1 + dz * 1.4 + seed * 0.11);
      const stepWave = Math.sin(strataPos) + 0.38 * Math.sin(strataPos * 2.7);
      r += stepWave * protoConfig.strataAmp;
    }

    // 4. Micro-chip displacement along edges & exposed corners
    const chip = microChipNoise3D(dx, dy, dz, seed + 91);
    const edgeWeight = 0.55 + 0.45 * (1.0 - grooveMask);
    r += chip * chipAmp * edgeWeight;

    x = dx * r * sx;
    y = dy * r * sy;
    z = dz * r * sz;

    if (protoConfig.skew) {
      x += y * protoConfig.skew[0];
      z += x * protoConfig.skew[1];
    }

    // Optional flat-bottomed cobble / slab bed plane
    if (flatBottomY !== undefined && y < flatBottomY) {
      y = lerp(y, flatBottomY, 0.88);
    }

    xs[i] = x;
    ys[i] = y;
    zs[i] = z;
    creviceArr[i] = grooveMask;

    const vr = Math.sqrt(x * x + y * y + z * z);
    if (vr > maxR) maxR = vr;
  }

  // Normalize max bounding radius to 1.0 (matches physics radius cleanly)
  const invR = 1 / maxR;
  for (let i = 0; i < vCount; i++) {
    posAttr.setXYZ(i, xs[i] * invR, ys[i] * invR, zs[i] * invR);
  }

  // Attach crevice attribute temporarily before toNonIndexed so facets carry it
  baseGeo.setAttribute('_crevice', new THREE.BufferAttribute(creviceArr, 1));

  // Convert to non-indexed so EVERY geological fracture facet renders razor-crisp
  const flatGeo = baseGeo.toNonIndexed();
  baseGeo.dispose();
  flatGeo.computeVertexNormals();

  const fPos = flatGeo.attributes.position;
  const fNorm = flatGeo.attributes.normal;
  const fCrev = flatGeo.attributes._crevice;
  const uvArr = new Float32Array(fPos.count * 2);
  const colorArr = new Float32Array(fPos.count * 3);
  const uvScale = protoConfig.uvScale || 0.88;

  for (let i = 0; i < fPos.count; i++) {
    const px = fPos.getX(i);
    const py = fPos.getY(i);
    const pz = fPos.getZ(i);
    const nx = fNorm.getX(i);
    const ny = fNorm.getY(i);
    const nz = fNorm.getZ(i);
    const anx = Math.abs(nx);
    const any = Math.abs(ny);
    const anz = Math.abs(nz);

    // Box-projected UVs (no polar stretching/pinching)
    let u, v;
    if (any >= anx && any >= anz) {
      u = px * uvScale + 0.5;
      v = pz * uvScale + 0.5;
    } else if (anx >= any && anx >= anz) {
      u = pz * uvScale + 0.5;
      v = py * uvScale + 0.5;
    } else {
      u = px * uvScale + 0.5;
      v = py * uvScale + 0.5;
    }
    uvArr[i * 2] = u;
    uvArr[i * 2 + 1] = v;

    // Per-vertex AO: bottom darkening + Voronoi crevice darkening + crisp ridge brighten
    const dist = Math.sqrt(px * px + py * py + pz * pz);
    const crev = fCrev ? fCrev.getX(i) : 0;
    const aoBottom = lerp(0.70, 1.0, clamp01((py + 0.86) / 1.48));
    const aoPocket = lerp(0.82, 1.05, clamp01((dist - 0.42) / 0.56));
    const aoCrevice = lerp(1.0, 0.72, crev);
    const ridgeHighlight = (1.0 - crev) * smoothstep(0.62, 0.96, dist) * 0.08;
    const ao = clamp01(aoBottom * aoPocket * aoCrevice + ridgeHighlight);

    let cr = ao;
    let cg = ao * 0.995;
    let cb = ao * 0.985;

    // Subtle mossy alpine crevices on upward-facing facets of hero bedrock outcrops
    if (mossCrevices && ny > 0.34) {
      const upFactor = smoothstep(0.34, 0.82, ny);
      const creviceMoss = smoothstep(0.22, 0.85, crev);
      const heightBand = smoothstep(-0.15, 0.42, py);
      const patch = clamp01(upFactor * (creviceMoss * 0.78 + heightBand * 0.16));
      if (patch > 0.02) {
        // Muted alpine olive-moss tint multiplied gently against rock albedo
        cr = lerp(cr, ao * 0.64, patch * 0.72);
        cg = lerp(cg, ao * 0.86, patch * 0.72);
        cb = lerp(cb, ao * 0.52, patch * 0.72);
      }
    }

    colorArr[i * 3] = cr;
    colorArr[i * 3 + 1] = cg;
    colorArr[i * 3 + 2] = cb;
  }

  flatGeo.deleteAttribute('_crevice');
  flatGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  flatGeo.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));
  flatGeo.computeBoundingSphere();

  return flatGeo;
}

/**
 * Tiny sharp 3D shard geometry for the 48-instance flying stone chip pool.
 */
function buildGravelChipGeometry(THREE, seed) {
  return buildSculptedRockGeometry(
    THREE,
    {
      subdivisions: 1,
      planeCount: 8,
      minDist: 0.42,
      maxDist: 0.88,
      bevelK: 0.025,
      scaleX: 1.38,
      scaleY: 0.44,
      scaleZ: 0.84,
      voronoiFreq: 2.2,
      voronoiAmp: 0.055,
      chipAmp: 0.035,
      skew: [0.18, -0.12],
      uvScale: 1.25,
    },
    seed
  );
}

/**
 * Crisp small angular pebble geometry (2–5 cm) for the 120-instance scree bed.
 */
function buildScreePebbleGeometry(THREE, seed) {
  return buildSculptedRockGeometry(
    THREE,
    {
      subdivisions: 2,
      planeCount: 9,
      minDist: 0.52,
      maxDist: 0.92,
      bevelK: 0.04,
      scaleX: 1.24,
      scaleY: 0.56,
      scaleZ: 0.94,
      voronoiFreq: 2.4,
      voronoiAmp: 0.06,
      chipAmp: 0.032,
      flatBottomY: -0.34,
      uvScale: 1.15,
    },
    seed
  );
}

/* -------------------------------------------------------------------------- */
/* PBR Material Helper                                                        */
/* -------------------------------------------------------------------------- */

function buildRockMaterial(THREE, texSet, config, normalScaleVal) {
  const params = {
    color: config.color,
    map: texSet && texSet.map ? texSet.map : null,
    normalMap: texSet && texSet.normalMap ? texSet.normalMap : null,
    normalScale: new THREE.Vector2(normalScaleVal, normalScaleVal),
    roughnessMap: texSet && texSet.roughnessMap ? texSet.roughnessMap : null,
    roughness: config.roughness,
    metalness: config.metalness,
    vertexColors: true,
  };
  if (texSet && texSet.aoMap) {
    params.aoMap = texSet.aoMap;
    params.aoMapIntensity = config.aoMapIntensity !== undefined ? config.aoMapIntensity : 0.72;
  }
  return new THREE.MeshStandardMaterial(params);
}

/* -------------------------------------------------------------------------- */
/* Main Factory Export                                                         */
/* -------------------------------------------------------------------------- */

export function createTrailInteractiveRocks(THREE, options = {}) {
  const seed = options.seed !== undefined ? options.seed : 49017;
  const count = options.count !== undefined ? options.count : 28;
  const areaLength = options.areaLength !== undefined ? options.areaLength : 14;
  const trailWidth = options.trailWidth !== undefined ? options.trailWidth : 3.4;
  const textureSize = options.textureSize || 1024;
  let currentQuality = QUALITY_CONFIG[options.quality] ? options.quality : 'ultra';
  let qCfg = QUALITY_CONFIG[currentQuality];

  const rand = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'TrailInteractiveRocks';

  // Import high-res parallel PBR texture set (granite, slate, quartzite, dustTex)
  const pbrSet = createTrailRockPBRSet(THREE, { textureSize, seed });
  const dustTex = pbrSet && pbrSet.dustTex ? pbrSet.dustTex : null;

  const graniteMat = buildRockMaterial(
    THREE,
    pbrSet ? pbrSet.granite : null,
    { color: 0xded9cf, roughness: 0.90, metalness: 0.04 },
    qCfg.normalScale
  );

  const slateMat = buildRockMaterial(
    THREE,
    pbrSet ? pbrSet.slate : null,
    { color: 0xbac2cc, roughness: 0.84, metalness: 0.09 },
    qCfg.normalScale * 1.12
  );

  const quartziteMat = buildRockMaterial(
    THREE,
    pbrSet ? pbrSet.quartzite : null,
    { color: 0xe8e4dc, roughness: 0.76, metalness: 0.07 },
    qCfg.normalScale * 1.05
  );

  const rockMaterials = [graniteMat, slateMat, quartziteMat];

  const textures = [];
  const collectTexSet = (texSet) => {
    if (!texSet) return;
    if (texSet.map) textures.push(texSet.map);
    if (texSet.normalMap) textures.push(texSet.normalMap);
    if (texSet.roughnessMap) textures.push(texSet.roughnessMap);
    if (texSet.aoMap) textures.push(texSet.aoMap);
    if (texSet.bumpMap) textures.push(texSet.bumpMap);
  };
  if (pbrSet) {
    collectTexSet(pbrSet.granite);
    collectTexSet(pbrSet.slate);
    collectTexSet(pbrSet.quartzite);
  }
  if (dustTex) textures.push(dustTex);

  for (let i = 0; i < textures.length; i++) {
    textures[i].anisotropy = qCfg.anisotropy;
  }

  /* ------------------------------------------------------------------------ */
  /* 6 Distinct High-Detail Sculpted Rock Geometries                           */
  /* ------------------------------------------------------------------------ */

  const protoGeos = [
    // 0: Sharp Cleaved Slate Slab (thin layered slab with crisp sheared faces)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 11,
      minDist: 0.58,
      maxDist: 0.94,
      bevelK: 0.036,
      scaleX: 1.38,
      scaleY: 0.36,
      scaleZ: 1.12,
      voronoiFreq: 2.5,
      voronoiAmp: 0.062,
      strataAmp: 0.024,
      chipAmp: 0.032,
      fixedPlanes: [
        { nx: 0.03, ny: 1, nz: -0.05, d: 0.50 },
        { nx: -0.02, ny: -1, nz: 0.04, d: 0.48 },
        { nx: 0.88, ny: 0.35, nz: 0.32, d: 0.72 },
      ],
      uvScale: 0.82,
    }, seed + 101),

    // 1: Angular Fractured Slate Wedge (blade-like cleaved rock shard)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 10,
      minDist: 0.50,
      maxDist: 0.92,
      bevelK: 0.032,
      scaleX: 1.46,
      scaleY: 0.52,
      scaleZ: 0.78,
      voronoiFreq: 2.6,
      voronoiAmp: 0.072,
      strataAmp: 0.02,
      chipAmp: 0.040,
      skew: [0.24, -0.16],
      fixedPlanes: [
        { nx: 0.14, ny: 0.98, nz: 0.15, d: 0.58 },
        { nx: -0.06, ny: -1, nz: -0.04, d: 0.52 },
      ],
      uvScale: 0.86,
    }, seed + 202),

    // 2: Angular Fractured Granite Chunk (bold blocky corners, chipped faces)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 12,
      minDist: 0.60,
      maxDist: 0.93,
      bevelK: 0.054,
      scaleX: 1.08,
      scaleY: 0.80,
      scaleZ: 0.96,
      voronoiFreq: 2.2,
      voronoiAmp: 0.082,
      chipAmp: 0.046,
      fixedPlanes: [
        { nx: 1, ny: 0.12, nz: 0.08, d: 0.70 },
        { nx: -0.96, ny: 0.08, nz: -0.18, d: 0.72 },
        { nx: 0.04, ny: -1, nz: 0.10, d: 0.66 },
      ],
      uvScale: 0.92,
    }, seed + 303),

    // 3: Chipped Quartzite Scree Stone (sharp pyramidal/faceted alpine chip)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 9,
      minDist: 0.48,
      maxDist: 0.96,
      bevelK: 0.038,
      scaleX: 1.15,
      scaleY: 0.72,
      scaleZ: 1.02,
      voronoiFreq: 2.75,
      voronoiAmp: 0.088,
      chipAmp: 0.048,
      skew: [-0.18, 0.22],
      fixedPlanes: [
        { nx: 0.12, ny: -1, nz: 0.06, d: 0.54 },
        { nx: 0.52, ny: 0.82, nz: 0.22, d: 0.64 },
        { nx: -0.48, ny: 0.78, nz: -0.35, d: 0.66 },
      ],
      uvScale: 0.90,
    }, seed + 404),

    // 4: Quartzite Angular Prism (elongated crystalline ridge fragment)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 11,
      minDist: 0.52,
      maxDist: 0.94,
      bevelK: 0.042,
      scaleX: 1.42,
      scaleY: 0.58,
      scaleZ: 0.86,
      voronoiFreq: 2.45,
      voronoiAmp: 0.074,
      chipAmp: 0.038,
      fixedPlanes: [
        { nx: 0.0, ny: 0.86, nz: 0.50, d: 0.62 },
        { nx: 0.0, ny: 0.82, nz: -0.56, d: 0.62 },
        { nx: 0.0, ny: -1, nz: 0.02, d: 0.56 },
      ],
      uvScale: 0.88,
    }, seed + 505),

    // 5: Flat-Bottomed Trailside Cobble (faceted crown, sturdy flat resting base)
    buildSculptedRockGeometry(THREE, {
      subdivisions: 3,
      planeCount: 13,
      minDist: 0.64,
      maxDist: 0.93,
      bevelK: 0.062,
      scaleX: 1.18,
      scaleY: 0.64,
      scaleZ: 1.04,
      voronoiFreq: 2.1,
      voronoiAmp: 0.064,
      chipAmp: 0.034,
      flatBottomY: -0.38,
      fixedPlanes: [
        { nx: 0.0, ny: -1, nz: 0.0, d: 0.52 },
        { nx: 0.12, ny: 0.96, nz: -0.18, d: 0.68 },
      ],
      uvScale: 0.90,
    }, seed + 606),
  ];

  // Pair each prototype naturally with its geological PBR material (still varied)
  const protoDefaultMatIdx = [1, 1, 0, 2, 2, 0]; // 0=granite, 1=slate, 2=quartzite

  const borderGeos = [];
  const meshes = [];
  const rocks = [];
  const halfLen = areaLength * 0.5;
  const halfWidth = trailWidth * 0.5;

  // Populate loose interactive scree rocks (0.08m to 0.28m diameter => 0.04m to 0.14m radius)
  for (let i = 0; i < count; i++) {
    const protoIndex = i % protoGeos.length;
    const matIdx = rand() < 0.72 ? protoDefaultMatIdx[protoIndex] : (i % rockMaterials.length);
    const mat = rockMaterials[matIdx];
    const diameter = lerp(0.08, 0.28, Math.pow(rand(), 1.15));
    const radius = diameter * 0.5;
    const mass = Math.max(0.22, (4 / 3) * Math.PI * radius * radius * radius * 2650);

    // Distribute in rock-garden clusters biased slightly toward edges & wheel ruts
    const laneBias = rand();
    let x;
    if (laneBias < 0.35) {
      x = -halfWidth * lerp(0.16, 0.72, rand());
    } else if (laneBias < 0.7) {
      x = halfWidth * lerp(0.16, 0.72, rand());
    } else {
      x = lerp(-halfWidth * 0.38, halfWidth * 0.38, rand());
    }
    const z = lerp(-halfLen * 0.86, halfLen * 0.86, rand());

    const mesh = new THREE.Mesh(protoGeos[protoIndex], mat);
    mesh.scale.set(radius, radius, radius);
    mesh.castShadow = qCfg.castShadow;
    mesh.receiveShadow = qCfg.receiveShadow;
    mesh.name = `LooseRock_${i}`;

    const pos = new THREE.Vector3(x, radius * 0.62, z);
    const rot = new THREE.Euler(
      lerp(-0.24, 0.24, rand()),
      rand() * TWO_PI,
      lerp(-0.24, 0.24, rand())
    );
    mesh.position.copy(pos);
    mesh.rotation.copy(rot);

    group.add(mesh);
    meshes.push(mesh);

    rocks.push({
      pos,
      vel: new THREE.Vector3(0, 0, 0),
      rot,
      angVel: new THREE.Vector3(0, 0, 0),
      radius,
      mass,
      sleeping: true,
      kicked: false,
      mesh,
      protoIndex,
      groundY: 0,
      bounceCount: 0,
      sleepTimer: 0,
    });
  }

  /* ------------------------------------------------------------------------ */
  /* 6 Hero Anchored Rock-Garden Bedrock Outcrops (with mossy top crevices)   */
  /* ------------------------------------------------------------------------ */

  const borderSpecs = [
    { x: -halfWidth * 0.94, z: -areaLength * 0.28, rx: 0.64, ry: 0.34, rz: 0.52, mat: graniteMat, yaw: 0.48, sink: 0.48, strata: 0.015 },
    { x: halfWidth * 0.90, z: -areaLength * 0.14, rx: 0.72, ry: 0.36, rz: 0.48, mat: slateMat, yaw: -0.76, sink: 0.50, strata: 0.032 },
    { x: -halfWidth * 0.86, z: -areaLength * 0.02, rx: 0.50, ry: 0.29, rz: 0.42, mat: quartziteMat, yaw: 1.42, sink: 0.46, strata: 0.012 },
    { x: halfWidth * 0.88, z: areaLength * 0.11, rx: 0.60, ry: 0.35, rz: 0.50, mat: slateMat, yaw: -1.18, sink: 0.48, strata: 0.030 },
    { x: -halfWidth * 0.92, z: areaLength * 0.24, rx: 0.68, ry: 0.32, rz: 0.46, mat: graniteMat, yaw: 2.08, sink: 0.49, strata: 0.016 },
    { x: halfWidth * 0.94, z: areaLength * 0.33, rx: 0.54, ry: 0.28, rz: 0.44, mat: quartziteMat, yaw: 0.22, sink: 0.47, strata: 0.014 },
  ];

  const borderRocks = [];
  for (let i = 0; i < borderSpecs.length; i++) {
    const spec = borderSpecs[i];
    const maxDim = Math.max(spec.rx, spec.ry, spec.rz);
    const bGeo = buildSculptedRockGeometry(THREE, {
      subdivisions: 4,
      planeCount: 13,
      minDist: 0.56,
      maxDist: 0.95,
      bevelK: 0.048,
      scaleX: spec.rx / maxDim,
      scaleY: spec.ry / maxDim,
      scaleZ: spec.rz / maxDim,
      voronoiFreq: 2.25,
      voronoiAmp: 0.088,
      strataAmp: spec.strata,
      chipAmp: 0.042,
      flatBottomY: -0.45,
      mossCrevices: true,
      fixedPlanes: [
        { nx: 0.09, ny: 1, nz: 0.06, d: 0.60 },
        { nx: -0.05, ny: -1, nz: -0.06, d: 0.58 },
        { nx: 0.85, ny: 0.32, nz: -0.35, d: 0.74 },
      ],
      uvScale: 0.65,
    }, seed + 800 + i * 73);

    borderGeos.push(bGeo);
    const bMesh = new THREE.Mesh(bGeo, spec.mat);
    bMesh.scale.set(maxDim, maxDim, maxDim);
    bMesh.position.set(spec.x, spec.ry * (0.5 - spec.sink), spec.z);
    bMesh.rotation.set(lerp(-0.08, 0.08, rand()), spec.yaw, lerp(-0.08, 0.08, rand()));
    bMesh.castShadow = qCfg.castShadow;
    bMesh.receiveShadow = qCfg.receiveShadow;
    bMesh.name = `HeroBedrockOutcrop_${i}`;
    group.add(bMesh);
    meshes.push(bMesh);
    borderRocks.push({ mesh: bMesh, x: spec.x, z: spec.z, ry: spec.ry, sink: spec.sink });
  }

  /* ------------------------------------------------------------------------ */
  /* Dense Fine Scree Bed (120 instanced angular pebbles, 2–5 cm)             */
  /* ------------------------------------------------------------------------ */

  const screeGeo = buildScreePebbleGeometry(THREE, seed + 1601);
  const screeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pbrSet && pbrSet.granite ? pbrSet.granite.map : null,
    normalMap: pbrSet && pbrSet.granite ? pbrSet.granite.normalMap : null,
    normalScale: new THREE.Vector2(qCfg.normalScale * 0.9, qCfg.normalScale * 0.9),
    roughnessMap: pbrSet && pbrSet.granite ? pbrSet.granite.roughnessMap : null,
    roughness: 0.91,
    metalness: 0.05,
    vertexColors: true,
  });

  const screeMesh = new THREE.InstancedMesh(screeGeo, screeMat, SCREE_PEBBLE_COUNT);
  screeMesh.name = 'TrailFineScreeBed';
  screeMesh.castShadow = false;
  screeMesh.receiveShadow = qCfg.receiveShadow;
  meshes.push(screeMesh);

  const screeData = new Array(SCREE_PEBBLE_COUNT);
  const _screeMat4 = new THREE.Matrix4();
  const _screePos = new THREE.Vector3();
  const _screeQuat = new THREE.Quaternion();
  const _screeEuler = new THREE.Euler();
  const _screeScale = new THREE.Vector3();
  const _screeColor = new THREE.Color();

  // Build anchor list (hero outcrops + loose rocks) so scree clusters organically
  const anchorPoints = [];
  for (let i = 0; i < borderSpecs.length; i++) {
    anchorPoints.push({ x: borderSpecs[i].x, z: borderSpecs[i].z, spread: 0.65 });
  }
  for (let i = 0; i < rocks.length; i++) {
    anchorPoints.push({ x: rocks[i].pos.x, z: rocks[i].pos.z, spread: 0.42 });
  }

  for (let i = 0; i < SCREE_PEBBLE_COUNT; i++) {
    const anchor = anchorPoints[Math.floor(rand() * anchorPoints.length)];
    const ang = rand() * TWO_PI;
    const dist = Math.pow(rand(), 0.72) * anchor.spread + 0.08;
    const px = anchor.x + Math.cos(ang) * dist;
    const pz = anchor.z + Math.sin(ang) * dist;

    // 2–5 cm diameter => 0.01m to 0.025m radius
    const diam = lerp(0.02, 0.05, rand());
    const r = diam * 0.5;
    const sx = r * lerp(0.85, 1.35, rand());
    const sy = r * lerp(0.65, 1.08, rand());
    const sz = r * lerp(0.85, 1.25, rand());
    const rx = lerp(-0.35, 0.35, rand());
    const ry = rand() * TWO_PI;
    const rz = lerp(-0.35, 0.35, rand());

    screeData[i] = { x: px, z: pz, r, sx, sy, sz, rx, ry, rz };

    _screePos.set(px, sy * 0.42, pz);
    _screeEuler.set(rx, ry, rz);
    _screeQuat.setFromEuler(_screeEuler);
    _screeScale.set(sx, sy, sz);
    _screeMat4.compose(_screePos, _screeQuat, _screeScale);
    screeMesh.setMatrixAt(i, _screeMat4);

    // Rich granite / dark slate / pale quartzite mineral tones
    const paletteRoll = rand();
    if (paletteRoll < 0.38) {
      // Alpine granite
      const t = lerp(0.68, 0.92, rand());
      _screeColor.setRGB(t * 1.02, t * 0.99, t * 0.94);
    } else if (paletteRoll < 0.72) {
      // Dark fractured slate
      const t = lerp(0.32, 0.54, rand());
      _screeColor.setRGB(t * 0.94, t * 0.99, t * 1.10);
    } else {
      // Pale chipped quartzite
      const t = lerp(0.84, 1.02, rand());
      _screeColor.setRGB(t, t * 0.98, t * 0.92);
    }
    if (screeMesh.setColorAt) screeMesh.setColorAt(i, _screeColor);
  }
  screeMesh.instanceMatrix.needsUpdate = true;
  if (screeMesh.instanceColor) screeMesh.instanceColor.needsUpdate = true;
  group.add(screeMesh);

  /* ------------------------------------------------------------------------ */
  /* Camera-Facing Soft Wispy Dust Sprites (48) — Zero Crossed-Plane Seams    */
  /* ------------------------------------------------------------------------ */

  const dustGroup = new THREE.Group();
  dustGroup.name = 'RockDustSpritePool';
  group.add(dustGroup);

  const dustPool = new Array(DUST_POOL_SIZE);
  const dustMats = new Array(DUST_POOL_SIZE);
  for (let i = 0; i < DUST_POOL_SIZE; i++) {
    const sMat = new THREE.SpriteMaterial({
      color: 0xd0c1aa,
      map: dustTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(sMat);
    sprite.visible = false;
    sprite.position.set(0, -100, 0);
    sprite.scale.set(0.1, 0.1, 1);
    dustGroup.add(sprite);
    dustMats[i] = sMat;
    dustPool[i] = {
      active: false,
      sprite,
      mat: sMat,
      x: 0, y: -100, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0, life: 0.75,
      scaleStart: 0.12, scaleEnd: 0.48,
      baseOpacity: 0.48,
      rot: 0, spin: 0,
    };
  }
  let dustCursor = 0;

  /* ------------------------------------------------------------------------ */
  /* Sharp 3D Flying Stone Chip Pool (48 instanced shards)                    */
  /* ------------------------------------------------------------------------ */

  const chipGeo = buildGravelChipGeometry(THREE, seed + 1234);
  const chipMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
    metalness: 0.06,
    vertexColors: true,
  });
  const chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, CHIP_POOL_SIZE);
  chipMesh.name = 'RockGravelChipPool';
  chipMesh.frustumCulled = false;
  chipMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage || 35048);

  const chipColor = new THREE.Color();
  const chipPool = new Array(CHIP_POOL_SIZE);
  for (let i = 0; i < CHIP_POOL_SIZE; i++) {
    chipPool[i] = {
      active: false,
      x: 0, y: -100, z: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      avx: 0, avy: 0, avz: 0,
      age: 0, life: 0.88,
      scale: 0.018,
    };
    const roll = rand();
    if (roll < 0.36) {
      const tone = lerp(0.58, 0.82, rand());
      chipColor.setRGB(tone * 1.02, tone * 0.99, tone * 0.94);
    } else if (roll < 0.70) {
      const tone = lerp(0.26, 0.46, rand());
      chipColor.setRGB(tone * 0.94, tone * 0.98, tone * 1.08);
    } else {
      const tone = lerp(0.76, 0.96, rand());
      chipColor.setRGB(tone, tone * 0.98, tone * 0.92);
    }
    if (chipMesh.setColorAt) chipMesh.setColorAt(i, chipColor);
  }
  if (chipMesh.instanceColor) chipMesh.instanceColor.needsUpdate = true;
  let chipCursor = 0;
  group.add(chipMesh);

  /* ------------------------------------------------------------------------ */
  /* Pre-allocated Scratch Math Objects (Zero Allocations in update())        */
  /* ------------------------------------------------------------------------ */

  const _mat4 = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _pos = new THREE.Vector3();
  const _scale = new THREE.Vector3();
  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  let dustDirty = false;
  let chipDirty = true;
  let particleSeed = (seed * 1664525 + 1013904223) >>> 0;
  let heightsInitialized = false;

  function fastRand() {
    particleSeed = (Math.imul(particleSeed, 1664525) + 1013904223) >>> 0;
    return particleSeed / 4294967296;
  }

  function spawnDustBurst(x, y, z, burstCount, power) {
    const cap = qCfg.maxDust;
    for (let i = 0; i < burstCount; i++) {
      const idx = dustCursor % cap;
      dustCursor++;
      const p = dustPool[idx];
      const ang = fastRand() * TWO_PI;
      const spd = (0.32 + fastRand() * 0.92) * power;
      p.active = true;
      p.x = x + (fastRand() - 0.5) * 0.14;
      p.y = y + 0.05 + fastRand() * 0.08;
      p.z = z + (fastRand() - 0.5) * 0.14;
      p.vx = Math.cos(ang) * spd;
      p.vy = (0.50 + fastRand() * 0.88) * power;
      p.vz = Math.sin(ang) * spd;
      p.age = 0;
      p.life = 0.58 + fastRand() * 0.48;
      p.scaleStart = 0.12 + fastRand() * 0.10;
      p.scaleEnd = 0.38 + fastRand() * 0.30 * power;
      p.baseOpacity = 0.36 + fastRand() * 0.22;
      p.rot = fastRand() * TWO_PI;
      p.spin = (fastRand() - 0.5) * 1.6;
    }
    dustDirty = true;
  }

  function spawnChipBurst(x, y, z, baseVx, baseVy, baseVz, burstCount) {
    const cap = qCfg.maxChips;
    for (let i = 0; i < burstCount; i++) {
      const idx = chipCursor % cap;
      chipCursor++;
      const c = chipPool[idx];
      const ang = fastRand() * TWO_PI;
      const spread = 0.85 + fastRand() * 2.05;
      c.active = true;
      c.x = x + (fastRand() - 0.5) * 0.08;
      c.y = y + 0.03 + fastRand() * 0.06;
      c.z = z + (fastRand() - 0.5) * 0.08;
      c.vx = baseVx * 0.55 + Math.cos(ang) * spread;
      c.vy = Math.max(1.25, baseVy * 0.78) + 0.85 + fastRand() * 2.25;
      c.vz = baseVz * 0.55 + Math.sin(ang) * spread;
      c.rx = fastRand() * TWO_PI;
      c.ry = fastRand() * TWO_PI;
      c.rz = fastRand() * TWO_PI;
      c.avx = (fastRand() - 0.5) * 20;
      c.avy = (fastRand() - 0.5) * 20;
      c.avz = (fastRand() - 0.5) * 20;
      c.age = 0;
      c.life = 0.62 + fastRand() * 0.44;
      c.scale = 0.015 + fastRand() * 0.020;
    }
    chipDirty = true;
  }

  function flushParticles() {
    if (dustDirty) {
      for (let i = 0; i < DUST_POOL_SIZE; i++) {
        const p = dustPool[i];
        if (!p.active) {
          if (p.sprite.visible) {
            p.sprite.visible = false;
            p.mat.opacity = 0.0;
          }
        } else {
          const t = p.age / p.life;
          const easeOut = 1 - (1 - t) * (1 - t);
          const fadeIn = smoothstep(0.0, 0.14, t);
          const fadeOut = 1 - smoothstep(0.38, 1.0, t);
          const s = lerp(p.scaleStart, p.scaleEnd, easeOut);
          p.sprite.visible = true;
          p.sprite.position.set(p.x, p.y, p.z);
          p.sprite.scale.set(s * 1.15, s * 0.92, 1);
          p.mat.rotation = p.rot;
          p.mat.opacity = p.baseOpacity * fadeIn * fadeOut;
        }
      }
      dustDirty = false;
    }

    if (chipDirty) {
      for (let i = 0; i < CHIP_POOL_SIZE; i++) {
        const c = chipPool[i];
        if (!c.active) {
          chipMesh.setMatrixAt(i, _zeroMat);
        } else {
          const t = c.age / c.life;
          const shrink = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
          const s = c.scale * shrink;
          _pos.set(c.x, c.y, c.z);
          _euler.set(c.rx, c.ry, c.rz);
          _quat.setFromEuler(_euler);
          _scale.set(s, s, s);
          _mat4.compose(_pos, _quat, _scale);
          chipMesh.setMatrixAt(i, _mat4);
        }
      }
      chipMesh.instanceMatrix.needsUpdate = true;
      chipDirty = false;
    }
  }

  flushParticles();

  function seatOnTerrain(getHeight) {
    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i];
      const gy = getHeight(rock.pos.x, rock.pos.z);
      rock.groundY = gy;
      if (rock.sleeping) {
        rock.pos.y = gy + rock.radius * 0.62;
        rock.mesh.position.copy(rock.pos);
      }
    }
    for (let i = 0; i < borderRocks.length; i++) {
      const br = borderRocks[i];
      const gy = getHeight(br.x, br.z);
      br.mesh.position.y = gy + br.ry * (0.5 - br.sink);
    }
    for (let i = 0; i < SCREE_PEBBLE_COUNT; i++) {
      const sd = screeData[i];
      const gy = getHeight(sd.x, sd.z);
      _pos.set(sd.x, gy + sd.sy * 0.42, sd.z);
      _euler.set(sd.rx, sd.ry, sd.rz);
      _quat.setFromEuler(_euler);
      _scale.set(sd.sx, sd.sy, sd.sz);
      _mat4.compose(_pos, _quat, _scale);
      screeMesh.setMatrixAt(i, _mat4);
    }
    screeMesh.instanceMatrix.needsUpdate = true;
    heightsInitialized = true;
  }

  /* ------------------------------------------------------------------------ */
  /* Public Update Loop (Zero Per-Frame Heap Allocations)                     */
  /* ------------------------------------------------------------------------ */

  function update(dt, bikeState, getHeight) {
    const safeDt = dt > 0 ? (dt > 0.05 ? 0.05 : dt) : 0;
    const useHeight = typeof getHeight === 'function';

    if (useHeight && !heightsInitialized) {
      seatOnTerrain(getHeight);
    }

    const hasBike = bikeState !== null && bikeState !== undefined;
    const bikeSpeed = hasBike && bikeState.speed !== undefined ? bikeState.speed : 0;
    const bikeActive = hasBike && bikeSpeed > 2.5;
    const bx = hasBike ? bikeState.x : 0;
    const by = hasBike ? bikeState.y : 0;
    const bz = hasBike ? bikeState.z : 0;
    const bvx = hasBike && bikeState.vx !== undefined ? bikeState.vx : 0;
    const bvz = hasBike && bikeState.vz !== undefined ? bikeState.vz : 0;

    // 1. Update loose interactive rocks
    for (let i = 0; i < rocks.length; i++) {
      const rock = rocks[i];

      if (bikeActive) {
        const dx = rock.pos.x - bx;
        const dz = rock.pos.z - bz;
        const hitR = rock.radius + 0.55;
        const distSq = dx * dx + dz * dz;
        const dy = Math.abs(by - rock.pos.y);

        if (distSq < hitR * hitR && dy < 1.35) {
          const dist = distSq > 0.0001 ? Math.sqrt(distSq) : 0.0001;
          const ox = distSq > 0.0001 ? dx / dist : (i % 2 === 0 ? 1 : -1);
          const oz = distSq > 0.0001 ? dz / dist : 0.25;

          const speedFactor = bikeSpeed * 0.42;
          const massScale = clamp01(1.35 / (0.65 + rock.mass * 0.22));
          const impulse = (1.1 + speedFactor) * massScale;

          rock.vel.x += ox * impulse * (0.9 + fastRand() * 0.55) + bvx * 0.24 * massScale;
          rock.vel.z += oz * impulse * (0.75 + fastRand() * 0.45) + bvz * 0.24 * massScale;
          rock.vel.y = Math.max(rock.vel.y, (1.45 + fastRand() * 1.65) * clamp01(impulse * 0.55));

          const invR = 1 / (rock.radius + 0.05);
          rock.angVel.x += (rock.vel.z * invR) * 0.45 + (fastRand() - 0.5) * 6;
          rock.angVel.y += (fastRand() - 0.5) * 10;
          rock.angVel.z -= (rock.vel.x * invR) * 0.45 + (fastRand() - 0.5) * 6;

          rock.sleeping = false;
          rock.kicked = true;
          rock.sleepTimer = 0;

          spawnDustBurst(rock.pos.x, rock.pos.y, rock.pos.z, 3, clamp01(0.75 + bikeSpeed * 0.06));
          spawnChipBurst(rock.pos.x, rock.pos.y, rock.pos.z, rock.vel.x, rock.vel.y, rock.vel.z, 4);
        }
      }

      if (rock.sleeping || safeDt === 0) continue;

      rock.vel.y += GRAVITY * safeDt;
      rock.pos.x += rock.vel.x * safeDt;
      rock.pos.y += rock.vel.y * safeDt;
      rock.pos.z += rock.vel.z * safeDt;

      const airDrag = 1 - safeDt * 0.18;
      rock.vel.x *= airDrag;
      rock.vel.z *= airDrag;

      rock.rot.x += rock.angVel.x * safeDt;
      rock.rot.y += rock.angVel.y * safeDt;
      rock.rot.z += rock.angVel.z * safeDt;

      const gy = useHeight ? getHeight(rock.pos.x, rock.pos.z) : rock.groundY;
      rock.groundY = gy;
      const restY = gy + rock.radius * 0.62;

      if (rock.pos.y <= restY) {
        rock.pos.y = restY;

        if (rock.vel.y < -0.55) {
          const impactVy = -rock.vel.y;
          rock.vel.y = impactVy * RESTITUTION;
          rock.vel.x *= 0.72;
          rock.vel.z *= 0.72;
          rock.angVel.x *= 0.68;
          rock.angVel.y *= 0.74;
          rock.angVel.z *= 0.68;
          rock.bounceCount++;

          if (impactVy > 1.15) {
            spawnDustBurst(rock.pos.x, gy, rock.pos.z, 2, clamp01(impactVy * 0.25));
            spawnChipBurst(rock.pos.x, gy, rock.pos.z, rock.vel.x * 0.5, impactVy * 0.45, rock.vel.z * 0.5, 3);
          }
        } else {
          rock.vel.y = 0;
          const rollFriction = Math.exp(-safeDt * 4.8);
          const angFriction = Math.exp(-safeDt * 5.2);
          rock.vel.x *= rollFriction;
          rock.vel.z *= rollFriction;
          rock.angVel.x *= angFriction;
          rock.angVel.y *= angFriction;
          rock.angVel.z *= angFriction;

          const linSq = rock.vel.x * rock.vel.x + rock.vel.z * rock.vel.z;
          const angSq = rock.angVel.x * rock.angVel.x + rock.angVel.y * rock.angVel.y + rock.angVel.z * rock.angVel.z;
          if (linSq < 0.008 && angSq < 0.03) {
            rock.sleepTimer += safeDt;
            if (rock.sleepTimer >= 0.35) {
              rock.vel.x = 0;
              rock.vel.y = 0;
              rock.vel.z = 0;
              rock.angVel.x = 0;
              rock.angVel.y = 0;
              rock.angVel.z = 0;
              rock.sleeping = true;
            }
          } else {
            rock.sleepTimer = 0;
          }
        }
      }

      rock.mesh.position.copy(rock.pos);
      rock.mesh.rotation.copy(rock.rot);
    }

    // 2. Update camera-facing dust sprites
    let anyActiveDust = false;
    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const p = dustPool[i];
      if (!p.active) continue;
      anyActiveDust = true;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const drag = 1 - safeDt * 1.9;
      p.vx *= drag;
      p.vz *= drag;
      p.vy *= 1 - safeDt * 1.35;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.rot += p.spin * safeDt;
    }
    if (anyActiveDust) dustDirty = true;

    // 3. Update instanced flying 3D stone chips
    let anyActiveChips = false;
    for (let i = 0; i < CHIP_POOL_SIZE; i++) {
      const c = chipPool[i];
      if (!c.active) continue;
      anyActiveChips = true;
      c.age += safeDt;
      if (c.age >= c.life) {
        c.active = false;
        continue;
      }
      c.vy += GRAVITY * safeDt;
      c.x += c.vx * safeDt;
      c.y += c.vy * safeDt;
      c.z += c.vz * safeDt;
      c.rx += c.avx * safeDt;
      c.ry += c.avy * safeDt;
      c.rz += c.avz * safeDt;

      const gy = useHeight ? getHeight(c.x, c.z) : 0;
      if (c.y <= gy + c.scale * 0.5) {
        c.y = gy + c.scale * 0.5;
        if (c.vy < -0.5) {
          c.vy = -c.vy * 0.35;
          c.vx *= 0.65;
          c.vz *= 0.65;
        } else {
          c.vy = 0;
          c.vx *= 0.8;
          c.vz *= 0.8;
        }
      }
    }
    if (anyActiveChips) chipDirty = true;

    if (dustDirty || chipDirty) {
      flushParticles();
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Demo Kick API (Instant mid-air/mid-roll motion for preview screenshots)  */
  /* ------------------------------------------------------------------------ */

  function triggerDemoKick() {
    const kickTarget = Math.min(8, Math.max(6, Math.floor(rocks.length * 0.28)), rocks.length);
    const candidates = rocks.slice().sort((a, b) => {
      const da = a.pos.x * a.pos.x + a.pos.z * a.pos.z;
      const db = b.pos.x * b.pos.x + b.pos.z * b.pos.z;
      return da - db;
    });

    for (let i = 0; i < kickTarget; i++) {
      const rock = candidates[i];
      const side = rock.pos.x >= 0 ? 1 : -1;
      const arc = i < 4 ? 1.0 : 0.68;

      rock.vel.set(
        side * (1.35 + fastRand() * 1.45),
        (2.15 + fastRand() * 1.65) * arc,
        (fastRand() - 0.35) * 2.1
      );
      rock.angVel.set(
        (fastRand() - 0.5) * 14,
        (fastRand() - 0.5) * 12,
        -side * (6 + fastRand() * 8)
      );
      rock.sleeping = false;
      rock.kicked = true;
      rock.sleepTimer = 0;

      const lift = i < 4 ? lerp(0.16, 0.42, fastRand()) : lerp(0.05, 0.18, fastRand());
      rock.pos.y = rock.groundY + rock.radius * 0.62 + lift;
      rock.pos.x += side * lift * 0.45;
      rock.rot.x += side * 0.65;
      rock.rot.z -= side * 0.82;
      rock.mesh.position.copy(rock.pos);
      rock.mesh.rotation.copy(rock.rot);

      spawnDustBurst(rock.pos.x - side * 0.08, rock.groundY + 0.02, rock.pos.z, 5, 1.12);
      spawnChipBurst(rock.pos.x, rock.groundY + 0.08, rock.pos.z, rock.vel.x * 1.15, rock.vel.y * 1.05, rock.vel.z, 6);
    }

    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const p = dustPool[i];
      if (!p.active) continue;
      const t = 0.16 + fastRand() * 0.22;
      p.age = t * p.life;
      p.x += p.vx * t;
      p.y += p.vy * t;
      p.z += p.vz * t;
    }
    for (let i = 0; i < CHIP_POOL_SIZE; i++) {
      const c = chipPool[i];
      if (!c.active) continue;
      const t = 0.09 + fastRand() * 0.14;
      c.age = t * c.life;
      c.x += c.vx * t;
      c.y += Math.max(0.04, c.vy * t + 0.5 * GRAVITY * t * t);
      c.z += c.vz * t;
      c.rx += c.avx * t;
      c.ry += c.avy * t;
      c.rz += c.avz * t;
    }
    dustDirty = true;
    chipDirty = true;
    flushParticles();
  }

  /* ------------------------------------------------------------------------ */
  /* Quality Toggle & Clean Disposal                                          */
  /* ------------------------------------------------------------------------ */

  function setQuality(q) {
    if (!QUALITY_CONFIG[q]) return;
    currentQuality = q;
    qCfg = QUALITY_CONFIG[q];

    graniteMat.normalScale.set(qCfg.normalScale, qCfg.normalScale);
    slateMat.normalScale.set(qCfg.normalScale * 1.12, qCfg.normalScale * 1.12);
    quartziteMat.normalScale.set(qCfg.normalScale * 1.05, qCfg.normalScale * 1.05);
    screeMat.normalScale.set(qCfg.normalScale * 0.9, qCfg.normalScale * 0.9);
    graniteMat.needsUpdate = true;
    slateMat.needsUpdate = true;
    quartziteMat.needsUpdate = true;
    screeMat.needsUpdate = true;

    for (let i = 0; i < textures.length; i++) {
      textures[i].anisotropy = qCfg.anisotropy;
      textures[i].needsUpdate = true;
    }
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].castShadow = meshes[i] === screeMesh ? false : qCfg.castShadow;
      meshes[i].receiveShadow = qCfg.receiveShadow;
    }
  }

  function dispose() {
    for (let i = 0; i < protoGeos.length; i++) protoGeos[i].dispose();
    for (let i = 0; i < borderGeos.length; i++) borderGeos[i].dispose();
    screeGeo.dispose();
    chipGeo.dispose();
    graniteMat.dispose();
    slateMat.dispose();
    quartziteMat.dispose();
    screeMat.dispose();
    chipMat.dispose();
    for (let i = 0; i < dustMats.length; i++) dustMats[i].dispose();
    if (pbrSet && typeof pbrSet.dispose === 'function') {
      pbrSet.dispose();
    } else {
      for (let i = 0; i < textures.length; i++) textures[i].dispose();
    }
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  function clearParticles() {
    for (let i = 0; i < dustPool.length; i++) {
      dustPool[i].alive = false;
      dustPool[i].sprite.visible = false;
    }
    for (let i = 0; i < chipPool.length; i++) {
      chipPool[i].alive = false;
    }
    dustDirty = true;
    chipDirty = true;
    flushParticles();
  }

  return {
    group,
    rocks,
    update,
    clearParticles,
    triggerDemoKick,
    setQuality,
    dispose,
  };
}
