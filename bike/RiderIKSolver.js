// =============================================================================
// RiderIKSolver.js — APEX DH-29 v34
// Analytical 2-Bone Law-of-Cosines Arm & Leg IK + Real Pedaling & Braking Solver
//
// Standing constraints:
//   - 100% offline ES module (no external imports; receives THREE namespace)
//   - ZERO per-frame allocations inside solve() / reset()
//
// Coordinate & Bone-Local Axis Conventions (verified against RiderLegsModule.js
// & RiderArmsModule.js):
//   - Space: Y-up, +Z forward, +X rider left (side = +1), -X rider right (side = -1).
//   - legsGroup: direct child of riderGroup (bikeRoot / riderGroup local space).
//     * thighGroup: local +Y spans hip (0) -> knee (thighLen);
//                   local -Z faces ANTERIOR (quad / shorts front), +Z posterior,
//                   +X rider left (lateral side panels / zip pocket).
//     * shinGroup:  local +Y spans knee (0) -> ankle (shinLen);
//                   local -Z faces ANTERIOR (tibia / carbon shin guard),
//                   +Z posterior (gastrocnemius calf swell).
//     * kneeGroup:  local +Z faces FORWARD (patella cup / knee guard);
//                   local +Y points upward along knee bisector (hip -> ankle).
//     * shoeGroup:  world/riderGroup axes + footPitch around local X;
//                   positioned at ankle + (0, baseShoeOffsetY, baseShoeOffsetZ).
//   - armsGroup: child of torsoGroup (which is a child of bodyPivot).
//     * upperArmGroup: local +Y spans shoulder (0) -> elbow (upperArmLen).
//     * forearmGroup:  local +Y spans elbow (0) -> hand (forearmLen).
//     * elbowGroup:    positioned at solved elbow; child guardOrientGroup bakes
//                      the rest bisector quat, so elbowGroup tracks the delta
//                      from initBisector -> liveBisector.
//     * handGroup:     locked directly to grip target in torsoGroup local space.
//                      Child IndexBrakeFingerL / IndexBrakeFingerR pivots around
//                      its MCP knuckle (-s * 0.027, 0.018, 0.016) on brake pull.
// =============================================================================

const EPS = 1e-6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Finds the first child object whose name matches `prefix` (used to locate
 * IndexBrakeFingerL / IndexBrakeFingerR without mutating module builders).
 */
function findByNamePrefix(root, prefix) {
  if (!root) return null;
  let found = null;
  root.traverse((obj) => {
    if (!found && typeof obj.name === 'string' && obj.name.startsWith(prefix)) {
      found = obj;
    }
  });
  return found;
}

/**
 * Creates an analytical 2-bone arm & leg IK solver with real 360-degree
 * pedaling ankling, MTB elbows-out posture, and 1-finger brake lever curl.
 *
 * @param {object} THREE - Three.js module namespace
 * @param {object} riderParts - { riderGroup, bodyPivot, torsoGroup, legsGroup, legRigs, armRigs, baseBodyPos }
 * @returns {{ solve(dt: number, state: object, anchors: object, motion?: object): void, reset(): void }}
 */
export function createRiderIKSolver(THREE, riderParts) {
  const {
    bodyPivot = null,
    torsoGroup = null,
    legRigs = [],
    armRigs = [],
    baseBodyPos = null,
  } = riderParts || {};

  // ---------------------------------------------------------------------------
  // Pre-allocated Scratch Math (ZERO allocations inside solve() / reset())
  // ---------------------------------------------------------------------------
  const _up = new THREE.Vector3(0, 1, 0);
  const _hip = new THREE.Vector3();
  const _ankle = new THREE.Vector3();
  const _knee = new THREE.Vector3();
  const _shoulder = new THREE.Vector3();
  const _gripLocal = new THREE.Vector3();
  const _elbow = new THREE.Vector3();

  const _toTarget = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const _clampedEnd = new THREE.Vector3();
  const _pole = new THREE.Vector3();
  const _bend = new THREE.Vector3();
  const _fallbackAxis = new THREE.Vector3();

  const _upperDir = new THREE.Vector3();
  const _foreDir = new THREE.Vector3();
  const _bisector = new THREE.Vector3();
  const _toElbowDir = new THREE.Vector3();

  const _xAxis = new THREE.Vector3();
  const _yAxis = new THREE.Vector3();
  const _zAxis = new THREE.Vector3();
  const _basisMat = new THREE.Matrix4();
  const _qTemp = new THREE.Quaternion();
  const _qHandSteer = new THREE.Quaternion();
  const _invBodyQuat = new THREE.Quaternion();
  const _invTorsoQuat = new THREE.Quaternion();

  // Origin fallback for baseBodyPos
  const _baseBody = baseBodyPos
    ? new THREE.Vector3(baseBodyPos.x, baseBodyPos.y, baseBodyPos.z)
    : bodyPivot
      ? bodyPivot.position.clone()
      : new THREE.Vector3(0, 1.04, -0.27);

  // ---------------------------------------------------------------------------
  // Precomputed Per-Leg Rest Data (hips in bodyPivot/torsoGroup local space)
  // ---------------------------------------------------------------------------
  const legCache = legRigs.map((rig) => {
    const baseHip = rig.baseHip ? rig.baseHip.clone() : new THREE.Vector3(rig.side * 0.112, 0.968, -0.33);
    const baseKnee = rig.baseKnee ? rig.baseKnee.clone() : new THREE.Vector3(rig.side * 0.156, 0.70, -0.05);
    const baseAnkle = rig.baseAnkle ? rig.baseAnkle.clone() : new THREE.Vector3(rig.side * 0.140, 0.405, -0.21);

    const hipLocalOffset = baseHip.clone().sub(_baseBody);
    const thighLen = rig.thighLen || baseHip.distanceTo(baseKnee);
    const shinLen = rig.shinLen || baseKnee.distanceTo(baseAnkle);
    const baseShoeOffsetY = typeof rig.baseShoeOffsetY === 'number' ? rig.baseShoeOffsetY : -0.052;
    const baseShoeOffsetZ = typeof rig.baseShoeOffsetZ === 'number' ? rig.baseShoeOffsetZ : 0;
    const baseFootPitch = typeof rig.baseFootPitch === 'number' ? rig.baseFootPitch : (rig.footPitch ?? -0.075);

    const initThighQuat = rig.thighGroup ? rig.thighGroup.quaternion.clone() : new THREE.Quaternion();
    const initKneeQuat = rig.kneeGroup ? rig.kneeGroup.quaternion.clone() : new THREE.Quaternion();
    const initShinQuat = rig.shinGroup ? rig.shinGroup.quaternion.clone() : new THREE.Quaternion();
    const initShoePos = rig.shoeGroup ? rig.shoeGroup.position.clone() : new THREE.Vector3();
    const initShoeRotX = rig.shoeGroup ? rig.shoeGroup.rotation.x : baseFootPitch;

    return {
      rig,
      side: rig.side || 1,
      crankPhase: rig.crankPhase || 0,
      baseHip,
      baseKnee,
      baseAnkle,
      hipLocalOffset,
      thighLen,
      shinLen,
      dMin: Math.abs(thighLen - shinLen) + 0.02,
      dMax: (thighLen + shinLen) * 0.992,
      baseShoeOffsetY,
      baseShoeOffsetZ,
      baseFootPitch,
      initThighQuat,
      initKneeQuat,
      initShinQuat,
      initShoePos,
      initShoeRotX,
    };
  });

  // ---------------------------------------------------------------------------
  // Precomputed Per-Arm Rest Data + Cached Index Brake Finger & Wrist Cuff
  // ---------------------------------------------------------------------------
  const armCache = armRigs.map((rig) => {
    const side = rig.side || 1;
    const shoulderPos = rig.shoulderPos
      ? rig.shoulderPos.clone()
      : rig.baseShoulder
        ? rig.baseShoulder.clone()
        : new THREE.Vector3(side * 0.194, 0.264, 0.260);
    const baseElbow = rig.baseElbow
      ? rig.baseElbow.clone()
      : new THREE.Vector3(side * 0.405, 0.115, 0.335);
    const baseHand = rig.baseHand
      ? rig.baseHand.clone()
      : new THREE.Vector3(side * 0.335, 0.005, 0.538);

    const upperArmLen = rig.upperArmLen || shoulderPos.distanceTo(baseElbow);
    const forearmLen = rig.forearmLen || baseElbow.distanceTo(baseHand);

    const initUpperDir = new THREE.Vector3().subVectors(baseElbow, shoulderPos).normalize();
    const initForeDir = new THREE.Vector3().subVectors(baseHand, baseElbow).normalize();
    const initBisector = new THREE.Vector3().addVectors(initUpperDir, initForeDir).normalize();
    const initElbowBisectorInvQuat = new THREE.Quaternion()
      .setFromUnitVectors(_up, initBisector)
      .invert();

    const initUpperQuat = rig.upperArmGroup ? rig.upperArmGroup.quaternion.clone() : new THREE.Quaternion();
    const initElbowQuat = rig.elbowGroup ? rig.elbowGroup.quaternion.clone() : new THREE.Quaternion();
    const initForeQuat = rig.forearmGroup ? rig.forearmGroup.quaternion.clone() : new THREE.Quaternion();
    const initHandQuat = rig.handGroup ? rig.handGroup.quaternion.clone() : new THREE.Quaternion();

    // Locate 1-finger brake lever finger inside handGroup (IndexBrakeFingerL / IndexBrakeFingerR)
    const indexFinger = findByNamePrefix(rig.handGroup, 'IndexBrakeFinger');
    const fingerPivotY = 0.018;
    const fingerPivotZ = 0.016;
    const initFingerPos = indexFinger ? indexFinger.position.clone() : new THREE.Vector3();
    const initFingerRotX = indexFinger ? indexFinger.rotation.x : 0;
    const initFingerRotY = indexFinger ? indexFinger.rotation.y : 0;

    // Locate neoprene wrist cuff group (first child of handGroup in RiderArmsModule.js)
    const wristGroup = rig.handGroup && rig.handGroup.children && rig.handGroup.children.length > 0
      ? rig.handGroup.children[0]
      : null;
    const initWristPos = wristGroup ? wristGroup.position.clone() : new THREE.Vector3();
    const initWristQuat = wristGroup ? wristGroup.quaternion.clone() : new THREE.Quaternion();

    return {
      rig,
      side,
      shoulderPos,
      baseElbow,
      baseHand,
      upperArmLen,
      forearmLen,
      dMin: Math.abs(upperArmLen - forearmLen) + 0.02,
      dMax: (upperArmLen + forearmLen) * 0.992,
      initElbowBisectorInvQuat,
      initUpperQuat,
      initElbowQuat,
      initForeQuat,
      initHandQuat,
      indexFinger,
      fingerPivotY,
      fingerPivotZ,
      initFingerPos,
      initFingerRotX,
      initFingerRotY,
      wristGroup,
      initWristPos,
      initWristQuat,
    };
  });

  // Smoothed brake curl state for responsive independent front/rear hydraulic lever feel
  let smoothedBrake = 0;
  let smoothedBrakeL = 0;
  let smoothedBrakeR = 0;

  // ---------------------------------------------------------------------------
  // Helper: Analytical 2-Bone Law-of-Cosines Solver (zero allocations)
  // Writes solved mid-joint into `outMid` and clamped end into `outEnd`.
  // ---------------------------------------------------------------------------
  function solveTwoBone(root, target, l1, l2, dMin, dMax, poleDir, outMid, outEnd) {
    _toTarget.subVectors(target, root);
    let rawDist = _toTarget.length();
    if (rawDist < EPS) {
      _dir.set(0, -1, 0);
      rawDist = 1;
    } else {
      _dir.copy(_toTarget).multiplyScalar(1 / rawDist);
    }

    const d = clamp(rawDist, dMin, dMax);
    outEnd.copy(root).addScaledVector(_dir, d);

    // Law of cosines: projection `a` along root -> end, perpendicular height `h`
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const hSq = l1 * l1 - a * a;
    const h = hSq > 0 ? Math.sqrt(hSq) : 0;

    // Project pole vector orthogonal to bone axis `_dir`
    const poleDot = poleDir.dot(_dir);
    _bend.copy(poleDir).addScaledVector(_dir, -poleDot);
    const bendLen = _bend.length();
    if (bendLen < 1e-4) {
      // Degenerate pole collinear with limb axis — pick stable perpendicular
      _fallbackAxis.set(Math.abs(_dir.z) < 0.9 ? 0 : 1, 0, Math.abs(_dir.z) < 0.9 ? 1 : 0);
      _bend.crossVectors(_dir, _fallbackAxis).normalize();
    } else {
      _bend.multiplyScalar(1 / bendLen);
    }

    outMid.copy(root)
      .addScaledVector(_dir, a)
      .addScaledVector(_bend, h);
  }

  /**
   * Orients a bone group whose local +Y points along `boneDir` and whose
   * local +Z is aligned with `zHint` (orthogonalized against `boneDir`).
   * Zero allocations; guarantees det = +1 right-handed orthonormal frame.
   */
  function orientBoneYZ(group, boneDir, zHint) {
    _yAxis.copy(boneDir).normalize();
    const zDot = zHint.dot(_yAxis);
    _zAxis.copy(zHint).addScaledVector(_yAxis, -zDot);
    const zLen = _zAxis.length();
    if (zLen < 1e-4) {
      _fallbackAxis.set(0, 0, 1);
      if (Math.abs(_yAxis.z) > 0.9) _fallbackAxis.set(1, 0, 0);
      _zAxis.crossVectors(_fallbackAxis, _yAxis).normalize();
    } else {
      _zAxis.multiplyScalar(1 / zLen);
    }
    _xAxis.crossVectors(_yAxis, _zAxis).normalize();
    _basisMat.makeBasis(_xAxis, _yAxis, _zAxis);
    group.quaternion.setFromRotationMatrix(_basisMat);
  }

  /**
   * Transforms a point from `bodyPivot`/`torsoGroup` local space into
   * `riderGroup` space (zero allocations, independent of stale matrixWorld).
   */
  function torsoLocalToRider(localPt, outPt) {
    outPt.copy(localPt);
    if (torsoGroup) {
      outPt.applyQuaternion(torsoGroup.quaternion).add(torsoGroup.position);
    }
    if (bodyPivot) {
      outPt.applyQuaternion(bodyPivot.quaternion).add(bodyPivot.position);
    }
    return outPt;
  }

  /**
   * Transforms a point from `riderGroup` space into `torsoGroup` local space
   * (zero allocations, independent of stale matrixWorld).
   */
  function riderToTorsoLocal(riderPt, outPt) {
    outPt.copy(riderPt);
    if (bodyPivot) {
      _invBodyQuat.copy(bodyPivot.quaternion).invert();
      outPt.sub(bodyPivot.position).applyQuaternion(_invBodyQuat);
    }
    if (torsoGroup) {
      _invTorsoQuat.copy(torsoGroup.quaternion).invert();
      outPt.sub(torsoGroup.position).applyQuaternion(_invTorsoQuat);
    }
    return outPt;
  }

  // ---------------------------------------------------------------------------
  // Main Per-Frame Analytical IK Solve
  // ---------------------------------------------------------------------------
  function solve(dt, state, anchors, motion) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0.001), 0.1);
    const pedalActive = clamp01(state && typeof state.pedal === 'number' ? state.pedal : 0);
    const baseBrakeFallback = clamp01(
      motion && typeof motion.brakePull01 === 'number'
        ? motion.brakePull01
        : state && typeof state.brake === 'number'
          ? state.brake
          : 0
    );
    const brakeLTarget = clamp01(
      anchors && typeof anchors.brakeL === 'number' && Number.isFinite(anchors.brakeL)
        ? anchors.brakeL
        : baseBrakeFallback
    );
    const brakeRTarget = clamp01(
      anchors && typeof anchors.brakeR === 'number' && Number.isFinite(anchors.brakeR)
        ? anchors.brakeR
        : baseBrakeFallback
    );
    const brakeAlpha = 1 - Math.exp(-safeDt * 18);
    smoothedBrakeL += (brakeLTarget - smoothedBrakeL) * brakeAlpha;
    smoothedBrakeR += (brakeRTarget - smoothedBrakeR) * brakeAlpha;
    smoothedBrake = Math.max(smoothedBrakeL, smoothedBrakeR);

    const kneeFlare = motion && typeof motion.kneeFlare === 'number' ? motion.kneeFlare : 0;
    const elbowFlare = motion && typeof motion.elbowFlare === 'number' ? motion.elbowFlare : 0;
    const pumpSquat = motion && typeof motion.pumpSquat01 === 'number' ? motion.pumpSquat01 : 0;
    const impactComp = motion && typeof motion.impactCompression === 'number' ? motion.impactCompression : 0;
    const crankAngle = anchors && typeof anchors.crankAngle === 'number' ? anchors.crankAngle : 0;
    const steerAngle = anchors && typeof anchors.steerAngle === 'number' ? anchors.steerAngle : 0;
    const heelDropOverride = motion && typeof motion.heelDropRad === 'number' ? motion.heelDropRad : null;

    // -------------------------------------------------------------------------
    // 1. EXACT 2-BONE LEG IK + 360° PEDALING ANKLING (in riderGroup space)
    // -------------------------------------------------------------------------
    for (let i = 0; i < legCache.length; i++) {
      const lc = legCache[i];
      const rig = lc.rig;
      const isLeft = lc.side > 0;

      // Live hip position transformed through bodyPivot + torsoGroup
      torsoLocalToRider(lc.hipLocalOffset, _hip);

      // Target ankle position from live rotating/leveling pedal anchor
      // (pedalAnchor is the pedal TOP surface; subtract baseShoeOffset so shoeGroup lands flush)
      const pedalAnchor = anchors ? (isLeft ? anchors.pedalLPos : anchors.pedalRPos) : null;
      if (pedalAnchor) {
        _ankle.set(
          pedalAnchor.x,
          pedalAnchor.y - lc.baseShoeOffsetY,
          pedalAnchor.z - lc.baseShoeOffsetZ
        );
      } else {
        _ankle.copy(lc.baseAnkle);
      }

      // Anatomical forward (+Z) + outward (side * X) knee pole vector.
      // Opens naturally under deep crouch/pump/impact; tracks tighter on sprint.
      const outBias = clamp(
        0.16 + kneeFlare * 0.35 + pumpSquat * 0.14 + impactComp * 0.12 - pedalActive * 0.08,
        0.04,
        0.65
      );
      _pole.set(lc.side * outBias, 0.24, 1.0).normalize();

      solveTwoBone(
        _hip,
        _ankle,
        lc.thighLen,
        lc.shinLen,
        lc.dMin,
        lc.dMax,
        _pole,
        _knee,
        _clampedEnd
      );

      // Thigh bone direction: hip -> knee
      _upperDir.subVectors(_knee, _hip).normalize();
      // Shin bone direction: knee -> clamped ankle
      _foreDir.subVectors(_clampedEnd, _knee).normalize();

      // IMPORTANT (verified in RiderLegsModule.js):
      // Under downward +Y, local -Z faces ANTERIOR (quad / shorts pockets / carbon shin guard).
      // Therefore local +Z must face POSTERIOR (opposite the knee pole vector).
      _zAxis.copy(_pole).negate();

      if (rig.thighGroup) {
        rig.thighGroup.position.copy(_hip);
        orientBoneYZ(rig.thighGroup, _upperDir, _zAxis);
      }

      if (rig.shinGroup) {
        rig.shinGroup.position.copy(_knee);
        orientBoneYZ(rig.shinGroup, _foreDir, _zAxis);
      }

      // Knee group: local +Z faces FORWARD (patella cup), local +Y points upward along leg bisector
      if (rig.kneeGroup) {
        rig.kneeGroup.position.copy(_knee);
        _bisector.subVectors(_hip, _clampedEnd); // upward knee axis (hip - ankle)
        if (_bisector.lengthSq() < EPS) _bisector.set(0, 1, 0);
        orientBoneYZ(rig.kneeGroup, _bisector, _pole);
      }

      // Dynamic Ankle & Shoe Alignment (planted flush on pedalLPos / pedalRPos)
      if (rig.shoeGroup) {
        rig.shoeGroup.position.set(
          _ankle.x,
          _ankle.y + lc.baseShoeOffsetY,
          _ankle.z + lc.baseShoeOffsetZ
        );

        // Pedaling ankling: -0.14 rad heel drop at top/power stroke, +0.10 rad toe point at BDC
        const phase = crankAngle + lc.crankPhase;
        const pedalPitch = -0.02 + Math.sin(phase) * 0.12;

        // Downhill coasting / braking: pro DH heels-dropped attack stance (-0.12..-0.24 rad)
        // Negative rotation.x drops the heel; guard against accidentally positive values.
        const hd = heelDropOverride !== null && heelDropOverride > 0.01
          ? -heelDropOverride
          : heelDropOverride;
        const coastPitch = hd !== null
          ? clamp(hd, -0.32, 0.12)
          : clamp(-0.12 - smoothedBrake * 0.10 - pumpSquat * 0.02, -0.24, -0.12);

        rig.shoeGroup.rotation.x = coastPitch + (pedalPitch - coastPitch) * pedalActive;
      }
    }

    // -------------------------------------------------------------------------
    // 2. EXACT 2-BONE ARM IK LOCKED TO LIVE GRIPS (in torsoGroup local space)
    // -------------------------------------------------------------------------
    for (let i = 0; i < armCache.length; i++) {
      const ac = armCache[i];
      const rig = ac.rig;
      const isLeft = ac.side > 0;

      _shoulder.copy(ac.shoulderPos);

      // Transform live handlebar grip anchor into torsoGroup local space
      const gripAnchor = anchors ? (isLeft ? anchors.gripLPos : anchors.gripRPos) : null;
      if (gripAnchor) {
        riderToTorsoLocal(gripAnchor, _gripLocal);
      } else {
        _gripLocal.copy(ac.baseHand);
      }

      // Authentic MTB elbows-out & slightly raised pole vector
      _pole.set(ac.side * (0.85 + elbowFlare), 0.18, -0.45).normalize();

      solveTwoBone(
        _shoulder,
        _gripLocal,
        ac.upperArmLen,
        ac.forearmLen,
        ac.dMin,
        ac.dMax,
        _pole,
        _elbow,
        _clampedEnd
      );

      _upperDir.subVectors(_elbow, _shoulder).normalize();
      _foreDir.subVectors(_clampedEnd, _elbow).normalize();

      // Orient upper arm (+Y: shoulder -> elbow, +Z aligned smoothly with outward pole)
      if (rig.upperArmGroup) {
        rig.upperArmGroup.position.copy(_shoulder);
        orientBoneYZ(rig.upperArmGroup, _upperDir, _pole);
      }

      // Orient forearm (+Y: elbow -> grip, +Z aligned smoothly with outward pole)
      if (rig.forearmGroup) {
        rig.forearmGroup.position.copy(_elbow);
        orientBoneYZ(rig.forearmGroup, _foreDir, _pole);
      }

      // Place elbow guard at solved elbow & align with live outer-rear bisector
      // (multiplies by inv init bisector so baked guardOrientGroup is never double-rotated)
      if (rig.elbowGroup) {
        rig.elbowGroup.position.copy(_elbow);
        _bisector.addVectors(_upperDir, _foreDir);
        if (_bisector.lengthSq() < EPS) {
          _bisector.set(0, -1, 0);
        } else {
          _bisector.normalize();
        }
        _qTemp.setFromUnitVectors(_up, _bisector);
        rig.elbowGroup.quaternion.multiplyQuaternions(_qTemp, ac.initElbowBisectorInvQuat);
      }

      // Lock hand/glove strictly onto live handlebar grip + sync rotation with steering
      if (rig.handGroup) {
        rig.handGroup.position.copy(_gripLocal);
        _qHandSteer.setFromAxisAngle(_up, steerAngle);
        if (bodyPivot) {
          _invBodyQuat.copy(bodyPivot.quaternion).invert();
          _qHandSteer.premultiply(_invBodyQuat);
        }
        if (torsoGroup) {
          _invTorsoQuat.copy(torsoGroup.quaternion).invert();
          _qHandSteer.premultiply(_invTorsoQuat);
        }
        _qTemp.multiplyQuaternions(_qHandSteer, ac.initHandQuat);
        rig.handGroup.quaternion.copy(_qTemp);

        // Keep neoprene wrist cuff pointing seamlessly toward live elbow
        if (ac.wristGroup) {
          _toElbowDir.subVectors(_elbow, _gripLocal);
          if (_toElbowDir.lengthSq() > EPS) {
            _toElbowDir.normalize();
            ac.wristGroup.position.copy(_toElbowDir).multiplyScalar(0.056);
            ac.wristGroup.quaternion.setFromUnitVectors(_up, _toElbowDir);
          }
        }
      }

      // -----------------------------------------------------------------------
      // 3. LIVE 1-FINGER BRAKE LEVER PULL ANIMATION (~0.28 rad inward curl, L/R independent)
      // -----------------------------------------------------------------------
      if (ac.indexFinger) {
        const fingerBrake = isLeft ? smoothedBrakeL : smoothedBrakeR;
        const curlAngle = fingerBrake * 0.28;
        const c = Math.cos(curlAngle);
        const sn = Math.sin(curlAngle);
        const ky = ac.fingerPivotY;
        const kz = ac.fingerPivotZ;

        ac.indexFinger.rotation.x = ac.initFingerRotX + curlAngle;
        ac.indexFinger.rotation.y = ac.initFingerRotY - ac.side * fingerBrake * 0.10;
        ac.indexFinger.position.set(
          ac.initFingerPos.x,
          ac.initFingerPos.y + ky - (ky * c - kz * sn),
          ac.initFingerPos.z + kz - (ky * sn + kz * c)
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Clean Reset to Neutral Rest Pose
  // ---------------------------------------------------------------------------
  function reset() {
    smoothedBrake = 0;
    smoothedBrakeL = 0;
    smoothedBrakeR = 0;

    for (let i = 0; i < legCache.length; i++) {
      const lc = legCache[i];
      const rig = lc.rig;
      if (rig.thighGroup) {
        rig.thighGroup.position.copy(lc.baseHip);
        rig.thighGroup.quaternion.copy(lc.initThighQuat);
      }
      if (rig.kneeGroup) {
        rig.kneeGroup.position.copy(lc.baseKnee);
        rig.kneeGroup.quaternion.copy(lc.initKneeQuat);
      }
      if (rig.shinGroup) {
        rig.shinGroup.position.copy(lc.baseKnee);
        rig.shinGroup.quaternion.copy(lc.initShinQuat);
      }
      if (rig.shoeGroup) {
        rig.shoeGroup.position.copy(lc.initShoePos);
        rig.shoeGroup.rotation.x = lc.initShoeRotX;
      }
    }

    for (let i = 0; i < armCache.length; i++) {
      const ac = armCache[i];
      const rig = ac.rig;
      if (rig.upperArmGroup) {
        rig.upperArmGroup.position.copy(ac.shoulderPos);
        rig.upperArmGroup.quaternion.copy(ac.initUpperQuat);
      }
      if (rig.elbowGroup) {
        rig.elbowGroup.position.copy(ac.baseElbow);
        rig.elbowGroup.quaternion.copy(ac.initElbowQuat);
      }
      if (rig.forearmGroup) {
        rig.forearmGroup.position.copy(ac.baseElbow);
        rig.forearmGroup.quaternion.copy(ac.initForeQuat);
      }
      if (rig.handGroup) {
        rig.handGroup.position.copy(ac.baseHand);
        rig.handGroup.quaternion.copy(ac.initHandQuat);
      }
      if (ac.wristGroup) {
        ac.wristGroup.position.copy(ac.initWristPos);
        ac.wristGroup.quaternion.copy(ac.initWristQuat);
      }
      if (ac.indexFinger) {
        ac.indexFinger.position.copy(ac.initFingerPos);
        ac.indexFinger.rotation.x = ac.initFingerRotX;
        ac.indexFinger.rotation.y = ac.initFingerRotY;
      }
    }
  }

  return { solve, reset };
}
