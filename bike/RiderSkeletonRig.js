/**
 * RiderSkeletonRig.js — APEX DH-29 v34
 * Living, breathing, high-impact procedural rider full-body kinematics rig.
 *
 * 100% offline ES module, ZERO per-frame allocations inside update().
 * Coordinate system: Y-up, +Z forward, +X rider left, -X rider right (meters).
 *
 * Export contract:
 *   export function createRiderSkeletonRig(THREE, riderParts)
 *   where riderParts = { riderGroup, bodyPivot, torsoGroup, headGroup, baseBodyPos }
 *   returns { update(dt, state, outMotion), reset() }
 *
 * outMotion (optional pre-allocated scratch object for RiderIKSolver):
 *   {
 *     pedalStand01,
 *     sprintRockX,
 *     heelDropRad,
 *     kneeFlare,
 *     elbowFlare,
 *     impactCompression,
 *     pumpSquat01,
 *     brakePull01,
 *   }
 */

const TWO_PI = Math.PI * 2;

// 2nd-order mass-spring-damper tuning constants
const BODY_Y_STIFFNESS = 115.0;
const BODY_Y_DAMPING = 15.0;

const BODY_Z_STIFFNESS = 95.0;
const BODY_Z_DAMPING = 14.0;

const BODY_X_STIFFNESS = 105.0;
const BODY_X_DAMPING = 14.0;

const HEAD_PITCH_STIFFNESS = 130.0;
const HEAD_PITCH_DAMPING = 16.0;

const TORSO_PITCH_STIFFNESS = 98.0;
const TORSO_PITCH_DAMPING = 13.5;

const TORSO_ROLL_STIFFNESS = 102.0;
const TORSO_ROLL_DAMPING = 13.8;

const TORSO_YAW_STIFFNESS = 88.0;
const TORSO_YAW_DAMPING = 12.5;

const BASE_BREATH_HZ = 0.38;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Creates a zero-allocation procedural rider skeleton rig driving bodyPivot,
 * torsoGroup, and headGroup through 6 layered kinematic systems.
 *
 * @param {object} THREE - Three.js namespace (kept in signature for contract compatibility).
 * @param {object} riderParts - { riderGroup, bodyPivot, torsoGroup, headGroup, baseBodyPos }
 * @returns {{ update(dt: number, state?: object, outMotion?: object): object, reset(): void }}
 */
export function createRiderSkeletonRig(THREE, riderParts = {}) {
  const bodyPivot = riderParts?.bodyPivot ?? null;
  const torsoGroup = riderParts?.torsoGroup ?? null;
  const headGroup = riderParts?.headGroup ?? null;

  // Capture base resting offsets once at initialization (zero-alloc at runtime)
  const bpPos = riderParts?.baseBodyPos ?? bodyPivot?.position ?? null;
  const baseBodyX = finiteOr(bpPos?.x, 0);
  const baseBodyY = finiteOr(bpPos?.y, 0.90);
  const baseBodyZ = finiteOr(bpPos?.z, -0.24);

  const baseHeadRotX = finiteOr(headGroup?.rotation?.x, 0.09);
  const baseHeadRotY = finiteOr(headGroup?.rotation?.y, 0);
  const baseHeadRotZ = finiteOr(headGroup?.rotation?.z, 0);

  const baseTorsoRotX = finiteOr(torsoGroup?.rotation?.x, 0);
  const baseTorsoRotY = finiteOr(torsoGroup?.rotation?.y, 0);
  const baseTorsoRotZ = finiteOr(torsoGroup?.rotation?.z, 0);

  // Reusable internal fallback scratch object when caller omits outMotion
  const _defaultMotion = {
    pedalStand01: 0,
    sprintRockX: 0,
    heelDropRad: 0,
    kneeFlare: 0,
    elbowFlare: 0,
    impactCompression: 0,
    pumpSquat01: 0,
    brakePull01: 0,
  };

  // --- Layer 1: Mass-Spring-Damper translational states ---
  let bodyY = 0;
  let bodyYVel = 0;
  let bodyZ = 0;
  let bodyZVel = 0;
  let bodyX = 0;
  let bodyXVel = 0;

  // --- Rotational spring states ---
  let torsoPitch = 0;
  let torsoPitchVel = 0;
  let torsoRoll = 0;
  let torsoRollVel = 0;
  let torsoYaw = 0;
  let torsoYawVel = 0;

  let headPitch = 0;
  let headPitchVel = 0;
  let headYaw = 0;
  let headRoll = 0;

  // --- Layer 2: Standing sprint pedaling blend ---
  let pedalStand01 = 0;
  let fallbackCrankAngle = 0;

  // --- Layer 3: Pump squat & release event tracking ---
  let pumpSquat01 = 0;
  let _prevPumpSeq = 0;
  let _prevPumpBoostBool = false;

  // --- Impact edge detector for sharp landing/bottom-out impulses ---
  let _prevImpact = 0;
  let _prevBottomOut = 0;
  let _wasAirborne = false;

  // --- Layer 4/5/6 smoothed auxiliary states ---
  let brakePull01 = 0;
  let manualBlend01 = 0;
  let airTuck01 = 0;
  let breathPhase = 0;
  let scanPhase = 0;

  function reset() {
    bodyY = 0;
    bodyYVel = 0;
    bodyZ = 0;
    bodyZVel = 0;
    bodyX = 0;
    bodyXVel = 0;

    torsoPitch = 0;
    torsoPitchVel = 0;
    torsoRoll = 0;
    torsoRollVel = 0;
    torsoYaw = 0;
    torsoYawVel = 0;

    headPitch = 0;
    headPitchVel = 0;
    headYaw = 0;
    headRoll = 0;

    pedalStand01 = 0;
    fallbackCrankAngle = 0;
    pumpSquat01 = 0;
    _prevPumpSeq = 0;
    _prevPumpBoostBool = false;

    _prevImpact = 0;
    _prevBottomOut = 0;
    _wasAirborne = false;

    brakePull01 = 0;
    manualBlend01 = 0;
    airTuck01 = 0;
    breathPhase = 0;
    scanPhase = 0;

    if (bodyPivot) {
      bodyPivot.position.set(baseBodyX, baseBodyY, baseBodyZ);
      bodyPivot.rotation.set(0, 0, 0);
    }
    if (torsoGroup) {
      torsoGroup.rotation.set(baseTorsoRotX, baseTorsoRotY, baseTorsoRotZ);
    }
    if (headGroup) {
      headGroup.rotation.set(baseHeadRotX, baseHeadRotY, baseHeadRotZ);
    }
  }

  function update(dt, state = {}, outMotion = null) {
    const safeDt = clamp(finiteOr(dt, 0), 0, 0.05);
    const out = outMotion || _defaultMotion;

    // ------------------------------------------------------------------
    // Read & normalize input state (supports v21–v34 naming conventions)
    // ------------------------------------------------------------------
    const speedKmh = finiteOr(
      state.speedKmh,
      state.speed !== undefined ? finiteOr(state.speed, 0) * 3.6 : 0
    );
    const steerAngle = clamp(finiteOr(state.steerAngle, 0), -0.65, 0.65);
    const leanAngle = clamp(
      finiteOr(state.leanAngle, steerAngle * 0.48),
      -0.65,
      0.65
    );
    const bikePitch = clamp(
      finiteOr(state.bikePitch, finiteOr(state.pitch, 0)),
      -0.75,
      0.75
    );
    const bikeRoll = clamp(
      finiteOr(state.bikeRoll, leanAngle),
      -0.75,
      0.75
    );
    const gradePct = clamp(finiteOr(state.gradePct, 0), -55, 45);
    const rearSlipAngle = clamp(finiteOr(state.rearSlipAngle, 0), -0.8, 0.8);

    const frontSuspComp = clamp(
      finiteOr(state.frontSuspComp, finiteOr(state.forkCompress01, finiteOr(state.suspension, 0))),
      0,
      1.2
    );
    const rearSuspComp = clamp(
      finiteOr(state.rearSuspComp, finiteOr(state.rearCompress01, frontSuspComp * 0.85)),
      0,
      1.2
    );
    const impactIntensity = clamp(
      Math.max(
        finiteOr(state.impactIntensity, 0),
        finiteOr(state.landingSquash, 0),
        clamp((finiteOr(state.impactG, 0) - 1.15) / 4.2, 0, 1.2)
      ),
      0,
      1.4
    );
    const bottomOutIntensity = clamp(finiteOr(state.bottomOutIntensity, 0), 0, 1.2);
    const brakeDive = clamp(finiteOr(state.brakeDive, 0), 0, 1.0);

    const brake = clamp(
      Math.max(
        finiteOr(state.brake, 0),
        finiteOr(state.brakeL, 0),
        finiteOr(state.brakeR, 0)
      ),
      0,
      1
    );
    const pedal = clamp(
      state.pedal !== undefined
        ? finiteOr(state.pedal, 0)
        : (state.pedaling ? 1 : 0),
      0,
      1
    );

    const airborne = state.airborne !== undefined
      ? Boolean(state.airborne)
      : (state.isGrounded !== undefined ? !state.isGrounded : false);
    const whipAngle = clamp(
      finiteOr(state.whipAngle, finiteOr(state.airWhipAngle, 0)),
      -0.9,
      0.9
    );
    const airPitch = clamp(finiteOr(state.airPitch, 0), -0.65, 0.65);
    const airRoll = airborne ? clamp(finiteOr(state.airRoll, 0), -0.7, 0.7) : 0;
    const scrubAmt = airborne
      ? clamp(finiteOr(state.scrubIntensity, state.scrubActive ? Math.abs(airRoll) / 0.5 : 0), 0, 1)
      : 0;
    const manualIn = clamp(
      typeof state.manual === 'number' ? state.manual : (state.manual ? 1 : 0),
      0,
      1
    );

    const pumpActive = Boolean(state.pumpActive);
    const pumpCharge = clamp(
      finiteOr(state.pumpCharge, pumpActive ? 1 : 0),
      0,
      1
    );
    const stamina = clamp(finiteOr(state.stamina, 1), 0, 1);

    // Track crank angle for active sprint rhythm
    let crankAngle;
    if (typeof state.crankAngle === 'number' && Number.isFinite(state.crankAngle)) {
      crankAngle = state.crankAngle;
    } else {
      const cadenceRad = pedal > 0.1 ? (6.5 + Math.min(5.5, speedKmh * 0.08)) * pedal : 0;
      fallbackCrankAngle = (fallbackCrankAngle + cadenceRad * safeDt) % TWO_PI;
      crankAngle = fallbackCrankAngle;
    }

    // ------------------------------------------------------------------
    // Layer 2: Active Standing Sprint Pedaling Rhythm
    // ------------------------------------------------------------------
    const sprintTarget = (pedal > 0.1 && !airborne) ? clamp((pedal - 0.1) / 0.5, 0, 1) : 0;
    const standAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 10.0) : 1;
    pedalStand01 += (sprintTarget - pedalStand01) * standAlpha;

    const crankSin = Math.sin(crankAngle);
    const crankCos = Math.cos(crankAngle);
    const sprintRockX = crankSin * 0.042 * pedalStand01;
    const sprintLiftY = 0.045 * pedalStand01;
    const sprintHipPumpY = Math.abs(crankSin) * 0.016 * pedalStand01;
    const sprintForwardZ = 0.040 * pedalStand01;
    const sprintShoulderRoll = -crankSin * 0.085 * pedalStand01;
    const sprintTorsoYaw = crankSin * 0.065 * pedalStand01;
    const sprintPitchBob = -crankCos * 0.025 * pedalStand01;

    // ------------------------------------------------------------------
    // Layer 3: Unmistakable Pump Squat & Release Snap
    // ------------------------------------------------------------------
    const pumpTarget = (pumpActive && !airborne) ? pumpCharge : 0;
    const pumpAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * (pumpTarget > pumpSquat01 ? 14.0 : 18.0)) : 1;
    pumpSquat01 += (pumpTarget - pumpSquat01) * pumpAlpha;

    // Detect pump boost event (supports sequence counter or boolean rising edge)
    let pumpBoostFired = false;
    const rawPumpEvent = state.pumpBoostEvent;
    if (typeof rawPumpEvent === 'number' && Number.isFinite(rawPumpEvent)) {
      if (rawPumpEvent !== _prevPumpSeq && rawPumpEvent > 0) {
        pumpBoostFired = true;
      }
      _prevPumpSeq = rawPumpEvent;
    } else {
      const boolBoost = Boolean(rawPumpEvent);
      if (boolBoost && !_prevPumpBoostBool) {
        pumpBoostFired = true;
      }
      _prevPumpBoostBool = boolBoost;
    }

    if (pumpBoostFired) {
      // Explode upward & forward out of the pump compression
      bodyYVel += 1.4;
      bodyZVel += 0.65;
      torsoPitchVel += 1.1;
      headPitchVel -= 0.75;
    }

    // ------------------------------------------------------------------
    // Impact & Landing Shock Impulses (sharp crouch on hits/bottom-outs)
    // ------------------------------------------------------------------
    const impactSpike = Math.max(0, impactIntensity - _prevImpact);
    const bottomOutSpike = Math.max(0, bottomOutIntensity - _prevBottomOut);
    const justLanded = _wasAirborne && !airborne;
    _prevImpact = impactIntensity;
    _prevBottomOut = bottomOutIntensity;
    _wasAirborne = airborne;

    if (impactSpike > 0.08 || bottomOutSpike > 0.06 || justLanded) {
      const shock = clamp(
        impactSpike * 1.65 + bottomOutSpike * 1.35 + (justLanded ? 0.55 : 0),
        0,
        2.6
      );
      bodyYVel -= shock * 0.92;
      bodyZVel -= shock * 0.24;
      headPitchVel += shock * 1.45;
      torsoPitchVel += shock * 0.95;
    }

    // ------------------------------------------------------------------
    // Layer 5: Airborne Style (Bunny-Hop Tuck, Whips, Manuals)
    // ------------------------------------------------------------------
    const airTuckTarget = airborne ? 1.0 : 0.0;
    const airAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 9.5) : 1;
    airTuck01 += (airTuckTarget - airTuck01) * airAlpha;

    const manualTarget = (!airborne && manualIn > 0.01) ? manualIn : 0;
    const manualAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 11.0) : 1;
    manualBlend01 += (manualTarget - manualBlend01) * manualAlpha;

    const scrubActiveMag = Math.abs(airRoll) > 0.05
      ? airRoll - Math.sign(airRoll) * 0.05
      : 0;

    // ------------------------------------------------------------------
    // Layer 6: Living Micro-Breathing & Idle Gate Presence
    // ------------------------------------------------------------------
    const fatigue01 = 1.0 - stamina;
    const breathHz = BASE_BREATH_HZ + fatigue01 * 0.30; // ~0.38 Hz rested -> ~0.68 Hz gassed
    breathPhase = (breathPhase + breathHz * TWO_PI * safeDt) % TWO_PI;
    const breathAmp = 1.0 + fatigue01 * 0.65;
    const breathLiftY = Math.sin(breathPhase) * 0.0042 * breathAmp;
    const breathPitchX = Math.sin(breathPhase - 0.35) * 0.016 * breathAmp;

    const idle01 = clamp(1.0 - speedKmh / 4.0, 0, 1);
    scanPhase = (scanPhase + 0.55 * TWO_PI * safeDt) % TWO_PI;
    const idleScanYaw = (Math.sin(scanPhase * 0.5) * 0.09 + Math.sin(scanPhase * 1.15) * 0.04) * idle01;
    const idleScanPitch = Math.cos(scanPhase * 0.72) * 0.025 * idle01;

    // ------------------------------------------------------------------
    // Layer 1: Mass-Spring-Damper Target Computation (Y, Z, X)
    // ------------------------------------------------------------------
    // Vertical (Y): suspension absorption + sharp landing/bottom-out crouch + sprint lift + pump squat + air tuck
    const suspDropY = clamp(frontSuspComp * 0.058 + rearSuspComp * 0.042, 0, 0.11);
    const impactDropY = clamp(impactIntensity * 0.115 + bottomOutIntensity * 0.095, 0, 0.24);
    const totalDropY = clamp(suspDropY + impactDropY, 0, 0.24);
    const pumpDropY = pumpSquat01 * 0.11;
    const airTuckDropY = (0.048 + scrubAmt * 0.032 + Math.abs(scrubActiveMag) * 0.028) * airTuck01;
    const manualDropY = manualBlend01 * 0.045;

    const targetBodyY = clamp(
      -totalDropY - pumpDropY - airTuckDropY - manualDropY + sprintLiftY + sprintHipPumpY + breathLiftY,
      -0.25,
      0.11
    );

    // Fore-aft (Z): hard braking throws weight far back (-0.09..-0.15m); sprint/climb leans forward (+0.05..+0.09m)
    const brakeActive01 = brake > 0.2 ? clamp((brake - 0.2) / 0.8, 0, 1) : 0;
    const brakePullTarget = clamp(Math.max(brakeActive01, brakeDive * 0.85), 0, 1);
    const brakeAlpha = safeDt > 0 ? 1 - Math.exp(-safeDt * 12.0) : 1;
    brakePull01 += (brakePullTarget - brakePull01) * brakeAlpha;

    const climbLean01 = clamp(gradePct / 22.0, 0, 1);
    const steepDescent01 = clamp((-gradePct - 10.0) / 28.0, 0, 1);

    const brakeShiftZ = brakePull01 * -0.145;
    const steepShiftZ = steepDescent01 * -0.042;
    const manualShiftZ = manualBlend01 * -0.155;
    const impactShiftZ = impactIntensity * -0.024;
    const sprintClimbShiftZ = clamp(sprintForwardZ + climbLean01 * 0.050, 0, 0.09);
    const airPitchShiftZ = airPitch * 0.12 * airTuck01;

    const targetBodyZ = clamp(
      brakeShiftZ + steepShiftZ + manualShiftZ + impactShiftZ + sprintClimbShiftZ + airPitchShiftZ,
      -0.20,
      0.11
    );

    // Lateral (X): MTB bike-body separation (counter-shift hips over contact patch) + sprint rock + whip
    const separationX = -leanAngle * 0.135 - steerAngle * 0.045 - rearSlipAngle * 0.055;
    const airWhipShiftX = -whipAngle * 0.068 * airTuck01 - scrubActiveMag * 0.16 * airTuck01;
    const targetBodyX = clamp(separationX + sprintRockX + airWhipShiftX, -0.22, 0.22);

    // Integrate 2nd-order springs (zero-alloc scalar math)
    if (safeDt > 0) {
      let accel;
      accel = (targetBodyY - bodyY) * BODY_Y_STIFFNESS - bodyYVel * BODY_Y_DAMPING;
      bodyYVel += accel * safeDt;
      bodyY = clamp(bodyY + bodyYVel * safeDt, -0.26, 0.14);

      accel = (targetBodyZ - bodyZ) * BODY_Z_STIFFNESS - bodyZVel * BODY_Z_DAMPING;
      bodyZVel += accel * safeDt;
      bodyZ = clamp(bodyZ + bodyZVel * safeDt, -0.22, 0.13);

      accel = (targetBodyX - bodyX) * BODY_X_STIFFNESS - bodyXVel * BODY_X_DAMPING;
      bodyXVel += accel * safeDt;
      bodyX = clamp(bodyX + bodyXVel * safeDt, -0.24, 0.24);
    } else {
      bodyY = targetBodyY;
      bodyZ = targetBodyZ;
      bodyX = targetBodyX;
    }

    // ------------------------------------------------------------------
    // Torso Rotational Dynamics (pitch, yaw, roll separation)
    // ------------------------------------------------------------------
    const targetTorsoPitch = clamp(
      totalDropY * 0.92 +
        pumpSquat01 * 0.24 +
        sprintPitchBob +
        breathPitchX +
        brakePull01 * -0.20 +
        manualBlend01 * -0.34 -
        airPitch * 0.22 * airTuck01,
      -0.48,
      0.46
    );
    const targetTorsoYaw = clamp(
      leanAngle * 0.14 +
        sprintTorsoYaw +
        rearSlipAngle * 0.16 -
        whipAngle * 0.44 * airTuck01,
      -0.55,
      0.55
    );
    // Bike-body separation: counter-roll upper torso upright relative to frame lean
    const targetTorsoRoll = clamp(
      -leanAngle * 0.36 +
        rearSlipAngle * 0.32 +
        sprintShoulderRoll +
        (whipAngle * 0.24 + scrubActiveMag * 0.48) * airTuck01,
      -0.52,
      0.52
    );

    if (safeDt > 0) {
      let a;
      a = (targetTorsoPitch - torsoPitch) * TORSO_PITCH_STIFFNESS - torsoPitchVel * TORSO_PITCH_DAMPING;
      torsoPitchVel += a * safeDt;
      torsoPitch += torsoPitchVel * safeDt;

      a = (targetTorsoRoll - torsoRoll) * TORSO_ROLL_STIFFNESS - torsoRollVel * TORSO_ROLL_DAMPING;
      torsoRollVel += a * safeDt;
      torsoRoll += torsoRollVel * safeDt;

      a = (targetTorsoYaw - torsoYaw) * TORSO_YAW_STIFFNESS - torsoYawVel * TORSO_YAW_DAMPING;
      torsoYawVel += a * safeDt;
      torsoYaw += torsoYawVel * safeDt;
    } else {
      torsoPitch = targetTorsoPitch;
      torsoRoll = targetTorsoRoll;
      torsoYaw = targetTorsoYaw;
    }

    // ------------------------------------------------------------------
    // Layer 4: Vestibular Head Horizon Stabilization & Apex Look-Ahead
    // ------------------------------------------------------------------
    // Counter-pitch and counter-roll ~55% against bike pitch/roll + torso angle
    const stabPitch = -(bikePitch * 0.55 + torsoPitch * 0.52);
    const stabRoll = -(bikeRoll * 0.55 + torsoRoll * 0.45);

    const targetHeadPitch = clamp(
      baseHeadRotX + stabPitch + idleScanPitch + brakePull01 * 0.08 + manualBlend01 * 0.14 - pumpSquat01 * 0.08,
      -0.55,
      0.55
    );
    const targetHeadYaw = clamp(
      baseHeadRotY + steerAngle * 0.38 + whipAngle * 0.42 * airTuck01 + idleScanYaw - rearSlipAngle * 0.10,
      -0.62,
      0.62
    );
    const targetHeadRoll = clamp(
      baseHeadRotZ + stabRoll - whipAngle * 0.12 * airTuck01,
      -0.45,
      0.45
    );

    if (safeDt > 0) {
      const headPitchAccel =
        (targetHeadPitch - headPitch) * HEAD_PITCH_STIFFNESS -
        headPitchVel * HEAD_PITCH_DAMPING;
      headPitchVel += headPitchAccel * safeDt;
      headPitch += headPitchVel * safeDt;

      const headAlpha = 1 - Math.exp(-safeDt * 13.0);
      headYaw += (targetHeadYaw - headYaw) * headAlpha;
      headRoll += (targetHeadRoll - headRoll) * headAlpha;
    } else {
      headPitch = targetHeadPitch;
      headYaw = targetHeadYaw;
      headRoll = targetHeadRoll;
    }

    // ------------------------------------------------------------------
    // Apply transforms directly (ZERO allocations)
    // ------------------------------------------------------------------
    if (bodyPivot) {
      bodyPivot.position.set(
        baseBodyX + bodyX,
        baseBodyY + bodyY,
        baseBodyZ + bodyZ
      );
      bodyPivot.rotation.set(torsoPitch, torsoYaw, torsoRoll);
    }
    if (headGroup) {
      headGroup.rotation.set(headPitch, headYaw, headRoll);
    }

    // ------------------------------------------------------------------
    // Populate outMotion scratch struct for RiderIKSolver
    // ------------------------------------------------------------------
    const impactCompression = clamp((-bodyY - pumpDropY) / 0.22, 0, 1.25);
    // Rider V3 coords (+Z forward, +X left): negative rotation.x drops the heel (heels-down)
    const heelDropRad = clamp(
      -(
        0.09 +
        brakePull01 * 0.17 +
        impactCompression * 0.16 +
        steepDescent01 * 0.15 +
        manualBlend01 * 0.15
      ),
      -0.30,
      0.0
    );
    const kneeFlare = clamp(
      impactCompression * 0.036 +
        Math.abs(leanAngle) * 0.036 +
        pumpSquat01 * 0.028 +
        Math.abs(whipAngle) * 0.030 * airTuck01,
      0,
      0.11
    );
    const rootSlip = clamp(finiteOr(state.wetRootSlip, 0), 0, 1);
    const elbowFlare = clamp(
      impactCompression * 0.32 +
        pumpSquat01 * 0.25 +
        (airPitch < -0.02 ? clamp((-airPitch - 0.02) / 0.35, 0, 1) * 0.65 : 0) +
        brakePull01 * 0.12 +
        (rootSlip > 0.05 ? rootSlip * 0.14 : 0),
      0,
      1.0
    );

    out.pedalStand01 = finiteOr(pedalStand01, 0);
    out.sprintRockX = finiteOr(sprintRockX, 0);
    out.heelDropRad = finiteOr(heelDropRad, 0);
    out.kneeFlare = finiteOr(kneeFlare, 0);
    out.elbowFlare = finiteOr(elbowFlare, 0);
    out.impactCompression = finiteOr(impactCompression, 0);
    out.pumpSquat01 = finiteOr(pumpSquat01, 0);
    out.brakePull01 = finiteOr(brakePull01, 0);

    return out;
  }

  return {
    update,
    reset,
  };
}
