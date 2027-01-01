// BikeWheelsModule.js
// Hyper-detailed 3D Downhill Mountain Bike (DH MTB) Wheels, Tires, Disc Rotors,
// 4-Piston Hydraulic Calipers & 7-Speed DH Cassette.
// Compatible with Three.js r180+ (ES Modules, zero external assets).
// v45 Maximum Detail: Perforated 203mm Brake Rotors, Spoke Nipples,
// Presta Valve Stem & Dynamic Tire Tread/Sidewall Dirt (setDirtLevel 0..1).
//
// Coordinate System (meters, right-handed Y-up):
//   Ground plane: y = 0.000
//   Forward: +Z  (front wheel at +0.640, rear wheel at -0.640)
//   Up: +Y
//   Rider's LEFT = +X  (disc rotor & caliper side)
//   Rider's RIGHT = -X (driveside / cassette side)

const R_WHEEL = 0.370;          // Outer knobby tire radius (29" x 2.5")
const FRONT_AXLE_Z = 0.640;
const REAR_AXLE_Z = -0.640;

const FRONT_HUB_WIDTH = 0.110;  // x: -0.055 to +0.055 (20mm thru-axle)
const REAR_HUB_WIDTH = 0.157;   // x: -0.0785 to +0.0785 (12mm thru-axle)

const FRONT_ROTOR_X = 0.044;
const REAR_ROTOR_X = 0.066;
const ROTOR_RADIUS = 0.1015;    // 203mm diameter
const ROTOR_THICKNESS = 0.0022;

const RIM_OUTER_R = 0.315;
const RIM_INNER_R = 0.290;
const RIM_WIDTH = 0.035;

const TRAIL_LOAM_HEX = 0x5c3d24; // Rich alpine brown earth/loam

/**
 * Generates a procedural radial brushed-steel pad wear track texture for 203mm rotors.
 * Safely returns null in headless Node environments without DOM canvas.
 */
function createRotorBrushedTexture(THREE) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Base stainless steel tone
  ctx.fillStyle = '#c4cbd2';
  ctx.fillRect(0, 0, size, size);

  // Concentric brushed-steel pad wear track rings (normalized r in 0.36..0.50 -> 0.073..0.1015m)
  for (let i = 0; i < 220; i++) {
    const t = i / 219;
    const rPx = size * (0.37 + t * 0.13);
    const wave = Math.sin(i * 1.73) * 0.5 + Math.cos(i * 4.19) * 0.35 + Math.sin(i * 9.31) * 0.15;
    const lum = Math.round(188 + wave * 28);
    // Subtle pad-sweep darkening in the mid-track (t ~ 0.25..0.80)
    const wearDip = (t > 0.22 && t < 0.85) ? Math.sin(((t - 0.22) / 0.63) * Math.PI) * 14 : 0;
    const cR = Math.max(120, Math.min(242, Math.round(lum - wearDip + (t < 0.28 ? 6 : 0))));
    const cG = Math.max(120, Math.min(242, Math.round(lum - wearDip)));
    const cB = Math.max(120, Math.min(245, Math.round(lum - wearDip - (t < 0.28 ? 5 : 0) + 4)));
    ctx.strokeStyle = `rgb(${cR},${cG},${cB})`;
    ctx.lineWidth = 1.2 + (i % 3 === 0 ? 0.6 : 0);
    ctx.beginPath();
    ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Fine radial micro-scratches from pad bedding
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.strokeStyle = '#6d747e';
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    const r0 = size * 0.39;
    const r1 = size * 0.495;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a + 0.06) * r1, cy + Math.sin(a + 0.06) * r1);
    ctx.stroke();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  if ('colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Self-contained helper to merge an array of BufferGeometries into one
 * (zero external imports, disposes temporary non-indexed copies).
 */
function mergeSimpleGeometries(THREE, geometries) {
  let totalVerts = 0;
  const nonIndexed = geometries.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    totalVerts += ng.attributes.position.count;
    return ng;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const ng of nonIndexed) {
    if (!ng.attributes.normal) ng.computeVertexNormals();
    positions.set(ng.attributes.position.array, vOffset * 3);
    normals.set(ng.attributes.normal.array, vOffset * 3);
    if (ng.attributes.uv) {
      uvs.set(ng.attributes.uv.array, vOffset * 2);
    }
    vOffset += ng.attributes.position.count;
    if (ng.dispose) ng.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * Ensures safe fallback PBR materials when caller omits any key.
 * Clones tire, rim & rotor materials locally so setDirtLevel() and disposal
 * never mutate shared upper-frame PBR materials.
 */
function resolveMaterials(THREE, pbr = {}) {
  const ownedMaterials = [];
  const ownedTextures = [];
  const trackOwnedMat = (m) => {
    ownedMaterials.push(m);
    return m;
  };

  const baseCarbon = pbr.carbonMat || new THREE.MeshStandardMaterial({
    color: 0x1a1c20,
    roughness: 0.28,
    metalness: 0.25,
  });
  const baseTireRubber = pbr.tireRubberMat || new THREE.MeshStandardMaterial({
    color: 0x28292c,
    roughness: 0.80,
    metalness: 0.02,
  });
  const baseTireSidewall = pbr.tireSidewallMat || new THREE.MeshStandardMaterial({
    color: 0x3e3934,
    roughness: 0.86,
    metalness: 0.02,
  });
  const baseAnodizedRed = pbr.anodizedRedMat || new THREE.MeshStandardMaterial({
    color: 0xe862a8,
    roughness: 0.28,
    metalness: 0.86,
  });

  // Dedicated wheel-scoped clones for progressive loam/dust buildup
  const rimCarbonMat = trackOwnedMat(baseCarbon.clone ? baseCarbon.clone() : baseCarbon);
  rimCarbonMat.roughness = 0.28;
  if ('envMapIntensity' in rimCarbonMat) rimCarbonMat.envMapIntensity = 0.72;
  const tireRubberMat = trackOwnedMat(baseTireRubber.clone ? baseTireRubber.clone() : baseTireRubber);
  tireRubberMat.color.setHex(0x28292c);
  tireRubberMat.roughness = 0.80;
  const tireSidewallMat = trackOwnedMat(baseTireSidewall.clone ? baseTireSidewall.clone() : baseTireSidewall);
  tireSidewallMat.color.setHex(0x3e3934);
  const rimDecalAccentMat = trackOwnedMat(baseAnodizedRed.clone ? baseAnodizedRed.clone() : baseAnodizedRed);
  rimDecalAccentMat.side = THREE.DoubleSide;

  // Dedicated 203mm brushed stainless rotor track material (metalness: 0.92, roughness: 0.24)
  const rotorBrushedTex = createRotorBrushedTexture(THREE);
  if (rotorBrushedTex) ownedTextures.push(rotorBrushedTex);

  const rotorTrackMat = trackOwnedMat(new THREE.MeshStandardMaterial({
    color: 0xd0d6de,
    metalness: 0.92,
    roughness: 0.24,
    map: rotorBrushedTex || null,
  }));

  // Shared uniform updated in-place by setDirtLevel() for zero-allocation shader dirt
  const dirtUniforms = {
    uDirtLevel: { value: 0.0 },
  };

  // Sunset Fresnel rim-light (v44: warm alpine silhouette pop on rims & DH tires)
  const _rimPatched = new WeakSet();
  function applySunsetRimLight(material, intensity = 0.18, cacheKey = 'dh-sunset-rim-wheel-018', enableDirtShader = false) {
    if (!material || _rimPatched.has(material)) return material;
    _rimPatched.add(material);
    const prevOnBeforeCompile = typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
    const strengthStr = intensity.toFixed(2);
    material.onBeforeCompile = (shader, renderer) => {
      if (prevOnBeforeCompile) prevOnBeforeCompile(shader, renderer);

      if (enableDirtShader) {
        shader.uniforms.uDirtLevel = dirtUniforms.uDirtLevel;
        shader.vertexShader = `varying vec3 vWheelLocalPos;\n` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vWheelLocalPos = (instanceMatrix * vec4(transformed, 1.0)).xyz;
          #else
            vWheelLocalPos = transformed;
          #endif`
        );
        shader.fragmentShader = `uniform float uDirtLevel;\nvarying vec3 vWheelLocalPos;\n` + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          if (uDirtLevel > 0.001) {
            float radialR = length(vWheelLocalPos.yz);
            float absX = abs(vWheelLocalPos.x);
            // Organic mottling across tire tread grooves & lower sidewalls
            float mottle = 0.55 + 0.45 * sin(vWheelLocalPos.y * 42.0 + vWheelLocalPos.z * 37.0) * cos(absX * 95.0);
            // Groove dust sits inside knob valleys (r < 0.365) while outer knob tips stay darker
            float grooveMask = 1.0 - smoothstep(0.348, 0.368, radialR);
            // Lower sidewall loam near the rim bead
            float lowerSidewall = smoothstep(0.348, 0.314, radialR) * smoothstep(0.012, 0.030, absX);
            float dirtMask = clamp((grooveMask * 0.62 + lowerSidewall * 0.78) * (0.65 + 0.35 * mottle) * uDirtLevel, 0.0, 0.85);
            vec3 alpineEarth = vec3(0.36, 0.24, 0.14);
            diffuseColor.rgb = mix(diffuseColor.rgb, alpineEarth, dirtMask);
          }`
        );
      }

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

  applySunsetRimLight(rimCarbonMat, 0.18, 'dh-sunset-rim-wheel-018', false);
  applySunsetRimLight(tireRubberMat, 0.18, 'dh-sunset-rim-wheel-dirt-v45', true);
  applySunsetRimLight(tireSidewallMat, 0.18, 'dh-sunset-rim-wheel-dirt-v45', true);

  return {
    carbonMat: rimCarbonMat,
    tireRubberMat,
    tireSidewallMat,
    rimDecalAccentMat,
    rotorTrackMat,
    dirtUniforms,
    ownedMaterials,
    ownedTextures,
    anodizedBlackMat: pbr.anodizedBlackMat || trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0x353c48,
      roughness: 0.36,
      metalness: 0.84,
    })),
    anodizedRedMat: baseAnodizedRed,
    anodizedGoldMat: pbr.anodizedGoldMat || trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0xc99c4e,
      roughness: 0.25,
      metalness: 0.88,
    })),
    rotorSteelMat: pbr.rotorSteelMat || trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0xc8cdd4,
      roughness: 0.24,
      metalness: 0.92,
    })),
    stainlessMat: pbr.stainlessMat || trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0xaeb6c2,
      roughness: 0.24,
      metalness: 0.92,
    })),
    cassetteTitaniumMat: pbr.cassetteTitaniumMat || trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0x525b6a,
      roughness: 0.34,
      metalness: 0.86,
    })),
    // Secondary small accent materials derived safely
    decalLightMat: trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0xe6e8eb,
      roughness: 0.35,
      metalness: 0.15,
      side: THREE.DoubleSide,
    })),
    padMat: trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0x2b2926,
      roughness: 0.85,
      metalness: 0.15,
    })),
    axleBoreMat: trackOwnedMat(new THREE.MeshStandardMaterial({
      color: 0x050507,
      roughness: 0.95,
      metalness: 0.1,
    })),
  };
}

/**
 * Helper: build a LatheGeometry whose axis of revolution is the +X axis.
 * Input points are Vector2(radius, xCoord).
 */
function buildLatheX(THREE, points, segments = 64, phiStart = 0, phiLength = Math.PI * 2) {
  const geo = new THREE.LatheGeometry(points, segments, phiStart, phiLength);
  // Rotate -90 deg around Z: (x, y, z) -> (y, -x, z), mapping Lathe's Y axis to +X
  geo.rotateZ(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * 1. Carbon DH Rim (35mm wide deep-section) + Race Decals + Presta Valve Stem
 */
function buildRim(THREE, mats) {
  const group = new THREE.Group();
  group.name = 'CarbonRimAssembly';

  const hw = RIM_WIDTH * 0.5; // 0.0175 m
  const innerBedW = 0.0095;
  const hookThick = 0.0030;

  // Closed cross-section profile (r, x) revolved around X
  const profile = [
    new THREE.Vector2(RIM_INNER_R, -innerBedW),
    new THREE.Vector2(RIM_INNER_R + 0.0045, -hw * 0.80),
    new THREE.Vector2(RIM_OUTER_R - 0.010, -hw),
    new THREE.Vector2(RIM_OUTER_R, -hw),
    new THREE.Vector2(RIM_OUTER_R, -hw + hookThick),
    new THREE.Vector2(RIM_OUTER_R - 0.0055, -hw + hookThick + 0.0008),
    new THREE.Vector2(RIM_OUTER_R - 0.0075, -innerBedW * 0.85),
    new THREE.Vector2(RIM_OUTER_R - 0.0085, 0),
    new THREE.Vector2(RIM_OUTER_R - 0.0075, innerBedW * 0.85),
    new THREE.Vector2(RIM_OUTER_R - 0.0055, hw - hookThick - 0.0008),
    new THREE.Vector2(RIM_OUTER_R, hw - hookThick),
    new THREE.Vector2(RIM_OUTER_R, hw),
    new THREE.Vector2(RIM_OUTER_R - 0.010, hw),
    new THREE.Vector2(RIM_INNER_R + 0.0045, hw * 0.80),
    new THREE.Vector2(RIM_INNER_R, innerBedW),
    new THREE.Vector2(RIM_INNER_R, -innerBedW),
  ];

  const rimGeo = buildLatheX(THREE, profile, 96);
  const rimMesh = new THREE.Mesh(rimGeo, mats.carbonMat);
  rimMesh.castShadow = true;
  rimMesh.receiveShadow = true;
  rimMesh.name = 'CarbonRim';
  group.add(rimMesh);

  // 3 bright race decal arc segments around both sides of the deep-section wall
  const decalArc = 0.44; // ~25 degrees each
  const decalRadiusInner = RIM_INNER_R + 0.0065;
  const decalRadiusOuter = RIM_OUTER_R - 0.0065;

  for (let i = 0; i < 3; i++) {
    const startAngle = i * ((Math.PI * 2) / 3) + 0.25;
    for (const side of [-1, 1]) {
      const xInner = side * (hw * 0.84 + 0.0012);
      const xOuter = side * (hw * 0.99 + 0.0012);

      const stripePts = [
        new THREE.Vector2(decalRadiusInner, xInner),
        new THREE.Vector2(decalRadiusInner + 0.0045, xInner + side * 0.0006),
        new THREE.Vector2(decalRadiusOuter - 0.001, xOuter),
        new THREE.Vector2(decalRadiusOuter, xOuter),
      ];
      const stripeGeo = buildLatheX(THREE, stripePts, 14, startAngle, decalArc);
      const stripeMesh = new THREE.Mesh(
        stripeGeo,
        i === 0 ? mats.rimDecalAccentMat : mats.decalLightMat
      );
      group.add(stripeMesh);

      // Secondary slim accent stripe next to primary arc
      const accentPts = [
        new THREE.Vector2(decalRadiusInner + 0.002, xInner + side * 0.0002),
        new THREE.Vector2(decalRadiusInner + 0.006, xInner + side * 0.0008),
      ];
      const accentGeo = buildLatheX(THREE, accentPts, 8, startAngle + decalArc + 0.04, 0.14);
      const accentMesh = new THREE.Mesh(accentGeo, mats.rimDecalAccentMat);
      group.add(accentMesh);
    }
  }

  // Presta Valve Stem + Sealing Collar + Knurled Locknut + Threaded Core Tip
  // Batched into a single merged geometry per wheel (ZERO extra draw calls)
  const valveBaseR = RIM_INNER_R;
  const stemGeo = new THREE.CylinderGeometry(0.0029, 0.0029, 0.030, 14);
  stemGeo.translate(0, valveBaseR - 0.015, 0);

  const collarGeo = new THREE.CylinderGeometry(0.0044, 0.0048, 0.0024, 12);
  collarGeo.translate(0, valveBaseR - 0.0012, 0);

  const nutGeo = new THREE.CylinderGeometry(0.0054, 0.0054, 0.0046, 12);
  nutGeo.translate(0, valveBaseR - 0.0042, 0);

  const coreGeo = new THREE.CylinderGeometry(0.0018, 0.0025, 0.0075, 10);
  coreGeo.translate(0, valveBaseR - 0.0325, 0);

  const tipCapGeo = new THREE.CylinderGeometry(0.0015, 0.0015, 0.0028, 8);
  tipCapGeo.translate(0, valveBaseR - 0.0372, 0);

  const mergedValveGeo = mergeSimpleGeometries(THREE, [stemGeo, collarGeo, nutGeo, coreGeo, tipCapGeo]);
  const valveMesh = new THREE.Mesh(mergedValveGeo, mats.stainlessMat);
  valveMesh.name = 'PrestaValveMerged';
  group.add(valveMesh);

  return group;
}

/**
 * 2. Aggressive 29" x 2.5" DH Knobby Tire (casing + InstancedMesh 3D tread lugs)
 */
function buildTire(THREE, mats) {
  const group = new THREE.Group();
  group.name = 'DHTireAssembly';

  // Tire casing profile: seated at rim bead (r = 0.311, x = ±0.0148),
  // ballooning to 76mm visual width (x = ±0.0380) and crowning at r = 0.3565 m.
  const casingPoints = [
    new THREE.Vector2(0.311, -0.0148),
    new THREE.Vector2(0.319, -0.0245),
    new THREE.Vector2(0.328, -0.0345),
    new THREE.Vector2(0.336, -0.0380),
    new THREE.Vector2(0.344, -0.0362),
    new THREE.Vector2(0.350, -0.0300),
    new THREE.Vector2(0.354, -0.0200),
    new THREE.Vector2(0.356, -0.0094),
    new THREE.Vector2(0.3565, 0.000),
    new THREE.Vector2(0.356, 0.0094),
    new THREE.Vector2(0.354, 0.0200),
    new THREE.Vector2(0.350, 0.0300),
    new THREE.Vector2(0.344, 0.0362),
    new THREE.Vector2(0.336, 0.0380),
    new THREE.Vector2(0.328, 0.0345),
    new THREE.Vector2(0.319, 0.0245),
    new THREE.Vector2(0.311, 0.0148),
  ];

  const casingGeo = buildLatheX(THREE, casingPoints, 96);
  const casingMesh = new THREE.Mesh(casingGeo, mats.tireRubberMat);
  casingMesh.castShadow = true;
  casingMesh.receiveShadow = true;
  casingMesh.name = 'TireCasing';
  group.add(casingMesh);

  // Sidewall race stripe overlay (subtle offset to avoid z-fighting)
  for (const side of [-1, 1]) {
    const swPts = [
      new THREE.Vector2(0.322, side * 0.0282),
      new THREE.Vector2(0.331, side * 0.0366),
      new THREE.Vector2(0.339, side * 0.0383),
      new THREE.Vector2(0.344, side * 0.0366),
    ];
    const swGeo = buildLatheX(THREE, swPts, 72);
    const swMesh = new THREE.Mesh(swGeo, mats.tireSidewallMat);
    group.add(swMesh);
  }

  // --- Sculpted 3D Tread Knobs via InstancedMesh ---
  const dummy = new THREE.Object3D();

  // A) Center alternating ramped braking/rolling blocks (48 pairs = 96 blocks)
  const centerKnobCount = 48;
  const centerGeo = new THREE.BoxGeometry(0.0110, 0.0142, 0.0115);
  // Slight taper + ramp on top for realistic DH braking edge
  const posAttr = centerGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const py = posAttr.getY(i);
    if (py > 0) {
      const px = posAttr.getX(i);
      const pz = posAttr.getZ(i);
      posAttr.setX(i, px * 0.80);
      posAttr.setZ(i, pz * 0.72 + 0.0014);
    }
  }
  centerGeo.computeVertexNormals();

  const centerInst = new THREE.InstancedMesh(centerGeo, mats.tireRubberMat, centerKnobCount * 2);
  centerInst.castShadow = true;
  centerInst.receiveShadow = true;
  centerInst.name = 'CenterTreadKnobs';

  let cIdx = 0;
  const centerBaseR = 0.3629; // half-height 0.0071 -> outer tip = 0.3700 m (R_WHEEL!)
  for (let i = 0; i < centerKnobCount; i++) {
    const angle = (i / centerKnobCount) * Math.PI * 2;
    const isWidePair = (i % 2 === 0);
    const xOff = isWidePair ? 0.0092 : 0.0056;
    const tiltX = isWidePair ? 0.14 : 0.08;

    for (const side of [-1, 1]) {
      const r = isWidePair ? 0.3622 : centerBaseR;
      dummy.position.set(
        side * xOff,
        Math.cos(angle) * r,
        Math.sin(angle) * r
      );
      dummy.rotation.set(angle, 0, -side * tiltX);
      dummy.scale.set(isWidePair ? 0.92 : 1.08, 1.0, isWidePair ? 1.15 : 0.95);
      dummy.updateMatrix();
      centerInst.setMatrixAt(cIdx++, dummy.matrix);
    }
  }
  centerInst.instanceMatrix.needsUpdate = true;
  group.add(centerInst);

  // B) Aggressive L-shaped alternating side cornering lugs (48 per side = 96 lugs)
  const sideKnobCount = 48;
  const lShape = new THREE.Shape();
  lShape.moveTo(-0.006, -0.007);
  lShape.lineTo(0.006, -0.007);
  lShape.lineTo(0.006, -0.001);
  lShape.lineTo(0.0005, -0.001);
  lShape.lineTo(0.0005, 0.0075);
  lShape.lineTo(-0.006, 0.0075);
  lShape.closePath();

  const sideLugGeo = new THREE.ExtrudeGeometry(lShape, {
    depth: 0.0135,
    bevelEnabled: true,
    bevelThickness: 0.0014,
    bevelSize: 0.0010,
    bevelSegments: 2,
  });
  // Center extrusion so origin sits mid-height, pointing along +Y
  sideLugGeo.rotateX(-Math.PI / 2);
  sideLugGeo.translate(0, -0.0065, 0);
  sideLugGeo.computeVertexNormals();

  const sideInst = new THREE.InstancedMesh(sideLugGeo, mats.tireRubberMat, sideKnobCount * 2);
  sideInst.castShadow = true;
  sideInst.receiveShadow = true;
  sideInst.name = 'SideCorneringLugs';

  let sIdx = 0;
  for (let i = 0; i < sideKnobCount; i++) {
    const angle = ((i + 0.5) / sideKnobCount) * Math.PI * 2;
    const alt = (i % 2 === 0);
    const xShoulder = alt ? 0.0295 : 0.0315;
    const rShoulder = alt ? 0.3518 : 0.3498;
    const bankAngle = alt ? 0.62 : 0.72;

    for (const side of [-1, 1]) {
      dummy.position.set(
        side * xShoulder,
        Math.cos(angle) * rShoulder,
        Math.sin(angle) * rShoulder
      );
      dummy.rotation.set(angle, side * (alt ? 0.20 : -0.15), -side * bankAngle);
      dummy.scale.set(side, 1.0, 1.0); // Mirror L-shape cleanly for left vs right side
      dummy.updateMatrix();
      sideInst.setMatrixAt(sIdx++, dummy.matrix);
    }
  }
  sideInst.instanceMatrix.needsUpdate = true;
  group.add(sideInst);

  return group;
}

/**
 * 3. CNC Machined DH Hub (Front 110x20mm / Rear 157x12mm)
 */
function buildHub(THREE, mats, options) {
  const {
    hubWidth,
    axleRadius,
    flangeLeftX,
    flangeRightX,
    flangeRadius,
    rotorMountX,
    isRear,
  } = options;

  const group = new THREE.Group();
  group.name = isRear ? 'RearHub' : 'FrontHub';

  const hw = hubWidth * 0.5;
  const endCapR = axleRadius + 0.0065;
  const barrelR = isRear ? 0.0175 : 0.0185;
  const flangeLipR = flangeRadius + 0.0038;

  // Stepped CNC hub shell profile (r, x)
  const pts = [
    new THREE.Vector2(axleRadius, -hw),
    new THREE.Vector2(endCapR, -hw),
    new THREE.Vector2(endCapR, -hw + 0.0065),
    new THREE.Vector2(barrelR, -hw + 0.0085),
    new THREE.Vector2(barrelR, flangeRightX - 0.0045),
    new THREE.Vector2(flangeLipR, flangeRightX - 0.0028),
    new THREE.Vector2(flangeLipR, flangeRightX + 0.0028),
    new THREE.Vector2(barrelR + 0.001, flangeRightX + 0.0055),
    new THREE.Vector2(barrelR - 0.0015, (flangeLeftX + flangeRightX) * 0.5),
    new THREE.Vector2(barrelR + 0.001, flangeLeftX - 0.0055),
    new THREE.Vector2(flangeLipR, flangeLeftX - 0.0028),
    new THREE.Vector2(flangeLipR, flangeLeftX + 0.0028),
    new THREE.Vector2(barrelR + 0.002, flangeLeftX + 0.0052),
    // Disc rotor mount boss on +X side
    new THREE.Vector2(0.0255, rotorMountX - 0.0045),
    new THREE.Vector2(0.0255, rotorMountX - 0.0005),
    new THREE.Vector2(endCapR + 0.001, rotorMountX + 0.0015),
    new THREE.Vector2(endCapR, hw - 0.0065),
    new THREE.Vector2(endCapR, hw),
    new THREE.Vector2(axleRadius, hw),
  ];

  const shellGeo = buildLatheX(THREE, pts, 48);
  const shellMesh = new THREE.Mesh(shellGeo, mats.anodizedBlackMat);
  shellMesh.castShadow = true;
  shellMesh.receiveShadow = true;
  group.add(shellMesh);

  // Dark thru-axle inner sleeve / bore
  const boreGeo = new THREE.CylinderGeometry(axleRadius, axleRadius, hubWidth + 0.001, 24);
  boreGeo.rotateZ(Math.PI / 2);
  const boreMesh = new THREE.Mesh(boreGeo, mats.axleBoreMat);
  group.add(boreMesh);

  // Anodized red CNC accent collars & end-cap rings
  const collarPositions = [
    { x: flangeLeftX + 0.0045, r: barrelR + 0.0022, w: 0.0040 },
    { x: flangeRightX - 0.0045, r: barrelR + 0.0012, w: 0.0040 },
    { x: hw - 0.0052, r: endCapR + 0.0005, w: 0.0032 },
    { x: -hw + 0.0052, r: endCapR + 0.0005, w: 0.0032 },
  ];
  for (const col of collarPositions) {
    const cGeo = new THREE.CylinderGeometry(col.r, col.r, col.w, 32);
    cGeo.rotateZ(Math.PI / 2);
    const cMesh = new THREE.Mesh(cGeo, mats.anodizedRedMat);
    cMesh.position.x = col.x;
    group.add(cMesh);
  }

  // Weight-relief rings on hub center barrel
  const ribCount = 3;
  const midX = (flangeLeftX + flangeRightX) * 0.5;
  for (let i = 0; i < ribCount; i++) {
    const rx = midX + (i - 1) * 0.0075;
    const ribGeo = new THREE.TorusGeometry(barrelR + 0.0005, 0.0010, 8, 32);
    ribGeo.rotateY(Math.PI / 2);
    const ribMesh = new THREE.Mesh(ribGeo, mats.anodizedGoldMat);
    ribMesh.position.x = rx;
    group.add(ribMesh);
  }

  // Freehub body cylinder under rear cassette (-X side)
  if (isRear) {
    const fhGeo = new THREE.CylinderGeometry(0.0195, 0.0195, 0.033, 24);
    fhGeo.rotateZ(Math.PI / 2);
    const fhMesh = new THREE.Mesh(fhGeo, mats.anodizedBlackMat);
    fhMesh.position.x = -0.055;
    group.add(fhMesh);
  }

  return group;
}

/**
 * 4. 32-Spoke 3-Cross Tangent-Laced Spokes + Anodized Red Nipples
 */
function buildSpokes(THREE, mats, flangeLeftX, flangeRightX, flangeRadius) {
  const group = new THREE.Group();
  group.name = 'Spokes3Cross';

  const spokesPerFlange = 16;
  const totalSpokes = spokesPerFlange * 2;
  const rimSeatR = RIM_INNER_R + 0.0015;
  const crossAngleOffset = (3 * Math.PI * 2) / spokesPerFlange * 0.90; // ~60.75° true 3-cross tangent angle

  // Unit cylinder along Y (length 1) for instanced spokes
  const spokeGeo = new THREE.CylinderGeometry(0.00105, 0.00105, 1.0, 6);
  const spokeInst = new THREE.InstancedMesh(spokeGeo, mats.stainlessMat, totalSpokes);
  spokeInst.castShadow = false;
  spokeInst.receiveShadow = false;

  // Batched brass/anodized spoke nipples + rim-bed eyelet washers (1 merged draw call per wheel)
  const nippleParts = [];

  // Small stainless spoke head caps at hub flange
  const headGeo = new THREE.SphereGeometry(0.0018, 6, 6);
  const headInst = new THREE.InstancedMesh(headGeo, mats.stainlessMat, totalSpokes);

  const dummy = new THREE.Object3D();
  const upVec = new THREE.Vector3(0, 1, 0);
  const pStart = new THREE.Vector3();
  const pEnd = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const nipplePos = new THREE.Vector3();
  const nippleMat4 = new THREE.Matrix4();
  const scaleOne = new THREE.Vector3(1, 1, 1);

  let idx = 0;

  const flanges = [
    { x: flangeLeftX, phase: 0, rimOffsetX: 0.0032 },
    { x: flangeRightX, phase: Math.PI / totalSpokes * 2, rimOffsetX: -0.0032 },
  ];

  for (const flange of flanges) {
    for (let i = 0; i < spokesPerFlange; i++) {
      const isLeading = (i % 2 === 0);
      const headInOut = isLeading ? 0.0018 : -0.0018;

      const rimAngle = (i / spokesPerFlange) * Math.PI * 2 + flange.phase;
      const hubAngle = rimAngle + (isLeading ? crossAngleOffset : -crossAngleOffset);

      pStart.set(
        flange.x + headInOut,
        Math.cos(hubAngle) * flangeRadius,
        Math.sin(hubAngle) * flangeRadius
      );
      pEnd.set(
        flange.rimOffsetX * (isLeading ? 1.0 : 0.7),
        Math.cos(rimAngle) * rimSeatR,
        Math.sin(rimAngle) * rimSeatR
      );

      dir.subVectors(pEnd, pStart);
      const len = dir.length();
      dir.normalize();
      quat.setFromUnitVectors(upVec, dir);

      // Spoke shaft
      mid.addVectors(pStart, pEnd).multiplyScalar(0.5);
      dummy.position.copy(mid);
      dummy.quaternion.copy(quat);
      dummy.scale.set(1, len, 1);
      dummy.updateMatrix();
      spokeInst.setMatrixAt(idx, dummy.matrix);

      // Brass/anodized hex spoke nipple seated against inner rim bed
      nipplePos.copy(pEnd).addScaledVector(dir, -0.0062);
      nippleMat4.compose(nipplePos, quat, scaleOne);
      const nBody = new THREE.CylinderGeometry(0.00175, 0.00225, 0.0118, 6);
      nBody.applyMatrix4(nippleMat4);
      nippleParts.push(nBody);

      // Rim-bed eyelet/washer collar directly under the rim bed seat
      nipplePos.copy(pEnd).addScaledVector(dir, -0.0015);
      nippleMat4.compose(nipplePos, quat, scaleOne);
      const nWasher = new THREE.CylinderGeometry(0.0031, 0.0028, 0.0016, 8);
      nWasher.applyMatrix4(nippleMat4);
      nippleParts.push(nWasher);

      // Flange spoke head
      dummy.position.copy(pStart);
      dummy.quaternion.identity();
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      headInst.setMatrixAt(idx, dummy.matrix);

      idx++;
    }
  }

  spokeInst.instanceMatrix.needsUpdate = true;
  headInst.instanceMatrix.needsUpdate = true;

  const mergedNipplesGeo = mergeSimpleGeometries(THREE, nippleParts);
  const nipplesMesh = new THREE.Mesh(mergedNipplesGeo, mats.anodizedGoldMat);
  nipplesMesh.name = 'SpokeNipplesBrassMerged';

  group.add(spokeInst);
  group.add(nipplesMesh);
  group.add(headInst);

  return group;
}

/**
 * 5. 203mm Floating Disc Brake Rotor (outer steel wave track + vented slots +
 *    6-arm CNC spider carrier + 6 floating rivets + 6 mounting bolts)
 */
function buildDiscRotor(THREE, mats, rotorX) {
  const group = new THREE.Group();
  group.name = 'FloatingDiscRotor203mm';
  group.position.x = rotorX;

  // --- A) Outer stainless braking track with subtle wave edge & cooling cutouts ---
  const trackShape = new THREE.Shape();
  const outerSegments = 144;
  const lobes = 12;
  const rInnerTrack = 0.0805;

  for (let i = 0; i <= outerSegments; i++) {
    const t = (i / outerSegments) * Math.PI * 2;
    const wave = Math.sin(t * lobes) * 0.0018;
    const r = ROTOR_RADIUS - 0.0018 + wave;
    const px = Math.cos(t) * r;
    const py = Math.sin(t) * r;
    if (i === 0) trackShape.moveTo(px, py);
    else trackShape.lineTo(px, py);
  }
  trackShape.closePath();

  // Inner cutout hole
  const innerHole = new THREE.Path();
  for (let i = 0; i <= 72; i++) {
    const t = (i / 72) * Math.PI * 2;
    const r = rInnerTrack + Math.cos(t * 6) * 0.0022;
    const px = Math.cos(t) * r;
    const py = Math.sin(t) * r;
    if (i === 0) innerHole.moveTo(px, py);
    else innerHole.lineTo(px, py);
  }
  innerHole.closePath();
  trackShape.holes.push(innerHole);

  // Diagonal cooling slots + staggered drilled vent perforations around braking track
  const slotCount = 24;
  for (let i = 0; i < slotCount; i++) {
    const a = (i / slotCount) * Math.PI * 2;
    const hole = new THREE.Path();
    const r1 = 0.0852;
    const r2 = 0.0958;
    const da = 0.075;
    const w = 0.0016;
    const nx = -Math.sin(a + da * 0.5) * w;
    const ny = Math.cos(a + da * 0.5) * w;

    hole.moveTo(Math.cos(a) * r1 - nx, Math.sin(a) * r1 - ny);
    hole.lineTo(Math.cos(a + da) * r2 - nx, Math.sin(a + da) * r2 - ny);
    hole.lineTo(Math.cos(a + da) * r2 + nx, Math.sin(a + da) * r2 + ny);
    hole.lineTo(Math.cos(a) * r1 + nx, Math.sin(a) * r1 + ny);
    hole.closePath();
    trackShape.holes.push(hole);

    // Crisp drilled circular vent hole staggered between diagonal slots
    const ventAngle = a + (Math.PI / slotCount) * 1.05;
    const ventR = (i % 2 === 0) ? 0.0938 : 0.0872;
    const ventHole = new THREE.Path();
    ventHole.absarc(
      Math.cos(ventAngle) * ventR,
      Math.sin(ventAngle) * ventR,
      0.0021,
      0,
      Math.PI * 2,
      true
    );
    trackShape.holes.push(ventHole);
  }

  const trackGeo = new THREE.ExtrudeGeometry(trackShape, {
    depth: ROTOR_THICKNESS,
    bevelEnabled: false,
  });

  // Normalize planar UVs on the rotor face so the radial brushed-steel texture centers cleanly
  const posAttr = trackGeo.attributes.position;
  const uvAttr = trackGeo.attributes.uv;
  if (posAttr && uvAttr) {
    const invDiam = 1.0 / (ROTOR_RADIUS * 2.0);
    for (let i = 0; i < posAttr.count; i++) {
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      uvAttr.setXY(i, px * invDiam + 0.5, py * invDiam + 0.5);
    }
    uvAttr.needsUpdate = true;
  }

  trackGeo.translate(0, 0, -ROTOR_THICKNESS * 0.5);
  trackGeo.rotateY(Math.PI / 2);
  trackGeo.computeVertexNormals();

  const trackMesh = new THREE.Mesh(trackGeo, mats.rotorTrackMat || mats.rotorSteelMat);
  trackMesh.castShadow = true;
  trackMesh.receiveShadow = true;
  trackMesh.name = 'RotorBrakingTrack203mm';
  group.add(trackMesh);

  // --- B) Inner 6-arm CNC dark-anodized floating spider carrier ---
  const spiderShape = new THREE.Shape();
  const armCount = 6;
  const rHubOuter = 0.032;
  const rSpiderOuter = 0.0815;
  const spiderSegs = 96;

  for (let i = 0; i <= spiderSegs; i++) {
    const t = (i / spiderSegs) * Math.PI * 2;
    const lobe = Math.pow(0.5 + 0.5 * Math.cos(t * armCount), 3.0);
    const r = rHubOuter + lobe * (rSpiderOuter - rHubOuter);
    const px = Math.cos(t) * r;
    const py = Math.sin(t) * r;
    if (i === 0) spiderShape.moveTo(px, py);
    else spiderShape.lineTo(px, py);
  }
  spiderShape.closePath();

  // Center bore for hub axle
  const centerHole = new THREE.Path();
  centerHole.absarc(0, 0, 0.017, 0, Math.PI * 2, true);
  spiderShape.holes.push(centerHole);

  // Triangular weight-relief cutouts inside spider arms
  for (let i = 0; i < armCount; i++) {
    const a = (i / armCount) * Math.PI * 2;
    const cutout = new THREE.Path();
    const rIn = 0.039;
    const rOut = 0.064;
    const spread = 0.09;
    cutout.moveTo(Math.cos(a - spread) * rIn, Math.sin(a - spread) * rIn);
    cutout.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    cutout.lineTo(Math.cos(a + spread) * rIn, Math.sin(a + spread) * rIn);
    cutout.closePath();
    spiderShape.holes.push(cutout);
  }

  const spiderDepth = 0.0038;
  const spiderGeo = new THREE.ExtrudeGeometry(spiderShape, {
    depth: spiderDepth,
    bevelEnabled: true,
    bevelThickness: 0.0004,
    bevelSize: 0.0004,
    bevelSegments: 1,
  });
  spiderGeo.translate(0, 0, -spiderDepth * 0.5);
  spiderGeo.rotateY(Math.PI / 2);
  spiderGeo.computeVertexNormals();

  const spiderMesh = new THREE.Mesh(spiderGeo, mats.anodizedBlackMat);
  spiderMesh.castShadow = true;
  spiderMesh.receiveShadow = true;
  spiderMesh.name = 'RotorCarrierSpider';
  group.add(spiderMesh);

  // --- C) 6 floating stainless bobbin rivets + D) 6 stainless mounting bolts (44mm BCD) ---
  // Merged into a single stainless hardware mesh per rotor for crisp detail & low draw calls
  const hardwareParts = [];
  const rivetR = 0.079;
  for (let i = 0; i < armCount; i++) {
    const a = (i / armCount) * Math.PI * 2;
    const ry = Math.sin(a) * rivetR;
    const rz = -Math.cos(a) * rivetR;

    const rPin = new THREE.CylinderGeometry(0.0044, 0.0044, 0.0052, 16);
    rPin.rotateZ(Math.PI / 2);
    rPin.translate(0, ry, rz);
    hardwareParts.push(rPin);

    const rInner = new THREE.CylinderGeometry(0.0024, 0.0024, 0.0058, 10);
    rInner.rotateZ(Math.PI / 2);
    rInner.translate(0, ry, rz);
    hardwareParts.push(rInner);
  }

  const bcdR = 0.022;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const by = Math.sin(a) * bcdR;
    const bz = -Math.cos(a) * bcdR;

    const bHead = new THREE.CylinderGeometry(0.0033, 0.0033, 0.0038, 12);
    bHead.rotateZ(Math.PI / 2);
    bHead.translate(0.0032, by, bz);
    hardwareParts.push(bHead);

    const bWasher = new THREE.CylinderGeometry(0.0043, 0.0043, 0.0012, 12);
    bWasher.rotateZ(Math.PI / 2);
    bWasher.translate(0.0022, by, bz);
    hardwareParts.push(bWasher);
  }

  const mergedHardwareGeo = mergeSimpleGeometries(THREE, hardwareParts);
  const hardwareMesh = new THREE.Mesh(mergedHardwareGeo, mats.stainlessMat);
  hardwareMesh.name = 'RotorHardwareMerged';
  group.add(hardwareMesh);

  return group;
}

/**
 * 6. 4-Piston Hydraulic Brake Caliper (stationary, does NOT spin with wheel)
 * Built in local space centered on the rotor track arc at (0, 0, 0):
 *   Local +X = outward (rider's left), Local Y = radial outward, Local Z = tangent along rotor
 */
function buildBrakeCaliper(THREE, mats, name) {
  const group = new THREE.Group();
  group.name = name;

  const slotHalf = 0.0018; // leaves clean clearance around 2.2mm rotor (half = 1.1mm)

  // Outer (+X) and Inner (-X) sculpted split-body CNC caliper halves
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-0.036, -0.015);
  bodyShape.lineTo(0.036, -0.015);
  bodyShape.quadraticCurveTo(0.042, -0.008, 0.040, 0.006);
  bodyShape.lineTo(0.026, 0.018);
  bodyShape.lineTo(-0.026, 0.018);
  bodyShape.lineTo(-0.040, 0.006);
  bodyShape.quadraticCurveTo(-0.042, -0.008, -0.036, -0.015);
  bodyShape.closePath();

  const halfGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 0.0115,
    bevelEnabled: true,
    bevelThickness: 0.0016,
    bevelSize: 0.0014,
    bevelSegments: 2,
  });
  halfGeo.rotateY(Math.PI / 2);
  halfGeo.computeVertexNormals();

  // Outer half (+X side)
  const outerHalf = new THREE.Mesh(halfGeo, mats.anodizedBlackMat);
  outerHalf.position.x = slotHalf + 0.0005;
  outerHalf.castShadow = true;
  outerHalf.receiveShadow = true;
  group.add(outerHalf);

  // Inner half (-X side)
  const innerHalf = new THREE.Mesh(halfGeo, mats.anodizedBlackMat);
  innerHalf.position.x = -slotHalf - 0.0120;
  innerHalf.castShadow = true;
  innerHalf.receiveShadow = true;
  group.add(innerHalf);

  // Top bridge connecting both halves over outer rotor edge (r > ROTOR_RADIUS)
  const bridgeGeo = new THREE.BoxGeometry(0.029, 0.010, 0.056);
  const bridge = new THREE.Mesh(bridgeGeo, mats.anodizedBlackMat);
  bridge.position.set(0, 0.0155, 0);
  bridge.castShadow = true;
  group.add(bridge);

  // 4 Anodized Red Piston Bore Caps (2 on outer face, 2 on inner face)
  const pistonCapGeo = new THREE.CylinderGeometry(0.0082, 0.0088, 0.0028, 20);
  pistonCapGeo.rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    for (const zOff of [-0.016, 0.016]) {
      const pCap = new THREE.Mesh(pistonCapGeo, mats.anodizedRedMat);
      pCap.position.set(side * 0.0148, -0.001, zOff);
      group.add(pCap);
    }
  }

  // Brake pad backing plates + 5 aluminum cooling fins rising from top slot
  const padGeo = new THREE.BoxGeometry(0.0012, 0.018, 0.042);
  for (const side of [-1, 1]) {
    const pad = new THREE.Mesh(padGeo, mats.padMat);
    pad.position.set(side * 0.0024, 0.001, 0);
    group.add(pad);
  }
  const finGeo = new THREE.BoxGeometry(0.0011, 0.013, 0.0065);
  for (let i = 0; i < 5; i++) {
    const zf = (i - 2) * 0.0082;
    const fin = new THREE.Mesh(finGeo, mats.anodizedBlackMat);
    fin.position.set(0.0024, 0.0235, zf);
    fin.castShadow = true;
    group.add(fin);
  }

  // Pad retention pin
  const pinGeo = new THREE.CylinderGeometry(0.0018, 0.0018, 0.032, 10);
  pinGeo.rotateZ(Math.PI / 2);
  const pin = new THREE.Mesh(pinGeo, mats.stainlessMat);
  pin.position.set(0, 0.016, 0.018);
  group.add(pin);

  // Bleed nipple (gold/brass + dark cap)
  const bleedGeo = new THREE.CylinderGeometry(0.0028, 0.0034, 0.009, 10);
  const bleed = new THREE.Mesh(bleedGeo, mats.anodizedGoldMat);
  bleed.position.set(0.009, 0.022, -0.022);
  bleed.rotation.x = -0.35;
  group.add(bleed);

  // Banjo fitting & hydraulic hose stub
  const banjoGeo = new THREE.CylinderGeometry(0.0056, 0.0056, 0.008, 16);
  banjoGeo.rotateZ(Math.PI / 2);
  const banjo = new THREE.Mesh(banjoGeo, mats.anodizedRedMat);
  banjo.position.set(0.012, 0.013, 0.028);
  group.add(banjo);

  const hoseGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 0.022, 10);
  const hose = new THREE.Mesh(hoseGeo, mats.anodizedBlackMat);
  hose.position.set(0.012, 0.023, 0.033);
  hose.rotation.x = 0.45;
  group.add(hose);

  // 2 Post-mount M6 mounting bolts with washers
  const boltGeo = new THREE.CylinderGeometry(0.0044, 0.0044, 0.018, 12);
  for (const zBolt of [-0.037, 0.037]) {
    const bolt = new THREE.Mesh(boltGeo, mats.stainlessMat);
    bolt.position.set(-0.006, 0.008, zBolt);
    bolt.rotation.x = Math.PI / 2;
    group.add(bolt);
  }

  return group;
}

/**
 * 7. Rear 7-Speed DH Cassette (on rearWheel -X driveside, x = -0.042 to -0.068)
 */
function buildCassette(THREE, mats) {
  const group = new THREE.Group();
  group.name = 'Rear7SpeedCassette';

  const cogs = [
    { x: -0.0420, outerR: 0.0540, teeth: 25, holes: 6 },
    { x: -0.0463, outerR: 0.0480, teeth: 22, holes: 6 },
    { x: -0.0507, outerR: 0.0420, teeth: 19, holes: 5 },
    { x: -0.0550, outerR: 0.0370, teeth: 17, holes: 5 },
    { x: -0.0593, outerR: 0.0320, teeth: 15, holes: 0 },
    { x: -0.0637, outerR: 0.0275, teeth: 13, holes: 0 },
    { x: -0.0680, outerR: 0.0230, teeth: 11, holes: 0 },
  ];

  const cogThick = 0.0020;

  for (let c = 0; c < cogs.length; c++) {
    const { x, outerR, teeth, holes } = cogs[c];
    const rootR = outerR - 0.0048;
    const shape = new THREE.Shape();

    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a0 = i * step;
      const a1 = a0 + step * 0.18;
      const a2 = a0 + step * 0.34;
      const a3 = a0 + step * 0.56;
      const a4 = a0 + step * 0.72;

      const p0x = Math.cos(a0) * rootR;
      const p0y = Math.sin(a0) * rootR;
      if (i === 0) shape.moveTo(p0x, p0y);
      else shape.lineTo(p0x, p0y);

      shape.lineTo(Math.cos(a1) * rootR, Math.sin(a1) * rootR);
      shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
      shape.lineTo(Math.cos(a4) * rootR, Math.sin(a4) * rootR);
    }
    shape.closePath();

    // Inner freehub spline bore
    const bore = new THREE.Path();
    bore.absarc(0, 0, 0.0175, 0, Math.PI * 2, true);
    shape.holes.push(bore);

    // Weight-relief lightening cutouts on larger cogs
    if (holes > 0) {
      const rMid = (0.022 + rootR) * 0.52;
      const rHole = Math.max(0.0032, (rootR - 0.024) * 0.30);
      for (let h = 0; h < holes; h++) {
        const ha = (h / holes) * Math.PI * 2;
        const win = new THREE.Path();
        win.absarc(Math.cos(ha) * rMid, Math.sin(ha) * rMid, rHole, 0, Math.PI * 2, true);
        shape.holes.push(win);
      }
    }

    const cogGeo = new THREE.ExtrudeGeometry(shape, {
      depth: cogThick,
      bevelEnabled: true,
      bevelThickness: 0.00025,
      bevelSize: 0.0002,
      bevelSegments: 1,
    });
    cogGeo.translate(0, 0, -cogThick * 0.5);
    cogGeo.rotateY(Math.PI / 2);
    cogGeo.computeVertexNormals();

    const cogMesh = new THREE.Mesh(cogGeo, mats.cassetteTitaniumMat);
    cogMesh.position.x = x;
    cogMesh.castShadow = true;
    cogMesh.receiveShadow = true;
    group.add(cogMesh);

    // Spacer ring between adjacent cogs
    if (c < cogs.length - 1) {
      const nextX = cogs[c + 1].x;
      const spacerW = Math.abs(nextX - x) - cogThick;
      if (spacerW > 0.0005) {
        const spGeo = new THREE.CylinderGeometry(0.0210, 0.0210, spacerW, 24);
        spGeo.rotateZ(Math.PI / 2);
        const spMesh = new THREE.Mesh(spGeo, mats.anodizedBlackMat);
        spMesh.position.x = (x + nextX) * 0.5;
        group.add(spMesh);
      }
    }
  }

  // Anodized Red Serrated Lockring clamping the cassette
  const lockShape = new THREE.Shape();
  const lSegs = 24;
  for (let i = 0; i <= lSegs; i++) {
    const t = (i / lSegs) * Math.PI * 2;
    const r = 0.0192 + (i % 2 === 0 ? 0.0007 : -0.0005);
    const px = Math.cos(t) * r;
    const py = Math.sin(t) * r;
    if (i === 0) lockShape.moveTo(px, py);
    else lockShape.lineTo(px, py);
  }
  lockShape.closePath();

  const lHole = new THREE.Path();
  lHole.absarc(0, 0, 0.0125, 0, Math.PI * 2, true);
  lockShape.holes.push(lHole);

  const lockGeo = new THREE.ExtrudeGeometry(lockShape, {
    depth: 0.0032,
    bevelEnabled: true,
    bevelThickness: 0.0004,
    bevelSize: 0.0003,
    bevelSegments: 1,
  });
  lockGeo.translate(0, 0, -0.0016);
  lockGeo.rotateY(Math.PI / 2);
  lockGeo.computeVertexNormals();

  const lockMesh = new THREE.Mesh(lockGeo, mats.anodizedRedMat);
  lockMesh.position.x = -0.0706;
  group.add(lockMesh);

  return group;
}

/**
 * Main exported builder: returns front/rear wheels, front/rear calipers, update(),
 * setDirtLevel(0..1), and resetDirt().
 */
export function buildWheelsAndBrakes(THREE, pbr) {
  const mats = resolveMaterials(THREE, pbr);

  // Snapshot base colors & roughness once (zero per-frame allocations in setDirtLevel)
  const loamColor = new THREE.Color(TRAIL_LOAM_HEX);
  const rimLoamTint = new THREE.Color(0x6e5644);
  const dirtState = {
    level: 0,
    tireRubberBase: mats.tireRubberMat.color.clone(),
    tireRubberRough: mats.tireRubberMat.roughness ?? 0.90,
    tireSidewallBase: mats.tireSidewallMat.color.clone(),
    tireSidewallRough: mats.tireSidewallMat.roughness ?? 0.86,
    rimCarbonBase: mats.carbonMat.color.clone(),
    rimCarbonRough: mats.carbonMat.roughness ?? 0.32,
    decalLightBase: mats.decalLightMat.color.clone(),
    decalLightRough: mats.decalLightMat.roughness ?? 0.35,
    rimAccentBase: mats.rimDecalAccentMat.color.clone(),
    rimAccentRough: mats.rimDecalAccentMat.roughness ?? 0.28,
  };

  /**
   * Progressively coats tire rubber, knobby tread grooves, lower sidewalls,
   * and rim edges with rich alpine brown earth (#5c3d24) while keeping
   * Cyber-Rose rim decals visible. Zero per-frame allocations.
   */
  function setDirtLevel(level) {
    const t = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    dirtState.level = t;

    // Drive shader-level groove & lower sidewall dirt mask (zero allocation)
    mats.dirtUniforms.uDirtLevel.value = t;

    // Tires: keep dark raised tread knobs legible (0.50) while sidewalls collect heavier loam (0.78); roughness climbs toward 0.95
    mats.tireRubberMat.color.copy(dirtState.tireRubberBase).lerp(loamColor, t * 0.50);
    mats.tireRubberMat.roughness = dirtState.tireRubberRough + (0.95 - dirtState.tireRubberRough) * t;

    mats.tireSidewallMat.color.copy(dirtState.tireSidewallBase).lerp(loamColor, t * 0.78);
    mats.tireSidewallMat.roughness = dirtState.tireSidewallRough + (0.95 - dirtState.tireSidewallRough) * t;

    // Carbon rim lips/edges: visible alpine loam dusting without burying the dark carbon read
    mats.carbonMat.color.copy(dirtState.rimCarbonBase).lerp(rimLoamTint, t * 0.50);
    mats.carbonMat.roughness = dirtState.rimCarbonRough + (0.80 - dirtState.rimCarbonRough) * t;

    // Rim decals: light dusting so light & Cyber-Rose graphics remain legible
    mats.decalLightMat.color.copy(dirtState.decalLightBase).lerp(loamColor, t * 0.32);
    mats.decalLightMat.roughness = dirtState.decalLightRough + (0.74 - dirtState.decalLightRough) * t;

    mats.rimDecalAccentMat.color.copy(dirtState.rimAccentBase).lerp(loamColor, t * 0.24);
    mats.rimDecalAccentMat.roughness = dirtState.rimAccentRough + (0.64 - dirtState.rimAccentRough) * t;
  }

  function resetDirt() {
    setDirtLevel(0);
  }

  // --- Shared Rim & Tire builders called once per wheel for independent transforms ---
  function createWheelBase(name) {
    const wheel = new THREE.Group();
    wheel.name = name;
    wheel.add(buildRim(THREE, mats));
    wheel.add(buildTire(THREE, mats));
    return wheel;
  }

  // --- FRONT WHEEL (110mm x 20mm hub, rotor at x = +0.044) ---
  const frontWheel = createWheelBase('FrontWheel');
  frontWheel.position.set(0, R_WHEEL, FRONT_AXLE_Z);

  const frontFlangeLeftX = 0.021;
  const frontFlangeRightX = -0.033;
  const frontFlangeR = 0.0295;

  frontWheel.add(buildHub(THREE, mats, {
    hubWidth: FRONT_HUB_WIDTH,
    axleRadius: 0.010, // 20mm thru-axle
    flangeLeftX: frontFlangeLeftX,
    flangeRightX: frontFlangeRightX,
    flangeRadius: frontFlangeR,
    rotorMountX: FRONT_ROTOR_X,
    isRear: false,
  }));
  frontWheel.add(buildSpokes(THREE, mats, frontFlangeLeftX, frontFlangeRightX, frontFlangeR));
  frontWheel.add(buildDiscRotor(THREE, mats, FRONT_ROTOR_X));

  // --- REAR WHEEL (157mm x 12mm hub, rotor at x = +0.066, cassette at x = -0.042..-0.068) ---
  const rearWheel = createWheelBase('RearWheel');
  rearWheel.position.set(0, R_WHEEL, REAR_AXLE_Z);

  const rearFlangeLeftX = 0.035;
  const rearFlangeRightX = -0.017;
  const rearFlangeR = 0.0295;

  rearWheel.add(buildHub(THREE, mats, {
    hubWidth: REAR_HUB_WIDTH,
    axleRadius: 0.006, // 12mm thru-axle
    flangeLeftX: rearFlangeLeftX,
    flangeRightX: rearFlangeRightX,
    flangeRadius: rearFlangeR,
    rotorMountX: REAR_ROTOR_X,
    isRear: true,
  }));
  rearWheel.add(buildSpokes(THREE, mats, rearFlangeLeftX, rearFlangeRightX, rearFlangeR));
  rearWheel.add(buildDiscRotor(THREE, mats, REAR_ROTOR_X));
  rearWheel.add(buildCassette(THREE, mats));

  // --- FRONT CALIPER (stationary, mounted rear-lower of front axle (-Z, -Y) at x = +0.044) ---
  const caliperTrackR = 0.091; // midpoint of braking track (0.080..0.1015 m)
  const frontCaliper = buildBrakeCaliper(THREE, mats, 'FrontBrakeCaliper');
  const frontAngle = Math.atan2(-0.055, -0.072); // rear-lower quadrant (-Z, -Y)
  frontCaliper.position.set(
    FRONT_ROTOR_X,
    R_WHEEL + Math.sin(frontAngle) * caliperTrackR,
    FRONT_AXLE_Z + Math.cos(frontAngle) * caliperTrackR
  );
  // Orient caliper local +Y radially outward from front axle along the rotor arc
  frontCaliper.rotation.x = -(frontAngle - Math.PI / 2);

  // --- REAR CALIPER (stationary, mounted inside rear triangle (+Z, +Y) at x = +0.066) ---
  const rearCaliper = buildBrakeCaliper(THREE, mats, 'RearBrakeCaliper');
  const rearAngle = Math.atan2(0.054, 0.073); // upper-forward quadrant (+Z, +Y)
  rearCaliper.position.set(
    REAR_ROTOR_X,
    R_WHEEL + Math.sin(rearAngle) * caliperTrackR,
    REAR_AXLE_Z + Math.cos(rearAngle) * caliperTrackR
  );
  rearCaliper.rotation.x = -(rearAngle - Math.PI / 2);

  function dispose() {
    const disposedGeos = new Set();
    const roots = [frontWheel, rearWheel, frontCaliper, rearCaliper];
    for (const root of roots) {
      root.traverse((obj) => {
        if (obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
      });
    }
    for (const tex of mats.ownedTextures) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    }
    for (const mat of mats.ownedMaterials) {
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
  }

  return {
    frontWheel,
    rearWheel,
    frontCaliper,
    rearCaliper,
    setDirtLevel,
    resetDirt,
    getDirtLevel: () => dirtState.level,
    update(dt, angularSpeedRad) {
      const delta = (angularSpeedRad || 0) * (dt || 0);
      // Positive X rotation rolls forward along +Z (right-hand rule: thumb +X, curl +Y -> +Z)
      frontWheel.rotation.x += delta;
      rearWheel.rotation.x += delta;
    },
    dispose,
  };
}
