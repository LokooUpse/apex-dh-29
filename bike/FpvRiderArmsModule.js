// FpvRiderArmsModule.js
// Standalone Animated First-Person DH Rider Arms Rig
// Assembles FpvGloveGeometry.js and FpvForearmGeometry.js onto the 800mm DH cockpit.
// Zero per-frame allocations (zero-GC) in update(dt, state) and setDirtLevel(level).
// Compatible with Three.js r180+ (ES Modules).

import { createFpvGlove, createSharedFpvGloveAssets } from './FpvGloveGeometry.js';
import { createFpvForearm, createSharedFpvForearmAssets } from './FpvForearmGeometry.js';

// Exact default cockpit anchor offsets in HandlebarGroup local space (meters).
// Matches BikeCockpitForkModule.js barCurve:
//   HandlebarGroup world origin: (0, 1.022, +0.305)
//   Right grip (-X): (-0.343, 0.023, -0.037) -> world (-0.343, 1.045, +0.268)
//   Left  grip (+X): (+0.343, 0.023, -0.037) -> world (+0.343, 1.045, +0.268)
// Right-handed Y-up, +Z forward, +X rider left, -X rider right.
const DEFAULT_GRIP_LEFT = { x: 0.343, y: 0.023, z: -0.037 };
const DEFAULT_GRIP_RIGHT = { x: -0.343, y: 0.023, z: -0.037 };
const DEFAULT_SHOULDER_WIDTH = 0.388;       // ±0.194m (matches RiderArmsModule.js)
const DEFAULT_SHOULDER_BACK_OFFSET = 0.278; // -Z behind grips -> world z = -0.010
const DEFAULT_SHOULDER_HEIGHT_OFFSET = 0.259; // +Y above grips -> world y = 1.304
const DEFAULT_ELBOW_FLARE_OUT = 0.070;      // ±0.405m attack-position elbow flare
const DEFAULT_WRIST_CUFF_OVERLAP = 0.024;   // 24mm overlap tucking forearm sleeve cleanly inside glove cuff
const BAR_BACKSWEEP_RAD = (8 * Math.PI) / 180; // 8° backsweep
const BAR_UPSWEEP_RAD = (5 * Math.PI) / 180;   // 5° upsweep
// Neutral attack-position elbow/shoulder aim target in HandlebarGroup local space.
// Gentle ~14° outward elbow flare and ~12° upward rise from grip center.
const DEFAULT_TARGET_X = 0.423;
const DEFAULT_TARGET_Y = 0.095;
const DEFAULT_TARGET_Z = -0.355;
// Neutral wrist Euler offsets matching the straight forearm line (< 1° rest bend).
// In right-handed Y-up with -Z pointing toward the rider, +rotX pitches -Z UP (+Y).
const NEUTRAL_WRIST_PITCH_RAD = 0.19;
const NEUTRAL_WRIST_YAW_EXTRA_RAD = 0.10;
const MAX_WRIST_BEND_RAD = (12 * Math.PI) / 180; // Anatomical ±12° wrist bend clamp

// Alpine trail loam dust target palette (matches DownhillBikeAssembly.js TRAIL_LOAM_HEX)
const TRAIL_LOAM_HEX = 0x5c4636;

// Reusable math helpers (zero allocation)
function clamp01(v) {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function clamp(v, lo, hi) {
  return v <= lo ? lo : v >= hi ? hi : v;
}

function damp(current, target, lambda, dt) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

function readVec3(src, fallback, out) {
  if (src && typeof src.x === 'number' && typeof src.y === 'number' && typeof src.z === 'number') {
    out.set(src.x, src.y, src.z);
  } else {
    out.set(fallback.x, fallback.y, fallback.z);
  }
  return out;
}

/**
 * Collects unique materials from an Object3D subtree for zero-GC trail dirt dusting.
 * Excludes dark matte inner palm/grip rubber and emissive screens by name heuristic.
 */
function collectDustEntries(THREE, rootObj, baseTintWeight, entries, seen = new Set()) {
  if (!rootObj || typeof rootObj.traverse !== 'function') return;

  rootObj.traverse((node) => {
    if (!node || !node.isMesh || !node.material) return;
    const meshName = (node.name || '').toLowerCase();
    const isInnerPalm =
      meshName.includes('palm') ||
      meshName.includes('screen') ||
      meshName.includes('gps') ||
      meshName.includes('inner');
    const weight = isInnerPalm ? baseTintWeight * 0.28 : baseTintWeight;

    const mats = Array.isArray(node.material) ? node.material : [node.material];
    for (let i = 0; i < mats.length; i++) {
      const mat = mats[i];
      if (!mat || seen.has(mat)) continue;
      if (!mat.color || typeof mat.color.lerp !== 'function') continue;
      seen.add(mat);

      // Weight cuffs, knuckles, backhands, and outer sleeves slightly higher
      const matName = (mat.name || '').toLowerCase();
      let localWeight = weight;
      if (matName.includes('cuff') || matName.includes('back') || matName.includes('guard')) {
        localWeight = Math.min(1, weight * 1.18);
      } else if (matName.includes('palm') || matName.includes('silicone')) {
        localWeight = weight * 0.3;
      }

      entries.push({
        mat,
        baseColor: mat.color.clone(),
        baseRoughness: typeof mat.roughness === 'number' ? mat.roughness : 0.72,
        baseMetalness: typeof mat.metalness === 'number' ? mat.metalness : 0.0,
        weight: localWeight,
      });
    }
  });
}

/**
 * Safely extracts an Object3D root from a module return value.
 */
function extractGroup(mod) {
  if (!mod) return null;
  if (mod.group) return mod.group;
  if (mod.isObject3D) return mod;
  return null;
}

/**
 * Builds a single arm (glove + forearm) mounted in grip-local coordinates.
 */
function buildSingleArm(THREE, side, config, dustEntries, seenDustMats) {
  const isLeft = side === 'left';
  const sign = isLeft ? 1 : -1; // +1 = left (+X), -1 = right (-X)

  const armGroup = new THREE.Group();
  armGroup.name = isLeft ? 'FpvRiderArmL' : 'FpvRiderArmR';

  // Base grip mount position & natural straight-wrist handlebar orientation
  // Matches the forearm aim line (~14° outward yaw, ~11° upward rise) with < 1° rest bend.
  const baseGripPos = config.gripPos.clone();
  const baseWristQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      NEUTRAL_WRIST_PITCH_RAD,
      -sign * (config.backsweepRad + NEUTRAL_WRIST_YAW_EXTRA_RAD),
      sign * config.upsweepRad,
      'YXZ'
    )
  );

  // Pivot seated directly at the handlebar grip center
  const wristPivot = new THREE.Group();
  wristPivot.name = isLeft ? 'FpvWristPivotL' : 'FpvWristPivotR';
  wristPivot.position.copy(baseGripPos);
  wristPivot.quaternion.copy(baseWristQuat);
  armGroup.add(wristPivot);

  // Instantiate detailed FPV glove geometry (exact API: createFpvGlove(THREE, 'left'|'right', sharedAssets?))
  const glove = createFpvGlove(THREE, side, config.sharedGloveAssets || null);
  const gloveGroup = extractGroup(glove);
  if (gloveGroup) {
    gloveGroup.name = gloveGroup.name || (isLeft ? 'FpvGloveL' : 'FpvGloveR');
    wristPivot.add(gloveGroup);
  }

  // Exact wrist cuff binding seat in FpvGloveGeometry local space:
  // NeopreneCuff spans z = -0.090..-0.142m with CuffEdgeBinding at (0, 0.007, -0.141).
  // Nudge forward by wristCuffOverlap (0.024m -> z = -0.121m) so FpvForearm rib-knit cuff
  // (z: +0.012..-0.036) tucks ~2.4cm smoothly inside the glove neoprene cuff with zero gap/step.
  const cuffOffset = glove && glove.wristSocket && typeof glove.wristSocket.z === 'number'
    ? new THREE.Vector3(glove.wristSocket.x, glove.wristSocket.y, glove.wristSocket.z)
    : new THREE.Vector3(0, 0.006, -0.080);

  // Forearm pivot sits at the glove's anatomical wrist cuff and aims back-and-up to elbow/shoulder
  const forearmPivot = new THREE.Group();
  forearmPivot.name = isLeft ? 'FpvForearmPivotL' : 'FpvForearmPivotR';
  forearmPivot.position.copy(cuffOffset);
  wristPivot.add(forearmPivot);

  // Instantiate detailed FPV forearm geometry (exact API: createFpvForearm(THREE, 'left'|'right', sharedAssets?))
  const forearm = createFpvForearm(THREE, side, config.sharedForearmAssets || null);
  const forearmGroup = extractGroup(forearm);
  if (forearmGroup) {
    forearmGroup.name = forearmGroup.name || (isLeft ? 'FpvForearmL' : 'FpvForearmR');
    if (forearm.wristSocket && forearm.wristSocket.position) {
      forearmGroup.position.sub(forearm.wristSocket.position);
    }
    forearmPivot.add(forearmGroup);
  }

  // Record base finger & thumb rotations so animations are purely relative offsets.
  // FpvGloveGeometry exposes indexFingerPivot directly and nests IndexDistalPivot (and
  // optionally IndexMiddlePivot) as child groups.
  const indexPivot = glove ? glove.indexFingerPivot || null : null;
  const indexMiddlePivot =
    (glove && glove.indexMiddlePivot) ||
    (gloveGroup && typeof gloveGroup.getObjectByName === 'function'
      ? gloveGroup.getObjectByName('IndexMiddlePivot')
      : null) ||
    (indexPivot && typeof indexPivot.getObjectByName === 'function'
      ? indexPivot.getObjectByName('IndexMiddlePivot')
      : null);
  const indexDistalPivot =
    (glove && glove.indexDistalPivot) ||
    (indexPivot && typeof indexPivot.getObjectByName === 'function'
      ? indexPivot.getObjectByName('IndexDistalPivot')
      : null);
  const middlePivot = glove ? glove.middleFingerPivot || null : null;
  const ringPivot = glove ? glove.ringFingerPivot || null : null;
  const pinkyPivot = glove ? glove.pinkyFingerPivot || null : null;
  const gripFingersPivot = glove ? glove.gripFingersPivot || null : null;
  const thumbPivot = glove ? glove.thumbPivot || null : null;

  const baseRot = {
    indexX: indexPivot ? indexPivot.rotation.x : 0,
    indexMiddleX: indexMiddlePivot ? indexMiddlePivot.rotation.x : 0,
    indexDistalX: indexDistalPivot ? indexDistalPivot.rotation.x : 0,
    middleX: middlePivot ? middlePivot.rotation.x : 0,
    ringX: ringPivot ? ringPivot.rotation.x : 0,
    pinkyX: pinkyPivot ? pinkyPivot.rotation.x : 0,
    gripFingersX: gripFingersPivot ? gripFingersPivot.rotation.x : 0,
    thumbX: thumbPivot ? thumbPivot.rotation.x : 0,
    thumbZ: thumbPivot ? thumbPivot.rotation.z : 0,
    thumbY: thumbPivot ? thumbPivot.rotation.y : 0,
  };

  // Detect natural forearm forward axis: default assumption is forearm extends along -Z
  // (from wrist toward elbow). Allow override via options.forearmLocalAxis or forearm.localAxis.
  const forearmAxis = new THREE.Vector3(0, 0, -1);
  if (forearm && forearm.localAxis && forearm.localAxis.isVector3) {
    forearmAxis.copy(forearm.localAxis).normalize();
  } else if (config.forearmLocalAxis && config.forearmLocalAxis.isVector3) {
    forearmAxis.copy(config.forearmLocalAxis).normalize();
  }

  // Neutral attack-position elbow/shoulder aim target in HandlebarGroup local space:
  // (±0.423, 0.095, -0.355) -> gentle ~14° outward elbow flare & ~12° upward rise
  // forming one unbroken, powerful anatomical line from backhand through cuff to forearm.
  const baseTargetPos = new THREE.Vector3(
    sign * (DEFAULT_TARGET_X + (config.elbowFlareOut - DEFAULT_ELBOW_FLARE_OUT)),
    DEFAULT_TARGET_Y + (config.shoulderHeightOffset - DEFAULT_SHOULDER_HEIGHT_OFFSET) * 0.35,
    DEFAULT_TARGET_Z - (config.shoulderBackOffset - DEFAULT_SHOULDER_BACK_OFFSET) * 0.85
  );

  // Register dustable materials (forearm cuff slightly heavier than glove backhand)
  if (gloveGroup) collectDustEntries(THREE, gloveGroup, 0.42, dustEntries, seenDustMats);
  if (forearmGroup) collectDustEntries(THREE, forearmGroup, 0.48, dustEntries, seenDustMats);

  return {
    side,
    sign,
    group: armGroup,
    wristPivot,
    forearmPivot,
    glove,
    forearm,
    baseGripPos,
    baseWristQuat,
    baseTargetPos,
    cuffOffset,
    forearmAxis,
    baseRot,
    pivots: {
      indexPivot,
      indexMiddlePivot,
      indexDistalPivot,
      middlePivot,
      ringPivot,
      pinkyPivot,
      gripFingersPivot,
      thumbPivot,
    },
    // Compute initial pose immediately so the rig is cleanly aligned before first update()
    _restDir: new THREE.Vector3(),
    _restQuat: new THREE.Quaternion(),
  };
}

/**
 * Creates a standalone animated First-Person DH Rider Arms Rig.
 *
 * @param {object} THREE - Three.js namespace (r180+)
 * @param {object} [options] - Optional configuration overrides
 * @param {{x:number,y:number,z:number}} [options.gripLeftPos] - Left grip mount position (+X)
 * @param {{x:number,y:number,z:number}} [options.gripRightPos] - Right grip mount position (-X)
 * @param {number} [options.shoulderWidth=0.388] - Shoulder-to-shoulder width (m)
 * @param {number} [options.shoulderBackOffset=0.278] - Distance back (-Z) from grips to shoulders (m)
 * @param {number} [options.shoulderHeightOffset=0.259] - Height (+Y) above grips to shoulders (m)
 * @param {number} [options.elbowFlareOut=0.070] - Natural attack-position elbow flare outward (m)
 * @param {number} [options.wristCuffOverlap=0.014] - Overlap seating forearm into glove cuff (m)
 * @param {number} [options.backsweepRad] - Handlebar backsweep angle in radians (default 8°)
 * @param {number} [options.upsweepRad] - Handlebar upsweep angle in radians (default 5°)
 * @param {object} [options.gloveOptions] - Extra options forwarded to createFpvGlove()
 * @param {object} [options.forearmOptions] - Extra options forwarded to createFpvForearm()
 * @returns {{ group, leftArm, rightArm, update(dt, state), setDirtLevel(level), dispose() }}
 */
export function createFpvRiderArms(THREE, options = {}) {
  const group = new THREE.Group();
  group.name = 'FpvRiderArmsRig';

  const gripLeftPos = readVec3(options.gripLeftPos, DEFAULT_GRIP_LEFT, new THREE.Vector3());
  const gripRightPos = readVec3(options.gripRightPos, DEFAULT_GRIP_RIGHT, new THREE.Vector3());
  const shoulderWidth =
    typeof options.shoulderWidth === 'number' ? options.shoulderWidth : DEFAULT_SHOULDER_WIDTH;
  const shoulderBackOffset =
    typeof options.shoulderBackOffset === 'number'
      ? options.shoulderBackOffset
      : DEFAULT_SHOULDER_BACK_OFFSET;
  const shoulderHeightOffset =
    typeof options.shoulderHeightOffset === 'number'
      ? options.shoulderHeightOffset
      : DEFAULT_SHOULDER_HEIGHT_OFFSET;
  const elbowFlareOut =
    typeof options.elbowFlareOut === 'number' ? options.elbowFlareOut : DEFAULT_ELBOW_FLARE_OUT;
  const wristCuffOverlap =
    typeof options.wristCuffOverlap === 'number'
      ? options.wristCuffOverlap
      : DEFAULT_WRIST_CUFF_OVERLAP;
  const backsweepRad =
    typeof options.backsweepRad === 'number' ? options.backsweepRad : BAR_BACKSWEEP_RAD;
  const upsweepRad =
    typeof options.upsweepRad === 'number' ? options.upsweepRad : BAR_UPSWEEP_RAD;

  const ownedSharedGloveAssets = options.sharedGloveAssets ? null : createSharedFpvGloveAssets(THREE);
  const ownedSharedForearmAssets = options.sharedForearmAssets ? null : createSharedFpvForearmAssets(THREE);
  const sharedGloveAssets = options.sharedGloveAssets || ownedSharedGloveAssets;
  const sharedForearmAssets = options.sharedForearmAssets || ownedSharedForearmAssets;

  const dustEntries = [];
  const seenDustMats = new Set();
  const loamColor = new THREE.Color(TRAIL_LOAM_HEX);
  const sharedConfigBase = {
    shoulderWidth,
    shoulderBackOffset,
    shoulderHeightOffset,
    elbowFlareOut,
    wristCuffOverlap,
    backsweepRad,
    upsweepRad,
    sharedGloveAssets,
    sharedForearmAssets,
    forearmLocalAxis: options.forearmLocalAxis || null,
  };

  const leftArm = buildSingleArm(
    THREE,
    'left',
    Object.assign({}, sharedConfigBase, { gripPos: gripLeftPos }),
    dustEntries,
    seenDustMats
  );
  const rightArm = buildSingleArm(
    THREE,
    'right',
    Object.assign({}, sharedConfigBase, { gripPos: gripRightPos }),
    dustEntries,
    seenDustMats
  );

  group.add(leftArm.group);
  group.add(rightArm.group);

  // Preallocated zero-GC scratch math objects for update(dt, state)
  const _targetWorld = new THREE.Vector3();
  const _cuffWorld = new THREE.Vector3();
  const _aimDir = new THREE.Vector3();
  const _upRef = new THREE.Vector3(0, 1, 0);
  const _rightAxis = new THREE.Vector3();
  const _orthoUp = new THREE.Vector3();
  const _basisMat = new THREE.Matrix4();
  const _aimQuat = new THREE.Quaternion();
  const _invWristQuat = new THREE.Quaternion();
  const _eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
  const _quatOffset = new THREE.Quaternion();
  const _forwardNegZ = new THREE.Vector3(0, 0, -1);
  const _axisAlignQuat = new THREE.Quaternion();
  const _tempPos = new THREE.Vector3();
  const _localAimDir = new THREE.Vector3();
  const _localRestNegZ = new THREE.Vector3(0, 0, -1);
  const _clampAxis = new THREE.Vector3();
  const _clampQuat = new THREE.Quaternion();

  // Preallocated smoothed animation state (zero allocations per frame)
  const smooth = {
    frontBrake: 0,
    rearBrake: 0,
    frontTravel01: 0,
    pumpCompression: 0,
    landingImpact: 0,
    steerAngle: 0,
    leanAngle: 0,
    speedMs: 0,
    vibration: 0,
    thumbShift: 0,
    time: 0,
  };

  let currentDirtLevel = 0;

  /**
   * Aligns an arm's forearmPivot to point smoothly from its wrist cuff to targetPos,
   * clamping the wrist-to-forearm bend angle to a natural ±12° human ROM and applying
   * subtle forearm pronation/roll without gimbal glitches.
   */
  function alignForearmToTarget(arm, targetPos, rollOffsetRad) {
    // Cuff position in armGroup space
    _cuffWorld.copy(arm.cuffOffset).applyQuaternion(arm.wristPivot.quaternion).add(arm.wristPivot.position);

    // Direction vector from wrist cuff back-and-up toward elbow/shoulder
    _aimDir.subVectors(targetPos, _cuffWorld);
    if (_aimDir.lengthSq() < 1e-6) {
      _aimDir.set(arm.sign * 0.24, 0.20, -0.95).normalize();
    } else {
      _aimDir.normalize();
    }

    // Clamp wrist-to-forearm bend angle inside a natural ±12° cone around the glove's -Z axis
    _invWristQuat.copy(arm.wristPivot.quaternion).invert();
    _localAimDir.copy(_aimDir).applyQuaternion(_invWristQuat).normalize();
    const cosBend = clamp(_localAimDir.dot(_localRestNegZ), -1, 1);
    const bendAngle = Math.acos(cosBend);
    if (bendAngle > MAX_WRIST_BEND_RAD) {
      _clampAxis.crossVectors(_localRestNegZ, _localAimDir);
      if (_clampAxis.lengthSq() > 1e-8) {
        _clampAxis.normalize();
        _clampQuat.setFromAxisAngle(_clampAxis, MAX_WRIST_BEND_RAD);
        _localAimDir.copy(_localRestNegZ).applyQuaternion(_clampQuat);
        _aimDir.copy(_localAimDir).applyQuaternion(arm.wristPivot.quaternion).normalize();
      }
    }

    // Build orthonormal basis where -Z points along _aimDir (wrist -> elbow)
    // and +Y stays generally upward with subtle ergonomic roll.
    _forwardNegZ.copy(_aimDir).negate(); // +Z axis points from elbow toward wrist
    _rightAxis.crossVectors(_upRef, _forwardNegZ);
    if (_rightAxis.lengthSq() < 1e-6) {
      _rightAxis.set(1, 0, 0);
    } else {
      _rightAxis.normalize();
    }
    _orthoUp.crossVectors(_forwardNegZ, _rightAxis).normalize();

    _basisMat.makeBasis(_rightAxis, _orthoUp, _forwardNegZ);
    _aimQuat.setFromRotationMatrix(_basisMat);

    // Apply subtle forearm roll around its longitudinal axis (-Z)
    if (Math.abs(rollOffsetRad) > 1e-5) {
      _eulerScratch.set(0, 0, rollOffsetRad, 'YXZ');
      _quatOffset.setFromEuler(_eulerScratch);
      _aimQuat.multiply(_quatOffset);
    }

    // Support custom forearm local axis if a geometry module wasn't built along -Z
    if (Math.abs(arm.forearmAxis.z + 1) > 1e-4 || Math.abs(arm.forearmAxis.x) > 1e-4 || Math.abs(arm.forearmAxis.y) > 1e-4) {
      _axisAlignQuat.setFromUnitVectors(arm.forearmAxis, _forwardNegZ.set(0, 0, -1));
      _aimQuat.multiply(_axisAlignQuat);
    }

    // Convert aim orientation from armGroup space into wristPivot local space
    arm.forearmPivot.quaternion.multiplyQuaternions(_invWristQuat, _aimQuat);
  }

  /**
   * Updates all procedural riding animations for a single arm with zero allocations.
   */
  function updateSingleArm(arm, dt, isLeft, brakeAmt, rawShiftPulse, terrainChatter, vibAmp, compTotal, asymFlare, asymDrop) {
    const s = arm.sign;

    // 1. Subtle trail micro-vibration chatter at the wrist & grip (desynced L/R phases)
    const phaseOffset = isLeft ? 0.0 : 1.73;
    const hf1 = Math.sin(smooth.time * 47.0 + phaseOffset);
    const hf2 = Math.cos(smooth.time * 73.0 + phaseOffset * 1.3);
    const chatterY = hf1 * vibAmp * 0.0028;
    const chatterZ = hf2 * vibAmp * 0.0018;
    const chatterPitch = hf1 * vibAmp * 0.022;
    const chatterRoll = hf2 * vibAmp * 0.015;

    // Suspension compression drops the rider slightly closer to the bar and pitches wrists subtly
    const wristDropY = -compTotal * 0.010 + asymDrop * 0.004;
    const wristShiftZ = compTotal * 0.005;
    arm.wristPivot.position.set(
      arm.baseGripPos.x,
      arm.baseGripPos.y + wristDropY + chatterY,
      arm.baseGripPos.z + wristShiftZ + chatterZ
    );

    const wristPitch = -compTotal * 0.09 - asymDrop * 0.03 - brakeAmt * 0.04 + chatterPitch;
    const wristYaw = -s * smooth.steerAngle * 0.045;
    const wristRoll = -s * compTotal * 0.04 + chatterRoll;
    _eulerScratch.set(wristPitch, wristYaw, wristRoll, 'YXZ');
    _quatOffset.setFromEuler(_eulerScratch);
    arm.wristPivot.quaternion.multiplyQuaternions(arm.baseWristQuat, _quatOffset);

    // 2. Dynamic Elbow / Forearm Aim Target (Attack-position absorption + berm flare)
    // Counter-rotate shoulder/elbow target by handlebar steer so elbows stay anchored to rider's torso
    const rawTx = arm.baseTargetPos.x + s * (compTotal * 0.045 + asymFlare);
    const rawTy = arm.baseTargetPos.y - compTotal * 0.055 + asymDrop + chatterY * 0.5;
    const rawTz = arm.baseTargetPos.z + compTotal * 0.032 - Math.abs(asymFlare) * 0.28;
    const counterYaw = -smooth.steerAngle * 0.72;
    const cosY = Math.cos(counterYaw);
    const sinY = Math.sin(counterYaw);
    _targetWorld.set(
      rawTx * cosY + rawTz * sinY,
      rawTy,
      -rawTx * sinY + rawTz * cosY
    );
    const forearmRoll = s * (0.08 + compTotal * 0.07 + asymFlare * 0.45);
    alignForearmToTarget(arm, _targetWorld, forearmRoll);

    // 3. Brake Finger Squeeze (frontBrake -> left index, rearBrake -> right index)
    // Animates all 3 phalanges (proximal + middle + distal) smoothly onto the lever blade
    const p = arm.pivots;
    const br = arm.baseRot;
    const indexCurl = brakeAmt * 0.42 + terrainChatter * 0.025;
    if (p.indexPivot) {
      p.indexPivot.rotation.x = br.indexX + indexCurl;
    }
    if (p.indexMiddlePivot) {
      p.indexMiddlePivot.rotation.x = br.indexMiddleX + brakeAmt * 0.34;
    }
    if (p.indexDistalPivot) {
      p.indexDistalPivot.rotation.x = br.indexDistalX + brakeAmt * 0.30;
    }

    // 4. Grip Squeeze (middle/ring/pinky tighten subtly under heavy braking & rough terrain)
    const gripTighten = clamp01(brakeAmt * 0.55 + compTotal * 0.45 + terrainChatter * 0.5);
    const fingerCurl = gripTighten * 0.14;
    if (p.gripFingersPivot) {
      p.gripFingersPivot.rotation.x = br.gripFingersX + fingerCurl;
      if (p.ringPivot && p.ringPivot !== p.gripFingersPivot) p.ringPivot.rotation.x = br.ringX + fingerCurl * 0.95;
      if (p.pinkyPivot && p.pinkyPivot !== p.gripFingersPivot) p.pinkyPivot.rotation.x = br.pinkyX + fingerCurl * 0.85;
    } else {
      if (p.middlePivot) p.middlePivot.rotation.x = br.middleX + fingerCurl * 1.05;
      if (p.ringPivot) p.ringPivot.rotation.x = br.ringX + fingerCurl * 0.95;
      if (p.pinkyPivot) p.pinkyPivot.rotation.x = br.pinkyX + fingerCurl * 0.85;
    }

    // 5. Subtle Thumb Shift / Pedal Twitch
    const thumbTwitch =
      (isLeft ? 0.015 : 0.045) * rawShiftPulse +
      Math.sin(smooth.time * 6.5 + phaseOffset) * clamp01(smooth.speedMs / 18) * 0.018;
    if (p.thumbPivot) {
      p.thumbPivot.rotation.x = br.thumbX + thumbTwitch + gripTighten * 0.06;
      p.thumbPivot.rotation.z = br.thumbZ + s * thumbTwitch * 0.65;
    }

    // Optional elbow pivot micro-flex if exposed by FpvForearmGeometry
    if (arm.forearm && arm.forearm.elbowPivot && arm.forearm.elbowPivot.rotation) {
      arm.forearm.elbowPivot.rotation.x = -compTotal * 0.08 - asymDrop * 0.12;
    }
  }

  /**
   * Advances the procedural DH rider arms animation. Zero allocations per frame.
   *
   * @param {number} dt - Delta time in seconds
   * @param {object} [state] - Live riding telemetry state
   */
  function update(dt = 0.016, state = {}) {
    if (!group.visible) return;
    const safeDt = dt > 0 ? (dt > 0.05 ? 0.05 : dt) : 0.016;
    smooth.time += safeDt;

    const targetFrontBrake = clamp01(state.frontBrake || 0);
    const targetRearBrake = clamp01(state.rearBrake || 0);
    const targetFrontTravel = clamp01(state.frontTravel01 || 0);
    const targetPump = clamp01(state.pumpCompression || 0);
    const targetImpact = clamp01(state.landingImpact || 0);
    const targetSteer = clamp(state.steerAngle || 0, -0.85, 0.85);
    const targetLean = clamp(state.leanAngle || 0, -0.85, 0.85);
    const targetSpeed = Math.max(0, state.speedMs || 0);
    const targetVib = clamp01(
      typeof state.vibration === 'number'
        ? state.vibration
        : (targetSpeed / 22) * 0.55 + targetFrontTravel * 0.35 + targetImpact * 0.6
    );

    // Pedaling / gear shifting thumb twitch pulse
    const pedalWave = typeof state.pedalPhase === 'number' ? Math.abs(Math.sin(state.pedalPhase)) : 0;
    const shiftPulse = clamp01(
      (state.shiftPulse || state.shifting ? 1.0 : 0.0) + pedalWave * 0.35
    );

    // Snappy damping for brakes/impacts, organic damping for steering/lean
    smooth.frontBrake = damp(smooth.frontBrake, targetFrontBrake, 22.0, safeDt);
    smooth.rearBrake = damp(smooth.rearBrake, targetRearBrake, 22.0, safeDt);
    smooth.frontTravel01 = damp(smooth.frontTravel01, targetFrontTravel, 18.0, safeDt);
    smooth.pumpCompression = damp(smooth.pumpCompression, targetPump, 12.0, safeDt);
    smooth.landingImpact = damp(smooth.landingImpact, targetImpact, 20.0, safeDt);
    smooth.steerAngle = damp(smooth.steerAngle, targetSteer, 14.0, safeDt);
    smooth.leanAngle = damp(smooth.leanAngle, targetLean, 10.0, safeDt);
    smooth.speedMs = damp(smooth.speedMs, targetSpeed, 6.0, safeDt);
    smooth.vibration = damp(smooth.vibration, targetVib, 16.0, safeDt);
    smooth.thumbShift = damp(smooth.thumbShift, shiftPulse, 18.0, safeDt);

    // Combined suspension/pump/landing absorption factor (0..~1.35)
    const compTotal = clamp(
      smooth.frontTravel01 * 0.55 + smooth.pumpCompression * 0.45 + smooth.landingImpact * 0.72,
      0,
      1.35
    );

    // Speed-scaled high-frequency chatter amplitude
    const speedFactor = clamp01(smooth.speedMs / 20.0);
    const vibAmp = smooth.vibration * (0.35 + speedFactor * 0.65);
    const terrainChatter = clamp01(smooth.vibration * 0.7 + smooth.landingImpact * 0.5);

    // Asymmetric cornering lean / berm elbow flare:
    // Leaning left (+leanAngle) -> left arm tucks slightly down/in, right (outside) arm flares up/out
    const steerBlend = smooth.steerAngle * 0.55 + smooth.leanAngle * 0.75;
    const leftFlare = clamp(-steerBlend * 0.055, -0.032, 0.068);
    const rightFlare = clamp(steerBlend * 0.055, -0.032, 0.068);
    const leftDrop = clamp(-steerBlend * 0.022, -0.030, 0.030);
    const rightDrop = clamp(steerBlend * 0.022, -0.030, 0.030);

    updateSingleArm(
      leftArm,
      safeDt,
      true,
      smooth.frontBrake,
      smooth.thumbShift,
      terrainChatter,
      vibAmp,
      compTotal,
      leftFlare,
      leftDrop
    );
    updateSingleArm(
      rightArm,
      safeDt,
      false,
      smooth.rearBrake,
      smooth.thumbShift,
      terrainChatter,
      vibAmp,
      compTotal,
      rightFlare,
      rightDrop
    );
  }

  /**
   * Dynamically dusts glove backhands and forearm cuffs with alpine trail loam (0..1).
   * Zero allocations.
   */
  function setDirtLevel(level = 0) {
    const lv = clamp01(level);
    currentDirtLevel = lv;

    for (let i = 0; i < dustEntries.length; i++) {
      const entry = dustEntries[i];
      const w = lv * entry.weight;
      entry.mat.color.copy(entry.baseColor).lerp(loamColor, w);
      if (typeof entry.mat.roughness === 'number') {
        entry.mat.roughness = entry.baseRoughness + (0.94 - entry.baseRoughness) * w;
      }
      if (typeof entry.mat.metalness === 'number' && entry.baseMetalness > 0) {
        entry.mat.metalness = entry.baseMetalness * (1 - w * 0.85);
      }
    }

    // Forward to sub-modules if they expose their own dirt handler
    if (leftArm.glove && typeof leftArm.glove.setDirtLevel === 'function') {
      leftArm.glove.setDirtLevel(lv);
    }
    if (leftArm.forearm && typeof leftArm.forearm.setDirtLevel === 'function') {
      leftArm.forearm.setDirtLevel(lv);
    }
    if (rightArm.glove && typeof rightArm.glove.setDirtLevel === 'function') {
      rightArm.glove.setDirtLevel(lv);
    }
    if (rightArm.forearm && typeof rightArm.forearm.setDirtLevel === 'function') {
      rightArm.forearm.setDirtLevel(lv);
    }
  }

  /**
   * Disposes child glove and forearm resources and clears references.
   */
  function dispose() {
    if (leftArm.glove && typeof leftArm.glove.dispose === 'function') leftArm.glove.dispose();
    if (leftArm.forearm && typeof leftArm.forearm.dispose === 'function') leftArm.forearm.dispose();
    if (rightArm.glove && typeof rightArm.glove.dispose === 'function') rightArm.glove.dispose();
    if (rightArm.forearm && typeof rightArm.forearm.dispose === 'function') rightArm.forearm.dispose();
    if (ownedSharedGloveAssets && typeof ownedSharedGloveAssets.dispose === 'function') {
      ownedSharedGloveAssets.dispose();
    }
    if (ownedSharedForearmAssets && typeof ownedSharedForearmAssets.dispose === 'function') {
      ownedSharedForearmAssets.dispose();
    }
    seenDustMats.clear();
    dustEntries.length = 0;
  }

  // Run one initial pose solve so the rig renders naturally even before the first tick
  _tempPos.copy(leftArm.baseTargetPos);
  alignForearmToTarget(leftArm, _tempPos, leftArm.sign * 0.10);
  _tempPos.copy(rightArm.baseTargetPos);
  alignForearmToTarget(rightArm, _tempPos, rightArm.sign * 0.10);

  return {
    group,
    leftArm,
    rightArm,
    update,
    setDirtLevel,
    dispose,
    get dirtLevel() {
      return currentDirtLevel;
    },
  };
}
