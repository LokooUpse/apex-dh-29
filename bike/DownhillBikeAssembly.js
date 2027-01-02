// DownhillBikeAssembly.js
// Unified Master Assembly for the 3D Downhill Mountain Bike (DH MTB) — FPV & Chase Ready
// CYBER-ROSE // DOWNHILL Edition (APEX DH-29 // ROSELINE STAGE v13)
// Upgraded:
//   - Articulated Rider Body Language (suspension/landing knee flex, crank-synced pedaling,
//     air whip & berm counter-twist, zero per-frame allocations)
//   - Refined Rider Armor Silhouette & Backplate Albedo (non-clipping #cfd6de light-titanium)
//   - Progressive Trail Loam/Dust Buildup (setDirtLevel / resetDirt forwarded to wheels & lower frame)

import { createBikePBRTextures, buildDrivetrainAndPedals } from './BikeDrivetrainAndTexturesModule.js';
import { buildFrameAndSuspension } from './BikeFrameSuspensionModule.js';
import { buildCockpitAndFork } from './BikeCockpitForkModule.js';
import { buildWheelsAndBrakes } from './BikeWheelsModule.js';
import { buildRiderHelmet } from './RiderHelmetModule.js';
import { buildRiderTorso } from './RiderTorsoModule.js';
import { buildRiderArms } from './RiderArmsModule.js';
import { buildRiderLegs } from './RiderLegsModule.js';
import { createRiderSkeletonRig } from './RiderSkeletonRig.js';
import { createRiderIKSolver } from './RiderIKSolver.js';
import { createFpvRiderArms } from './FpvRiderArmsModule.js';
import { mergeStaticMeshesInGroup } from '../game/GeometryMergeUtils.js';

export const WHEEL_RADIUS = 0.365; // Synced with BikePhysicsEngine.js (m)
const R_WHEEL = WHEEL_RADIUS;

// Refined Alpine Golden Hour technical gear palette (v13) — sleek, non-clipping under golden-hour exposure
const MOTORSPORT_ROSE_HEX = 0xe04a82;   // Restrained motorsport rose accent
const STONE_CREAM_HEX = 0xcfd6de;       // Light-titanium / warm off-white backplate (prevents pure-white clipping)
const JERSEY_CHARCOAL_HEX = 0x2a303a;   // Matte charcoal technical jersey (softened mid-tone contrast)
const PANTS_CHARCOAL_HEX = 0x232831;    // Deep matte charcoal DH pants
const ARMOR_SLATE_HEX = 0x46505f;       // Angular slate-graphite armor guards
const ARMOR_LIGHT_HEX = 0x626e7f;       // Beveled highlight trim / harness buckles
const HELMET_CHARCOAL_HEX = 0x282d36;   // Matte charcoal-gunmetal helmet shell
const VISOR_MATTE_HEX = 0x171a20;       // Matte dark peak visor
const GLOVE_SHOE_HEX = 0x242931;        // Technical matte DH shoes & gloves
const SOLE_STONE_HEX = 0xc5ccd4;        // High-contrast flat-pedal outsole band
const LENS_BASE_HEX = 0x3b1526;         // Deep amber-rose metallic goggle base
const LENS_EMISSIVE_HEX = 0xd96b52;     // Golden-hour amber-rose goggle reflection
const TRAIL_LOAM_HEX = 0x5c4636;        // Warm-dark alpine trail loam/dust

/**
 * Assembles the modular Rider V3 rig from RiderHelmetModule, RiderTorsoModule,
 * RiderArmsModule, and RiderLegsModule.
 *
 * Hierarchy:
 *   riderGroup -> legsBuilt.legsGroup
 *              -> bodyPivot (at baseBodyPos = (0, 1.04, -0.27))
 *                   -> torsoBuilt.torsoGroup
 *                        -> legsBuilt.pelvisGroup
 *                        -> helmetBuilt.headGroup (at torsoBuilt.headMountPos, rot.x = 0.09)
 *                        -> armsBuilt.armsGroup
 *
 * Coordinate system matches bikeRoot: Y-up, +Z forward, +X rider left, -X rider right.
 */
function buildModularDHRiderV3(THREE) {
  const baseBodyPos = new THREE.Vector3(0, 1.04, -0.27);

  const riderGroup = new THREE.Group();
  riderGroup.name = 'StylizedDHRider';

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'RiderBodyPivot';
  bodyPivot.position.copy(baseBodyPos);
  riderGroup.add(bodyPivot);

  const helmetBuilt = buildRiderHelmet(THREE, { baseBodyPos });
  const torsoBuilt = buildRiderTorso(THREE, { baseBodyPos });
  const armsBuilt = buildRiderArms(THREE, { baseBodyPos });
  const legsBuilt = buildRiderLegs(THREE, { baseBodyPos });

  // Mount legs to riderGroup (world/bike space) and upper body tree to bodyPivot -> torsoGroup
  riderGroup.add(legsBuilt.legsGroup);
  bodyPivot.add(torsoBuilt.torsoGroup);
  torsoBuilt.torsoGroup.add(legsBuilt.pelvisGroup);

  helmetBuilt.headGroup.position.copy(torsoBuilt.headMountPos);
  helmetBuilt.headGroup.rotation.x = 0.09;
  torsoBuilt.torsoGroup.add(helmetBuilt.headGroup);
  torsoBuilt.torsoGroup.add(armsBuilt.armsGroup);

  function riderV3Dispose() {
    if (helmetBuilt && typeof helmetBuilt.dispose === 'function') helmetBuilt.dispose();
    if (torsoBuilt && typeof torsoBuilt.dispose === 'function') torsoBuilt.dispose();
    if (armsBuilt && typeof armsBuilt.dispose === 'function') armsBuilt.dispose();
    if (legsBuilt && typeof legsBuilt.dispose === 'function') legsBuilt.dispose();
  }

  return {
    riderGroup,
    bodyPivot,
    torsoGroup: torsoBuilt.torsoGroup,
    headGroup: helmetBuilt.headGroup,
    pelvisGroup: legsBuilt.pelvisGroup,
    legsGroup: legsBuilt.legsGroup,
    armsGroup: armsBuilt.armsGroup,
    legRigs: legsBuilt.legRigs,
    armRigs: armsBuilt.armRigs,
    baseBodyPos: baseBodyPos.clone(),
    headMountPos: torsoBuilt.headMountPos ? torsoBuilt.headMountPos.clone() : new THREE.Vector3(0, 0.46, 0.338),
    shoulderAnchors: torsoBuilt.shoulderAnchors,
    hipMarkers: legsBuilt.hipMarkers,
    dispose: riderV3Dispose,
  };
}

/**
 * Harmonizes loud orange factory fork lowers & red anodized accents on the assembled bike
 * into true CYBER-ROSE // DOWNHILL brand cohesion, and collects lower-frame / fork-lower
 * materials for progressive alpine trail loam dusting.
 */
function harmonizeBikeBrandColors(THREE, bikeRoot, pbr) {
  const motorsportRose = new THREE.Color(MOTORSPORT_ROSE_HEX);
  const stealthGunmetal = new THREE.Color(0x232834);
  const brushedTi = new THREE.Color(0x9aa4b4);
  const roseEmissive = new THREE.Color(0x280916);
  const hsl = { h: 0, s: 0, l: 0 };
  const clonedMaterials = new Map();
  const dustClonedMaterials = {
    lower: new Map(),
    upper: new Map(),
  };
  const dustTargets = [];
  const registeredDustMats = new Set();

  const registerDustTarget = (mat, colorWeight, targetRoughness, zone = 'lower') => {
    if (!mat || !mat.color || registeredDustMats.has(mat)) return;
    registeredDustMats.add(mat);
    dustTargets.push({
      mat,
      baseColor: mat.color.clone(),
      baseRoughness: mat.roughness ?? 0.5,
      colorWeight,
      targetRoughness,
      zone,
    });
  };

  // Shared matte stealth gunmetal material for fork lower castings
  const forkLowerGraphiteMat = new THREE.MeshStandardMaterial({
    color: stealthGunmetal.clone(),
    roughness: 0.62,
    metalness: 0.24,
    envMapIntensity: 0.55,
  });
  registerDustTarget(forkLowerGraphiteMat, 0.68, 0.90, 'lower');

  // Restrained motorsport rose anodized accent material for fork lowers & cockpit hardware
  const motorsportRoseAnodizedMat = new THREE.MeshStandardMaterial({
    color: motorsportRose.clone(),
    emissive: roseEmissive.clone(),
    emissiveIntensity: 0.12,
    roughness: 0.30,
    metalness: 0.42,
  });

  // Brushed titanium/alloy accent material for GPS bezel/structural trim & fork dials
  const brushedTiMat = new THREE.MeshStandardMaterial({
    color: brushedTi.clone(),
    roughness: 0.30,
    metalness: 0.78,
  });

  // Harmonize shared PBR orange material -> matte stealth gunmetal (#232834)
  if (pbr && pbr.anodizedOrangeMat && pbr.anodizedOrangeMat.color) {
    pbr.anodizedOrangeMat.color.copy(stealthGunmetal);
    pbr.anodizedOrangeMat.roughness = 0.62;
    pbr.anodizedOrangeMat.metalness = 0.24;
    if ('clearcoat' in pbr.anodizedOrangeMat) {
      pbr.anodizedOrangeMat.clearcoat = 0.12;
      pbr.anodizedOrangeMat.clearcoatRoughness = 0.45;
    }
    if ('emissive' in pbr.anodizedOrangeMat && pbr.anodizedOrangeMat.emissive) {
      pbr.anodizedOrangeMat.emissive.setHex(0x000000);
      pbr.anodizedOrangeMat.emissiveIntensity = 0;
    }
  }

  // Harmonize shared PBR red anodized material -> restrained motorsport rose (#e04a82)
  if (pbr && pbr.anodizedRedMat && pbr.anodizedRedMat.color) {
    pbr.anodizedRedMat.color.copy(motorsportRose);
    pbr.anodizedRedMat.roughness = 0.30;
    pbr.anodizedRedMat.metalness = 0.42;
    if ('emissive' in pbr.anodizedRedMat && pbr.anodizedRedMat.emissive) {
      pbr.anodizedRedMat.emissive.copy(roseEmissive);
      pbr.anodizedRedMat.emissiveIntensity = 0.12;
    }
  }

  const protectedGoldSet = new Set();
  if (pbr && pbr.kashimaGoldMat) protectedGoldSet.add(pbr.kashimaGoldMat);
  if (pbr && pbr.anodizedGoldMat) protectedGoldSet.add(pbr.anodizedGoldMat);

  const isAlreadyMotorsportRose = (color) => {
    if (!color) return false;
    const dr = Math.abs(color.r - motorsportRose.r);
    const dg = Math.abs(color.g - motorsportRose.g);
    const db = Math.abs(color.b - motorsportRose.b);
    return dr < 0.06 && dg < 0.06 && db < 0.06;
  };

  const isLoudOrange = (color) => {
    if (!color) return false;
    color.getHSL(hsl);
    return hsl.h >= 0.01 && hsl.h <= 0.125 && hsl.s >= 0.40 && hsl.l >= 0.12 && hsl.l <= 0.82;
  };

  const isLoudRed = (color) => {
    if (!color || isAlreadyMotorsportRose(color)) return false;
    if (color.r > 0.18 && color.r > color.g * 1.50 && color.r > color.b * 1.35) {
      return true;
    }
    color.getHSL(hsl);
    return (hsl.h >= 0.91 || hsl.h <= 0.055) && hsl.s >= 0.35 && hsl.l >= 0.08 && hsl.l <= 0.78;
  };

  const harmonizedSet = new Set([forkLowerGraphiteMat, motorsportRoseAnodizedMat, brushedTiMat]);

  const hasAncestorNamed = (obj, matcher) => {
    let cur = obj;
    while (cur) {
      if (matcher(cur.name || '')) return true;
      cur = cur.parent;
    }
    return false;
  };

  const forkLegsToAccent = [];

  bikeRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;

    // Skip rider subtree entirely
    if (hasAncestorNamed(obj, (n) => n === 'StylizedDHRider')) return;

    const nameLower = `${obj.name || ''}`.toLowerCase();
    const inGPS = hasAncestorNamed(obj, (n) => n === 'GPSComputerMount');
    const inLowerFork = hasAncestorNamed(obj, (n) => n === 'LowerForkGroup');
    const inWheels = hasAncestorNamed(obj, (n) => n === 'FrontWheel' || n === 'RearWheel');
    const isForkLeg = nameLower.includes('lowerforkleg');
    const isForkArch = nameLower.includes('forkarch');

    if (isForkLeg) forkLegsToAccent.push(obj);

    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    let changed = false;

    const updated = materials.map((mat) => {
      if (!mat || !mat.color) return mat;
      if (harmonizedSet.has(mat) || protectedGoldSet.has(mat)) return mat;

      const matNameLower = `${mat.name || ''}`.toLowerCase();
      if (matNameLower.includes('kashima') || matNameLower.includes('gold')) return mat;
      if (isAlreadyMotorsportRose(mat.color)) return mat;

      const orangeHit = isLoudOrange(mat.color);
      const redHit = isLoudRed(mat.color);
      const isForkDecal =
        isForkLeg || (inLowerFork && (nameLower.includes('decal') || matNameLower.includes('decal')));

      // Fork lower legs & castings -> matte stealth gunmetal (#232834)
      if (isForkDecal || isForkArch || (inLowerFork && orangeHit)) {
        changed = true;
        return forkLowerGraphiteMat;
      }

      // GPS computer bumpers / bezel / puck -> brushed titanium (#9aa4b4) & motorsport rose (#e04a82)
      if (inGPS && (orangeHit || redHit)) {
        changed = true;
        return redHit ? brushedTiMat : motorsportRoseAnodizedMat;
      }

      if (!orangeHit && !redHit) return mat;

      // Shift red fork dials/adjusters/knobs to brushed titanium (#9aa4b4)
      const isForkDial =
        redHit &&
        (nameLower.includes('dial') ||
          nameLower.includes('adjust') ||
          nameLower.includes('knob') ||
          nameLower.includes('rebound') ||
          nameLower.includes('comp') ||
          matNameLower.includes('dial'));
      if (isForkDial) {
        changed = true;
        return brushedTiMat;
      }

      // All remaining red/crimson/scarlet/orange anodized hardware -> restrained motorsport rose (#e04a82)
      changed = true;
      if (clonedMaterials.has(mat)) return clonedMaterials.get(mat);

      const nextMat = mat.clone();
      nextMat.color.copy(motorsportRose);
      if (nameLower.includes('crown') || nameLower.includes('collar')) {
        nextMat.color.lerp(brushedTi, 0.22);
      }
      nextMat.metalness = Math.min(0.65, Math.max(nextMat.metalness ?? 0.28, 0.36));
      nextMat.roughness = Math.min(0.40, Math.max(nextMat.roughness ?? 0.28, 0.26));
      if ('emissive' in nextMat && nextMat.emissive) {
        nextMat.emissive.copy(roseEmissive);
        nextMat.emissiveIntensity = Math.max(nextMat.emissiveIntensity ?? 0, 0.12);
      }

      clonedMaterials.set(mat, nextMat);
      harmonizedSet.add(nextMat);
      return nextMat;
    });

    if (changed) {
      obj.material = Array.isArray(obj.material) ? updated : updated[0];
    }

    // Directional bottom-up trail-loam clones: heavier on lower castings/swingarm/downtube (0.68),
    // lighter on upper frame surfaces (0.32). Skip wheels since BikeWheelsModule manages tire & rim dirt directly.
    if (!inWheels && !inGPS) {
      const isLowerFrameDustZone =
        nameLower.includes('downtube') ||
        nameLower.includes('down_tube') ||
        nameLower.includes('bottombracket') ||
        nameLower.includes('bb_') ||
        nameLower === 'bb' ||
        nameLower.includes('bash') ||
        nameLower.includes('skid') ||
        nameLower.includes('guard') ||
        nameLower.includes('chainstay') ||
        nameLower.includes('swingarm') ||
        nameLower.includes('fender') ||
        hasAncestorNamed(obj, (n) => {
          const nl = n.toLowerCase();
          return (
            nl.includes('bottombracket') ||
            nl.includes('chainstay') ||
            nl.includes('swingarm') ||
            nl.includes('fender')
          );
        });

      const isUpperFrameDustZone =
        !isLowerFrameDustZone &&
        (nameLower.includes('toptube') ||
          nameLower.includes('top_tube') ||
          nameLower.includes('seattube') ||
          nameLower.includes('seat_tube') ||
          nameLower.includes('seatstay') ||
          nameLower.includes('headtube') ||
          nameLower.includes('head_tube') ||
          nameLower.includes('rocker') ||
          nameLower.includes('linkage') ||
          hasAncestorNamed(obj, (n) => {
            const nl = n.toLowerCase();
            return nl.includes('seatstay') || nl.includes('rocker') || nl.includes('linkage');
          }));

      if (isLowerFrameDustZone || isUpperFrameDustZone) {
        const zone = isLowerFrameDustZone ? 'lower' : 'upper';
        const zoneWeight = isLowerFrameDustZone ? 0.68 : 0.32;
        const zoneRoughness = isLowerFrameDustZone ? 0.90 : 0.78;
        const zoneCache = dustClonedMaterials[zone];
        const curMats = Array.isArray(obj.material) ? obj.material : [obj.material];
        let dustChanged = false;
        const dustedMats = curMats.map((mat) => {
          if (!mat || !mat.color) return mat;
          if (protectedGoldSet.has(mat) || registeredDustMats.has(mat)) return mat;
          const mnl = `${mat.name || ''}`.toLowerCase();
          if (mnl.includes('kashima') || mnl.includes('gold')) return mat;
          if (zoneCache.has(mat)) {
            dustChanged = true;
            return zoneCache.get(mat);
          }
          if (mat.clone) {
            const clone = mat.clone();
            registerDustTarget(clone, zoneWeight, zoneRoughness, zone);
            zoneCache.set(mat, clone);
            dustChanged = true;
            return clone;
          }
          return mat;
        });
        if (dustChanged) {
          obj.material = Array.isArray(obj.material) ? dustedMats : dustedMats[0];
        }
      }
    }
  });

  // Add subtle motorsport rose & brushed titanium accent rings on matte stealth gunmetal fork lowers
  for (const leg of forkLegsToAccent) {
    if (leg.getObjectByName('ForkRoseAccentRing')) continue;
    const accentBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0258, 0.0262, 0.018, 24),
      motorsportRoseAnodizedMat
    );
    accentBand.name = 'ForkRoseAccentRing';
    accentBand.position.set(0, 0.285, 0);
    leg.add(accentBand);

    const lowerStripe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0242, 0.0242, 0.008, 24),
      brushedTiMat
    );
    lowerStripe.name = 'ForkTiAccentRing';
    lowerStripe.position.set(0, 0.264, 0);
    leg.add(lowerStripe);
  }

  return { forkLowerGraphiteMat, dustTargets };
}

/**
 * Adds sculpted CNC-machined hardware detailing onto the dual-crown upper fork crown
 * and stanchion top caps so the FPV cockpit reads as precision downhill hardware.
 */
function enhanceUpperForkCrownCNC(THREE, bikeRoot) {
  const upperCrown = bikeRoot.getObjectByName('UpperForkCrown');
  if (!upperCrown || upperCrown.getObjectByName('UpperCrownCNCDetail')) return;

  const STANCHION_X = 0.072;
  const STANCHION_Z = 0.046;
  const TOP_Y = 0.0115; // Sits flush on UpperForkCrown top bevel plane

  const detailGroup = new THREE.Group();
  detailGroup.name = 'UpperCrownCNCDetail';

  const cncBilletMat = new THREE.MeshStandardMaterial({
    name: 'UpperCrownCNCBillet',
    color: 0x5c6678,
    metalness: 0.88,
    roughness: 0.28,
  });
  const chamferTiMat = new THREE.MeshStandardMaterial({
    name: 'UpperCrownChamferTi',
    color: 0xaab4c4,
    metalness: 0.92,
    roughness: 0.22,
  });
  const slotRecessMat = new THREE.MeshStandardMaterial({
    name: 'UpperCrownSlotRecess',
    color: 0x161920,
    metalness: 0.45,
    roughness: 0.65,
  });
  const anodizedDialMat = new THREE.MeshStandardMaterial({
    name: 'UpperCrownAnodizedDial',
    color: 0x2c6eb5,
    metalness: 0.86,
    roughness: 0.26,
  });
  const anodizedAccentMat = new THREE.MeshStandardMaterial({
    name: 'UpperCrownAnodizedAccent',
    color: 0xc24878,
    metalness: 0.84,
    roughness: 0.28,
  });

  // 1. Central tapered steerer clamp collar + twin rear-facing titanium pinch bolts
  const steererCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0218, 0.0242, 0.024, 24),
    cncBilletMat
  );
  steererCollar.name = 'UpperCrownSteererCollar';
  steererCollar.position.set(0, 0.001, 0);
  detailGroup.add(steererCollar);

  const steererChamfer = new THREE.Mesh(
    new THREE.TorusGeometry(0.0222, 0.0014, 8, 28),
    chamferTiMat
  );
  steererChamfer.rotation.x = Math.PI / 2;
  steererChamfer.position.set(0, TOP_Y + 0.001, 0);
  detailGroup.add(steererChamfer);

  for (const bx of [-0.014, 0.014]) {
    const boss = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0046, 0.0052, 0.009, 12),
      cncBilletMat
    );
    boss.rotation.x = Math.PI / 2;
    boss.position.set(bx, 0.002, -0.024);
    detailGroup.add(boss);

    const head = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0033, 0.0033, 0.0042, 6),
      chamferTiMat
    );
    head.rotation.x = Math.PI / 2;
    head.position.set(bx, 0.002, -0.0285);
    detailGroup.add(head);
  }

  // 2. Sculpted beveled/tapered stanchion clamp collars, split slots & outer pinch bolt bosses
  for (const side of [-1, 1]) {
    const cx = side * STANCHION_X;

    // Tapered machined stanchion clamp barrel
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0252, 0.0272, 0.023, 28),
      cncBilletMat
    );
    barrel.name = side > 0 ? 'UpperCrownClampCollarL' : 'UpperCrownClampCollarR';
    barrel.position.set(cx, 0.0005, STANCHION_Z);
    detailGroup.add(barrel);

    // Top & bottom machined chamfer bevel rings catching golden-hour specular rim
    const topBevel = new THREE.Mesh(
      new THREE.TorusGeometry(0.0248, 0.0015, 8, 32),
      chamferTiMat
    );
    topBevel.rotation.x = Math.PI / 2;
    topBevel.position.set(cx, TOP_Y + 0.0005, STANCHION_Z);
    detailGroup.add(topBevel);

    const botBevel = new THREE.Mesh(
      new THREE.TorusGeometry(0.0268, 0.0013, 8, 32),
      chamferTiMat
    );
    botBevel.rotation.x = Math.PI / 2;
    botBevel.position.set(cx, -0.0105, STANCHION_Z);
    detailGroup.add(botBevel);

    // Dark recessed split-clamp relief slot facing outward
    const clampSlot = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.0235, 0.0022),
      slotRecessMat
    );
    clampSlot.position.set(cx + side * 0.0245, 0.0005, STANCHION_Z + 0.008);
    detailGroup.add(clampSlot);

    // Twin chamfered outer pinch-bolt bosses + titanium washer & hex socket head screws
    for (const dy of [-0.0052, 0.0052]) {
      const boltBoss = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0046, 0.0054, 0.010, 12),
        cncBilletMat
      );
      boltBoss.rotation.z = -side * Math.PI * 0.5;
      boltBoss.position.set(cx + side * 0.0255, dy, STANCHION_Z + 0.013);
      detailGroup.add(boltBoss);

      const washer = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0041, 0.0041, 0.0016, 14),
        chamferTiMat
      );
      washer.rotation.z = -side * Math.PI * 0.5;
      washer.position.set(cx + side * 0.0308, dy, STANCHION_Z + 0.013);
      detailGroup.add(washer);

      const hexHead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0031, 0.0031, 0.0036, 6),
        chamferTiMat
      );
      hexHead.rotation.z = -side * Math.PI * 0.5;
      hexHead.position.set(cx + side * 0.0326, dy, STANCHION_Z + 0.013);
      detailGroup.add(hexHead);
    }

    // 3. Tapered CNC structural bridge ribs spanning steerer collar to stanchion clamp
    const dx = cx * 0.72;
    const dz = STANCHION_Z * 0.78;
    const ribLen = Math.hypot(dx, dz);
    const ribAngle = Math.atan2(dx, dz);

    const bridgeRib = new THREE.Mesh(
      new THREE.BoxGeometry(0.0095, 0.0042, ribLen),
      cncBilletMat
    );
    bridgeRib.position.set(dx * 0.5, TOP_Y + 0.0002, dz * 0.5 + 0.002);
    bridgeRib.rotation.y = ribAngle;
    detailGroup.add(bridgeRib);

    const ribRidge = new THREE.Mesh(
      new THREE.BoxGeometry(0.0032, 0.0022, ribLen * 0.92),
      chamferTiMat
    );
    ribRidge.position.set(dx * 0.5, TOP_Y + 0.0022, dz * 0.5 + 0.002);
    ribRidge.rotation.y = ribAngle;
    detailGroup.add(ribRidge);

    // Front recessed pocket bezel trim along leading edge of crown
    const leadTrim = new THREE.Mesh(
      new THREE.BoxGeometry(0.036, 0.0024, 0.0036),
      chamferTiMat
    );
    leadTrim.position.set(side * 0.034, TOP_Y + 0.0008, STANCHION_Z + 0.014);
    leadTrim.rotation.y = -side * 0.16;
    detailGroup.add(leadTrim);
  }

  upperCrown.add(detailGroup);

  // 4. Anodized stanchion top-cap CNC detailing (preload & rebound adjuster dials)
  const capL = bikeRoot.getObjectByName('ForkTopCapAirL');
  if (capL && !capL.getObjectByName('PreloadDialCNC')) {
    const preloadGroup = new THREE.Group();
    preloadGroup.name = 'PreloadDialCNC';

    const flangeRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0195, 0.0014, 8, 24),
      chamferTiMat
    );
    flangeRing.rotation.x = Math.PI / 2;
    flangeRing.position.y = 0.0038;
    preloadGroup.add(flangeRing);

    // 8 machined radial knurl scallops around air/preload adjuster cap
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const lobe = new THREE.Mesh(
        new THREE.BoxGeometry(0.0026, 0.0085, 0.0034),
        anodizedDialMat
      );
      lobe.position.set(Math.cos(ang) * 0.0132, 0.0102, Math.sin(ang) * 0.0132);
      lobe.rotation.y = -ang;
      preloadGroup.add(lobe);
    }

    const indexPointer = new THREE.Mesh(
      new THREE.BoxGeometry(0.0022, 0.002, 0.0085),
      chamferTiMat
    );
    indexPointer.position.set(0, 0.0176, 0.004);
    preloadGroup.add(indexPointer);

    capL.add(preloadGroup);
  }

  const capR = bikeRoot.getObjectByName('ForkTopCapDamperR');
  if (capR && !capR.getObjectByName('ReboundDialCNC')) {
    const reboundGroup = new THREE.Group();
    reboundGroup.name = 'ReboundDialCNC';

    const flangeRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.0195, 0.0014, 8, 24),
      chamferTiMat
    );
    flangeRing.rotation.x = Math.PI / 2;
    flangeRing.position.y = 0.0038;
    reboundGroup.add(flangeRing);

    // Stepped concentric anodized rebound adjuster collar + 4 micro index ticks
    const stepCollar = new THREE.Mesh(
      new THREE.TorusGeometry(0.0112, 0.0014, 8, 24),
      anodizedAccentMat
    );
    stepCollar.rotation.x = Math.PI / 2;
    stepCollar.position.y = 0.0148;
    reboundGroup.add(stepCollar);

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const tick = new THREE.Mesh(
        new THREE.BoxGeometry(0.0018, 0.0018, 0.0042),
        chamferTiMat
      );
      tick.position.set(Math.cos(ang) * 0.0142, 0.0148, Math.sin(ang) * 0.0142);
      tick.rotation.y = -ang;
      reboundGroup.add(tick);
    }

    capR.add(reboundGroup);
  }
}

/**
 * Builds the complete, articulated, FPV- & Chase-ready Downhill Mountain Bike.
 * Coordinate System: Y-up, +Z forward, ground at y = 0.000, +X rider left, -X rider right (driveside).
 *
 * @param {object} THREE - Three.js namespace (r180+)
 * @param {object} [opts]
 * @returns {{
 *   bikeRoot: THREE.Group,
 *   pbr: object,
 *   parts: { wheels: object, frame: object, cockpit: object, drivetrain: object, rider: object },
 *   getFPVCameraPose: () => { position: THREE.Vector3, lookAt: THREE.Vector3, fov: number },
 *   setRiderVisible: (visible: boolean) => void,
 *   setDirtLevel: (level: number) => void,
 *   resetDirt: () => void,
 *   update: (dt: number, state?: object) => void
 * }}
 */
export function buildDownhillBike(THREE, opts = {}) {
  const bikeRoot = new THREE.Group();
  bikeRoot.name = 'ApexDH29_CompleteBike';

  // 1. Master Procedural PBR Texture & Material Suite (1024x1024 Sobel Normals + Roughness + Metalness)
  const pbr = opts.pbr || createBikePBRTextures(THREE);

  // 2. Build all 4 independent mechanical assemblies on the shared coordinate contract
  const frame = buildFrameAndSuspension(THREE, pbr);
  const cockpit = buildCockpitAndFork(THREE, pbr);
  const wheels = buildWheelsAndBrakes(THREE, pbr);
  const drivetrain = buildDrivetrainAndPedals(THREE, pbr);

  // 3. Mount base assemblies onto bikeRoot
  bikeRoot.add(frame.frameGroup);
  bikeRoot.add(cockpit.forkSteerGroup);
  bikeRoot.add(wheels.rearWheel);
  bikeRoot.add(wheels.rearCaliper);
  bikeRoot.add(wheels.frontWheel);
  bikeRoot.add(wheels.frontCaliper);
  bikeRoot.add(drivetrain.drivetrainGroup);

  // 4. Kinematic Parenting: attach frontWheel & frontCaliper to lowerForkGroup
  //    so steering around the 63° steerer axis AND 200mm fork compression move the front wheel & caliper cleanly!
  bikeRoot.updateMatrixWorld(true);
  cockpit.lowerForkGroup.attach(wheels.frontWheel);
  cockpit.lowerForkGroup.attach(wheels.frontCaliper);

  // 5. Harmonize bike accent colors to CYBER-ROSE // DOWNHILL & collect lower-frame dust targets
  const { dustTargets } = harmonizeBikeBrandColors(THREE, bikeRoot, pbr);

  // 5b. Sculpted CNC-machined FPV upper fork crown & anodized stanchion top-cap adjuster dials
  enhanceUpperForkCrownCNC(THREE, bikeRoot);

  // 6. Build modular Rider V3 (visible by default for Chase/Menu; hide in FPV)
  const rider = buildModularDHRiderV3(THREE);
  rider.riderGroup.visible = opts.riderVisible ?? true;
  bikeRoot.add(rider.riderGroup);

  const riderSkeletonRig = createRiderSkeletonRig(THREE, rider);
  const riderIKSolver = createRiderIKSolver(THREE, rider);

  // 6b. Standalone First-Person View (FPV) rider arms rig mounted directly on handlebarGroup
  const fpvArms = createFpvRiderArms(THREE);
  fpvArms.group.visible = false;
  if (cockpit.handlebarGroup) {
    cockpit.handlebarGroup.add(fpvArms.group);
  }

  // 7. Ground-tangent vertical alignment:
  const TIRE_OUTER_RADIUS = 0.370;
  const groundAlignY = Math.max(0.022, TIRE_OUTER_RADIUS - WHEEL_RADIUS + 0.017);
  if (groundAlignY > 0) {
    for (const child of bikeRoot.children) {
      child.position.y += groundAlignY;
    }
  }

  // Enable shadows consistently across bike + rider structural meshes (skip tiny <4.5cm fasteners/rivets/vents from shadow pass)
  bikeRoot.traverse((obj) => {
    if (obj.isMesh) {
      if (obj.geometry && !obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      const r = obj.geometry && obj.geometry.boundingSphere ? obj.geometry.boundingSphere.radius : 0.1;
      obj.castShadow = r >= 0.045;
      obj.receiveShadow = true;
    }
  });

  // Post-harmonization static batching for CNC crown details, fork dials, lower fork castings & GPS mount
  const upperCrownCNC = bikeRoot.getObjectByName('UpperCrownCNCDetail');
  if (upperCrownCNC) mergeStaticMeshesInGroup(upperCrownCNC, { recursive: true });
  const preloadDialCNC = bikeRoot.getObjectByName('PreloadDialCNC');
  if (preloadDialCNC) mergeStaticMeshesInGroup(preloadDialCNC, { recursive: true });
  const reboundDialCNC = bikeRoot.getObjectByName('ReboundDialCNC');
  if (reboundDialCNC) mergeStaticMeshesInGroup(reboundDialCNC, { recursive: true });
  if (cockpit.lowerForkGroup) {
    mergeStaticMeshesInGroup(cockpit.lowerForkGroup, {
      exclude: [wheels.frontWheel, wheels.frontCaliper].filter(Boolean),
      recursive: true,
    });
  }
  const gpsMountObj = bikeRoot.getObjectByName('GPSComputerMount');
  if (gpsMountObj) {
    mergeStaticMeshesInGroup(gpsMountObj, {
      exclude: cockpit.telemetryDisplay && cockpit.telemetryDisplay.mesh ? [cockpit.telemetryDisplay.mesh] : [],
      recursive: true,
    });
  }

  // Pre-allocated dust color state (zero per-frame allocations)
  const loamColor = new THREE.Color(TRAIL_LOAM_HEX);
  let currentDirtLevel = 0;
  let trailDirtUniform = null;

  function setTrailDirtUniform(u) {
    trailDirtUniform = u || null;
    if (trailDirtUniform) trailDirtUniform.value = currentDirtLevel;
  }

  /**
   * Progressively applies directional bottom-up alpine trail loam/dust across wheels,
   * lower fork castings/swingarm/downtube (0.68), and upper frame surfaces (0.32). Clamped 0..1.
   */
  function setDirtLevel(level) {
    const t = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    currentDirtLevel = t;
    if (trailDirtUniform) trailDirtUniform.value = t;
    if (wheels && typeof wheels.setDirtLevel === 'function') {
      wheels.setDirtLevel(t);
    }
    if (frame && typeof frame.setDirtLevel === 'function') {
      frame.setDirtLevel(t);
    }
    if (cockpit && typeof cockpit.setDirtLevel === 'function') {
      cockpit.setDirtLevel(t);
    }
    if (fpvArms && typeof fpvArms.setDirtLevel === 'function') {
      fpvArms.setDirtLevel(t);
    }
    for (let i = 0; i < dustTargets.length; i++) {
      const target = dustTargets[i];
      const sprayWeight =
        target.zone === 'lower'
          ? 0.68
          : target.zone === 'upper'
            ? 0.32
            : target.colorWeight;
      target.mat.color.copy(target.baseColor).lerp(loamColor, t * sprayWeight);
      target.mat.roughness = target.baseRoughness + (target.targetRoughness - target.baseRoughness) * t;
    }
  }

  function resetDirt() {
    setDirtLevel(0);
  }

  // Smoothed animation state & pre-allocated scratch buffers (ZERO per-frame allocations)
  const riderAnim = {
    crankAngle: 0,
    frontTravel01: 0,
    rearTravel01: 0,
    brakeDive: 0,
    barFeedback: 0,
    rootSlipPhase: 0,
  };

  // Base lateral offsets captured once for zero-alloc wetRootSlip shudder
  const rearWheelBaseX = wheels.rearWheel ? wheels.rearWheel.position.x : 0;
  const rearCaliperBaseX = wheels.rearCaliper ? wheels.rearCaliper.position.x : 0;
  const frameBaseX = frame.frameGroup ? frame.frameGroup.position.x : 0;

  // Exact neutral drivetrain & cockpit anchor constants (unshifted bikeRoot / riderGroup space)
  const CRANK_ARM_LEN = 0.165;
  const CRANK_PIVOT_Y = 0.345;      // Matches BikeDrivetrainAndTexturesModule BB_Y
  const CRANK_PIVOT_Z = -0.200;     // Matches BikeDrivetrainAndTexturesModule BB_Z
  const PEDAL_TOP_OFFSET_Y = 0.008; // 0.345 + 0.008 = 0.353 at crankAngle = 0
  const PEDAL_X_OFFSET = 0.140;     // Matches shoe center X (±0.140)
  const NEUTRAL_GRIP_X = 0.335;
  const NEUTRAL_GRIP_Y = 1.045;
  const NEUTRAL_GRIP_Z = 0.268;

  // Full 200mm dual-crown DH fork travel & cached cockpit pivot references
  const FORK_MAX_TRAVEL_200MM = 0.200;
  const steerPivotRef =
    (cockpit.lowerForkGroup && cockpit.lowerForkGroup.parent) ||
    (cockpit.forkSteerGroup && cockpit.forkSteerGroup.getObjectByName('SteerPivot')) ||
    null;
  const sagRingL = steerPivotRef ? steerPivotRef.getObjectByName('SagORingL') : null;
  const sagRingR = steerPivotRef ? steerPivotRef.getObjectByName('SagORingR') : null;
  const gripRefL = cockpit.handlebarGroup ? cockpit.handlebarGroup.getObjectByName('GripL') : null;
  const gripRefR = cockpit.handlebarGroup ? cockpit.handlebarGroup.getObjectByName('GripR') : null;

  // Reusable motion, anchor & state structs passed to RiderSkeletonRig + RiderIKSolver
  const _riderMotion = {
    pedalStand01: 0,
    sprintRockX: 0,
    heelDropRad: 0,
    kneeFlare: 0,
    elbowFlare: 0,
    impactCompression: 0,
    pumpSquat01: 0,
    brakePull01: 0,
  };

  const _ikAnchors = {
    pedalLPos: new THREE.Vector3(PEDAL_X_OFFSET, CRANK_PIVOT_Y + PEDAL_TOP_OFFSET_Y, CRANK_PIVOT_Z - CRANK_ARM_LEN),
    pedalRPos: new THREE.Vector3(-PEDAL_X_OFFSET, CRANK_PIVOT_Y + PEDAL_TOP_OFFSET_Y, CRANK_PIVOT_Z + CRANK_ARM_LEN),
    gripLPos: new THREE.Vector3(NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z),
    gripRPos: new THREE.Vector3(-NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z),
    gripRefL,
    gripRefR,
    crankAngle: 0,
    steerAngle: 0,
    brakeL: 0,
    brakeR: 0,
  };

  const _enrichedState = {
    speedKmh: 0,
    steerAngle: 0,
    combinedSteerAngle: 0,
    leanAngle: 0,
    frontSuspComp: 0,
    rearSuspComp: 0,
    frontTravel01: 0,
    rearTravel01: 0,
    brakeDive: 0,
    bottomOutIntensity: 0,
    impactIntensity: 0,
    casingIntensity: 0,
    wetRootSlip: 0,
    impactG: 0,
    counterPumpSuccess: false,
    rearSlipAngle: 0,
    landingSquash: 0,
    airWhipAngle: 0,
    airborne: false,
    airRoll: 0,
    scrubIntensity: 0,
    airPitch: 0,
    brakeL: 0,
    brakeR: 0,
    gradePct: -18,
    gear: 5,
    pedal: 0,
    pedaling: false,
    crankAngle: 0,
  };

  const _fpvArmsState = {
    frontBrake: 0,
    rearBrake: 0,
    steerAngle: 0,
    leanAngle: 0,
    frontTravel01: 0,
    pumpCompression: 0,
    landingImpact: 0,
    speedMs: 0,
    vibration: 0,
    pedalPhase: 0,
  };

  /**
   * Toggle rider visibility (show in Chase/Menu, hide in FPV so it never clips the cockpit).
   */
  function setRiderVisible(visible) {
    rider.riderGroup.visible = Boolean(visible);
  }

  /**
   * Toggle standalone FPV rider arms visibility (show only during live FPV riding).
   */
  function setFpvArmsVisible(visible) {
    if (fpvArms && fpvArms.group) {
      fpvArms.group.visible = Boolean(visible);
    }
  }

  /**
   * Returns ideal First-Person View (FPV) rider-eye camera pose in bikeRoot local space.
   */
  function getFPVCameraPose() {
    return {
      position: new THREE.Vector3(0.0, 1.38, -0.14),
      lookAt: new THREE.Vector3(0.0, 0.84, 1.15),
      fov: 68,
    };
  }

  function resetAnim() {
    riderAnim.crankAngle = 0;
    riderAnim.frontTravel01 = 0;
    riderAnim.rearTravel01 = 0;
    riderAnim.brakeDive = 0;
    riderAnim.barFeedback = 0;
    riderAnim.rootSlipPhase = 0;
    if (wheels.rearWheel) wheels.rearWheel.position.x = rearWheelBaseX;
    if (wheels.rearCaliper) wheels.rearCaliper.position.x = rearCaliperBaseX;
    if (frame.frameGroup) frame.frameGroup.position.x = frameBaseX;
    if (typeof cockpit.reset === 'function') cockpit.reset();
    if (cockpit.lowerForkGroup) cockpit.lowerForkGroup.position.y = 0;
    if (steerPivotRef) steerPivotRef.rotation.y = 0;
    if (sagRingL) sagRingL.position.y = -0.175;
    if (sagRingR) sagRingR.position.y = -0.175;
    if (drivetrain.crankGroup) drivetrain.crankGroup.rotation.x = 0;
    if (drivetrain.pedalL) drivetrain.pedalL.rotation.x = 0;
    if (drivetrain.pedalR) drivetrain.pedalR.rotation.x = 0;
    _ikAnchors.pedalLPos.set(PEDAL_X_OFFSET, CRANK_PIVOT_Y + PEDAL_TOP_OFFSET_Y, CRANK_PIVOT_Z - CRANK_ARM_LEN);
    _ikAnchors.pedalRPos.set(-PEDAL_X_OFFSET, CRANK_PIVOT_Y + PEDAL_TOP_OFFSET_Y, CRANK_PIVOT_Z + CRANK_ARM_LEN);
    _ikAnchors.gripLPos.set(NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z);
    _ikAnchors.gripRPos.set(-NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z);
    _ikAnchors.crankAngle = 0;
    _ikAnchors.steerAngle = 0;
    _ikAnchors.brakeL = 0;
    _ikAnchors.brakeR = 0;
    if (riderSkeletonRig && typeof riderSkeletonRig.reset === 'function') riderSkeletonRig.reset();
    if (riderIKSolver && typeof riderIKSolver.reset === 'function') riderIKSolver.reset();
  }

  /**
   * Unified per-frame kinematic, articulated Rider V3 & telemetry update.
   * Preserves all v20/v21/v22/v32/v35 features (200mm fork dive, rear shock linkage,
   * sag rings, beveled GPS, mud accumulation, zero per-frame allocations) + v36 mechanics.
   */
  const TWO_PI = Math.PI * 2;
  function update(dt, state = {}) {
    const safeDt = Math.min(0.05, Math.max(0, dt || 0));
    const rawSpeedKmh = state.speedKmh ?? (state.speed !== undefined ? state.speed * 3.6 : 54);
    const speedKmh = Number.isFinite(rawSpeedKmh) ? rawSpeedKmh : 0;
    const roundedSpeedKmh = Math.round(speedKmh);
    const steerAngle = state.steerAngle ?? 0;

    // 1. Independent 200mm front fork & rear linkage telemetry inputs
    const frontRaw =
      state.frontSuspComp ??
      state.forkCompress01 ??
      state.forkCompression ??
      state.suspFront ??
      state.suspension ??
      0;
    const rearRaw =
      state.rearSuspComp ??
      state.rearCompress01 ??
      state.rearCompression ??
      state.suspRear ??
      state.suspension ??
      frontRaw * 0.85;
    const brakeDiveIn = Math.max(0, Math.min(1, Number.isFinite(state.brakeDive) ? state.brakeDive : 0));
    const bottomOutIn = Math.max(0, Math.min(1, Number.isFinite(state.bottomOutIntensity) ? state.bottomOutIntensity : 0));
    const casingIntensity = Math.max(0, Math.min(1, Number.isFinite(state.casingIntensity) ? state.casingIntensity : 0));
    const wetRootSlip = Math.max(0, Math.min(1, Number.isFinite(state.wetRootSlip) ? state.wetRootSlip : 0));
    const wobbleAmp = Math.max(0, Math.min(1, Number.isFinite(state.wobbleAmp) ? state.wobbleAmp : 0));
    const wobblePhase = Number.isFinite(state.wobblePhase) ? state.wobblePhase : 0;
    const impactGIn = Math.max(0, Number.isFinite(state.impactG) ? state.impactG : 0);
    const counterPumpSuccess = Boolean(state.counterPumpSuccess);
    const rearSlipAngle = Number.isFinite(state.rearSlipAngle) ? state.rearSlipAngle : 0;

    const landingSquashIn = Math.max(0, Math.min(1, state.landingSquash ?? 0));
    const airWhipAngle = Math.max(-0.85, Math.min(0.85, state.airWhipAngle ?? 0));
    const isAirborne = state.airborne !== undefined
      ? Boolean(state.airborne)
      : (state.isGrounded !== undefined ? !state.isGrounded : (Math.abs(state.airRoll || 0) > 0.01 || Math.abs(airWhipAngle) > 0.01));
    const airRollIn = isAirborne
      ? Math.max(-0.68, Math.min(0.68, Number.isFinite(state.airRoll) ? state.airRoll : 0))
      : 0;
    const scrubInRaw = Number.isFinite(state.scrubIntensity)
      ? state.scrubIntensity
      : (state.scrubActive ? Math.min(1, Math.abs(airRollIn) / 0.52) : 0);
    const scrubIn = isAirborne ? Math.max(0, Math.min(1, scrubInRaw)) : 0;
    const airPitchRaw = Number.isFinite(state.airPitch)
      ? state.airPitch
      : (Number.isFinite(state.pitchError) ? state.pitchError : 0);
    const airPitchIn = isAirborne ? Math.max(-0.55, Math.min(0.55, airPitchRaw)) : 0;
    const brakeL = Math.max(0, Math.min(1, Number.isFinite(state.brakeL) ? state.brakeL : 0));
    const brakeR = Math.max(0, Math.min(1, Number.isFinite(state.brakeR) ? state.brakeR : 0));
    const gradePct = state.gradePct ?? -18;
    const gear = state.gear ?? 5;

    // Real crank & pedal drive: hold W (state.pedal > 0.1) while grounded -> 8.5..12.5 rad/s cadence
    const pedalInput = Number.isFinite(state.pedal)
      ? Math.max(0, Math.min(1, state.pedal))
      : (state.pedaling ? 1 : 0);
    const isPedaling = pedalInput > 0.1 && !isAirborne;
    const speedNorm01 = Math.max(0, Math.min(1, speedKmh / 60));
    const athleticCadence = 8.5 + 4.0 * speedNorm01; // ~8.5..12.5 rad/s
    const crankAngularVel = isPedaling ? athleticCadence * pedalInput : 0;

    // Progressive squash curve: lively early/mid stroke, firming smoothly across full 200mm travel
    const clampedFrontTarget = Math.max(0, Math.min(1, frontRaw + brakeDiveIn * 0.28 + bottomOutIn * 0.22));
    const clampedRearTarget = Math.max(0, Math.min(1, rearRaw + bottomOutIn * 0.18 - brakeDiveIn * 0.08));
    const progressiveFront = Math.pow(clampedFrontTarget, 0.86);
    const progressiveRear = Math.pow(clampedRearTarget, 0.90);

    // Independent front-then-rear damping response so ledges & roots articulate sequentially
    const frontAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 22) : 1;
    const rearAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 18) : 1;
    riderAnim.frontTravel01 += (progressiveFront - riderAnim.frontTravel01) * frontAlpha;
    riderAnim.rearTravel01 += (progressiveRear - riderAnim.rearTravel01) * rearAlpha;
    if (casingIntensity > 0) {
      const casingTravel = casingIntensity * 0.98;
      riderAnim.frontTravel01 = Math.max(riderAnim.frontTravel01, casingTravel);
      riderAnim.rearTravel01 = Math.max(riderAnim.rearTravel01, casingTravel);
    }
    riderAnim.brakeDive += (brakeDiveIn - riderAnim.brakeDive) * (safeDt > 0 ? Math.min(1, safeDt * 14) : 1);

    // 2. Live handlebar chatter, countersteer twitch, speed-wobble oscillation & deep moto whip counter-steer
    const barTwitch = Number.isFinite(state.barTwitch) ? state.barTwitch : 0;
    const counterSteerBar = Number.isFinite(state.counterSteerBar) ? state.counterSteerBar : 0;
    const whipCounterSteer = isAirborne ? Math.max(-0.24, Math.min(0.24, -airWhipAngle * 0.42)) : 0;
    const barFeedbackTarget = Math.max(-0.26, Math.min(0.26, barTwitch + counterSteerBar + whipCounterSteer));
    const barAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 34) : 1;
    riderAnim.barFeedback += (barFeedbackTarget - riderAnim.barFeedback) * barAlpha;
    let combinedSteerAngle = Math.max(-0.52, Math.min(0.52, steerAngle + riderAnim.barFeedback));
    if (wobbleAmp > 0) {
      combinedSteerAngle = Math.max(
        -0.68,
        Math.min(0.68, combinedSteerAngle + Math.sin(wobblePhase) * wobbleAmp * 0.22)
      );
    }

    // 2b. Wet root slip lateral shudder on rear wheel/caliper & frame (zero-alloc)
    if (wetRootSlip > 0.001) {
      riderAnim.rootSlipPhase = (riderAnim.rootSlipPhase + safeDt * 58) % TWO_PI;
      const rootSlipX = Math.sin(riderAnim.rootSlipPhase) * wetRootSlip * 0.028;
      if (wheels.rearWheel) wheels.rearWheel.position.x = rearWheelBaseX + rootSlipX;
      if (wheels.rearCaliper) wheels.rearCaliper.position.x = rearCaliperBaseX + rootSlipX;
      if (frame.frameGroup) frame.frameGroup.position.x = frameBaseX + rootSlipX * 0.45;
    } else {
      if (wheels.rearWheel) wheels.rearWheel.position.x = rearWheelBaseX;
      if (wheels.rearCaliper) wheels.rearCaliper.position.x = rearCaliperBaseX;
      if (frame.frameGroup) frame.frameGroup.position.x = frameBaseX;
    }

    const speedMs = speedKmh / 3.6;
    const wheelAngularVel = speedMs / WHEEL_RADIUS;

    wheels.update(safeDt, wheelAngularVel);
    frame.update(safeDt, riderAnim.rearTravel01);
    cockpit.update(safeDt, {
      steerAngle: combinedSteerAngle,
      forkCompress01: riderAnim.frontTravel01,
      brakeL,
      brakeR,
      speedKmh: roundedSpeedKmh,
      gradePct,
      gear,
    });
    drivetrain.update(safeDt, crankAngularVel);

    // Sync crank angle & keep pedals horizontal while orbiting (counter-rotated -crankAngle)
    if (drivetrain.crankGroup) {
      if (isPedaling) {
        const nextCrank = drivetrain.crankGroup.rotation.x % TWO_PI;
        drivetrain.crankGroup.rotation.x = nextCrank;
        if (drivetrain.pedalL) drivetrain.pedalL.rotation.x = -nextCrank;
        if (drivetrain.pedalR) drivetrain.pedalR.rotation.x = -nextCrank;
        riderAnim.crankAngle = nextCrank;
      } else {
        // Coasting: smoothly ease crank back to neutral level downhill attack stance (0 rad)
        let cur = drivetrain.crankGroup.rotation.x % TWO_PI;
        if (cur > Math.PI) cur -= TWO_PI;
        if (cur < -Math.PI) cur += TWO_PI;
        const settleAlpha = Math.min(1, safeDt * 8 || 1);
        const next = cur + (0 - cur) * settleAlpha;
        const settled = Math.abs(next) < 1e-4 ? 0 : next;
        drivetrain.crankGroup.rotation.x = settled;
        if (drivetrain.pedalL) drivetrain.pedalL.rotation.x = -settled;
        if (drivetrain.pedalR) drivetrain.pedalR.rotation.x = -settled;
        riderAnim.crankAngle = settled;
      }
    } else {
      riderAnim.crankAngle = isPedaling ? ((riderAnim.crankAngle + crankAngularVel * safeDt) % TWO_PI) : 0;
    }

    // 3. Compute exact live pedal anchors in bikeRoot/riderGroup contract space (zero allocations)
    //    At crankAngle = 0: pedalR = (-0.140, 0.353, -0.035), pedalL = (+0.140, 0.353, -0.365)
    const crankTheta = riderAnim.crankAngle;
    const sinCrank = Math.sin(crankTheta);
    const cosCrank = Math.cos(crankTheta);
    const crankCenterY = drivetrain.crankGroup
      ? drivetrain.crankGroup.position.y
      : CRANK_PIVOT_Y;
    const crankCenterZ = drivetrain.crankGroup
      ? drivetrain.crankGroup.position.z
      : CRANK_PIVOT_Z;

    _ikAnchors.pedalRPos.set(
      -PEDAL_X_OFFSET,
      crankCenterY + PEDAL_TOP_OFFSET_Y - CRANK_ARM_LEN * sinCrank,
      crankCenterZ + CRANK_ARM_LEN * cosCrank
    );
    _ikAnchors.pedalLPos.set(
      PEDAL_X_OFFSET,
      crankCenterY + PEDAL_TOP_OFFSET_Y + CRANK_ARM_LEN * sinCrank,
      crankCenterZ - CRANK_ARM_LEN * cosCrank
    );
    _ikAnchors.crankAngle = crankTheta;
    _ikAnchors.steerAngle = combinedSteerAngle;
    _ikAnchors.brakeL = brakeL;
    _ikAnchors.brakeR = brakeR;

    // 4. Compute exact live grip anchors from steerPivotRef / handlebar grips (steer + barTwitch + counterSteerBar + wobble + fork dive)
    if (gripRefL) gripRefL.updateWorldMatrix(true, false);
    if (gripRefR) gripRefR.updateWorldMatrix(true, false);
    if (rider && rider.riderGroup) rider.riderGroup.updateWorldMatrix(true, false);
    if (gripRefL && gripRefR) {
      _ikAnchors.gripLPos.setFromMatrixPosition(gripRefL.matrixWorld);
      rider.riderGroup.worldToLocal(_ikAnchors.gripLPos);
      _ikAnchors.gripRPos.setFromMatrixPosition(gripRefR.matrixWorld);
      rider.riderGroup.worldToLocal(_ikAnchors.gripRPos);
    } else if (steerPivotRef) {
      const sinS = Math.sin(combinedSteerAngle);
      const cosS = Math.cos(combinedSteerAngle);
      const gripZOff = NEUTRAL_GRIP_Z - steerPivotRef.position.z;
      _ikAnchors.gripLPos.set(
        NEUTRAL_GRIP_X * cosS + gripZOff * sinS,
        NEUTRAL_GRIP_Y,
        steerPivotRef.position.z - NEUTRAL_GRIP_X * sinS + gripZOff * cosS
      );
      _ikAnchors.gripRPos.set(
        -NEUTRAL_GRIP_X * cosS + gripZOff * sinS,
        NEUTRAL_GRIP_Y,
        steerPivotRef.position.z + NEUTRAL_GRIP_X * sinS + gripZOff * cosS
      );
    } else {
      _ikAnchors.gripLPos.set(NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z);
      _ikAnchors.gripRPos.set(-NEUTRAL_GRIP_X, NEUTRAL_GRIP_Y, NEUTRAL_GRIP_Z);
    }

    // 5. Populate reusable enriched state and drive RiderSkeletonRig -> RiderIKSolver
    const effectiveImpact = Math.max(bottomOutIn, casingIntensity);
    _enrichedState.speedKmh = speedKmh;
    _enrichedState.steerAngle = steerAngle;
    _enrichedState.combinedSteerAngle = combinedSteerAngle;
    _enrichedState.leanAngle = state.leanAngle !== undefined ? state.leanAngle : steerAngle * 0.48;
    _enrichedState.frontSuspComp = frontRaw;
    _enrichedState.rearSuspComp = rearRaw;
    _enrichedState.frontTravel01 = riderAnim.frontTravel01;
    _enrichedState.rearTravel01 = riderAnim.rearTravel01;
    _enrichedState.brakeDive = riderAnim.brakeDive;
    _enrichedState.bottomOutIntensity = effectiveImpact;
    _enrichedState.impactIntensity = effectiveImpact;
    _enrichedState.casingIntensity = casingIntensity;
    _enrichedState.wetRootSlip = wetRootSlip;
    _enrichedState.impactG = impactGIn;
    _enrichedState.counterPumpSuccess = counterPumpSuccess;
    _enrichedState.rearSlipAngle = rearSlipAngle;
    _enrichedState.landingSquash = Math.max(landingSquashIn, casingIntensity * 0.95);
    _enrichedState.airWhipAngle = airWhipAngle;
    _enrichedState.airborne = isAirborne;
    _enrichedState.airRoll = airRollIn;
    _enrichedState.scrubIntensity = scrubIn;
    _enrichedState.airPitch = airPitchIn;
    _enrichedState.brakeL = brakeL;
    _enrichedState.brakeR = brakeR;
    _enrichedState.gradePct = gradePct;
    _enrichedState.gear = gear;
    _enrichedState.pedal = pedalInput;
    _enrichedState.pedaling = isPedaling;
    _enrichedState.crankAngle = crankTheta;

    if (rider.riderGroup.visible) {
      riderSkeletonRig.update(safeDt, _enrichedState, _riderMotion);
      if (casingIntensity > 0) {
        _riderMotion.impactCompression = Math.max(_riderMotion.impactCompression, casingIntensity * 0.95);
      }
      riderIKSolver.solve(safeDt, _enrichedState, _ikAnchors, _riderMotion);
    }

    if (fpvArms && fpvArms.group && fpvArms.group.visible) {
      _fpvArmsState.frontBrake = Number.isFinite(state.frontBrake) ? state.frontBrake : brakeL;
      _fpvArmsState.rearBrake = Number.isFinite(state.rearBrake) ? state.rearBrake : brakeR;
      _fpvArmsState.steerAngle = combinedSteerAngle;
      _fpvArmsState.leanAngle = _enrichedState.leanAngle;
      _fpvArmsState.frontTravel01 = riderAnim.frontTravel01;
      _fpvArmsState.pumpCompression = Number.isFinite(state.pumpCompression)
        ? state.pumpCompression
        : (Number.isFinite(state.pump) ? state.pump : 0);
      _fpvArmsState.landingImpact = Number.isFinite(state.landingImpact)
        ? state.landingImpact
        : Math.max(landingSquashIn, effectiveImpact);
      _fpvArmsState.speedMs = Number.isFinite(state.speedMs) ? state.speedMs : speedMs;
      _fpvArmsState.vibration = Number.isFinite(state.vibration)
        ? state.vibration
        : Math.min(1, wobbleAmp * 0.8 + wetRootSlip * 0.6 + riderAnim.frontTravel01 * 0.35 + effectiveImpact * 0.5);
      _fpvArmsState.pedalPhase = Number.isFinite(state.pedalPhase) ? state.pedalPhase : crankTheta;
      fpvArms.update(safeDt, _fpvArmsState);
    }
  }

  function dispose() {
    // Dispose standalone FPV rider arms and detach from handlebarGroup
    if (fpvArms && typeof fpvArms.dispose === 'function') {
      fpvArms.dispose();
    }
    if (fpvArms && fpvArms.group && cockpit.handlebarGroup) {
      cockpit.handlebarGroup.remove(fpvArms.group);
    }

    // Dispose Rider V3 modular resources first (geometries, materials, PBR canvas textures)
    if (rider && typeof rider.dispose === 'function') {
      rider.dispose();
    }
    if (rider && rider.riderGroup) {
      bikeRoot.remove(rider.riderGroup);
    }

    const geoms = new Set();
    const mats = new Set();
    const texs = new Set();

    const collectTexturesFromMaterial = (m) => {
      if (!m || typeof m !== 'object') return;
      mats.add(m);
      for (const key of Object.keys(m)) {
        const val = m[key];
        if (val && val.isTexture) texs.add(val);
      }
      if (m.uniforms && typeof m.uniforms === 'object') {
        for (const uKey of Object.keys(m.uniforms)) {
          const uVal = m.uniforms[uKey]?.value;
          if (uVal && uVal.isTexture) texs.add(uVal);
        }
      }
    };

    bikeRoot.traverse((obj) => {
      if (!obj) return;
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        obj.dispose();
      }
      if (obj.geometry) geoms.add(obj.geometry);
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (let i = 0; i < list.length; i++) {
          collectTexturesFromMaterial(list[i]);
        }
      }
    });

    if (pbr && typeof pbr === 'object') {
      for (const key of Object.keys(pbr)) {
        const val = pbr[key];
        if (!val) continue;
        if (val.isTexture) {
          texs.add(val);
        } else if (Array.isArray(val)) {
          for (let i = 0; i < val.length; i++) {
            if (val[i] && val[i].isTexture) texs.add(val[i]);
          }
        }
      }
    }

    for (const t of texs) t.dispose?.();
    for (const g of geoms) g.dispose?.();
    for (const m of mats) m.dispose?.();
  }

  const assembly = {
    bikeRoot,
    pbr,
    parts: { wheels, frame, cockpit, drivetrain, rider },
    fpvArms,
    getFPVCameraPose,
    setRiderVisible,
    setFpvArmsVisible,
    setDirtLevel,
    setTrailDirtUniform,
    resetDirt,
    resetAnim,
    getDirtLevel: () => currentDirtLevel,
    update,
    dispose,
  };

  bikeRoot.userData.bikeAssembly = assembly;
  bikeRoot.userData.update = update;
  bikeRoot.userData.getFPVCameraPose = getFPVCameraPose;
  bikeRoot.userData.setRiderVisible = setRiderVisible;
  bikeRoot.userData.setFpvArmsVisible = setFpvArmsVisible;
  bikeRoot.userData.setDirtLevel = setDirtLevel;
  bikeRoot.userData.resetDirt = resetDirt;
  bikeRoot.userData.resetAnim = resetAnim;
  bikeRoot.userData.dispose = dispose;

  return assembly;
}
