/**
 * BikeFrameSuspensionModule.js
 * Hyper-detailed 3D Downhill Mountain Bike (DH MTB) Frame & Rear Suspension
 * Compatible with Three.js r180+ ES Modules.
 *
 * Shared Coordinate System (meters, right-handed Y-up):
 *   Ground plane: y = 0.000
 *   Forward:      +Z
 *   Up:           +Y
 *   Rider's LEFT: +X (Brake caliper side)
 *   Rider's RIGHT:-X (Driveside: chainring, chain, derailleur)
 */

import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

export function buildFrameAndSuspension(THREE, pbr = {}) {
  // ---------------------------------------------------------------------------
  // 1. Safe Fallback PBR Materials
  // ---------------------------------------------------------------------------
  const mat = {
    frameLiveryMat:
      pbr.frameLiveryMat ||
      new THREE.MeshStandardMaterial({
        color: 0x2a303b,
        metalness: 0.25,
        roughness: 0.42,
      }),
    carbonMat:
      pbr.carbonMat ||
      new THREE.MeshStandardMaterial({
        color: 0x282e39,
        metalness: 0.3,
        roughness: 0.38,
      }),
    anodizedBlackMat:
      pbr.anodizedBlackMat ||
      new THREE.MeshStandardMaterial({
        color: 0x424a58,
        metalness: 0.84,
        roughness: 0.36,
      }),
    anodizedRedMat:
      pbr.anodizedRedMat ||
      new THREE.MeshStandardMaterial({
        color: 0xe862a8,
        metalness: 0.86,
        roughness: 0.28,
      }),
    anodizedOrangeMat:
      pbr.anodizedOrangeMat ||
      new THREE.MeshStandardMaterial({
        color: 0xe0558a,
        metalness: 0.78,
        roughness: 0.32,
      }),
    anodizedBlueMat:
      pbr.anodizedBlueMat ||
      new THREE.MeshStandardMaterial({
        color: 0x566070,
        metalness: 0.84,
        roughness: 0.34,
      }),
    kashimaGoldMat:
      pbr.kashimaGoldMat ||
      new THREE.MeshStandardMaterial({
        color: 0xc99c4e,
        metalness: 0.92,
        roughness: 0.16,
      }),
    rubberArmorMat:
      pbr.rubberArmorMat ||
      new THREE.MeshStandardMaterial({
        color: 0x282d37,
        metalness: 0.05,
        roughness: 0.84,
      }),
    saddleLeatherMat:
      pbr.saddleLeatherMat ||
      new THREE.MeshStandardMaterial({
        color: 0x2c323d,
        metalness: 0.08,
        roughness: 0.70,
      }),
    stainlessMat:
      pbr.stainlessMat ||
      new THREE.MeshStandardMaterial({
        color: 0xaeb6c2,
        metalness: 0.92,
        roughness: 0.24,
      }),
    titaniumMat:
      pbr.titaniumMat ||
      new THREE.MeshStandardMaterial({
        color: 0x9b9588,
        metalness: 0.90,
        roughness: 0.22,
      }),
  };

  // Race livery accent stripe material derived from metallic motorsport rose
  const liveryAccentMat = mat.anodizedRedMat;

  // ---------------------------------------------------------------------------
  // 1b. Sunset Fresnel Rim-Light (Point 4: Silhouette Pop in Forest Shadows)
  // ---------------------------------------------------------------------------
  const _rimPatched = new WeakSet();
  function applySunsetRimLight(material, intensity = 0.28, cacheKey = 'dh-sunset-rim-frame-028') {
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

  applySunsetRimLight(mat.frameLiveryMat, 0.28, 'dh-sunset-rim-frame-028');
  applySunsetRimLight(mat.carbonMat, 0.28, 'dh-sunset-rim-frame-028');
  applySunsetRimLight(mat.anodizedBlackMat, 0.28, 'dh-sunset-rim-frame-028');

  // ---------------------------------------------------------------------------
  // 2. Shared Exact Anchor Constants
  // ---------------------------------------------------------------------------
  const ANCHORS = {
    frontAxle: new THREE.Vector3(0, 0.370, 0.640),
    rearAxle: new THREE.Vector3(0, 0.370, -0.640),
    rearInnerHalfWidth: 0.0785, // 157mm hub spacing / 2
    bbCenter: new THREE.Vector3(0, 0.345, -0.200),
    bbHalfWidth: 0.0415, // 83mm shell / 2
    bbOuterRadius: 0.028,
    headDirUp: new THREE.Vector3(0, 0.8910, -0.4540).normalize(),
    headLowerCup: new THREE.Vector3(0, 0.848, 0.345),
    headUpperCup: new THREE.Vector3(0, 0.968, 0.284),
    headRadius: 0.031,
    seatDirUp: new THREE.Vector3(0, 0.9613, -0.2756).normalize(),
    seatCollar: new THREE.Vector3(0, 0.749, -0.316),
    mainPivot: new THREE.Vector3(0, 0.435, -0.235),
    rockerPivot: new THREE.Vector3(0, 0.630, -0.282),
    shockLower: new THREE.Vector3(0, 0.455, -0.045),
    shockUpper: new THREE.Vector3(0, 0.615, -0.220),
    seatpostClamp: new THREE.Vector3(0, 0.845, -0.345),
    saddleCenter: new THREE.Vector3(0, 0.875, -0.355),
  };

  // ---------------------------------------------------------------------------
  // 3. Geometry Helpers (Twist-Free Variable-Profile Lofting & Hardware)
  // ---------------------------------------------------------------------------
  function enableShadow(obj) {
    obj.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return obj;
  }

  /**
   * Builds a closed, smooth, twist-free variable-section tube along `curve`.
   * Locks the local `side` vector toward +X so tubes in the YZ plane never flip.
   * profileFn(t, theta) returns { x, y } in local (side, normal) plane.
   */
  function createVariableLoft(curve, tubularSegments, radialSegments, profileFn) {
    const positions = [];
    const uvs = [];
    const indices = [];

    const worldX = new THREE.Vector3(1, 0, 0);
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    const up = new THREE.Vector3();
    const p = new THREE.Vector3();
    const v = new THREE.Vector3();

    for (let i = 0; i <= tubularSegments; i++) {
      const t = i / tubularSegments;
      curve.getPointAt(t, p);
      curve.getTangentAt(t, tangent).normalize();

      // Orthogonalize worldX against tangent
      side.copy(worldX).addScaledVector(tangent, -worldX.dot(tangent));
      if (side.lengthSq() < 1e-5) {
        side.set(0, 0, 1).addScaledVector(tangent, -tangent.z);
      }
      side.normalize();
      up.crossVectors(tangent, side).normalize();

      for (let j = 0; j <= radialSegments; j++) {
        const theta = (j / radialSegments) * Math.PI * 2;
        const prof = profileFn(t, theta);
        v.copy(p)
          .addScaledVector(side, prof.x)
          .addScaledVector(up, prof.y);
        positions.push(v.x, v.y, v.z);
        uvs.push(t * 2, j / radialSegments);
      }
    }

    const stride = radialSegments + 1;
    for (let i = 0; i < tubularSegments; i++) {
      for (let j = 0; j < radialSegments; j++) {
        const a = i * stride + j;
        const b = (i + 1) * stride + j;
        const c = (i + 1) * stride + (j + 1);
        const d = i * stride + (j + 1);
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    // End caps
    const startCenterIdx = positions.length / 3;
    const pStart = curve.getPointAt(0);
    positions.push(pStart.x, pStart.y, pStart.z);
    uvs.push(0, 0.5);
    for (let j = 0; j < radialSegments; j++) {
      indices.push(startCenterIdx, j + 1, j);
    }

    const endCenterIdx = positions.length / 3;
    const pEnd = curve.getPointAt(1);
    positions.push(pEnd.x, pEnd.y, pEnd.z);
    uvs.push(1, 0.5);
    const lastRing = tubularSegments * stride;
    for (let j = 0; j < radialSegments; j++) {
      indices.push(endCenterIdx, lastRing + j, lastRing + j + 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Superellipse cross-section helper for modern box-section hydroformed carbon tubes.
   * power ~ 2.0 is ellipse; power ~ 3.2-4.0 is sculpted carbon box/squircle.
   */
  function squircleProfile(rx, ry, theta, power = 3.2, taperTop = 1.0) {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const signC = Math.sign(c);
    const signS = Math.sign(s);
    const exp = 2 / power;
    let x = signC * Math.pow(Math.abs(c), exp) * rx;
    const y = signS * Math.pow(Math.abs(s), exp) * ry;
    if (s > 0) {
      x *= 1 - (1 - taperTop) * s;
    }
    return { x, y };
  }

  /**
   * Creates a machined CNC anodized/titanium pivot bolt with stepped flanges,
   * bevel seal rings, pin-spanner ticks, and hex-socket recess along the X axis.
   */
  function createPivotBolt(outerR, length, capMat, boltMat = mat.titaniumMat) {
    const g = new THREE.Group();
    const capGeo = new THREE.CylinderGeometry(outerR, outerR, length, 24);
    capGeo.rotateZ(Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, capMat);
    g.add(cap);

    // Stepped outer chamfered flanges (both sides)
    const flangeGeo = new THREE.CylinderGeometry(outerR * 1.18, outerR * 1.18, length * 0.16, 24);
    flangeGeo.rotateZ(Math.PI / 2);
    const bevelGeo = new THREE.CylinderGeometry(outerR * 0.96, outerR * 1.12, length * 0.06, 24);
    bevelGeo.rotateZ(Math.PI / 2);
    const sealRingGeo = new THREE.TorusGeometry(outerR * 1.08, Math.max(0.0009, outerR * 0.075), 8, 24);
    const tickGeo = new THREE.BoxGeometry(length * 0.065, outerR * 0.18, outerR * 0.14);

    for (const s of [1, -1]) {
      const f = new THREE.Mesh(flangeGeo, capMat);
      f.position.x = s * length * 0.44;
      g.add(f);

      const bev = new THREE.Mesh(bevelGeo, boltMat);
      bev.position.x = s * length * 0.51;
      if (s === -1) bev.rotation.z = Math.PI;
      g.add(bev);

      const seal = new THREE.Mesh(
        sealRingGeo,
        capMat === mat.anodizedRedMat ? mat.anodizedBlackMat : mat.anodizedRedMat
      );
      seal.rotation.y = Math.PI / 2;
      seal.position.x = s * length * 0.49;
      g.add(seal);

      // 6 radial machined pin-spanner notches around cap shoulder
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const tick = new THREE.Mesh(tickGeo, boltMat);
        tick.position.set(
          s * length * 0.525,
          Math.sin(ang) * outerR * 0.78,
          Math.cos(ang) * outerR * 0.78
        );
        tick.rotation.x = -ang;
        g.add(tick);
      }
    }

    // Machined hex-socket collar & recessed dark bore
    const hexGeo = new THREE.CylinderGeometry(outerR * 0.50, outerR * 0.50, length * 1.08, 6);
    hexGeo.rotateZ(Math.PI / 2);
    const hex = new THREE.Mesh(hexGeo, boltMat);
    g.add(hex);

    const innerHoleGeo = new THREE.CylinderGeometry(outerR * 0.28, outerR * 0.28, length * 1.11, 6);
    innerHoleGeo.rotateZ(Math.PI / 2);
    const innerHole = new THREE.Mesh(innerHoleGeo, mat.anodizedBlackMat);
    g.add(innerHole);

    return g;
  }

  // Pre-allocated scratch vectors for zero-GC-allocation suspension kinematics
  const _upY = new THREE.Vector3(0, 1, 0);
  const _scratchDir = new THREE.Vector3();
  const _scratchUpper = new THREE.Vector3();
  const _rockerArmVec = ANCHORS.shockUpper.clone().sub(ANCHORS.rockerPivot);

  // Orient a cylinder/mesh from point A to point B (default Y-axis aligned)
  function orientBetween(obj, a, b) {
    _scratchDir.subVectors(b, a);
    const len = _scratchDir.length();
    obj.position.copy(a).add(b).multiplyScalar(0.5);
    obj.quaternion.setFromUnitVectors(_upY, _scratchDir.normalize());
    return len;
  }

  // ---------------------------------------------------------------------------
  // 4. Root Group
  // ---------------------------------------------------------------------------
  const frameGroup = new THREE.Group();
  frameGroup.name = 'DH_MTB_FrameAndSuspension';

  const mainTriangleGroup = new THREE.Group();
  mainTriangleGroup.name = 'MainTriangle_CarbonMonocoque';
  frameGroup.add(mainTriangleGroup);

  // ---------------------------------------------------------------------------
  // 5. Tapered Head Tube & CNC Headset Cups
  // ---------------------------------------------------------------------------
  const headTubeGroup = new THREE.Group();
  headTubeGroup.name = 'HeadTubeAssembly';
  const headCenter = new THREE.Vector3()
    .addVectors(ANCHORS.headLowerCup, ANCHORS.headUpperCup)
    .multiplyScalar(0.5);
  const headLen = ANCHORS.headLowerCup.distanceTo(ANCHORS.headUpperCup); // ~0.135m
  headTubeGroup.position.copy(headCenter);
  headTubeGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ANCHORS.headDirUp);

  // Tapered hydroformed carbon head tube shell (flared hourglass shoulders)
  const htPoints = [
    new THREE.Vector2(0.0325, -headLen * 0.5),
    new THREE.Vector2(0.0335, -headLen * 0.42),
    new THREE.Vector2(0.0320, -headLen * 0.25),
    new THREE.Vector2(0.0295, 0.0),
    new THREE.Vector2(0.0308, headLen * 0.28),
    new THREE.Vector2(0.0318, headLen * 0.44),
    new THREE.Vector2(0.0305, headLen * 0.5),
  ];
  const htGeo = new THREE.LatheGeometry(htPoints, 32);
  const htMesh = new THREE.Mesh(htGeo, mat.frameLiveryMat);
  headTubeGroup.add(htMesh);

  // Exposed carbon front badge fascia
  const badgeGeo = new THREE.CylinderGeometry(0.0312, 0.0322, headLen * 0.65, 16, 1, true, -0.45, 0.9);
  const badgeMesh = new THREE.Mesh(badgeGeo, mat.anodizedRedMat);
  badgeMesh.position.y = 0.0;
  headTubeGroup.add(badgeMesh);

  // Lower CNC anodized headset cup (external DH 1.5" cup)
  const lowerCupPts = [
    new THREE.Vector2(0.020, -0.013),
    new THREE.Vector2(0.032, -0.013),
    new THREE.Vector2(0.0345, -0.008),
    new THREE.Vector2(0.0345, -0.002),
    new THREE.Vector2(0.0315, 0.001),
    new THREE.Vector2(0.020, 0.001),
  ];
  const lowerCup = new THREE.Mesh(new THREE.LatheGeometry(lowerCupPts, 32), mat.anodizedBlackMat);
  lowerCup.position.y = -headLen * 0.5;
  headTubeGroup.add(lowerCup);

  const lowerCupRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.0345, 0.0018, 12, 32),
    mat.anodizedRedMat
  );
  lowerCupRing.rotation.x = Math.PI / 2;
  lowerCupRing.position.y = -headLen * 0.5 - 0.005;
  headTubeGroup.add(lowerCupRing);

  // Upper CNC anodized headset cup
  const upperCupPts = [
    new THREE.Vector2(0.018, -0.001),
    new THREE.Vector2(0.0308, -0.001),
    new THREE.Vector2(0.0332, 0.003),
    new THREE.Vector2(0.0332, 0.010),
    new THREE.Vector2(0.0285, 0.013),
    new THREE.Vector2(0.018, 0.013),
  ];
  const upperCup = new THREE.Mesh(new THREE.LatheGeometry(upperCupPts, 32), mat.anodizedBlackMat);
  upperCup.position.y = headLen * 0.5;
  headTubeGroup.add(upperCup);

  const upperCupRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.0332, 0.0016, 12, 32),
    mat.anodizedRedMat
  );
  upperCupRing.rotation.x = Math.PI / 2;
  upperCupRing.position.y = headLen * 0.5 + 0.006;
  headTubeGroup.add(upperCupRing);

  mainTriangleGroup.add(headTubeGroup);

  // ---------------------------------------------------------------------------
  // 6. Sculpted Carbon Monocoque Down Tube + Molded Rubber Shuttle/Rock Guard
  // ---------------------------------------------------------------------------
  const downTubeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.858, 0.335),
    new THREE.Vector3(0, 0.720, 0.240),
    new THREE.Vector3(0, 0.540, 0.095),
    new THREE.Vector3(0, 0.405, -0.048), // Low belly bend for DH center of gravity
    new THREE.Vector3(0, 0.352, -0.155),
    new THREE.Vector3(0, 0.345, -0.200),
  ]);

  const downTubeGeo = createVariableLoft(downTubeCurve, 44, 24, (t, theta) => {
    // Massive box-section near headtube & BB, slightly sleeker mid-span
    const w = 0.031 + 0.010 * Math.sin(t * Math.PI * 0.85) + 0.006 * t;
    const h = 0.036 + 0.009 * (1 - Math.abs(t - 0.5) * 1.4) + 0.004 * (1 - t);
    return squircleProfile(w, h, theta, 3.6, 0.86);
  });
  const downTubeMesh = new THREE.Mesh(downTubeGeo, mat.frameLiveryMat);
  mainTriangleGroup.add(downTubeMesh);

  // Subtle livery racing stripe panels along both sides of the down tube
  for (const sideSign of [1, -1]) {
    const stripeGeo = createVariableLoft(downTubeCurve, 28, 12, (t, theta) => {
      if (t < 0.14 || t > 0.78) return { x: sideSign * 0.029, y: 0.0 };
      const localT = (t - 0.14) / 0.64;
      const w = 0.032 + 0.010 * Math.sin(t * Math.PI * 0.85) + 0.006 * t;
      const stripeH = 0.011 * Math.sin(localT * Math.PI);
      const yOffset = 0.004 + 0.005 * (1 - localT);
      return {
        x: sideSign * (w * 0.985 + 0.0012 * Math.cos(theta)),
        y: yOffset + stripeH * Math.sin(theta),
      };
    });
    const stripe = new THREE.Mesh(stripeGeo, liveryAccentMat);
    mainTriangleGroup.add(stripe);
  }

  // Molded Ribbed Rubber Rock / Shuttle Guard along underside of Down Tube
  const guardGroup = new THREE.Group();
  guardGroup.name = 'DownTubeRockGuard';
  const guardCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.680, 0.210),
    new THREE.Vector3(0, 0.515, 0.072),
    new THREE.Vector3(0, 0.376, -0.056),
    new THREE.Vector3(0, 0.320, -0.158),
    new THREE.Vector3(0, 0.312, -0.195),
  ]);
  const guardBodyGeo = createVariableLoft(guardCurve, 28, 14, (t, theta) => {
    const w = 0.032 + 0.005 * Math.sin(t * Math.PI);
    const h = 0.0065;
    return squircleProfile(w, h, theta, 4.0, 0.95);
  });
  guardGroup.add(new THREE.Mesh(guardBodyGeo, mat.rubberArmorMat));

  // Transverse protective rubber ribs on the underside of the guard
  const numGuardRibs = 16;
  for (let i = 0; i < numGuardRibs; i++) {
    const t = 0.05 + (i / (numGuardRibs - 1)) * 0.9;
    const pt = guardCurve.getPointAt(t);
    const tan = guardCurve.getTangentAt(t).normalize();
    const ribGeo = new THREE.BoxGeometry(0.060, 0.005, 0.011);
    const rib = new THREE.Mesh(ribGeo, mat.rubberArmorMat);
    rib.position.copy(pt);
    const nrm = new THREE.Vector3(0, tan.z, -tan.y).normalize();
    rib.position.addScaledVector(nrm, -0.0055);
    rib.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
    guardGroup.add(rib);
  }
  mainTriangleGroup.add(guardGroup);

  // ---------------------------------------------------------------------------
  // 7. Aggressive Sloped Top Tube & Shock Tunnel Gusset
  // ---------------------------------------------------------------------------
  const topTubeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.945, 0.295),
    new THREE.Vector3(0, 0.862, 0.130),
    new THREE.Vector3(0, 0.778, -0.060),
    new THREE.Vector3(0, 0.718, -0.215),
    new THREE.Vector3(0, 0.695, -0.300),
  ]);

  const topTubeGeo = createVariableLoft(topTubeCurve, 36, 22, (t, theta) => {
    // Broad sculpted DH top tube tapering toward the seat tube junction
    const w = 0.030 * (1 - 0.30 * t) + 0.004 * Math.sin(t * Math.PI);
    const h = 0.032 * (1 - 0.22 * t) + 0.005 * (1 - t);
    return squircleProfile(w, h, theta, 3.0, 0.78);
  });
  const topTubeMesh = new THREE.Mesh(topTubeGeo, mat.frameLiveryMat);
  mainTriangleGroup.add(topTubeMesh);

  // Head-tube reinforcement bridge gusset (carbon web between TT & DT)
  const htGussetShape = new THREE.Shape();
  htGussetShape.moveTo(0.285, 0.940);
  htGussetShape.lineTo(0.335, 0.858);
  htGussetShape.lineTo(0.245, 0.775);
  htGussetShape.quadraticCurveTo(0.225, 0.840, 0.175, 0.875);
  htGussetShape.closePath();
  const htGussetGeo = new THREE.ExtrudeGeometry(htGussetShape, {
    depth: 0.042,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.004,
    bevelSegments: 4,
  });
  htGussetGeo.translate(0, 0, -0.021);
  // Map 2D (z, y) -> 3D (x, y, z)
  htGussetGeo.rotateY(-Math.PI / 2);
  const htGusset = new THREE.Mesh(htGussetGeo, mat.carbonMat);
  mainTriangleGroup.add(htGusset);

  // Sculpted shock tunnel side struts connecting down tube belly to seat tube
  for (const s of [1, -1]) {
    const tunnelShape = new THREE.Shape();
    tunnelShape.moveTo(-0.220, 0.355);
    tunnelShape.lineTo(-0.045, 0.415);
    tunnelShape.lineTo(-0.025, 0.480);
    tunnelShape.lineTo(-0.145, 0.440);
    tunnelShape.lineTo(-0.245, 0.495);
    tunnelShape.lineTo(-0.255, 0.415);
    tunnelShape.closePath();
    const tunnelGeo = new THREE.ExtrudeGeometry(tunnelShape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.003,
      bevelSegments: 3,
    });
    tunnelGeo.translate(0, 0, -0.006);
    tunnelGeo.rotateY(-Math.PI / 2);
    const strut = new THREE.Mesh(tunnelGeo, mat.carbonMat);
    strut.position.x = s * 0.026;
    mainTriangleGroup.add(strut);
  }

  // Internal Rubber Cable Routing Ports (L & R behind head tube)
  for (const s of [1, -1]) {
    const portGroup = new THREE.Group();
    portGroup.position.set(s * 0.032, 0.805, 0.252);
    portGroup.rotation.set(0.55, s * 0.25, -s * 0.32);
    const portBase = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.007, 0.018, 6, 12),
      mat.rubberArmorMat
    );
    portGroup.add(portBase);
    for (const py of [-0.006, 0.006]) {
      const grommet = new THREE.Mesh(
        new THREE.TorusGeometry(0.0038, 0.0014, 8, 16),
        mat.anodizedBlackMat
      );
      grommet.position.set(s * 0.003, py, 0.003);
      grommet.rotation.y = Math.PI / 2;
      portGroup.add(grommet);
    }
    mainTriangleGroup.add(portGroup);
  }

  // Dual-Crown Rubber Fork Bumpers on frame sides behind head tube
  for (const s of [1, -1]) {
    const bumperGroup = new THREE.Group();
    bumperGroup.position.set(s * 0.038, 0.840, 0.295);
    bumperGroup.rotation.z = s * 0.05;
    const bumperPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.017, 0.024, 18),
      mat.rubberArmorMat
    );
    bumperPad.rotation.z = Math.PI / 2;
    bumperGroup.add(bumperPad);

    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(0.016, 0.0022, 8, 18),
      mat.anodizedBlackMat
    );
    strap.rotation.y = Math.PI / 2;
    bumperGroup.add(strap);
    mainTriangleGroup.add(bumperGroup);
  }

  // ---------------------------------------------------------------------------
  // 8. Seat Tube (74° DH angle)
  // ---------------------------------------------------------------------------
  const seatTubeCurve = new THREE.CatmullRomCurve3([
    ANCHORS.bbCenter.clone(),
    new THREE.Vector3(0, 0.480, -0.239),
    new THREE.Vector3(0, 0.630, -0.282),
    ANCHORS.seatCollar.clone(),
  ]);
  const seatTubeGeo = createVariableLoft(seatTubeCurve, 28, 22, (t, theta) => {
    const rx = 0.0225 - 0.0035 * t;
    const ry = 0.0255 - 0.0065 * t;
    return squircleProfile(rx, ry, theta, 2.5, 0.94);
  });
  mainTriangleGroup.add(new THREE.Mesh(seatTubeGeo, mat.frameLiveryMat));

  // Seat tube brace gusset connecting Top Tube to Seat Tube above rocker pivot
  const stBraceShape = new THREE.Shape();
  stBraceShape.moveTo(-0.300, 0.695);
  stBraceShape.lineTo(-0.200, 0.720);
  stBraceShape.lineTo(-0.265, 0.625);
  stBraceShape.lineTo(-0.295, 0.640);
  stBraceShape.closePath();
  const stBraceGeo = new THREE.ExtrudeGeometry(stBraceShape, {
    depth: 0.030,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 3,
  });
  stBraceGeo.translate(0, 0, -0.015);
  stBraceGeo.rotateY(-Math.PI / 2);
  mainTriangleGroup.add(new THREE.Mesh(stBraceGeo, mat.carbonMat));

  // ---------------------------------------------------------------------------
  // 9. Bottom Bracket Shell (83mm wide) + ISCG-05 Chainguide Tabs (-X side)
  // ---------------------------------------------------------------------------
  const bbGroup = new THREE.Group();
  bbGroup.name = 'BottomBracketShell_83mm';
  bbGroup.position.copy(ANCHORS.bbCenter);

  const bbShellGeo = new THREE.CylinderGeometry(
    ANCHORS.bbOuterRadius,
    ANCHORS.bbOuterRadius,
    ANCHORS.bbHalfWidth * 2,
    32
  );
  bbShellGeo.rotateZ(Math.PI / 2);
  bbGroup.add(new THREE.Mesh(bbShellGeo, mat.carbonMat));

  // Machined alloy bearing cups protruding slightly at ±41.5mm
  for (const s of [1, -1]) {
    const bbCupGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.007, 28);
    bbCupGeo.rotateZ(Math.PI / 2);
    const cup = new THREE.Mesh(bbCupGeo, mat.anodizedBlackMat);
    cup.position.x = s * (ANCHORS.bbHalfWidth + 0.002);
    bbGroup.add(cup);

    const innerSeal = new THREE.Mesh(
      new THREE.TorusGeometry(0.016, 0.002, 10, 24),
      mat.anodizedRedMat
    );
    innerSeal.rotation.y = Math.PI / 2;
    innerSeal.position.x = s * (ANCHORS.bbHalfWidth + 0.0055);
    bbGroup.add(innerSeal);
  }

  // ISCG-05 Chainguide Mount Plate & 3 Tabs on Driveside (-X)
  const iscgShape = new THREE.Shape();
  iscgShape.absarc(0, 0, 0.029, 0, Math.PI * 2, false);
  const iscgHole = new THREE.Path();
  iscgHole.absarc(0, 0, 0.020, 0, Math.PI * 2, true);
  iscgShape.holes.push(iscgHole);
  const iscgAngles = [0.35, 2.45, 4.55];
  for (const ang of iscgAngles) {
    const tx = Math.cos(ang) * 0.0365;
    const ty = Math.sin(ang) * 0.0365;
    const tab = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0075, 0.0075, 0.005, 16),
      mat.anodizedBlackMat
    );
    tab.rotation.z = Math.PI / 2;
    tab.position.set(-ANCHORS.bbHalfWidth - 0.001, ty, tx);
    bbGroup.add(tab);

    const bridge = new THREE.Mesh(
      new THREE.BoxGeometry(0.0045, 0.014, 0.012),
      mat.anodizedBlackMat
    );
    bridge.position.set(-ANCHORS.bbHalfWidth - 0.001, ty * 0.72, tx * 0.72);
    bridge.rotation.x = -ang;
    bbGroup.add(bridge);

    const bolt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0032, 0.0032, 0.007, 6),
      mat.stainlessMat
    );
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(-ANCHORS.bbHalfWidth - 0.002, ty, tx);
    bbGroup.add(bolt);
  }
  const iscgRingGeo = new THREE.ExtrudeGeometry(iscgShape, {
    depth: 0.0045,
    bevelEnabled: true,
    bevelThickness: 0.0008,
    bevelSize: 0.0008,
    bevelSegments: 2,
  });
  iscgRingGeo.rotateY(Math.PI / 2);
  const iscgRing = new THREE.Mesh(iscgRingGeo, mat.anodizedBlackMat);
  iscgRing.position.x = -ANCHORS.bbHalfWidth - 0.0035;
  bbGroup.add(iscgRing);

  mainTriangleGroup.add(bbGroup);

  // Lower Shock Clevis Mount inside Down Tube Tunnel
  const lowerClevisGroup = new THREE.Group();
  lowerClevisGroup.name = 'LowerShockClevis';
  lowerClevisGroup.position.copy(ANCHORS.shockLower);
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.042, 0.036),
      mat.anodizedBlackMat
    );
    ear.position.set(s * 0.0155, -0.008, 0.004);
    ear.rotation.x = 0.72;
    lowerClevisGroup.add(ear);
  }
  lowerClevisGroup.add(createPivotBolt(0.0095, 0.044, mat.anodizedRedMat));
  mainTriangleGroup.add(lowerClevisGroup);

  // Main Pivot Hardware on Main Frame
  const mainPivotHardware = createPivotBolt(0.0175, 0.090, mat.anodizedBlackMat);
  mainPivotHardware.position.copy(ANCHORS.mainPivot);
  mainTriangleGroup.add(mainPivotHardware);
  for (const s of [1, -1]) {
    const pRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0175, 0.0022, 10, 24),
      mat.anodizedRedMat
    );
    pRing.rotation.y = Math.PI / 2;
    pRing.position.set(s * 0.043, ANCHORS.mainPivot.y, ANCHORS.mainPivot.z);
    mainTriangleGroup.add(pRing);
  }

  // Rocker Pivot Hardware on Seat Tube
  const rockerPivotHardware = createPivotBolt(0.0145, 0.072, mat.anodizedBlackMat);
  rockerPivotHardware.position.copy(ANCHORS.rockerPivot);
  mainTriangleGroup.add(rockerPivotHardware);

  // ---------------------------------------------------------------------------
  // 10. 4-Bar Carbon Rear Swingarm (`rearTriangle`)
  // Pivoted around Main Pivot (0, 0.435, -0.235)
  // Tire clearance verified: rear tire R=0.370, width ±0.036 around (0, 0.370, -0.640).
  // Stays bow outward to |x| >= 0.056 alongside tire and reach |x| = 0.084 at dropouts.
  // ---------------------------------------------------------------------------
  const rearTriangle = new THREE.Group();
  rearTriangle.name = 'RearTriangle_CarbonSwingarm';
  rearTriangle.position.copy(ANCHORS.mainPivot);

  // Helper converting world coordinate into rearTriangle local coordinate
  const toRearLocal = (v) => v.clone().sub(ANCHORS.mainPivot);

  for (const s of [1, -1]) {
    // Asymmetric Chainstay (driveside -X slightly lower to clear chain)
    const dropOffsetY = s === -1 ? -0.014 : -0.004;
    const csCurve = new THREE.CatmullRomCurve3([
      toRearLocal(new THREE.Vector3(s * 0.038, 0.435, -0.235)),
      toRearLocal(new THREE.Vector3(s * 0.060, 0.405 + dropOffsetY, -0.320)),
      toRearLocal(new THREE.Vector3(s * 0.073, 0.382 + dropOffsetY * 0.6, -0.455)),
      toRearLocal(new THREE.Vector3(s * 0.080, 0.372, -0.575)),
      toRearLocal(new THREE.Vector3(s * 0.085, 0.370, -0.640)),
    ]);

    const csGeo = createVariableLoft(csCurve, 32, 18, (t, theta) => {
      const rx = 0.0115 - 0.0015 * t;
      const ry = 0.0225 - 0.0075 * t + 0.003 * Math.sin(t * Math.PI);
      return squircleProfile(rx, ry, theta, 3.2, 0.9);
    });
    rearTriangle.add(new THREE.Mesh(csGeo, mat.carbonMat));

    // Driveside (-X) Molded Ribbed Rubber Chainstay Protector (silences chain slap)
    if (s === -1) {
      const protCurve = new THREE.CatmullRomCurve3([
        toRearLocal(new THREE.Vector3(s * 0.062, 0.390, -0.328)),
        toRearLocal(new THREE.Vector3(s * 0.070, 0.381, -0.410)),
        toRearLocal(new THREE.Vector3(s * 0.075, 0.376, -0.495)),
        toRearLocal(new THREE.Vector3(s * 0.080, 0.373, -0.578)),
      ]);
      const protGeo = createVariableLoft(protCurve, 28, 16, (t, theta) => {
        const rx = 0.0132 - 0.0014 * t;
        const ry = 0.0218 - 0.0042 * t;
        return squircleProfile(rx, ry, theta, 3.2, 0.94);
      });
      rearTriangle.add(new THREE.Mesh(protGeo, mat.rubberArmorMat));

      // Molded transverse chain-slap damping ridges along the top/outer face
      const ridgeCount = 14;
      const ridgeGeo = new THREE.BoxGeometry(0.024, 0.0052, 0.0068);
      for (let i = 0; i < ridgeCount; i++) {
        const t = 0.06 + (i / (ridgeCount - 1)) * 0.88;
        const pt = protCurve.getPointAt(t);
        const tan = protCurve.getTangentAt(t).normalize();
        const ridge = new THREE.Mesh(ridgeGeo, mat.rubberArmorMat);
        ridge.position.copy(pt);
        ridge.position.y += 0.0205 - 0.0038 * t;
        ridge.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
        ridge.rotateX(0.28); // subtle shark-fin rake facing rearward
        rearTriangle.add(ridge);
      }

      // Front & rear retention strap bands clamping protector sleeve to chainstay
      for (const rt of [0.03, 0.97]) {
        const pt = protCurve.getPointAt(rt);
        const tan = protCurve.getTangentAt(rt).normalize();
        const band = new THREE.Mesh(
          new THREE.TorusGeometry(0.0185, 0.0020, 8, 20),
          mat.anodizedBlackMat
        );
        band.position.copy(pt);
        band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
        band.scale.set(0.76, 1.18, 1.0);
        rearTriangle.add(band);
      }

      // Rear Shifter Cable Housing routed along underside/inner flank of driveside chainstay
      const shifterCurve = new THREE.CatmullRomCurve3([
        toRearLocal(new THREE.Vector3(-0.046, 0.398, -0.252)),
        toRearLocal(new THREE.Vector3(-0.062, 0.369, -0.345)),
        toRearLocal(new THREE.Vector3(-0.072, 0.354, -0.455)),
        toRearLocal(new THREE.Vector3(-0.079, 0.349, -0.560)),
        toRearLocal(new THREE.Vector3(-0.088, 0.342, -0.625)),
        toRearLocal(new THREE.Vector3(-0.084, 0.344, -0.642)),
      ]);
      const shifterGeo = new THREE.TubeGeometry(shifterCurve, 32, 0.0024, 8, false);
      rearTriangle.add(new THREE.Mesh(shifterGeo, mat.rubberArmorMat));

      // Stainless cable ferrule terminating at derailleur hanger
      const ferrulePt = shifterCurve.getPointAt(0.98);
      const ferruleTan = shifterCurve.getTangentAt(0.98).normalize();
      const ferrule = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0033, 0.0033, 0.012, 10),
        mat.stainlessMat
      );
      ferrule.position.copy(ferrulePt);
      ferrule.quaternion.setFromUnitVectors(_upY, ferruleTan);
      rearTriangle.add(ferrule);

      // 3 CNC anodized cable clips securing shifter housing to driveside chainstay
      for (const ct of [0.22, 0.50, 0.78]) {
        const pt = shifterCurve.getPointAt(ct);
        const tan = shifterCurve.getTangentAt(ct).normalize();
        const clip = new THREE.Mesh(
          new THREE.BoxGeometry(0.009, 0.0085, 0.013),
          mat.anodizedBlackMat
        );
        clip.position.copy(pt);
        clip.position.x += 0.002;
        clip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
        rearTriangle.add(clip);

        const cBolt = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0019, 0.0019, 0.010, 6),
          mat.titaniumMat
        );
        cBolt.position.copy(clip.position);
        cBolt.position.x -= 0.0015;
        cBolt.rotation.z = Math.PI / 2;
        rearTriangle.add(cBolt);
      }
    }

    // Rider's LEFT (+X) Rear Hydraulic Brake Hose routed to post-mount caliper bosses
    if (s === 1) {
      const hoseCurve = new THREE.CatmullRomCurve3([
        toRearLocal(new THREE.Vector3(0.044, 0.422, -0.252)),
        toRearLocal(new THREE.Vector3(0.062, 0.421, -0.345)),
        toRearLocal(new THREE.Vector3(0.072, 0.404, -0.455)),
        toRearLocal(new THREE.Vector3(0.080, 0.402, -0.545)),
        toRearLocal(new THREE.Vector3(0.084, 0.422, -0.588)),
      ]);
      const hoseGeo = new THREE.TubeGeometry(hoseCurve, 32, 0.0028, 10, false);
      rearTriangle.add(new THREE.Mesh(hoseGeo, mat.rubberArmorMat));

      // Anodized red hydraulic banjo collar at caliper end
      const banjoPt = hoseCurve.getPointAt(0.97);
      const banjoTan = hoseCurve.getTangentAt(0.97).normalize();
      const banjo = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0044, 0.0044, 0.013, 12),
        mat.anodizedRedMat
      );
      banjo.position.copy(banjoPt);
      banjo.quaternion.setFromUnitVectors(_upY, banjoTan);
      rearTriangle.add(banjo);

      // 3 CNC anodized hose clips securing brake line to non-drive chainstay
      for (const ct of [0.22, 0.52, 0.78]) {
        const pt = hoseCurve.getPointAt(ct);
        const tan = hoseCurve.getTangentAt(ct).normalize();
        const clip = new THREE.Mesh(
          new THREE.BoxGeometry(0.0095, 0.009, 0.014),
          mat.anodizedBlackMat
        );
        clip.position.copy(pt);
        clip.position.x -= 0.002;
        clip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
        rearTriangle.add(clip);

        const cBolt = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0020, 0.0020, 0.0105, 6),
          mat.titaniumMat
        );
        cBolt.position.copy(clip.position);
        cBolt.position.x += 0.0015;
        cBolt.rotation.z = Math.PI / 2;
        rearTriangle.add(cBolt);
      }
    }

    // Twin Tapered Carbon Seatstays sweeping from Dropouts up to Rocker Link
    const ssCurve = new THREE.CatmullRomCurve3([
      toRearLocal(new THREE.Vector3(s * 0.085, 0.386, -0.635)),
      toRearLocal(new THREE.Vector3(s * 0.078, 0.458, -0.548)),
      toRearLocal(new THREE.Vector3(s * 0.068, 0.538, -0.452)),
      toRearLocal(new THREE.Vector3(s * 0.056, 0.605, -0.368)),
      toRearLocal(new THREE.Vector3(s * 0.043, 0.638, -0.320)),
    ]);

    const ssGeo = createVariableLoft(ssCurve, 28, 16, (t, theta) => {
      const rx = 0.0105 + 0.002 * Math.sin(t * Math.PI);
      const ry = 0.0145 + 0.003 * (1 - t);
      return squircleProfile(rx, ry, theta, 2.8, 0.92);
    });
    rearTriangle.add(new THREE.Mesh(ssGeo, mat.frameLiveryMat));

    // Upper Seatstay-to-Rocker Pivot Cap
    const ssPivot = createPivotBolt(0.0105, 0.022, mat.anodizedRedMat);
    ssPivot.position.copy(toRearLocal(new THREE.Vector3(s * 0.042, 0.638, -0.320)));
    rearTriangle.add(ssPivot);

    // CNC Aluminum Rear Dropout Plate (inner face at x = ±0.0785m)
    const dropoutGroup = new THREE.Group();
    dropoutGroup.position.copy(toRearLocal(new THREE.Vector3(s * ANCHORS.rearInnerHalfWidth, 0.370, -0.640)));

    const dShape = new THREE.Shape();
    dShape.moveTo(-0.022, -0.020);
    dShape.lineTo(0.032, -0.018);
    dShape.lineTo(0.038, 0.018);
    dShape.lineTo(0.016, 0.034);
    dShape.lineTo(-0.018, 0.024);
    dShape.lineTo(-0.024, 0.0);
    dShape.closePath();

    const axleHole = new THREE.Path();
    axleHole.absarc(0, 0, 0.0065, 0, Math.PI * 2, true);
    dShape.holes.push(axleHole);

    const dGeo = new THREE.ExtrudeGeometry(dShape, {
      depth: 0.011,
      bevelEnabled: true,
      bevelThickness: 0.0018,
      bevelSize: 0.0018,
      bevelSegments: 2,
    });
    dGeo.rotateY(-Math.PI / 2);
    const dMesh = new THREE.Mesh(dGeo, mat.anodizedBlackMat);
    dMesh.position.x = s === 1 ? 0.011 : 0.0;
    dropoutGroup.add(dMesh);

    // 12mm Thru-Axle Nut / End Cap
    const axleNutGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.016, 20);
    axleNutGeo.rotateZ(Math.PI / 2);
    const axleNut = new THREE.Mesh(axleNutGeo, mat.anodizedRedMat);
    axleNut.position.x = s * 0.008;
    dropoutGroup.add(axleNut);

    const axleHex = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0055, 0.0055, 0.018, 6),
      mat.stainlessMat
    );
    axleHex.rotation.z = Math.PI / 2;
    axleHex.position.x = s * 0.0085;
    dropoutGroup.add(axleHex);

    // Brake Post-Mount Bosses on Rider's LEFT (+X)
    if (s === 1) {
      for (const bm of [
        { y: 0.046, z: 0.042 },
        { y: 0.068, z: 0.106 },
      ]) {
        const boss = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0075, 0.0085, 0.022, 14),
          mat.anodizedBlackMat
        );
        boss.position.set(0.005, bm.y, bm.z);
        boss.rotation.x = 0.65;
        dropoutGroup.add(boss);

        const thread = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0032, 0.0032, 0.024, 12),
          mat.stainlessMat
        );
        thread.position.copy(boss.position);
        thread.rotation.copy(boss.rotation);
        dropoutGroup.add(thread);
      }
    }

    // Derailleur Hanger Tab on Driveside (-X)
    if (s === -1) {
      const hangerShape = new THREE.Shape();
      hangerShape.moveTo(0.006, 0.0);
      hangerShape.lineTo(0.010, -0.028);
      hangerShape.lineTo(-0.004, -0.036);
      hangerShape.lineTo(-0.012, -0.028);
      hangerShape.lineTo(-0.008, 0.0);
      hangerShape.closePath();
      const hangerGeo = new THREE.ExtrudeGeometry(hangerShape, {
        depth: 0.006,
        bevelEnabled: true,
        bevelThickness: 0.001,
        bevelSize: 0.001,
        bevelSegments: 2,
      });
      hangerGeo.rotateY(-Math.PI / 2);
      const hanger = new THREE.Mesh(hangerGeo, mat.anodizedRedMat);
      hanger.position.set(-0.002, 0, 0);
      dropoutGroup.add(hanger);

      const derBolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0045, 0.0045, 0.009, 12),
        mat.stainlessMat
      );
      derBolt.rotation.z = Math.PI / 2;
      derBolt.position.set(-0.005, -0.026, -0.001);
      dropoutGroup.add(derBolt);
    }

    rearTriangle.add(dropoutGroup);
  }

  // Transverse Carbon Seatstay Bridge (clears 29" rear tire R=0.370 by ~24mm radial!)
  const ssBridgeCurve = new THREE.CatmullRomCurve3([
    toRearLocal(new THREE.Vector3(-0.056, 0.618, -0.348)),
    toRearLocal(new THREE.Vector3(0.0, 0.630, -0.336)),
    toRearLocal(new THREE.Vector3(0.056, 0.618, -0.348)),
  ]);
  const ssBridgeGeo = new THREE.TubeGeometry(ssBridgeCurve, 16, 0.0115, 14, false);
  rearTriangle.add(new THREE.Mesh(ssBridgeGeo, mat.carbonMat));

  // Transverse Chainstay Bridge just behind BB / Main Pivot (clears rear tire front arc)
  const csBridgeCurve = new THREE.CatmullRomCurve3([
    toRearLocal(new THREE.Vector3(-0.048, 0.398, -0.258)),
    toRearLocal(new THREE.Vector3(0.0, 0.405, -0.250)),
    toRearLocal(new THREE.Vector3(0.048, 0.398, -0.258)),
  ]);
  const csBridgeGeo = new THREE.TubeGeometry(csBridgeCurve, 14, 0.0135, 14, false);
  rearTriangle.add(new THREE.Mesh(csBridgeGeo, mat.carbonMat));

  frameGroup.add(rearTriangle);

  // ---------------------------------------------------------------------------
  // 11. CNC Billet Rocker Link (`rockerLink`)
  // Pivoted around (0, 0.630, -0.282)
  // Connects Seatstay upper pivot (0, 0.638, -0.320) & Upper Shock Mount (0, 0.615, -0.220)
  // ---------------------------------------------------------------------------
  const rockerLink = new THREE.Group();
  rockerLink.name = 'CNCBilletRockerLink';
  rockerLink.position.copy(ANCHORS.rockerPivot);

  const rShape = new THREE.Shape();
  // Local coordinates in (Z, Y) mapped via rotateY(-Math.PI/2)
  // Main pivot at (0, 0), seatstay at (-0.038, +0.008), shock at (+0.062, -0.015)
  rShape.moveTo(-0.048, 0.022);
  rShape.quadraticCurveTo(0.0, 0.034, 0.072, -0.002);
  rShape.quadraticCurveTo(0.078, -0.024, 0.056, -0.030);
  rShape.quadraticCurveTo(0.002, -0.018, -0.042, -0.008);
  rShape.quadraticCurveTo(-0.056, 0.006, -0.048, 0.022);

  // Weight-relief CNC pockets
  const pocket1 = new THREE.Path();
  pocket1.moveTo(-0.026, 0.012);
  pocket1.lineTo(-0.010, 0.015);
  pocket1.lineTo(-0.010, 0.003);
  pocket1.lineTo(-0.026, 0.003);
  pocket1.closePath();
  rShape.holes.push(pocket1);

  const pocket2 = new THREE.Path();
  pocket2.moveTo(0.016, 0.010);
  pocket2.lineTo(0.042, 0.002);
  pocket2.lineTo(0.038, -0.011);
  pocket2.lineTo(0.016, -0.007);
  pocket2.closePath();
  rShape.holes.push(pocket2);

  const rPlateGeo = new THREE.ExtrudeGeometry(rShape, {
    depth: 0.0085,
    bevelEnabled: true,
    bevelThickness: 0.0018,
    bevelSize: 0.0016,
    bevelSegments: 2,
  });
  rPlateGeo.translate(0, 0, -0.00425);
  rPlateGeo.rotateY(-Math.PI / 2);

  for (const s of [1, -1]) {
    const plate = new THREE.Mesh(rPlateGeo, mat.anodizedBlackMat);
    plate.position.x = s * 0.031;
    rockerLink.add(plate);
  }

  // Billet cross-bridge tying left & right rocker plates together
  const bridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.062, 0.018, 0.022),
    mat.anodizedBlackMat
  );
  bridge.position.set(0, 0.008, 0.022);
  rockerLink.add(bridge);

  // Anodized Red Bearing Caps at Main Rocker Pivot & Upper Shock Mount
  const rMainCap = createPivotBolt(0.014, 0.078, mat.anodizedRedMat);
  rockerLink.add(rMainCap);

  const rShockBolt = createPivotBolt(0.010, 0.076, mat.anodizedRedMat);
  rShockBolt.position.set(0, -0.015, 0.062);
  rockerLink.add(rShockBolt);

  frameGroup.add(rockerLink);

  // ---------------------------------------------------------------------------
  // 12. Factory Piggyback Coil Rear Shock (`coilShockGroup`)
  // Spans from Lower Mount (0, 0.455, -0.045) to Upper Mount (0, 0.615, -0.220)
  // ---------------------------------------------------------------------------
  const coilShockGroup = new THREE.Group();
  coilShockGroup.name = 'FactoryPiggybackCoilShock';

  const shockLength = ANCHORS.shockLower.distanceTo(ANCHORS.shockUpper); // ~0.237m
  orientBetween(coilShockGroup, ANCHORS.shockLower, ANCHORS.shockUpper);

  // Local Y runs from -shockLength/2 (lower clevis) to +shockLength/2 (upper rocker mount)
  const yBot = -shockLength * 0.5;
  const yTop = shockLength * 0.5;

  // Machined Shock Eyelets
  for (const ey of [yBot, yTop]) {
    const eyelet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.013, 0.024, 20),
      mat.anodizedBlackMat
    );
    eyelet.rotation.z = Math.PI / 2;
    eyelet.position.y = ey;
    coilShockGroup.add(eyelet);

    const bushing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.007, 0.007, 0.026, 16),
      mat.kashimaGoldMat
    );
    bushing.rotation.z = Math.PI / 2;
    bushing.position.y = ey;
    coilShockGroup.add(bushing);
  }

  // Upper Shock Body / Damper Cylinder (black anodized)
  const damperBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0155, 0.0155, shockLength * 0.48, 24),
    mat.anodizedBlackMat
  );
  damperBody.position.y = yTop - shockLength * 0.25;
  coilShockGroup.add(damperBody);

  // Kashima Gold Inner Damper Shaft
  const shaftMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0068, 0.0068, shockLength * 0.56, 20),
    mat.kashimaGoldMat
  );
  shaftMesh.position.y = yBot + shockLength * 0.28;
  coilShockGroup.add(shaftMesh);

  // Black Rubber Bottom-Out Bumper
  const bumper = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0115, 0.0135, 0.020, 18),
    mat.rubberArmorMat
  );
  bumper.position.y = yBot + 0.028;
  coilShockGroup.add(bumper);

  // Lower Spring Retainer Cup
  const lowerRetainer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.024, 0.010, 28),
    mat.anodizedBlackMat
  );
  lowerRetainer.position.y = yBot + 0.022;
  coilShockGroup.add(lowerRetainer);

  // Upper Machined Preload Collar Ring
  const preloadRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0285, 0.0285, 0.014, 28),
    mat.anodizedBlackMat
  );
  preloadRing.position.y = yTop - 0.044;
  coilShockGroup.add(preloadRing);

  const preloadKnurl = new THREE.Mesh(
    new THREE.TorusGeometry(0.0285, 0.0018, 8, 24),
    mat.anodizedRedMat
  );
  preloadKnurl.rotation.x = Math.PI / 2;
  preloadKnurl.position.y = yTop - 0.044;
  coilShockGroup.add(preloadKnurl);

  // True 3D Helical 9-Turn Coil Spring (Factory Orange)
  const springGroup = new THREE.Group();
  springGroup.name = 'HelicalCoilSpring';
  const springBottomY = yBot + 0.026;
  const springRestHeight = (yTop - 0.050) - springBottomY; // ~0.161m
  const springPts = [];
  const turns = 9;
  const totalSamples = 200;
  const coilRadius = 0.0245;

  for (let i = 0; i <= totalSamples; i++) {
    const t = i / totalSamples;
    const angle = t * turns * Math.PI * 2;
    // Slight flattening at first and last 0.35 turn for realistic spring seats
    let yNorm = t;
    if (t < 0.04) yNorm = t * 0.5;
    else if (t > 0.96) yNorm = 0.98 + (t - 0.96) * 0.5;
    springPts.push(
      new THREE.Vector3(
        Math.cos(angle) * coilRadius,
        yNorm * springRestHeight,
        Math.sin(angle) * coilRadius
      )
    );
  }
  const springCurve = new THREE.CatmullRomCurve3(springPts);
  const springGeo = new THREE.TubeGeometry(springCurve, 220, 0.0052, 12, false);
  const springMesh = new THREE.Mesh(springGeo, mat.anodizedOrangeMat);
  springGroup.add(springMesh);
  springGroup.position.y = springBottomY;
  coilShockGroup.add(springGroup);

  // External Piggyback Reservoir mounted parallel to the shock head
  const piggyGroup = new THREE.Group();
  piggyGroup.name = 'PiggybackReservoir';
  piggyGroup.position.set(0.0, yTop - 0.052, -0.040);

  // Machined bridge block joining shock head to piggyback
  const piggyBridge = new THREE.Mesh(
    new THREE.BoxGeometry(0.026, 0.026, 0.042),
    mat.anodizedBlackMat
  );
  piggyBridge.position.set(0, 0.032, 0.020);
  piggyGroup.add(piggyBridge);

  // Reservoir cylinder
  const resBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0145, 0.0145, 0.088, 24),
    mat.anodizedBlackMat
  );
  piggyGroup.add(resBody);

  // Kashima gold anodized collar band
  const resGoldBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0149, 0.0149, 0.012, 24),
    mat.kashimaGoldMat
  );
  resGoldBand.position.y = -0.022;
  piggyGroup.add(resGoldBand);

  // Blue High/Low-Speed Compression Adjuster Dials
  const compDialBlue = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0115, 0.0115, 0.014, 18),
    mat.anodizedBlueMat
  );
  compDialBlue.position.y = 0.048;
  piggyGroup.add(compDialBlue);

  const compDialKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0065, 0.0065, 0.020, 6),
    mat.anodizedBlackMat
  );
  compDialKnob.position.y = 0.052;
  piggyGroup.add(compDialKnob);

  // Red Rebound Adjuster Dial at bottom of piggyback
  const reboundDialRed = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0105, 0.0105, 0.012, 16),
    mat.anodizedRedMat
  );
  reboundDialRed.position.y = -0.048;
  piggyGroup.add(reboundDialRed);

  coilShockGroup.add(piggyGroup);
  frameGroup.add(coilShockGroup);

  // ---------------------------------------------------------------------------
  // 13. Seatpost Clamp, Seatpost & Slammed Low DH Race Saddle
  // ---------------------------------------------------------------------------
  const seatGroup = new THREE.Group();
  seatGroup.name = 'SeatpostAndSaddle';

  // Seatpost Collar Clamp with Hex Bolt
  const collarGroup = new THREE.Group();
  collarGroup.position.copy(ANCHORS.seatCollar);
  collarGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), ANCHORS.seatDirUp);

  const collarRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0215, 0.0215, 0.018, 28),
    mat.anodizedBlackMat
  );
  collarGroup.add(collarRing);

  const collarAccent = new THREE.Mesh(
    new THREE.TorusGeometry(0.0216, 0.0014, 8, 28),
    mat.anodizedRedMat
  );
  collarAccent.rotation.x = Math.PI / 2;
  collarAccent.position.y = 0.006;
  collarGroup.add(collarAccent);

  const clampEar = new THREE.Mesh(
    new THREE.BoxGeometry(0.016, 0.014, 0.012),
    mat.anodizedBlackMat
  );
  clampEar.position.set(0, 0, -0.022);
  collarGroup.add(clampEar);

  const clampBolt = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0035, 0.0035, 0.020, 6),
    mat.stainlessMat
  );
  clampBolt.rotation.z = Math.PI / 2;
  clampBolt.position.set(0, 0, -0.023);
  collarGroup.add(clampBolt);
  seatGroup.add(collarGroup);

  // Carbon/Alloy Seatpost extending along dir_seat to clamp
  const postMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0158, 0.0158, 1.0, 24),
    mat.anodizedBlackMat
  );
  const postLen = orientBetween(postMesh, ANCHORS.seatCollar, ANCHORS.seatpostClamp);
  postMesh.scale.y = postLen + 0.012;
  seatGroup.add(postMesh);

  // Twin-Bolt Micro-Adjust Saddle Clamp Head
  const headClamp = new THREE.Group();
  headClamp.position.copy(ANCHORS.seatpostClamp);
  const clampBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.036, 0.018, 0.044),
    mat.anodizedBlackMat
  );
  headClamp.add(clampBody);

  for (const bz of [-0.015, 0.015]) {
    const bolt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.003, 0.003, 0.026, 6),
      mat.stainlessMat
    );
    bolt.position.set(0, -0.002, bz);
    headClamp.add(bolt);
  }
  seatGroup.add(headClamp);

  // Contoured DH Race Saddle (tilted nose-up +6°: negative X rotation lifts +Z nose toward +Y)
  const saddleGroup = new THREE.Group();
  saddleGroup.name = 'DHRaceSaddle';
  saddleGroup.position.copy(ANCHORS.saddleCenter);
  saddleGroup.rotation.x = THREE.MathUtils.degToRad(-6.0);

  // Twin Curved Stainless Steel Saddle Rails
  for (const s of [1, -1]) {
    const railCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.0215, -0.026, -0.072),
      new THREE.Vector3(s * 0.0215, -0.032, -0.028),
      new THREE.Vector3(s * 0.0215, -0.032, 0.036),
      new THREE.Vector3(s * 0.014, -0.020, 0.088),
      new THREE.Vector3(0.0, -0.014, 0.112),
    ]);
    const railGeo = new THREE.TubeGeometry(railCurve, 24, 0.0036, 10, false);
    saddleGroup.add(new THREE.Mesh(railGeo, mat.stainlessMat));
  }

  // Ergonomic Sculpted Saddle Shell (nose at +Z, supportive wide tail at -Z)
  const sCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.005, -0.125), // tail
    new THREE.Vector3(0, 0.003, -0.065),  // rear rise
    new THREE.Vector3(0, -0.002, 0.005),  // center dip
    new THREE.Vector3(0, 0.002, 0.072),   // mid-nose
    new THREE.Vector3(0, -0.004, 0.126),  // nose tip
  ]);

  const saddleGeo = createVariableLoft(sCurve, 32, 24, (t, theta) => {
    // Wide supportive rear tail (0.068m half-width), narrow racing nose (0.018m half-width)
    const widthProfile =
      t < 0.35
        ? 0.068 * Math.sin(0.55 + (t / 0.35) * 1.02)
        : 0.068 * Math.pow(1 - (t - 0.35) / 0.65, 1.35) * 0.85 + 0.016;
    const heightProfile = 0.0135 * (1 - 0.32 * t);
    const p = squircleProfile(widthProfile, heightProfile, theta, 2.6, 0.92);

    // Subtle recessed center relief channel along the top surface
    if (Math.sin(theta) > 0.25 && t > 0.12 && t < 0.82) {
      const channelDepth = 0.0045 * Math.exp(-Math.pow(p.x / 0.014, 2));
      p.y -= channelDepth;
    }
    return p;
  });
  const saddleMesh = new THREE.Mesh(saddleGeo, mat.saddleLeatherMat);
  saddleGroup.add(saddleMesh);

  // Scuff-resistant rear Kevlar/rubber tail bumper
  const tailTrim = new THREE.Mesh(
    new THREE.BoxGeometry(0.088, 0.012, 0.016),
    mat.rubberArmorMat
  );
  tailTrim.position.set(0, -0.006, -0.120);
  tailTrim.rotation.x = 0.22;
  saddleGroup.add(tailTrim);

  // Subtle red racing stripe along saddle nose sides
  for (const s of [1, -1]) {
    const sStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.003, 0.006, 0.095),
      mat.anodizedRedMat
    );
    sStripe.position.set(s * 0.036, -0.002, -0.055);
    sStripe.rotation.y = s * -0.26;
    saddleGroup.add(sStripe);
  }

  seatGroup.add(saddleGroup);
  frameGroup.add(seatGroup);

  // ---------------------------------------------------------------------------
  // 13b. Dynamic Downtube, Bottom Bracket & Rear Triangle Mud Splatter System
  // ---------------------------------------------------------------------------
  function createMudSplatterTexture(seed = 45, mode = 'heavy') {
    if (typeof document === 'undefined') return null;
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.clearRect(0, 0, w, h);

    // Deterministic LCG PRNG for reproducible organic splatter
    let rng = seed >>> 0;
    const rand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0;
      return rng / 4294967296;
    };

    // Soft dusty trail patina gradient wash (heavier toward underside / BB end)
    const patinaGrad = ctx.createLinearGradient(0, 0, w, 0);
    if (mode === 'heavy') {
      patinaGrad.addColorStop(0.0, 'rgba(92, 68, 48, 0.14)');
      patinaGrad.addColorStop(0.45, 'rgba(66, 46, 30, 0.42)');
      patinaGrad.addColorStop(1.0, 'rgba(42, 29, 19, 0.72)');
    } else {
      patinaGrad.addColorStop(0.0, 'rgba(84, 62, 42, 0.46)');
      patinaGrad.addColorStop(0.55, 'rgba(72, 53, 36, 0.34)');
      patinaGrad.addColorStop(1.0, 'rgba(96, 74, 52, 0.22)');
    }
    ctx.fillStyle = patinaGrad;
    ctx.fillRect(0, 0, w, h);

    // Elongated directional loam streaks along airflow/tire spray
    const streakCount = mode === 'heavy' ? 140 : 95;
    for (let i = 0; i < streakCount; i++) {
      const x = rand() * w;
      const y = rand() * h;
      const len = 8 + rand() * (mode === 'heavy' ? 38 : 26);
      const thickness = 1.5 + rand() * (mode === 'heavy' ? 5.5 : 3.5);
      const dark = rand() > 0.35;
      const alpha = (mode === 'heavy' ? 0.30 : 0.22) + rand() * 0.45;
      ctx.fillStyle = dark
        ? `rgba(${34 + Math.floor(rand() * 20)}, ${24 + Math.floor(rand() * 14)}, ${16 + Math.floor(rand() * 10)}, ${alpha.toFixed(2)})`
        : `rgba(${98 + Math.floor(rand() * 26)}, ${76 + Math.floor(rand() * 20)}, ${54 + Math.floor(rand() * 16)}, ${(alpha * 0.72).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(x, y, len * 0.5, thickness * 0.5, (rand() - 0.5) * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fine speckled loam droplets & clumped chunks
    const fleckCount = mode === 'heavy' ? 680 : 420;
    for (let i = 0; i < fleckCount; i++) {
      const u = rand();
      const x = mode === 'heavy' ? Math.pow(u, 0.65) * w : u * w;
      const y = rand() * h;
      const r = 0.8 + Math.pow(rand(), 2.2) * (mode === 'heavy' ? 6.5 : 4.2);
      const tone = rand();
      const alpha = 0.35 + rand() * 0.55;
      if (tone < 0.65) {
        ctx.fillStyle = `rgba(${28 + Math.floor(rand() * 22)}, ${19 + Math.floor(rand() * 14)}, ${12 + Math.floor(rand() * 10)}, ${alpha.toFixed(2)})`;
      } else {
        ctx.fillStyle = `rgba(${104 + Math.floor(rand() * 28)}, ${82 + Math.floor(rand() * 22)}, ${56 + Math.floor(rand() * 16)}, ${(alpha * 0.78).toFixed(2)})`;
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace || tex.colorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const downtubeMudTex = createMudSplatterTexture(4501, 'heavy');
  const rearMudTex = createMudSplatterTexture(4509, 'dusty');

  const downtubeMudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: downtubeMudTex,
    roughness: 0.94,
    metalness: 0.04,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide,
  });

  const rearMudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: rearMudTex,
    roughness: 0.96,
    metalness: 0.02,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.FrontSide,
  });

  // Main triangle mud overlay group (downtube underside, belly, BB shell, lower seat tube)
  const mainMudGroup = new THREE.Group();
  mainMudGroup.name = 'MainTriangle_MudSplatter';
  const dtMudGeo = createVariableLoft(downTubeCurve, 36, 20, (t, theta) => {
    const w = 0.0324 + 0.010 * Math.sin(t * Math.PI * 0.85) + 0.006 * t;
    const h = 0.0374 + 0.009 * (1 - Math.abs(t - 0.5) * 1.4) + 0.004 * (1 - t);
    return squircleProfile(w, h, theta, 3.6, 0.86);
  });
  const dtMudMesh = new THREE.Mesh(dtMudGeo, downtubeMudMat);
  mainMudGroup.add(dtMudMesh);

  // Bottom bracket mud wrap shell
  const bbMudGeo = new THREE.CylinderGeometry(
    ANCHORS.bbOuterRadius + 0.0018,
    ANCHORS.bbOuterRadius + 0.0018,
    ANCHORS.bbHalfWidth * 2.02,
    28
  );
  bbMudGeo.rotateZ(Math.PI / 2);
  const bbMudMesh = new THREE.Mesh(bbMudGeo, downtubeMudMat);
  bbMudMesh.position.copy(ANCHORS.bbCenter);
  mainMudGroup.add(bbMudMesh);

  // Lower seat tube mud spray facing the rear wheel
  const stMudCurve = new THREE.CatmullRomCurve3([
    ANCHORS.bbCenter.clone(),
    new THREE.Vector3(0, 0.480, -0.239),
    new THREE.Vector3(0, 0.560, -0.262),
  ]);
  const stMudGeo = createVariableLoft(stMudCurve, 18, 16, (t, theta) => {
    const rx = 0.0238 - 0.0022 * t;
    const ry = 0.0268 - 0.0038 * t;
    return squircleProfile(rx, ry, theta, 2.5, 0.94);
  });
  mainMudGroup.add(new THREE.Mesh(stMudGeo, downtubeMudMat));

  mainMudGroup.visible = false;
  mainTriangleGroup.add(mainMudGroup);

  // Rear triangle mud overlay group (both chainstays & bridges)
  const rearMudGroup = new THREE.Group();
  rearMudGroup.name = 'RearTriangle_MudSplatter';
  for (const s of [1, -1]) {
    const dropOffsetY = s === -1 ? -0.014 : -0.004;
    const csMudCurve = new THREE.CatmullRomCurve3([
      toRearLocal(new THREE.Vector3(s * 0.038, 0.435, -0.235)),
      toRearLocal(new THREE.Vector3(s * 0.060, 0.405 + dropOffsetY, -0.320)),
      toRearLocal(new THREE.Vector3(s * 0.073, 0.382 + dropOffsetY * 0.6, -0.455)),
      toRearLocal(new THREE.Vector3(s * 0.080, 0.372, -0.575)),
      toRearLocal(new THREE.Vector3(s * 0.085, 0.370, -0.640)),
    ]);
    const csMudGeo = createVariableLoft(csMudCurve, 24, 14, (t, theta) => {
      const rx = 0.0132 - 0.0014 * t;
      const ry = 0.0242 - 0.0072 * t + 0.003 * Math.sin(t * Math.PI);
      return squircleProfile(rx, ry, theta, 3.2, 0.9);
    });
    rearMudGroup.add(new THREE.Mesh(csMudGeo, rearMudMat));
  }
  const ssBridgeMudGeo = new THREE.TubeGeometry(ssBridgeCurve, 12, 0.0130, 10, false);
  rearMudGroup.add(new THREE.Mesh(ssBridgeMudGeo, rearMudMat));
  const csBridgeMudGeo = new THREE.TubeGeometry(csBridgeCurve, 12, 0.0150, 10, false);
  rearMudGroup.add(new THREE.Mesh(csBridgeMudGeo, rearMudMat));

  rearMudGroup.visible = false;
  rearTriangle.add(rearMudGroup);

  // Apply cast/receive shadow recursively across the frame assembly
  enableShadow(frameGroup);
  mainMudGroup.traverse((c) => {
    if (c.isMesh) c.castShadow = false;
  });
  rearMudGroup.traverse((c) => {
    if (c.isMesh) c.castShadow = false;
  });

  // Batch static leaf meshes per rigid/articulated sub-group (preserves suspension kinematics & mud toggle)
  mergeStaticMeshesInGroup(mainMudGroup, { recursive: true });
  mergeStaticMeshesInGroup(rearMudGroup, { recursive: true });
  mergeStaticMeshesInGroup(mainTriangleGroup, { exclude: [mainMudGroup], recursive: true });
  mergeStaticMeshesInGroup(rearTriangle, { exclude: [rearMudGroup], recursive: true });
  mergeStaticMeshesInGroup(rockerLink, { recursive: true });
  mergeStaticMeshesInGroup(coilShockGroup, { exclude: [springGroup, shaftMesh], recursive: true });
  mergeStaticMeshesInGroup(seatGroup, { recursive: true });

  // ---------------------------------------------------------------------------
  // 14. Dynamic Dirt & Suspension Articulation API
  // ---------------------------------------------------------------------------
  let currentDirtLevel = 0;

  function setDirtLevel(level = 0) {
    const d = Math.max(0, Math.min(1, Number(level) || 0));
    currentDirtLevel = d;
    const active = d > 0.005;
    mainMudGroup.visible = active;
    rearMudGroup.visible = active;
    if (active) {
      // Heavy dark-loam splatter on downtube/BB; dusty patina on rear triangle
      downtubeMudMat.opacity = Math.pow(d, 0.85) * 0.92;
      downtubeMudMat.roughness = 0.95 - d * 0.19;
      rearMudMat.opacity = Math.pow(d, 0.95) * 0.78;
      rearMudMat.roughness = 0.96 - d * 0.14;
    } else {
      downtubeMudMat.opacity = 0.0;
      rearMudMat.opacity = 0.0;
    }
    return currentDirtLevel;
  }

  const restSpringY = springGroup.position.y;
  const restShaftY = shaftMesh.position.y;
  let currentCompression = 0;

  function update(dt = 0, compression01 = 0) {
    const target = Math.max(0, Math.min(1, Number(compression01) || 0));
    if (dt > 0) {
      const alpha = 1 - Math.exp(-dt * 18);
      currentCompression += (target - currentCompression) * alpha;
    } else {
      currentCompression = target;
    }

    // Subtly articulate rear triangle upward around main pivot (negative X rotation lifts -Z rear axle)
    rearTriangle.rotation.x = -currentCompression * 0.145;

    // Counter-rotate rocker link into main shock stroke
    const rockerAngle = currentCompression * 0.22;
    rockerLink.rotation.x = rockerAngle;

    // Compress helical coil spring & shorten exposed damper shaft
    const springCompressFactor = 1.0 - currentCompression * 0.34;
    springGroup.scale.y = springCompressFactor;
    springGroup.position.y = restSpringY + currentCompression * 0.010;

    // Compute shock upper eyelet strictly from actual rocker-link pivot arc
    // (rockerPivot + rotateX(rockerArmVec, rockerAngle)) — zero allocation
    const cosR = Math.cos(rockerAngle);
    const sinR = Math.sin(rockerAngle);
    _scratchUpper.set(
      ANCHORS.rockerPivot.x + _rockerArmVec.x,
      ANCHORS.rockerPivot.y + _rockerArmVec.y * cosR - _rockerArmVec.z * sinR,
      ANCHORS.rockerPivot.z + _rockerArmVec.y * sinR + _rockerArmVec.z * cosR
    );
    orientBetween(coilShockGroup, ANCHORS.shockLower, _scratchUpper);
    shaftMesh.position.y = restShaftY - currentCompression * 0.016;
  }

  // Initialize neutral sag-free geometry state & clean showroom frame
  update(0, 0);
  setDirtLevel(0);

  function dispose() {
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    frameGroup.traverse((obj) => {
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
    frameGroup,
    rearTriangle,
    rockerLink,
    coilShockGroup,
    setDirtLevel,
    update,
    dispose,
  };
}
