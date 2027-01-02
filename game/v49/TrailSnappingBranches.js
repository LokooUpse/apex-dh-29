/**
 * TrailSnappingBranches.js
 * 100% offline, standalone Three.js ES module.
 *
 * AAA close-up botanical dry alpine pine/spruce fallen branches laid across a trail.
 * Uses shared procedural PBR textures from `./TrailBranchTextures.js`.
 *
 * Each branch consists of two pre-fitted halves (`leftHalf`, `rightHalf`)
 * joined seamlessly at a crooked fracture seam with:
 *   - Twisted, organically gnarled tapered main boughs (bark knots, radial bumps, helical ridges)
 *   - 6-10 forked secondary & tertiary dry twigs per branch
 *   - Jagged multi-shard pale exposed heartwood fracture crowns at the seam
 *   - Curved 3D alpha-tested pine-needle spray cards on twig tips
 *   - Sculpted miniature 3D weathered alpine spruce cones (layered scale rings) on ~40% of branches
 *   - Grounded static fallen pine needle & tiny broken twig litter along trail margins
 *
 * Dynamic mid-snap debris pool (InstancedMesh, zero per-frame allocations):
 *   - 50 elongated sharp 3D pale-heartwood splinter shards
 *   - 60 fluttering dry pine needles
 *   - 20 soft wispy bark-dust puffs (PlaneGeometry + dustTex, zero icosahedrons)
 */

import { createTrailBranchPBRSet } from './TrailBranchTextures.js';

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32)
// ---------------------------------------------------------------------------
function createRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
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

// ---------------------------------------------------------------------------
// Low-level Geometry Accumulator (for fast merged sub-meshes per branch half)
// ---------------------------------------------------------------------------
function createGeomBuilder() {
  return {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
    vertCount: 0,
  };
}

function finalizeGeomBuilder(THREE, builder) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(builder.positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(builder.normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(builder.uvs, 2));
  geom.setIndex(builder.indices);
  return geom;
}

// Compute orthonormal frame along curve samples using parallel transport
function computeParallelFrames(THREE, points) {
  const n = points.length;
  const tangents = new Array(n);
  const normals = new Array(n);
  const binormals = new Array(n);

  for (let i = 0; i < n; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    tangents[i] = new THREE.Vector3().subVectors(next, prev).normalize();
  }

  const up = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  normals[0] = new THREE.Vector3().crossVectors(tangents[0], up).normalize();
  binormals[0] = new THREE.Vector3().crossVectors(tangents[0], normals[0]).normalize();

  const q = new THREE.Quaternion();
  for (let i = 1; i < n; i++) {
    q.setFromUnitVectors(tangents[i - 1], tangents[i]);
    normals[i] = normals[i - 1].clone().applyQuaternion(q).normalize();
    binormals[i] = new THREE.Vector3().crossVectors(tangents[i], normals[i]).normalize();
  }

  return { tangents, normals, binormals };
}

/**
 * Append a twisted, organically gnarled tapered curved tube to a geometry builder.
 */
function appendTaperedTube(
  THREE,
  builder,
  curve,
  tubularSegments,
  radialSegments,
  rStart,
  rEnd,
  wobbleFn,
  uvU = 1,
  uvV = 2,
  capStart = false,
  capEnd = false,
  twistTotal = 0
) {
  const pts = curve.getPoints(tubularSegments);
  const { tangents, normals, binormals } = computeParallelFrames(THREE, pts);
  const baseIdx = builder.vertCount;
  const ringStride = radialSegments + 1;

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const baseR = lerp(rStart, rEnd, t);
    const p = pts[i];
    const nrm = normals[i];
    const bin = binormals[i];
    const twist = twistTotal * t;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2 + twist;
      const wobble = wobbleFn ? wobbleFn(t, theta) : 1.0;
      const r = baseR * wobble;
      const cx = Math.cos(theta);
      const sy = Math.sin(theta);

      const nx = nrm.x * cx + bin.x * sy;
      const ny = nrm.y * cx + bin.y * sy;
      const nz = nrm.z * cx + bin.z * sy;

      builder.positions.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      builder.normals.push(nx, ny, nz);
      builder.uvs.push(u * uvU, t * uvV);
      builder.vertCount++;
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = baseIdx + i * ringStride + j;
      const b = baseIdx + (i + 1) * ringStride + j;
      const c = baseIdx + (i + 1) * ringStride + (j + 1);
      const d = baseIdx + i * ringStride + (j + 1);
      builder.indices.push(a, b, d);
      builder.indices.push(b, c, d);
    }
  }

  if (capStart) {
    const cIdx = builder.vertCount;
    const p0 = pts[0];
    const t0 = tangents[0];
    builder.positions.push(p0.x, p0.y, p0.z);
    builder.normals.push(-t0.x, -t0.y, -t0.z);
    builder.uvs.push(0.5, 0.5);
    builder.vertCount++;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const wobble = wobbleFn ? wobbleFn(0, theta) : 1.0;
      const r = rStart * wobble;
      const px = p0.x + (normals[0].x * Math.cos(theta) + binormals[0].x * Math.sin(theta)) * r;
      const py = p0.y + (normals[0].y * Math.cos(theta) + binormals[0].y * Math.sin(theta)) * r;
      const pz = p0.z + (normals[0].z * Math.cos(theta) + binormals[0].z * Math.sin(theta)) * r;
      builder.positions.push(px, py, pz);
      builder.normals.push(-t0.x, -t0.y, -t0.z);
      builder.uvs.push(0.5 + 0.5 * Math.cos(theta), 0.5 + 0.5 * Math.sin(theta));
      builder.vertCount++;
    }
    for (let j = 0; j < radialSegments; j++) {
      builder.indices.push(cIdx, cIdx + 1 + j + 1, cIdx + 1 + j);
    }
  }

  if (capEnd) {
    const cIdx = builder.vertCount;
    const pn = pts[tubularSegments];
    const tn = tangents[tubularSegments];
    builder.positions.push(pn.x, pn.y, pn.z);
    builder.normals.push(tn.x, tn.y, tn.z);
    builder.uvs.push(0.5, 0.5);
    builder.vertCount++;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2 + twistTotal;
      const wobble = wobbleFn ? wobbleFn(1, theta) : 1.0;
      const r = rEnd * wobble;
      const px = pn.x + (normals[tubularSegments].x * Math.cos(theta) + binormals[tubularSegments].x * Math.sin(theta)) * r;
      const py = pn.y + (normals[tubularSegments].y * Math.cos(theta) + binormals[tubularSegments].y * Math.sin(theta)) * r;
      const pz = pn.z + (normals[tubularSegments].z * Math.cos(theta) + binormals[tubularSegments].z * Math.sin(theta)) * r;
      builder.positions.push(px, py, pz);
      builder.normals.push(tn.x, tn.y, tn.z);
      builder.uvs.push(0.5 + 0.5 * Math.cos(theta), 0.5 + 0.5 * Math.sin(theta));
      builder.vertCount++;
    }
    for (let j = 0; j < radialSegments; j++) {
      builder.indices.push(cIdx, cIdx + 1 + j, cIdx + 1 + j + 1);
    }
  }

  return { pts, tangents, normals, binormals };
}

/**
 * Append a jagged pale heartwood fracture splinter spike protruding from `origin` along `dir`.
 * Uses a 4-sided tapered diamond wedge for sharp splinter silhouettes.
 */
function appendSplinterSpike(THREE, builder, origin, dir, normalAxis, binormalAxis, length, width, thickness) {
  const d = dir.clone().normalize();
  const baseCenter = origin.clone();
  const tip = baseCenter.clone().addScaledVector(d, length);

  const p0 = baseCenter.clone().addScaledVector(normalAxis, width);
  const p1 = baseCenter.clone().addScaledVector(binormalAxis, thickness);
  const p2 = baseCenter.clone().addScaledVector(normalAxis, -width);
  const p3 = baseCenter.clone().addScaledVector(binormalAxis, -thickness);
  const ring = [p0, p1, p2, p3];

  const edgeA = new THREE.Vector3();
  const edgeB = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    edgeA.subVectors(b, a);
    edgeB.subVectors(tip, a);
    nrm.crossVectors(edgeA, edgeB).normalize();

    const base = builder.vertCount;
    builder.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, tip.x, tip.y, tip.z);
    builder.normals.push(nrm.x, nrm.y, nrm.z, nrm.x, nrm.y, nrm.z, nrm.x, nrm.y, nrm.z);
    builder.uvs.push(0.1, 0.0, 0.9, 0.0, 0.5, 1.0);
    builder.indices.push(base, base + 1, base + 2);
    builder.vertCount += 3;
  }
}

/**
 * Append a thin torn bark collar edge around the fracture perimeter for close-up realism.
 */
function appendTornBarkCollar(THREE, builder, center, outDir, nAxis, bAxis, radius, rng) {
  const segs = 12;
  const baseIdx = builder.vertCount;
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const cx = Math.cos(theta);
    const sy = Math.sin(theta);
    const rx = nAxis.x * cx + bAxis.x * sy;
    const ry = nAxis.y * cx + bAxis.y * sy;
    const rz = nAxis.z * cx + bAxis.z * sy;
    const rOuter = radius * (1.01 + rng() * 0.12);
    const backLen = lerp(0.012, 0.024, rng());
    const fwdJag = lerp(0.002, 0.016, rng());

    // Inner back ring
    builder.positions.push(
      center.x + rx * radius - outDir.x * backLen,
      center.y + ry * radius - outDir.y * backLen,
      center.z + rz * radius - outDir.z * backLen
    );
    builder.normals.push(rx, ry, rz);
    builder.uvs.push(i / segs, 0.0);
    builder.vertCount++;

    // Flared jagged front lip
    builder.positions.push(
      center.x + rx * rOuter + outDir.x * fwdJag,
      center.y + ry * rOuter + outDir.y * fwdJag,
      center.z + rz * rOuter + outDir.z * fwdJag
    );
    builder.normals.push(
      rx * 0.88 + outDir.x * 0.45,
      ry * 0.88 + outDir.y * 0.45,
      rz * 0.88 + outDir.z * 0.45
    );
    builder.uvs.push(i / segs, 0.35);
    builder.vertCount++;
  }
  for (let i = 0; i < segs; i++) {
    const a = baseIdx + i * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    builder.indices.push(a, b, d);
    builder.indices.push(b, c, d);
  }
}

/**
 * Append a realistic pale split heartwood cap at a fracture seam with an organic jagged perimeter.
 */
function appendJaggedHeartwoodCap(THREE, builder, center, outDir, normalAxis, binormalAxis, radius, rng) {
  const segs = 12;
  const cIdx = builder.vertCount;
  // Slightly pushed center for fractured crown relief
  builder.positions.push(
    center.x + outDir.x * radius * 0.16,
    center.y + outDir.y * radius * 0.16,
    center.z + outDir.z * radius * 0.16
  );
  builder.normals.push(outDir.x, outDir.y, outDir.z);
  builder.uvs.push(0.5, 0.5);
  builder.vertCount++;

  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    const r = radius * (0.72 + rng() * 0.25);
    const jag = (rng() - 0.35) * radius * 0.48;
    const px = center.x + (normalAxis.x * Math.cos(theta) + binormalAxis.x * Math.sin(theta)) * r + outDir.x * jag;
    const py = center.y + (normalAxis.y * Math.cos(theta) + binormalAxis.y * Math.sin(theta)) * r + outDir.y * jag;
    const pz = center.z + (normalAxis.z * Math.cos(theta) + binormalAxis.z * Math.sin(theta)) * r + outDir.z * jag;
    builder.positions.push(px, py, pz);
    builder.normals.push(outDir.x, outDir.y, outDir.z);
    builder.uvs.push(0.5 + 0.48 * Math.cos(theta), 0.5 + 0.48 * Math.sin(theta));
    builder.vertCount++;
  }
  for (let i = 0; i < segs; i++) {
    builder.indices.push(cIdx, cIdx + 1 + i, cIdx + 1 + i + 1);
  }
}

/**
 * Append a curved/arched 3D alpha-tested pine-needle spray card (3x3 subdivided grid).
 * Curves gently along its length and cups slightly across its width so it never looks flat.
 */
function appendCurvedNeedleSprayCard(THREE, builder, origin, dir, sideHint, length, width, arch, cup) {
  const d = dir.clone().normalize();
  const s = new THREE.Vector3().crossVectors(d, sideHint);
  if (s.lengthSq() < 1e-4) s.set(1, 0, 0).cross(d);
  s.normalize();
  const up = new THREE.Vector3().crossVectors(s, d).normalize();

  const uSegs = 2; // across width: left, center, right
  const vSegs = 3; // along length: base -> tip
  const baseIdx = builder.vertCount;
  const pos = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs;
    // Graceful downward/upward arch along the spray length
    const archOffset = Math.sin(v * Math.PI) * arch - v * v * arch * 0.45;
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const lat = (u - 0.5) * width;
      // Gentle V-cup across width for volumetric shading
      const cupOffset = Math.abs(u - 0.5) * 2.0 * cup;

      pos.copy(origin)
        .addScaledVector(d, v * length)
        .addScaledVector(s, lat)
        .addScaledVector(up, archOffset + cupOffset);

      // Tilted normal matching arch & cup slope
      const slopeLen = Math.cos(v * Math.PI) * (arch / Math.max(0.02, length));
      const slopeLat = (u < 0.5 ? -1 : u > 0.5 ? 1 : 0) * (cup / Math.max(0.01, width * 0.5));
      nrm.copy(up)
        .addScaledVector(d, -slopeLen * 0.65)
        .addScaledVector(s, -slopeLat * 0.5)
        .normalize();

      builder.positions.push(pos.x, pos.y, pos.z);
      builder.normals.push(nrm.x, nrm.y, nrm.z);
      builder.uvs.push(u, v);
      builder.vertCount++;
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = baseIdx + iv * stride + iu;
      const b = a + 1;
      const c = a + stride + 1;
      const dIdx = a + stride;
      builder.indices.push(a, dIdx, b);
      builder.indices.push(b, dIdx, c);
    }
  }
}

/**
 * Append a slender 3D dry pine needle blade for close-up micro-silhouette and particle pool.
 */
function appendNeedleBlade(THREE, builder, origin, dir, side, length, width) {
  const d = dir.clone().normalize();
  const s = side.clone().normalize();
  const up = new THREE.Vector3().crossVectors(d, s).normalize();

  const pBase = origin.clone();
  const pMidL = pBase.clone().addScaledVector(d, length * 0.45).addScaledVector(s, width * 0.5).addScaledVector(up, length * 0.06);
  const pMidR = pBase.clone().addScaledVector(d, length * 0.45).addScaledVector(s, -width * 0.5).addScaledVector(up, length * 0.06);
  const pTip = pBase.clone().addScaledVector(d, length).addScaledVector(up, -length * 0.045);

  const base = builder.vertCount;
  builder.positions.push(
    pBase.x, pBase.y, pBase.z,
    pMidL.x, pMidL.y, pMidL.z,
    pTip.x, pTip.y, pTip.z,
    pMidR.x, pMidR.y, pMidR.z
  );
  builder.normals.push(
    up.x, up.y, up.z,
    up.x, up.y, up.z,
    up.x, up.y, up.z,
    up.x, up.y, up.z
  );
  builder.uvs.push(0.5, 0, 1, 0.45, 0.5, 1, 0, 0.45);
  builder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  builder.vertCount += 4;
}

/**
 * Append a sculpted miniature 3D weathered alpine spruce cone with layered overlapping scale rings.
 */
function appendSpruceCone(THREE, builder, attachPos, hangDir, coneLen, coneRadius, rng) {
  const axis = hangDir.clone().normalize();
  const ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const uAxis = new THREE.Vector3().crossVectors(axis, ref).normalize();
  const vAxis = new THREE.Vector3().crossVectors(axis, uAxis).normalize();

  // Short woody stem connecting twig to cone crown
  const stemLen = coneLen * 0.24;
  const coneTop = attachPos.clone().addScaledVector(axis, stemLen);
  const stemCurve = new THREE.CatmullRomCurve3([
    attachPos.clone(),
    attachPos.clone().addScaledVector(axis, stemLen * 0.5).addScaledVector(uAxis, coneRadius * 0.14),
    coneTop,
  ]);
  appendTaperedTube(THREE, builder, stemCurve, 2, 4, coneRadius * 0.14, coneRadius * 0.19, null, 0.4, 0.5, false, false);

  // Inner tapered woody core
  const coneTip = coneTop.clone().addScaledVector(axis, coneLen);
  const coreCurve = new THREE.CatmullRomCurve3([
    coneTop,
    coneTop.clone().addScaledVector(axis, coneLen * 0.5),
    coneTip,
  ]);
  appendTaperedTube(THREE, builder, coreCurve, 4, 6, coneRadius * 0.52, coneRadius * 0.18, null, 0.8, 1.0, true, true);

  // Layered overlapping scale rings (7 rings, 5-7 petal scales each)
  const rings = 7;
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const radialDir = new THREE.Vector3();
  const tangentDir = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();

  for (let r = 0; r < rings; r++) {
    const rt = r / (rings - 1); // 0 = base near stem, 1 = tapered apex
    // Profile swells near rt = 0.28 then tapers neatly toward tip
    const profile = Math.sin(Math.pow(clamp(rt, 0.02, 0.99), 0.72) * Math.PI);
    const ringRadius = coneRadius * (0.34 + 0.66 * profile);
    const scalesInRing = r < 2 ? 6 : r < 5 ? 7 : 5;
    const scaleLen = coneLen * lerp(0.28, 0.19, rt);
    const scaleW = ringRadius * lerp(0.62, 0.75, rt);
    const splay = lerp(0.62, 0.36, rt); // open dry alpine spruce scales flare outward
    const angleOffset = r * 0.52; // spiral phyllotaxis stagger

    const ringCenter = coneTop.clone().addScaledVector(axis, rt * coneLen * 0.88);

    for (let s = 0; s < scalesInRing; s++) {
      const theta = angleOffset + (s / scalesInRing) * Math.PI * 2 + (rng() - 0.5) * 0.12;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);

      radialDir.set(
        uAxis.x * ct + vAxis.x * st,
        uAxis.y * ct + vAxis.y * st,
        uAxis.z * ct + vAxis.z * st
      ).normalize();
      tangentDir.set(
        -uAxis.x * st + vAxis.x * ct,
        -uAxis.y * st + vAxis.y * ct,
        -uAxis.z * st + vAxis.z * ct
      ).normalize();

      // Scale base attached to inner core
      p0.copy(ringCenter).addScaledVector(radialDir, coneRadius * 0.28);
      // Mid-flared shoulders
      p1.copy(ringCenter)
        .addScaledVector(axis, scaleLen * 0.55)
        .addScaledVector(radialDir, ringRadius * splay + coneRadius * 0.16)
        .addScaledVector(tangentDir, scaleW * 0.5);
      p3.copy(ringCenter)
        .addScaledVector(axis, scaleLen * 0.55)
        .addScaledVector(radialDir, ringRadius * splay + coneRadius * 0.16)
        .addScaledVector(tangentDir, -scaleW * 0.5);
      // Rounded-pointed slightly recurved scale tip
      p2.copy(ringCenter)
        .addScaledVector(axis, scaleLen * 1.02)
        .addScaledVector(radialDir, ringRadius * (splay + 0.22) + coneRadius * 0.10);

      e1.subVectors(p1, p0);
      e2.subVectors(p3, p0);
      nrm.crossVectors(e1, e2).normalize();

      const base = builder.vertCount;
      builder.positions.push(
        p0.x, p0.y, p0.z,
        p1.x, p1.y, p1.z,
        p2.x, p2.y, p2.z,
        p3.x, p3.y, p3.z
      );
      builder.normals.push(
        nrm.x, nrm.y, nrm.z,
        nrm.x, nrm.y, nrm.z,
        nrm.x, nrm.y, nrm.z,
        nrm.x, nrm.y, nrm.z
      );
      builder.uvs.push(0.5, 0.0, 0.9, 0.55, 0.5, 1.0, 0.1, 0.55);
      builder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      builder.vertCount += 4;
    }
  }
}

// ---------------------------------------------------------------------------
// Instanced Particle Geometries
// ---------------------------------------------------------------------------
function createSplinterShardGeometry(THREE) {
  const b = createGeomBuilder();
  // Elongated sharp pale-heartwood splinter along X axis
  const pts = [
    [-0.062, 0.0, 0.0],
    [-0.018, 0.0068, 0.0042],
    [-0.014, -0.0052, 0.0034],
    [-0.016, 0.0044, -0.0048],
    [-0.012, -0.0042, -0.0038],
    [0.068, 0.0012, 0.0],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 1], [0, 4, 3], [0, 2, 4],
    [5, 1, 2], [5, 1, 3], [5, 3, 4], [5, 4, 2],
  ];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    vA.set(pts[f[0]][0], pts[f[0]][1], pts[f[0]][2]);
    vB.set(pts[f[1]][0], pts[f[1]][1], pts[f[1]][2]);
    vC.set(pts[f[2]][0], pts[f[2]][1], pts[f[2]][2]);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    n.crossVectors(e1, e2).normalize();
    const base = b.vertCount;
    b.positions.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
    b.normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
    b.uvs.push(0.05, 0.05, 0.95, 0.05, 0.5, 0.95);
    b.indices.push(base, base + 1, base + 2);
    b.vertCount += 3;
  }
  return finalizeGeomBuilder(THREE, b);
}

function createNeedleParticleGeometry(THREE) {
  const b = createGeomBuilder();
  appendNeedleBlade(
    THREE,
    b,
    new THREE.Vector3(-0.029, 0, 0),
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    0.058,
    0.006
  );
  return finalizeGeomBuilder(THREE, b);
}

function createLitterTwigGeometry(THREE) {
  const b = createGeomBuilder();
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.075, 0.0, 0.005),
    new THREE.Vector3(-0.01, 0.006, -0.006),
    new THREE.Vector3(0.075, 0.001, 0.008),
  ]);
  appendTaperedTube(THREE, b, curve, 4, 5, 0.0065, 0.0032, null, 0.5, 0.9, true, true, 0.35);
  return finalizeGeomBuilder(THREE, b);
}

// ---------------------------------------------------------------------------
// Main Factory Export
// ---------------------------------------------------------------------------
export function createTrailSnappingBranches(THREE, options = {}) {
  const seed = options.seed !== undefined ? options.seed : 49107;
  const count = options.count !== undefined ? options.count : 14;
  const areaLength = options.areaLength !== undefined ? options.areaLength : 14;
  const trailWidth = options.trailWidth !== undefined ? options.trailWidth : 3.0;
  const textureSize = options.textureSize !== undefined ? options.textureSize : 512;
  let currentQuality = options.quality || 'ultra';
  const initGetHeight = typeof options.getHeight === 'function' ? options.getHeight : null;

  const rng = createRng(seed);
  const group = new THREE.Group();
  group.name = 'TrailSnappingBranches';

  // Import shared PBR textures from TrailBranchTextures.js
  const pbrSet = createTrailBranchPBRSet(THREE, { textureSize, seed });
  const barkTex = pbrSet.bark || {};
  const heartwoodMap = pbrSet.heartwood && pbrSet.heartwood.map ? pbrSet.heartwood.map : pbrSet.heartwood;
  const heartwoodNormal = pbrSet.heartwood && pbrSet.heartwood.normalMap ? pbrSet.heartwood.normalMap : null;
  const heartwoodRough = pbrSet.heartwood && pbrSet.heartwood.roughnessMap ? pbrSet.heartwood.roughnessMap : null;
  const needleTex = pbrSet.needleTex || null;
  const dustTex = pbrSet.dustTex || null;

  const barkMaterial = new THREE.MeshStandardMaterial({
    map: barkTex.map || null,
    normalMap: barkTex.normalMap || null,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: barkTex.roughnessMap || null,
    roughness: 1.0,
    metalness: 0.0,
    color: 0xffffff,
  });

  const heartwoodMaterial = new THREE.MeshStandardMaterial({
    map: heartwoodMap || null,
    normalMap: heartwoodNormal,
    roughnessMap: heartwoodRough,
    roughness: heartwoodRough ? 1.0 : 0.82,
    metalness: 0.0,
    color: 0xf6e6c4,
  });

  const coneMaterial = new THREE.MeshStandardMaterial({
    map: barkTex.map || null,
    normalMap: barkTex.normalMap || null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.91,
    metalness: 0.0,
    color: 0x7c5a41,
    side: THREE.DoubleSide,
  });

  // Alpha-tested 3D pine-needle spray card material
  const needleSprayMaterial = new THREE.MeshStandardMaterial({
    map: needleTex,
    alphaTest: 0.32,
    roughness: 0.85,
    metalness: 0.0,
    color: 0xffffff,
    side: THREE.DoubleSide,
  });

  // Single 3D dry needle blades (accent tufts & fallen litter)
  const needleBladeMaterial = new THREE.MeshStandardMaterial({
    color: 0x9b5a2e,
    roughness: 0.87,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const splinterParticleMaterial = new THREE.MeshStandardMaterial({
    map: heartwoodMap || null,
    color: 0xf8e9c8,
    roughness: 0.78,
    metalness: 0.0,
  });

  const needleParticleMaterial = new THREE.MeshStandardMaterial({
    color: 0xad6832,
    roughness: 0.85,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // Soft wispy bark-dust puffs (PlaneGeometry + dustTex, zero icosahedrons)
  const dustParticleMaterial = new THREE.MeshStandardMaterial({
    map: dustTex,
    color: 0xd8c3a5,
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const disposableGeometries = [];
  const branches = [];

  // Quality helpers
  const radialSegs = currentQuality === 'low' ? 6 : currentQuality === 'medium' ? 8 : 11;
  const stemSegsPerHalf = currentQuality === 'low' ? 8 : currentQuality === 'medium' ? 11 : 14;

  // Build each gnarled 2-half fallen branch assembly
  for (let i = 0; i < count; i++) {
    const branchGroup = new THREE.Group();
    branchGroup.name = `SnappingBranch_${i}`;

    const totalLen = lerp(0.76, 1.42, rng());
    const halfLen = totalLen * 0.5;
    const baseRadius = lerp(0.023, 0.038, rng());
    const tipRadius = baseRadius * lerp(0.30, 0.48, rng());
    const breakOffset = (rng() - 0.5) * 0.1 * totalLen;

    // Gnarled organic bend + arch along the full bough
    const bendZ = (rng() - 0.5) * 0.22 * totalLen;
    const archY = lerp(0.014, 0.044, rng());
    const wobblePhase = rng() * Math.PI * 2;
    const twistAmount = lerp(0.65, 1.45, rng()) * (rng() > 0.5 ? 1 : -1);
    const knotA = 0.18 + rng() * 0.28;
    const knotB = 0.58 + rng() * 0.28;

    const fullCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-halfLen, 0.005, (rng() - 0.5) * 0.06),
      new THREE.Vector3(-halfLen * 0.48, archY, bendZ * 0.72),
      new THREE.Vector3(breakOffset, archY * 0.92 + (rng() - 0.5) * 0.012, bendZ * 0.22),
      new THREE.Vector3(halfLen * 0.46, archY * 0.68, -bendZ * 0.52),
      new THREE.Vector3(halfLen, 0.005, (rng() - 0.5) * 0.06),
    ]);

    // Determine exact fracture seam point & radius
    const breakT = clamp(0.5 + breakOffset / totalLen, 0.42, 0.58);
    const seamPos = fullCurve.getPoint(breakT);
    const seamTangent = fullCurve.getTangent(breakT).normalize();
    const seamRadius = lerp(baseRadius, tipRadius, Math.abs(breakT - 0.34));

    const leftSamples = [];
    const rightSamples = [];
    for (let s = 0; s <= 6; s++) {
      leftSamples.push(fullCurve.getPoint(lerp(0, breakT, s / 6)));
      rightSamples.push(fullCurve.getPoint(lerp(breakT, 1, s / 6)));
    }
    const leftCurve = new THREE.CatmullRomCurve3(leftSamples);
    const rightCurve = new THREE.CatmullRomCurve3(rightSamples);

    const leftPivot = leftCurve.getPoint(0.45);
    const rightPivot = rightCurve.getPoint(0.55);

    // 6-10 forked secondary dry twigs per branch
    const totalTwigs = 6 + Math.floor(rng() * 5); // 6..10
    const leftTwigCount = Math.max(2, Math.floor(totalTwigs * 0.5 + (rng() > 0.5 ? 1 : 0)));
    const rightTwigCount = Math.max(2, totalTwigs - leftTwigCount);

    // ~40% of branches carry weathered alpine spruce cones (bias slightly so foreground always shows some)
    const branchHasCone = rng() < 0.44;
    let placedConeOnBranch = false;

    function buildHalf(isLeft, curve, pivot, twigCount) {
      const halfGroup = new THREE.Group();
      halfGroup.name = isLeft ? `Branch_${i}_LeftHalf` : `Branch_${i}_RightHalf`;

      const barkBuilder = createGeomBuilder();
      const heartBuilder = createGeomBuilder();
      const sprayBuilder = createGeomBuilder();
      const needleBuilder = createGeomBuilder();
      const coneBuilder = createGeomBuilder();

      const localPts = curve.getPoints(6).map((p) => p.clone().sub(pivot));
      const localCurve = new THREE.CatmullRomCurve3(localPts);

      const r0 = isLeft ? baseRadius * 0.78 : seamRadius;
      const r1 = isLeft ? seamRadius : tipRadius;

      // Rich gnarled bark wobble: oval eccentricity, 2 bark knots, helical ridge, fine bumps
      const wobbleFn = (t, theta) => {
        const oval = 1.0 + 0.095 * Math.cos(theta * 2 + wobblePhase);
        const knotDistA = Math.abs(t - knotA);
        const knotDistB = Math.abs(t - knotB);
        const kA = knotDistA < 0.14 ? 0.19 * Math.pow(1 - knotDistA / 0.14, 1.5) : 0;
        const kB = knotDistB < 0.12 ? 0.14 * Math.pow(1 - knotDistB / 0.12, 1.5) : 0;
        const barkRidge = 0.048 * Math.sin(theta * 5 + t * 14 + wobblePhase);
        const microBump = 0.028 * Math.sin(theta * 3 - t * 21 + wobblePhase * 1.7);
        return oval + kA + kB + barkRidge + microBump;
      };

      const frames = appendTaperedTube(
        THREE,
        barkBuilder,
        localCurve,
        stemSegsPerHalf,
        radialSegs,
        r0,
        r1,
        wobbleFn,
        1.0,
        2.4,
        isLeft,   // cap outer end on left half
        !isLeft,  // cap outer end on right half
        twistAmount * 0.5
      );

      // Fracture seam: torn bark collar + jagged pale heartwood crown + 7-11 splinter shards
      const seamLocalIdx = isLeft ? stemSegsPerHalf : 0;
      const seamLocalPos = frames.pts[seamLocalIdx];
      const outDir = isLeft
        ? frames.tangents[seamLocalIdx].clone()
        : frames.tangents[seamLocalIdx].clone().negate();
      const nAxis = frames.normals[seamLocalIdx];
      const bAxis = frames.binormals[seamLocalIdx];

      appendTornBarkCollar(THREE, barkBuilder, seamLocalPos, outDir, nAxis, bAxis, seamRadius * 0.99, rng);
      appendJaggedHeartwoodCap(THREE, heartBuilder, seamLocalPos, outDir, nAxis, bAxis, seamRadius * 0.95, rng);

      const splinterCount = 7 + Math.floor(rng() * 5); // 7..11 jagged fracture crown shards
      for (let k = 0; k < splinterCount; k++) {
        const ang = (k / splinterCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
        const innerRing = k % 3 === 0;
        const rad = seamRadius * (innerRing ? lerp(0.10, 0.36, rng()) : lerp(0.42, 0.78, rng()));
        const spOrigin = seamLocalPos.clone()
          .addScaledVector(nAxis, Math.cos(ang) * rad)
          .addScaledVector(bAxis, Math.sin(ang) * rad)
          .addScaledVector(outDir, -0.008);
        const spDir = outDir.clone()
          .addScaledVector(nAxis, Math.cos(ang) * lerp(0.05, 0.22, rng()) + (rng() - 0.5) * 0.14)
          .addScaledVector(bAxis, Math.sin(ang) * lerp(0.05, 0.22, rng()) + (rng() - 0.5) * 0.14)
          .normalize();
        const spLen = innerRing ? lerp(0.052, 0.108, rng()) : lerp(0.028, 0.082, rng());
        const spW = lerp(0.0042, 0.0115, rng());
        const spTh = lerp(0.0022, 0.0052, rng());
        appendSplinterSpike(THREE, heartBuilder, spOrigin, spDir, nAxis, bAxis, spLen, spW, spTh);
      }

      // Secondary & tertiary forked dry twigs + curved needle spray cards + spruce cones
      for (let tw = 0; tw < twigCount; tw++) {
        const attachT = isLeft
          ? lerp(0.10, 0.80, (tw + 0.28 + rng() * 0.42) / Math.max(1, twigCount))
          : lerp(0.20, 0.90, (tw + 0.28 + rng() * 0.42) / Math.max(1, twigCount));

        const attachPos = localCurve.getPoint(attachT);
        const stemTan = localCurve.getTangent(attachT).normalize();
        const sideSign = tw % 2 === 0 ? 1 : -1;

        const twLen = lerp(0.13, 0.34, rng());
        const twBaseR = lerp(0.006, 0.012, rng());
        const twTipR = twBaseR * 0.26;

        const lateral = new THREE.Vector3().crossVectors(stemTan, new THREE.Vector3(0, 1, 0));
        if (lateral.lengthSq() < 0.001) lateral.set(0, 0, 1);
        lateral.normalize().multiplyScalar(sideSign * lerp(0.55, 0.98, rng()));

        const twDir = stemTan.clone()
          .multiplyScalar(isLeft ? -lerp(0.32, 0.58, rng()) : lerp(0.32, 0.58, rng()))
          .add(lateral)
          .add(new THREE.Vector3(0, lerp(0.20, 0.68, rng()), 0))
          .normalize();

        const p1 = attachPos.clone()
          .addScaledVector(twDir, twLen * 0.35)
          .add(new THREE.Vector3(0, lerp(0.012, 0.032, rng()), (rng() - 0.5) * 0.025));
        const p2 = attachPos.clone()
          .addScaledVector(twDir, twLen * 0.72)
          .add(new THREE.Vector3((rng() - 0.5) * 0.025, lerp(0.016, 0.048, rng()), (rng() - 0.5) * 0.035));
        const pEnd = attachPos.clone()
          .addScaledVector(twDir, twLen)
          .add(new THREE.Vector3(0, lerp(0.008, 0.062, rng()), (rng() - 0.5) * 0.045));

        const twigCurve = new THREE.CatmullRomCurve3([attachPos, p1, p2, pEnd]);
        appendTaperedTube(THREE, barkBuilder, twigCurve, 5, 5, twBaseR, twTipR, null, 0.7, 1.3, false, true, 0.3);

        // Tertiary mini-fork(s)
        const forkCount = twLen > 0.24 ? 2 : (twLen > 0.16 && rng() > 0.25 ? 1 : 0);
        for (let fk = 0; fk < forkCount; fk++) {
          const forkT = fk === 0 ? lerp(0.38, 0.58, rng()) : lerp(0.64, 0.80, rng());
          const forkStart = twigCurve.getPoint(forkT);
          const fkSide = fk % 2 === 0 ? -sideSign : sideSign;
          const forkDir = twDir.clone()
            .add(new THREE.Vector3((rng() - 0.5) * 0.45, lerp(0.22, 0.58, rng()), fkSide * lerp(0.35, 0.65, rng())))
            .normalize();
          const forkLen = twLen * lerp(0.36, 0.56, rng());
          const forkCurve = new THREE.CatmullRomCurve3([
            forkStart,
            forkStart.clone().addScaledVector(forkDir, forkLen * 0.52).add(new THREE.Vector3(0, 0.012, 0)),
            forkStart.clone().addScaledVector(forkDir, forkLen),
          ]);
          appendTaperedTube(THREE, barkBuilder, forkCurve, 3, 4, twBaseR * 0.58, twTipR * 0.65, null, 0.5, 0.85, false, true, 0.15);

          // Curved alpha-tested pine-needle spray card on tertiary fork tip
          const fTip = forkCurve.getPoint(0.78);
          const fUp = new THREE.Vector3(0, 1, 0);
          const fLat = new THREE.Vector3().crossVectors(forkDir, fUp).normalize();
          if (fLat.lengthSq() < 0.001) fLat.set(1, 0, 0);
          appendCurvedNeedleSprayCard(
            THREE,
            sprayBuilder,
            fTip,
            forkDir,
            fUp.clone().addScaledVector(fLat, (rng() - 0.5) * 0.6).normalize(),
            lerp(0.088, 0.135, rng()),
            lerp(0.056, 0.092, rng()),
            lerp(0.010, 0.022, rng()),
            lerp(0.004, 0.012, rng())
          );

          // Micro 3D accent needle blades
          for (let nl = 0; nl < 3; nl++) {
            const nd = forkDir.clone()
              .add(new THREE.Vector3((rng() - 0.5) * 1.1, lerp(0.08, 0.6, rng()), (rng() - 0.5) * 1.1))
              .normalize();
            const ns = new THREE.Vector3(rng() - 0.5, 0.3, rng() - 0.5).cross(nd);
            if (ns.lengthSq() < 0.001) ns.set(0, 1, 0);
            appendNeedleBlade(THREE, needleBuilder, fTip, nd, ns, lerp(0.045, 0.072, rng()), 0.0052);
          }
        }

        // 2-3 fanned arched alpha-tested pine-needle spray cards on secondary twig tip
        const sprayOrigin = twigCurve.getPoint(lerp(0.62, 0.86, rng()));
        const sprayCount = 2 + (rng() > 0.45 ? 1 : 0);
        for (let sc = 0; sc < sprayCount; sc++) {
          const fanAngle = (sc - (sprayCount - 1) * 0.5) * 0.68 + (rng() - 0.5) * 0.25;
          const sDir = twDir.clone()
            .add(new THREE.Vector3(Math.sin(fanAngle) * 0.48, lerp(-0.08, 0.38, rng()), Math.cos(fanAngle) * 0.22 - 0.12))
            .normalize();
          const sideHint = new THREE.Vector3(
            (rng() - 0.5) * 0.7,
            1.0,
            (sc % 2 === 0 ? 1 : -1) * 0.65
          ).normalize();
          appendCurvedNeedleSprayCard(
            THREE,
            sprayBuilder,
            sprayOrigin,
            sDir,
            sideHint,
            lerp(0.115, 0.185, rng()),
            lerp(0.075, 0.128, rng()),
            lerp(0.014, 0.028, rng()),
            lerp(0.006, 0.016, rng())
          );
        }

        // Sparse 3D single needle blades right at the spray collar
        const bladeCount = 3 + Math.floor(rng() * 3);
        for (let nl = 0; nl < bladeCount; nl++) {
          const nd = twDir.clone()
            .add(new THREE.Vector3((rng() - 0.5) * 1.25, lerp(-0.1, 0.65, rng()), (rng() - 0.5) * 1.25))
            .normalize();
          const ns = new THREE.Vector3(rng() - 0.5, 0.2, rng() - 0.5).cross(nd);
          if (ns.lengthSq() < 0.001) ns.set(1, 0, 0);
          appendNeedleBlade(THREE, needleBuilder, sprayOrigin, nd, ns, lerp(0.052, 0.085, rng()), 0.0058);
        }

        // Sculpted miniature weathered alpine spruce cone hanging from twig
        if (branchHasCone && (!placedConeOnBranch || rng() < 0.18)) {
          const cAttach = twigCurve.getPoint(lerp(0.42, 0.74, rng()));
          const hangDir = new THREE.Vector3(
            (rng() - 0.5) * 0.35,
            -0.88 - rng() * 0.22,
            (rng() - 0.5) * 0.35
          ).normalize();
          const coneLen = lerp(0.058, 0.095, rng());
          const coneRad = coneLen * lerp(0.32, 0.42, rng());
          appendSpruceCone(THREE, coneBuilder, cAttach, hangDir, coneLen, coneRad, rng);
          placedConeOnBranch = true;
        }
      }

      const barkGeom = finalizeGeomBuilder(THREE, barkBuilder);
      const heartGeom = finalizeGeomBuilder(THREE, heartBuilder);
      disposableGeometries.push(barkGeom, heartGeom);

      const barkMesh = new THREE.Mesh(barkGeom, barkMaterial);
      barkMesh.castShadow = true;
      barkMesh.receiveShadow = true;
      halfGroup.add(barkMesh);

      const heartMesh = new THREE.Mesh(heartGeom, heartwoodMaterial);
      heartMesh.castShadow = true;
      heartMesh.receiveShadow = true;
      halfGroup.add(heartMesh);

      if (sprayBuilder.vertCount > 0) {
        const sprayGeom = finalizeGeomBuilder(THREE, sprayBuilder);
        disposableGeometries.push(sprayGeom);
        const sprayMesh = new THREE.Mesh(sprayGeom, needleSprayMaterial);
        sprayMesh.castShadow = true;
        sprayMesh.receiveShadow = true;
        halfGroup.add(sprayMesh);
      }

      if (needleBuilder.vertCount > 0) {
        const needleGeom = finalizeGeomBuilder(THREE, needleBuilder);
        disposableGeometries.push(needleGeom);
        const needleMesh = new THREE.Mesh(needleGeom, needleBladeMaterial);
        needleMesh.castShadow = true;
        needleMesh.receiveShadow = true;
        halfGroup.add(needleMesh);
      }

      if (coneBuilder.vertCount > 0) {
        const coneGeom = finalizeGeomBuilder(THREE, coneBuilder);
        disposableGeometries.push(coneGeom);
        const coneMesh = new THREE.Mesh(coneGeom, coneMaterial);
        coneMesh.castShadow = true;
        coneMesh.receiveShadow = true;
        halfGroup.add(coneMesh);
      }

      halfGroup.position.copy(pivot);
      return halfGroup;
    }

    const leftHalf = buildHalf(true, leftCurve, leftPivot, leftTwigCount);
    const rightHalf = buildHalf(false, rightCurve, rightPivot, rightTwigCount);
    branchGroup.add(leftHalf);
    branchGroup.add(rightHalf);

    // Position branch organically across the trail
    const zBand = count > 1 ? lerp(-areaLength * 0.44, areaLength * 0.44, i / (count - 1)) : 0;
    const zJitter = (rng() - 0.5) * (areaLength / Math.max(2, count)) * 0.65;
    const bx = (rng() - 0.5) * trailWidth * 0.72;
    const bz = clamp(zBand + zJitter, -areaLength * 0.48, areaLength * 0.48);
    const by = initGetHeight ? initGetHeight(bx, bz) : 0;
    const yaw = (rng() > 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 1.15;

    branchGroup.position.set(bx, by + baseRadius * 0.55, bz);
    branchGroup.rotation.y = yaw;

    group.add(branchGroup);

    branches.push({
      id: i,
      group: branchGroup,
      leftHalf,
      rightHalf,
      basePosition: new THREE.Vector3(bx, by + baseRadius * 0.55, bz),
      baseYaw: yaw,
      seamLocal: seamPos.clone(),
      seamDirLocal: seamTangent.clone(),
      leftRestPos: leftPivot.clone(),
      rightRestPos: rightPivot.clone(),
      length: totalLen,
      radius: baseRadius,
      hasCone: placedConeOnBranch,
      snapped: false,
      heightSynced: initGetHeight !== null,
      leftPhys: {
        pos: leftPivot.clone(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        rot: new THREE.Euler(0, 0, 0),
        settled: false,
        bounces: 0,
      },
      rightPhys: {
        pos: rightPivot.clone(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        rot: new THREE.Euler(0, 0, 0),
        settled: false,
        bounces: 0,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Static Grounded Litter: Fallen Pine Needles & Tiny Broken Twigs along margins
  // -------------------------------------------------------------------------
  const STATIC_NEEDLE_LITTER = 200;
  const STATIC_TWIG_LITTER = 56;

  const litterNeedleGeom = createNeedleParticleGeometry(THREE);
  const litterTwigGeom = createLitterTwigGeometry(THREE);
  disposableGeometries.push(litterNeedleGeom, litterTwigGeom);

  const litterNeedlesInst = new THREE.InstancedMesh(litterNeedleGeom, needleBladeMaterial, STATIC_NEEDLE_LITTER);
  litterNeedlesInst.name = 'TrailMarginFallenNeedles';
  litterNeedlesInst.receiveShadow = true;
  litterNeedlesInst.castShadow = false;
  group.add(litterNeedlesInst);

  const litterTwigsInst = new THREE.InstancedMesh(litterTwigGeom, barkMaterial, STATIC_TWIG_LITTER);
  litterTwigsInst.name = 'TrailMarginBrokenTwigs';
  litterTwigsInst.receiveShadow = true;
  litterTwigsInst.castShadow = currentQuality !== 'low';
  group.add(litterTwigsInst);

  const litterNeedleData = new Array(STATIC_NEEDLE_LITTER);
  const litterTwigData = new Array(STATIC_TWIG_LITTER);
  const tempColor = new THREE.Color();
  const _lQuat = new THREE.Quaternion();
  const _lEuler = new THREE.Euler();
  const _lPos = new THREE.Vector3();
  const _lScale = new THREE.Vector3();
  const _lMat = new THREE.Matrix4();

  function populateLitterMatrices(heightFn) {
    for (let i = 0; i < STATIC_NEEDLE_LITTER; i++) {
      const d = litterNeedleData[i];
      const y = heightFn ? heightFn(d.x, d.z) : 0;
      _lPos.set(d.x, y + 0.008, d.z);
      _lEuler.set(d.rx, d.ry, d.rz);
      _lQuat.setFromEuler(_lEuler);
      _lScale.set(d.s, d.s, d.s);
      _lMat.compose(_lPos, _lQuat, _lScale);
      litterNeedlesInst.setMatrixAt(i, _lMat);
    }
    litterNeedlesInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < STATIC_TWIG_LITTER; i++) {
      const d = litterTwigData[i];
      const y = heightFn ? heightFn(d.x, d.z) : 0;
      _lPos.set(d.x, y + 0.007, d.z);
      _lEuler.set(d.rx, d.ry, d.rz);
      _lQuat.setFromEuler(_lEuler);
      _lScale.set(d.s, d.s, d.s);
      _lMat.compose(_lPos, _lQuat, _lScale);
      litterTwigsInst.setMatrixAt(i, _lMat);
    }
    litterTwigsInst.instanceMatrix.needsUpdate = true;
  }

  for (let i = 0; i < STATIC_NEEDLE_LITTER; i++) {
    // Cluster 75% near trail margins, 25% loosely near branches
    let lx, lz;
    if (i < STATIC_NEEDLE_LITTER * 0.75 || branches.length === 0) {
      const side = rng() > 0.5 ? 1 : -1;
      lx = side * lerp(trailWidth * 0.24, trailWidth * 0.68, rng());
      lz = (rng() - 0.5) * areaLength * 0.94;
    } else {
      const refB = branches[Math.floor(rng() * branches.length)];
      lx = refB.basePosition.x + (rng() - 0.5) * 0.95;
      lz = refB.basePosition.z + (rng() - 0.5) * 0.85;
    }
    litterNeedleData[i] = {
      x: lx,
      z: lz,
      rx: (rng() - 0.5) * 0.16,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.16,
      s: lerp(0.85, 1.45, rng()),
    };
    const tone = rng();
    tempColor.setRGB(lerp(0.56, 0.92, tone), lerp(0.32, 0.58, tone), lerp(0.14, 0.28, tone));
    litterNeedlesInst.setColorAt(i, tempColor);
  }
  if (litterNeedlesInst.instanceColor) litterNeedlesInst.instanceColor.needsUpdate = true;

  for (let i = 0; i < STATIC_TWIG_LITTER; i++) {
    const side = rng() > 0.5 ? 1 : -1;
    const lx = rng() < 0.7
      ? side * lerp(trailWidth * 0.26, trailWidth * 0.66, rng())
      : (rng() - 0.5) * trailWidth * 0.8;
    const lz = (rng() - 0.5) * areaLength * 0.92;
    litterTwigData[i] = {
      x: lx,
      z: lz,
      rx: (rng() - 0.5) * 0.12,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.12,
      s: lerp(0.65, 1.55, rng()),
    };
  }
  populateLitterMatrices(initGetHeight);
  let litterHeightSynced = initGetHeight !== null;

  // -------------------------------------------------------------------------
  // Dynamic Mid-Snap Particle Burst Pools (InstancedMesh, zero per-frame alloc)
  // 50 elongated sharp 3D splinters + 60 fluttering needles + 20 wispy dust puffs
  // -------------------------------------------------------------------------
  const MAX_SPLINTERS = 50;
  const MAX_NEEDLES = 60;
  const MAX_DUST = 20;

  const splinterGeom = createSplinterShardGeometry(THREE);
  const needleParticleGeom = createNeedleParticleGeometry(THREE);
  const dustGeom = new THREE.PlaneGeometry(0.18, 0.18);
  disposableGeometries.push(splinterGeom, needleParticleGeom, dustGeom);

  const splinterInst = new THREE.InstancedMesh(splinterGeom, splinterParticleMaterial, MAX_SPLINTERS);
  splinterInst.name = 'BranchSplinterBurstPool';
  splinterInst.frustumCulled = false;
  splinterInst.castShadow = true;
  splinterInst.receiveShadow = false;
  group.add(splinterInst);

  const needleInst = new THREE.InstancedMesh(needleParticleGeom, needleParticleMaterial, MAX_NEEDLES);
  needleInst.name = 'BranchNeedleBurstPool';
  needleInst.frustumCulled = false;
  needleInst.castShadow = false;
  needleInst.receiveShadow = false;
  group.add(needleInst);

  const dustInst = new THREE.InstancedMesh(dustGeom, dustParticleMaterial, MAX_DUST);
  dustInst.name = 'BranchBarkDustPool';
  dustInst.frustumCulled = false;
  dustInst.castShadow = false;
  dustInst.receiveShadow = false;
  group.add(dustInst);

  function createParticlePool(maxCount, mesh) {
    const items = new Array(maxCount);
    const hiddenMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < maxCount; i++) {
      items[i] = {
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        scale: 1,
        growRate: 0,
      };
      mesh.setMatrixAt(i, hiddenMat);
    }
    mesh.instanceMatrix.needsUpdate = true;
    return { items, mesh, cursor: 0 };
  }

  const splinterPool = createParticlePool(MAX_SPLINTERS, splinterInst);
  const needlePool = createParticlePool(MAX_NEEDLES, needleInst);
  const dustPool = createParticlePool(MAX_DUST, dustInst);

  for (let i = 0; i < MAX_SPLINTERS; i++) {
    const tone = lerp(0.84, 1.05, rng());
    tempColor.setRGB(tone, tone * 0.96, tone * 0.87);
    splinterInst.setColorAt(i, tempColor);
  }
  if (splinterInst.instanceColor) splinterInst.instanceColor.needsUpdate = true;

  for (let i = 0; i < MAX_NEEDLES; i++) {
    const amber = rng();
    tempColor.setRGB(lerp(0.62, 0.96, amber), lerp(0.35, 0.62, amber), lerp(0.15, 0.28, amber));
    needleInst.setColorAt(i, tempColor);
  }
  if (needleInst.instanceColor) needleInst.instanceColor.needsUpdate = true;

  // -------------------------------------------------------------------------
  // Scratch Math Objects (zero per-frame heap allocations in update)
  // -------------------------------------------------------------------------
  const _seamWorld = new THREE.Vector3();
  const _outWorld = new THREE.Vector3();
  const _perpWorld = new THREE.Vector3();
  const _bikeFwd = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _mat4 = new THREE.Matrix4();
  const _up = new THREE.Vector3(0, 1, 0);
  const _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  const _worldPos = new THREE.Vector3();

  const GRAVITY = 9.81;
  const SNAP_RADIUS_SQ = 0.75 * 0.75;

  let spawnCounter = (seed + 7919) | 0;
  function fastRand() {
    spawnCounter = (spawnCounter + 0x6d2b79f5) | 0;
    let t = Math.imul(spawnCounter ^ (spawnCounter >>> 15), 1 | spawnCounter);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function spawnParticle(pool, x, y, z, vx, vy, vz, ax, ay, az, scale, maxAge, growRate) {
    const p = pool.items[pool.cursor];
    pool.cursor = (pool.cursor + 1) % pool.items.length;
    p.active = true;
    p.pos.set(x, y, z);
    p.vel.set(vx, vy, vz);
    p.rot.set(fastRand() * 6.283, fastRand() * 6.283, fastRand() * 6.283);
    p.angVel.set(ax, ay, az);
    p.age = 0;
    p.maxAge = maxAge;
    p.scale = scale;
    p.growRate = growRate;
  }

  function snapBranch(b, bikeDirX, bikeDirZ, bikeSpeed) {
    if (b.snapped) return;
    b.snapped = true;

    _seamWorld.copy(b.seamLocal).applyQuaternion(b.group.quaternion).add(b.group.position);
    _outWorld.copy(b.seamDirLocal).applyQuaternion(b.group.quaternion).normalize();
    _perpWorld.crossVectors(_outWorld, _up).normalize();

    const impulseScale = clamp(bikeSpeed / 6.0, 0.75, 1.85);
    const forwardBiasX = bikeDirX * impulseScale * 1.1;
    const forwardBiasZ = bikeDirZ * impulseScale * 1.1;

    // Left half launches along -outWorld + outward kick + upward pop + opposing spin
    const lp = b.leftPhys;
    lp.pos.copy(b.leftRestPos);
    lp.rot.set(0, 0, 0);
    lp.settled = false;
    lp.bounces = 0;
    lp.vel.set(
      -_outWorld.x * (1.2 + fastRand() * 0.65) * impulseScale + _perpWorld.x * (fastRand() - 0.5) * 1.1 + forwardBiasX,
      (1.35 + fastRand() * 0.85) * impulseScale,
      -_outWorld.z * (1.2 + fastRand() * 0.65) * impulseScale + _perpWorld.z * (fastRand() - 0.5) * 1.1 + forwardBiasZ
    );
    _quat.copy(b.group.quaternion).invert();
    lp.vel.applyQuaternion(_quat);
    lp.angVel.set(
      (fastRand() - 0.5) * 10,
      (fastRand() - 0.5) * 9,
      6.5 + fastRand() * 6.5
    );

    // Right half launches opposite
    const rp = b.rightPhys;
    rp.pos.copy(b.rightRestPos);
    rp.rot.set(0, 0, 0);
    rp.settled = false;
    rp.bounces = 0;
    rp.vel.set(
      _outWorld.x * (1.25 + fastRand() * 0.65) * impulseScale + _perpWorld.x * (fastRand() - 0.5) * 1.1 + forwardBiasX,
      (1.45 + fastRand() * 0.9) * impulseScale,
      _outWorld.z * (1.25 + fastRand() * 0.65) * impulseScale + _perpWorld.z * (fastRand() - 0.5) * 1.1 + forwardBiasZ
    );
    rp.vel.applyQuaternion(_quat);
    rp.angVel.set(
      (fastRand() - 0.5) * 10,
      (fastRand() - 0.5) * 9,
      -(6.5 + fastRand() * 6.5)
    );

    // Burst 12 elongated sharp pale-heartwood splinters per snap (4 * 12 = 48 <= 50)
    for (let i = 0; i < 12; i++) {
      const ang = fastRand() * Math.PI * 2;
      const spd = (1.1 + fastRand() * 2.2) * impulseScale;
      spawnParticle(
        splinterPool,
        _seamWorld.x + (fastRand() - 0.5) * 0.07,
        _seamWorld.y + 0.03 + fastRand() * 0.05,
        _seamWorld.z + (fastRand() - 0.5) * 0.07,
        Math.cos(ang) * spd + bikeDirX * 0.55,
        (1.65 + fastRand() * 1.85) * impulseScale,
        Math.sin(ang) * spd + bikeDirZ * 0.55,
        (fastRand() - 0.5) * 22,
        (fastRand() - 0.5) * 22,
        (fastRand() - 0.5) * 22,
        0.82 + fastRand() * 0.78,
        1.65 + fastRand() * 0.9,
        0
      );
    }

    // Burst 15 fluttering dry pine needles per snap (4 * 15 = 60 <= 60)
    for (let i = 0; i < 15; i++) {
      const ang = fastRand() * Math.PI * 2;
      const spd = (0.72 + fastRand() * 1.65) * impulseScale;
      spawnParticle(
        needlePool,
        _seamWorld.x + (fastRand() - 0.5) * 0.18,
        _seamWorld.y + 0.04 + fastRand() * 0.07,
        _seamWorld.z + (fastRand() - 0.5) * 0.18,
        Math.cos(ang) * spd,
        (0.95 + fastRand() * 1.45) * impulseScale,
        Math.sin(ang) * spd,
        (fastRand() - 0.5) * 16,
        (fastRand() - 0.5) * 16,
        (fastRand() - 0.5) * 16,
        0.92 + fastRand() * 0.7,
        2.0 + fastRand() * 1.1,
        0
      );
    }

    // Burst 5 soft wispy bark-dust puffs per snap (4 * 5 = 20 <= 20)
    for (let i = 0; i < 5; i++) {
      const ang = fastRand() * Math.PI * 2;
      const spd = 0.24 + fastRand() * 0.58;
      spawnParticle(
        dustPool,
        _seamWorld.x + (fastRand() - 0.5) * 0.10,
        _seamWorld.y + 0.04 + fastRand() * 0.06,
        _seamWorld.z + (fastRand() - 0.5) * 0.10,
        Math.cos(ang) * spd,
        0.48 + fastRand() * 0.52,
        Math.sin(ang) * spd,
        (fastRand() - 0.5) * 2.2,
        (fastRand() - 0.5) * 2.2,
        (fastRand() - 0.5) * 2.2,
        0.92 + fastRand() * 0.55,
        1.0 + fastRand() * 0.55,
        2.25
      );
    }
  }

  function stepHalfPhysics(b, halfMesh, phys, dt, getHeight) {
    if (phys.settled) return;

    phys.vel.y -= GRAVITY * dt;
    phys.pos.x += phys.vel.x * dt;
    phys.pos.y += phys.vel.y * dt;
    phys.pos.z += phys.vel.z * dt;

    phys.rot.x += phys.angVel.x * dt;
    phys.rot.y += phys.angVel.y * dt;
    phys.rot.z += phys.angVel.z * dt;

    _worldPos.copy(phys.pos).applyQuaternion(b.group.quaternion).add(b.group.position);
    const groundWorldY = getHeight ? getHeight(_worldPos.x, _worldPos.z) : 0;
    const minLocalY = (groundWorldY + b.radius * 0.55) - b.group.position.y;

    if (phys.pos.y < minLocalY) {
      phys.pos.y = minLocalY;
      if (phys.vel.y < -0.35 && phys.bounces < 3) {
        phys.vel.y = -phys.vel.y * 0.34;
        phys.vel.x *= 0.68;
        phys.vel.z *= 0.68;
        phys.angVel.multiplyScalar(0.62);
        phys.bounces++;
      } else {
        phys.vel.y = 0;
        const drag = Math.max(0, 1 - dt * 5.2);
        phys.vel.x *= drag;
        phys.vel.z *= drag;
        phys.angVel.multiplyScalar(drag);
        phys.rot.x *= Math.max(0, 1 - dt * 6.0);
        phys.rot.z *= Math.max(0, 1 - dt * 6.0);

        if (phys.vel.lengthSq() < 0.002 && phys.angVel.lengthSq() < 0.02) {
          phys.vel.set(0, 0, 0);
          phys.angVel.set(0, 0, 0);
          phys.settled = true;
        }
      }
    }

    halfMesh.position.copy(phys.pos);
    halfMesh.rotation.copy(phys.rot);
  }

  function stepPool(pool, dt, gravityScale, dragFactor, getHeight, fadeOut, flutterAmp = 0) {
    let anyChanged = false;
    const items = pool.items;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (!p.active) continue;
      anyChanged = true;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        pool.mesh.setMatrixAt(i, _zeroMat);
        continue;
      }

      p.vel.y -= GRAVITY * gravityScale * dt;
      if (flutterAmp > 0) {
        const wave = Math.sin(p.age * 11.0 + i * 1.7);
        p.vel.x += wave * flutterAmp * dt;
        p.vel.z += Math.cos(p.age * 9.0 + i * 2.3) * flutterAmp * dt;
      }
      if (dragFactor > 0) {
        const d = Math.max(0, 1 - dragFactor * dt);
        p.vel.x *= d;
        p.vel.y *= d;
        p.vel.z *= d;
      }

      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.pos.z += p.vel.z * dt;

      p.rot.x += p.angVel.x * dt;
      p.rot.y += p.angVel.y * dt;
      p.rot.z += p.angVel.z * dt;

      const groundY = getHeight ? getHeight(p.pos.x, p.pos.z) : 0;
      if (p.pos.y < groundY + 0.012) {
        p.pos.y = groundY + 0.012;
        if (p.vel.y < -0.2) {
          p.vel.y = -p.vel.y * 0.25;
          p.vel.x *= 0.55;
          p.vel.z *= 0.55;
          p.angVel.multiplyScalar(0.5);
        } else {
          p.vel.set(0, 0, 0);
          p.angVel.set(0, 0, 0);
        }
      }

      const lifeT = p.age / p.maxAge;
      let s = p.scale + p.growRate * p.age;
      if (fadeOut && lifeT > 0.55) {
        s *= (1 - (lifeT - 0.55) / 0.45);
      } else if (!fadeOut && lifeT > 0.8) {
        s *= (1 - (lifeT - 0.8) / 0.2);
      }
      if (s < 0.001) s = 0.001;

      _quat.setFromEuler(p.rot);
      _scale.set(s, s, s);
      _mat4.compose(p.pos, _quat, _scale);
      pool.mesh.setMatrixAt(i, _mat4);
    }

    if (anyChanged) {
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function resetAll() {
    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];
      b.snapped = false;
      b.group.position.copy(b.basePosition);
      b.group.rotation.set(0, b.baseYaw, 0);
      b.leftHalf.position.copy(b.leftRestPos);
      b.leftHalf.rotation.set(0, 0, 0);
      b.rightHalf.position.copy(b.rightRestPos);
      b.rightHalf.rotation.set(0, 0, 0);
      b.leftPhys.pos.copy(b.leftRestPos);
      b.leftPhys.vel.set(0, 0, 0);
      b.leftPhys.angVel.set(0, 0, 0);
      b.leftPhys.rot.set(0, 0, 0);
      b.leftPhys.settled = false;
      b.leftPhys.bounces = 0;
      b.rightPhys.pos.copy(b.rightRestPos);
      b.rightPhys.vel.set(0, 0, 0);
      b.rightPhys.angVel.set(0, 0, 0);
      b.rightPhys.rot.set(0, 0, 0);
      b.rightPhys.settled = false;
      b.rightPhys.bounces = 0;
    }

    const pools = [splinterPool, needlePool, dustPool];
    for (let k = 0; k < pools.length; k++) {
      const pool = pools[k];
      for (let i = 0; i < pool.items.length; i++) {
        pool.items[i].active = false;
        pool.mesh.setMatrixAt(i, _zeroMat);
      }
      pool.cursor = 0;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  function update(dt, bikeState, getHeight) {
    if (!dt || dt <= 0) return;
    const clampedDt = dt > 0.05 ? 0.05 : dt;
    const heightFn = typeof getHeight === 'function' ? getHeight : null;

    if (!litterHeightSynced && heightFn) {
      populateLitterMatrices(heightFn);
      litterHeightSynced = true;
    }

    let hasBike = false;
    let bx = 0, by = null, bz = 0, speed = 0;
    let isAirborne = false;
    _bikeFwd.set(0, 0, 1);

    if (bikeState) {
      if (bikeState.position) {
        bx = bikeState.position.x || 0;
        if (Number.isFinite(bikeState.position.y)) by = bikeState.position.y;
        bz = bikeState.position.z || 0;
        hasBike = true;
      } else if (bikeState.pos) {
        bx = bikeState.pos.x || 0;
        if (Number.isFinite(bikeState.pos.y)) by = bikeState.pos.y;
        bz = bikeState.pos.z || 0;
        hasBike = true;
      } else if (bikeState.x !== undefined && bikeState.z !== undefined) {
        bx = bikeState.x;
        if (Number.isFinite(bikeState.y)) by = bikeState.y;
        bz = bikeState.z;
        hasBike = true;
      }

      isAirborne = Boolean(bikeState.airborne) || bikeState.isGrounded === false;

      let vx = 0, vz = 0, hasVel = false;
      if (bikeState.velocity) {
        vx = bikeState.velocity.x || 0;
        vz = bikeState.velocity.z || 0;
        hasVel = true;
      } else if (bikeState.vx !== undefined || bikeState.vz !== undefined) {
        vx = bikeState.vx || 0;
        vz = bikeState.vz || 0;
        hasVel = true;
      }
      const velSpeed = hasVel ? Math.sqrt(vx * vx + vz * vz) : 0;
      if (velSpeed > 0.05) {
        _bikeFwd.set(vx / velSpeed, 0, vz / velSpeed);
      }
      if (typeof bikeState.speed === 'number' && Number.isFinite(bikeState.speed)) {
        speed = bikeState.speed;
      } else if (typeof bikeState.speedMs === 'number' && Number.isFinite(bikeState.speedMs)) {
        speed = bikeState.speedMs;
      } else {
        speed = velSpeed;
      }

      if (bikeState.forward) {
        const fx = bikeState.forward.x || 0;
        const fz = bikeState.forward.z ?? 1;
        if (fx * fx + fz * fz > 1e-4) {
          _bikeFwd.set(fx, 0, fz).normalize();
        }
      }
    }

    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];

      if (!b.heightSynced && heightFn) {
        const y = heightFn(b.basePosition.x, b.basePosition.z);
        b.basePosition.y = y + b.radius * 0.55;
        if (!b.snapped) {
          b.group.position.y = b.basePosition.y;
        }
        b.heightSynced = true;
      }

      if (!b.snapped) {
        if (hasBike && !isAirborne && speed > 2.0) {
          const dx = bx - b.group.position.x;
          const dz = bz - b.group.position.z;
          const yClear = by === null || Math.abs(by - b.basePosition.y) <= 0.65;
          if (yClear && dx * dx + dz * dz <= SNAP_RADIUS_SQ) {
            snapBranch(b, _bikeFwd.x, _bikeFwd.z, speed);
          }
        }
      } else {
        stepHalfPhysics(b, b.leftHalf, b.leftPhys, clampedDt, heightFn);
        stepHalfPhysics(b, b.rightHalf, b.rightPhys, clampedDt, heightFn);
      }
    }

    stepPool(splinterPool, clampedDt, 1.0, 0.25, heightFn, false, 0);
    stepPool(needlePool, clampedDt, 0.42, 1.35, heightFn, true, 1.15);
    stepPool(dustPool, clampedDt, -0.05, 2.2, heightFn, true, 0);
  }

  /**
   * Deterministic dramatic preview showcase:
   * Leaves several intact branches right in close foreground while snapping
   * 4 foreground branches mid-air so BOTH intact botanical detail and mid-snap
   * explosion are crystal clear!
   */
  function triggerDemoSnap() {
    resetAll();

    // Sort branches closest to trail center (z near 0), then alternate snapping
    // so intact and mid-snap branches sit side-by-side in the foreground.
    const ranked = branches.slice().sort((a, b) => Math.abs(a.basePosition.z) - Math.abs(b.basePosition.z));
    const demoTargets = [];
    for (let i = 0; i < ranked.length && demoTargets.length < 4; i++) {
      if (i % 2 === 0 || ranked.length <= 6) {
        demoTargets.push(ranked[i]);
      }
    }
    if (demoTargets.length < Math.min(4, branches.length)) {
      for (let i = 0; i < ranked.length && demoTargets.length < 4; i++) {
        if (!demoTargets.includes(ranked[i])) demoTargets.push(ranked[i]);
      }
    }

    for (let i = 0; i < demoTargets.length; i++) {
      const b = demoTargets[i];
      snapBranch(b, 0.08 * (i % 2 === 0 ? 1 : -1), -0.98, 7.2 + (i % 3) * 0.9);
    }

    // Advance physics ~0.16s so halves, splinters, needles & dust puffs are dramatically airborne
    const step = 1 / 60;
    for (let s = 0; s < 10; s++) {
      for (let i = 0; i < demoTargets.length; i++) {
        const b = demoTargets[i];
        stepHalfPhysics(b, b.leftHalf, b.leftPhys, step, initGetHeight);
        stepHalfPhysics(b, b.rightHalf, b.rightPhys, step, initGetHeight);
      }
      stepPool(splinterPool, step, 1.0, 0.25, initGetHeight, false, 0);
      stepPool(needlePool, step, 0.42, 1.35, initGetHeight, true, 1.15);
      stepPool(dustPool, step, -0.05, 2.2, initGetHeight, true, 0);
    }
  }

  function setQuality(q) {
    currentQuality = q || 'ultra';
    const castShadows = currentQuality !== 'low';
    const showDust = currentQuality !== 'low';

    for (let i = 0; i < branches.length; i++) {
      const b = branches[i];
      b.leftHalf.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = castShadows;
          child.receiveShadow = true;
        }
      });
      b.rightHalf.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = castShadows;
          child.receiveShadow = true;
        }
      });
    }

    splinterInst.castShadow = castShadows;
    litterTwigsInst.castShadow = castShadows;
    dustInst.visible = showDust;
  }

  function dispose() {
    for (let i = 0; i < disposableGeometries.length; i++) {
      disposableGeometries[i].dispose();
    }
    barkMaterial.dispose();
    heartwoodMaterial.dispose();
    coneMaterial.dispose();
    needleSprayMaterial.dispose();
    needleBladeMaterial.dispose();
    splinterParticleMaterial.dispose();
    needleParticleMaterial.dispose();
    dustParticleMaterial.dispose();

    if (pbrSet && typeof pbrSet.dispose === 'function') {
      pbrSet.dispose();
    }

    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
  }

  setQuality(currentQuality);

  return {
    group,
    branches,
    update,
    reset: resetAll,
    triggerDemoSnap,
    setQuality,
    dispose,
  };
}
