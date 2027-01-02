import { isNodeRendererActive } from '../TSLMaterialUtils.js';
import { createSawdustParticleTSL } from '../TSLEnvironmentShaders.js';
/**
 * TrailFlexingPlanks.js
 * Standalone Three.js ES module for a AAA North-Shore alpine MTB wooden bridge
 * with authentic carpentry, hardware, and crisp spring-damper flex physics.
 *
 * Uses TrailBridgeTextures.js for high-res procedural PBR maps:
 *   import { createTrailBridgePBRSet } from './TrailBridgeTextures.js';
 *
 * Zero per-frame heap allocations inside update(dt, bikeState).
 */

import { createTrailBridgePBRSet } from './TrailBridgeTextures.js';

function createSeededRandom(seed) {
  let state = (seed >>> 0) || 49017;
  return function rand() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Safely collects Three.js Texture instances from a PBR map bundle.
 */
function collectTexturesFromSet(bundle, outArray) {
  if (!bundle) return;
  if (bundle.isTexture) {
    outArray.push(bundle);
    return;
  }
  const keys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'aoMap', 'bumpMap'];
  for (let i = 0; i < keys.length; i++) {
    const tex = bundle[keys[i]];
    if (tex && tex.isTexture) outArray.push(tex);
  }
}

/**
 * Builds a beveled 3D cedar plank geometry centered in X, Y, Z.
 * X = length (across bridge width)
 * Y = thickness (top at +thickness/2)
 * Z = width (along bridge length)
 * Includes subtle organic end-cut angle and edge waviness.
 */
function createBeveledPlankGeometry(THREE, length, thickness, width, bevel, endSkewL, endSkewR, uvOffsetU, uvOffsetV, seed) {
  const b = Math.min(bevel, thickness * 0.24, width * 0.20);
  const hw = width * 0.5;
  const ht = thickness * 0.5;

  const shape = new THREE.Shape();
  shape.moveTo(-hw + b, -ht);
  shape.lineTo(hw - b, -ht);
  shape.lineTo(hw, -ht + b);
  shape.lineTo(hw, ht - b);
  shape.lineTo(hw - b, ht);
  shape.lineTo(-hw + b, ht);
  shape.lineTo(-hw, ht - b);
  shape.lineTo(-hw, -ht + b);
  shape.closePath();

  const extrudeLen = Math.max(0.05, length - b * 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeLen,
    steps: 4,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b * 0.62,
    bevelSegments: 1,
    curveSegments: 1,
  });

  // Orient extrusion axis along X, cross-section along Z/Y
  geom.translate(0, 0, -extrudeLen * 0.5);
  geom.rotateY(Math.PI * 0.5);

  const pos = geom.attributes.position;
  const uv = geom.attributes.uv;
  const nrm = geom.attributes.normal;
  const invLen = 1 / Math.max(0.01, length);
  const invWid = 1 / Math.max(0.01, width);
  const invThk = 1 / Math.max(0.01, thickness);

  // Subtle organic hand-cut end skew and mid-span roughness
  for (let i = 0; i < pos.count; i++) {
    let px = pos.getX(i);
    let py = pos.getY(i);
    let pz = pos.getZ(i);
    const xNorm = px * invLen; // -0.5 .. 0.5
    const endT = Math.max(0, (Math.abs(xNorm) - 0.35) / 0.15);

    if (px < 0) {
      px += pz * endSkewL * endT;
    } else {
      px += pz * endSkewR * endT;
    }

    const wob = (hash2D(Math.round(px * 45), Math.round(pz * 35), seed) - 0.5) * 0.0022;
    const edgeWob = (Math.abs(pz) > hw * 0.8) ? wob * 1.4 : wob * 0.35;
    py += wob * 0.55;
    pz += edgeWob;
    pos.setXYZ(i, px, py, pz);
  }

  geom.computeVertexNormals();

  // Normalize UVs so cedar grain runs cleanly along X with per-plank UV offset
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const ny = Math.abs(nrm.getY(i));
    const nx = Math.abs(nrm.getX(i));

    let u;
    let v;
    if (ny >= 0.45) {
      u = px * invLen + 0.5 + uvOffsetU;
      v = (pz * invWid + 0.5) * 0.82 + uvOffsetV;
    } else if (nx >= 0.5) {
      u = (pz * invWid + 0.5) * 0.24 + uvOffsetU;
      v = (py * invThk + 0.5) * 0.42 + uvOffsetV;
    } else {
      u = px * invLen + 0.5 + uvOffsetU;
      v = (py * invThk + 0.5) * 0.16 + uvOffsetV;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geom;
}

/**
 * Builds an organic tapered peeled-cedar log geometry centered at origin.
 * Oriented along +Z when axis='z', or +Y when axis='y'.
 */
function createOrganicLogGeometry(THREE, rTop, rBottom, length, radialSegs, heightSegs, seed, axis, notchedTop) {
  const geom = new THREE.CylinderGeometry(rTop, rBottom, length, radialSegs, heightSegs);
  const pos = geom.attributes.position;
  const halfLen = length * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = (y + halfLen) / Math.max(0.01, length); // 0..1 bottom->top
    const ang = Math.atan2(z, x);
    const r = Math.sqrt(x * x + z * z);

    if (r > 0.001) {
      const undul = (hash2D(Math.round((ang + Math.PI) * 7), Math.round(t * 14), seed) - 0.5) * 0.014;
      const bow = Math.sin(t * Math.PI) * ((hash2D(seed, 19, 71) - 0.5) * 0.018);
      const scale = Math.max(0.7, (r + undul) / r);
      x = x * scale + bow;
      z = z * scale;

      // Notched saddle cut at top of vertical posts so log stringer nests cleanly
      if (notchedTop && t > 0.86) {
        const notchDepth = 0.055;
        if (Math.abs(x) < rTop * 0.62) {
          y = Math.min(y, halfLen - notchDepth);
        }
      }
    }
    pos.setXYZ(i, x, y, z);
  }

  if (axis === 'z') {
    geom.rotateX(Math.PI * 0.5);
    // Flatten top slightly so flexing planks seat evenly along the peeled stringer crown
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      const flatCrown = rBottom * 0.78;
      if (py > flatCrown) {
        pos.setY(i, flatCrown + (py - flatCrown) * 0.25);
      }
    }
  }

  // Tile UVs cleanly along log length
  const uv = geom.attributes.uv;
  const repeatLen = Math.max(1.0, length / 1.4);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 1.5, uv.getY(i) * repeatLen);
  }
  uv.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a diagonal timber brace spanning precisely between two 3D points.
 */
function addTimberBrace(THREE, parent, geoCache, material, pA, pB, thickness, width) {
  const dx = pB.x - pA.x;
  const dy = pB.y - pA.y;
  const dz = pB.z - pA.z;
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 0.05) return null;

  const geo = new THREE.BoxGeometry(width, thickness, len);
  geoCache.push(geo);

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set((pA.x + pB.x) * 0.5, (pA.y + pB.y) * 0.5, (pA.z + pB.z) * 0.5);
  mesh.lookAt(pB.x, pB.y, pB.z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function createTrailFlexingPlanks(THREE, options = {}) {
  const seed = options.seed !== undefined ? options.seed : 49017;
  const plankCount = options.plankCount !== undefined ? options.plankCount : 22;
  const bridgeLength = options.bridgeLength !== undefined ? options.bridgeLength : 6.6;
  const bridgeWidth = options.bridgeWidth !== undefined ? options.bridgeWidth : 1.95;
  const textureSize = options.textureSize || 1024;
  const includeCurbs = options.includeCurbs !== undefined ? options.includeCurbs : true;
  let quality = options.quality || 'ultra';

  const rand = createSeededRandom(seed);
  const group = new THREE.Group();
  group.name = 'TrailFlexingPlanks';

  const ownedGeometries = [];
  const ownedMaterials = [];
  const allTextures = [];

  function trackGeo(g) { ownedGeometries.push(g); return g; }
  function trackMat(m) { ownedMaterials.push(m); return m; }

  // --- Parallel High-Res Procedural PBR Texture Set ---
  const pbrSet = createTrailBridgePBRSet(THREE, { textureSize, seed });
  collectTexturesFromSet(pbrSet.plank, allTextures);
  collectTexturesFromSet(pbrSet.logBark, allTextures);
  collectTexturesFromSet(pbrSet.rustMetal, allTextures);
  collectTexturesFromSet(pbrSet.wireMesh, allTextures);
  collectTexturesFromSet(pbrSet.dustTex, allTextures);

  // Ensure wrapping for tiled plank/log/metal/wire textures
  [pbrSet.plank, pbrSet.logBark, pbrSet.rustMetal, pbrSet.wireMesh].forEach((set) => {
    if (!set) return;
    ['map', 'normalMap', 'roughnessMap', 'alphaMap', 'aoMap'].forEach((k) => {
      const t = set[k];
      if (t && t.isTexture) {
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
      }
    });
  });

  // --- Materials ---
  const plankMatA = trackMat(new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pbrSet.plank ? pbrSet.plank.map : null,
    normalMap: pbrSet.plank ? pbrSet.plank.normalMap : null,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: pbrSet.plank ? pbrSet.plank.roughnessMap : null,
    roughness: 0.92,
    metalness: 0.02,
  }));

  const plankMatB = trackMat(new THREE.MeshStandardMaterial({
    color: 0xeee4d6,
    map: pbrSet.plank ? pbrSet.plank.map : null,
    normalMap: pbrSet.plank ? pbrSet.plank.normalMap : null,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: pbrSet.plank ? pbrSet.plank.roughnessMap : null,
    roughness: 0.95,
    metalness: 0.02,
  }));

  const plankMatC = trackMat(new THREE.MeshStandardMaterial({
    color: 0xdfd7ca,
    map: pbrSet.plank ? pbrSet.plank.map : null,
    normalMap: pbrSet.plank ? pbrSet.plank.normalMap : null,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: pbrSet.plank ? pbrSet.plank.roughnessMap : null,
    roughness: 0.96,
    metalness: 0.01,
  }));
  const plankMats = [plankMatA, plankMatB, plankMatC];

  const logBarkMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd4c6b4,
    map: pbrSet.logBark ? pbrSet.logBark.map : null,
    normalMap: pbrSet.logBark ? pbrSet.logBark.normalMap : null,
    normalScale: new THREE.Vector2(1.45, 1.45),
    roughnessMap: pbrSet.logBark ? pbrSet.logBark.roughnessMap : null,
    roughness: 0.96,
    metalness: 0.01,
  }));

  const curbMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd0d4c2,
    map: pbrSet.plank ? pbrSet.plank.map : null,
    normalMap: pbrSet.plank ? pbrSet.plank.normalMap : null,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: pbrSet.plank ? pbrSet.plank.roughnessMap : null,
    roughness: 0.94,
    metalness: 0.02,
  }));

  const splitCrackMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x1d1611,
    roughness: 0.98,
    metalness: 0.0,
  }));

  const rustMetalMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xd8cec2,
    map: pbrSet.rustMetal ? pbrSet.rustMetal.map : null,
    normalMap: pbrSet.rustMetal ? pbrSet.rustMetal.normalMap : null,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: pbrSet.rustMetal ? pbrSet.rustMetal.roughnessMap : null,
    roughness: 0.72,
    metalness: 0.74,
  }));

  const wireMeshMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xe6e8ea,
    map: pbrSet.wireMesh ? pbrSet.wireMesh.map : null,
    alphaMap: pbrSet.wireMesh ? pbrSet.wireMesh.alphaMap : null,
    normalMap: pbrSet.wireMesh ? pbrSet.wireMesh.normalMap : null,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: pbrSet.wireMesh ? pbrSet.wireMesh.roughnessMap : null,
    alphaTest: 0.35,
    metalness: 0.65,
    roughness: 0.56,
    side: THREE.DoubleSide,
  }));

  // --- Substructure Dimensions ---
  const avgPlankThickness = 0.058;
  const stringerRadiusFront = 0.115;
  const stringerRadiusBack = 0.128;
  const stringerX = bridgeWidth * 0.275; // ~0.536m from center
  const stringerTopY = -avgPlankThickness;
  const stringerCenterY = stringerTopY - (stringerRadiusFront + stringerRadiusBack) * 0.42;
  const postHeight = 0.92;
  const postRadiusTop = 0.105;
  const postRadiusBottom = 0.122;

  const structureGroup = new THREE.Group();
  structureGroup.name = 'BridgeSubstructure';
  group.add(structureGroup);

  // Shared hardware geometries for substructure steel L-brackets & heavy lag bolts
  const lBracketVertGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.17, 0.11));
  const lBracketHorizGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.014, 0.11));
  const lBracketGussetGeo = trackGeo(new THREE.BoxGeometry(0.012, 0.085, 0.095));
  const lagBoltHeadGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.015, 6));
  const lagWasherGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.004, 0.036));
  const postGeo = trackGeo(createOrganicLogGeometry(THREE, postRadiusTop, postRadiusBottom, postHeight, 12, 6, seed + 307, 'y', true));
  const postBaseCollarGeo = trackGeo(new THREE.CylinderGeometry(postRadiusBottom * 1.18, postRadiusBottom * 1.24, 0.045, 12));

  const postZPositions = bridgeLength >= 5.2
    ? [-bridgeLength * 0.42, 0, bridgeLength * 0.42]
    : [-bridgeLength * 0.41, bridgeLength * 0.41];

  const postTopY = stringerCenterY - stringerRadiusFront * 0.55;
  const postBottomY = postTopY - postHeight;

  // --- 2 Organic Tapered Peeled-Cedar Log Stringers ---
  for (let side = -1; side <= 1; side += 2) {
    const sx = side * stringerX;
    const rA = side < 0 ? stringerRadiusFront : stringerRadiusBack;
    const rB = side < 0 ? stringerRadiusBack : stringerRadiusFront;
    const sGeo = trackGeo(createOrganicLogGeometry(THREE, rA, rB, bridgeLength + 0.34, 14, 12, seed + (side < 0 ? 11 : 29), 'z', false));
    const stringerMesh = new THREE.Mesh(sGeo, logBarkMat);
    stringerMesh.name = side < 0 ? 'StringerLogLeft' : 'StringerLogRight';
    stringerMesh.position.set(sx, stringerCenterY, 0);
    stringerMesh.castShadow = true;
    stringerMesh.receiveShadow = true;
    structureGroup.add(stringerMesh);

    // Notched vertical timber support posts + steel L-brackets & heavy lag bolts
    for (let p = 0; p < postZPositions.length; p++) {
      const pz = postZPositions[p];
      const post = new THREE.Mesh(postGeo, logBarkMat);
      post.name = `SupportPost_${side < 0 ? 'L' : 'R'}_${p}`;
      post.position.set(sx, postTopY - postHeight * 0.5 + 0.04, pz);
      post.rotation.y = (side < 0 ? 0 : Math.PI) + (rand() - 0.5) * 0.14;
      post.castShadow = true;
      post.receiveShadow = true;
      structureGroup.add(post);

      // Subtle rusted collar/footing band near bottom
      const collar = new THREE.Mesh(postBaseCollarGeo, rustMetalMat);
      collar.position.set(sx, postBottomY + 0.14, pz);
      collar.castShadow = true;
      collar.receiveShadow = true;
      structureGroup.add(collar);

      // Steel L-brackets bolted on both outer & inner faces of each post-to-stringer joint
      for (let face = -1; face <= 1; face += 2) {
        const bracketGroup = new THREE.Group();
        const bx = sx + face * (postRadiusTop * 0.86);
        const by = stringerCenterY - stringerRadiusFront * 0.52;
        bracketGroup.position.set(bx, by, pz);

        const vPlate = new THREE.Mesh(lBracketVertGeo, rustMetalMat);
        vPlate.position.set(0, -0.055, 0);
        vPlate.castShadow = true;
        vPlate.receiveShadow = true;
        bracketGroup.add(vPlate);

        const hPlate = new THREE.Mesh(lBracketHorizGeo, rustMetalMat);
        hPlate.position.set(-face * 0.05, 0.028, 0);
        hPlate.castShadow = true;
        hPlate.receiveShadow = true;
        bracketGroup.add(hPlate);

        const gusset = new THREE.Mesh(lBracketGussetGeo, rustMetalMat);
        gusset.position.set(-face * 0.026, -0.004, 0);
        gusset.rotation.z = face * 0.72;
        bracketGroup.add(gusset);

        // 2 heavy lag bolts on vertical flange + 2 on horizontal stringer face
        for (let b = -1; b <= 1; b += 2) {
          const lb = new THREE.Mesh(lagBoltHeadGeo, rustMetalMat);
          lb.rotation.z = Math.PI * 0.5;
          lb.position.set(face * 0.011, -0.055 + b * 0.042, (b === -1 ? -0.024 : 0.024));
          bracketGroup.add(lb);

          const lw = new THREE.Mesh(lagWasherGeo, rustMetalMat);
          lw.rotation.z = Math.PI * 0.5;
          lw.position.set(face * 0.008, -0.055 + b * 0.042, (b === -1 ? -0.024 : 0.024));
          bracketGroup.add(lw);
        }

        structureGroup.add(bracketGroup);
      }
    }
  }

  // --- Transverse Cross-Ties & Diagonal Timber X-Bracing ---
  const crossBraceCount = postZPositions.length;
  const crossSpan = stringerX * 2 + 0.14;
  const crossTieGeo = trackGeo(new THREE.BoxGeometry(crossSpan, 0.095, 0.105));
  for (let i = 0; i < crossBraceCount; i++) {
    const cz = postZPositions[i];
    // Horizontal cross-beam tying left & right posts beneath the stringers
    const tie = new THREE.Mesh(crossTieGeo, logBarkMat);
    tie.position.set(0, stringerCenterY - stringerRadiusFront - 0.03, cz);
    tie.castShadow = true;
    tie.receiveShadow = true;
    structureGroup.add(tie);

    // Transverse diagonal X-bracing between left & right posts
    const yHigh = postTopY - 0.06;
    const yLow = postBottomY + 0.22;
    addTimberBrace(
      THREE, structureGroup, ownedGeometries, logBarkMat,
      { x: -stringerX, y: yHigh, z: cz + 0.045 },
      { x: stringerX, y: yLow, z: cz + 0.045 },
      0.065, 0.065
    );
    addTimberBrace(
      THREE, structureGroup, ownedGeometries, logBarkMat,
      { x: stringerX, y: yHigh, z: cz - 0.045 },
      { x: -stringerX, y: yLow, z: cz - 0.045 },
      0.065, 0.065
    );
  }

  // Longitudinal diagonal X-bracing between consecutive posts on each side
  for (let side = -1; side <= 1; side += 2) {
    const sx = side * (stringerX + 0.015);
    const yHigh = postTopY - 0.06;
    const yLow = postBottomY + 0.24;
    for (let p = 0; p < postZPositions.length - 1; p++) {
      const zA = postZPositions[p];
      const zB = postZPositions[p + 1];
      addTimberBrace(
        THREE, structureGroup, ownedGeometries, logBarkMat,
        { x: sx, y: yHigh, z: zA },
        { x: sx, y: yLow, z: zB },
        0.062, 0.058
      );
      addTimberBrace(
        THREE, structureGroup, ownedGeometries, logBarkMat,
        { x: sx + side * 0.035, y: yLow, z: zA },
        { x: sx + side * 0.035, y: yHigh, z: zB },
        0.062, 0.058
      );
    }
  }

  // --- Shared Hardware Geometries (Hex Carriage Bolts + Square Iron Washers + Staples + Wire Mesh) ---
  const boltHeadGeo = trackGeo(new THREE.CylinderGeometry(0.0155, 0.0155, 0.013, 6));
  const squareWasherGeo = trackGeo(new THREE.BoxGeometry(0.044, 0.005, 0.044));
  const stapleGeo = trackGeo(new THREE.BoxGeometry(0.018, 0.005, 0.005));
  const wireStripGeo = trackGeo(new THREE.PlaneGeometry(0.76, 0.165, 1, 1));
  wireStripGeo.rotateX(-Math.PI * 0.5);
  const splitSlitGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.004, 0.006));

  // --- 22 Individually Crafted Beveled Cedar Planks ---
  const planks = [];
  const nominalPitch = bridgeLength / plankCount;
  const startZ = -bridgeLength * 0.5 + nominalPitch * 0.5;

  const plankGroupContainer = new THREE.Group();
  plankGroupContainer.name = 'FlexingPlanksDeck';
  group.add(plankGroupContainer);

  for (let i = 0; i < plankCount; i++) {
    const gap = 0.022 + rand() * 0.016;
    const pWidth = clamp(nominalPitch - gap, 0.18, 0.34);
    const pThickness = 0.050 + rand() * 0.016;
    const pLength = bridgeWidth + (rand() - 0.5) * 0.095;
    const restZ = startZ + i * nominalPitch + (rand() - 0.5) * 0.007;
    const restY = (rand() - 0.5) * 0.006 - pThickness * 0.5; // Top sits right around y = 0
    const restRotY = (rand() - 0.5) * 0.026;
    const restRotX = (rand() - 0.5) * 0.007;
    const restRotZ = (rand() - 0.5) * 0.005;

    const pGroup = new THREE.Group();
    pGroup.name = `Plank_${i}`;
    pGroup.position.set(0, restY, restZ);
    pGroup.rotation.set(restRotX, restRotY, restRotZ);

    const endSkewL = (rand() - 0.5) * 0.085;
    const endSkewR = (rand() - 0.5) * 0.085;
    const pGeo = trackGeo(createBeveledPlankGeometry(
      THREE, pLength, pThickness, pWidth, 0.009,
      endSkewL, endSkewR, rand() * 0.4, rand() * 0.5, seed + i * 131
    ));
    const pMat = plankMats[i % plankMats.length];
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.castShadow = true;
    pMesh.receiveShadow = true;
    pGroup.add(pMesh);

    // Subtle longitudinal split crack on weathered cedar planks
    if (i % 3 === 0 || rand() > 0.62) {
      const splitCount = rand() > 0.72 ? 2 : 1;
      for (let sc = 0; sc < splitCount; sc++) {
        const slit = new THREE.Mesh(splitCrackMat ? splitSlitGeo : splitSlitGeo, splitCrackMat);
        const sideEnd = sc === 0 ? (rand() > 0.5 ? 1 : -1) : -1;
        slit.scale.x = 0.65 + rand() * 1.1;
        slit.position.set(
          sideEnd * (pLength * 0.28 + rand() * 0.14),
          pThickness * 0.5 + 0.0005,
          (rand() - 0.5) * pWidth * 0.55
        );
        slit.rotation.y = (rand() - 0.5) * 0.04;
        pGroup.add(slit);
      }
    }

    // 4 rusted hex carriage bolts seated on square iron washers (moving WITH the plank)
    const boltOffsetZ = pWidth * 0.275;
    const boltY = pThickness * 0.5 + 0.0022;
    for (let sx = -1; sx <= 1; sx += 2) {
      for (let bz = -1; bz <= 1; bz += 2) {
        const bx = sx * stringerX + (rand() - 0.5) * 0.022;
        const bzz = bz * boltOffsetZ + (rand() - 0.5) * 0.011;

        const sqWasher = new THREE.Mesh(squareWasherGeo, rustMetalMat);
        sqWasher.position.set(bx, boltY, bzz);
        sqWasher.rotation.y = (rand() - 0.5) * 0.16;
        sqWasher.receiveShadow = true;
        sqWasher.castShadow = true;
        pGroup.add(sqWasher);

        const head = new THREE.Mesh(boltHeadGeo, rustMetalMat);
        head.position.set(bx, boltY + 0.007, bzz);
        head.rotation.y = rand() * Math.PI;
        head.castShadow = true;
        head.receiveShadow = true;
        pGroup.add(head);
      }
    }

    // Galvanized diamond wire-mesh anti-slip traction strip across central tire-track zone
    const hasGripStrip = (i >= 1 && i <= plankCount - 2) && ((i % 2 === 1) || (rand() > 0.35));
    if (hasGripStrip) {
      const stripScaleX = 0.88 + rand() * 0.28;
      const stripScaleZ = clamp((pWidth * 0.68) / 0.165, 0.72, 1.18);
      const strip = new THREE.Mesh(wireStripGeo, wireMeshMat);
      strip.position.set((rand() - 0.5) * 0.035, pThickness * 0.5 + 0.0042, (rand() - 0.5) * 0.012);
      strip.scale.set(stripScaleX, 1, stripScaleZ);
      strip.receiveShadow = true;
      strip.castShadow = true;
      pGroup.add(strip);

      // Rusted staples pinning the wire-mesh corners & center
      const halfWX = 0.76 * stripScaleX * 0.48;
      const halfWZ = 0.165 * stripScaleZ * 0.44;
      for (let stX = -1; stX <= 1; stX++) {
        for (let stZ = -1; stZ <= 1; stZ += 2) {
          const staple = new THREE.Mesh(stapleGeo, rustMetalMat);
          staple.position.set(
            strip.position.x + stX * halfWX,
            pThickness * 0.5 + 0.0062,
            strip.position.z + stZ * halfWZ
          );
          pGroup.add(staple);
        }
      }
    }

    plankGroupContainer.add(pGroup);

    planks.push({
      index: i,
      group: pGroup,
      mesh: pMesh,
      z: restZ,
      width: pWidth,
      length: pLength,
      thickness: pThickness,
      restY,
      restRotX,
      restRotY,
      restRotZ,
      hasGripStrip,
      state: {
        deflection: 0,
        velocity: 0,
        tiltX: 0,
        tiltZ: 0,
        stress: 0,
      },
      _tiltXVel: 0,
      _tiltZVel: 0,
      _lastSpawnCooldown: 0,
    });
  }

  // --- Sloped Timber Approach & Exit Ramps at Both Ends ---
  const rampGroup = new THREE.Group();
  rampGroup.name = 'ApproachExitRamps';
  const rampLength = 1.25;
  const rampDrop = 0.34;
  const rampAngle = Math.atan2(rampDrop, rampLength);
  const rampPlankCount = 5;
  const rampPitch = rampLength / rampPlankCount;
  const rampStringerGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.16, rampLength + 0.12));
  const rampTiePlateGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.014, 0.22));

  for (let end = -1; end <= 1; end += 2) {
    const endZ = end * (bridgeLength * 0.5);
    const rAnchor = new THREE.Group();
    rAnchor.position.set(0, -0.02, endZ);
    rAnchor.rotation.x = end * rampAngle; // Slopes downward away from bridge deck

    // Two angled ramp stringers
    for (let side = -1; side <= 1; side += 2) {
      const rStr = new THREE.Mesh(rampStringerGeo, logBarkMat);
      rStr.position.set(side * stringerX, -avgPlankThickness - 0.08, end * (rampLength * 0.5));
      rStr.castShadow = true;
      rStr.receiveShadow = true;
      rAnchor.add(rStr);

      // Steel tie plate joining main stringer to ramp stringer
      const tiePlate = new THREE.Mesh(rampTiePlateGeo, rustMetalMat);
      tiePlate.position.set(side * stringerX, -avgPlankThickness + 0.002, end * 0.04);
      rAnchor.add(tiePlate);
    }

    // Sloped cedar deck planks
    for (let k = 0; k < rampPlankCount; k++) {
      const rz = end * (rampPitch * (k + 0.5) + 0.02);
      const rw = rampPitch - 0.024;
      const rThick = 0.052;
      const rLen = bridgeWidth - 0.04 + k * 0.035; // Slight flare into the trail dirt
      const rpGeo = trackGeo(createBeveledPlankGeometry(
        THREE, rLen, rThick, rw, 0.008,
        (rand() - 0.5) * 0.04, (rand() - 0.5) * 0.04, rand() * 0.3, rand() * 0.4, seed + 2200 + end * 100 + k * 17
      ));
      const rp = new THREE.Mesh(rpGeo, plankMats[(k + (end > 0 ? 1 : 0)) % plankMats.length]);
      rp.position.set(0, -rThick * 0.5 + 0.015, rz);
      rp.castShadow = true;
      rp.receiveShadow = true;
      rAnchor.add(rp);

      // 2 carriage bolts per side securing ramp plank
      for (let side = -1; side <= 1; side += 2) {
        const rwsh = new THREE.Mesh(squareWasherGeo, rustMetalMat);
        rwsh.position.set(side * stringerX, 0.017, rz);
        rAnchor.add(rwsh);
        const rbh = new THREE.Mesh(boltHeadGeo, rustMetalMat);
        rbh.position.set(side * stringerX, 0.024, rz);
        rAnchor.add(rbh);
      }
    }

    rampGroup.add(rAnchor);
  }
  group.add(rampGroup);

  // --- Weathered Wooden Curb Rails on Short Timber Spacer Blocks (Drainage Gap) ---
  const curbGroup = new THREE.Group();
  curbGroup.name = 'CurbRails';
  if (includeCurbs) {
    const curbX = bridgeWidth * 0.5 - 0.09;
    const curbHeight = 0.076;
    const curbWidth = 0.096;
    const spacerHeight = 0.052; // Drainage gap under rail so rainwater & dirt clear off
    const curbRailGeo = trackGeo(createBeveledPlankGeometry(
      THREE, bridgeLength - 0.10, curbHeight, curbWidth, 0.011,
      0.03, -0.03, 0.1, 0.2, seed + 4401
    ));
    const spacerGeo = trackGeo(new THREE.BoxGeometry(0.115, spacerHeight, 0.155));

    for (let side = -1; side <= 1; side += 2) {
      const rail = new THREE.Mesh(curbRailGeo, curbMat);
      rail.rotation.y = Math.PI * 0.5;
      rail.position.set(side * curbX, spacerHeight + curbHeight * 0.5 + 0.002, 0);
      rail.castShadow = true;
      rail.receiveShadow = true;
      curbGroup.add(rail);

      for (let r = 0; r < 6; r++) {
        const rz = -bridgeLength * 0.43 + (r / 5) * (bridgeLength * 0.86);
        const spacer = new THREE.Mesh(spacerGeo, logBarkMat);
        spacer.position.set(side * curbX, spacerHeight * 0.5, rz);
        spacer.castShadow = true;
        spacer.receiveShadow = true;
        curbGroup.add(spacer);

        const cWasher = new THREE.Mesh(squareWasherGeo, rustMetalMat);
        cWasher.position.set(side * curbX, spacerHeight + curbHeight + 0.004, rz);
        curbGroup.add(cWasher);

        const cBolt = new THREE.Mesh(boltHeadGeo, rustMetalMat);
        cBolt.position.set(side * curbX, spacerHeight + curbHeight + 0.011, rz);
        cBolt.castShadow = true;
        curbGroup.add(cBolt);
      }
    }
    group.add(curbGroup);
  }

  // --- Pooled Sawdust / Dried Mud-Grit Puff Particles (48 soft wispy particles) ---
  const PARTICLE_COUNT = 48;
  const pPositions = new Float32Array(PARTICLE_COUNT * 3);
  const pColors = new Float32Array(PARTICLE_COUNT * 3);
  const pSizes = new Float32Array(PARTICLE_COUNT);
  const pAlphas = new Float32Array(PARTICLE_COUNT);

  const pVelX = new Float32Array(PARTICLE_COUNT);
  const pVelY = new Float32Array(PARTICLE_COUNT);
  const pVelZ = new Float32Array(PARTICLE_COUNT);
  const pAge = new Float32Array(PARTICLE_COUNT);
  const pLife = new Float32Array(PARTICLE_COUNT);
  const pBaseSize = new Float32Array(PARTICLE_COUNT);
  let pCursor = 0;

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    pPositions[i * 3] = 0;
    pPositions[i * 3 + 1] = -10;
    pPositions[i * 3 + 2] = 0;
    pColors[i * 3] = 0.72;
    pColors[i * 3 + 1] = 0.59;
    pColors[i * 3 + 2] = 0.42;
    pSizes[i] = 0.0;
    pAlphas[i] = 0.0;
    pAge[i] = 999;
    pLife[i] = 1.0;
    pBaseSize[i] = 0.18;
  }

  const useNodeSawdust = isNodeRendererActive();
  let particleGeo;
  let posAttr;
  let colAttr;
  let sizeAttr;
  let alphaAttr;
  let particleMat;
  let dustPoints;

  if (useNodeSawdust) {
    const quadBase = new THREE.PlaneGeometry(1, 1);
    particleGeo = trackGeo(new THREE.InstancedBufferGeometry());
    particleGeo.index = quadBase.index;
    particleGeo.setAttribute('position', quadBase.attributes.position);
    particleGeo.setAttribute('uv', quadBase.attributes.uv);
    particleGeo.instanceCount = PARTICLE_COUNT;
    posAttr = new THREE.InstancedBufferAttribute(pPositions, 3);
    colAttr = new THREE.InstancedBufferAttribute(pColors, 3);
    sizeAttr = new THREE.InstancedBufferAttribute(pSizes, 1);
    alphaAttr = new THREE.InstancedBufferAttribute(pAlphas, 1);
    particleGeo.setAttribute('aPos', posAttr);
    particleGeo.setAttribute('aCol', colAttr);
    particleGeo.setAttribute('aSize', sizeAttr);
    particleGeo.setAttribute('aAlpha', alphaAttr);
    particleMat = trackMat(createSawdustParticleTSL(pbrSet.dustTex || null));
    dustPoints = new THREE.Mesh(particleGeo, particleMat);
  } else {
    particleGeo = trackGeo(new THREE.BufferGeometry());
    posAttr = new THREE.BufferAttribute(pPositions, 3);
    colAttr = new THREE.BufferAttribute(pColors, 3);
    sizeAttr = new THREE.BufferAttribute(pSizes, 1);
    alphaAttr = new THREE.BufferAttribute(pAlphas, 1);
    particleGeo.setAttribute('position', posAttr);
    particleGeo.setAttribute('color', colAttr);
    particleGeo.setAttribute('aSize', sizeAttr);
    particleGeo.setAttribute('aAlpha', alphaAttr);

    particleMat = trackMat(new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: pbrSet.dustTex || null },
        uPixelScale: { value: 240.0 },
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uPixelScale;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelScale / max(0.35, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;
          // Soft warm backlit glow lift for sunlit sawdust/grit plumes
          vec3 lit = vColor * tex.rgb * 1.18;
          gl_FragColor = vec4(lit, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
    }));

    dustPoints = new THREE.Points(particleGeo, particleMat);
  }
  dustPoints.name = 'SawdustGritPuffs';
  dustPoints.frustumCulled = false;
  group.add(dustPoints);

  // Deterministic lightweight PRNG state for zero-alloc particle spawning
  let spawnSeed = (seed + 9973) >>> 0;
  function fastRand() {
    spawnSeed = (Math.imul(spawnSeed, 1664525) + 1013904223) >>> 0;
    return spawnSeed / 4294967296;
  }

  function spawnPuff(x, y, z, intensity) {
    const i = pCursor;
    pCursor = (pCursor + 1) % PARTICLE_COUNT;

    const i3 = i * 3;
    pPositions[i3] = x;
    pPositions[i3 + 1] = y;
    pPositions[i3 + 2] = z;

    // Warm sunlit cedar sawdust mixed with dried alpine trail grit
    const isMud = fastRand() > 0.60;
    if (isMud) {
      pColors[i3] = 0.50 + fastRand() * 0.14;
      pColors[i3 + 1] = 0.39 + fastRand() * 0.11;
      pColors[i3 + 2] = 0.28 + fastRand() * 0.09;
    } else {
      pColors[i3] = 0.84 + fastRand() * 0.14;
      pColors[i3 + 1] = 0.69 + fastRand() * 0.12;
      pColors[i3 + 2] = 0.46 + fastRand() * 0.10;
    }

    pVelX[i] = (fastRand() - 0.5) * (0.46 + intensity * 0.58);
    pVelY[i] = 0.26 + fastRand() * 0.46 + intensity * 0.58;
    pVelZ[i] = (fastRand() - 0.5) * (0.28 + intensity * 0.36);

    pAge[i] = 0;
    pLife[i] = 0.70 + fastRand() * 0.75;
    pBaseSize[i] = 0.20 + fastRand() * 0.24 + intensity * 0.26;
    pSizes[i] = pBaseSize[i] * 0.55;
    pAlphas[i] = clamp(0.42 + intensity * 0.34, 0.30, 0.76);
  }

  // --- Physics Constants (Zero-alloc scalars) ---
  const SPRING_K = 260.0;
  const SPRING_C = 17.0;
  const TILT_K = 200.0;
  const TILT_C = 14.5;
  const WHEELBASE = 1.25;
  const HALF_WB = WHEELBASE * 0.5;
  const MAX_DEFLECTION = 0.048;
  const CONTACT_RADIUS_Z = 0.38;

  let creakIntensity = 0;
  let dirtyParticles = false;

  function setQuality(q) {
    quality = q || 'ultra';
    const cast = quality !== 'low';
    const maxAniso = quality === 'ultra' ? 8 : quality === 'high' ? 4 : quality === 'medium' ? 2 : 1;

    for (let i = 0; i < allTextures.length; i++) {
      if ('anisotropy' in allTextures[i]) {
        allTextures[i].anisotropy = maxAniso;
      }
    }

    structureGroup.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = cast;
        obj.receiveShadow = true;
      }
    });
    rampGroup.traverse((obj) => {
      if (obj.isMesh) {
        obj.castShadow = cast;
        obj.receiveShadow = true;
      }
    });
    for (let i = 0; i < planks.length; i++) {
      planks[i].mesh.castShadow = cast;
      planks[i].mesh.receiveShadow = true;
    }
    dustPoints.visible = quality !== 'low';
    curbGroup.visible = includeCurbs && quality !== 'low';
  }

  setQuality(quality);

  function update(dt, bikeState) {
    if (dt <= 0) return;
    const clampedDt = dt > 0.05 ? 0.05 : dt;

    let hasLoad = false;
    let frontX = 0;
    let frontZ = 0;
    let rearX = 0;
    let rearZ = 0;
    let wheelLoadForce = 0;

    if (bikeState) {
      let bx = 0;
      let by = 0;
      let bz = 0;
      let hasPos = false;

      if (bikeState.position) {
        bx = bikeState.position.x || 0;
        by = bikeState.position.y || 0;
        bz = bikeState.position.z || 0;
        hasPos = true;
      } else if (bikeState.pos) {
        bx = bikeState.pos.x || 0;
        by = bikeState.pos.y || 0;
        bz = bikeState.pos.z || 0;
        hasPos = true;
      } else if (typeof bikeState.z === 'number' || typeof bikeState.x === 'number') {
        bx = bikeState.x || 0;
        by = bikeState.y || 0;
        bz = bikeState.z || 0;
        hasPos = true;
      }

      const airborne = Boolean(bikeState.airborne) || by > 0.28;
      if (hasPos && !airborne) {
        const yaw = bikeState.yaw !== undefined
          ? bikeState.yaw
          : (bikeState.heading !== undefined ? bikeState.heading : (bikeState.rotationY || 0));
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);

        frontX = bx + sinY * HALF_WB;
        frontZ = bz + cosY * HALF_WB;
        rearX = bx - sinY * HALF_WB;
        rearZ = bz - cosY * HALF_WB;

        let speed = bikeState.speed || 0;
        if (!speed && bikeState.velocity) {
          const vx = bikeState.velocity.x || 0;
          const vz = bikeState.velocity.z || 0;
          speed = Math.sqrt(vx * vx + vz * vz);
        }

        const impact = bikeState.impact || bikeState.landingForce ||
          (bikeState.vy !== undefined && bikeState.vy < -0.2 ? -bikeState.vy * 0.20 : 0);
        const weightMul = bikeState.weight !== undefined ? bikeState.weight : 1.0;

        const targetDefl = clamp(0.030 + clamp(speed * 0.0012, 0, 0.008) + clamp(impact, 0, 0.014), 0.028, MAX_DEFLECTION);
        wheelLoadForce = targetDefl * SPRING_K * (1.28 + clamp(speed * 0.042, 0, 0.50)) * weightMul;
        hasLoad = true;
      }
    }

    const steps = clampedDt > 0.025 ? 2 : 1;
    const h = clampedDt / steps;
    let energySum = 0;

    for (let i = 0; i < planks.length; i++) {
      const p = planks[i];
      const st = p.state;
      let loadForce = 0;
      let targetTiltZ = 0;
      let targetTiltX = 0;

      if (hasLoad) {
        const dzF = Math.abs(frontZ - p.z);
        if (dzF < CONTACT_RADIUS_Z && Math.abs(frontX) < bridgeWidth * 0.52) {
          const normF = 1 - dzF / CONTACT_RADIUS_Z;
          const wF = normF * normF;
          loadForce += wheelLoadForce * wF;
          targetTiltZ += clamp(-frontX / (bridgeWidth * 0.5), -1, 1) * 0.026 * wF;
          targetTiltX += clamp((frontZ - p.z) / (p.width * 0.5), -1, 1) * 0.019 * wF;
        }

        const dzR = Math.abs(rearZ - p.z);
        if (dzR < CONTACT_RADIUS_Z && Math.abs(rearX) < bridgeWidth * 0.52) {
          const normR = 1 - dzR / CONTACT_RADIUS_Z;
          const wR = normR * normR;
          loadForce += wheelLoadForce * wR;
          targetTiltZ += clamp(-rearX / (bridgeWidth * 0.5), -1, 1) * 0.026 * wR;
          targetTiltX += clamp((rearZ - p.z) / (p.width * 0.5), -1, 1) * 0.019 * wR;
        }
      }

      const prevDefl = st.deflection;

      for (let s = 0; s < steps; s++) {
        const accel = loadForce - SPRING_K * st.deflection - SPRING_C * st.velocity;
        st.velocity += accel * h;
        st.deflection += st.velocity * h;

        if (st.deflection > MAX_DEFLECTION) {
          st.deflection = MAX_DEFLECTION;
          if (st.velocity > 0) st.velocity *= -0.16;
        } else if (st.deflection < -0.013) {
          st.deflection = -0.013;
          if (st.velocity < 0) st.velocity *= -0.16;
        }

        const az = (targetTiltZ - st.tiltZ) * TILT_K - p._tiltZVel * TILT_C;
        p._tiltZVel += az * h;
        st.tiltZ += p._tiltZVel * h;

        const ax = (targetTiltX - st.tiltX) * TILT_K - p._tiltXVel * TILT_C;
        p._tiltXVel += ax * h;
        st.tiltX += p._tiltXVel * h;
      }

      p.group.position.y = p.restY - st.deflection;
      p.group.rotation.x = p.restRotX + st.tiltX;
      p.group.rotation.z = p.restRotZ + st.tiltZ;

      const stress = clamp(Math.abs(st.deflection) / 0.042 + Math.abs(st.velocity) * 0.38, 0, 1);
      st.stress = stress;
      energySum += Math.abs(st.deflection) * 14.5 + Math.abs(st.velocity) * 1.45;

      if (p._lastSpawnCooldown > 0) p._lastSpawnCooldown -= clampedDt;
      const flexDelta = st.deflection - prevDefl;
      if (p._lastSpawnCooldown <= 0 && st.velocity > 0.13 && (st.deflection > 0.010 || flexDelta > 0.002)) {
        const seamZ = p.z + (fastRand() > 0.5 ? p.width * 0.52 : -p.width * 0.52);
        const seamX = (fastRand() - 0.5) * bridgeWidth * 0.60;
        spawnPuff(seamX, 0.014, seamZ, clamp(st.velocity * 1.65, 0.28, 1.0));
        p._lastSpawnCooldown = 0.088 + fastRand() * 0.055;
        dirtyParticles = true;
      }
    }

    const targetCreak = clamp(energySum / 3.6, 0, 1);
    const blend = targetCreak > creakIntensity ? Math.min(1, clampedDt * 12) : Math.min(1, clampedDt * 4.5);
    creakIntensity += (targetCreak - creakIntensity) * blend;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      if (pAge[i] >= pLife[i]) continue;
      pAge[i] += clampedDt;
      const i3 = i * 3;
      if (pAge[i] >= pLife[i]) {
        pAlphas[i] = 0;
        pSizes[i] = 0;
        pPositions[i3 + 1] = -10;
      } else {
        const lifeT = pAge[i] / pLife[i];
        pPositions[i3] += pVelX[i] * clampedDt;
        pPositions[i3 + 1] += pVelY[i] * clampedDt;
        pPositions[i3 + 2] += pVelZ[i] * clampedDt;

        const drag = 1 - clampedDt * 2.0;
        pVelX[i] *= drag;
        pVelZ[i] *= drag;
        pVelY[i] = pVelY[i] * drag - 0.25 * clampedDt;

        pSizes[i] = pBaseSize[i] * (0.55 + lifeT * 1.32);
        pAlphas[i] = Math.sin(clamp(lifeT, 0, 1) * Math.PI) * 0.72;
      }
      dirtyParticles = true;
    }

    if (dirtyParticles) {
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      alphaAttr.needsUpdate = true;
      dirtyParticles = false;
    }
  }

  /**
   * Triggers a crisp flexing wave centered at wheelZ with warm backlit
   * sawdust/grit puffs rising through the flexing plank gaps.
   */
  function triggerDemoFlex(wheelZ = 0.0) {
    const primaryZ = wheelZ;
    const secondaryZ = wheelZ - WHEELBASE;
    let peakEnergy = 0;

    for (let i = 0; i < planks.length; i++) {
      const p = planks[i];
      const st = p.state;

      const d1 = Math.abs(p.z - primaryZ);
      const d2 = Math.abs(p.z - secondaryZ);
      const w1 = d1 < 0.96 ? Math.exp(-(d1 * d1) / (2 * 0.36 * 0.36)) : 0;
      const w2 = d2 < 0.78 ? Math.exp(-(d2 * d2) / (2 * 0.30 * 0.30)) * 0.68 : 0;
      const wave = Math.max(w1, w2);

      if (wave > 0.02) {
        const defl = clamp(wave * MAX_DEFLECTION, 0, MAX_DEFLECTION);
        st.deflection = Math.max(st.deflection, defl);
        st.velocity = wave * 0.30;
        st.tiltZ = (p.index % 2 === 0 ? 1 : -1) * 0.014 * wave + 0.009 * w1;
        st.tiltX = clamp((primaryZ - p.z) * 0.048, -0.024, 0.024) * wave;
        st.stress = clamp(wave * 0.96, 0, 1);

        p.group.position.y = p.restY - st.deflection;
        p.group.rotation.x = p.restRotX + st.tiltX;
        p.group.rotation.z = p.restRotZ + st.tiltZ;

        peakEnergy += defl * 16.5 + wave * 0.85;
      }
    }

    creakIntensity = clamp(peakEnergy / 3.4, 0.58, 1.0);

    const puffSites = 26;
    for (let s = 0; s < puffSites; s++) {
      const spreadZ = (fastRand() - 0.5) * 1.65;
      const siteZ = clamp(primaryZ + spreadZ, -bridgeLength * 0.45, bridgeLength * 0.45);
      const siteX = (fastRand() - 0.5) * bridgeWidth * 0.72;
      const startH = 0.018 + fastRand() * 0.16;
      spawnPuff(siteX, startH, siteZ, 0.70 + fastRand() * 0.30);
      const idx = (pCursor - 1 + PARTICLE_COUNT) % PARTICLE_COUNT;
      pAge[idx] = 0.06 + fastRand() * 0.22;
      pAlphas[idx] = 0.50 + fastRand() * 0.26;
      pSizes[idx] = pBaseSize[idx] * (0.90 + fastRand() * 0.55);
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    dirtyParticles = false;
  }

  function getCreakIntensity() {
    return creakIntensity;
  }

  function reset() {
    creakIntensity = 0;
    for (let i = 0; i < planks.length; i++) {
      const p = planks[i];
      const st = p.state;
      st.deflection = 0;
      st.velocity = 0;
      st.tiltX = 0;
      st.tiltZ = 0;
      st.stress = 0;
      p.group.position.y = p.restY;
      p.group.rotation.x = p.restRotX;
      p.group.rotation.z = p.restRotZ;
    }
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      pAge[i] = pLife[i] + 1;
      pAlphas[i] = 0;
      pSizes[i] = 0;
    }
    alphaAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    dirtyParticles = false;
  }

  function dispose() {
    for (let i = 0; i < ownedGeometries.length; i++) {
      ownedGeometries[i].dispose();
    }
    for (let i = 0; i < ownedMaterials.length; i++) {
      ownedMaterials[i].dispose();
    }
    if (pbrSet && typeof pbrSet.dispose === 'function') {
      pbrSet.dispose();
    }
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    allTextures.length = 0;
  }

  return {
    group,
    planks,
    update,
    reset,
    triggerDemoFlex,
    getCreakIntensity,
    setQuality,
    dispose,
  };
}
